// Loads the app's vendored Touchstone Command design system into the license
// window. The app passes the folder (a file: URL) as ?ds=… so this one window
// works in every app, wherever that app keeps its pinned copy.
(() => {
  const ds = new URLSearchParams(location.search).get('ds');
  if (!ds || !/^file:/.test(ds)) return;
  const base = ds.replace(/\/?$/, '/');
  for (const f of ['fonts/fonts.css', 'css/tokens.css', 'css/themes.css', 'css/icons.css', 'css/ui.css']) {
    document.write('<link rel="stylesheet" href="' + encodeURI(base + f).replace(/"/g, '%22') + '">');
  }
})();
