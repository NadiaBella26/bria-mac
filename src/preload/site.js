'use strict';

const { contextBridge, ipcRenderer, webFrame } = require('electron');

/**
 * The Mac side of the app. The page is unchanged: these helpers only add
 * features the web page cannot have on its own.
 */
function shotMode(input) {
  if (typeof input === 'string' && input) return input;
  if (input && typeof input === 'object' && input.mode) return String(input.mode);
  return 'screen';
}

function appName(input) {
  if (typeof input === 'string') return input;
  if (!input || typeof input !== 'object') return '';
  return String(input.name || input.app || input.appName || input.application || input.value || '');
}

// The page sees this before any of its own script runs, because a preload
// script starts at document start. A page script can read it at once.
contextBridge.exposeInMainWorld('briaNative', {
  isMacApp: true,
  platform: 'macos',
  version: '1.0.5',
  ready: true,

  // The names deploy 041 calls.
  screenshot: (input) => ipcRenderer.invoke('shot:take', shotMode(input)),
  openApp: (input) => ipcRenderer.invoke('apps:open', appName(input)),
  quitApp: (input) => ipcRenderer.invoke('apps:quit', appName(input)),

  // Older names kept, so nothing breaks.
  takeScreenshot: (input) => ipcRenderer.invoke('shot:take', shotMode(input)),
  seeScreen: () => ipcRenderer.invoke('shot:see'),
  shareScreen: (on) => ipcRenderer.invoke('shot:share', on),
  runningApps: () => ipcRenderer.invoke('apps:list'),
  installedApps: () => ipcRenderer.invoke('apps:installed'),
  changeSystem: (request) => ipcRenderer.invoke('system:change', request),
  speak: (text, options) => ipcRenderer.invoke('voice:speak', { text, ...(options || {}) }),
  queueSpeech: (text, options) => ipcRenderer.invoke('voice:speak', { text, ...(options || {}), queue: true }),
  stopSpeaking: () => ipcRenderer.invoke('voice:stop'),
  notify: (payload) => ipcRenderer.invoke('notice:show', payload),
  setReminder: (request) => ipcRenderer.invoke('reminder:set', request),
  listReminders: () => ipcRenderer.invoke('reminder:list'),
  clearReminder: (id) => ipcRenderer.invoke('reminder:clear', id),
  sendMessage: (text) => ipcRenderer.invoke('chat:send', text),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  openUpdate: () => ipcRenderer.invoke('update:open'),
  openPanel: () => ipcRenderer.invoke('chat:focus'),
});

/* ------------------------------------------------------------------ */
/* Page fixes. They run before the page script and keep the page's     */
/* own voice calls, but send the sound to the Mac voice.               */
/* ------------------------------------------------------------------ */

function pageFix() {
  if (window.__briaVoiceFix) return;
  window.__briaVoiceFix = true;

  const native = window.briaNative;
  if (!native) return;

  // A soft voice should be picked up by the page microphone too. Keep the
  // open streams and recognizers so the Mac voice can close every mic while
  // it speaks, then the page reopens the mic on its own.
  const streams = new Set();
  const recognitions = new Set();
  let nativeSpeaking = false;

  const stopTracks = (stream) => {
    try {
      stream.getTracks().forEach((track) => track.stop());
    } catch {
      /* ignore */
    }
  };

  try {
    const media = navigator.mediaDevices;
    if (media && typeof media.getUserMedia === 'function') {
      const original = media.getUserMedia.bind(media);
      media.getUserMedia = function (constraints) {
        const asked = constraints && typeof constraints === 'object' ? constraints : {};
        if (!asked.audio) return original(asked);
        const audio = typeof asked.audio === 'object' ? asked.audio : {};
        return original({
          ...asked,
          audio: {
            ...audio,
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            googAutoGainControl: true,
            googAutoGainControl2: true,
            googNoiseSuppression: true,
            googHighpassFilter: false,
          },
        }).then((stream) => {
          if (nativeSpeaking) {
            stopTracks(stream);
            return stream;
          }
          streams.add(stream);
          stream.getTracks().forEach((track) => {
            track.addEventListener('ended', () => streams.delete(stream), { once: true });
          });
          return stream;
        });
      };
    }
  } catch {
    /* the page still works without this */
  }

  // Speech recognition opens the microphone too. Keep track of it so the
  // Mac voice can close it while it speaks.
  for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) {
    try {
      const Original = window[name];
      if (typeof Original !== 'function') continue;
      const Wrapped = function (...args) {
        const recognition = new Original(...args);
        recognitions.add(recognition);
        const forget = () => recognitions.delete(recognition);
        recognition.addEventListener('end', forget);
        recognition.addEventListener('error', forget);
        if (nativeSpeaking) {
          try {
            recognition.abort();
          } catch {
            /* ignore */
          }
          forget();
        }
        return recognition;
      };
      Wrapped.prototype = Original.prototype;
      window[name] = Wrapped;
    } catch {
      /* the page still works without this */
    }
  }

  window.__briaNativeSpeaking = function (active) {
    nativeSpeaking = Boolean(active);
    if (!nativeSpeaking) return;
    for (const stream of Array.from(streams)) stopTracks(stream);
    streams.clear();
    for (const recognition of Array.from(recognitions)) {
      try {
        recognition.abort();
      } catch {
        try {
          recognition.stop();
        } catch {
          /* ignore */
        }
      }
    }
    recognitions.clear();
  };

  const synth = window.speechSynthesis;
  if (synth && typeof synth.speak === 'function' && typeof native.queueSpeech === 'function') {
    let cancelWanted = false;
    let cancelTimer = null;
    let lastText = '';
    let lastAt = 0;

    // Chromium can open with an empty voice list. The page holds its speech
    // queue until a voice exists, so give it one. The Mac voice is chosen
    // from the real list on this machine.
    try {
      const originalGetVoices = synth.getVoices.bind(synth);
      synth.getVoices = function () {
        const list = originalGetVoices();
        if (list && list.length) return list;
        return [{
          name: 'BRIA system voice',
          lang: navigator.language || 'en-US',
          default: true,
          localService: true,
          voiceURI: 'bria-system',
        }];
      };
    } catch {
      /* the page still works without this */
    }

    // A cancel just before a new sentence is part of normal playback.
    // Only a cancel with no new sentence is a real stop.
    synth.cancel = function () {
      cancelWanted = true;
      clearTimeout(cancelTimer);
      cancelTimer = setTimeout(() => {
        if (cancelWanted) native.stopSpeaking();
      }, 80);
    };

    synth.speak = function (utterance) {
      if (!utterance) return;
      cancelWanted = false;
      clearTimeout(cancelTimer);
      const text = String(utterance.text || '').trim();
      const now = Date.now();
      if (text && text === lastText && now - lastAt < 900) {
        try {
          if (utterance.onstart) utterance.onstart(new Event('start'));
          if (utterance.onend) utterance.onend(new Event('end'));
        } catch {
          /* ignore */
        }
        return;
      }
      if (!text) {
        try {
          if (utterance.onend) utterance.onend(new Event('end'));
        } catch {
          /* ignore */
        }
        return;
      }
      lastText = text;
      lastAt = now;
      const rate = Number(utterance.rate) || 1;
      const voiceName = utterance.voice && utterance.voice.name;
      const voice = voiceName && voiceName !== 'BRIA system voice' ? { voice: voiceName } : {};
      const lang = utterance.lang || (utterance.voice && utterance.voice.lang) || navigator.language || 'en-US';
      try {
        if (utterance.onstart) utterance.onstart(new Event('start'));
      } catch {
        /* ignore */
      }
      // End the page utterance only when the Mac voice really finishes.
      // Then the page keeps its microphone closed for the whole reply.
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        try {
          if (utterance.onend) utterance.onend(new Event('end'));
        } catch {
          /* ignore */
        }
      };
      Promise.resolve(native.queueSpeech(text, { rate: Math.round(rate * 180), lang, ...voice })).then(finish, finish);
    };
  }

  // Keep the reply panel readable in both themes. The text variables are
  // the page's own, so buttons, badges and pictures keep their colors.
  const readable = () => {
    if (document.getElementById('bria-native-readable')) return;
    const style = document.createElement('style');
    style.id = 'bria-native-readable';
    style.textContent = [
      ':root{--ink:#140f21;--muted:#3d3356;}',
      ':root.dark,.dark{--ink:#ffffff;--muted:#e4def2;}',
      'main{color:var(--ink);}',
      '.text-muted{color:var(--muted) !important;}',
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', readable, { once: true });
  else readable();
}

function installPageFixes() {
  try {
    const run = webFrame.executeJavaScript('(' + pageFix.toString() + ')();', true);
    if (run && typeof run.catch === 'function') run.catch(() => {});
  } catch {
    /* the page still works without the voice bridge */
  }
}

installPageFixes();

// Close the page microphone while the Mac voice speaks.
ipcRenderer.on('native:speaking', (event, active) => {
  try {
    const run = webFrame.executeJavaScript(
      'window.__briaNativeSpeaking && window.__briaNativeSpeaking(' + (active ? 'true' : 'false') + ');',
      true,
    );
    if (run && typeof run.catch === 'function') run.catch(() => {});
  } catch {
    /* the page still works without this */
  }
});

/* ------------------------------------------------------------------ */
/* Page helpers. They run in the page, but the page code does not      */
/* need to know about them.                                            */
/* ------------------------------------------------------------------ */

function dataUrlToFile(dataUrl, name) {
  const comma = String(dataUrl).indexOf(',');
  const header = String(dataUrl).slice(5, comma);
  const mime = (header.split(';')[0] || 'image/png').trim();
  const binary = atob(String(dataUrl).slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], name || 'screenshot.png', { type: mime });
}

function imageInput() {
  const inputs = Array.from(document.querySelectorAll('input[type="file"]'));
  const withImage = inputs.filter((input) => String(input.accept || '').includes('image'));
  const visible = withImage.filter((input) => !input.disabled);
  return visible[0] || withImage[0] || null;
}

function injectImage(dataUrl, name) {
  let file;
  try {
    file = dataUrlToFile(dataUrl, name);
  } catch {
    return false;
  }

  const input = imageInput();
  if (input) {
    try {
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.files = transfer.files;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    } catch {
      /* try the drop route below */
    }
  }

  try {
    const transfer = new DataTransfer();
    transfer.items.add(file);
    const drop = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer });
    const target = document.querySelector('main') || document.body;
    target.dispatchEvent(drop);
    return true;
  } catch {
    return false;
  }
}

function composer() {
  const nodes = Array.from(document.querySelectorAll('textarea, [contenteditable="true"], input[type="text"]'));
  const visible = nodes.filter((node) => {
    if (node.disabled || node.readOnly) return false;
    const rect = node.getBoundingClientRect();
    return rect.width > 40 && rect.height > 10;
  });
  visible.sort((a, b) => {
    const ra = a.getBoundingClientRect();
    const rb = b.getBoundingClientRect();
    return rb.width * rb.height - ra.width * ra.height;
  });
  return visible[0] || null;
}

function setValue(element, text) {
  if (element.isContentEditable) {
    element.focus();
    element.textContent = text;
    element.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
    return true;
  }
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (descriptor && descriptor.set) descriptor.set.call(element, text);
  else element.value = text;
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

function pressSend() {
  const byRole = Array.from(document.querySelectorAll('button, [role="button"]')).filter((node) => {
    const label = String(node.getAttribute('aria-label') || node.getAttribute('title') || node.textContent || '').toLowerCase();
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && /send|submit/.test(label);
  });
  if (byRole.length) {
    byRole[byRole.length - 1].click();
    return true;
  }
  const form = document.querySelector('form');
  if (form) {
    try {
      if (typeof form.requestSubmit === 'function') {
        form.requestSubmit();
        return true;
      }
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      return true;
    } catch {
      /* fall through */
    }
  }
  const box = composer();
  if (!box) return false;
  box.focus();
  box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
  return true;
}

function typeText(text, send) {
  const box = composer();
  if (!box) return false;
  box.focus();
  setValue(box, String(text || ''));
  if (send) {
    setTimeout(() => {
      pressSend();
    }, 220);
  }
  return true;
}

/**
 * Watch for a new answer. Only reports while the BRIA window is hidden, so
 * the person gets a Mac notice instead of noise.
 */
function watchAnswers() {
  const target = document.querySelector('main') || document.body;
  let lastLength = (target.innerText || '').length;
  let timer = null;

  const check = () => {
    const length = (target.innerText || '').length;
    if (length <= lastLength) return;
    lastLength = length;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!document.hidden) return;
      const text = (target.innerText || '').slice(-160).replace(/\s+/g, ' ').trim();
      ipcRenderer.send('chat:answer-ready', { preview: text });
    }, 1600);
  };

  const observer = new MutationObserver(check);
  observer.observe(target, { childList: true, subtree: true, characterData: true });
}

ipcRenderer.on('native:inject-image', (event, payload) => {
  const ok = injectImage(payload && payload.dataUrl, payload && payload.name);
  ipcRenderer.send('native:injected', { requestId: payload && payload.requestId, ok });
});

ipcRenderer.on('native:type-text', (event, payload) => {
  const ok = typeText(payload && payload.text, payload && payload.send);
  ipcRenderer.send('native:injected', { requestId: 'type', ok });
});

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', watchAnswers, { once: true });
} else {
  watchAnswers();
}
