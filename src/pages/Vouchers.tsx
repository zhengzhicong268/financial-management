import { useCallback, useEffect, useState } from 'react'
import { BookOpenCheck, Download, Scale, Settings2, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { apiRequest } from '@/lib/api'
import { categories, money } from '@/lib/finance'
import { cn } from '@/lib/utils'

interface SubjectConfig {
  bankSubject: string
  incomeSubject: string
  taxSubject: string
  salarySubject: string
  withholdingSubject: string
  separateTax: boolean
  categoryMap: Record<string, string>
}

interface EntryRow {
  voucherNo: string
  date: string
  lineNo: number
  summary: string
  subjectCode: string
  subjectName: string
  debit: number
  credit: number
  sourceLabel: string
  sourceRef: string
}

interface PreviewResponse {
  month: string
  config: SubjectConfig
  entries: EntryRow[]
  summary: { voucherCount: number; entryCount: number; totalDebit: number; totalCredit: number; balanced: boolean; diff: number }
  sourceCounts: { REIMBURSEMENT: number; PAYMENT_PLAN: number; PAYROLL: number; MANUAL: number }
  warnings: string[]
}

const defaultCategoryMap: Record<string, string> = {
  办公用品: '5602.02 管理费用-办公费',
  差旅交通: '5602.03 管理费用-差旅费',
  业务招待: '5602.04 管理费用-业务招待费',
  软件服务: '5602.05 管理费用-软件服务费',
  市场推广: '5603.01 销售费用-市场推广费',
  房租物业: '5602.06 管理费用-租赁及物业费',
  通讯网络: '5602.07 管理费用-通讯费',
  其他: '5602.99 管理费用-其他',
}

export default function Vouchers() {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7))
  const [data, setData] = useState<PreviewResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [configOpen, setConfigOpen] = useState(false)
  const [configForm, setConfigForm] = useState<SubjectConfig>({ bankSubject: '1002 银行存款', incomeSubject: '5001 主营业务收入', taxSubject: '2221.01 应交税费-应交增值税（进项税额）', salarySubject: '5602.01 管理费用-工资', withholdingSubject: '2241 其他应付款-代扣社保及个税', separateTax: false, categoryMap: { ...defaultCategoryMap } })
  const [canEditConfig, setCanEditConfig] = useState(false)
  const [configError, setConfigError] = useState('')
  const [savingConfig, setSavingConfig] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setData(await apiRequest<PreviewResponse>(`/vouchers/preview?month=${month}`))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '加载凭证预览失败')
    } finally {
      setLoading(false)
    }
  }, [month])

  useEffect(() => { const t = window.setTimeout(() => { void load() }, 0); return () => window.clearTimeout(t) }, [load])

  const openConfig = async () => {
    try {
      const res = await apiRequest<{ config: SubjectConfig; canEdit: boolean }>('/vouchers/config')
      setConfigForm({ ...res.config, categoryMap: { ...defaultCategoryMap, ...res.config.categoryMap } })
      setCanEditConfig(res.canEdit)
      setConfigError('')
      setConfigOpen(true)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '读取科目配置失败')
    }
  }

  const saveConfig = async () => {
    setSavingConfig(true)
    setConfigError('')
    try {
      await apiRequest('/vouchers/config', { method: 'PUT', body: configForm })
      setConfigOpen(false)
      await load()
      toast.success('科目映射已保存，凭证预览已按新科目重新生成')
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : '保存科目映射失败')
    } finally {
      setSavingConfig(false)
    }
  }

  return (
    <div>
      <PageHeader title="记账凭证导出" description="按已发生资金收付的业务单据自动生成分录并校验借贷平衡，导出可直接交予代账会计或导入财务软件的标准 Excel。">
        <input aria-label="凭证导出月份" type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="h-11 rounded-lg border border-input bg-white px-3 text-sm" />
        <Button type="button" variant="outline" onClick={() => void openConfig()} className="h-11 bg-white"><Settings2 />科目映射设置</Button>
        <a href={`/api/v1/vouchers/export?month=${month}`} download className="inline-flex h-11 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-white transition-colors hover:bg-[#125336]"><Download />导出记账凭证 Excel</a>
      </PageHeader>

      <section className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-border bg-[#fcfdfc] p-5"><div className="text-xs text-muted-foreground">本月凭证张数 / 分录行数</div><div className="mt-2 font-mono text-2xl font-semibold text-ink">{data?.summary.voucherCount ?? 0} <span className="text-sm font-normal text-muted-foreground">张 / {data?.summary.entryCount ?? 0} 行</span></div></div>
        <div className="rounded-2xl border border-border bg-[#fcfdfc] p-5"><div className="text-xs text-muted-foreground">借方合计</div><div className="mt-2 font-mono text-2xl font-semibold text-ink">{money(data?.summary.totalDebit || 0)}</div></div>
        <div className="rounded-2xl border border-border bg-[#fcfdfc] p-5"><div className="text-xs text-muted-foreground">贷方合计</div><div className="mt-2 font-mono text-2xl font-semibold text-ink">{money(data?.summary.totalCredit || 0)}</div></div>
        <div className={cn('rounded-2xl p-5 text-white', data?.summary.balanced !== false ? 'bg-primary' : 'bg-rose-600')}><div className="text-xs text-white/80">借贷平衡校验</div><div className="mt-2 flex items-center gap-2 font-semibold">{data?.summary.balanced !== false ? <><Scale className="size-5" />借贷平衡 · 差额 {money(0)}</> : <>借贷不平衡</>}</div></div>
      </section>

      {data && <div className="mb-5 flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-lg bg-white px-3 py-2 text-muted-foreground">报销打款：<strong className="text-ink">{data.sourceCounts.REIMBURSEMENT}</strong> 笔</span>
        <span className="rounded-lg bg-white px-3 py-2 text-muted-foreground">付款计划：<strong className="text-ink">{data.sourceCounts.PAYMENT_PLAN}</strong> 笔</span>
        <span className="rounded-lg bg-white px-3 py-2 text-muted-foreground">工资发放：<strong className="text-ink">{data.sourceCounts.PAYROLL}</strong> 笔</span>
        <span className="rounded-lg bg-white px-3 py-2 text-muted-foreground">手工收支：<strong className="text-ink">{data.sourceCounts.MANUAL}</strong> 笔</span>
        <span className="ml-auto text-muted-foreground">当前税额口径：<strong className="text-ink">{data.config.separateTax ? '一般纳税人（拆分进项税额）' : '小规模/默认（全额计入费用）'}</strong></span>
      </div>}

      {data && data.warnings.length > 0 && <div role="status" className="mb-5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs leading-6 text-amber-900"><p className="flex items-center gap-1.5 font-semibold"><TriangleAlert className="size-4" />导出前请留意以下核对提示（已自动调平借贷，但建议核对业务单据）：</p><ul className="mt-1 list-disc pl-5">{data.warnings.map((w, idx) => <li key={idx}>{w}</li>)}</ul></div>}

      <div className="rounded-2xl border border-border bg-[#fcfdfc] p-4 text-xs text-muted-foreground mb-4 flex items-start gap-2"><BookOpenCheck className="mt-0.5 size-4 shrink-0 text-primary" />口径规则：只纳入本月实际完成资金收付的单据（已打款报销单、已付款对公计划、已发放工资、手工登记收支）；未付款报销草稿与未执行付款计划不提前入账，已生成的自动现金流不重复计入，杜绝重复记账。</div>

      {loading ? <div className="rounded-2xl border border-border bg-white p-12 text-center text-sm text-muted-foreground">正在汇总本月单据并生成分录…</div> : !data || data.entries.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-[#fcfdfc] p-12 text-center"><div className="font-medium text-ink">本月暂无可生成凭证的已完成收付单据</div><p className="mt-2 text-xs text-muted-foreground">完成报销打款、付款计划打款、工资发放或手工记一笔收支后，再来导出本月记账凭证。</p></div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-[#fcfdfc]">
          <table className="w-full min-w-[1000px] text-left text-xs">
            <thead className="bg-[#f5f7f6] text-muted-foreground"><tr><th className="px-3 py-3">凭证字号 / 日期</th><th className="px-3 py-3">摘要</th><th className="px-3 py-3">科目编码</th><th className="px-3 py-3">科目名称</th><th className="px-3 py-3 text-right">借方金额</th><th className="px-3 py-3 text-right">贷方金额</th><th className="px-3 py-3">来源</th></tr></thead>
            <tbody className="divide-y divide-border/70">{data.entries.map((row) => (
              <tr key={`${row.voucherNo}-${row.lineNo}`} className={row.lineNo === 1 ? 'border-t-2 border-t-border' : ''}>
                <td className="px-3 py-2.5"><span className="font-mono font-medium text-ink">{row.voucherNo}</span><div className="font-mono text-muted-foreground">{row.date}</div></td>
                <td className="px-3 py-2.5 text-ink">{row.summary}</td>
                <td className="px-3 py-2.5 font-mono">{row.subjectCode}</td>
                <td className="px-3 py-2.5 font-medium text-ink">{row.subjectName}</td>
                <td className="px-3 py-2.5 text-right font-mono">{row.debit > 0 ? money(row.debit) : ''}</td>
                <td className="px-3 py-2.5 text-right font-mono">{row.credit > 0 ? money(row.credit) : ''}</td>
                <td className="px-3 py-2.5 text-muted-foreground">{row.sourceLabel}<div className="font-mono">{row.sourceRef}</div></td>
              </tr>
            ))}
            <tr className="bg-[#f5f7f6] font-semibold text-ink"><td colSpan={4} className="px-3 py-3 text-right">全月合计</td><td className="px-3 py-3 text-right font-mono">{money(data.summary.totalDebit)}</td><td className="px-3 py-3 text-right font-mono">{money(data.summary.totalCredit)}</td><td /></tr>
          </tbody>
        </table>
      </div>
      )}

      <Dialog open={configOpen} onOpenChange={setConfigOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader><DialogTitle>科目映射设置</DialogTitle><DialogDescription>科目格式为「科目编码 科目名称」（编码与名称之间空一格，例如 <code className="font-mono">5602.02 管理费用-办公费</code>）。科目编码会以文本格式导出，不会丢失末尾 0。</DialogDescription></DialogHeader>
          {!canEditConfig && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">仅财务角色可修改会计科目映射；BOSS 可查看当前映射、预览与导出凭证。</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium">银行存款科目<Input disabled={!canEditConfig} value={configForm.bankSubject} onChange={(e) => setConfigForm({ ...configForm, bankSubject: e.target.value })} className="mt-1.5 h-11 font-mono text-xs" /></label>
            <label className="block text-sm font-medium">默认收入科目<Input disabled={!canEditConfig} value={configForm.incomeSubject} onChange={(e) => setConfigForm({ ...configForm, incomeSubject: e.target.value })} className="mt-1.5 h-11 font-mono text-xs" /></label>
            <label className="block text-sm font-medium">进项税额科目<Input disabled={!canEditConfig} value={configForm.taxSubject} onChange={(e) => setConfigForm({ ...configForm, taxSubject: e.target.value })} className="mt-1.5 h-11 font-mono text-xs" /></label>
            <label className="block text-sm font-medium">工资费用科目<Input disabled={!canEditConfig} value={configForm.salarySubject} onChange={(e) => setConfigForm({ ...configForm, salarySubject: e.target.value })} className="mt-1.5 h-11 font-mono text-xs" /></label>
            <label className="block text-sm font-medium sm:col-span-2">代扣社保及个税科目<Input disabled={!canEditConfig} value={configForm.withholdingSubject} onChange={(e) => setConfigForm({ ...configForm, withholdingSubject: e.target.value })} className="mt-1.5 h-11 font-mono text-xs" /></label>
          </div>
          <div className="mt-4 flex items-center justify-between rounded-xl bg-[#f5f7f6] px-4 py-3">
            <div><div className="text-sm font-medium text-ink">拆分增值税进项税额</div><p className="mt-0.5 text-xs text-muted-foreground">一般纳税人勾选（税额单独借方入账）；小规模纳税人请关闭（税额全额进费用）。</p></div>
            <Switch aria-label="拆分增值税进项税额" disabled={!canEditConfig} checked={configForm.separateTax} onCheckedChange={(checked) => setConfigForm({ ...configForm, separateTax: checked })} />
          </div>
          <div className="mt-4">
            <div className="mb-2 text-sm font-semibold text-ink">费用类别对应会计科目</div>
            <div className="grid gap-3 sm:grid-cols-2">
              {categories.map((cat) => <label key={cat} className="block text-xs font-medium text-muted-foreground">{cat}<Input disabled={!canEditConfig} value={configForm.categoryMap[cat] || ''} onChange={(e) => setConfigForm({ ...configForm, categoryMap: { ...configForm.categoryMap, [cat]: e.target.value } })} className="mt-1 h-10 bg-white font-mono text-xs text-ink" /></label>)}
            </div>
          </div>
          {configError && <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800">{configError}</p>}
          <DialogFooter><Button type="button" variant="outline" onClick={() => setConfigOpen(false)}>{canEditConfig ? '取消' : '关闭'}</Button>{canEditConfig && <Button type="button" onClick={() => void saveConfig()} disabled={savingConfig}>{savingConfig ? '保存中…' : '保存科目映射'}</Button>}</DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
