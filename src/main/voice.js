'use strict';

const { app, BrowserWindow } = require('electron');
const { execFile, spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const { clampRate } = require('./util');

let sayProcess = null;
let currentJob = null;
let queue = [];
let pumping = false;
let voiceList = [];
let voiceLoad = null;
let transcriber = null;
let loading = null;
let testBusy = false;
let speakingAnnounced = false;

const PIECE_TIMEOUT_MS = 10000;
const VOICE_WAIT_MS = 7000;

const PREFERRED = [
  'Samantha',
  'Ava',
  'Allison',
  'Susan',
  'Alex',
  'Tom',
  'Nicky',
  'Karen',
  'Daniel',
  'Moira',
  'Tessa',
  'Serena',
  'Kate',
];

const NOVELTY = /bad news|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|albert|deranged|hysterical|pipe organ/i;

/* ------------------------------------------------------------------ */
/* Speaking. macOS `say` works offline and needs no permission.        */
/* ------------------------------------------------------------------ */

function cleanText(value) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Tell the app windows when the Mac voice is active, so every mic closes. */
function announceSpeaking(active) {
  if (speakingAnnounced === active) return;
  speakingAnnounced = active;
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed()) win.webContents.send('native:speaking', active);
    } catch {
      /* ignore */
    }
  }
}

function syncSpeaking() {
  announceSpeaking(Boolean(pumping || currentJob || testBusy || queue.length));
}

function locale(raw) {
  const value = String(raw || '').replace('_', '-').trim();
  const match = value.match(/^([a-zA-Z]{2,3})(?:-([a-zA-Z]{2}))?/);
  if (!match) return { full: '', base: '' };
  const base = match[1].toLowerCase();
  return { full: match[2] ? base + '-' + match[2].toLowerCase() : base, base };
}

function parseVoices(stdout) {
  const found = [];
  for (const line of String(stdout || '').split('\n')) {
    const match = line.match(/^(.+?)\s{2,}([a-zA-Z]{2,3}[_-][a-zA-Z]{2})\s{2,}/);
    if (!match) continue;
    const name = match[1].trim();
    if (!name || NOVELTY.test(name)) continue;
    const lang = locale(match[2]);
    if (!lang.full) continue;
    found.push({ name, lang: lang.full, base: lang.base });
  }
  return found;
}

/** Read the voice list once. An empty answer is not cached as final. */
function readVoices() {
  if (voiceList.length) return Promise.resolve(voiceList);
  if (voiceLoad) return voiceLoad;
  voiceLoad = new Promise((resolve) => {
    execFile('/usr/bin/say', ['-v', '?'], { timeout: 9000 }, (error, stdout) => {
      const found = parseVoices(stdout);
      if (found.length) voiceList = found;
      resolve(found);
    });
  }).finally(() => {
    voiceLoad = null;
  });
  return voiceLoad;
}

/** Wait until the Mac gives its voice list, so the first piece is not lost. */
async function waitForVoices(maxMs) {
  const until = Date.now() + (Number(maxMs) || VOICE_WAIT_MS);
  while (Date.now() < until) {
    const list = await readVoices();
    if (list.length) return list;
    await wait(250);
  }
  return voiceList;
}

function nameMatches(actual, wanted) {
  if (!actual || !wanted) return false;
  if (actual === wanted) return true;
  return actual.startsWith(wanted + ' (');
}

function preferredRank(name) {
  for (let index = 0; index < PREFERRED.length; index += 1) {
    if (nameMatches(name, PREFERRED[index])) return PREFERRED.length - index;
  }
  return 0;
}

function bestVoiceFor(requested) {
  if (!voiceList.length) return '';
  const wanted = locale(requested);
  let pool = voiceList;

  if (wanted.full) {
    const exact = voiceList.filter((entry) => entry.lang === wanted.full);
    if (exact.length) pool = exact;
    else {
      const sameBase = voiceList.filter((entry) => entry.base === wanted.base);
      if (!sameBase.length) return '';
      pool = sameBase;
    }
  }

  const scored = pool
    .map((entry, index) => {
      let score = preferredRank(entry.name) * 10;
      if (/\(enhanced\)|\(premium\)/i.test(entry.name)) score += 4;
      if (/\(compact\)/i.test(entry.name)) score -= 2;
      return { entry, score, index };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index);

  return scored.length ? scored[0].entry.name : '';
}

/** The chosen voice, then the system default. No third voice. */
function candidates(options) {
  if (options && options.test) return [null];
  const wanted = options && options.voice;
  const language = options && (options.lang || options.language);
  const listed = voiceList;
  const spoken = [];

  const add = (voice) => {
    if (voice && !spoken.includes(voice)) spoken.push(voice);
  };

  if (wanted && listed.some((entry) => nameMatches(entry.name, wanted))) {
    const found = listed.find((entry) => nameMatches(entry.name, wanted));
    const asked = locale(language);
    if (!asked.base || found.base === asked.base) add(found.name);
  }

  add(bestVoiceFor(language));
  add(null);
  return spoken;
}

function tempFile() {
  return path.join(app.getPath('temp'), 'bria-say-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + '.txt');
}

function stopChild(child) {
  if (!child) return;
  try {
    child.kill('SIGTERM');
  } catch {
    /* already gone */
  }
  setTimeout(() => {
    try {
      child.kill('SIGKILL');
    } catch {
      /* already gone */
    }
  }, 400);
}

/** One spoken piece, with a hard 10 second limit. */
function runSay(text, voice, rate) {
  const file = tempFile();
  return new Promise((resolve) => {
    let done = false;
    let timedOut = false;
    let killTimer = null;
    let watchdog = null;
    let stderr = '';
    let child = null;

    const finish = (result) => {
      if (done) return;
      done = true;
      if (watchdog) clearTimeout(watchdog);
      if (killTimer) clearTimeout(killTimer);
      fs.unlink(file, () => {});
      if (currentJob && currentJob.child === child) currentJob.child = null;
      resolve(result);
    };

    fs.promises
      .writeFile(file, text, 'utf8')
      .then(() => {
        const args = ['-r', String(rate)];
        if (voice) args.push('-v', voice);
        args.push('-f', file);
        try {
          child = spawn('/usr/bin/say', args, { stdio: ['ignore', 'ignore', 'pipe'] });
        } catch {
          finish({ ok: false, message: 'The Mac voice did not start.' });
          return;
        }
        sayProcess = child;
        if (currentJob) currentJob.child = child;
        child.stderr.on('data', (data) => {
          stderr = (stderr + String(data || '')).slice(-1000);
        });
        child.on('error', () => {
          sayProcess = null;
          finish({ ok: false, message: 'The Mac voice did not start.' });
        });
        child.on('close', (code) => {
          sayProcess = null;
          if (currentJob && currentJob.cancelled) {
            finish({ ok: false, cancelled: true, message: 'Stopped.' });
            return;
          }
          if (timedOut) {
            finish({ ok: false, timedOut: true, message: 'The Mac voice was too slow.' });
            return;
          }
          finish(
            code === 0
              ? { ok: true, voice: voice || 'system default', message: '' }
              : { ok: false, message: stderr.trim() || 'The Mac voice did not speak.' },
          );
        });

        watchdog = setTimeout(() => {
          timedOut = true;
          stopChild(child);
          killTimer = setTimeout(() => {
            finish({ ok: false, timedOut: true, message: 'The Mac voice was too slow.' });
          }, 1200);
        }, PIECE_TIMEOUT_MS);
      })
      .catch(() => finish({ ok: false, message: 'The Mac voice did not start.' }));
  });
}

/**
 * One piece: try the chosen voice, retry once with the system default.
 * A piece that is still stuck at 10 seconds is skipped, so the next
 * sentence is not held back.
 */
async function speakOne(text, options) {
  const rate = clampRate(options && options.rate);

  if (options && options.test) {
    const plain = await runSay(text, null, rate);
    if (plain.ok || plain.cancelled) return plain;
    const list = await waitForVoices(2000);
    if (list.length) {
      const second = await runSay(text, bestVoiceFor((options && (options.lang || options.language)) || 'en-US'), rate);
      if (second.ok || second.cancelled) return second;
    }
    return plain;
  }

  await waitForVoices(VOICE_WAIT_MS);
  const list = candidates(options);
  let last = null;

  for (let index = 0; index < Math.min(2, list.length); index += 1) {
    if (currentJob && currentJob.cancelled) return { ok: false, cancelled: true, message: 'Stopped.' };
    const result = await runSay(text, list[index], rate);
    if (result.ok) return result;
    if (result.cancelled) return result;
    last = result;
    // A voice that hangs is skipped at 10 seconds. Do not wait 20 seconds.
    if (result.timedOut) break;
  }

  return last || { ok: false, message: 'The Mac voice did not speak. Turn up the volume, then try again.' };
}

function pump() {
  if (pumping) return;
  pumping = true;
  syncSpeaking();
  (async () => {
    while (queue.length) {
      const job = queue.shift();
      currentJob = job;
      syncSpeaking();
      const result = await speakOne(job.text, job.options);
      if (currentJob === job) currentJob = null;
      job.resolve(result);
      syncSpeaking();
    }
    pumping = false;
    syncSpeaking();
  })().catch(() => {
    pumping = false;
    currentJob = null;
    syncSpeaking();
  });
}

function add(text, options) {
  const clean = cleanText(text);
  if (!clean) return Promise.resolve({ ok: false, message: 'There is nothing to say.' });
  return new Promise((resolve) => {
    queue.push({ text: clean, options: options || {}, resolve, cancelled: false, child: null });
    pump();
  });
}

/**
 * speak(text) stops the current reply and speaks this one.
 * speak(text, { queue: true }) adds one piece after the current piece, in
 * the order the page gives it.
 */
function speak(text, options) {
  const clean = cleanText(text);
  if (!clean) return Promise.resolve({ ok: false, message: 'There is nothing to say.' });

  if (options && options.test) {
    stop();
    testBusy = true;
    syncSpeaking();
    return speakOne(clean, { ...options, test: true }).finally(() => {
      testBusy = false;
      syncSpeaking();
    });
  }

  if (options && options.queue) return add(clean, options);
  stop();
  return add(clean, options);
}

function stop() {
  for (const job of queue.splice(0)) {
    job.resolve({ ok: false, cancelled: true, message: 'Stopped.' });
  }
  if (currentJob) {
    currentJob.cancelled = true;
    stopChild(currentJob.child);
  }
  stopChild(sayProcess);
  sayProcess = null;
  return { ok: true };
}

function voices() {
  return waitForVoices(VOICE_WAIT_MS).then((list) => list.map((voice) => voice.name));
}

/* ------------------------------------------------------------------ */
/* Listening. Whisper runs on this Mac. No speech permission is used.  */
/* ------------------------------------------------------------------ */

function modelDir() {
  const dir = path.join(app.getPath('userData'), 'voice-model');
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    /* ignore */
  }
  return dir;
}

function loadModel(onProgress) {
  if (transcriber) return Promise.resolve(transcriber);
  if (loading) return loading;
  loading = (async () => {
    // Loaded only when the person first uses voice mode.
    const transformers = await import('@huggingface/transformers');
    transformers.env.cacheDir = modelDir();
    transformers.env.allowRemoteModels = true;
    transformers.env.allowLocalModels = true;
    const pipe = await transformers.pipeline('automatic-speech-recognition', 'Xenova/whisper-base', {
      dtype: 'q8',
      device: 'cpu',
      progress_callback: (info) => {
        if (typeof onProgress === 'function') onProgress(info);
      },
    });
    transcriber = pipe;
    return pipe;
  })().catch((error) => {
    loading = null;
    throw error;
  });
  return loading;
}

function warmUp(onProgress) {
  return loadModel(onProgress)
    .then(() => ({ ok: true, message: 'The offline voice model is ready.' }))
    .catch(() => ({
      ok: false,
      message: 'The offline voice model did not load. Voice mode needs one download the first time. Check the internet, then try again.',
    }));
}

/**
 * pcm: Float32Array of 16 kHz mono samples.
 */
async function transcribe(pcm, language) {
  const audio = pcm instanceof Float32Array ? pcm : new Float32Array(pcm);
  if (!audio.length) return { ok: false, text: '', message: 'BRIA heard nothing.' };
  let pipe;
  try {
    pipe = await loadModel();
  } catch {
    return { ok: false, text: '', message: 'The offline voice model is not ready yet. Check the internet once, then try again.' };
  }
  try {
    const options = {
      task: 'transcribe',
      chunk_length_s: 30,
      stride_length_s: 5,
    };
    if (language) options.language = String(language).slice(0, 8);
    const result = await pipe(audio, options);
    const text = String((result && result.text) || (Array.isArray(result) ? result[0] && result[0].text : '') || '').trim();
    if (!text) return { ok: false, text: '', message: 'BRIA did not catch that. Say it again.' };
    return { ok: true, text };
  } catch {
    return { ok: false, text: '', message: 'BRIA could not turn that into words.' };
  }
}

module.exports = { speak, stop, voices, transcribe, warmUp };
