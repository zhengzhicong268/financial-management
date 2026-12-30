import assert from 'node:assert/strict'
import test from 'node:test'
import { computeImageTargetSize, shouldCompressPhoto } from '../src/lib/image-compress.ts'

test('超大手机原图等比缩小到最长边 2400 且不放大', () => {
  assert.deepEqual(computeImageTargetSize(4000, 3000, 2400), { width: 2400, height: 1800, scale: 0.6 })
  assert.deepEqual(computeImageTargetSize(3000, 4000, 2400), { width: 1800, height: 2400, scale: 0.6 })
  assert.deepEqual(computeImageTargetSize(1200, 900, 2400), { width: 1200, height: 900, scale: 1 })
})

test('小图小体积保持原图，大图或超大文件触发压缩，非目标格式跳过', () => {
  assert.equal(shouldCompressPhoto('image/jpeg', 500 * 1024, 1400, 1000), false)
  assert.equal(shouldCompressPhoto('image/jpeg', 8 * 1024 * 1024, 4000, 3000), true)
  assert.equal(shouldCompressPhoto('image/png', 4 * 1024 * 1024, 1000, 800), true)
  assert.equal(shouldCompressPhoto('application/pdf', 9 * 1024 * 1024, 3000, 2000), false)
})

test('非法图片尺寸抛出错误', () => {
  assert.throws(() => computeImageTargetSize(0, 100), /尺寸无效/)
})
