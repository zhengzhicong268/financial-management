import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { projectRoot, downloadsDir, createBuildId, getDefaultServerUrl, isReleaseBuild, isPrivateLanUrl, run, runCapture, sha256File, updatePackageManifest, ensurePureNodeExecutable } from './lib/package-build-utils.mjs'
import { generateThirdPartyNotices } from './generate-third-party-notices.mjs'

if (process.versions.electron) {
  const pureNode = ensurePureNodeExecutable()
  const child = spawnSync(pureNode, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: 'inherit', env: process.env })
  process.exit(child.status ?? 1)
}

const APP_VERSION = process.env.MINGXI_APP_VERSION || '1.0.0'
const electronDir = path.join(projectRoot, 'packaging', 'electron')
const builderPkg = path.join(electronDir, 'node_modules', 'electron-builder', 'package.json')

if (!fs.existsSync(builderPkg)) {
  console.log('首次构建：安装 electron 与 electron-builder 依赖…')
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  run(npmCmd, ['install', '--registry=https://registry.npmmirror.com', '--no-audit', '--no-fund'], {
    cwd: electronDir,
    env: { ...process.env, ELECTRON_MIRROR: 'https://npmmirror.com/mirrors/electron/' },
  })
}

const buildId = createBuildId(APP_VERSION)
const defaultServerUrl = getDefaultServerUrl()
fs.writeFileSync(path.join(electronDir, 'default-server-url.txt'), `${defaultServerUrl}\n`, 'utf8')
fs.writeFileSync(path.join(electronDir, 'client-build.json'), JSON.stringify({ platform: 'windows', version: APP_VERSION, buildId, builtAt: new Date().toISOString() }, null, 2), 'utf8')
generateThirdPartyNotices([path.join(electronDir, 'THIRD_PARTY_NOTICES.txt')])
console.log(defaultServerUrl ? `Windows 客户端首次启动默认预填服务器地址：${defaultServerUrl}` : 'Windows 客户端未预填服务器地址（首次启动进入服务器地址填写页）')

const iconPath = path.join(electronDir, 'icon.ico')
const iconSource = path.join(projectRoot, 'public', 'icons', 'icon-512.png')
try {
  const pyScript = `from PIL import Image; im=Image.open(r"${iconSource}"); im.save(r"${iconPath}", sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])`
  runCapture('python', ['-c', pyScript])
} catch {
  if (!fs.existsSync(iconPath)) throw new Error('生成 icon.ico 失败，请安装带 Pillow 的 Python 或将 icon.ico 放到 packaging/electron/')
}

fs.mkdirSync(downloadsDir, { recursive: true })
for (const leftover of ['win-unpacked', 'win-unpacked.tmp']) {
  try {
    fs.rmSync(path.join(downloadsDir, leftover), { recursive: true, force: true, maxRetries: 6, retryDelay: 500 })
  } catch {
    // retry best effort before electron-builder runs
  }
}
process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false'
process.env.ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'
process.env.ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'

const requireFromElectron = createRequire(path.join(electronDir, 'package.json'))
const builder = requireFromElectron('electron-builder')

const stageOutputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mingxi-exe-stage-'))
await builder.build({
  projectDir: electronDir,
  publish: 'never',
  config: { directories: { output: stageOutputDir }, extraMetadata: { version: APP_VERSION } },
  targets: builder.Platform.WINDOWS.createTarget('nsis', builder.Arch.x64),
})

const outName = `mingxi-finance-windows-setup-${APP_VERSION}.exe`
const stagedPath = path.join(stageOutputDir, outName)
if (!fs.existsSync(stagedPath)) {
  throw new Error(`electron-builder 未生成预期安装包：${stagedPath}`)
}

const unpackedResources = path.join(stageOutputDir, 'win-unpacked', 'resources')
const asarFileName = fs.existsSync(unpackedResources) ? fs.readdirSync(unpackedResources).find((name) => name.endsWith('.asar')) : null
if (!asarFileName) throw new Error(`未找到 Electron 打包 asar 文件：${unpackedResources}`)
const asarModule = requireFromElectron('@electron/asar')
const asar = asarModule.default || asarModule
const asarPath = path.join(unpackedResources, asarFileName)
const asarEntries = asar.listPackage(asarPath).map((entry) => entry.replace(/^[/\\]+/, '').replace(/\\/g, '/'))
const urlEntry = asarEntries.find((entry) => entry.endsWith('default-server-url.txt'))
const noticesEntry = asarEntries.find((entry) => entry.endsWith('THIRD_PARTY_NOTICES.txt'))
if (!urlEntry || !noticesEntry) throw new Error('Windows 安装包 asar 内缺少 default-server-url.txt 或 THIRD_PARTY_NOTICES.txt')
const packagedUrl = asar.extractFile(asarPath, urlEntry).toString('utf8').trim()
const packagedNoticesBytes = Buffer.from(asar.extractFile(asarPath, noticesEntry)).length
if (isPrivateLanUrl(packagedUrl) || (isReleaseBuild() && packagedUrl !== '')) {
  throw new Error(`Windows 安装包包内 default-server-url.txt 包含不合规预填地址：${packagedUrl || '(空)'}`)
}
if (packagedNoticesBytes < 50_000) throw new Error(`Windows 安装包包内第三方许可证清单体积异常（${packagedNoticesBytes} 字节）`)
console.log(`Windows 安装包 asar 内校验通过：预填地址="${packagedUrl || '(留空，首次启动填写)'}"，许可证清单 ${(packagedNoticesBytes / 1024).toFixed(0)} KB`)

const outPath = path.join(downloadsDir, outName)
fs.copyFileSync(stagedPath, outPath)
try { fs.rmSync(stageOutputDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }) } catch {}
if (!fs.existsSync(outPath) || fs.statSync(outPath).size < 20 * 1024 * 1024) {
  throw new Error(`未找到有效的 Windows 安装包输出：${outPath}`)
}

const stat = fs.statSync(outPath)
updatePackageManifest('windows', {
  platform: 'windows',
  fileName: outName,
  downloadName: `明晰财务-Windows安装包-v${APP_VERSION}.exe`,
  version: APP_VERSION,
  buildId,
  size: stat.size,
  sha256: sha256File(outPath),
  builtAt: new Date().toISOString(),
})

console.log(`Windows 安装包构建成功：${outPath}（${(stat.size / 1048576).toFixed(2)} MB）`)
