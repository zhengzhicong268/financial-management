import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import { Prisma, type ReimbursementStatus } from '@prisma/client'
import { randomBytes, randomUUID } from 'node:crypto'
import { PrismaService } from '../../prisma/prisma.service'
import type { AuthContext } from '../../common/auth.types'
import { canAccessExpense, canAccessInvoice, canCreateBusinessRecords, canViewCompanyBudget } from '../../common/permissions'
import { toJsonValue } from '../../common/json'
import { serializeAttachmentMeta } from '../attachments/attachments.service'
import { assertProjectBudgetAllowed } from '../projects/projects.service'
import { enforceDepartmentBudgetAfterWrite } from '../budgets/budget-rules'
import {
  centsToYuan,
  dateOnlyString,
  deriveExpenseReimbursementId,
  deriveInvoiceStatus,
  canCancelReimbursement,
  fromDbSource,
  isApproverRole,
  checkApprovalStageRole,
  planAdvance,
  requiredApprovalSteps,
  shanghaiDate,
  toDbSource,
  toFrontStatus,
} from './ledger.rules'
import {
  dateToUtcMidnight,
  yuanToCents,
  type CreateExpenseInput,
  type CreateInvoiceInput,
  type CreateReimbursementInput,
  type RecordPaymentInput,
  type UpdateExpenseInput,
  type UpdateInvoiceInput,
  type UpdateSettingsInput,
} from './ledger.schemas'

type DbOrTx = PrismaService | Prisma.TransactionClient

const inactiveReimbursementStatuses: ReimbursementStatus[] = ['CANCELLED', 'REJECTED']

const invoiceInclude = {
  expenses: {
    where: { deletedAt: null },
    select: {
      items: {
        where: { releasedAt: null, reimbursement: { status: { notIn: inactiveReimbursementStatuses } } },
        select: { reimbursementId: true, reimbursement: { select: { status: true } } },
      },
    },
  },
  attachments: { orderBy: { sortOrder: 'asc' }, include: { attachment: true } },
} satisfies Prisma.InvoiceInclude

const expenseInclude = {
  items: {
    where: { releasedAt: null, reimbursement: { status: { notIn: inactiveReimbursementStatuses } } },
    select: { reimbursementId: true },
    take: 1,
  },
} satisfies Prisma.ExpenseInclude

const reimbursementInclude = {
  items: { orderBy: { createdAt: 'asc' }, include: { expense: { select: { id: true, invoiceId: true } } } },
  history: { orderBy: { createdAt: 'asc' } },
  paymentRegistrations: { where: { voidedAt: null }, orderBy: { confirmedAt: 'desc' }, take: 1 },
} satisfies Prisma.ReimbursementInclude

type InvoiceWithLinks = Prisma.InvoiceGetPayload<{ include: typeof invoiceInclude }>
type ExpenseWithItems = Prisma.ExpenseGetPayload<{ include: typeof expenseInclude }>
type ReimbursementFull = Prisma.ReimbursementGetPayload<{ include: typeof reimbursementInclude }>

function activeInvoiceLinks(invoice: InvoiceWithLinks) {
  return invoice.expenses.flatMap((expense) =>
    expense.items.map((item) => ({ reimbursementId: item.reimbursementId, reimbursementStatus: item.reimbursement.status })),
  )
}

function serializeInvoice(invoice: InvoiceWithLinks, creatorName = '') {
  const derived = deriveInvoiceStatus(activeInvoiceLinks(invoice))
  const linkedFiles = invoice.attachments.map((link) => serializeAttachmentMeta(link.attachment))
  return {
    id: invoice.id,
    number: invoice.invoiceNumber,
    code: invoice.invoiceCode,
    date: dateOnlyString(invoice.invoiceDate),
    type: invoice.invoiceType,
    buyerName: invoice.buyerName,
    buyerTaxId: invoice.buyerTaxId,
    sellerName: invoice.sellerName,
    sellerTaxId: invoice.sellerTaxId,
    amount: centsToYuan(invoice.amountCents),
    direction: invoice.direction || 'INBOUND',
    taxAmount: centsToYuan(invoice.taxAmountCents),
    category: invoice.category,
    status: derived.status,
    ...(derived.reimbursementId ? { reimbursementId: derived.reimbursementId } : {}),
    source: fromDbSource(invoice.source),
    fileName: linkedFiles[0]?.fileName || invoice.fileName,
    attachments: linkedFiles,
    notes: invoice.notes,
    ...(invoice.rawText ? { rawText: invoice.rawText } : {}),
    createdById: invoice.createdById,
    creatorName,
    createdAt: invoice.createdAt.toISOString(),
  }
}

function serializeExpense(expense: ExpenseWithItems, ownerName = '') {
  const reimbursementId = deriveExpenseReimbursementId(expense.items)
  return {
    id: expense.id,
    date: dateOnlyString(expense.expenseDate),
    title: expense.title,
    amount: centsToYuan(expense.amountCents),
    category: expense.category,
    paymentMethod: expense.paymentMethod,
    vendor: expense.vendor,
    ...(expense.invoiceId ? { invoiceId: expense.invoiceId } : {}),
    ...(expense.projectId ? { projectId: expense.projectId } : {}),
    ...(expense.requestId ? { requestId: expense.requestId } : {}),
    ...(expense.departmentId ? { departmentId: expense.departmentId, departmentName: expense.departmentName } : {}),
    ...(reimbursementId ? { reimbursementId } : {}),
    notes: expense.notes,
    ownerUserId: expense.ownerUserId,
    ownerName,
    createdAt: expense.createdAt.toISOString(),
  }
}

function serializeReimbursement(r: ReimbursementFull, names: Map<string, string>) {
  const history = r.history
    .map((item) => ({ status: toFrontStatus(item.toStatus), date: shanghaiDate(item.createdAt), note: item.note }))
    .filter((item): item is { status: NonNullable<ReturnType<typeof toFrontStatus>>; date: string; note: string } => Boolean(item.status))
  const activePayment = r.paymentRegistrations[0]
  const expenseIds = r.items.map((item) => item.expenseId)
  const invoiceIds = [...new Set(r.items.map((item) => item.expense.invoiceId).filter((id): id is string => Boolean(id)))]
  return {
    id: r.id,
    code: r.code,
    title: r.title,
    claimant: r.claimantNameSnapshot,
    applicantUserId: r.applicantUserId,
    submitDate: shanghaiDate(r.submittedAt || r.createdAt),
    status: toFrontStatus(r.status) || '待提交',
    expenseIds,
    invoiceIds,
    note: r.note,
    totalAmount: centsToYuan(r.totalAmountCents),
    approvalLevel: r.approvalLevel,
    approvalStepsRequired: r.approvalStepsRequired,
    level1ApproverName: r.level1ApproverName,
    history,
    ...(activePayment
      ? {
          payment: {
            paymentDate: dateOnlyString(activePayment.paymentDate),
            paymentMethod: activePayment.paymentMethod,
            transactionReference: activePayment.transactionReference || '',
            confirmedBy: names.get(activePayment.confirmedById) || '财务',
            confirmedAt: activePayment.confirmedAt.toISOString(),
          },
        }
      : {}),
    createdAt: r.createdAt.toISOString(),
  }
}

@Injectable()
export class LedgerService {
  constructor(private readonly prisma: PrismaService) {}

  private requireBusinessWriter(auth: AuthContext) {
    if (!canCreateBusinessRecords(auth)) {
      throw new ForbiddenException({ code: 'ADMIN_LEDGER_READ_ONLY', message: '生产规则下 admin 仅管理系统与账号，请用业务角色账号录入或处理账务' })
    }
  }

  private async audit(tx: DbOrTx, auth: AuthContext, action: string, entityType: string, entityId: string, before: unknown, after: unknown, requestId?: string) {
    await tx.auditLog.create({
      data: {
        companyId: auth.companyId,
        actorUserId: auth.userId,
        action,
        entityType,
        entityId,
        ...(before !== undefined ? { beforeJson: toJsonValue(before) } : {}),
        ...(after !== undefined ? { afterJson: toJsonValue(after) } : {}),
        ...(requestId ? { requestId } : {}),
      },
    })
  }

  private async namesMap(db: DbOrTx, ids: string[]) {
    const map = new Map<string, string>()
    const unique = [...new Set(ids.filter(Boolean))]
    if (!unique.length) return map
    const users = await db.user.findMany({ where: { id: { in: unique } }, select: { id: true, displayName: true } })
    for (const user of users) map.set(user.id, user.displayName)
    return map
  }

  /** 提交层硬拦截重复发票：数电票（20 位号码）只看号码，传统发票按发票代码+号码判重；用事务咨询锁防并发同时入库。 */
  private async assertNoDuplicateInvoice(db: DbOrTx, companyId: string, number: string, code: string, excludeId?: string) {
    const cleanNumber = number.replace(/\s/g, '')
    const cleanCode = code.replace(/\s/g, '')
    const keyMaterial = `${companyId}:${cleanNumber.length === 20 ? `n:${cleanNumber}` : `c:${cleanCode}|n:${cleanNumber}`}`
    await db.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtextextended(${keyMaterial}, 0))) AS advisory_lock`
    const existing = await db.invoice.findFirst({
      where: {
        companyId,
        deletedAt: null,
        ...(excludeId ? { id: { not: excludeId } } : {}),
        ...(cleanNumber.length === 20 ? { invoiceNumber: cleanNumber } : { invoiceCode: cleanCode, invoiceNumber: cleanNumber }),
      },
      select: { id: true, invoiceNumber: true, invoiceDate: true, sellerName: true, amountCents: true, createdById: true },
    })
    if (!existing) return
    const names = await this.namesMap(db, [existing.createdById])
    const creatorName = names.get(existing.createdById) || '其他同事'
    throw new ConflictException({
      code: 'DUPLICATE_INVOICE',
      message: `重复发票拦截：发票号码 ${existing.invoiceNumber} 已录入系统（开票日期 ${dateOnlyString(existing.invoiceDate)}，销售方：${existing.sellerName || '未填写'}，金额 ¥${centsToYuan(existing.amountCents)}，录入人：${creatorName}），不允许重复提交入账。`,
    })
  }

  private async serializeManyReimbursements(db: DbOrTx, items: ReimbursementFull[]) {
    const confirmerIds = items.flatMap((r) => r.paymentRegistrations.map((p) => p.confirmedById))
    const names = await this.namesMap(db, confirmerIds)
    return items.map((r) => serializeReimbursement(r, names))
  }

  private async getReimbursementOrThrow(db: DbOrTx, auth: AuthContext, id: string): Promise<ReimbursementFull> {
    const r = await db.reimbursement.findFirst({
      where: { id, companyId: auth.companyId, status: { not: 'CANCELLED' } },
      include: reimbursementInclude,
    })
    if (!r) throw new NotFoundException({ code: 'REIMBURSEMENT_NOT_FOUND', message: '报销单不存在' })
    return r
  }

  private async lockReimbursementRow(tx: Prisma.TransactionClient, companyId: string, id: string) {
    const rows = await tx.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT "id" FROM "reimbursements" WHERE "id" = ${id}::uuid AND "companyId" = ${companyId}::uuid FOR UPDATE`,
    )
    if (!rows.length) throw new NotFoundException({ code: 'REIMBURSEMENT_NOT_FOUND', message: '报销单不存在' })
  }

  private settingsResponse(auth: AuthContext, company: { name: string; taxId: string | null; monthlyBudgetCents: bigint; annualBudgetCents: bigint; reminderEnabled: boolean }) {
    return {
      companyName: company.name,
      taxId: company.taxId || '',
      ...(canViewCompanyBudget(auth) ? { monthlyBudget: centsToYuan(company.monthlyBudgetCents), annualBudget: centsToYuan(company.annualBudgetCents) } : {}),
      reimburserName: auth.name,
      reminderEnabled: company.reminderEnabled,
    }
  }

  async getSettings(auth: AuthContext) {
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: auth.companyId } })
    return this.settingsResponse(auth, company)
  }

  async updateSettings(auth: AuthContext, input: UpdateSettingsInput, requestId?: string) {
    const before = await this.getSettings(auth)
    const company = await this.prisma.company.update({
      where: { id: auth.companyId },
      data: {
        name: input.companyName,
        taxId: input.taxId ? input.taxId.toUpperCase() : null,
        ...(canViewCompanyBudget(auth) && input.monthlyBudget !== undefined ? { monthlyBudgetCents: yuanToCents(input.monthlyBudget) } : {}),
        ...(canViewCompanyBudget(auth) && input.annualBudget !== undefined ? { annualBudgetCents: yuanToCents(input.annualBudget) } : {}),
        reminderEnabled: input.reminderEnabled,
      },
    })
    await this.audit(this.prisma, auth, 'company.settings.update', 'Company', company.id, before, this.settingsResponse(auth, company), requestId)
    return this.settingsResponse(auth, company)
  }

  private async validateAttachmentIds(db: DbOrTx, auth: AuthContext, attachmentIds: string[]) {
    const uniqueIds = [...new Set(attachmentIds)]
    if (!uniqueIds.length) return uniqueIds
    const rows = await db.attachment.findMany({
      where: { id: { in: uniqueIds }, companyId: auth.companyId, uploadStatus: 'uploaded', deletedAt: null },
    })
    if (rows.length !== uniqueIds.length) {
      throw new BadRequestException({ code: 'ATTACHMENT_LINK_INVALID', message: '部分附件不存在、未完成上传或不属于当前公司' })
    }
    const canUseOthers = isApproverRole(auth.role)
    if (rows.some((row) => row.uploadedById !== auth.userId && !canUseOthers)) {
      throw new ForbiddenException({ code: 'ATTACHMENT_LINK_DENIED', message: '只能关联本人上传的附件' })
    }
    return uniqueIds
  }

  async listInvoices(auth: AuthContext) {
    const scope = ['finance', 'boss', 'admin'].includes(auth.role)
      ? {}
      : { OR: [{ createdById: auth.userId }, { expenses: { some: { ownerUserId: auth.userId, deletedAt: null } } }] }
    const rows = await this.prisma.invoice.findMany({
      where: { companyId: auth.companyId, deletedAt: null, ...scope },
      include: invoiceInclude,
      orderBy: [{ invoiceDate: 'desc' }, { createdAt: 'desc' }],
    })
    const names = await this.namesMap(this.prisma, rows.map((row) => row.createdById))
    return rows.map((row) => serializeInvoice(row, names.get(row.createdById) || ''))
  }

  async createInvoice(auth: AuthContext, input: CreateInvoiceInput, requestId?: string) {
    this.requireBusinessWriter(auth)
    const code = (input.code || '').replace(/\s/g, '')
    const number = input.number.replace(/\s/g, '')
    const created = await this.prisma.$transaction(async (tx) => {
      await this.assertNoDuplicateInvoice(tx, auth.companyId, number, code)
      const validAttachmentIds = await this.validateAttachmentIds(tx, auth, input.attachmentIds || [])
      const firstFile = validAttachmentIds.length
        ? await tx.attachment.findUnique({ where: { id: validAttachmentIds[0] }, select: { originalFilename: true } })
        : null
      const row = await tx.invoice.create({
        data: {
          companyId: auth.companyId,
          invoiceNumber: number,
          invoiceCode: code,
          invoiceDate: dateToUtcMidnight(input.date),
          invoiceType: input.type,
          direction: input.direction,
          buyerName: input.buyerName,
          buyerTaxId: input.buyerTaxId.toUpperCase(),
          sellerName: input.sellerName,
          sellerTaxId: input.sellerTaxId.toUpperCase(),
          amountCents: yuanToCents(input.amount),
          taxAmountCents: yuanToCents(input.taxAmount ?? 0),
          category: input.category,
          notes: input.notes,
          fileName: firstFile?.originalFilename || input.fileName,
          rawText: input.rawText ?? null,
          source: toDbSource(input.source),
          createdById: auth.userId,
          ...(validAttachmentIds.length
            ? { attachments: { create: validAttachmentIds.map((attachmentId, index) => ({ attachmentId, sortOrder: index })) } }
            : {}),
        },
        include: invoiceInclude,
      })
      await this.audit(tx, auth, 'invoice.create', 'Invoice', row.id, undefined, { number, amount: input.amount, sellerName: input.sellerName, duplicate: false }, requestId)
      return row
    })
    return { invoice: serializeInvoice(created, auth.name), duplicate: false }
  }

  async updateInvoice(auth: AuthContext, id: string, input: UpdateInvoiceInput, requestId?: string) {
    this.requireBusinessWriter(auth)
    const current = await this.prisma.invoice.findFirst({ where: { id, companyId: auth.companyId, deletedAt: null }, include: invoiceInclude })
    if (!current) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: '发票记录不存在' })
    if (current.createdById !== auth.userId && !isApproverRole(auth.role)) {
      throw new ForbiddenException({ code: 'INVOICE_SCOPE_DENIED', message: '只能修改自己上传或由财务维护的发票' })
    }
    if (deriveInvoiceStatus(activeInvoiceLinks(current)).reimbursementId) {
      throw new ConflictException({ code: 'INVOICE_IN_REIMBURSEMENT', message: '发票已关联报销单，请先驳回或删除对应报销单后再修改' })
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const nextNumber = (input.number !== undefined ? input.number : current.invoiceNumber).replace(/\s/g, '')
      const nextCode = (input.code !== undefined ? input.code : current.invoiceCode).replace(/\s/g, '')
      await this.assertNoDuplicateInvoice(tx, auth.companyId, nextNumber, nextCode, id)
      if (input.attachmentIds !== undefined) {
        const validAttachmentIds = await this.validateAttachmentIds(tx, auth, input.attachmentIds)
        await tx.invoiceAttachment.deleteMany({ where: { invoiceId: id } })
        if (validAttachmentIds.length) {
          await tx.invoiceAttachment.createMany({ data: validAttachmentIds.map((attachmentId, index) => ({ invoiceId: id, attachmentId, sortOrder: index })) })
        }
      }
      return tx.invoice.update({
      where: { id: current.id },
      data: {
        ...(input.number !== undefined ? { invoiceNumber: nextNumber } : {}),
        ...(input.code !== undefined ? { invoiceCode: nextCode } : {}),
        ...(input.date !== undefined ? { invoiceDate: dateToUtcMidnight(input.date) } : {}),
        ...(input.type !== undefined ? { invoiceType: input.type } : {}),
        ...(input.direction !== undefined ? { direction: input.direction } : {}),
        ...(input.buyerName !== undefined ? { buyerName: input.buyerName } : {}),
        ...(input.buyerTaxId !== undefined ? { buyerTaxId: input.buyerTaxId.toUpperCase() } : {}),
        ...(input.sellerName !== undefined ? { sellerName: input.sellerName } : {}),
        ...(input.sellerTaxId !== undefined ? { sellerTaxId: input.sellerTaxId.toUpperCase() } : {}),
        ...(input.amount !== undefined ? { amountCents: yuanToCents(input.amount) } : {}),
        ...(input.taxAmount !== undefined ? { taxAmountCents: yuanToCents(input.taxAmount) } : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...(input.fileName !== undefined ? { fileName: input.fileName } : {}),
        ...(input.rawText !== undefined ? { rawText: input.rawText } : {}),
        ...(input.source !== undefined ? { source: toDbSource(input.source) } : {}),
        version: { increment: 1 },
      },
      include: invoiceInclude,
      })
    })
    await this.audit(this.prisma, auth, 'invoice.update', 'Invoice', id, { amount: centsToYuan(current.amountCents), number: current.invoiceNumber }, { amount: centsToYuan(updated.amountCents), number: updated.invoiceNumber }, requestId)
    const creatorNames = await this.namesMap(this.prisma, [updated.createdById])
    return serializeInvoice(updated, creatorNames.get(updated.createdById) || '')
  }

  async deleteInvoice(auth: AuthContext, id: string, requestId?: string) {
    this.requireBusinessWriter(auth)
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.invoice.findFirst({ where: { id, companyId: auth.companyId, deletedAt: null }, include: invoiceInclude })
      if (!current) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: '发票记录不存在' })
      if (current.createdById !== auth.userId && !isApproverRole(auth.role)) {
        throw new ForbiddenException({ code: 'INVOICE_SCOPE_DENIED', message: '只能删除自己上传或由财务维护的发票' })
      }
      if (deriveInvoiceStatus(activeInvoiceLinks(current)).reimbursementId) {
        throw new ConflictException({ code: 'INVOICE_IN_REIMBURSEMENT', message: '发票已关联报销单，不能直接删除' })
      }
      await tx.expense.updateMany({ where: { invoiceId: id, companyId: auth.companyId, deletedAt: null }, data: { invoiceId: null } })
      await tx.invoice.update({ where: { id }, data: { deletedAt: new Date(), version: { increment: 1 } } })
      await this.audit(tx, auth, 'invoice.delete', 'Invoice', id, { number: current.invoiceNumber, amount: centsToYuan(current.amountCents) }, { deleted: true }, requestId)
    })
  }

  async listExpenses(auth: AuthContext) {
    const ownerScope = ['employee', 'hr'].includes(auth.role) ? { ownerUserId: auth.userId } : {}
    const rows = await this.prisma.expense.findMany({
      where: { companyId: auth.companyId, deletedAt: null, ...ownerScope },
      include: expenseInclude,
      orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }],
    })
    const ownerNames = await this.namesMap(this.prisma, rows.map((row) => row.ownerUserId))
    return rows.map((row) => serializeExpense(row, ownerNames.get(row.ownerUserId) || ''))
  }

  private async assertInvoiceLinkAllowed(db: DbOrTx, auth: AuthContext, invoiceId?: string | null) {
    if (!invoiceId) return
    const invoice = await db.invoice.findFirst({ where: { id: invoiceId, companyId: auth.companyId, deletedAt: null } })
    if (!invoice || !canAccessInvoice(auth, { companyId: invoice.companyId, createdById: invoice.createdById, expenseOwnerIds: [] })) {
      throw new BadRequestException({ code: 'INVOICE_LINK_INVALID', message: '关联的发票不存在或你无权使用' })
    }
  }

  async createExpense(auth: AuthContext, input: CreateExpenseInput, requestId?: string) {
    this.requireBusinessWriter(auth)
    const ownerUserId = input.ownerUserId && isApproverRole(auth.role) ? input.ownerUserId : auth.userId
    await this.assertInvoiceLinkAllowed(this.prisma, auth, input.invoiceId)
    const created = await this.prisma.$transaction(async (tx) => {
      const ownerMembership = await tx.membership.findFirst({
        where: { companyId: auth.companyId, userId: ownerUserId, status: 'ACTIVE' },
        include: { department: { select: { id: true, name: true } } },
      })
      if (!ownerMembership) throw new BadRequestException({ code: 'OWNER_NOT_IN_COMPANY', message: '指定费用归属人不在当前公司' })
      await assertProjectBudgetAllowed(tx, auth.companyId, input.projectId, yuanToCents(input.amount))
      const row = await tx.expense.create({
        data: {
          companyId: auth.companyId,
          ownerUserId,
          createdById: auth.userId,
          expenseDate: dateToUtcMidnight(input.date),
          title: input.title,
          category: input.category,
          paymentMethod: input.paymentMethod,
          amountCents: yuanToCents(input.amount),
          vendor: input.vendor,
          notes: input.notes,
          invoiceId: input.invoiceId || null,
          projectId: input.projectId || null,
          departmentId: ownerMembership.departmentId,
          departmentName: ownerMembership.department?.name || '',
        },
        include: expenseInclude,
      })
      await enforceDepartmentBudgetAfterWrite(tx, auth.companyId, row.departmentId, row.expenseDate)
      await this.audit(tx, auth, 'expense.create', 'Expense', row.id, undefined, { title: input.title, amount: input.amount, ownerUserId, departmentId: ownerMembership.departmentId }, requestId)
      return row
    })
    const ownerNames = await this.namesMap(this.prisma, [created.ownerUserId])
    return serializeExpense(created, ownerNames.get(created.ownerUserId) || '')
  }

  async updateExpense(auth: AuthContext, id: string, input: UpdateExpenseInput, requestId?: string) {
    this.requireBusinessWriter(auth)
    const current = await this.prisma.expense.findFirst({ where: { id, companyId: auth.companyId, deletedAt: null }, include: expenseInclude })
    if (!current) throw new NotFoundException({ code: 'EXPENSE_NOT_FOUND', message: '费用记录不存在' })
    if (!canAccessExpense(auth, current) || (current.ownerUserId !== auth.userId && !isApproverRole(auth.role))) {
      throw new ForbiddenException({ code: 'EXPENSE_SCOPE_DENIED', message: '只能修改自己的费用记录' })
    }
    if (deriveExpenseReimbursementId(current.items)) {
      throw new ConflictException({ code: 'EXPENSE_IN_REIMBURSEMENT', message: '费用已加入报销单，请先驳回或删除对应报销单后再修改' })
    }
    if (input.invoiceId !== undefined) await this.assertInvoiceLinkAllowed(this.prisma, auth, input.invoiceId)
    const updated = await this.prisma.$transaction(async (tx) => {
      await assertProjectBudgetAllowed(tx, auth.companyId, input.projectId !== undefined ? input.projectId : current.projectId, input.amount !== undefined ? yuanToCents(input.amount) : current.amountCents, current.id)
      const row = await tx.expense.update({
        where: { id },
        data: {
          ...(input.date !== undefined ? { expenseDate: dateToUtcMidnight(input.date) } : {}),
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.amount !== undefined ? { amountCents: yuanToCents(input.amount) } : {}),
          ...(input.category !== undefined ? { category: input.category } : {}),
          ...(input.paymentMethod !== undefined ? { paymentMethod: input.paymentMethod } : {}),
          ...(input.vendor !== undefined ? { vendor: input.vendor } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...(input.invoiceId !== undefined ? { invoiceId: input.invoiceId || null } : {}),
          ...(input.projectId !== undefined ? { projectId: input.projectId || null } : {}),
          version: { increment: 1 },
        },
        include: expenseInclude,
      })
      await enforceDepartmentBudgetAfterWrite(tx, auth.companyId, row.departmentId, row.expenseDate)
      await this.audit(tx, auth, 'expense.update', 'Expense', id, { title: current.title, amount: centsToYuan(current.amountCents) }, { title: row.title, amount: centsToYuan(row.amountCents) }, requestId)
      return row
    })
    const ownerNames = await this.namesMap(this.prisma, [updated.ownerUserId])
    return serializeExpense(updated, ownerNames.get(updated.ownerUserId) || '')
  }

  async deleteExpense(auth: AuthContext, id: string, requestId?: string) {
    this.requireBusinessWriter(auth)
    const current = await this.prisma.expense.findFirst({ where: { id, companyId: auth.companyId, deletedAt: null }, include: expenseInclude })
    if (!current) throw new NotFoundException({ code: 'EXPENSE_NOT_FOUND', message: '费用记录不存在' })
    if (!canAccessExpense(auth, current) || (current.ownerUserId !== auth.userId && !isApproverRole(auth.role))) {
      throw new ForbiddenException({ code: 'EXPENSE_SCOPE_DENIED', message: '只能删除自己的费用记录' })
    }
    if (deriveExpenseReimbursementId(current.items)) {
      throw new ConflictException({ code: 'EXPENSE_IN_REIMBURSEMENT', message: '费用已加入报销单，请先驳回或删除对应报销单' })
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.expense.update({ where: { id }, data: { deletedAt: new Date(), invoiceId: null, version: { increment: 1 } } })
      await this.audit(tx, auth, 'expense.delete', 'Expense', id, { title: current.title, amount: centsToYuan(current.amountCents) }, { deleted: true }, requestId)
    })
  }

  async listReimbursements(auth: AuthContext) {
    const scope = ['finance', 'boss', 'admin'].includes(auth.role) ? {} : { applicantUserId: auth.userId }
    const rows = await this.prisma.reimbursement.findMany({
      where: { companyId: auth.companyId, status: { not: 'CANCELLED' }, ...scope },
      include: reimbursementInclude,
      orderBy: [{ createdAt: 'desc' }],
    })
    return this.serializeManyReimbursements(this.prisma, rows)
  }

  async createReimbursement(auth: AuthContext, input: CreateReimbursementInput, requestId?: string) {
    this.requireBusinessWriter(auth)
    const uniqueIds = [...new Set(input.expenseIds)]
    if (uniqueIds.length !== input.expenseIds.length) {
      throw new BadRequestException({ code: 'DUPLICATE_EXPENSE_SELECTION', message: '选择的费用中存在重复项' })
    }

    const created = await this.prisma.$transaction(async (tx) => {
      // 锁定所选费用行，序列化并发提交，避免同一笔费用同时进入两张报销单。
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "expenses" WHERE "companyId" = ${auth.companyId}::uuid AND "id"::text = ANY(${uniqueIds}) ORDER BY "id" FOR UPDATE`,
      )
      const expenses = await tx.expense.findMany({
        where: { id: { in: uniqueIds } },
        include: {
          items: {
            where: { releasedAt: null, reimbursement: { status: { notIn: inactiveReimbursementStatuses } } },
            select: { reimbursementId: true },
          },
        },
      })
      if (expenses.length !== uniqueIds.length || expenses.some((e) => e.companyId !== auth.companyId || e.deletedAt)) {
        throw new BadRequestException({ code: 'EXPENSE_NOT_FOUND', message: '部分费用不存在或已删除' })
      }
      if (expenses.some((e) => e.ownerUserId !== auth.userId)) {
        throw new ForbiddenException({ code: 'EXPENSE_OWNER_MISMATCH', message: '报销单只能包含报销人本人的费用；如需报销他人费用请使用该员工账号提交' })
      }
      if (expenses.some((e) => e.items.length > 0)) {
        throw new ConflictException({ code: 'EXPENSE_ALREADY_REIMBURSING', message: '部分费用已在其他报销单中，不能重复加入' })
      }
      const totalAmountCents = expenses.reduce((sum, e) => sum + e.amountCents, 0n)
      if (totalAmountCents <= 0n) throw new BadRequestException({ code: 'AMOUNT_NOT_POSITIVE', message: '报销金额必须大于 0' })

      const day = shanghaiDate(new Date()).replace(/-/g, '')
      const code = `BX-${day}-${randomBytes(3).toString('hex').toUpperCase()}`
      const row = await tx.reimbursement.create({
        data: {
          companyId: auth.companyId,
          code,
          title: input.title,
          applicantUserId: auth.userId,
          claimantNameSnapshot: auth.name,
          status: 'DRAFT',
          totalAmountCents,
          note: input.note,
          items: {
            create: expenses.map((e) => ({ expenseId: e.id, amountCentsSnapshot: e.amountCents })),
          },
          history: {
            create: { toStatus: 'DRAFT', actorUserId: auth.userId, note: '创建报销单', requestId: requestId || null },
          },
        },
        include: reimbursementInclude,
      })
      await this.audit(tx, auth, 'reimbursement.create', 'Reimbursement', row.id, undefined, { code, title: row.title, expenseIds: uniqueIds, totalAmountCents: totalAmountCents.toString() }, requestId)
      return row
    })
    return (await this.serializeManyReimbursements(this.prisma, [created]))[0]
  }

  async advanceReimbursement(auth: AuthContext, id: string, requestId?: string) {
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lockReimbursementRow(tx, auth.companyId, id)
      const r = await this.getReimbursementOrThrow(tx, auth, id)
      const decision = planAdvance(auth, r)
      if (!decision.ok) {
        if (decision.statusCode === 403) throw new ForbiddenException({ code: decision.code, message: decision.message })
        throw new ConflictException({ code: decision.code, message: decision.message })
      }
      const { plan } = decision
      const itemExpenseIds = [...new Set(r.items.map((item) => item.expenseId))]
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "expenses" WHERE "companyId" = ${auth.companyId}::uuid AND "id"::text = ANY(${itemExpenseIds}) ORDER BY "id" FOR UPDATE`)
      const expenses = await tx.expense.findMany({ where: { id: { in: itemExpenseIds }, deletedAt: null } })

      if (plan.kind === 'reorganize') {
        if (expenses.length !== itemExpenseIds.length || expenses.some((e) => e.ownerUserId !== r.applicantUserId)) {
          throw new ConflictException({ code: 'EXPENSE_UNAVAILABLE', message: '原报销单中有费用已被删除或归属已变化，请新建报销单' })
        }
        const occupied = await tx.reimbursementItem.findFirst({
          where: {
            expenseId: { in: itemExpenseIds },
            reimbursementId: { not: r.id },
            releasedAt: null,
            reimbursement: { status: { notIn: inactiveReimbursementStatuses } },
          },
        })
        if (occupied) {
          throw new ConflictException({ code: 'EXPENSE_ALREADY_REIMBURSING', message: '部分费用已被其他报销单使用，无法直接重新整理，请新建报销单' })
        }
        await tx.reimbursementItem.updateMany({ where: { reimbursementId: r.id }, data: { releasedAt: null } })
      }

      const activeExpenseIds = expenses.map((e) => e.id)
      if (!activeExpenseIds.length) throw new ConflictException({ code: 'EMPTY_REIMBURSEMENT', message: '报销单没有可报销费用' })
      const totalAmountCents = expenses.reduce((sum, e) => sum + e.amountCents, 0n)
      for (const expense of expenses) {
        await tx.reimbursementItem.updateMany({
          where: { reimbursementId: r.id, expenseId: expense.id },
          data: { amountCentsSnapshot: expense.amountCents },
        })
      }

      const rule = await tx.approvalRule.findUnique({ where: { companyId: auth.companyId } })
      if (plan.kind === 'approve') {
        const stageCheck = checkApprovalStageRole(auth, r, Boolean(rule?.forbidSelfApproval))
        if (!stageCheck.ok) throw new ForbiddenException({ code: stageCheck.code, message: stageCheck.message })
      }

      const now = new Date()
      if (plan.kind === 'approve' && r.approvalStepsRequired === 2 && r.approvalLevel === 1) {
        const next = await tx.reimbursement.update({
          where: { id: r.id },
          data: { approvalLevel: 2, level1ApproverName: auth.name, version: { increment: 1 } },
          include: reimbursementInclude,
        })
        const note = `财务初审通过（${auth.name}），转 BOSS 终审`
        await tx.reimbursementStatusHistory.create({
          data: { reimbursementId: r.id, fromStatus: 'PENDING_APPROVAL', toStatus: 'PENDING_APPROVAL', actorUserId: auth.userId, note, requestId: requestId || null },
        })
        await this.audit(tx, auth, 'reimbursement.approve_level1', 'Reimbursement', r.id, { status: r.status, approvalLevel: 1 }, { status: next.status, approvalLevel: 2, totalAmountCents: totalAmountCents.toString() }, requestId)
        const bosses = await tx.membership.findMany({ where: { companyId: auth.companyId, status: 'ACTIVE', role: 'BOSS', userId: { not: auth.userId } }, select: { userId: true } })
        if (bosses.length) await tx.notification.createMany({ data: bosses.map((b) => ({ companyId: auth.companyId, recipientUserId: b.userId, title: `报销单待终审：${r.title}`, body: `${auth.name} 已完成财务初审，金额 ¥${(Number(totalAmountCents) / 100).toFixed(2)}，请进行 BOSS 终审`, link: '/reimbursements' })) })
        return next
      }

      const level2Note = plan.kind === 'approve' && r.approvalStepsRequired === 2 ? 'BOSS 终审通过，等待财务线下付款' : plan.note
      const next = await tx.reimbursement.update({
        where: { id: r.id },
        data: {
          status: plan.to,
          totalAmountCents,
          version: { increment: 1 },
          ...(plan.kind === 'submit' ? { submittedAt: r.submittedAt || now, approvalStepsRequired: requiredApprovalSteps(rule, totalAmountCents), approvalLevel: 1, level1ApproverName: '' } : {}),
          ...(plan.kind === 'approve' ? { approvedAt: now, approvalLevel: 1 } : {}),
          ...(plan.kind === 'reorganize' ? { rejectedAt: null, approvalStepsRequired: 1, approvalLevel: 1, level1ApproverName: '' } : {}),
        },
        include: reimbursementInclude,
      })
      await tx.reimbursementStatusHistory.create({
        data: { reimbursementId: r.id, fromStatus: plan.from, toStatus: plan.to, actorUserId: auth.userId, note: level2Note, requestId: requestId || null },
      })
      await this.audit(tx, auth, `reimbursement.${plan.kind}`, 'Reimbursement', r.id, { status: r.status }, { status: next.status, approvalStepsRequired: next.approvalStepsRequired, totalAmountCents: totalAmountCents.toString() }, requestId)
      if (plan.kind === 'submit') {
        const approvers = await tx.membership.findMany({ where: { companyId: auth.companyId, status: 'ACTIVE', role: { in: ['FINANCE', 'BOSS'] }, userId: { not: auth.userId } }, select: { userId: true } })
        if (approvers.length) await tx.notification.createMany({ data: approvers.map((a) => ({ companyId: auth.companyId, recipientUserId: a.userId, title: `新报销单待审批：${r.title}`, body: `${r.claimantNameSnapshot} 提交，金额 ¥${(Number(totalAmountCents) / 100).toFixed(2)}`, link: '/reimbursements' })) })
      } else if (plan.kind === 'approve') {
        await tx.notification.create({ data: { companyId: auth.companyId, recipientUserId: r.applicantUserId, title: `报销审批已通过：${r.title}`, body: `${auth.name} 已通过审批，等待财务线下打款（¥${(Number(totalAmountCents) / 100).toFixed(2)}）`, link: '/reimbursements' } })
      }
      return next
    })
    return (await this.serializeManyReimbursements(this.prisma, [row]))[0]
  }

  async rejectReimbursement(auth: AuthContext, id: string, reason: string, requestId?: string) {
    if (!isApproverRole(auth.role)) {
      throw new ForbiddenException({ code: 'APPROVAL_FORBIDDEN', message: '只有财务或 BOSS 可以驳回报销单' })
    }
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lockReimbursementRow(tx, auth.companyId, id)
      const r = await this.getReimbursementOrThrow(tx, auth, id)
      if (r.status !== 'PENDING_APPROVAL') {
        throw new ConflictException({ code: 'INVALID_REJECT_STATE', message: '只有审批中的报销单可以驳回' })
      }
      const rule = await tx.approvalRule.findUnique({ where: { companyId: auth.companyId } })
      const stageCheck = checkApprovalStageRole(auth, r, Boolean(rule?.forbidSelfApproval))
      if (!stageCheck.ok) throw new ForbiddenException({ code: stageCheck.code, message: stageCheck.message })
      const next = await tx.reimbursement.update({
        where: { id: r.id },
        data: { status: 'REJECTED', rejectedAt: new Date(), approvalLevel: 1, level1ApproverName: '', version: { increment: 1 } },
        include: reimbursementInclude,
      })
      await tx.reimbursementItem.updateMany({ where: { reimbursementId: r.id }, data: { releasedAt: new Date() } })
      await tx.reimbursementStatusHistory.create({
        data: { reimbursementId: r.id, fromStatus: r.status, toStatus: 'REJECTED', actorUserId: auth.userId, note: `驳回补资料：${reason}`, requestId: requestId || null },
      })
      await this.audit(tx, auth, 'reimbursement.reject', 'Reimbursement', r.id, { status: r.status }, { status: 'REJECTED', reason }, requestId)
      await tx.notification.create({ data: { companyId: auth.companyId, recipientUserId: r.applicantUserId, title: `报销单被驳回：${r.title}`, body: `${auth.name} 驳回原因：${reason}`, link: '/reimbursements' } })
      return next
    })
    return (await this.serializeManyReimbursements(this.prisma, [row]))[0]
  }

  async recordPayment(auth: AuthContext, id: string, input: RecordPaymentInput, idempotencyKey?: string, requestId?: string) {
    if (auth.role !== 'finance') {
      throw new ForbiddenException({ code: 'PAYMENT_FORBIDDEN', message: '只有财务角色可以在银行付款后登记打款结果' })
    }
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await this.lockReimbursementRow(tx, auth.companyId, id)
        const r = await this.getReimbursementOrThrow(tx, auth, id)
        if (r.status !== 'PENDING_PAYMENT') {
          throw new ConflictException({ code: 'INVALID_PAYMENT_STATE', message: r.status === 'REIMBURSED' ? '该报销单已登记打款，请勿重复操作' : '只有待打款状态的报销单可以登记打款' })
        }
        const payment = await tx.paymentRegistration.create({
          data: {
            reimbursementId: r.id,
            amountCents: r.totalAmountCents,
            paymentDate: dateToUtcMidnight(input.paymentDate),
            paymentMethod: input.paymentMethod,
            transactionReference: input.transactionReference || null,
            confirmedById: auth.userId,
            idempotencyKey: idempotencyKey || randomUUID(),
            note: input.note,
          },
        })
        const refText = input.transactionReference ? `，流水号 ${input.transactionReference}` : ''
        const next = await tx.reimbursement.update({
          where: { id: r.id },
          data: { status: 'REIMBURSED', paymentRegisteredAt: new Date(), version: { increment: 1 } },
          include: reimbursementInclude,
        })
        await tx.reimbursementStatusHistory.create({
          data: { reimbursementId: r.id, fromStatus: 'PENDING_PAYMENT', toStatus: 'REIMBURSED', actorUserId: auth.userId, note: `${auth.name} 登记线下已打款（${input.paymentMethod}${refText}）`, requestId: requestId || null },
        })
        await tx.cashFlowEntry.upsert({
          where: { companyId_sourceType_sourceId: { companyId: auth.companyId, sourceType: 'REIMBURSEMENT', sourceId: r.id } },
          create: {
            companyId: auth.companyId, direction: 'EXPENSE', amountCents: r.totalAmountCents, entryDate: dateToUtcMidnight(input.paymentDate),
            category: '报销支出', title: `报销打款：${r.title}`, counterparty: r.claimantNameSnapshot,
            notes: input.transactionReference ? `流水号：${input.transactionReference}` : '',
            sourceType: 'REIMBURSEMENT', sourceId: r.id, createdById: auth.userId,
          },
          update: { deletedAt: null, amountCents: r.totalAmountCents, entryDate: dateToUtcMidnight(input.paymentDate), notes: input.transactionReference ? `流水号：${input.transactionReference}` : '' },
        })
        await tx.notification.create({ data: { companyId: auth.companyId, recipientUserId: r.applicantUserId, title: `报销款已打款：${r.title}`, body: `${auth.name} 已登记线下打款 ¥${(Number(r.totalAmountCents) / 100).toFixed(2)}（${input.paymentMethod}）`, link: '/reimbursements' } })
        await this.audit(tx, auth, 'reimbursement.payment.register', 'Reimbursement', r.id, { status: r.status }, { status: 'REIMBURSED', paymentRegistrationId: payment.id, amountCents: r.totalAmountCents.toString(), transactionReference: input.transactionReference }, requestId)
        return next
      })
      return (await this.serializeManyReimbursements(this.prisma, [row]))[0]
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException({ code: 'DUPLICATE_PAYMENT', message: '重复打款已被数据库约束拦截：该报销单已存在有效打款登记' })
      }
      throw error
    }
  }

  async deleteReimbursement(auth: AuthContext, id: string, requestId?: string) {
    await this.prisma.$transaction(async (tx) => {
      await this.lockReimbursementRow(tx, auth.companyId, id)
      const r = await this.getReimbursementOrThrow(tx, auth, id)
      const decision = canCancelReimbursement(auth, r)
      if (!decision.ok) {
        if (decision.statusCode === 403) throw new ForbiddenException({ code: decision.code, message: decision.message })
        throw new ConflictException({ code: decision.code, message: decision.message })
      }
      await tx.reimbursement.update({ where: { id: r.id }, data: { status: 'CANCELLED', version: { increment: 1 } } })
      await tx.reimbursementItem.updateMany({ where: { reimbursementId: r.id }, data: { releasedAt: new Date() } })
      await tx.reimbursementStatusHistory.create({
        data: { reimbursementId: r.id, fromStatus: r.status, toStatus: 'CANCELLED', actorUserId: auth.userId, note: '删除（作废）报销单，释放关联费用', requestId: requestId || null },
      })
      await this.audit(tx, auth, 'reimbursement.cancel', 'Reimbursement', r.id, { status: r.status }, { status: 'CANCELLED' }, requestId)
    })
  }

  async reimbursementStats(auth: AuthContext, month?: string) {
    const companyWide = ['finance', 'boss', 'admin'].includes(auth.role)
    const expenseScope = companyWide ? {} : { ownerUserId: auth.userId }
    const rScope = companyWide ? {} : { applicantUserId: auth.userId }
    const allExpenses = await this.prisma.expense.findMany({ where: { companyId: auth.companyId, deletedAt: null, ...expenseScope }, include: expenseInclude })
    const allR = await this.prisma.reimbursement.findMany({
      where: { companyId: auth.companyId, status: { not: 'CANCELLED' }, ...rScope },
      include: reimbursementInclude,
    })
    const monthlyExpenses = month ? allExpenses.filter((e) => dateOnlyString(e.expenseDate).startsWith(month)) : allExpenses
    const monthlyR = month ? allR.filter((r) => shanghaiDate(r.submittedAt || r.createdAt).startsWith(month)) : allR
    const sumR = (list: typeof monthlyR) => list.reduce((sum, r) => sum + r.totalAmountCents, 0n)
    const pending = monthlyR.filter((r) => ['PENDING_APPROVAL', 'PENDING_PAYMENT'].includes(r.status))
    const awaiting = monthlyR.filter((r) => r.status === 'PENDING_PAYMENT')
    const paid = monthlyR.filter((r) => r.status === 'REIMBURSED')
    const unreimbursed = monthlyExpenses.filter((e) => !deriveExpenseReimbursementId(e.items))
    return {
      month: month || null,
      pendingAmount: centsToYuan(sumR(pending)),
      pendingCount: pending.length,
      unreimbursedAmount: centsToYuan(unreimbursed.reduce((sum, e) => sum + e.amountCents, 0n)),
      unreimbursedCount: unreimbursed.length,
      awaitingPaymentAmount: centsToYuan(sumR(awaiting)),
      awaitingPaymentCount: awaiting.length,
      paidAmount: centsToYuan(sumR(paid)),
      paidCount: paid.length,
      totalAmount: centsToYuan(sumR(monthlyR)),
      totalCount: monthlyR.length,
    }
  }
}
