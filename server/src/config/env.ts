import { z } from 'zod'

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().min(1),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  COOKIE_SECURE: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  SESSION_COOKIE_NAME: z.string().min(1).default('mingxi_session'),
  SESSION_TTL_HOURS: z.coerce.number().min(1).max(168).default(12),
  BOOTSTRAP_ADMIN_TOKEN: z.string().default(''),
  ATTACHMENT_STORAGE_DIR: z.string().default(''),
  BACKUP_OUTPUT_DIR: z.string().optional(),
  AUTO_BACKUP_CONFIG_PATH: z.string().optional(),
  // 1A 决策：默认允许公开自助创建企业工作空间；公网/封闭部署可设 ALLOW_COMPANY_CREATION=false 关闭
  ALLOW_COMPANY_CREATION: z.enum(['true', 'false']).default('true').transform((value) => value === 'true'),
})

export type AppEnv = z.infer<typeof envSchema>

export function validateEnv(config: Record<string, unknown>): AppEnv {
  const result = envSchema.safeParse(config)
  if (!result.success) {
    throw new Error(`环境变量校验失败：${result.error.issues.map((issue) => issue.path.join('.')).join(', ')}`)
  }
  if (result.data.NODE_ENV === 'production' && !result.data.COOKIE_SECURE) {
    throw new Error('生产环境必须设置 COOKIE_SECURE=true')
  }
  return result.data
}
