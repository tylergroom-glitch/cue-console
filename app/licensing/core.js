// Touchstone Command licensing core.
//
// Shared by Deck Command, Stage Command and Signal Command. It has no Electron
// dependency, so the same file drops into any of the apps and can be tested
// with plain Node.
//
// How it works, in one paragraph:
//   One Keygen product ("Touchstone Command") holds every license. Each app
//   checks for its own entitlement code (DECK_COMMAND, STAGE_COMMAND, ...), so
//   one key can unlock one app or the whole suite. Activating a key registers
//   this computer as a Keygen "machine" and downloads a machine file: a small
//   document signed with Touchstone's Ed25519 key that says which license,
//   which computer, which entitlements and until when. After that the app
//   checks the file on disk with no internet at all, and renews it whenever it
//   happens to be online. If it cannot renew, it keeps working through a grace
//   period. It never closes a window mid-show for a license reason.

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const DAY = 24 * 60 * 60 * 1000;

// Ed25519 public keys from the Keygen dashboard are 32 raw bytes in hex. Node
// wants a DER-wrapped key, which is a fixed 12-byte prefix plus those bytes.
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

function publicKeyFromHex(hex) {
  const raw = Buffer.from(String(hex || '').trim(), 'hex');
  if (raw.length !== 32) throw new Error('Keygen public key must be 64 hex characters');
  return crypto.createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
}

/* ---------- Machine fingerprint ---------- */

// The same computer gives the same fingerprint in every Command app, so a
// suite key used for Deck Command and Stage Command on one laptop counts as
// one activation, not two.
function readOsMachineId() {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
        { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      const m = /MachineGuid\s+REG_SZ\s+([0-9a-f-]+)/i.exec(out);
      if (m) return m[1];
    } else if (process.platform === 'darwin') {
      const out = execFileSync('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], { encoding: 'utf8', timeout: 5000 });
      const m = /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(out);
      if (m) return m[1];
    } else {
      for (const f of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
        try { const v = fs.readFileSync(f, 'utf8').trim(); if (v) return v; } catch {}
      }
    }
  } catch {}
  return null;
}

/* ---------- Signed license and machine files ---------- */

// Keygen files look like:
//   -----BEGIN MACHINE FILE-----
//   <base64 of {"enc": ..., "sig": ..., "alg": ...}>
//   -----END MACHINE FILE-----
// The signature covers "machine/" + enc (or "license/" + enc for license files).
function parseSignedFile(text) {
  const kind = /-----BEGIN (MACHINE|LICENSE) FILE-----/.exec(String(text || ''));
  if (!kind) throw new Error('not a Keygen machine or license file');
  const body = String(text)
    .replace(/-----(BEGIN|END) (MACHINE|LICENSE) FILE-----/g, '')
    .replace(/\s+/g, '');
  const outer = JSON.parse(Buffer.from(body, 'base64').toString('utf8'));
  if (!outer || typeof outer.enc !== 'string' || typeof outer.sig !== 'string' || typeof outer.alg !== 'string') {
    throw new Error('machine file is missing its parts');
  }
  return { prefix: kind[1] === 'MACHINE' ? 'machine' : 'license', ...outer };
}

function verifyAndOpen(text, { publicKey, licenseKey, fingerprint }) {
  const file = parseSignedFile(text);
  const [cipher, sigAlg] = file.alg.split('+');
  if (sigAlg !== 'ed25519') throw new Error('unsupported signature algorithm ' + file.alg);

  const ok = crypto.verify(null, Buffer.from(`${file.prefix}/${file.enc}`), publicKey, Buffer.from(file.sig, 'base64'));
  if (!ok) { const e = new Error('signature does not match'); e.code = 'BAD_SIGNATURE'; throw e; }

  let json;
  if (cipher === 'base64') {
    json = Buffer.from(file.enc, 'base64').toString('utf8');
  } else if (cipher === 'aes-256-gcm') {
    // Encrypted files use sha256(license key) as the key, and for machine
    // files sha256(license key + fingerprint).
    const secret = file.prefix === 'machine' ? licenseKey + fingerprint : licenseKey;
    const key = crypto.createHash('sha256').update(secret).digest();
    const [ct, iv, tag] = file.enc.split('.').map(p => Buffer.from(p, 'base64'));
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    json = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } else {
    throw new Error('unsupported encryption ' + file.alg);
  }
  return JSON.parse(json);
}

/* ---------- The licensing object each app creates ---------- */

function createLicensing(opts) {
  const cfg = Object.assign({
    apiBase: 'https://api.keygen.sh',
    graceDays: 14,
    machineFileTtlDays: 30,
    warnDays: 14,
    requestTimeoutMs: 10000
  }, opts.config || {});

  const appName = opts.appName || 'Touchstone Command';
  const entitlement = opts.entitlement;                 // e.g. 'STAGE_COMMAND'
  const dataDir = opts.dataDir;
  const log = opts.log || (() => {});
  const now = opts.now || (() => Date.now());
  const fetchImpl = opts.fetch || globalThis.fetch;
  const hostName = opts.hostName || os.hostname();

  const configured = !!(cfg.accountId && cfg.publicKey);
  const publicKey = configured ? publicKeyFromHex(cfg.publicKey) : null;

  const statePath = path.join(dataDir, 'license.json');
  const auditPath = path.join(dataDir, 'license-audit.log');

  function audit(line) {
    const text = new Date(now()).toISOString() + '  ' + line;
    try { fs.mkdirSync(dataDir, { recursive: true }); fs.appendFileSync(auditPath, text + '\n'); } catch {}
    log('[license] ' + line);
  }

  function readState() {
    try { return JSON.parse(fs.readFileSync(statePath, 'utf8')) || {}; } catch { return {}; }
  }
  function writeState(next) {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = statePath + '.new';
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(tmp, statePath);
  }

  // Fingerprint: hashed so the raw OS id never leaves the computer. Falls back
  // to a random id kept beside the license if the OS will not give one.
  let cachedFingerprint = opts.fingerprint || null;
  function fingerprint() {
    if (cachedFingerprint) return cachedFingerprint;
    let base = readOsMachineId();
    if (!base) {
      const p = path.join(dataDir, 'machine-id');
      try { base = fs.readFileSync(p, 'utf8').trim(); } catch {}
      if (!base) { base = crypto.randomUUID(); try { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(p, base); } catch {} }
    }
    cachedFingerprint = crypto.createHash('sha256').update('touchstone-command:' + base).digest('hex');
    return cachedFingerprint;
  }

  /* ----- Keygen API ----- */

  async function api(method, route, { key, body, query } = {}) {
    const url = new URL(`${cfg.apiBase.replace(/\/$/, '')}/v1/accounts/${cfg.accountId}${route}`);
    for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v);
    const headers = { Accept: 'application/vnd.api+json' };
    if (body) headers['Content-Type'] = 'application/vnd.api+json';
    if (key) headers.Authorization = `License ${key}`;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), cfg.requestTimeoutMs);
    let res;
    try {
      res = await fetchImpl(url.toString(), { method, headers, body: body ? JSON.stringify(body) : undefined, signal: ctl.signal });
    } catch (e) {
      const err = new Error('Could not reach the license server. Check the internet connection and try again.');
      err.code = 'OFFLINE';
      throw err;
    } finally { clearTimeout(timer); }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch {}
    if (!res.ok) {
      const first = json && json.errors && json.errors[0];
      const err = new Error((first && (first.detail || first.title)) || `License server answered ${res.status}`);
      err.code = (first && first.code) || 'HTTP_' + res.status;
      err.status = res.status;
      throw err;
    }
    return json;
  }

  async function validate(key) {
    return api('POST', '/licenses/actions/validate-key', {
      body: { meta: { key, scope: { fingerprint: fingerprint(), entitlements: entitlement ? [entitlement] : undefined } } }
    });
  }

  async function findMachine(key) {
    const r = await api('GET', '/machines', { key, query: { fingerprint: fingerprint() } });
    return r && Array.isArray(r.data) ? r.data[0] : null;
  }

  async function checkOut(key, machineId) {
    const r = await api('POST', `/machines/${machineId}/actions/check-out`, {
      key,
      query: { include: 'license,license.entitlements', ttl: String(Math.round(cfg.machineFileTtlDays * 86400)) }
    });
    const cert = r && r.data && r.data.attributes && r.data.attributes.certificate;
    if (!cert) throw new Error('License server did not return a machine file');
    // Refuse to store anything that does not verify, so a bad answer can never
    // replace a good file.
    verifyAndOpen(cert, { publicKey, licenseKey: key, fingerprint: fingerprint() });
    return cert;
  }

  /* ----- Reading the stored file ----- */

  function describe(payload, state) {
    const t = now();
    const machine = payload.data || {};
    const included = Array.isArray(payload.included) ? payload.included : [];
    const license = included.find(x => x && x.type === 'licenses') || {};
    const ents = included.filter(x => x && x.type === 'entitlements').map(x => x.attributes && x.attributes.code).filter(Boolean);
    const la = license.attributes || {};
    const fileExpiry = payload.meta && payload.meta.expiry ? Date.parse(payload.meta.expiry) : null;
    const licenseExpiry = la.expiry ? Date.parse(la.expiry) : null;
    const grace = cfg.graceDays * DAY;

    const base = {
      configured: true,
      licenseName: la.name || null,
      policyName: (la.metadata && la.metadata.plan) || null,
      expiresAt: licenseExpiry ? new Date(licenseExpiry).toISOString() : null,
      fileExpiresAt: fileExpiry ? new Date(fileExpiry).toISOString() : null,
      entitlements: ents,
      keyHint: state.key ? '…' + String(state.key).slice(-6) : null,
      acceptance: state.acceptance || null
    };

    if (machine.attributes && machine.attributes.fingerprint !== fingerprint()) {
      return { ...base, state: 'locked', reason: 'WRONG_MACHINE', message: 'This license was activated on a different computer.' };
    }
    if (entitlement && !ents.includes(entitlement)) {
      return { ...base, state: 'locked', reason: 'NOT_ENTITLED', message: `This key does not include ${appName}.` };
    }
    if (['SUSPENDED', 'BANNED'].includes(String(la.status || '').toUpperCase()) || la.suspended) {
      return { ...base, state: 'locked', reason: 'SUSPENDED', message: 'This license has been suspended. Contact hello@touchstonecommand.com.' };
    }
    // Clock wound back more than a day behind the last time we saw it: ask for
    // a quick online check instead of trusting the date.
    if (state.lastSeen && t < state.lastSeen - DAY) {
      return { ...base, state: 'locked', reason: 'CLOCK', message: 'The computer clock looks wrong. Connect to the internet once to re-check the license.' };
    }
    if (licenseExpiry && t > licenseExpiry) {
      const left = licenseExpiry + grace - t;
      if (left > 0) return { ...base, state: 'grace', reason: 'LICENSE_EXPIRED', graceEndsAt: new Date(licenseExpiry + grace).toISOString(),
        message: `Your license ended. ${appName} keeps working for ${Math.ceil(left / DAY)} more day(s).` };
      return { ...base, state: 'locked', reason: 'LICENSE_EXPIRED', message: 'Your license has ended. Renew it to keep using ' + appName + '.' };
    }
    if (fileExpiry && t > fileExpiry) {
      const left = fileExpiry + grace - t;
      if (left > 0) return { ...base, state: 'grace', reason: 'OFFLINE_TOO_LONG', graceEndsAt: new Date(fileExpiry + grace).toISOString(),
        message: `Connect to the internet to renew the license. ${Math.ceil(left / DAY)} day(s) left.` };
      return { ...base, state: 'locked', reason: 'OFFLINE_TOO_LONG', message: 'The license needs to be renewed online. Connect to the internet and try again.' };
    }
    const soon = licenseExpiry && licenseExpiry - t < cfg.warnDays * DAY;
    return { ...base, state: 'licensed', reason: soon ? 'EXPIRING_SOON' : null,
      message: soon ? `License ends in ${Math.ceil((licenseExpiry - t) / DAY)} day(s).` : null };
  }

  // Offline: what does the file on disk say right now?
  function status() {
    if (!configured) return { configured: false, state: 'unconfigured', message: 'Licensing is not set up in this build.' };
    const state = readState();
    if (!state.key || !state.machineFile) return { configured: true, state: 'unlicensed', message: null, acceptance: state.acceptance || null };
    try {
      const payload = verifyAndOpen(state.machineFile, { publicKey, licenseKey: state.key, fingerprint: fingerprint() });
      const s = describe(payload, state);
      if (s.state !== 'locked' || s.reason !== 'CLOCK') {
        const t = now();
        if (!state.lastSeen || t > state.lastSeen) { state.lastSeen = t; try { writeState(state); } catch {} }
      }
      return s;
    } catch (e) {
      audit('stored machine file rejected: ' + e.message);
      return { configured: true, state: 'locked', reason: 'TAMPERED', message: 'The saved license could not be verified. Enter your key again.' };
    }
  }

  /* ----- Actions ----- */

  // acceptance = { name, email, agreementVersion } from the clickwrap screen.
  async function activate(rawKey, acceptance) {
    if (!configured) throw new Error('Licensing is not set up in this build.');
    const key = String(rawKey || '').trim();
    if (!key) throw new Error('Enter your license key.');
    if (!acceptance || !acceptance.agreed || !acceptance.agreementVersion) throw new Error('Please accept the agreement first.');
    if (!acceptance.name || !acceptance.email) throw new Error('Enter your name and email.');

    const v = await validate(key);
    const code = v && v.meta && v.meta.code;
    const license = v && v.data;
    audit(`validate ${'…' + key.slice(-6)}: ${code}`);

    if (!license) throw new Error('That license key was not found.');
    const blocking = {
      EXPIRED: 'This license has expired.',
      SUSPENDED: 'This license is suspended. Contact hello@touchstonecommand.com.',
      BANNED: 'This license cannot be used.',
      ENTITLEMENTS_MISSING: `This key does not include ${appName}.`,
      ENTITLEMENTS_SCOPE_MISMATCH: `This key does not include ${appName}.`,
      TOO_MANY_MACHINES: 'This key is already active on the maximum number of computers. Deactivate one first.',
      PRODUCT_SCOPE_MISMATCH: `This key is for a different product.`
    };
    if (blocking[code]) throw Object.assign(new Error(blocking[code]), { code });

    const acceptedAt = new Date(now()).toISOString();
    const record = {
      name: String(acceptance.name).slice(0, 200),
      email: String(acceptance.email).slice(0, 200),
      agreementVersion: acceptance.agreementVersion,
      acceptedAt,
      app: appName,
      appVersion: opts.appVersion || null
    };

    let machine = null;
    if (code === 'VALID') {
      machine = await findMachine(key);
    }
    if (!machine) {
      if (!['NO_MACHINE', 'NO_MACHINES', 'FINGERPRINT_SCOPE_MISMATCH', 'VALID'].includes(code)) {
        throw Object.assign(new Error((v.meta && v.meta.detail) || 'This license key is not valid.'), { code });
      }
      try {
        const r = await api('POST', '/machines', {
          key,
          body: { data: {
            type: 'machines',
            attributes: {
              fingerprint: fingerprint(),
              name: hostName,
              platform: process.platform,
              // The clickwrap record travels with the activation, so the
              // dashboard shows who accepted which version, and when.
              metadata: {
                acceptedName: record.name,
                acceptedEmail: record.email,
                agreementVersion: record.agreementVersion,
                acceptedAt: record.acceptedAt,
                acceptedIn: appName + (record.appVersion ? ' ' + record.appVersion : '')
              }
            },
            relationships: { license: { data: { type: 'licenses', id: license.id } } }
          } }
        });
        machine = r.data;
      } catch (e) {
        if (e.code === 'MACHINE_LIMIT_EXCEEDED' || /machine limit/i.test(e.message)) {
          throw Object.assign(new Error('This key is already active on the maximum number of computers. Deactivate one first.'), { code: 'TOO_MANY_MACHINES' });
        }
        throw e;
      }
      audit(`activated machine ${machine.id} on ${hostName}`);
    }

    const cert = await checkOut(key, machine.id);
    const state = { key, licenseId: license.id, machineId: machine.id, machineFile: cert, acceptance: record,
                    lastSeen: now(), lastRefresh: now() };
    writeState(state);
    audit(`agreement ${record.agreementVersion} accepted by ${record.name} <${record.email}>`);
    return status();
  }

  // Renew the machine file if we are online. Safe to call any time: it never
  // removes a working file because of a network problem.
  async function refresh() {
    if (!configured) return status();
    const state = readState();
    if (!state.key || !state.machineId) return status();
    try {
      const cert = await checkOut(state.key, state.machineId);
      state.machineFile = cert;
      state.lastRefresh = now();
      state.lastSeen = now();
      writeState(state);
      audit('machine file renewed');
    } catch (e) {
      if (e.code === 'OFFLINE') { log('[license] refresh skipped: offline'); return status(); }
      audit(`refresh refused: ${e.code || ''} ${e.message}`);
      // The server says this machine or license is gone (deactivated from the
      // dashboard, suspended, deleted). The stored file still decides until
      // it runs out, so nothing stops mid-show.
      if (e.status === 404) { state.revoked = true; writeState(state); }
    }
    return status();
  }

  async function deactivate() {
    const state = readState();
    if (state.key && state.machineId && configured) {
      try {
        await api('DELETE', `/machines/${state.machineId}`, { key: state.key });
        audit(`deactivated machine ${state.machineId}`);
      } catch (e) {
        if (e.status !== 404) throw Object.assign(new Error('Could not deactivate online: ' + e.message + ' Connect to the internet and try again.'), { code: e.code });
      }
    }
    const keep = state.acceptance ? { acceptance: state.acceptance } : {};
    writeState(keep);
    return status();
  }

  return { configured, fingerprint, status, activate, refresh, deactivate, auditPath, statePath };
}

module.exports = { createLicensing, verifyAndOpen, parseSignedFile, publicKeyFromHex };
