// A small timer feed for other show software on the network.
//
//   ws://<this machine>:8787/feed   live JSON, pushed on every change
//   GET  /api/timer                 the same JSON, for anything that polls
//   GET  /api/cue                   just the cue lights, for anything that
//                                   only wants the PerfectCue
//   GET  /arrows                    the cue lights as a live page, for a
//                                   browser source or another app's window
//   POST /api/slides                a slide counter sent in by Deck Launcher
//   GET  /                          a plain status page
//
// Written against Node's own http and crypto so the app gains no dependency.

const http = require('http');
const crypto = require('crypto');
const os = require('os');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function encodeFrame(text) {
  const body = Buffer.from(text, 'utf8');
  const len = body.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  header[0] = 0x81;                       // final fragment, text
  return Buffer.concat([header, body]);
}

function controlFrame(opcode, payload) {
  const body = payload || Buffer.alloc(0);
  const header = Buffer.alloc(2);
  header[0] = 0x80 | opcode;
  header[1] = body.length;
  return Buffer.concat([header, body]);
}

// Clients send masked frames. We only care about close and ping.
function readClientFrames(buffer, onControl) {
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const opcode = buffer[offset] & 0x0f;
    const masked = (buffer[offset + 1] & 0x80) !== 0;
    let len = buffer[offset + 1] & 0x7f;
    let pos = offset + 2;
    if (len === 126) { if (pos + 2 > buffer.length) break; len = buffer.readUInt16BE(pos); pos += 2; }
    else if (len === 127) { if (pos + 8 > buffer.length) break; len = Number(buffer.readBigUInt64BE(pos)); pos += 8; }
    let mask = null;
    if (masked) { if (pos + 4 > buffer.length) break; mask = buffer.slice(pos, pos + 4); pos += 4; }
    if (pos + len > buffer.length) break;
    let payload = buffer.slice(pos, pos + len);
    if (mask) {
      payload = Buffer.from(payload);
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
    }
    onControl(opcode, payload);
    offset = pos + len;
  }
  return buffer.slice(offset);
}

function lanAddresses() {
  const out = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) out.push(net.address);
    }
  }
  return out;
}

function createFeedServer(options) {
  const opts = options || {};
  const log = opts.log || (() => {});
  const onSlides = opts.onSlides || (() => {});

  let server = null;
  let port = 0;
  const sockets = new Set();
  let latest = { remaining: null, state: 'idle', at: Date.now() };
  let slides = null;

  function sendTo(socket, text) {
    try { socket.write(encodeFrame(text)); } catch { drop(socket); }
  }
  function drop(socket) {
    sockets.delete(socket);
    try { socket.destroy(); } catch {}
  }

  function broadcast(payload) {
    latest = payload;
    if (!sockets.size) return;
    const text = JSON.stringify(payload);
    for (const socket of sockets) sendTo(socket, text);
  }

  function handleUpgrade(req, socket) {
    const key = req.headers['sec-websocket-key'];
    if (!key) { try { socket.destroy(); } catch {} return; }
    const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    socket.setNoDelay(true);
    sockets.add(socket);
    log('feed: client connected (' + sockets.size + ' now)');

    let pending = Buffer.alloc(0);
    socket.on('data', chunk => {
      pending = readClientFrames(Buffer.concat([pending, chunk]), (opcode, payload) => {
        if (opcode === 0x8) { drop(socket); log('feed: client left'); }
        else if (opcode === 0x9) { try { socket.write(controlFrame(0xA, payload)); } catch {} }
      });
    });
    socket.on('error', () => drop(socket));
    socket.on('close', () => { sockets.delete(socket); });

    sendTo(socket, JSON.stringify(latest));   // current state straight away
  }

  function handleRequest(req, res) {
    const url = (req.url || '/').split('?')[0];
    const send = (code, body, type) => {
      res.writeHead(code, {
        'Content-Type': type || 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
        'Cache-Control': 'no-store'
      });
      res.end(body);
    };

    if (req.method === 'OPTIONS') return send(204, '');

    if (url === '/api/timer' && req.method === 'GET') return send(200, JSON.stringify(latest));
    if (url === '/api/counter' && req.method === 'GET') return send(200, JSON.stringify(slides || {}));

    // Just the cue lights, for anything that only wants the PerfectCue.
    if (url === '/api/cue' && req.method === 'GET') {
      return send(200, JSON.stringify(latest.arrows || {}));
    }

    // The arrows themselves, as a page. Point a browser source, a window in
    // another app, or anything that can show a web page at this and it draws
    // the real cue lights, live, with nothing to implement at the other end.
    if (url === '/arrows' || url.startsWith('/arrows?')) {
      return send(200, arrowsPage(port), 'text/html; charset=utf-8');
    }

    if (url === '/api/slides' && req.method === 'POST') {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 1e5) req.destroy(); });
      req.on('end', () => {
        try { slides = JSON.parse(body || '{}'); onSlides(slides); } catch {}
        send(200, JSON.stringify({ ok: true }));
      });
      return;
    }

    if (url === '/' || url === '/status') {
      const where = lanAddresses().map(ip => `ws://${ip}:${port}/feed`).join('\n') || `ws://localhost:${port}/feed`;
      return send(200,
        'Cue Console feed\n\n' +
        'Connect to:\n' + where + '\n\n' +
        'Or show the arrows:\n  http://' + (lanAddresses()[0] || 'localhost') + ':' + port + '/arrows\n\n' +
        'Or poll:\n' +
        '  GET /api/timer    speaker timer, cues and video countdowns\n' +
        '  GET /api/cue      cue lights only\n' +
        '  GET /api/counter  slide counter\n\n' +
        'Listeners: ' + sockets.size + '\n' +
        'Latest: ' + JSON.stringify(latest) + '\n', 'text/plain');
    }

    send(404, JSON.stringify({ error: 'not found' }));
  }

  function start(wanted) {
    return new Promise((resolve, reject) => {
      if (server) return resolve({ port });
      const s = http.createServer(handleRequest);
      s.on('upgrade', (req, socket) => {
        if ((req.url || '').split('?')[0] === '/feed') handleUpgrade(req, socket);
        else { try { socket.destroy(); } catch {} }
      });
      s.on('error', err => { server = null; reject(err); });
      s.listen(wanted || 8787, () => {
        server = s;
        port = s.address().port;
        log('feed: listening on ' + port);
        resolve({ port });
      });
    });
  }

  function stop() {
    for (const socket of sockets) drop(socket);
    sockets.clear();
    if (server) { try { server.close(); } catch {} server = null; }
    port = 0;
  }

  return {
    start, stop, broadcast,
    status: () => ({ running: !!server, port, clients: sockets.size,
                     urls: lanAddresses().map(ip => `ws://${ip}:${port}/feed`), latest, slides })
  };
}

// The cue lights as a self-contained page: it opens the feed itself and draws
// the same arrows the console does, in whichever style the operator has
// chosen. Served so that another app, or a browser source, can show the real
// arrows without reimplementing them.
const ARROW_SHAPES = {
  classic: { box: '8 10 86 80', svg: '<polygon points="8,10 8,90 94,50"/>' },
  star:    { box: '4 4 92 90',  svg: '<polygon points="50,5 61,37 95,37 67,57 78,92 50,71 22,92 33,57 5,37 39,37"/>' },
  pointer: { box: '0 0 100 100', svg: '<text x="50" y="52" font-size="64" text-anchor="middle" dominant-baseline="central">\u{1F449}</text>' },
  chase:   { box: '0 12 98 76',
             svg: '<path d="M0 12 L28 50 L0 88 L20 88 L48 50 L20 12 Z"/>' +
                  '<path transform="translate(25,0)" d="M0 12 L28 50 L0 88 L20 88 L48 50 L20 12 Z"/>' +
                  '<path transform="translate(50,0)" d="M0 12 L28 50 L0 88 L20 88 L48 50 L20 12 Z"/>' },
  bulbs:   { box: '1 2 98 96', svg: null }   // drawn below, too long to inline twice
};

function bulbsSvg() {
  const cols = [[8,9.2,7],[22,16,6],[36,22.8,5],[50,29.6,4],[64,36.4,3],[78,43.2,2],[92,50,1]];
  let out = '';
  for (const [cx, top, count] of cols) {
    for (let i = 0; i < count; i++) {
      const cy = +(top + i * 13.6).toFixed(1);
      out += `<circle cx="${cx}" cy="${cy}" r="6.4"/>`;
    }
  }
  return out;
}

function arrowsPage(port) {
  const shapes = Object.assign({}, ARROW_SHAPES);
  shapes.bulbs = { box: ARROW_SHAPES.bulbs.box, svg: bulbsSvg() };
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Cue lights</title>
<style>
  :root{--idle:.4}
  html,body{margin:0;height:100%;background:#0B0F14;color:#DCE2E8;
    font-family:'Inter',system-ui,-apple-system,sans-serif;overflow:hidden}
  body{display:flex;align-items:center;justify-content:center}
  #wrap{display:flex;gap:4vmin;align-items:center;justify-content:center;
    width:100%;height:100%;padding:3vmin;box-sizing:border-box}
  #wrap.stacked{flex-direction:column}
  svg{flex:1;min-width:0;min-height:0;height:100%;width:100%;
    opacity:var(--idle);transition:opacity .05s linear,transform .05s ease-out,filter .05s linear}
  #back{transform:scaleX(-1)}
  /* A cue light has to be unmistakable from across a room, so a press is not
     just a change of opacity: it goes to full, grows slightly and throws a
     glow, and holds long enough to be caught out of the corner of an eye. */
  #next.lit{opacity:1;transform:scale(1.06);filter:drop-shadow(0 0 2.5vmin #3FB950)}
  #back.lit{opacity:1;transform:scaleX(-1.06) scaleY(1.06);filter:drop-shadow(0 0 2.5vmin #E3B341)}
  .next *{fill:#3FB950}
  .back *{fill:#E3B341}
  #off{position:absolute;bottom:2vmin;font-size:2vmin;color:#5A6673;letter-spacing:.1em;
    text-transform:uppercase;display:none}
  body.gone #off{display:block}
</style></head>
<body>
  <div id="wrap"><svg id="next" class="next"></svg><svg id="back" class="back"></svg></div>
  <div id="off">No connection</div>
<script>
const SHAPES = ${JSON.stringify(shapes)};
const wrap = document.getElementById('wrap');
const els = { next: document.getElementById('next'), back: document.getElementById('back') };
let style = null, seen = -1;
const timers = {};

function draw(name) {
  const s = SHAPES[name] || SHAPES.classic;
  for (const k of ['next', 'back']) {
    els[k].setAttribute('viewBox', s.box);
    els[k].innerHTML = s.svg;
  }
  style = name;
}
// The console flashes its own arrows for 160ms, which is right on a panel you
// are already watching and far too quick on a monitor across the room. This
// display holds every cue for at least a quarter of a second.
const HOLD_MIN = 280;
function flash(dir, hold) {
  const el = els[dir];
  if (!el) return;
  clearTimeout(timers[dir]);
  // restart the animation even if it is already lit, so a second press of the
  // same arrow reads as two cues rather than one long one
  el.classList.remove('lit');
  void el.offsetWidth;
  el.classList.add('lit');
  timers[dir] = setTimeout(() => el.classList.remove('lit'), Math.max(hold || 160, HOLD_MIN));
}
function apply(d) {
  const a = d && d.arrows;
  if (!a) return;
  if (a.style !== style) draw(a.style);
  wrap.classList.toggle('stacked', !!a.stacked);
  document.documentElement.style.setProperty('--idle', a.idle == null ? .4 : a.idle);
  // only fire on a press we have not already shown
  if (a.seq != null && a.seq !== seen) {
    if (seen !== -1 && a.fired) flash(a.fired, a.hold);
    seen = a.seq;
  }
}
draw('classic');

let ws = null, retry = null;
function connect() {
  clearTimeout(retry);
  try { ws = new WebSocket('ws://' + location.host + '/feed'); } catch (e) { return later(); }
  ws.onopen = () => document.body.classList.remove('gone');
  ws.onmessage = e => { try { apply(JSON.parse(e.data)); } catch (err) {} };
  ws.onclose = later;
  ws.onerror = () => { try { ws.close(); } catch (e) {} };
}
function later() { document.body.classList.add('gone'); clearTimeout(retry); retry = setTimeout(connect, 1500); }
connect();
</script></body></html>`;
}

module.exports = { createFeedServer, lanAddresses };
