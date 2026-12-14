const crypto = require('crypto')

// Bảng ký tự bỏ các chữ/số dễ nhầm (0/O, 1/I/L)
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

/**
 * Sinh mã đơn hàng duy nhất gồm chữ và số: AE<YYMMDD>-<6 ký tự ngẫu nhiên>
 * Ví dụ: AE261214-7K9P3M
 */
function generateOrderCode(date = new Date()) {
  const yy = String(date.getFullYear()).slice(-2)
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  const bytes = crypto.randomBytes(6)
  let suffix = ''
  for (let i = 0; i < 6; i++) {
    suffix += ALPHABET[bytes[i] % ALPHABET.length]
  }
  return `AE${yy}${mm}${dd}-${suffix}`
}

function maskName(name) {
  const s = String(name || '').trim()
  if (!s) return '***'
  const parts = s.split(/\s+/)
  return parts
    .map((part, idx) => {
      if (idx === 0 && parts.length > 1) return part
      if (part.length <= 1) return '*'
      return part[0] + '*'.repeat(Math.min(part.length - 1, 3))
    })
    .join(' ')
}

function maskPhone(phone) {
  const s = String(phone || '').replace(/\s+/g, '')
  if (!s) return '***'
  if (s.length <= 6) return s.slice(0, 2) + '****'
  return s.slice(0, 3) + '****' + s.slice(-3)
}

function maskAddress(address) {
  const s = String(address || '').trim()
  if (!s) return '***'
  const parts = s.split(',').map(p => p.trim()).filter(Boolean)
  if (parts.length >= 2) {
    return `***, ${parts.slice(-2).join(', ')}`
  }
  return '*** (Đã ẩn để bảo mật)'
}

/**
 * Tạo timeline theo dõi hành trình đơn hàng theo trạng thái hiện tại
 */
function buildOrderTimeline(status) {
  const s = String(status || 'Chờ xác nhận')

  if (s === 'Đã hủy' || s === 'Thanh toán thất bại') {
    return [
      { key: 'placed', label: 'Đã tạo đơn hàng', completed: true, current: false },
      { key: 'cancelled', label: s, completed: true, current: true, isError: true },
    ]
  }

  const steps = [
    { key: 'placed', label: s === 'Chờ thanh toán' ? 'Chờ thanh toán' : 'Đã tiếp nhận đơn', completed: true, current: false },
    { key: 'processing', label: 'Đã xác nhận & Đóng gói', completed: false, current: false },
    { key: 'shipping', label: 'Đang giao hàng', completed: false, current: false },
    { key: 'delivered', label: 'Giao thành công', completed: false, current: false },
  ]

  if (s === 'Chờ thanh toán' || s === 'Chờ xác nhận') {
    steps[0].current = true
  } else if (s === 'Đang xử lý') {
    steps[1].completed = true
    steps[1].current = true
  } else if (s === 'Đang giao') {
    steps[1].completed = true
    steps[2].completed = true
    steps[2].current = true
  } else if (s === 'Đã giao' || s === 'Hoàn thành') {
    steps[1].completed = true
    steps[2].completed = true
    steps[3].completed = true
    steps[3].current = true
  }

  return steps
}

module.exports = {
  generateOrderCode,
  maskName,
  maskPhone,
  maskAddress,
  buildOrderTimeline,
}
