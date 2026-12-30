import { describe, expect, it } from 'vitest'
import type { AuthContext } from '../src/common/auth.types'
import {
  assertCanCreateBudgetOverrun,
  assertCanReviewOverrunFinance,
  assertCanReviewOverrunManager,
  canCreateBudgetOverrun,
  canViewBudgetOverrun,
  periodLabelOf,
} from '../src/modules/budgets/budget-rules'

function actor(overrides: Partial<AuthContext>): AuthContext {
  return {
    sessionId: 's1', userId: 'u1', membershipId: 'm1', companyId: 'c1', username: 'u1', name: '测试',
    role: 'employee', companyName: '测试公司', departmentId: null, isDepartmentManager: false,
    ...overrides,
  }
}

describe('M3 超预算申请权限规则', () => {
  const req = { departmentId: 'dept-a', applicantUserId: 'manager-1' }

  it('发起人限本部门管理层、财务或 BOSS，普通员工、跨部门管理层与人事拒绝', () => {
    expect(canCreateBudgetOverrun(actor({ userId: 'manager-1', departmentId: 'dept-a', isDepartmentManager: true }), 'dept-a')).toBe(true)
    expect(canCreateBudgetOverrun(actor({ role: 'finance' }), 'dept-b')).toBe(true)
    expect(canCreateBudgetOverrun(actor({ role: 'boss' }), 'dept-b')).toBe(true)
    expect(canCreateBudgetOverrun(actor({ departmentId: 'dept-a' }), 'dept-a')).toBe(false)
    expect(canCreateBudgetOverrun(actor({ departmentId: 'dept-b', isDepartmentManager: true }), 'dept-a')).toBe(false)
    expect(canCreateBudgetOverrun(actor({ role: 'hr', departmentId: 'dept-a' }), 'dept-a')).toBe(false)
    expect(canCreateBudgetOverrun(actor({ role: 'admin' }), 'dept-a')).toBe(false)
    expect(() => assertCanCreateBudgetOverrun(actor({ departmentId: 'dept-a' }), 'dept-a')).toThrowError(expect.objectContaining({ status: 403 }))
  })

  it('部门管理层确认不能自审、不能跨部门，但支持人事兼任管理层确认他人申请', () => {
    expect(() => assertCanReviewOverrunManager(actor({ userId: 'manager-1', departmentId: 'dept-a', isDepartmentManager: true }), req)).toThrowError(expect.objectContaining({ status: 403 }))
    expect(() => assertCanReviewOverrunManager(actor({ userId: 'manager-x', departmentId: 'dept-b', isDepartmentManager: true }), req)).toThrowError(expect.objectContaining({ status: 403 }))
    expect(() => assertCanReviewOverrunManager(actor({ role: 'finance', departmentId: 'dept-a', isDepartmentManager: false }), req)).toThrowError(expect.objectContaining({ status: 403 }))
    expect(() => assertCanReviewOverrunManager(actor({ role: 'hr', userId: 'hr-mgr', departmentId: 'dept-a', isDepartmentManager: true }), req)).not.toThrow()
  })

  it('财务复核严格限定 finance 角色，BOSS 与部门管理层均不能代复核', () => {
    expect(() => assertCanReviewOverrunFinance(actor({ role: 'finance' }))).not.toThrow()
    for (const role of ['boss', 'employee', 'hr', 'admin'] as const) {
      expect(() => assertCanReviewOverrunFinance(actor({ role }))).toThrowError(expect.objectContaining({ status: 403 }))
    }
  })

  it('申请单可见范围限定全局角色、本部门现任管理层或原申请人', () => {
    expect(canViewBudgetOverrun(actor({ role: 'boss' }), req)).toBe(true)
    expect(canViewBudgetOverrun(actor({ userId: 'other-mgr', departmentId: 'dept-a', isDepartmentManager: true }), req)).toBe(true)
    expect(canViewBudgetOverrun(actor({ userId: 'manager-1', departmentId: 'dept-b', isDepartmentManager: true }), req)).toBe(true)
    expect(canViewBudgetOverrun(actor({ userId: 'other', departmentId: 'dept-a', isDepartmentManager: false }), req)).toBe(false)
    expect(periodLabelOf(2026, 0)).toBe('2026 年度')
    expect(periodLabelOf(2026, 12)).toBe('2026 年 12 月')
  })
})
