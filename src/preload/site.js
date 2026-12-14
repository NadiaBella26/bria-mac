'use strict';

const { contextBridge, ipcRenderer } = require('electron');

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
  stopSpeaking: () => ipcRenderer.invoke('voice:stop'),
  notify: (payload) => ipcRenderer.invoke('notice:show', payload),
  setReminder: (request) => ipcRenderer.invoke('reminder:set', request),
  listReminders: () => ipcRenderer.invoke('reminder:list'),
  clearReminder: (id) => ipcRenderer.invoke('reminder:clear', id),
  sendMessage: (text) => ipcRenderer.invoke('chat:send', text),
  openPanel: () => ipcRenderer.invoke('chat:focus'),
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
