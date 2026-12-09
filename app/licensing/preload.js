// Bridge for the license window only. It can read the agreement and license
// status and ask for the few actions below — nothing else.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tcLicense', {
  info: () => ipcRenderer.invoke('tc-license:info'),
  activate: form => ipcRenderer.invoke('tc-license:activate', form),
  trial: () => ipcRenderer.invoke('tc-license:trial'),
  refresh: () => ipcRenderer.invoke('tc-license:refresh'),
  deactivate: () => ipcRenderer.invoke('tc-license:deactivate'),
  quit: () => ipcRenderer.invoke('tc-license:quit'),
  onMode: cb => ipcRenderer.on('license-mode', (_e, mode) => { try { cb(mode); } catch {} })
});
