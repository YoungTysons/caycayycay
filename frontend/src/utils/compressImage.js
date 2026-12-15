/**
 * Nén ảnh trực tiếp trên trình duyệt (Canvas) trước khi upload lên chat CSKH:
 * - Thu gọn cạnh dài tối đa 1280px
 * - Nén WebP (fallback JPEG) chất lượng 0.8 -> thường giảm ảnh 5MB xuống ~150-300KB
 * - Giữ nguyên GIF (để không mất ảnh động) và ảnh vốn đã nhẹ (< 250KB)
 */
const SKIP_COMPRESSION_BYTES = 250 * 1024
const MAX_DIMENSION = 1280
const QUALITY = 0.8

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = (err) => {
      URL.revokeObjectURL(url)
      reject(err)
    }
    img.src = url
  })
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality)
  })
}

export async function compressChatImage(file) {
  if (!file || !(file instanceof Blob)) return file
  if (file.type === 'image/gif' || file.size <= SKIP_COMPRESSION_BYTES) {
    return file
  }

  try {
    const img = await loadImage(file)
    const { naturalWidth: w, naturalHeight: h } = img
    if (!w || !h) return file

    const scale = Math.min(1, MAX_DIMENSION / Math.max(w, h))
    const targetW = Math.max(1, Math.round(w * scale))
    const targetH = Math.max(1, Math.round(h * scale))

    const canvas = document.createElement('canvas')
    canvas.width = targetW
    canvas.height = targetH
    const ctx = canvas.getContext('2d')
    if (!ctx) return file

    ctx.drawImage(img, 0, 0, targetW, targetH)

    let blob = await canvasToBlob(canvas, 'image/webp', QUALITY)
    let outType = 'image/webp'
    let outExt = '.webp'

    if (!blob || blob.type !== 'image/webp') {
      blob = await canvasToBlob(canvas, 'image/jpeg', QUALITY)
      outType = 'image/jpeg'
      outExt = '.jpg'
    }

    if (!blob || blob.size >= file.size) {
      return file
    }

    const baseName = (file.name || 'chat-image').replace(/\.[^.]+$/, '')
    return new File([blob], `${baseName}${outExt}`, {
      type: outType,
      lastModified: Date.now(),
    })
  } catch {
    return file
  }
}

