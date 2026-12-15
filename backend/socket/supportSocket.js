const { Server } = require('socket.io')
const jwt = require('jsonwebtoken')
const { getJwtSecret } = require('../utils/security')
const { ADMIN_ROLES, CSKH_ROLE, getCachedActiveUser } = require('../middleware/authMiddleware')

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
      if (!token) {
        return next(new Error('Unauthorized'))
      }

      const decoded = jwt.verify(token, getJwtSecret())
      const activeUser = await getCachedActiveUser(decoded.id)
      if (!activeUser) {
        return next(new Error('Unauthorized'))
      }

      socket.data.user = activeUser
      return next()
    } catch {
      return next(new Error('Unauthorized'))
    }
  })

  ioInstance.on('connection', (socket) => {
    const user = socket.data.user
    if (!user) {
      socket.disconnect(true)
      return
    }
    if (ADMIN_ROLES.includes(user.vai_tro)) {
      socket.join('role:admin')
      socket.join(`staff:${user.id}`)
    } else if (user.vai_tro === CSKH_ROLE) {
      socket.join('role:cskh')
      socket.join(`staff:${user.id}`)
    }
    socket.join(`conv:user_${user.id}`)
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

  // Admin luôn xem được tất cả (1 event mang đủ { conversation, message } để giảm 50% tải socket)
  ioInstance.to('role:admin').emit('support:new_message', payload)

  if (conversation.id_cskh) {
    // Chỉ đúng nhân viên phụ trách nhận được tin nhắn mới (role:cskh khác không thấy)
    ioInstance.to(`staff:${conversation.id_cskh}`).emit('support:new_message', payload)
  } else {
    // Hội thoại chưa ai nhận: đẩy vào hàng chờ cho CSKH
    ioInstance.to('role:cskh').emit('support:new_message', payload)
  }
}

function emitStaffMessage({ conversation, message }) {
  if (!ioInstance || !conversation) return

  const payload = { conversation, message }
  ioInstance.to(`conv:${conversation.conversation_key}`).emit('support:new_message', payload)
  ioInstance.to('role:admin').emit('support:new_message', payload)

  if (conversation.id_cskh) {
    ioInstance.to(`staff:${conversation.id_cskh}`).emit('support:new_message', payload)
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
