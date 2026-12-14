const express = require('express')
const router  = express.Router()
const bcrypt  = require('bcrypt')
const crypto  = require('crypto')
const jwt     = require('jsonwebtoken')
const { query } = require('../db')
const { verifyToken, requireAdmin } = require('../middleware/authMiddleware')
const { sendSecurityOtpEmail } = require('../utils/emailService')
const { logAudit, getClientIp } = require('../utils/auditLogger')
const {
  getJwtSecret,
  validateStrongPassword,
  PASSWORD_MAX_AGE_DAYS,
  PASSWORD_HISTORY_LIMIT,
  isPasswordExpired,
  getPasswordAgeDays,
  generateTotpSecret,
  verifyTotpCode,
  buildOtpAuthUrl,
  generateEmailOtp,
  hashOtp,
} = require('../utils/security')

const SALT_ROUNDS = 10
const JWT_EXPIRES = '24h'
const ADMIN_ROLES = ['Admin', 'Admin Tổng']
const CAPTCHA_THRESHOLD = 5
const FAILED_ATTEMPT_WINDOW_MS = 15 * 60 * 1000

// Theo dõi số lần đăng nhập sai theo email (tự hết hạn sau 15 phút)
const failedLoginAttempts = new Map()

function getLoginAttemptKey(email) {
  return `email:${String(email || '').trim().toLowerCase()}`
}

function getFailedAttempts(key) {
  const entry = failedLoginAttempts.get(key)
  if (!entry) return 0
  if (Date.now() > entry.expiresAt) {
    failedLoginAttempts.delete(key)
    return 0
  }
  return entry.count
}

function recordFailedAttempt(key) {
  const now = Date.now()
  const current = getFailedAttempts(key)
  const nextCount = current + 1
  failedLoginAttempts.set(key, {
    count: nextCount,
    expiresAt: now + FAILED_ATTEMPT_WINDOW_MS,
  })
  return nextCount
}

function clearFailedAttempts(key) {
  failedLoginAttempts.delete(key)
}

async function verifyRecaptchaToken(token, remoteIp) {
  const secretKey = (process.env.RECAPTCHA_SECRET_KEY || '').trim()
  if (!secretKey) {
    return {
      ok: false,
      notConfigured: true,
      message: 'Hệ thống yêu cầu xác thực reCAPTCHA sau 5 lần nhập sai, nhưng máy chủ chưa cấu hình RECAPTCHA_SECRET_KEY!',
    }
  }

  if (!token || typeof token !== 'string') {
    return {
      ok: false,
      message: 'Bạn đã đăng nhập sai 5 lần. Vui lòng tích xác nhận "Tôi không phải người máy"!',
    }
  }

  try {
    const params = new URLSearchParams()
    params.append('secret', secretKey)
    params.append('response', token.trim())
    if (remoteIp) params.append('remoteip', remoteIp)

    const verifyRes = await fetch('https://www.google.com/recaptcha/api/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    })

    if (!verifyRes.ok) {
      return {
        ok: false,
        message: 'Không thể kết nối máy chủ xác thực reCAPTCHA. Vui lòng thử lại!',
      }
    }

    const verifyData = await verifyRes.json()
    if (!verifyData.success) {
      return {
        ok: false,
        message: 'Xác thực reCAPTCHA không hợp lệ hoặc đã hết hạn. Vui lòng tích lại!',
      }
    }

    return { ok: true }
  } catch (err) {
    console.error('[Auth/reCAPTCHA] Verify error:', err.message)
    return {
      ok: false,
      message: 'Lỗi xác thực reCAPTCHA. Vui lòng thử lại!',
    }
  }
}

function buildAuthPayload(user, extra = {}) {
  const laAdmin = ADMIN_ROLES.includes(user.vai_tro)
  const laCskh = user.vai_tro === 'CSKH'
  const passwordAgeDays = getPasswordAgeDays(user.ngay_doi_mat_khau)
  const passwordExpired = laAdmin && isPasswordExpired(user.ngay_doi_mat_khau)

  const token = jwt.sign(
    { id: user.id, email: user.email, vai_tro: user.vai_tro },
    getJwtSecret(),
    { expiresIn: JWT_EXPIRES }
  )

  return {
    success: true,
    message: laAdmin
      ? `Chào mừng Admin ${user.ho_ten}!`
      : laCskh
        ? `Chào mừng CSKH ${user.ho_ten}!`
        : 'Đăng nhập thành công!',
    token,
    passwordExpired,
    passwordAgeDays,
    passwordMaxAgeDays: PASSWORD_MAX_AGE_DAYS,
    user: {
      id: user.id,
      email: user.email,
      ho_ten: user.ho_ten,
      vai_tro: user.vai_tro,
      anh_dai_dien: user.anh_dai_dien || null,
      two_factor_enabled: Boolean(user.two_factor_enabled),
      two_factor_method: user.two_factor_method || 'totp',
      ngay_doi_mat_khau: user.ngay_doi_mat_khau || null,
      passwordAgeDays,
      passwordExpired,
      la_admin: laAdmin,
      la_cskh: laCskh,
    },
    ...extra,
  }
}

// ─────────────────────────────────────────────────
// POST /api/auth/send-register-otp  – Gửi mã OTP xác thực Gmail khi đăng ký
// ─────────────────────────────────────────────────
router.post('/send-register-otp', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase()
  const ho_ten = String(req.body?.ho_ten || '').trim()

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({
      success: false,
      message: 'Vui lòng nhập địa chỉ email hợp lệ!',
    })
  }

  try {
    const existCheck = await query(
      `SELECT id FROM NguoiDung WHERE email = @email`,
      { email }
    )
    if (existCheck.recordset.length > 0) {
      return res.status(400).json({
        success: false,
        message: 'Email này đã được đăng ký. Vui lòng dùng email khác hoặc đăng nhập!',
      })
    }

    // Chống spam gửi lại OTP liên tục trong 60 giây
    const recentRes = await query(
      `SELECT id FROM EmailOtpCodes
       WHERE email = @email AND purpose = 'register'
         AND created_at > DATE_SUB(NOW(), INTERVAL 60 SECOND)
       LIMIT 1`,
      { email }
    )
    if (recentRes.recordset.length > 0) {
      return res.status(429).json({
        success: false,
        message: 'Vui lòng đợi 60 giây trước khi yêu cầu gửi lại mã OTP!',
      })
    }

    const otp = generateEmailOtp()
    const otpHash = hashOtp(otp)

    await query(
      `UPDATE EmailOtpCodes SET used = 1 WHERE email = @email AND purpose = 'register' AND used = 0`,
      { email }
    )
    await query(
      `INSERT INTO EmailOtpCodes (email, purpose, otp_hash, expires_at)
       VALUES (@email, 'register', @otpHash, DATE_ADD(NOW(), INTERVAL 5 MINUTE))`,
      { email, otpHash }
    )

    const mailRes = await sendSecurityOtpEmail(email, otp, ho_ten || 'bạn', 'register')
    if (!mailRes.sent) {
      return res.status(500).json({
        success: false,
        message: 'Không thể gửi email OTP lúc này. Vui lòng kiểm tra cấu hình Gmail trên máy chủ!',
      })
    }

    return res.json({
      success: true,
      simulated: Boolean(mailRes.simulated),
      message: mailRes.simulated
        ? 'Chế độ dev: Đã tạo mã OTP (xem trong console/logs của backend vì chưa cấu hình GMAIL_USER/GMAIL_APP_PASSWORD).'
        : `Đã gửi mã OTP 6 số tới Gmail ${email}. Mã có hiệu lực trong 5 phút!`,
    })
  } catch (err) {
    console.error('[Auth/SendRegisterOtp] Error:', err.message)
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi gửi mã OTP!',
    })
  }
})

// ─────────────────────────────────────────────────
// POST /api/auth/register  – Đăng ký tài khoản mới (bắt buộc xác thực OTP Gmail)
// ─────────────────────────────────────────────────
router.post('/register', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase()
  const { mat_khau, ho_ten, so_dien_thoai, otp } = req.body

  if (!email || !mat_khau || !ho_ten) {
    return res.status(400).json({
      success: false,
      message: 'Email, mật khẩu và họ tên là bắt buộc!',
    })
  }

  if (!otp || !/^\d{6}$/.test(String(otp).trim())) {
    return res.status(400).json({
      success: false,
      message: 'Vui lòng nhập mã xác thực OTP 6 số đã gửi về Gmail của bạn!',
    })
  }

  const pwCheck = validateStrongPassword(mat_khau)
  if (!pwCheck.valid) {
    return res.status(400).json({
      success: false,
      message: pwCheck.message,
    })
  }

  try {
    const existCheck = await query(
      `SELECT id FROM NguoiDung WHERE email = @email`,
      { email }
    )

    if (existCheck.recordset.length > 0) {
      return res.status(400).json({
        success: false,
        message: 'Email này đã được đăng ký. Vui lòng dùng email khác!',
      })
    }

    // Xác thực OTP Gmail
    const otpRes = await query(
      `SELECT id, otp_hash
       FROM EmailOtpCodes
       WHERE email = @email AND purpose = 'register' AND used = 0 AND expires_at > NOW()
       ORDER BY created_at DESC
       LIMIT 1`,
      { email }
    )

    if (
      otpRes.recordset.length === 0 ||
      otpRes.recordset[0].otp_hash !== hashOtp(otp)
    ) {
      return res.status(400).json({
        success: false,
        message: 'Mã OTP không đúng hoặc đã hết hạn. Vui lòng kiểm tra lại hoặc gửi mã mới!',
      })
    }

    await query(
      `UPDATE EmailOtpCodes SET used = 1 WHERE id = @otpId`,
      { otpId: otpRes.recordset[0].id }
    )

    const mat_khau_hash = await bcrypt.hash(mat_khau, SALT_ROUNDS)

    const insertResult = await query(
      `INSERT INTO NguoiDung (email, mat_khau_hash, ho_ten, so_dien_thoai, ngay_doi_mat_khau)
       VALUES (@email, @mat_khau_hash, @ho_ten, @so_dien_thoai, NOW())`,
      {
        email,
        mat_khau_hash,
        ho_ten,
        so_dien_thoai: so_dien_thoai || null,
      }
    )

    await query(
      `INSERT INTO LichSuMatKhau (id_nguoi_dung, mat_khau_hash) VALUES (@id, @hash)`,
      { id: insertResult.insertId, hash: mat_khau_hash }
    )

    const newUserRes = await query(
      `SELECT id, email, ho_ten, vai_tro, anh_dai_dien, two_factor_enabled, two_factor_method, ngay_doi_mat_khau
       FROM NguoiDung WHERE id = @id`,
      { id: insertResult.insertId }
    )
    const newUser = newUserRes.recordset[0]
    const payload = buildAuthPayload(newUser, { message: 'Đăng ký thành công!' })

    return res.status(201).json(payload)
  } catch (err) {
    console.error('[Auth/Register] Error:', err.message)
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi đăng ký!',
    })
  }
})

// ─────────────────────────────────────────────────
// POST /api/auth/forgot-password/send-otp  – Gửi OTP đặt lại mật khẩu về Gmail
// ─────────────────────────────────────────────────
router.post('/forgot-password/send-otp', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase()
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({
      success: false,
      message: 'Vui lòng nhập địa chỉ email hợp lệ!',
    })
  }

  try {
    const userRes = await query(
      `SELECT id, email, ho_ten, dang_hoat_dong FROM NguoiDung WHERE email = @email LIMIT 1`,
      { email }
    )

    if (!userRes.recordset.length) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy tài khoản với email này!',
      })
    }

    const user = userRes.recordset[0]
    if (!user.dang_hoat_dong) {
      return res.status(403).json({
        success: false,
        message: 'Tài khoản này đang bị khóa. Vui lòng liên hệ quản trị viên!',
      })
    }

    const recentRes = await query(
      `SELECT id FROM EmailOtpCodes
       WHERE email = @email AND purpose = 'forgot_password'
         AND created_at > DATE_SUB(NOW(), INTERVAL 60 SECOND)
       LIMIT 1`,
      { email }
    )
    if (recentRes.recordset.length > 0) {
      return res.status(429).json({
        success: false,
        message: 'Vui lòng đợi 60 giây trước khi gửi lại mã OTP!',
      })
    }

    const otp = generateEmailOtp()
    const otpHash = hashOtp(otp)

    await query(
      `UPDATE EmailOtpCodes SET used = 1 WHERE email = @email AND purpose = 'forgot_password' AND used = 0`,
      { email }
    )
    await query(
      `INSERT INTO EmailOtpCodes (email, purpose, otp_hash, expires_at)
       VALUES (@email, 'forgot_password', @otpHash, DATE_ADD(NOW(), INTERVAL 5 MINUTE))`,
      { email, otpHash }
    )

    const mailRes = await sendSecurityOtpEmail(user.email, otp, user.ho_ten, 'forgot_password')
    if (!mailRes.sent) {
      return res.status(500).json({
        success: false,
        message: 'Không thể gửi email OTP lúc này. Vui lòng kiểm tra cấu hình Gmail trên máy chủ!',
      })
    }

    return res.json({
      success: true,
      simulated: Boolean(mailRes.simulated),
      message: mailRes.simulated
        ? 'Chế độ dev: Đã tạo mã OTP đặt lại mật khẩu (xem trong console/logs của backend).'
        : `Đã gửi mã OTP 6 số tới Gmail ${user.email}. Mã có hiệu lực trong 5 phút!`,
    })
  } catch (err) {
    console.error('[Auth/ForgotPasswordSendOtp] Error:', err.message)
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi gửi OTP đặt lại mật khẩu!',
    })
  }
})

// ─────────────────────────────────────────────────
// POST /api/auth/forgot-password/reset  – Xác thực OTP và đặt lại mật khẩu mới
// ─────────────────────────────────────────────────
router.post('/forgot-password/reset', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase()
  const { otp, mat_khau_moi } = req.body

  if (!email || !otp || !mat_khau_moi) {
    return res.status(400).json({
      success: false,
      message: 'Vui lòng nhập đầy đủ email, mã OTP và mật khẩu mới!',
    })
  }

  const pwCheck = validateStrongPassword(mat_khau_moi)
  if (!pwCheck.valid) {
    return res.status(400).json({
      success: false,
      message: pwCheck.message,
    })
  }

  try {
    const userRes = await query(
      `SELECT id, email, vai_tro, mat_khau_hash, dang_hoat_dong FROM NguoiDung WHERE email = @email LIMIT 1`,
      { email }
    )
    if (!userRes.recordset.length || !userRes.recordset[0].dang_hoat_dong) {
      return res.status(404).json({
        success: false,
        message: 'Tài khoản không tồn tại hoặc đã bị khóa!',
      })
    }

    const user = userRes.recordset[0]
    const otpRes = await query(
      `SELECT id, otp_hash
       FROM EmailOtpCodes
       WHERE email = @email AND purpose = 'forgot_password' AND used = 0 AND expires_at > NOW()
       ORDER BY created_at DESC
       LIMIT 1`,
      { email }
    )

    if (
      otpRes.recordset.length === 0 ||
      otpRes.recordset[0].otp_hash !== hashOtp(otp)
    ) {
      return res.status(400).json({
        success: false,
        message: 'Mã OTP không đúng hoặc đã hết hạn!',
      })
    }

    // Chống tái sử dụng mật khẩu hiện tại & 5 mật khẩu gần nhất
    if (await bcrypt.compare(mat_khau_moi, user.mat_khau_hash)) {
      return res.status(400).json({
        success: false,
        message: 'Mật khẩu mới không được trùng với mật khẩu hiện tại!',
      })
    }

    const historyRes = await query(
      `SELECT mat_khau_hash FROM LichSuMatKhau
       WHERE id_nguoi_dung = @id
       ORDER BY ngay_tao DESC
       LIMIT ${PASSWORD_HISTORY_LIMIT}`,
      { id: user.id }
    )

    for (const row of historyRes.recordset) {
      if (await bcrypt.compare(mat_khau_moi, row.mat_khau_hash)) {
        return res.status(400).json({
          success: false,
          message: `Không được tái sử dụng ${PASSWORD_HISTORY_LIMIT} mật khẩu đã dùng gần đây!`,
        })
      }
    }

    await query(`UPDATE EmailOtpCodes SET used = 1 WHERE id = @otpId`, {
      otpId: otpRes.recordset[0].id,
    })

    const newHash = await bcrypt.hash(mat_khau_moi, SALT_ROUNDS)
    await query(
      `UPDATE NguoiDung SET mat_khau_hash = @newHash, ngay_doi_mat_khau = NOW() WHERE id = @id`,
      { newHash, id: user.id }
    )
    await query(
      `INSERT INTO LichSuMatKhau (id_nguoi_dung, mat_khau_hash) VALUES (@id, @hash)`,
      { id: user.id, hash: newHash }
    )

    logAudit(req, 'DAT_LAI_MAT_KHAU_OTP', `NguoiDung#${user.id}`, { email }, user)
    return res.json({
      success: true,
      message: 'Đặt lại mật khẩu thành công! Bạn có thể đăng nhập ngay bây giờ.',
    })
  } catch (err) {
    console.error('[Auth/ForgotPasswordReset] Error:', err.message)
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi đặt lại mật khẩu!',
    })
  }
})

// ─────────────────────────────────────────────────
// GET /api/auth/recaptcha-config  – Trả về Google reCAPTCHA v2 Site Key cho frontend
// ─────────────────────────────────────────────────
router.get('/recaptcha-config', (req, res) => {
  const siteKey = (process.env.RECAPTCHA_SITE_KEY || '').trim()
  const secretKey = (process.env.RECAPTCHA_SECRET_KEY || '').trim()
  return res.json({
    success: true,
    enabled: Boolean(siteKey && secretKey),
    siteKey,
    threshold: CAPTCHA_THRESHOLD,
  })
})

// ─────────────────────────────────────────────────
// POST /api/auth/login  – Đăng nhập chung (hỗ trợ MFA/2FA + reCAPTCHA sau 5 lần sai)
// ─────────────────────────────────────────────────
router.post('/login', async (req, res) => {
  const { email, mat_khau, recaptchaToken } = req.body

  if (!email || !mat_khau) {
    return res.status(400).json({
      success: false,
      message: 'Vui lòng nhập email và mật khẩu!',
    })
  }

  const attemptKey = getLoginAttemptKey(email)
  const currentFailures = getFailedAttempts(attemptKey)

  if (currentFailures >= CAPTCHA_THRESHOLD) {
    const captchaResult = await verifyRecaptchaToken(recaptchaToken, getClientIp(req))
    if (!captchaResult.ok) {
      return res.status(captchaResult.notConfigured ? 503 : 400).json({
        success: false,
        requiresCaptcha: true,
        failedAttempts: currentFailures,
        message: captchaResult.message,
      })
    }
  }

  try {
    const result = await query(
      `SELECT id, email, ho_ten, mat_khau_hash, vai_tro, anh_dai_dien, dang_hoat_dong,
              ngay_doi_mat_khau, two_factor_enabled, two_factor_method, two_factor_secret
       FROM NguoiDung
       WHERE email = @email`,
      { email }
    )

    if (result.recordset.length === 0) {
      const failedAttempts = recordFailedAttempt(attemptKey)
      const requiresCaptcha = failedAttempts >= CAPTCHA_THRESHOLD
      const remainingBeforeCaptcha = Math.max(0, CAPTCHA_THRESHOLD - failedAttempts)
      return res.status(401).json({
        success: false,
        requiresCaptcha,
        failedAttempts,
        remainingBeforeCaptcha,
        message: requiresCaptcha
          ? `Email hoặc mật khẩu không đúng! Bạn đã nhập sai ${failedAttempts} lần — vui lòng xác nhận "Tôi không phải người máy" cho lần thử tiếp theo.`
          : 'Email hoặc mật khẩu không đúng!',
      })
    }

    const user = result.recordset[0]

    if (!user.dang_hoat_dong) {
      return res.status(403).json({
        success: false,
        message: 'Tài khoản của bạn đã bị khóa. Vui lòng liên hệ hỗ trợ!',
      })
    }

    const isMatch = await bcrypt.compare(mat_khau, user.mat_khau_hash)
    if (!isMatch) {
      const failedAttempts = recordFailedAttempt(attemptKey)
      const requiresCaptcha = failedAttempts >= CAPTCHA_THRESHOLD
      const remainingBeforeCaptcha = Math.max(0, CAPTCHA_THRESHOLD - failedAttempts)
      logAudit(req, 'DANG_NHAP_THAT_BAI', `NguoiDung#${user.id}`, { email, failedAttempts }, user)
      return res.status(401).json({
        success: false,
        requiresCaptcha,
        failedAttempts,
        remainingBeforeCaptcha,
        message: requiresCaptcha
          ? `Email hoặc mật khẩu không đúng! Bạn đã nhập sai ${failedAttempts} lần — vui lòng xác nhận "Tôi không phải người máy" cho lần thử tiếp theo.`
          : 'Email hoặc mật khẩu không đúng!',
      })
    }

    // Đăng nhập đúng mật khẩu -> reset bộ đếm nhập sai
    clearFailedAttempts(attemptKey)

    // Nếu tài khoản đã bật MFA / 2FA -> yêu cầu bước xác thực mã OTP/TOTP
    if (user.two_factor_enabled) {
      const method = user.two_factor_method === 'email' ? 'email' : 'totp'
      const tempToken = jwt.sign(
        { id: user.id, purpose: '2fa', method },
        getJwtSecret(),
        { expiresIn: '5m' }
      )

      if (method === 'email') {
        const otp = generateEmailOtp()
        const otpHash = hashOtp(otp)
        await query(
          `UPDATE NguoiDung
           SET email_otp_hash = @otpHash,
               email_otp_expires = DATE_ADD(NOW(), INTERVAL 5 MINUTE)
           WHERE id = @id`,
          { otpHash, id: user.id }
        )
        await sendSecurityOtpEmail(user.email, otp, user.ho_ten)
      }

      return res.status(200).json({
        success: true,
        requires2FA: true,
        twoFactorMethod: method,
        tempToken,
        message:
          method === 'email'
            ? 'Mã xác thực OTP đã được gửi tới email của bạn. Vui lòng nhập mã 6 số!'
            : 'Vui lòng nhập mã 6 số từ ứng dụng Authenticator!',
      })
    }

    logAudit(req, 'DANG_NHAP_THANH_CONG', `NguoiDung#${user.id}`, { method: 'password' }, user)
    return res.status(200).json(buildAuthPayload(user))
  } catch (err) {
    console.error('[Auth/Login] Error:', err.message)
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi đăng nhập!',
    })
  }
})

// ─────────────────────────────────────────────────
// GET /api/auth/google-config  – Trả về Google Client ID công khai cho frontend
// ─────────────────────────────────────────────────
router.get('/google-config', (req, res) => {
  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim()
  return res.json({
    success: true,
    enabled: Boolean(clientId),
    clientId,
  })
})

async function verifyGoogleUser({ accessToken, credential, expectedClientId }) {
  if (credential) {
    const tokenRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
    )
    if (!tokenRes.ok) {
      throw new Error('Google ID token không hợp lệ hoặc đã hết hạn!')
    }
    const info = await tokenRes.json()
    if (info.aud !== expectedClientId) {
      throw new Error('Google token không khớp Client ID của ứng dụng!')
    }
    if (info.email_verified !== 'true' && info.email_verified !== true) {
      throw new Error('Email Google của bạn chưa được xác minh!')
    }
    return {
      googleId: info.sub,
      email: String(info.email || '').trim().toLowerCase(),
      hoTen: info.name || String(info.email || '').split('@')[0] || 'Người dùng Google',
      anhDaiDien: info.picture || null,
    }
  }

  if (accessToken) {
    const tokenInfoRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`
    )
    if (!tokenInfoRes.ok) {
      throw new Error('Google access token không hợp lệ hoặc đã hết hạn!')
    }
    const tokenInfo = await tokenInfoRes.json()
    const tokenAud = tokenInfo.aud || tokenInfo.azp
    if (tokenAud !== expectedClientId) {
      throw new Error('Google token không khớp Client ID của ứng dụng!')
    }

    const userInfoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    if (!userInfoRes.ok) {
      throw new Error('Không thể lấy thông tin tài khoản từ Google!')
    }
    const profile = await userInfoRes.json()
    if (!profile.email || profile.email_verified === false) {
      throw new Error('Email Google của bạn chưa được xác minh!')
    }
    return {
      googleId: profile.sub,
      email: String(profile.email).trim().toLowerCase(),
      hoTen: profile.name || String(profile.email).split('@')[0] || 'Người dùng Google',
      anhDaiDien: profile.picture || null,
    }
  }

  throw new Error('Thiếu mã xác thực từ Google!')
}

// ─────────────────────────────────────────────────
// POST /api/auth/google  – Đăng nhập / tự động đăng ký bằng Google
// ─────────────────────────────────────────────────
router.post('/google', async (req, res) => {
  const { accessToken, credential } = req.body || {}
  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim()

  if (!clientId) {
    return res.status(503).json({
      success: false,
      message: 'Đăng nhập Google chưa được cấu hình (thiếu GOOGLE_CLIENT_ID trên máy chủ).',
    })
  }

  if (!accessToken && !credential) {
    return res.status(400).json({
      success: false,
      message: 'Thiếu thông tin xác thực từ Google!',
    })
  }

  try {
    const googleProfile = await verifyGoogleUser({
      accessToken,
      credential,
      expectedClientId: clientId,
    })

    const existingRes = await query(
      `SELECT id, email, ho_ten, vai_tro, anh_dai_dien, dang_hoat_dong, google_id,
              ngay_doi_mat_khau, two_factor_enabled, two_factor_method, two_factor_secret
       FROM NguoiDung
       WHERE google_id = @googleId OR email = @email
       LIMIT 1`,
      { googleId: googleProfile.googleId, email: googleProfile.email }
    )

    let user = existingRes.recordset[0]

    if (!user) {
      const randomPassword = crypto.randomBytes(32).toString('hex')
      const mat_khau_hash = await bcrypt.hash(randomPassword, SALT_ROUNDS)

      const insertRes = await query(
        `INSERT INTO NguoiDung (email, mat_khau_hash, ho_ten, anh_dai_dien, google_id, ngay_doi_mat_khau)
         VALUES (@email, @mat_khau_hash, @ho_ten, @anh_dai_dien, @google_id, NOW())`,
        {
          email: googleProfile.email,
          mat_khau_hash,
          ho_ten: googleProfile.hoTen,
          anh_dai_dien: googleProfile.anhDaiDien,
          google_id: googleProfile.googleId,
        }
      )

      const createdRes = await query(
        `SELECT id, email, ho_ten, vai_tro, anh_dai_dien, dang_hoat_dong, google_id,
                ngay_doi_mat_khau, two_factor_enabled, two_factor_method, two_factor_secret
         FROM NguoiDung
         WHERE id = @id`,
        { id: insertRes.insertId }
      )
      user = createdRes.recordset[0]
    } else {
      if (!user.dang_hoat_dong) {
        return res.status(403).json({
          success: false,
          message: 'Tài khoản của bạn đã bị khóa. Vui lòng liên hệ hỗ trợ!',
        })
      }

      if (!user.google_id || (!user.anh_dai_dien && googleProfile.anhDaiDien)) {
        await query(
          `UPDATE NguoiDung
           SET google_id = COALESCE(google_id, @googleId),
               anh_dai_dien = COALESCE(NULLIF(anh_dai_dien, ''), @anhDaiDien)
           WHERE id = @id`,
          {
            googleId: googleProfile.googleId,
            anhDaiDien: googleProfile.anhDaiDien,
            id: user.id,
          }
        )
        if (!user.anh_dai_dien && googleProfile.anhDaiDien) {
          user.anh_dai_dien = googleProfile.anhDaiDien
        }
      }
    }

    if (user.two_factor_enabled) {
      const method = user.two_factor_method === 'email' ? 'email' : 'totp'
      const tempToken = jwt.sign(
        { id: user.id, purpose: '2fa', method },
        getJwtSecret(),
        { expiresIn: '5m' }
      )

      if (method === 'email') {
        const otp = generateEmailOtp()
        const otpHash = hashOtp(otp)
        await query(
          `UPDATE NguoiDung
           SET email_otp_hash = @otpHash,
               email_otp_expires = DATE_ADD(NOW(), INTERVAL 5 MINUTE)
           WHERE id = @id`,
          { otpHash, id: user.id }
        )
        await sendSecurityOtpEmail(user.email, otp, user.ho_ten)
      }

      return res.status(200).json({
        success: true,
        requires2FA: true,
        twoFactorMethod: method,
        tempToken,
        message:
          method === 'email'
            ? 'Mã xác thực OTP đã được gửi tới email của bạn. Vui lòng nhập mã 6 số!'
            : 'Vui lòng nhập mã 6 số từ ứng dụng Authenticator!',
      })
    }

    clearFailedAttempts(getLoginAttemptKey(user.email))
    logAudit(req, 'DANG_NHAP_THANH_CONG', `NguoiDung#${user.id}`, { method: 'google' }, user)
    return res.status(200).json(buildAuthPayload(user))
  } catch (err) {
    console.error('[Auth/Google] Error:', err.message)
    const status = err.message.includes('Google') ? 401 : 500
    return res.status(status).json({
      success: false,
      message: err.message || 'Lỗi xác thực tài khoản Google!',
    })
  }
})

// ─────────────────────────────────────────────────
// POST /api/auth/verify-2fa  – Xác thực OTP/TOTP bước 2
// ─────────────────────────────────────────────────
router.post('/verify-2fa', async (req, res) => {
  const { tempToken, otp } = req.body

  if (!tempToken || !otp) {
    return res.status(400).json({
      success: false,
      message: 'Thiếu token tạm thời hoặc mã xác thực OTP!',
    })
  }

  try {
    const decoded = jwt.verify(tempToken, getJwtSecret())
    if (decoded.purpose !== '2fa') {
      return res.status(401).json({ success: false, message: 'Token 2FA không hợp lệ!' })
    }

    const result = await query(
      `SELECT id, email, ho_ten, vai_tro, anh_dai_dien, dang_hoat_dong,
              ngay_doi_mat_khau, two_factor_enabled, two_factor_method, two_factor_secret,
              email_otp_hash, email_otp_expires
       FROM NguoiDung
       WHERE id = @id AND dang_hoat_dong = 1`,
      { id: decoded.id }
    )

    if (!result.recordset.length) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản!' })
    }

    const user = result.recordset[0]
    const method = user.two_factor_method === 'email' ? 'email' : 'totp'

    if (method === 'totp') {
      if (!verifyTotpCode(user.two_factor_secret, otp)) {
        return res.status(401).json({
          success: false,
          message: 'Mã Authenticator không đúng hoặc đã hết hạn!',
        })
      }
    } else {
      const expired = !user.email_otp_expires || new Date(user.email_otp_expires) < new Date()
      if (!user.email_otp_hash || expired || hashOtp(otp) !== user.email_otp_hash) {
        return res.status(401).json({
          success: false,
          message: 'Mã OTP Email không đúng hoặc đã hết hạn!',
        })
      }
      await query(
        `UPDATE NguoiDung SET email_otp_hash = NULL, email_otp_expires = NULL WHERE id = @id`,
        { id: user.id }
      )
    }

    logAudit(req, 'XAC_THUC_2FA_THANH_CONG', `NguoiDung#${user.id}`, { method }, user)
    return res.status(200).json(buildAuthPayload(user))
  } catch (err) {
    return res.status(401).json({
      success: false,
      message: 'Phiên xác thực 2FA đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại!',
    })
  }
})

// ─────────────────────────────────────────────────
// POST /api/auth/change-password  – Đổi mật khẩu (chính sách mạnh + chống tái sử dụng)
// ─────────────────────────────────────────────────
router.post('/change-password', verifyToken, async (req, res) => {
  const { mat_khau_cu, mat_khau_moi } = req.body

  if (!mat_khau_cu || !mat_khau_moi) {
    return res.status(400).json({
      success: false,
      message: 'Vui lòng nhập đầy đủ mật khẩu hiện tại và mật khẩu mới!',
    })
  }

  const pwCheck = validateStrongPassword(mat_khau_moi)
  if (!pwCheck.valid) {
    return res.status(400).json({
      success: false,
      message: pwCheck.message,
    })
  }

  try {
    const userRes = await query(
      `SELECT id, mat_khau_hash FROM NguoiDung WHERE id = @id AND dang_hoat_dong = 1`,
      { id: req.user.id }
    )
    if (!userRes.recordset.length) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản!' })
    }

    const currentHash = userRes.recordset[0].mat_khau_hash
    const oldMatch = await bcrypt.compare(mat_khau_cu, currentHash)
    if (!oldMatch) {
      return res.status(401).json({
        success: false,
        message: 'Mật khẩu hiện tại không đúng!',
      })
    }

    // Chống tái sử dụng mật khẩu hiện tại & 5 mật khẩu gần nhất trong LichSuMatKhau
    if (await bcrypt.compare(mat_khau_moi, currentHash)) {
      return res.status(400).json({
        success: false,
        message: 'Mật khẩu mới không được trùng với mật khẩu hiện tại!',
      })
    }

    const historyRes = await query(
      `SELECT mat_khau_hash FROM LichSuMatKhau
       WHERE id_nguoi_dung = @id
       ORDER BY ngay_tao DESC
       LIMIT ${PASSWORD_HISTORY_LIMIT}`,
      { id: req.user.id }
    )

    for (const row of historyRes.recordset) {
      if (await bcrypt.compare(mat_khau_moi, row.mat_khau_hash)) {
        return res.status(400).json({
          success: false,
          message: `Không được tái sử dụng ${PASSWORD_HISTORY_LIMIT} mật khẩu đã dùng gần đây!`,
        })
      }
    }

    const newHash = await bcrypt.hash(mat_khau_moi, SALT_ROUNDS)
    await query(
      `UPDATE NguoiDung
       SET mat_khau_hash = @newHash, ngay_doi_mat_khau = NOW()
       WHERE id = @id`,
      { newHash, id: req.user.id }
    )

    await query(
      `INSERT INTO LichSuMatKhau (id_nguoi_dung, mat_khau_hash) VALUES (@id, @hash)`,
      { id: req.user.id, hash: newHash }
    )

    logAudit(req, 'DOI_MAT_KHAU', `NguoiDung#${req.user.id}`)
    return res.json({
      success: true,
      message: 'Đổi mật khẩu thành công! Chu kỳ 90 ngày đã được đặt lại.',
      passwordAgeDays: 0,
      passwordExpired: false,
    })
  } catch (err) {
    console.error('[Auth/ChangePassword] Error:', err.message)
    return res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi đổi mật khẩu!',
    })
  }
})

// ─────────────────────────────────────────────────
// POST /api/auth/2fa/setup  – Tạo secret TOTP cho Admin
// ─────────────────────────────────────────────────
router.post('/2fa/setup', verifyToken, requireAdmin, async (req, res) => {
  try {
    const secret = generateTotpSecret()
    const otpauthUrl = buildOtpAuthUrl(req.user.email, secret)
    return res.json({
      success: true,
      secret,
      otpauthUrl,
    })
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Lỗi tạo cấu hình 2FA!' })
  }
})

// ─────────────────────────────────────────────────
// POST /api/auth/2fa/enable  – Kích hoạt 2FA (TOTP hoặc Email OTP)
// ─────────────────────────────────────────────────
router.post('/2fa/enable', verifyToken, requireAdmin, async (req, res) => {
  const { method = 'totp', secret, otp } = req.body

  try {
    if (method === 'email') {
      await query(
        `UPDATE NguoiDung
         SET two_factor_enabled = 1, two_factor_method = 'email', two_factor_secret = NULL
         WHERE id = @id`,
        { id: req.user.id }
      )
      return res.json({
        success: true,
        message: 'Đã bật xác thực 2FA qua Email OTP!',
        two_factor_enabled: true,
        two_factor_method: 'email',
      })
    }

    if (!secret || !otp) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp secret và mã 6 số từ ứng dụng Authenticator để xác nhận!',
      })
    }

    if (!verifyTotpCode(secret, otp)) {
      return res.status(400).json({
        success: false,
        message: 'Mã Authenticator không khớp. Vui lòng kiểm tra lại!',
      })
    }

    await query(
      `UPDATE NguoiDung
       SET two_factor_enabled = 1, two_factor_method = 'totp', two_factor_secret = @secret
       WHERE id = @id`,
      { secret, id: req.user.id }
    )

    return res.json({
      success: true,
      message: 'Đã bật xác thực 2FA qua ứng dụng Authenticator!',
      two_factor_enabled: true,
      two_factor_method: 'totp',
    })
  } catch (err) {
    console.error('[Auth/2FA Enable] Error:', err.message)
    return res.status(500).json({ success: false, message: 'Lỗi kích hoạt 2FA!' })
  }
})

// ─────────────────────────────────────────────────
// POST /api/auth/2fa/disable  – Tắt 2FA (yêu cầu xác nhận mật khẩu)
// ─────────────────────────────────────────────────
router.post('/2fa/disable', verifyToken, requireAdmin, async (req, res) => {
  const { mat_khau } = req.body
  if (!mat_khau) {
    return res.status(400).json({ success: false, message: 'Vui lòng nhập mật khẩu để xác nhận tắt 2FA!' })
  }

  try {
    const userRes = await query(
      `SELECT id, mat_khau_hash FROM NguoiDung WHERE id = @id`,
      { id: req.user.id }
    )
    if (!userRes.recordset.length) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản!' })
    }
    const isMatch = await bcrypt.compare(mat_khau, userRes.recordset[0].mat_khau_hash)
    if (!isMatch) {
      return res.status(401).json({ success: false, message: 'Mật khẩu xác nhận không đúng!' })
    }

    await query(
      `UPDATE NguoiDung
       SET two_factor_enabled = 0, two_factor_secret = NULL, email_otp_hash = NULL, email_otp_expires = NULL
       WHERE id = @id`,
      { id: req.user.id }
    )

    return res.json({
      success: true,
      message: 'Đã tắt xác thực 2FA.',
      two_factor_enabled: false,
    })
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Lỗi tắt 2FA!' })
  }
})

// ─────────────────────────────────────────────────
// GET /api/auth/me  – Lấy thông tin user từ token
// ─────────────────────────────────────────────────
router.get('/me', async (req, res) => {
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

    const result = await query(
      `SELECT id, email, ho_ten, vai_tro, anh_dai_dien, so_dien_thoai, ngay_tao,
              ngay_doi_mat_khau, two_factor_enabled, two_factor_method
       FROM NguoiDung WHERE id = @id AND dang_hoat_dong = 1`,
      { id: decoded.id }
    )

    if (!result.recordset.length) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản!' })
    }

    const user = result.recordset[0]
    const laAdmin = ADMIN_ROLES.includes(user.vai_tro)
    const passwordAgeDays = getPasswordAgeDays(user.ngay_doi_mat_khau)
    const passwordExpired = laAdmin && isPasswordExpired(user.ngay_doi_mat_khau)

    return res.json({
      success: true,
      user: {
        ...user,
        two_factor_enabled: Boolean(user.two_factor_enabled),
        passwordAgeDays,
        passwordExpired,
        passwordMaxAgeDays: PASSWORD_MAX_AGE_DAYS,
        la_admin: laAdmin,
        la_cskh: user.vai_tro === 'CSKH',
      },
    })
  } catch (err) {
    return res.status(401).json({
      success: false,
      message: 'Token không hợp lệ hoặc đã hết hạn!',
    })
  }
})

// ─────────────────────────────────────────────────
// GET /api/auth/audit-logs  – Xem nhật ký bảo mật & hoạt động (Admin)
// ─────────────────────────────────────────────────
router.get('/audit-logs', verifyToken, requireAdmin, async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200)
    const result = await query(
      `SELECT id, id_nguoi_dung, email, vai_tro, hanh_dong, doi_tuong, chi_tiet, ip_address, ngay_tao
       FROM NhatKyHeThong
       ORDER BY ngay_tao DESC
       LIMIT ${limit}`
    )
    return res.json({ success: true, logs: result.recordset })
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Lỗi tải nhật ký hệ thống!' })
  }
})

module.exports = router
