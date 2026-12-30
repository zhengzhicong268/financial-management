import type { Invoice, Reimbursement, ReimbursementStatus } from '@/types'

export const categories = ['办公用品', '差旅交通', '业务招待', '软件服务', '市场推广', '房租物业', '通讯网络', '其他']

export const paymentMethods = ['公司银行卡', '员工垫付', '现金', '其他']

export const statusOrder: ReimbursementStatus[] = ['待提交', '审批中', '待打款', '已报销']

export function money(value: number) {
  return new Intl.NumberFormat('zh-CN', {
    style: 'currency',
    currency: 'CNY',
    minimumFractionDigits: 2,
  }).format(value || 0)
}

export function compactMoney(value: number) {
  if (Math.abs(value) >= 10000) return `¥${(value / 10000).toFixed(2)}万`
  return money(value)
}

export function shortDate(date: string) {
  if (!date) return '—'
  const [, month, day] = date.split('-')
  return `${Number(month)}月${Number(day)}日`
}

export function currentMonth() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

export function monthLabel(month: string) {
  const [year, mon] = month.split('-')
  return `${year}年${Number(mon)}月`
}

export function uid(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function reimbursementAmount(item: Reimbursement, expenses: { id: string; amount: number }[]) {
  return expenses.filter((expense) => item.expenseIds.includes(expense.id)).reduce((sum, expense) => sum + expense.amount, 0)
}

export function nextStatus(status: ReimbursementStatus): ReimbursementStatus | null {
  if (status === '已驳回') return '待提交'
  const index = statusOrder.indexOf(status)
  return index >= 0 && index < statusOrder.length - 1 ? statusOrder[index + 1] : null
}

export function statusAction(status: ReimbursementStatus) {
  const actions: Partial<Record<ReimbursementStatus, string>> = {
    待提交: '提交审批',
    审批中: '通过审批',
    待打款: '登记已打款',
    已驳回: '重新整理',
  }
  return actions[status]
}

export function invoiceKey(invoice: Pick<Invoice, 'number' | 'code'>) {
  const number = (invoice.number || '').replace(/\s/g, '')
  const code = (invoice.code || '').replace(/\s/g, '')
  // 与后端判重规则完全一致：20 位数电票号码全局唯一（代码留空或误填也视为同一张），传统票按代码+号码
  return number.length === 20 ? `num20:${number}` : `code:${code}|num:${number}`
}

export function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const escape = (value: string | number) => `"${String(value).replace(/"/g, '""')}"`
  const content = '\uFEFF' + [headers, ...rows].map((row) => row.map(escape).join(',')).join('\r\n')
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

export function normalizeTaxId(value: string) {
  return value.trim().toUpperCase().replace(/\s/g, '')
}

export function taxIdLooksValid(value: string) {
  return /^[0-9A-Z]{15}$|^[0-9A-Z]{18}$|^[0-9A-Z]{20}$/.test(normalizeTaxId(value))
}
