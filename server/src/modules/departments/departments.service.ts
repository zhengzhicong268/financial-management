import { ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../../prisma/prisma.service'
import type { AuthContext } from '../../common/auth.types'
import { toJsonValue } from '../../common/json'

export interface DepartmentInput {
  name?: string
  active?: boolean
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
}

@Injectable()
export class DepartmentsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(auth: AuthContext) {
    const [departments, memberships] = await Promise.all([
      this.prisma.department.findMany({ where: { companyId: auth.companyId }, orderBy: [{ active: 'desc' }, { createdAt: 'asc' }] }),
      this.prisma.membership.findMany({
        where: { companyId: auth.companyId, departmentId: { not: null } },
        select: { departmentId: true, isDepartmentManager: true, status: true },
      }),
    ])
    return departments.map((department) => this.serialize(department, memberships.filter((item) => item.departmentId === department.id && item.status === 'ACTIVE')))
  }

  async create(auth: AuthContext, input: { name: string }, requestId?: string) {
    const name = input.name.trim()
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await tx.department.create({ data: { companyId: auth.companyId, name } })
        await tx.auditLog.create({
          data: { companyId: auth.companyId, actorUserId: auth.userId, action: 'department.create', entityType: 'Department', entityId: row.id, afterJson: toJsonValue({ name, active: true }), requestId: requestId || null },
        })
        return this.serialize(row, [])
      })
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException({ code: 'DEPARTMENT_NAME_EXISTS', message: '已存在同名部门，请换一个名称' })
      throw error
    }
  }

  async update(auth: AuthContext, id: string, input: DepartmentInput, requestId?: string, action = 'department.update') {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const current = await tx.department.findFirst({ where: { id, companyId: auth.companyId } })
        if (!current) throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: '部门不存在或不属于当前公司' })
        const name = (input.name ?? current.name).trim()
        const active = input.active ?? current.active
        if (!active && current.active) {
          await tx.membership.updateMany({ where: { companyId: auth.companyId, departmentId: id }, data: { isDepartmentManager: false } })
        }
        const row = await tx.department.update({ where: { id }, data: { name, active } })
        const members = await tx.membership.findMany({
          where: { departmentId: id },
          select: { departmentId: true, isDepartmentManager: true, status: true },
        })
        await tx.auditLog.create({
          data: {
            companyId: auth.companyId, actorUserId: auth.userId, action, entityType: 'Department', entityId: id,
            beforeJson: toJsonValue({ name: current.name, active: current.active }),
            afterJson: toJsonValue({ name, active }), requestId: requestId || null,
          },
        })
        return this.serialize(row, members)
      })
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException({ code: 'DEPARTMENT_NAME_EXISTS', message: '已存在同名部门，请换一个名称' })
      throw error
    }
  }

  async remove(auth: AuthContext, id: string, requestId?: string) {
    return this.update(auth, id, { active: false }, requestId, 'department.deactivate')
  }

  private serialize(department: { id: string; name: string; active: boolean; createdAt: Date }, memberships: Array<{ departmentId: string | null; isDepartmentManager: boolean; status: string }>) {
    return {
      id: department.id,
      name: department.name,
      active: department.active,
      memberCount: memberships.filter((item) => item.status === 'ACTIVE').length,
      managerCount: memberships.filter((item) => item.status === 'ACTIVE' && item.isDepartmentManager).length,
      createdAt: department.createdAt.toISOString(),
    }
  }
}
