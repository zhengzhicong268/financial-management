export interface PayrollRates {
  pensionRateBp: number
  medicalRateBp: number
  medicalFixedCents: number
  unemploymentRateBp: number
  housingFundRateBp: number
  companyHousingFundRateBp: number
}

export const DEFAULT_PAYROLL_RATES: PayrollRates = {
  pensionRateBp: 800,
  medicalRateBp: 200,
  medicalFixedCents: 1000,
  unemploymentRateBp: 50,
  housingFundRateBp: 1000,
  companyHousingFundRateBp: 1000,
}

export interface PayrollCalcInput {
  employeeType: 'REGULAR' | 'LABOR'
  grossCents: number
  socialBaseCents: number
  housingBaseCents: number
  extraDeductionCents: number
  otherDeductionCents: number
  /** 本年此前已发薪月份的税前收入合计 */
  priorGrossCents: number
  /** 本年此前已发薪月份已预扣个税合计 */
  priorTaxPaidCents: number
  /** 本年此前已发薪月份累计的（个人社保+个人公积金+专项附加扣除）合计 */
  priorDeductionsCents: number
  /** 本年此前已发薪月份数（累计减除费用按 5000 元 × 已发薪月数计算） */
  priorMonthsCount: number
}

export interface PayrollCalcResult {
  grossCents: number
  pensionCents: number
  medicalCents: number
  unemploymentCents: number
  socialInsuranceCents: number
  housingFundCents: number
  extraDeductionCents: number
  otherDeductionCents: number
  cumulativeIncomeCents: number
  cumulativeDeductionCents: number
  taxableIncomeCents: number
  cumulativeTaxDueCents: number
  taxCents: number
  netCents: number
  companyHousingFundCents: number
}

const ANNUAL_BRACKETS = [
  { limit: 3_600_000, rateBp: 300, quickCents: 0 },
  { limit: 14_400_000, rateBp: 1000, quickCents: 252_000 },
  { limit: 30_000_000, rateBp: 2000, quickCents: 1_692_000 },
  { limit: 42_000_000, rateBp: 2500, quickCents: 3_192_000 },
  { limit: 66_000_000, rateBp: 3000, quickCents: 5_292_000 },
  { limit: 96_000_000, rateBp: 3500, quickCents: 8_592_000 },
  { limit: Infinity, rateBp: 4500, quickCents: 18_192_000 },
]

const LABOR_BRACKETS = [
  { limit: 2_000_000, rateBp: 2000, quickCents: 0 },
  { limit: 5_000_000, rateBp: 3000, quickCents: 200_000 },
  { limit: Infinity, rateBp: 4000, quickCents: 700_000 },
]

function roundBp(cents: number, bp: number): number {
  return Math.round((cents * bp) / 10000)
}

function graduated(cents: number, brackets: { limit: number; rateBp: number; quickCents: number }[]): number {
  if (cents <= 0) return 0
  const b = brackets.find((item) => cents <= item.limit)!
  return Math.max(0, roundBp(cents, b.rateBp) - b.quickCents)
}

export function calcMonthlyPayroll(input: PayrollCalcInput, rates: PayrollRates = DEFAULT_PAYROLL_RATES): PayrollCalcResult {
  const gross = Math.max(0, Math.round(input.grossCents))
  const otherDeductionCents = Math.max(0, Math.round(input.otherDeductionCents))

  if (input.employeeType === 'LABOR') {
    // 劳务报酬按次预扣：收入≤4000减800，>4000减20%，三级超额累进
    const expenseDeduction = gross <= 400_000 ? Math.min(gross, 80_000) : Math.round(gross * 0.2)
    const taxable = Math.max(0, gross - expenseDeduction)
    const tax = graduated(taxable, LABOR_BRACKETS)
    const net = Math.max(0, gross - tax - otherDeductionCents)
    return {
      grossCents: gross,
      pensionCents: 0, medicalCents: 0, unemploymentCents: 0, socialInsuranceCents: 0, housingFundCents: 0,
      extraDeductionCents: 0, otherDeductionCents,
      cumulativeIncomeCents: gross, cumulativeDeductionCents: expenseDeduction, taxableIncomeCents: taxable,
      cumulativeTaxDueCents: tax, taxCents: tax, netCents: net, companyHousingFundCents: 0,
    }
  }

  const socialBase = Math.max(0, Math.round(input.socialBaseCents))
  const housingBase = Math.max(0, Math.round(input.housingBaseCents))
  const pensionCents = roundBp(socialBase, rates.pensionRateBp)
  const medicalCents = roundBp(socialBase, rates.medicalRateBp) + (rates.medicalRateBp > 0 ? Math.round(rates.medicalFixedCents) : 0)
  const unemploymentCents = roundBp(socialBase, rates.unemploymentRateBp)
  const socialInsuranceCents = pensionCents + medicalCents + unemploymentCents
  const housingFundCents = roundBp(housingBase, rates.housingFundRateBp)
  const companyHousingFundCents = roundBp(housingBase, rates.companyHousingFundRateBp)
  const extraDeductionCents = Math.max(0, Math.round(input.extraDeductionCents))

  const monthsEmployed = input.priorMonthsCount + 1
  const cumulativeIncomeCents = Math.max(0, input.priorGrossCents) + gross
  const cumulativeDeductionCents = Math.max(0, input.priorDeductionsCents) + socialInsuranceCents + housingFundCents + extraDeductionCents + monthsEmployed * 500_000
  const taxableIncomeCents = Math.max(0, cumulativeIncomeCents - cumulativeDeductionCents)
  const cumulativeTaxDueCents = graduated(taxableIncomeCents, ANNUAL_BRACKETS)
  const taxCents = Math.max(0, cumulativeTaxDueCents - Math.max(0, input.priorTaxPaidCents))
  const netCents = Math.max(0, gross - socialInsuranceCents - housingFundCents - taxCents - otherDeductionCents)

  return {
    grossCents: gross,
    pensionCents, medicalCents, unemploymentCents, socialInsuranceCents, housingFundCents,
    extraDeductionCents, otherDeductionCents, cumulativeIncomeCents, cumulativeDeductionCents,
    taxableIncomeCents, cumulativeTaxDueCents, taxCents, netCents, companyHousingFundCents,
  }
}
