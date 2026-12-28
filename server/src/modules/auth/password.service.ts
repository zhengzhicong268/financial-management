import { Injectable } from '@nestjs/common'
import argon2 from 'argon2'

@Injectable()
export class PasswordService {
  hash(password: string) {
    return argon2.hash(password, { type: argon2.argon2id })
  }

  verify(hash: string, password: string) {
    return argon2.verify(hash, password)
  }
}
