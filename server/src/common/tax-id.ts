import { z } from 'zod'

/** GB 32100-2015 统一社会信用代码字符集（不含 I、O、S、Z、V）与加权因子 */
export const USCC_CHARS = '0123456789ABCDEFGHJKLMNPQRTUWXY'
const USCC_WEIGHTS = [1, 3, 9, 27, 19, 26, 16, 17, 20, 29, 25, 13, 8, 24, 10, 30, 28]

export function normalizeTaxId(raw: string): string {
  return raw.replace(/[\s-]/g, '').toUpperCase()
}

/** 18 位统一社会信用代码第 18 位校验字符（调用前需确保前 17 位字符合法） */
export function computeUsccCheckChar(first17: string): string {
  let total = 0
  for (let i = 0; i < 17; i += 1) total += USCC_CHARS.indexOf(first17[i]) * USCC_WEIGHTS[i]
  const remainder = total % 31
  return remainder === 0 ? '0' : USCC_CHARS[31 - remainder]
}

export interface TaxIdCheckResult {
  ok: boolean
  message: string
  expectedCheckChar?: string
}

export function checkTaxId(raw: string): TaxIdCheckResult {
  const code = normalizeTaxId(raw || '')
  if (!code) return { ok: false, message: '请输入纳税人识别号' }
  if (code.length === 15) {
    if (!/^[0-9A-Z]{15}$/.test(code)) return { ok: false, message: '15 位旧税号只能包含数字和大写字母' }
    return { ok: true, message: '15 位旧纳税人识别号（格式通过，旧税号无国标校验位）' }
  }
  if (code.length === 20) {
    if (!/^[0-9A-Z]{20}$/.test(code)) return { ok: false, message: '20 位编码只能包含数字和大写字母' }
    return { ok: true, message: '20 位特殊编码格式通过（不做 18 位国标校验位核对）' }
  }
  if (code.length !== 18) return { ok: false, message: `税号应为 18 位统一社会信用代码（或 15 位旧税号），当前 ${code.length} 位` }

  const invalidChar = [...code].find((ch) => !USCC_CHARS.includes(ch))
  if (invalidChar) {
    return { ok: false, message: `统一社会信用代码不含字母 ${invalidChar}（国标不含 I、O、S、Z、V 等易混淆字符），请核对票面` }
  }
  const expected = computeUsccCheckChar(code.slice(0, 17))
  if (code[17] !== expected) {
    return { ok: false, message: `税号校验位不正确：末位应为 ${expected}，当前为 ${code[17]}，请核对是否抄错某一位`, expectedCheckChar: expected }
  }
  return { ok: true, message: '18 位统一社会信用代码格式与校验位均正确' }
}

/** 账务保存入口（发票/企业设置）共用的税号 Zod 校验 */
export const taxIdSchema = z.string().trim().max(20).transform((v) => normalizeTaxId(v)).superRefine((v, ctx) => {
  if (v === '') return
  const result = checkTaxId(v)
  if (!result.ok) ctx.addIssue({ code: z.ZodIssueCode.custom, message: result.message })
})
