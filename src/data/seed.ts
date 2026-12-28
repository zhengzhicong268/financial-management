import type { Expense, FinanceData, Invoice, Reimbursement } from '@/types'

const baseInvoices: Invoice[] = [
  ['26110000000000881234', '2026-12-26', '上海映帆办公用品有限公司', '91310115MA7F2P8N4K', 1280, 147.26, '办公用品', '未报销', '12月办公用品补货'],
  ['26110000000000873521', '2026-12-22', '杭州云枢信息技术有限公司', '91330106MA2B5T7Q9R', 3600, 203.77, '软件服务', '报销中', '企业云服务年度续费'],
  ['26110000000000869207', '2026-12-18', '上海锦程酒店管理有限公司', '91310112MA1G8D3C5L', 1860, 105.28, '差旅交通', '报销中', '客户拜访住宿'],
  ['26110000000000854633', '2026-12-12', '上海路通客运服务有限公司', '91310109MA1G5H8J2D', 486.5, 14.16, '差旅交通', '已报销', '市区客户拜访交通'],
  ['26110000000000838194', '2026-12-08', '深圳小满餐饮管理有限公司', '91440300MA5F6H2K8N', 760, 43.02, '业务招待', '已报销', '合作方工作餐'],
  ['26110000000000796412', '2026-11-28', '北京墨白广告有限公司', '91110105MA04C8R6YT', 6800, 384.91, '市场推广', '已报销', '产品宣传物料制作'],
  ['26110000000000772208', '2026-11-20', '上海映帆办公用品有限公司', '91310115MA7F2P8N4K', 950, 109.29, '办公用品', '已报销', '打印纸与会议用品'],
  ['26110000000000741580', '2026-11-12', '杭州云枢信息技术有限公司', '91330106MA2B5T7Q9R', 1200, 67.92, '软件服务', '已报销', '在线协作工具订阅'],
  ['26110000000000715329', '2026-11-06', '上海路通客运服务有限公司', '91310109MA1G5H8J2D', 328, 9.55, '差旅交通', '已报销', '机场往返交通'],
  ['26110000000000688602', '2026-10-24', '广州启航会展服务有限公司', '91440101MA9W5E3R7C', 5200, 294.34, '市场推广', '已报销', '行业展会展位费'],
  ['26110000000000650217', '2026-10-15', '上海澄净物业管理有限公司', '91310114MA1G3W6B8S', 8800, 498.11, '房租物业', '已报销', '10月办公室物业费'],
  ['26110000000000619755', '2026-10-09', '上海映帆办公用品有限公司', '91310115MA7F2P8N4K', 680, 78.23, '办公用品', '已报销', '文件收纳与文具'],
  ['26110000000000586430', '2026-09-19', '杭州云枢信息技术有限公司', '91330106MA2B5T7Q9R', 2400, 135.85, '软件服务', '已报销', '数据备份服务'],
  ['26110000000000542681', '2026-09-08', '上海路通客运服务有限公司', '91310109MA1G5H8J2D', 580, 16.89, '差旅交通', '已报销', '客户现场交通'],
  ['26110000000000493617', '2026-08-22', '北京墨白广告有限公司', '91110105MA04C8R6YT', 4600, 260.38, '市场推广', '已报销', '品牌设计服务'],
  ['26110000000000457206', '2026-08-11', '上海澄净物业管理有限公司', '91310114MA1G3W6B8S', 8800, 498.11, '房租物业', '已报销', '8月办公室物业费'],
  ['26110000000000416852', '2026-07-26', '上海锦程酒店管理有限公司', '91310112MA1G8D3C5L', 2380, 134.72, '差旅交通', '已报销', '外地项目住宿'],
  ['26110000000000378519', '2026-07-10', '上海映帆办公用品有限公司', '91310115MA7F2P8N4K', 1180, 135.75, '办公用品', '已报销', '办公椅维修与配件'],
].map(([number, date, sellerName, sellerTaxId, amount, taxAmount, category, status, notes], index) => ({
  id: `inv-demo-${index + 1}`,
  number: String(number),
  code: '',
  date: String(date),
  type: '电子发票（普通发票）',
  buyerName: '明晰科技有限公司',
  buyerTaxId: '91310115MA1K4X8W6P',
  sellerName: String(sellerName),
  sellerTaxId: String(sellerTaxId),
  amount: Number(amount),
  taxAmount: Number(taxAmount),
  category: String(category),
  status: status as Invoice['status'],
  source: '演示数据',
  fileName: `${String(date)}_${String(sellerName).slice(0, 6)}.pdf`,
  notes: String(notes),
  createdAt: `${String(date)}T10:00:00.000Z`,
}))

const expenseSeeds: Expense[] = baseInvoices.map((invoice, index) => ({
  id: `exp-demo-${index + 1}`,
  date: invoice.date,
  title: invoice.notes,
  amount: invoice.amount,
  category: invoice.category,
  paymentMethod: index % 3 === 0 ? '员工垫付' : '公司银行卡',
  vendor: invoice.sellerName,
  invoiceId: invoice.id,
  notes: '',
  createdAt: invoice.createdAt,
}))

const reimbursementSpecs = [
  ['r-demo-1', '12月差旅与招待报销', '林知夏', '2026-12-19', '已报销', [4, 5]],
  ['r-demo-2', '12月客户拜访费用', '林知夏', '2026-12-27', '审批中', [2, 3]],
  ['r-demo-3', '11月市场与办公费用', '周予安', '2026-11-29', '已报销', [6, 7]],
  ['r-demo-4', '11月软件与交通费用', '周予安', '2026-11-21', '已报销', [8, 9]],
  ['r-demo-5', '10月展会与物业费用', '林知夏', '2026-10-30', '已报销', [10, 11]],
  ['r-demo-6', '10月办公用品报销', '周予安', '2026-10-16', '已报销', [12]],
  ['r-demo-7', '9月服务费与交通费', '林知夏', '2026-09-28', '已报销', [13, 14]],
  ['r-demo-8', '8月品牌与物业费用', '周予安', '2026-08-29', '已报销', [15, 16]],
  ['r-demo-9', '7月项目差旅报销', '林知夏', '2026-07-30', '已报销', [17]],
  ['r-demo-10', '7月办公用品报销', '周予安', '2026-07-12', '已报销', [18]],
] as const

const reimbursements: Reimbursement[] = reimbursementSpecs.map(([id, title, claimant, submitDate, status, indexes]) => {
  const invoiceIds = indexes.map((index) => `inv-demo-${index}`)
  const expenseIds = indexes.map((index) => `exp-demo-${index}`)
  return {
    id,
    title,
    claimant,
    submitDate,
    status,
    invoiceIds,
    expenseIds,
    note: '',
    history: [
      { status: '待提交', date: submitDate, note: '创建报销单' },
      { status: '审批中' as const, date: submitDate, note: '提交审批' },
      ...(status === '已报销' ? [{ status: '待打款' as const, date: submitDate, note: '审批通过' }, { status: '已报销' as const, date: submitDate, note: '报销款已支付' }] : []),
    ],
    createdAt: `${submitDate}T10:00:00.000Z`,
  }
})

for (const reimbursement of reimbursements) {
  for (const invoice of baseInvoices) {
    if (reimbursement.invoiceIds.includes(invoice.id)) {
      invoice.reimbursementId = reimbursement.id
      invoice.status = reimbursement.status === '已报销' ? '已报销' : '报销中'
    }
  }
  for (const expense of expenseSeeds) {
    if (reimbursement.expenseIds.includes(expense.id)) expense.reimbursementId = reimbursement.id
  }
}

export const seedData: FinanceData = {
  invoices: baseInvoices,
  expenses: expenseSeeds,
  reimbursements,
  settings: {
    companyName: '明晰科技有限公司',
    taxId: '91310115MA1K4X8W6P',
    monthlyBudget: 15000,
    reimburserName: '林知夏',
    reminderEnabled: true,
  },
}
