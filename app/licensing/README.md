# Touchstone Command licensing

Shared license wrapper for Deck Command, Stage Command and Signal Command.
The same `licensing/` folder drops into each Electron app.

## What the user sees

1. **First launch:** a license window. The agreement must be scrolled to the
   end before "I agree" can be ticked. Then the user enters name, email and
   license key and clicks **Agree and activate**.
2. **Unlicensed Stage Command:** "Try free for 5 minutes". When time is up,
   every app window is covered and the license window opens again.
3. **After activation:** the app opens straight away on every later launch,
   with or without internet.
4. **Ctrl+Shift+L** opens the license window: status, what the key includes,
   end date, who accepted the agreement, **Check now** and
   **Deactivate this computer**.

## How it behaves

| Situation | Result |
| --- | --- |
| Valid key, online or offline | Opens normally. Renews the signed license file quietly when online. |
| No internet for over 30 days | 14-day grace period with a warning, then asks to go online at the next launch. |
| License end date passed | 14-day grace period with a warning, then locked at the next launch. |
| License runs out mid-show | Nothing closes. Checks only lock at the next launch. |
| Crash restart (`recovered: true`) | Opens straight away, whatever the license state: no window, no dialog, no network wait. Only honoured if the app was running in the last 20 minutes. |
| Grace-period warning | Shown before the app opens at launch, never on top of a running show. |
| Key copied to another computer | Rejected: the signed file is bound to this computer. |
| License file edited | Rejected: signature check fails. |
| Clock wound back | Asks for a quick online check. |
| One suite key, Deck Command and Stage Command on the same computer | Counts as one activation. |

Every activation sends the clickwrap record (name, email, agreement version,
time, app and version) to Keygen as machine metadata. A local audit log is
kept at `<userData>/license/license-audit.log`.

## Files

| File | What it is |
| --- | --- |
| `core.js` | Keygen calls, signature checks, grace and expiry rules. No Electron. |
| `electron.js` | License window, trial, start-up gate. |
| `license.html`, `license.js`, `license-head.js`, `preload.js` | The license window. It uses the app's vendored Touchstone Command design system, passed in as `designSystemDir`. |
| `agreement.txt` | Agreement shown in the app. Change the `Agreement version:` line whenever the text changes; everyone accepts again on their next activation. |
| `../license-config.json` | Keygen account ID and public key. Both are public values, safe to ship. |
| `tools/create-beta-licenses.js` | Creates one key per tester from a CSV. |
| `test/` | `node --test app/licensing/test/core.test.js` |

## Keygen setup (one time)

Keygen's dashboard labels may differ slightly from these.

1. Sign up at keygen.sh.
2. **Product:** create one product, `Touchstone Command`.
3. **Entitlements:** create `DECK_COMMAND`, `STAGE_COMMAND`, `SIGNAL_COMMAND`.
4. **Policy "Beta":**
   - Attach entitlements `DECK_COMMAND` and `STAGE_COMMAND`.
   - Floating: on. Max machines: 2 (operator machine plus one backup).
   - Authentication strategy: License (lets the app use the key itself).
   - Machine uniqueness: unique per license.
   - Expiration strategy: restrict access. Leave duration empty: the script
     sets each key's end date.
   - Check that license-key holders are allowed to create, read, check out
     and delete their own machines (Keygen's defaults should allow this).
5. **Account settings:** copy the Account ID and the **Ed25519** public key
   (64 hex characters) into `app/license-config.json`.
6. **Test with your own key first:** create one license by hand on the Beta
   policy, build the app, activate, deactivate, activate again.
7. **Create the testers' keys:** from your computer, with an admin token from
   Keygen's tokens page:

   ```
   KEYGEN_ACCOUNT_ID=... KEYGEN_ADMIN_TOKEN=... KEYGEN_POLICY_ID=... \
     node app/licensing/tools/create-beta-licenses.js testers.csv --expires 2027-03-31
   ```

   Run with `--dry-run` first. The admin token is a secret: never put it in
   the app, the repo or a config file.

Later, for paid plans: add policies such as "Deck Command seat",
"Stage Command Pro" and "Suite", each with the right entitlements, and
connect Paddle so a purchase creates the license.

## Adding to Deck Command or Signal Command

1. Copy this `licensing/` folder and `license-config.json` into the app
   folder.
2. In `main.js`:

   ```js
   const { createLicenseGate } = require('./licensing/electron');
   app.whenReady().then(() => {
     const gate = createLicenseGate({ app, appName: 'Deck Command',
       entitlement: 'DECK_COMMAND', trialMinutes: 0, configDir: __dirname,
       designSystemDir: path.join(__dirname, '../../web/vendor/touchstone-command@0.3.0-preview.2'),
       recovered: process.argv.includes('--recovered'), log: console.log });
     gate.start(() => createMainWindow());
   });
   ```

3. Add `licensing/**/*` and `license-config.json` to electron-builder's
   `files` list.

A development run (`npm start`) with an empty config opens without a
license. An installed build with an empty config refuses to start, so an
unconfigured build can never ship as a free copy.

## Known limits

- **Public repo:** anyone can read this code and remove the check from
  their own copy. Licensing keeps honest customers honest; a private repo
  plus code signing makes stripping it harder.
- **Browser version:** the web copy of Stage Command on Vercel has no
  license check. It needs a server-side check, or the web copy should be
  limited to the remote viewing page.
