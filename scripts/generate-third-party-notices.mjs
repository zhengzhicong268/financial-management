import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

export const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const LICENSE_FILE_RE = /^(licen[cs]e|licen[cs]e\.(md|txt|rst)|licence(\.(md|txt))?|copying(\.(txt|md))?)$/i

function resolvePackageJson(name, fromDir) {
  const directRequire = createRequire(path.join(fromDir, 'package.json'))
  try {
    return directRequire.resolve(`${name}/package.json`)
  } catch {
    let current = path.resolve(fromDir)
    for (;;) {
      const candidate = path.join(current, 'node_modules', ...name.split('/'), 'package.json')
      if (fs.existsSync(candidate)) return candidate
      const parent = path.dirname(current)
      if (parent === current) break
      current = parent
    }
    return null
  }
}

function licenseFiles(dir) {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter((name) => LICENSE_FILE_RE.test(name)).sort().map((name) => path.join(dir, name))
}

function collectScope(scopeLabel, rootDir, dependencies) {
  const visited = new Map()
  const queue = []
  for (const name of Object.keys(dependencies || {}).sort()) queue.push({ name, fromDir: rootDir })

  while (queue.length) {
    const { name, fromDir } = queue.shift()
    if (!name || name.startsWith('file:') || name.startsWith('link:')) continue
    const pkgJsonPath = resolvePackageJson(name, fromDir)
    if (!pkgJsonPath) continue
    let pkg
    try {
      pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'))
    } catch {
      continue
    }
    const id = `${pkg.name || name}@${pkg.version || 'unknown'}`
    if (visited.has(id)) continue
    const dir = path.dirname(pkgJsonPath)
    const files = licenseFiles(dir).slice(0, 2)
    const texts = []
    for (const file of files) {
      const raw = fs.readFileSync(file, 'utf8')
      if (raw.length <= 120_000) texts.push(raw.trim())
    }
    const combinedText = texts.join('\n\n')
    const copyrightLines = [...new Set(
      combinedText.split(/\r?\n/).map((line) => line.trim()).filter((line) => /^copyright\b/i.test(line)).slice(0, 20),
    )]
    let licenseType = pkg.license
    if (typeof licenseType === 'object' && licenseType !== null) licenseType = licenseType.type || 'UNKNOWN'
    if (Array.isArray(pkg.licenses)) licenseType = pkg.licenses.map((l) => (typeof l === 'string' ? l : l.type)).join(' OR ')

    visited.set(id, {
      name: pkg.name || name, version: pkg.version || 'unknown', license: licenseType || '未声明', text: combinedText, copyrightLines,
    })
    for (const dep of [...Object.keys(pkg.dependencies || {}), ...Object.keys(pkg.optionalDependencies || {})].sort()) {
      queue.push({ name: dep, fromDir: dir })
    }
  }
  const items = [...visited.values()].sort((a, b) => a.name.localeCompare(b.name))
  return { scopeLabel, items }
}

export function generateThirdPartyNotices(extraOutputPaths = []) {
  const rootPkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'))
  const serverDir = path.join(projectRoot, 'server')
  const serverPkg = JSON.parse(fs.readFileSync(path.join(serverDir, 'package.json'), 'utf8'))
  const electronDir = path.join(projectRoot, 'packaging', 'electron')
  const electronPkgPath = path.join(electronDir, 'package.json')
  let electronDeps = {}
  if (fs.existsSync(electronPkgPath)) electronDeps = { electron: JSON.parse(fs.readFileSync(electronPkgPath, 'utf8')).devDependencies?.electron || '*' }

  const scopes = [
    collectScope('一、Web 前端运行时依赖', projectRoot, rootPkg.dependencies),
    collectScope('二、后端服务运行时依赖', serverDir, serverPkg.dependencies),
    collectScope('三、Windows 桌面客户端运行时（Electron）', electronDir, electronDeps),
  ]

  const lines = [
    '明晰财务（Mingxi Finance）第三方组件许可证声明',
    `生成时间（UTC）：${new Date().toISOString()}`,
    '',
    '本项目自有代码采用 MIT License with No-Claude Restriction（LicenseRef-MIT-No-Claude）授权，属于源码可用（Source-Available）许可证，并非 OSI 认证的标准开源许可证。',
    '下列第三方组件仍遵循其各自原有的许可证（MIT、Apache-2.0 等）。本项目对本仓库自有代码附加的使用限制条款不改变第三方组件自身代码的许可条款。',
    '客户端安装包内嵌说明：',
    '- Windows 客户端为 Electron 外壳，内嵌 Chromium 与 Node.js（随 Electron 分发，许可文本见 Electron 包内 LICENSE）；',
    '- Android 客户端为原生 WebView 外壳，仅调用 Android 系统框架与系统 WebView，未捆绑第三方 Java 库。',
    '',
    '版权归属与声明汇总（按许可证文本去重归类）：',
  ]

  const uniquePackages = new Map()
  for (const scope of scopes) {
    lines.push('', `${scope.scopeLabel}（共 ${scope.items.length} 个包）`, '─'.repeat(72))
    for (const item of scope.items) {
      lines.push(`${item.name} @ ${item.version} — ${item.license}`)
      if (!uniquePackages.has(`${item.name}@${item.version}`)) uniquePackages.set(`${item.name}@${item.version}`, item)
    }
  }

  const groups = new Map()
  for (const item of uniquePackages.values()) {
    const key = item.text ? crypto.createHash('sha256').update(item.text.replace(/\s+/g, ' ').trim()).digest('hex') : `spdx:${item.license}`
    if (!groups.has(key)) groups.set(key, { sample: item, members: [] })
    groups.get(key).members.push(item)
  }

  lines.push('', '', '完整许可证原文与版权归属（相同许可证文本只列一次原文，成员清单逐一列出）：', '═'.repeat(72))
  let index = 0
  for (const group of groups.values()) {
    index += 1
    lines.push('', `[${index}] 许可类型：${group.sample.license}（涉及 ${group.members.length} 个包）`)
    lines.push('适用包：' + group.members.map((m) => `${m.name}@${m.version}`).join(', '))
    const copyrights = [...new Set(group.members.flatMap((m) => m.copyrightLines))]
    if (copyrights.length) lines.push('版权声明：', ...copyrights.slice(0, 80))
    lines.push('', group.sample.text || '（包内未附 LICENSE 文件，按上述 SPDX/许可证标识声明使用）', '-'.repeat(72))
  }

  const content = lines.join('\n') + '\n'
  const rootOut = path.join(projectRoot, 'THIRD_PARTY_NOTICES.txt')
  fs.writeFileSync(rootOut, content, 'utf8')
  for (const out of extraOutputPaths) {
    fs.mkdirSync(path.dirname(out), { recursive: true })
    fs.writeFileSync(out, content, 'utf8')
  }
  return { rootOut, uniqueCount: uniquePackages.size, licenseGroupCount: groups.size, bytes: Buffer.byteLength(content) }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const extra = []
  for (let i = 2; i < process.argv.length; i += 1) {
    if (process.argv[i] === '--out' && process.argv[i + 1]) { extra.push(path.resolve(process.argv[i + 1])); i += 1 }
  }
  const result = generateThirdPartyNotices(extra)
  console.log(`THIRD_PARTY_NOTICES 生成完成：${result.uniqueCount} 个包，${result.licenseGroupCount} 组许可文本，${(result.bytes / 1024).toFixed(1)} KB → ${result.rootOut}`)
}
