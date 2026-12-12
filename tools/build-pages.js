// Builds the pages Vercel publishes and the app ships, from src/:
//   src/index.html → index.html and app/web/index.html
//   src/view.html  → view.html  and app/web/view.html
//
// Why a build: installed Cue Console apps download only index.html and view.html from the
// website (app/main.js), never files beside them. So the Touchstone Command Design System is
// INLINED into each page: its stylesheets, its fonts (as data: URLs) and the icons
// (<i data-tc-icon="name"> becomes the SVG). The result is one self-contained file per page that
// works from the website, from the app's cache and from app/web/ offline, with any app version.
//
// The design system is a pinned copy in vendor/touchstone-command@<version>/ (never a CDN).
// The build refuses to finish if a page still references an asset on the internet.
//
//   node tools/build-pages.js          build
//   node tools/build-pages.js --check  fail if the built pages are out of date with src/
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const CHECK = process.argv.includes('--check');
const PAGES = ['index.html', 'view.html'];

function iconTable(vendorDir) {
  const js = fs.readFileSync(path.join(vendorDir, 'js', 'icons.js'), 'utf8');
  const start = js.indexOf('{', js.indexOf('iconMarkup'));
  let depth = 0, end = start;
  for (; end < js.length; end++) { if (js[end] === '{') depth++; else if (js[end] === '}' && --depth === 0) break; }
  return JSON.parse(js.slice(start, end + 1));
}
const svg = (inner, label) => `<svg class="tc-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"'}>${inner}</svg>`;

function inlineCss(file) {
  let css = fs.readFileSync(file, 'utf8');
  // fonts and other url(...) next to the stylesheet become data: URLs
  css = css.replace(/url\((['"]?)(\.\/[^'")]+)\1\)/g, (m, q, rel) => {
    const f = path.join(path.dirname(file), rel);
    const type = { '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' }[path.extname(f)] || 'application/octet-stream';
    return `url(data:${type};base64,${fs.readFileSync(f).toString('base64')})`;
  });
  return css;
}

function build(name) {
  const srcFile = path.join(ROOT, 'src', name);
  let html = fs.readFileSync(srcFile, 'utf8');
  let icons = null;
  // <link rel="stylesheet" href="../vendor/..."> → <style>…</style>
  html = html.replace(/<link rel="stylesheet" href="(\.\.\/vendor\/[^"]+)"\s*\/?>/g, (m, href) => {
    const f = path.join(path.dirname(srcFile), href);
    return `<style data-from="${href.replace('../', '')}">\n${inlineCss(f)}\n</style>`;
  });
  // <script src="../vendor/..."></script> → inline classic script
  html = html.replace(/<script src="(\.\.\/vendor\/[^"]+)"><\/script>/g, (m, href) => {
    const f = path.join(path.dirname(srcFile), href);
    return `<script data-from="${href.replace('../', '')}">\n${fs.readFileSync(f, 'utf8')}\n</script>`;
  });
  // <img src="../vendor/..."> or "../brand/..." (product logo) → data: URL. The logo file is used as supplied, never altered.
  html = html.replace(/<img src="(\.\.\/(?:vendor|brand)\/[^"]+)"/g, (m, href) => {
    const f = path.join(path.dirname(srcFile), href);
    const type = { '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml' }[path.extname(f)];
    return `<img src="data:${type};base64,${fs.readFileSync(f).toString('base64')}"`;
  });
  // <i data-tc-icon="name" [aria-label="…"]></i> → inline SVG
  html = html.replace(/<i data-tc-icon="([a-z0-9-]+)"(?: aria-label="([^"]*)")?><\/i>/g, (m, n, label) => {
    if (!icons) {
      const v = (html.match(/vendor\/(touchstone-command@[^/]+)\//) || [])[1];
      icons = iconTable(path.join(ROOT, 'vendor', v || fs.readdirSync(path.join(ROOT, 'vendor'))[0]));
    }
    if (!icons[n]) throw new Error(`${name}: no icon "${n}" in the design system`);
    return svg(icons[n], label);
  });
  // nothing may come from the internet (shows run offline; no CDNs)
  const ext = [...html.matchAll(/<(?:link|script|img)[^>]+(?:href|src)="(https?:)?\/\/[^"]+"/g)].map((m) => m[0]);
  const cssExt = [...html.matchAll(/@import\s+url\(["']?https?:|url\(["']?https?:\/\/[^)]+\)/g)].map((m) => m[0]);
  if (ext.length || cssExt.length) throw new Error(`${name} loads from the internet:\n  ${[...ext, ...cssExt].join('\n  ')}`);
  if (/\.\.\/vendor\//.test(html.replace(/data-from="[^"]*"/g, ''))) throw new Error(`${name}: a ../vendor reference was not inlined`);
  const banner = `<!-- Built by tools/build-pages.js from src/${name}. Edit src/${name}, then run: node tools/build-pages.js -->\n`;
  return html.replace(/^<!DOCTYPE html>\n?/i, (d) => d + banner);
}

let stale = [];
for (const name of PAGES) {
  const out = build(name);
  for (const dest of [path.join(ROOT, name), path.join(ROOT, 'app', 'web', name)]) {
    const cur = fs.existsSync(dest) ? fs.readFileSync(dest, 'utf8') : null;
    if (CHECK) { if (cur !== out) stale.push(path.relative(ROOT, dest)); continue; }
    if (cur !== out) fs.writeFileSync(dest, out);
  }
  if (!CHECK) console.log(`built ${name} (${Math.round(out.length / 1024)} KB) → ${name}, app/web/${name}`);
}
if (CHECK) {
  if (stale.length) { console.error(`Out of date with src/ (run node tools/build-pages.js):\n  ${stale.join('\n  ')}`); process.exit(1); }
  console.log('built pages are up to date');
}
