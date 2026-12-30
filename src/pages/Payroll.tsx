import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, Download, Pencil, Settings2 } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader, Field } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/useAuth'
import { apiBlob, apiRequest, saveBlobAsFile } from '@/lib/api'
import { money } from '@/lib/finance'
import PersonalPayrollPanel from '@/components/PersonalPayrollPanel'

interface PayrollRow {
  id: string; userId: string; name: string; period: string; employeeType: string
  gross: number; socialInsurance: number; housingFund: number; pension: number; medical: number; unemployment: number
  extraDeduction: number; otherDeduction: number; taxableIncome: number; tax: number; net: number; companyHousingFund: number
  status: string; statusLabel: string; paymentDate: string
}
interface ProfileItem {
  userId: string; name: string; role: string
  profile: { employeeType: 'REGULAR' | 'LABOR'; baseSalary: number; socialBase: number; housingBase: number; extraDeduction: number; otherDeduction: number; notes: string } | null
}
interface RateConfig { pensionRateBp: number; medicalRateBp: number; medicalFixed: number; unemploymentRateBp: number; housingFundRateBp: number; companyHousingFundRateBp: number }

function rateToPct(bp: number) { return Number((bp / 100).toFixed(2)) }

export default function Payroll() {
  const { user } = useAuth()
  const isManager = Boolean(user && ['finance', 'boss'].includes(user.role))
  const [tab, setTab] = useState<'company' | 'personal'>('company')

  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7))
  const [records, setRecords] = useState<PayrollRow[]>([])
  const [myRecords, setMyRecords] = useState<PayrollRow[]>([])
  const [profiles, setProfiles] = useState<ProfileItem[]>([])
  const [cfg, setCfg] = useState<RateConfig | null>(null)
  const [busy, setBusy] = useState(false)

  const [editingProfile, setEditingProfile] = useState<ProfileItem | null>(null)
  const [pForm, setPForm] = useState({ employeeType: 'REGULAR', baseSalary: '8000', socialBase: '8000', housingBase: '8000', extraDeduction: '0', otherDeduction: '0', notes: '' })
  const [confirmAction, setConfirmAction] = useState<{ row: PayrollRow; action: 'PAID' | 'UNDO_PAID' | 'CANCEL' } | null>(null)
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10))

  const loadRecords = useCallback(async () => {
    setRecords(await apiRequest<PayrollRow[]>(`/payroll/records?period=${period}`))
  }, [period])

  useEffect(() => {
    if (!isManager) return
    apiRequest<ProfileItem[]>('/payroll/profiles').then(setProfiles).catch((e) => toast.error(e.message))
    apiRequest<RateConfig>('/payroll/config').then(setCfg).catch(() => {})
  }, [isManager])

  useEffect(() => {
    if (isManager) void loadRecords().catch(() => {})
  }, [isManager, loadRecords])

  useEffect(() => {
    if (tab === 'personal' || !isManager) apiRequest<PayrollRow[]>('/payroll/my').then(setMyRecords).catch(() => {})
  }, [isManager, tab, records])

  const openProfileEdit = (item: ProfileItem) => {
    setEditingProfile(item)
    const p = item.profile
    setPForm({
      employeeType: p?.employeeType || 'REGULAR', baseSalary: String(p?.baseSalary ?? 8000),
      socialBase: String(p?.socialBase ?? p?.baseSalary ?? 8000), housingBase: String(p?.housingBase ?? p?.baseSalary ?? 8000),
      extraDeduction: String(p?.extraDeduction ?? 0), otherDeduction: String(p?.otherDeduction ?? 0), notes: p?.notes || '',
    })
  }

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingProfile) return
    try {
      await apiRequest(`/payroll/profiles/${editingProfile.userId}`, { method: 'PUT', body: { employeeType: pForm.employeeType, baseSalary: Number(pForm.baseSalary), socialBase: Number(pForm.socialBase), housingBase: Number(pForm.housingBase), extraDeduction: Number(pForm.extraDeduction), otherDeduction: Number(pForm.otherDeduction), notes: pForm.notes } })
      setEditingProfile(null)
      toast.success(`已保存 ${editingProfile.name} 的薪资档案`)
      setProfiles(await apiRequest<ProfileItem[]>('/payroll/profiles'))
    } catch (err) { toast.error(err instanceof Error ? err.message : '保存失败') }
  }

  const saveCfg = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!cfg) return
    try {
      const saved = await apiRequest<RateConfig>('/payroll/config', {
        method: 'PUT',
        body: {
          pensionRateBp: Math.round(Number((cfg.pensionRateBp / 100).toFixed(2)) * 100),
          medicalRateBp: Math.round(Number((cfg.medicalRateBp / 100).toFixed(2)) * 100),
          medicalFixed: cfg.medicalFixed, unemploymentRateBp: Math.round(Number((cfg.unemploymentRateBp / 100).toFixed(2)) * 100),
          housingFundRateBp: Math.round(Number((cfg.housingFundRateBp / 100).toFixed(2)) * 100),
          companyHousingFundRateBp: Math.round(Number((cfg.companyHousingFundRateBp / 100).toFixed(2)) * 100),
        },
      })
      setCfg(saved)
      toast.success('五险一金比例参数已保存（保存后重新核算工资生效）')
    } catch (err) { toast.error(err instanceof Error ? err.message : '参数保存失败') }
  }

  const calculate = async () => {
    setBusy(true)
    try {
      const res = await apiRequest<{ updatedCount: number; skipped: Array<{ name: string; reason: string }> }>('/payroll/calculate', { method: 'POST', body: { period } })
      await loadRecords()
      if (res.skipped.length) toast.warning(`已核算 ${res.updatedCount} 人；${res.skipped.length} 人因已发放被跳过`)
      else toast.success(`已完成 ${period} 共 ${res.updatedCount} 人工资核算（尚未发放）`)
    } catch (err) { toast.error(err instanceof Error ? err.message : '核算失败') } finally { setBusy(false) }
  }

  const applyStatus = async () => {
    if (!confirmAction) return
    try {
      await apiRequest(`/payroll/${confirmAction.row.id}/status`, { method: 'POST', body: { action: confirmAction.action, paymentDate: payDate } })
      toast.success(confirmAction.action === 'PAID' ? `已标记 ${confirmAction.row.name} 工资发放，并自动记入现金流支出` : confirmAction.action === 'UNDO_PAID' ? '已撤销发放并同步移除现金流记录' : '已作废该月工资记录')
      setConfirmAction(null)
      await loadRecords()
    } catch (err) { toast.error(err instanceof Error ? err.message : '操作失败') }
  }

  const exportExcel = async () => {
    try {
      const blob = await apiBlob(`/payroll/export-workbook?period=${period}`)
      saveBlobAsFile(blob, `工资发放与工资条_${period}.xlsx`)
      toast.success('已导出银行代发模板与工资条明细 Excel')
    } catch (err) { toast.error(err instanceof Error ? err.message : '导出失败') }
  }

  const companySection = (
    <div className="space-y-6">
      {cfg && (
        <form onSubmit={saveCfg} className="rounded-2xl border border-border bg-[#fcfdfc] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-display text-base font-semibold text-ink">五险一金个人缴费比例参数</h2><Button type="submit" variant="outline" size="sm"><Settings2 />保存比例参数</Button></div>
          <div className="mt-3 grid gap-3 text-xs sm:grid-cols-3 lg:grid-cols-6">
            {[['养老 %', 'pensionRateBp'], ['医疗 %', 'medicalRateBp'], ['失业 %', 'unemploymentRateBp'], ['个人公积金 %', 'housingFundRateBp'], ['公司公积金 %', 'companyHousingFundRateBp']].map(([label, key]) => (
              <label key={key} className="block">{label}<Input type="number" step="0.05" min="0" value={rateToPct(cfg[key as keyof RateConfig] as number)} onChange={(e) => setCfg({ ...cfg, [key]: Math.round(Number(e.target.value) * 100) })} className="mt-1 h-10 bg-white font-mono" /></label>
            ))}
            <label className="block">医疗固定附加（元）<Input type="number" step="0.01" min="0" value={cfg.medicalFixed} onChange={(e) => setCfg({ ...cfg, medicalFixed: Number(e.target.value) })} className="mt-1 h-10 bg-white font-mono" /></label>
          </div>
        </form>
      )}

      <section className="rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="font-display text-lg font-semibold text-ink">员工薪资档案</h2><p className="mt-1 text-xs text-muted-foreground">仅财务和 BOSS 可见可改；正式工用累计预扣个税，劳务报酬按次预扣且默认不扣社保公积金</p></div>
        </div>
        <div className="mt-4 overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[680px] text-left text-xs"><thead className="bg-[#f5f7f6] text-muted-foreground"><tr><th className="px-3 py-2.5">成员</th><th className="px-3 py-2.5">类型</th><th className="px-3 py-2.5 text-right">税前基准月薪</th><th className="px-3 py-2.5 text-right">社保基数</th><th className="px-3 py-2.5 text-right">公积金基数</th><th className="px-3 py-2.5 text-right">专项附加扣除</th><th className="px-3 py-2.5 text-right">操作</th></tr></thead>
            <tbody className="divide-y divide-border">{profiles.map((p) => <tr key={p.userId}><td className="px-3 py-3 font-medium text-ink">{p.name}</td><td className="px-3 py-3 text-muted-foreground">{p.profile ? (p.profile.employeeType === 'LABOR' ? '劳务报酬' : '正式工') : '未设置档案'}</td><td className="px-3 py-3 text-right font-mono">{p.profile ? money(p.profile.baseSalary) : '—'}</td><td className="px-3 py-3 text-right font-mono">{p.profile ? money(p.profile.socialBase) : '—'}</td><td className="px-3 py-3 text-right font-mono">{p.profile ? money(p.profile.housingBase) : '—'}</td><td className="px-3 py-3 text-right font-mono">{p.profile ? money(p.profile.extraDeduction) : '—'}</td><td className="px-3 py-3 text-right"><Button type="button" variant="outline" size="sm" onClick={() => openProfileEdit(p)}><Pencil />{p.profile ? '修改' : '设置薪资'}</Button></td></tr>)}</tbody>
          </table>
        </div>
      </section>

      <section className="rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3"><Input aria-label="薪酬核算月份" type="month" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} className="h-11 w-40 bg-white" /><Button type="button" onClick={() => void calculate()} disabled={busy} className="h-11"><CheckCircle2 />{busy ? '核算中…' : '核算 / 重算本月工资'}</Button></div>
          <Button type="button" variant="outline" onClick={() => void exportExcel()} className="h-11"><Download />导出银行代发与工资条</Button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">核算生成「核算中」草稿，同一员工同月不会重复建账；确认银行转账后点「标记已发放」，会自动写入「收支台账」现金流支出并给员工推送通知。</p>
        <div className="mt-4">
          {records.length === 0 ? <div className="rounded-2xl border border-dashed border-border bg-[#fcfdfc] p-10 text-center"><div className="font-medium text-ink">本月还没有工资核算记录</div><p className="mt-2 text-xs text-muted-foreground">先给成员设置薪资档案，然后点击「核算 / 重算本月工资」。</p></div> : (
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full min-w-[860px] text-left text-xs">
                <thead className="bg-[#f5f7f6] text-muted-foreground"><tr><th className="px-3 py-2.5">姓名</th><th className="px-3 py-2.5 text-right">税前</th><th className="px-3 py-2.5 text-right">个人社保</th><th className="px-3 py-2.5 text-right">公积金</th><th className="px-3 py-2.5 text-right">本月个税</th><th className="px-3 py-2.5 text-right">实发工资</th><th className="px-3 py-2.5">状态</th><th className="px-3 py-2.5 text-right">操作</th></tr></thead>
                <tbody className="divide-y divide-border">{records.map((r) => (
                  <tr key={r.id}>
                    <td className="px-3 py-3 font-medium text-ink">{r.name}<div className="text-[11px] font-normal text-muted-foreground">{r.employeeType === 'LABOR' ? '劳务' : '正式工'}</div></td>
                    <td className="px-3 py-3 text-right font-mono">{money(r.gross)}</td>
                    <td className="px-3 py-3 text-right font-mono">{money(r.socialInsurance)}</td>
                    <td className="px-3 py-3 text-right font-mono">{money(r.housingFund)}</td>
                    <td className="px-3 py-3 text-right font-mono text-amber-800">{money(r.tax)}</td>
                    <td className="px-3 py-3 text-right font-mono font-semibold text-primary">{money(r.net)}</td>
                    <td className="px-3 py-3"><span className={`rounded-full px-2 py-0.5 text-xs ${r.status === 'PAID' ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>{r.statusLabel}</span></td>
                    <td className="px-3 py-3 text-right whitespace-nowrap">
                      {r.status === 'DRAFT' && <Button type="button" size="sm" onClick={() => { setPayDate(new Date().toISOString().slice(0, 10)); setConfirmAction({ row: r, action: 'PAID' }) }}>标记已发放</Button>}
                      {r.status === 'PAID' && <Button type="button" size="sm" variant="outline" onClick={() => setConfirmAction({ row: r, action: 'UNDO_PAID' })}>撤销发放</Button>}
                      {r.status === 'DRAFT' && <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmAction({ row: r, action: 'CANCEL' })} className="ml-1 text-rose-700">作废</Button>}
                    </td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  )

  const myPayslips = (
    <section aria-label="我的工资条" className="mt-6 rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6">
      <h2 className="font-display text-lg font-semibold text-ink">我的工资条与发放记录</h2>
      <p className="mt-1 text-xs text-muted-foreground">只显示你本人在本公司的工资核算与发放记录，其他同事的薪资不可见。</p>
      {myRecords.length === 0 ? <p className="mt-4 rounded-xl bg-[#f5f7f6] p-4 text-sm text-muted-foreground">公司暂未为你生成工资核算记录。生成后，实发金额、五险一金和个税明细会显示在这里。</p> : (
        <div className="mt-4 grid gap-3 md:grid-cols-2">{myRecords.map((r) => (
          <div key={r.id} className="rounded-xl border border-border bg-white p-4">
            <div className="flex items-center justify-between"><span className="font-semibold text-ink">{r.period} 工资单</span><span className={`rounded-full px-2 py-0.5 text-xs ${r.status === 'PAID' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>{r.statusLabel}</span></div>
            <dl className="mt-3 space-y-1.5 text-xs text-muted-foreground">
              <div className="flex justify-between"><dt>税前应发</dt><dd className="font-mono text-ink">{money(r.gross)}</dd></div>
              {r.employeeType === 'REGULAR' && <><div className="flex justify-between"><dt>个人社保（养老+医疗+失业）</dt><dd className="font-mono">− {money(r.socialInsurance)}</dd></div><div className="flex justify-between"><dt>个人公积金</dt><dd className="font-mono">− {money(r.housingFund)}</dd></div></>}
              <div className="flex justify-between"><dt>预扣个人所得税</dt><dd className="font-mono">− {money(r.tax)}</dd></div>
              {r.otherDeduction > 0 && <div className="flex justify-between"><dt>其他扣款</dt><dd className="font-mono">− {money(r.otherDeduction)}</dd></div>}
            </dl>
            <div className="mt-3 flex items-center justify-between border-t border-border pt-3"><span className="text-sm font-semibold text-ink">实发金额</span><span className="font-mono text-lg font-bold text-primary">{money(r.net)}</span></div>
            {r.paymentDate && <div className="mt-1 text-right text-[11px] text-muted-foreground">发放日期：{r.paymentDate}</div>}
          </div>
        ))}</div>
      )}
    </section>
  )

  return (
    <div>
      {isManager ? (
        <>
          <PageHeader title="薪酬核算" description="公司月度工资与个税核算、发放联动现金流；个人工资测算在「个人工资核算」标签内。">
            <div className="flex rounded-xl bg-[#e9eeeb] p-1">
              <button type="button" onClick={() => setTab('company')} className={`rounded-lg px-4 py-2 text-sm font-medium ${tab === 'company' ? 'bg-white text-primary shadow-sm' : 'text-muted-foreground'}`}>公司薪酬管理</button>
              <button type="button" onClick={() => setTab('personal')} className={`rounded-lg px-4 py-2 text-sm font-medium ${tab === 'personal' ? 'bg-white text-primary shadow-sm' : 'text-muted-foreground'}`}>个人工资核算</button>
            </div>
          </PageHeader>
          {tab === 'company' ? companySection : <><PersonalPayrollPanel />{myPayslips}</>}
        </>
      ) : (
        <>
          <PageHeader title="个人工资核算" description="测算你个人的税前工资、五险一金、累计预扣个税与实发工资，并查看本人工资条。" />
          <PersonalPayrollPanel />
          {myPayslips}
        </>
      )}

      <Dialog open={Boolean(editingProfile)} onOpenChange={(open) => !open && setEditingProfile(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>设置薪资档案{editingProfile ? ` · ${editingProfile.name}` : ''}</DialogTitle><DialogDescription>保存后点「核算 / 重算本月工资」应用到当月记录。</DialogDescription></DialogHeader>
          <form onSubmit={saveProfile} className="space-y-3">
            <Field label="薪资类型"><select aria-label="薪资档案类型" value={pForm.employeeType} onChange={(e) => setPForm({ ...pForm, employeeType: e.target.value })} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"><option value="REGULAR">正式工（工资薪金累计预扣）</option><option value="LABOR">劳务报酬（按次预扣）</option></select></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="税前月薪 / 劳务基准（元）"><Input type="number" step="0.01" min="0" value={pForm.baseSalary} onChange={(e) => setPForm({ ...pForm, baseSalary: e.target.value, socialBase: pForm.socialBase === pForm.baseSalary ? e.target.value : pForm.socialBase, housingBase: pForm.housingBase === pForm.baseSalary ? e.target.value : pForm.housingBase })} className="h-10 font-mono" /></Field>
              <Field label="社保基数（元）"><Input type="number" step="0.01" min="0" value={pForm.socialBase} onChange={(e) => setPForm({ ...pForm, socialBase: e.target.value })} className="h-10 font-mono" /></Field>
              <Field label="公积金基数（元）"><Input type="number" step="0.01" min="0" value={pForm.housingBase} onChange={(e) => setPForm({ ...pForm, housingBase: e.target.value })} className="h-10 font-mono" /></Field>
              <Field label="专项附加扣除（元/月）"><Input type="number" step="0.01" min="0" value={pForm.extraDeduction} onChange={(e) => setPForm({ ...pForm, extraDeduction: e.target.value })} className="h-10 font-mono" /></Field>
            </div>
            <Field label="其他扣款（元/月，只减实发不减税前）"><Input type="number" step="0.01" min="0" value={pForm.otherDeduction} onChange={(e) => setPForm({ ...pForm, otherDeduction: e.target.value })} className="h-10 font-mono" /></Field>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setEditingProfile(null)}>取消</Button><Button type="submit">保存档案</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(confirmAction)} onOpenChange={(open) => !open && setConfirmAction(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{confirmAction?.action === 'PAID' ? '确认已在银行发放工资？' : confirmAction?.action === 'UNDO_PAID' ? '撤销本次工资发放？' : '作废这条工资记录？'}</DialogTitle>
            <DialogDescription>
              {confirmAction && `${confirmAction.row.name} · ${confirmAction.row.period} · 实发 ${money(confirmAction.row.net)}`}
            </DialogDescription>
          </DialogHeader>
          {confirmAction?.action === 'PAID' ? (
            <Field label="实际发放日期"><Input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} className="h-11" /></Field>
          ) : <p className="text-xs text-muted-foreground">{confirmAction?.action === 'UNDO_PAID' ? '将状态退回「核算中」，并同步移除自动生成的现金流支出记录。' : '记录将标记作废且不再参与后续月份累计预扣。'}</p>}
          <DialogFooter><Button type="button" variant="outline" onClick={() => setConfirmAction(null)}>取消</Button><Button type="button" onClick={() => void applyStatus()} className={confirmAction?.action === 'CANCEL' ? 'bg-rose-700 hover:bg-rose-800' : ''}>确认</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
