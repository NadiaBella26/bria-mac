'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const call = (channel, payload) => ipcRenderer.invoke(channel, payload);
const on = (channel, handler) => {
  const wrapped = (event, payload) => handler(payload);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
};

contextBridge.exposeInMainWorld('bria', {
  version: '1.0.5',

  screenshot: (mode) => call('shot:take', mode),
  seeScreen: () => call('shot:see'),
  shareScreen: (onOff) => call('shot:share', onOff),

  runningApps: () => call('apps:list'),
  installedApps: () => call('apps:installed'),
  openApp: (name) => call('apps:open', name),
  quitApp: (name) => call('apps:quit', name),

  changeSystem: (request) => call('system:change', request),

  speak: (text, options) => call('voice:speak', { text, ...(options || {}) }),
  stopSpeaking: () => call('voice:stop'),
  voiceReady: () => call('voice:ready'),
  heard: (audio, language) => call('voice:heard', { audio, language }),

  notify: (payload) => call('notice:show', payload),
  setReminder: (request) => call('reminder:set', request),
  listReminders: () => call('reminder:list'),
  clearReminder: (id) => call('reminder:clear', id),

  accounts: {
    list: () => call('accounts:list'),
    current: () => call('accounts:current'),
    switch: (id) => call('accounts:switch', id),
    add: (name) => call('accounts:add', name),
    rename: (name) => call('accounts:rename', name),
    remove: (id) => call('accounts:remove', id),
    signOut: () => call('accounts:signout'),
  },

  permissions: {
    status: () => call('permissions:status'),
    askMicrophone: () => call('permissions:ask-mic'),
    askAccessibility: () => call('permissions:accessibility'),
    open: (which) => call('permissions:open', which),
  },

  checkUpdate: () => call('update:check'),
  openUpdate: () => call('update:open'),

  openSite: () => call('site:show'),
  hidePanel: () => call('panel:hide'),
  setListening: (listening) => ipcRenderer.send('panel:listening', Boolean(listening)),
  onSpeaking: (handler) => on('native:speaking', handler),
  quitBria: () => ipcRenderer.send('app:quit'),
  copyImage: (dataUrl) => call('clipboard:image', dataUrl),
  onAction: (handler) => on('native:action', handler),
});
