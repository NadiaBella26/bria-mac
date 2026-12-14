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
  version: '1.0.0',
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

  // A soft voice should be picked up by the page microphone too.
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
        });
      };
    }
  } catch {
    /* the page still works without this */
  }

  const synth = window.speechSynthesis;
  if (synth && typeof synth.speak === 'function' && typeof native.queueSpeech === 'function') {
    let cancelWanted = false;
    let cancelTimer = null;

    const estimate = (text, rate) => {
      const words = String(text || '').trim().split(/\s+/).filter(Boolean).length;
      return Math.max(650, Math.min(60000, (words / (2.7 * Math.max(0.5, rate))) * 1000 + 400));
    };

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
      if (!text) {
        try {
          if (utterance.onend) utterance.onend(new Event('end'));
        } catch {
          /* ignore */
        }
        return;
      }
      const rate = Number(utterance.rate) || 1;
      const voice = utterance.voice && utterance.voice.name ? { voice: utterance.voice.name } : {};
      Promise.resolve(native.queueSpeech(text, { rate: Math.round(rate * 180), ...voice })).catch(() => {});
      try {
        if (utterance.onstart) utterance.onstart(new Event('start'));
      } catch {
        /* ignore */
      }
      const wait = estimate(text, rate);
      setTimeout(() => {
        try {
          if (utterance.onend) utterance.onend(new Event('end'));
        } catch {
          /* ignore */
        }
      }, wait);
    };
  }

  // Errors and busy notices do not always go through the page voice.
  const spoken = new Set();
  const scan = (root) => {
    if (!root || root.nodeType !== 1) return;
    const nodes = [];
    if (root.matches && root.matches('[role="alert"], [data-sonner-toast], [class*="toast"], [class*="error"]')) nodes.push(root);
    if (root.querySelectorAll) {
      for (const node of root.querySelectorAll('[role="alert"], [data-sonner-toast], [class*="toast"], [class*="error"]')) nodes.push(node);
    }
    for (const node of nodes) {
      const text = String(node.innerText || node.textContent || '').replace(/\s+/g, ' ').trim();
      if (text.length < 4 || text.length > 500) continue;
      if (spoken.has(text)) continue;
      spoken.add(text);
      if (spoken.size > 40) spoken.delete(spoken.values().next().value);
      Promise.resolve(native.queueSpeech(text, { rate: 180 })).catch(() => {});
    }
  };
  const watch = () => {
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) scan(node);
      }
    });
    observer.observe(document.body || document.documentElement, { childList: true, subtree: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch, { once: true });
  else watch();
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
