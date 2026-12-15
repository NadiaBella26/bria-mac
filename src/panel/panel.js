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

const DEFAULT_GAIN = 2.7;

function savedGain() {
  try {
    const value = Number(localStorage.getItem('bria-mic-gain'));
    if (Number.isFinite(value) && value >= 1 && value <= 5) return value;
  } catch {
    /* use the default */
  }
  return DEFAULT_GAIN;
}

const voice = {
  on: false,
  starting: false,
  pausedForSpeech: false,
  nativeSpeaking: false,
  ctx: null,
  stream: null,
  node: null,
  source: null,
  gain: null,
  compressor: null,
  silent: null,
  chunks: [],
  voiced: false,
  lastVoice: 0,
  pauseUntil: 0,
  rate: 1,
  micGain: savedGain(),
  level: 0,
  peak: 0,
  meterFrame: 0,
};

$('rate').addEventListener('input', (event) => {
  voice.rate = Number(event.target.value);
  $('rateValue').textContent = voice.rate.toFixed(1) + 'x';
});

$('micGain').value = String(voice.micGain);
$('gainValue').textContent = voice.micGain.toFixed(1) + 'x';
$('micGain').addEventListener('input', (event) => {
  voice.micGain = Number(event.target.value);
  $('gainValue').textContent = voice.micGain.toFixed(1) + 'x';
  if (voice.gain) voice.gain.gain.value = voice.micGain;
  try {
    localStorage.setItem('bria-mic-gain', String(voice.micGain));
  } catch {
    /* the slider still works for this run */
  }
});

function teardownVoice() {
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
  for (const node of [voice.source, voice.gain, voice.compressor, voice.silent]) {
    if (!node) continue;
    try {
      node.disconnect();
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
  if (voice.meterFrame) cancelAnimationFrame(voice.meterFrame);
  voice.node = null;
  voice.source = null;
  voice.gain = null;
  voice.compressor = null;
  voice.silent = null;
  voice.stream = null;
  voice.ctx = null;
  voice.level = 0;
  voice.peak = 0;
  voice.meterFrame = 0;
  $('micLevel').style.width = '0%';
  $('micMeter').setAttribute('aria-valuenow', '0');
}

function setListening(on) {
  try {
    if (window.bria.setListening) window.bria.setListening(Boolean(on));
  } catch {
    /* ignore */
  }
}

function stopVoice() {
  voice.pausedForSpeech = false;
  teardownVoice();
  setListening(false);
  $('voiceToggle').textContent = 'Start voice mode';
  $('voiceToggle').classList.remove('on');
  setHint('voiceState', 'Voice mode is off.');
  say('Voice mode is off.');
}

function collect(level) {
  if (!voice.on) return;
  if (Date.now() < voice.pauseUntil) return;
  const now = Date.now();
  if (level > 0.006) {
    voice.voiced = true;
    voice.lastVoice = now;
  }
  if (!voice.voiced) return;
  if (now - voice.lastVoice < 800) return;
  const chunks = voice.chunks.slice();
  voice.chunks = [];
  voice.voiced = false;
  const seconds = chunks.reduce((sum, chunk) => sum + chunk.length, 0) / 16000;
  if (seconds < 0.4) return;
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

function drawMeter() {
  if (!voice.on) return;
  const percent = Math.max(0, Math.min(100, Math.round(Math.sqrt(voice.level) * 150)));
  $('micLevel').style.width = percent + '%';
  $('micMeter').setAttribute('aria-valuenow', String(percent));
  voice.meterFrame = requestAnimationFrame(drawMeter);
}

async function startVoice() {
  if (voice.on || voice.starting) return;
  voice.starting = true;
  try {
    if (voice.nativeSpeaking) {
      voice.pausedForSpeech = true;
      setHint('voiceState', 'Paused while BRIA speaks.');
      return;
    }
    say('Starting the microphone...');
    const allowed = await window.bria.permissions.askMicrophone();
    if (!allowed || !allowed.ok) {
      voice.pausedForSpeech = false;
      say('Turn on the microphone for BRIA in System Settings.');
      await window.bria.permissions.open('microphone');
      return;
    }
    if (voice.on) return;
    if (voice.nativeSpeaking) {
      voice.pausedForSpeech = true;
      setHint('voiceState', 'Paused while BRIA speaks.');
      return;
    }
    teardownVoice();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        googAutoGainControl: true,
        googAutoGainControl2: true,
        googNoiseSuppression: true,
        googHighpassFilter: false,
      },
    });
    voice.stream = stream;
    if (voice.nativeSpeaking) {
      voice.pausedForSpeech = true;
      teardownVoice();
      setListening(false);
      setHint('voiceState', 'Paused while BRIA speaks.');
      return;
    }
    voice.ctx = new AudioContext({ sampleRate: 16000 });
    voice.source = voice.ctx.createMediaStreamSource(voice.stream);
    voice.gain = voice.ctx.createGain();
    voice.gain.gain.value = voice.micGain;
    voice.compressor = voice.ctx.createDynamicsCompressor();
    voice.compressor.threshold.value = -10;
    voice.compressor.knee.value = 12;
    voice.compressor.ratio.value = 6;
    voice.compressor.attack.value = 0.003;
    voice.compressor.release.value = 0.25;
    voice.node = voice.ctx.createScriptProcessor(4096, 1, 1);
    voice.silent = voice.ctx.createGain();
    voice.silent.gain.value = 0;
    voice.chunks = [];
    voice.voiced = false;
    voice.level = 0;
    voice.peak = 0;
    voice.pauseUntil = 0;
    voice.node.onaudioprocess = (event) => {
      const raw = event.inputBuffer.getChannelData(0);
      const data = new Float32Array(raw.length);
      let sum = 0;
      let peak = 0;
      for (let i = 0; i < raw.length; i += 1) {
        const value = Math.max(-1, Math.min(1, raw[i]));
        data[i] = value;
        sum += value * value;
        if (Math.abs(value) > peak) peak = Math.abs(value);
      }
      voice.chunks.push(data);
      if (voice.chunks.length > 240) voice.chunks.shift();
      voice.level = Math.sqrt(sum / data.length);
      voice.peak = peak;
      collect(voice.level);
    };
    voice.source.connect(voice.gain);
    voice.gain.connect(voice.compressor);
    voice.compressor.connect(voice.node);
    voice.node.connect(voice.silent);
    voice.silent.connect(voice.ctx.destination);
    voice.on = true;
    voice.pausedForSpeech = false;
    setListening(true);
    $('voiceToggle').textContent = 'Stop voice mode';
    $('voiceToggle').classList.add('on');
    setHint('voiceState', 'Listening. The sensitivity slider sets the boost. No tapping needed.');
    say('Listening.');
    drawMeter();
  } catch {
    teardownVoice();
    voice.pausedForSpeech = false;
    setListening(false);
    say('The microphone did not start. Check the permission.');
  } finally {
    voice.starting = false;
  }
}

$('voiceToggle').addEventListener('click', async () => {
  if (voice.on) {
    stopVoice();
    return;
  }
  if (voice.starting) return;
  if (voice.pausedForSpeech && voice.nativeSpeaking) {
    stopVoice();
    return;
  }
  await startVoice();
});

// Close the microphone while the Mac voice speaks. Reopen it when the voice
// finishes if voice mode was on.
if (window.bria.onSpeaking) {
  window.bria.onSpeaking((speaking) => {
    voice.nativeSpeaking = Boolean(speaking);
    if (voice.nativeSpeaking) {
      if (voice.on || voice.starting) {
        voice.pausedForSpeech = true;
        teardownVoice();
        setListening(false);
        $('voiceToggle').textContent = 'Start voice mode';
        $('voiceToggle').classList.remove('on');
        setHint('voiceState', 'Paused while BRIA speaks.');
      }
      return;
    }
    if (voice.pausedForSpeech) {
      voice.pausedForSpeech = false;
      startVoice();
    }
  });
}

$('testVoice').addEventListener('click', async () => {
  say('Testing the voice...');
  const result = await window.bria.speak('This is BRIA. My voice is ready.', { rate: Math.round(180 * voice.rate), test: true });
  say(result.ok ? 'The test line played. If you did not hear it, turn up the Mac volume.' : (result.message || 'The voice did not play.'));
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
