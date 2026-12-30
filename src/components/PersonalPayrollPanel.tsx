import { useEffect, useMemo, useState } from 'react'
import { Calculator } from 'lucide-react'
import { Field } from '@/components/shared'
import { Input } from '@/components/ui/input'
import { apiRequest } from '@/lib/api'
import { calcMonthlyPayroll, DEFAULT_PAYROLL_RATES, type PayrollRates } from '@/lib/payroll-calc'
import { money } from '@/lib/finance'

interface ProfileDefaults { profile: { baseSalary: number; socialBase: number; extraDeduction: number; employeeType: 'REGULAR' | 'LABOR' } | null }

export default function PersonalPayrollPanel() {
  const [rates, setRates] = useState<PayrollRates>(DEFAULT_PAYROLL_RATES)
  const [employeeType, setEmployeeType] = useState<'REGULAR' | 'LABOR'>('REGULAR')
  const [gross, setGross] = useState('10000')
  const [socialBase, setSocialBase] = useState('10000')
  const [housingBase, setHousingBase] = useState('10000')
  const [extraDeduction, setExtraDeduction] = useState('0')
  const [otherDeduction, setOtherDeduction] = useState('0')
  const [targetMonth, setTargetMonth] = useState(1)
  const [loadedDefaults, setLoadedDefaults] = useState(false)

  useEffect(() => {
    apiRequest<PayrollRates>('/payroll/rates').then(setRates).catch(() => {})
    apiRequest<ProfileDefaults>('/payroll/my-profile').then((res) => {
      if (res.profile) {
        setGross(String(res.profile.baseSalary))
        setSocialBase(String(res.profile.socialBase))
        setExtraDeduction(String(res.profile.extraDeduction))
        setEmployeeType(res.profile.employeeType)
        setHousingBase(String(res.profile.socialBase))
      }
      setLoadedDefaults(true)
    }).catch(() => setLoadedDefaults(true))
  }, [])

  const series = useMemo(() => {
    const grossC = Math.max(0, Math.round((Number(gross) || 0) * 100))
    const socialC = Math.max(0, Math.round((Number(socialBase) || 0) * 100))
    const housingC = Math.max(0, Math.round((Number(housingBase) || 0) * 100))
    const extraC = Math.max(0, Math.round((Number(extraDeduction) || 0) * 100))
    const otherC = Math.max(0, Math.round((Number(otherDeduction) || 0) * 100))
    let priorGross = 0, priorTax = 0, priorDed = 0, priorCount = 0
    const out = []
    for (let m = 1; m <= 12; m += 1) {
      const r = calcMonthlyPayroll({ employeeType, grossCents: grossC, socialBaseCents: socialC, housingBaseCents: housingC, extraDeductionCents: extraC, otherDeductionCents: otherC, priorGrossCents: priorGross, priorTaxPaidCents: priorTax, priorDeductionsCents: priorDed, priorMonthsCount: priorCount }, rates)
      out.push({ month: m, ...r })
      priorGross += grossC
      priorTax += r.taxCents
      priorDed += r.socialInsuranceCents + r.housingFundCents + r.extraDeductionCents
      priorCount += 1
    }
    return out
  }, [employeeType, gross, socialBase, housingBase, extraDeduction, otherDeduction, rates])

  const cur = series[Math.min(12, Math.max(1, targetMonth)) - 1]
  const socialPct = (rates.pensionRateBp + rates.medicalRateBp + rates.unemploymentRateBp) / 100
  const housingPct = rates.housingFundRateBp / 100

  return (
    <section aria-label="个人工资测算器" className="rounded-2xl border border-border bg-[#fcfdfc] p-5 md:p-6">
      <div className="flex items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-xl bg-[#e5efe8] text-primary"><Calculator className="size-5" /></span>
        <div>
          <h2 className="font-display text-lg font-semibold text-ink">个人工资与个税测算器</h2>
          <p className="mt-1 text-xs text-muted-foreground">即时计算，不在公司账本留痕。正式工按累计预扣七级个税，劳务报酬按次预扣；社保比例采用公司当前设置（个人社保 {socialPct.toFixed(2)}%、公积金 {housingPct.toFixed(2)}%）。</p>
        </div>
      </div>
      {loadedDefaults && (
        <div className="mt-5 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="计税类型"><select aria-label="个人计税类型" value={employeeType} onChange={(e) => setEmployeeType(e.target.value as 'REGULAR' | 'LABOR')} className="h-11 w-full rounded-md border border-input bg-white px-3 text-sm"><option value="REGULAR">正式工（工资薪金累计预扣）</option><option value="LABOR">劳务报酬（按次预扣）</option></select></Field>
            <Field label={employeeType === 'LABOR' ? '本次劳务收入（元）' : '税前月工资（元）'}><Input aria-label="测算税前月薪" type="number" min="0" step="100" value={gross} onChange={(e) => { setGross(e.target.value); setSocialBase(e.target.value); setHousingBase(e.target.value) }} className="h-11 bg-white font-mono" /></Field>
            {employeeType === 'REGULAR' && <>
              <Field label="社保缴费基数（元）"><Input aria-label="测算社保基数" type="number" min="0" value={socialBase} onChange={(e) => setSocialBase(e.target.value)} className="h-11 bg-white font-mono" /></Field>
              <Field label="公积金缴费基数（元）"><Input aria-label="测算公积金基数" type="number" min="0" value={housingBase} onChange={(e) => setHousingBase(e.target.value)} className="h-11 bg-white font-mono" /></Field>
              <Field label="每月专项附加扣除（元）" hint="子女教育、房贷利息、赡养老人等合计"><Input aria-label="测算专项附加扣除" type="number" min="0" step="100" value={extraDeduction} onChange={(e) => setExtraDeduction(e.target.value)} className="h-11 bg-white font-mono" /></Field>
              <Field label="查看第几个月（1–12）"><Input aria-label="测算第几个月" type="number" min="1" max="12" value={targetMonth} onChange={(e) => setTargetMonth(Math.max(1, Math.min(12, Number(e.target.value) || 1)))} className="h-11 bg-white font-mono" /></Field>
            </>}
            <Field label="其他扣款（元，不参与税前扣除）"><Input aria-label="测算其他扣款" type="number" min="0" value={otherDeduction} onChange={(e) => setOtherDeduction(e.target.value)} className="h-11 bg-white font-mono" /></Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl bg-[#f3f7f4] p-4"><div className="text-xs text-muted-foreground">{employeeType === 'LABOR' ? '收入金额' : `第 ${cur.month} 个月税前收入`}</div><div className="mt-1.5 font-mono text-xl font-semibold text-ink">{money(cur.grossCents / 100)}</div></div>
            {employeeType === 'REGULAR' && <div className="rounded-xl bg-[#f3f7f4] p-4"><div className="text-xs text-muted-foreground">五险一金个人扣除</div><div className="mt-1.5 font-mono text-xl font-semibold text-ink">{money((cur.socialInsuranceCents + cur.housingFundCents) / 100)}</div><div className="mt-1 text-[11px] text-muted-foreground">社保 {money(cur.socialInsuranceCents / 100)} + 公积金 {money(cur.housingFundCents / 100)}</div></div>}
            <div className="rounded-xl bg-amber-50 p-4"><div className="text-xs text-amber-800">预扣个人所得税</div><div className="mt-1.5 font-mono text-xl font-semibold text-amber-900">{money(cur.taxCents / 100)}</div><div className="mt-1 text-[11px] text-amber-800/80">应纳税所得额 {money(cur.taxableIncomeCents / 100)}</div></div>
            <div className="rounded-xl bg-primary p-4 text-white"><div className="text-xs text-white/80">实发到手工资</div><div className="mt-1.5 font-mono text-xl font-semibold">{money(cur.netCents / 100)}</div><div className="mt-1 text-[11px] text-white/70">公司另承担公积金参考 {money(cur.companyHousingFundCents / 100)}</div></div>
          </div>

          {employeeType === 'REGULAR' && (
            <>
              <p className="rounded-xl bg-[#f7f9f8] px-4 py-3 text-xs leading-6 text-muted-foreground">
                计算过程：截至本月累计收入 {money(cur.cumulativeIncomeCents / 100)} − 累计减除费用 {money(cur.cumulativeDeductionCents / 100)}（含 5000 元/月 × {cur.month} 个月、累计五险一金与专项附加扣除）＝ 应纳税所得额 <strong className="text-ink">{money(cur.taxableIncomeCents / 100)}</strong>；累计应纳个税 {money(cur.cumulativeTaxDueCents / 100)} − 此前月份已预扣 = 本月个税 <strong className="text-ink">{money(cur.taxCents / 100)}</strong>。受雇月数按连续发薪月数估算。
              </p>
              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full min-w-[640px] text-left text-xs">
                  <thead className="bg-[#f5f7f6] text-muted-foreground"><tr><th className="px-3 py-2.5">月份</th><th className="px-3 py-2.5 text-right">税前</th><th className="px-3 py-2.5 text-right">个人五险一金</th><th className="px-3 py-2.5 text-right">累计应纳税所得额</th><th className="px-3 py-2.5 text-right">本月个税</th><th className="px-3 py-2.5 text-right">实发工资</th></tr></thead>
                  <tbody className="divide-y divide-border">{series.map((row) => <tr key={row.month} className={row.month === cur.month ? 'bg-[#eef6f0] font-semibold text-primary' : 'text-ink'}><td className="px-3 py-2">{row.month} 月</td><td className="px-3 py-2 text-right font-mono">{money(row.grossCents / 100)}</td><td className="px-3 py-2 text-right font-mono">{money((row.socialInsuranceCents + row.housingFundCents) / 100)}</td><td className="px-3 py-2 text-right font-mono">{money(row.taxableIncomeCents / 100)}</td><td className="px-3 py-2 text-right font-mono">{money(row.taxCents / 100)}</td><td className="px-3 py-2 text-right font-mono">{money(row.netCents / 100)}</td></tr>)}</tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  )
}
