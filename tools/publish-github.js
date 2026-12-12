// Uploads the Windows installer and its update files (from `npm run dist` in app/) to a DRAFT GitHub
// release. Nothing reaches installed copies until you open the draft on GitHub and press "Publish release".
//
//   cd app && GH_TOKEN=<token> npm run publish:github    → the releases repo (app/package.json → build.publish)
//   cd app && GH_TOKEN=<token> npm run publish:bridge    → the old cue-console repo, same files
//
// Why two: installed Cue Console 1.7.x copies look for updates in tylergroom-glitch/cue-console. Stage
// Command 2.0.0 is built to look in the releases-only repo from then on, so publishing 2.0.0 in both
// places moves every installed copy across with one ordinary update. After that, only publish:github.
//
// GH_TOKEN: a fine-grained GitHub token with "Contents: Read and write" on that repository only.
// Give it in the command, never save it in this folder. The releases repository holds installers and
// update files only, no source code, and must be public: installed copies download from it without a token.
const fs = require('fs');
const path = require('path');

const appDir = path.join(__dirname, '..', 'app');
const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8'));
const version = pkg.version;
const pub = (pkg.build.publish || []).find((p) => p.provider === 'github');
if (!pub) { console.error('No GitHub "publish" entry in app/package.json → build.'); process.exit(1); }
const ri = process.argv.indexOf('--repo');
const owner = pub.owner;
const repo = ri > 0 ? process.argv[ri + 1] : pub.repo;
const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
if (!token) { console.error('Set GH_TOKEN (see the top of tools/publish-github.js).'); process.exit(1); }

const dist = path.join(appDir, 'dist');
const exe = `Stage-Command-Setup-${version}.exe`;
// the .blockmap only exists if differential downloads are turned on (nsis.differentialPackage)
const files = [exe, `${exe}.blockmap`, 'latest.yml'].filter((f) => f.endsWith('.blockmap') ? fs.existsSync(path.join(dist, f)) : true);
for (const f of files) {
  if (!fs.existsSync(path.join(dist, f))) { console.error(`No app/dist/${f}: run npm run dist in app/ first.`); process.exit(1); }
}
const yml = fs.readFileSync(path.join(dist, 'latest.yml'), 'utf8');
if (!yml.includes(`version: ${version}`) || !yml.includes(exe)) { console.error('app/dist/latest.yml is not for this version: run npm run dist again.'); process.exit(1); }

const api = async (method, url, body, headers = {}) => {
  const r = await fetch(url.startsWith('http') ? url : `https://api.github.com${url}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...headers },
    body,
  });
  if (r.status === 204) return null;
  const text = await r.text();
  const data = text ? JSON.parse(text) : null;
  if (!r.ok) { const e = new Error(`${method} ${url}: ${r.status} ${(data && data.message) || text}`); e.status = r.status; throw e; }
  return data;
};

// this version's section of CHANGELOG.md, as the release notes
function notes() {
  const text = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  const sec = text.split(/^## /m).slice(1).find((s) => s.startsWith(version));
  return sec ? sec.split('\n').slice(1).join('\n').trim() : `Stage Command ${version}`;
}

(async () => {
  try { await api('GET', `/repos/${owner}/${repo}`); } catch (e) {
    if (e.status === 404) {
      console.error(`\nThe repository ${owner}/${repo} doesn't exist, or this token can't see it.\nCreate it on GitHub (public, with a README so it has a first commit), then run this again.\n`);
      process.exit(1);
    }
    throw e;
  }
  const tag = `v${version}`;
  const all = await api('GET', `/repos/${owner}/${repo}/releases?per_page=100`);
  let rel = all.find((r) => r.tag_name === tag);
  if (rel && !rel.draft) { console.error(`\n${tag} is already published in ${repo}. Raise the version in app/package.json for a new release.\n`); process.exit(1); }
  if (!rel) {
    rel = await api('POST', `/repos/${owner}/${repo}/releases`, JSON.stringify({
      tag_name: tag, name: `Stage Command ${version}`, body: notes(), draft: true, prerelease: false,
    }));
    console.log(`Draft release ${tag} created in ${owner}/${repo}`);
  } else console.log(`Updating the existing draft ${tag} in ${owner}/${repo}`);

  for (const f of files) {
    const old = (rel.assets || []).find((a) => a.name === f);
    if (old) await api('DELETE', `/repos/${owner}/${repo}/releases/assets/${old.id}`);
    const buf = fs.readFileSync(path.join(dist, f));
    process.stdout.write(`  uploading ${f} (${(buf.length / 1048576).toFixed(1)} MB)… `);
    await api('POST', `https://uploads.github.com/repos/${owner}/${repo}/releases/${rel.id}/assets?name=${encodeURIComponent(f)}`, buf,
      { 'Content-Type': f.endsWith('.yml') ? 'text/yaml' : 'application/octet-stream', 'Content-Length': String(buf.length) });
    console.log('done');
  }
  console.log(`\nDraft ready: ${rel.html_url}\nInstalled copies get it once you open that page and press "Publish release".\n`);
})().catch((e) => { console.error('\n' + e.message); process.exit(1); });
