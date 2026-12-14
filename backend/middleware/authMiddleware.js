const jwt = require('jsonwebtoken')
const { prisma } = require('../db')
const { getJwtSecret } = require('../utils/security')

async function verifyToken(req, res, next) {
  const authHeader = req.headers['authorization']
  const token = authHeader && authHeader.split(' ')[1]

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Bạn chưa đăng nhập. Vui lòng cung cấp token!',
    })
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret())
    const dbUser = await prisma.nguoiDung.findUnique({
      where: { id: Number(decoded.id) },
      select: { id: true, email: true, vai_tro: true, dang_hoat_dong: true },
    })

    if (!dbUser || !dbUser.dang_hoat_dong) {
      return res.status(401).json({
        success: false,
        message: 'Tài khoản không tồn tại hoặc đã bị vô hiệu hóa!',
      })
    }

    req.user = { id: dbUser.id, email: dbUser.email, vai_tro: dbUser.vai_tro }
    next()
  } catch (err) {
    return res.status(401).json({
      success: false,
      message: 'Token không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại!',
    })
  }
}

function requireAdmin(req, res, next) {
  const VAI_TRO_ADMIN = ['Admin', 'Admin Tổng']
  if (!req.user || !VAI_TRO_ADMIN.includes(req.user.vai_tro)) {
    return res.status(403).json({
      success: false,
      message: 'Bạn không có quyền truy cập. Chỉ Admin mới được phép!',
    })
  }
  next()
}

function requireSuperAdmin(req, res, next) {
  if (!req.user || req.user.vai_tro !== 'Admin Tổng') {
    return res.status(403).json({
      success: false,
      message: 'Bạn không có quyền. Chỉ Admin Tổng mới được thực hiện thao tác này!',
    })
  }
  next()
}

module.exports = { verifyToken, requireAdmin, requireSuperAdmin }
