export const PASSWORD_POLICY_HINT = '至少 6 位，且同时包含大写和小写字母'

export function passwordPolicyError(password: string): string | null {
  if (password.length < 6 || password.length > 128) return `密码长度需为 6 到 128 位（${PASSWORD_POLICY_HINT}）`
  if (!/[a-z]/.test(password)) return '密码必须包含小写字母'
  if (!/[A-Z]/.test(password)) return '密码必须包含大写字母'
  return null
}
