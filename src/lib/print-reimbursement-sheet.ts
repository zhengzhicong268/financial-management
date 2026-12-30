import type { Expense, Invoice, Reimbursement } from '@/types'

function esc(value: string | number | undefined | null): string {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] as string))
}

export function buildReimbursementSheetRows(items: Reimbursement[], expenses: Expense[], invoices: Invoice[]) {
  let total = 0
  const rows = items.map((item, index) => {
    const amount = item.expenseIds.reduce((sum, id) => sum + (expenses.find((e) => e.id === id)?.amount || 0), 0)
    total += amount
    const linkedExpenses = item.expenseIds.map((id) => expenses.find((e) => e.id === id)).filter((e): e is Expense => Boolean(e))
    const categories = [...new Set(linkedExpenses.map((e) => e.category))].join('、') || '—'
    const linkedInvoices = linkedExpenses.map((e) => invoices.find((inv) => inv.id === e.invoiceId)).filter((inv): inv is Invoice => Boolean(inv))
    const numbers = [...new Set(linkedInvoices.map((inv) => inv.number))].join('、') || '无票'
    const invoiceDates = [...new Set(linkedInvoices.map((inv) => inv.date))].join('、')
    return [String(index + 1), item.code || item.id.slice(0, 8), item.submitDate, item.claimant, categories, item.title, amount.toFixed(2), numbers, invoiceDates, item.status, item.payment?.paymentDate || '', item.payment?.transactionReference || '']
  })
  return { rows, total }
}

export function printReimbursementSheet(items: Reimbursement[], expenses: Expense[], invoices: Invoice[], companyName: string, taxId: string) {
  if (!items.length) return false
  const popup = window.open('', '_blank', 'width=1200,height=800')
  if (!popup) return false
  const { rows, total } = buildReimbursementSheetRows(items, expenses, invoices)
  const headers = ['序号', '报销单号', '申请日期', '报销人', '费用类别', '事由', '金额（元）', '发票号码', '开票日期', '状态', '打款日期', '银行流水号']
  const trHead = headers.map((h) => `<th>${esc(h)}</th>`).join('')
  const trBody = rows.map((row) => `<tr>${row.map((cell, idx) => `<td class="${idx === 5 ? 'left' : idx === 6 ? 'num' : ''}">${esc(cell)}</td>`).join('')}</tr>`).join('')
  const now = new Date().toLocaleString('zh-CN', { hour12: false })
  popup.document.open()
  popup.document.write(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>报销单_${esc(companyName)}</title><style>
    @page { size: A4 landscape; margin: 12mm; }
    * { box-sizing: border-box; }
    body { font-family: "Microsoft YaHei", "PingFang SC", sans-serif; color: #111; margin: 0; font-size: 11px; }
    h1 { text-align: center; font-size: 24px; margin: 0 0 10px; letter-spacing: 4px; }
    .meta { display: flex; justify-content: space-between; margin-bottom: 8px; color: #333; font-size: 11px; }
    table { width: 100%; border-collapse: collapse; table-layout: auto; }
    th, td { border: 1px solid #333; padding: 6px 5px; text-align: center; vertical-align: middle; word-break: break-word; }
    th { background: #eef3ef; font-weight: 700; }
    td.left { text-align: left; } td.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .sign { display: flex; justify-content: space-between; margin-top: 28px; font-size: 13px; font-weight: 600; }
    .tip { margin-top: 10px; font-size: 10px; color: #666; }
    @media print { .no-print { display: none; } }
  </style></head><body>
    <h1>报销单</h1>
    <div class="meta"><span>企业名称：${esc(companyName)}</span><span>税号：${esc(taxId || '—')}</span><span>制表时间：${esc(now)} 单据张数：${items.length} 张</span></div>
    <table><thead><tr>${trHead}</tr></thead><tbody>${trBody}<tr style="font-weight:700"><td colspan="6" style="text-align:right">合计（人民币）</td><td class="num">${total.toFixed(2)}</td><td colspan="5"></td></tr></tbody></table>
    <div class="sign"><span>报销人（签字）：______________</span><span>审核（签字）：______________</span><span>审批（签字）：______________</span><span>出纳（签字）：______________</span></div>
    <div class="tip">提示：在浏览器打印对话框中选择「另存为 PDF」即可导出 PDF 文件。</div>
    <script>window.onload = () => setTimeout(() => window.print(), 250)</script>
  </body></html>`)
  popup.document.close()
  return true
}
