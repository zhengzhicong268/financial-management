import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildPdfSpatialText, parseInvoiceText, type PdfTextItem } from '../src/lib/ocr'

describe('发票字段解析器回归测试（全部为合成虚构数据）', () => {
  it('左右分栏 PDF 标签与值坐标分离、竖排侧栏汉字穿插时仍精确提取全部字段', () => {
    // 模拟真实数电票坐标结构：标签与值 Y 相差约 2pt，左侧穿插竖排「购买方信息」单字
    const items: PdfTextItem[] = [
      { str: '电⼦发票（普通发票）', x: 194, y: 800, w: 200 },
      { str: '发票号码：', x: 440, y: 799, w: 45 },
      { str: '开票日期：', x: 440, y: 782, w: 45 },
      { str: '购', x: 19.5, y: 739, w: 9 },
      { str: '买', x: 19.5, y: 729, w: 9 },
      { str: '方', x: 19.5, y: 719, w: 9 },
      { str: '统一社会信用代码/纳税人识别号：', x: 34.5, y: 705, w: 126 },
      { str: '名称：', x: 34.5, y: 731.6, w: 27 },
      { str: '销', x: 304.5, y: 739, w: 9 },
      { str: '售', x: 304.5, y: 729, w: 9 },
      { str: '方', x: 304.5, y: 719, w: 9 },
      { str: '统一社会信用代码/纳税人识别号：', x: 321.5, y: 705, w: 126 },
      { str: '名称：', x: 321.5, y: 733, w: 27 },
      // pdfjs 在 CMap 修复前常把这些值块排在数组尾部
      { str: '26332000001111222233', x: 486.5, y: 799.5, w: 83 },
      { str: '2026年08月01日', x: 486.5, y: 782.5, w: 60 },
      { str: '测试购买方科技（杭州）有限公司', x: 59.5, y: 733.5, w: 135 },
      { str: '测试销售方出行服务有限公司', x: 346.5, y: 733.5, w: 135 },
      { str: '91330106MA1B2C3D4E', x: 156.5, y: 705.5, w: 129 },
      { str: '91330106MA5F6G7H8J', x: 443.5, y: 705.5, w: 129 },
      { str: '合', x: 60.5, y: 571, w: 9 },
      { str: '计', x: 105.5, y: 571, w: 9 },
      { str: '¥99.10', x: 386.7, y: 571, w: 27.8 },
      { str: '¥2.99', x: 558.9, y: 571, w: 23.6 },
      { str: '价税合计（大写）', x: 50, y: 107, w: 72 },
      { str: '壹佰零贰圆零玖分', x: 182, y: 108, w: 72 },
      { str: '（小写）', x: 409, y: 107, w: 36 },
      { str: '¥ 102.09', x: 446, y: 108, w: 36.2 },
      { str: '*交通运输服务*客运服务费', x: 16, y: 671, w: 106 },
      { str: '-5.00', x: 395, y: 655, w: 18 },
    ]
    const parsed = parseInvoiceText(buildPdfSpatialText(items))
    assert.deepEqual(parsed, {
      number: '26332000001111222233',
      code: '',
      date: '2026-08-01',
      type: '电子发票（普通发票）',
      buyerName: '测试购买方科技（杭州）有限公司',
      buyerTaxId: '91330106MA1B2C3D4E',
      sellerName: '测试销售方出行服务有限公司',
      sellerTaxId: '91330106MA5F6G7H8J',
      amount: '102.09',
      taxAmount: '2.99',
      category: '差旅交通',
      notes: '客运服务费',
    })
  })

  it('支持 8 位传统发票号码、发票代码与 ISO 日期、合计税额标签', () => {
    const parsed = parseInvoiceText([
      '电子发票（普通发票）',
      '发票代码：044032400111',
      '发票号码：87654321',
      '开票日期：2025-03-05',
      '名称：测试买方公司',
      '纳税人识别号：91440300MA5ABC1234',
      '名称：测试卖方公司',
      '纳税人识别号：91440300MA5BCD1234',
      '合 计 ¥200.00 ¥6.00',
      '价税合计（小写） ¥206.00',
      '合计税额：6.00',
    ].join('\n'))
    assert.equal(parsed.number, '87654321')
    assert.equal(parsed.code, '044032400111')
    assert.equal(parsed.date, '2025-03-05')
    assert.equal(parsed.amount, '206.00')
    assert.equal(parsed.taxAmount, '6.00')
    assert.equal(parsed.buyerName, '测试买方公司')
    assert.equal(parsed.sellerName, '测试卖方公司')
    assert.equal(parsed.buyerTaxId, '91440300MA5ABC1234')
    assert.equal(parsed.sellerTaxId, '91440300MA5BCD1234')
  })

  it('OCR 标签在上一行末尾、值在下一行时也能配对', () => {
    const parsed = parseInvoiceText([
      '发票号码：12345678',
      '开票日期：2026年01月09日',
      '名称：',
      '测试分行购买方有限公司',
      '统一社会信用代码/纳税人识别号：',
      '91310115MA1K4X8W6P',
      '名称：测试卖方有限公司',
      '纳税人识别号：91310115MA7F2P8N4K',
      '合计 ¥50.00 ¥1.50',
      '价税合计（小写）¥51.50',
    ].join('\n'))
    assert.equal(parsed.buyerName, '测试分行购买方有限公司')
    assert.equal(parsed.buyerTaxId, '91310115MA1K4X8W6P')
    assert.equal(parsed.sellerName, '测试卖方有限公司')
    assert.equal(parsed.sellerTaxId, '91310115MA7F2P8N4K')
    assert.equal(parsed.amount, '51.50')
    assert.equal(parsed.taxAmount, '1.50')
  })

  it('税额缺失时通过价税合计减去不含税合计金额兜底', () => {
    const parsed = parseInvoiceText([
      '发票号码 22334455',
      '开票日期 2026-05-01',
      '名称 甲公司测试名',
      '名称 乙公司测试名',
      '合计 ¥72.77',
      '（小写） ¥74.95',
    ].join('\n'))
    assert.equal(parsed.taxAmount, '2.18')
  })
})
