import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma, type RoleCode } from '@prisma/client'
import { PrismaService } from '../../prisma/prisma.service'
import type { ApiRole, AuthContext } from '../../common/auth.types'
import { canAssignDepartment, canAssignDepartmentManager, canManageAccountTarget, canViewAccount, manageableRolesFor } from '../../common/permissions'
import { toJsonValue } from '../../common/json'
import { PasswordService } from '../auth/password.service'

const toDbRole: Record<ApiRole, RoleCode> = {
  employee: 'EMPLOYEE', finance: 'FINANCE', boss: 'BOSS', hr: 'HR', admin: 'ADMIN',
}
const toApiRole = (role: RoleCode) => role.toLowerCase() as ApiRole

function publicMembership(item: {
  id: string; role: RoleCode; status: string; joinedAt: Date; departmentId?: string | null; isDepartmentManager?: boolean
  user: { id: string; usernameNormalized: string; displayName: string; status: string }
  department?: { name: string } | null
}) {
  return {
    membershipId: item.id,
    userId: item.user.id,
    username: item.user.usernameNormalized,
    name: item.user.displayName,
    role: toApiRole(item.role),
    active: item.status === 'ACTIVE' && item.user.status === 'ACTIVE',
    userStatus: item.user.status.toLowerCase(),
    membershipStatus: item.status.toLowerCase(),
    departmentId: item.departmentId ?? null,
    departmentName: item.department?.name ?? null,
    isDepartmentManager: item.isDepartmentManager ?? false,
    joinedAt: item.joinedAt,
  }
}

async function findAssignableDepartment(tx: Prisma.TransactionClient, companyId: string, departmentId: string) {
  const department = await tx.department.findFirst({ where: { id: departmentId, companyId } })
  if (!department) throw new BadRequestException({ code: 'DEPARTMENT_NOT_FOUND', message: '所选部门不存在或不属于当前公司' })
  if (!department.active) throw new BadRequestException({ code: 'DEPARTMENT_INACTIVE', message: '所选部门已停用，请选择启用中的部门' })
  return department
}

export interface CreateAccountInput {
  username: string
  name: string
  password: string
  role: ApiRole
  departmentId?: string | null
  isDepartmentManager?: boolean
}

export interface UpdateAccountInput {
  name?: string
  role?: ApiRole
  active?: boolean
  departmentId?: string | null
  isDepartmentManager?: boolean
}

@Injectable()
export class AccountsService {
  constructor(private readonly prisma: PrismaService, private readonly passwords: PasswordService) {}

  async list(actor: AuthContext) {
    const memberships = await this.prisma.membership.findMany({
      where: { companyId: actor.companyId },
      include: { user: true, department: true },
      orderBy: { joinedAt: 'asc' },
    })
    return memberships
      .map((item) => ({ raw: item, view: publicMembership(item) }))
      .filter(({ raw }) => canViewAccount(actor, { userId: raw.userId, role: toApiRole(raw.role) }))
      .map(({ view }) => view)
  }

  async create(actor: AuthContext, input: CreateAccountInput, requestId?: string) {
    if (!manageableRolesFor(actor).includes(input.role)) {
      throw new ForbiddenException({ code: 'ROLE_SCOPE_DENIED', message: '当前身份不能创建这种角色的账号' })
    }
    const isDepartmentManager = input.isDepartmentManager ?? false
    const departmentId = input.departmentId || null
    if (isDepartmentManager && !canAssignDepartmentManager(actor)) {
      throw new ForbiddenException({ code: 'DEPARTMENT_MANAGER_SCOPE_DENIED', message: '只有 BOSS 或 admin 可以设置部门管理层身份' })
    }
    if (departmentId && !canAssignDepartment(actor, input.role)) {
      throw new ForbiddenException({ code: 'DEPARTMENT_SCOPE_DENIED', message: '当前身份不能为该角色分配部门' })
    }
    if (isDepartmentManager && !departmentId) throw new BadRequestException({ code: 'DEPARTMENT_REQUIRED_FOR_MANAGER', message: '设置部门管理层前必须先选择所属部门' })
    if (input.role === 'admin' && isDepartmentManager) throw new BadRequestException({ code: 'ADMIN_DEPARTMENT_MANAGER_DENIED', message: 'admin 不使用部门管理层授权' })
    const username = input.username.trim().toLowerCase()
    const passwordHash = await this.passwords.hash(input.password)
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (departmentId) await findAssignableDepartment(tx, actor.companyId, departmentId)
        const user = await tx.user.create({
          data: { usernameNormalized: username, displayName: input.name.trim(), passwordHash },
        })
        const membership = await tx.membership.create({
          data: { companyId: actor.companyId, userId: user.id, role: toDbRole[input.role], status: 'ACTIVE', departmentId, isDepartmentManager },
          include: { user: true, department: true },
        })
        await tx.auditLog.create({
          data: {
            companyId: actor.companyId, actorUserId: actor.userId, action: 'account.create',
            entityType: 'Membership', entityId: membership.id, afterJson: toJsonValue({ username, name: input.name.trim(), role: input.role, active: true, departmentId, isDepartmentManager }),
            requestId: requestId || null,
          },
        })
        return publicMembership(membership)
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException({ code: 'USERNAME_EXISTS', message: '该登录账号已经存在' })
      }
      throw error
    }
  }

  async update(actor: AuthContext, membershipId: string, input: UpdateAccountInput, requestId?: string) {
    return this.prisma.$transaction(async (tx) => {
      // 序列化同一公司的角色与启停修改，最后 admin 检查不能被并发请求绕过。
      await tx.$queryRawUnsafe('SELECT "id" FROM "companies" WHERE "id" = $1::uuid FOR UPDATE', actor.companyId)
      const target = await tx.membership.findFirst({ where: { id: membershipId, companyId: actor.companyId }, include: { user: true, department: true } })
      if (!target) throw new NotFoundException({ code: 'ACCOUNT_NOT_FOUND', message: '账号不存在或不属于当前公司' })
      const targetRole = toApiRole(target.role)
      if (!canManageAccountTarget(actor, { userId: target.userId, role: targetRole })) {
        throw new ForbiddenException({ code: 'ACCOUNT_SCOPE_DENIED', message: '无权修改此账号，个人资料请使用个人接口' })
      }

      const nextRole = input.role ?? targetRole
      if (!manageableRolesFor(actor).includes(nextRole)) throw new ForbiddenException({ code: 'ROLE_SCOPE_DENIED', message: '当前身份不能授予这种角色' })
      const nextActive = input.active ?? (target.status === 'ACTIVE' && target.user.status === 'ACTIVE')
      const nextDepartmentId = input.departmentId !== undefined ? (input.departmentId || null) : (target.departmentId ?? null)
      const nextManager = input.isDepartmentManager ?? target.isDepartmentManager ?? false
      if (actor.role === 'hr' && target.isDepartmentManager && input.departmentId !== undefined && (input.departmentId || null) !== (target.departmentId ?? null)) {
        throw new ForbiddenException({ code: 'DEPARTMENT_MANAGER_TRANSFER_DENIED', message: '部门管理层调部门会改变授权范围，请由 BOSS 或 admin 操作' })
      }
      if (input.departmentId !== undefined && !canAssignDepartment(actor, nextRole)) {
        throw new ForbiddenException({ code: 'DEPARTMENT_SCOPE_DENIED', message: '当前身份不能为该账号分配部门' })
      }
      if (input.isDepartmentManager !== undefined && !canAssignDepartmentManager(actor)) {
        throw new ForbiddenException({ code: 'DEPARTMENT_MANAGER_SCOPE_DENIED', message: '只有 BOSS 或 admin 可以设置部门管理层身份' })
      }
      if (nextManager && !nextDepartmentId) throw new BadRequestException({ code: 'DEPARTMENT_REQUIRED_FOR_MANAGER', message: '设置部门管理层前必须先选择所属部门' })
      if (nextRole === 'admin' && nextManager) throw new BadRequestException({ code: 'ADMIN_DEPARTMENT_MANAGER_DENIED', message: 'admin 不使用部门管理层授权' })
      const departmentChanged = input.departmentId !== undefined && nextDepartmentId !== (target.departmentId ?? null)
      if (nextDepartmentId && (departmentChanged || (nextManager && !target.isDepartmentManager))) await findAssignableDepartment(tx, actor.companyId, nextDepartmentId)
      if (target.role === 'ADMIN' && (nextRole !== 'admin' || !nextActive)) {
        const activeAdmins = await tx.membership.count({
          where: { companyId: actor.companyId, role: 'ADMIN', status: 'ACTIVE', user: { status: 'ACTIVE' } },
        })
        if (activeAdmins <= 1) throw new BadRequestException({ code: 'LAST_ADMIN_REQUIRED', message: '至少需要保留一个启用状态的最高管理员' })
      }

      const name = (input.name ?? target.user.displayName).trim()
      if (!name) throw new BadRequestException({ code: 'NAME_REQUIRED', message: '姓名不能为空' })
      const updatedMembership = await tx.membership.update({
        where: { id: target.id },
        data: { role: toDbRole[nextRole], status: nextActive ? 'ACTIVE' : 'SUSPENDED', departmentId: nextDepartmentId, isDepartmentManager: nextManager },
        include: { user: true, department: true },
      })
      const updatedUser = await tx.user.update({
        where: { id: target.userId },
        data: { displayName: name },
      })
      const result = { ...updatedMembership, user: updatedUser }

      if (nextRole !== targetRole || nextActive !== (target.status === 'ACTIVE' && target.user.status === 'ACTIVE')) {
        await tx.authSession.updateMany({ where: { userId: target.userId, revokedAt: null }, data: { revokedAt: new Date() } })
      }
      await tx.auditLog.create({
        data: {
          companyId: actor.companyId, actorUserId: actor.userId, action: 'account.update',
          entityType: 'Membership', entityId: target.id,
          beforeJson: toJsonValue({ name: target.user.displayName, role: targetRole, active: target.status === 'ACTIVE', departmentId: target.departmentId ?? null, isDepartmentManager: target.isDepartmentManager ?? false }),
          afterJson: toJsonValue({ name, role: nextRole, active: nextActive, departmentId: nextDepartmentId, isDepartmentManager: nextManager }),
          requestId: requestId || null,
        },
      })
      return publicMembership(result)
    })
  }

  async resetPassword(actor: AuthContext, membershipId: string, newPassword: string, requestId?: string) {
    const target = await this.prisma.membership.findFirst({ where: { id: membershipId, companyId: actor.companyId } })
    if (!target) throw new NotFoundException({ code: 'ACCOUNT_NOT_FOUND', message: '账号不存在' })
    if (!canManageAccountTarget(actor, { userId: target.userId, role: toApiRole(target.role) })) {
      throw new ForbiddenException({ code: 'ACCOUNT_SCOPE_DENIED', message: '无权重置该账号密码' })
    }
    const passwordHash = await this.passwords.hash(newPassword)
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: target.userId }, data: { passwordHash, passwordChangedAt: new Date() } }),
      this.prisma.authSession.updateMany({ where: { userId: target.userId, revokedAt: null }, data: { revokedAt: new Date() } }),
      this.prisma.auditLog.create({
        data: {
          companyId: actor.companyId, actorUserId: actor.userId, action: 'account.password.reset',
          entityType: 'User', entityId: target.userId, afterJson: toJsonValue({ sessionsRevoked: true }), requestId: requestId || null,
        },
      }),
    ])
  }
}
