import { describe, expect, it, vi } from 'vitest'
import ExcelJS from 'exceljs'
import type { AuthContext } from '../src/common/auth.types'
import { BudgetAnalyticsService, pctChange } from '../src/modules/budgets/budget-analytics.service'

const manager: AuthContext = { sessionId: 's1', userId: 'u-m', membershipId: 'm1', companyId: 'c-1', username: 'm', name: '部门经理', role: 'employee', companyName: '公司', departmentId: 'd-1', isDepartmentManager: true }
const finance: AuthContext = { ...manager, userId: 'u-f', role: 'finance', departmentId: null, isDepartmentManager: false }

function makePrisma() {
  const groupBy = vi.fn(async (args: { by: string[]; where: { expenseDate: { gte: Date; lt: Date } } }) => {
    const { gte } = args.where.expenseDate
    if (args.by.length === 2) {
      return [
        { departmentId: 'd-1', expenseDate: new Date('2026-12-05T00:00:00.000Z'), _sum: { amountCents: 30000n } },
        { departmentId: 'd-1', expenseDate: new Date('2026-11-05T00:00:00.000Z'), _sum: { amountCents: 20000n } },
      ]
    }
    const month = gte.getUTCMonth() + 1
    const year = gte.getUTCFullYear()
    if (year === 2026 && month === 11) return [{ departmentId: 'd-1', _sum: { amountCents: 20000n } }, { departmentId: 'd-2', _sum: { amountCents: 90000n } }]
    if (year === 2025 && month === 12) return [{ departmentId: 'd-1', _sum: { amountCents: 12000n } }]
    return [{ departmentId: 'd-1', _sum: { amountCents: 12000n } }]
  })
  return {
    department: {
      findMany: vi.fn(async () => [{ id: 'd-1', name: '研发一部', active: true }]),
    },
    departmentBudget: {
      findMany: vi.fn(async () => [
        { departmentId: 'd-1', year: 2026, month: 0, budgetCents: 500000n },
        { departmentId: 'd-1', year: 2026, month: 12, budgetCents: 60000n },
      ]),
    },
    company: { findUnique: vi.fn(async () => ({ monthlyBudgetCents: 1000000n, annualBudgetCents: 12000000n })) },
    expense: { groupBy },
  }
}

describe('预算趋势、同比环比与导出权限隔离', () => {
  it('环比同比计算：基期为零或负数时返回 null，否则保留一位小数', () => {
    expect(pctChange(300, 200)).toBe(50)
    expect(pctChange(100, 200)).toBe(-50)
    expect(pctChange(300, 0)).toBeNull()
    expect(pctChange(300, -10)).toBeNull()
  })

  it('部门管理层只拿到本部门序列且环比同比精确，不含公司字段', async () => {
    const prisma = makePrisma()
    const service = new BudgetAnalyticsService(prisma as never)
    const res = await service.trend(manager, { year: 2026, month: 12 })
    expect(res.scope).toBe('department')
    expect('company' in res ? res.company : undefined).toBeUndefined()
    expect(res.departments).toHaveLength(1)
    const dept = res.departments[0]
    expect(dept.focus).toMatchObject({ budget: 600, spent: 300, prevMonthSpent: 200, prevYearMonthSpent: 120, momPct: 50, yoyPct: 150 })
    expect(dept.annual).toMatchObject({ budget: 5000, spent: 500, prevYearSpent: 120 })
    expect(dept.monthly).toHaveLength(12)
    expect(dept.monthly[10]).toMatchObject({ budget: 0, spent: 200, hasBudget: false })
    expect(prisma.department.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'd-1', active: true }) }))
  })

  it('普通员工、未兼任人事与 admin 的趋势和导出均被 403 拒绝', async () => {
    const service = new BudgetAnalyticsService(makePrisma() as never)
    for (const role of ['employee', 'hr', 'admin'] as const) {
      const auth = { ...manager, role, isDepartmentManager: false }
      await expect(service.trend(auth, { year: 2026, month: 12 })).rejects.toMatchObject({ status: 403 })
      await expect(service.exportWorkbook(auth, { year: 2026, month: 12 })).rejects.toMatchObject({ status: 403 })
    }
  })

  it('导出 Excel 的汇总与明细 sheet 严格按当前身份过滤行', async () => {
    const managerBuffer = (await new BudgetAnalyticsService(makePrisma() as never).exportWorkbook(manager, { year: 2026, month: 12 })).buffer
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(managerBuffer)
    expect(wb.worksheets.map((ws) => ws.name)).toEqual(['预算执行汇总', '月度趋势明细'])
    expect(wb.getWorksheet('预算执行汇总')!.rowCount).toBe(2)
    expect(wb.getWorksheet('月度趋势明细')!.rowCount).toBe(13)

    const finBuffer = (await new BudgetAnalyticsService(makePrisma() as never).exportWorkbook(finance, { year: 2026, month: 12 })).buffer
    const finWb = new ExcelJS.Workbook()
    await finWb.xlsx.load(finBuffer)
    expect(finWb.getWorksheet('预算执行汇总')!.rowCount).toBe(3)
    expect(String(finWb.getWorksheet('预算执行汇总')!.getRow(2).getCell(1).value)).toBe('公司')
  })
})
