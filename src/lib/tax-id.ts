export const USCC_CHARS = '0123456789ABCDEFGHJKLMNPQRTUWXY'
const USCC_WEIGHTS = [1, 3, 9, 27, 19, 26, 16, 17, 20, 29, 25, 13, 8, 24, 10, 30, 28]

export function computeUsccCheckChar(first17: string): string {
  let total = 0
  for (let i = 0; i < 17; i += 1) total += USCC_CHARS.indexOf(first17[i]) * USCC_WEIGHTS[i]
  const remainder = total % 31
  return remainder === 0 ? '0' : USCC_CHARS[31 - remainder]
}

export interface TaxIdCheck {
  ok: boolean
  message: string
  expectedCheckChar?: string
}

export function checkTaxIdDetailed(raw: string): TaxIdCheck {
  const code = (raw || '').replace(/[\s-]/g, '').toUpperCase()
  if (!code) return { ok: false, message: '请输入纳税人识别号' }
  if (code.length === 15) {
    if (!/^[0-9A-Z]{15}$/.test(code)) return { ok: false, message: '15 位旧税号只能包含数字和大写字母' }
    return { ok: true, message: '15 位旧纳税人识别号格式通过（旧税号无国标校验位）' }
  }
  if (code.length === 20) {
    if (!/^[0-9A-Z]{20}$/.test(code)) return { ok: false, message: '20 位编码只能包含数字和大写字母' }
    return { ok: true, message: '20 位特殊编码格式通过（不做 18 位国标校验位核对）' }
  }
  if (code.length !== 18) return { ok: false, message: `税号应为 18 位统一社会信用代码（或 15 位旧税号），当前 ${code.length} 位` }

  const bad = [...code].find((ch) => !USCC_CHARS.includes(ch))
  if (bad) return { ok: false, message: `不含字母 ${bad}：国标统一社会信用代码不使用 I、O、S、Z、V 等易混淆字符` }

  const expected = computeUsccCheckChar(code.slice(0, 17))
  if (code[17] !== expected) {
    return { ok: false, message: `校验位不正确：末位应为 ${expected}，当前是 ${code[17]}（前 17 位中可能抄错了数字或字母）`, expectedCheckChar: expected }
  }
  return { ok: true, message: '18 位统一社会信用代码格式与 GB 32100 校验位均正确' }
}
