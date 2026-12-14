'use strict';

const { app } = require('electron');
const { execFile, spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const { clampRate } = require('./util');

let sayProcess = null;
let currentJob = null;
let queue = [];
let pumping = false;
let voiceList = null;
let transcriber = null;
let loading = null;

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

function readVoices() {
  if (voiceList) return Promise.resolve(voiceList);
  return new Promise((resolve) => {
    execFile('/usr/bin/say', ['-v', '?'], { timeout: 10000 }, (error, stdout) => {
      const found = [];
      for (const line of String(stdout || '').split('\n')) {
        const match = line.match(/^(.+?)\s{2,}([A-Za-z][A-Za-z_-]*)\s{2,}/);
        if (!match) continue;
        const name = match[1].trim();
        const lang = match[2].trim();
        if (!name || NOVELTY.test(name)) continue;
        found.push({ name, lang });
      }
      voiceList = found;
      resolve(found);
    });
  });
}

function candidates(options) {
  const wanted = String((options && options.voice) || '').trim();
  const spoken = [];
  const add = (voice) => {
    if (voice && !spoken.includes(voice)) spoken.push(voice);
  };

  if (wanted && !NOVELTY.test(wanted) && (voiceList || []).some((voice) => voice.name === wanted)) add(wanted);
  for (const name of PREFERRED) {
    if ((voiceList || []).some((voice) => voice.name === name)) add(name);
    if (spoken.length >= 3) break;
  }
  if (!spoken.length && voiceList && voiceList.length) add(voiceList[0].name);
  add(null);
  return spoken;
}

function tempFile() {
  return path.join(app.getPath('temp'), 'bria-say-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + '.txt');
}

function runSay(text, voice, rate) {
  const file = tempFile();
  return new Promise((resolve) => {
    let done = false;
    let stderr = '';
    const finish = (result) => {
      if (done) return;
      done = true;
      fs.unlink(file, () => {});
      if (currentJob && currentJob.child) currentJob.child = null;
      resolve(result);
    };

    fs.promises
      .writeFile(file, text, 'utf8')
      .then(() => {
        const args = ['-r', String(rate)];
        if (voice) args.push('-v', voice);
        args.push('-f', file);
        let child;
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
          finish(
            code === 0
              ? { ok: true, voice: voice || 'system default', message: '' }
              : { ok: false, message: stderr.trim() || 'The Mac voice did not speak.' },
          );
        });
      })
      .catch(() => finish({ ok: false, message: 'The Mac voice did not start.' }));
  });
}

async function speakOne(text, options) {
  await readVoices();
  const rate = clampRate(options && options.rate);
  let last = null;
  for (const voice of candidates(options)) {
    if (currentJob && currentJob.cancelled) return { ok: false, cancelled: true, message: 'Stopped.' };
    const result = await runSay(text, voice, rate);
    if (result.ok) return result;
    last = result;
  }
  return last || { ok: false, message: 'The Mac voice did not speak. Turn up the volume, then try again.' };
}

function pump() {
  if (pumping) return;
  pumping = true;
  (async () => {
    while (queue.length) {
      const job = queue.shift();
      currentJob = job;
      const result = await speakOne(job.text, job.options);
      if (currentJob === job) currentJob = null;
      job.resolve(result);
    }
    pumping = false;
  })().catch(() => {
    pumping = false;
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
 * speak(text) stops the current line and speaks this one.
 * speak(text, { queue: true }) adds it after the current line, so a long
 * answer is read in full and never cut off.
 */
function speak(text, options) {
  const clean = cleanText(text);
  if (!clean) return Promise.resolve({ ok: false, message: 'There is nothing to say.' });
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
    const child = currentJob.child;
    if (child) {
      try {
        child.kill();
      } catch {
        /* already gone */
      }
    }
  }
  if (sayProcess) {
    try {
      sayProcess.kill();
    } catch {
      /* already gone */
    }
    sayProcess = null;
  }
  return { ok: true };
}

function voices() {
  return readVoices().then((list) => list.map((voice) => voice.name));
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
