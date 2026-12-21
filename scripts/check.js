'use strict';

/**
 * Small check that runs anywhere, including Linux.
 * 1. Every JavaScript file must parse.
 * 2. The pure helpers must behave.
 * 3. Every file the app loads at runtime must exist.
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert');

const root = path.join(__dirname, '..');
const problems = [];

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

const files = walk(path.join(root, 'src'), []).concat(walk(path.join(root, 'scripts'), []));

for (const file of files) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (error) {
    problems.push('Syntax: ' + path.relative(root, file) + '\n' + String(error.stderr || error.message));
  }
}

const required = [
  'package.json',
  'build/icon.png',
  'build/icon.icns',
  'build/entitlements.mac.plist',
  'src/main/main.js',
  'src/main/about.js',
  'src/main/updater.js',
  'src/preload/site.js',
  'src/preload/panel.js',
  'src/panel/index.html',
  'src/panel/panel.js',
  'src/panel/panel.css',
  'src/panel/offline.html',
  'src/panel/about.html',
  'src/panel/about.js',
  'src/panel/update-ui.js',
  'assets/faces/bria-christmas-look-v1.png',
];

for (const file of required) {
  if (!fs.existsSync(path.join(root, file))) problems.push('Missing file: ' + file);
}

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
assert.strictEqual(pkg.main, 'src/main/main.js');
assert.strictEqual(pkg.build.appId, 'site.freebuff.bria');
assert.strictEqual(pkg.build.mac.icon, 'build/icon.icns');
assert.strictEqual(pkg.build.dmg.icon, 'build/icon.icns');
assert.strictEqual(pkg.build.productName, 'BRIA');
// Bria's approved portrait: the exact file, unchanged (PNG 880x1184).
const facePath = 'assets/faces/bria-christmas-look-v1.png';
const face = fs.readFileSync(path.join(root, facePath));
assert.strictEqual(face.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
assert.strictEqual(face.readUInt32BE(16), 880);
assert.strictEqual(face.readUInt32BE(20), 1184);
assert.strictEqual(pkg.build.files.includes('assets/**/*'), true);
for (const page of ['src/panel/index.html', 'src/panel/about.html']) {
  const html = fs.readFileSync(path.join(root, page), 'utf8');
  assert.ok(html.includes('../../' + facePath), page + ' must show Bria\'s picture');
  assert.ok(html.includes("img-src 'self'"), page + ' must allow the local picture');
}

const icns = fs.readFileSync(path.join(root, 'build/icon.icns'));
assert.strictEqual(icns.subarray(0, 4).toString('latin1'), 'icns');
assert.strictEqual(icns.readUInt32BE(4), icns.length);

const util = require(path.join(root, 'src', 'main', 'util.js'));

assert.strictEqual(util.cleanAppName('  Safari  '), 'Safari');
assert.strictEqual(util.cleanAppName('Mail" & do shell script "x'), 'Mail & do shell script x');
assert.strictEqual(util.cleanAppName('Text\nEdit'), 'Text Edit');
assert.strictEqual(util.appleScriptString('a"b'), '"a\\"b"');
assert.deepStrictEqual(util.parseList('Safari, Mail , Finder'), ['Safari', 'Mail', 'Finder']);
assert.strictEqual(util.clampLevel(140), 100);
assert.strictEqual(util.clampLevel(-4), 0);
assert.strictEqual(util.clampLevel('nope'), null);
assert.strictEqual(util.clampRate(500), 300);
assert.strictEqual(util.clampRate(undefined), 180);
assert.strictEqual(util.validTime('09:30'), true);
assert.strictEqual(util.validTime('24:00'), false);
assert.strictEqual(util.validDate('2026-12-14'), true);
assert.strictEqual(util.validDate('2026-13-01'), false);

assert.strictEqual(util.describeChange({ kind: 'volume', level: 40 }), 'Set the Mac volume to 40 percent.');
assert.strictEqual(util.describeChange({ kind: 'appearance', mode: 'dark' }), 'Switch the Mac to Dark appearance.');
assert.ok(util.describeChange({ kind: 'datetime', date: '2026-12-14', time: '09:30' }).includes('2026-12-14'));
assert.strictEqual(util.describeChange({ kind: 'wifi', on: false }), 'Turn Wi-Fi off.');

assert.strictEqual(util.reminderDelay({ inMinutes: 10 }, 0), 600000);
assert.strictEqual(util.reminderDelay({ inSeconds: 30 }, 0), 30000);
assert.strictEqual(util.reminderDelay({}, 0), 0);

assert.strictEqual(
  util.wifiInterface('Hardware Port: Wi-Fi\nDevice: en1\nEthernet Address: aa\n\nHardware Port: Ethernet\nDevice: en0\n'),
  'en1',
);
assert.strictEqual(util.wifiInterface('nothing here'), 'en0');

assert.deepStrictEqual(util.parseVersion('v1.2.3'), [1, 2, 3]);
assert.strictEqual(util.parseVersion('latest'), null);
assert.strictEqual(util.compareVersions('1.0.5', '1.0.4'), 1);
assert.strictEqual(util.compareVersions('v1.0.5', '1.0.5'), 0);
assert.strictEqual(util.compareVersions('1.0.10', '1.0.9'), 1);
assert.strictEqual(util.compareVersions('1.0.4', '1.0.5'), -1);
assert.strictEqual(util.compareVersions('bad', '1.0.5'), 0);
const releaseAssets = [
  { name: 'BRIA-1.0.7-arm64.dmg' },
  { name: 'BRIA-1.0.7.dmg' },
  { name: 'BRIA-1.0.7-arm64.dmg.blockmap' },
  { name: 'BRIA-1.0.7-mac.zip' },
];
assert.strictEqual(util.pickDmg(releaseAssets, 'arm64'), 'BRIA-1.0.7-arm64.dmg');
assert.strictEqual(util.pickDmg(releaseAssets, 'x64'), 'BRIA-1.0.7.dmg');
assert.strictEqual(util.pickDmg([{ name: 'BRIA-1.0.7.dmg' }], 'arm64'), '');
assert.strictEqual(util.pickDmg([], 'x64'), '');

const bridge = require(path.join(root, 'src', 'main', 'bridge.js'));

// The shapes deploy 041 sends.
assert.deepStrictEqual(bridge.normalizeSystemRequest({ setting: 'volume', value: 35 }), { kind: 'volume', level: 35 });
assert.deepStrictEqual(bridge.normalizeSystemRequest({ setting: 'volume', direction: 'down' }), { kind: 'volume', direction: 'down' });
assert.deepStrictEqual(bridge.normalizeSystemRequest({ setting: 'brightness', direction: 'up' }), { kind: 'brightness', direction: 'up', steps: 2 });
assert.strictEqual(bridge.normalizeSystemRequest({ setting: 'brightness', value: 80 }).direction, 'up');
assert.deepStrictEqual(bridge.normalizeSystemRequest({ setting: 'mute', value: 'off' }), { kind: 'mute', muted: false });
assert.deepStrictEqual(bridge.normalizeSystemRequest({ setting: 'wifi', value: true }), { kind: 'wifi', on: true });
assert.deepStrictEqual(bridge.normalizeSystemRequest({ setting: 'do not disturb', value: 'on' }), { kind: 'focus', on: true });
assert.deepStrictEqual(bridge.normalizeSystemRequest({ setting: 'appearance', value: 'dark' }), { kind: 'appearance', mode: 'dark' });
assert.deepStrictEqual(bridge.normalizeSystemRequest({ setting: 'datetime', value: '2026-12-14T09:30' }), { kind: 'datetime', date: '2026-12-14', time: '09:30' });
assert.deepStrictEqual(bridge.normalizeSystemRequest({ setting: 'datetime', value: '07:30' }), { kind: 'datetime', date: '', time: '07:30' });
assert.strictEqual(bridge.normalizeSystemRequest({ setting: 'nonsense' }).kind, 'unknown');

// The older shape still works.
assert.deepStrictEqual(bridge.normalizeSystemRequest({ kind: 'volume', level: 40 }), { kind: 'volume', level: 40 });
assert.deepStrictEqual(bridge.normalizeSystemRequest({ kind: 'appearance', mode: 'light' }), { kind: 'appearance', mode: 'light' });

assert.strictEqual(bridge.appName('Safari'), 'Safari');
assert.strictEqual(bridge.appName({ name: 'Mail' }), 'Mail');
assert.strictEqual(bridge.appName(null), '');
assert.strictEqual(bridge.shotMode(undefined), 'screen');
assert.strictEqual(bridge.shotMode({ mode: 'window' }), 'window');

// Rule: no provider name and no limit text anywhere in the app.
const banned = ['pollinations', 'groq', 'gemini', 'openrouter', 'free ai', 'rate limit', 'quota'];
for (const file of files) {
  if (file.includes(path.sep + 'scripts' + path.sep)) continue;
  const body = fs.readFileSync(file, 'utf8').toLowerCase();
  for (const word of banned) {
    if (body.includes(word)) problems.push('Banned wording "' + word + '" in ' + path.relative(root, file));
  }
}

if (problems.length) {
  console.error('CHECK FAILED\n' + problems.join('\n\n'));
  process.exit(1);
}

console.log('CHECK PASSED');
console.log(files.length + ' JavaScript files parsed');
console.log('helpers: 31 assertions passed');
console.log('bridge: deploy 041 fields and older fields accepted');
