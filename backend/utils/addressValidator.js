const PLACEHOLDER_ADDRESSES = new Set([
  'he thong aether',
  'aether',
  'aether plant shop',
  'chua co',
  'chua cap nhat',
  'khong co',
  'test',
  'abc',
  'n/a',
  'na',
  'none',
  'null',
  'undefined',
  'ha noi',
  'ho chi minh',
  'viet nam',
])

const ADMIN_UNIT_REGEX =
  /(phường|p\.|xã|thị trấn|tt\.|quận|q\.|huyện|thị xã|tx\.|thành phố|tp\.|tp\s|tỉnh|đường|phố|ngõ|ngách|hẻm|số\s*\d+|khu|thôn|xóm|ấp|bản|tổ\s*\d+|chung cư|tòa\s)/i

function stripAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim()
}

/**
 * Chuẩn hóa chuỗi địa chỉ giao hàng:
 * - Xóa khoảng trắng thừa
 * - Chuẩn hóa dấu phẩy: ", "
 * - Chuẩn hóa viết tắt phổ biến (Tp. -> TP.)
 */
function normalizeShippingAddress(raw) {
  if (typeof raw !== 'string') return ''
  let s = raw
    .replace(/[\r\n\t]+/g, ', ')
    .replace(/\s*,\s*/g, ', ')
    .replace(/,{2,}/g, ',')
    .replace(/\s{2,}/g, ' ')
    .replace(/^,\s*|\s*,$/g, '')
    .trim()

  s = s
    .replace(/\b[Tt][Pp]\.\s*/g, 'TP. ')
    .replace(/\b[Tt][Xx]\.\s*/g, 'TX. ')
    .replace(/\b[Tt][Tt]\.\s*/g, 'TT. ')
    .replace(/\s{2,}/g, ' ')
    .trim()

  return s
}

/**
 * Kiểm tra địa chỉ giao hàng có đầy đủ cấu trúc tối thiểu hay không.
 * Yêu cầu:
 * - Độ dài sau chuẩn hóa >= 12 ký tự
 * - Không phải chuỗi giữ chỗ (vd: "Hệ Thống Aether", "test", "chưa có"...)
 * - Có ít nhất 2 phần phân cách bằng dấu phẩy (vd: "Số nhà/đường, Phường/Xã, Quận/Huyện, Tỉnh/TP")
 *   hoặc có ít nhất 3 từ và chứa đơn vị hành chính rõ ràng.
 */
function validateShippingAddress(raw) {
  const normalized = normalizeShippingAddress(raw)
  if (!normalized) {
    return {
      valid: false,
      normalized: '',
      message: 'Vui lòng nhập địa chỉ giao hàng!',
    }
  }

  const ascii = stripAccents(normalized)
  if (PLACEHOLDER_ADDRESSES.has(ascii)) {
    return {
      valid: false,
      normalized,
      message: 'Địa chỉ giao hàng không hợp lệ (đây là tên mặc định/giữ chỗ). Vui lòng nhập địa chỉ nhận hàng cụ thể!',
    }
  }

  if (normalized.length < 12) {
    return {
      valid: false,
      normalized,
      message: 'Địa chỉ giao hàng quá ngắn. Vui lòng ghi rõ: Số nhà/tên đường, Phường/Xã, Quận/Huyện, Tỉnh/TP.',
    }
  }

  if (/^[\d\s,.-]+$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      message: 'Địa chỉ giao hàng không được chỉ gồm số. Vui lòng nhập đầy đủ tên đường, phường/xã, quận/huyện.',
    }
  }

  const parts = normalized.split(',').map((p) => p.trim()).filter((p) => p.length >= 2)
  const words = normalized.split(/\s+/).filter(Boolean)

  if (parts.length < 2) {
    return {
      valid: false,
      normalized,
      message: 'Vui lòng nhập địa chỉ có dấu phẩy phân tách rõ khu vực (ví dụ: 123 Hoàng Quốc Việt, Cầu Giấy, Hà Nội).',
    }
  }

  if (words.length < 4 && !ADMIN_UNIT_REGEX.test(normalized)) {
    return {
      valid: false,
      normalized,
      message: 'Địa chỉ giao hàng chưa đủ chi tiết (cần số nhà/đường, phường/xã, quận/huyện hoặc tỉnh/TP).',
    }
  }

  return {
    valid: true,
    normalized,
    message: '',
  }
}

module.exports = {
  normalizeShippingAddress,
  validateShippingAddress,
}
