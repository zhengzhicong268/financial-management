export interface ImageSizeTarget {
  width: number
  height: number
  scale: number
}

export function computeImageTargetSize(width: number, height: number, maxEdge = 2400): ImageSizeTarget {
  if (width <= 0 || height <= 0) throw new Error('图片尺寸无效')
  const longest = Math.max(width, height)
  const scale = longest > maxEdge ? maxEdge / longest : 1
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
  }
}

export function shouldCompressPhoto(fileType: string, fileSize: number, width: number, height: number, maxEdge = 2400, maxBytes = 2.5 * 1024 * 1024): boolean {
  if (!/^image\/(jpeg|png|webp)$/i.test(fileType)) return false
  return Math.max(width, height) > maxEdge || fileSize > maxBytes
}

export interface CompressedPhotoResult {
  file: File
  compressed: boolean
  originalSize: number
}

export async function compressPhotoForUpload(file: File, maxEdge = 2400): Promise<CompressedPhotoResult> {
  const fallback = { file, compressed: false, originalSize: file.size }
  if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) return fallback

  let bitmap: ImageBitmap | null = null
  try {
    bitmap = await createImageBitmap(file)
    const target = computeImageTargetSize(bitmap.width, bitmap.height, maxEdge)
    if (!shouldCompressPhoto(file.type, file.size, bitmap.width, bitmap.height, maxEdge)) return fallback

    const drawToJpeg = async (edge: number, quality: number): Promise<Blob | null> => {
      const size = computeImageTargetSize(bitmap!.width, bitmap!.height, edge)
      const canvas = document.createElement('canvas')
      canvas.width = size.width
      canvas.height = size.height
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, size.width, size.height)
      ctx.drawImage(bitmap!, 0, 0, size.width, size.height)
      return new Promise<Blob | null>((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality))
    }

    let blob = await drawToJpeg(target.width, 0.88)
    if (!blob || blob.size > 8 * 1024 * 1024) {
      const smaller = await drawToJpeg(Math.min(1800, target.width), 0.78)
      if (smaller && (!blob || smaller.size < blob.size)) blob = smaller
    }
    if (!blob || blob.size >= file.size) return fallback

    const baseName = (file.name || 'photo').replace(/\.[^.]+$/, '') || 'photo'
    const compressedFile = new File([blob], `${baseName}.jpg`, { type: 'image/jpeg', lastModified: file.lastModified || Date.now() })
    return { file: compressedFile, compressed: true, originalSize: file.size }
  } catch {
    return fallback
  } finally {
    bitmap?.close()
  }
}
