'use strict';

const { BrowserWindow } = require('electron');
const path = require('node:path');

let win = null;

function create() {
  if (win && !win.isDestroyed()) return win;
  win = new BrowserWindow({
    width: 380,
    height: 460,
    show: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title: 'About BRIA',
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    backgroundColor: '#12101a',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'panel.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, '..', 'panel', 'about.html'));
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => {
    win = null;
  });
  return win;
}

function show() {
  const target = create();
  if (!target.isVisible()) target.show();
  target.focus();
}

module.exports = { show };
