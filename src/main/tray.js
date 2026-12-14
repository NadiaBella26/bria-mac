'use strict';

const { Tray, Menu, nativeImage, app } = require('electron');
const path = require('node:path');
const panel = require('./panel');
const site = require('./site');

let tray = null;

function iconPath() {
  return path.join(__dirname, '..', '..', 'build', 'icon.png');
}

function create() {
  const image = nativeImage.createFromPath(iconPath());
  const small = image.isEmpty() ? image : image.resize({ width: 18, height: 18 });
  if (!small.isEmpty()) small.setTemplateImage(false);

  tray = new Tray(small);
  tray.setToolTip('BRIA');
  tray.on('click', () => panel.toggle(tray.getBounds()));
  tray.on('right-click', () => tray.popUpContextMenu(buildMenu()));
  tray.setContextMenu(null);
  return tray;
}

function buildMenu() {
  return Menu.buildFromTemplate([
    { label: 'Open BRIA', click: () => site.show() },
    { type: 'separator' },
    { label: 'Take a screenshot', click: () => panel.show(tray && tray.getBounds()) },
    { label: 'Voice mode', click: () => panel.show(tray && tray.getBounds()) },
    { type: 'separator' },
    { label: 'Quit BRIA', click: () => {
      site.setQuitting(true);
      app.quit();
    } },
  ]);
}

function setTitle(text) {
  if (tray) tray.setToolTip(text ? 'BRIA - ' + text : 'BRIA');
}

module.exports = { create, setTitle };
