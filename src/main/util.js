'use strict';

/**
 * Small, pure helpers. No Electron here, so the check script can test them.
 */

/** Remove characters that could break an AppleScript string. */
function cleanAppName(raw) {
  return String(raw == null ? '' : raw)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/["\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);
}

/** Quote a value for AppleScript safely. */
function appleScriptString(value) {
  return '"' + String(value == null ? '' : value).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

/** Turn "Safari, Mail, Finder" into a clean list. */
function parseList(text) {
  return String(text == null ? '' : text)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function clampLevel(raw) {
  const value = Math.round(Number(raw));
  if (!Number.isFinite(value)) return null;
  return Math.min(100, Math.max(0, value));
}

function clampRate(raw) {
  const value = Math.round(Number(raw));
  if (!Number.isFinite(value)) return 180;
  return Math.min(300, Math.max(90, value));
}

function validTime(value) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ''));
}

function validDate(value) {
  return /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(String(value || ''));
}

/** One plain sentence for the "BRIA will..." confirmation. */
function describeChange(request) {
  const kind = String((request && request.kind) || '');
  if (kind === 'volume') {
    const level = clampLevel(request.level);
    if (level === null) return 'Change the Mac volume.';
    return 'Set the Mac volume to ' + level + ' percent.';
  }
  if (kind === 'mute') {
    return request.muted ? 'Mute the Mac.' : 'Unmute the Mac.';
  }
  if (kind === 'brightness') {
    const steps = Math.min(16, Math.max(1, Math.round(Number(request.steps) || 2)));
    return request.direction === 'down'
      ? 'Make the screen darker (' + steps + ' steps).'
      : 'Make the screen brighter (' + steps + ' steps).';
  }
  if (kind === 'appearance') {
    if (request.mode === 'toggle') return 'Switch the Mac to the other appearance (light or dark).';
    return 'Switch the Mac to ' + (request.mode === 'light' ? 'Light' : 'Dark') + ' appearance.';
  }
  if (kind === 'wifi') {
    return 'Turn Wi-Fi ' + (request.on ? 'on' : 'off') + '.';
  }
  if (kind === 'focus') {
    return request.on ? 'Turn on Do Not Disturb.' : 'Turn off Do Not Disturb.';
  }
  if (kind === 'datetime') {
    const parts = [];
    if (validDate(request.date)) parts.push('date ' + request.date);
    if (validTime(request.time)) parts.push('time ' + request.time);
    if (!parts.length) return 'Set the Mac date and time.';
    return 'Set the Mac ' + parts.join(' and ') + '. The Mac asks for the admin password in its own dialog.';
  }
  if (kind === 'timezone') {
    return 'Set the Mac time zone to ' + String(request.zone || '').slice(0, 64) + '.';
  }
  return 'Change a Mac setting.';
}

/** Milliseconds until a reminder, from a few friendly forms. */
function reminderDelay(request, now) {
  const base = Number(now) || Date.now();
  const seconds = Number(request && request.inSeconds);
  if (Number.isFinite(seconds) && seconds > 0) return Math.round(seconds * 1000);
  const minutes = Number(request && request.inMinutes);
  if (Number.isFinite(minutes) && minutes > 0) return Math.round(minutes * 60000);
  const at = Number(request && request.at);
  if (Number.isFinite(at)) {
    if (at > 1e12) return Math.max(1000, at - base);
    if (at > 1e9) return Math.max(1000, at * 1000 - base);
  }
  return 0;
}

/** Find the Wi-Fi device name in `networksetup -listallhardwareports` output. */
function wifiInterface(output) {
  const blocks = String(output || '').split(/\n\s*\n/);
  for (const block of blocks) {
    if (!/Wi-?Fi/i.test(block)) continue;
    const match = block.match(/Device:\s*(\S+)/);
    if (match) return match[1];
  }
  return 'en0';
}

/** Turn "v1.2.3" into [1, 2, 3]. Returns null when the tag is not a version tag. */
function parseVersion(tag) {
  const match = String(tag == null ? '' : tag).trim().match(/^v?(\d+)\.(\d+)\.(\d+)$/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** Compare two versions. Accepts "v1.2.3", "1.2.3" or [1, 2, 3]. Returns 1, 0 or -1. */
function compareVersions(a, b) {
  const left = Array.isArray(a) ? a : parseVersion(a);
  const right = Array.isArray(b) ? b : parseVersion(b);
  if (!left || !right) return 0;
  for (let i = 0; i < 3; i += 1) {
    const x = Number(left[i]) || 0;
    const y = Number(right[i]) || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

/** Pick the DMG for this chip. Apple Silicon gets the arm64 DMG, Intel gets the plain DMG. */
function pickDmg(assets, arch) {
  const names = (assets || [])
    .map((asset) => (typeof asset === 'string' ? asset : asset && asset.name))
    .filter((name) => typeof name === 'string' && /\.dmg$/i.test(name));
  if (arch === 'arm64') return names.find((name) => /-arm64\.dmg$/i.test(name)) || '';
  return names.find((name) => !/-arm64\.dmg$/i.test(name)) || '';
}

module.exports = {
  cleanAppName,
  appleScriptString,
  parseList,
  clampLevel,
  clampRate,
  validTime,
  validDate,
  describeChange,
  reminderDelay,
  wifiInterface,
  parseVersion,
  compareVersions,
  pickDmg,
};
