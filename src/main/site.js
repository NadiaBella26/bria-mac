'use strict';

const { BrowserWindow, session, shell, app } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const SITE_URL = 'https://bria-b3fquh.freebuff.site/';
const SITE_ORIGIN = 'https://bria-b3fquh.freebuff.site';

let win = null;
let accounts = null;
let account = null;
let quitting = false;
const preparedSessions = new Set();

function accountsFile() {
  return path.join(app.getPath('userData'), 'accounts.json');
}

function loadAccounts() {
  if (accounts) return accounts;
  try {
    const raw = JSON.parse(fs.readFileSync(accountsFile(), 'utf8'));
    if (raw && Array.isArray(raw.list) && raw.list.length) {
      accounts = { active: String(raw.active || raw.list[0].id), list: raw.list.filter((a) => a && a.id) };
    }
  } catch {
    accounts = null;
  }
  if (!accounts) {
    accounts = { active: 'account-1', list: [{ id: 'account-1', name: 'Account 1' }] };
  }
  return accounts;
}

function saveAccounts() {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(accountsFile(), JSON.stringify(accounts, null, 2));
  } catch {
    /* Not fatal. The app still runs with the default account. */
  }
}

function partitionFor(id) {
  return 'persist:bria-' + String(id).replace(/[^a-zA-Z0-9_-]/g, '') || 'persist:bria-account-1';
}

function prepareSession(partition) {
  const ses = session.fromPartition(partition);
  if (preparedSessions.has(partition)) return ses;
  preparedSessions.add(partition);
  const allowed = new Set(['media', 'notifications', 'clipboard-sanitized-write', 'fullscreen', 'pointerLock']);
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    const url = String((details && details.requestingUrl) || (contents && contents.getURL()) || '');
    callback(url.startsWith(SITE_ORIGIN) && allowed.has(permission));
  });
  ses.setPermissionCheckHandler((contents, permission, origin) => {
    const url = String(origin || (contents && contents.getURL()) || '');
    return url.startsWith(SITE_ORIGIN) && allowed.has(permission);
  });
  // Always ask the server for a fresh copy. No old page or script.
  ses.webRequest.onBeforeSendHeaders({ urls: [SITE_ORIGIN + '/*'] }, (details, callback) => {
    details.requestHeaders['Cache-Control'] = 'no-cache';
    details.requestHeaders['Pragma'] = 'no-cache';
    callback({ requestHeaders: details.requestHeaders });
  });
  return ses;
}

function current() {
  if (!account) {
    const data = loadAccounts();
    account = data.list.find((item) => item.id === data.active) || data.list[0];
  }
  return account;
}

function create() {
  destroy();
  const self = current();
  const partition = partitionFor(self.id);
  const ses = prepareSession(partition);

  win = new BrowserWindow({
    width: 1200,
    height: 840,
    minWidth: 430,
    minHeight: 540,
    show: false,
    title: 'BRIA',
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    backgroundColor: '#12101a',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 14 },
    webPreferences: {
      partition,
      preload: path.join(__dirname, '..', 'preload', 'site.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: true,
      backgroundThrottling: false,
      autoplayPolicy: 'user-gesture-required',
    },
  });

  win.once('ready-to-show', () => win.show());

  win.on('close', (event) => {
    if (!quitting) {
      event.preventDefault();
      win.hide();
    }
  });

  win.on('closed', () => {
    win = null;
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(SITE_ORIGIN)) return { action: 'allow' };
    shell.openExternal(url);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(SITE_ORIGIN)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  win.webContents.on('will-attach-webview', (event) => event.preventDefault());

  win.webContents.on('did-fail-load', (event, code, description, url, isMainFrame) => {
    if (!isMainFrame) return;
    if (code === -3) return; // user cancelled
    if (String(url || '').startsWith('file:')) return;
    win.loadFile(path.join(__dirname, '..', 'panel', 'offline.html')).catch(() => {});
  });

  // Clear the HTTP cache and the service worker cache on every launch,
  // so a new web fix reaches the app without a reinstall.
  const target = win;
  Promise.resolve()
    .then(() => ses.clearCache())
    .then(() => ses.clearStorageData({ storages: ['serviceworkers', 'cachestorage'] }))
    .catch(() => {})
    .then(() => {
      if (win !== target || target.isDestroyed()) return;
      return target.loadURL(SITE_URL, { extraHeaders: 'Cache-Control: no-cache\nPragma: no-cache\n' });
    })
    .catch(() => {
      if (win !== target || target.isDestroyed()) return;
      target.loadFile(path.join(__dirname, '..', 'panel', 'offline.html')).catch(() => {});
    });

  return win;
}

function destroy() {
  if (win) {
    const old = win;
    win = null;
    try {
      old.removeAllListeners('close');
      old.destroy();
    } catch {
      /* already gone */
    }
  }
}

function get() {
  return win && !win.isDestroyed() ? win : null;
}

function show() {
  const target = get();
  if (!target) {
    create();
    return;
  }
  if (target.isMinimized()) target.restore();
  target.show();
  target.focus();
}

function hide() {
  const target = get();
  if (target) target.hide();
}

function toggle() {
  const target = get();
  if (target && target.isVisible() && target.isFocused()) target.hide();
  else show();
}

function send(channel, payload) {
  const target = get();
  if (!target) return false;
  target.webContents.send(channel, payload);
  return true;
}

function waitForLoad() {
  const target = get();
  if (!target) return Promise.resolve(false);
  if (!target.webContents.isLoadingMainFrame()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      target.webContents.removeListener('did-finish-load', done);
      resolve(true);
    }, 8000);
    target.webContents.once('did-finish-load', done);
  });
}

function listAccounts() {
  const data = loadAccounts();
  return { active: data.active, list: data.list.map((item) => ({ id: item.id, name: item.name })) };
}

function switchAccount(id) {
  const data = loadAccounts();
  const found = data.list.find((item) => item.id === id);
  if (!found) return { ok: false, message: 'That account is not on this Mac.' };
  data.active = found.id;
  account = found;
  saveAccounts();
  create();
  return { ok: true, account: { id: found.id, name: found.name } };
}

function addAccount(name) {
  const data = loadAccounts();
  const nextNumber = data.list.length + 1;
  const label = String(name || '').trim().slice(0, 40) || 'Account ' + nextNumber;
  const id = 'account-' + Date.now().toString(36);
  data.list.push({ id, name: label });
  data.active = id;
  account = { id, name: label };
  saveAccounts();
  create();
  return { ok: true, account: { id, name: label } };
}

function renameAccount(name) {
  const data = loadAccounts();
  const self = data.list.find((item) => item.id === data.active);
  if (!self) return { ok: false };
  self.name = String(name || '').trim().slice(0, 40) || self.name;
  account = self;
  saveAccounts();
  return { ok: true, account: { id: self.id, name: self.name } };
}

function removeAccount(id) {
  const data = loadAccounts();
  if (data.list.length < 2) return { ok: false, message: 'Keep at least one account.' };
  const index = data.list.findIndex((item) => item.id === id);
  if (index < 0) return { ok: false };
  const [gone] = data.list.splice(index, 1);
  if (data.active === gone.id) data.active = data.list[0].id;
  account = null;
  saveAccounts();
  try {
    session.fromPartition(partitionFor(gone.id)).clearStorageData();
  } catch {
    /* ignore */
  }
  create();
  return { ok: true };
}

function signOut() {
  const target = get();
  if (!target) return { ok: false };
  return target.webContents
    .executeJavaScript(
      "fetch('/api/auth/logout',{method:'POST',credentials:'include'}).then(function(){location.href='/'}).then(function(){return true}).catch(function(){return false})",
      true,
    )
    .then((ok) => ({ ok: Boolean(ok) }))
    .catch(() => ({ ok: false }));
}

function setQuitting(value) {
  quitting = Boolean(value);
}

module.exports = {
  SITE_URL,
  SITE_ORIGIN,
  create,
  destroy,
  get,
  show,
  hide,
  toggle,
  send,
  waitForLoad,
  listAccounts,
  switchAccount,
  addAccount,
  renameAccount,
  removeAccount,
  signOut,
  setQuitting,
  current: () => ({ id: current().id, name: current().name }),
};
