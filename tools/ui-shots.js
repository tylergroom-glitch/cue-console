// Screenshots of the console and its outputs, for review.   node tools/ui-shots.js <outDir> [prefix]
// Same stubs idea as ui-contract.js: nothing leaves this computer, the clock is fixed.
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('@playwright/test');
const ROOT = path.join(__dirname, '..');
const out = path.resolve(process.argv[2] || 'shots'), prefix = process.argv[3] || 'shot';
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json' };
const STUBS = () => {
  const T0 = Date.UTC(2026, 11, 4, 18, 41, 7); const RD = Date;
  window.Date = class extends RD { constructor(...a) { if (a.length) super(...a); else super(T0 + (performance.now() | 0)); } static now() { return T0 + (performance.now() | 0); } };
  window.fetch = async () => new Response('null', { status: 200 });
  window.open = () => ({ closed: false, close() {}, focus() {}, postMessage() {} });
  const dev = { getDevices: async () => [], getPorts: async () => [], requestDevice: async () => [], requestPort: async () => { throw new Error('x'); }, addEventListener() {} };
  Object.defineProperty(navigator, 'hid', { value: dev }); Object.defineProperty(navigator, 'serial', { value: dev });
};
const SHOTS = [
  ['console', 'index.html', null],
  ['settings', 'index.html', async (p) => { await p.click('#settingsBtn'); await p.waitForTimeout(400); }],
  ['settings-console', 'index.html', async (p) => { await p.click('#settingsBtn'); await p.click('#setTab-console'); await p.waitForTimeout(400); }],
  ['settings-console-app', 'index.html', async (p) => { await p.click('#settingsBtn'); await p.click('#setTab-console'); await p.evaluate(() => { document.getElementById('grpUpdates').style.display = ''; }); await p.waitForTimeout(400); }],
  ['settings-connections', 'index.html', async (p) => { await p.click('#settingsBtn'); await p.click('#setTab-conn'); await p.waitForTimeout(400); }],
  // as in the desktop app, where all three connection sections can show at once
  ['settings-connections-app', 'index.html', async (p) => { await p.click('#settingsBtn'); await p.click('#setTab-conn'); await p.evaluate(() => ['grpOsc', 'grpFeed', 'grpUpdates'].forEach(id => { document.getElementById(id).style.display = ''; })); await p.waitForTimeout(400); }],
  ['windows-menu', 'index.html', async (p) => { await p.click('#winMenuBtn button'); await p.waitForTimeout(300); }],
  ['message-live', 'index.html', async (p) => { await p.fill('#msgText', 'Wrap up in two minutes'); await p.click('#msgSend'); await p.waitForTimeout(300); }],
  ['output-timer', 'index.html?panel=timer', null],
  ['output-combo', 'index.html?panel=combo', null],
  ['output-clock', 'index.html?panel=clock', null],
  ['output-view', 'view.html?local=1', null],
  // the builder on the Backstage screen, and the Backstage and Stage windows fed by a live console
  ['builder-backstage', 'index.html', async (p) => { await p.selectOption('#rlTarget', 'backstage'); await p.waitForTimeout(400); }],
  ['output-backstage', 'index.html', async () => 'view.html?local=1&screen=backstage'],
  ['output-stage', 'index.html', async (p) => { await p.selectOption('#rlTarget', 'show'); return 'view.html?local=1'; }],
];
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
    const f = path.join(ROOT, p);
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/`;
  const browser = await chromium.launch({ channel: 'chrome' });
  for (const [name, url, act] of SHOTS) {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 950 } });
    await ctx.addInitScript(STUBS);
    const p = await ctx.newPage();
    await p.goto(base + url); await p.waitForTimeout(900);
    let shot = p;
    const then = act ? await act(p).catch((e) => console.log(`  ${name}: ${e.message.split('\n')[0]}`)) : null;
    if (typeof then === 'string') {   // a second window, fed by the console page over the channel
      shot = await ctx.newPage(); await shot.goto(base + then); await shot.waitForTimeout(1500);
    }
    await shot.screenshot({ path: path.join(out, `${prefix}-${name}.png`) });
    await ctx.close();
  }
  await browser.close(); srv.close();
  console.log(`${SHOTS.length} screenshots → ${out}`);
})().catch((e) => { console.error(e); process.exit(1); });
