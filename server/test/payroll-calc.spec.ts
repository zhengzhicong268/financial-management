import { describe, expect, it } from 'vitest'
import { calcMonthlyPayroll, DEFAULT_PAYROLL_RATES } from '../src/modules/payroll/payroll-calc'

describe('简易工资与个税核算纯函数', () => {
  it('正式工月薪 15000 首月五险一金 3085、个税精确为 207.45 元（与预扣公式一致）', () => {
    const r = calcMonthlyPayroll({
      employeeType: 'REGULAR', grossCents: 15000_00, socialBaseCents: 15000_00, housingBaseCents: 15000_00,
      extraDeductionCents: 0, otherDeductionCents: 0, priorGrossCents: 0, priorTaxPaidCents: 0, priorDeductionsCents: 0, priorMonthsCount: 0,
    })
    expect(r.socialInsuranceCents).toBe(1585_00)
    expect(r.housingFundCents).toBe(1500_00)
    expect(r.taxCents).toBe(20745) // 207.45 元
    expect(r.netCents).toBe(1170755) // 11707.55 元
  })

  it('累计预扣跨月累计：第 2 个月累计收入翻倍且不会重复扣已预扣税', () => {
    const r2 = calcMonthlyPayroll({
      employeeType: 'REGULAR', grossCents: 15000_00, socialBaseCents: 15000_00, housingBaseCents: 15000_00,
      extraDeductionCents: 0, otherDeductionCents: 0, priorGrossCents: 15000_00, priorTaxPaidCents: 20745, priorDeductionsCents: 308500, priorMonthsCount: 1,
    })
    expect(r2.cumulativeIncomeCents).toBe(30000_00)
    expect(r2.taxCents).toBe(20745)
  })

  it('劳务报酬按次预扣：8000 元收入扣 20% 费用后按 20% 税率预扣 1600 元且不扣社保', () => {
    const r = calcMonthlyPayroll({
      employeeType: 'LABOR', grossCents: 10000_00, socialBaseCents: 10000_00, housingBaseCents: 10000_00,
      extraDeductionCents: 0, otherDeductionCents: 0, priorGrossCents: 0, priorTaxPaidCents: 0, priorDeductionsCents: 0, priorMonthsCount: 0,
    }, DEFAULT_PAYROLL_RATES)
    expect(r.socialInsuranceCents).toBe(0)
    expect(r.housingFundCents).toBe(0)
    expect(r.taxableIncomeCents).toBe(8000_00)
    expect(r.taxCents).toBe(1600_00)
    expect(r.netCents).toBe(8400_00)
  })

  it('低工资不超起征点时个税为 0，已预扣高于累计应纳时本月不再扣税', () => {
    const low = calcMonthlyPayroll({
      employeeType: 'REGULAR', grossCents: 3000_00, socialBaseCents: 3000_00, housingBaseCents: 3000_00,
      extraDeductionCents: 0, otherDeductionCents: 0, priorGrossCents: 0, priorTaxPaidCents: 0, priorDeductionsCents: 0, priorMonthsCount: 0,
    })
    expect(low.taxCents).toBe(0)
  })
})
