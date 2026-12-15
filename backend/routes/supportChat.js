const express = require('express')
const router = express.Router()
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const multer = require('multer')
const jwt = require('jsonwebtoken')
const { query } = require('../db')
const {
  verifyToken,
  requireSupportAccess,
  ADMIN_ROLES,
  CSKH_ROLE,
} = require('../middleware/authMiddleware')
const { getJwtSecret } = require('../utils/security')
const {
  emitCustomerMessage,
  emitStaffMessage,
  emitConversationClaimed,
  emitMessagesRead,
} = require('../socket/supportSocket')

const GUEST_KEY_REGEX = /^[a-zA-Z0-9_-]{16,64}$/
const MAX_MSG_LENGTH = 2000
const CHAT_UPLOAD_DIR = path.join(__dirname, '..', 'uploads', 'support-chat')
const ALLOWED_IMAGE_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
])
const MIME_TO_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
}

fs.mkdirSync(CHAT_UPLOAD_DIR, { recursive: true })

const chatUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, CHAT_UPLOAD_DIR),
    filename: (_req, file, cb) => {
      const ext = MIME_TO_EXT[file.mimetype] || '.jpg'
      const rand = crypto.randomBytes(8).toString('hex')
      cb(null, `chat_${Date.now()}_${rand}${ext}`)
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_IMAGE_MIME.has(file.mimetype)) {
      return cb(new Error('Chỉ hỗ trợ ảnh JPG, PNG, WEBP hoặc GIF (tối đa 5MB)!'))
    }
    cb(null, true)
  },
})

function handleOptionalImageUpload(req, res, next) {
  const ct = String(req.headers['content-type'] || '')
  if (!ct.includes('multipart/form-data')) {
    return next()
  }
  chatUpload.single('image')(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ success: false, message: 'Ảnh quá lớn (tối đa 5MB)!' })
      }
      return res.status(400).json({ success: false, message: err.message || 'Ảnh tải lên không hợp lệ!' })
    }
    next()
  })
}

function isAdminUser(user) {
  return Boolean(user && ADMIN_ROLES.includes(user.vai_tro))
}

async function resolveCustomerIdentity(req) {
  const authHeader = req.headers['authorization']
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null

  if (token) {
    try {
      const decoded = jwt.verify(token, getJwtSecret())
      const userRes = await query(
        `SELECT id, email, ho_ten, vai_tro, dang_hoat_dong FROM NguoiDung WHERE id = @id`,
        { id: decoded.id }
      )
      const user = userRes.recordset[0]
      if (user && user.dang_hoat_dong) {
        return {
          isAuth: true,
          userId: user.id,
          conversationKey: `user_${user.id}`,
          tenKhach: user.ho_ten || 'Khách hàng',
          emailKhach: user.email || null,
        }
      }
    } catch {
      // Fallback sang guestKey nếu token hết hạn hoặc không hợp lệ
    }
  }

  const rawGuestKey = String(
    req.headers['x-guest-chat-key'] || req.body?.guestKey || req.query?.guestKey || ''
  ).trim()

  if (GUEST_KEY_REGEX.test(rawGuestKey)) {
    return {
      isAuth: false,
      userId: null,
      guestKey: rawGuestKey,
      conversationKey: `guest_${rawGuestKey}`,
      tenKhach: String(req.body?.ten_khach || '').trim().slice(0, 120) || 'Khách vãng lai',
      emailKhach: String(req.body?.email_khach || '').trim().slice(0, 180) || null,
    }
  }

  return null
}

// ─────────────────────────────────────────────────
// [CUSTOMER] GET /api/support-chat/my - Lấy hội thoại 1-1 & tin nhắn của khách
// ─────────────────────────────────────────────────
router.get('/my', async (req, res) => {
  try {
    const identity = await resolveCustomerIdentity(req)
    if (!identity) {
      return res.json({ success: true, conversation: null, messages: [] })
    }

    const convRes = await query(
      `SELECT * FROM CuocTroChuyenCSKH WHERE conversation_key = @key LIMIT 1`,
      { key: identity.conversationKey }
    )
    if (!convRes.recordset.length) {
      return res.json({ success: true, conversation: null, messages: [] })
    }

    const conv = convRes.recordset[0]
    const msgRes = await query(
      `SELECT id, id_cuoc_tro_chuyen, nguoi_gui, ten_nguoi_gui, noi_dung, hinh_anh, da_doc, ngay_tao
       FROM TinNhanCSKH
       WHERE id_cuoc_tro_chuyen = @cid
       ORDER BY id ASC`,
      { cid: conv.id }
    )

    if (Number(conv.chua_doc_khach) > 0) {
      await query(
        `UPDATE TinNhanCSKH SET da_doc = 1 WHERE id_cuoc_tro_chuyen = @cid AND nguoi_gui = 'admin' AND da_doc = 0`,
        { cid: conv.id }
      )
      await query(`UPDATE CuocTroChuyenCSKH SET chua_doc_khach = 0 WHERE id = @cid`, { cid: conv.id })
      conv.chua_doc_khach = 0
      emitMessagesRead({ conversation: conv, readerRole: 'customer' })
    }

    res.json({
      success: true,
      conversation: conv,
      messages: msgRes.recordset || [],
    })
  } catch (err) {
    console.error('[SupportChat/my] Error:', err.message)
    res.status(500).json({ success: false, message: 'Lỗi tải cuộc trò chuyện!' })
  }
})

// ─────────────────────────────────────────────────
// [CUSTOMER] POST /api/support-chat/my/send - Khách gửi tin nhắn tới CSKH / Admin
// ─────────────────────────────────────────────────
router.post('/my/send', handleOptionalImageUpload, async (req, res) => {
  const rawText = typeof req.body?.noi_dung === 'string' ? req.body.noi_dung : ''
  const noiDung = rawText.trim()
  const imageUrl = req.file ? `/uploads/support-chat/${req.file.filename}` : null

  if (!noiDung && !imageUrl) {
    return res.status(400).json({ success: false, message: 'Vui lòng nhập nội dung hoặc chọn hình ảnh!' })
  }

  if (noiDung.length > MAX_MSG_LENGTH) {
    return res.status(400).json({
      success: false,
      message: `Tin nhắn quá dài (tối đa ${MAX_MSG_LENGTH} ký tự).`,
    })
  }

  const lastPreview = noiDung || '[Hình ảnh]'

  try {
    let identity = await resolveCustomerIdentity(req)
    let generatedGuestKey = null

    if (!identity) {
      generatedGuestKey = crypto.randomBytes(16).toString('hex')
      identity = {
        isAuth: false,
        userId: null,
        guestKey: generatedGuestKey,
        conversationKey: `guest_${generatedGuestKey}`,
        tenKhach: String(req.body?.ten_khach || '').trim().slice(0, 120) || 'Khách vãng lai',
        emailKhach: String(req.body?.email_khach || '').trim().slice(0, 180) || null,
      }
    }

    const existingRes = await query(
      `SELECT * FROM CuocTroChuyenCSKH WHERE conversation_key = @key LIMIT 1`,
      { key: identity.conversationKey }
    )

    let convId
    if (!existingRes.recordset.length) {
      const insConv = await query(
        `INSERT INTO CuocTroChuyenCSKH (
          conversation_key, id_nguoi_dung, ten_khach, email_khach,
          tin_nhan_cuoi, nguoi_gui_cuoi, chua_doc_admin, chua_doc_khach, ngay_cap_nhat
        ) VALUES (
          @key, @uid, @ten, @email,
          @lastMsg, 'customer', 1, 0, UTC_TIMESTAMP()
        )`,
        {
          key: identity.conversationKey,
          uid: identity.userId,
          ten: identity.tenKhach,
          email: identity.emailKhach,
          lastMsg: lastPreview,
        }
      )
      convId = insConv.insertId
    } else {
      convId = existingRes.recordset[0].id
      await query(
        `UPDATE CuocTroChuyenCSKH
         SET ten_khach = COALESCE(NULLIF(@ten, 'Khách vãng lai'), ten_khach),
             email_khach = COALESCE(NULLIF(@email, ''), email_khach),
             tin_nhan_cuoi = @lastMsg,
             nguoi_gui_cuoi = 'customer',
             chua_doc_admin = chua_doc_admin + 1,
             ngay_cap_nhat = UTC_TIMESTAMP()
         WHERE id = @cid`,
        {
          cid: convId,
          ten: identity.tenKhach,
          email: identity.emailKhach || '',
          lastMsg: lastPreview,
        }
      )
    }

    const insMsg = await query(
      `INSERT INTO TinNhanCSKH (id_cuoc_tro_chuyen, nguoi_gui, id_nguoi_gui, ten_nguoi_gui, noi_dung, hinh_anh, da_doc, ngay_tao)
       VALUES (@cid, 'customer', @uid, @senderName, @noiDung, @hinhAnh, 0, UTC_TIMESTAMP())`,
      {
        cid: convId,
        uid: identity.userId,
        senderName: identity.tenKhach,
        noiDung,
        hinhAnh: imageUrl,
      }
    )

    const [convAfter, msgAfter] = await Promise.all([
      query(`SELECT * FROM CuocTroChuyenCSKH WHERE id = @cid`, { cid: convId }),
      query(`SELECT * FROM TinNhanCSKH WHERE id = @id`, { id: insMsg.insertId }),
    ])

    const conversation = convAfter.recordset[0]
    const message = msgAfter.recordset[0]

    emitCustomerMessage({ conversation, message })

    res.status(201).json({
      success: true,
      guestKey: generatedGuestKey || identity.guestKey || null,
      conversation,
      message,
    })
  } catch (err) {
    console.error('[SupportChat/send] Error:', err.message)
    res.status(500).json({ success: false, message: 'Lỗi gửi tin nhắn!' })
  }
})

// ─────────────────────────────────────────────────
// [STAFF] GET /api/support-chat/admin/conversations
// - Admin / Admin Tổng: xem TẤT CẢ hội thoại
// - CSKH: chỉ xem hội thoại do chính mình phụ trách (id_cskh = req.user.id)
//         hoặc hội thoại mới chưa có ai tiếp nhận (id_cskh IS NULL)
// ─────────────────────────────────────────────────
router.get('/admin/conversations', verifyToken, requireSupportAccess, async (req, res) => {
  try {
    const adminView = isAdminUser(req.user)
    const convRes = adminView
      ? await query(`
          SELECT id, conversation_key, id_nguoi_dung, ten_khach, email_khach,
                 tin_nhan_cuoi, nguoi_gui_cuoi, chua_doc_admin, chua_doc_khach,
                 id_cskh, ten_cskh, ngay_tao, ngay_cap_nhat
          FROM CuocTroChuyenCSKH
          ORDER BY chua_doc_admin DESC, ngay_cap_nhat DESC, id DESC
        `)
      : await query(
          `SELECT id, conversation_key, id_nguoi_dung, ten_khach, email_khach,
                  tin_nhan_cuoi, nguoi_gui_cuoi, chua_doc_admin, chua_doc_khach,
                  id_cskh, ten_cskh, ngay_tao, ngay_cap_nhat
           FROM CuocTroChuyenCSKH
           WHERE id_cskh = @uid OR id_cskh IS NULL
           ORDER BY chua_doc_admin DESC, ngay_cap_nhat DESC, id DESC`,
          { uid: req.user.id }
        )

    const conversations = convRes.recordset || []
    const totalUnread = conversations.reduce((sum, c) => sum + Number(c.chua_doc_admin || 0), 0)
    res.json({ success: true, conversations, totalUnread })
  } catch (err) {
    console.error('[SupportChat/Admin/Conversations] Error:', err.message)
    res.status(500).json({ success: false, message: 'Lỗi tải danh sách hội thoại!' })
  }
})

// ─────────────────────────────────────────────────
// [STAFF] GET /api/support-chat/admin/conversations/:id/messages
// - Admin xem tất cả
// - CSKH: nếu hội thoại chưa ai nhận -> tự động nhận quyền phụ trách cho CSKH này (id_cskh = req.user.id)
//         nếu đã thuộc nhân viên khác (kể cả cùng role CSKH hay Admin) -> 403 Forbidden
// ─────────────────────────────────────────────────
router.get('/admin/conversations/:id/messages', verifyToken, requireSupportAccess, async (req, res) => {
  const cid = parseInt(req.params.id, 10)
  if (!Number.isInteger(cid) || cid <= 0) {
    return res.status(400).json({ success: false, message: 'ID hội thoại không hợp lệ!' })
  }

  try {
    let convRes = await query(`SELECT * FROM CuocTroChuyenCSKH WHERE id = @cid`, { cid })
    if (!convRes.recordset.length) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy cuộc trò chuyện!' })
    }

    let conv = convRes.recordset[0]
    const adminView = isAdminUser(req.user)

    if (!adminView) {
      if (!conv.id_cskh) {
        const staffName = req.user.ho_ten || 'CSKH Aether'
        await query(
          `UPDATE CuocTroChuyenCSKH
           SET id_cskh = @uid, ten_cskh = @uname
           WHERE id = @cid AND id_cskh IS NULL`,
          { cid, uid: req.user.id, uname: staffName }
        )
        convRes = await query(`SELECT * FROM CuocTroChuyenCSKH WHERE id = @cid`, { cid })
        conv = convRes.recordset[0]
        if (Number(conv.id_cskh) === Number(req.user.id)) {
          emitConversationClaimed({ conversation: conv, claimedBy: req.user.id })
        }
      }

      if (conv.id_cskh && Number(conv.id_cskh) !== Number(req.user.id)) {
        return res.status(403).json({
          success: false,
          message: 'Cuộc trò chuyện này đang do nhân viên khác phụ trách. Bạn không có quyền xem!',
        })
      }
    }

    const msgRes = await query(
      `SELECT id, id_cuoc_tro_chuyen, nguoi_gui, id_nguoi_gui, ten_nguoi_gui, noi_dung, hinh_anh, da_doc, ngay_tao
       FROM TinNhanCSKH
       WHERE id_cuoc_tro_chuyen = @cid
       ORDER BY id ASC`,
      { cid }
    )

    if (Number(conv.chua_doc_admin) > 0) {
      await query(
        `UPDATE TinNhanCSKH SET da_doc = 1 WHERE id_cuoc_tro_chuyen = @cid AND nguoi_gui = 'customer' AND da_doc = 0`,
        { cid }
      )
      await query(`UPDATE CuocTroChuyenCSKH SET chua_doc_admin = 0 WHERE id = @cid`, { cid })
      conv.chua_doc_admin = 0
      emitMessagesRead({ conversation: conv, readerRole: 'staff' })
    }

    res.json({
      success: true,
      conversation: conv,
      messages: msgRes.recordset || [],
    })
  } catch (err) {
    console.error('[SupportChat/Admin/Messages] Error:', err.message)
    res.status(500).json({ success: false, message: 'Lỗi tải tin nhắn!' })
  }
})

// ─────────────────────────────────────────────────
// [STAFF] POST /api/support-chat/admin/conversations/:id/send
// - Chỉ người đang phụ trách (hoặc Admin) mới được trả lời;
//   nếu chưa ai nhận (id_cskh IS NULL) -> khóa quyền phụ trách cho người trả lời.
// ─────────────────────────────────────────────────
router.post('/admin/conversations/:id/send', verifyToken, requireSupportAccess, handleOptionalImageUpload, async (req, res) => {
  const cid = parseInt(req.params.id, 10)
  if (!Number.isInteger(cid) || cid <= 0) {
    return res.status(400).json({ success: false, message: 'ID hội thoại không hợp lệ!' })
  }

  const rawText = typeof req.body?.noi_dung === 'string' ? req.body.noi_dung : ''
  const noiDung = rawText.trim()
  const imageUrl = req.file ? `/uploads/support-chat/${req.file.filename}` : null

  if (!noiDung && !imageUrl) {
    return res.status(400).json({ success: false, message: 'Vui lòng nhập nội dung hoặc chọn hình ảnh!' })
  }

  if (noiDung.length > MAX_MSG_LENGTH) {
    return res.status(400).json({
      success: false,
      message: `Tin nhắn quá dài (tối đa ${MAX_MSG_LENGTH} ký tự).`,
    })
  }

  const lastPreview = noiDung || '[Hình ảnh]'

  try {
    let convRes = await query(`SELECT * FROM CuocTroChuyenCSKH WHERE id = @cid`, { cid })
    if (!convRes.recordset.length) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy cuộc trò chuyện!' })
    }

    let conv = convRes.recordset[0]
    const adminView = isAdminUser(req.user)
    const defaultTitle = req.user.vai_tro === CSKH_ROLE ? 'CSKH Aether' : 'Admin Aether'
    const staffName = req.user.ho_ten || defaultTitle

    let justClaimed = false
    if (!conv.id_cskh) {
      await query(
        `UPDATE CuocTroChuyenCSKH
         SET id_cskh = @uid, ten_cskh = @uname
         WHERE id = @cid AND id_cskh IS NULL`,
        { cid, uid: req.user.id, uname: staffName }
      )
      convRes = await query(`SELECT * FROM CuocTroChuyenCSKH WHERE id = @cid`, { cid })
      conv = convRes.recordset[0]
      if (Number(conv.id_cskh) === Number(req.user.id)) {
        justClaimed = true
      }
    }

    if (!adminView && conv.id_cskh && Number(conv.id_cskh) !== Number(req.user.id)) {
      return res.status(403).json({
        success: false,
        message: 'Cuộc trò chuyện này đang do nhân viên khác phụ trách. Bạn không thể trả lời!',
      })
    }

    const insMsg = await query(
      `INSERT INTO TinNhanCSKH (id_cuoc_tro_chuyen, nguoi_gui, id_nguoi_gui, ten_nguoi_gui, noi_dung, hinh_anh, da_doc, ngay_tao)
       VALUES (@cid, 'admin', @uid, @senderName, @noiDung, @hinhAnh, 0, UTC_TIMESTAMP())`,
      {
        cid,
        uid: req.user.id,
        senderName: staffName,
        noiDung,
        hinhAnh: imageUrl,
      }
    )

    await query(
      `UPDATE TinNhanCSKH SET da_doc = 1 WHERE id_cuoc_tro_chuyen = @cid AND nguoi_gui = 'customer' AND da_doc = 0`,
      { cid }
    )
    await query(
      `UPDATE CuocTroChuyenCSKH
       SET tin_nhan_cuoi = @lastMsg,
           nguoi_gui_cuoi = 'admin',
           chua_doc_admin = 0,
           chua_doc_khach = chua_doc_khach + 1,
           ngay_cap_nhat = UTC_TIMESTAMP()
       WHERE id = @cid`,
      { cid, lastMsg: lastPreview }
    )

    const [updatedConvRes, msgAfter] = await Promise.all([
      query(`SELECT * FROM CuocTroChuyenCSKH WHERE id = @cid`, { cid }),
      query(`SELECT * FROM TinNhanCSKH WHERE id = @id`, { id: insMsg.insertId }),
    ])

    const updatedConv = updatedConvRes.recordset[0]
    const message = msgAfter.recordset[0]

    if (justClaimed) {
      emitConversationClaimed({ conversation: updatedConv, claimedBy: req.user.id })
    }
    emitStaffMessage({ conversation: updatedConv, message })

    res.status(201).json({
      success: true,
      conversation: updatedConv,
      message,
    })
  } catch (err) {
    console.error('[SupportChat/Admin/Send] Error:', err.message)
    res.status(500).json({ success: false, message: 'Lỗi gửi tin nhắn phản hồi!' })
  }
})

module.exports = router
