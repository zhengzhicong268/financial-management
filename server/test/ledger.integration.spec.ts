import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import type { AuthContext } from '../src/common/auth.types'
import { PrismaService } from '../src/prisma/prisma.service'
import { LedgerService } from '../src/modules/ledger/ledger.service'
import { parseWithSchema } from '../src/common/http'
import { createInvoiceSchema } from '../src/modules/ledger/ledger.schemas'

const prisma = new PrismaService()
const ledger = new LedgerService(prisma)
const companyIds: string[] = []
const userIds: string[] = []

async function makeActor(companyId: string, role: AuthContext['role'], name: string): Promise<AuthContext> {
  const id = randomUUID()
  const user = await prisma.user.create({
    data: { usernameNormalized: `ledger-test-${id.slice(0, 12)}`, passwordHash: 'integration-test-only', displayName: name },
  })
  userIds.push(user.id)
  await prisma.membership.create({ data: { companyId, userId: user.id, role: role.toUpperCase() as 'ADMIN' | 'FINANCE' | 'BOSS' | 'HR' | 'EMPLOYEE' } })
  return { sessionId: randomUUID(), userId: user.id, membershipId: id, companyId, username: user.usernameNormalized, name, role, companyName: '测试公司' }
}

afterEach(async () => {
  for (const companyId of companyIds) {
    await prisma.auditLog.deleteMany({ where: { companyId } })
    await prisma.paymentRegistration.deleteMany({ where: { reimbursement: { companyId } } })
    await prisma.reimbursementStatusHistory.deleteMany({ where: { reimbursement: { companyId } } })
    await prisma.reimbursementItem.deleteMany({ where: { reimbursement: { companyId } } })
    await prisma.reimbursement.deleteMany({ where: { companyId } })
    await prisma.expense.deleteMany({ where: { companyId } })
    await prisma.invoice.deleteMany({ where: { companyId } })
    await prisma.membership.deleteMany({ where: { companyId } })
  }
  for (const userId of userIds) await prisma.user.deleteMany({ where: { id: userId } })
  for (const companyId of companyIds) await prisma.company.deleteMany({ where: { id: companyId } })
  companyIds.length = 0
  userIds.length = 0
})

afterAll(async () => { await prisma.$disconnect() })

const rawInvoice = {
  number: '26110000000007776655', date: '2026-12-28', type: '电子发票（普通发票）',
  buyerName: '台账集成测试公司', buyerTaxId: '', sellerName: '测试办公供应商', sellerTaxId: '',
  taxAmount: 11.5, category: '办公用品', notes: '', fileName: 'test.pdf', source: '手工录入' as const,
}
const inv = (overrides: Record<string, unknown>) => parseWithSchema(createInvoiceSchema, { ...rawInvoice, ...overrides })

describe.runIf(process.env.RUN_DB_TESTS === '1')('PostgreSQL 账务全流程集成测试（真实 Service + 数据库）', () => {
  it('发票→费用→报销→审批→财务打款全链路状态同步、防重复打款与防修改已报销单据', async () => {
    const company = await prisma.company.create({ data: { name: `台账集成公司-${randomUUID()}`, taxId: '91310115MA1K4X8W6P', inviteCode: randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase() } })
    companyIds.push(company.id)
    const employee = await makeActor(company.id, 'employee', '员工甲')
    const finance = await makeActor(company.id, 'finance', '财务甲')
    const boss = await makeActor(company.id, 'boss', '老板甲')

    const { invoice, duplicate } = await ledger.createInvoice(employee, inv({ amount: 321.5 }))
    expect(duplicate).toBe(false)
    const expense = await ledger.createExpense(employee, { date: '2026-12-28', title: '办公采购', amount: 321.5, category: '办公用品', paymentMethod: '员工垫付', vendor: '测试办公供应商', invoiceId: invoice.id, notes: '' })
    expect(expense.ownerUserId).toBe(employee.userId)

    const r = await ledger.createReimbursement(employee, { title: '办公用品报销', expenseIds: [expense.id], note: '' })
    expect(r.status).toBe('待提交')
    expect(r.totalAmount).toBe(321.5)
    expect((await ledger.listInvoices(employee))[0].status).toBe('报销中')

    // 同笔费用不能重复加入新报销单
    await expect(ledger.createReimbursement(employee, { title: '重复报销尝试', expenseIds: [expense.id], note: '' })).rejects.toThrow()

    const submitted = await ledger.advanceReimbursement(employee, r.id)
    expect(submitted.status).toBe('审批中')
    await expect(ledger.advanceReimbursement(employee, r.id)).rejects.toThrow() // 员工不能审批
    const approved = await ledger.advanceReimbursement(finance, r.id)
    expect(approved.status).toBe('待打款')
    await expect(ledger.recordPayment(boss, r.id, { paymentDate: '2026-12-29', paymentMethod: '银行转账', transactionReference: '' })).rejects.toThrow()
    const paid = await ledger.recordPayment(finance, r.id, { paymentDate: '2026-12-29', paymentMethod: '银行转账', transactionReference: 'TX-001' })
    expect(paid.status).toBe('已报销')
    expect(paid.payment?.transactionReference).toBe('TX-001')

    // 已打款后重复打款、改费用、删发票均被拦截
    await expect(ledger.recordPayment(finance, r.id, { paymentDate: '2026-12-29', paymentMethod: '银行转账', transactionReference: '' })).rejects.toThrow()
    await expect(ledger.deleteInvoice(employee, invoice.id)).rejects.toThrow()
    await expect(ledger.updateExpense(employee, expense.id, { amount: 999 })).rejects.toThrow()
    const refreshedInvoice = (await ledger.listInvoices(employee)).find((item) => item.id === invoice.id)
    expect(refreshedInvoice?.status).toBe('已报销')
    expect(refreshedInvoice?.reimbursementId).toBe(r.id)

    // 统计接口校验
    const stats = await ledger.reimbursementStats(finance, '2026-12')
    expect(stats.paidAmount).toBeGreaterThanOrEqual(321.5)
  })

  it('驳回释放费用后不可旧单抢占，员工/人事数据隔离与 admin 业务只读生效', async () => {
    const company = await prisma.company.create({ data: { name: `隔离测试公司-${randomUUID()}`, inviteCode: randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase() } })
    companyIds.push(company.id)
    const emp1 = await makeActor(company.id, 'employee', '员工一')
    const emp2 = await makeActor(company.id, 'employee', '员工二')
    const hr = await makeActor(company.id, 'hr', '人事一')
    const finance = await makeActor(company.id, 'finance', '财务二')
    const admin = await makeActor(company.id, 'admin', '管理员一')

    const { invoice } = await ledger.createInvoice(emp1, inv({ number: '87654321', amount: 88, taxAmount: 0 }))
    const expense = await ledger.createExpense(emp1, { date: '2026-12-29', title: '员工一专属费用', amount: 88, category: '其他', paymentMethod: '员工垫付', vendor: '商家X', invoiceId: invoice.id, notes: '' })

    // 隔离性
    expect((await ledger.listExpenses(emp2)).length).toBe(0)
    expect((await ledger.listExpenses(hr)).length).toBe(0)
    expect((await ledger.listInvoices(emp2)).length).toBe(0)
    expect((await ledger.listExpenses(finance)).some((e) => e.id === expense.id)).toBe(true)
    await expect(ledger.updateExpense(emp2, expense.id, { title: '越权修改' })).rejects.toThrow()

    // admin 只读不能写业务数据
    await expect(ledger.createInvoice(admin, inv({ number: '12345678', amount: 10, taxAmount: 0 }))).rejects.toThrow()
    expect((await ledger.listExpenses(admin)).length).toBe(1) // admin 可查看台账用于监督

    // 驳回 → 释放 → 新单占用 → 旧单重新整理被拒绝
    const r1 = await ledger.createReimbursement(emp1, { title: '第一次报销', expenseIds: [expense.id], note: '' })
    await ledger.advanceReimbursement(emp1, r1.id)
    const rejected = await ledger.rejectReimbursement(finance, r1.id, '缺少明细')
    expect(rejected.status).toBe('已驳回')
    expect(rejected.expenseIds).toContain(expense.id)
    expect(rejected.totalAmount).toBe(88)
    expect((await ledger.listExpenses(emp1))[0].reimbursementId).toBeUndefined()
    expect((await ledger.listInvoices(emp1))[0].status).toBe('未报销')

    const r2 = await ledger.createReimbursement(emp1, { title: '新报销单', expenseIds: [expense.id], note: '' })
    expect(r2.expenseIds).toEqual([expense.id])
    await expect(ledger.advanceReimbursement(emp1, r1.id)).rejects.toThrow()

    // 删除待提交新单释放费用，旧单即可重新整理
    await ledger.deleteReimbursement(emp1, r2.id)
    expect((await ledger.listReimbursements(emp1)).some((item) => item.id === r2.id)).toBe(false)
    const revived = await ledger.advanceReimbursement(emp1, r1.id)
    expect(revived.status).toBe('待提交')

    // 跨员工伪造 applicant 无效：报销人快照始终为当前登录人
    const emp2Exp = await ledger.createExpense(emp2, { date: '2026-12-29', title: '员工二费用', amount: 50, category: '其他', paymentMethod: '现金', vendor: '', notes: '' })
    await expect(ledger.createReimbursement(emp1, { title: '盗用他人费用', expenseIds: [emp2Exp.id], note: '' })).rejects.toThrow()
  })
})
