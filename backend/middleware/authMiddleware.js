const jwt = require('jsonwebtoken')
const { prisma } = require('../db')
const { getJwtSecret } = require('../utils/security')

const ADMIN_ROLES = ['Admin', 'Admin Tổng']
const CSKH_ROLE = 'CSKH'
const SUPPORT_ROLES = [...ADMIN_ROLES, CSKH_ROLE]

// Cache ngắn hạn (30s) thông tin user hoạt động để tránh dập hàng nghìn query SELECT NguoiDung
// cùng lúc khi 1.000+ người mở chat / kết nối Socket đồng thời.
const USER_CACHE_TTL_MS = 30 * 1000
const USER_CACHE_MAX_SIZE = 5000
const activeUserCache = new Map()
const inFlightUserQueries = new Map()

function setCachedActiveUser(normalized) {
  if (!normalized || !normalized.id) return
  if (activeUserCache.size >= USER_CACHE_MAX_SIZE && !activeUserCache.has(normalized.id)) {
    const oldestKey = activeUserCache.keys().next().value
    if (oldestKey !== undefined) activeUserCache.delete(oldestKey)
  }
  activeUserCache.set(normalized.id, {
    user: normalized,
    expiresAt: Date.now() + USER_CACHE_TTL_MS,
  })
}

function primeUserCache(user) {
  const uid = Number(user?.id)
  if (!Number.isInteger(uid) || uid <= 0) return
  setCachedActiveUser({
    id: uid,
    email: user.email,
    ho_ten: user.ho_ten,
    vai_tro: user.vai_tro,
  })
}

function invalidateUserCache(userId) {
  if (userId != null) activeUserCache.delete(Number(userId))
}

async function getCachedActiveUser(userId) {
  const uid = Number(userId)
  if (!Number.isInteger(uid) || uid <= 0) return null

  const now = Date.now()
  const cached = activeUserCache.get(uid)
  if (cached && cached.expiresAt > now) {
    return cached.user
  }

  // Gộp truy vấn trùng (In-flight deduplication):
  // Nếu cùng 1 user mở Socket + gọi API trong cùng 1 mili-giây khi chưa có cache,
  // cả 2 dùng chung 1 Promise query DB thay vì bắn 2 câu SELECT song song.
  if (inFlightUserQueries.has(uid)) {
    return inFlightUserQueries.get(uid)
  }

  const fetchPromise = prisma.nguoiDung
    .findUnique({
      where: { id: uid },
      select: { id: true, email: true, ho_ten: true, vai_tro: true, dang_hoat_dong: true },
    })
    .then((dbUser) => {
      if (!dbUser || !dbUser.dang_hoat_dong) {
        activeUserCache.delete(uid)
        return null
      }
      const normalized = {
        id: dbUser.id,
        email: dbUser.email,
        ho_ten: dbUser.ho_ten,
        vai_tro: dbUser.vai_tro,
      }
      setCachedActiveUser(normalized)
      return normalized
    })
    .finally(() => {
      inFlightUserQueries.delete(uid)
    })

  inFlightUserQueries.set(uid, fetchPromise)
  return fetchPromise
}

// ─────────────────────────────────────────────────────────
// Middleware: Xác thực token JWT & kiểm tra trạng thái thực tế trong DB (có cache 30s)
// ─────────────────────────────────────────────────────────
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
    const activeUser = await getCachedActiveUser(decoded.id)

    if (!activeUser) {
      return res.status(401).json({
        success: false,
        message: 'Tài khoản không tồn tại hoặc đã bị vô hiệu hóa!',
      })
    }

    req.user = activeUser
    next()
  } catch (err) {
    return res.status(401).json({
      success: false,
      message: 'Token không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại!',
    })
  }
}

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
  getCachedActiveUser,
  primeUserCache,
  invalidateUserCache,
  ADMIN_ROLES,
  CSKH_ROLE,
  SUPPORT_ROLES,
}
