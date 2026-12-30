import { BadRequestException, ConflictException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { randomBytes } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { PrismaService } from '../../prisma/prisma.service'
import { hashToken } from '../../common/auth.guard'
import type { AuthContext } from '../../common/auth.types'
import { toJsonValue } from '../../common/json'
import { PasswordService } from './password.service'
import { generateInviteCode } from '../../common/invite-code'

export interface LoginInput {
  username: string
  password: string
  companyId?: string
}

export interface BootstrapInput {
  companyName: string
  taxId?: string
  username: string
  name: string
  password: string
}

function randomToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url')
}

function publicUser(user: { id: string; usernameNormalized: string; displayName: string }, role: string, membership?: { departmentId?: string | null; isDepartmentManager?: boolean }) {
  return {
    id: user.id, username: user.usernameNormalized, name: user.displayName, role: role.toLowerCase(),
    departmentId: membership?.departmentId ?? null, isDepartmentManager: membership?.isDepartmentManager ?? false,
  }
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly passwords: PasswordService,
  ) {}

  async login(input: LoginInput, ip?: string, userAgent?: string) {
    const username = input.username.trim().toLowerCase()
    const user = await this.prisma.user.findUnique({
      where: { usernameNormalized: username },
      include: { memberships: { where: { status: 'ACTIVE' }, include: { company: true } } },
    })

    const hash = user?.passwordHash || (await this.passwords.hash('timing-only-dummy-password-123456'))
    const passwordOk = await this.passwords.verify(hash, input.password)
    if (!user || !passwordOk || user.status !== 'ACTIVE') {
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: '账号或密码不正确' })
    }

    const memberships = user.memberships.filter((item) => item.company.status === 'active')
    if (!memberships.length) throw new UnauthorizedException({ code: 'NO_ACTIVE_COMPANY', message: '没有可用公司或成员关系已停用' })
    if (!input.companyId && memberships.length > 1) {
      throw new BadRequestException({
        code: 'COMPANY_SELECTION_REQUIRED',
        message: '该账号属于多个公司，请指定登录公司',
        details: { companies: memberships.map((item) => ({ id: item.companyId, name: item.company.name })) },
      })
    }
    const membership = input.companyId ? memberships.find((item) => item.companyId === input.companyId) : memberships[0]
    if (!membership) throw new UnauthorizedException({ code: 'INVALID_COMPANY', message: '该账号不属于所选公司' })

    const token = randomToken()
    const csrfToken = randomToken(24)
    const ttlHours = this.config.get<number>('SESSION_TTL_HOURS', 12)
    const session = await this.prisma.authSession.create({
      data: {
        userId: user.id,
        membershipId: membership.id,
        tokenHash: hashToken(token),
        csrfTokenHash: hashToken(csrfToken),
        expiresAt: new Date(Date.now() + ttlHours * 60 * 60 * 1000),
        createdIp: ip,
        userAgent: userAgent?.slice(0, 500),
      },
    })

    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date(), failedLoginCount: 0 } }),
      this.prisma.auditLog.create({
        data: {
          companyId: membership.companyId,
          actorUserId: user.id,
          action: 'auth.login',
          entityType: 'AuthSession',
          entityId: session.id,
          requestId: undefined,
        },
      }),
    ])

    return {
      token,
      csrfToken,
      body: {
        user: publicUser(user, membership.role, membership),
        company: { id: membership.companyId, name: membership.company.name },
        csrfToken,
        expiresAt: session.expiresAt,
      },
    }
  }

  async bootstrap(input: BootstrapInput, bootstrapToken: string) {
    const expected = this.config.get<string>('BOOTSTRAP_ADMIN_TOKEN', '')
    if (!expected || expected.length < 32 || !bootstrapToken) {
      throw new ForbiddenException({ code: 'BOOTSTRAP_DISABLED', message: '初始化通道未配置或令牌无效' })
    }
    const expectedBuffer = Buffer.from(expected)
    const actualBuffer = Buffer.from(bootstrapToken)
    if (expectedBuffer.length !== actualBuffer.length) throw new ForbiddenException({ code: 'BOOTSTRAP_DISABLED', message: '初始化令牌无效' })
    const { timingSafeEqual } = await import('node:crypto')
    if (!timingSafeEqual(expectedBuffer, actualBuffer)) throw new ForbiddenException({ code: 'BOOTSTRAP_DISABLED', message: '初始化令牌无效' })

    const passwordHash = await this.passwords.hash(input.password)
    try {
      return await this.prisma.$transaction(async (tx) => {
        const existingUsers = await tx.user.count()
        if (existingUsers > 0) throw new ConflictException({ code: 'ALREADY_INITIALIZED', message: '系统已经完成初始化，引导通道已关闭' })
        const company = await tx.company.create({
          data: { name: input.companyName.trim(), taxId: input.taxId?.trim() || null, inviteCode: generateInviteCode() },
        })
        const user = await tx.user.create({
          data: {
            usernameNormalized: input.username.trim().toLowerCase(),
            passwordHash,
            displayName: input.name.trim(),
          },
        })
        const membership = await tx.membership.create({
          data: { companyId: company.id, userId: user.id, role: 'ADMIN', status: 'ACTIVE' },
        })
        await tx.auditLog.create({
          data: {
            companyId: company.id,
            actorUserId: user.id,
            action: 'system.bootstrap',
            entityType: 'Company',
            entityId: company.id,
          },
        })
        return { user: publicUser(user, membership.role), company: { id: company.id, name: company.name } }
      })
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') throw new ConflictException({ code: 'DUPLICATE_BOOTSTRAP', message: '账号已存在或已被初始化' })
      throw error
    }
  }

  async me(auth: AuthContext) {
    // 会话由 Cookie 恢复时，客户端标签页可能已丢失或过期了 CSRF token。
    // 这里为当前会话重新签发 CSRF token 并更新哈希，前端收到后替换本地缓存。
    const csrfToken = randomToken(24)
    await this.prisma.authSession.update({
      where: { id: auth.sessionId },
      data: { csrfTokenHash: hashToken(csrfToken) },
    })
    return {
      user: { id: auth.userId, username: auth.username, name: auth.name, role: auth.role, departmentId: auth.departmentId ?? null, isDepartmentManager: auth.isDepartmentManager ?? false },
      company: { id: auth.companyId, name: auth.companyName },
      csrfToken,
    }
  }

  async logout(auth: AuthContext, requestId?: string) {
    await this.prisma.authSession.updateMany({
      where: { id: auth.sessionId, userId: auth.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    })
    await this.audit(auth, 'auth.logout', 'AuthSession', auth.sessionId, {}, requestId)
  }

  async changePassword(auth: AuthContext, currentPassword: string, newPassword: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } })
    if (!(await this.passwords.verify(user.passwordHash, currentPassword))) {
      throw new ForbiddenException({ code: 'CURRENT_PASSWORD_INVALID', message: '当前密码不正确' })
    }
    const passwordHash = await this.passwords.hash(newPassword)
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: user.id }, data: { passwordHash, passwordChangedAt: new Date() } }),
      this.prisma.authSession.updateMany({
        where: { userId: user.id, id: { not: auth.sessionId }, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ])
    await this.audit(auth, 'auth.password.change', 'User', user.id, { otherSessionsRevoked: true })
  }

  private async audit(auth: AuthContext, action: string, entityType: string, entityId: string, after: unknown, requestId?: string) {
    await this.prisma.auditLog.create({
      data: {
        companyId: auth.companyId,
        actorUserId: auth.userId,
        action,
        entityType,
        entityId,
        afterJson: toJsonValue(after),
        requestId: requestId || null,
      },
    })
  }
}
