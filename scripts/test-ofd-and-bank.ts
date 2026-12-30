import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { zipSync, strToU8 } from 'fflate'
import { extractOfdTextFromBuffer } from '../src/lib/ofd.ts'
import { parseInvoiceText } from '../src/lib/ocr.ts'
import { loadBankTable, parseBankTable } from '../server/src/modules/cashflow/bank-statement.parser.ts'

const requireFromServer = createRequire(new URL('../server/package.json', import.meta.url))
const iconv = requireFromServer('iconv-lite') as { encode: (text: string, encoding: string) => Buffer }

function textObj(id: string, x: number, y: number, text: string): string {
  return `<ofd:TextObject ID="${id}" X="${x}" Y="${y}"><ofd:TextCode X="0" Y="0">${text}</ofd:TextCode></ofd:TextObject>`
}

test('OFD 包内嵌 XML 字段优先与版面文字重建（乱序 TextObject 按行重排）', () => {
  const layoutXml = `<?xml version="1.0" encoding="utf-8"?>
<ofd:PageContent xmlns:ofd="http://www.ofdspec.org/2013"><ofd:Content><ofd:Layer>
${textObj('2', 280, 80, '开票日期：2026年12月30日')}
${textObj('1', 100, 40, '电子发票（普通发票）')}
${textObj('4', 40, 150, '统一社会信用代码/纳税人识别号：91310115MA1K4X8W6G')}
${textObj('6', 40, 210, '统一社会信用代码/纳税人识别号：91310115MA7F2P8N44')}
${textObj('3', 40, 80, '发票号码：25312000000123456789')}
${textObj('5', 40, 180, '销售方名称：上海出行汽车服务有限公司')}
${textObj('7', 40, 120, '购买方名称：上海云枢科技有限公司')}
${textObj('8', 40, 240, '价税合计：¥74.95')}
${textObj('9', 40, 270, '合计税额：4.34')}
</ofd:Layer></ofd:Content></ofd:PageContent>`

  const embeddedInvoiceXml = `<?xml version="1.0"?><Invoice>
<fphm>25312000000999999999</fphm><kprq>2026-12-30</kprq>
<gmfmc>上海云枢科技有限公司</gmfmc><gmfnsrsbh>91310115MA1K4X8W6G</gmfnsrsbh>
<xsfmc>上海出行汽车服务有限公司</xsfmc><xsfnsrsbh>91310115MA7F2P8N44</xsfnsrsbh>
<jshj>88.50</jshj><hjse>5.01</hjse></Invoice>`

  const archive = zipSync({
    'OFD.xml': strToU8('<ofd:OFD xmlns:ofd="http://www.ofdspec.org/2013"><ofd:DocBody><ofd:DocRoot>Doc_0/Document.xml</ofd:DocRoot></ofd:DocBody></ofd:OFD>'),
    'Doc_0/Pages/Page_0/Content.xml': strToU8(layoutXml),
    'Doc_0/Attachs/invoice.xml': strToU8(embeddedInvoiceXml),
  })
  const text = extractOfdTextFromBuffer(archive)
  const parsed = parseInvoiceText(text)
  assert.equal(parsed.number, '25312000000999999999')
  assert.equal(parsed.date, '2026-12-30')
  assert.equal(parsed.buyerName, '上海云枢科技有限公司')
  assert.equal(parsed.sellerName, '上海出行汽车服务有限公司')
  assert.equal(parsed.buyerTaxId, '91310115MA1K4X8W6G')
  assert.equal(parsed.sellerTaxId, '91310115MA7F2P8N44')
  assert.equal(Number(parsed.amount), 88.5)
  assert.equal(Number(parsed.taxAmount), 5.01)

  const layoutOnlyText = extractOfdTextFromBuffer(zipSync({ 'Doc_0/Pages/Page_0/Content.xml': strToU8(layoutXml) }))
  const layoutParsed = parseInvoiceText(layoutOnlyText)
  assert.equal(layoutParsed.number, '25312000000123456789')
  assert.equal(layoutParsed.date, '2026-12-30')
  assert.equal(Number(layoutParsed.amount), 74.95)
  assert.equal(Number(layoutParsed.taxAmount), 4.34)
  assert.ok(layoutOnlyText.split('\n')[0].includes('电子发票（普通发票）'), '首行应为按 Y 坐标重排后的标题')
})

test('OFD 非 ZIP 或空内容时给出明确中文报错', () => {
  assert.throws(() => extractOfdTextFromBuffer(new Uint8Array([0x01, 0x02, 0x03])), /PK/)
  const emptyOfd = zipSync({ 'Doc_0/Document.xml': strToU8('<ofd:Document xmlns:ofd="http://www.ofdspec.org/2013" />') })
  assert.throws(() => extractOfdTextFromBuffer(emptyOfd), /未读取到票面文字/)
})

test('银行流水表头自动识别：收入/支出列、标题行偏移、日期金额清洗', () => {
  const result = parseBankTable([
    ['中国某银行电子回单明细'],
    ['交易日期', '摘要', '对方户名', '收入金额', '支出金额', '余额', '交易流水号'],
    ['2026/12/28', '报销打款', '周予安', '', '¥1,234.56', '100,000.00', 'TX001'],
    ['2026-12-29 10:30:00', '货款回款', '某客户公司', 5000, null, 105000, 'TX002'],
    ['', '空行跳过', '', '', '', '', ''],
  ])
  assert.equal(result.rows.length, 2)
  assert.equal(result.skipped, 1)
  assert.equal(result.rows[0].tradeDate, '2026-12-28')
  assert.equal(result.rows[0].direction, 'EXPENSE')
  assert.equal(result.rows[0].amountCents, 123456)
  assert.equal(result.rows[1].direction, 'INCOME')
  assert.equal(result.rows[1].amountCents, 500000)
})

test('银行流水借方/贷方标志与单列正负金额识别', () => {
  const debitCredit = parseBankTable([
    ['记账日期', '交易方向', '交易金额', '对方名称'],
    ['20261201', '借', 200, '员工A'],
    ['20261202', '贷', 800, '客户B'],
  ])
  assert.equal(debitCredit.rows[0].direction, 'EXPENSE')
  assert.equal(debitCredit.rows[1].direction, 'INCOME')

  const signedAmount = parseBankTable([
    ['交易日期', '摘要', '金额'],
    ['2026-12-03', '采购付款', -456.78],
    ['2026-12-04', '销售收款', '12,300.50'],
  ])
  assert.equal(signedAmount.rows[0].direction, 'EXPENSE')
  assert.equal(signedAmount.rows[0].amountCents, 45678)
  assert.equal(signedAmount.rows[1].direction, 'INCOME')
  assert.equal(signedAmount.rows[1].amountCents, 1230050)
})

test('GBK 编码 CSV 银行流水解码不乱码并正确解析', async () => {
  const csv = '交易日期,摘要,对方户名,收入,支出\n2026-12-30,报销付款,周予安,0,74.95\n2026-12-30,货款,上海示例客户有限公司,1280,0\n'
  const rows = await loadBankTable(iconv.encode(csv, 'gbk'), '工行流水.csv')
  const parsed = parseBankTable(rows)
  assert.equal(parsed.rows.length, 2)
  assert.equal(parsed.rows[0].counterparty, '周予安')
  assert.equal(parsed.rows[0].direction, 'EXPENSE')
  assert.equal(parsed.rows[0].amount, 74.95)
  assert.equal(parsed.rows[1].counterparty, '上海示例客户有限公司')
  assert.equal(parsed.rows[1].direction, 'INCOME')
})
