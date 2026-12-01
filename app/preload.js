// A small, deliberate bridge: the console page can read and change update
// settings, and nothing else.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cueApp', {
  version: () => ipcRenderer.invoke('app-version'),
  getUpdatePrefs: () => ipcRenderer.invoke('update-prefs-get'),
  setUpdatePrefs: prefs => ipcRenderer.invoke('update-prefs-set', prefs),
  checkNow: () => ipcRenderer.invoke('update-check-now'),
  applyPageNow: () => ipcRenderer.invoke('apply-page-now'),
  listDisplays: () => ipcRenderer.invoke('list-displays'),

  // timer feed for other software on the network
  feedStatus: () => ipcRenderer.invoke('feed-status'),
  feedConfig: opts => ipcRenderer.invoke('feed-config', opts),
  feedPush: payload => ipcRenderer.send('feed-push', payload),
  onSlides: cb => ipcRenderer.on('feed-slides', (e, data) => { try { cb(data); } catch {} })
});
