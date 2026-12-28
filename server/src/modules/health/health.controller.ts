import { Controller, Get, ServiceUnavailableException } from '@nestjs/common'
import { Public } from '../../common/auth.decorators'
import { PrismaService } from '../../prisma/prisma.service'

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get('live')
  live() {
    return { status: 'ok', service: 'mingxi-api' }
  }

  @Public()
  @Get('ready')
  async ready() {
    try {
      await this.prisma.$queryRaw`SELECT 1`
      return { status: 'ok', database: 'connected' }
    } catch {
      throw new ServiceUnavailableException({ code: 'DATABASE_UNAVAILABLE', message: '数据库尚未就绪' })
    }
  }
}
