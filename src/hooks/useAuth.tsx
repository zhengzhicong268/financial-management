/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import type { AuthUser, UserRole } from '@/types'

const SESSION_KEY = 'mingxi-current-user-v1'

interface DemoAccount extends AuthUser {
  password: string
  description: string
}

export const demoAccounts: DemoAccount[] = [
  { id: 'u-employee', username: 'employee', password: '123456', name: '林知夏', role: 'employee', description: '提交自己的发票、费用与报销' },
  { id: 'u-finance', username: 'finance', password: '123456', name: '周予安', role: 'finance', description: '审批、报销统计与线下打款登记' },
  { id: 'u-boss', username: 'boss', password: '123456', name: '陈明远', role: 'boss', description: '审批并查看全公司报销统计' },
]

interface AuthContextValue {
  user: AuthUser | null
  login: (username: string, password: string) => { success: boolean; message?: string }
  logout: () => void
  roleLabel: string
  canViewReimbursementStats: boolean
}

const AuthContext = createContext<AuthContextValue | null>(null)

export const roleLabels: Record<UserRole, string> = {
  employee: '员工',
  finance: '财务',
  boss: 'BOSS',
}

function loadUser(): AuthUser | null {
  try {
    const saved = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY)
    if (!saved) return null
    const parsed = JSON.parse(saved) as AuthUser
    const account = demoAccounts.find((item) => item.id === parsed.id && item.username === parsed.username)
    return account ? { id: account.id, username: account.username, name: account.name, role: account.role } : null
  } catch {
    return null
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(loadUser)

  const login = useCallback((username: string, password: string) => {
    const account = demoAccounts.find((item) => item.username === username.trim().toLowerCase())
    if (!account || account.password !== password) return { success: false, message: '账号或密码不正确，请使用下方演示账号登录。' }
    const nextUser: AuthUser = { id: account.id, username: account.username, name: account.name, role: account.role }
    setUser(nextUser)
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(nextUser))
    } catch {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(nextUser))
    }
    return { success: true }
  }, [])

  const logout = useCallback(() => {
    setUser(null)
    localStorage.removeItem(SESSION_KEY)
    sessionStorage.removeItem(SESSION_KEY)
  }, [])

  const value = useMemo<AuthContextValue>(() => ({
    user,
    login,
    logout,
    roleLabel: user ? roleLabels[user.role] : '',
    canViewReimbursementStats: user?.role === 'finance' || user?.role === 'boss',
  }), [user, login, logout])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used within AuthProvider')
  return context
}
