export interface Point { x: number; y: number }

function otsuThreshold(gray: Uint8Array): number {
  const hist = new Float64Array(256)
  for (let i = 0; i < gray.length; i += 1) hist[gray[i]] += 1
  const total = gray.length
  let sum = 0
  for (let i = 0; i < 256; i += 1) sum += i * hist[i]
  let sumB = 0
  let wB = 0
  let maxVar = 0
  let threshold = 128
  for (let t = 0; t < 256; t += 1) {
    wB += hist[t]
    if (wB === 0) continue
    const wF = total - wB
    if (wF === 0) break
    sumB += t * hist[t]
    const mB = sumB / wB
    const mF = (sum - sumB) / wF
    const between = wB * wF * (mB - mF) * (mB - mF)
    if (between > maxVar) { maxVar = between; threshold = t }
  }
  return threshold
}

function cross(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
}

function polygonArea(pts: Point[]): number {
  let area = 0
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    area += a.x * b.y - b.x * a.y
  }
  return Math.abs(area) / 2
}

function angleDeg(a: Point, v: Point, b: Point): number {
  const v1x = a.x - v.x, v1y = a.y - v.y
  const v2x = b.x - v.x, v2y = b.y - v.y
  const cos = (v1x * v2x + v1y * v2y) / (Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y) || 1)
  return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI
}

/** 从灰度像素中检测纸张/票据四角（tl, tr, br, bl）。非矩形或置信度不足时返回 null。 */
export function findPaperQuad(gray: Uint8Array, width: number, height: number): Point[] | null {
  if (gray.length < width * height || width < 20 || height < 20) return null
  const threshold = Math.max(otsuThreshold(gray), 65)
  const block = Math.max(2, Math.floor(Math.min(width, height) / 120))
  const cols = Math.floor(width / block)
  const rows = Math.floor(height / block)
  if (cols < 8 || rows < 8) return null

  const grid = new Uint8Array(cols * rows)
  for (let by = 0; by < rows; by += 1) {
    for (let bx = 0; bx < cols; bx += 1) {
      let bright = 0
      for (let y = by * block; y < (by + 1) * block; y += 1) {
        for (let x = bx * block; x < (bx + 1) * block; x += 1) {
          if (gray[y * width + x] >= threshold) bright += 1
        }
      }
      grid[by * cols + bx] = bright >= (block * block) / 2 ? 1 : 0
    }
  }

  let tl: Point | null = null, tr: Point | null = null, br: Point | null = null, bl: Point | null = null
  let minSum = Infinity, maxDiff = -Infinity, maxSum = -Infinity, minDiff = Infinity
  let paperBlocks = 0
  for (let by = 0; by < rows; by += 1) {
    for (let bx = 0; bx < cols; bx += 1) {
      if (!grid[by * cols + bx]) continue
      paperBlocks += 1
      const p = { x: bx * block + block / 2, y: by * block + block / 2 }
      const sum = p.x + p.y
      const diff = p.x - p.y
      if (sum < minSum) { minSum = sum; tl = p }
      if (diff > maxDiff) { maxDiff = diff; tr = p }
      if (sum > maxSum) { maxSum = sum; br = p }
      if (diff < minDiff) { minDiff = diff; bl = p }
    }
  }
  if (!tl || !tr || !br || !bl) return null
  const quad = [tl, tr, br, bl]
  if (paperBlocks / (cols * rows) > 0.94) return null // 几乎整张照片都是亮底，无需裁边

  if (polygonArea(quad) < width * height * 0.2) return null
  for (let i = 0; i < 4; i += 1) {
    if (cross(quad[i], quad[(i + 1) % 4], quad[(i + 2) % 4]) <= 0) return null
  }
  const maxSide = Math.max(width, height)
  for (let i = 0; i < 4; i += 1) {
    const angle = angleDeg(quad[(i + 3) % 4], quad[i], quad[(i + 1) % 4])
    if (angle < 30 || angle > 150) return null
    const next = quad[(i + 1) % 4]
    if (Math.hypot(next.x - quad[i].x, next.y - quad[i].y) < maxSide * 0.12) return null
  }
  return quad
}

function solveLinear(matrix: number[][], rhs: number[]): number[] {
  const n = rhs.length
  const a = matrix.map((row, i) => [...row, rhs[i]])
  for (let col = 0; col < n; col += 1) {
    let pivot = col
    for (let r = col + 1; r < n; r += 1) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r
    if (Math.abs(a[pivot][col]) < 1e-12) throw new Error('透视矩阵不可逆')
    ;[a[col], a[pivot]] = [a[pivot], a[col]]
    const div = a[col][col]
    for (let k = col; k <= n; k += 1) a[col][k] /= div
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue
      const factor = a[r][col]
      for (let k = col; k <= n; k += 1) a[r][k] -= factor * a[col][k]
    }
  }
  return a.map((row) => row[n])
}

/** 对 RGBA 像素按四边形做双线性透视拉正。返回拉正后的宽高与像素。 */
export function warpRgbaPerspective(srcRgba: Uint8ClampedArray, srcW: number, srcH: number, quad: Point[]) {
  const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
  let outW = Math.round((dist(quad[0], quad[1]) + dist(quad[3], quad[2])) / 2)
  let outH = Math.round((dist(quad[0], quad[3]) + dist(quad[1], quad[2])) / 2)
  outW = Math.max(16, Math.round(outW))
  outH = Math.max(16, Math.round(outH))
  const maxSide = 2000
  if (Math.max(outW, outH) > maxSide) {
    const scale = maxSide / Math.max(outW, outH)
    outW = Math.round(outW * scale)
    outH = Math.round(outH * scale)
  }

  // dst(像素坐标) → src(原图坐标)：把 (0,0),(outW,0),(outW,outH),(0,outH) 映到 quad
  const dstCorners = [{ x: 0, y: 0 }, { x: outW, y: 0 }, { x: outW, y: outH }, { x: 0, y: outH }]
  const rows: number[][] = []
  const rhs: number[] = []
  for (let i = 0; i < 4; i += 1) {
    const u = dstCorners[i].x, v = dstCorners[i].y
    const x = quad[i].x, y = quad[i].y
    rows.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); rhs.push(x)
    rows.push([0, 0, 0, u, v, 1, -u * y, -v * y]); rhs.push(y)
  }
  const h = solveLinear(rows, rhs)

  const out = new Uint8ClampedArray(outW * outH * 4)
  for (let y = 0; y < outH; y += 1) {
    for (let x = 0; x < outW; x += 1) {
      const den = h[6] * x + h[7] * y + 1
      let sx = (h[0] * x + h[1] * y + h[2]) / den
      let sy = (h[3] * x + h[4] * y + h[5]) / den
      sx = Math.max(0, Math.min(srcW - 1.001, sx))
      sy = Math.max(0, Math.min(srcH - 1.001, sy))
      const x0 = Math.floor(sx), y0 = Math.floor(sy)
      const fx = sx - x0, fy = sy - y0
      const idx00 = (y0 * srcW + x0) * 4
      const idx10 = idx00 + 4
      const idx01 = idx00 + srcW * 4
      const idx11 = idx01 + 4
      const dst = (y * outW + x) * 4
      for (let c = 0; c < 4; c += 1) {
        out[dst + c] =
          srcRgba[idx00 + c] * (1 - fx) * (1 - fy) +
          srcRgba[idx10 + c] * fx * (1 - fy) +
          srcRgba[idx01 + c] * (1 - fx) * fy +
          srcRgba[idx11 + c] * fx * fy
      }
    }
  }
  return { width: outW, height: outH, data: out }
}

export interface ProcessedReceipt {
  canvas: HTMLCanvasElement
  rectified: boolean
}

export function processReceiptCanvas(source: HTMLImageElement | HTMLCanvasElement, autoRectify: boolean): ProcessedReceipt {
  const baseW = source instanceof HTMLImageElement ? source.naturalWidth : source.width
  const baseH = source instanceof HTMLImageElement ? source.naturalHeight : source.height
  const outScale = Math.min(1, 2200 / Math.max(baseW, baseH))
  const fullW = Math.max(1, Math.round(baseW * outScale))
  const fullH = Math.max(1, Math.round(baseH * outScale))

  const fullCanvas = document.createElement('canvas')
  fullCanvas.width = fullW
  fullCanvas.height = fullH
  const ctx = fullCanvas.getContext('2d')!
  ctx.drawImage(source, 0, 0, fullW, fullH)
  if (!autoRectify) return { canvas: fullCanvas, rectified: false }

  const detScale = Math.min(1, 800 / Math.max(baseW, baseH))
  const detW = Math.max(1, Math.round(baseW * detScale))
  const detH = Math.max(1, Math.round(baseH * detScale))
  const detCanvas = document.createElement('canvas')
  detCanvas.width = detW
  detCanvas.height = detH
  const detCtx = detCanvas.getContext('2d')!
  detCtx.drawImage(source, 0, 0, detW, detH)
  const rgba = detCtx.getImageData(0, 0, detW, detH).data
  const gray = new Uint8Array(detW * detH)
  for (let i = 0; i < gray.length; i += 1) {
    gray[i] = Math.round(rgba[i * 4] * 0.299 + rgba[i * 4 + 1] * 0.587 + rgba[i * 4 + 2] * 0.114)
  }
  const detQuad = findPaperQuad(gray, detW, detH)
  if (!detQuad) return { canvas: fullCanvas, rectified: false }

  const fullQuad = detQuad.map((p) => ({ x: p.x / detScale, y: p.y / detScale }))
  const fullRgba = ctx.getImageData(0, 0, fullW, fullH).data
  const warped = warpRgbaPerspective(fullRgba, fullW, fullH, fullQuad)
  const result = document.createElement('canvas')
  result.width = warped.width
  result.height = warped.height
  const resultCtx = result.getContext('2d')!
  const imageData = resultCtx.createImageData(warped.width, warped.height)
  imageData.data.set(warped.data)
  resultCtx.putImageData(imageData, 0, 0)
  return { canvas: result, rectified: true }
}

export function loadImageFromFile(file: File | Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => { URL.revokeObjectURL(url); resolve(img) }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('图片加载失败，请换一张 JPG/PNG 图片')) }
    img.src = url
  })
}
