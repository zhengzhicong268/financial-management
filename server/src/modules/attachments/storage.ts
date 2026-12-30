import { promises as fs } from 'node:fs'
import path from 'node:path'
import { ForbiddenException } from '@nestjs/common'
import type { ConfigService } from '@nestjs/config'
import { CreateBucketCommand, DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'

export interface AttachmentStorageDriver {
  readonly bucketLabel: string
  put(key: string, body: Buffer, contentType: string): Promise<void>
  get(key: string): Promise<Buffer | null>
  remove(key: string): Promise<void>
}

export class LocalStorageDriver implements AttachmentStorageDriver {
  readonly bucketLabel = 'local-fs'

  constructor(private readonly storageDir: string) {}

  private resolveStoredPath(objectKey: string): string {
    const root = `${this.storageDir}${path.sep}`
    const full = path.resolve(this.storageDir, objectKey)
    if (!full.startsWith(root)) throw new ForbiddenException({ code: 'INVALID_STORAGE_KEY', message: '非法存储路径' })
    return full
  }

  async put(key: string, body: Buffer): Promise<void> {
    const fullPath = this.resolveStoredPath(key)
    await fs.mkdir(path.dirname(fullPath), { recursive: true })
    await fs.writeFile(fullPath, body, { flag: 'wx' })
  }

  async get(key: string): Promise<Buffer | null> {
    const fullPath = this.resolveStoredPath(key)
    try {
      return await fs.readFile(fullPath)
    } catch {
      return null
    }
  }

  async remove(key: string): Promise<void> {
    await fs.unlink(this.resolveStoredPath(key)).catch(() => undefined)
  }
}

export class S3StorageDriver implements AttachmentStorageDriver {
  readonly bucketLabel: string
  private readonly client: S3Client
  private ensureBucketPromise: Promise<void> | null = null

  constructor(config: ConfigService) {
    const endpoint = config.get<string>('S3_ENDPOINT', '')
    this.bucketLabel = config.get<string>('S3_BUCKET', 'mingxi-attachments')
    this.client = new S3Client({
      endpoint,
      region: config.get<string>('S3_REGION', 'us-east-1'),
      forcePathStyle: config.get<boolean>('S3_FORCE_PATH_STYLE', true),
      credentials: {
        accessKeyId: config.get<string>('S3_ACCESS_KEY_ID', ''),
        secretAccessKey: config.get<string>('S3_SECRET_ACCESS_KEY', ''),
      },
      // MinIO / 第三方 S3 网关对默认全量校验和请求头兼容性不一，仅在必要时计算与校验
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    })
  }

  private ensureBucket(): Promise<void> {
    if (!this.ensureBucketPromise) {
      this.ensureBucketPromise = (async () => {
        try {
          await this.client.send(new HeadBucketCommand({ Bucket: this.bucketLabel }))
        } catch {
          await this.client.send(new CreateBucketCommand({ Bucket: this.bucketLabel }))
        }
      })().catch((err) => {
        this.ensureBucketPromise = null
        throw err
      })
    }
    return this.ensureBucketPromise
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.ensureBucket()
    await this.client.send(new PutObjectCommand({ Bucket: this.bucketLabel, Key: key, Body: body, ContentType: contentType }))
  }

  async get(key: string): Promise<Buffer | null> {
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucketLabel, Key: key }))
      if (!res.Body) return null
      return Buffer.from(await res.Body.transformToByteArray())
    } catch {
      return null
    }
  }

  async remove(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucketLabel, Key: key })).catch(() => undefined)
  }
}

export function createStorageDriver(config: ConfigService): AttachmentStorageDriver {
  const mode = config.get<string>('STORAGE_DRIVER', 'local')
  if (mode === 's3') return new S3StorageDriver(config)
  const configured = config.get<string>('ATTACHMENT_STORAGE_DIR', '')
  return new LocalStorageDriver(path.resolve(configured || path.join(process.cwd(), 'storage', 'attachments')))
}
