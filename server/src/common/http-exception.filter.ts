import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import type { FastifyReply, FastifyRequest } from 'fastify'

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name)

  catch(exception: unknown, host: ArgumentsHost) {
    const context = host.switchToHttp()
    const reply = context.getResponse<FastifyReply>()
    const request = context.getRequest<FastifyRequest>()
    const requestId = request.requestId || randomUUID()
    const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR

    let message = '服务器内部错误'
    let code = 'INTERNAL_ERROR'
    let details: unknown

    if (exception instanceof HttpException) {
      const response = exception.getResponse()
      if (typeof response === 'string') {
        message = response
      } else if (response && typeof response === 'object') {
        const record = response as Record<string, unknown>
        message = typeof record.message === 'string' ? record.message : Array.isArray(record.message) ? record.message.join('；') : exception.message
        code = typeof record.code === 'string' ? record.code : `HTTP_${status}`
        details = record.details
      }
    } else {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception))
    }

    reply.header('x-request-id', requestId).status(status).send({
      error: { code, message, requestId, ...(details ? { details } : {}) },
    })
  }
}
