import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'

import { PrismaService } from '../../prisma/prisma.service'
import type { AuthContext } from '../../common/auth.types'
import { canAccessInvoice } from '../../common/permissions'
import { toJsonValue } from '../../common/json'
import { createStorageDriver, LocalStorageDriver, type AttachmentStorageDriver } from './storage'

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024

interface AllowedTypeRule {
  extension: string
  canonicalMime: string
  verifyMagic: (buf: Buffer) => boolean
}

const RULES: AllowedTypeRule[] = [
  { extension: 'pdf', canonicalMime: 'application/pdf', verifyMagic: (b) => b.subarray(0, 5).toString('ascii') === '%PDF-' },
  {
    extension: 'xml', canonicalMime: 'application/xml',
    verifyMagic: (b) => {
      const text = b.toString('utf8').replace(/^﻿/, '').trimStart()
      if (!text.startsWith('<')) return false
      // 防止存储恶意 XML 后续被第三方解析触发 XXE
      return !/<!ENTITY|<!DOCTYPE/i.test(text)
    },
  },
  { extension: 'jpg', canonicalMime: 'image/jpeg', verifyMagic: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { extension: 'jpeg', canonicalMime: 'image/jpeg', verifyMagic: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { extension: 'png', canonicalMime: 'image/png', verifyMagic: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { extension: 'webp', canonicalMime: 'image/webp', verifyMagic: (b) => b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP' },
  { extension: 'bmp', canonicalMime: 'image/bmp', verifyMagic: (b) => b[0] === 0x42 && b[1] === 0x4d },
  { extension: 'ofd', canonicalMime: 'application/ofd', verifyMagic: (b) => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04 },
]

function safeOriginalName(input: string): string {
  const base = path.basename(input.replace(/\\/g, "/")).replace(/[\u0000-\u001f<>:"/\\|?*]/g, "").trim()
  return (base || 'attachment').slice(0, 200)
}

export function serializeAttachmentMeta(item: { id: string; originalFilename: string; mimeType: string; byteSize: bigint; createdAt: Date; sha256: string }) {
  return {
    id: item.id,
    fileName: item.originalFilename,
    mimeType: item.mimeType,
    byteSize: Number(item.byteSize),
    sha256: item.sha256,
    createdAt: item.createdAt.toISOString(),
  }
}

@Injectable()
export class AttachmentsService {
  private readonly storage: AttachmentStorageDriver
  private readonly legacyLocal: LocalStorageDriver

  constructor(private readonly prisma: PrismaService, config: ConfigService) {
    this.storage = createStorageDriver(config)
    const configured = config.get<string>('ATTACHMENT_STORAGE_DIR', '')
    this.legacyLocal = new LocalStorageDriver(path.resolve(configured || path.join(process.cwd(), 'storage', 'attachments')))
  }

  async upload(auth: AuthContext, input: { filename: string; mimetype: string; buffer: Buffer }, requestId?: string) {
    if (!input.buffer.length) throw new BadRequestException({ code: 'EMPTY_FILE', message: '文件为空，请重新选择' })
    if (input.buffer.length > MAX_ATTACHMENT_BYTES) throw new BadRequestException({ code: 'FILE_TOO_LARGE', message: '单个附件不能超过 10 MB' })

    const originalName = safeOriginalName(input.filename)
    const ext = (originalName.split('.').pop() || '').toLowerCase()
    const rule = RULES.find((r) => r.extension === ext)
    if (!rule) throw new BadRequestException({ code: 'UNSUPPORTED_FILE_TYPE', message: '仅支持 PDF、OFD、XML、JPG、JPEG、PNG、WebP、BMP 格式的发票附件' })
    if (!rule.verifyMagic(input.buffer)) {
      throw new BadRequestException({ code: 'FILE_CONTENT_MISMATCH', message: '文件内容与扩展名不符或包含不允许的结构，请上传原始发票文件' })
    }

    const sha256 = createHash('sha256').update(input.buffer).digest('hex')
    // 同公司相同内容去重，重试上传不会生成重复文件（也不会在对象存储重复写入）
    const existing = await this.prisma.attachment.findFirst({
      where: { companyId: auth.companyId, sha256, uploadStatus: 'uploaded', deletedAt: null },
    })
    if (existing) return { ...serializeAttachmentMeta(existing), deduplicated: true }

    const objectKey = `${auth.companyId}/${randomUUID()}.${rule.extension === 'jpeg' ? 'jpg' : rule.extension}`
    await this.storage.put(objectKey, input.buffer, rule.canonicalMime)

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const row = await tx.attachment.create({
          data: {
            companyId: auth.companyId,
            sha256,
            byteSize: BigInt(input.buffer.length),
            mimeType: rule.canonicalMime,
            detectedMimeType: rule.canonicalMime,
            originalFilename: originalName,
            objectBucket: this.storage.bucketLabel,
            objectKey,
            uploadStatus: 'uploaded',
            scanStatus: 'magic-verified',
            uploadedById: auth.userId,
          },
        })
        await tx.auditLog.create({
          data: {
            companyId: auth.companyId, actorUserId: auth.userId, action: 'attachment.upload',
            entityType: 'Attachment', entityId: row.id, afterJson: toJsonValue({ sha256, byteSize: input.buffer.length, fileName: originalName, storage: this.storage.bucketLabel }),
            requestId: requestId || null,
          },
        })
        return row
      })
      return { ...serializeAttachmentMeta(created), deduplicated: false }
    } catch (error) {
      // 并发上传同一文件触发唯一约束或写入失败时清理孤儿对象
      await this.storage.remove(objectKey).catch(() => undefined)
      throw error
    }
  }

  async getAuthorizedFile(auth: AuthContext, id: string) {
    const attachment = await this.prisma.attachment.findFirst({
      where: { id, companyId: auth.companyId, deletedAt: null, uploadStatus: 'uploaded' },
    })
    if (!attachment) throw new NotFoundException({ code: 'ATTACHMENT_NOT_FOUND', message: '附件不存在' })

    const isManager = auth.role === 'finance' || auth.role === 'boss' || auth.role === 'admin'
    if (attachment.uploadedById !== auth.userId && !isManager) {
      // 员工/人事只有在该附件关联到自己可见的发票时才可查看
      const invoices = await this.prisma.invoice.findMany({
        where: { companyId: auth.companyId, deletedAt: null, attachments: { some: { attachmentId: id } } },
        include: { expenses: { where: { deletedAt: null }, select: { ownerUserId: true } } },
      })
      const allowed = invoices.some((inv) => canAccessInvoice(auth, { companyId: inv.companyId, createdById: inv.createdById, expenseOwnerIds: inv.expenses.map((e) => e.ownerUserId) }))
      if (!allowed) throw new ForbiddenException({ code: 'ATTACHMENT_SCOPE_DENIED', message: '你无权查看该附件' })
    }

    // 切换对象存储后，历史上存在本地磁盘的旧附件仍从本地读取
    const buffer = attachment.objectBucket === 'local-fs'
      ? await this.legacyLocal.get(attachment.objectKey)
      : await this.storage.get(attachment.objectKey)
    if (!buffer) throw new NotFoundException({ code: 'ATTACHMENT_FILE_MISSING', message: '对象存储中的附件文件不存在，请联系管理员核查' })
    return {
      buffer,
      mimeType: attachment.mimeType,
      fileName: attachment.originalFilename,
      byteSize: Number(attachment.byteSize),
    }
  }
}
