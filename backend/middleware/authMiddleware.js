const jwt = require('jsonwebtoken')
const { query } = require('../db')
const { getJwtSecret } = require('../utils/security')

const ADMIN_ROLES = ['Admin', 'Admin Tổng']
const CSKH_ROLE = 'CSKH'
const SUPPORT_ROLES = [...ADMIN_ROLES, CSKH_ROLE]

// ─────────────────────────────────────────────────────────
// Middleware: Xác thực token JWT & kiểm tra trạng thái thực tế trong DB
// ─────────────────────────────────────────────────────────
async function verifyToken(req, res, next) {
  const authHeader = req.headers['authorization']
  const token = authHeader && authHeader.split(' ')[1] // Bearer <token>

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Bạn chưa đăng nhập. Vui lòng cung cấp token!',
    })
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret())
    const userRes = await query(
      `SELECT id, email, ho_ten, vai_tro, dang_hoat_dong FROM NguoiDung WHERE id = @id`,
      { id: decoded.id }
    )

    if (!userRes.recordset.length || !userRes.recordset[0].dang_hoat_dong) {
      return res.status(401).json({
        success: false,
        message: 'Tài khoản không tồn tại hoặc đã bị vô hiệu hóa!',
      })
    }

    const dbUser = userRes.recordset[0]
    // Luôn lấy vai_tro mới nhất từ DB để thu hồi quyền tức thì nếu bị hạ quyền
    req.user = {
      id: dbUser.id,
      email: dbUser.email,
      ho_ten: dbUser.ho_ten,
      vai_tro: dbUser.vai_tro,
    }
    next()
  } catch (err) {
    return res.status(401).json({
      success: false,
      message: 'Token không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại!',
    })
  }
}

// ─────────────────────────────────────────────────────────
// Middleware: Chỉ cho phép Admin (Admin hoặc Admin Tổng)
// Dùng SAU verifyToken
// ─────────────────────────────────────────────────────────
function requireAdmin(req, res, next) {
  if (!req.user || !ADMIN_ROLES.includes(req.user.vai_tro)) {
    return res.status(403).json({
      success: false,
      message: 'Bạn không có quyền truy cập. Chỉ Admin mới được phép!',
    })
  }
  next()
}

// ─────────────────────────────────────────────────────────
// Middleware: Cho phép Admin hoặc nhân viên CSKH
// Dùng cho Chat 1-1 CSKH
// ─────────────────────────────────────────────────────────
function requireSupportAccess(req, res, next) {
  if (!req.user || !SUPPORT_ROLES.includes(req.user.vai_tro)) {
    return res.status(403).json({
      success: false,
      message: 'Bạn không có quyền truy cập kênh CSKH!',
    })
  }
  next()
}

// ─────────────────────────────────────────────────────────
// Middleware: Chỉ cho phép Admin Tổng (Superadmin)
// Dùng SAU verifyToken
// ─────────────────────────────────────────────────────────
function requireSuperAdmin(req, res, next) {
  if (!req.user || req.user.vai_tro !== 'Admin Tổng') {
    return res.status(403).json({
      success: false,
      message: 'Bạn không có quyền. Chỉ Admin Tổng mới được thực hiện thao tác này!',
    })
  }
  next()
}

module.exports = {
  verifyToken,
  requireAdmin,
  requireSupportAccess,
  requireSuperAdmin,
  ADMIN_ROLES,
  CSKH_ROLE,
  SUPPORT_ROLES,
}
