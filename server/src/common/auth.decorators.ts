import { SetMetadata } from '@nestjs/common'
import type { ApiRole } from './auth.types'

export const PUBLIC_ROUTE = Symbol('public-route')
export const ROLE_METADATA = Symbol('required-roles')

export const Public = () => SetMetadata(PUBLIC_ROUTE, true)
export const Roles = (...roles: ApiRole[]) => SetMetadata(ROLE_METADATA, roles)
