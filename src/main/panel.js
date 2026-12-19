'use strict';

const { BrowserWindow, screen } = require('electron');
const path = require('node:path');

let win = null;
let listening = false;

function setListening(value) {
  listening = Boolean(value);
}

function isListening() {
  return listening;
}

function create() {
  if (win && !win.isDestroyed()) return win;

  win = new BrowserWindow({
    width: 400,
    height: 640,
    show: false,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    backgroundColor: '#12101a',
    hasShadow: true,
    roundedCorners: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'panel.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  win.loadFile(path.join(__dirname, '..', 'panel', 'index.html'));
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.on('blur', () => {
    if (win && !win.isDestroyed()) win.hide();
  });
  win.on('closed', () => {
    win = null;
  });
  return win;
}

function place(bounds) {
  if (!win || win.isDestroyed()) return;
  const area = screen.getDisplayNearestPoint({ x: bounds ? bounds.x : 0, y: bounds ? bounds.y : 0 }).workArea;
  const size = win.getBounds();
  let x = area.x + area.width - size.width - 12;
  let y = area.y + 8;
  if (bounds && bounds.width) {
    x = Math.round(bounds.x + bounds.width / 2 - size.width / 2);
    x = Math.max(area.x + 8, Math.min(x, area.x + area.width - size.width - 8));
    y = Math.round(bounds.y + bounds.height + 6);
  }
  win.setPosition(x, y, false);
}

function show(bounds) {
  const target = create();
  place(bounds);
  target.show();
  target.focus();
}

function hide() {
  if (win && !win.isDestroyed()) win.hide();
}

function toggle(bounds) {
  if (win && !win.isDestroyed() && win.isVisible()) {
    // A voice listener is already running. Bring it to the front and do not
    // hide it or open a second one.
    if (listening) {
      win.show();
      win.focus();
      return;
    }
    hide();
    return;
  }
  show(bounds);
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

module.exports = { create, show, hide, toggle, send, setListening, isListening };
