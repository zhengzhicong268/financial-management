const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('mingxiDesktop', {
  getServerConfig: () => ipcRenderer.invoke('get-server-config'),
  connectServer: (url) => ipcRenderer.invoke('connect-server', url),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
})
