'use strict';

const { dialog, systemPreferences } = require('electron');
const { execFile } = require('node:child_process');
const { appleScriptString, clampLevel, describeChange, validDate, validTime, wifiInterface } = require('./util');

const AUTH_ERROR = -1743;

function osa(script, timeout) {
  return new Promise((resolve) => {
    execFile('/usr/bin/osascript', ['-e', script], { timeout: timeout || 30000 }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        out: String(stdout || '').trim(),
        err: String(stderr || (error && error.message) || '').trim(),
        code: error && typeof error.code === 'number' ? error.code : null,
      });
    });
  });
}

function shell(command, timeout) {
  return new Promise((resolve) => {
    execFile('/bin/sh', ['-c', command], { timeout: timeout || 30000 }, (error, stdout, stderr) => {
      resolve({ ok: !error, out: String(stdout || '').trim(), err: String(stderr || (error && error.message) || '').trim() });
    });
  });
}

/** Run a shell command as admin. macOS shows its own password dialog. */
function adminShell(command) {
  const escaped = command.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return osa('do shell script "' + escaped + '" with administrator privileges', 120000);
}

function accessibilityOn() {
  try {
    return systemPreferences.isTrustedAccessibilityClient(false);
  } catch {
    return false;
  }
}

function askAccessibility() {
  try {
    systemPreferences.isTrustedAccessibilityClient(true);
  } catch {
    /* ignore */
  }
}

async function currentVolume() {
  const result = await osa('output volume of (get volume settings)');
  const value = Number(result.out);
  return Number.isFinite(value) ? value : 50;
}

async function setVolume(request) {
  let value;
  if (request && request.level !== undefined && request.level !== null) {
    value = clampLevel(request.level);
  } else {
    const now = await currentVolume();
    value = clampLevel(now + (request && request.direction === 'down' ? -10 : 10));
  }
  if (value === null) return { ok: false, message: 'Say a volume from 0 to 100.' };
  const result = await osa('set volume output volume ' + value);
  return result.ok ? { ok: true, message: 'The Mac volume is now ' + value + ' percent.' } : { ok: false, message: 'The Mac did not change the volume.' };
}

async function setMute(muted) {
  const result = await osa(muted ? 'set volume with output muted' : 'set volume without output muted');
  return result.ok ? { ok: true, message: muted ? 'The Mac is muted.' : 'The Mac is not muted.' } : { ok: false, message: 'The Mac did not change the sound.' };
}

async function setBrightness(direction, steps) {
  const count = Math.min(16, Math.max(1, Math.round(Number(steps) || 2)));
  if (!accessibilityOn()) {
    askAccessibility();
    return {
      ok: false,
      needsAccessibility: true,
      message: 'Allow BRIA in System Settings, Privacy and Security, Accessibility to change the screen brightness.',
    };
  }
  const key = direction === 'down' ? 145 : 144;
  const lines = ['tell application "System Events"'];
  for (let i = 0; i < count; i += 1) {
    lines.push('  key code ' + key);
    lines.push('  delay 0.04');
  }
  lines.push('end tell');
  const result = await osa(lines.join('\n'), 20000);
  if (!result.ok) {
    return { ok: false, message: 'The Mac did not change the brightness. Check the Accessibility permission.', needsAccessibility: true };
  }
  return { ok: true, message: 'The screen is ' + (direction === 'down' ? 'darker' : 'brighter') + '.' };
}

async function setAppearance(mode) {
  let dark = mode !== 'light';
  if (mode === 'toggle') {
    const now = await osa('tell application "System Events" to tell appearance preferences to get dark mode');
    dark = !/true/i.test(now.out);
  }
  const result = await osa('tell application "System Events" to tell appearance preferences to set dark mode to ' + (dark ? 'true' : 'false'));
  if (!result.ok) {
    return {
      ok: false,
      needsAutomation: true,
      message: 'Allow BRIA to control System Events in System Settings, Privacy and Security, Automation.',
    };
  }
  return { ok: true, message: 'The Mac is now in ' + (dark ? 'Dark' : 'Light') + ' appearance.' };
}

async function wifiDevice() {
  const ports = await shell('/usr/sbin/networksetup -listallhardwareports');
  return wifiInterface(ports.out);
}

async function setWifi(on) {
  const device = await wifiDevice();
  const command = '/usr/sbin/networksetup -setairportpower ' + device + (on ? ' on' : ' off');
  let result = await shell(command);
  if (!result.ok || /not authorized|must be root|permission/i.test(result.err + result.out)) {
    const admin = await adminShell(command);
    if (admin.ok) return { ok: true, message: 'Wi-Fi is ' + (on ? 'on' : 'off') + '.' };
    return { ok: false, message: 'The Mac did not change Wi-Fi. You cancelled the password dialog, or the Mac said no.' };
  }
  return { ok: true, message: 'Wi-Fi is ' + (on ? 'on' : 'off') + '.' };
}

async function wifiStatus() {
  const device = await wifiDevice();
  const result = await shell('/usr/sbin/networksetup -getairportpower ' + device);
  if (result.ok && /On$/.test(result.out)) return { ok: true, on: true, message: 'Wi-Fi is on.' };
  if (result.ok && /Off$/.test(result.out)) return { ok: true, on: false, message: 'Wi-Fi is off.' };
  return { ok: false, message: 'BRIA cannot read Wi-Fi on this Mac.' };
}

async function setFocus(on) {
  // Do Not Disturb has no public command. Try the UI menu, then say plainly when it fails.
  if (!accessibilityOn()) {
    askAccessibility();
    return {
      ok: false,
      needsAccessibility: true,
      message: 'Do Not Disturb needs the Accessibility permission for BRIA. Turn it on, then ask again.',
    };
  }
  const menu = on ? 'Turn On Do Not Disturb' : 'Turn Off Do Not Disturb';
  const script = [
    'tell application "System Events"',
    '  tell application process "ControlCenter"',
    '    tell menu bar item 1 of menu bar 2',
    '      click',
    '      delay 0.4',
    '      try',
    '        click menu item "' + menu + '" of menu 1',
    '        return "ok"',
    '      on error',
    '        key code 53',
    '        return "missing"',
    '      end try',
    '    end tell',
    '  end tell',
    'end tell',
  ].join('\n');
  const result = await osa(script, 20000);
  if (result.ok && result.out === 'ok') {
    return { ok: true, message: on ? 'Do Not Disturb is on.' : 'Do Not Disturb is off.' };
  }
  return {
    ok: false,
    message: 'This Mac does not let BRIA change Do Not Disturb. You can change it in Control Center.',
  };
}

async function setDateTime(request) {
  const statements = [];
  if (validDate(request.date)) statements.push('/usr/sbin/systemsetup -setdate ' + appleScriptString(request.date).slice(1, -1));
  if (validTime(request.time)) statements.push('/usr/sbin/systemsetup -settime ' + request.time + ':00');
  if (!statements.length) return { ok: false, message: 'Give BRIA a date like 2026-12-14 or a time like 09:30.' };
  const command = statements.join(' && ');
  const result = await adminShell(command);
  if (result.ok) return { ok: true, message: 'The Mac date and time are set.' };
  return { ok: false, message: 'The Mac did not change the date and time. You may have cancelled the password dialog.' };
}

async function setTimeZone(zone) {
  const value = String(zone || '').trim().slice(0, 64);
  if (!/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(value)) {
    return { ok: false, message: 'Give a time zone like Europe/Berlin.' };
  }
  const result = await adminShell('/usr/sbin/systemsetup -settimezone ' + value);
  return result.ok ? { ok: true, message: 'The Mac time zone is now ' + value + '.' } : { ok: false, message: 'The Mac did not change the time zone.' };
}

async function run(request) {
  if (!request || request.kind === 'unknown') {
    return { ok: false, message: 'BRIA cannot change that Mac setting yet.' };
  }

  const detail = describeChange(request);
  const answer = await dialog.showMessageBox({
    type: 'question',
    buttons: ['Cancel', 'Yes, do it'],
    defaultId: 1,
    cancelId: 0,
    title: 'Change a Mac setting?',
    message: detail,
    detail: 'BRIA waits for your yes before she changes anything.',
    noLink: true,
  });
  if (answer.response !== 1) return { ok: false, cancelled: true, message: 'Cancelled. Nothing changed.' };

  switch (request.kind) {
    case 'volume':
      return setVolume(request);
    case 'mute':
      return setMute(Boolean(request.muted));
    case 'brightness':
      return setBrightness(request.direction, request.steps);
    case 'appearance':
      return setAppearance(request.mode);
    case 'wifi':
      return setWifi(Boolean(request.on));
    case 'wifi-status':
      return wifiStatus();
    case 'focus':
      return setFocus(Boolean(request.on));
    case 'datetime':
      return setDateTime(request);
    case 'timezone':
      return setTimeZone(request.zone);
    default:
      return { ok: false, message: 'BRIA does not know that Mac setting.' };
  }
}

module.exports = { run, accessibilityOn, askAccessibility };
