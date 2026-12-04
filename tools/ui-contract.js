// UI contract for the console page (index.html): every control still does the same thing after a
// restyle.
//
// Serves this folder on a local port, opens index.html in Chrome, and for every button, tick box,
// field, menu and swatch (in the top bar, the Settings drawer and every panel): reloads the page
// from the same starting state, works that one control, and records what it did:
//   - settings it saved (localStorage),
//   - remote-link writes (fetch: method, path, body), pop-out windows (window.open),
//     messages to pop-outs (BroadcastChannel / postMessage), dongle requests (HID / serial),
//   - calls to the Windows app (window.cueApp, stubbed so its sections show),
//   - prompt / confirm / alert dialogs and the body's state classes.
// Nothing leaves this computer: fetch, window.open and the dongles are recorded, never run.
// The result is compared with tools/ui-contract.golden.json.
//
//   NODE_PATH=<a node_modules with @playwright/test> node tools/ui-contract.js [--update] [--page index.html]
//
// Uses the locally installed Chrome (Playwright channel "chrome"); nothing is downloaded.
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('@playwright/test');

const args = process.argv.slice(2);
const UPDATE = args.includes('--update');
const PAGE = args.includes('--page') ? args[args.indexOf('--page') + 1] : 'index.html';
const ROOT = path.join(__dirname, '..');
const GOLDEN = path.join(__dirname, 'ui-contract.golden.json');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json' };

// what every page load sees before the script runs: fixed time, stubbed outside world
const STUBS = () => {
  const log = (window.__log = []);
  const rec = (kind, detail) => log.push({ kind, ...detail });
  const T0 = Date.UTC(2026, 11, 4, 18, 0, 0);
  const RealDate = Date; let off = 0;
  // a frozen clock (advances only with the test) so timers and saved timestamps are repeatable
  class FakeDate extends RealDate { constructor(...a) { if (a.length) super(...a); else super(T0 + off); } static now() { return T0 + off; } }
  window.Date = FakeDate; window.__tick = (ms) => { off += ms; };
  // repeatable "random" numbers (show keys and the like)
  let seed = 42; Math.random = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const path = (u) => { try { const x = new URL(u, location.href); return x.origin === location.origin ? x.pathname + x.search : x.host + x.pathname; } catch (_) { return String(u); } };
  window.fetch = async (url, opts = {}) => {
    const p = path(url);
    if (!/^\/(vendor|index|view)/.test(p)) rec('fetch', { method: (opts.method || 'GET').toUpperCase(), url: p, body: opts.body ? String(opts.body).slice(0, 400) : undefined });
    return new Response('null', { status: 200, headers: { 'content-type': 'application/json' } });
  };
  window.open = (url, name, feat) => { rec('open', { url: path(url || ''), name: name || '' }); return { closed: false, close() {}, focus() {}, postMessage() {}, document: { title: '' }, addEventListener() {} }; };
  window.BroadcastChannel = class { constructor(n) { this.n = n; } postMessage(m) { rec('broadcast', { channel: this.n, msg: JSON.stringify(m).slice(0, 300) }); } addEventListener() {} close() {} set onmessage(_) {} };
  const dev = (api) => ({ getDevices: async () => [], getPorts: async () => [], requestDevice: async () => { rec('device', { api, call: 'request' }); return []; }, requestPort: async () => { rec('device', { api, call: 'request' }); throw new DOMException('No port selected', 'NotFoundError'); }, addEventListener() {} });
  Object.defineProperty(navigator, 'hid', { value: dev('hid') });
  Object.defineProperty(navigator, 'serial', { value: dev('serial') });
  window.getScreenDetails = async () => { rec('screens', {}); return { screens: [{ label: 'Screen 1', left: 0, top: 0, width: 1920, height: 1080, availLeft: 0, availTop: 0, availWidth: 1920, availHeight: 1080, isPrimary: true }], currentScreen: null, addEventListener() {} }; };
  const READS = new Set(['version', 'getUpdatePrefs', 'feedStatus', 'oscStatus', 'oscMonitorText', 'listDisplays']);
  const call = (name, ret) => (...a) => { if (READS.has(name)) return Promise.resolve(ret); rec('app', { call: name, args: JSON.stringify(a).slice(0, 300) }); return Promise.resolve(ret); };
  window.cueApp = {
    version: call('version', '9.9.9'), getUpdatePrefs: call('getUpdatePrefs', { paused: false }), setUpdatePrefs: call('setUpdatePrefs', {}),
    checkNow: call('checkNow', { result: 'same' }), applyPageNow: call('applyPageNow', true), listDisplays: call('listDisplays', []),
    feedStatus: call('feedStatus', { on: true, port: 8787, urls: ['ws://127.0.0.1:8787/feed'] }), feedConfig: call('feedConfig', {}), feedPush: () => {}, onSlides: () => {},
    oscStatus: call('oscStatus', { on: false, ports: [53000, 7001] }), oscConfig: call('oscConfig', {}), oscMonitor: call('oscMonitor', {}), oscMonitorText: call('oscMonitorText', ''), oscMonitorClear: call('oscMonitorClear', {}), onPlayback: () => {},
  };
  // calls made while the page starts aren't what a control did
  window.__startLen = () => log.length;
  window.prompt = (m) => { rec('dialog', { type: 'prompt', text: String(m).slice(0, 160) }); return 'Test'; };
  window.confirm = (m) => { rec('dialog', { type: 'confirm', text: String(m).slice(0, 160) }); return true; };
  window.alert = (m) => { rec('dialog', { type: 'alert', text: String(m).slice(0, 160) }); };
  navigator.clipboard && Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => rec('clipboard', { text: String(t).slice(0, 200) }) } });
  document.execCommand = (c) => { rec('execCommand', { cmd: c }); return true; };
};

// every control, with a stable key and what to do with it
const LIST = () => {
  const keyOf = (el) => {
    if (el.id) return `#${el.id}`;
    const attrs = ['data-a', 'data-prog', 'data-k', 'data-color', 'data-target', 'data-slot', 'data-el', 'data-win']
      .filter((a) => el.hasAttribute(a)).map((a) => `[${a}="${el.getAttribute(a)}"]`).join('');
    const win = el.closest('.win') ? `${el.closest('.win').id} ` : el.closest('#drawer') ? 'drawer ' : el.closest('#bar') ? 'bar ' : '';
    const cls = [...el.classList].filter((c) => !/^(on|sel|lit|active|ghost|primary|tiny|tc-.*)$/.test(c))[0];
    const txt = (el.getAttribute('title') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30);
    return `${win}${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}${attrs}${attrs ? '' : ` "${txt}"`}`;
  };
  const out = [];
  const seen = new Set();
  document.querySelectorAll('button, input, select, textarea, [role="button"], [data-action]').forEach((el) => {
    if (el.type === 'file' || el.closest('#rlStage') || el.closest('#rlInspector') || el.closest('#rlElements') || el.closest('#dock')) return;   // generated per element: covered by the builder checks
    let k = keyOf(el);
    while (seen.has(k)) k += "'";
    seen.add(k);
    el.setAttribute('data-contract', k);
    out.push({ key: k, tag: el.tagName.toLowerCase(), type: el.type || '', options: el.tagName === 'SELECT' ? [...el.options].map((o) => o.value) : null, value: el.value });
  });
  return out;
};

const ACT = async ({ key, tag, type, options }) => {
  const el = document.querySelector(`[data-contract="${CSS.escape(key)}"]`);
  if (!el) return 'missing';
  const fire = (t) => el.dispatchEvent(new Event(t, { bubbles: true }));
  if (tag === 'select') {
    const cur = el.value, next = options.find((v) => v !== cur && v !== '') ?? options[options.length - 1];
    el.value = next; fire('input'); fire('change');
  } else if (type === 'checkbox' || type === 'radio') el.click();
  else if (type === 'range' || type === 'number') { el.value = String(Math.min(+el.max || 99, (+el.min || 0) + 7)); fire('input'); fire('change'); }
  else if (type === 'color') { el.value = '#123456'; fire('input'); fire('change'); }
  else if (tag === 'input' || tag === 'textarea') {
    el.value = 'Contract test'; fire('input'); fire('change');
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  } else el.click();
  return 'ok';
};

const SNAP = () => {
  const ls = {};
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); ls[k] = localStorage.getItem(k); }
  // what's on screen: each panel (shown / minimised, where, how big), the drawer, the dock, chosen buttons
  const wins = {};
  document.querySelectorAll('.win').forEach((w) => {
    const st = w.style;
    wins[w.id] = [w.style.display === 'none' ? 'hidden' : 'shown', w.classList.contains('clear') ? 'clear' : '', w.classList.contains('active') ? 'active' : '', st.left, st.top, st.width, st.height].join(' ').replace(/\s+/g, ' ').trim();
  });
  const chosen = [...document.querySelectorAll('.prog.on, .swatch.on, #winMenu input:checked')].map((e) => e.dataset.prog || e.dataset.color || e.dataset.win || e.id || e.textContent.trim()).sort().join(',');
  return { ls, body: [...document.body.classList].filter((c) => c !== 'dragging').sort().join(' '),
    ui: JSON.stringify({ wins, drawer: document.getElementById('drawer').classList.contains('on'), menu: (document.getElementById('winMenu') || {}).className || '',
      dock: [...document.querySelectorAll('#dock button')].map((b) => b.textContent.trim()), chosen }) };
};

function serve() {
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]);
    if (p === '/') p = '/index.html';
    const f = path.join(ROOT, p);
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

// numbers that are times, and long generated ids, vary run to run
const norm = (s) => String(s).replace(/127\.0\.0\.1:\d+/g, '<local>').replace(/1[7-9]\d{11}/g, '<time>').replace(/\b[a-z0-9]{8,}-[a-z0-9-]{4,}\b/gi, '<id>');
function diff(before, after) {
  const out = {};
  for (const k of new Set([...Object.keys(before.ls), ...Object.keys(after.ls)])) {
    if (before.ls[k] === after.ls[k]) continue;
    let a = before.ls[k], b = after.ls[k];
    try { const ja = JSON.parse(a || 'null'), jb = JSON.parse(b || 'null');
      if (ja && jb && typeof ja === 'object' && typeof jb === 'object' && !Array.isArray(jb)) {
        const ch = {}; for (const kk of new Set([...Object.keys(ja), ...Object.keys(jb)])) if (JSON.stringify(ja[kk]) !== JSON.stringify(jb[kk])) ch[kk] = norm(JSON.stringify(jb[kk]) ?? 'removed').slice(0, 200);
        out[`ls:${k}`] = ch; continue;
      } } catch (_) {}
    out[`ls:${k}`] = b == null ? 'removed' : norm(b).slice(0, 200);
  }
  if (before.body !== after.body) out.body = after.body;
  if (before.ui !== after.ui) {
    const a = JSON.parse(before.ui), b = JSON.parse(after.ui), ch = {};
    for (const k of Object.keys(b)) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) {
      if (k === 'wins') { for (const w of Object.keys(b.wins)) if (a.wins[w] !== b.wins[w]) ch[`win:${w}`] = b.wins[w]; }
      else ch[k] = b[k];
    }
    if (Object.keys(ch).length) out.ui = ch;
  }
  return out;
}

(async () => {
  const srv = await serve();
  const url = `http://127.0.0.1:${srv.address().port}/${PAGE}`;
  const browser = await chromium.launch({ channel: 'chrome' });
  const errors = [];
  // every control starts in a fresh profile (empty storage), so nothing carries over
  let ctx = null, page = null;
  const load = async () => {
    if (ctx) await ctx.close().catch(() => {});
    ctx = await browser.newContext({ viewport: { width: 1600, height: 950 } });
    await ctx.addInitScript(STUBS);
    page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url);
    await page.waitForFunction(() => document.readyState === 'complete');
    await page.waitForTimeout(400);
  };
  await load();
  const controls = await page.evaluate(LIST);
  const result = {};
  for (const c of controls) {
    await load();
    await page.evaluate(LIST);
    const before = await page.evaluate(SNAP);
    const start = await page.evaluate(() => window.__log.length);
    const urlBefore = page.url();
    let how, eff;
    try {
      how = await page.evaluate(ACT, c);
      await page.evaluate(() => window.__tick(1500));
      await page.waitForTimeout(250);
      const after = await page.evaluate(SNAP);
      const calls = (await page.evaluate((s) => window.__log.slice(s), start)).map((x) => norm(JSON.stringify(x)));
      eff = diff(before, after);
      if (calls.length) eff.calls = [...new Set(calls)];
    } catch (e) {
      if (!/context was destroyed|navigation/i.test(e.message)) throw e;
      await page.waitForLoadState('load').catch(() => {});
      how = 'ok';
      eff = { navigates: page.url() === urlBefore ? 'reload' : norm(new URL(page.url()).pathname + new URL(page.url()).search) };
    }
    result[c.key] = how === 'missing' ? 'MISSING' : (Object.keys(eff).length ? eff : 'no visible effect');
  }
  await ctx.close().catch(() => {});
  await browser.close();
  srv.close();

  const keys = Object.keys(result).sort();
  const sorted = Object.fromEntries(keys.map((k) => [k, result[k]]));
  if (errors.length) console.log(`page errors:\n  ${[...new Set(errors)].join('\n  ')}`);
  if (UPDATE || !fs.existsSync(GOLDEN)) {
    fs.writeFileSync(GOLDEN, JSON.stringify(sorted, null, 1) + '\n');
    console.log(`ui-contract: golden written (${keys.length} controls) → ${path.relative(ROOT, GOLDEN)}`);
    return;
  }
  const golden = JSON.parse(fs.readFileSync(GOLDEN, 'utf8'));
  const problems = [];
  for (const k of Object.keys(golden)) {
    if (!(k in sorted)) problems.push(`missing control: ${k}`);
    else if (JSON.stringify(golden[k]) !== JSON.stringify(sorted[k])) {
      const a = JSON.stringify(golden[k]), b = JSON.stringify(sorted[k]);
      let i = 0; while (i < a.length && a[i] === b[i]) i++;
      problems.push(`changed: ${k}\n    was: …${a.slice(Math.max(0, i - 60), i + 140)}\n    now: …${b.slice(Math.max(0, i - 60), i + 140)}`);
    }
  }
  for (const k of keys) if (!(k in golden)) problems.push(`new control (not in golden): ${k}`);
  console.log(`ui-contract: ${keys.length} controls checked, ${problems.length} differences`);
  if (problems.length) { console.log(problems.join('\n')); process.exit(1); }
})().catch((e) => { console.error('ui-contract FAILED:', e.stack || e.message); process.exit(1); });
