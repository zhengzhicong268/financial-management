import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import type { Invoice, PaymentPlan } from '@prisma/client'
import { randomBytes } from 'node:crypto'
import { PrismaService } from '../../prisma/prisma.service'
import type { AuthContext } from '../../common/auth.types'
import { toJsonValue } from '../../common/json'
import { dateToUtcMidnight, yuanToCents } from '../ledger/ledger.schemas'
import { shanghaiDate } from '../ledger/ledger.rules'

export interface PaymentPlanInput {
  partnerId?: string | null
  partnerName?: string
  invoiceId?: string | null
  title?: string
  amount?: number
  plannedDate: string
  notes?: string
}

export interface ConfirmPlanPaymentInput {
  paymentDate?: string
  paymentMethod: string
  paymentReference?: string
  notes?: string
}

function entryDateUtc(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`)
}

function serializePlan(p: PaymentPlan, today: string, invoiceMap: Map<string, Invoice>) {
  const plannedDate = p.plannedDate.toISOString().slice(0, 10)
  const overdue = p.status === 'PENDING' && plannedDate < today
  const inv = p.invoiceId ? invoiceMap.get(p.invoiceId) || null : null
  return {
    id: p.id, code: p.code, partnerId: p.partnerId, partnerName: p.partnerName, invoiceId: p.invoiceId,
    invoiceNumber: inv?.invoiceNumber || '', title: p.title, amount: Number(p.amountCents) / 100,
    plannedDate, status: p.status, overdue, paymentMethod: p.paymentMethod, paymentReference: p.paymentReference,
    paidDate: p.paymentDate ? p.paymentDate.toISOString().slice(0, 10) : null,
    paidAt: p.paidAt ? p.paidAt.toISOString() : null, paidByName: p.paidByName, cancelReason: p.cancelReason,
    notes: p.notes, createdAt: p.createdAt.toISOString(),
  }
}

@Injectable()
export class PaymentPlansService {
  constructor(private readonly prisma: PrismaService) {}

  async list(auth: AuthContext, status?: string) {
    const today = shanghaiDate(new Date())
    const where = {
      companyId: auth.companyId,
      ...(status === 'PENDING' ? { status: 'PENDING' } : {}),
      ...(status === 'OVERDUE' ? { status: 'PENDING', plannedDate: { lt: dateToUtcMidnight(today) } } : {}),
      ...(status === 'PAID' ? { status: 'PAID' } : {}),
      ...(status === 'CANCELLED' ? { status: 'CANCELLED' } : {}),
    }
    const [rows, allPlans] = await Promise.all([
      this.prisma.paymentPlan.findMany({ where, orderBy: [{ status: 'asc' }, { plannedDate: 'asc' }], take: 1000 }),
      this.prisma.paymentPlan.findMany({ where: { companyId: auth.companyId }, select: { status: true, amountCents: true, plannedDate: true } }),
    ])

    const invoiceIds = [...new Set(rows.map((r) => r.invoiceId).filter((id): id is string => Boolean(id)))]
    const invoices = invoiceIds.length
      ? await this.prisma.invoice.findMany({ where: { id: { in: invoiceIds }, companyId: auth.companyId, deletedAt: null } })
      : []
    const invoiceMap = new Map(invoices.map((inv) => [inv.id, inv]))

    const month = today.slice(0, 7)
    let pendingCents = 0, pendingCount = 0, overdueCents = 0, overdueCount = 0, paidMonthCents = 0
    for (const p of allPlans) {
      const plannedText = p.plannedDate.toISOString().slice(0, 10)
      if (p.status === 'PENDING') {
        pendingCents += Number(p.amountCents)
        pendingCount += 1
        if (plannedText < today) { overdueCents += Number(p.amountCents); overdueCount += 1 }
      } else if (p.status === 'PAID' && plannedText.startsWith(month)) {
        paidMonthCents += Number(p.amountCents)
      }
    }

    return {
      items: rows.map((r) => serializePlan(r, today, invoiceMap)),
      summary: {
        pendingCount, pendingAmount: pendingCents / 100,
        overdueCount, overdueAmount: overdueCents / 100,
        paidMonthAmount: paidMonthCents / 100,
      },
    }
  }

  async create(auth: AuthContext, input: PaymentPlanInput, requestId?: string) {
    const partnerName = (input.partnerName || '').trim()
    let partner = null
    if (input.partnerId) {
      partner = await this.prisma.businessPartner.findFirst({ where: { id: input.partnerId, companyId: auth.companyId, deletedAt: null } })
      if (!partner) throw new BadRequestException({ code: 'PLAN_PARTNER_INVALID', message: '所选往来单位不存在或已停用删除' })
    }

    let invoice: Invoice | null = null
    if (input.invoiceId) {
      invoice = await this.prisma.invoice.findFirst({ where: { id: input.invoiceId, companyId: auth.companyId, deletedAt: null } })
      if (!invoice) throw new BadRequestException({ code: 'PLAN_INVOICE_INVALID', message: '所选关联发票不存在' })
    }

    const resolvedPartnerName = partner?.name || partnerName || invoice?.sellerName || ''
    const resolvedTitle = (input.title || '').trim() || (invoice ? `${invoice.sellerName} 对公付款` : `${resolvedPartnerName} 付款`)
    const amountCents = input.amount !== undefined ? yuanToCents(input.amount) : invoice ? Number(invoice.amountCents) : 0
    if (!resolvedPartnerName) throw new BadRequestException({ code: 'PLAN_PARTNER_REQUIRED', message: '请填写收款单位名称或选择往来单位' })
    if (amountCents <= 0) throw new BadRequestException({ code: 'PLAN_AMOUNT_INVALID', message: '付款金额必须大于 0' })

    const prefix = `FK${input.plannedDate.replace(/-/g, '')}`
    let created: PaymentPlan | null = null
    for (let attempt = 0; attempt < 6 && !created; attempt += 1) {
      const code = `${prefix}-${randomBytes(3).toString('hex').toUpperCase()}`
      try {
        created = await this.prisma.paymentPlan.create({
          data: {
            companyId: auth.companyId, code, partnerId: partner?.id || null,
            partnerName: resolvedPartnerName, invoiceId: invoice?.id || null,
            title: resolvedTitle, amountCents, plannedDate: dateToUtcMidnight(input.plannedDate),
            notes: (input.notes || '').trim(), createdById: auth.userId,
          },
        })
      } catch (error) {
        if (!(error && typeof error === 'object' && 'code' in error && error.code === 'P2002')) throw error
      }
    }
    if (!created) throw new ConflictException({ code: 'PLAN_CODE_CONFLICT', message: '计划编号生成冲突，请重试' })
    await this.audit(auth, 'payment_plan.create', created.id, { code: created.code, amountCents: created.amountCents.toString(), plannedDate: input.plannedDate }, requestId)
    const today = shanghaiDate(new Date())
    const invoiceMap = invoice ? new Map([[invoice.id, invoice]]) : new Map<string, Invoice>()
    return serializePlan(created, today, invoiceMap)
  }

  async update(auth: AuthContext, id: string, input: Partial<PaymentPlanInput>, requestId?: string) {
    const current = await this.prisma.paymentPlan.findFirst({ where: { id, companyId: auth.companyId } })
    if (!current) throw new NotFoundException({ code: 'PLAN_NOT_FOUND', message: '付款计划不存在' })
    if (current.status !== 'PENDING') throw new BadRequestException({ code: 'PLAN_LOCKED', message: '已完成或已取消的付款计划不可修改；如需调整请先撤销付款或取消计划' })

    const amountCents = input.amount !== undefined ? yuanToCents(input.amount) : current.amountCents
    if (amountCents <= 0) throw new BadRequestException({ code: 'PLAN_AMOUNT_INVALID', message: '付款金额必须大于 0' })

    const updated = await this.prisma.paymentPlan.update({
      where: { id },
      data: {
        title: (input.title !== undefined ? input.title.trim() : current.title) || current.title,
        amountCents,
        plannedDate: input.plannedDate ? dateToUtcMidnight(input.plannedDate) : current.plannedDate,
        notes: input.notes !== undefined ? input.notes.trim() : current.notes,
      },
    })
    await this.audit(auth, 'payment_plan.update', id, { amountCents: updated.amountCents.toString(), plannedDate: updated.plannedDate.toISOString().slice(0, 10) }, requestId)
    return updated
  }

  async confirmPayment(auth: AuthContext, id: string, input: ConfirmPlanPaymentInput, requestId?: string) {
    const paymentDate = input.paymentDate || shanghaiDate(new Date())
    const today = shanghaiDate(new Date())

    const result = await this.prisma.$transaction(async (tx) => {
      const current = await tx.paymentPlan.findFirst({ where: { id, companyId: auth.companyId } })
      if (!current) throw new NotFoundException({ code: 'PLAN_NOT_FOUND', message: '付款计划不存在' })

      const updated = await tx.paymentPlan.updateMany({
        where: { id, companyId: auth.companyId, status: 'PENDING' },
        data: {
          status: 'PAID', paymentDate: entryDateUtc(paymentDate), paidAt: new Date(), paidById: auth.userId, paidByName: auth.name,
          paymentMethod: input.paymentMethod.trim() || '银行转账', paymentReference: (input.paymentReference || '').trim(),
          notes: input.notes?.trim() ? current.notes ? `${current.notes}；${input.notes.trim()}` : input.notes.trim() : current.notes,
        },
      })
      if (updated.count !== 1) throw new ConflictException({ code: 'PLAN_ALREADY_PROCESSED', message: '该付款计划已处理，不可重复确认付款' })

      const fresh = await tx.paymentPlan.findUnique({ where: { id } })
      if (!fresh) throw new NotFoundException({ code: 'PLAN_NOT_FOUND', message: '付款计划不存在' })

      const invoice = fresh.invoiceId ? await tx.invoice.findFirst({ where: { id: fresh.invoiceId, companyId: auth.companyId, deletedAt: null }, select: { category: true } }) : null
      const entryDate = dateToUtcMidnight(paymentDate)
      const entryNotes = input.paymentReference?.trim() ? `付款流水号：${input.paymentReference.trim()}` : fresh.notes

      await tx.cashFlowEntry.upsert({
        where: { companyId_sourceType_sourceId: { companyId: auth.companyId, sourceType: 'PAYMENT_PLAN', sourceId: fresh.id } },
        create: {
          companyId: auth.companyId, direction: 'EXPENSE', amountCents: fresh.amountCents, entryDate,
          category: invoice?.category || '其他', title: fresh.title, counterparty: fresh.partnerName,
          notes: entryNotes, sourceType: 'PAYMENT_PLAN', sourceId: fresh.id, createdById: auth.userId,
        },
        update: {
          direction: 'EXPENSE', amountCents: fresh.amountCents, entryDate, title: fresh.title,
          counterparty: fresh.partnerName, notes: entryNotes, deletedAt: null,
        },
      })

      return fresh
    })

    await this.audit(auth, 'payment_plan.confirm_payment', id, { amountCents: result.amountCents.toString(), paymentDate, paymentReference: result.paymentReference }, requestId)
    return serializePlan(result, today, new Map())
  }

  async undoPayment(auth: AuthContext, id: string, requestId?: string) {
    const today = shanghaiDate(new Date())
    const updated = await this.prisma.$transaction(async (tx) => {
      const current = await tx.paymentPlan.findFirst({ where: { id, companyId: auth.companyId } })
      if (!current) throw new NotFoundException({ code: 'PLAN_NOT_FOUND', message: '付款计划不存在' })
      const res = await tx.paymentPlan.updateMany({
        where: { id, companyId: auth.companyId, status: 'PAID' },
        data: { status: 'PENDING', paymentDate: null, paidAt: null, paidById: null, paidByName: '', paymentReference: '' },
      })
      if (res.count !== 1) throw new BadRequestException({ code: 'PLAN_NOT_PAID', message: '仅已付款的付款计划可以撤销付款' })
      await tx.cashFlowEntry.updateMany({
        where: { companyId: auth.companyId, sourceType: 'PAYMENT_PLAN', sourceId: id, deletedAt: null },
        data: { deletedAt: new Date() },
      })
      return tx.paymentPlan.findUnique({ where: { id } }) as Promise<PaymentPlan>
    })
    await this.audit(auth, 'payment_plan.undo_payment', id, { amountCents: updated.amountCents.toString() }, requestId)
    return serializePlan(updated, today, new Map())
  }

  async cancel(auth: AuthContext, id: string, reason: string, requestId?: string) {
    const current = await this.prisma.paymentPlan.findFirst({ where: { id, companyId: auth.companyId } })
    if (!current) throw new NotFoundException({ code: 'PLAN_NOT_FOUND', message: '付款计划不存在' })
    if (current.status !== 'PENDING') throw new BadRequestException({ code: 'PLAN_CANCEL_FORBIDDEN', message: current.status === 'PAID' ? '已付款的计划请先由财务撤销付款，再取消计划' : '该付款计划已取消' })
    const updated = await this.prisma.paymentPlan.update({
      where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason.trim() },
    })
    await this.audit(auth, 'payment_plan.cancel', id, { reason }, requestId)
    return serializePlan(updated, shanghaiDate(new Date()), new Map())
  }

  private async audit(auth: AuthContext, action: string, entityId: string, data: Record<string, unknown>, requestId?: string) {
    await this.prisma.auditLog.create({
      data: { companyId: auth.companyId, actorUserId: auth.userId, action, entityType: 'PaymentPlan', entityId, afterJson: toJsonValue(data), requestId: requestId || null },
    })
  }
}
