'use strict';

/* The update line in the app panel and in the About BRIA window. */

(function () {
  const status = document.getElementById('updateStatus');
  const row = document.getElementById('updateRow');
  const button = document.getElementById('updateMe');
  const hint = document.getElementById('updateHint');
  const versionLine = document.getElementById('aboutVersion');
  if (!status || !row || !button) return;

  if (versionLine && window.bria && window.bria.version) {
    versionLine.textContent = 'Version ' + window.bria.version;
  }

  function setStatus(text, kind) {
    status.textContent = String(text || '');
    status.className = 'update-status' + (kind ? ' ' + kind : '');
  }

  function showResult(result) {
    if (!result || !result.ok) {
      row.hidden = true;
      hint.textContent = '';
      setStatus((result && result.message) || 'Could not check for updates. Check the internet and try again.');
      return;
    }
    if (result.update) {
      setStatus('Update ready: BRIA ' + result.latest + ' is available.', 'ready');
      row.hidden = false;
      hint.textContent = 'Open the file, then drag BRIA to Applications.';
      return;
    }
    row.hidden = true;
    hint.textContent = '';
    setStatus('BRIA is up to date.', 'good');
  }

  async function check() {
    row.hidden = true;
    hint.textContent = '';
    setStatus('Checking for updates...');
    let result;
    try {
      result = await window.bria.checkUpdate();
    } catch {
      result = { ok: false, message: 'Could not check for updates. Check the internet and try again.' };
    }
    showResult(result);
  }

  button.addEventListener('click', async () => {
    row.hidden = true;
    hint.textContent = '';
    setStatus('Opening the download...');
    let result;
    try {
      result = await window.bria.openUpdate();
    } catch {
      result = { ok: false, message: 'BRIA could not open the download in the browser.' };
    }
    if (result && result.ok && result.update) {
      setStatus('Update ready: BRIA ' + result.latest + ' is available.', 'ready');
      hint.textContent = (result.file ? result.file + ' is downloading. ' : '') + 'Open the file and drag BRIA to Applications.';
      row.hidden = false;
      return;
    }
    if (result && result.ok && result.update === false) {
      row.hidden = true;
      hint.textContent = '';
      setStatus('BRIA is up to date.', 'good');
      return;
    }
    setStatus((result && result.message) || 'BRIA could not open the download in the browser.');
    row.hidden = false;
  });

  check();
})();
