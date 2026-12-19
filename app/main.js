// Stage Command (formerly Cue Console) for Windows
// Wraps the console in a real desktop window: no address bar, no permission
// prompts for the DSAN dongles, and show views that open full screen on a
// monitor you choose.

const { app, BrowserWindow, session, screen, Menu, ipcMain, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const https = require('https');
const { autoUpdater } = require('electron-updater');
const { createFeedServer } = require('./feed-server');
const { createOscListener } = require('./osc-listener');

// Installed copies were called Cue Console. The app is now Stage Command, but its data folder keeps
// the old name so every user's settings, layouts (the page's localStorage), cached page and license
// carry over when this version installs over Cue Console. Must run before anything reads userData.
app.setPath('userData', path.join(app.getPath('appData'), 'Cue Console'));
const { createLicenseGate } = require('./licensing/electron');

// Where new versions of the console page come from. The app never depends on
// this: it always starts from a local file, and only uses the web copy once it
// has been downloaded and checked.
// Tried in order, so the custom domain wins once it is live and the Vercel
// address keeps things working until then.
const SITES = [
  'https://timer-xi-red.vercel.app/',
  'https://timer.touchstonecreativegroup.com/'
];
const PAGE = 'index.html';
const VIEW = 'view.html';

const DSAN_VENDOR = 0x0483;          // original VC-2000 dongles (HID)
const FTDI_VENDOR = 0x0403;          // VC-2000-2 dongle (two serial ports)
let mainWindow = null;

// A pop-out window may only ever be one of the app's own pages: index.html or
// view.html, from the bundled copy or the downloaded cache. Anything else is
// refused, and a web address (the remote viewer link) opens in the system browser.
function isOwnPage(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'file:') return false;
    return /^(index|view)\.html$/i.test(path.basename(decodeURIComponent(u.pathname)));
  } catch { return false; }
}

function isDsan(device) {
  return device && device.vendorId === DSAN_VENDOR;
}

// A VC-2000-2 port: FTDI chip, or anything DSAN put its name on.
function isDsanPort(port) {
  if (!port) return false;
  if (port.vendorId === FTDI_VENDOR || String(port.vendorId) === String(FTDI_VENDOR)) return true;
  const name = `${port.displayName || ''} ${port.portName || ''} ${port.serialNumber || ''}`;
  return /dsan|videoclock|perfectcue|limitimer|pc-ser/i.test(name);
}

// Escape leaves full screen, F toggles it, Ctrl+W closes the window.
function wireWindowKeys(win) {
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const key = (input.key || '').toLowerCase();

    if (key === 'escape') {
      if (win.isFullScreen()) { win.setFullScreen(false); event.preventDefault(); }
      return;
    }
    if (key === 'b' && input.control && input.shift) {
      writePrefs({ pinnedPage: true });
      clearCachedPage();
      event.preventDefault();
      app.relaunch();
      app.exit(0);
      return;
    }
    // Ctrl+Shift+L opens the license window (status, deactivate, enter a key)
    if (key === 'l' && input.control && input.shift) {
      if (licenseGate) licenseGate.openWindow();
      event.preventDefault();
      return;
    }
    if (key === 'f' && !input.control && !input.alt && !input.meta) {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
      return;
    }
    if (key === 'w' && input.control) { win.close(); event.preventDefault(); }
  });

  // Double-clicking the window also toggles full screen
  win.webContents.on('dom-ready', () => {
    win.webContents.executeJavaScript(`
      document.addEventListener('dblclick', () => {
        window.postMessage({ __cue: 'toggle-fullscreen' }, '*');
      });
      window.addEventListener('message', e => {
        if (e.data && e.data.__cue === 'toggle-fullscreen') document.title = document.title;
      });
    `).catch(() => {});
  });
}

function cacheDir() { return path.join(app.getPath('userData'), 'web'); }
function cachedPage() { return path.join(cacheDir(), PAGE); }
function cachedView() { return path.join(cacheDir(), VIEW); }
function bundledPage() { return path.join(__dirname, 'web', PAGE); }

function haveCachedPage() {
  try {
    return fs.statSync(cachedPage()).size > 10000 && fs.statSync(cachedView()).size > 2000;
  } catch { return false; }
}

// Which copy of the console to open. Cached web copy if we have one that
// passed its checks, otherwise the copy built into the app.
function pageToLoad() {
  return haveCachedPage() ? cachedPage() : bundledPage();
}

function clearCachedPage() {
  try { fs.rmSync(cacheDir(), { recursive: true, force: true }); } catch {}
}

function fetchText(url, redirects) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'Cache-Control': 'no-cache' } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if ((redirects || 0) > 4) return reject(new Error('too many redirects'));
        return resolve(fetchText(new URL(res.headers.location, url).toString(), (redirects || 0) + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('http ' + res.statusCode)); }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; if (body.length > 8e6) req.destroy(); });
      res.on('end', () => resolve(body));
    });
    req.setTimeout(12000, () => req.destroy(new Error('timed out')));
    req.on('error', reject);
  });
}

// Only accept something that really is our console, so a bad upload or a
// captive-portal login page can never replace a working app.
function looksLikeConsole(text) {
  return typeof text === 'string'
    && text.length > 40000
    && /id="win-debug"/.test(text)
    // Structural markers, not the product name: after the Cue Console to Stage
    // Command rename the name check survived only in two code comments, so
    // tidying a comment would have silently stopped every installed copy from
    // ever accepting a page update again.
    && /id="brandVer"/.test(text)
    && /const BUILD = \d+/.test(text)
    && /<\/script>/.test(text);
}

async function refreshPage() {
  let text = null, view = null, from = null, lastError = null;
  for (const site of SITES) {
    try {
      const body = await fetchText(site + PAGE + '?t=' + Date.now());
      if (!looksLikeConsole(body)) { lastError = new Error('page at ' + site + ' did not look right'); continue; }
      // Show view renders through this second page, so both have to arrive
      // together or neither is used.
      const viewBody = await fetchText(site + VIEW + '?t=' + Date.now());
      if (!/<\/script>/.test(viewBody) || viewBody.length < 4000) {
        lastError = new Error('viewer page at ' + site + ' did not look right');
        continue;
      }
      text = body; view = viewBody; from = site;
      break;
    } catch (e) { lastError = e; }
  }
  if (!text) throw lastError || new Error('no site answered');
  let current = '', currentView = '';
  try { current = fs.readFileSync(cachedPage(), 'utf8'); } catch {}
  try { currentView = fs.readFileSync(cachedView(), 'utf8'); } catch {}
  if (current === text && currentView === view) return 'same';
  fs.mkdirSync(cacheDir(), { recursive: true });
  // Icons sit beside the page, so keep a copy next to it.
  for (const name of ['icon-192.png', 'icon-512.png']) {
    try { fs.copyFileSync(path.join(__dirname, 'web', name), path.join(cacheDir(), name)); } catch {}
  }
  fs.writeFileSync(cachedView() + '.new', view, 'utf8');
  fs.renameSync(cachedView() + '.new', cachedView());
  fs.writeFileSync(cachedPage() + '.new', text, 'utf8');
  fs.renameSync(cachedPage() + '.new', cachedPage());
  logLine('console page updated from ' + from);
  return 'updated';
}

// Load the newest console page into the window that is already open. A full
// restart is not needed to pick up a page update — a reload is a second,
// where a relaunch is several and closes every pop-out.
function applyPageNow() {
  if (!mainWindow) return false;
  try {
    const page = pageToLoad();
    const search = (haveCachedPage() ? 'src=web' : 'src=app') + '&v=' + app.getVersion();
    mainWindow.loadFile(page, { search });
    logLine('reloaded into ' + page);
    return true;
  } catch (e) {
    logLine('could not reload: ' + ((e && e.message) || e));
    return false;
  }
}

let askedToRestart = false;
function startPageRefresh() {
  const run = () => {
    const prefs = readPrefs();
    if (prefs.paused || prefs.pinnedPage) return;
    refreshPage().then(result => {
      if (result !== 'updated' || askedToRestart || !mainWindow) return;
      askedToRestart = true;
      dialog.showMessageBox(mainWindow, {
        type: 'info',
        buttons: ['Reload now', 'Next time I open it'],
        defaultId: 1,
        cancelId: 1,
        title: 'Console updated',
        message: 'A newer version of the console was downloaded.',
        detail: 'Reloading takes about a second and reconnects the dongles by itself, ' +
                'but the display will blink. Mid-show, choose the second option.'
      }).then(r => {
        if (r.response === 0) applyPageNow();
      }).catch(() => {});
    }).catch(e => logLine('page refresh skipped: ' + (e && e.message)));
  };
  setTimeout(run, 5000);
  setInterval(run, 6 * 60 * 60 * 1000);
}

function createMainWindow() {

  mainWindow = new BrowserWindow({
    width: 1600,
    height: 950,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#10151C',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'web', 'icon-512.png'),
    title: 'Stage Command',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  Menu.setApplicationMenu(null);
  const page = pageToLoad();
  logLine('loading console from ' + page);
  // the page shows this next to its own build number
  const search = (haveCachedPage() ? 'src=web' : 'src=app') + '&v=' + app.getVersion();
  mainWindow.loadFile(page, { search });
  wireWindowKeys(mainWindow);

  // Pop-out and show-view windows: honour the position asked for, drop the chrome
  mainWindow.webContents.setWindowOpenHandler(({ url, features }) => {
    const get = name => {
      const m = new RegExp(name + '=(\\d+)').exec(features || '');
      return m ? Number(m[1]) : undefined;
    };
    if (!isOwnPage(url)) {
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
      logLine('blocked window.open for ' + url);
      return { action: 'deny' };
    }
    const wantsFull = /full=1/.test(url);
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        x: get('left'),
        y: get('top'),
        width: get('width') || 1280,
        height: get('height') || 720,
        backgroundColor: '#000000',
        autoHideMenuBar: true,
        frame: true,
        fullscreen: wantsFull,
        webPreferences: { contextIsolation: true, nodeIntegration: false }
      }
    };
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

function wireDevicePermissions() {
  const ses = session.defaultSession;

  // This app only ever loads its own local pages, so there is no untrusted
  // page to protect against here. Grant device access rather than filter it:
  // Electron has used more than one name for the serial device type, and a
  // filter that guesses wrong shows up as "failed to open serial port".
  ses.setDevicePermissionHandler(() => true);

  const allowed = new Set([
    'hid', 'serial', 'usb', 'fullscreen',
    'window-management', 'window-placement',   // Chrome renamed this one
    'clipboard-read', 'clipboard-sanitized-write'
  ]);

  ses.setPermissionCheckHandler((webContents, permission) => allowed.has(permission));
  ses.setPermissionRequestHandler((webContents, permission, callback) => callback(allowed.has(permission)));
}

// Registered once on the session, not once per window: two handlers answering
// the same request is what made Connect behave unpredictably.
let selectionWired = false;
function wireDeviceSelection() {
  if (selectionWired) return;
  selectionWired = true;
  const ses = session.defaultSession;

  ses.on('select-hid-device', (event, details, callback) => {
    event.preventDefault();
    const match = (details.deviceList || []).find(isDsan);
    callback(match ? match.deviceId : undefined);
  });

  // The VC-2000-2 gives two serial ports, one for the timer and one for cues.
  // Each press of Connect hands over the next one we have not used yet.
  const handed = new Set();
  ses.on('select-serial-port', (event, portList, webContents, callback) => {
    event.preventDefault();
    const list = portList || [];
    logLine('select-serial-port: ' + JSON.stringify(list));
    const ours = list.filter(isDsanPort);
    const pool = ours.length ? ours : list;
    const next = pool.find(p => !handed.has(p.portId)) || pool[0];
    if (next) handed.add(next.portId);
    logLine('handing over: ' + (next ? next.portId + ' ' + (next.displayName || next.portName || '') : 'nothing'));
    callback(next ? next.portId : '');
  });

  ses.on('serial-port-removed', (event, port) => {
    if (port && port.portId) handed.delete(port.portId);
  });
}

// A plain text log next to the app's settings, so a failing show floor can
// tell us what the app actually saw.
function logPath() {
  return path.join(app.getPath('userData'), 'cue-console.log');
}
function logLine(text) {
  try {
    require('fs').appendFileSync(logPath(), new Date().toISOString() + '  ' + text + '\n');
  } catch {}
}

// Update settings live beside the app's other data so they survive updates.
//   paused     nothing is checked or downloaded at all
//   skip       one app version that is never offered again
//   pinnedPage stay on the console page built into the app
function prefsPath() { return path.join(app.getPath('userData'), 'update-prefs.json'); }
function readPrefs() {
  try { return JSON.parse(fs.readFileSync(prefsPath(), 'utf8')) || {}; } catch { return {}; }
}
function writePrefs(next) {
  const prefs = Object.assign(readPrefs(), next || {});
  try { fs.writeFileSync(prefsPath(), JSON.stringify(prefs, null, 2), 'utf8'); } catch {}
  return prefs;
}

function startUpdates() {
  // Nothing downloads until we have decided it should.
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('update-available', info => {
    const prefs = readPrefs();
    if (prefs.paused) { logLine('update ' + info.version + ' ignored: updates paused'); return; }
    if (prefs.skip === info.version) { logLine('update ' + info.version + ' ignored: skipped'); return; }
    autoUpdater.downloadUpdate().catch(() => {});
  });

  autoUpdater.on('update-downloaded', info => {
    if (!mainWindow) return;
    dialog.showMessageBox(mainWindow, {
      type: 'info',
      buttons: ['Install now', 'Install when I close the app', 'Skip this version'],
      defaultId: 1,
      cancelId: 1,
      title: 'Update ready',
      message: `Stage Command ${info.version} is ready to install.`,
      detail: 'Installing now restarts the app. If a show is running, choose the second option. ' +
              'Skipping means this version is never offered again — later ones still are.'
    }).then(result => {
      // the second argument forces the app to start again once the installer
      // has finished; without it the app quits, installs and never comes back,
      // which looks exactly like the update having done nothing
      if (result.response === 0) {
        logLine('installing update ' + info.version);
        autoUpdater.quitAndInstall(false, true);
      }
      else if (result.response === 2) {
        writePrefs({ skip: info.version });
        autoUpdater.autoInstallOnAppQuit = false;
        logLine('skipping version ' + info.version);
      }
    }).catch(() => {});
  });

  autoUpdater.on('error', () => {});   // never interrupt a show over a failed check

  const check = () => {
    if (readPrefs().paused) return;
    autoUpdater.checkForUpdates().catch(() => {});
  };
  setTimeout(check, 8000);
  setInterval(check, 6 * 60 * 60 * 1000);
}

/* ---------- Timer feed for other show software ---------- */
const feed = createFeedServer({
  log: logLine,
  onSlides: data => {
    if (mainWindow) mainWindow.webContents.send('feed-slides', data);
  }
});

function feedPrefs() {
  const p = readPrefs();
  return { enabled: p.feedEnabled !== false, port: Number(p.feedPort) || 8787 };
}

async function startFeed() {
  const { enabled, port } = feedPrefs();
  feed.stop();
  if (!enabled) return { running: false };
  try {
    await feed.start(port);
  } catch (err) {
    logLine('feed could not start on ' + port + ': ' + ((err && err.message) || err));
    return Object.assign(feed.status(), { error: (err && err.code === 'EADDRINUSE')
      ? 'Port ' + port + ' is already in use' : ((err && err.message) || 'could not start') });
  }
  return feed.status();
}

ipcMain.handle('feed-status', () => feed.status());
ipcMain.handle('feed-config', async (e, next) => {
  writePrefs({
    feedEnabled: !(next && next.enabled === false),
    feedPort: Number(next && next.port) || 8787
  });
  return await startFeed();
});
ipcMain.on('feed-push', (e, payload) => { try { feed.broadcast(payload); } catch {} });

/* ---------- Video countdowns from playback software (Plus) ---------- */
const osc = createOscListener({
  log: logLine,
  onChange: state => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('playback', state);
  }
});

function oscPrefs() {
  const p = readPrefs();
  return {
    enabled: !!p.oscEnabled,                       // off unless asked for
    ports: Array.isArray(p.oscPorts) && p.oscPorts.length ? p.oscPorts : [53000, 7001]
  };
}

async function startOsc() {
  const { enabled, ports } = oscPrefs();
  osc.stop();
  if (!enabled) return { enabled: false, listening: [], failed: [] };
  const r = await osc.start(ports);
  return Object.assign({ enabled: true }, r);
}

ipcMain.handle('osc-status', () => {
  const { enabled, ports } = oscPrefs();
  return Object.assign({ enabled, wanted: ports }, osc.status());
});
ipcMain.handle('osc-config', async (e, next) => {
  writePrefs({
    oscEnabled: !!(next && next.enabled),
    oscPorts: (next && Array.isArray(next.ports) ? next.ports : oscPrefs().ports)
  });
  const r = await startOsc();
  return Object.assign(r, osc.status(), { enabled: oscPrefs().enabled, wanted: oscPrefs().ports });
});
ipcMain.handle('osc-monitor', (e, on) => { osc.setMonitor(!!on); return true; });
ipcMain.handle('osc-monitor-text', () => osc.monitorText());
ipcMain.handle('osc-monitor-clear', () => { osc.clearMonitor(); return true; });

ipcMain.handle('update-prefs-get', () => {
  const prefs = readPrefs();
  return { paused: !!prefs.paused, skip: prefs.skip || null, pinnedPage: !!prefs.pinnedPage,
           usingWebPage: haveCachedPage(), version: app.getVersion() };
});
ipcMain.handle('update-prefs-set', (e, next) => {
  const prefs = writePrefs({
    paused: !!(next && next.paused),
    skip: next && 'skip' in next ? next.skip : readPrefs().skip,
    pinnedPage: !!(next && next.pinnedPage)
  });
  if (!prefs.paused) autoUpdater.autoInstallOnAppQuit = true;
  logLine('update prefs: ' + JSON.stringify(prefs));
  return { paused: !!prefs.paused, skip: prefs.skip || null, pinnedPage: !!prefs.pinnedPage,
           usingWebPage: haveCachedPage(), version: app.getVersion() };
});
ipcMain.handle('update-check-now', async () => {
  if (readPrefs().paused) return { checked: false, reason: 'paused' };

  // the console page first — that is what changes most often
  let page = 'unchanged', pageError = null;
  try { page = await refreshPage(); }
  catch (e) { pageError = (e && e.message) || 'could not reach the site'; }

  // then the app itself
  let appVersion = null, appError = null;
  try {
    const r = await autoUpdater.checkForUpdates();
    appVersion = r && r.updateInfo ? r.updateInfo.version : null;
  } catch (e) { appError = (e && e.message) || 'could not reach the update server'; }

  return {
    checked: true,
    page,                                   // 'updated' | 'same' | 'unchanged'
    pageError,
    appVersion,
    appError,
    current: app.getVersion(),
    appIsNewer: !!(appVersion && appVersion !== app.getVersion())
  };
});

ipcMain.handle('apply-page-now', () => applyPageNow());

/* ---------- License ---------- */
// Stage Command needs the STAGE_COMMAND entitlement. Without a license the
// app offers a short free trial; see app/licensing/README.md.
let licenseGate = null;
let licenseAllowed = false;

ipcMain.handle('license-status', () => {
  const s = licenseGate ? licenseGate.status() : { state: 'unconfigured' };
  return Object.assign({}, s, licenseGate ? { trial: licenseGate.trialState() } : {});
});
ipcMain.handle('license-open', () => { if (licenseGate) licenseGate.openWindow(); return true; });

app.whenReady().then(() => {
  wireDevicePermissions();
  licenseGate = createLicenseGate({
    app,
    appName: 'Stage Command',
    entitlement: 'STAGE_COMMAND',
    configDir: __dirname,
    designSystemDir: path.join(__dirname, 'web', 'vendor', 'touchstone-command@0.3.0-preview.2'),
    log: logLine
  });
  licenseGate.start(() => {
    licenseAllowed = true;
    createMainWindow();
  });
  wireDeviceSelection();
  startUpdates();
  startPageRefresh();
  startFeed();
  startOsc();

  app.on('browser-window-created', (_e, win) => wireWindowKeys(win));

  app.on('web-contents-created', (_e, contents) => {
    wireDeviceSelection();
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) { shell.openExternal(url); return { action: 'deny' }; }
      return { action: 'allow' };
    });
  });

  app.on('activate', () => {
    if (licenseAllowed && BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('before-quit', () => { try { feed.stop(); } catch {} try { osc.stop(); } catch {} });
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('app-version', () => app.getVersion());

// Let the page ask which monitors exist, for the show-view picker
ipcMain.handle('list-displays', () => screen.getAllDisplays().map((d, i) => ({
  index: i,
  label: d.label || `Display ${i + 1}`,
  bounds: d.bounds,
  primary: d.id === screen.getPrimaryDisplay().id
})));
