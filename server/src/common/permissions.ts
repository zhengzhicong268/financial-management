import type { ApiRole } from './auth.types'

export interface RoleActor {
  userId: string
  companyId: string
  role: ApiRole
}

export function manageableRolesFor(actor: RoleActor): ApiRole[] {
  if (actor.role === 'admin') return ['employee', 'finance', 'hr', 'boss', 'admin']
  if (actor.role === 'boss') return ['employee', 'finance', 'hr']
  if (actor.role === 'hr') return ['employee']
  return []
}

export function canViewAccount(actor: RoleActor, target: { userId: string; role: ApiRole }): boolean {
  if (actor.role === 'admin') return true
  if (actor.role === 'boss') return target.role !== 'admin'
  if (actor.role === 'hr') return target.role === 'employee' || target.userId === actor.userId
  return false
}

export function canManageAccountTarget(actor: RoleActor, target: { userId: string; role: ApiRole }): boolean {
  if (target.userId === actor.userId) return false
  return manageableRolesFor(actor).includes(target.role) && canViewAccount(actor, target)
}

export function canManageBusinessLedger(actor: RoleActor): boolean {
  return actor.role === 'finance' || actor.role === 'boss'
}

export function canViewCompanyBudget(actor: { role: ApiRole }): boolean {
  return actor.role === 'finance' || actor.role === 'boss'
}

export function canEditDepartmentBudget(actor: { role: ApiRole }): boolean {
  return actor.role === 'finance' || actor.role === 'boss'
}

export function canViewDepartmentBudget(actor: { role: ApiRole; departmentId?: string | null; isDepartmentManager?: boolean }): boolean {
  return canEditDepartmentBudget(actor) || Boolean(actor.isDepartmentManager && actor.departmentId)
}

export function canAssignDepartmentManager(actor: RoleActor): boolean {
  return actor.role === 'boss' || actor.role === 'admin'
}

export function canAssignDepartment(actor: RoleActor, targetRole: ApiRole): boolean {
  if (actor.role === 'boss' || actor.role === 'admin') return true
  return actor.role === 'hr' && targetRole === 'employee'
}

/** 发票、费用与报销单的业务写入：员工/人事（限自己）及财务/BOSS；admin 只读台账并提修正工单。 */
export function canCreateBusinessRecords(actor: { role: ApiRole }): boolean {
  return actor.role !== 'admin'
}

export function canApproveReimbursement(actor: RoleActor): boolean {
  return canManageBusinessLedger(actor)
}

/** 生产 API 只有财务登记线下打款；admin 只能提数据修正工单。 */
export function canRegisterOfflinePayment(actor: RoleActor): boolean {
  return actor.role === 'finance'
}

export function expenseOwnerScope(actor: RoleActor): { ownerUserId?: string } {
  if (actor.role === 'employee' || actor.role === 'hr') return { ownerUserId: actor.userId }
  return {}
}

export function canAccessExpense(actor: RoleActor, expense: { companyId: string; ownerUserId: string }): boolean {
  if (expense.companyId !== actor.companyId) return false
  return actor.role === 'finance' || actor.role === 'boss' || actor.role === 'admin' || expense.ownerUserId === actor.userId
}

export function canAccessInvoice(actor: RoleActor, invoice: { companyId: string; createdById: string; expenseOwnerIds: string[] }): boolean {
  if (invoice.companyId !== actor.companyId) return false
  if (['finance', 'boss', 'admin'].includes(actor.role)) return true
  return invoice.createdById === actor.userId || invoice.expenseOwnerIds.includes(actor.userId)
}
