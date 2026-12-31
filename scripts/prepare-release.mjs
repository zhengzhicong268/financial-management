import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { unzipSync, zipSync } from 'fflate'
import {
  projectRoot, downloadsDir, ensurePureNodeExecutable, run, sha256File,
} from './lib/package-build-utils.mjs'
import { generateThirdPartyNotices } from './generate-third-party-notices.mjs'

const version = (process.env.MINGXI_APP_VERSION || '1.0.0-rc.1').replace(/^v/, '')
const tag = version.startsWith('v') ? version : `v${version}`
const nodeExe = ensurePureNodeExecutable()
const keystoreDir = path.join(projectRoot, 'packaging', 'android', 'keystore')
const prodKeystorePath = process.env.ANDROID_KEYSTORE_PATH
  ? path.resolve(process.env.ANDROID_KEYSTORE_PATH)
  : path.join(keystoreDir, 'mingxi-release-prod.jks')
const credsLocalPath = path.join(keystoreDir, 'signing-release.local')
const keyAlias = 'mingxi'

function findJdkTool(toolName) {
  const exe = `${toolName}${process.platform === 'win32' ? '.exe' : ''}`
  const home = process.env.JAVA_HOME
  const candidates = [
    ...(home ? [path.join(home, 'bin', exe)] : []),
    path.join('D:/java', 'bin', exe),
    path.join('C:/Program Files/Android/Android Studio/jbr', 'bin', exe),
    path.join(process.env.LOCALAPPDATA || '', 'Programs/Android Studio/jbr/bin', exe),
    exe,
  ]
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['-version'], { stdio: 'pipe' })
    if (!probe.error) return candidate
  }
  throw new Error(`未找到 ${toolName}，请安装 JDK 并设置 JAVA_HOME`)
}

let localCreds = {}
if (fs.existsSync(credsLocalPath)) {
  localCreds = JSON.parse(fs.readFileSync(credsLocalPath, 'utf8'))
}
let storePass = process.env.ANDROID_KEYSTORE_PASS || localCreds.storePass || ''
let keyPass = process.env.ANDROID_KEY_PASS || localCreds.keyPass || storePass

const keytoolBin = findJdkTool('keytool')
if (!fs.existsSync(prodKeystorePath)) {
  if (!storePass) {
    storePass = crypto.randomBytes(16).toString('hex')
    keyPass = storePass
  }
  if (storePass === 'mingxi-local-123456' || storePass.length < 16) {
    throw new Error('生成正式 keystore 要求不少于 16 位的高强度密码')
  }
  fs.mkdirSync(keystoreDir, { recursive: true })
  console.log(`生成正式发行签名证书：${prodKeystorePath}（不与旧测试 keystore 混用，原测试证书保留未动）`)
  run(keytoolBin, [
    '-genkeypair', '-keystore', prodKeystorePath, '-alias', keyAlias, '-keyalg', 'RSA', '-keysize', '3072', '-validity', '10950',
    '-storepass', storePass, '-keypass', keyPass,
    '-dname', 'CN=Mingxi Finance Release, OU=Release, O=Mingxi Finance, L=Shanghai, ST=Shanghai, C=CN',
  ])
  fs.writeFileSync(credsLocalPath, `${JSON.stringify({ keystorePath: prodKeystorePath, alias: keyAlias, storePass, keyPass, note: '请立即将本文件与 keystore 文件离线备份到密码管理器；切勿提交进 Git。丢失后无法覆盖升级已安装用户。' }, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  console.log(`签名密码已写入本地忽略文件（未入库）：${credsLocalPath}，请务必离线备份该文件与证书！`)
}

if (!storePass || storePass === 'mingxi-local-123456' || storePass.length < 16) {
  throw new Error('缺少正式 keystore 的高强度密码，请检查 ANDROID_KEYSTORE_PASS 环境变量或本地 signing-release.local 文件')
}

const certList = spawnSync(keytoolBin, ['-list', '-v', '-keystore', prodKeystorePath, '-alias', keyAlias, '-storepass', storePass], { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 })
if (certList.status !== 0) throw new Error(`无法读取正式 keystore（密码错误或证书别名不匹配）：\n${certList.stderr}`)
const sha256Match = certList.stdout.match(/SHA256:\s*([0-9A-F:]+)/i)
const certSha256 = sha256Match ? sha256Match[1] : ''
if (!certSha256) throw new Error('未能提取正式证书 SHA-256 指纹')
console.log(`正式签名证书 SHA-256 指纹：${certSha256}`)

const buildEnv = {
  ...process.env,
  MINGXI_APP_VERSION: version,
  MINGXI_ANDROID_VERSION_CODE: process.env.MINGXI_ANDROID_VERSION_CODE || '1000001',
  MINGXI_RELEASE: '1',
  DEFAULT_SERVER_URL: '',
  ANDROID_KEYSTORE_PATH: prodKeystorePath,
  ANDROID_KEYSTORE_PASS: storePass,
  ANDROID_KEY_PASS: keyPass,
}

function runBuild(scriptName, extraArgs = []) {
  console.log(`\n== 执行发行构建：${scriptName} --release ==`)
  run(nodeExe, [path.join(projectRoot, 'scripts', scriptName), '--release', ...extraArgs], { env: buildEnv })
}

const noticesInfo = generateThirdPartyNotices()
console.log(`\n第三方许可证清单已生成：${noticesInfo.bytes} 字节，${noticesInfo.uniqueCount} 个包`)

runBuild('build-android-apk.mjs')
runBuild('build-windows-exe.mjs')

const manifestPath = path.join(downloadsDir, 'manifest.json')
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
const windowsFileName = manifest.packages.windows.fileName

const releaseDir = path.join(downloadsDir, `release-${tag}`)
fs.mkdirSync(releaseDir, { recursive: true })

const apkAssetName = `mingxi-finance-${version}-android.apk`
const winAssetName = windowsFileName
fs.copyFileSync(path.join(downloadsDir, 'mingxi-finance-android.apk'), path.join(releaseDir, apkAssetName))
fs.copyFileSync(path.join(downloadsDir, windowsFileName), path.join(releaseDir, winAssetName))

for (const name of ['THIRD_PARTY_NOTICES.txt', 'LICENSE', 'SECURITY.md']) {
  fs.copyFileSync(path.join(projectRoot, name), path.join(releaseDir, name))
}

const headCommit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: projectRoot, encoding: 'utf8' }).stdout.trim()
const archive = spawnSync('git', ['archive', '--format=zip', 'HEAD'], { cwd: projectRoot, maxBuffer: 200 * 1024 * 1024 })
if (archive.status !== 0 || !archive.stdout?.length) throw new Error('git archive 生成源码包失败')
const entries = unzipSync(new Uint8Array(archive.stdout))
for (const entryPath of Object.keys(entries)) {
  if (/(^|\/)\.env($|\.(?!example$).+)/i.test(entryPath) || /\.(keystore|jks|pem|pfx|p12)$/i.test(entryPath)) {
    throw new Error(`源码归档中检出禁止分发的敏感文件：${entryPath}`)
  }
}
entries['THIRD_PARTY_NOTICES.txt'] = new Uint8Array(fs.readFileSync(path.join(projectRoot, 'THIRD_PARTY_NOTICES.txt')))
const sourceZipName = `mingxi-finance-${version}-source.zip`
fs.writeFileSync(path.join(releaseDir, sourceZipName), zipSync(entries, { level: 6 }))

const notes = [
  `# 明晰财务 ${tag} 首个发行候选（Release Candidate）`,
  '',
  `基线提交：\`${headCommit}\``,
  '',
  '## 本版本新增与强化（M1–M3）',
  '- **部门与部门管理层（M1）**：部门增改停用、成员分配部门与管理层授权、人事权限隔离，停用自动撤管理层标记并写审计。',
  '- **年度与部门预算（M2）**：公司年度预算、部门年度／月度预算，部门管理层只见本部门预算与执行，费用写入发生部门快照，历史费用不回填。',
  '- **预算硬拦截与超预算协同（M3）**：预算预警线与并发安全的硬拦截（事务内行锁防并发超支），按当前权限复核的预算预警通知，超预算「部门管理层确认 → 财务复核 → 生效」闭环。',
  '- **趋势与权限过滤导出（M3）**：12 个月预算执行趋势、环比（含跨年 1 月）／同比、服务端按身份过滤的预算执行 Excel 导出。',
  '- 公司月度与年度预算仍仅财务（finance）与 BOSS 可见可改，普通员工、人事与 admin 设置接口均不返回预算字段。',
  '',
  '## 安装包说明',
  `- Android：\`${apkAssetName}\`（正式发行证书签名，证书 SHA-256 指纹：\`${certSha256}\`）。`,
  `- Windows：\`${winAssetName}\`（NSIS 安装包，当前未做商业代码签名证书签名，SmartScreen 可能提示未知发布者，可核对 SHA256SUMS.txt）。`,
  '- **两端安装包均不预填任何私有局域网 IP**：首次启动进入「服务器地址」填写页，请填入公司后端 HTTPS 地址（如 `https://finance.example.com` 或局域网 HTTPS 地址）。',
  '- 两个安装包内均附带了 `THIRD_PARTY_NOTICES.txt` 第三方许可证清单；源码包内也已附带该文件。',
  '- 若曾安装旧测试密码（`mingxi-local-123456`）签名的 APK，因签名证书已更换，需先卸载旧测试包再安装本包（卸载会清除 App 本地缓存，服务器数据不受影响）。',
  '',
  '## 服务端部署与升级（源码可用）',
  '- 解压源码包 `mingxi-finance-' + version + '-source.zip`，或 `git clone` 后切换到标签 `' + tag + '`。',
  '- 复制 `deploy/env.production.example` 为 `.env.production` 并填入强随机数据库密码与初始化令牌；',
  '- 执行 `docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build`。',
  '- 升级前先备份数据库与附件，再执行 `npx prisma migrate deploy`（或重启自动迁移前确认备份），数据库迁移均为增量 SQL，不修改历史迁移。',
  '',
  '## 业务与许可边界（必须如实告知用户）',
  '- 本系统**不连接银行或银联扣款 API**：「打款」指财务完成线下银行转账后回到系统登记结果。',
  '- 发票 OCR／PDF／OFD／XML 解析为票面信息提取，**不等于税务局官方查验**，正式入账请按企业财务制度复核。',
  '- 本项目采用 **MIT License with No-Claude Restriction**（`LicenseRef-MIT-No-Claude`），属于 **Source-Available（源码可用）**许可证，非标准 MIT、非 OSI 认证开源许可证；Claude 用户与向 Claude 模型输入本软件内容的使用行为不在授权范围内（详见 `LICENSE`）。',
].join('\n')
fs.writeFileSync(path.join(releaseDir, 'RELEASE_NOTES.md'), `${notes}\n`, 'utf8')

const mainDeliverables = fs.readdirSync(releaseDir).filter((name) => name !== 'SHA256SUMS.txt' && name !== 'release-check.json').sort()
const check = {
  version, tag, commit: headCommit, builtAt: new Date().toISOString(),
  defaultServerUrlEmbedded: '',
  keystoreFileName: path.basename(prodKeystorePath),
  certSha256,
  artifacts: Object.fromEntries(mainDeliverables.map((name) => [name, sha256File(path.join(releaseDir, name))])),
}
fs.writeFileSync(path.join(releaseDir, 'release-check.json'), `${JSON.stringify(check, null, 2)}\n`, 'utf8')
const shaLines = fs.readdirSync(releaseDir).filter((name) => name !== 'SHA256SUMS.txt').sort().map((name) => `${sha256File(path.join(releaseDir, name))}  ${name}`)
fs.writeFileSync(path.join(releaseDir, 'SHA256SUMS.txt'), `${shaLines.join('\n')}\n`, 'utf8')

console.log(`\nRELEASE_PREPARE_PASS version=${version} dir=${releaseDir}`)
console.log(`SHA256SUMS：\n${shaLines.join('\n')}`)
