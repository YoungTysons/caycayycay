import { useState, useEffect, useRef, useCallback } from 'react'
import { AnimatePresence, motion as Motion } from 'framer-motion'
import { io } from 'socket.io-client'
import { API_ORIGIN } from '../../config'
import { useAuth } from '../../context/AuthContext'
import Icon from '../Icon/Icon'

const GUEST_KEY_STORAGE = 'aether_support_guest_key'
const MAX_CHAT_IMAGE_BYTES = 5 * 1024 * 1024
const ALLOWED_CHAT_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
])

function resolveChatImageUrl(rawUrl) {
  if (!rawUrl) return ''
  if (/^https?:\/\//i.test(rawUrl)) return rawUrl
  return `${API_ORIGIN}${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`
}

function parseUtcDate(value) {
  if (!value) return null
  if (value instanceof Date) return value
  const str = String(value).trim()
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(str)) {
    return new Date(`${str.replace(' ', 'T')}Z`)
  }
  const d = new Date(str)
  return Number.isNaN(d.getTime()) ? null : d
}

function formatTime(value) {
  const d = parseUtcDate(value)
  if (!d) return ''
  return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
}

export default function SupportChatModal() {
  const { currentUser, token } = useAuth()
  const isAuthenticated = Boolean(currentUser && token)

  const [isOpen, setIsOpen] = useState(false)
  const [messages, setMessages] = useState([])
  const [guestKey, setGuestKey] = useState(() => {
    try {
      return localStorage.getItem(GUEST_KEY_STORAGE) || ''
    } catch {
      return ''
    }
  })
  const [guestName, setGuestName] = useState('')
  const [guestEmail, setGuestEmail] = useState('')
  const [inputText, setInputText] = useState('')
  const [selectedImage, setSelectedImage] = useState(null)
  const [sending, setSending] = useState(false)
  const [socketConnected, setSocketConnected] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  const messagesEndRef = useRef(null)
  const prevMsgCountRef = useRef(0)
  const socketRef = useRef(null)
  const fileInputRef = useRef(null)

  const clearSelectedImage = useCallback(() => {
    setSelectedImage((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl)
      return null
    })
    if (fileInputRef.current) fileInputRef.current.value = ''
  }, [])

  const attachImageFile = useCallback((file) => {
    if (!file) return
    if (!ALLOWED_CHAT_IMAGE_TYPES.has(file.type)) {
      setErrorMsg('Chỉ hỗ trợ ảnh JPG, PNG, WEBP hoặc GIF!')
      return
    }
    if (file.size > MAX_CHAT_IMAGE_BYTES) {
      setErrorMsg('Kích thước ảnh tối đa là 5MB!')
      return
    }
    setErrorMsg('')
    const previewUrl = URL.createObjectURL(file)
    setSelectedImage((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl)
      return { file, previewUrl }
    })
  }, [])

  useEffect(() => {
    return () => {
      if (selectedImage?.previewUrl) URL.revokeObjectURL(selectedImage.previewUrl)
    }
  }, [selectedImage])

  const buildHeaders = useCallback(
    (includeJson = false) => {
      const headers = {}
      if (includeJson) headers['Content-Type'] = 'application/json'
      if (token) headers['Authorization'] = `Bearer ${token}`
      if (guestKey) headers['x-guest-chat-key'] = guestKey
      return headers
    },
    [token, guestKey]
  )

  const fetchConversation = useCallback(async () => {
    if (!token && !guestKey) return
    try {
      const res = await fetch(`${API_ORIGIN}/api/support-chat/my`, {
        headers: buildHeaders(false),
      })
      const data = await res.json()
      if (res.ok && data?.success) {
        setMessages(data.messages || [])
      }
    } catch {
      // Bỏ qua lỗi mạng tạm thời khi đồng bộ
    }
  }, [token, guestKey, buildHeaders])

  useEffect(() => {
    const handleOpen = () => {
      setIsOpen(true)
      setErrorMsg('')
    }
    window.addEventListener('open-support-chat', handleOpen)
    return () => window.removeEventListener('open-support-chat', handleOpen)
  }, [])

  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setIsOpen(false)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen])

  // Real-time Socket.IO connection while support modal is open
  useEffect(() => {
    if (!isOpen) return
    fetchConversation()

    const socket = io(API_ORIGIN, {
      auth: { token: token || undefined, guestKey: guestKey || undefined },
      transports: ['websocket', 'polling'],
    })
    socketRef.current = socket

    socket.on('connect', () => {
      setSocketConnected(true)
      fetchConversation()
    })

    socket.on('disconnect', () => {
      setSocketConnected(false)
    })

    socket.on('support:new_message', ({ message }) => {
      if (!message) return
      setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]))
      if (message.nguoi_gui === 'admin') {
        fetchConversation()
      }
    })

    const fallbackTimer = setInterval(() => {
      if (!socket.connected) {
        fetchConversation()
      }
    }, 20000)

    return () => {
      clearInterval(fallbackTimer)
      socket.disconnect()
      socketRef.current = null
    }
  }, [isOpen, token, guestKey, fetchConversation])

  useEffect(() => {
    if (isOpen && messages.length !== prevMsgCountRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
    prevMsgCountRef.current = messages.length
  }, [isOpen, messages.length])

  const handleSend = async (e) => {
    e?.preventDefault()
    const trimmed = inputText.trim()
    if ((!trimmed && !selectedImage?.file) || sending) return

    setSending(true)
    setErrorMsg('')
    try {
      let res
      if (selectedImage?.file) {
        const formData = new FormData()
        formData.append('image', selectedImage.file)
        if (trimmed) formData.append('noi_dung', trimmed)
        if (guestKey) formData.append('guestKey', guestKey)
        const tenKhach = isAuthenticated ? currentUser?.ho_ten : guestName.trim()
        const emailKhach = isAuthenticated ? currentUser?.email : guestEmail.trim()
        if (tenKhach) formData.append('ten_khach', tenKhach)
        if (emailKhach) formData.append('email_khach', emailKhach)

        res = await fetch(`${API_ORIGIN}/api/support-chat/my/send`, {
          method: 'POST',
          headers: buildHeaders(false),
          body: formData,
        })
      } else {
        res = await fetch(`${API_ORIGIN}/api/support-chat/my/send`, {
          method: 'POST',
          headers: buildHeaders(true),
          body: JSON.stringify({
            noi_dung: trimmed,
            guestKey: guestKey || undefined,
            ten_khach: isAuthenticated ? currentUser?.ho_ten : guestName.trim() || undefined,
            email_khach: isAuthenticated ? currentUser?.email : guestEmail.trim() || undefined,
          }),
        })
      }
      const data = await res.json()
      if (!res.ok || !data?.success) {
        setErrorMsg(data?.message || 'Không thể gửi tin nhắn, vui lòng thử lại.')
        return
      }

      if (data.guestKey && data.guestKey !== guestKey) {
        setGuestKey(data.guestKey)
        socketRef.current?.emit('support:auth_guest', { guestKey: data.guestKey })
        try {
          localStorage.setItem(GUEST_KEY_STORAGE, data.guestKey)
        } catch {
          // Ignore storage quota errors
        }
      }

      setInputText('')
      clearSelectedImage()
      if (data.message) {
        setMessages((prev) =>
          prev.some((m) => m.id === data.message.id) ? prev : [...prev, data.message]
        )
      }
    } catch {
      setErrorMsg('Lỗi kết nối máy chủ CSKH.')
    } finally {
      setSending(false)
    }
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-[2px]"
          onClick={() => setIsOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Chat trực tiếp với chăm sóc khách hàng"
        >
          <Motion.div
            initial={{ opacity: 0, y: 20, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.97 }}
            transition={{ duration: 0.2 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg h-[min(640px,88vh)] rounded-2xl overflow-hidden bg-[#FAF9F6] border border-[#DDE4DE] shadow-2xl flex flex-col"
          >
            {/* Header */}
            <div className="px-5 py-4 bg-[#1B4332] text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                  <Icon name="support_agent" className="text-[22px] text-[#C1ECD4]" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-bold m-0 truncate">
                    Chat với chúng tôi · CSKH Aether
                  </h3>
                  <p className="text-xs text-[#C1ECD4] m-0 mt-0.5 flex items-center gap-1.5">
                    <span
                      className={`w-2 h-2 rounded-full inline-block ${
                        socketConnected ? 'bg-[#4ADE80]' : 'bg-[#FBBF24]'
                      }`}
                    />
                    <span>
                      {socketConnected
                        ? 'Đồng bộ trực tiếp 1-1 qua Socket'
                        : 'Đang kết nối tới nhân viên CSKH...'}
                    </span>
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="w-8 h-8 rounded-lg hover:bg-white/15 flex items-center justify-center text-white transition-colors cursor-pointer"
                aria-label="Đóng cửa sổ chat"
              >
                <Icon name="close" className="text-[20px]" />
              </button>
            </div>

            {/* Thông tin khách vãng lai (nếu chưa đăng nhập & chưa có tin nhắn) */}
            {!isAuthenticated && messages.length === 0 && (
              <div className="px-4 py-3 bg-[#EBF3EC] border-b border-[#DDE4DE] grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  placeholder="Tên của bạn (không bắt buộc)"
                  className="px-3 py-1.5 rounded-lg border border-[#DDE4DE] bg-white text-xs text-[#1F2937] focus:outline-none focus:border-[#1B4332]"
                />
                <input
                  type="email"
                  value={guestEmail}
                  onChange={(e) => setGuestEmail(e.target.value)}
                  placeholder="Email liên hệ (không bắt buộc)"
                  className="px-3 py-1.5 rounded-lg border border-[#DDE4DE] bg-white text-xs text-[#1F2937] focus:outline-none focus:border-[#1B4332]"
                />
              </div>
            )}

            {/* Danh sách tin nhắn */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#FAF9F6]">
              {messages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center px-4">
                  <div className="w-14 h-14 rounded-2xl bg-[#EBF3EC] text-[#1B4332] flex items-center justify-center mb-3">
                    <Icon name="forum" className="text-[28px]" />
                  </div>
                  <p className="text-sm font-semibold text-[#1F2937] m-0">
                    Xin chào {isAuthenticated && currentUser?.ho_ten ? currentUser.ho_ten : 'bạn'}!
                  </p>
                  <p className="text-xs text-[#4B5563] mt-1 max-w-xs leading-relaxed">
                    Hãy gửi câu hỏi về cây cảnh, đơn hàng hoặc tư vấn chăm sóc — nhân viên CSKH sẽ phản hồi trực tiếp theo thời gian thực tại đây.
                  </p>
                </div>
              ) : (
                messages.map((msg) => {
                  const isCustomer = msg.nguoi_gui === 'customer'
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isCustomer ? 'items-end' : 'items-start'}`}
                    >
                      <span className="text-[11px] text-[#4B5563] mb-1 px-1">
                        {isCustomer ? 'Bạn' : msg.ten_nguoi_gui || 'CSKH Aether'} ·{' '}
                        {formatTime(msg.ngay_tao)}
                      </span>
                      <div
                        className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                          isCustomer
                            ? 'bg-[#1B4332] text-white rounded-br-sm'
                            : 'bg-white text-[#1F2937] border border-[#DDE4DE] rounded-bl-sm'
                        }`}
                      >
                        {msg.hinh_anh && (
                          <a
                            href={resolveChatImageUrl(msg.hinh_anh)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block"
                          >
                            <img
                              src={resolveChatImageUrl(msg.hinh_anh)}
                              alt="Hình ảnh đính kèm"
                              className={`max-w-[220px] max-h-[220px] rounded-xl object-cover border border-black/10 ${
                                msg.noi_dung ? 'mb-2' : ''
                              }`}
                            />
                          </a>
                        )}
                        {msg.noi_dung}
                      </div>
                    </div>
                  )
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {errorMsg && (
              <div className="px-4 py-2 bg-[#FDECEA] text-[#97472E] text-xs border-t border-[#F5C2C7]">
                {errorMsg}
              </div>
            )}

            {selectedImage?.previewUrl && (
              <div className="px-4 py-2.5 bg-[#FAF9F6] border-t border-[#DDE4DE] flex items-center gap-3">
                <div className="relative inline-block">
                  <img
                    src={selectedImage.previewUrl}
                    alt="Xem trước ảnh gửi"
                    className="w-16 h-16 rounded-xl object-cover border border-[#DDE4DE]"
                  />
                  <button
                    type="button"
                    onClick={clearSelectedImage}
                    aria-label="Xóa ảnh đã chọn"
                    className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[#1F2937] text-white text-xs flex items-center justify-center hover:bg-[#97472E] cursor-pointer"
                  >
                    ×
                  </button>
                </div>
                <span className="text-xs text-[#4B5563] truncate">
                  {selectedImage.file?.name || 'Ảnh đính kèm'}
                </span>
              </div>
            )}

            {/* Form gửi tin nhắn */}
            <form
              onSubmit={handleSend}
              className="p-3.5 bg-white border-t border-[#DDE4DE] flex items-end gap-2"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="hidden"
                onChange={(e) => attachImageFile(e.target.files?.[0])}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={sending}
                title="Gửi hình ảnh (tối đa 5MB)"
                aria-label="Chọn hình ảnh để gửi"
                className="h-10 w-10 rounded-xl border border-[#DDE4DE] bg-[#FAF9F6] hover:bg-[#EBF3EC] text-[#1B4332] flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-50"
              >
                <Icon name="image" className="text-[20px]" />
              </button>
              <textarea
                rows={2}
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onPaste={(e) => {
                  const items = Array.from(e.clipboardData?.items || [])
                  const imgItem = items.find((item) => item.type.startsWith('image/'))
                  if (imgItem) {
                    const file = imgItem.getAsFile()
                    if (file) {
                      e.preventDefault()
                      attachImageFile(file)
                    }
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    handleSend()
                  }
                }}
                placeholder="Nhập tin nhắn gửi đến CSKH..."
                className="flex-1 resize-none rounded-xl border border-[#DDE4DE] bg-[#FAF9F6] px-3.5 py-2 text-sm text-[#1F2937] placeholder:text-[#4B5563]/70 focus:outline-none focus:border-[#1B4332]"
              />
              <button
                type="submit"
                disabled={sending || (!inputText.trim() && !selectedImage?.file)}
                className="h-10 px-4 rounded-xl bg-[#1B4332] hover:bg-[#116C4A] disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
              >
                <Icon name="send" className="text-[18px]" />
                <span>{sending ? 'Gửi...' : 'Gửi'}</span>
              </button>
            </form>
          </Motion.div>
        </div>
      )}
    </AnimatePresence>
  )
}
