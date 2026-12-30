/** 解析页码范围如 "1-3,5,8-9"，返回去重后的 0 基页索引；非法页码抛错 */
export function parsePageRanges(spec: string, totalPages: number): number[] {
  const clean = spec.trim()
  if (!totalPages || totalPages < 1) throw new Error('PDF 文件没有可用页面')
  if (!clean) return Array.from({ length: totalPages }, (_, i) => i)
  const out: number[] = []
  const seen = new Set<number>()
  for (const rawPart of clean.split(/[,，]/)) {
    const part = rawPart.trim()
    if (!part) continue
    const match = part.match(/^(\d+)(?:\s*-\s*(\d+))?$/)
    if (!match) throw new Error(`页码「${part}」格式不正确，请写成 1-3,5 的形式`)
    const start = Number(match[1])
    const end = match[2] ? Number(match[2]) : start
    if (start < 1 || end > totalPages || start > end) throw new Error(`页码范围「${part}」超出总页数 1–${totalPages}，或起始页大于结束页`)
    for (let p = start; p <= end; p += 1) {
      if (!seen.has(p - 1)) { seen.add(p - 1); out.push(p - 1) }
    }
  }
  if (!out.length) throw new Error('请至少填写一个有效页码')
  return out
}
