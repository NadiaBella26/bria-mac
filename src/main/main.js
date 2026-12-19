'use strict';

const { app, Menu, dialog, globalShortcut, shell } = require('electron');
const path = require('node:path');
const site = require('./site');
const panel = require('./panel');
const tray = require('./tray');
const ipc = require('./ipc');
const reminders = require('./reminders');
const about = require('./about');

app.setName('BRIA');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => site.show());
  app.whenReady().then(boot).catch((error) => {
    dialog.showErrorBox('BRIA could not start', String((error && error.message) || error));
    app.quit();
  });
}

function iconPath() {
  return path.join(__dirname, '..', '..', 'build', 'icon.png');
}

function buildMenu() {
  const template = [
    {
      label: 'BRIA',
      submenu: [
        { label: 'About BRIA', click: () => about.show() },
        { type: 'separator' },
        { label: 'Take a screenshot', accelerator: 'CommandOrControl+Shift+2', click: () => ipc.takeScreenshotFromShortcut('screen') },
        { label: 'See my screen', click: () => ipc.takeScreenshotFromShortcut('screen') },
        { label: 'Voice mode', click: () => panel.show() },
        { type: 'separator' },
        { role: 'hide', label: 'Hide BRIA' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        {
          label: 'Quit BRIA',
          accelerator: 'CommandOrControl+Q',
          click: () => {
            site.setQuitting(true);
            app.quit();
          },
        },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      role: 'windowMenu',
    },
    {
      role: 'help',
      submenu: [
        { label: 'Open BRIA on the web', click: () => shell.openExternal(site.SITE_URL) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function boot() {
  app.setAboutPanelOptions({
    applicationName: 'BRIA',
    applicationVersion: app.getVersion(),
    credits: 'BRIA for macOS. The same account as the web app.\nWhat\'s new in 1.0.6: the update check now works. When a new version is out, BRIA shows an "Update me" button in the app panel and in About BRIA. Tap it to get the new version.',
    iconPath: iconPath(),
  });
  if (process.platform === 'darwin' && app.dock) app.dock.setIcon(iconPath());

  ipc.register();
  site.create();
  panel.create();
  tray.create();
  reminders.start();
  buildMenu();

  globalShortcut.register('CommandOrControl+Shift+B', () => panel.toggle());
  globalShortcut.register('CommandOrControl+Shift+2', () => ipc.takeScreenshotFromShortcut('screen'));

  app.on('activate', () => site.show());
  app.on('before-quit', () => site.setQuitting(true));
  app.on('will-quit', () => globalShortcut.unregisterAll());

  // The app lives in the menu bar. Closing the window hides it.
  app.on('window-all-closed', () => {});
}
