import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { unzipSync } from 'fflate'
import { generateThirdPartyNotices } from './generate-third-party-notices.mjs'
import { projectRoot, downloadsDir, createBuildId, getDefaultServerUrl, isReleaseBuild, isPrivateLanUrl, run, runCapture, sha256File, updatePackageManifest } from './lib/package-build-utils.mjs'

const APP_VERSION = process.env.MINGXI_APP_VERSION || '1.0.0'
const VERSION_CODE = Number(process.env.MINGXI_ANDROID_VERSION_CODE || '1')
const isWin = process.platform === 'win32'
const exeSuffix = isWin ? '.exe' : ''

function exists(p) {
  return Boolean(p && fs.existsSync(p))
}

function resolveJdkHome() {
  const candidates = []
  const flagIdx = process.argv.indexOf('--java-home')
  if (flagIdx >= 0 && process.argv[flagIdx + 1]) candidates.push(process.argv[flagIdx + 1])
  if (process.env.JAVA_HOME) candidates.push(process.env.JAVA_HOME)
  candidates.push('D:/java', 'C:/Program Files/Android/Android Studio/jbr', path.join(os.homedir(), 'AppData/Local/Programs/Android Studio/jbr'))
  for (const candidate of candidates) {
    if (exists(path.join(candidate, 'bin', `javac${exeSuffix}`)) && exists(path.join(candidate, 'bin', `jar${exeSuffix}`)) && exists(path.join(candidate, 'bin', `keytool${exeSuffix}`))) {
      return path.resolve(candidate)
    }
  }
  throw new Error('未找到完整 JDK（需要 javac、jar、keytool）。请设置 JAVA_HOME 或传入 --java-home 指定 JDK 目录')
}

function resolveSdkDir() {
  const candidates = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, path.join(os.homedir(), 'AppData/Local/Android/Sdk'), path.join(os.homedir(), 'Android/Sdk')].filter(Boolean)
  for (const dir of candidates) {
    if (exists(path.join(dir, 'build-tools')) && exists(path.join(dir, 'platforms'))) return path.resolve(dir)
  }
  throw new Error('未找到 Android SDK。请设置 ANDROID_HOME 指向已安装 platform 与 build-tools 的 SDK 目录')
}

const jdkHome = resolveJdkHome()
const javaBin = path.join(jdkHome, 'bin', `java${exeSuffix}`)
const javacBin = path.join(jdkHome, 'bin', `javac${exeSuffix}`)
const jarBin = path.join(jdkHome, 'bin', `jar${exeSuffix}`)
const keytoolBin = path.join(jdkHome, 'bin', `keytool${exeSuffix}`)
const sdkDir = resolveSdkDir()

const buildToolsDir = fs.readdirSync(path.join(sdkDir, 'build-tools'))
  .filter((v) => exists(path.join(sdkDir, 'build-tools', v, `aapt2${exeSuffix}`)) && exists(path.join(sdkDir, 'build-tools', v, 'lib', 'd8.jar')))
  .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0]
const platformDir = fs.readdirSync(path.join(sdkDir, 'platforms'))
  .filter((p) => exists(path.join(sdkDir, 'platforms', p, 'android.jar')))
  .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0]

if (!buildToolsDir || !platformDir) throw new Error('Android SDK 缺少可用的 build-tools 或 platforms/android.jar')

const androidJar = path.join(sdkDir, 'platforms', platformDir, 'android.jar')
const aapt2 = path.join(sdkDir, 'build-tools', buildToolsDir, `aapt2${exeSuffix}`)
const zipalign = path.join(sdkDir, 'build-tools', buildToolsDir, `zipalign${exeSuffix}`)
const d8Jar = path.join(sdkDir, 'build-tools', buildToolsDir, 'lib', 'd8.jar')
const apksignerJar = path.join(sdkDir, 'build-tools', buildToolsDir, 'lib', 'apksigner.jar')

console.log(`JDK: ${jdkHome}\nSDK: ${sdkDir} (build-tools ${buildToolsDir}, platform ${platformDir})`)

const androidSrcDir = path.join(projectRoot, 'packaging', 'android')
const buildDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mingxi-apk-build-'))
const assetsDir = path.join(buildDir, 'assets')
fs.mkdirSync(assetsDir, { recursive: true })
const buildId = createBuildId(APP_VERSION)
const defaultServerUrl = getDefaultServerUrl()
fs.writeFileSync(path.join(assetsDir, 'default-server-url.txt'), `${defaultServerUrl}\n`, 'utf8')
fs.writeFileSync(path.join(assetsDir, 'client-build-id.txt'), buildId, 'utf8')
generateThirdPartyNotices([path.join(assetsDir, 'THIRD_PARTY_NOTICES.txt')])
console.log(defaultServerUrl ? `默认预填服务器地址：${defaultServerUrl}` : '未预填默认服务器地址（首次启动进入服务器地址填写页）')

for (const [bucket, size] of [['mipmap-mdpi', 48], ['mipmap-hdpi', 72], ['mipmap-xhdpi', 96], ['mipmap-xxhdpi', 144], ['mipmap-xxxhdpi', 192]]) {
  const dir = path.join(androidSrcDir, 'res', bucket)
  fs.mkdirSync(dir, { recursive: true })
  const target = path.join(dir, 'ic_launcher.png')
  const sourceIcon = path.join(projectRoot, 'public', 'icons', 'icon-512.png')
  const py = spawnSyncPyResize(sourceIcon, target, size)
  if (!py) fs.copyFileSync(sourceIcon, target)
}

function spawnSyncPyResize(source, target, size) {
  const script = `from PIL import Image; im=Image.open(r"${source}"); im.resize((${size},${size}), Image.Resampling.LANCZOS).save(r"${target}")`
  try {
    const r = runCapture('python', ['-c', script], { stdio: 'pipe' })
    return exists(target) || Boolean(r) || exists(target)
  } catch {
    return false
  }
}

const releaseMode = isReleaseBuild()
const keystorePath = process.env.ANDROID_KEYSTORE_PATH
  ? path.resolve(process.env.ANDROID_KEYSTORE_PATH)
  : path.join(androidSrcDir, 'keystore', 'mingxi-release.keystore')
const storePass = releaseMode ? (process.env.ANDROID_KEYSTORE_PASS || '') : (process.env.ANDROID_KEYSTORE_PASS || 'mingxi-local-123456')
const keyPass = process.env.ANDROID_KEY_PASS || storePass
if (releaseMode) {
  if (!exists(keystorePath)) throw new Error(`正式发行签名证书不存在：${keystorePath}，请先通过 keytool 生成正式 keystore 或设置 ANDROID_KEYSTORE_PATH`)
  if (!storePass || storePass === 'mingxi-local-123456' || storePass.length < 16) {
    throw new Error('正式发行构建要求通过环境变量设置不少于 16 位且非默认测试密码的 ANDROID_KEYSTORE_PASS，拒绝用测试密码签发正式包')
  }
} else if (!exists(keystorePath)) {
  fs.mkdirSync(path.dirname(keystorePath), { recursive: true })
  console.log('生成局域网测试用签名证书（正式对外发布请通过环境变量配置自己的 keystore）…')
  run(keytoolBin, [
    '-genkeypair', '-keystore', keystorePath, '-alias', 'mingxi', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10950',
    '-storepass', storePass, '-keypass', keyPass, '-dname', 'CN=Mingxi Finance, OU=Client, O=Mingxi, L=Shanghai, ST=Shanghai, C=CN',
  ])
}

fs.mkdirSync(path.join(buildDir, 'classes'), { recursive: true })
fs.mkdirSync(path.join(buildDir, 'gen'), { recursive: true })
fs.mkdirSync(path.join(buildDir, 'dex'), { recursive: true })

const compiledZip = path.join(buildDir, 'compiled-res.zip')
const baseApk = path.join(buildDir, 'base.apk')
run(aapt2, ['compile', '--dir', path.join(androidSrcDir, 'res'), '-o', compiledZip])
run(aapt2, [
  'link', '-o', baseApk, '-I', androidJar, '--manifest', path.join(androidSrcDir, 'AndroidManifest.xml'),
  compiledZip, '--java', path.join(buildDir, 'gen'), '-A', assetsDir,
  '--min-sdk-version', '26', '--target-sdk-version', platformDir.replace(/^android-/, '').split('.')[0],
  '--version-code', String(VERSION_CODE), '--version-name', APP_VERSION,
])

function collectFiles(dir, suffix) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...collectFiles(full, suffix))
    else if (entry.name.endsWith(suffix)) out.push(full)
  }
  return out
}

const javaFiles = [...collectFiles(path.join(androidSrcDir, 'src'), '.java'), ...collectFiles(path.join(buildDir, 'gen'), '.java')]
const slash = (value) => value.replace(/\\/g, '/')
const javacArgs = ['-encoding', 'UTF-8', '-source', '17', '-target', '17', '-classpath', `"${slash(androidJar)}"`, '-d', `"${slash(path.join(buildDir, 'classes'))}"`, ...javaFiles.map((f) => `"${slash(f)}"`)]
const javacArgFile = path.join(buildDir, 'javac.args')
fs.writeFileSync(javacArgFile, javacArgs.join('\n'), 'utf8')
run(javacBin, [`@${javacArgFile}`])

const classesJar = path.join(buildDir, 'classes.jar')
run(jarBin, ['cf', classesJar, '-C', path.join(buildDir, 'classes'), '.'])
run(javaBin, ['-cp', d8Jar, 'com.android.tools.r8.D8', '--release', '--min-api', '26', '--lib', androidJar, '--output', path.join(buildDir, 'dex'), classesJar])

const withDexApk = path.join(buildDir, 'with-dex.apk')
fs.copyFileSync(baseApk, withDexApk)
run(jarBin, ['uf', withDexApk, '-C', path.join(buildDir, 'dex'), 'classes.dex'])

const alignedApk = path.join(buildDir, 'aligned.apk')
run(zipalign, ['-f', '-p', '4', withDexApk, alignedApk])

fs.mkdirSync(downloadsDir, { recursive: true })
const outName = 'mingxi-finance-android.apk'
const outPath = path.join(downloadsDir, outName)
run(javaBin, [
  '-cp', apksignerJar, 'com.android.apksigner.ApkSignerTool', 'sign',
  '--ks', keystorePath, '--ks-key-alias', 'mingxi', '--ks-pass', `pass:${storePass}`, '--key-pass', `pass:${keyPass}`,
  '--out', outPath, alignedApk,
])
const verifyInfo = runCapture(javaBin, ['-cp', apksignerJar, 'com.android.apksigner.ApkSignerTool', 'verify', '--verbose', outPath])
if (!/Verified using v[123] scheme.*: true/.test(verifyInfo)) {
  throw new Error(`APK 签名校验未通过：\n${verifyInfo}`)
}

const apkEntries = unzipSync(new Uint8Array(fs.readFileSync(outPath)))
const urlFileEntry = Object.keys(apkEntries).find((key) => key.endsWith('assets/default-server-url.txt'))
const noticesEntry = Object.keys(apkEntries).find((key) => key.endsWith('assets/THIRD_PARTY_NOTICES.txt'))
if (!urlFileEntry || !noticesEntry) throw new Error('APK 包内缺少 default-server-url.txt 或 THIRD_PARTY_NOTICES.txt')
const packagedUrl = new TextDecoder().decode(apkEntries[urlFileEntry]).trim()
const packagedNoticesBytes = apkEntries[noticesEntry].length
if (isPrivateLanUrl(packagedUrl) || (releaseMode && packagedUrl !== '')) {
  throw new Error(`APK 包内 default-server-url.txt 包含不合规预填地址：${packagedUrl || '(空)'}`)
}
if (packagedNoticesBytes < 50_000) throw new Error(`APK 包内第三方许可证清单体积异常（${packagedNoticesBytes} 字节）`)
console.log(`APK 包内校验通过：预填地址="${packagedUrl || '(留空，首次启动填写)'}"，许可证清单 ${(packagedNoticesBytes / 1024).toFixed(0)} KB`)

const stat = fs.statSync(outPath)
updatePackageManifest('android', {
  platform: 'android',
  fileName: outName,
  downloadName: `明晰财务-安卓安装包-v${APP_VERSION}.apk`,
  version: APP_VERSION,
  buildId,
  size: stat.size,
  sha256: sha256File(outPath),
  builtAt: new Date().toISOString(),
})

console.log(`APK 构建成功：${outPath}（${(stat.size / 1048576).toFixed(2)} MB）`)
try { fs.rmSync(buildDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }) } catch { console.warn(`临时构建目录稍后由系统清理：${buildDir}`) }
