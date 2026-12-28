from pathlib import Path
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfgen import canvas

output = Path(__file__).resolve().parents[1] / "src" / "test" / "fixtures" / "invoice.pdf"
pdfmetrics.registerFont(UnicodeCIDFont("STSong-Light"))
pdf = canvas.Canvas(str(output))
pdf.setTitle("电子发票（普通发票）测试样张")
pdf.setFont("STSong-Light", 16)
pdf.drawString(205, 780, "电子发票（普通发票）")
pdf.setFont("STSong-Light", 11)
lines = [
    "发票号码：26110000000000991333",
    "开票日期：2026年12月28日",
    "购买方信息",
    "名称：澄川科技有限公司",
    "统一社会信用代码/纳税人识别号：91310115MA1K4X8W6P",
    "销售方信息",
    "名称：上海测试印刷服务有限公司",
    "统一社会信用代码/纳税人识别号：91310115TEST9W6P",
    "价税合计（小写） ¥666.80",
    "合计税额：¥37.69",
]
for index, line in enumerate(lines):
    pdf.drawString(55, 735 - index * 40, line)
pdf.save()
print(output)
