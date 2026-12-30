export type ApiRole = 'employee' | 'finance' | 'boss' | 'hr' | 'admin'

export interface AuthContext {
  sessionId: string
  userId: string
  membershipId: string
  companyId: string
  username: string
  name: string
  role: ApiRole
  companyName: string
  departmentId?: string | null
  isDepartmentManager?: boolean
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext
    requestId?: string
  }
}
