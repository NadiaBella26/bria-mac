'use strict';

const { systemPreferences, clipboard, nativeImage, shell, BrowserWindow, screen } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCREENCAPTURE = '/usr/sbin/screencapture';

let indicator = null;
let indicatorTimer = null;
let sharing = false;

function screenStatus() {
  try {
    return systemPreferences.getMediaAccessStatus('screen');
  } catch {
    return 'unknown';
  }
}

function openScreenSettings() {
  shell
    .openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
    .catch(() => {});
}

function runCapture(args) {
  const file = path.join(os.tmpdir(), 'bria-shot-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.png');
  return new Promise((resolve) => {
    execFile(SCREENCAPTURE, [...args, '-t', 'png', file], { timeout: 120000 }, (error, stdout, stderr) => {
      if (!fs.existsSync(file)) {
        resolve({ ok: false, cancelled: true, error: String(stderr || (error && error.message) || '') });
        return;
      }
      try {
        const buffer = fs.readFileSync(file);
        fs.unlink(file, () => {});
        if (!buffer.length) {
          resolve({ ok: false, cancelled: true, error: 'Empty picture.' });
          return;
        }
        resolve({ ok: true, base64: buffer.toString('base64'), bytes: buffer.length });
      } catch (readError) {
        resolve({ ok: false, error: String(readError && readError.message ? readError.message : readError) });
      }
    });
  });
}

/**
 * mode: 'screen' (whole screen), 'window' (click a window), 'area' (drag a box).
 * The Mac shows its own picker for window and area. BRIA never picks for you.
 */
async function take(mode) {
  const wanted = ['screen', 'window', 'area'].includes(mode) ? mode : 'screen';
  const status = screenStatus();
  if (status === 'denied' || status === 'restricted') {
    openScreenSettings();
    return {
      ok: false,
      needsPermission: true,
      message: 'Turn on Screen Recording for BRIA in System Settings, then try again.',
    };
  }

  const args = wanted === 'screen' ? ['-x'] : wanted === 'window' ? ['-x', '-o', '-i', '-w'] : ['-x', '-i', '-s'];
  const shot = await runCapture(args);
  if (!shot.ok) {
    if (shot.cancelled) return { ok: false, cancelled: true, message: 'No picture was taken.' };
    return { ok: false, message: 'The picture did not work. Check Screen Recording permission.' };
  }

  flash('Screen picture taken');

  const image = nativeImage.createFromBuffer(Buffer.from(shot.base64, 'base64'));
  if (!image.isEmpty()) clipboard.writeImage(image);

  return {
    ok: true,
    base64: shot.base64,
    dataUrl: 'data:image/png;base64,' + shot.base64,
    name: 'screen-' + new Date().toISOString().replace(/[:.]/g, '-') + '.png',
    mode: wanted,
    copied: true,
  };
}

function indicatorHtml(label) {
  const dark = '#12101a';
  return (
    'data:text/html;charset=utf-8,' +
    encodeURIComponent(
      '<!doctype html><meta charset="utf-8"><style>' +
        'html,body{margin:0;background:transparent;font:600 12px -apple-system,BlinkMacSystemFont,sans-serif}' +
        '.pill{display:flex;align-items:center;gap:8px;padding:8px 14px;border-radius:999px;background:' +
        dark +
        ';color:#fff;box-shadow:0 8px 24px rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.14)}' +
        '.dot{width:9px;height:9px;border-radius:999px;background:#ff4d5e;box-shadow:0 0 0 4px rgba(255,77,94,.22)}' +
        '</style><div class="pill"><span class="dot"></span>' +
        String(label).replace(/[<>&]/g, '') +
        '</div>',
    )
  );
}

function showIndicator(label) {
  try {
    const area = screen.getPrimaryDisplay().workArea;
    if (!indicator || indicator.isDestroyed()) {
      indicator = new BrowserWindow({
        width: 260,
        height: 42,
        x: area.x + area.width - 276,
        y: area.y + 12,
        frame: false,
        transparent: true,
        resizable: false,
        movable: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        hasShadow: false,
        focusable: false,
        show: false,
      });
      indicator.setAlwaysOnTop(true, 'screen-saver');
      indicator.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    }
    indicator.loadURL(indicatorHtml(label));
    indicator.showInactive();
  } catch {
    /* the notice is a helper, never a blocker */
  }
}

function hideIndicator() {
  if (indicator && !indicator.isDestroyed()) indicator.hide();
}

/** Short visible marker after a one-shot capture. */
function flash(label) {
  showIndicator(label);
  clearTimeout(indicatorTimer);
  indicatorTimer = setTimeout(() => {
    if (!sharing) hideIndicator();
  }, 3000);
}

function setSharing(on, label) {
  sharing = Boolean(on);
  if (sharing) showIndicator(label || 'Screen access is on');
  else hideIndicator();
}

function isSharing() {
  return sharing;
}

module.exports = { take, screenStatus, openScreenSettings, setSharing, isSharing, flash };
