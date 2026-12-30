/**
 * 本地开发环境种子脚本（幂等）：
 * - 确保「小叮/现有公司」与 5 个角色测试账号存在（密码默认 Mingxi123456，至少 6 位且含大小写字母）
 * - 仅在该公司当前没有任何费用时写入少量演示票据/报销（覆盖待报销、未报销、待打款、已报销），不会重复添加
 * 运行：npm run seed:dev
 */
import { PrismaClient } from '@prisma/client'
import argon2 from 'argon2'
import { randomUUID } from 'node:crypto'

const prisma = new PrismaClient()
const password = process.env.SEED_DEFAULT_PASSWORD || 'Mingxi123456'
if (password.length < 6 || password.length > 128 || !/[a-z]/.test(password) || !/[A-Z]/.test(password)) {
  console.error('SEED_DEFAULT_PASSWORD 至少需要 6 位且同时包含大小写字母')
  process.exit(1)
}

const companyName = process.env.SEED_COMPANY_NAME || '明晰科技有限公司'
const taxId = process.env.SEED_COMPANY_TAX_ID || '91310115MA1K4X8W6P'

const accounts = [
  { username: 'admin', name: '开发管理员', role: 'ADMIN' },
  { username: 'boss', name: '陈明远', role: 'BOSS' },
  { username: 'finance', name: '周予安', role: 'FINANCE' },
  { username: 'hruser', name: '顾清岚', role: 'HR' },
  { username: 'employee', name: '林知夏', role: 'EMPLOYEE' },
]

function atUtc(dateStr) {
  return new Date(`${dateStr}T00:00:00.000Z`)
}
function atTime(dateStr, time = '10:00:00') {
  return new Date(`${dateStr}T${time}+08:00`)
}

async function main() {
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id })
  const company = await prisma.$transaction(async (tx) => {
    // 复用已有公司（优先 admin 所属的第一个启用公司），绝不因用户修改了公司名而新建第二家公司。
    let c = null
    if (process.env.SEED_COMPANY_ID) {
      c = await tx.company.findUnique({ where: { id: process.env.SEED_COMPANY_ID } })
    }
    if (!c) {
      const adminUser = await tx.user.findUnique({
        where: { usernameNormalized: 'admin' },
        include: { memberships: { where: { status: 'ACTIVE', company: { status: 'active' } }, include: { company: true }, orderBy: { joinedAt: 'asc' } } },
      })
      c = adminUser?.memberships[0]?.company || (await tx.company.findFirst({ orderBy: { createdAt: 'asc' } })) || null
    }
    if (!c) {
      c = await tx.company.create({
        data: { name: companyName, taxId, monthlyBudgetCents: 5000000n, reminderEnabled: true, inviteCode: randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase() },
      })
      console.log(`已在空库创建公司：${companyName}`)
    } else {
      console.log(`复用现有公司：${c.name}（保留你已修改的企业名称与税号）`)
    }

    const byUsername = {}
    for (const item of accounts) {
      const normalized = item.username.toLowerCase()
      let user = await tx.user.findUnique({ where: { usernameNormalized: normalized } })
      if (!user) {
        user = await tx.user.create({ data: { usernameNormalized: normalized, displayName: item.name, passwordHash } })
      }
      let membership = await tx.membership.findUnique({ where: { companyId_userId: { companyId: c.id, userId: user.id } } })
      if (!membership) {
        membership = await tx.membership.create({ data: { companyId: c.id, userId: user.id, role: item.role } })
      }
      byUsername[item.username] = { user, membership }
    }

    const expenseCount = await tx.expense.count({ where: { companyId: c.id } })
    if (expenseCount === 0 && process.env.SEED_SAMPLE_DATA !== '0') {
      const buyer = { buyerName: c.name, buyerTaxId: c.taxId || taxId }
      const mkInvoice = (invoiceNumber, date, sellerName, sellerTaxId, amountCents, taxAmountCents, category, notes, createdById) => ({
        companyId: c.id, invoiceNumber, invoiceDate: atUtc(date), invoiceType: '电子发票（普通发票）', ...buyer,
        sellerName, sellerTaxId, amountCents: BigInt(amountCents), taxAmountCents: BigInt(taxAmountCents), category, notes,
        source: 'MANUAL', fileName: '', createdById,
      })

      // 1. 员工未报销发票 + 关联费用（计入“未报销”）
      const inv1 = await tx.invoice.create({
        data: mkInvoice('26110000000000991101', '2026-12-26', '上海晨光办公用品有限公司', '91310115MA7F2P8N4K', 68050, 7827, '办公用品', '12月办公用品补货', byUsername.employee.user.id),
      })
      await tx.expense.create({
        data: {
          companyId: c.id, ownerUserId: byUsername.employee.user.id, createdById: byUsername.employee.user.id,
          expenseDate: atUtc('2026-12-26'), title: '12月办公用品补货', category: '办公用品', paymentMethod: '员工垫付',
          amountCents: 68050n, vendor: '上海晨光办公用品有限公司', invoiceId: inv1.id,
        },
      })

      // 2. 员工审批中报销单（计入“待报销”，其中待打款为 0）
      const inv2 = await tx.invoice.create({
        data: mkInvoice('26110000000000992202', '2026-12-27', '上海锦江酒店管理有限公司', '91310112MA1G8D3C5L', 186000, 10528, '差旅交通', '客户拜访住宿', byUsername.employee.user.id),
      })
      const exp2 = await tx.expense.create({
        data: {
          companyId: c.id, ownerUserId: byUsername.employee.user.id, createdById: byUsername.employee.user.id,
          expenseDate: atUtc('2026-12-27'), title: '客户拜访住宿', category: '差旅交通', paymentMethod: '员工垫付',
          amountCents: 186000n, vendor: '上海锦江酒店管理有限公司', invoiceId: inv2.id,
        },
      })
      await tx.reimbursement.create({
        data: {
          companyId: c.id, code: 'BX-SEED-001', title: '12月客户拜访差旅报销', applicantUserId: byUsername.employee.user.id,
          claimantNameSnapshot: byUsername.employee.user.displayName, status: 'PENDING_APPROVAL', totalAmountCents: 186000n,
          submittedAt: atTime('2026-12-27'), items: { create: [{ expenseId: exp2.id, amountCentsSnapshot: 186000n }] },
          history: {
            create: [
              { toStatus: 'DRAFT', actorUserId: byUsername.employee.user.id, note: '创建报销单', createdAt: atTime('2026-12-27', '09:00:00') },
              { fromStatus: 'DRAFT', toStatus: 'PENDING_APPROVAL', actorUserId: byUsername.employee.user.id, note: '提交审批', createdAt: atTime('2026-12-27', '09:05:00') },
            ],
          },
        },
      })

      // 3. 员工另一笔未关联报销的费用（计入“未报销”）
      await tx.expense.create({
        data: {
          companyId: c.id, ownerUserId: byUsername.employee.user.id, createdById: byUsername.employee.user.id,
          expenseDate: atUtc('2026-12-28'), title: '客户现场往返打车', category: '差旅交通', paymentMethod: '员工垫付',
          amountCents: 12640n, vendor: '上海出租汽车服务', notes: '打车小票待补',
        },
      })

      // 4. BOSS 的待打款报销单（计入“待报销”和“其中：待打款”）
      const exp4 = await tx.expense.create({
        data: {
          companyId: c.id, ownerUserId: byUsername.boss.user.id, createdById: byUsername.boss.user.id,
          expenseDate: atUtc('2026-12-25'), title: '行业峰会参会费', category: '市场推广', paymentMethod: '员工垫付',
          amountCents: 320000n, vendor: '上海会展服务有限公司',
        },
      })
      await tx.reimbursement.create({
        data: {
          companyId: c.id, code: 'BX-SEED-002', title: '12月行业峰会参会费报销', applicantUserId: byUsername.boss.user.id,
          claimantNameSnapshot: byUsername.boss.user.displayName, status: 'PENDING_PAYMENT', totalAmountCents: 320000n,
          submittedAt: atTime('2026-12-25'), approvedAt: atTime('2026-12-26'),
          items: { create: [{ expenseId: exp4.id, amountCentsSnapshot: 320000n }] },
          history: {
            create: [
              { toStatus: 'DRAFT', actorUserId: byUsername.boss.user.id, note: '创建报销单', createdAt: atTime('2026-12-25', '11:00:00') },
              { fromStatus: 'DRAFT', toStatus: 'PENDING_APPROVAL', actorUserId: byUsername.boss.user.id, note: '提交审批', createdAt: atTime('2026-12-25', '11:02:00') },
              { fromStatus: 'PENDING_APPROVAL', toStatus: 'PENDING_PAYMENT', actorUserId: byUsername.finance.user.id, note: '审批通过，等待线下付款', createdAt: atTime('2026-12-26', '10:00:00') },
            ],
          },
        },
      })

      // 5. 员工已完成线下打款登记的历史报销（计入“已报销”）
      const inv5 = await tx.invoice.create({
        data: mkInvoice('26110000000000994404', '2026-12-19', '中国铁路客运服务有限公司', '91310000TEST9RAIL1', 55300, 4569, '差旅交通', '高铁往返车票', byUsername.employee.user.id),
      })
      const exp5 = await tx.expense.create({
        data: {
          companyId: c.id, ownerUserId: byUsername.employee.user.id, createdById: byUsername.employee.user.id,
          expenseDate: atUtc('2026-12-19'), title: '高铁往返车票', category: '差旅交通', paymentMethod: '员工垫付',
          amountCents: 55300n, vendor: '中国铁路客运服务有限公司', invoiceId: inv5.id,
        },
      })
      await tx.reimbursement.create({
        data: {
          companyId: c.id, code: 'BX-SEED-003', title: '12月中旬出差车票报销', applicantUserId: byUsername.employee.user.id,
          claimantNameSnapshot: byUsername.employee.user.displayName, status: 'REIMBURSED', totalAmountCents: 55300n,
          submittedAt: atTime('2026-12-20'), approvedAt: atTime('2026-12-21'), paymentRegisteredAt: atTime('2026-12-22'),
          items: { create: [{ expenseId: exp5.id, amountCentsSnapshot: 55300n }] },
          history: {
            create: [
              { toStatus: 'DRAFT', actorUserId: byUsername.employee.user.id, note: '创建报销单', createdAt: atTime('2026-12-20', '09:00:00') },
              { fromStatus: 'DRAFT', toStatus: 'PENDING_APPROVAL', actorUserId: byUsername.employee.user.id, note: '提交审批', createdAt: atTime('2026-12-20', '09:10:00') },
              { fromStatus: 'PENDING_APPROVAL', toStatus: 'PENDING_PAYMENT', actorUserId: byUsername.finance.user.id, note: '审批通过，等待线下付款', createdAt: atTime('2026-12-21', '10:00:00') },
              { fromStatus: 'PENDING_PAYMENT', toStatus: 'REIMBURSED', actorUserId: byUsername.finance.user.id, note: '周予安 登记线下已打款（银行转账，流水号 DEV20261222001）', createdAt: atTime('2026-12-22', '15:00:00') },
            ],
          },
          paymentRegistrations: {
            create: {
              amountCents: 55300n, paymentDate: atUtc('2026-12-22'), paymentMethod: '银行转账',
              transactionReference: 'DEV20261222001', confirmedById: byUsername.finance.user.id,
              confirmedAt: atTime('2026-12-22', '15:00:00'), idempotencyKey: `seed-${randomUUID()}`, note: '本地种子数据',
            },
          },
        },
      })
      console.log('已写入演示票据、费用与三种状态的报销单（仅在空费用台账时执行一次）。')
    }

    return c
  })

  console.log(`种子检查完成。公司：${company.name}（id=${company.id}）`)
  console.log(`本地测试账号（密码均为 ${password}）：admin / boss / finance / hruser / employee`)
}

main()
  .catch((error) => {
    console.error('种子执行失败：', error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
