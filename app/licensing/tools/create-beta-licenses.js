#!/usr/bin/env node
// Create one beta license key per tester in Keygen.
//
//   KEYGEN_ACCOUNT_ID=...  KEYGEN_ADMIN_TOKEN=...  KEYGEN_POLICY_ID=... \
//     node create-beta-licenses.js testers.csv --expires 2027-03-31 [--dry-run]
//
// testers.csv has a header row: name,email,company
// Writes testers-keys.csv next to it with each tester's key. Sends no email:
// you send the keys yourself after checking the list.
//
// The admin token is a secret. Keep it in your terminal session only; never
// put it in the app, the repo or license-config.json.

'use strict';

const fs = require('fs');
const path = require('path');

function parseCsv(text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cells = []; let cur = ''; let q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true; else if (c === ',') { cells.push(cur); cur = ''; } else cur += c;
    }
    cells.push(cur);
    rows.push(cells.map(s => s.trim()));
  }
  const [head, ...body] = rows;
  const idx = n => head.findIndex(h => h.toLowerCase() === n);
  return body.map(r => ({ name: r[idx('name')] || '', email: r[idx('email')] || '', company: idx('company') >= 0 ? r[idx('company')] : '' }));
}

const csvCell = v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);

async function main() {
  const args = process.argv.slice(2);
  const file = args.find(a => !a.startsWith('--'));
  const dry = args.includes('--dry-run');
  const expIdx = args.indexOf('--expires');
  const expires = expIdx >= 0 ? args[expIdx + 1] : null;
  const { KEYGEN_ACCOUNT_ID: account, KEYGEN_ADMIN_TOKEN: token, KEYGEN_POLICY_ID: policy } = process.env;
  const apiBase = process.env.KEYGEN_API_BASE || 'https://api.keygen.sh';

  if (!file || !expires || !/^\d{4}-\d{2}-\d{2}$/.test(expires)) {
    console.error('Usage: node create-beta-licenses.js testers.csv --expires YYYY-MM-DD [--dry-run]');
    process.exit(1);
  }
  if (!dry && (!account || !token || !policy)) {
    console.error('Set KEYGEN_ACCOUNT_ID, KEYGEN_ADMIN_TOKEN and KEYGEN_POLICY_ID first.');
    process.exit(1);
  }

  const testers = parseCsv(fs.readFileSync(file, 'utf8')).filter(t => t.email);
  console.log(`${testers.length} tester(s), keys end ${expires}${dry ? ' — DRY RUN, nothing created' : ''}`);

  const out = [['name', 'email', 'company', 'license_key', 'expires']];
  for (const t of testers) {
    if (dry) { console.log(`  would create: ${t.name} <${t.email}>`); out.push([t.name, t.email, t.company, '(dry run)', expires]); continue; }
    const res = await fetch(`${apiBase}/v1/accounts/${account}/licenses`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.api+json', 'Content-Type': 'application/vnd.api+json' },
      body: JSON.stringify({ data: {
        type: 'licenses',
        attributes: {
          name: `Beta — ${t.name}${t.company ? ' (' + t.company + ')' : ''}`,
          expiry: new Date(expires + 'T23:59:59Z').toISOString(),
          metadata: { email: t.email, company: t.company, plan: 'Beta' }
        },
        relationships: { policy: { data: { type: 'policies', id: policy } } }
      } })
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = json.errors && json.errors[0];
      console.error(`  FAILED ${t.email}: ${(err && (err.detail || err.title)) || res.status}`);
      out.push([t.name, t.email, t.company, 'FAILED', expires]);
      continue;
    }
    console.log(`  created: ${t.name} <${t.email}>`);
    out.push([t.name, t.email, t.company, json.data.attributes.key, expires]);
  }

  const dest = path.join(path.dirname(file), path.basename(file, path.extname(file)) + '-keys.csv');
  fs.writeFileSync(dest, out.map(r => r.map(csvCell).join(',')).join('\n') + '\n');
  console.log('Wrote ' + dest + (dry ? '' : ' — it contains license keys, keep it private.'));
}

main().catch(e => { console.error(e.message); process.exit(1); });
