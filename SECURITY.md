# Security policy

Stage Command runs during live events. A fault that interrupts a show matters as
much to us as one that exposes data, so please report either.

## Reporting a vulnerability

Email **security@touchstonecommand.com**. Please include:

- what you found and where (file, screen, or network port),
- the version — the console shows it under Settings → About, as an app version
  and a console build number (for example `2.0.0 · b127`),
- how to reproduce it, and what an attacker could do with it.

Please do not open a public GitHub issue for a security problem, and please do
not test against a customer's live show.

We will acknowledge your report within five working days and tell you whether we
can reproduce it. Touchstone Creative Group is a small team, so fixes are
scheduled honestly rather than promised quickly: we will give you a date, keep
you updated if it moves, and credit you when the fix ships unless you would
rather we did not.

We do not run a paid bug bounty.

## What is in scope

- The Stage Command desktop application and its installer.
- The console and viewer pages served from `timer.touchstonecreativegroup.com`
  and the Vercel address behind it.
- The timer and cue feed (HTTP and WebSocket, port 8787) and the OSC listener.
- The remote viewer and the show data behind it.

Out of scope: findings that need physical access to an unlocked show machine,
denial of service by flooding the show network, reports from automated scanners
with no demonstrated impact, and the marketing site's third-party form.

## Supported versions

The current release is supported. Older versions are not patched; the app
updates itself from GitHub Releases.

| Version | Supported |
| --- | --- |
| 2.0.x | Yes |
| 1.x (Cue Console) | No |

## Safe harbour

If you follow this policy in good faith, make a genuine effort to avoid harming
shows or customer data, and give us a reasonable chance to fix the problem
before telling anyone else, we will not pursue legal action against you.
