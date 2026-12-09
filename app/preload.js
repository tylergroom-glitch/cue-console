// A small, deliberate bridge: the console page can read and change update
// settings, see the license status, and nothing else.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cueApp', {
  version: () => ipcRenderer.invoke('app-version'),
  getUpdatePrefs: () => ipcRenderer.invoke('update-prefs-get'),
  setUpdatePrefs: prefs => ipcRenderer.invoke('update-prefs-set', prefs),
  checkNow: () => ipcRenderer.invoke('update-check-now'),
  applyPageNow: () => ipcRenderer.invoke('apply-page-now'),
  listDisplays: () => ipcRenderer.invoke('list-displays'),

  // license: read-only status, and a way to open the license window
  licenseStatus: () => ipcRenderer.invoke('license-status'),
  openLicense: () => ipcRenderer.invoke('license-open'),

  // timer feed for other software on the network
  feedStatus: () => ipcRenderer.invoke('feed-status'),
  feedConfig: opts => ipcRenderer.invoke('feed-config', opts),
  feedPush: payload => ipcRenderer.send('feed-push', payload),
  onSlides: cb => ipcRenderer.on('feed-slides', (e, data) => { try { cb(data); } catch {} }),

  // video countdowns from Mitti, Resolume or Millumin
  oscStatus: () => ipcRenderer.invoke('osc-status'),
  oscConfig: opts => ipcRenderer.invoke('osc-config', opts),
  oscMonitor: on => ipcRenderer.invoke('osc-monitor', on),
  oscMonitorText: () => ipcRenderer.invoke('osc-monitor-text'),
  oscMonitorClear: () => ipcRenderer.invoke('osc-monitor-clear'),
  onPlayback: cb => ipcRenderer.on('playback', (e, data) => { try { cb(data); } catch {} })
});
