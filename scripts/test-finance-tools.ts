import { test } from 'node:test'
import assert from 'node:assert/strict'
import { amountToChinese, checkIdCardNumber, checkInvoiceNumberFormat } from '../src/lib/finance-tools.ts'
import { checkTaxIdDetailed } from '../src/lib/tax-id.ts'
import { parsePageRanges } from '../src/lib/pdf-tools.ts'
import { findPaperQuad, warpRgbaPerspective } from '../src/lib/image-scan.ts'

test('金额转中文大写覆盖零、角分、负数与万元跨段补零', () => {
  assert.equal(amountToChinese(0), '零元整')
  assert.equal(amountToChinese(74.95), '柒拾肆元玖角伍分')
  assert.equal(amountToChinese('1,234.56'), '壹仟贰佰叁拾肆元伍角陆分')
  assert.equal(amountToChinese(1001), '壹仟零壹元整')
  assert.equal(amountToChinese(10.05), '壹拾元零伍分')
  assert.equal(amountToChinese(-50), '负伍拾元整')
  assert.equal(amountToChinese(100000.01), '壹拾万元零壹分')
})

test('前端税号、发票号码、身份证与页码范围校验', () => {
  assert.equal(checkTaxIdDetailed('91321391MAEJDEQK8C').ok, true)
  assert.equal(checkTaxIdDetailed('91310115MA1K4X8W6P').expectedCheckChar, 'G')
  assert.equal(checkInvoiceNumberFormat('12345678').ok, true)
  assert.equal(checkInvoiceNumberFormat('123456789').ok, false)
  assert.equal(checkIdCardNumber('11010519491231002X').ok, true)
  assert.equal(checkIdCardNumber('110105194912310021').ok, false)
  assert.deepEqual(parsePageRanges('1-3,5,2', 8), [0, 1, 2, 4])
  assert.deepEqual(parsePageRanges('', 3), [0, 1, 2])
  assert.throws(() => parsePageRanges('0-2', 5))
  assert.throws(() => parsePageRanges('4-2', 5))
})

test('拍照票据四边形检测与透视拉正算法可还原旋转纸张', () => {
  const W = 400, H = 300
  const cx = 200, cy = 150, pw = 220, ph = 140, angle = (15 * Math.PI) / 180
  const cos = Math.cos(angle), sin = Math.sin(angle)
  const local = [[-pw / 2, -ph / 2], [pw / 2, -ph / 2], [pw / 2, ph / 2], [-pw / 2, ph / 2]]
  const expectedCorners = local.map(([lx, ly]) => ({ x: cx + lx * cos - ly * sin, y: cy + lx * sin + ly * cos }))

  const rgba = new Uint8ClampedArray(W * H * 4)
  const gray = new Uint8Array(W * H)
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const dx = x - cx, dy = y - cy
      const lx = dx * cos + dy * sin
      const ly = -dx * sin + dy * cos
      const inPaper = Math.abs(lx) <= pw / 2 && Math.abs(ly) <= ph / 2
      const inCenterMark = Math.abs(lx) <= 25 && Math.abs(ly) <= 25
      const val = inPaper ? (inCenterMark ? 40 : 235) : 35
      const i = y * W + x
      gray[i] = val
      rgba[i * 4] = val; rgba[i * 4 + 1] = val; rgba[i * 4 + 2] = val; rgba[i * 4 + 3] = 255
    }
  }

  const quad = findPaperQuad(gray, W, H)
  assert.ok(quad, '应能从深色背景中检测出旋转纸张四边形')
  for (const expected of expectedCorners) {
    const nearest = Math.min(...quad.map((q) => Math.hypot(q.x - expected.x, q.y - expected.y)))
    assert.ok(nearest < 8, `检测角点偏离过大：${nearest.toFixed(2)}px`)
  }

  const warped = warpRgbaPerspective(rgba, W, H, quad)
  assert.ok(warped.width > 180 && warped.height > 110)
  // 拉正后中心应为原纸张中心的深色标记（灰度约 40），四角附近应为纸张亮白
  const centerIdx = (Math.floor(warped.height / 2) * warped.width + Math.floor(warped.width / 2)) * 4
  assert.ok(warped.data[centerIdx] < 90, `拉正后中心深色标记丢失：${warped.data[centerIdx]}`)
  const topLeftIdx = (Math.floor(warped.height * 0.15) * warped.width + Math.floor(warped.width * 0.15)) * 4
  assert.ok(warped.data[topLeftIdx] > 200, `拉正后边缘应为纸张亮白：${warped.data[topLeftIdx]}`)

  // 纯色满屏不应误判需要裁边
  const allWhite = new Uint8Array(W * H).fill(255)
  assert.equal(findPaperQuad(allWhite, W, H), null)
})


import { detectNativeClientInfo } from '../src/lib/client-runtime.ts'

test('原生客户端运行时识别可区分 Electron、安卓 WebView 与普通浏览器', () => {
  assert.deepEqual(detectNativeClientInfo({ userAgent: 'Mozilla/5.0 Chrome/131.0', desktopClientInfo: undefined }), null)
  assert.deepEqual(
    detectNativeClientInfo({ userAgent: 'Chrome/131.0', desktopClientInfo: { platform: 'windows', buildId: '1.0.0.abc', version: '1.0.0' } }),
    { platform: 'windows', buildId: '1.0.0.abc', version: '1.0.0' },
  )
  assert.deepEqual(
    detectNativeClientInfo({ userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36 MingxiClient-android/1.0.0.mj123', desktopClientInfo: undefined }),
    { platform: 'android', buildId: '1.0.0.mj123' },
  )
  assert.deepEqual(
    detectNativeClientInfo({ userAgent: 'MingxiAndroid/1.0', desktopClientInfo: undefined }),
    null,
  )
})
