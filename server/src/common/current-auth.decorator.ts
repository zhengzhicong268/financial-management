import { createParamDecorator, ExecutionContext } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import type { AuthContext } from './auth.types'

export const CurrentAuth = createParamDecorator((_: unknown, context: ExecutionContext): AuthContext => {
  const request = context.switchToHttp().getRequest<FastifyRequest>()
  if (!request.auth) throw new Error('受保护接口缺少 AuthContext，请检查 AuthGuard 是否生效')
  return request.auth
})
