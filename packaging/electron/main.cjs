const { app, BrowserWindow, Menu, ipcMain, dialog, session, shell } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

let mainWindow = null
let savedServerUrl = ''
const trustedHosts = new Set()

function readDefaultServerUrl() {
  if (process.env.MINGXI_SERVER_URL) return process.env.MINGXI_SERVER_URL.replace(/\/$/, '')
  try {
    const text = fs.readFileSync(path.join(__dirname, 'default-server-url.txt'), 'utf8').trim()
    if (text) return text
  } catch {
    // fall through
  }
  return 'https://127.0.0.1:3443'
}

function configFilePath() {
  return path.join(app.getPath('userData'), 'server-url.txt')
}

function loadSavedServerUrl() {
  try {
    const text = fs.readFileSync(configFilePath(), 'utf8').trim()
    if (text) savedServerUrl = text
  } catch {
    // not set yet
  }
}

function normalizeServerUrl(raw) {
  let url = String(raw || '').trim()
  if (!url) return ''
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`
  url = url.replace(/\/+$/, '')
  const parsed = new URL(url)
  if (!parsed.hostname) throw new Error('服务器地址无效')
  return url
}

function showSetupPage(errorMessage = '') {
  if (!mainWindow) return
  mainWindow.loadFile('setup.html', { query: errorMessage ? { error: errorMessage } : {} }).catch(() => {})
}

function connectToServer(url) {
  savedServerUrl = normalizeServerUrl(url)
  fs.mkdirSync(path.dirname(configFilePath()), { recursive: true })
  fs.writeFileSync(configFilePath(), savedServerUrl, 'utf8')
  if (!mainWindow) return
  mainWindow.loadURL(savedServerUrl).catch((err) => {
    showSetupPage(`无法连接到服务器 ${savedServerUrl}：${err.message}。请确认公司服务器已启动且本机处于同一局域网。`)
  })
}

const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(() => {
    loadSavedServerUrl()

    const ses = session.defaultSession
    ses.on('will-download', (_event, item) => {
      if (!item.getURL().includes('/api/v1/downloads/windows')) return
      const savePath = path.join(app.getPath('downloads'), item.getFilename())
      item.setSavePath(savePath)
      item.once('done', (_e, state) => {
        if (state !== 'completed' || !mainWindow || mainWindow.isDestroyed()) return
        dialog.showMessageBox(mainWindow, {
          type: 'info',
          title: '安装包已下载完成',
          message: '新版明晰财务安装包已保存到下载目录',
          detail: `文件路径：${savePath}\n\n点击「立即运行安装包」可按原设置覆盖升级，你的服务器地址与登录数据会保留。`,
          buttons: ['立即运行安装包', '打开所在文件夹', '稍后安装'],
          defaultId: 0,
          cancelId: 2,
        }).then((res) => {
          if (res.response === 0) shell.openPath(savePath).catch(() => {})
          else if (res.response === 1) shell.showItemInFolder(savePath)
        }).catch(() => {})
      })
    })

    app.on('certificate-error', (event, _webContents, url, error, _certificate, callback) => {
      event.preventDefault()
      let host = ''
      try {
        host = new URL(url).hostname
      } catch {
        callback(false)
        return
      }
      if (trustedHosts.has(host)) {
        callback(true)
        return
      }
      dialog.showMessageBox(mainWindow, {
        type: 'warning',
        title: '服务器证书确认',
        message: `服务器「${host}」的证书未被系统默认信任`,
        detail: `${error}\n\n如果你连接的是公司局域网自签名 HTTPS 服务器，可以点击「信任并继续」，数据仍会通过 HTTPS 加密传输。`,
        buttons: ['信任并继续', '取消'],
        defaultId: 0,
        cancelId: 1,
      }).then((result) => {
        if (result.response === 0) {
          trustedHosts.add(host)
          callback(true)
        } else {
          callback(false)
        }
      })
    })

    ipcMain.handle('get-server-config', () => ({
      serverUrl: savedServerUrl,
      defaultServerUrl: readDefaultServerUrl(),
    }))

    ipcMain.handle('connect-server', (_event, url) => {
      connectToServer(url)
      return { ok: true, url: savedServerUrl }
    })

    ipcMain.handle('download-client-installer', () => {
      if (!mainWindow || !savedServerUrl) return { ok: false }
      try {
        const target = new URL('/api/v1/downloads/windows', savedServerUrl).toString()
        mainWindow.webContents.downloadURL(target)
        return { ok: true }
      } catch (err) {
        return { ok: false, message: String(err) }
      }
    })

    ipcMain.handle('open-external', (_event, url) => {
      try {
        const parsed = new URL(url)
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') shell.openExternal(url)
      } catch {
        // ignore invalid urls
      }
    })

    const menuTemplate = [
      {
        label: '系统',
        submenu: [
          { label: '更改服务器地址…', accelerator: 'Ctrl+Shift+S', click: () => showSetupPage() },
          { label: '重新加载页面', accelerator: 'CmdOrCtrl+R', click: () => mainWindow?.reload() },
          { label: '强制刷新（忽略缓存）', accelerator: 'Ctrl+Shift+R', click: () => mainWindow?.webContents.reloadIgnoringCache() },
          { type: 'separator' },
          { role: 'resetZoom', label: '实际大小' },
          { role: 'zoomIn', label: '放大' },
          { role: 'zoomOut', label: '缩小' },
          { type: 'separator' },
          { role: 'togglefullscreen', label: '切换全屏' },
          { type: 'separator' },
          { role: 'quit', label: '退出明晰财务' },
        ],
      },
      {
        label: '帮助',
        submenu: [
          {
            label: '关于明晰财务',
            click: () => {
              dialog.showMessageBox(mainWindow, {
                type: 'info',
                title: '关于明晰财务',
                message: '明晰财务 Windows 客户端 1.0.0',
                detail: `当前服务器地址：${savedServerUrl || '尚未配置（本地引导页）'}\n默认服务器地址：${readDefaultServerUrl()}`,
              })
            },
          },
        ],
      },
    ]
    Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate))

    mainWindow = new BrowserWindow({
      width: 1280,
      height: 820,
      minWidth: 960,
      minHeight: 640,
      title: '明晰财务',
      backgroundColor: '#f5f7f6',
      autoHideMenuBar: true,
      icon: path.join(__dirname, 'icon.ico'),
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    })

    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      try {
        const parsed = new URL(url)
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          if (savedServerUrl && parsed.origin === new URL(savedServerUrl).origin) return { action: 'allow' }
        }
      } catch {
        // ignore
      }
      shell.openExternal(url).catch(() => {})
      return { action: 'deny' }
    })

    if (savedServerUrl) {
      mainWindow.loadURL(savedServerUrl).catch((err) => {
        showSetupPage(`首次自动连接服务器失败：${err.message}。请检查地址或网络后重试。`)
      })
    } else {
      showSetupPage()
    }
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
