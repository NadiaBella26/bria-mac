'use strict';

const { app } = require('electron');
const { execFile, spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const { clampRate } = require('./util');

let sayProcess = null;
let transcriber = null;
let loading = null;

/* ------------------------------------------------------------------ */
/* Speaking. macOS `say` works offline and needs no permission.        */
/* ------------------------------------------------------------------ */

function speak(text, options) {
  const clean = String(text || '')
    .replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 2000);
  if (!clean) return Promise.resolve({ ok: false, message: 'There is nothing to say.' });

  stop();
  const rate = clampRate(options && options.rate);
  const args = ['-r', String(rate)];
  const voice = String((options && options.voice) || '').trim().slice(0, 60);
  if (voice) args.push('-v', voice);
  args.push(clean);

  return new Promise((resolve) => {
    try {
      sayProcess = spawn('/usr/bin/say', args, { stdio: 'ignore' });
      sayProcess.on('error', () => {
        sayProcess = null;
        resolve({ ok: false, message: 'The Mac voice did not start.' });
      });
      sayProcess.on('exit', () => {
        sayProcess = null;
        resolve({ ok: true });
      });
    } catch {
      resolve({ ok: false, message: 'The Mac voice did not start.' });
    }
  });
}

function stop() {
  if (sayProcess) {
    try {
      sayProcess.kill();
    } catch {
      /* gone */
    }
    sayProcess = null;
  }
  return { ok: true };
}

function voices() {
  return new Promise((resolve) => {
    execFile('/usr/bin/say', ['-v', '?'], { timeout: 10000 }, (error, stdout) => {
      resolve(String(stdout || '').split('\n').map((line) => line.split(/\s{2,}/)[0].trim()).filter(Boolean));
    });
  });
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
  })()
    .catch((error) => {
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
