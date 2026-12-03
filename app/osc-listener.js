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

// Which Resolume layer an address refers to, or null when it is not about a
// layer at all. "selectedlayer" is its own key because Resolume sends both
// that and the numbered layer, usually with the same value.
function resolumeLayer(address) {
  const m = address.match(/^\/composition\/layers\/(\d+)\//);
  if (m) return Number(m[1]);
  if (address.startsWith('/composition/selectedlayer/')) return 'selected';
  return null;
}

// Where the playhead is, as a fraction of the clip.
//
// The address depends on the Resolume version and on which controls are set
// to output, so all the shapes seen in the wild are accepted:
//
//   /composition/layers/1/position                        (Resolume 7)
//   /composition/selectedlayer/position                   (Resolume 7)
//   /composition/layers/1/clips/1/transport/position
//
// A geometry position such as .../video/position/x must not match, hence the
// anchored pattern rather than a loose search for "position".
function isResolumePlayhead(address) {
  return /^\/composition\/(?:layers\/\d+|selectedlayer)\/(?:clips\/\d+\/)?(?:transport\/)?position$/
    .test(address);
}

// Slop, in seconds, on when a packet's arrival is timestamped. Used to work
// out how long a measurement window has to be before the length derived from
// it is worth showing.
const ARRIVAL_SLOP = 0.012;

// How long a Resolume clip is, in seconds.
//
// Builds disagree about whether a reported duration is seconds or
// milliseconds, and the address it arrives on varies too, so rather than
// guess from the magnitude we check it against the length measured from how
// fast the playhead is moving. Whichever reading the measurement agrees with
// is the one in the right unit; with no reported duration the measurement
// stands on its own, which is what makes the countdown work on a rig that
// reports no duration at all.
function resolumeLength(entry) {
  const reported = Number.isFinite(entry.reported) && entry.reported > 0 ? entry.reported : null;
  // an untrusted measurement is still useful for settling the units of a
  // reported duration, but never on its own
  const rough = Number.isFinite(entry.measured) && entry.measured > 0 ? entry.measured : null;
  const measured = entry.trusted ? rough : null;
  if (reported == null) return measured;
  if (rough == null) {
    // Nothing to check against yet. Show video runs in minutes, so an
    // hour-plus reading is far more likely milliseconds than a long clip.
    // Either way the measurement corrects it within a second or two.
    return reported > 3600 ? reported / 1000 : reported;
  }
  const close = (a, b) => Math.abs(a - b) / b < 0.2;
  if (close(reported, rough)) return reported;             // seconds
  if (close(reported / 1000, rough)) return reported / 1000; // milliseconds
  return measured;                                         // reported value makes no sense
}

function createOscListener(options) {
  const opts = options || {};
  const log = opts.log || (() => {});
  const onChange = opts.onChange || (() => {});

  const sockets = new Map();                 // port -> socket
  let monitor = false;
  const recent = [];                         // raw messages, for mapping a rig

  // A show can have a primary and a backup playback machine, so what is
  // playing is tracked per sender rather than collapsed into one answer.
  // The key is the sending machine plus the port it arrived on: two machines
  // both pointed at 53000 stay apart, and one machine feeding two ports can
  // be split into two countdowns if that is how the rig is wired.
  const feeds = new Map();                   // "ip:port" -> feed
  const FEED_FORGET_MS = 10 * 60 * 1000;     // a machine gone this long drops off the list

  function blankFeed(key, address, port) {
    return {
      key,
      address,                 // the sending machine
      port,                    // the port it reached us on
      source: null,            // mitti | millumin | resolume
      clip: null,
      nextClip: null,
      remaining: null,         // seconds
      duration: null,
      elapsed: null,
      playing: false,
      // running | paused | stopped | idle — so a screen can say what happened
      // rather than simply dropping the number
      status: 'idle',
      layer: null,
      progress: null,
      at: 0,
      firstSeen: Date.now(),
      stale: true,
      // Resolume sends position as a fraction, and duration separately if at
      // all, so keep what we learn per layer and combine. Per feed, because
      // two Resolume machines have unrelated layer numbering.
      resolume: new Map()      // layer -> { position, duration, name, at }
    };
  }

  // Which program sent this, worked out from the namespace it uses. Returns
  // null for anything we do not read, so a lighting desk or a phone running
  // TouchOSC on the same port never turns into a countdown.
  function programFor(address) {
    if (address.startsWith('/mitti/')) return 'mitti';
    if (address.startsWith('/millumin/')) return 'millumin';
    if (address.startsWith('/composition/')) return 'resolume';
    return null;
  }

  // Keyed by program as well as machine and port: Mitti and Millumin running
  // on one Mac, both pointed at 53000, are two separate countdowns and must
  // not overwrite each other.
  function feedFor(address, port, program) {
    const key = `${address}:${port}:${program}`;
    let feed = feeds.get(key);
    if (!feed) {
      feed = blankFeed(key, address, port);
      feed.source = program;
      feeds.set(key, feed);
      log(`osc: new feed — ${program} on ${address}:${port}`);
    }
    return feed;
  }

  // The internal Resolume map would not survive the trip to the page, and
  // nothing out there needs it.
  function publicFeed(feed) {
    const copy = Object.assign({}, feed);
    delete copy.resolume;
    delete copy.motion;
    return copy;
  }

  // Oldest first, so a slot set to follow "whatever shows up" keeps the same
  // machine for the life of the session rather than reshuffling.
  function feedList() {
    return [...feeds.values()]
      .sort((a, b) => a.firstSeen - b.firstSeen)
      .map(publicFeed);
  }

  // Whichever feed is most worth looking at, for callers that want just one.
  function primaryFeed() {
    const all = [...feeds.values()].sort((a, b) => a.firstSeen - b.firstSeen);
    return all.find(f => !f.stale && f.remaining != null) || all.find(f => !f.stale) || all[0] || null;
  }

  function emit() {
    const primary = primaryFeed();
    onChange({ feeds: feedList(), state: primary ? publicFeed(primary) : null });
  }

  // A value that has stopped changing is paused, not running. This matters
  // beyond the label: a countdown that keeps ticking down locally while the
  // clip is held is actively lying, and both Mitti and Resolume keep sending
  // the same number while paused rather than saying so.
  const STILL_MS = 750;
  function markMotion(feed, channel, value, now) {
    feed.motion = feed.motion || {};
    if (feed.motion[channel] !== value) {
      feed.motion[channel] = value;
      feed.lastMoved = now;
      feed.status = 'running';
      feed.playing = true;
    } else if (now - (feed.lastMoved || now) > STILL_MS) {
      feed.status = 'paused';
      feed.playing = false;
    }
  }

  function publish(feed, changed) {
    feed.at = Date.now();
    feed.stale = false;
    if (changed) emit();
  }

  function note(address, args, from) {
    if (!monitor) return;
    recent.unshift(`${new Date().toTimeString().slice(0, 8)}  ${from}  ${address}  ${JSON.stringify(args)}`);
    if (recent.length > 120) recent.length = 120;
  }

  function handle(address, args, from, port) {
    note(address, args, from);
    const a0 = args[0];
    const program = programFor(address);
    if (!program) return;                     // nothing we read; no feed for it
    const feed = feedFor(from == null ? 'unknown' : from, port == null ? 0 : port, program);
    const state = feed;                       // the feed *is* this sender's state
    const resolume = feed.resolume;

    /* ---- Mitti ---- */
    if (address === '/mitti/cueTimeLeft') {
      const left = parseClock(a0, opts.fps);
      if (left == null) return;
      state.source = 'mitti';
      // Mitti writes time remaining the way a countdown clock displays it —
      // "-00:00:24:18" means 24 seconds to go, not minus 24 seconds. Taking
      // the sign literally left the countdown pinned at zero and never
      // running, because "playing" was read from it.
      state.remaining = Math.abs(left);
      markMotion(state, 'remaining', state.remaining, Date.now());
      if (state.remaining <= 0) { state.playing = false; state.status = 'stopped'; }
      publish(feed, true);
      return;
    }
    // Mitti sends this constantly while a clip runs. It is the most direct
    // evidence that playback is moving, so it feeds the running/paused test
    // alongside the clock.
    if (address === '/mitti/playhead') {
      const v = Number(a0);
      if (Number.isFinite(v)) {
        state.source = 'mitti';
        markMotion(state, 'playhead', v, Date.now());
        publish(feed, false);
      }
      return;
    }
    if (address === '/mitti/cueTimeElapsed') {
      const el = parseClock(a0, opts.fps);
      if (el != null) { state.source = 'mitti'; state.elapsed = Math.abs(el); publish(feed, false); }
      return;
    }
    if (address === '/mitti/currentCueTRT') {
      const total = parseClock(a0, opts.fps);
      if (total != null) { state.source = 'mitti'; state.duration = Math.abs(total); publish(feed, false); }
      return;
    }
    if (address === '/mitti/currentCueName') {
      state.source = 'mitti'; state.clip = String(a0 == null ? '' : a0); publish(feed, true); return;
    }
    if (address === '/mitti/nextCueName') {
      state.source = 'mitti'; state.nextClip = String(a0 == null ? '' : a0); publish(feed, true); return;
    }
    if (address === '/mitti/togglePlay') {
      state.source = 'mitti';
      const now = Date.now();
      if (a0) {
        state.playing = true; state.status = 'running'; state.lastMoved = now;
      } else if (now - (state.lastMoved || 0) > STILL_MS) {
        // Only believe "not playing" when the clip has actually stopped
        // moving. Taken at its word, one stray or empty togglePlay froze a
        // running countdown as Paused until the next cue.
        state.playing = false; state.status = 'paused';
      }
      publish(feed, true); return;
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
          markMotion(state, 'elapsed', state.elapsed, Date.now());
          publish(feed, true);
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
        state.status = 'running';
        publish(feed, true);
        return;
      }
      if (/mediaPaused$/.test(address)) {
        state.playing = false; state.status = 'paused'; publish(feed, true); return;
      }
      if (/mediaStopped$/.test(address)) {
        state.playing = false; state.status = 'stopped';
        state.remaining = null; state.elapsed = null;
        publish(feed, true); return;
      }
      return;
    }

    /* ---- Resolume ---- */
    if (address.startsWith('/composition/')) {
      const layer = resolumeLayer(address);
      if (layer == null) return;
      const entry = resolume.get(layer) || {};

      if (isResolumePlayhead(address) && Number.isFinite(Number(a0))) {
        const now = Date.now();
        const pos = Number(a0);
        // Resolume reports where it is in the clip as a fraction, not how long
        // the clip is. Watching how fast that fraction moves gives the length
        // without having to trust any units: creep of 0.01 per second means a
        // 100-second clip. This is what carries the countdown when the rig
        // sends no duration at all.
        //
        // Measured against a held anchor rather than the previous message,
        // because Resolume sends position dozens of times a second: comparing
        // neighbours gives windows far too short to time, and every one of
        // them would be thrown away for being too short to trust.
        // The anchor is held for the whole run rather than reset at every
        // reading. Timing error is a fixed few milliseconds however long the
        // window is, so measuring across ten seconds is twenty times more
        // accurate than across half a second — and the estimate keeps
        // improving the longer the clip plays. Since remaining is
        // (1 - position) x length, a one per cent error in the length is a
        // second out on a long clip, which is what short windows cost.
        //
        // A playhead that is not moving is timing nothing, so a held clip
        // must not touch the estimate: left to run, a pause stretches dt
        // while dPos stands still and the clip appears to grow longer every
        // second it is held. And a baseline that spans a pause is worthless
        // either way, so one is thrown away when playback resumes.
        const moved = entry.position == null || pos !== entry.position;
        if (!moved) {
          entry.stillSince = entry.stillSince || now;
        } else {
          const resumed = entry.stillSince && (now - entry.stillSince) > 400;
          entry.stillSince = null;
          if (resumed && entry.anchor) {
            entry.anchor = { pos, at: now };
            entry.recent = null;
          }
        }

        // A wrap is a step BACKWARDS from where the playhead just was. Judging
        // it against the anchor instead missed it: after one lap the anchor
        // sits near zero, so the next wrap looks like no jump at all, the
        // anchor survives across laps, and time keeps accumulating while
        // position does not — a 20 second clip measured 41 seconds before the
        // rate check gave up and blanked the countdown.
        const wrapped = entry.position != null && pos < entry.position - 0.02;

        if (!entry.anchor) {
          entry.anchor = { pos, at: now };
        } else if (moved) {
          const dPos = pos - entry.anchor.pos;
          const dt = (now - entry.anchor.at) / 1000;

          if (wrapped || dPos < -0.02) {
            // Looped or scrubbed back. The baseline is no longer usable, but
            // the length is: a loop is the same clip starting again, and
            // discarding it blanked the countdown for a second on every lap.
            // If a different clip was fired instead, the short window below
            // notices the rate no longer matches and re-measures.
            entry.anchor = { pos, at: now };
            entry.recent = null;
          } else if (dt > 6 && dPos <= 0.0005) {
            entry.anchor = { pos, at: now };    // parked; do not time a pause
            entry.recent = null;
          } else if (dt >= 0.5 && dPos > 0.0005) {
            const candidate = dt / dPos;

            // How wrong that can be: arrival times carry a few milliseconds
            // of slop, and a length measured over dt inherits that as a
            // fraction, which lands on the countdown multiplied by the
            // length. A two second window on a two minute clip is a second
            // out — exactly the kind of error that makes a countdown lie
            // quietly. So the countdown waits for a window long enough to
            // bring the expected error under four tenths, which on a short
            // clip is almost immediate and on a long one takes a few seconds.
            const needed = Math.max(1, candidate * ARRIVAL_SLOP / 0.4);
            if (dt >= needed) {
              entry.measured = candidate;
              entry.trusted = true;
            } else if (!entry.trusted) {
              // nothing better to show yet; keep it but do not stand behind it
              entry.measured = candidate;
            }

            // A long baseline would average away a speed change rather than
            // follow it, so a shorter window runs alongside purely to notice
            // when the playhead stops matching the rate we settled on.
            if (!entry.recent) {
              entry.recent = { pos, at: now };
            } else {
              const rPos = pos - entry.recent.pos;
              const rDt = (now - entry.recent.at) / 1000;
              if (rDt >= 2 && rPos > 0.0005) {
                const recent = rDt / rPos;
                if (entry.measured && Math.abs(recent - entry.measured) / entry.measured > 0.25) {
                  entry.anchor = { pos, at: now };   // speed changed; start again
                  entry.measured = null;
                  entry.trusted = false;
                }
                entry.recent = { pos, at: now };
              }
            }
          }
        }
        entry.position = pos;
        entry.at = now;
      } else if (/duration/i.test(address) && Number.isFinite(Number(a0))) {
        // Builds differ on whether this is seconds or milliseconds, so store
        // it raw and let the measured length below decide the unit.
        entry.reported = Number(a0);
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
      state.layer = best === 'selected' ? 'Selected layer' : 'Layer ' + best;
      if (e.name) state.clip = e.name;
      const length = resolumeLength(e);
      if (length) {
        state.duration = length;
        state.elapsed = e.position * length;
        state.remaining = Math.max(0, length - state.elapsed);
      } else {
        // nothing to count down from yet: at least report progress
        state.duration = null;
        state.elapsed = null;
        state.remaining = null;
      }
      state.progress = e.position;
      markMotion(state, 'playhead', e.position, Date.now());
      publish(feed, true);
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
          for (const m of decodePacket(msg, [])) handle(m.address, m.args, rinfo.address, port);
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

  // Nothing heard for a while means playback stopped or the link dropped, and
  // each machine goes quiet on its own schedule — a dead backup must not make
  // the primary look dead. A machine gone for good eventually drops off the
  // list so the chooser does not fill up with last month's rigs.
  setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (const [key, feed] of feeds) {
      if (!feed.stale && now - feed.at > 4000) {
        feed.stale = true;
        feed.playing = false;
        if (feed.status !== 'stopped') feed.status = 'idle';
        changed = true;
      }
      if (feed.stale && now - feed.at > FEED_FORGET_MS) {
        feeds.delete(key);
        log(`osc: forgetting idle feed ${key}`);
        changed = true;
      }
    }
    if (changed) emit();
  }, 1000).unref();   // a watchdog should never be the reason a process stays up

  return {
    start, stop,
    // `state` is the single most relevant feed, kept so anything written
    // against the one-feed version still reads something sensible.
    status: () => {
      const primary = primaryFeed();
      return {
        ports: [...sockets.keys()],
        feeds: feedList(),
        state: primary ? publicFeed(primary) : null
      };
    },
    setMonitor: on => { monitor = !!on; if (!on) recent.length = 0; },
    monitorText: () => recent.join('\n'),
    clearMonitor: () => { recent.length = 0; },
    // exposed for tests
    _handle: handle,
    _feeds: feedList,
    _decode: buf => decodePacket(buf, []),
    _parseClock: parseClock
  };
}

module.exports = { createOscListener, decodePacket, parseClock, resolumeLength };
