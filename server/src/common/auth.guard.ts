import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Reflector } from '@nestjs/core'
import { createHash, timingSafeEqual } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import { PrismaService } from '../prisma/prisma.service'
import { PUBLIC_ROUTE, ROLE_METADATA } from './auth.decorators'
import type { ApiRole, AuthContext } from './auth.types'

export function hashToken(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
    private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, [context.getHandler(), context.getClass()])
    const request = context.switchToHttp().getRequest<FastifyRequest>()
    if (isPublic) return true

    const cookieName = this.config.get<string>('SESSION_COOKIE_NAME', 'mingxi_session')
    const token = request.cookies?.[cookieName]
    if (!token) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: '请先登录' })

    const session = await this.prisma.authSession.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: true, membership: { include: { company: true } } },
    })

    if (!session || session.revokedAt || session.expiresAt <= new Date()) {
      throw new UnauthorizedException({ code: 'SESSION_EXPIRED', message: '登录已失效，请重新登录' })
    }
    if (session.user.status !== 'ACTIVE' || session.membership.status !== 'ACTIVE' || session.membership.company.status !== 'active') {
      throw new UnauthorizedException({ code: 'ACCOUNT_DISABLED', message: '账号已停用或公司不可用' })
    }

    const method = request.method.toUpperCase()
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      const csrf = request.headers['x-csrf-token']
      if (typeof csrf !== 'string' || !safeEqual(hashToken(csrf), session.csrfTokenHash)) {
        throw new ForbiddenException({ code: 'CSRF_INVALID', message: '安全校验失败，请刷新页面后重试' })
      }
    }

    const auth: AuthContext = {
      sessionId: session.id,
      userId: session.userId,
      membershipId: session.membershipId,
      companyId: session.membership.companyId,
      username: session.user.usernameNormalized,
      name: session.user.displayName,
      role: session.membership.role.toLowerCase() as ApiRole,
      companyName: session.membership.company.name,
      departmentId: session.membership.departmentId ?? null,
      isDepartmentManager: session.membership.isDepartmentManager ?? false,
    }
    request.auth = auth

    const requiredRoles = this.reflector.getAllAndOverride<ApiRole[]>(ROLE_METADATA, [context.getHandler(), context.getClass()])
    if (requiredRoles?.length && !requiredRoles.includes(auth.role)) {
      throw new ForbiddenException({ code: 'FORBIDDEN_ROLE', message: '当前身份没有执行此操作的权限' })
    }
    return true
  }
}
