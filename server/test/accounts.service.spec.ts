import { describe, expect, it, vi } from 'vitest'
import type { AuthContext } from '../src/common/auth.types'
import { AccountsService } from '../src/modules/accounts/accounts.service'
import { PasswordService } from '../src/modules/auth/password.service'

const admin: AuthContext = { sessionId: 's-admin', userId: 'u-admin', membershipId: 'm-admin', companyId: 'c-1', username: 'admin', name: '管理员', role: 'admin', companyName: '测试公司' }
const boss: AuthContext = { ...admin, role: 'boss', userId: 'u-boss' }
const hr: AuthContext = { ...admin, role: 'hr', userId: 'u-hr' }

function serviceWithTx(tx: Record<string, unknown>) {
  const prisma = { $transaction: vi.fn((callback: (client: unknown) => unknown) => callback(tx)) }
  return { service: new AccountsService(prisma as never, new PasswordService()), prisma }
}

describe('账号修改事务保护', () => {
  it('最后一个启用 admin 不能被停用，且事务先锁定公司行', async () => {
    const tx = {
      $queryRawUnsafe: vi.fn().mockResolvedValue([{ id: 'c-1' }]),
      membership: {
        findFirst: vi.fn().mockResolvedValue({ id: 'm-last', companyId: 'c-1', userId: 'u-last', role: 'ADMIN', status: 'ACTIVE', user: { id: 'u-last', displayName: '最后管理员', status: 'ACTIVE' } }),
        count: vi.fn().mockResolvedValue(1),
      },
    }
    const { service } = serviceWithTx(tx)
    await expect(service.update(admin, 'm-last', { active: false })).rejects.toMatchObject({ status: 400 })
    expect(tx.$queryRawUnsafe).toHaveBeenCalledWith(expect.stringContaining('FOR UPDATE'), 'c-1')
  })

  it('普通账号角色调整与审计写入同一事务，并撤销目标用户旧会话', async () => {
    const updatedUser = { id: 'u-emp', usernameNormalized: 'employee2', displayName: '新姓名', status: 'ACTIVE' }
    const tx = {
      $queryRawUnsafe: vi.fn(),
      membership: {
        findFirst: vi.fn().mockResolvedValue({ id: 'm-emp', companyId: 'c-1', userId: 'u-emp', role: 'EMPLOYEE', status: 'ACTIVE', user: { ...updatedUser, displayName: '旧姓名' } }),
        update: vi.fn().mockResolvedValue({ id: 'm-emp', role: 'FINANCE', status: 'ACTIVE', joinedAt: new Date(), user: updatedUser }),
      },
      user: { update: vi.fn().mockResolvedValue(updatedUser) },
      authSession: { updateMany: vi.fn() },
      auditLog: { create: vi.fn() },
    }
    const { service } = serviceWithTx(tx)
    const result = await service.update(admin, 'm-emp', { name: '新姓名', role: 'finance' })
    expect(result.role).toBe('finance')
    expect(tx.authSession.updateMany).toHaveBeenCalledWith({ where: { userId: 'u-emp', revokedAt: null }, data: { revokedAt: expect.any(Date) } })
    expect(tx.auditLog.create).toHaveBeenCalledOnce()
  })

  it('人事可以分配员工部门但不能授予部门管理层身份', async () => {
    const tx = {
      $queryRawUnsafe: vi.fn(),
      membership: { findFirst: vi.fn().mockResolvedValue({ id: 'm-emp', companyId: 'c-1', userId: 'u-emp', role: 'EMPLOYEE', status: 'ACTIVE', departmentId: 'd-1', isDepartmentManager: false, user: { id: 'u-emp', displayName: '员工', status: 'ACTIVE' } }), update: vi.fn() },
    }
    const { service } = serviceWithTx(tx)
    await expect(service.update(hr, 'm-emp', { isDepartmentManager: true })).rejects.toMatchObject({ status: 403 })
    tx.membership.findFirst.mockResolvedValue({ id: 'm-emp', companyId: 'c-1', userId: 'u-emp', role: 'EMPLOYEE', status: 'ACTIVE', departmentId: 'd-1', isDepartmentManager: true, user: { id: 'u-emp', displayName: '员工', status: 'ACTIVE' } })
    await expect(service.update(hr, 'm-emp', { departmentId: 'd-2' })).rejects.toMatchObject({ status: 403 })
    expect(tx.membership.update).not.toHaveBeenCalled()
  })

  it('部门管理层必须有部门，且部门与授权修改写入同一事务审计', async () => {
    const updatedUser = { id: 'u-emp', usernameNormalized: 'employee', displayName: '员工', status: 'ACTIVE' }
    const tx = {
      $queryRawUnsafe: vi.fn(),
      department: { findFirst: vi.fn().mockResolvedValue({ id: 'd-1', companyId: 'c-1', name: '研发部', active: true }) },
      membership: {
        findFirst: vi.fn().mockResolvedValue({ id: 'm-emp', companyId: 'c-1', userId: 'u-emp', role: 'EMPLOYEE', status: 'ACTIVE', departmentId: null, isDepartmentManager: false, user: { ...updatedUser }, department: null }),
        update: vi.fn().mockResolvedValue({ id: 'm-emp', role: 'EMPLOYEE', status: 'ACTIVE', departmentId: 'd-1', isDepartmentManager: true, joinedAt: new Date(), user: updatedUser, department: { name: '研发部' } }),
      },
      user: { update: vi.fn().mockResolvedValue(updatedUser) },
      authSession: { updateMany: vi.fn() },
      auditLog: { create: vi.fn() },
    }
    const { service } = serviceWithTx(tx)
    await expect(service.update(boss, 'm-emp', { isDepartmentManager: true })).rejects.toMatchObject({ status: 400 })
    const result = await service.update(boss, 'm-emp', { departmentId: 'd-1', isDepartmentManager: true })
    expect(result).toMatchObject({ departmentId: 'd-1', departmentName: '研发部', isDepartmentManager: true })
    expect(tx.membership.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ departmentId: 'd-1', isDepartmentManager: true }) }))
    expect(tx.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ afterJson: expect.objectContaining({ isDepartmentManager: true }) }) }))
  })

  it('停用或不属于本公司的部门不能分配给成员', async () => {
    const tx = {
      $queryRawUnsafe: vi.fn(),
      department: { findFirst: vi.fn().mockResolvedValue(null) },
      membership: {
        findFirst: vi.fn().mockResolvedValue({ id: 'm-emp', companyId: 'c-1', userId: 'u-emp', role: 'EMPLOYEE', status: 'ACTIVE', departmentId: null, isDepartmentManager: false, user: { id: 'u-emp', displayName: '员工', status: 'ACTIVE' } }),
        update: vi.fn(),
      },
    }
    const { service } = serviceWithTx(tx)
    await expect(service.update(admin, 'm-emp', { departmentId: '00000000-0000-0000-0000-000000000099' })).rejects.toMatchObject({ status: 400 })
    expect(tx.membership.update).not.toHaveBeenCalled()
  })
})
