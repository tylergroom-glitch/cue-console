# Stage Command (formerly Cue Console)

Reads DSAN Limitimer and PerfectCue data over USB, shows it on an operator
console, mirrors it to a monitor and a remote link, and shares a live timer
feed with other show software.

This repo is two things at once:

* **The website.** `index.html` and `view.html` at the root are published by
  Vercel. Every installed copy downloads the newest `index.html` from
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

From 2.0.0, Stage Command installers are published to the releases-only repository
[tylergroom-glitch/stage-command-releases](https://github.com/tylergroom-glitch/stage-command-releases)
(public, installers only, no source). Installed copies check it for updates.

1. Bump `version` in `app/package.json` and add a section for it to `CHANGELOG.md`.
2. `node tools/build-pages.js`, then build the installer: `cd app && npm install && npm run dist`
   (works on a Mac; the installer isn't code-signed).
3. `GH_TOKEN=<token> npm run publish:github` uploads it to a **draft** release. Open the draft on
   GitHub and press Publish release. The token needs Contents: Read and write on that repository only;
   give it in the command, never save it.

2.0.0 only: also run `GH_TOKEN=<token> npm run publish:bridge`. That puts the same installer in this
repository, where Cue Console 1.7.x copies look, so they update to 2.0.0 and from then on look in the
releases repository. The GitHub Actions build here now only runs when started by hand.

## The hardware

The original dongles are USB HID, vendor `0483`. Cue presses arrive as
`05 81 0F 01 xx 83 00 00`, with `xx` giving the direction.

The VC-2000-2 is two serial ports instead, both at 19200 baud:

    VideoClock-Limitimer   52-byte packets, header 81 00 21 5F, ending 83
    VideoClock-PerfectCue  one byte per press — 0F next, 1F back

In a timer packet byte 5 is the selected program, and each program is an
11-byte block from offset 9 holding total, warning and elapsed as pairs, each
value being high x 128 + low.

## Video countdowns (Stage Command+)

Mitti, Resolume and Millumin all send OSC over UDP, which a browser cannot
receive, so `app/osc-listener.js` listens and hands the result to the page.
Turn it on under Settings, and the app answers to "Stage Command+".

    Mitti      /mitti/cueTimeLeft "-hh:mm:ss:ff"    remaining, SIGNED NEGATIVE
               /mitti/currentCueName, /nextCueName, /currentCueTRT
    Millumin   /millumin/selectedLayer/media/time [elapsed, duration]
               /millumin/layer:NAME/mediaStarted [index, name, duration]
               (media/time is the SELECTED layer only)
    Resolume   /composition/layers/N/position            (0..1)  <- what 7 sends
               /composition/selectedlayer/position      (0..1)
               /composition/layers/N/clips/M/transport/position   (older)
               no duration is sent at all; remaining is measured

Default ports: 53000 for Mitti and Millumin, 7001 for Resolume. Mitti needs
OSC feedback enabled with a target; Millumin needs BOTH "API feedback" (the
global tick at the top of Cmd+K -> OSC) and, on a server in its Servers list,
"enabled" + "send feedback" with "to machine"/"to port" pointed here — one
makes the feedback, the other routes it; Resolume needs OSC Output enabled.

Millumin only reports running time for the selected layer, so an unselected
layer counts down locally from the duration it gave on mediaStarted and does
not resync.

Addresses differ between versions, so the panel has a raw OSC monitor: point
a machine at the console and whatever it sends appears there.

Mitti writes time remaining the way a countdown clock shows it, with a
leading minus: "-00:00:24:18" is 24 seconds to go. The sign is display
convention, not arithmetic, so it is taken as an absolute value — reading it
literally pins the countdown at zero and marks it stopped.

### Resolume

Because remaining is (1 - position) x length, an error in the length lands on
the countdown multiplied by the length: one per cent out on a two minute clip
is more than a second. The anchor is therefore held for the whole run rather
than reset at each reading — timing slop is a fixed few milliseconds whatever
the window, so a long window is proportionally far more accurate, and the
estimate keeps improving as the clip plays. A short window runs alongside
only to notice a speed change, which a long baseline would otherwise average
away.

The countdown stays hidden until the window is long enough for the expected
error to fall under four tenths of a second (`ARRIVAL_SLOP`), which scales
with clip length: about a second on a 30s clip, nine on a five minute one. A
countdown that appears late is better than one that appears wrong.

A wrap is judged against where the playhead just was, not against the
anchor. Judged against the anchor it was missed after the first lap, since
the anchor then sits near zero and the next wrap looks like no jump at all:
the anchor survived across laps, time accumulated while position did not, and
a 20 second clip measured 41 seconds before the rate check gave up and
blanked the countdown. A loop also keeps the measured length — a loop is the
same clip starting again — instead of re-measuring and blanking for a second
on every lap.

Resolume sends position dozens of times a second, so the clip length is
measured against a held anchor rather than the previous message: comparing
neighbours gives windows of ~30ms, far too short to time, and rejecting them
all means the length is never measured and no countdown ever appears.

Resolume publishes only where the playhead is, as a fraction. It sends no
duration and no time remaining — confirmed against a live rig, not inferred.
The playhead address depends on the version and on which controls are set to
output, so `isResolumePlayhead()` accepts every shape seen in the wild while
refusing geometry addresses like `.../video/position/x`.

Note that enabling OSC Output in Resolume's preferences sends nothing on its
own: Shortcuts -> Edit OSC -> "Output All OSC Messages" is what makes it
speak.

### Resolume clip length

Resolume reports where it is in a clip as a fraction, not how long the clip
is, and builds disagree about whether a reported duration is seconds or
milliseconds. So the listener measures the length from how fast the playhead
moves — a creep of 0.01 per second means a 100-second clip — and uses that to
decide which unit a reported duration is in. With no duration message at all
the measurement carries the countdown on its own. See `resolumeLength()`.

### Paused, stopped, no signal

Every feed carries a `status`: running, paused, stopped or idle. A countdown
that is not running keeps its last number, dimmed, with the reason written
under it, rather than disappearing — a number that vanishes tells an operator
nothing about whether the clip is held or the machine has dropped off.

Mitti and Resolume both keep sending the same value while paused rather than
saying they have stopped, so `markMotion()` treats a value that has not
changed for 750ms as paused. It tracks each signal separately — Mitti's
playhead and its clock both count — because a single shared "last value"
across two signals never looks still, so a pause is never seen.

Mitti's `/mitti/togglePlay` is advisory, not authoritative: it can start a
countdown, but it cannot declare one paused while the clock is visibly
moving. Taken at its word, a single stray or empty togglePlay froze a running
countdown as Paused until the next cue. Millumin says so outright with mediaPaused and
mediaStopped. A machine silent for four seconds is idle, "No signal".

This matters beyond the label: a countdown that keeps ticking down locally
while the clip is held is lying, so nothing counts down unless its status is
running.

A held playhead also must not touch the clip-length estimate. Left alone, a
pause stretches the measurement window while the playhead stands still, so
the clip appears to grow longer every second it is held — and once the
inflated figure fails its own accuracy check the countdown disappears
altogether. Measurement is skipped while the playhead is still, and a
baseline that spans a pause is discarded when playback resumes. A trusted
length is only ever replaced by another trusted one, so a fresh baseline
after a loop or a pause does not blank the display.

### Several playback machines

A show often runs a primary and a backup, so the listener keys what it hears
by sender address, arrival port AND program rather than collapsing everything
into one answer. Two machines pointed at the same port stay apart — and so do
two programs on one machine, which is the common case: Mitti and Millumin on
one Mac both sending to 53000 are two countdowns, not one fighting itself.
Each feed has its own Resolume layer map and its own staleness clock, so a
dead backup cannot make the primary look dead. A machine silent for ten
minutes drops off the list.

The program is read from the namespace (`/mitti/`, `/millumin/`,
`/composition/`); anything else is ignored, so a lighting desk or a phone
running TouchOSC on the same port never becomes a countdown.

`onChange` and `status()` both return `{ feeds: [...], state }`, where `state`
is the most relevant single feed, kept so anything written against the
one-countdown version still reads something sensible.

The page carries four countdown slots. Slot 0 keeps the original element key
(`video`) and panel id (`win-video`) so layouts saved before this existed still
work; the rest are `video2`–`video4` and `win-video2`–`win-video4`. Each slot
has an operator-set label and binds either to a named machine or to whichever
machine turns up next — pinned slots claim theirs first, then the automatic
ones take what is left in the order the machines first appeared.

Labels travel to the screens as `videoLabels`. Each countdown element carries
a `label` flag in the layout ("Show name" in the builder, on unless turned
off), which decides whether the caption is drawn.

Colour thresholds live in `VID_AMBER` / `VID_RED` (30s and 10s) in both the
console and the viewer. The builder stage runs the same rule, so a countdown
previews in the colour it will actually take — an element with a fixed colour
rather than Auto holds that colour instead.

## Updating

The Windows installer is a per-user one-click NSIS build (`oneClick: true`,
`perMachine: false`), which installs under the user's own profile. That
means no admin prompt and no wizard, so an update can apply and relaunch
without anyone clicking through it — which matters on a show machine.

`quitAndInstall(false, true)` is called with the second argument on purpose:
without it the app quits, installs and never reopens, which is
indistinguishable from the update doing nothing.

Differential packages are off. They make updates smaller, but a patch that
fails to apply does so silently, and a whole-file download that always works
is worth more here than a smaller one that sometimes doesn't.

Changing from the old assisted installer to this one is the only step that
needs doing by hand: uninstall Cue Console first, then run the downloaded
installer, or Windows may list both.

## Auto arrange

Tick what the screen should show and press Auto arrange. It is not a packing
algorithm: a show screen has a known shape, so `rlAutoArrange()` works outside
in. Message and now/next take full-width bands top and bottom, countdowns a
column down the right at equal heights, time of day a small box above the
timer, and arrows a side column when they are stacked or a strip along the
bottom when they are not, because that is the shape each wants. The speaker
timer gets everything still unclaimed, which is what makes it the biggest
thing on screen. With no timer ticked, the arrows take the whole remaining
area instead of sitting in a column beside nothing.

It reads the stacked setting of the screen being built, not the console's —
they are separate, and the console's would pick the wrong shape of box.

## Labels and arrow geometry

Every screen element can carry a label — timer, time of day, arrows, now/next,
message and each countdown — with its own text and its own size, so two
labels on one screen need not match. A countdown with no label of its own
falls back to the name given to its slot in Settings, which is how countdowns
were labelled before this was general, and a countdown's "Show name" tick
still wins over both.

Labels are drawn as their own layer over each element's box rather than
inside the element, and the element gets matching top padding, so a label
never sits on top of the number it belongs to. `caps` in the screen document
carries the text and size; a console that predates it sends only
`videoLabels`, which the viewer still honours.

A cue arrow's back-facing copy is mirrored about its own viewBox centre.
Mirroring about x=50 instead shifted any style whose box is not centred there
a couple of units sideways, pushing the tip outside the box to be clipped.
Shapes are also drawn at 90% so none sits flush against its own edge: the
classic arrow's point lay exactly on the boundary, so anything that nudged it
at all left a visibly flattened tip. The builder's element box does not crop
arrows, matching the console window and the output screen, because stacked
arrows deliberately overlap.

## The remote link's database rules

The viewer link is served from Firebase, and the rules live in the Firebase
console rather than in this repo. Recorded here so they are not a mystery:

    {"rules":{"shows":{"$key":{
       ".read":true,
       "state":{".write":true},
       "bg":{".write":true,
             "value":{".validate":"!newData.isString() || newData.val().length < 3000000"}}
    }}}}

Reads are open at a show key, because the key IS the credential: anyone with
the link can see that show and nobody can list the keys, since there is no
read permission at `/shows` itself. Writes reach only `state` and `bg` under
a key, so a show node cannot be overwritten or deleted wholesale and no other
children can be added, and a background photo is capped at 3,000,000
characters so the database cannot be filled.

Verified against the live database after publishing: writing state, reading
state, writing a background and clearing it all return 200; listing `/shows`,
overwriting or deleting a show node, adding another child, and writing or
deleting at the root all return 401.

What this does NOT fix: a show named in the console becomes the key verbatim,
so "knight" is guessable, and anyone holding a viewer link can still write to
that one show. Closing those means making the path a random token and routing
writes through a server that holds a secret.

## The timer feed

    ws://<console machine>:8787/feed   live JSON, pushed on every change
    GET  /api/timer                    the same, for anything that polls
    GET  /api/cue                      the cue lights alone
    GET  /arrows                       the cue lights as a live page
    POST /api/slides                   slide counter in, from Deck Launcher
    GET  /                             status page

    {"remaining": 780, "state": "running", "total": 900, "warning": 300}

`state` is `running`, `stopped`, `expired` or `idle`; `remaining` goes negative
in overtime.

The payload also carries `video` (the primary countdown, kept for anything
already reading this feed) and `videos`, an array of every countdown with its
label, clip, next clip and source machine — `null` for a slot with nothing
feeding it.

### The cue lights

    "arrows": {"fired":"next","at":1796300000000,"seq":42,"hold":160,
               "style":"classic","stacked":false,"idle":0.4,"connected":true}

`seq` changes on every press, so a repeat of the same direction still reads as
a new cue — comparing `fired` alone would miss two NEXTs in a row. `hold` is
how long the console lights the arrow for, so a consumer flashes its own arrow
on a timer of its own instead of waiting for a second message telling it to
stop; it is 600ms for the staged styles (chase, bulbs) and 160ms otherwise.

A cue is pushed to the feed the moment it arrives, ahead of the console's own
180ms redraw debounce — anything driving a deck off this wants the press now.

The arrows page deliberately ignores `hold` when it is short: the console
flashes its own arrows for 160ms, which is right on a panel you are already
watching and far too quick to catch on a monitor across the room. The page
holds every cue for at least 280ms, goes to full brightness, grows slightly
and throws a glow. A cue light that is merely correct is of no use if nobody
sees it.

`GET /arrows` serves a self-contained page that opens the feed itself and
draws the real arrows, in whichever style and idle brightness the operator has
chosen. Point a browser source, another app's window, or any browser at it and
the cue lights appear with nothing to implement at the other end. It reconnects
on its own and says so when the feed goes away.
