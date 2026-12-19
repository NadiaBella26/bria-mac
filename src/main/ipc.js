'use strict';

const { ipcMain, dialog, Notification, shell, systemPreferences, app, clipboard } = require('electron');
const path = require('node:path');
const site = require('./site');
const shot = require('./shot');
const apps = require('./apps');
const sysset = require('./sysset');
const voice = require('./voice');
const reminders = require('./reminders');
const bridge = require('./bridge');
const updater = require('./updater');

/**
 * Every Mac action answers with a plain object that always has `ok`.
 * A failure is one short sentence, never a code.
 */
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      const result = await fn(event, ...args);
      if (result && typeof result === 'object') {
        if (typeof result.ok !== 'boolean') result.ok = true;
        if (typeof result.message !== 'string') result.message = '';
        return result;
      }
      return { ok: Boolean(result), message: '' };
    } catch {
      return { ok: false, message: 'BRIA could not do that.' };
    }
  });
}

function notify(payload) {
  const title = String((payload && payload.title) || 'BRIA').slice(0, 80);
  const body = String((payload && payload.body) || '').slice(0, 400);
  try {
    if (Notification.isSupported()) {
      const notice = new Notification({ title, body, silent: Boolean(payload && payload.silent) });
      notice.on('click', () => site.show());
      notice.show();
      return { ok: true };
    }
  } catch {
    /* ignore */
  }
  return { ok: false };
}

/** Send a picture into the open chat. Returns true when the page took it. */
function injectImage(payload) {
  return new Promise((resolve) => {
    const target = site.get();
    if (!target) return resolve(false);
    const requestId = Math.random().toString(36).slice(2);
    const done = (ok) => {
      clearTimeout(timer);
      ipcMain.removeListener('native:injected', onReply);
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), 5000);
    const onReply = (event, reply) => {
      if (!reply || reply.requestId !== requestId) return;
      done(Boolean(reply.ok));
    };
    ipcMain.on('native:injected', onReply);
    target.webContents.send('native:inject-image', {
      requestId,
      dataUrl: payload.dataUrl,
      name: payload.name,
    });
  });
}

async function takeAndSend(mode) {
  const result = await shot.take(mode);
  if (!result.ok) return result;
  const target = site.get();
  if (target && target.isMinimized()) target.restore();
  const injected = await injectImage(result);
  return {
    ok: true,
    injected,
    message: injected
      ? 'The picture is in the chat. Ask BRIA about it.'
      : 'The picture is on the clipboard. Open a chat and press Command and V.',
    bytes: result.bytes,
  };
}

function register() {
  /* Screenshots and screen access */
  handle('shot:take', (event, input) => takeAndSend(bridge.shotMode(input)));
  handle('shot:see', () => takeAndSend('screen'));
  handle('shot:share', (event, on) => {
    shot.setSharing(Boolean(on));
    return { ok: true, sharing: shot.isSharing() };
  });

  /* Other apps */
  handle('apps:list', () => apps.listRunning());
  handle('apps:installed', () => ({ ok: true, apps: apps.listInstalled() }));
  handle('apps:open', (event, input) => apps.open(bridge.appName(input)));
  handle('apps:quit', (event, input) => apps.quit(bridge.appName(input)));

  /* Mac settings */
  handle('system:change', (event, request) => sysset.run(bridge.normalizeSystemRequest(request || {})));

  /* Voice */
  handle('voice:speak', (event, payload) => voice.speak(payload && payload.text, payload || {}));
  handle('voice:stop', () => voice.stop());
  handle('voice:ready', () => voice.warmUp());
  handle('voice:heard', async (event, payload) => {
    const audio = Buffer.isBuffer(payload && payload.audio) ? new Float32Array(payload.audio.buffer, payload.audio.byteOffset, payload.audio.byteLength / 4) : new Float32Array((payload && payload.audio) || []);
    const text = await voice.transcribe(audio, payload && payload.language);
    if (!text.ok) return text;
    const target = site.get();
    if (target) {
      target.show();
      target.webContents.send('native:type-text', { text: text.text, send: true });
    }
    return { ...text, sent: Boolean(target) };
  });

  /* Chat helpers */
  handle('chat:send', (event, text) => {
    const target = site.get();
    if (!target) return { ok: false, message: 'The BRIA window is not open.' };
    target.show();
    target.webContents.send('native:type-text', { text: String(text || ''), send: true });
    return { ok: true };
  });
  handle('chat:focus', () => {
    site.show();
    return { ok: true };
  });

  /* Answer notice */
  handle('notice:show', (event, payload) => notify(payload));
  ipcMain.on('chat:answer-ready', (event, payload) => {
    const target = site.get();
    if (target && target.isVisible() && target.isFocused()) return;
    notify({ title: 'BRIA answered', body: (payload && payload.preview) || 'Her answer is ready.', silent: false });
  });

  /* Reminders */
  handle('reminder:set', (event, request) => reminders.set(request || {}));
  handle('reminder:list', () => ({ ok: true, items: reminders.list() }));
  handle('reminder:clear', (event, id) => reminders.clear(id));

  /* Accounts */
  handle('accounts:list', () => site.listAccounts());
  handle('accounts:switch', (event, id) => site.switchAccount(id));
  handle('accounts:add', (event, name) => site.addAccount(name));
  handle('accounts:rename', (event, name) => site.renameAccount(name));
  handle('accounts:remove', (event, id) => site.removeAccount(id));
  handle('accounts:signout', () => site.signOut());
  handle('accounts:current', () => site.current());

  /* Permissions */
  handle('permissions:status', () => {
    let screenAccess = 'unknown';
    let microphone = 'unknown';
    try {
      screenAccess = systemPreferences.getMediaAccessStatus('screen');
      microphone = systemPreferences.getMediaAccessStatus('microphone');
    } catch {
      /* ignore */
    }
    return {
      screen: screenAccess,
      microphone,
      accessibility: sysset.accessibilityOn(),
      automation: 'asked-on-use',
      platform: process.platform,
      version: app.getVersion(),
    };
  });
  handle('permissions:ask-mic', async () => {
    try {
      return { ok: await systemPreferences.askForMediaAccess('microphone') };
    } catch {
      return { ok: false };
    }
  });
  handle('permissions:accessibility', () => {
    sysset.askAccessibility();
    return { ok: true };
  });
  handle('permissions:open', (event, which) => {
    const panes = {
      screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
      microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
      automation: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation',
      accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
    };
    const pane = panes[String(which || '')];
    if (pane) shell.openExternal(pane).catch(() => {});
    return { ok: Boolean(pane) };
  });

  /* Updates */
  handle('update:check', () => updater.check());
  handle('update:open', () => updater.open());

  /* Window and app */
  ipcMain.on('panel:listening', (event, listening) => {
    require('./panel').setListening(Boolean(listening));
  });
  handle('panel:hide', () => {
    require('./panel').hide();
    return { ok: true };
  });
  handle('site:show', () => {
    site.show();
    require('./panel').hide();
    return { ok: true };
  });
  ipcMain.on('app:quit', () => {
    site.setQuitting(true);
    app.quit();
  });
  handle('clipboard:image', (event, dataUrl) => {
    try {
      const { nativeImage } = require('electron');
      const image = nativeImage.createFromDataURL(String(dataUrl || ''));
      if (image.isEmpty()) return { ok: false };
      clipboard.writeImage(image);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });
}

async function takeScreenshotFromShortcut(mode) {
  const result = await takeAndSend(mode);
  if (result && result.ok && result.message) {
    notify({ title: 'BRIA', body: result.message, silent: true });
  }
  return result;
}

module.exports = { register, takeScreenshotFromShortcut, notify };
