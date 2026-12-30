import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { PrismaService } from '../../prisma/prisma.service'
import type { AuthContext } from '../../common/auth.types'
import { yuanToCents } from '../ledger/ledger.schemas'
import { toJsonValue } from '../../common/json'

export interface ProjectInput {
  name: string
  department?: string
  budget?: number
  warnPct?: number
  hardBlock?: boolean
}

export async function assertProjectBudgetAllowed(db: PrismaService | import('@prisma/client').Prisma.TransactionClient, companyId: string, projectId: string | null | undefined, amountCents: bigint, excludeExpenseId?: string) {
  if (!projectId) return
  const project = await db.project.findFirst({ where: { id: projectId, companyId } })
  if (!project) throw new BadRequestException({ code: 'PROJECT_NOT_FOUND', message: '所选项目不存在或已删除' })
  if (project.budgetCents > 0n && project.hardBlock) {
    const sum = await db.expense.aggregate({
      where: { companyId, projectId, deletedAt: null, ...(excludeExpenseId ? { id: { not: excludeExpenseId } } : {}) },
      _sum: { amountCents: true },
    })
    const after = (sum._sum.amountCents || 0n) + amountCents
    if (after > project.budgetCents) {
      throw new ConflictException({ code: 'PROJECT_BUDGET_EXCEEDED', message: `项目「${project.name}」已超出额度并开启硬拦截，本次费用未保存，请联系财务或管理层处理` })
    }
  }
}

@Injectable()
export class ProjectsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(auth: AuthContext) {
    const [projects, sums] = await Promise.all([
      this.prisma.project.findMany({ where: { companyId: auth.companyId }, orderBy: { createdAt: 'asc' } }),
      this.prisma.expense.groupBy({ by: ['projectId'], where: { companyId: auth.companyId, deletedAt: null, projectId: { not: null } }, _sum: { amountCents: true }, _count: { _all: true } }),
    ])
    const sumMap = new Map(sums.map((s) => [s.projectId, { cents: s._sum.amountCents || 0n, count: s._count._all }]))
    return projects.map((p) => {
      const agg = sumMap.get(p.id) || { cents: 0n, count: 0 }
      const budget = Number(p.budgetCents) / 100
      const spent = Number(agg.cents) / 100
      return {
        id: p.id, name: p.name, department: p.department, budget, warnPct: p.warnPct, hardBlock: p.hardBlock,
        spent, expenseCount: agg.count,
        usagePct: budget > 0 ? Math.min(999, Math.round((spent / budget) * 1000) / 10) : 0,
        warning: budget > 0 && spent >= (budget * p.warnPct) / 100,
        overBudget: budget > 0 && spent > budget,
        createdAt: p.createdAt.toISOString(),
      }
    })
  }

  async listOptions(auth: AuthContext) {
    return this.prisma.project.findMany({
      where: { companyId: auth.companyId },
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true, department: true },
    })
  }

  async create(auth: AuthContext, input: ProjectInput, requestId?: string) {
    const name = input.name.trim()
    const dup = await this.prisma.project.findFirst({ where: { companyId: auth.companyId, name } })
    if (dup) throw new ConflictException({ code: 'PROJECT_NAME_EXISTS', message: '已存在同名项目，请换一个名称' })
    const row = await this.prisma.project.create({
      data: {
        companyId: auth.companyId,
        name,
        department: (input.department || '').trim(),
        budgetCents: yuanToCents(input.budget || 0),
        warnPct: input.warnPct ?? 80,
        hardBlock: Boolean(input.hardBlock),
      },
    })
    await this.prisma.auditLog.create({
      data: { companyId: auth.companyId, actorUserId: auth.userId, action: 'project.create', entityType: 'Project', entityId: row.id, afterJson: toJsonValue({ name, budget: input.budget || 0, warnPct: row.warnPct, hardBlock: row.hardBlock }), requestId: requestId || null },
    })
    return { ...row, budgetCents: Number(row.budgetCents) }
  }

  async update(auth: AuthContext, id: string, input: Partial<ProjectInput>, requestId?: string) {
    const current = await this.prisma.project.findFirst({ where: { id, companyId: auth.companyId } })
    if (!current) throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: '项目不存在' })
    if (input.name && input.name.trim() !== current.name) {
      const dup = await this.prisma.project.findFirst({ where: { companyId: auth.companyId, name: input.name.trim(), id: { not: id } } })
      if (dup) throw new ConflictException({ code: 'PROJECT_NAME_EXISTS', message: '已存在同名项目' })
    }
    const row = await this.prisma.project.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.department !== undefined ? { department: input.department.trim() } : {}),
        ...(input.budget !== undefined ? { budgetCents: yuanToCents(input.budget) } : {}),
        ...(input.warnPct !== undefined ? { warnPct: input.warnPct } : {}),
        ...(input.hardBlock !== undefined ? { hardBlock: input.hardBlock } : {}),
      },
    })
    await this.prisma.auditLog.create({
      data: { companyId: auth.companyId, actorUserId: auth.userId, action: 'project.update', entityType: 'Project', entityId: id, beforeJson: toJsonValue({ name: current.name, budgetCents: current.budgetCents.toString() }), afterJson: toJsonValue({ name: row.name, budgetCents: row.budgetCents.toString(), warnPct: row.warnPct, hardBlock: row.hardBlock }), requestId: requestId || null },
    })
    return { ...row, budgetCents: Number(row.budgetCents) }
  }

  async remove(auth: AuthContext, id: string, requestId?: string) {
    const current = await this.prisma.project.findFirst({ where: { id, companyId: auth.companyId } })
    if (!current) throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: '项目不存在' })
    await this.prisma.$transaction([
      this.prisma.expense.updateMany({ where: { projectId: id, companyId: auth.companyId }, data: { projectId: null } }),
      this.prisma.project.delete({ where: { id } }),
    ])
    await this.prisma.auditLog.create({
      data: { companyId: auth.companyId, actorUserId: auth.userId, action: 'project.delete', entityType: 'Project', entityId: id, beforeJson: toJsonValue({ name: current.name }), requestId: requestId || null },
    })
  }
}
