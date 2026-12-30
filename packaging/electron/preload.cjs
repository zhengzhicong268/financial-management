const { contextBridge, ipcRenderer } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

let clientInfo = { platform: 'windows', version: '1.0.0', buildId: '0.0.0' }
try {
  const parsed = JSON.parse(fs.readFileSync(path.join(__dirname, 'client-build.json'), 'utf8'))
  if (parsed && parsed.buildId) clientInfo = { platform: 'windows', version: String(parsed.version || '1.0.0'), buildId: String(parsed.buildId) }
} catch {
  // fallback to default clientInfo
}

contextBridge.exposeInMainWorld('mingxiDesktop', {
  clientInfo,
  getServerConfig: () => ipcRenderer.invoke('get-server-config'),
  connectServer: (url) => ipcRenderer.invoke('connect-server', url),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  downloadInstaller: () => ipcRenderer.invoke('download-client-installer'),
})
