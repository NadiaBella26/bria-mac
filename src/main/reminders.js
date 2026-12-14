'use strict';

const { app, Notification } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { reminderDelay } = require('./util');
const voice = require('./voice');

const timers = new Map();
let items = [];
let loaded = false;

function file() {
  return path.join(app.getPath('userData'), 'reminders.json');
}

function load() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = JSON.parse(fs.readFileSync(file(), 'utf8'));
    if (Array.isArray(raw)) items = raw.filter((item) => item && item.id && item.due);
  } catch {
    items = [];
  }
}

function save() {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(file(), JSON.stringify(items, null, 2));
  } catch {
    /* ignore */
  }
}

function ring(item) {
  const title = item.kind === 'timer' ? 'Your timer is done' : item.kind === 'alarm' ? 'Your alarm' : 'A reminder from BRIA';
  try {
    if (Notification.isSupported()) {
      new Notification({ title, body: item.text || title, sound: 'default', urgent: true }).show();
    }
  } catch {
    /* ignore */
  }
  try {
    execFile('/usr/bin/afplay', ['/System/Library/Sounds/Glass.aiff'], { timeout: 15000 }, () => {});
  } catch {
    /* ignore */
  }
  // Read the whole reminder, with the same voice fallback as every reply.
  voice.speak(item.text || title, { queue: true, rate: 180 }).catch(() => {});
}

function arm(item) {
  const delay = Math.max(0, item.due - Date.now());
  const handle = setTimeout(() => {
    timers.delete(item.id);
    items = items.filter((entry) => entry.id !== item.id);
    save();
    ring(item);
  }, Math.min(delay, 2000 * 60 * 60 * 24));
  timers.set(item.id, handle);
}

function start() {
  load();
  const now = Date.now();
  for (const item of items) {
    if (item.due <= now) {
      // Missed while the app was closed: show it once, then drop it.
      ring(item);
    } else {
      arm(item);
    }
  }
  items = items.filter((item) => item.due > now);
  save();
}

function set(request) {
  const delay = reminderDelay(request, Date.now());
  if (!delay) return { ok: false, message: 'Say when, for example "in 10 minutes" or "at 07:30".' };
  const item = {
    id: 'r-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    due: Date.now() + delay,
    text: String((request && request.text) || '').replace(/\s+/g, ' ').trim() || 'Time is up.',
    kind: ['timer', 'alarm', 'reminder'].includes(request && request.kind) ? request.kind : 'reminder',
  };
  items.push(item);
  save();
  arm(item);
  const seconds = Math.round(delay / 1000);
  const when =
    seconds < 90
      ? 'in ' + seconds + ' seconds'
      : seconds < 5400
        ? 'in ' + Math.round(seconds / 60) + ' minutes'
        : 'at ' + new Date(item.due).toLocaleTimeString();
  return { ok: true, id: item.id, due: item.due, message: 'Set for ' + when + '.' };
}

function list() {
  const now = Date.now();
  return items
    .filter((item) => item.due > now)
    .sort((a, b) => a.due - b.due)
    .map((item) => ({ id: item.id, due: item.due, text: item.text, kind: item.kind }));
}

function clear(id) {
  const handle = timers.get(id);
  if (handle) clearTimeout(handle);
  timers.delete(id);
  items = items.filter((item) => item.id !== id);
  save();
  return { ok: true };
}

module.exports = { start, set, list, clear };
