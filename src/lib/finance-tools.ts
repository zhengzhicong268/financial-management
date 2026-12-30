const NUM = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖']
const POS = ['', '拾', '佰', '仟']
const SECTION_UNITS = ['', '万', '亿', '万亿']

function fourToChinese(section: number): string {
  const chars = String(section).padStart(4, '0').split('').map(Number)
  let out = ''
  let zeroPending = false
  for (let i = 0; i < 4; i += 1) {
    const digit = chars[i]
    if (digit === 0) {
      if (out) zeroPending = true
    } else {
      if (zeroPending) { out += '零'; zeroPending = false }
      out += NUM[digit] + POS[3 - i]
    }
  }
  return out
}

function integerToChinese(value: number): string {
  if (value === 0) return '零'
  const sections: number[] = []
  let rest = value
  while (rest > 0) {
    sections.push(rest % 10000)
    rest = Math.floor(rest / 10000)
  }
  let result = ''
  let needZeroBetween = false
  for (let i = sections.length - 1; i >= 0; i -= 1) {
    const sec = sections[i]
    if (sec === 0) {
      if (result) needZeroBetween = true
      continue
    }
    const part = fourToChinese(sec)
    const hasLeadingZeroInSection = sec < 1000 && result !== ''
    if (result && (needZeroBetween || hasLeadingZeroInSection) && !result.endsWith('零')) result += '零'
    result += part + (SECTION_UNITS[i] || '')
    needZeroBetween = false
  }
  return result
}

/** 人民币金额转中文大写（精确到分），例如 1234.56 → 壹仟贰佰叁拾肆元伍角陆分 */
export function amountToChinese(input: number | string): string {
  const num = typeof input === 'number' ? input : Number(String(input).replace(/[,¥￥\s]/g, ''))
  if (!Number.isFinite(num)) return ''
  if (Math.abs(num) > 1_000_000_000_000) return '金额超出大写转换范围'
  const totalCents = Math.round(Math.abs(num) * 100)
  const sign = num < 0 && totalCents > 0 ? '负' : ''
  if (totalCents === 0) return `${sign}零元整`
  const integerPart = Math.floor(totalCents / 100)
  const jiao = Math.floor(totalCents / 10) % 10
  const fen = totalCents % 10
  let result = sign
  if (integerPart > 0) result += `${integerToChinese(integerPart)}元`
  if (jiao === 0 && fen === 0) return `${result}整`
  if (jiao > 0) result += `${NUM[jiao]}角`
  else if (integerPart > 0 && fen > 0) result += '零'
  if (fen > 0) result += `${NUM[fen]}分`
  return result
}

export function checkInvoiceNumberFormat(raw: string): { ok: boolean; message: string } {
  const code = raw.replace(/\s/g, '')
  if (!code) return { ok: false, message: '请输入发票号码' }
  if (!/^\d+$/.test(code)) return { ok: false, message: '发票号码只能包含数字，请检查是否混入字母' }
  if (code.length === 20) return { ok: true, message: '20 位数电发票号码格式正确（格式校验不等于税务验真）' }
  if (code.length === 8) return { ok: true, message: '8 位传统发票号码格式正确（格式校验不等于税务验真）' }
  return { ok: false, message: `发票号码应为 8 位或 20 位数字，当前 ${code.length} 位` }
}

const ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2]
const ID_CODES = '10X98765432'

export function checkIdCardNumber(raw: string): { ok: boolean; message: string } {
  const code = raw.trim().toUpperCase()
  if (!code) return { ok: false, message: '请输入身份证号' }
  if (!/^\d{17}[\dX]$/.test(code)) return { ok: false, message: '身份证号应为 18 位（前 17 位数字，末位数字或 X）' }
  const birth = code.slice(6, 14)
  const y = Number(birth.slice(0, 4))
  const m = Number(birth.slice(4, 6))
  const d = Number(birth.slice(6, 8))
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (y < 1900 || y > new Date().getFullYear() || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return { ok: false, message: '身份证号中的出生日期无效（第 7–14 位）' }
  }
  let sum = 0
  for (let i = 0; i < 17; i += 1) sum += Number(code[i]) * ID_WEIGHTS[i]
  const expected = ID_CODES[sum % 11]
  if (code[17] !== expected) return { ok: false, message: `身份证末位校验码不正确，应为 ${expected}` }
  return { ok: true, message: '18 位身份证号格式、出生日期与校验码均正确（仅本地校验）' }
}
