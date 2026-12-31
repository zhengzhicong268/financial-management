import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isPrivateLanUrl } from './lib/package-build-utils.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const probeScript = "import('./scripts/lib/package-build-utils.mjs').then(m=>process.stdout.write(String(m.getDefaultServerUrl())))"

function probeServerUrl(envPatch) {
  const env = { ...process.env, ...envPatch }
  for (const [key, value] of Object.entries(envPatch)) {
    if (value === undefined) delete env[key]
  }
  return spawnSync(process.execPath, ['-e', probeScript], { cwd: root, env, encoding: 'utf8' })
}

describe('M4 发行包服务器地址防护', () => {
  it('识别 RFC1918 私网、链路本地与 localhost 地址', () => {
    for (const url of ['https://192.168.43.198:3443', 'http://10.0.0.5:3000', 'https://172.20.1.9', 'http://169.254.1.1', 'http://127.0.0.1:3000', 'http://localhost:3000', 'https://nas.local']) {
      assert.equal(isPrivateLanUrl(url), true, url)
    }
  })

  it('公网域名、公网 IP 与留空地址不被误判', () => {
    for (const url of ['https://finance.example.com', 'https://8.8.8.8:3443', '']) {
      assert.equal(isPrivateLanUrl(url), false, String(url))
    }
  })

  it('release 模式默认留空不预填局域网 IP，显式传入私网 IP 被拒绝，公网域名允许', () => {
    const r1 = probeServerUrl({ MINGXI_RELEASE: '1', DEFAULT_SERVER_URL: undefined })
    assert.equal(r1.status, 0, r1.stderr)
    assert.equal(r1.stdout.trim(), '', 'release 模式默认应留空而非写入局域网 IP')

    const r2 = probeServerUrl({ MINGXI_RELEASE: '1', DEFAULT_SERVER_URL: 'https://192.168.1.50:3443' })
    assert.notEqual(r2.status, 0, 'release 模式显式传入私网 IP 必须被拒绝')
    assert.match(r2.stderr, /私有局域网/)

    const r3 = probeServerUrl({ MINGXI_RELEASE: '1', DEFAULT_SERVER_URL: 'https://finance.example.com/' })
    assert.equal(r3.status, 0, r3.stderr)
    assert.equal(r3.stdout.trim(), 'https://finance.example.com')
  })

  it('非 release 模式保留局域网默认地址供本地联调', () => {
    const r = probeServerUrl({ MINGXI_RELEASE: undefined, DEFAULT_SERVER_URL: undefined })
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout.trim(), /^https:\/\//)
  })
})
