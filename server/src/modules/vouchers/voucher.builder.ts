export const DEFAULT_CATEGORY_MAP: Record<string, string> = {
  办公用品: '5602.02 管理费用-办公费',
  差旅交通: '5602.03 管理费用-差旅费',
  业务招待: '5602.04 管理费用-业务招待费',
  软件服务: '5602.05 管理费用-软件服务费',
  市场推广: '5603.01 销售费用-市场推广费',
  房租物业: '5602.06 管理费用-租赁及物业费',
  通讯网络: '5602.07 管理费用-通讯费',
  其他: '5602.99 管理费用-其他',
}

export const DEFAULT_SUBJECTS = {
  bankSubject: '1002 银行存款',
  incomeSubject: '5001 主营业务收入',
  taxSubject: '2221.01 应交税费-应交增值税（进项税额）',
  salarySubject: '5602.01 管理费用-工资',
  withholdingSubject: '2241 其他应付款-代扣社保及个税',
}

export interface VoucherSubjectConfig {
  bankSubject: string
  incomeSubject: string
  taxSubject: string
  salarySubject: string
  withholdingSubject: string
  separateTax: boolean
  categoryMap: Record<string, string>
}

export function mergeSubjectConfig(stored?: Partial<VoucherSubjectConfig> | null): VoucherSubjectConfig {
  const base: VoucherSubjectConfig = { ...DEFAULT_SUBJECTS, separateTax: false, categoryMap: { ...DEFAULT_CATEGORY_MAP } }
  if (!stored) return base
  for (const key of Object.keys(DEFAULT_SUBJECTS) as (keyof typeof DEFAULT_SUBJECTS)[]) {
    const value = stored[key]
    if (typeof value === 'string' && value.trim()) base[key] = value.trim()
  }
  base.separateTax = Boolean(stored.separateTax)
  if (stored.categoryMap && typeof stored.categoryMap === 'object' && !Array.isArray(stored.categoryMap)) {
    for (const [k, v] of Object.entries(stored.categoryMap)) {
      if (typeof v === 'string' && v.trim()) base.categoryMap[k] = v.trim()
    }
  }
  return base
}

export function parseSubject(raw: string): { code: string; name: string } {
  const text = (raw || '').replace(/\s+/g, ' ').trim()
  const m = /^(\d+(?:\.\d+)*)\s+(.+)$/.exec(text)
  if (m) return { code: m[1], name: m[2].trim() }
  return { code: '', name: text }
}

export interface VoucherSourceBundle {
  reimbursements: {
    paymentDate: string
    paymentRef: string
    paymentCents: number
    items: { title: string; category: string; amountCents: number; taxCents: number }[]
  }[]
  paymentPlans: { paymentDate: string; code: string; title: string; category: string; amountCents: number; partnerName: string }[]
  payrolls: { paymentDate: string; period: string; employeeName: string; grossCents: number; netCents: number }[]
  manualFlows: { entryDate: string; title: string; category: string; direction: 'INCOME' | 'EXPENSE'; amountCents: number; counterparty: string }[]
}

export interface VoucherEntryRow {
  voucherNo: string
  date: string
  lineNo: number
  summary: string
  subjectCode: string
  subjectName: string
  debit: number
  credit: number
  sourceType: 'REIMBURSEMENT' | 'PAYMENT_PLAN' | 'PAYROLL' | 'MANUAL'
  sourceLabel: string
  sourceRef: string
}

interface DraftLeg { subjectRaw: string; debitCents: number; creditCents: number }
interface DraftVoucher { date: string; sourceType: VoucherEntryRow['sourceType']; sourceLabel: string; sourceRef: string; summary: string; legs: DraftLeg[] }

export interface VoucherBuildResult {
  entries: VoucherEntryRow[]
  subjectTotals: { subjectCode: string; subjectName: string; debit: number; credit: number; net: number }[]
  summary: { voucherCount: number; entryCount: number; totalDebit: number; totalCredit: number; balanced: boolean; diff: number }
  sourceCounts: Record<'REIMBURSEMENT' | 'PAYMENT_PLAN' | 'PAYROLL' | 'MANUAL', number>
  warnings: string[]
}

export const SOURCE_LABELS: Record<VoucherEntryRow['sourceType'], string> = {
  REIMBURSEMENT: '报销打款',
  PAYMENT_PLAN: '付款计划',
  PAYROLL: '工资发放',
  MANUAL: '手工收支',
}

export function buildVouchers(bundle: VoucherSourceBundle, config: VoucherSubjectConfig, month: string): VoucherBuildResult {
  const drafts: DraftVoucher[] = []
  const warnings: string[] = []
  const categorySubject = (category: string) => config.categoryMap[category] || config.categoryMap['其他'] || '5602.99 管理费用-其他'

  for (const r of bundle.reimbursements) {
    const byCat = new Map<string, { amountCents: number; taxCents: number }>()
    for (const item of r.items) {
      const cur = byCat.get(item.category) || { amountCents: 0, taxCents: 0 }
      const safeTax = Math.max(0, Math.min(item.taxCents, item.amountCents))
      if (item.taxCents > item.amountCents) warnings.push(`报销单 ${r.paymentRef} 中「${item.title}」税额大于金额，已按金额上限计入`)
      cur.amountCents += item.amountCents
      cur.taxCents += safeTax
      byCat.set(item.category, cur)
    }

    let totalTax = 0
    const legs: DraftLeg[] = []
    for (const [category, group] of byCat) {
      if (group.amountCents <= 0) continue
      const taxPart = config.separateTax ? group.taxCents : 0
      const expensePart = group.amountCents - taxPart
      if (expensePart > 0) legs.push({ subjectRaw: categorySubject(category), debitCents: expensePart, creditCents: 0 })
      totalTax += taxPart
    }
    if (totalTax > 0) legs.push({ subjectRaw: config.taxSubject, debitCents: totalTax, creditCents: 0 })

    const legSum = legs.reduce((sum, l) => sum + l.debitCents, 0)
    const diff = r.paymentCents - legSum
    if (diff !== 0 && legs.length > 0) {
      legs[0].debitCents += diff
      warnings.push(`报销单 ${r.paymentRef} 明细合计与实际打款金额相差 ${(Math.abs(diff) / 100).toFixed(2)} 元，已差额调整首张分录保证借贷平衡`)
    }
    legs.push({ subjectRaw: config.bankSubject, debitCents: 0, creditCents: r.paymentCents })
    drafts.push({ date: r.paymentDate, sourceType: 'REIMBURSEMENT', sourceLabel: SOURCE_LABELS.REIMBURSEMENT, sourceRef: r.paymentRef, summary: `报销打款 ${r.paymentRef}`, legs })
  }

  for (const p of bundle.paymentPlans) {
    drafts.push({
      date: p.paymentDate, sourceType: 'PAYMENT_PLAN', sourceLabel: SOURCE_LABELS.PAYMENT_PLAN, sourceRef: p.code,
      summary: `${p.partnerName} ${p.title}`.slice(0, 80),
      legs: [
        { subjectRaw: categorySubject(p.category), debitCents: p.amountCents, creditCents: 0 },
        { subjectRaw: config.bankSubject, debitCents: 0, creditCents: p.amountCents },
      ],
    })
  }

  for (const w of bundle.payrolls) {
    const withholding = w.grossCents - w.netCents
    const legs: DraftLeg[] = [
      { subjectRaw: config.salarySubject, debitCents: w.grossCents, creditCents: 0 },
      { subjectRaw: config.bankSubject, debitCents: 0, creditCents: w.netCents },
    ]
    if (withholding > 0) legs.push({ subjectRaw: config.withholdingSubject, debitCents: 0, creditCents: withholding })
    else if (withholding < 0) legs[0].debitCents += withholding
    drafts.push({
      date: w.paymentDate, sourceType: 'PAYROLL', sourceLabel: SOURCE_LABELS.PAYROLL, sourceRef: w.period,
      summary: `发放${w.period}工资 ${w.employeeName}`.slice(0, 80), legs,
    })
  }

  for (const f of bundle.manualFlows) {
    if (f.direction === 'INCOME') {
      drafts.push({
        date: f.entryDate, sourceType: 'MANUAL', sourceLabel: SOURCE_LABELS.MANUAL, sourceRef: f.entryDate,
        summary: f.title.slice(0, 80),
        legs: [
          { subjectRaw: config.bankSubject, debitCents: f.amountCents, creditCents: 0 },
          { subjectRaw: config.incomeSubject, debitCents: 0, creditCents: f.amountCents },
        ],
      })
    } else {
      drafts.push({
        date: f.entryDate, sourceType: 'MANUAL', sourceLabel: SOURCE_LABELS.MANUAL, sourceRef: f.entryDate,
        summary: f.title.slice(0, 80),
        legs: [
          { subjectRaw: categorySubject(f.category), debitCents: f.amountCents, creditCents: 0 },
          { subjectRaw: config.bankSubject, debitCents: 0, creditCents: f.amountCents },
        ],
      })
    }
  }

  const order = ['MANUAL', 'REIMBURSEMENT', 'PAYMENT_PLAN', 'PAYROLL']
  drafts.sort((a, b) => (a.date.localeCompare(b.date) || order.indexOf(a.sourceType) - order.indexOf(b.sourceType)))

  const ym = month.replace('-', '')
  const entries: VoucherEntryRow[] = []
  const subjectMap = new Map<string, { subjectCode: string; subjectName: string; debitCents: number; creditCents: number }>()
  const sourceCounts = { REIMBURSEMENT: 0, PAYMENT_PLAN: 0, PAYROLL: 0, MANUAL: 0 }
  let totalDebitCents = 0
  let totalCreditCents = 0
  let balanced = true
  let voucherCount = 0

  drafts.forEach((draft, idx) => {
    const cleanLegs = draft.legs.filter((l) => l.debitCents > 0 || l.creditCents > 0)
    const legDebit = cleanLegs.reduce((s, l) => s + l.debitCents, 0)
    const legCredit = cleanLegs.reduce((s, l) => s + l.creditCents, 0)
    if (legDebit <= 0 || legDebit !== legCredit) balanced = false
    voucherCount += 1
    sourceCounts[draft.sourceType] += 1
    totalDebitCents += legDebit
    totalCreditCents += legCredit

    const voucherNo = `记-${ym}-${String(idx + 1).padStart(3, '0')}`
    cleanLegs.forEach((leg, legIdx) => {
      const parsed = parseSubject(leg.subjectRaw)
      entries.push({
        voucherNo, date: draft.date, lineNo: legIdx + 1, summary: draft.summary,
        subjectCode: parsed.code, subjectName: parsed.name,
        debit: leg.debitCents / 100, credit: leg.creditCents / 100,
        sourceType: draft.sourceType, sourceLabel: draft.sourceLabel, sourceRef: draft.sourceRef,
      })
      const key = `${parsed.code}|${parsed.name}`
      const cur = subjectMap.get(key) || { subjectCode: parsed.code, subjectName: parsed.name, debitCents: 0, creditCents: 0 }
      cur.debitCents += leg.debitCents
      cur.creditCents += leg.creditCents
      subjectMap.set(key, cur)
    })
  })

  const subjectTotals = [...subjectMap.values()]
    .sort((a, b) => a.subjectCode.localeCompare(b.subjectCode) || a.subjectName.localeCompare(b.subjectName))
    .map((row) => ({ subjectCode: row.subjectCode, subjectName: row.subjectName, debit: row.debitCents / 100, credit: row.creditCents / 100, net: (row.debitCents - row.creditCents) / 100 }))

  return {
    entries,
    subjectTotals,
    summary: {
      voucherCount, entryCount: entries.length,
      totalDebit: totalDebitCents / 100, totalCredit: totalCreditCents / 100,
      balanced, diff: (totalDebitCents - totalCreditCents) / 100,
    },
    sourceCounts,
    warnings,
  }
}
