const { Server } = require('socket.io')
const jwt = require('jsonwebtoken')
const { query } = require('../db')
const { getJwtSecret } = require('../utils/security')
const { ADMIN_ROLES, CSKH_ROLE } = require('../middleware/authMiddleware')

const GUEST_KEY_REGEX = /^[a-zA-Z0-9_-]{16,64}$/
let ioInstance = null

function initSupportSocket(httpServer, allowedOrigins = []) {
  ioInstance = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (
          !origin ||
          allowedOrigins.includes(origin) ||
          /^https:\/\/duancaycanh-[a-z0-9-]+\.vercel\.app$/.test(origin)
        ) {
          callback(null, true)
        } else {
          callback(new Error('Not allowed by CORS'))
        }
      },
      credentials: true,
    },
  })

  ioInstance.use(async (socket, next) => {
    try {
      const token = String(socket.handshake.auth?.token || '').trim()
      const guestKey = String(socket.handshake.auth?.guestKey || '').trim()

      if (token) {
        try {
          const decoded = jwt.verify(token, getJwtSecret())
          const userRes = await query(
            `SELECT id, email, ho_ten, vai_tro, dang_hoat_dong FROM NguoiDung WHERE id = @id`,
            { id: decoded.id }
          )
          const dbUser = userRes.recordset[0]
          if (dbUser && dbUser.dang_hoat_dong) {
            socket.data.user = {
              id: dbUser.id,
              email: dbUser.email,
              ho_ten: dbUser.ho_ten,
              vai_tro: dbUser.vai_tro,
            }
            return next()
          }
        } catch {
          // Token không hợp lệ/hết hạn -> kiểm tra guestKey fallback
        }
      }

      if (GUEST_KEY_REGEX.test(guestKey)) {
        socket.data.guestKey = guestKey
      }
      return next()
    } catch {
      return next()
    }
  })

  ioInstance.on('connection', (socket) => {
    const user = socket.data.user
    if (user) {
      if (ADMIN_ROLES.includes(user.vai_tro)) {
        socket.join('role:admin')
        socket.join(`staff:${user.id}`)
      } else if (user.vai_tro === CSKH_ROLE) {
        socket.join('role:cskh')
        socket.join(`staff:${user.id}`)
      }
      socket.join(`conv:user_${user.id}`)
    } else if (socket.data.guestKey) {
      socket.join(`conv:guest_${socket.data.guestKey}`)
    }

    socket.on('support:auth_guest', (payload) => {
      const rawKey = String(payload?.guestKey || '').trim()
      if (!socket.data.user && GUEST_KEY_REGEX.test(rawKey)) {
        socket.data.guestKey = rawKey
        socket.join(`conv:guest_${rawKey}`)
      }
    })
  })

  return ioInstance
}

function getSupportIo() {
  return ioInstance
}

function emitCustomerMessage({ conversation, message }) {
  if (!ioInstance || !conversation) return

  const payload = { conversation, message }
  ioInstance.to(`conv:${conversation.conversation_key}`).emit('support:new_message', payload)

  // Admin luôn xem được tất cả
  ioInstance.to('role:admin').emit('support:new_message', payload)
  ioInstance.to('role:admin').emit('support:conversation_updated', { conversation })

  if (conversation.id_cskh) {
    // Chỉ đúng nhân viên phụ trách nhận được tin nhắn mới (role:cskh khác không thấy)
    ioInstance.to(`staff:${conversation.id_cskh}`).emit('support:new_message', payload)
    ioInstance.to(`staff:${conversation.id_cskh}`).emit('support:conversation_updated', { conversation })
  } else {
    // Hội thoại chưa ai nhận: đẩy vào hàng chờ cho CSKH (trừ các socket cũng là admin đã nhận rồi)
    ioInstance.to('role:cskh').emit('support:new_message', payload)
    ioInstance.to('role:cskh').emit('support:conversation_updated', { conversation })
  }
}

function emitStaffMessage({ conversation, message }) {
  if (!ioInstance || !conversation) return

  const payload = { conversation, message }
  ioInstance.to(`conv:${conversation.conversation_key}`).emit('support:new_message', payload)
  ioInstance.to('role:admin').emit('support:new_message', payload)
  ioInstance.to('role:admin').emit('support:conversation_updated', { conversation })

  if (conversation.id_cskh) {
    ioInstance.to(`staff:${conversation.id_cskh}`).emit('support:new_message', payload)
    ioInstance.to(`staff:${conversation.id_cskh}`).emit('support:conversation_updated', { conversation })
  }
}

function emitConversationClaimed({ conversation, claimedBy }) {
  if (!ioInstance || !conversation) return

  // Báo các CSKH khác ẩn cuộc trò chuyện này khỏi hàng chờ ngay lập tức
  ioInstance
    .to('role:cskh')
    .except(`staff:${claimedBy}`)
    .emit('support:conversation_removed', { conversationId: conversation.id })

  ioInstance.to(`staff:${claimedBy}`).emit('support:conversation_updated', { conversation })
  ioInstance.to('role:admin').emit('support:conversation_updated', { conversation })
}

function emitMessagesRead({ conversation, readerRole }) {
  if (!ioInstance || !conversation) return

  const payload = { conversationId: conversation.id, readerRole }
  ioInstance.to(`conv:${conversation.conversation_key}`).emit('support:messages_read', payload)
  ioInstance.to('role:admin').emit('support:messages_read', payload)
  if (conversation.id_cskh) {
    ioInstance.to(`staff:${conversation.id_cskh}`).emit('support:messages_read', payload)
  }
}

module.exports = {
  initSupportSocket,
  getSupportIo,
  emitCustomerMessage,
  emitStaffMessage,
  emitConversationClaimed,
  emitMessagesRead,
}
