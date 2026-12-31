import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export function ensurePureNodeExecutable() {
  if (!process.versions.electron) return process.execPath
  const cacheDir = path.join(projectRoot, 'tools', 'pure-node')
  const nodeExe = path.join(cacheDir, process.platform === 'win32' ? 'node.exe' : 'node')
  const isPure = (bin) => {
    if (!fs.existsSync(bin)) return false
    const probe = spawnSync(bin, ['-p', 'process.versions.electron ? "electron" : "pure"'], { encoding: 'utf8' })
    return probe.status === 0 && probe.stdout.trim() === 'pure'
  }
  if (isPure(nodeExe)) return nodeExe

  fs.mkdirSync(cacheDir, { recursive: true })
  const version = 'v22.14.0'
  const archiveName = process.platform === 'win32' ? `node-${version}-win-x64.zip` : `node-${version}-linux-x64.tar.xz`
  const archivePath = path.join(cacheDir, archiveName)
  if (!fs.existsSync(archivePath)) {
    console.log(`当前运行环境基于 Electron（无法用于 asar 打包），正在下载官方便携版 Node ${version}…`)
    const url = `https://npmmirror.com/mirrors/node/${version}/${archiveName}`
    run('curl', ['-L', '--fail', '--retry', '3', '--max-time', '180', '-o', archivePath, url])
  }
  if (process.platform === 'win32') {
    run('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${path.join(cacheDir, 'extract').replace(/'/g, "''")}' -Force`])
    const extractedExe = path.join(cacheDir, 'extract', `node-${version}-win-x64`, 'node.exe')
    fs.copyFileSync(extractedExe, nodeExe)
  } else {
    run('tar', ['-xf', archivePath, '-C', cacheDir])
    fs.copyFileSync(path.join(cacheDir, `node-${version}-linux-x64`, 'bin', 'node'), nodeExe)
    fs.chmodSync(nodeExe, 0o755)
  }
  if (!isPure(nodeExe)) throw new Error('下载的纯净 Node 校验失败')
  return nodeExe
}

export const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
export const downloadsDir = path.join(projectRoot, 'downloads')
export const manifestPath = path.join(downloadsDir, 'manifest.json')

export function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`命令执行失败（退出码 ${result.status}）：${command} ${args.slice(0, 3).join(' ')}`)
}

export function runCapture(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options })
  if (result.status !== 0) throw new Error(`命令执行失败：${command}\n${result.stderr || result.stdout || ''}`)
  return `${result.stdout || ''}${result.stderr || ''}`.trim()
}

export function getLanIPv4() {
  const interfaces = os.networkInterfaces()
  const preferred = []
  const fallback = []
  for (const [name, addresses] of Object.entries(interfaces)) {
    const isVirtual = /vmware|virtualbox|hyper-v|vethernet|wsl|docker|tailscale|zerotier|loopback/i.test(name)
    for (const addr of addresses || []) {
      if (addr.family !== 'IPv4' || addr.internal || addr.address.startsWith('169.254.')) continue
      if (isVirtual) fallback.push(addr.address)
      else preferred.push(addr.address)
    }
  }
  const nonHotspot = preferred.filter((ip) => ip.startsWith('192.168.') && !ip.startsWith('192.168.43.'))
  return [...nonHotspot, ...preferred.filter((ip) => ip.startsWith('192.168.')), ...preferred, ...fallback][0] || '127.0.0.1'
}

export function createBuildId(version) {
  if (process.env.MINGXI_BUILD_ID?.trim()) return process.env.MINGXI_BUILD_ID.trim().replace(/[^a-zA-Z0-9.]/g, '')
  return `${version}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
}

export function isReleaseBuild() {
  return process.argv.includes('--release') || process.env.MINGXI_RELEASE === '1'
}

export function isPrivateLanUrl(value) {
  const raw = String(value || '').trim()
  if (!raw) return false
  let hostname = ''
  try {
    hostname = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.replace(/^\[|\]$/g, '')
  } catch {
    return true
  }
  if (hostname === 'localhost' || hostname.endsWith('.local') || hostname === '::1') return true
  const m = hostname.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/)
  if (!m) return false
  const [, a, b] = m.map(Number)
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)
}

export function getDefaultServerUrl() {
  const idx = process.argv.indexOf('--server-url')
  const explicit = (idx >= 0 && process.argv[idx + 1]) ? process.argv[idx + 1].trim() : (process.env.DEFAULT_SERVER_URL?.trim() || '')
  if (isReleaseBuild()) {
    if (explicit && isPrivateLanUrl(explicit)) {
      throw new Error(`公开发布构建不能预填私有局域网/本机回环地址（当前值：${explicit}）。请使用公网域名或不传 --server-url。`)
    }
    return explicit.replace(/\/$/, '')
  }
  if (explicit) return explicit.replace(/\/$/, '')
  return `https://${getLanIPv4()}:3443`
}

export function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
}

export function updatePackageManifest(platform, entry) {
  fs.mkdirSync(downloadsDir, { recursive: true })
  let manifest = { version: entry.version, updatedAt: new Date().toISOString(), packages: {} }
  if (fs.existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
      if (parsed && typeof parsed === 'object') manifest = { ...manifest, ...parsed, packages: { ...(parsed.packages || {}) } }
    } catch {
      // rewrite broken manifest
    }
  }
  manifest.packages[platform] = entry
  manifest.version = entry.version
  manifest.updatedAt = new Date().toISOString()
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
}
