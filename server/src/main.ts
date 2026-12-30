import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify'
import { ConfigService } from '@nestjs/config'
import cookiePlugin from '@fastify/cookie'
import multipartPlugin from '@fastify/multipart'
import { randomUUID } from 'node:crypto'
import { AppModule } from './app.module'

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter({ trustProxy: true }))
  const config = app.get(ConfigService)

  const fastify = app.getHttpAdapter().getInstance()
  await fastify.register(cookiePlugin)
  await fastify.register(multipartPlugin, { limits: { fileSize: 10 * 1024 * 1024, files: 1 } })
  fastify.addHook('onRequest', (request, reply, done) => {
    request.requestId = randomUUID()
    reply.header('x-request-id', request.requestId)
    done()
  })

  const corsOrigins = config.get<string>('CORS_ORIGIN', 'http://localhost:5173').split(',').map((item) => item.trim()).filter(Boolean)
  app.enableCors({ origin: corsOrigins, credentials: true, methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'] })
  app.setGlobalPrefix('api/v1')
  app.enableShutdownHooks()

  await app.listen(config.get<number>('PORT', 3000), config.get<string>('HOST', '0.0.0.0'))
}

bootstrap().catch((error) => {
  console.error('后端启动失败：', error)
  process.exit(1)
})
