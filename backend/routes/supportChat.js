const express = require('express')
const router = express.Router()
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const multer = require('multer')
const { query } = require('../db')
const {
  verifyToken,
  requireSupportAccess,
  ADMIN_ROLES,
  CSKH_ROLE,
} = require('../middleware/authMiddleware')
const {
  emitCustomerMessage,
  emitStaffMessage,
  emitConversationClaimed,
  emitMessagesRead,
} = require('../socket/supportSocket')

const MAX_MSG_LENGTH = 2000
const DEFAULT_CONVERSATION_LIMIT = 30
const MAX_CONVERSATION_LIMIT = 100
const DEFAULT_MESSAGE_LIMIT = 50
const MAX_MESSAGE_LIMIT = 100

function parseLimit(raw, fallback, max) {
  const n = parseInt(raw, 10)
  if (!Number.isInteger(n) || n <= 0) return fallback
  return Math.min(n, max)
}

function parseOffset(raw) {
  const n = parseInt(raw, 10)
  if (!Number.isInteger(n) || n < 0) return 0
  return n
}

function parseBeforeId(raw) {
  const n = parseInt(raw, 10)
  return Number.isInteger(n) && n > 0 ? n : null
}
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

function buildCustomerIdentity(user) {
  return {
    userId: user.id,
    conversationKey: `user_${user.id}`,
    tenKhach: user.ho_ten || 'Khách hàng',
    emailKhach: user.email || null,
  }
}

// ─────────────────────────────────────────────────
// [CUSTOMER] GET /api/support-chat/my - Lấy hội thoại 1-1 & tin nhắn của khách (bắt buộc đăng nhập, phân trang)
// ─────────────────────────────────────────────────
router.get('/my', verifyToken, async (req, res) => {
  try {
    const identity = buildCustomerIdentity(req.user)
    const limit = parseLimit(req.query?.limit, DEFAULT_MESSAGE_LIMIT, MAX_MESSAGE_LIMIT)
    const beforeId = parseBeforeId(req.query?.beforeId)

    const convRes = await query(
      `SELECT * FROM CuocTroChuyenCSKH WHERE conversation_key = @key LIMIT 1`,
      { key: identity.conversationKey }
    )
    if (!convRes.recordset.length) {
      return res.json({ success: true, conversation: null, messages: [], hasMore: false })
    }

    const conv = convRes.recordset[0]
    const limitPlusOne = limit + 1
    const msgRes = beforeId
      ? await query(
          `SELECT id, id_cuoc_tro_chuyen, nguoi_gui, ten_nguoi_gui, noi_dung, hinh_anh, da_doc, ngay_tao
           FROM TinNhanCSKH
           WHERE id_cuoc_tro_chuyen = @cid AND id < @beforeId
           ORDER BY id DESC
           LIMIT ${limitPlusOne}`,
          { cid: conv.id, beforeId }
        )
      : await query(
          `SELECT id, id_cuoc_tro_chuyen, nguoi_gui, ten_nguoi_gui, noi_dung, hinh_anh, da_doc, ngay_tao
           FROM TinNhanCSKH
           WHERE id_cuoc_tro_chuyen = @cid
           ORDER BY id DESC
           LIMIT ${limitPlusOne}`,
          { cid: conv.id }
        )

    const rawDesc = msgRes.recordset || []
    const hasMore = rawDesc.length > limit
    const messages = (hasMore ? rawDesc.slice(0, limit) : rawDesc).reverse()

    if (!beforeId && Number(conv.chua_doc_khach) > 0) {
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
      messages,
      hasMore,
    })
  } catch (err) {
    console.error('[SupportChat/my] Error:', err.message)
    res.status(500).json({ success: false, message: 'Lỗi tải cuộc trò chuyện!' })
  }
})

// ─────────────────────────────────────────────────
// [CUSTOMER] POST /api/support-chat/my/send - Khách gửi tin nhắn tới CSKH / Admin (bắt buộc đăng nhập)
// ─────────────────────────────────────────────────
router.post('/my/send', verifyToken, handleOptionalImageUpload, async (req, res) => {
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
    const identity = buildCustomerIdentity(req.user)

    const existingRes = await query(
      `SELECT * FROM CuocTroChuyenCSKH WHERE conversation_key = @key LIMIT 1`,
      { key: identity.conversationKey }
    )

    const nowIso = new Date().toISOString()
    let convId
    let conversation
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
      convId = Number(insConv.insertId)
      conversation = {
        id: convId,
        conversation_key: identity.conversationKey,
        id_nguoi_dung: identity.userId,
        ten_khach: identity.tenKhach,
        email_khach: identity.emailKhach,
        tin_nhan_cuoi: lastPreview,
        nguoi_gui_cuoi: 'customer',
        chua_doc_admin: 1,
        chua_doc_khach: 0,
        id_cskh: null,
        ten_cskh: null,
        ngay_tao: nowIso,
        ngay_cap_nhat: nowIso,
      }
    } else {
      const existing = existingRes.recordset[0]
      convId = existing.id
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
      conversation = {
        ...existing,
        ten_khach: identity.tenKhach || existing.ten_khach,
        email_khach: identity.emailKhach || existing.email_khach,
        tin_nhan_cuoi: lastPreview,
        nguoi_gui_cuoi: 'customer',
        chua_doc_admin: Number(existing.chua_doc_admin || 0) + 1,
        ngay_cap_nhat: nowIso,
      }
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

    const message = {
      id: Number(insMsg.insertId),
      id_cuoc_tro_chuyen: convId,
      nguoi_gui: 'customer',
      id_nguoi_gui: identity.userId,
      ten_nguoi_gui: identity.tenKhach,
      noi_dung: noiDung,
      hinh_anh: imageUrl,
      da_doc: 0,
      ngay_tao: nowIso,
    }

    emitCustomerMessage({ conversation, message })

    res.status(201).json({
      success: true,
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
// - Phân trang mặc định 30 hội thoại (?limit=30&offset=0&q=...)
// - Admin / Admin Tổng: xem TẤT CẢ hội thoại
// - CSKH: chỉ xem hội thoại do chính mình phụ trách (id_cskh = req.user.id)
//         hoặc hội thoại mới chưa có ai tiếp nhận (id_cskh IS NULL)
// ─────────────────────────────────────────────────
router.get('/admin/conversations', verifyToken, requireSupportAccess, async (req, res) => {
  try {
    const adminView = isAdminUser(req.user)
    const limit = parseLimit(req.query?.limit, DEFAULT_CONVERSATION_LIMIT, MAX_CONVERSATION_LIMIT)
    const offset = parseOffset(req.query?.offset)
    const rawSearch = String(req.query?.q || '').trim().slice(0, 100)
    const limitPlusOne = limit + 1

    const conditions = []
    const params = {}

    if (!adminView) {
      conditions.push('(id_cskh = @uid OR id_cskh IS NULL)')
      params.uid = req.user.id
    }

    if (rawSearch) {
      conditions.push(
        '(ten_khach LIKE @q OR email_khach LIKE @q OR tin_nhan_cuoi LIKE @q OR ten_cskh LIKE @q)'
      )
      params.q = `%${rawSearch}%`
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
    const unreadWhere = adminView ? '' : 'WHERE id_cskh = @uid OR id_cskh IS NULL'
    const unreadParams = adminView ? {} : { uid: req.user.id }

    const [convRes, unreadRes] = await Promise.all([
      query(
        `SELECT id, conversation_key, id_nguoi_dung, ten_khach, email_khach,
                tin_nhan_cuoi, nguoi_gui_cuoi, chua_doc_admin, chua_doc_khach,
                id_cskh, ten_cskh, ngay_tao, ngay_cap_nhat
         FROM CuocTroChuyenCSKH
         ${whereClause}
         ORDER BY chua_doc_admin DESC, ngay_cap_nhat DESC, id DESC
         LIMIT ${limitPlusOne} OFFSET ${offset}`,
        params
      ),
      query(
        `SELECT COALESCE(SUM(chua_doc_admin), 0) AS totalUnread
         FROM CuocTroChuyenCSKH
         ${unreadWhere}`,
        unreadParams
      ),
    ])

    const rows = convRes.recordset || []
    const hasMore = rows.length > limit
    const conversations = hasMore ? rows.slice(0, limit) : rows
    const totalUnread = Number(unreadRes.recordset?.[0]?.totalUnread || 0)

    res.json({ success: true, conversations, hasMore, limit, offset, totalUnread })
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

    const limit = parseLimit(req.query?.limit, DEFAULT_MESSAGE_LIMIT, MAX_MESSAGE_LIMIT)
    const beforeId = parseBeforeId(req.query?.beforeId)
    const limitPlusOne = limit + 1

    const msgRes = beforeId
      ? await query(
          `SELECT id, id_cuoc_tro_chuyen, nguoi_gui, id_nguoi_gui, ten_nguoi_gui, noi_dung, hinh_anh, da_doc, ngay_tao
           FROM TinNhanCSKH
           WHERE id_cuoc_tro_chuyen = @cid AND id < @beforeId
           ORDER BY id DESC
           LIMIT ${limitPlusOne}`,
          { cid, beforeId }
        )
      : await query(
          `SELECT id, id_cuoc_tro_chuyen, nguoi_gui, id_nguoi_gui, ten_nguoi_gui, noi_dung, hinh_anh, da_doc, ngay_tao
           FROM TinNhanCSKH
           WHERE id_cuoc_tro_chuyen = @cid
           ORDER BY id DESC
           LIMIT ${limitPlusOne}`,
          { cid }
        )

    const rawDesc = msgRes.recordset || []
    const hasMore = rawDesc.length > limit
    const messages = (hasMore ? rawDesc.slice(0, limit) : rawDesc).reverse()

    if (!beforeId && Number(conv.chua_doc_admin) > 0) {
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
      messages,
      hasMore,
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

    const nowIso = new Date().toISOString()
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

    await Promise.all([
      query(
        `UPDATE TinNhanCSKH SET da_doc = 1 WHERE id_cuoc_tro_chuyen = @cid AND nguoi_gui = 'customer' AND da_doc = 0`,
        { cid }
      ),
      query(
        `UPDATE CuocTroChuyenCSKH
         SET tin_nhan_cuoi = @lastMsg,
             nguoi_gui_cuoi = 'admin',
             chua_doc_admin = 0,
             chua_doc_khach = chua_doc_khach + 1,
             ngay_cap_nhat = UTC_TIMESTAMP()
         WHERE id = @cid`,
        { cid, lastMsg: lastPreview }
      ),
    ])

    const updatedConv = {
      ...conv,
      tin_nhan_cuoi: lastPreview,
      nguoi_gui_cuoi: 'admin',
      chua_doc_admin: 0,
      chua_doc_khach: Number(conv.chua_doc_khach || 0) + 1,
      ngay_cap_nhat: nowIso,
    }
    const message = {
      id: Number(insMsg.insertId),
      id_cuoc_tro_chuyen: cid,
      nguoi_gui: 'admin',
      id_nguoi_gui: req.user.id,
      ten_nguoi_gui: staffName,
      noi_dung: noiDung,
      hinh_anh: imageUrl,
      da_doc: 0,
      ngay_tao: nowIso,
    }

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
