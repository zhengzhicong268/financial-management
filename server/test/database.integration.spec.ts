import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()
const createdUserIds: string[] = []
const createdCompanyIds: string[] = []

afterEach(async () => {
  for (const companyId of createdCompanyIds) {
    await prisma.paymentRegistration.deleteMany({ where: { reimbursement: { companyId } } })
    await prisma.reimbursementStatusHistory.deleteMany({ where: { reimbursement: { companyId } } })
    await prisma.reimbursementItem.deleteMany({ where: { reimbursement: { companyId } } })
    await prisma.reimbursement.deleteMany({ where: { companyId } })
    await prisma.expense.deleteMany({ where: { companyId } })
    await prisma.invoice.deleteMany({ where: { companyId } })
    await prisma.auditLog.deleteMany({ where: { companyId } })
    await prisma.dataRepairCase.deleteMany({ where: { companyId } })
    await prisma.membership.deleteMany({ where: { companyId } })
  }
  for (const userId of createdUserIds) {
    await prisma.user.deleteMany({ where: { id: userId } })
  }
  for (const companyId of createdCompanyIds) {
    await prisma.company.deleteMany({ where: { id: companyId } })
  }
  createdCompanyIds.length = 0
  createdUserIds.length = 0
})

describe.runIf(process.env.RUN_DB_TESTS === '1')('PostgreSQL 迁移与约束集成测试', () => {
  it('迁移后的正数约束生效，合法发票可保存', async () => {
    const company = await prisma.company.create({ data: { name: `集成测试公司-${randomUUID()}`, inviteCode: randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase() } })
    const user = await prisma.user.create({ data: { usernameNormalized: `db-test-${randomUUID()}`, passwordHash: 'integration-only', displayName: '数据库测试' } })
    createdCompanyIds.push(company.id)
    createdUserIds.push(user.id)
    await prisma.membership.create({ data: { companyId: company.id, userId: user.id, role: 'FINANCE' } })

    const base = {
      companyId: company.id, invoiceNumber: '26110000000000889900', invoiceDate: new Date('2026-12-29'),
      invoiceType: '电子发票（普通发票）', buyerName: company.name, buyerTaxId: '91310115MA1K4X8W6P',
      sellerName: '测试销售方', sellerTaxId: '91310115TEST9W6P', source: 'MANUAL' as const, createdById: user.id,
    }
    await expect(prisma.invoice.create({ data: { ...base, amountCents: -100n } })).rejects.toThrow()
    const saved = await prisma.invoice.create({ data: { ...base, amountCents: 12345n } })
    expect(saved.amountCents).toBe(12345n)
  })

  it('同一时间只允许一个有效打款登记，作废后可重新登记', async () => {
    const company = await prisma.company.create({ data: { name: `打款约束公司-${randomUUID()}`, inviteCode: randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase() } })
    const user = await prisma.user.create({ data: { usernameNormalized: `pay-test-${randomUUID()}`, passwordHash: 'integration-only', displayName: '财务测试' } })
    createdCompanyIds.push(company.id)
    createdUserIds.push(user.id)
    const reimbursement = await prisma.reimbursement.create({
      data: { companyId: company.id, code: `BX-TEST-${randomUUID()}`, title: '打款约束测试', applicantUserId: user.id, claimantNameSnapshot: user.displayName, status: 'PENDING_PAYMENT', totalAmountCents: 10000n },
    })
    const first = await prisma.paymentRegistration.create({ data: { reimbursementId: reimbursement.id, amountCents: 10000n, paymentDate: new Date('2026-12-29'), paymentMethod: 'BANK_TRANSFER', confirmedById: user.id, idempotencyKey: `idem-${randomUUID()}` } })
    await expect(prisma.paymentRegistration.create({ data: { reimbursementId: reimbursement.id, amountCents: 10000n, paymentDate: new Date('2026-12-29'), paymentMethod: 'BANK_TRANSFER', confirmedById: user.id, idempotencyKey: `idem-${randomUUID()}` } })).rejects.toThrow()
    await prisma.paymentRegistration.update({ where: { id: first.id }, data: { voidedAt: new Date(), voidedById: user.id, voidReason: '测试作废' } })
    const replacement = await prisma.paymentRegistration.create({ data: { reimbursementId: reimbursement.id, amountCents: 10000n, paymentDate: new Date('2026-12-29'), paymentMethod: 'BANK_TRANSFER', confirmedById: user.id, idempotencyKey: `idem-${randomUUID()}` } })
    expect(replacement.id).not.toBe(first.id)
  })
})
