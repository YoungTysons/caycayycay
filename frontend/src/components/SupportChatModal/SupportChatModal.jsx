import { useState, useEffect, useRef, useCallback } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { AnimatePresence, motion as Motion } from 'framer-motion'
import { io } from 'socket.io-client'
import { API_ORIGIN } from '../../config'
import { useAuth } from '../../context/AuthContext'
import { compressChatImage } from '../../utils/compressImage'
import Icon from '../Icon/Icon'

const MAX_CHAT_IMAGE_BYTES = 5 * 1024 * 1024
const MESSAGES_PAGE_SIZE = 50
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
  const navigate = useNavigate()
  const location = useLocation()
  const { currentUser, token } = useAuth()
  const isAuthenticated = Boolean(currentUser && token)

  const [isOpen, setIsOpen] = useState(false)
  const [messages, setMessages] = useState([])
  const [hasMoreMessages, setHasMoreMessages] = useState(false)
  const [loadingOlderMsgs, setLoadingOlderMsgs] = useState(false)
  const [inputText, setInputText] = useState('')
  const [handoffNotice, setHandoffNotice] = useState(false)
  const [selectedImage, setSelectedImage] = useState(null)
  const [sending, setSending] = useState(false)
  const [socketConnected, setSocketConnected] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  const messagesEndRef = useRef(null)
  const prevMsgCountRef = useRef(0)
  const skipNextAutoScrollRef = useRef(false)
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
      return headers
    },
    [token]
  )

  const fetchConversation = useCallback(
    async ({ beforeId = null } = {}) => {
      if (!isAuthenticated) return
      if (beforeId) setLoadingOlderMsgs(true)
      try {
        const params = new URLSearchParams({ limit: String(MESSAGES_PAGE_SIZE) })
        if (beforeId) params.set('beforeId', String(beforeId))

        const res = await fetch(`${API_ORIGIN}/api/support-chat/my?${params.toString()}`, {
          headers: buildHeaders(false),
        })
        const data = await res.json()
        if (res.ok && data?.success) {
          const incoming = data.messages || []
          setHasMoreMessages(Boolean(data.hasMore))
          if (beforeId) {
            skipNextAutoScrollRef.current = true
            setMessages((prev) => {
              const seen = new Set(prev.map((m) => m.id))
              const older = incoming.filter((m) => !seen.has(m.id))
              return [...older, ...prev]
            })
          } else {
            setMessages(incoming)
          }
        }
      } catch {
        // Bỏ qua lỗi mạng tạm thời khi đồng bộ
      } finally {
        if (beforeId) setLoadingOlderMsgs(false)
      }
    },
    [isAuthenticated, buildHeaders]
  )

  useEffect(() => {
    if (!isAuthenticated) {
      setMessages([])
      setInputText('')
      setSocketConnected(false)
      clearSelectedImage()
    }
  }, [isAuthenticated, clearSelectedImage])

  useEffect(() => {
    const handleOpen = (e) => {
      setIsOpen(true)
      setErrorMsg('')
      const prefill = e?.detail?.handoffMessage
      if (typeof prefill === 'string' && prefill.trim()) {
        setInputText(prefill.trim())
        setHandoffNotice(true)
      }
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

  // Real-time Socket.IO connection while support modal is open (authenticated only)
  useEffect(() => {
    if (!isOpen || !isAuthenticated) return
    fetchConversation()

    const socket = io(API_ORIGIN, {
      auth: { token },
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
  }, [isOpen, isAuthenticated, token, fetchConversation])

  useEffect(() => {
    if (skipNextAutoScrollRef.current) {
      skipNextAutoScrollRef.current = false
      prevMsgCountRef.current = messages.length
      return
    }
    if (isOpen && messages.length !== prevMsgCountRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
    prevMsgCountRef.current = messages.length
  }, [isOpen, messages.length])

  const handleSend = async (e) => {
    e?.preventDefault()
    if (!isAuthenticated) return
    const trimmed = inputText.trim()
    const fileToSend = selectedImage?.file || null
    if ((!trimmed && !fileToSend) || sending) return

    const tempId = `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    const optimisticPreviewUrl = fileToSend ? URL.createObjectURL(fileToSend) : null
    const optimisticMsg = {
      id: tempId,
      nguoi_gui: 'customer',
      ten_nguoi_gui: currentUser?.ho_ten || 'Bạn',
      noi_dung: trimmed,
      hinh_anh: optimisticPreviewUrl,
      ngay_tao: new Date().toISOString(),
      _optimistic: true,
    }

    setMessages((prev) => [...prev, optimisticMsg])
    setInputText('')
    setHandoffNotice(false)
    clearSelectedImage()
    setSending(true)
    setErrorMsg('')

    try {
      let res
      if (fileToSend) {
        const compressedFile = await compressChatImage(fileToSend)
        const formData = new FormData()
        formData.append('image', compressedFile)
        if (trimmed) formData.append('noi_dung', trimmed)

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
          }),
        })
      }
      const data = await res.json()
      if (!res.ok || !data?.success) {
        setMessages((prev) => prev.filter((m) => m.id !== tempId))
        if (trimmed) setInputText(trimmed)
        setErrorMsg(data?.message || 'Không thể gửi tin nhắn, vui lòng thử lại.')
        return
      }

      if (data.message) {
        const realMsg = data.message
        setMessages((prev) => {
          const withoutTemp = prev.filter((m) => m.id !== tempId)
          return withoutTemp.some((m) => m.id === realMsg.id)
            ? withoutTemp
            : [...withoutTemp, realMsg]
        })
      }
    } catch {
      setMessages((prev) => prev.filter((m) => m.id !== tempId))
      if (trimmed) setInputText(trimmed)
      setErrorMsg('Lỗi kết nối máy chủ CSKH.')
    } finally {
      if (optimisticPreviewUrl) URL.revokeObjectURL(optimisticPreviewUrl)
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
                        !isAuthenticated
                          ? 'bg-white/50'
                          : socketConnected
                            ? 'bg-[#4ADE80]'
                            : 'bg-[#FBBF24]'
                      }`}
                    />
                    <span>
                      {!isAuthenticated
                        ? 'Yêu cầu đăng nhập để kết nối'
                        : socketConnected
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

            {!isAuthenticated ? (
              <>
                <div className="flex-1 p-6 flex flex-col items-center justify-center text-center bg-[#FAF9F6] gap-4">
                  <div className="w-16 h-16 rounded-2xl bg-[#EBF3EC] text-[#1B4332] flex items-center justify-center">
                    <Icon name="lock" className="text-[32px]" />
                  </div>
                  <div className="space-y-1.5 max-w-xs">
                    <h4 className="text-base font-bold text-[#1F2937] m-0">
                      Đăng nhập để chat với CSKH
                    </h4>
                    <p className="text-xs text-[#4B5563] leading-relaxed m-0">
                      Vui lòng đăng nhập tài khoản để trò chuyện trực tiếp với nhân viên CSKH và lưu lại lịch sử hỗ trợ theo tài khoản của bạn.
                    </p>
                  </div>
                  <div className="flex flex-col w-full max-w-[240px] gap-2 mt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setIsOpen(false)
                        navigate('/login', { state: { from: `${location.pathname}${location.search}` } })
                      }}
                      className="w-full h-10 px-4 rounded-full bg-[#1B4332] hover:bg-[#116C4A] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <Icon name="login" className="text-[18px]" />
                      <span>Đăng nhập ngay</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsOpen(false)
                        navigate('/register')
                      }}
                      className="w-full h-10 px-4 rounded-full border border-[#DDE4DE] bg-white hover:border-[#1B4332] text-[#1F2937] text-sm font-medium inline-flex items-center justify-center transition-colors cursor-pointer"
                    >
                      Tạo tài khoản mới
                    </button>
                  </div>
                </div>

                <div className="p-3.5 bg-white border-t border-[#DDE4DE] flex items-center gap-2 opacity-60 select-none">
                  <input
                    type="text"
                    disabled
                    aria-label="Đăng nhập để gửi tin nhắn"
                    placeholder="Vui lòng đăng nhập để chat với CSKH..."
                    className="flex-1 rounded-xl border border-[#DDE4DE] bg-[#FAF9F6] px-3.5 py-2.5 text-sm text-[#4B5563] cursor-not-allowed"
                  />
                  <button
                    type="button"
                    disabled
                    aria-label="Đã khóa"
                    className="h-10 w-10 rounded-xl bg-[#DDE4DE] text-[#4B5563] flex items-center justify-center shrink-0 cursor-not-allowed"
                  >
                    <Icon name="lock" className="text-[18px]" />
                  </button>
                </div>
              </>
            ) : (
              <>
            {/* Danh sách tin nhắn */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#FAF9F6]">
              {hasMoreMessages && messages.length > 0 && (
                <div className="text-center pb-1">
                  <button
                    type="button"
                    disabled={loadingOlderMsgs}
                    onClick={() => fetchConversation({ beforeId: messages[0].id })}
                    className="px-3.5 py-1.5 rounded-full border border-[#DDE4DE] bg-white hover:bg-[#EBF3EC] text-[#1B4332] text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {loadingOlderMsgs ? 'Đang tải...' : 'Tải tin nhắn cũ hơn'}
                  </button>
                </div>
              )}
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
                        {msg._optimistic ? 'Đang gửi...' : formatTime(msg.ngay_tao)}
                      </span>
                      <div
                        className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                          isCustomer
                            ? 'bg-[#1B4332] text-white rounded-br-sm'
                            : 'bg-white text-[#1F2937] border border-[#DDE4DE] rounded-bl-sm'
                        } ${msg._optimistic ? 'opacity-75' : ''}`}
                      >
                        {msg.hinh_anh && (
                          <a
                            href={msg._optimistic ? msg.hinh_anh : resolveChatImageUrl(msg.hinh_anh)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block"
                          >
                            <img
                              src={msg._optimistic ? msg.hinh_anh : resolveChatImageUrl(msg.hinh_anh)}
                              alt="Hình ảnh đính kèm"
                              loading="lazy"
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

            {handoffNotice && (
              <div className="px-4 py-2 bg-[#EBF3EC] text-[#1B4332] text-xs border-t border-[#DDE4DE] flex items-center justify-between gap-2">
                <span>Đã điền sẵn tóm tắt từ Aether AI — bấm Gửi để chuyển tới CSKH/Admin.</span>
                <button
                  type="button"
                  onClick={() => setHandoffNotice(false)}
                  className="text-[#1B4332] hover:opacity-70 font-semibold cursor-pointer shrink-0"
                  aria-label="Ẩn thông báo"
                >
                  ×
                </button>
              </div>
            )}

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
              </>
            )}
          </Motion.div>
        </div>
      )}
    </AnimatePresence>
  )
}
