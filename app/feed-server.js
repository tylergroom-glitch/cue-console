// A small timer feed for other show software on the network.
//
//   ws://<this machine>:8787/feed   live JSON, pushed on every change
//   GET  /api/timer                 the same JSON, for anything that polls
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
        'Cue Console timer feed\n\n' +
        'Connect to:\n' + where + '\n\n' +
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

module.exports = { createFeedServer, lanAddresses };
