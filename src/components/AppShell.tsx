import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { Banknote, Bell, Building2, ChartColumnIncreasing, Gauge, ChevronDown, ChevronRight, CircleDollarSign, Download, FileCog, FileSpreadsheet, FileText, FolderKanban, KeyRound, Landmark, LayoutDashboard, LogOut, Menu, MessageSquarePlus, Plus, ReceiptText, Search, Settings2, SlidersHorizontal, Star, UserPlus, UserRound, UsersRound, Wallet, WalletCards, Wrench, X } from 'lucide-react'
import { BrandMark } from '@/components/shared'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useFinance } from '@/hooks/useFinanceData'
import { useImeInput } from '@/hooks/useImeInput'
import { useAuth } from '@/hooks/useAuth'
import { apiRequest } from '@/lib/api'
import ChangePasswordDialog from '@/components/ChangePasswordDialog'
import FeedbackDialog from '@/components/FeedbackDialog'
import { PwaInstallNavButton } from '@/components/PwaInstallCard'
import ClientUpdateBanner from '@/components/ClientUpdateBanner'
import { cn, } from '@/lib/utils'
import { money, monthLabel, currentMonth } from '@/lib/finance'
import { toast } from 'sonner'

interface NavItemDef {
  to: string
  label: string
  icon: typeof LayoutDashboard
  managerOnly?: boolean
  companyOnly?: boolean
  businessOnly?: boolean
  budgetOnly?: boolean
  payrollNav?: boolean
  managementOnly?: boolean
  repairOnly?: boolean
}

const navigation: NavItemDef[] = [
  { to: '/', label: '财务总览', icon: LayoutDashboard },
  { to: '/invoices', label: '发票管理', icon: FileText },
  { to: '/expenses', label: '费用记录', icon: WalletCards },
  { to: '/reimbursements', label: '报销管理', icon: ReceiptText },
  { to: '/reimbursement-stats', label: '报销统计', icon: ChartColumnIncreasing, managerOnly: true },
  { to: '/projects', label: '项目预算', icon: FolderKanban, companyOnly: true, businessOnly: true },
  { to: '/budgets', label: '预算管理', icon: Gauge, budgetOnly: true },
  { to: '/requests', label: '申请与借款', icon: Wallet, businessOnly: true },
  { to: '/cashflow', label: '收支台账', icon: Landmark, companyOnly: true, businessOnly: true },
  { to: '/partners', label: '往来与付款', icon: Building2, companyOnly: true, businessOnly: true },
  { to: '/vouchers', label: '记账凭证', icon: FileSpreadsheet, companyOnly: true, businessOnly: true },
  { to: '/payroll', label: '薪酬核算', icon: Banknote, payrollNav: true, businessOnly: true },
  { to: '/reports', label: '报表分析', icon: CircleDollarSign },
  { to: '/accounts', label: '账号管理', icon: UsersRound, managementOnly: true },
  { to: '/repairs', label: '数据修正', icon: FileCog, repairOnly: true },
  { to: '/tools', label: '票据工具', icon: Wrench },
  { to: '/settings', label: '设置与规划', icon: Settings2 },
]

const navGroups: Array<{ key: string; label: string; paths: string[] }> = [
  { key: 'expense', label: '报销与票据', paths: ['/invoices', '/expenses', '/reimbursements', '/reimbursement-stats', '/requests'] },
  { key: 'budget', label: '预算与资金', paths: ['/budgets', '/projects', '/cashflow', '/partners'] },
  { key: 'accounting', label: '核算与分析', paths: ['/vouchers', '/payroll', '/reports'] },
  { key: 'system', label: '组织与工具', paths: ['/accounts', '/repairs', '/tools', '/settings'] },
]

const MAX_FAVORITES = 8

function readLocalList(key: string): string[] {
  if (!key) return []
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) || '[]')
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function writeLocalList(key: string, value: string[]) {
  if (!key) return
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // 隐私模式或存储满时仅保留当前会话状态
  }
}

interface NavPrefsState {
  key: string
  pathname: string
  favorites: string[]
  collapsed: string[]
}

function readNavPrefs(favKey: string, collapseKey: string, pathname: string, current?: NavPrefsState): NavPrefsState {
  const baseFavorites = current ? current.favorites : readLocalList(favKey)
  const baseCollapsed = current ? current.collapsed : readLocalList(collapseKey)
  const activeGroup = navGroups.find((group) => group.paths.includes(pathname))
  return {
    key: favKey,
    pathname,
    favorites: baseFavorites,
    collapsed: activeGroup ? baseCollapsed.filter((key) => key !== activeGroup.key) : baseCollapsed,
  }
}

export default function AppShell() {
  const { invoices, expenses, reimbursements, settings } = useFinance()
  const { user, roleLabel, logout, canViewReimbursementStats, canManageAccounts } = useAuth()
  const canViewRepairs = Boolean(user && ['admin', 'finance', 'boss'].includes(user.role))
  const isCompanyViewer = Boolean(user && ['finance', 'boss', 'admin'].includes(user.role))
  const isAdmin = user?.role === 'admin'
  const canViewBudgets = Boolean(user && (['finance', 'boss'].includes(user.role) || user.isDepartmentManager))
  const navItems = navigation.filter((item) => (!('budgetOnly' in item && item.budgetOnly) || canViewBudgets) && (!item.managerOnly || (canViewReimbursementStats && !isAdmin)) && (!item.managementOnly || canManageAccounts) && (!('repairOnly' in item && item.repairOnly) || canViewRepairs) && (!('companyOnly' in item && item.companyOnly) || isCompanyViewer) && (!('businessOnly' in item && item.businessOnly) || !isAdmin)).map((item) => ('payrollNav' in item && item.payrollNav && user?.role !== 'finance' && user?.role !== 'boss' ? { ...item, label: '个人工资核算' } : item))
  const location = useLocation()
  const favStorageKey = `mingxi-nav-favorites:${user?.id || 'anon'}`
  const collapseStorageKey = `mingxi-nav-collapsed:${user?.id || 'anon'}`
  const [navPrefs, setNavPrefs] = useState(() => readNavPrefs(favStorageKey, collapseStorageKey, location.pathname))
  const [favDialogOpen, setFavDialogOpen] = useState(false)
  const [favDraft, setFavDraft] = useState<string[]>([])

  if (navPrefs.key !== favStorageKey || navPrefs.pathname !== location.pathname) {
    const userChanged = navPrefs.key !== favStorageKey
    setNavPrefs(readNavPrefs(favStorageKey, collapseStorageKey, location.pathname, userChanged ? undefined : navPrefs))
  }

  const favorites = navPrefs.favorites
  const collapsedGroups = navPrefs.collapsed

  const toggleGroup = (key: string) => {
    const next = collapsedGroups.includes(key) ? collapsedGroups.filter((item) => item !== key) : [...collapsedGroups, key]
    writeLocalList(collapseStorageKey, next)
    setNavPrefs({ ...navPrefs, collapsed: next })
  }

  const toggleFavorite = (to: string) => {
    if (!favorites.includes(to) && favorites.length >= MAX_FAVORITES) {
      toast.warning(`最多设置 ${MAX_FAVORITES} 个常用功能，请先移除一个`)
      return
    }
    const next = favorites.includes(to) ? favorites.filter((item) => item !== to) : [...favorites, to]
    writeLocalList(favStorageKey, next)
    setNavPrefs({ ...navPrefs, favorites: next })
  }

  const openFavoriteDialog = () => {
    setFavDraft(favorites.filter((to) => navItems.some((item) => item.to === to)))
    setFavDialogOpen(true)
  }

  const toggleDraftFavorite = (to: string) => {
    setFavDraft((prev) => {
      if (prev.includes(to)) return prev.filter((item) => item !== to)
      if (prev.length >= MAX_FAVORITES) {
        toast.warning(`最多选择 ${MAX_FAVORITES} 个常用功能`)
        return prev
      }
      return [...prev, to]
    })
  }

  const saveFavorites = () => {
    writeLocalList(favStorageKey, favDraft)
    setNavPrefs({ ...navPrefs, favorites: favDraft })
    setFavDialogOpen(false)
    toast.success(favDraft.length ? `已保存 ${favDraft.length} 个常用功能` : '已清空常用功能')
  }

  const [mobileOpen, setMobileOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [noticesOpen, setNoticesOpen] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [query, setQuery] = useState('')
  const imeSearch = useImeInput(query, setQuery)
  const navigate = useNavigate()
  const canReviewRequests = Boolean(user && ['hr', 'admin'].includes(user.role))
  const [pendingRequests, setPendingRequests] = useState<Array<{ id: string; username: string; name: string; note: string }>>([])
  interface AppNotice { id: string; title: string; body: string; link: string; read: boolean }
  const [appNotices, setAppNotices] = useState<{ unreadCount: number; items: AppNotice[] }>({ unreadCount: 0, items: [] })
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const loadAppNotices = useCallback(async () => {
    try { setAppNotices(await apiRequest<{ unreadCount: number; items: AppNotice[] }>('/notifications')) } catch { /* 网络波动忽略 */ }
  }, [])
  useEffect(() => {
    const kickoff = window.setTimeout(() => { void loadAppNotices() }, 0)
    const listener = () => { void loadAppNotices() }
    window.addEventListener('mingxi:refresh-notifications', listener)
    const timer = window.setInterval(listener, 45000)
    return () => { window.clearTimeout(kickoff); window.removeEventListener('mingxi:refresh-notifications', listener); window.clearInterval(timer) }
  }, [loadAppNotices, user?.id])

  const loadPendingRequests = useCallback(async () => {
    if (!canReviewRequests) return
    try {
      const rows = await apiRequest<Array<{ id: string; username: string; name: string; note: string }>>('/account-requests?status=PENDING')
      setPendingRequests(rows)
    } catch { /* 网络波动时保留上次结果 */ }
  }, [canReviewRequests])

  useEffect(() => {
    if (!canReviewRequests) return
    const kickoff = window.setTimeout(() => { void loadPendingRequests() }, 0)
    const listener = () => { void loadPendingRequests() }
    window.addEventListener('mingxi:refresh-account-requests', listener)
    const timer = window.setInterval(() => { void loadPendingRequests() }, 45000)
    return () => {
      window.clearTimeout(kickoff)
      window.removeEventListener('mingxi:refresh-account-requests', listener)
      window.clearInterval(timer)
    }
  }, [canReviewRequests, loadPendingRequests])

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setSearchOpen(true)
      }
    }
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  const results = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    if (!normalized) return []
    const invoiceResults = invoices.filter((item) => `${item.sellerName}${item.number}${item.notes}${item.creatorName || ''}`.toLowerCase().includes(normalized)).slice(0, 4).map((item) => ({ id: item.id, title: item.sellerName, subtitle: `发票 · ${item.number} · ${money(item.amount)}${item.creatorName ? ` · ${item.creatorName}` : ''}`, to: `/invoices?q=${encodeURIComponent(item.number)}` }))
    const expenseResults = expenses.filter((item) => `${item.title}${item.vendor}${item.category}${item.ownerName || ''}`.toLowerCase().includes(normalized)).slice(0, 4).map((item) => ({ id: item.id, title: item.title, subtitle: `费用 · ${item.category} · ${money(item.amount)}${item.ownerName ? ` · ${item.ownerName}` : ''}`, to: `/expenses?q=${encodeURIComponent(item.title)}` }))
    const reimbursementResults = reimbursements.filter((item) => `${item.title}${item.claimant}${item.status}`.toLowerCase().includes(normalized)).slice(0, 4).map((item) => ({ id: item.id, title: item.title, subtitle: `报销 · ${item.claimant} · ${item.status}`, to: `/reimbursements?q=${encodeURIComponent(item.title)}` }))
    return [...invoiceResults, ...expenseResults, ...reimbursementResults].slice(0, 8)
  }, [query, invoices, expenses, reimbursements])

  const pending = reimbursements.filter((item) => ['审批中', '待打款'].includes(item.status))
  const issueCount = invoices.filter((item) => item.buyerTaxId && item.buyerTaxId !== settings.taxId).length
  // 财务预算/异常提醒受 reminderEnabled 控制；人事待审核账号申请属于人事岗位待办，独立计入角标
  const unreadAppNotices = appNotices.items.filter((item) => !item.read)
  const noticeCount = (settings.reminderEnabled ? pending.length + issueCount : 0) + (canReviewRequests ? pendingRequests.length : 0) + unreadAppNotices.length

  const renderNavItem = (item: (typeof navItems)[number], keyPrefix = 'nav') => {
    const Icon = item.icon
    const isFav = favorites.includes(item.to)
    return (
      <div key={`${keyPrefix}-${item.to}`} className="group relative">
        <NavLink
          to={item.to}
          end={item.to === '/'}
          onClick={() => setMobileOpen(false)}
          className={({ isActive }) => cn('flex min-h-9 items-center gap-2.5 rounded-lg py-1.5 pl-3 pr-9 text-sm font-medium text-[#c2d0c8] transition-colors hover:bg-white/[0.07] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b7dfc5]', isActive && 'bg-white/[0.12] text-white')}
        >
          <Icon className="size-4 shrink-0 opacity-90" strokeWidth={1.8} />
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          {item.to === '/reimbursements' && pending.length > 0 && <span className="rounded-full bg-[#e8a582] px-1.5 py-0.5 text-[11px] font-semibold leading-none text-[#183a2e]">{pending.length}</span>}
        </NavLink>
        <button
          type="button"
          aria-pressed={isFav}
          aria-label={isFav ? `取消常用 ${item.label}` : `设为常用 ${item.label}`}
          title={isFav ? '取消常用' : '设为常用'}
          onClick={(event) => { event.preventDefault(); toggleFavorite(item.to) }}
          className={cn('absolute right-1.5 top-1/2 flex size-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-[#9ab3a6] transition hover:bg-white/10 hover:text-[#f3d27a] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b7dfc5]', isFav ? 'text-[#f3d27a] opacity-100' : 'opacity-50 group-hover:opacity-100')}
        >
          <Star className={cn('size-3.5', isFav && 'fill-current')} />
        </button>
      </div>
    )
  }

  const visibleFavorites = favorites.map((to) => navItems.find((item) => item.to === to)).filter((item): item is (typeof navItems)[number] => Boolean(item))
  const homeItem = navItems.find((item) => item.to === '/')
  const groupedItems = navGroups.map((group) => ({
    ...group,
    items: group.paths.map((to) => navItems.find((item) => item.to === to)).filter((item): item is (typeof navItems)[number] => Boolean(item)),
  })).filter((group) => group.items.length > 0)

  const navContent = (instance: string) => (
    <>
      <div className="flex h-14 shrink-0 items-center gap-3 px-5">
        <BrandMark className="size-8 text-[#b7dfc5]" />
        <div>
          <div className="font-display text-base font-semibold tracking-wide text-[#f4f8f5]">明晰财务</div>
          <div className="mt-0.5 text-[11px] text-[#a9bbb1]">让每一笔费用清晰有据</div>
        </div>
      </div>
      <nav className="sidebar-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-3 pb-3" aria-label="主导航">
        {homeItem && <div className="mb-1">{renderNavItem(homeItem)}</div>}

        <div className="mb-2 rounded-xl border border-white/[0.08] bg-white/[0.03] p-1.5" data-testid="nav-favorites">
          <div className="flex h-7 items-center justify-between px-1.5">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-[#d6e5dc]"><Star className="size-3.5 text-[#f3d27a]" />常用功能{visibleFavorites.length > 0 && <span className="font-normal text-[#8ea89a]">{visibleFavorites.length}/{MAX_FAVORITES}</span>}</span>
            <button type="button" aria-label="自定义常用功能" onClick={openFavoriteDialog} className="flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-[#a9c5b4] hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b7dfc5]"><SlidersHorizontal className="size-3" />自定义</button>
          </div>
          {visibleFavorites.length > 0 ? (
            <div className="mt-0.5 space-y-0.5">{visibleFavorites.map((item) => renderNavItem(item, 'fav'))}</div>
          ) : (
            <button type="button" onClick={openFavoriteDialog} className="mt-0.5 flex w-full cursor-pointer items-center justify-between rounded-lg px-2 py-2 text-left text-xs text-[#93ada0] transition-colors hover:bg-white/5 hover:text-[#d6e5dc] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b7dfc5]">
              <span>把高频菜单固定到这里</span>
              <Plus className="size-3.5 shrink-0" />
            </button>
          )}
        </div>

        {groupedItems.map((group) => {
          const collapsed = collapsedGroups.includes(group.key)
          return (
            <div key={group.key} className="mb-0.5">
              <button
                type="button"
                aria-expanded={!collapsed}
                aria-controls={`nav-group-${group.key}-${instance}`}
                onClick={() => toggleGroup(group.key)}
                className="flex h-7 w-full cursor-pointer items-center justify-between rounded-md px-3 text-xs font-medium tracking-wider text-[#93b1a1] transition-colors hover:bg-white/5 hover:text-[#d6e5dc] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b7dfc5]"
              >
                <span>{group.label}</span>
                <ChevronDown className={cn('size-3.5 transition-transform duration-150', collapsed && '-rotate-90')} />
              </button>
              {!collapsed && <div id={`nav-group-${group.key}-${instance}`} className="mt-0.5 space-y-0.5">{group.items.map((item) => renderNavItem(item, `nav-${instance}`))}</div>}
            </div>
          )
        })}
      </nav>
      <div className="mt-auto shrink-0 px-4 pb-3 pt-1">
        <div className="space-y-1.5 [&>div]:mb-0 [&_button]:min-h-8 [&_button]:rounded-lg [&_button]:text-xs [&_svg]:size-3.5">
          <Link to="/download" onClick={() => setMobileOpen(false)} className="flex min-h-8 w-full items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.05] px-3 text-xs font-medium text-[#d9e7de] transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b7dfc5]"><Download className="size-3.5 shrink-0" />下载客户端安装包</Link>
          <PwaInstallNavButton />
        </div>
        <div className="mt-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2">
          <div className="flex items-center gap-2 truncate text-xs font-medium text-[#d9e7de]" title={`${settings.companyName} · ${settings.taxId}`}><Building2 className="size-3.5 shrink-0" /><span className="truncate">{settings.companyName}</span></div>
          <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-[#b7dfc5]"><span className="size-1.5 rounded-full bg-[#8dcaa3]" />数据库已连接 · 实时保存</div>
        </div>
      </div>
    </>
  )

  return (
    <div className="min-h-[100dvh] bg-[#f5f7f6]">
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-60 flex-col bg-[#153c2e] lg:flex">{navContent('desktop')}</aside>
      {mobileOpen && <button type="button" aria-label="关闭导航" onClick={() => setMobileOpen(false)} className="fixed inset-0 z-30 cursor-pointer bg-[#10271f]/45 lg:hidden" />}
      <aside className={cn('fixed inset-y-0 left-0 z-40 flex w-64 -translate-x-full flex-col bg-[#153c2e] transition-transform duration-200 lg:hidden', mobileOpen && 'translate-x-0')}>
        <button type="button" onClick={() => setMobileOpen(false)} aria-label="关闭菜单" className="absolute right-3 top-4 z-10 flex size-11 cursor-pointer items-center justify-center rounded-lg text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"><X className="size-5" /></button>
        {navContent('mobile')}
      </aside>
      <div className="lg:pl-60">
        <header className="sticky top-0 z-10 flex h-20 items-center justify-between border-b border-[#dfe6e1] bg-[#f5f7f6]/95 px-4 backdrop-blur-sm md:px-8">
          <div className="flex min-w-0 items-center gap-2">
            <button type="button" onClick={() => setMobileOpen(true)} aria-label="打开导航" className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"><Menu className="size-5" /></button>
            <div className="hidden md:block">
              <div className="text-sm font-medium text-ink">{monthLabel(currentMonth())}</div>
              <div className="mt-0.5 text-xs text-muted-foreground">财务工作空间</div>
            </div>
          </div>
          <div className="flex items-center gap-1 md:gap-2">
            <button type="button" onClick={() => setSearchOpen(true)} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-transparent px-2.5 text-sm text-muted-foreground transition-colors hover:border-border hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-w-56 md:justify-between md:border-border md:bg-white/70 md:px-3">
              <span className="flex items-center gap-2"><Search className="size-4" /><span className="hidden md:inline">搜索发票、费用或报销</span></span>
              <kbd className="hidden rounded border border-border bg-[#f5f7f6] px-1.5 py-0.5 font-sans text-xs text-muted-foreground md:inline">Ctrl K</kbd>
            </button>
            <button type="button" onClick={() => { void loadPendingRequests(); void loadAppNotices(); setNoticesOpen(true) }} aria-label={`待办提醒 ${noticeCount} 条`} className="relative flex size-11 cursor-pointer items-center justify-center rounded-lg text-ink hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Bell className="size-[19px]" />
              {noticeCount > 0 && <span className="absolute right-1.5 top-1.5 flex min-w-4 items-center justify-center rounded-full bg-[#d67c57] px-1 text-[10px] font-semibold leading-4 text-white">{noticeCount > 99 ? '99+' : noticeCount}</span>}
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" aria-label={`当前用户 ${user?.name || ''}，${roleLabel}，打开账号菜单`} className="ml-1 flex min-h-11 cursor-pointer items-center gap-2 rounded-xl px-1.5 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-2">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#dfece4] font-display text-sm font-semibold text-primary ring-1 ring-[#c9dacf]">{user?.name.slice(0, 1)}</span>
                  <span className="block"><span className="block max-w-16 truncate text-sm font-medium text-ink sm:max-w-none">{user?.name}</span><span className="mt-0.5 hidden text-xs text-muted-foreground sm:block">{roleLabel} · 数据库账号</span></span>
                  <ChevronDown className="hidden size-3.5 text-muted-foreground sm:block" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuLabel><span className="block text-sm text-ink">{user?.name}</span><span className="mt-1 block text-xs font-normal text-muted-foreground">@{user?.username} · {roleLabel}</span></DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => navigate('/settings')} className="min-h-11 cursor-pointer"><UserRound />个人与企业设置</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setPasswordOpen(true)} className="min-h-11 cursor-pointer"><KeyRound />修改密码</DropdownMenuItem>
                <DropdownMenuItem onClick={() => window.dispatchEvent(new CustomEvent('mingxi:check-client-update'))} className="min-h-11 cursor-pointer"><Download />检查客户端更新</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setFeedbackOpen(true)} className="min-h-11 cursor-pointer"><MessageSquarePlus />意见与问题反馈</DropdownMenuItem>
                <DropdownMenuItem onClick={() => { void logout().finally(() => navigate('/login', { replace: true })) }} className="min-h-11 cursor-pointer text-rose-700 focus:text-rose-700"><LogOut />退出登录</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1600px] px-4 py-6 md:px-8 md:py-8"><Outlet /></main>
        <ClientUpdateBanner />
      </div>

      <Dialog open={searchOpen} onOpenChange={setSearchOpen}>
        <DialogContent className="top-[15%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl">
          <DialogHeader className="border-b border-border p-5 pb-4">
            <DialogTitle className="font-display">全局搜索</DialogTitle>
            <DialogDescription>支持搜索人员姓名（归属人/报销人）、公司名、发票号码、费用用途或报销单。</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-3 border-b border-border px-5"><Search className="size-5 text-muted-foreground" /><input autoFocus {...imeSearch} placeholder="输入人名、公司名或票号关键词" className="h-14 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground" /></div>
          <div className="max-h-80 overflow-y-auto p-2">
            {!query && <p className="px-3 py-8 text-center text-sm text-muted-foreground">例如：林知夏、云枢、差旅、发票号码</p>}
            {query && results.length === 0 && <p className="px-3 py-8 text-center text-sm text-muted-foreground">没有找到相关记录，请换个关键词。</p>}
            {results.map((result) => <button key={result.id} type="button" onClick={() => { navigate(result.to); setSearchOpen(false); setQuery('') }} className="flex min-h-16 w-full cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span><span className="block text-sm font-medium text-ink">{result.title}</span><span className="mt-1 block break-all text-xs text-muted-foreground">{result.subtitle}</span></span><ChevronRight className="ml-3 size-4 shrink-0 text-muted-foreground" /></button>)}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={noticesOpen} onOpenChange={setNoticesOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle className="font-display">待办与风险提醒</DialogTitle><DialogDescription>根据当前台账自动生成，不会替代人工复核。</DialogDescription></DialogHeader>
          <div className="space-y-2">
            {unreadAppNotices.length > 0 && (
              <div className="space-y-2 rounded-xl border border-[#c9dfd0] bg-[#f1f7f3] p-3" data-testid="app-notice-list">
                <div className="flex items-center justify-between text-xs font-semibold text-primary"><span>业务消息通知（{unreadAppNotices.length} 条未读）</span><button type="button" className="underline" onClick={() => { void apiRequest('/notifications/read', { method: 'POST', body: {} }).then(() => loadAppNotices()) }}>全部标为已读</button></div>
                {unreadAppNotices.map((n) => (
                  <button type="button" key={n.id} onClick={() => { void apiRequest('/notifications/read', { method: 'POST', body: { ids: [n.id] } }).then(() => loadAppNotices()); if (n.link) navigate(n.link); setNoticesOpen(false) }} className="block w-full cursor-pointer rounded-lg bg-white p-3 text-left hover:bg-accent">
                    <span className="block text-sm font-medium text-ink">{n.title}</span><span className="mt-1 block text-xs text-muted-foreground">{n.body || '点击查看详情'}</span>
                  </button>
                ))}
              </div>
            )}
            {canReviewRequests && pendingRequests.length > 0 && (
              <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/60 p-3" data-testid="hr-request-notices">
                <div className="text-xs font-semibold text-amber-900">人事待办 · 有 {pendingRequests.length} 条注册申请待审核</div>
                {pendingRequests.map((item) => (
                  <button type="button" key={item.id} onClick={() => { window.dispatchEvent(new CustomEvent('mingxi:refresh-account-requests')); navigate('/accounts'); setNoticesOpen(false) }} className="flex min-h-16 w-full cursor-pointer items-center gap-3 rounded-lg bg-white p-3 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <UserPlus className="size-5 shrink-0 text-amber-700" />
                    <span className="min-w-0 flex-1"><span className="block text-sm font-medium text-ink">{item.name} 申请加入公司</span><span className="mt-1 block break-all text-xs text-muted-foreground">@{item.username}{item.note ? ` · ${item.note}` : ''} · 点击前往人事审核</span></span>
                  </button>
                ))}
              </div>
            )}
            {pending.map((item) => <button type="button" key={item.id} onClick={() => { navigate(`/reimbursements?q=${encodeURIComponent(item.title)}`); setNoticesOpen(false) }} className="flex min-h-16 w-full cursor-pointer items-center gap-3 rounded-lg bg-[#f5f7f6] p-3 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><ReceiptText className="size-5 shrink-0 text-primary" /><span><span className="block text-sm font-medium">{item.title}</span><span className="mt-1 block text-xs text-muted-foreground">{item.status} · {item.claimant}</span></span></button>)}
            {issueCount > 0 && <button type="button" onClick={() => { navigate('/invoices'); setNoticesOpen(false) }} className="flex min-h-16 w-full cursor-pointer items-center gap-3 rounded-lg bg-rose-50 p-3 text-left hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><FileText className="size-5 text-rose-700" /><span className="text-sm font-medium text-rose-900">{issueCount} 张发票的购买方税号与企业设置不一致</span></button>}
            {noticeCount === 0 && <p className="py-8 text-center text-sm text-muted-foreground">当前没有待办或异常提醒。</p>}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={favDialogOpen} onOpenChange={setFavDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-display">自定义常用功能</DialogTitle>
            <DialogDescription>勾选后会在侧边栏「常用功能」置顶显示，仅保存在当前浏览器账号下（最多 {MAX_FAVORITES} 项，已选 {favDraft.length} 项）。</DialogDescription>
          </DialogHeader>
          <div className="max-h-[55vh] space-y-4 overflow-y-auto pr-1">
            {homeItem && (
              <label htmlFor="fav-draft-home" className="flex cursor-pointer items-center gap-3 rounded-lg border border-border px-3 py-2 text-sm hover:bg-accent">
                <Checkbox id="fav-draft-home" checked={favDraft.includes(homeItem.to)} onCheckedChange={() => toggleDraftFavorite(homeItem.to)} />
                <span>财务总览（首页）</span>
              </label>
            )}
            {groupedItems.map((group) => (
              <div key={`fav-group-${group.key}`}>
                <div className="mb-2 text-xs font-semibold text-muted-foreground">{group.label}</div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {group.items.map((item) => (
                    <label key={`fav-check-${item.to}`} htmlFor={`fav-check-input-${item.to}`} className={cn('flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm transition-colors', favDraft.includes(item.to) ? 'border-primary/40 bg-[#eef6f0]' : 'border-border hover:bg-accent')}>
                      <Checkbox id={`fav-check-input-${item.to}`} checked={favDraft.includes(item.to)} onCheckedChange={() => toggleDraftFavorite(item.to)} aria-label={`常用功能：${item.label}`} />
                      <span className="truncate">{item.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <DialogFooter>
            <button type="button" onClick={() => setFavDialogOpen(false)} className="h-10 cursor-pointer rounded-lg border border-border px-4 text-sm font-medium hover:bg-accent">取消</button>
            <button type="button" onClick={saveFavorites} className="h-10 cursor-pointer rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90">保存常用</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <FeedbackDialog open={feedbackOpen} onOpenChange={setFeedbackOpen} />
      {passwordOpen && <ChangePasswordDialog open={passwordOpen} onOpenChange={setPasswordOpen} />}
    </div>
  )
}
