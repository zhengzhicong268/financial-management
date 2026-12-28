/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { AuthUser, ManagedAccount, PublicAccount, UserRole } from '@/types'

const SESSION_KEY = 'mingxi-current-user-v1'
const ACCOUNTS_KEY = 'mingxi-accounts-v1'

interface DemoAccount {
  id: string
  username: string
  password: string
  name: string
  role: UserRole
  description: string
}

export const demoAccounts: DemoAccount[] = [
  { id: 'u-employee', username: 'employee', password: '123456', name: '林知夏', role: 'employee', description: '提交自己的发票、费用与报销' },
  { id: 'u-finance', username: 'finance', password: '123456', name: '周予安', role: 'finance', description: '审批、报销统计与线下打款登记' },
  { id: 'u-boss', username: 'boss', password: '123456', name: '陈明远', role: 'boss', description: '审批、报销统计与团队账号管理' },
  { id: 'u-hr', username: 'hr', password: '123456', name: '顾清岚', role: 'hr', description: '维护员工账号与人员信息' },
  { id: 'u-admin', username: 'admin', password: '123456', name: '开发管理员', role: 'admin', description: '最高权限，管理全部账号与开发测试' },
]

export const roleLabels: Record<UserRole, string> = {
  employee: '员工',
  finance: '财务',
  boss: 'BOSS',
  hr: '人事',
  admin: '最高管理员',
}

export interface AccountInput {
  username: string
  name: string
  password: string
  role: UserRole
}

export interface AccountUpdates {
  name?: string
  role?: UserRole
  password?: string
  active?: boolean
}

interface OperationResult {
  success: boolean
  message?: string
}

interface AuthContextValue {
  user: AuthUser | null
  accounts: PublicAccount[]
  login: (username: string, password: string) => OperationResult
  logout: () => void
  createAccount: (input: AccountInput) => OperationResult
  updateAccount: (id: string, updates: AccountUpdates) => OperationResult
  manageableRoles: UserRole[]
  roleLabel: string
  canManageAccounts: boolean
  canViewReimbursementStats: boolean
}

const AuthContext = createContext<AuthContextValue | null>(null)

function toAuthUser(account: ManagedAccount): AuthUser {
  return { id: account.id, username: account.username, name: account.name, role: account.role }
}

function toPublicAccount(account: ManagedAccount): PublicAccount {
  const result = { ...account } as Partial<ManagedAccount>
  delete result.password
  return result as PublicAccount
}

function initialAccounts(): ManagedAccount[] {
  return demoAccounts.map((account) => ({
    id: account.id,
    username: account.username,
    password: account.password,
    name: account.name,
    role: account.role,
    active: true,
    createdAt: '2026-12-29T00:00:00.000Z',
  }))
}

function loadAccounts(): ManagedAccount[] {
  try {
    const saved = localStorage.getItem(ACCOUNTS_KEY)
    if (saved) {
      const parsed = JSON.parse(saved) as ManagedAccount[]
      if (Array.isArray(parsed) && parsed.some((item) => item.role === 'admin')) return parsed
    }
  } catch {
    // Use the development accounts when local storage is unavailable or invalid.
  }
  return initialAccounts()
}

function loadStoredUser(): AuthUser | null {
  try {
    const saved = localStorage.getItem(SESSION_KEY) || sessionStorage.getItem(SESSION_KEY)
    if (!saved) return null
    const parsed = JSON.parse(saved) as AuthUser
    const account = loadAccounts().find((item) => item.id === parsed.id && item.username === parsed.username && item.active)
    return account ? toAuthUser(account) : null
  } catch {
    return null
  }
}

export function manageableRolesFor(user: AuthUser | null): UserRole[] {
  if (!user) return []
  if (user.role === 'admin') return ['employee', 'finance', 'hr', 'boss', 'admin']
  if (user.role === 'boss') return ['employee', 'finance', 'hr']
  if (user.role === 'hr') return ['employee']
  return []
}

export function canViewAccountInManagement(user: AuthUser, account: PublicAccount | ManagedAccount): boolean {
  if (user.role === 'admin') return true
  if (user.role === 'boss') return account.role !== 'admin'
  if (user.role === 'hr') return account.role === 'employee' || account.id === user.id
  return false
}

export function canManageAccountTarget(user: AuthUser | null, account: PublicAccount): boolean {
  if (!user || account.id === user.id) return false
  if (user.role === 'admin') return true
  if (user.role === 'boss') return ['employee', 'finance', 'hr'].includes(account.role)
  if (user.role === 'hr') return account.role === 'employee'
  return false
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [storedAccounts, setStoredAccounts] = useState<ManagedAccount[]>(loadAccounts)
  const [sessionUser, setSessionUser] = useState<AuthUser | null>(loadStoredUser)
  const user = useMemo(() => {
    if (!sessionUser) return null
    const account = storedAccounts.find((item) => item.id === sessionUser.id)
    return account?.active ? toAuthUser(account) : null
  }, [sessionUser, storedAccounts])

  useEffect(() => {
    try {
      localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(storedAccounts))
    } catch {
      // Keep accounts in memory when browser storage is unavailable.
    }
  }, [storedAccounts])

  const login = useCallback((username: string, password: string): OperationResult => {
    const account = storedAccounts.find((item) => item.username === username.trim().toLowerCase())
    if (!account || account.password !== password) return { success: false, message: '账号或密码不正确，请检查后再试。' }
    if (!account.active) return { success: false, message: '该账号已停用，请联系 BOSS、人事或 admin 管理员。' }
    const nextUser = toAuthUser(account)
    setSessionUser(nextUser)
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(nextUser))
    } catch {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(nextUser))
    }
    return { success: true }
  }, [storedAccounts])

  const logout = useCallback(() => {
    setSessionUser(null)
    localStorage.removeItem(SESSION_KEY)
    sessionStorage.removeItem(SESSION_KEY)
  }, [])

  const createAccount = useCallback((input: AccountInput): OperationResult => {
    if (!user || !manageableRolesFor(user).includes(input.role)) return { success: false, message: '当前身份不能创建这种角色的账号。' }
    const username = input.username.trim().toLowerCase()
    const name = input.name.trim()
    if (!/^[a-zA-Z][a-zA-Z0-9._-]{2,31}$/.test(username)) return { success: false, message: '账号需以字母开头，使用 3～32 位字母、数字、点、下划线或短横线。' }
    if (!name) return { success: false, message: '请填写用户真实姓名。' }
    if (input.password.length < 6) return { success: false, message: '密码至少需要 6 位。' }
    if (storedAccounts.some((item) => item.username.toLowerCase() === username)) return { success: false, message: '该登录账号已经存在，请换一个。' }

    const account: ManagedAccount = {
      id: `u-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      username,
      password: input.password,
      name,
      role: input.role,
      active: true,
      createdAt: new Date().toISOString(),
    }
    setStoredAccounts((current) => [...current, account])
    return { success: true }
  }, [storedAccounts, user])

  const updateAccount = useCallback((id: string, updates: AccountUpdates): OperationResult => {
    const target = storedAccounts.find((item) => item.id === id)
    if (!target) return { success: false, message: '没有找到该账号。' }
    if (!canManageAccountTarget(user, target)) return { success: false, message: '当前身份无权修改这个账号，或不能在此修改自己。' }

    const nextRole = updates.role ?? target.role
    const nextActive = updates.active ?? target.active
    if (updates.role && !manageableRolesFor(user).includes(updates.role)) return { success: false, message: '当前身份不能授予这种角色。' }
    if (target.role === 'admin' && (nextRole !== 'admin' || !nextActive)) {
      const activeAdmins = storedAccounts.filter((item) => item.role === 'admin' && item.active).length
      if (activeAdmins <= 1) return { success: false, message: '至少需要保留一个启用状态的最高管理员。' }
    }
    const name = (updates.name ?? target.name).trim()
    if (!name) return { success: false, message: '姓名不能为空。' }
    if (updates.password && updates.password.length < 6) return { success: false, message: '新密码至少需要 6 位。' }

    setStoredAccounts((current) => current.map((item) => item.id === id ? {
      ...item,
      name,
      role: nextRole,
      active: nextActive,
      password: updates.password || item.password,
    } : item))
    return { success: true }
  }, [storedAccounts, user])

  const accounts = useMemo(() => storedAccounts.map(toPublicAccount), [storedAccounts])
  const value = useMemo<AuthContextValue>(() => ({
    user,
    accounts,
    login,
    logout,
    createAccount,
    updateAccount,
    manageableRoles: manageableRolesFor(user),
    roleLabel: user ? roleLabels[user.role] : '',
    canManageAccounts: Boolean(user && ['boss', 'hr', 'admin'].includes(user.role)),
    canViewReimbursementStats: Boolean(user && ['finance', 'boss', 'admin'].includes(user.role)),
  }), [user, accounts, login, logout, createAccount, updateAccount])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used within AuthProvider')
  return context
}
