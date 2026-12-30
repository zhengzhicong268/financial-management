import { Prisma } from '@prisma/client'
import type { PrismaService } from '../../prisma/prisma.service'
import { toJsonValue } from '../../common/json'
import { centsToYuan, dateOnlyString } from '../ledger/ledger.rules'
import { dateToUtcMidnight, yuanToCents } from '../ledger/ledger.schemas'

type Db = PrismaService | Prisma.TransactionClient

export interface RepairCaseLike {
  id: string
  companyId: string
  type: string
  targetEntityId: string
  reason: string
  proposedChanges: Prisma.JsonValue
  status: string
}

export interface PlanDraft {
  action: string
  summary: string
  beforeSnapshot: Record<string, unknown>
  afterPreview: Record<string, unknown>
  blockers: string[]
  apply: (tx: Prisma.TransactionClient, ctx: { actorUserId: string; actorName: string; now: Date; requestId?: string }) => Promise<void>
}

const activeReimbFilter: Prisma.ReimbursementItemWhereInput = { releasedAt: null, reimbursement: { status: { notIn: ['CANCELLED', 'REJECTED'] } } }

async function writeDomainAudit(tx: Prisma.TransactionClient, params: {
  companyId: string
  actorUserId: string
  action: string
  entityType: string
  entityId: string
  before: Record<string, unknown>
  after: Record<string, unknown>
  requestId?: string
}) {
  await tx.auditLog.create({
    data: {
      companyId: params.companyId,
      actorUserId: params.actorUserId,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      beforeJson: toJsonValue(params.before),
      afterJson: toJsonValue(params.after),
      requestId: params.requestId || null,
    },
  })
}

function changesObject(raw: Prisma.JsonValue): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
}

async function lockTargetRow(tx: Prisma.TransactionClient, table: 'invoices' | 'expenses' | 'reimbursements', id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return
  await tx.$queryRawUnsafe(`SELECT "id" FROM "${table}" WHERE "id" = $1::uuid FOR UPDATE`, id)
}

/** 纯事务内执行入口：先在事务内锁目标行并校验当前前置条件，再原子写入变更与前后快照。 */
export async function runRepairPlanInTx(
  tx: Prisma.TransactionClient,
  auth: { userId: string; name: string; companyId: string },
  repair: RepairCaseLike,
  requestId?: string,
): Promise<{ summary: string; beforeSnapshot: Record<string, unknown>; afterSnapshot: Record<string, unknown> }> {
  const table = repair.type === 'DUPLICATE_INVOICE' ? 'invoices' : repair.type === 'PAYMENT_REGISTRATION_ERROR' ? 'reimbursements' : 'expenses'
  await lockTargetRow(tx, table, repair.targetEntityId)
  const plan = await buildPlan(tx, repair)
  if (plan.blockers.length) {
    throw new RepairPreconditionError(plan.blockers.join('；'))
  }
  const now = new Date()
  await plan.apply(tx, { actorUserId: auth.userId, actorName: auth.name, now, requestId })
  const afterSnapshot = { summary: plan.summary, action: plan.action, ...plan.afterPreview, executedAt: now.toISOString() }
  return { summary: plan.summary, beforeSnapshot: plan.beforeSnapshot, afterSnapshot }
}

export class RepairPreconditionError extends Error {
  constructor(message: string) { super(message); this.name = 'RepairPreconditionError' }
}

export async function buildPlan(db: Db, repair: RepairCaseLike): Promise<PlanDraft> {
  const input = changesObject(repair.proposedChanges)
  const id = repair.targetEntityId

  if (repair.type === 'DUPLICATE_INVOICE') {
    const softDeleteExpenses = input.softDeleteLinkedExpenses !== false // 默认连同重复发票的关联费用一起软删
    const invoice = await db.invoice.findFirst({
      where: { id, companyId: repair.companyId },
      select: { id: true, invoiceNumber: true, sellerName: true, amountCents: true, invoiceDate: true, deletedAt: true, createdAt: true },
    })
    const blockers: string[] = []
    if (!invoice || invoice.deletedAt) blockers.push('目标发票不存在或已被删除')
    const expenses = invoice && !invoice.deletedAt
      ? await db.expense.findMany({
          where: { invoiceId: id, companyId: repair.companyId, deletedAt: null },
          select: { id: true, title: true, amountCents: true, items: { where: activeReimbFilter, select: { reimbursementId: true, reimbursement: { select: { code: true } } } } },
        })
      : []
    if (softDeleteExpenses) {
      const occupied = expenses.filter((e) => e.items.length > 0)
      for (const e of occupied) {
        blockers.push(`关联费用「${e.title}」仍在报销单 ${e.items[0]?.reimbursement.code || ''} 中，请先驳回/作废该报销单释放费用`)
      }
    }
    const expenseIdsToDelete = softDeleteExpenses ? expenses.map((e) => e.id) : []
    const beforeSnapshot = invoice ? {
      entity: 'Invoice', id: invoice.id, invoiceNumber: invoice.invoiceNumber, sellerName: invoice.sellerName,
      amount: centsToYuan(invoice.amountCents), date: dateOnlyString(invoice.invoiceDate), deletedAt: null,
      linkedActiveExpenseIds: expenses.map((e) => e.id), linkedActiveExpensesTotal: centsToYuan(expenses.reduce((s, e) => s + e.amountCents, 0n)),
    } : { entity: 'Invoice', id, deletedAt: 'unknown' }
    return {
      action: softDeleteExpenses ? 'soft_delete_invoice_and_linked_expenses' : 'soft_delete_invoice_keep_expenses',
      summary: invoice ? `软删除重复发票 ${invoice.invoiceNumber}（${invoice.sellerName}）${softDeleteExpenses ? `，并同步软删除 ${expenseIdsToDelete.length} 笔未入有效报销单的关联费用` : '（保留关联费用）'}` : '目标发票不可用',
      beforeSnapshot,
      afterPreview: { invoiceDeleted: true, softDeletedExpenseIds: expenseIdsToDelete },
      blockers,
      apply: async (tx, ctx) => {
        if (expenseIdsToDelete.length) {
          await tx.expense.updateMany({ where: { id: { in: expenseIdsToDelete }, companyId: repair.companyId, deletedAt: null }, data: { deletedAt: ctx.now, version: { increment: 1 } } })
        }
        await tx.invoice.update({ where: { id: repair.targetEntityId }, data: { deletedAt: ctx.now, version: { increment: 1 } } })
        await writeDomainAudit(tx, {
          companyId: repair.companyId, actorUserId: ctx.actorUserId, action: 'invoice.repair_soft_delete', entityType: 'Invoice', entityId: repair.targetEntityId,
          before: beforeSnapshot, after: { deletedAt: ctx.now.toISOString(), softDeletedExpenseIds: expenseIdsToDelete, repairCaseId: repair.id, reason: repair.reason }, requestId: ctx.requestId,
        })
      },
    }
  }

  if (repair.type === 'DUPLICATE_EXPENSE') {
    const expense = await db.expense.findFirst({
      where: { id, companyId: repair.companyId },
      select: { id: true, title: true, amountCents: true, expenseDate: true, ownerUserId: true, deletedAt: true, items: { where: activeReimbFilter, select: { reimbursementId: true, reimbursement: { select: { code: true } } } } },
    })
    const blockers: string[] = []
    if (!expense || expense.deletedAt) blockers.push('目标费用不存在或已被删除')
    if (expense && !expense.deletedAt && expense.items.length > 0) blockers.push(`该费用已加入有效报销单 ${expense.items[0]?.reimbursement.code || ''}，请先释放费用再清理重复项`)
    const beforeSnapshot = expense ? { entity: 'Expense', id: expense.id, title: expense.title, amount: centsToYuan(expense.amountCents), date: dateOnlyString(expense.expenseDate), ownerUserId: expense.ownerUserId, deletedAt: null } : { entity: 'Expense', id }
    return {
      action: 'soft_delete_duplicate_expense',
      summary: expense ? `软删除重复费用「${expense.title}」（金额 ¥${centsToYuan(expense.amountCents)}），保留原发票不动` : '目标费用不可用',
      beforeSnapshot,
      afterPreview: { expenseDeleted: true, invoiceUnchanged: true },
      blockers,
      apply: async (tx, ctx) => {
        await tx.expense.update({ where: { id: repair.targetEntityId }, data: { deletedAt: ctx.now, version: { increment: 1 } } })
        await writeDomainAudit(tx, {
          companyId: repair.companyId, actorUserId: ctx.actorUserId, action: 'expense.repair_soft_delete', entityType: 'Expense', entityId: repair.targetEntityId,
          before: beforeSnapshot, after: { deletedAt: ctx.now.toISOString(), repairCaseId: repair.id, reason: repair.reason }, requestId: ctx.requestId,
        })
      },
    }
  }

  if (repair.type === 'EXPENSE_OWNERSHIP') {
    const newOwnerUserId = String(input.newOwnerUserId || input.ownerUserId || '').trim()
    const expense = await db.expense.findFirst({
      where: { id, companyId: repair.companyId },
      select: { id: true, title: true, amountCents: true, ownerUserId: true, deletedAt: true, items: { where: activeReimbFilter, select: { reimbursementId: true, reimbursement: { select: { code: true } } } } },
    })
    const blockers: string[] = []
    if (!expense || expense.deletedAt) blockers.push('目标费用不存在或已被删除')
    if (!newOwnerUserId) blockers.push('proposedChanges 必须提供 newOwnerUserId（新的费用归属人用户 ID）')
    if (expense && !expense.deletedAt && expense.items.length > 0) blockers.push(`该费用已关联报销单 ${expense.items[0]?.reimbursement.code || ''}，请先释放费用后再调整归属人`)
    const newOwnerMembership = newOwnerUserId
      ? await db.membership.findFirst({ where: { companyId: repair.companyId, userId: newOwnerUserId, status: 'ACTIVE', role: { not: 'ADMIN' }, user: { status: 'ACTIVE' } }, select: { role: true, departmentId: true, department: { select: { name: true } }, user: { select: { displayName: true } } } })
      : null
    if (newOwnerUserId && !newOwnerMembership) blockers.push('新归属人不是本公司启用成员，或属于平台 admin（admin 不能拥有业务费用）')
    if (expense && expense.ownerUserId === newOwnerUserId) blockers.push('新归属人与当前归属人相同，无需修正')
    const owners = await db.user.findMany({ where: { id: { in: [expense?.ownerUserId, newOwnerUserId].filter((v): v is string => Boolean(v)) } }, select: { id: true, displayName: true } })
    const ownerName = (uid: string | undefined) => owners.find((u) => u.id === uid)?.displayName || uid || ''
    const beforeSnapshot = expense ? { entity: 'Expense', id: expense.id, title: expense.title, ownerUserId: expense.ownerUserId, ownerName: ownerName(expense.ownerUserId), amount: centsToYuan(expense.amountCents) } : { entity: 'Expense', id }
    return {
      action: 'change_expense_owner',
      summary: expense ? `费用「${expense.title}」归属人由 ${ownerName(expense.ownerUserId)} 调整为 ${newOwnerMembership?.user.displayName || ownerName(newOwnerUserId)}` : '目标费用不可用',
      beforeSnapshot,
      afterPreview: { ownerUserId: newOwnerUserId, ownerName: newOwnerMembership?.user.displayName || ownerName(newOwnerUserId) },
      blockers,
      apply: async (tx, ctx) => {
        await tx.expense.update({ where: { id: repair.targetEntityId }, data: { ownerUserId: newOwnerUserId, departmentId: newOwnerMembership?.departmentId ?? null, departmentName: newOwnerMembership?.department?.name ?? '', version: { increment: 1 } } })
        await writeDomainAudit(tx, {
          companyId: repair.companyId, actorUserId: ctx.actorUserId, action: 'expense.repair_owner', entityType: 'Expense', entityId: repair.targetEntityId,
          before: beforeSnapshot, after: { ownerUserId: newOwnerUserId, repairCaseId: repair.id, reason: repair.reason }, requestId: ctx.requestId,
        })
      },
    }
  }

  if (repair.type === 'PAYMENT_REGISTRATION_ERROR') {
    const reason = String(input.reason || repair.reason || '数据修正工单撤销打款登记').slice(0, 300)
    const reimbursement = await db.reimbursement.findFirst({
      where: { id, companyId: repair.companyId },
      select: { id: true, code: true, title: true, status: true, totalAmountCents: true, version: true, paymentRegistrations: { where: { voidedAt: null }, select: { id: true, amountCents: true, transactionReference: true, paymentDate: true } } },
    })
    const blockers: string[] = []
    if (!reimbursement) blockers.push('目标报销单不存在')
    if (reimbursement && reimbursement.status !== 'REIMBURSED') blockers.push(`只有「已报销」状态的报销单可撤销打款登记（当前状态：${reimbursement.status}）`)
    if (reimbursement && reimbursement.paymentRegistrations.length === 0) blockers.push('该报销单没有未作废的打款登记可撤销')
    const specificPaymentId = input.paymentRegistrationId ? String(input.paymentRegistrationId) : ''
    if (specificPaymentId && reimbursement && !reimbursement.paymentRegistrations.some((p) => p.id === specificPaymentId)) {
      blockers.push('指定的 paymentRegistrationId 不属于该报销单的未作废打款记录')
    }
    const targetPayments = specificPaymentId ? reimbursement?.paymentRegistrations.filter((p) => p.id === specificPaymentId) || [] : reimbursement?.paymentRegistrations || []
    const beforeSnapshot = reimbursement ? {
      entity: 'Reimbursement', id: reimbursement.id, code: reimbursement.code, title: reimbursement.title,
      status: reimbursement.status, totalAmount: centsToYuan(reimbursement.totalAmountCents),
      activePayments: targetPayments.map((p) => ({ id: p.id, amount: centsToYuan(p.amountCents), ref: p.transactionReference, date: dateOnlyString(p.paymentDate) })),
    } : { entity: 'Reimbursement', id }
    return {
      action: 'void_payment_and_revert_to_pending_payment',
      summary: reimbursement ? `作废报销单 ${reimbursement.code} 的线下打款登记并回退为「待打款」，关联发票状态自动回落为「报销中」` : '目标报销单不可用',
      beforeSnapshot,
      afterPreview: { status: 'PENDING_PAYMENT', frontStatus: '待打款', voidedPaymentIds: targetPayments.map((p) => p.id), derivedInvoiceStatus: '报销中' },
      blockers,
      apply: async (tx, ctx) => {
        await tx.paymentRegistration.updateMany({
          where: { id: { in: targetPayments.map((p) => p.id) }, voidedAt: null },
          data: { voidedAt: ctx.now, voidedById: ctx.actorUserId, voidReason: `修正工单：${reason}` },
        })
        await tx.reimbursement.update({
          where: { id: repair.targetEntityId },
          data: { status: 'PENDING_PAYMENT', paymentRegisteredAt: null, version: { increment: 1 } },
        })
        await tx.cashFlowEntry.updateMany({
          where: { companyId: repair.companyId, sourceType: 'REIMBURSEMENT', sourceId: repair.targetEntityId },
          data: { deletedAt: ctx.now },
        })
        await tx.reimbursementStatusHistory.create({
          data: { reimbursementId: repair.targetEntityId, fromStatus: 'REIMBURSED', toStatus: 'PENDING_PAYMENT', actorUserId: ctx.actorUserId, note: `数据修正工单撤销打款登记：${reason}（工单 ${repair.id}）`, requestId: ctx.requestId || null },
        })
        await writeDomainAudit(tx, {
          companyId: repair.companyId, actorUserId: ctx.actorUserId, action: 'reimbursement.payment_void_repair', entityType: 'Reimbursement', entityId: repair.targetEntityId,
          before: beforeSnapshot, after: { status: 'PENDING_PAYMENT', voidedPaymentIds: targetPayments.map((p) => p.id), repairCaseId: repair.id }, requestId: ctx.requestId,
        })
      },
    }
  }

  if (repair.type === 'OTHER_LEDGER_ERROR') {
    // 支持 { fields: {...} } 或直接平铺字段
    const nested = input.fields && typeof input.fields === 'object' && !Array.isArray(input.fields) ? (input.fields as Record<string, unknown>) : input
    const allowedKeys = ['title', 'amount', 'date', 'category', 'vendor', 'paymentMethod', 'notes', 'invoiceId']
    const requestedKeys = Object.keys(nested).filter((k) => allowedKeys.includes(k) && nested[k] !== undefined)
    const expense = await db.expense.findFirst({
      where: { id, companyId: repair.companyId },
      select: { id: true, title: true, category: true, vendor: true, paymentMethod: true, notes: true, amountCents: true, expenseDate: true, invoiceId: true, deletedAt: true, items: { where: activeReimbFilter, select: { reimbursementId: true } } },
    })
    const blockers: string[] = []
    if (!expense || expense.deletedAt) blockers.push('目标费用不存在或已被删除（OTHER_LEDGER_ERROR 当前用于修正费用字段）')
    if (expense && !expense.deletedAt && expense.items.length > 0) blockers.push('该费用已加入报销单，请先释放后再修正金额或字段（与普通费用编辑规则一致）')
    if (!requestedKeys.length) blockers.push('proposedChanges 未提供任何可修正字段（支持 title/amount/date/category/vendor/paymentMethod/notes/invoiceId）')

    const data: Prisma.ExpenseUpdateInput = {}
    const beforeFields: Record<string, unknown> = {}
    const afterFields: Record<string, unknown> = {}
    const pushField = (key: string, beforeVal: unknown, afterVal: unknown) => { beforeFields[key] = beforeVal; afterFields[key] = afterVal }

    if (expense) {
      if (requestedKeys.includes('title')) {
        const val = String(nested.title ?? '').trim()
        if (!val || val.length > 200) blockers.push('费用用途 title 需为 1～200 字')
        else { data.title = val; pushField('title', expense.title, val) }
      }
      if (requestedKeys.includes('amount')) {
        const val = Number(nested.amount)
        if (!Number.isFinite(val) || val <= 0 || val > 1_000_000_000) blockers.push('修正金额 amount 必须为大于 0 的有效数字')
        else { const cents = yuanToCents(val); data.amountCents = cents; pushField('amount', centsToYuan(expense.amountCents), centsToYuan(cents)) }
      }
      if (requestedKeys.includes('date')) {
        const val = String(nested.date || '').trim()
        if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) blockers.push('修正日期 date 格式须为 YYYY-MM-DD')
        else { data.expenseDate = dateToUtcMidnight(val); pushField('date', dateOnlyString(expense.expenseDate), val) }
      }
      if (requestedKeys.includes('category')) {
        const val = String(nested.category || '').trim()
        if (!val || val.length > 50) blockers.push('费用类别 category 不能为空且不超过 50 字')
        else { data.category = val; pushField('category', expense.category, val) }
      }
      if (requestedKeys.includes('paymentMethod')) {
        const val = String(nested.paymentMethod || '').trim()
        if (!val || val.length > 50) blockers.push('支付方式 paymentMethod 不能为空')
        else { data.paymentMethod = val; pushField('paymentMethod', expense.paymentMethod, val) }
      }
      if (requestedKeys.includes('vendor')) {
        const val = String(nested.vendor ?? '').trim()
        if (val.length > 200) blockers.push('商家/收款方 vendor 不能超过 200 字')
        else { data.vendor = val; pushField('vendor', expense.vendor, val) }
      }
      if (requestedKeys.includes('notes')) {
        const val = String(nested.notes ?? '').trim()
        if (val.length > 500) blockers.push('备注 notes 不能超过 500 字')
        else { data.notes = val; pushField('notes', expense.notes, val) }
      }
      if (requestedKeys.includes('invoiceId')) {
        const rawInv = nested.invoiceId
        const invId = rawInv === null || rawInv === '' ? null : String(rawInv)
        if (invId) {
          const inv = await db.invoice.findFirst({ where: { id: invId, companyId: repair.companyId, deletedAt: null }, select: { id: true } })
          if (!inv) blockers.push('指定关联的发票 invoiceId 不存在或已删除')
        }
        data.invoice = invId ? { connect: { id: invId } } : { disconnect: true }
        pushField('invoiceId', expense.invoiceId, invId)
      }
    }
    data.version = { increment: 1 }

    return {
      action: 'update_expense_fields',
      summary: expense ? `修正费用「${expense.title}」的字段：${Object.keys(afterFields).map((k) => `${k}`).join('、')}` : '目标费用不可用',
      beforeSnapshot: { entity: 'Expense', id, title: expense?.title, ...beforeFields },
      afterPreview: { fields: afterFields, versionIncrement: true },
      blockers,
      apply: async (tx, ctx) => {
        await tx.expense.update({ where: { id: repair.targetEntityId }, data })
        await writeDomainAudit(tx, {
          companyId: repair.companyId, actorUserId: ctx.actorUserId, action: 'expense.repair_fields', entityType: 'Expense', entityId: repair.targetEntityId,
          before: { title: beforeFields.title ?? expense?.title, ...beforeFields }, after: { fields: afterFields, repairCaseId: repair.id, reason: repair.reason }, requestId: ctx.requestId,
        })
      },
    }
  }

  return { action: 'unsupported', summary: '暂不支持的工单类型', beforeSnapshot: {}, afterPreview: {}, blockers: [`不支持的工单类型：${repair.type}`], apply: async () => {} }
}
