import { describe, expect, it, vi } from 'vitest'
import type { AuthContext } from '../src/common/auth.types'
import { BudgetsService, budgetPeriodRange } from '../src/modules/budgets/budgets.service'

const manager: AuthContext = { sessionId: 's-1', userId: 'u-m', membershipId: 'm-1', companyId: 'c-1', username: 'emp', name: '部门经理', role: 'employee', companyName: '公司', departmentId: 'd-1', isDepartmentManager: true }

describe('部门预算口径与授权范围', () => {
  it('年度区间使用 1 月 1 日到次年 1 月 1 日，月度区间按自然月', () => {
    expect(budgetPeriodRange(2026, 0)).toEqual({ start: new Date('2026-01-01T00:00:00.000Z'), end: new Date('2027-01-01T00:00:00.000Z') })
    expect(budgetPeriodRange(2026, 2)).toEqual({ start: new Date('2026-02-01T00:00:00.000Z'), end: new Date('2026-03-01T00:00:00.000Z') })
  })

  it('部门管理层只返回本部门数据且不包含公司预算字段', async () => {
    const prisma = {
      department: { findMany: vi.fn().mockResolvedValue([{ id: 'd-1', name: '研发部', active: true }]) },
      departmentBudget: { findMany: vi.fn().mockResolvedValue([{ departmentId: 'd-1', budgetCents: 1200000n }, { departmentId: 'd-2', budgetCents: 9999900n }]) },
      expense: {
        groupBy: vi.fn().mockResolvedValue([{ departmentId: 'd-1', _sum: { amountCents: 30000n } }, { departmentId: 'd-2', _sum: { amountCents: 70000n } }]),
      },
    }
    const service = new BudgetsService(prisma as never)
    const result = await service.overview(manager, { year: 2026, month: 12 })
    expect('company' in result).toBe(false)
    expect(result.scope).toBe('department')
    expect(result.canEdit).toBe(false)
    expect(result.departments).toHaveLength(1)
    expect(result.departments[0]).toMatchObject({ departmentId: 'd-1', departmentName: '研发部', budget: 12000, spent: 300, remaining: 11700 })
    expect(prisma.departmentBudget.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ departmentId: { in: ['d-1'] } }) }))
  })
})
