import { describe, expect, it, vi } from 'vitest'
import { ConfigService } from '@nestjs/config'
import { Reflector } from '@nestjs/core'
import { AuthGuard, hashToken } from '../src/common/auth.guard'
import { PUBLIC_ROUTE, ROLE_METADATA } from '../src/common/auth.decorators'
import { PasswordService } from '../src/modules/auth/password.service'

function contextFor(request: Record<string, unknown>) {
  return { getHandler: () => ({}), getClass: () => ({}), switchToHttp: () => ({ getRequest: () => request }) } as never
}

function guardWith(session: unknown, roles?: string[]) {
  const prisma = { authSession: { findUnique: vi.fn().mockResolvedValue(session) } }
  const reflector = {
    getAllAndOverride: (key: symbol) => key === PUBLIC_ROUTE ? false : key === ROLE_METADATA ? roles : undefined,
  } as unknown as Reflector
  const config = { get: (key: string, fallback?: unknown) => key === 'SESSION_COOKIE_NAME' ? 'mingxi_session' : fallback } as ConfigService
  return { guard: new AuthGuard(prisma as never, reflector, config), prisma }
}

const validSession = {
  id: 's-1', userId: 'u-1', membershipId: 'm-1',
  tokenHash: hashToken('session-token'), csrfTokenHash: hashToken('csrf-token'),
  expiresAt: new Date(Date.now() + 60000), revokedAt: null,
  user: { id: 'u-1', usernameNormalized: 'finance', displayName: '周予安', status: 'ACTIVE' },
  membership: { id: 'm-1', userId: 'u-1', companyId: 'c-1', role: 'FINANCE', status: 'ACTIVE', company: { name: '测试公司', status: 'active' } },
}

describe('密码哈希与认证守卫', () => {
  it('Argon2id 哈希不是明文，可正确校验且拒绝错误密码', async () => {
    const service = new PasswordService()
    const hash = await service.hash('test-password-12345')
    expect(hash).not.toContain('test-password-12345')
    expect(await service.verify(hash, 'test-password-12345')).toBe(true)
    expect(await service.verify(hash, 'wrong-password')).toBe(false)
  })

  it('缺少会话 Cookie 时拒绝访问', async () => {
    const { guard } = guardWith(null)
    await expect(guard.canActivate(contextFor({ method: 'GET', cookies: {} }))).rejects.toMatchObject({ status: 401 })
  })

  it('有效会话可通过 GET；修改请求必须携带正确 CSRF Token', async () => {
    const { guard } = guardWith(validSession)
    await expect(guard.canActivate(contextFor({ method: 'GET', cookies: { mingxi_session: 'session-token' } }))).resolves.toBe(true)
    await expect(guard.canActivate(contextFor({ method: 'POST', headers: {}, cookies: { mingxi_session: 'session-token' } }))).rejects.toMatchObject({ status: 403 })
    await expect(guard.canActivate(contextFor({ method: 'POST', headers: { 'x-csrf-token': 'csrf-token' }, cookies: { mingxi_session: 'session-token' } }))).resolves.toBe(true)
  })

  it('角色装饰器限制生效', async () => {
    const { guard } = guardWith(validSession, ['boss', 'admin'])
    await expect(guard.canActivate(contextFor({ method: 'GET', cookies: { mingxi_session: 'session-token' } }))).rejects.toMatchObject({ status: 403 })
  })
})
