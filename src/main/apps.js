'use strict';

const { dialog, shell } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { cleanAppName, appleScriptString, parseList } = require('./util');

const SEARCH_DIRS = ['/Applications', '/System/Applications', '/System/Applications/Utilities', '/Applications/Utilities', path.join(require('node:os').homedir(), 'Applications')];

function run(args, timeout) {
  return new Promise((resolve) => {
    execFile('/usr/bin/osascript', args, { timeout: timeout || 20000 }, (error, stdout, stderr) => {
      resolve({ ok: !error, out: String(stdout || '').trim(), err: String(stderr || (error && error.message) || '').trim() });
    });
  });
}

function runOpen(args) {
  return new Promise((resolve) => {
    execFile('/usr/bin/open', args, { timeout: 20000 }, (error, stdout, stderr) => {
      resolve({ ok: !error, err: String(stderr || (error && error.message) || '').trim() });
    });
  });
}

/** Apps that are open now and have a window. */
async function listRunning() {
  const result = await run([
    '-e',
    'tell application "System Events" to get name of every application process whose background only is false',
  ]);
  if (!result.ok) {
    return { ok: false, apps: [], message: 'BRIA cannot read the open apps yet. Allow Automation for BRIA in System Settings.', needsAutomation: true };
  }
  return { ok: true, apps: parseList(result.out).sort((a, b) => a.localeCompare(b)) };
}

/** Apps installed on this Mac, by bundle name. */
function listInstalled(limit) {
  const found = new Set();
  for (const dir of SEARCH_DIRS) {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.name.endsWith('.app')) continue;
      found.add(entry.name.replace(/\.app$/, ''));
      if (found.size >= (limit || 400)) break;
    }
  }
  return Array.from(found).sort((a, b) => a.localeCompare(b));
}

async function open(name) {
  const app = cleanAppName(name);
  if (!app) return { ok: false, message: 'Which app should she open?' };
  const installed = listInstalled();
  const match = installed.find((item) => item.toLowerCase() === app.toLowerCase());
  const label = match || app;

  if (!match) {
    return { ok: false, message: 'There is no app called ' + app + ' in Applications.' };
  }

  const answer = await dialog.showMessageBox({
    type: 'question',
    buttons: ['Cancel', 'Open ' + label],
    defaultId: 1,
    cancelId: 0,
    title: 'Open ' + label + '?',
    message: 'BRIA will open ' + label + '.',
    detail: 'Nothing else on the Mac changes.',
    noLink: true,
  });
  if (answer.response !== 1) return { ok: false, cancelled: true, message: 'Cancelled.' };

  const result = await runOpen(['-a', label]);
  if (!result.ok) return { ok: false, message: 'The Mac did not open ' + label + '.' };
  return { ok: true, message: 'Opened ' + label + '.' };
}

/** Count documents with unsaved changes. Many apps do not answer this. */
async function unsavedCount(name) {
  const result = await run([
    '-e',
    'tell application ' + appleScriptString(name) + ' to count (every document whose modified is true)',
  ]);
  if (!result.ok) return null;
  const value = Number(result.out);
  return Number.isFinite(value) ? value : null;
}

async function quit(name) {
  const app = cleanAppName(name);
  if (!app) return { ok: false, message: 'Which app should she quit?' };

  const running = await listRunning();
  if (running.ok && !running.apps.some((item) => item.toLowerCase() === app.toLowerCase())) {
    return { ok: false, message: app + ' is not open.' };
  }

  const dirty = await unsavedCount(app);
  let detail = 'The app gets a normal quit request. It can ask you to save first.';
  if (dirty === null) {
    detail += ' BRIA could not check this app for unsaved work.';
  } else if (dirty > 0) {
    detail = 'This app has ' + dirty + ' document' + (dirty === 1 ? '' : 's') + ' with unsaved changes. Quitting may ask you to save.';
  }

  const answer = await dialog.showMessageBox({
    type: 'warning',
    buttons: ['Cancel', 'Quit ' + app],
    defaultId: 0,
    cancelId: 0,
    title: 'Quit ' + app + '?',
    message: 'BRIA will quit ' + app + '.',
    detail,
    noLink: true,
  });
  if (answer.response !== 1) return { ok: false, cancelled: true, message: 'Cancelled.' };

  const result = await run(['-e', 'tell application ' + appleScriptString(app) + ' to quit'], 20000);
  if (!result.ok) {
    return {
      ok: false,
      message: 'The Mac did not quit ' + app + '. Allow BRIA in System Settings, Privacy and Security, Automation.',
      needsAutomation: true,
    };
  }
  return { ok: true, message: 'Asked ' + app + ' to quit. If it had unsaved work, the app asks you to save.' };
}

function openAutomationSettings() {
  shell
    .openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Automation')
    .catch(() => {});
}

function openAccessibilitySettings() {
  shell
    .openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility')
    .catch(() => {});
}

module.exports = { listRunning, listInstalled, open, quit, openAutomationSettings, openAccessibilitySettings };
