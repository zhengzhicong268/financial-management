import { describe, expect, it } from 'vitest'
import {
  canAccessExpense,
  canAccessInvoice,
  canApproveReimbursement,
  canAssignDepartment,
  canAssignDepartmentManager,
  canManageAccountTarget,
  canRegisterOfflinePayment,
  canViewAccount,
  canViewCompanyBudget,
  canViewDepartmentBudget,
  canEditDepartmentBudget,
  expenseOwnerScope,
  manageableRolesFor,
  type RoleActor,
} from '../src/common/permissions'

const actor = (role: RoleActor['role'], userId = 'u-1'): RoleActor => ({ userId, companyId: 'c-1', role })

describe('服务端角色权限与数据范围', () => {
  it('按人事、BOSS、admin 的限制返回可管理角色', () => {
    expect(manageableRolesFor(actor('employee'))).toEqual([])
    expect(manageableRolesFor(actor('finance'))).toEqual([])
    expect(manageableRolesFor(actor('hr'))).toEqual(['employee'])
    expect(manageableRolesFor(actor('boss'))).toEqual(['employee', 'finance', 'hr'])
    expect(manageableRolesFor(actor('admin'))).toEqual(['employee', 'finance', 'hr', 'boss', 'admin'])
  })

  it('人事、BOSS 与 admin 的账号可见和可修改范围不同', () => {
    const adminTarget = { userId: 'u-admin', role: 'admin' as const }
    expect(canViewAccount(actor('boss'), adminTarget)).toBe(false)
    expect(canManageAccountTarget(actor('boss'), adminTarget)).toBe(false)
    expect(canViewAccount(actor('hr'), { userId: 'u-boss', role: 'boss' })).toBe(false)
    expect(canViewAccount(actor('hr'), { userId: 'u-1', role: 'hr' })).toBe(true)
    expect(canManageAccountTarget(actor('hr'), { userId: 'u-1', role: 'hr' })).toBe(false)
    expect(canManageAccountTarget(actor('admin'), adminTarget)).toBe(true)
  })

  it('员工和人事只能查询归属自己的费用，其他公司一律不可访问', () => {
    expect(expenseOwnerScope(actor('employee'))).toEqual({ ownerUserId: 'u-1' })
    expect(expenseOwnerScope(actor('finance'))).toEqual({})
    expect(canAccessExpense(actor('employee'), { companyId: 'c-1', ownerUserId: 'u-2' })).toBe(false)
    expect(canAccessExpense(actor('employee'), { companyId: 'c-1', ownerUserId: 'u-1' })).toBe(true)
    expect(canAccessExpense(actor('finance'), { companyId: 'c-1', ownerUserId: 'u-2' })).toBe(true)
    expect(canAccessExpense(actor('finance'), { companyId: 'c-2', ownerUserId: 'u-1' })).toBe(false)
  })

  it('员工只能读取自己上传或关联自己费用的发票', () => {
    expect(canAccessInvoice(actor('employee'), { companyId: 'c-1', createdById: 'u-2', expenseOwnerIds: [] })).toBe(false)
    expect(canAccessInvoice(actor('employee'), { companyId: 'c-1', createdById: 'u-2', expenseOwnerIds: ['u-1'] })).toBe(true)
    expect(canAccessInvoice(actor('boss'), { companyId: 'c-2', createdById: 'u-1', expenseOwnerIds: ['u-1'] })).toBe(false)
  })

  it('预算仅向财务和 BOSS 开放，普通员工、人事和运维 admin 不可见', () => {
    expect(canViewCompanyBudget(actor('finance'))).toBe(true)
    expect(canViewCompanyBudget(actor('boss'))).toBe(true)
    expect(canViewCompanyBudget(actor('employee'))).toBe(false)
    expect(canViewCompanyBudget(actor('hr'))).toBe(false)
    expect(canViewCompanyBudget(actor('admin'))).toBe(false)
    expect(canEditDepartmentBudget(actor('finance'))).toBe(true)
    expect(canEditDepartmentBudget(actor('boss'))).toBe(true)
    expect(canViewDepartmentBudget({ role: 'employee', departmentId: 'd-1', isDepartmentManager: true })).toBe(true)
    expect(canViewDepartmentBudget({ role: 'hr', departmentId: 'd-1', isDepartmentManager: true })).toBe(true)
    expect(canViewDepartmentBudget({ role: 'employee', departmentId: 'd-1', isDepartmentManager: false })).toBe(false)
    expect(canViewDepartmentBudget({ role: 'employee', departmentId: null, isDepartmentManager: true })).toBe(false)
    expect(canViewDepartmentBudget({ role: 'admin', isDepartmentManager: false })).toBe(false)
  })

  it('部门分配与管理层授权遵循最小权限', () => {
    expect(canAssignDepartmentManager(actor('boss'))).toBe(true)
    expect(canAssignDepartmentManager(actor('admin'))).toBe(true)
    expect(canAssignDepartmentManager(actor('hr'))).toBe(false)
    expect(canAssignDepartmentManager(actor('finance'))).toBe(false)
    expect(canAssignDepartment(actor('hr'), 'employee')).toBe(true)
    expect(canAssignDepartment(actor('hr'), 'finance')).toBe(false)
    expect(canAssignDepartment(actor('boss'), 'finance')).toBe(true)
    expect(canAssignDepartment(actor('finance'), 'employee')).toBe(false)
  })

  it('当前无银行 API：允许财务/BOSS 审批，但只有财务登记线下打款，admin 两者都不能直接执行', () => {
    expect(canApproveReimbursement(actor('finance'))).toBe(true)
    expect(canApproveReimbursement(actor('boss'))).toBe(true)
    expect(canApproveReimbursement(actor('admin'))).toBe(false)
    expect(canRegisterOfflinePayment(actor('finance'))).toBe(true)
    expect(canRegisterOfflinePayment(actor('boss'))).toBe(false)
    expect(canRegisterOfflinePayment(actor('admin'))).toBe(false)
  })
})
