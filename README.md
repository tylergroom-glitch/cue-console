# Cue Console

Reads DSAN Limitimer and PerfectCue data over USB, shows it on an operator
console, mirrors it to a monitor and a remote link, and shares a live timer
feed with other show software.

This repo is two things at once:

* **The website.** `index.html` and `view.html` at the root are published by
  Vercel. Every installed Cue Console downloads the newest `index.html` from
  there on launch, so a commit here updates every machine.
* **The app.** `app/` holds the Windows desktop wrapper, and releases here are
  what the app checks for its own updates.

## Two numbers

The **console build** (shown top left as `b110`) changes whenever the pages
change, which is most of the time, and reaches everyone over the web by itself.
The **app version** (`1.4.0`) only changes when something in `app/` outside
`web/` changes, and that needs a release.

## Shipping a page change

Commit `index.html` (and `view.html` if it changed). Vercel publishes it and
the apps pick it up. Keep `app/web/` in step — it is the offline fallback
baked into the installer.

## Shipping an app change

Bump `version` in `app/package.json`, commit, then push a matching tag:

    git tag v1.4.1 && git push origin v1.4.1

GitHub builds the Windows installer and publishes the release with the `.exe`,
`latest.yml` and blockmap attached. Installed copies offer it within hours.
`app/build.bat` still works for building locally, but is no longer needed.

## The hardware

The original dongles are USB HID, vendor `0483`. Cue presses arrive as
`05 81 0F 01 xx 83 00 00`, with `xx` giving the direction.

The VC-2000-2 is two serial ports instead, both at 19200 baud:

    VideoClock-Limitimer   52-byte packets, header 81 00 21 5F, ending 83
    VideoClock-PerfectCue  one byte per press — 0F next, 1F back

In a timer packet byte 5 is the selected program, and each program is an
11-byte block from offset 9 holding total, warning and elapsed as pairs, each
value being high x 128 + low.

## Video countdowns (Cue Console+)

Mitti, Resolume and Millumin all send OSC over UDP, which a browser cannot
receive, so `app/osc-listener.js` listens and hands the result to the page.
Turn it on under Settings, and the app answers to "Cue Console+".

    Mitti      /mitti/cueTimeLeft "hh:mm:ss:ff"     remaining, sent directly
               /mitti/currentCueName, /nextCueName, /currentCueTRT
    Millumin   /millumin/.../media/time [elapsed, duration]
               /millumin/layer:NAME/mediaStarted [index, name, duration]
    Resolume   /composition/layers/N/clips/M/transport/position  (0..1)
               duration arrives separately; remaining is derived

Default ports: 53000 for Mitti and Millumin, 7001 for Resolume. Mitti needs
OSC feedback enabled with a target; Millumin needs "API feedback" ticked in
its Device manager; Resolume needs OSC Output enabled.

Addresses differ between versions, so the panel has a raw OSC monitor: point
a machine at the console and whatever it sends appears there.

## The timer feed

    ws://<console machine>:8787/feed   live JSON, pushed on every change
    GET  /api/timer                    the same, for anything that polls
    POST /api/slides                   slide counter in, from Deck Launcher
    GET  /                             status page

    {"remaining": 780, "state": "running", "total": 900, "warning": 300}

`state` is `running`, `stopped`, `expired` or `idle`; `remaining` goes negative
in overtime.
