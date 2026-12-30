import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { ArrowRight, Building2, CheckCircle2, Download, Eye, EyeOff, FileCheck2, LockKeyhole, Search, ShieldCheck, UserPlus, UserRound } from 'lucide-react'
import RegisterRequestDialog from '@/components/RegisterRequestDialog'
import QueryRequestStatusDialog from '@/components/QueryRequestStatusDialog'
import RegisterCompanyDialog from '@/components/RegisterCompanyDialog'
import { apiRequest } from '@/lib/api'
import { BrandMark, Field } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { localDevAccounts, roleLabels, useAuth } from '@/hooks/useAuth'

export default function Login() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const inviteParam = (searchParams.get('invite') || '').toUpperCase()
  const [username, setUsername] = useState('finance')
  const [password, setPassword] = useState('Mingxi123456')
  const [showPassword, setShowPassword] = useState(false)
  const [registerOpen, setRegisterOpen] = useState(false)
  const [queryOpen, setQueryOpen] = useState(false)
  const [companyOpen, setCompanyOpen] = useState(false)
  const [allowCompanyCreation, setAllowCompanyCreation] = useState(true)
  const [reapplyUsername, setReapplyUsername] = useState('')
  const [companyOptions, setCompanyOptions] = useState<Array<{ id: string; name: string }>>([])
  const [selectedCompanyId, setSelectedCompanyId] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    apiRequest<{ allowCompanyCreation: boolean }>('/companies/public-config')
      .then((cfg) => { if (alive) setAllowCompanyCreation(Boolean(cfg.allowCompanyCreation)) })
      .catch(() => {})
    return () => { alive = false }
  }, [])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (companyOptions.length > 0 && !selectedCompanyId) {
      setError('请先在下拉框中选择本次要登录的公司')
      return
    }
    setSubmitting(true)
    const result = await login(username, password, selectedCompanyId || undefined)
    setSubmitting(false)
    if (!result.success) {
      if (result.code === 'COMPANY_SELECTION_REQUIRED' && result.companies?.length) {
        setCompanyOptions(result.companies)
        setSelectedCompanyId('')
        setError('该账号同时属于多家公司，请选择要进入的公司后再点登录。')
        return
      }
      setCompanyOptions([])
      setSelectedCompanyId('')
      return setError(result.message || '登录失败，请重试。')
    }
    setError('')
    navigate('/', { replace: true })
  }

  const chooseAccount = (account: string, presetPassword: string) => {
    setUsername(account)
    setPassword(presetPassword)
    setCompanyOptions([])
    setSelectedCompanyId('')
    setError('')
  }

  return (
    <main className="grid min-h-[100dvh] bg-[#f5f7f6] lg:grid-cols-[1.05fr_0.95fr]">
      <section className="relative hidden overflow-hidden bg-[#173f31] p-10 text-white lg:flex lg:flex-col lg:justify-between xl:p-14">
        <div className="flex items-center gap-3">
          <BrandMark className="size-10 text-[#b7dfc5]" />
          <div><div className="font-display text-xl font-semibold tracking-wide">明晰财务</div><div className="mt-1 text-xs text-[#b8d1c2]">让每一笔费用清晰有据</div></div>
        </div>
        <div className="max-w-xl">
          <div className="mb-6 flex size-12 items-center justify-center rounded-2xl bg-white/10"><FileCheck2 className="size-6 text-[#b7dfc5]" /></div>
          <h1 className="font-display text-4xl font-semibold leading-tight tracking-[-0.025em] xl:text-5xl">票据清楚，报销明白，<br />每一笔都有回音。</h1>
          <p className="mt-6 max-w-lg text-base leading-7 text-[#c4d8cb]">从发票识别、费用归集到审批与打款登记，为小团队建立一套清晰、可追溯的财务工作台。</p>
          <div className="mt-8 grid gap-3 text-sm text-[#d8e9de] sm:grid-cols-2">
            <span className="flex items-center gap-2"><CheckCircle2 className="size-4 text-[#a8d5b9]" />按身份进入工作空间</span>
            <span className="flex items-center gap-2"><CheckCircle2 className="size-4 text-[#a8d5b9]" />财务与 BOSS 专属统计</span>
            <span className="flex items-center gap-2"><CheckCircle2 className="size-4 text-[#a8d5b9]" />报销处理过程完整留痕</span>
            <span className="flex items-center gap-2"><CheckCircle2 className="size-4 text-[#a8d5b9]" />PostgreSQL 实时保存</span>
          </div>
        </div>
        <p className="text-xs leading-5 text-[#9fb9aa]">当前为本地数据库联调环境，尚未接入公网云部署、银行支付或税务验真服务。</p>
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-36 -right-28 size-96 rounded-full border border-white/[0.06]" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-20 -right-12 size-72 rounded-full border border-white/[0.06]" />
      </section>

      <section className="flex items-center justify-center px-4 py-8 sm:px-8 lg:px-10">
        <div className="w-full max-w-md">
          <div className="mb-8 flex items-center gap-3 lg:hidden"><BrandMark className="size-10 text-primary" /><div><div className="font-display text-xl font-semibold text-ink">明晰财务</div><div className="mt-0.5 text-xs text-muted-foreground">让每一笔费用清晰有据</div></div></div>
          <div className="mb-7"><h2 className="font-display text-3xl font-semibold tracking-[-0.02em] text-ink">欢迎回来</h2><p className="mt-2 text-sm leading-6 text-muted-foreground">登录后，系统会按你的姓名和身份展示对应功能。</p></div>
          <form onSubmit={submit} className="space-y-4">
            <Field label="登录账号"><div className="relative"><UserRound className="absolute left-3.5 top-3.5 size-4 text-muted-foreground" /><Input autoComplete="username" required value={username} onChange={(event) => setUsername(event.target.value)} className="h-12 bg-white pl-10" placeholder="请输入登录账号" /></div></Field>
            <Field label="登录密码"><div className="relative"><LockKeyhole className="absolute left-3.5 top-3.5 size-4 text-muted-foreground" /><Input autoComplete="current-password" required type={showPassword ? 'text' : 'password'} value={password} onChange={(event) => setPassword(event.target.value)} className="h-12 bg-white pl-10 pr-12" placeholder="请输入登录密码" /><button type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? '隐藏密码' : '显示密码'} className="absolute right-1 top-1 flex size-10 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}</button></div></Field>
            {companyOptions.length > 0 && <Field label="选择本次登录的公司"><select aria-label="选择本次登录的公司" value={selectedCompanyId} onChange={(event) => { setSelectedCompanyId(event.target.value); setError('') }} className="h-12 w-full rounded-md border border-input bg-white px-3 text-sm text-ink outline-none focus-visible:ring-2 focus-visible:ring-ring"><option value="" disabled>请选择要进入的公司</option>{companyOptions.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}</select></Field>}
            {error && <p role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm leading-5 text-rose-800">{error}</p>}
            <Button type="submit" disabled={submitting} className="h-12 w-full">{submitting ? '正在登录…' : '登录工作空间'}<ArrowRight /></Button>
          </form>
          <Link to="/download" className="mt-3 flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#c9dfd0] bg-[#f4f9f6] px-4 text-xs font-medium text-primary transition-colors hover:bg-[#e8f3ec]"><Download className="size-4" />下载手机 App / 电脑客户端安装包</Link>

          {inviteParam && <div className="mt-3 rounded-xl border border-[#b8d8c2] bg-[#eff8f2] px-4 py-3 text-xs leading-5 text-[#1d563d]">已通过邀请链接识别到公司邀请码 <span className="font-mono font-semibold">{inviteParam}</span>。点击「申请加入公司」可自动带入邀请码，提交后由该公司人事审核。</div>}

          <div className="mt-3 flex flex-col gap-2 rounded-xl border border-dashed border-[#b8c9be] bg-white/70 p-3 sm:flex-row sm:items-center sm:justify-between sm:pl-4">
            <span className="text-xs text-muted-foreground">新员工加入现有公司（需邀请码）？</span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button type="button" onClick={() => setQueryOpen(true)} className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Search className="size-4" />查询申请进度</button>
              <button type="button" onClick={() => { setReapplyUsername(''); setRegisterOpen(true) }} className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-primary hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><UserPlus className="size-4" />申请加入公司（人事审核）</button>
            </div>
          </div>

          {allowCompanyCreation && <button type="button" onClick={() => setCompanyOpen(true)} className="mt-2 flex min-h-[64px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#c9dfd0] bg-[#f2f8f4] px-4 py-3 text-left transition-colors hover:bg-[#e8f3ec] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className="flex items-center gap-3"><span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#dfece4] text-primary"><Building2 className="size-5" /></span><span><span className="block text-sm font-semibold text-primary">创建新企业工作空间（刚开始使用）</span><span className="mt-0.5 block text-xs text-muted-foreground">新团队/老板开通自己的公司，创建后自动成为 BOSS 并直接进入</span></span></span><ArrowRight className="size-4 shrink-0 text-primary" /></button>}

          <div className="my-7 flex items-center gap-3"><span className="h-px flex-1 bg-border" /><span className="text-xs text-muted-foreground">选择本地数据库测试身份，自动填入账号密码</span><span className="h-px flex-1 bg-border" /></div>
          <div className="space-y-2">
            {localDevAccounts.map((account) => <button type="button" key={account.id} onClick={() => chooseAccount(account.username, account.password)} className={`flex min-h-[68px] w-full cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${username === account.username ? 'border-[#9fc4ac] bg-[#edf4ef]' : 'border-border bg-[#fcfdfc] hover:bg-accent'}`}><span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#dfece4] font-display text-sm font-semibold text-primary">{account.name.slice(0, 1)}</span><span className="min-w-0 flex-1"><span className="block text-sm font-medium text-ink">{account.name}<span className="ml-2 text-xs font-normal text-primary">{roleLabels[account.role]}</span></span><span className="mt-1 block text-xs text-muted-foreground">{account.description}</span></span><span className="shrink-0 font-mono text-xs text-muted-foreground">{account.username}</span></button>)}
          </div>
          <p className="mt-5 flex gap-2 text-xs leading-5 text-muted-foreground"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />本地数据库测试密码统一为 Mingxi123456。密码规则为最少 6 位且含大小写字母，以 Argon2id 哈希加密存储，登录后由服务端强制校验权限与数据范围。</p>
          {registerOpen && <RegisterRequestDialog open={registerOpen} initialUsername={reapplyUsername} initialInviteCode={inviteParam} onOpenChange={setRegisterOpen} onSubmitted={(submitted) => { setUsername(submitted); setPassword(''); setError('') }} />}
          {queryOpen && <QueryRequestStatusDialog open={queryOpen} initialUsername={reapplyUsername || (username !== 'finance' ? username : '')} onOpenChange={setQueryOpen} onGoLogin={(u) => { setUsername(u); setPassword(''); setError('') }} onReapply={(u) => { setReapplyUsername(u); setQueryOpen(false); setRegisterOpen(true) }} />}
          {companyOpen && <RegisterCompanyDialog open={companyOpen} onOpenChange={setCompanyOpen} onRegistered={(u) => { setUsername(u); setPassword(''); setError('') }} />}
        </div>
      </section>
    </main>
  )
}
