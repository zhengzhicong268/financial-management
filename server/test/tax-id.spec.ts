import { describe, expect, it } from 'vitest'
import { checkTaxId, computeUsccCheckChar, normalizeTaxId } from '../src/common/tax-id'

describe('GB 32100 统一社会信用代码校验位算法', () => {
  it('正确计算 18 位税号校验位并放行合法税号', () => {
    expect(computeUsccCheckChar('91321391MAEJDEQK8')).toBe('C')
    expect(checkTaxId('91321391MAEJDEQK8C').ok).toBe(true)
    expect(checkTaxId(' 91310115ma1k4x8w6g ').ok).toBe(true)
    expect(normalizeTaxId(' 9132-1391-maejdeqk8c ')).toBe('91321391MAEJDEQK8C')
  })

  it('拒绝抄错一位导致的校验位不匹配并给出正确末位', () => {
    const bad = checkTaxId('91310115MA1K4X8W6P')
    expect(bad.ok).toBe(false)
    expect(bad.expectedCheckChar).toBe('G')
    expect(bad.message).toContain('末位应为 G')
  })

  it('拒绝国标禁用字符 I、O、S、Z、V', () => {
    expect(checkTaxId('91310115MA1K4X8W6I').ok).toBe(false)
    expect(checkTaxId('91310115O01K4X8W6G').message).toContain('O')
  })

  it('兼容 15 位旧税号与 20 位特殊编码格式，拒绝位数错误', () => {
    expect(checkTaxId('310115123456789').ok).toBe(true)
    expect(checkTaxId('12345678901234567890').ok).toBe(true)
    expect(checkTaxId('12345').ok).toBe(false)
  })
})
