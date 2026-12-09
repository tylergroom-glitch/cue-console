// A small fake Keygen server for tests. It signs machine files with a
// throwaway Ed25519 key, the same way Keygen does.
'use strict';

const http = require('http');
const crypto = require('crypto');

function makeServer({ encrypt = false } = {}) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const pubHex = publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('hex');

  const db = {
    clock: Date.parse('2026-12-10T12:00:00Z'),
    licenses: {
      'BETA-KEY-STAGE-AND-DECK': { id: 'lic-1', expiry: '2027-03-10T00:00:00Z', status: 'ACTIVE', ents: ['STAGE_COMMAND', 'DECK_COMMAND'], maxMachines: 2 },
      'DECK-ONLY-KEY-000000': { id: 'lic-2', expiry: null, status: 'ACTIVE', ents: ['DECK_COMMAND'], maxMachines: 1 },
      'OLD-EXPIRED-KEY-0000': { id: 'lic-3', expiry: '2026-01-01T00:00:00Z', status: 'EXPIRED', ents: ['STAGE_COMMAND'], maxMachines: 1 }
    },
    machines: {},
    seq: 0
  };
  const byId = id => Object.entries(db.licenses).find(([, l]) => l.id === id);
  const machinesOf = id => Object.values(db.machines).filter(m => m.license === id);

  function licenseJson(key, l) {
    return { id: l.id, type: 'licenses', attributes: { key, name: 'Beta', expiry: l.expiry, status: l.status, metadata: {} } };
  }

  function sign(machine, key, ttl) {
    const [k, l] = byId(machine.license);
    const payload = {
      meta: { issued: new Date(db.clock).toISOString(), expiry: new Date(db.clock + ttl * 1000).toISOString(), ttl },
      data: { id: machine.id, type: 'machines', attributes: { fingerprint: machine.fingerprint, name: machine.name, metadata: machine.metadata } },
      included: [licenseJson(k, l), ...l.ents.map((c, i) => ({ id: 'ent-' + i, type: 'entitlements', attributes: { code: c } }))]
    };
    let enc, alg;
    if (encrypt) {
      const aesKey = crypto.createHash('sha256').update(key + machine.fingerprint).digest();
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
      const ct = Buffer.concat([c.update(JSON.stringify(payload)), c.final()]);
      enc = [ct, iv, c.getAuthTag()].map(b => b.toString('base64')).join('.');
      alg = 'aes-256-gcm+ed25519';
    } else {
      enc = Buffer.from(JSON.stringify(payload)).toString('base64');
      alg = 'base64+ed25519';
    }
    const sig = crypto.sign(null, Buffer.from('machine/' + enc), privateKey).toString('base64');
    const body = Buffer.from(JSON.stringify({ enc, sig, alg })).toString('base64');
    return `-----BEGIN MACHINE FILE-----\n${body.match(/.{1,64}/g).join('\n')}\n-----END MACHINE FILE-----\n`;
  }

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => raw += c);
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const route = url.pathname.replace(/^\/v1\/accounts\/acct-1/, '');
      const body = raw ? JSON.parse(raw) : null;
      const auth = (req.headers.authorization || '').replace(/^License /, '');
      const send = (status, json) => { res.writeHead(status, { 'Content-Type': 'application/vnd.api+json' }); res.end(JSON.stringify(json)); };
      const authed = db.licenses[auth];

      if (req.method === 'POST' && route === '/licenses/actions/validate-key') {
        const { key, scope } = body.meta;
        const l = db.licenses[key];
        if (!l) return send(200, { data: null, meta: { valid: false, code: 'NOT_FOUND', detail: 'does not exist' } });
        let code = 'VALID';
        const ms = machinesOf(l.id);
        if (l.status === 'EXPIRED' || (l.expiry && Date.parse(l.expiry) < db.clock)) code = 'EXPIRED';
        else if (scope.entitlements && !scope.entitlements.every(e => l.ents.includes(e))) code = 'ENTITLEMENTS_MISSING';
        else if (!ms.length) code = 'NO_MACHINES';
        else if (!ms.some(m => m.fingerprint === scope.fingerprint)) code = 'FINGERPRINT_SCOPE_MISMATCH';
        return send(200, { data: licenseJson(key, l), meta: { valid: code === 'VALID', code } });
      }
      if (!authed) return send(401, { errors: [{ title: 'Unauthorized', code: 'TOKEN_INVALID' }] });

      if (req.method === 'GET' && route === '/machines') {
        const fp = url.searchParams.get('fingerprint');
        return send(200, { data: machinesOf(authed.id).filter(m => m.fingerprint === fp).map(m => ({ id: m.id, type: 'machines' })) });
      }
      if (req.method === 'POST' && route === '/machines') {
        const a = body.data.attributes;
        if (machinesOf(authed.id).length >= authed.maxMachines) {
          return send(422, { errors: [{ title: 'Unprocessable', detail: 'machine count has exceeded maximum allowed for license', code: 'MACHINE_LIMIT_EXCEEDED' }] });
        }
        const id = 'mach-' + (++db.seq);
        db.machines[id] = { id, license: body.data.relationships.license.data.id, fingerprint: a.fingerprint, name: a.name, metadata: a.metadata };
        return send(201, { data: { id, type: 'machines', attributes: a } });
      }
      let m = /^\/machines\/([^/]+)\/actions\/check-out$/.exec(route);
      if (req.method === 'POST' && m) {
        const mach = db.machines[m[1]];
        if (!mach || mach.license !== authed.id) return send(404, { errors: [{ title: 'Not found', code: 'NOT_FOUND' }] });
        return send(200, { data: { type: 'machine-files', attributes: { certificate: sign(mach, auth, Number(url.searchParams.get('ttl'))) } } });
      }
      m = /^\/machines\/([^/]+)$/.exec(route);
      if (req.method === 'DELETE' && m) {
        if (!db.machines[m[1]]) return send(404, { errors: [{ title: 'Not found' }] });
        delete db.machines[m[1]];
        res.writeHead(204); return res.end();
      }
      send(404, { errors: [{ title: 'no route ' + route }] });
    });
  });

  return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    resolve({ server, db, pubHex, privateKey, base: `http://127.0.0.1:${server.address().port}` });
  }));
}

module.exports = { makeServer };
