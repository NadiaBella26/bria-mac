'use strict';

/**
 * One place that turns what the page asks for into a Mac action.
 *
 * The page (deploy 041) calls:
 *   changeSystem({ setting, value })
 *   changeSystem({ setting, direction })        direction is "up" or "down"
 *   changeSystem({ setting: "datetime", value })
 *
 * The app also still accepts its older shape: { kind, level, mode, on, ... }.
 * Nothing here throws. A bad question gets a plain answer.
 */

const { validDate, validTime, clampLevel } = require('./util');

const SETTINGS = {
  volume: 'volume',
  sound: 'volume',
  'output volume': 'volume',
  'system volume': 'volume',
  brightness: 'brightness',
  'screen brightness': 'brightness',
  screen: 'brightness',
  mute: 'mute',
  muted: 'mute',
  'mute sound': 'mute',
  wifi: 'wifi',
  'wi-fi': 'wifi',
  wi_fi: 'wifi',
  'wireless': 'wifi',
  'do not disturb': 'focus',
  "do not disturb mode": 'focus',
  dnd: 'focus',
  focus: 'focus',
  notifications: 'focus',
  'notification': 'focus',
  appearance: 'appearance',
  theme: 'appearance',
  'dark mode': 'appearance',
  dark: 'appearance',
  light: 'appearance',
  datetime: 'datetime',
  'date and time': 'datetime',
  date: 'datetime',
  time: 'datetime',
  clock: 'datetime',
  timezone: 'timezone',
  'time zone': 'timezone',
};

function text(value) {
  return String(value == null ? '' : value).trim();
}

function isOn(value) {
  if (typeof value === 'boolean') return value;
  const word = text(value).toLowerCase();
  if (['on', 'true', 'yes', '1', 'enable', 'enabled', 'turn on', 'start'].includes(word)) return true;
  if (['off', 'false', 'no', '0', 'disable', 'disabled', 'turn off', 'stop'].includes(word)) return false;
  return null;
}

function firstValue(raw) {
  const order = ['value', 'level', 'amount', 'percent', 'mode', 'on', 'muted', 'state', 'text'];
  for (const key of order) {
    if (raw[key] !== undefined && raw[key] !== null) return raw[key];
  }
  return undefined;
}

/** "2026-12-14T09:30", "07:30", a Date number, or {date, time}. */
function parseDateTime(value) {
  if (value && typeof value === 'object') {
    return {
      date: validDate(value.date) ? value.date : '',
      time: validTime(value.time) ? value.time : '',
    };
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    const when = new Date(value);
    if (!Number.isNaN(when.getTime())) {
      const pad = (number) => String(number).padStart(2, '0');
      return {
        date: when.getFullYear() + '-' + pad(when.getMonth() + 1) + '-' + pad(when.getDate()),
        time: pad(when.getHours()) + ':' + pad(when.getMinutes()),
      };
    }
    return { date: '', time: '' };
  }

  const raw = text(value);
  if (!raw) return { date: '', time: '' };

  const dateMatch = raw.match(/\d{4}-\d{2}-\d{2}/);
  const timeMatch = raw.match(/([01]?\d|2[0-3]):([0-5]\d)/);
  const date = dateMatch ? dateMatch[0] : '';
  const time = timeMatch ? timeMatch[1].padStart(2, '0') + ':' + timeMatch[2] : '';
  if (date || time) return { date, time };

  const when = new Date(raw);
  if (Number.isNaN(when.getTime())) return { date: '', time: '' };
  const pad = (number) => String(number).padStart(2, '0');
  return {
    date: when.getFullYear() + '-' + pad(when.getMonth() + 1) + '-' + pad(when.getDate()),
    time: pad(when.getHours()) + ':' + pad(when.getMinutes()),
  };
}

function normalizeSystemRequest(input) {
  const raw = input && typeof input === 'object' ? input : {};
  const asked = text(raw.setting || raw.settingName || raw.name || raw.kind || raw.action);
  const kind = SETTINGS[asked.toLowerCase()];
  if (!kind) return { kind: 'unknown', label: asked };

  const value = firstValue(raw);
  const direction = text(raw.direction || raw.way || '').toLowerCase();

  if (kind === 'volume') {
    if (direction === 'up' || direction === 'down') return { kind: 'volume', direction };
    const level = clampLevel(value);
    return level === null ? { kind: 'unknown', label: asked } : { kind: 'volume', level };
  }

  if (kind === 'brightness') {
    if (direction === 'up' || direction === 'down') {
      return { kind: 'brightness', direction, steps: 2 };
    }
    const level = clampLevel(value);
    if (level === null) return { kind: 'brightness', direction: 'up', steps: 2 };
    // macOS has no free command for an exact level. Steps come from the target.
    const steps = Math.min(8, Math.max(1, Math.round(Math.abs(level - 50) / 12) + 1));
    return { kind: 'brightness', direction: level >= 50 ? 'up' : 'down', steps };
  }

  if (kind === 'mute') {
    const on = isOn(value);
    return on === null ? { kind: 'unknown', label: asked } : { kind: 'mute', muted: on };
  }

  if (kind === 'wifi') {
    const on = isOn(value);
    return on === null ? { kind: 'unknown', label: asked } : { kind: 'wifi', on };
  }

  if (kind === 'focus') {
    const on = isOn(value);
    return on === null ? { kind: 'unknown', label: asked } : { kind: 'focus', on };
  }

  if (kind === 'appearance') {
    const word = text(value).toLowerCase();
    if (['dark', 'night', 'black', 'on', 'true', 'yes'].includes(word)) return { kind: 'appearance', mode: 'dark' };
    if (['light', 'day', 'white', 'off', 'false', 'no'].includes(word)) return { kind: 'appearance', mode: 'light' };
    if (['toggle', 'flip', 'switch', 'reverse'].includes(word)) return { kind: 'appearance', mode: 'toggle' };
    if (direction === 'down') return { kind: 'appearance', mode: 'dark' };
    if (direction === 'up') return { kind: 'appearance', mode: 'light' };
    return { kind: 'appearance', mode: 'toggle' };
  }

  if (kind === 'datetime') {
    const parts = parseDateTime(value === undefined ? raw : value);
    if (!parts.date && !parts.time) return { kind: 'unknown', label: asked };
    return { kind: 'datetime', date: parts.date, time: parts.time };
  }

  if (kind === 'timezone') {
    const zone = text(value);
    return zone ? { kind: 'timezone', zone } : { kind: 'unknown', label: asked };
  }

  return { kind: 'unknown', label: asked };
}

/** openApp and quitApp accept a string or { name }. */
function appName(input) {
  if (typeof input === 'string') return input;
  if (!input || typeof input !== 'object') return '';
  return text(input.name || input.app || input.appName || input.application || input.value);
}

/** screenshot() takes no argument, or a string mode, or { mode }. */
function shotMode(input) {
  if (typeof input === 'string' && input) return input;
  if (input && typeof input === 'object' && input.mode) return String(input.mode);
  return 'screen';
}

module.exports = {
  normalizeSystemRequest,
  appName,
  shotMode,
  parseDateTime,
  isOn,
  SETTINGS,
};
