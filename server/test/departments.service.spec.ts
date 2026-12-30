import { describe, expect, it, vi } from 'vitest'
import type { AuthContext } from '../src/common/auth.types'
import { DepartmentsService } from '../src/modules/departments/departments.service'

const boss: AuthContext = { sessionId: 's-1', userId: 'u-boss', membershipId: 'm-boss', companyId: 'c-1', username: 'boss', name: '老板', role: 'boss', companyName: '测试公司' }

describe('部门档案与管理层关系维护', () => {
  it('列表只把启用状态成员计入部门人数和管理层人数', async () => {
    const createdAt = new Date('2026-12-31T00:00:00.000Z')
    const prisma = {
      department: { findMany: vi.fn().mockResolvedValue([{ id: 'd-1', name: '研发部', active: true, createdAt }]) },
      membership: { findMany: vi.fn().mockResolvedValue([
        { departmentId: 'd-1', isDepartmentManager: true, status: 'ACTIVE' },
        { departmentId: 'd-1', isDepartmentManager: true, status: 'SUSPENDED' },
        { departmentId: 'd-1', isDepartmentManager: false, status: 'ACTIVE' },
      ]) },
    }
    const service = new DepartmentsService(prisma as never)
    const result = await service.list(boss)
    expect(result).toEqual([{ id: 'd-1', name: '研发部', active: true, memberCount: 2, managerCount: 1, createdAt: createdAt.toISOString() }])
  })

  it('停用部门时保留成员部门归属并撤销管理层标记，同时记录审计', async () => {
    const createdAt = new Date('2026-12-31T00:00:00.000Z')
    const tx = {
      department: {
        findFirst: vi.fn().mockResolvedValue({ id: 'd-1', companyId: 'c-1', name: '研发部', active: true }),
        update: vi.fn().mockResolvedValue({ id: 'd-1', name: '研发部', active: false, createdAt }),
      },
      membership: {
        updateMany: vi.fn(),
        findMany: vi.fn().mockResolvedValue([
          { departmentId: 'd-1', isDepartmentManager: false, status: 'ACTIVE' },
          { departmentId: 'd-1', isDepartmentManager: false, status: 'ACTIVE' },
        ]),
      },
      auditLog: { create: vi.fn() },
    }
    const prisma = { $transaction: vi.fn((callback: (client: unknown) => unknown) => callback(tx)) }
    const service = new DepartmentsService(prisma as never)
    const result = await service.remove(boss, 'd-1')
    expect(tx.membership.updateMany).toHaveBeenCalledWith({ where: { companyId: 'c-1', departmentId: 'd-1' }, data: { isDepartmentManager: false } })
    expect(result).toMatchObject({ active: false, memberCount: 2, managerCount: 0 })
    expect(tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: 'department.deactivate' }) }))
  })
})
