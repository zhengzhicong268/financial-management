import { Controller, Get, NotFoundException, Res } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { FastifyReply } from 'fastify'
import fs from 'node:fs'
import path from 'node:path'
import { Public } from '../../common/auth.decorators'

type Platform = 'android' | 'windows'

interface PackageManifestEntry {
  platform: Platform
  fileName: string
  downloadName: string
  version: string
  buildId?: string
  size: number
  sha256: string
  builtAt: string
}

interface PackageManifest {
  version: string
  updatedAt: string
  packages: Partial<Record<Platform, PackageManifestEntry>>
}

const PLATFORMS: Platform[] = ['android', 'windows']
const MIME_BY_PLATFORM: Record<Platform, string> = {
  android: 'application/vnd.android.package-archive',
  windows: 'application/vnd.microsoft.portable-executable',
}

@Controller('downloads')
export class DownloadsController {
  constructor(private readonly config: ConfigService) {}

  private resolveDir(): string {
    const configured = this.config.get<string>('DOWNLOAD_PACKAGE_DIR')?.trim()
    if (configured) return path.resolve(configured)
    const candidates = [path.resolve(process.cwd(), 'downloads'), path.resolve(process.cwd(), '../downloads')]
    return candidates.find((dir) => fs.existsSync(dir)) || candidates[0]
  }

  private readManifest(): PackageManifest {
    const manifestPath = path.join(this.resolveDir(), 'manifest.json')
    if (!fs.existsSync(manifestPath)) return { version: '', updatedAt: '', packages: {} }
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as PackageManifest
      return parsed && typeof parsed === 'object' && parsed.packages ? parsed : { version: '', updatedAt: '', packages: {} }
    } catch {
      return { version: '', updatedAt: '', packages: {} }
    }
  }

  private locatePackage(platform: Platform): { entry: PackageManifestEntry; fullPath: string } {
    const manifest = this.readManifest()
    const entry = manifest.packages[platform]
    if (!entry || entry.platform !== platform || path.basename(entry.fileName) !== entry.fileName) {
      throw new NotFoundException({ code: 'PACKAGE_NOT_BUILT', message: platform === 'android' ? '安卓安装包尚未生成，请联系管理员在服务器上执行 npm run build:android' : 'Windows 安装包尚未生成，请联系管理员在服务器上执行 npm run build:windows' })
    }
    const fullPath = path.join(this.resolveDir(), entry.fileName)
    if (!fs.existsSync(fullPath)) {
      throw new NotFoundException({ code: 'PACKAGE_FILE_MISSING', message: '安装包文件不存在，请联系管理员重新构建安装包' })
    }
    return { entry, fullPath }
  }

  @Public()
  @Get('packages')
  listPackages() {
    const manifest = this.readManifest()
    const packages: Record<Platform, (PackageManifestEntry & { available: true }) | null> = { android: null, windows: null }
    for (const platform of PLATFORMS) {
      try {
        const { entry, fullPath } = this.locatePackage(platform)
        packages[platform] = { ...entry, buildId: entry.buildId || '', size: fs.statSync(fullPath).size, available: true }
      } catch {
        packages[platform] = null
      }
    }
    return { updatedAt: manifest.updatedAt || null, packages }
  }

  private streamPackage(platform: Platform, reply: FastifyReply) {
    const { entry, fullPath } = this.locatePackage(platform)
    const size = fs.statSync(fullPath).size
    const asciiFallback = `mingxi-finance-${platform}.${platform === 'android' ? 'apk' : 'exe'}`
    reply.header('Content-Type', MIME_BY_PLATFORM[platform])
    reply.header('Content-Length', String(size))
    reply.header('Content-Disposition', `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(entry.downloadName || asciiFallback)}`)
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('Cache-Control', 'public, max-age=60')
    reply.send(fs.createReadStream(fullPath))
  }

  @Public()
  @Get('android')
  downloadAndroid(@Res() reply: FastifyReply) {
    this.streamPackage('android', reply)
  }

  @Public()
  @Get('windows')
  downloadWindows(@Res() reply: FastifyReply) {
    this.streamPackage('windows', reply)
  }
}
