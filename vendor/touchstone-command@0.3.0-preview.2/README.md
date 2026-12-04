# Touchstone Command Design System 0.3.0-preview.2 (vendored)

> **UNRELEASED TRIAL COPY.** Vendored with --allow-unreleased from a working tree. Never ship it to a show machine.

A pinned copy. Don't edit these files: upgrade by vendoring a new version next to this one, testing, then switching paths. Everything here works offline; nothing loads from a CDN.

## Load order

```html
<html data-tc-theme="dark" data-tc-density="standard">
<head>
  <link rel="stylesheet" href="vendor/touchstone-command@0.3.0-preview.2/fonts/fonts.css">
  <link rel="stylesheet" href="vendor/touchstone-command@0.3.0-preview.2/css/tokens.css">
  <link rel="stylesheet" href="vendor/touchstone-command@0.3.0-preview.2/css/themes.css">
  <link rel="stylesheet" href="vendor/touchstone-command@0.3.0-preview.2/css/icons.css">
  <link rel="stylesheet" href="vendor/touchstone-command@0.3.0-preview.2/css/ui.css">
  <link rel="stylesheet" href="vendor/touchstone-command@0.3.0-preview.2/css/production-ui.css">
  <script type="module" src="vendor/touchstone-command@0.3.0-preview.2/js/ui.js"></script>
  <script type="module" src="vendor/touchstone-command@0.3.0-preview.2/js/production-ui.js"></script>
</head>
```

- Themes: `dark` · `light` · `blackout` · `high-contrast`. Densities: `compact` · `standard` · `comfortable`.
- Pages opened from `file://` (Chromium blocks ES modules there): use `<script src=".../js/ui.classic.js"></script>` instead of the module. Same elements.
- `css/production-ui.css` holds the live-production components (MachineStatus, DeckCard, ProductionButton, TransportControls, OperationalToggle, HoldConfirm). It builds on `ui.css`, so load it after. `js/production-ui.js` defines `tc-hold-confirm` (`js/production-ui.classic.js` for `file://` pages); the rest are CSS-only.
- `js/ui.js` defines the custom elements (`tc-toggle-button`, `tc-toggle-group`, `tc-numeric-input`, `tc-search-input`, `tc-tabs`, `tc-tooltip`). CSS-only components need no JavaScript.
- `js/icons.js` exports `icon(name, {label})`; `icons/sprite.svg` has `#tc-icon-<name>` symbols for `<svg><use></svg>`.
- `js/themes.js` exports `setTheme()`, `setDensity()` and resolved values (canvas drawing, Stream Deck key images).
- Program outputs (confidence monitors, multiview) use tokens only.

Component documentation lives in the design-system repository (`docs/components/`) and Touchstone Command Studio.

## Integrity

`MANIFEST.json` lists the version, source commit and a SHA-256 for every file. Check a copy with:

```bash
node -e "const m=require('./MANIFEST.json');const c=require('crypto'),f=require('fs');for(const[p,h]of Object.entries(m.files))if(c.createHash('sha256').update(f.readFileSync(p)).digest('hex')!==h)console.log('CHANGED',p)"
```

## Licences

Fonts: SIL Open Font License (`fonts/OFL-*.txt`). Icons: Lucide, ISC (`LICENSES/lucide-ISC.txt`). Logos: Touchstone Command, all rights reserved; never modified.
