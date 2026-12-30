import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { randomBytes } from 'node:crypto'
import { PrismaService } from '../../prisma/prisma.service'
import type { AuthContext } from '../../common/auth.types'
import { toJsonValue } from '../../common/json'
import { dateToUtcMidnight, yuanToCents } from '../ledger/ledger.schemas'

const TYPE_LABEL: Record<string, string> = { LOAN: '备用金借款', PURCHASE: '采购申请', PAYMENT: '付款申请' }
const STATUS_LABEL: Record<string, string> = { PENDING: '待审批', APPROVED: '已通过', SETTLED: '已核销结清', REJECTED: '已驳回', CANCELLED: '已撤回' }

export interface CreateRequestInput {
  type: 'LOAN' | 'PURCHASE' | 'PAYMENT'
  title: string
  amount: number
  reason?: string
  plannedDate?: string
}

@Injectable()
export class RequestsService {
  constructor(private readonly prisma: PrismaService) {}

  private scope(auth: AuthContext) {
    return ['finance', 'boss', 'admin'].includes(auth.role) ? {} : { applicantUserId: auth.userId }
  }

  private async serializeMany(rows: Array<import('@prisma/client').BusinessRequest>) {
    const ids = rows.map((r) => r.id)
    const expenses = ids.length
      ? await this.prisma.expense.findMany({
        where: { companyId: rows[0].companyId, requestId: { in: ids }, deletedAt: null },
        include: { items: { where: { releasedAt: null }, include: { reimbursement: { select: { status: true, code: true } } } } },
      })
      : []
    return rows.map((r) => {
      const linked = expenses.filter((e) => e.requestId === r.id)
      const linkedCents = linked.reduce((s, e) => s + e.amountCents, 0n)
      const reimbursedCents = linked
        .filter((e) => e.items.some((it) => it.reimbursement.status === 'REIMBURSED'))
        .reduce((s, e) => s + e.amountCents, 0n)
      const amount = Number(r.amountCents) / 100
      const linkedAmount = Number(linkedCents) / 100
      const reimbursedAmount = Number(reimbursedCents) / 100
      return {
        id: r.id, code: r.code, type: r.type, typeLabel: TYPE_LABEL[r.type] || r.type,
        title: r.title, reason: r.reason, amount,
        plannedDate: r.plannedDate ? r.plannedDate.toISOString().slice(0, 10) : '',
        status: r.status, statusLabel: STATUS_LABEL[r.status] || r.status,
        applicantUserId: r.applicantUserId, applicantName: r.applicantName,
        reviewNote: r.reviewNote, reviewedAt: r.reviewedAt?.toISOString() || null,
        settledAt: r.settledAt?.toISOString() || null,
        linkedAmount, reimbursedAmount,
        progressPct: amount > 0 ? Math.min(100, Math.round((linkedAmount / amount) * 100)) : 0,
        reimbursedPct: amount > 0 ? Math.min(100, Math.round((reimbursedAmount / amount) * 100)) : 0,
        expenseIds: linked.map((e) => e.id),
        createdAt: r.createdAt.toISOString(),
      }
    })
  }

  async list(auth: AuthContext) {
    const rows = await this.prisma.businessRequest.findMany({
      where: { companyId: auth.companyId, status: { not: 'CANCELLED' }, ...this.scope(auth) },
      orderBy: { createdAt: 'desc' },
      take: 200,
    })
    return this.serializeMany(rows)
  }

  async create(auth: AuthContext, input: CreateRequestInput, requestId?: string) {
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, '')
    const code = `SQ-${day}-${randomBytes(3).toString('hex').toUpperCase()}`
    const row = await this.prisma.businessRequest.create({
      data: {
        companyId: auth.companyId, code, type: input.type, title: input.title.trim(),
        reason: (input.reason || '').trim(), amountCents: yuanToCents(input.amount),
        plannedDate: input.plannedDate ? dateToUtcMidnight(input.plannedDate) : null,
        applicantUserId: auth.userId, applicantName: auth.name,
      },
    })
    await this.prisma.auditLog.create({
      data: { companyId: auth.companyId, actorUserId: auth.userId, action: 'request.create', entityType: 'BusinessRequest', entityId: row.id, afterJson: toJsonValue({ code, type: input.type, amount: input.amount }), requestId: requestId || null },
    })
    return (await this.serializeMany([row]))[0]
  }

  async review(auth: AuthContext, id: string, approved: boolean, note: string, requestId?: string) {
    if (!approved && !note.trim()) throw new BadRequestException({ code: 'REVIEW_NOTE_REQUIRED', message: '驳回申请时必须填写审批意见' })
    const updated = await this.prisma.$transaction(async (tx) => {
      const count = await tx.businessRequest.updateMany({
        where: { id, companyId: auth.companyId, status: 'PENDING' },
        data: { status: approved ? 'APPROVED' : 'REJECTED', reviewedById: auth.userId, reviewedAt: new Date(), reviewNote: note.trim() },
      })
      if (count.count !== 1) throw new ConflictException({ code: 'REQUEST_NOT_PENDING', message: '该申请已不在待审批状态（可能已被他人处理）' })
      const r = await tx.businessRequest.findUniqueOrThrow({ where: { id } })
      await tx.notification.create({
        data: {
          companyId: auth.companyId, recipientUserId: r.applicantUserId,
          title: approved ? `申请已通过：${r.title}` : `申请被驳回：${r.title}`,
          body: `${TYPE_LABEL[r.type]} ¥${(Number(r.amountCents) / 100).toFixed(2)}${note.trim() ? ` · 审批意见：${note.trim()}` : ''}`,
          link: '/requests',
        },
      })
      await tx.auditLog.create({
        data: { companyId: auth.companyId, actorUserId: auth.userId, action: approved ? 'request.approve' : 'request.reject', entityType: 'BusinessRequest', entityId: id, afterJson: toJsonValue({ status: r.status, note }), requestId: requestId || null },
      })
      return r
    })
    return (await this.serializeMany([updated]))[0]
  }

  async linkExpenses(auth: AuthContext, id: string, expenseIds: string[], requestId?: string) {
    const r = await this.prisma.businessRequest.findFirst({ where: { id, companyId: auth.companyId } })
    if (!r) throw new NotFoundException({ code: 'REQUEST_NOT_FOUND', message: '申请单不存在' })
    if (r.applicantUserId !== auth.userId && !['finance', 'boss'].includes(auth.role)) {
      throw new ForbiddenException({ code: 'REQUEST_FORBIDDEN', message: '只能关联自己申请单的费用或由财务/BOSS 操作' })
    }
    if (r.status !== 'APPROVED') throw new ConflictException({ code: 'REQUEST_NOT_APPROVED', message: '只有「已通过」状态的申请单才能关联费用进行核销' })
    const uniqueIds = [...new Set(expenseIds)]
    const expenses = uniqueIds.length
      ? await this.prisma.expense.findMany({ where: { id: { in: uniqueIds }, companyId: auth.companyId, deletedAt: null } })
      : []
    if (expenses.length !== uniqueIds.length || expenses.some((e) => e.ownerUserId !== r.applicantUserId)) {
      throw new BadRequestException({ code: 'EXPENSE_OWNER_MISMATCH', message: '只能关联申请人本人名下的有效费用进行核销' })
    }
    const occupied = expenses.find((e) => e.requestId && e.requestId !== r.id)
    if (occupied) throw new ConflictException({ code: 'EXPENSE_ALREADY_LINKED', message: `费用「${occupied.title}」已关联其他申请单，不能重复核销` })

    await this.prisma.$transaction(async (tx) => {
      await tx.expense.updateMany({ where: { requestId: r.id, companyId: auth.companyId }, data: { requestId: null } })
      if (uniqueIds.length) await tx.expense.updateMany({ where: { id: { in: uniqueIds } }, data: { requestId: r.id } })
      await tx.auditLog.create({
        data: { companyId: auth.companyId, actorUserId: auth.userId, action: 'request.link_expenses', entityType: 'BusinessRequest', entityId: id, afterJson: toJsonValue({ expenseIds: uniqueIds }), requestId: requestId || null },
      })
    })
    const updated = await this.prisma.businessRequest.findUniqueOrThrow({ where: { id: r.id } })
    return (await this.serializeMany([updated]))[0]
  }

  async settle(auth: AuthContext, id: string, requestId?: string) {
    const r = await this.prisma.businessRequest.findFirst({ where: { id, companyId: auth.companyId } })
    if (!r) throw new NotFoundException({ code: 'REQUEST_NOT_FOUND', message: '申请单不存在' })
    if (r.applicantUserId !== auth.userId && !['finance', 'boss'].includes(auth.role)) {
      throw new ForbiddenException({ code: 'REQUEST_FORBIDDEN', message: '无权结清此申请单' })
    }
    if (r.status !== 'APPROVED') throw new ConflictException({ code: 'REQUEST_NOT_SETTABLE', message: '只有「已通过」状态的申请单可以核销结清' })
    const linkedCount = await this.prisma.expense.count({ where: { requestId: r.id, deletedAt: null } })
    if (linkedCount === 0) throw new BadRequestException({ code: 'NO_LINKED_EXPENSE', message: '还没有关联任何费用，请先关联费用/发票单据再结清（借款未用完请先归还核销）' })
    const updated = await this.prisma.businessRequest.update({ where: { id }, data: { status: 'SETTLED', settledAt: new Date() } })
    await this.prisma.notification.create({
      data: { companyId: auth.companyId, recipientUserId: r.applicantUserId, title: `申请已结清：${r.title}`, body: `${r.code} 已完成核销结清`, link: '/requests' },
    })
    await this.prisma.auditLog.create({
      data: { companyId: auth.companyId, actorUserId: auth.userId, action: 'request.settle', entityType: 'BusinessRequest', entityId: id, afterJson: toJsonValue({ status: 'SETTLED' }), requestId: requestId || null },
    })
    return (await this.serializeMany([updated]))[0]
  }

  async cancel(auth: AuthContext, id: string, requestId?: string) {
    const r = await this.prisma.businessRequest.findFirst({ where: { id, companyId: auth.companyId } })
    if (!r) throw new NotFoundException({ code: 'REQUEST_NOT_FOUND', message: '申请单不存在' })
    if (r.applicantUserId !== auth.userId && !['finance', 'boss'].includes(auth.role)) {
      throw new ForbiddenException({ code: 'REQUEST_FORBIDDEN', message: '只能撤回本人提交的申请' })
    }
    if (!['PENDING', 'APPROVED'].includes(r.status)) throw new ConflictException({ code: 'REQUEST_NOT_CANCELLABLE', message: '当前状态不可撤回（已结清或已处理的申请不可撤回）' })
    await this.prisma.$transaction([
      this.prisma.expense.updateMany({ where: { requestId: r.id, companyId: auth.companyId }, data: { requestId: null } }),
      this.prisma.businessRequest.update({ where: { id }, data: { status: 'CANCELLED' } }),
    ])
    await this.prisma.auditLog.create({
      data: { companyId: auth.companyId, actorUserId: auth.userId, action: 'request.cancel', entityType: 'BusinessRequest', entityId: id, requestId: requestId || null },
    })
  }
}
