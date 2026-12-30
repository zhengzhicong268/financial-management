import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildVouchers, mergeSubjectConfig, parseSubject, DEFAULT_CATEGORY_MAP, DEFAULT_SUBJECTS } from '../server/src/modules/vouchers/voucher.builder.ts'

test('科目字符串解析保留编码中的点号与末尾零', () => {
  assert.deepEqual(parseSubject('5602.10 管理费用-通讯费'), { code: '5602.10', name: '管理费用-通讯费' })
  assert.deepEqual(parseSubject('1002  银行存款'), { code: '1002', name: '银行存款' })
  assert.deepEqual(parseSubject('管理费用-办公费'), { code: '', name: '管理费用-办公费' })
})

test('mergeSubjectConfig 合并默认科目映射且拒绝空字符串覆盖', () => {
  const merged = mergeSubjectConfig({ bankSubject: '1002.01 招行基本户', bankSubject2: '' as never, separateTax: true, categoryMap: { 办公用品: '6602.01 管理费用-办公' } } as never)
  assert.equal(merged.bankSubject, '1002.01 招行基本户')
  assert.equal(merged.incomeSubject, DEFAULT_SUBJECTS.incomeSubject)
  assert.equal(merged.separateTax, true)
  assert.equal(merged.categoryMap['办公用品'], '6602.01 管理费用-办公')
  assert.equal(merged.categoryMap['差旅交通'], DEFAULT_CATEGORY_MAP['差旅交通'])
  const defaultCfg = mergeSubjectConfig(null)
  assert.equal(defaultCfg.separateTax, false)
  assert.equal(Object.keys(defaultCfg.categoryMap).length, Object.keys(DEFAULT_CATEGORY_MAP).length)
})

test('小规模默认不拆税：四种业务来源生成凭证借贷严格平衡', () => {
  const config = mergeSubjectConfig(null)
  const result = buildVouchers({
    reimbursements: [{ paymentDate: '2026-12-20', paymentRef: 'BX001', paymentCents: 7450, items: [{ title: '打车', category: '差旅交通', amountCents: 7450, taxCents: 434 }] }],
    paymentPlans: [{ paymentDate: '2026-12-25', code: 'FK001', title: '房租', category: '房租物业', amountCents: 1000000, partnerName: '房东公司' }],
    payrolls: [{ paymentDate: '2026-12-28', period: '2026-12', employeeName: '张三', grossCents: 1000000, netCents: 800000 }],
    manualFlows: [
      { entryDate: '2026-12-15', title: '客户回款', category: '其他', direction: 'INCOME', amountCents: 500000, counterparty: '客户' },
      { entryDate: '2026-12-16', title: '买纸', category: '办公用品', direction: 'EXPENSE', amountCents: 3500, counterparty: '文具店' },
    ],
  }, config, '2026-12')

  assert.equal(result.summary.voucherCount, 5)
  assert.equal(result.summary.balanced, true)
  assert.equal(result.summary.diff, 0)
  assert.equal(result.summary.totalDebit, result.summary.totalCredit)
  assert.equal(result.summary.totalDebit, 74.5 + 10000 + 10000 + 5000 + 35)
  assert.equal(result.sourceCounts.MANUAL, 2)
  assert.equal(result.sourceCounts.REIMBURSEMENT, 1)
  const nos = [...new Set(result.entries.map((e) => e.voucherNo))]
  assert.deepEqual(nos, ['记-202612-001', '记-202612-002', '记-202612-003', '记-202612-004', '记-202612-005'])
  assert.ok(!result.subjectTotals.some((s) => s.subjectName.includes('进项税额')), '小规模默认不应单独出进项税额分录')
  const sumTotals = result.subjectTotals.reduce((acc, s) => ({ d: +(acc.d + s.debit).toFixed(2), c: +(acc.c + s.credit).toFixed(2) }), { d: 0, c: 0 })
  assert.equal(sumTotals.d, result.summary.totalDebit)
  assert.equal(sumTotals.c, result.summary.totalCredit)
})

test('一般纳税人开启拆进项税：税额独立借方分录且借贷平衡，差额兜底产生提示', () => {
  const config = mergeSubjectConfig({ separateTax: true })
  const result = buildVouchers({
    reimbursements: [{ paymentDate: '2026-12-20', paymentRef: 'BX-TAX', paymentCents: 10001, items: [{ title: '打车', category: '差旅交通', amountCents: 10000, taxCents: 566 }] }],
    paymentPlans: [], payrolls: [], manualFlows: [],
  }, config, '2026-12')

  assert.equal(result.summary.balanced, true)
  assert.equal(result.summary.totalDebit, 100.01)
  assert.equal(result.summary.totalCredit, 100.01)
  const taxRow = result.entries.find((e) => e.subjectName.includes('进项税额'))
  assert.ok(taxRow)
  assert.equal(taxRow.debit, 5.66)
  const expRow = result.entries.find((e) => e.subjectName.includes('差旅费'))
  assert.ok(expRow)
  assert.equal(Number((expRow.debit + taxRow.debit).toFixed(2)), 100.01)
  assert.ok(result.warnings.some((w) => w.includes('BX-TAX')), '打款与明细差额应产生核对提示')
})
