// License window: agreement, activation and the license status page.
// Talks to the main process only through window.tcLicense (preload.js).
(() => {
  const $ = id => document.getElementById(id);
  let info = null;
  let mode = new URLSearchParams(location.search).get('mode') || 'start';

  // Agreement text: "# " and "## " lines are headings, "1. " and "- " lines
  // are list items, everything else is a paragraph. textContent only.
  function render(text, into) {
    into.textContent = '';
    let list = null;
    for (const raw of String(text || '').split('\n')) {
      const line = raw.trimEnd();
      if (!line) { list = null; continue; }
      let m;
      if ((m = line.match(/^(#{1,2}) (.*)$/))) {
        list = null;
        const h = document.createElement(m[1].length === 1 ? 'h2' : 'h3');
        h.textContent = m[2];
        into.appendChild(h);
      } else if ((m = line.match(/^(\d+)\. (.*)$/)) || (m = line.match(/^(-) (.*)$/))) {
        const tag = m[1] === '-' ? 'ul' : 'ol';
        if (!list || list.tagName.toLowerCase() !== tag) { list = document.createElement(tag); into.appendChild(list); }
        const li = document.createElement('li');
        li.textContent = m[2];
        list.appendChild(li);
      } else {
        list = null;
        const p = document.createElement('p');
        p.textContent = line;
        into.appendChild(p);
      }
    }
  }

  // kind: '' (plain), 'ok', 'warn' or 'bad'. Tones add the matching icon.
  function notice(text, kind) {
    const tone = { ok: 'success', warn: 'warning', bad: 'error' }[kind];
    if (tone) $('notice').dataset.tone = tone; else delete $('notice').dataset.tone;
    $('noticeText').textContent = text || '';
    $('notice').hidden = !text;
  }

  function row(label, value) {
    const dt = document.createElement('dt'); dt.textContent = label;
    const dd = document.createElement('dd');
    if (value instanceof Node) dd.appendChild(value); else dd.textContent = value == null || value === '' ? '—' : value;
    $('statusGrid').append(dt, dd);
  }

  function fmtDate(iso) {
    if (!iso) return null;
    return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function statusField(state) {
    const tone = { licensed: 'success', grace: 'warning' }[state] || 'error';
    const f = document.createElement('div');
    f.className = 'tc-field';
    f.dataset.tone = tone;
    const p = document.createElement('p');
    p.className = 'tc-field__message';
    p.textContent = { licensed: 'Active', grace: 'Grace period', locked: 'Not active', unlicensed: 'Not active' }[state] || state;
    f.appendChild(p);
    return f;
  }

  function renderManage(s) {
    $('statusGrid').textContent = '';
    row('Status', statusField(s.state));
    row('Key', s.keyHint);
    row('Includes', (s.entitlements || []).map(c => c.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, m => m.toUpperCase())).join(', '));
    row('License ends', fmtDate(s.expiresAt) || 'No end date');
    row('Renew online by', fmtDate(s.fileExpiresAt));
    if (s.acceptance) row('Agreement', `Version ${s.acceptance.agreementVersion}, accepted by ${s.acceptance.name} on ${fmtDate(s.acceptance.acceptedAt)}`);
    if (s.message) notice(s.message, s.state === 'licensed' ? '' : s.state === 'grace' ? 'warn' : 'bad');
  }

  function show(which) {
    $('activate').hidden = which !== 'activate';
    $('manage').hidden = which !== 'manage';
  }

  function updateActivateButton() {
    const ready = $('agree').checked && $('name').value.trim() && /.+@.+\..+/.test($('email').value.trim()) && $('key').value.trim().length >= 8;
    $('activateBtn').disabled = !ready;
  }

  function unlockAgreeIfScrolled() {
    const a = $('agreement');
    if (a.scrollTop + a.clientHeight >= a.scrollHeight - 24) {
      $('agree').disabled = false;
      $('scrollHint').hidden = true;
    }
  }

  async function load() {
    info = await window.tcLicense.info();
    document.title = info.appName + ' — License';
    $('title').textContent = info.appName + ' license';
    $('subtitle').textContent = 'Version ' + info.appVersion;
    render(info.agreement || 'Agreement text is missing from this build.', $('agreement'));
    render(info.agreement || '', $('agreementView'));
    $('agreeVersion').textContent = info.agreementVersion;
    $('draftNotice').hidden = !/DRAFT FOR ATTORNEY REVIEW/.test(info.agreement || '');

    const s = info.status;
    const isLicensed = s.state === 'licensed' || s.state === 'grace';
    if (isLicensed && mode !== 'trial-ended') {
      show('manage'); notice(''); renderManage(s); return;
    }

    show('activate');
    if (s.acceptance) { $('name').value = s.acceptance.name || ''; $('email').value = s.acceptance.email || ''; }
    if (mode === 'trial-ended' || info.trialOver) notice(`The ${info.trialMinutes}-minute trial has ended. Enter a license key to keep going.`, 'warn');
    else if (s.state === 'locked' && s.message) notice(s.message, 'bad');
    else notice('');

    if (info.trialAvailable) {
      $('trialBtn').hidden = false;
      $('trialBtn').textContent = `Try free for ${info.trialMinutes} minutes`;
    } else $('trialBtn').hidden = true;

    requestAnimationFrame(unlockAgreeIfScrolled);
    updateActivateButton();
  }

  $('agreement').addEventListener('scroll', unlockAgreeIfScrolled);
  for (const id of ['agree', 'name', 'email', 'key']) $(id).addEventListener('input', updateActivateButton);
  $('key').addEventListener('keydown', e => { if (e.key === 'Enter' && !$('activateBtn').disabled) $('activateBtn').click(); });

  $('activateBtn').addEventListener('click', async () => {
    $('activateBtn').disabled = true;
    $('activateBtn').setAttribute('aria-busy', 'true');
    $('activateBtn').textContent = 'Activating…';
    notice('');
    const r = await window.tcLicense.activate({
      key: $('key').value.trim(),
      name: $('name').value.trim(),
      email: $('email').value.trim(),
      agreed: $('agree').checked,
      agreementVersion: info.agreementVersion
    });
    $('activateBtn').removeAttribute('aria-busy');
    $('activateBtn').textContent = 'Agree and activate';
    if (r.ok && (r.status.state === 'licensed' || r.status.state === 'grace')) {
      show('manage'); renderManage(r.status);
      notice('Activated. Opening ' + info.appName + '…', 'ok');
    } else {
      notice(r.error || (r.status && r.status.message) || 'That key could not be activated.', 'bad');
      updateActivateButton();
    }
  });

  $('trialBtn').addEventListener('click', async () => {
    $('trialBtn').disabled = true;
    const r = await window.tcLicense.trial();
    if (!r.ok) { notice('The trial is not available.', 'bad'); $('trialBtn').disabled = false; }
  });

  $('buyLink').addEventListener('click', e => { e.preventDefault(); window.open(info.buyUrl); });
  $('quitBtn').addEventListener('click', () => window.tcLicense.quit());
  $('closeBtn').addEventListener('click', () => window.close());

  $('checkBtn').addEventListener('click', async () => {
    $('checkBtn').disabled = true;
    $('checkBtn').setAttribute('aria-busy', 'true');
    notice('Checking…');
    const s = await window.tcLicense.refresh();
    $('checkBtn').disabled = false;
    $('checkBtn').removeAttribute('aria-busy');
    notice('');
    renderManage(s);
    if (!s.message) notice('License checked.', 'ok');
  });

  $('deactivateBtn').addEventListener('click', async () => {
    const r = await window.tcLicense.deactivate();
    if (r.cancelled) return;
    if (!r.ok) { notice(r.error, 'bad'); return; }
    notice('This computer was deactivated. You can now activate the key on another computer.', 'ok');
    mode = 'start'; info.trialAvailable = false;
    show('activate');
  });

  $('showAgreementBtn').addEventListener('click', () => {
    const v = $('agreementView');
    v.hidden = !v.hidden;
    $('showAgreementBtn').setAttribute('aria-expanded', String(!v.hidden));
  });

  window.tcLicense.onMode(m => { mode = m; load(); });
  load();
})();
