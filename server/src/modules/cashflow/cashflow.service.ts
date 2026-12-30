import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { PrismaService } from '../../prisma/prisma.service'
import type { AuthContext } from '../../common/auth.types'
import { dateToUtcMidnight, yuanToCents } from '../ledger/ledger.schemas'
import { toJsonValue } from '../../common/json'

export interface CashFlowInput {
  direction: 'INCOME' | 'EXPENSE'
  amount: number
  entryDate: string
  category: string
  title: string
  counterparty?: string
  notes?: string
}

@Injectable()
export class CashFlowService {
  constructor(private readonly prisma: PrismaService) {}

  async list(auth: AuthContext, month?: string) {
    const rows = await this.prisma.cashFlowEntry.findMany({
      where: { companyId: auth.companyId, deletedAt: null, ...(month ? { entryDate: { gte: dateToUtcMidnight(`${month}-01`), lt: new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)) } } : {}) },
      orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }],
      take: 500,
    })
    let incomeCents = 0n, expenseCents = 0n, autoExpenseCents = 0n, manualExpenseCents = 0n
    for (const r of rows) {
      if (r.direction === 'INCOME') incomeCents += r.amountCents
      else {
        expenseCents += r.amountCents
        if (r.sourceType === 'MANUAL') manualExpenseCents += r.amountCents
        else autoExpenseCents += r.amountCents
      }
    }
    const items = rows.map((r) => ({
      id: r.id, direction: r.direction, amount: Number(r.amountCents) / 100,
      entryDate: r.entryDate.toISOString().slice(0, 10), category: r.category, title: r.title,
      counterparty: r.counterparty, notes: r.notes, sourceType: r.sourceType,
      editable: r.sourceType === 'MANUAL', createdAt: r.createdAt.toISOString(),
    }))
    return {
      items,
      summary: {
        income: Number(incomeCents) / 100, expense: Number(expenseCents) / 100,
        balance: Number(incomeCents - expenseCents) / 100,
        autoExpense: Number(autoExpenseCents) / 100, manualExpense: Number(manualExpenseCents) / 100,
      },
    }
  }

  async create(auth: AuthContext, input: CashFlowInput, requestId?: string) {
    const row = await this.prisma.cashFlowEntry.create({
      data: {
        companyId: auth.companyId, direction: input.direction, amountCents: yuanToCents(input.amount),
        entryDate: dateToUtcMidnight(input.entryDate), category: input.category.trim(), title: input.title.trim(),
        counterparty: (input.counterparty || '').trim(), notes: (input.notes || '').trim(),
        sourceType: 'MANUAL', createdById: auth.userId,
      },
    })
    await this.prisma.auditLog.create({
      data: { companyId: auth.companyId, actorUserId: auth.userId, action: 'cashflow.create', entityType: 'CashFlowEntry', entityId: row.id, afterJson: toJsonValue({ ...input, amountCents: row.amountCents.toString() }), requestId: requestId || null },
    })
    return { ...row, amountCents: Number(row.amountCents) }
  }

  async update(auth: AuthContext, id: string, input: Partial<CashFlowInput>, requestId?: string) {
    const current = await this.prisma.cashFlowEntry.findFirst({ where: { id, companyId: auth.companyId, deletedAt: null } })
    if (!current) throw new NotFoundException({ code: 'CASHFLOW_NOT_FOUND', message: '流水记录不存在' })
    if (current.sourceType !== 'MANUAL') throw new BadRequestException({ code: 'AUTO_CASHFLOW_LOCKED', message: '自动入账的流水请回到报销打款或工资发放处修改，不能直接改台账数字' })
    const row = await this.prisma.cashFlowEntry.update({
      where: { id },
      data: {
        ...(input.direction !== undefined ? { direction: input.direction } : {}),
        ...(input.amount !== undefined ? { amountCents: yuanToCents(input.amount) } : {}),
        ...(input.entryDate !== undefined ? { entryDate: dateToUtcMidnight(input.entryDate) } : {}),
        ...(input.category !== undefined ? { category: input.category.trim() } : {}),
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(input.counterparty !== undefined ? { counterparty: input.counterparty.trim() } : {}),
        ...(input.notes !== undefined ? { notes: input.notes.trim() } : {}),
      },
    })
    await this.prisma.auditLog.create({
      data: { companyId: auth.companyId, actorUserId: auth.userId, action: 'cashflow.update', entityType: 'CashFlowEntry', entityId: id, afterJson: toJsonValue({ amountCents: row.amountCents.toString(), title: row.title }), requestId: requestId || null },
    })
    return { ...row, amountCents: Number(row.amountCents) }
  }

  async remove(auth: AuthContext, id: string, requestId?: string) {
    const current = await this.prisma.cashFlowEntry.findFirst({ where: { id, companyId: auth.companyId, deletedAt: null } })
    if (!current) throw new NotFoundException({ code: 'CASHFLOW_NOT_FOUND', message: '流水记录不存在' })
    if (current.sourceType !== 'MANUAL') throw new BadRequestException({ code: 'AUTO_CASHFLOW_LOCKED', message: '自动入账流水不能直接删除；如需撤销请办理撤销打款或撤销工资发放' })
    await this.prisma.cashFlowEntry.update({ where: { id }, data: { deletedAt: new Date() } })
    await this.prisma.auditLog.create({
      data: { companyId: auth.companyId, actorUserId: auth.userId, action: 'cashflow.delete', entityType: 'CashFlowEntry', entityId: id, beforeJson: toJsonValue({ title: current.title, amountCents: current.amountCents.toString() }), requestId: requestId || null },
    })
  }
}
