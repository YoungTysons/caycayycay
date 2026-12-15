const express = require('express')
const path = require('path')
const http = require('http')
const cors = require('cors')
const helmet = require('helmet')
const rateLimit = require('express-rate-limit')
const { ipKeyGenerator } = require('express-rate-limit')
const { securityLogger } = require('./middleware/securityLogger')
require('dotenv').config()
const { ensureSecuritySchema } = require('./utils/securityMigration')
const { startPlantCareScheduler } = require('./utils/plantCareAgent')
const { wafMiddleware } = require('./middleware/wafMiddleware')
const { initSupportSocket } = require('./socket/supportSocket')

const app = express()
const server = http.createServer(app)
const PORT = process.env.PORT || 5000

// ─── Tin tưởng Reverse Proxy (Render / Cloudflare) để lấy đúng IP thật ───
app.set('trust proxy', 1)
app.use(securityLogger)

// ─── Security Headers (ẩn X-Powered-By, chống XSS/clickjacking/sniffing) ───
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}))

// ─── CORS chặt chẽ (chỉ cho phép domain dự án & local) ───
const ALLOWED_ORIGINS = [
  'https://duancaycanh.vercel.app',
  'http://localhost:5173',
  'http://localhost:3000',
  'http://127.0.0.1:5173',
  ...(process.env.FRONTEND_URL ? [process.env.FRONTEND_URL] : []),
]

app.use(cors({
  origin: (origin, callback) => {
    if (
      !origin ||
      ALLOWED_ORIGINS.includes(origin) ||
      /^https:\/\/duancaycanh-[a-z0-9-]+\.vercel\.app$/.test(origin)
    ) {
      callback(null, true)
    } else {
      callback(new Error('Not allowed by CORS'))
    }
  },
  credentials: true,
}))

// ─── Giới hạn kích thước payload chống tấn công tràn RAM ───
app.use(express.json({ limit: '1mb' }))
app.use(express.urlencoded({ extended: true, limit: '1mb' }))

// ─── Tường lửa ứng dụng web (WAF), Sanitize & Security Logging ───
app.use(wafMiddleware)

// ─── Chống DDoS / Spam bằng Rate Limiting đa tầng ───
const getIpKey = (req) => ipKeyGenerator(req.ip || req.socket?.remoteAddress || '127.0.0.1')

const createLimiter = (windowMs, max, message, { skip, keyGenerator } = {}) => rateLimit({
  windowMs,
  max,
  standardHeaders: true,
  legacyHeaders: false,
  skip,
  keyGenerator: keyGenerator || getIpKey,
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      error: message,
      message,
    })
  },
})

// 1. Giới hạn chung toàn bộ API:
//    - Nếu đã đăng nhập (có Bearer token): 300 req/phút theo từng user (30 máy chung Wi-Fi không đụng nhau)
//    - Nếu chưa đăng nhập: 600 req/phút theo IP (đủ cho phòng máy/lớp học dùng chung 1 IP NAT)
const globalLimiter = createLimiter(
  60 * 1000,
  (req) => (req.headers.authorization ? 300 : 600),
  'Bạn gửi quá nhiều yêu cầu. Vui lòng thử lại sau 1 phút!',
  {
    skip: (req) => req.path === '/don-hang/payment-webhook',
    keyGenerator: (req) => {
      const auth = req.headers.authorization
      if (auth && auth.startsWith('Bearer ')) {
        return `tok:${auth.slice(-24)}`
      }
      return `ip:${getIpKey(req)}`
    },
  }
)

// 2. Giới hạn đăng nhập / đăng ký: 10 lần / 15 phút theo cặp (IP + Email)
//    -> 30 máy chung 1 IP dùng 30 email khác nhau không bị khóa chéo của nhau
const authLimiter = createLimiter(
  15 * 60 * 1000,
  10,
  'Quá nhiều lần đăng nhập/đăng ký. Vui lòng thử lại sau 15 phút!',
  {
    keyGenerator: (req) => {
      const email = String(req.body?.email || '').trim().toLowerCase()
      return email ? `${getIpKey(req)}:${email}` : getIpKey(req)
    },
  }
)

// 3. Giới hạn AI (Chatbot & OCR): 15 request / phút (theo từng user nếu đã login, hoặc IP)
const aiLimiter = createLimiter(
  60 * 1000,
  15,
  'Bạn đang hỏi AI quá nhanh. Vui lòng đợi 1 phút rồi thử lại!',
  {
    keyGenerator: (req) => {
      const auth = req.headers.authorization
      return auth && auth.startsWith('Bearer ') ? `ai:${auth.slice(-24)}` : `ai:${getIpKey(req)}`
    },
  }
)

// 4. Giới hạn đặt hàng & liên hệ: 10 lần / 5 phút (theo user hoặc IP)
const actionLimiter = createLimiter(
  5 * 60 * 1000,
  10,
  'Thao tác quá nhanh. Vui lòng thử lại sau ít phút!',
  {
    keyGenerator: (req) => {
      const auth = req.headers.authorization
      return auth && auth.startsWith('Bearer ') ? `act:${auth.slice(-24)}` : `act:${getIpKey(req)}`
    },
  }
)

// 5. Giới hạn nhắn tin CSKH: 30 tin / phút và tối đa 6 ảnh / phút theo từng user
const supportChatSendLimiter = createLimiter(
  60 * 1000,
  30,
  'Bạn gửi tin nhắn quá nhanh. Vui lòng đợi 1 phút rồi thử lại!',
  {
    keyGenerator: (req) => {
      const auth = req.headers.authorization
      return auth && auth.startsWith('Bearer ') ? `chat:${auth.slice(-24)}` : `chat:${getIpKey(req)}`
    },
  }
)

const supportChatImageLimiter = createLimiter(
  60 * 1000,
  6,
  'Bạn gửi ảnh quá nhanh (tối đa 6 ảnh/phút). Vui lòng thử lại sau!',
  {
    skip: (req) => !String(req.headers['content-type'] || '').includes('multipart/form-data'),
    keyGenerator: (req) => {
      const auth = req.headers.authorization
      return auth && auth.startsWith('Bearer ') ? `chatimg:${auth.slice(-24)}` : `chatimg:${getIpKey(req)}`
    },
  }
)

app.use('/api', globalLimiter)
app.use('/api/auth/login', authLimiter)
app.use('/api/auth/google', authLimiter)
app.use('/api/auth/register', authLimiter)
app.use('/api/auth/send-register-otp', authLimiter)
app.use('/api/auth/forgot-password', authLimiter)
app.use('/api/auth/verify-2fa', authLimiter)
app.use('/api/auth/change-password', authLimiter)
app.use('/api/chatbot', aiLimiter)
app.use('/api/ocr', aiLimiter)
app.use('/api/don-hang/checkout', actionLimiter)
app.post('/api/contact', actionLimiter)
app.post('/api/support-chat/my/send', supportChatSendLimiter, supportChatImageLimiter)

// ─── Routes ───
app.use('/uploads', express.static(path.join(__dirname, 'uploads')))
app.use('/api/auth',          require('./routes/auth'))
app.use('/api/san-pham',      require('./routes/sanPham'))
app.use('/api/danh-muc',      require('./routes/danhMuc'))
app.use('/api/chatbot',       require('./routes/chatbot'))
app.use('/api/don-hang',      require('./routes/donHang'))
app.use('/api/nguoi-dung',    require('./routes/nguoiDung'))
app.use('/api/danh-gia',      require('./routes/danhGia'))
app.use('/api/bai-viet',      require('./routes/baiViet'))
app.use('/api/kho',           require('./routes/kho'))
app.use('/api/ocr',           require('./routes/ocr'))
app.use('/api/thong-ke',      require('./routes/thongKe'))
app.use('/api/contact',       require('./routes/contact'))
app.use('/api/experts',       require('./routes/experts'))
app.use('/api/notifications', require('./routes/notifications'))
app.use('/api/thu-chi',       require('./routes/thuChi'))
app.use('/api/vouchers',      require('./routes/vouchers'))
app.use('/api/care-schedules', require('./routes/careSchedules'))
app.use('/api/support-chat',  require('./routes/supportChat'))

// ─── Health check ───
app.get('/', (req, res) => {
  res.json({ message: '🌿 Aether API đang chạy!', version: '1.0.0' })
})

// ─── Xử lý lỗi chung (không lộ stack trace ra ngoài) ───
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large' || err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ success: false, message: 'Dữ liệu/tệp gửi lên vượt quá giới hạn cho phép!' })
  }
  if (err.message && err.message.includes('Chỉ chấp nhận ảnh')) {
    return res.status(400).json({ success: false, message: err.message })
  }
  if (err.message === 'Not allowed by CORS') {
    return res.status(403).json({ success: false, message: 'Origin không được phép truy cập!' })
  }
  console.error('[Server Error]:', err.message)
  res.status(500).json({ success: false, message: 'Lỗi máy chủ!' })
})

// ─── Start ───
initSupportSocket(server, ALLOWED_ORIGINS)

ensureSecuritySchema().then(() => {
  startPlantCareScheduler()
  server.listen(PORT, () => {
    console.log(`🚀 Server chạy tại http://localhost:${PORT}`)
  })
})
