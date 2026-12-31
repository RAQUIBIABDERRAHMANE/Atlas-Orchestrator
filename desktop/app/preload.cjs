// The only things a page of Atlas can ask of the application.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('atlasDesktop', {
  options: () => ipcRenderer.invoke('options'),
  change: (patch) => ipcRenderer.invoke('change', patch),
  retry: () => ipcRenderer.invoke('retry'),
  openLogs: () => ipcRenderer.invoke('logs'),
});
