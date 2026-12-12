// Electron side of Touchstone Command licensing: the license window (with the
// click-to-agree agreement), the optional free trial, and the start-up gate.
//
// Use from an app's main.js:
//
//   const { createLicenseGate } = require('./licensing/electron');
//   const gate = createLicenseGate({ app, appName: 'Stage Command', entitlement: 'STAGE_COMMAND',
//                                    trialMinutes: 5, log: logLine });
//   app.whenReady().then(() => gate.start(() => createMainWindow()));
//
// gate.start() opens the app straight away when the saved license checks out
// (no internet needed), and shows the license window otherwise.

'use strict';

const { BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');
const fs = require('fs');
const { createLicensing } = require('./core');

const AGREEMENT_FILE = path.join(__dirname, 'agreement.txt');

function readConfig(baseDir, packaged) {
  // TC_LICENSE_CONFIG points a developer or test run at another config file
  // (for example a test Keygen account). Installed builds use the bundled one.
  const candidates = [path.join(baseDir, 'license-config.json'), path.join(__dirname, '..', 'license-config.json')];
  // Never honoured in an installed build, or anyone could point it at their
  // own server and key.
  if (process.env.TC_LICENSE_CONFIG && !packaged) candidates.unshift(process.env.TC_LICENSE_CONFIG);
  for (const p of candidates) {
    try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch {}
  }
  return {};
}

function readAgreement() {
  let text = '';
  try { text = fs.readFileSync(AGREEMENT_FILE, 'utf8'); } catch {}
  const m = /^Agreement version:\s*(\S+)/mi.exec(text);
  return { text, version: m ? m[1] : 'unversioned' };
}

function createLicenseGate(opts) {
  const { app } = opts;
  const appName = opts.appName;
  const config = Object.assign(readConfig(opts.configDir || path.join(__dirname, '..'), app.isPackaged), opts.config || {});
  const log = opts.log || (() => {});
  // The app's pinned copy of the Touchstone Command design system, e.g.
  // <app>/web/vendor/touchstone-command@0.3.0-preview.2. The license window
  // loads its fonts, tokens and components from there.
  const designSystemDir = opts.designSystemDir || null;
  if (!designSystemDir) log('[license] no designSystemDir given: the license window will be unstyled');
  const trialMinutes = opts.trialMinutes != null ? opts.trialMinutes : (config.trialMinutes || 0);

  // recovered: the app's own watchdog restarted it after a crash, mid-show.
  // That restart must never wait on a license window or a network check.
  const recovered = !!opts.recovered;
  const dataDir = path.join(app.getPath('userData'), 'license');

  const lic = createLicensing({
    appName,
    entitlement: opts.entitlement,
    config,
    dataDir,
    appVersion: app.getVersion(),
    log
  });

  let win = null;
  let onAllowed = null;
  let appOpened = false;
  let trialTimer = null;
  let trialEndsAt = null;
  let trialOver = false;

  /* ----- "Was running a moment ago": lets a crash restart skip the check ----- */
  // While the app is open it touches alive.json every few minutes. A crash
  // restart (opts.recovered) opens straight away only if that file is recent,
  // so passing --recovered by hand on a later day does not bypass the license.
  const ALIVE_FILE = path.join(dataDir, 'alive.json');
  const ALIVE_EVERY = 5 * 60 * 1000;
  const ALIVE_WINDOW = 20 * 60 * 1000;
  function touchAlive() {
    try { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(ALIVE_FILE, JSON.stringify({ at: Date.now() })); } catch {}
  }
  function wasRunningRecently() {
    try {
      const at = JSON.parse(fs.readFileSync(ALIVE_FILE, 'utf8')).at;
      return typeof at === 'number' && Date.now() - at >= 0 && Date.now() - at < ALIVE_WINDOW;
    } catch { return false; }
  }

  function openApp(reason) {
    if (appOpened) return;
    appOpened = true;
    log(`[license] opening ${appName} (${reason})`);
    touchAlive();
    const timer = setInterval(touchAlive, ALIVE_EVERY);
    if (timer.unref) timer.unref();
    try { onAllowed && onAllowed(); } catch (e) { log('[license] app failed to open: ' + e.message); }
  }

  function showWindow(mode) {
    if (win && !win.isDestroyed()) { win.show(); win.focus(); win.webContents.send('license-mode', mode || 'manage'); return; }
    win = new BrowserWindow({
      width: 720,
      height: 780,
      minWidth: 560,
      minHeight: 620,
      title: appName + ' — License',
      show: false,
      autoHideMenuBar: true,
      resizable: true,
      alwaysOnTop: !!trialOver,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        preload: path.join(__dirname, 'preload.js')
      }
    });
    win.setMenu(null);
    const query = { mode: mode || 'start' };
    if (designSystemDir) query.ds = pathToFileURL(designSystemDir).href;
    win.once('ready-to-show', () => { if (win && !win.isDestroyed()) win.show(); });
    win.loadFile(path.join(__dirname, 'license.html'), { query });
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^(https?:|mailto:)/i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    win.on('closed', () => {
      win = null;
      // Closed the window without a license and with no app open: nothing
      // else would keep the process alive in a useful way, so quit.
      if (!appOpened) app.quit();
    });
  }

  /* ----- Trial: the app runs, then covers itself until a key is entered ----- */

  const COVER_ID = '__tc_license_cover';
  function coverAllWindows() {
    // design-system tokens where the page has them (Stage Command, Deck Command); the values after each
    // comma are only for a page that doesn't load tokens.css
    const css = `#${COVER_ID}{position:fixed;inset:0;z-index:2147483647;
      background:var(--tc-color-surface-canvas,#10151C);color:var(--tc-color-text-primary,#E8EDF3);
      display:flex;align-items:center;justify-content:center;flex-direction:column;gap:var(--tc-space-3,12px);
      font:var(--tc-text-heading-md,600 22px/1.4 system-ui,sans-serif);text-align:center;padding:var(--tc-space-8,32px)}
      #${COVER_ID} small{font:var(--tc-text-body,400 15px/1.5 system-ui,sans-serif);color:var(--tc-color-text-secondary,#9AA7B5)}`;
    const js = `(() => { if (document.getElementById('${COVER_ID}')) return;
      const d = document.createElement('div'); d.id = '${COVER_ID}';
      d.innerHTML = 'The ${appName.replace(/'/g, '')} free trial has ended.<small>Enter a license key to keep going. Press Ctrl+Shift+L to open the license window.</small>';
      document.documentElement.appendChild(d); })();`;
    for (const w of BrowserWindow.getAllWindows()) {
      if (w === win || w.isDestroyed()) continue;
      w.webContents.insertCSS(css).catch(() => {});
      w.webContents.executeJavaScript(js).catch(() => {});
    }
  }
  function uncoverAllWindows() {
    for (const w of BrowserWindow.getAllWindows()) {
      if (w === win || w.isDestroyed()) continue;
      w.webContents.executeJavaScript(`(() => { const d = document.getElementById('${COVER_ID}'); if (d) d.remove(); })();`).catch(() => {});
    }
  }

  function startTrial() {
    if (!trialMinutes) return false;
    trialEndsAt = Date.now() + trialMinutes * 60000;
    log(`[license] trial started for ${trialMinutes} minute(s)`);
    clearTimeout(trialTimer);
    trialTimer = setTimeout(() => {
      trialOver = true;
      log('[license] trial ended');
      coverAllWindows();
      showWindow('trial-ended');
    }, trialMinutes * 60000);
    return true;
  }

  // Windows opened after the trial ran out (show views, pop-outs) get covered too.
  app.on('browser-window-created', (_e, w) => {
    if (!trialOver) return;
    w.webContents.on('did-finish-load', () => { if (trialOver && w !== win) coverAllWindows(); });
  });

  function licensed() {
    const s = lic.status();
    return s.state === 'licensed' || s.state === 'grace';
  }

  /* ----- What the license window can ask for ----- */

  ipcMain.handle('tc-license:info', () => {
    const a = readAgreement();
    return {
      appName,
      appVersion: app.getVersion(),
      agreement: a.text,
      agreementVersion: a.version,
      trialMinutes,
      trialAvailable: !!trialMinutes && !appOpened && !trialOver,
      trialOver,
      status: lic.status(),
      buyUrl: config.buyUrl || 'https://touchstonecommand.com',
      supportEmail: config.supportEmail || 'hello@touchstonecommand.com'
    };
  });

  ipcMain.handle('tc-license:activate', async (_e, { key, name, email, agreed, agreementVersion }) => {
    try {
      const current = readAgreement();
      if (agreementVersion !== current.version) throw new Error('The agreement changed. Please review it again.');
      const s = await lic.activate(key, { name, email, agreed, agreementVersion });
      if (s.state === 'licensed' || s.state === 'grace') {
        clearTimeout(trialTimer);
        if (trialOver) { trialOver = false; uncoverAllWindows(); }
        openApp('activated');
        setTimeout(() => { if (win && !win.isDestroyed()) win.close(); }, 1600);
      }
      return { ok: true, status: s };
    } catch (e) {
      log('[license] activation failed: ' + (e.code || '') + ' ' + e.message);
      return { ok: false, error: e.message, code: e.code || null };
    }
  });

  ipcMain.handle('tc-license:trial', () => {
    if (appOpened || trialOver || !startTrial()) return { ok: false };
    openApp('trial');
    setTimeout(() => { if (win && !win.isDestroyed()) win.close(); }, 200);
    return { ok: true, endsAt: trialEndsAt };
  });

  ipcMain.handle('tc-license:refresh', async () => lic.refresh());

  ipcMain.handle('tc-license:deactivate', async () => {
    const r = await dialog.showMessageBox(win || undefined, {
      type: 'warning',
      buttons: ['Deactivate', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: 'Deactivate this computer',
      message: `Remove the ${appName} license from this computer?`,
      detail: 'Use this before moving the license to another computer. The app keeps running until you close it, ' +
              'but will ask for a key next time it opens.'
    });
    if (r.response !== 0) return { ok: false, cancelled: true };
    try { return { ok: true, status: await lic.deactivate() }; }
    catch (e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle('tc-license:quit', () => { app.quit(); });

  /* ----- Start-up ----- */

  function start(allowed) {
    onAllowed = allowed;
    const s = lic.status();
    log(`[license] start-up status: ${s.state}${s.reason ? ' (' + s.reason + ')' : ''}`);

    if (s.state === 'unconfigured') {
      // Developer runs (npm start) work without Keygen set up. An installed
      // build with no license settings refuses to start, so a missing config
      // can never ship as a free copy.
      if (!app.isPackaged) { openApp('licensing not configured — dev run'); return; }
      dialog.showErrorBox(appName, 'This build has no license settings. Please download the app again from touchstonecommand.com.');
      app.quit();
      return;
    }

    // Renew quietly in the background; never block or close anything.
    const renewInBackground = () => {
      lic.refresh().then(n => log(`[license] background check: ${n.state}`)).catch(() => {});
      const t = setInterval(() => lic.refresh().catch(() => {}), 6 * 60 * 60 * 1000);
      if (t.unref) t.unref();
    };

    // A crash restart goes straight back to the show: no license window, no
    // warning dialog, no waiting on the network, whatever the license state.
    if (recovered && wasRunningRecently()) {
      openApp(`crash restart, license check skipped (status ${s.state})`);
      renewInBackground();
      return;
    }

    if (s.state === 'licensed' || s.state === 'grace') {
      // A grace-period warning is shown before the app opens, never on top of
      // a running show. Nothing stops during this session either way.
      if (s.state === 'grace' && s.message) {
        dialog.showMessageBox({ type: 'warning', title: appName + ' license', message: s.message,
          detail: 'Connect to the internet to renew. Nothing will stop during this session.', buttons: ['Continue'] })
          .catch(() => {})
          .then(() => openApp('grace'));
      } else {
        openApp(s.state);
      }
      renewInBackground();
      return;
    }

    // unlicensed or locked: try once online (the license may simply need
    // renewing), then show the license window.
    lic.refresh().then(n => {
      if (n.state === 'licensed' || n.state === 'grace') openApp('renewed at start-up');
      else showWindow('start');
    }).catch(() => showWindow('start'));
  }

  return {
    start,
    openWindow: () => showWindow('manage'),
    status: () => lic.status(),
    isLicensed: licensed,
    trialState: () => ({ inTrial: !!trialEndsAt && !trialOver && !licensed(), endsAt: trialEndsAt, over: trialOver }),
    licensing: lic
  };
}

module.exports = { createLicenseGate };
