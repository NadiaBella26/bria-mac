'use strict';

const { app, shell } = require('electron');
const util = require('./util');

const OWNER = 'NadiaBella26';
const REPO = 'bria-mac';
const API_URL = 'https://api.github.com/repos/' + OWNER + '/' + REPO + '/releases?per_page=30';
const TIMEOUT_MS = 10000;

function chipName(arch) {
  return arch === 'arm64' ? 'arm64' : 'x64';
}

async function fetchReleases() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(API_URL, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'BRIA-Mac-' + app.getVersion(),
      },
      signal: controller.signal,
    });
    if (!response.ok) return { ok: false };
    const list = await response.json();
    if (!Array.isArray(list)) return { ok: false };
    return { ok: true, list };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

/** The highest release tag vX.Y.Z that is not a draft. */
function newestRelease(list) {
  let best = null;
  for (const release of list || []) {
    if (!release || release.draft) continue;
    const version = util.parseVersion(release.tag_name);
    if (!version) continue;
    if (!best || util.compareVersions(version, best.version) > 0) {
      best = { version, release };
    }
  }
  return best ? best.release : null;
}

/**
 * Compare this app with the newest GitHub release.
 * Answers { ok, current, latest, update, url, file, arch, message }.
 */
async function check() {
  const current = app.getVersion();
  const arch = chipName(process.arch);
  const fetched = await fetchReleases();
  if (!fetched.ok) {
    return {
      ok: false,
      current,
      latest: '',
      update: false,
      url: '',
      file: '',
      arch,
      message: 'Could not check for updates. Check the internet and try again.',
    };
  }
  const release = newestRelease(fetched.list);
  if (!release) {
    return {
      ok: false,
      current,
      latest: '',
      update: false,
      url: '',
      file: '',
      arch,
      message: 'Could not check for updates. Check the internet and try again.',
    };
  }
  const latest = util.parseVersion(release.tag_name).join('.');
  const update = util.compareVersions(latest, current) > 0;
  if (!update) {
    return {
      ok: true,
      current,
      latest,
      update: false,
      url: '',
      file: '',
      arch,
      message: 'BRIA is up to date.',
    };
  }
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const file = util.pickDmg(assets, arch);
  const asset = file ? assets.find((item) => item && item.name === file) : null;
  const url = (asset && asset.browser_download_url) || '';
  if (!url) {
    return {
      ok: false,
      current,
      latest,
      update: false,
      url: '',
      file: '',
      arch,
      message: 'Update ready: BRIA ' + latest + ' is available, but the DMG file was not found.',
    };
  }
  return {
    ok: true,
    current,
    latest,
    update: true,
    url,
    file,
    arch,
    message: 'Update ready: BRIA ' + latest + ' is available.',
  };
}

/** Open the DMG for this Mac chip in the browser. */
async function open() {
  const result = await check();
  if (!result.ok || !result.update) return { ...result, opened: false };
  try {
    await shell.openExternal(result.url);
  } catch {
    return {
      ...result,
      ok: false,
      opened: false,
      message: 'BRIA could not open the download in the browser.',
    };
  }
  return {
    ...result,
    opened: true,
    message: result.file + ' is downloading. Open the file and drag BRIA to Applications.',
  };
}

module.exports = { check, open, newestRelease };
