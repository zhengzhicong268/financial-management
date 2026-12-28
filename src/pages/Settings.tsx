import { useEffect, useRef, useState } from 'react'
import { Building2, Check, CloudUpload, DatabaseBackup, Download, FileCheck2, KeyRound, RotateCcw, ShieldCheck, Upload, UsersRound } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader, Field } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { useFinance } from '@/hooks/useFinanceData'
import { money, normalizeTaxId } from '@/lib/finance'
import type { FinanceData } from '@/types'

const phases = [
  { title: '第一阶段 · 现在可用', subtitle: '个人与小团队试用', items: ['发票 PDF / XML / 图片识别与人工校正', '员工 / 财务 / BOSS / 人事 / admin 身份与账号管理', '费用、发票、报销单关联台账', '月度趋势与报销统计', 'CSV 导出、JSON 备份与恢复'] },
  { title: '第二阶段 · 团队上线前', subtitle: '建议优先投入', items: ['服务端账号认证与人事 / BOSS / 财务 / admin 权限隔离', '云端数据库与加密附件存储，手机远程上传', '可配置审批流、消息通知与操作审计日志', '服务端 OCR、发票查重和自动备份'] },
  { title: '第三阶段 · 业务扩展', subtitle: '按真实需求迭代', items: ['部门 / 项目预算、成本中心和超预算审批', '供应商档案、合同、付款计划与银行流水对账', '发票验真通道、OFD 解析和电子会计档案', '财务软件凭证接口与经营分析看板'] },
]

export default function Settings() {
  const finance = useFinance()
  const { settings, saveSettings, resetDemo, importData } = finance
  const [form, setForm] = useState(settings)
  const [resetOpen, setResetOpen] = useState(false)
  const [error, setError] = useState('')
  const importRef = useRef<HTMLInputElement>(null)

  useEffect(() => setForm(settings), [settings])

  const save = (event: React.FormEvent) => {
    event.preventDefault()
    if (!form.companyName.trim()) return setError('请填写企业名称')
    if (!/^[0-9A-Z]{15}$|^[0-9A-Z]{18}$|^[0-9A-Z]{20}$/.test(normalizeTaxId(form.taxId))) return setError('税号应为 15、18 或 20 位数字和大写字母')
    if (form.monthlyBudget < 0) return setError('月度预算不能小于 0')
    saveSettings({ ...form, companyName: form.companyName.trim(), taxId: normalizeTaxId(form.taxId), reimburserName: form.reimburserName.trim() || '我' })
    setError('')
    toast.success('企业设置已保存')
  }

  const backup = () => {
    const data: FinanceData = { invoices: finance.invoices, expenses: finance.expenses, reimbursements: finance.reimbursements, settings: finance.settings }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `明晰财务备份_${new Date().toISOString().slice(0, 10)}.json`
    anchor.click()
    URL.revokeObjectURL(url)
    toast.success('数据备份已下载')
  }

  const restore = async (file?: File) => {
    if (!file) return
    try {
      const data = JSON.parse(await file.text()) as FinanceData
      if (!importData(data)) throw new Error('invalid')
      toast.success('备份数据已恢复')
    } catch {
      toast.error('备份文件格式不正确，请选择本系统导出的 JSON 文件')
    } finally {
      if (importRef.current) importRef.current.value = ''
    }
  }

  return <>
    <PageHeader title="设置与规划" description="维护企业抬头、预算和提醒偏好，并查看从个人工具升级为团队系统的实施路径。" />
    <div className="grid gap-6 xl:grid-cols-[1fr_1.25fr]">
      <div className="space-y-6">
        <section className="rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6">
          <div className="flex items-center gap-3"><span className="flex size-10 items-center justify-center rounded-xl bg-[#e5efe8] text-primary"><Building2 className="size-5" /></span><div><h2 className="font-display text-lg font-semibold text-ink">企业与偏好</h2><p className="mt-1 text-xs text-muted-foreground">用于发票抬头核对和月度统计</p></div></div>
          <form onSubmit={save} className="mt-6 space-y-4">
            <Field label="企业法定名称"><Input value={form.companyName} onChange={(event) => setForm((current) => ({ ...current, companyName: event.target.value }))} className="h-11 bg-white" /></Field>
            <Field label="统一社会信用代码 / 纳税人识别号" hint="上传发票时自动比对该税号，格式校验不等于税务验真。"><Input value={form.taxId} onChange={(event) => setForm((current) => ({ ...current, taxId: event.target.value.toUpperCase() }))} className="h-11 bg-white font-mono" /></Field>
            <Field label="月度费用预算（元）"><Input type="number" min="0" step="100" value={form.monthlyBudget} onChange={(event) => setForm((current) => ({ ...current, monthlyBudget: Number(event.target.value) }))} className="h-11 bg-white font-mono" /></Field>
            <div className="flex min-h-14 items-center justify-between gap-4 rounded-xl bg-[#f5f7f6] px-4"><div><div className="text-sm font-medium text-ink">待办提醒</div><div className="mt-1 text-xs text-muted-foreground">显示待审批、待打款和抬头异常</div></div><Switch aria-label="开启待办提醒" checked={form.reminderEnabled} onCheckedChange={(checked) => setForm((current) => ({ ...current, reminderEnabled: checked }))} /></div>
            {error && <p role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}
            <Button type="submit" className="h-11"><Check />保存企业设置</Button>
          </form>
        </section>

        <section className="rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6">
          <div className="flex items-center gap-3"><span className="flex size-10 items-center justify-center rounded-xl bg-[#e5efe8] text-primary"><DatabaseBackup className="size-5" /></span><div><h2 className="font-display text-lg font-semibold text-ink">数据与安全</h2><p className="mt-1 text-xs text-muted-foreground">当前数据仅保存在此浏览器</p></div></div>
          <div className="mt-5 rounded-xl bg-[#f3f7f4] p-4 text-sm leading-6 text-muted-foreground"><ShieldCheck className="mb-2 size-5 text-primary" />发票文件在本地解析，记录自动保存到浏览器 localStorage。清理浏览器数据会丢失记录；本地登录只用于体验身份权限，不等于安全的服务端认证。原始附件、真实账号和跨设备同步需要接入团队后端。</div>
          <div className="mt-4 grid gap-2 sm:grid-cols-2"><Button type="button" variant="outline" onClick={backup} className="h-11"><Download />下载 JSON 备份</Button><Button type="button" variant="outline" onClick={() => importRef.current?.click()} className="h-11"><Upload />从备份恢复</Button></div>
          <input ref={importRef} type="file" accept=".json,application/json" className="hidden" onChange={(event) => void restore(event.target.files?.[0])} />
          <button type="button" onClick={() => setResetOpen(true)} className="mt-4 flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm text-rose-700 hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><RotateCcw className="size-4" />恢复初始演示数据</button>
        </section>
      </div>

      <div className="space-y-6">
        <section className="overflow-hidden rounded-2xl bg-[#173f31] p-6 text-white md:p-7">
          <div className="flex flex-col gap-5 md:flex-row md:items-start md:justify-between"><div><div className="flex items-center gap-2 text-sm text-[#b8d1c2]"><UsersRound className="size-4" />10 人小团队建议配置</div><h2 className="mt-3 font-display text-2xl font-semibold">从“个人记账”走向“团队协作”</h2><p className="mt-3 max-w-xl text-sm leading-6 text-[#c4d8cb]">建议 7 名员工提交票据，1 名部门负责人审批，1 名财务复核打款，1 名管理员维护权限与备份。角色人数可按实际兼任调整。</p></div><span className="w-fit shrink-0 rounded-full bg-white/10 px-3 py-1.5 text-xs text-[#d5e6db]">云端能力待接入</span></div>
          <div className="mt-6 grid gap-3 sm:grid-cols-3"><div className="rounded-xl bg-white/[0.06] p-4"><KeyRound className="size-5 text-[#b7dfc5]" /><div className="mt-3 text-sm font-medium">分权与审批</div><p className="mt-1 text-xs leading-5 text-[#b8d1c2]">员工只看自己的单据，财务处理全公司数据。</p></div><div className="rounded-xl bg-white/[0.06] p-4"><CloudUpload className="size-5 text-[#b7dfc5]" /><div className="mt-3 text-sm font-medium">远程上传</div><p className="mt-1 text-xs leading-5 text-[#b8d1c2]">HTTPS、对象存储、附件加密和访问有效期。</p></div><div className="rounded-xl bg-white/[0.06] p-4"><FileCheck2 className="size-5 text-[#b7dfc5]" /><div className="mt-3 text-sm font-medium">审计与备份</div><p className="mt-1 text-xs leading-5 text-[#b8d1c2]">所有状态变更留痕，数据库每日自动备份。</p></div></div>
        </section>

        <section className="rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6"><h2 className="font-display text-lg font-semibold text-ink">产品迭代路线</h2><p className="mt-1 text-xs text-muted-foreground">先把票据与报销闭环跑顺，再扩展协同和经营能力</p><div className="mt-6 space-y-6">{phases.map((phase, index) => <div key={phase.title} className="relative grid gap-4 sm:grid-cols-[160px_1fr]"><div><div className="text-sm font-semibold text-primary">{phase.title}</div><div className="mt-1 text-xs text-muted-foreground">{phase.subtitle}</div></div><ul className="space-y-2.5">{phase.items.map((item) => <li key={item} className="flex gap-2.5 text-sm leading-6 text-muted-foreground"><span className={`mt-2 size-1.5 shrink-0 rounded-full ${index === 0 ? 'bg-primary' : index === 1 ? 'bg-[#d0835e]' : 'bg-[#8b9a91]'}`} />{item}</li>)}</ul></div>)}</div></section>

        <section className="rounded-2xl border border-[#e4d4c9] bg-[#fbf7f4] p-5 md:p-6"><h2 className="font-display text-lg font-semibold text-ink">上线前必须确认</h2><div className="mt-4 grid gap-4 text-sm leading-6 text-muted-foreground sm:grid-cols-2"><p><strong className="block text-ink">财务口径</strong>明确支出按发生日还是入账日统计、员工垫付与公司付款如何区分、报销驳回后如何重提。</p><p><strong className="block text-ink">合规边界</strong>OCR 只做信息提取；税务验真、电子档案保存期限和凭证接口需由财务确认并另行接入。</p><p><strong className="block text-ink">安全要求</strong>传输与存储加密、最小权限、附件访问日志、离职账号回收、备份恢复演练。</p><p><strong className="block text-ink">预算参考</strong>当前月度预算 {money(settings.monthlyBudget)}。正式上云前先根据 10 人月度票据量估算 OCR 与存储成本。</p></div></section>
      </div>
    </div>

    <AlertDialog open={resetOpen} onOpenChange={setResetOpen}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>恢复初始演示数据？</AlertDialogTitle><AlertDialogDescription>当前浏览器中的所有新增和修改都会被演示数据替换。建议先下载 JSON 备份，此操作无法撤销。</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel className="h-11">取消</AlertDialogCancel><AlertDialogAction onClick={() => { resetDemo(); setResetOpen(false); toast.success('已恢复初始演示数据') }} className="h-11 bg-rose-700 hover:bg-rose-800">确认恢复</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </>
}
