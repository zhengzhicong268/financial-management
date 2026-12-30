import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ConfigService } from '@nestjs/config'
import { afterEach, describe, expect, it } from 'vitest'
import { validateEnv } from '../src/config/env'
import { LocalStorageDriver, S3StorageDriver, createStorageDriver } from '../src/modules/attachments/storage'

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

describe('环境变量校验与附件存储驱动', () => {
  it('STORAGE_DRIVER 默认 local；切到 s3 缺少密钥或端点时拒绝启动', () => {
    const base = { DATABASE_URL: 'postgresql://u:p@localhost:5432/db' }
    expect(validateEnv(base).STORAGE_DRIVER).toBe('local')
    expect(() => validateEnv({ ...base, STORAGE_DRIVER: 's3' })).toThrow(/STORAGE_DRIVER=s3/)
    expect(() => validateEnv({
      ...base, STORAGE_DRIVER: 's3', S3_ENDPOINT: 'http://127.0.0.1:9000',
      S3_ACCESS_KEY_ID: 'ak', S3_SECRET_ACCESS_KEY: 'sk',
    })).not.toThrow()
  })

  it('生产环境强制 COOKIE_SECURE=true，S3_FORCE_PATH_STYLE 字符串正确转布尔', () => {
    const prod = { NODE_ENV: 'production', DATABASE_URL: 'postgresql://u:p@localhost:5432/db' }
    expect(() => validateEnv(prod)).toThrow(/COOKIE_SECURE/)
    const ok = validateEnv({ ...prod, COOKIE_SECURE: 'true', S3_FORCE_PATH_STYLE: 'false' })
    expect(ok.COOKIE_SECURE).toBe(true)
    expect(ok.S3_FORCE_PATH_STYLE).toBe(false)
  })

  it('本地存储驱动读写删闭环且拦截目录穿越键', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'mingxi-local-drv-'))
    tempDirs.push(dir)
    const driver = new LocalStorageDriver(dir)
    const data = Buffer.from('%PDF-1.4 local test body')
    await driver.put('company-a/invoice.pdf', data, 'application/pdf')
    expect((await driver.get('company-a/invoice.pdf'))?.equals(data)).toBe(true)
    await driver.remove('company-a/invoice.pdf')
    expect(await driver.get('company-a/invoice.pdf')).toBeNull()
    await expect(driver.get('../escape.pdf')).rejects.toThrow()
  })

  it('S3 存储驱动使用配置的桶名，createStorageDriver 按 STORAGE_DRIVER 选择实现', () => {
    const cfg = (values: Record<string, unknown>) => new ConfigService(values)
    const s3 = createStorageDriver(cfg({ STORAGE_DRIVER: 's3', S3_ENDPOINT: 'http://127.0.0.1:9000', S3_BUCKET: 'custom-bucket', S3_ACCESS_KEY_ID: 'ak', S3_SECRET_ACCESS_KEY: 'sk' }))
    expect(s3).toBeInstanceOf(S3StorageDriver)
    expect(s3.bucketLabel).toBe('custom-bucket')
    const local = createStorageDriver(cfg({ STORAGE_DRIVER: 'local', ATTACHMENT_STORAGE_DIR: os.tmpdir() }))
    expect(local).toBeInstanceOf(LocalStorageDriver)
    expect(local.bucketLabel).toBe('local-fs')
  })
})
