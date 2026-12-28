import { describe, expect, it, vi } from 'vitest'
import type { AuthContext } from '../src/common/auth.types'
import { AccountsService } from '../src/modules/accounts/accounts.service'
import { PasswordService } from '../src/modules/auth/password.service'

const admin: AuthContext = { sessionId: 's-admin', userId: 'u-admin', membershipId: 'm-admin', companyId: 'c-1', username: 'admin', name: '管理员', role: 'admin', companyName: '测试公司' }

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
})
