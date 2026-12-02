// Listens for OSC from video playback software and works out how long is left
// on the clip that is playing.
//
// OSC arrives over UDP, which a browser cannot receive, so this lives in the
// app rather than the page. One socket per port; whichever program is sending
// is recognised from the addresses it uses.
//
//   Mitti      /mitti/cueTimeLeft "hh:mm:ss:ff"  — remaining, sent directly
//   Millumin   /millumin/selectedLayer/media/time [elapsed, duration]
//   Resolume   /composition/layers/N/clips/M/transport/position (0..1)
//
// Written against Node's own dgram, so the app gains no dependency.

const dgram = require('dgram');

/* ---------- OSC decoding ---------- */

function readString(buf, pos) {
  let end = pos;
  while (end < buf.length && buf[end] !== 0) end++;
  const text = buf.toString('utf8', pos, end);
  return { text, next: pos + Math.ceil((end - pos + 1) / 4) * 4 };
}

function decodeMessage(buf) {
  if (!buf.length || buf[0] !== 0x2f) return null;          // must start with '/'
  const addr = readString(buf, 0);
  if (addr.next >= buf.length) return { address: addr.text, args: [] };
  const tags = readString(buf, addr.next);
  if (!tags.text.startsWith(',')) return { address: addr.text, args: [] };

  const args = [];
  let pos = tags.next;
  for (const tag of tags.text.slice(1)) {
    try {
      if (tag === 'i') { args.push(buf.readInt32BE(pos)); pos += 4; }
      else if (tag === 'f') { args.push(buf.readFloatBE(pos)); pos += 4; }
      else if (tag === 'd') { args.push(buf.readDoubleBE(pos)); pos += 8; }
      else if (tag === 'h') { args.push(Number(buf.readBigInt64BE(pos))); pos += 8; }
      else if (tag === 's' || tag === 'S') { const r = readString(buf, pos); args.push(r.text); pos = r.next; }
      else if (tag === 'b') { const len = buf.readInt32BE(pos); pos += 4 + Math.ceil(len / 4) * 4; args.push('<blob>'); }
      else if (tag === 'T') args.push(true);
      else if (tag === 'F') args.push(false);
      else if (tag === 'N') args.push(null);
      else if (tag === 'I') args.push(Infinity);
      // anything else: stop rather than misread the rest
      else break;
    } catch { break; }
  }
  return { address: addr.text, args };
}

function decodePacket(buf, out) {
  if (buf.length >= 8 && buf.toString('utf8', 0, 7) === '#bundle') {
    let pos = 16;                                            // past '#bundle\0' and the timetag
    while (pos + 4 <= buf.length) {
      const size = buf.readInt32BE(pos);
      pos += 4;
      if (size <= 0 || pos + size > buf.length) break;
      decodePacket(buf.slice(pos, pos + size), out);
      pos += size;
    }
    return out;
  }
  const msg = decodeMessage(buf);
  if (msg) out.push(msg);
  return out;
}

/* ---------- turning messages into a countdown ---------- */

// "hh:mm:ss:ff" or "mm:ss" or "hh:mm:ss.ms" -> seconds
function parseClock(text, fps) {
  if (typeof text === 'number') return text;
  if (typeof text !== 'string') return null;
  const clean = text.trim().replace(/^[-+]/, '');
  const sign = text.trim().startsWith('-') ? -1 : 1;
  const parts = clean.split(/[:.]/).map(Number);
  if (parts.some(n => Number.isNaN(n))) return null;
  let seconds = 0;
  if (parts.length === 4) {
    seconds = parts[0] * 3600 + parts[1] * 60 + parts[2] + parts[3] / (fps || 30);
  } else if (parts.length === 3) {
    seconds = parts[0] * 3600 + parts[1] * 60 + parts[2];
  } else if (parts.length === 2) {
    seconds = parts[0] * 60 + parts[1];
  } else if (parts.length === 1) {
    seconds = parts[0];
  } else return null;
  return sign * seconds;
}

function createOscListener(options) {
  const opts = options || {};
  const log = opts.log || (() => {});
  const onChange = opts.onChange || (() => {});

  const sockets = new Map();                 // port -> socket
  let monitor = false;
  const recent = [];                         // raw messages, for mapping a rig

  // What is playing, as far as we can tell.
  let state = {
    source: null,            // mitti | millumin | resolume
    clip: null,
    nextClip: null,
    remaining: null,         // seconds
    duration: null,
    elapsed: null,
    playing: false,
    layer: null,
    at: 0,
    stale: true
  };

  // Resolume sends position as a fraction, and duration separately if at all,
  // so keep what we learn per layer and combine.
  const resolume = new Map();                // layer -> { position, duration, name, at }

  function publish(changed) {
    state.at = Date.now();
    state.stale = false;
    if (changed) onChange(Object.assign({}, state));
  }

  function note(address, args, from) {
    if (!monitor) return;
    recent.unshift(`${new Date().toTimeString().slice(0, 8)}  ${from}  ${address}  ${JSON.stringify(args)}`);
    if (recent.length > 120) recent.length = 120;
  }

  function handle(address, args, from) {
    note(address, args, from);
    const a0 = args[0];

    /* ---- Mitti ---- */
    if (address === '/mitti/cueTimeLeft') {
      const left = parseClock(a0, opts.fps);
      if (left == null) return;
      state.source = 'mitti';
      state.remaining = left;
      state.playing = left > 0;
      publish(true);
      return;
    }
    if (address === '/mitti/cueTimeElapsed') {
      const el = parseClock(a0, opts.fps);
      if (el != null) { state.source = 'mitti'; state.elapsed = el; publish(false); }
      return;
    }
    if (address === '/mitti/currentCueTRT') {
      const total = parseClock(a0, opts.fps);
      if (total != null) { state.source = 'mitti'; state.duration = total; publish(false); }
      return;
    }
    if (address === '/mitti/currentCueName') {
      state.source = 'mitti'; state.clip = String(a0 == null ? '' : a0); publish(true); return;
    }
    if (address === '/mitti/nextCueName') {
      state.source = 'mitti'; state.nextClip = String(a0 == null ? '' : a0); publish(true); return;
    }
    if (address === '/mitti/togglePlay') {
      state.source = 'mitti'; state.playing = !!a0; publish(true); return;
    }

    /* ---- Millumin ---- */
    if (address.startsWith('/millumin/')) {
      state.source = 'millumin';
      const layerMatch = address.match(/\/layer:([^/]+)\//);
      if (layerMatch) state.layer = decodeURIComponent(layerMatch[1]);

      if (/\/media\/time$/.test(address)) {
        const elapsed = Number(args[0]);
        const duration = args.length > 1 ? Number(args[1]) : state.duration;
        if (Number.isFinite(elapsed)) {
          state.elapsed = elapsed;
          if (Number.isFinite(duration) && duration > 0) {
            state.duration = duration;
            state.remaining = Math.max(0, duration - elapsed);
          }
          state.playing = true;
          publish(true);
        }
        return;
      }
      if (/mediaStarted$/.test(address)) {
        state.clip = args.length > 1 ? String(args[1]) : state.clip;
        if (args.length > 2 && Number.isFinite(Number(args[2]))) {
          state.duration = Number(args[2]);
          state.remaining = state.duration;
        }
        state.elapsed = 0;
        state.playing = true;
        publish(true);
        return;
      }
      if (/mediaPaused$/.test(address)) { state.playing = false; publish(true); return; }
      if (/mediaStopped$/.test(address)) {
        state.playing = false; state.remaining = null; state.elapsed = null;
        publish(true); return;
      }
      return;
    }

    /* ---- Resolume ---- */
    if (address.startsWith('/composition/layers/')) {
      const layer = Number((address.match(/\/layers\/(\d+)/) || [])[1]);
      if (!Number.isFinite(layer)) return;
      const entry = resolume.get(layer) || {};

      if (/\/transport\/position$/.test(address) && Number.isFinite(Number(a0))) {
        entry.position = Number(a0);
        entry.at = Date.now();
      } else if (/duration/i.test(address) && Number.isFinite(Number(a0))) {
        // Resolume reports duration in milliseconds on some builds
        const d = Number(a0);
        entry.duration = d > 10000 ? d / 1000 : d;
      } else if (/\/name$/.test(address) && typeof a0 === 'string') {
        entry.name = a0;
      } else if (/\/connect(ed)?$/.test(address)) {
        entry.connected = !!a0;
      } else {
        return;                                   // not a message we use
      }

      resolume.set(layer, entry);
      // the most recently moving layer is the one worth counting down
      let best = null;
      for (const [n, e] of resolume) {
        if (e.position == null) continue;
        if (!best || (e.at || 0) > (resolume.get(best).at || 0)) best = n;
      }
      if (best == null) return;
      const e = resolume.get(best);
      state.source = 'resolume';
      state.layer = 'Layer ' + best;
      if (e.name) state.clip = e.name;
      if (Number.isFinite(e.duration) && e.duration > 0) {
        state.duration = e.duration;
        state.elapsed = e.position * e.duration;
        state.remaining = Math.max(0, e.duration - state.elapsed);
      } else {
        // no duration yet: at least report progress
        state.duration = null;
        state.elapsed = null;
        state.remaining = null;
      }
      state.progress = e.position;
      state.playing = true;
      publish(true);
      return;
    }
  }

  function listen(port) {
    return new Promise((resolve, reject) => {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      sock.on('error', err => {
        sockets.delete(port);
        try { sock.close(); } catch {}
        reject(err);
      });
      sock.on('message', (msg, rinfo) => {
        try {
          for (const m of decodePacket(msg, [])) handle(m.address, m.args, rinfo.address);
        } catch (e) { log('osc: could not read a packet — ' + ((e && e.message) || e)); }
      });
      sock.bind(port, () => { sockets.set(port, sock); log('osc: listening on ' + port); resolve(port); });
    });
  }

  async function start(ports) {
    stop();
    // dedupe: the socket allows re-binding, so a repeated port would make
    // every packet count twice
    const asked = (ports && ports.length ? ports : [53000, 7001])
      .map(Number).filter(n => Number.isInteger(n) && n > 0 && n < 65536);
    const wanted = [...new Set(asked)].slice(0, 4);
    const ok = [], failed = [];
    for (const port of wanted) {
      try { await listen(port); ok.push(port); }
      catch (e) { failed.push({ port, reason: (e && e.code === 'EADDRINUSE') ? 'in use' : ((e && e.message) || 'failed') }); }
    }
    return { listening: ok, failed };
  }

  function stop() {
    for (const [, sock] of sockets) { try { sock.close(); } catch {} }
    sockets.clear();
  }

  // Nothing heard for a while means playback stopped or the link dropped.
  setInterval(() => {
    if (!state.stale && Date.now() - state.at > 4000) {
      state.stale = true;
      state.playing = false;
      onChange(Object.assign({}, state));
    }
  }, 1000);

  return {
    start, stop,
    status: () => ({ ports: [...sockets.keys()], state: Object.assign({}, state) }),
    setMonitor: on => { monitor = !!on; if (!on) recent.length = 0; },
    monitorText: () => recent.join('\n'),
    clearMonitor: () => { recent.length = 0; },
    // exposed for tests
    _handle: handle,
    _decode: buf => decodePacket(buf, []),
    _parseClock: parseClock
  };
}

module.exports = { createOscListener, decodePacket, parseClock };
