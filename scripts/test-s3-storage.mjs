/**
 * 对象存储端到端集成测试（使用真实官方 MinIO 服务端，不使用 mock）：
 * 1) 一次性 PostgreSQL 测试库（测完自动删除，绝不触碰 mingxi_dev）
 * 2) 真实 MinIO 二进制（找不到时 Windows 自动调用 setup:minio 从国内镜像下载到 tools/minio/）
 * 3) 先以 local 磁盘启动后端上传历史附件，再重启切到 STORAGE_DRIVER=s3：
 *    验证旧本地附件仍可读、新附件写入对象存储、DB objectBucket 正确、绕过 API 直读字节一致、
 *    SHA-256 去重不写重复对象、越权 403、桶不存在自动创建、后端重启持久化、S3 附件备份导出脚本。
 * 若需直接对阿里云 OSS / 腾讯云 COS / 远程 MinIO 验证，可设 S3_TEST_EXTERNAL=1 并配置外部 S3_* 环境变量。
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { createServer } from 'node:net'
import { createRequire } from 'node:module'

const root = process.cwd()
const serverDir = path.join(root, 'server')
const requireFromServer = createRequire(path.join(serverDir, 'package.json'))
const { S3Client, GetObjectCommand } = requireFromServer('@aws-sdk/client-s3')

const dockerBin = existsSync('E:\\Docker\\Docker\\resources\\bin\\docker.exe') ? 'E:\\Docker\\Docker\\resources\\bin\\docker.exe' : 'docker'
const dockerContainer = process.env.PG_CONTAINER || 'mingxi-postgres-dev'
const pgUser = process.env.PG_USER || 'mingxi'
const pgPassword = process.env.PG_PASSWORD || 'dev-only-password'
const external = process.env.S3_TEST_EXTERNAL === '1'

function assert(cond, message) {
  if (!cond) throw new Error(`ASSERT FAILED: ${message}`)
  console.log(`  PASS ${message}`)
}

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port
      srv.close(() => resolve(port))
    })
  })
}

async function waitHttp(url, timeoutMs = 45000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error(`服务未在预期时间内就绪：${url}`)
}

function runCmd(cmd, args, opts = {}) {
  const { cwd = root, env = process.env } = opts
  const r = spawnSync(cmd, args, { cwd, env, stdio: 'pipe', encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`命令失败：${cmd} ${args.join(' ')}\n${r.stdout}\n${r.stderr}`)
  return r.stdout
}

class Client {
  constructor(base) { this.base = base; this.cookie = ''; this.csrf = '' }
  async raw(method, urlPath, body, extraHeaders = {}) {
    const headers = { ...extraHeaders }
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData
    if (body !== undefined && !isForm) headers['content-type'] = 'application/json'
    if (this.cookie) headers.cookie = this.cookie
    if (this.csrf && !['GET', 'HEAD'].includes(method)) headers['x-csrf-token'] = this.csrf
    const response = await fetch(`${this.base}/api/v1${urlPath}`, { method, headers, body: body === undefined ? undefined : isForm ? body : JSON.stringify(body) })
    const setCookie = response.headers.getSetCookie?.() || []
    if (setCookie.length) this.cookie = setCookie.map((item) => item.split(';')[0]).join('; ')
    return response
  }
  async call(method, urlPath, body, extraHeaders) {
    const res = await this.raw(method, urlPath, body, extraHeaders)
    const text = await res.text()
    let json = null
    try { json = text ? JSON.parse(text) : null } catch { /* binary */ }
    if (json && typeof json.csrfToken === 'string') this.csrf = json.csrfToken
    return { status: res.status, json, text, headers: res.headers }
  }
}

function findMinioBin() {
  const candidates = [
    process.env.MINIO_BIN,
    path.join(root, 'tools', 'minio', process.platform === 'win32' ? 'minio.exe' : 'minio'),
    path.resolve(root, '..', 'tools', 'minio', process.platform === 'win32' ? 'minio.exe' : 'minio'),
  ].filter(Boolean)
  let found = candidates.find((p) => existsSync(p))
  if (!found && process.platform === 'win32') {
    console.log('本机未找到 MinIO 二进制，自动执行 npm run setup:minio 下载…')
    runCmd(process.execPath, ['scripts/setup-minio-local.mjs'], { cwd: root, stdio: 'inherit' })
    found = candidates.find((p) => existsSync(p))
  }
  if (!found) throw new Error('未找到 MinIO 二进制，请设置 MINIO_BIN 指向官方 minio 可执行文件')
  return found
}

async function startMinio(baseDir) {
  const port = await getFreePort()
  mkdirSync(baseDir, { recursive: true })
  const bin = findMinioBin()
  const proc = spawn(bin, ['server', baseDir, '--address', `127.0.0.1:${port}`, '--console-address', `127.0.0.1:${await getFreePort()}`], {
    env: { ...process.env, MINIO_ROOT_USER: 'mingxiadmin', MINIO_ROOT_PASSWORD: 'MingxiS3SecretKey2026' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  await waitHttp(`http://127.0.0.1:${port}/minio/health/ready`)
  return {
    endpoint: `http://127.0.0.1:${port}`, accessKeyId: 'mingxiadmin', secretAccessKey: 'MingxiS3SecretKey2026',
    stop: async () => {
      proc.kill('SIGTERM')
      await new Promise((r) => setTimeout(r, 800))
      if (proc.exitCode === null) proc.kill('SIGKILL')
    },
  }
}

const suffix = randomBytes(4).toString('hex')
const dbName = `mingxi_s3_${suffix}`
const bucket = external ? (process.env.S3_BUCKET || `mingxi-ext-test-${suffix}`) : `mingxi-s3-test-${suffix}`
const databaseUrl = `postgresql://${pgUser}:${pgPassword}@127.0.0.1:5432/${dbName}?schema=public`
const bootstrapToken = `s3-token-${randomBytes(24).toString('hex')}`
const tmpRoot = path.join(root, 'verification', `s3-test-${suffix}`)
mkdirSync(tmpRoot, { recursive: true })
const localAttachmentDir = path.join(tmpRoot, 'local-attachments')

console.log(`== 创建一次性对象存储测试数据库 ${dbName}（provider=${external ? 'external' : 'real-minio'}） ==`)
runCmd(dockerBin, ['exec', dockerContainer, 'createdb', '-U', pgUser, dbName])

let s3
let apiProc = null
const stopApi = async () => {
  if (apiProc && !apiProc.killed) {
    apiProc.kill('SIGTERM')
    await new Promise((r) => setTimeout(r, 800))
    if (apiProc.exitCode === null) apiProc.kill('SIGKILL')
    apiProc = null
  }
}

try {
  s3 = external ? {
    endpoint: process.env.S3_ENDPOINT, accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
    stop: async () => {},
  } : await startMinio(path.join(tmpRoot, 'minio-data'))

  // 0. 环境变量缺失时后端拒绝启动
  const badBoot = spawnSync(process.execPath, ['dist/main.js'], {
    cwd: serverDir, timeout: 15000,
    env: { ...process.env, DATABASE_URL: databaseUrl, STORAGE_DRIVER: 's3', S3_ENDPOINT: '', S3_ACCESS_KEY_ID: '', S3_SECRET_ACCESS_KEY: '', PORT: String(await getFreePort()) },
    encoding: 'utf8',
  })
  assert(badBoot.status !== 0, 'STORAGE_DRIVER=s3 缺少 S3_ENDPOINT 时后端进程拒绝启动')

  runCmd(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { cwd: serverDir, env: { ...process.env, DATABASE_URL: databaseUrl } })

  const apiPort = await getFreePort()
  const base = `http://127.0.0.1:${apiPort}`
  const startApi = async (storageMode) => {
    apiProc = spawn(process.execPath, ['dist/main.js'], {
      cwd: serverDir,
      env: {
        ...process.env, NODE_ENV: 'development', DATABASE_URL: databaseUrl, PORT: String(apiPort), HOST: '127.0.0.1',
        COOKIE_SECURE: 'false', BOOTSTRAP_ADMIN_TOKEN: bootstrapToken, SESSION_COOKIE_NAME: `mingxi_s3_${suffix}`,
        STORAGE_DRIVER: storageMode, ATTACHMENT_STORAGE_DIR: localAttachmentDir,
        S3_ENDPOINT: s3.endpoint, S3_REGION: process.env.S3_REGION || 'us-east-1', S3_BUCKET: bucket,
        S3_ACCESS_KEY_ID: s3.accessKeyId, S3_SECRET_ACCESS_KEY: s3.secretAccessKey,
        S3_FORCE_PATH_STYLE: process.env.S3_FORCE_PATH_STYLE || 'true',
        BACKUP_OUTPUT_DIR: path.join(tmpRoot, 'bk'), AUTO_BACKUP_CONFIG_PATH: path.join(tmpRoot, 'auto.json'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    apiProc.stderr.on('data', (d) => process.stderr.write(`[api-err] ${d}`))
    await waitHttp(`${base}/api/v1/health/ready`)
  }

  // 第一阶段：local 模式上传一张历史发票
  await startApi('local')
  const admin = new Client(base), finance = new Client(base), empB = new Client(base)
  const password = 'Mingxi123456'
  const boot = await admin.call('POST', '/auth/bootstrap', { companyName: '对象存储测试有限公司', taxId: '91310115MA1K4X8W6G', username: 'admin', name: '开发管理员', password }, { 'x-bootstrap-token': bootstrapToken })
  assert(boot.status === 200 || boot.status === 201, '空库初始化公司与管理账号成功')
  const login = async (client, username) => {
    const r = await client.call('POST', '/auth/login', { username, password })
    assert(r.status === 200 || r.status === 201, `${username} 登录成功`)
  }
  await login(admin, 'admin')
  for (const [u, n, role] of [['fin-s3', '测试财务', 'finance'], ['emp-b-s3', '员工乙', 'employee']]) {
    const c = await admin.call('POST', '/accounts', { username: u, name: n, role, password })
    assert(c.status === 201, `创建角色账号 ${u} 成功`)
  }
  await login(finance, 'fin-s3')
  await login(empB, 'emp-b-s3')

  const pdfBuf = readFileSync(path.join(root, 'src/test/fixtures/invoice.pdf'))
  const pdf2 = Buffer.concat([pdfBuf, Buffer.from('\n% S3 unique trailer for second file\n')])
  const uploadPdf = async (client, filename, buf) => {
    const fd = new FormData()
    fd.append('file', new Blob([buf], { type: 'application/pdf' }), filename)
    return client.call('POST', '/attachments', fd)
  }

  const localUp = await uploadPdf(finance, 'local-history.pdf', pdfBuf)
  assert(localUp.status === 201 && localUp.json.deduplicated === false, `local 模式下上传附件成功（id=${localUp.json.id}）`)

  // 第二阶段：停止后端，切到 STORAGE_DRIVER=s3 重启（同一个数据库）
  await stopApi()
  await startApi('s3')
  const relogin = await finance.call('POST', '/auth/login', { username: 'fin-s3', password })
  assert(relogin.status === 200 || relogin.status === 201, '重启切换 S3 后财务重新登录成功')

  // 旧本地附件在新实例仍能从本地磁盘读取
  const legacyGet = await finance.raw('GET', `/attachments/${localUp.json.id}`)
  const legacyBytes = Buffer.from(await legacyGet.arrayBuffer())
  assert(legacyGet.status === 200 && legacyBytes.equals(pdfBuf), '切换到 S3 后历史 local-fs 附件仍能完整读取（平滑迁移兼容）')

  // 新附件写入对象存储桶（桶不存在时后端自动建桶）
  const s3Up = await uploadPdf(finance, 's3-invoice.pdf', pdf2)
  assert(s3Up.status === 201 && s3Up.json.deduplicated === false, `S3 模式下上传新附件成功（id=${s3Up.json.id}）`)

  const dbRowOut = runCmd(dockerBin, ['exec', dockerContainer, 'psql', '-U', pgUser, '-d', dbName, '-At', '-c', `SELECT "objectBucket", "objectKey" FROM attachments WHERE id='${s3Up.json.id}'`]).trim()
  const [objectBucket, objectKey] = dbRowOut.split('|')
  assert(objectBucket === bucket && Boolean(objectKey), `数据库 objectBucket 记录为桶名 ${bucket}`)

  // 直接从对象存储取对象，验证字节一致（不经过后端下载接口）
  const directS3 = new S3Client({
    endpoint: s3.endpoint, region: process.env.S3_REGION || 'us-east-1', forcePathStyle: (process.env.S3_FORCE_PATH_STYLE || 'true') !== 'false',
    credentials: { accessKeyId: s3.accessKeyId, secretAccessKey: s3.secretAccessKey },
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
  })
  const obj = await directS3.send(new GetObjectCommand({ Bucket: bucket, Key: objectKey }))
  const objBytes = Buffer.from(await obj.Body.transformToByteArray())
  assert(objBytes.equals(pdf2), '绕过 API 直接从对象存储读取的字节与原始上传 PDF 完全一致')

  // API 下载、Content-Disposition
  const dl = await finance.raw('GET', `/attachments/${s3Up.json.id}?download=1`)
  const dlBytes = Buffer.from(await dl.arrayBuffer())
  assert(dl.status === 200 && dl.headers.get('content-type') === 'application/pdf' && (dl.headers.get('content-disposition') || '').includes('attachment'), 'API 从对象存储下载返回正确 MIME 与下载头')
  assert(dlBytes.equals(pdf2), 'API 下载字节与原文件一致')

  // SHA-256 去重：同内容再次上传不再写新对象
  const dupUp = await uploadPdf(finance, 'renamed-copy.pdf', pdf2)
  assert(dupUp.status === 201 && dupUp.json.deduplicated === true && dupUp.json.id === s3Up.json.id, '同公司相同内容重复上传命中 SHA-256 去重')

  // 权限隔离：把 S3 附件挂到发票上，未关联员工B不能下载，admin 只读可查
  const inv = await finance.call('POST', '/invoices', {
    number: `88${String(Math.floor(100000 + Math.random() * 899999))}`, date: '2026-12-30',
    buyerName: '对象存储测试有限公司', buyerTaxId: '91310115MA1K4X8W6G', sellerName: 'S3测试供应商',
    amount: 100, taxAmount: 5, attachmentIds: [s3Up.json.id],
  })
  assert(inv.status === 201, '发票关联 S3 附件入库成功')
  const forbidden = await empB.raw('GET', `/attachments/${s3Up.json.id}`)
  assert(forbidden.status === 403, '未关联员工尝试下载他人附件仍被 403 拦截')
  const adminRead = new Client(base)
  await login(adminRead, 'admin')
  const adminDl = await adminRead.raw('GET', `/attachments/${s3Up.json.id}`)
  assert(adminDl.status === 200, 'admin 只读核查时可查看附件原件')

  // 后端重启后再次读取对象存储附件（验证不依赖进程内存）
  await stopApi()
  await startApi('s3')
  await finance.call('POST', '/auth/login', { username: 'fin-s3', password })
  const afterRestart = await finance.raw('GET', `/attachments/${s3Up.json.id}`)
  assert(afterRestart.status === 200 && Buffer.from(await afterRestart.arrayBuffer()).equals(pdf2), '后端重启后从对象存储读取附件内容不变')

  // 验证 S3 附件异地备份导出脚本
  runCmd(process.execPath, ['scripts/backup-s3-attachments.mjs'], {
    cwd: root,
    env: { ...process.env, S3_ENDPOINT: s3.endpoint, S3_REGION: 'us-east-1', S3_BUCKET: bucket, S3_ACCESS_KEY_ID: s3.accessKeyId, S3_SECRET_ACCESS_KEY: s3.secretAccessKey, S3_FORCE_PATH_STYLE: process.env.S3_FORCE_PATH_STYLE || 'true', BACKUP_OUTPUT_DIR: path.join(tmpRoot, 's3-backup') },
  })
  const exported = readFileSync(path.join(tmpRoot, 's3-backup', (await import('node:fs')).readdirSync(path.join(tmpRoot, 's3-backup')).find((d) => d.startsWith('s3-attachments-')) || '', objectKey))
  assert(exported.equals(pdf2), 'backup:s3 脚本将对象存储附件完整导出到本地备份目录')

  console.log('ALL_S3_ASSERTIONS_PASS')
} finally {
  await stopApi()
  if (s3) await s3.stop()
  spawnSync(dockerBin, ['exec', dockerContainer, 'dropdb', '-U', pgUser, '--if-exists', dbName], { stdio: 'pipe' })
  rmSync(tmpRoot, { recursive: true, force: true })
}
