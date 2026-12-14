'use strict';

const $ = (id) => document.getElementById(id);
const statusLine = $('status');

function say(message) {
  statusLine.textContent = String(message || 'Ready');
}

function setHint(id, message) {
  const node = $(id);
  if (node) node.textContent = String(message || '');
}

/* ---------------------------------------------------------------- */
/* Screenshots                                                       */
/* ---------------------------------------------------------------- */

document.querySelectorAll('[data-shot]').forEach((button) => {
  button.addEventListener('click', async () => {
    say('Taking the picture...');
    const result = await window.bria.screenshot(button.dataset.shot);
    say(result.message || (result.ok ? 'The picture is ready.' : 'No picture.'));
  });
});

$('seeScreen').addEventListener('click', async () => {
  say('Looking at your screen...');
  const result = await window.bria.seeScreen();
  say(result.message || 'Done.');
});

let sharing = false;
$('shareToggle').addEventListener('click', async (event) => {
  sharing = !sharing;
  await window.bria.shareScreen(sharing);
  event.currentTarget.textContent = 'Screen access: ' + (sharing ? 'on' : 'off');
  event.currentTarget.classList.toggle('on', sharing);
  setHint('shotHint', sharing ? 'The red dot is on. Screen access is on until you stop it.' : 'A picture goes into the chat.');
});

/* ---------------------------------------------------------------- */
/* Voice                                                             */
/* ---------------------------------------------------------------- */

const voice = {
  on: false,
  ctx: null,
  stream: null,
  node: null,
  source: null,
  chunks: [],
  voiced: false,
  lastVoice: 0,
  pauseUntil: 0,
  rate: 1,
};

$('rate').addEventListener('input', (event) => {
  voice.rate = Number(event.target.value);
  $('rateValue').textContent = voice.rate.toFixed(1) + 'x';
});

function stopVoice() {
  voice.on = false;
  voice.chunks = [];
  if (voice.node) {
    try {
      voice.node.disconnect();
    } catch {
      /* ignore */
    }
    voice.node.onaudioprocess = null;
  }
  if (voice.source) {
    try {
      voice.source.disconnect();
    } catch {
      /* ignore */
    }
  }
  if (voice.stream) {
    voice.stream.getTracks().forEach((track) => track.stop());
  }
  if (voice.ctx) {
    voice.ctx.close().catch(() => {});
  }
  voice.node = null;
  voice.source = null;
  voice.stream = null;
  voice.ctx = null;
  $('voiceToggle').textContent = 'Start voice mode';
  $('voiceToggle').classList.remove('on');
  setHint('voiceState', 'Voice mode is off.');
  say('Voice mode is off.');
}

function collect(level) {
  if (!voice.on) return;
  if (Date.now() < voice.pauseUntil) return;
  const now = Date.now();
  if (level > 0.013) {
    voice.voiced = true;
    voice.lastVoice = now;
  }
  if (!voice.voiced) return;
  if (now - voice.lastVoice < 950) return;
  const chunks = voice.chunks.slice();
  voice.chunks = [];
  voice.voiced = false;
  const seconds = chunks.reduce((sum, chunk) => sum + chunk.length, 0) / 16000;
  if (seconds < 0.55) return;
  send(chunks);
}

async function send(chunks) {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const audio = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    audio.set(chunk, offset);
    offset += chunk.length;
  }
  voice.pauseUntil = Date.now() + 6000;
  say('Hearing you...');
  const result = await window.bria.heard(audio, navigator.language);
  if (result && result.ok) {
    say('Sent: ' + result.text);
    setHint('voiceState', 'She heard you. The answer comes in the BRIA window.');
  } else {
    say((result && result.message) || 'BRIA did not catch that.');
  }
}

$('voiceToggle').addEventListener('click', async () => {
  if (voice.on) {
    stopVoice();
    return;
  }
  say('Starting the microphone...');
  const allowed = await window.bria.permissions.askMicrophone();
  if (!allowed.ok) {
    say('Turn on the microphone for BRIA in System Settings.');
    await window.bria.permissions.open('microphone');
    return;
  }
  try {
    voice.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
    voice.ctx = new AudioContext({ sampleRate: 16000 });
    voice.source = voice.ctx.createMediaStreamSource(voice.stream);
    voice.node = voice.ctx.createScriptProcessor(4096, 1, 1);
    voice.chunks = [];
    voice.voiced = false;
    voice.node.onaudioprocess = (event) => {
      const data = event.inputBuffer.getChannelData(0);
      voice.chunks.push(new Float32Array(data));
      if (voice.chunks.length > 240) voice.chunks.shift();
      let sum = 0;
      for (let i = 0; i < data.length; i += 1) sum += data[i] * data[i];
      collect(Math.sqrt(sum / data.length));
    };
    voice.source.connect(voice.node);
    voice.node.connect(voice.ctx.destination);
    voice.on = true;
    $('voiceToggle').textContent = 'Stop voice mode';
    $('voiceToggle').classList.add('on');
    setHint('voiceState', 'Listening. Speak, then wait a moment. No tapping needed.');
    say('Listening.');
  } catch {
    say('The microphone did not start. Check the permission.');
  }
});

$('voiceWarm').addEventListener('click', async () => {
  say('Getting the offline voice model. This is a one-time download.');
  const result = await window.bria.voiceReady();
  say((result && result.message) || 'Done.');
});

/* ---------------------------------------------------------------- */
/* Apps                                                              */
/* ---------------------------------------------------------------- */

let runningApps = [];

async function refreshApps() {
  const running = await window.bria.runningApps();
  runningApps = running.apps || [];
  const list = $('appList');
  list.innerHTML = '';
  for (const name of runningApps) {
    const option = document.createElement('option');
    option.value = name;
    option.textContent = name;
    list.appendChild(option);
  }
  if (!runningApps.length) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'No open apps';
    list.appendChild(option);
  }
  if (running.needsAutomation) {
    setHint('appsHint', running.message);
  }

  const installed = await window.bria.installedApps();
  const openList = $('installList');
  openList.innerHTML = '';
  for (const name of (installed.apps || []).slice(0, 200)) {
    const option = document.createElement('option');
    option.value = name;
    option.textContent = name;
    openList.appendChild(option);
  }
}

$('quitApp').addEventListener('click', async () => {
  const name = $('appList').value;
  if (!name) return;
  say('Checking ' + name + '...');
  const result = await window.bria.quitApp(name);
  say(result.message || 'Done.');
  refreshApps();
});

$('openApp').addEventListener('click', async () => {
  const name = $('installList').value;
  if (!name) return;
  const result = await window.bria.openApp(name);
  say(result.message || 'Done.');
  refreshApps();
});

/* ---------------------------------------------------------------- */
/* Mac settings                                                      */
/* ---------------------------------------------------------------- */

$('volume').addEventListener('input', (event) => {
  $('volValue').textContent = event.target.value + '%';
});

$('volume').addEventListener('change', async (event) => {
  const result = await window.bria.changeSystem({ kind: 'volume', level: Number(event.target.value) });
  say(result.message || 'Done.');
});

$('mute').addEventListener('click', async () => {
  const result = await window.bria.changeSystem({ kind: 'mute', muted: true });
  say(result.message);
});

$('unmute').addEventListener('click', async () => {
  const result = await window.bria.changeSystem({ kind: 'mute', muted: false });
  say(result.message);
});

document.querySelectorAll('[data-bright]').forEach((button) => {
  button.addEventListener('click', async () => {
    const result = await window.bria.changeSystem({ kind: 'brightness', direction: button.dataset.bright, steps: 2 });
    say(result.message);
  });
});

$('dark').addEventListener('click', async () => {
  const result = await window.bria.changeSystem({ kind: 'appearance', mode: 'dark' });
  say(result.message);
});

$('light').addEventListener('click', async () => {
  const result = await window.bria.changeSystem({ kind: 'appearance', mode: 'light' });
  say(result.message);
});

$('wifiOn').addEventListener('click', async () => {
  const result = await window.bria.changeSystem({ kind: 'wifi', on: true });
  say(result.message);
});

$('wifiOff').addEventListener('click', async () => {
  const result = await window.bria.changeSystem({ kind: 'wifi', on: false });
  say(result.message);
});

$('focusOn').addEventListener('click', async () => {
  const result = await window.bria.changeSystem({ kind: 'focus', on: true });
  say(result.message);
});

$('setDateTime').addEventListener('click', async () => {
  const result = await window.bria.changeSystem({
    kind: 'datetime',
    date: $('date').value,
    time: $('time').value,
  });
  say(result.message);
});

/* ---------------------------------------------------------------- */
/* Reminders                                                         */
/* ---------------------------------------------------------------- */

async function refreshReminders() {
  const data = await window.bria.listReminders();
  const list = $('reminders');
  list.innerHTML = '';
  for (const item of (data.items || [])) {
    const row = document.createElement('li');
    const text = document.createElement('span');
    text.textContent = new Date(item.due).toLocaleTimeString() + ' - ' + item.text;
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.textContent = 'Clear';
    clear.addEventListener('click', async () => {
      await window.bria.clearReminder(item.id);
      refreshReminders();
    });
    row.append(text, clear);
    list.appendChild(row);
  }
}

$('setReminder').addEventListener('click', async () => {
  const minutes = Number($('reminderMinutes').value) || 10;
  const text = $('reminderText').value || 'Time is up.';
  const result = await window.bria.setReminder({ inMinutes: minutes, text, kind: 'timer' });
  say(result.message || 'Done.');
  refreshReminders();
});

$('testPing').addEventListener('click', async () => {
  const rate = Math.round(180 * voice.rate);
  await window.bria.notify({ title: 'BRIA', body: 'This is the ping. Her answer is ready.' });
  await window.bria.speak('This is the ping.', { rate });
  say('Ping played.');
});

/* ---------------------------------------------------------------- */
/* Permissions and accounts                                          */
/* ---------------------------------------------------------------- */

const PANE_LABEL = {
  screen: 'Screen Recording',
  microphone: 'Microphone',
  accessibility: 'Accessibility',
  automation: 'Automation',
};

async function refreshPermissions() {
  const state = await window.bria.permissions.status();
  const list = $('permissions');
  list.innerHTML = '';
  const rows = [
    ['screen', state.screen === 'granted'],
    ['microphone', state.microphone === 'granted'],
    ['accessibility', Boolean(state.accessibility)],
    ['automation', state.automation === 'asked-on-use'],
  ];
  for (const [key, allowed] of rows) {
    const row = document.createElement('li');
    const left = document.createElement('span');
    const dot = document.createElement('span');
    dot.className = 'dot ' + (allowed ? 'good' : 'warn');
    left.append(dot, document.createTextNode(PANE_LABEL[key]));
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = allowed ? 'Allowed' : 'Open settings';
    button.addEventListener('click', async () => {
      if (key === 'accessibility') await window.bria.permissions.askAccessibility();
      await window.bria.permissions.open(key);
      refreshPermissions();
    });
    row.append(left, button);
    list.appendChild(row);
  }
}

async function refreshAccounts() {
  const data = await window.bria.accounts.list();
  const list = $('accounts');
  list.innerHTML = '';
  for (const account of data.list) {
    const row = document.createElement('li');
    const left = document.createElement('span');
    const dot = document.createElement('span');
    dot.className = 'dot ' + (account.id === data.active ? 'good' : '');
    left.append(dot, document.createTextNode(account.name));
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = account.id === data.active ? 'Current' : 'Switch';
    button.disabled = account.id === data.active;
    button.addEventListener('click', async () => {
      await window.bria.accounts.switch(account.id);
      refreshAccounts();
      say('Switched to ' + account.name + '.');
    });
    row.append(left, button);
    list.appendChild(row);
  }
  const current = await window.bria.accounts.current();
  $('accountName').textContent = current.name || 'Account';
}

$('addAccount').addEventListener('click', async () => {
  const name = $('newAccount').value;
  const result = await window.bria.accounts.add(name);
  $('newAccount').value = '';
  if (result && result.ok) {
    say('Added ' + result.account.name + '. Sign in once in the BRIA window.');
    await window.bria.openSite();
  }
  refreshAccounts();
});

/* ---------------------------------------------------------------- */
/* Shell                                                             */
/* ---------------------------------------------------------------- */

$('openSite').addEventListener('click', () => window.bria.openSite());
$('quit').addEventListener('click', () => window.bria.quitBria());

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') window.bria.hidePanel();
});

(async function start() {
  try {
    await refreshAccounts();
    await refreshPermissions();
    await refreshApps();
    await refreshReminders();
    say('Ready');
  } catch {
    say('Some parts did not load. Open the BRIA window.');
  }
})();
