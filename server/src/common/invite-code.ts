import { randomInt } from 'node:crypto'

// 排除容易混淆的 0/O/1/I 等字符，方便通过电话或微信口头传达
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function generateInviteCode(length = 10): string {
  let out = ''
  for (let i = 0; i < length; i++) out += ALPHABET[randomInt(0, ALPHABET.length)]
  return out
}
