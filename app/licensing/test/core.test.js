// Run with:  node --test app/licensing/test
// Tests the licensing core against a small fake Keygen server that signs
// machine files with a throwaway Ed25519 key, the same way Keygen does.

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createLicensing } = require('../core');
const { makeServer } = require('./mock-keygen');

const DAY = 86400000;

function makeLic(srv, extra = {}) {
  const dataDir = extra.dataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'tclic-'));
  const clock = extra.clock || { t: srv.db.clock };
  const lic = createLicensing({
    appName: 'Stage Command',
    entitlement: extra.entitlement || 'STAGE_COMMAND',
    config: { accountId: 'acct-1', publicKey: srv.pubHex, apiBase: srv.base, graceDays: 7, machineFileTtlDays: 30 },
    dataDir,
    fingerprint: extra.fingerprint || 'fp-laptop-a',
    now: () => clock.t,
    hostName: 'test-host'
  });
  return { lic, dataDir, clock };
}

const ACCEPT = { agreed: true, name: 'Pat Tester', email: 'pat@example.com', agreementVersion: 'beta-2026-12' };

test('activates, records acceptance, and works offline afterwards', async () => {
  const srv = await makeServer();
  try {
    const { lic, dataDir } = makeLic(srv);
    assert.strictEqual(lic.status().state, 'unlicensed');
    const s = await lic.activate('BETA-KEY-STAGE-AND-DECK', ACCEPT);
    assert.strictEqual(s.state, 'licensed');
    assert.deepStrictEqual(s.entitlements.sort(), ['DECK_COMMAND', 'STAGE_COMMAND']);
    assert.strictEqual(s.acceptance.name, 'Pat Tester');
    // the clickwrap record reached the server with the activation
    const m = Object.values(srv.db.machines)[0];
    assert.strictEqual(m.metadata.acceptedEmail, 'pat@example.com');
    assert.strictEqual(m.metadata.agreementVersion, 'beta-2026-12');
    // audit log written
    assert.match(fs.readFileSync(path.join(dataDir, 'license-audit.log'), 'utf8'), /accepted by Pat Tester/);
    // offline: server gone, status still licensed from the signed file
    srv.server.close();
    assert.strictEqual(lic.status().state, 'licensed');
  } finally { srv.server.close(); }
});

test('same key and computer in a second app reuses the activation', async () => {
  const srv = await makeServer();
  try {
    const a = makeLic(srv, { entitlement: 'STAGE_COMMAND' });
    await a.lic.activate('BETA-KEY-STAGE-AND-DECK', ACCEPT);
    const b = makeLic(srv, { entitlement: 'DECK_COMMAND' });
    const s = await b.lic.activate('BETA-KEY-STAGE-AND-DECK', ACCEPT);
    assert.strictEqual(s.state, 'licensed');
    assert.strictEqual(Object.keys(srv.db.machines).length, 1);
  } finally { srv.server.close(); }
});

test('refuses a key without this app\'s entitlement', async () => {
  const srv = await makeServer();
  try {
    const { lic } = makeLic(srv);
    await assert.rejects(lic.activate('DECK-ONLY-KEY-000000', ACCEPT), /does not include Stage Command/);
  } finally { srv.server.close(); }
});

test('refuses expired and unknown keys, and requires acceptance', async () => {
  const srv = await makeServer();
  try {
    const { lic } = makeLic(srv);
    await assert.rejects(lic.activate('OLD-EXPIRED-KEY-0000', ACCEPT), /expired/);
    await assert.rejects(lic.activate('NOPE-NOPE-NOPE', ACCEPT), /not found/);
    await assert.rejects(lic.activate('BETA-KEY-STAGE-AND-DECK', { ...ACCEPT, agreed: false }), /accept the agreement/);
    await assert.rejects(lic.activate('BETA-KEY-STAGE-AND-DECK', { ...ACCEPT, email: '' }), /name and email/);
  } finally { srv.server.close(); }
});

test('machine limit gives a clear message', async () => {
  const srv = await makeServer();
  try {
    await makeLic(srv, { fingerprint: 'fp-1', entitlement: 'DECK_COMMAND' }).lic.activate('DECK-ONLY-KEY-000000', ACCEPT);
    const second = makeLic(srv, { fingerprint: 'fp-2', entitlement: 'DECK_COMMAND' });
    await assert.rejects(second.lic.activate('DECK-ONLY-KEY-000000', ACCEPT), /maximum number of computers/);
  } finally { srv.server.close(); }
});

test('edited or copied license files are rejected', async () => {
  const srv = await makeServer();
  try {
    const { lic, dataDir } = makeLic(srv);
    await lic.activate('BETA-KEY-STAGE-AND-DECK', ACCEPT);
    const p = path.join(dataDir, 'license.json');
    const good = fs.readFileSync(p, 'utf8');

    // 1. tamper with the signed payload
    const st = JSON.parse(good);
    const body = st.machineFile.replace(/-----(BEGIN|END) MACHINE FILE-----/g, '').replace(/\s+/g, '');
    const outer = JSON.parse(Buffer.from(body, 'base64').toString());
    const inner = JSON.parse(Buffer.from(outer.enc, 'base64').toString());
    inner.included[0].attributes.expiry = '2099-01-01T00:00:00Z';
    outer.enc = Buffer.from(JSON.stringify(inner)).toString('base64');
    st.machineFile = '-----BEGIN MACHINE FILE-----\n' + Buffer.from(JSON.stringify(outer)).toString('base64') + '\n-----END MACHINE FILE-----';
    fs.writeFileSync(p, JSON.stringify(st));
    assert.strictEqual(lic.status().reason, 'TAMPERED');

    // 2. copy a valid file to a different computer
    fs.writeFileSync(p, good);
    const other = makeLic(srv, { dataDir, fingerprint: 'fp-someone-else' });
    assert.strictEqual(other.lic.status().state, 'locked');
    assert.strictEqual(other.lic.status().reason, 'WRONG_MACHINE');
  } finally { srv.server.close(); }
});

test('offline too long: grace period, then locked; renewing fixes it', async () => {
  const srv = await makeServer();
  try {
    const { lic, clock } = makeLic(srv);
    await lic.activate('BETA-KEY-STAGE-AND-DECK', ACCEPT);
    clock.t += 32 * DAY;                     // file lasts 30 days
    assert.strictEqual(lic.status().state, 'grace');
    clock.t += 6 * DAY;                      // 38 days: past 7-day grace
    assert.strictEqual(lic.status().state, 'locked');
    srv.db.clock = clock.t;                  // back online
    assert.strictEqual((await lic.refresh()).state, 'licensed');
  } finally { srv.server.close(); }
});

test('license end date: warning, grace, then locked', async () => {
  const srv = await makeServer();
  try {
    const { lic, clock } = makeLic(srv);
    await lic.activate('BETA-KEY-STAGE-AND-DECK', ACCEPT);   // ends 2027-03-10
    clock.t = Date.parse('2027-03-01T00:00:00Z'); srv.db.clock = clock.t;
    await lic.refresh();
    assert.strictEqual(lic.status().reason, 'EXPIRING_SOON');
    clock.t = Date.parse('2027-03-12T00:00:00Z');
    assert.strictEqual(lic.status().state, 'grace');
    clock.t = Date.parse('2027-03-20T00:00:00Z');
    assert.strictEqual(lic.status().state, 'locked');
  } finally { srv.server.close(); }
});

test('winding the clock back is caught', async () => {
  const srv = await makeServer();
  try {
    const { lic, clock } = makeLic(srv);
    await lic.activate('BETA-KEY-STAGE-AND-DECK', ACCEPT);
    clock.t += 20 * DAY; lic.status();
    clock.t -= 10 * DAY;
    assert.strictEqual(lic.status().reason, 'CLOCK');
  } finally { srv.server.close(); }
});

test('network failure during refresh never removes a working license', async () => {
  const srv = await makeServer();
  const { lic } = makeLic(srv);
  await lic.activate('BETA-KEY-STAGE-AND-DECK', ACCEPT);
  srv.server.close();
  await new Promise(r => setTimeout(r, 50));
  assert.strictEqual((await lic.refresh()).state, 'licensed');
});

test('deactivate frees the seat for another computer', async () => {
  const srv = await makeServer();
  try {
    const a = makeLic(srv, { fingerprint: 'fp-1', entitlement: 'DECK_COMMAND' });
    await a.lic.activate('DECK-ONLY-KEY-000000', ACCEPT);
    assert.strictEqual((await a.lic.deactivate()).state, 'unlicensed');
    assert.strictEqual(Object.keys(srv.db.machines).length, 0);
    const b = makeLic(srv, { fingerprint: 'fp-2', entitlement: 'DECK_COMMAND' });
    assert.strictEqual((await b.lic.activate('DECK-ONLY-KEY-000000', ACCEPT)).state, 'licensed');
  } finally { srv.server.close(); }
});

test('encrypted machine files (aes-256-gcm) are read too', async () => {
  const srv = await makeServer({ encrypt: true });
  try {
    const { lic } = makeLic(srv);
    assert.strictEqual((await lic.activate('BETA-KEY-STAGE-AND-DECK', ACCEPT)).state, 'licensed');
  } finally { srv.server.close(); }
});

test('not configured reports unconfigured', () => {
  const lic = createLicensing({ appName: 'X', entitlement: 'X', config: {}, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'tclic-')) });
  assert.strictEqual(lic.status().state, 'unconfigured');
});
