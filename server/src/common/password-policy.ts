import { z } from 'zod'

export const PASSWORD_POLICY_HINT = '至少 6 位，且同时包含大写和小写字母'

/** 统一的新密码强度规则：最少 6 位、最多 128 位、必须同时含大写与小写字母（登录时不做强度校验，只校验哈希）。 */
export const passwordPolicySchema = z.string()
  .min(6, `新密码长度至少 6 位（${PASSWORD_POLICY_HINT}）`)
  .max(128, '新密码长度不能超过 128 位')
  .regex(/[a-z]/, '新密码必须包含小写字母')
  .regex(/[A-Z]/, '新密码必须包含大写字母')
