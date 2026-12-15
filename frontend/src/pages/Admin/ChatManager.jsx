import { useState, useEffect, useRef, useCallback } from 'react'
import axios from 'axios'
import { io } from 'socket.io-client'
import {
  FiSearch,
  FiSend,
  FiRefreshCw,
  FiMessageCircle,
  FiUser,
  FiMail,
  FiArrowLeft,
  FiWifi,
  FiImage,
  FiX,
} from 'react-icons/fi'
import { API_ORIGIN } from '../../config'
import { useAuth } from '../../context/AuthContext'

const QUICK_REPLIES = [
  'Xin chào! CSKH Aether có thể hỗ trợ gì cho bạn hôm nay ạ?',
  'Dạ bạn cho shop xin mã đơn hàng hoặc số điện thoại để kiểm tra ngay nhé.',
  'Cảm ơn bạn đã nhắn tin, shop đã ghi nhận và đang xử lý cho bạn ạ.',
]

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

function formatDateTime(value) {
  const d = parseUtcDate(value)
  if (!d) return ''
  const now = new Date()
  const sameDay =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear()
  if (sameDay) return formatTime(value)
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })
}

function sortConversations(list) {
  return [...list].sort((a, b) => {
    const unreadDiff = Number(b.chua_doc_admin || 0) - Number(a.chua_doc_admin || 0)
    if (unreadDiff !== 0) return unreadDiff
    const ta = parseUtcDate(a.ngay_cap_nhat)?.getTime() || 0
    const tb = parseUtcDate(b.ngay_cap_nhat)?.getTime() || 0
    if (tb !== ta) return tb - ta
    return Number(b.id) - Number(a.id)
  })
}

export default function ChatManager() {
  const { token, currentUser } = useAuth()
  const isCSKH = currentUser?.vai_tro === 'CSKH'

  const [conversations, setConversations] = useState([])
  const [selectedId, setSelectedId] = useState(null)
  const [activeConv, setActiveConv] = useState(null)
  const [messages, setMessages] = useState([])
  const [searchQuery, setSearchQuery] = useState('')
  const [replyText, setReplyText] = useState('')
  const [selectedImage, setSelectedImage] = useState(null)
  const [initialLoaded, setInitialLoaded] = useState(false)
  const [loadingMsgs, setLoadingMsgs] = useState(false)
  const [sending, setSending] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [socketConnected, setSocketConnected] = useState(false)
  const [mobileShowThread, setMobileShowThread] = useState(false)

  const messagesEndRef = useRef(null)
  const prevMsgCountRef = useRef(0)
  const selectedIdRef = useRef(selectedId)
  selectedIdRef.current = selectedId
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

  const totalUnread = conversations.reduce((sum, c) => sum + Number(c.chua_doc_admin || 0), 0)

  const fetchConversations = useCallback(async () => {
    if (!token) return
    try {
      const res = await axios.get(`${API_ORIGIN}/api/support-chat/admin/conversations`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (res.data?.success) {
        const list = sortConversations(res.data.conversations || [])
        setConversations(list)
        setSelectedId((prev) => {
          if (prev && list.some((c) => c.id === prev)) return prev
          return list.length > 0 ? list[0].id : null
        })
        setErrorMsg('')
      }
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Không thể tải danh sách hội thoại')
    } finally {
      setInitialLoaded(true)
    }
  }, [token])

  const fetchMessages = useCallback(
    async (convId, silent = false) => {
      if (!token || !convId) return
      if (!silent) setLoadingMsgs(true)
      try {
        const res = await axios.get(
          `${API_ORIGIN}/api/support-chat/admin/conversations/${convId}/messages`,
          { headers: { Authorization: `Bearer ${token}` } }
        )
        if (res.data?.success) {
          const updatedConv = res.data.conversation || null
          setActiveConv(updatedConv)
          setMessages(res.data.messages || [])
          if (updatedConv) {
            setConversations((prev) =>
              sortConversations(
                prev.map((c) => (c.id === convId ? { ...c, ...updatedConv, chua_doc_admin: 0 } : c))
              )
            )
          }
          setErrorMsg('')
        }
      } catch (err) {
        if (err.response?.status === 403) {
          setErrorMsg(err.response?.data?.message || 'Bạn không có quyền xem hội thoại này!')
          setConversations((prev) => prev.filter((c) => c.id !== convId))
          setSelectedId(null)
          setActiveConv(null)
          setMessages([])
        } else if (!silent) {
          setErrorMsg(err.response?.data?.message || 'Không thể tải tin nhắn')
        }
      } finally {
        if (!silent) setLoadingMsgs(false)
      }
    },
    [token]
  )

  useEffect(() => {
    fetchConversations()
  }, [fetchConversations])

  useEffect(() => {
    if (!selectedId) return
    fetchMessages(selectedId, false)
  }, [selectedId, fetchMessages])

  // Real-time Socket.IO synchronization
  useEffect(() => {
    if (!token) return
    const socket = io(API_ORIGIN, {
      auth: { token },
      transports: ['websocket', 'polling'],
    })

    socket.on('connect', () => {
      setSocketConnected(true)
      fetchConversations()
      if (selectedIdRef.current) {
        fetchMessages(selectedIdRef.current, true)
      }
    })

    socket.on('disconnect', () => {
      setSocketConnected(false)
    })

    socket.on('support:conversation_updated', ({ conversation }) => {
      if (!conversation) return
      setConversations((prev) => {
        const exists = prev.some((c) => c.id === conversation.id)
        const nextList = exists
          ? prev.map((c) => (c.id === conversation.id ? { ...c, ...conversation } : c))
          : [conversation, ...prev]
        return sortConversations(nextList)
      })
      if (selectedIdRef.current === conversation.id) {
        setActiveConv((prev) => (prev ? { ...prev, ...conversation } : conversation))
      }
    })

    socket.on('support:conversation_removed', ({ conversationId }) => {
      setConversations((prev) => prev.filter((c) => c.id !== conversationId))
      if (selectedIdRef.current === conversationId) {
        setSelectedId(null)
        setActiveConv(null)
        setMessages([])
        setErrorMsg('Cuộc trò chuyện này vừa được nhân viên khác tiếp nhận.')
      }
    })

    socket.on('support:new_message', ({ conversation, message }) => {
      if (!message) return
      const convId = message.id_cuoc_tro_chuyen
      if (selectedIdRef.current === convId) {
        setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]))
        if (message.nguoi_gui === 'customer') {
          fetchMessages(convId, true)
        }
      } else if (conversation) {
        setConversations((prev) => {
          const exists = prev.some((c) => c.id === conversation.id)
          const nextList = exists
            ? prev.map((c) => (c.id === conversation.id ? { ...c, ...conversation } : c))
            : [conversation, ...prev]
          return sortConversations(nextList)
        })
      }
    })

    socket.on('support:messages_read', ({ conversationId, readerRole }) => {
      if (selectedIdRef.current === conversationId && readerRole === 'customer') {
        setMessages((prev) =>
          prev.map((m) => (m.nguoi_gui === 'admin' ? { ...m, da_doc: 1 } : m))
        )
      }
    })

    // Soft fallback sync every 20s in case connection drops
    const fallbackTimer = setInterval(() => {
      if (!socket.connected) {
        fetchConversations()
        if (selectedIdRef.current) {
          fetchMessages(selectedIdRef.current, true)
        }
      }
    }, 20000)

    return () => {
      clearInterval(fallbackTimer)
      socket.disconnect()
    }
  }, [token, fetchConversations, fetchMessages])

  useEffect(() => {
    if (messages.length > prevMsgCountRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
    prevMsgCountRef.current = messages.length
  }, [messages.length])

  const handleSelectConversation = (conv) => {
    setSelectedId(conv.id)
    setMobileShowThread(true)
    prevMsgCountRef.current = 0
  }

  const handleSend = async (e) => {
    e?.preventDefault()
    const trimmed = replyText.trim()
    if ((!trimmed && !selectedImage?.file) || !selectedId || sending) return

    setSending(true)
    setErrorMsg('')
    try {
      let res
      if (selectedImage?.file) {
        const formData = new FormData()
        formData.append('image', selectedImage.file)
        if (trimmed) formData.append('noi_dung', trimmed)
        res = await axios.post(
          `${API_ORIGIN}/api/support-chat/admin/conversations/${selectedId}/send`,
          formData,
          { headers: { Authorization: `Bearer ${token}` } }
        )
      } else {
        res = await axios.post(
          `${API_ORIGIN}/api/support-chat/admin/conversations/${selectedId}/send`,
          { noi_dung: trimmed },
          { headers: { Authorization: `Bearer ${token}` } }
        )
      }
      if (res.data?.success && res.data.message) {
        setReplyText('')
        clearSelectedImage()
        setMessages((prev) =>
          prev.some((m) => m.id === res.data.message.id) ? prev : [...prev, res.data.message]
        )
        if (res.data.conversation) {
          setActiveConv(res.data.conversation)
          setConversations((prev) =>
            sortConversations(
              prev.map((c) => (c.id === selectedId ? { ...c, ...res.data.conversation } : c))
            )
          )
        }
      }
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Không thể gửi phản hồi')
    } finally {
      setSending(false)
    }
  }

  const filteredConversations = conversations.filter((c) => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return true
    return (
      (c.ten_khach || '').toLowerCase().includes(q) ||
      (c.email_khach || '').toLowerCase().includes(q) ||
      (c.tin_nhan_cuoi || '').toLowerCase().includes(q) ||
      (c.ten_cskh || '').toLowerCase().includes(q)
    )
  })

  const renderOwnerBadge = (conv) => {
    if (!conv?.id_cskh) {
      return (
        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E]">
          Chờ tiếp nhận
        </span>
      )
    }
    if (Number(conv.id_cskh) === Number(currentUser?.id)) {
      return (
        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#1B4332] text-white">
          Bạn phụ trách
        </span>
      )
    }
    return (
      <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#EBF3EC] text-[#1B4332]">
        NV: {conv.ten_cskh || `#${conv.id_cskh}`}
      </span>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Header theo bảng màu giao diện khách hàng */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#FFFFFF] border border-[#DDE4DE] rounded-2xl px-5 py-4 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#EBF3EC] text-[#1B4332] flex items-center justify-center shrink-0">
            <FiMessageCircle size={20} />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-lg font-bold text-[#1F2937] m-0">Chat 1-1 CSKH</h2>
              {totalUnread > 0 && (
                <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[#1B4332] text-white">
                  {totalUnread} chưa đọc
                </span>
              )}
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium ${
                  socketConnected
                    ? 'bg-[#EBF3EC] text-[#1B4332]'
                    : 'bg-[#FEF3C7] text-[#92400E]'
                }`}
              >
                <FiWifi size={12} />
                {socketConnected ? 'Đồng bộ Socket trực tuyến' : 'Đang kết nối Socket...'}
              </span>
            </div>
            <p className="text-xs text-[#4B5563] m-0 mt-0.5">
              {isCSKH
                ? 'Chế độ CSKH riêng tư · Chỉ hiển thị hội thoại chờ tiếp nhận và hội thoại của riêng bạn'
                : 'Chế độ Admin · Xem toàn bộ hội thoại 1-1 của hệ thống và nhân viên CSKH'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            fetchConversations()
            if (selectedId) fetchMessages(selectedId, false)
          }}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-[#DDE4DE] bg-[#FAF9F6] hover:bg-[#EBF3EC] text-[#1B4332] text-sm font-medium transition-colors cursor-pointer"
        >
          <FiRefreshCw size={15} />
          <span>Làm mới</span>
        </button>
      </div>

      {errorMsg && (
        <div className="px-4 py-3 rounded-xl bg-[#FDECEA] border border-[#F5C2C7] text-[#97472E] text-sm">
          {errorMsg}
        </div>
      )}

      {/* Main 1-1 Chat Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 bg-[#FFFFFF] border border-[#DDE4DE] rounded-2xl overflow-hidden shadow-xs min-h-[600px] lg:h-[calc(100vh-220px)]">
        {/* Danh sách hội thoại */}
        <aside
          className={`lg:col-span-4 border-r border-[#DDE4DE] bg-[#FAF9F6] flex flex-col min-h-0 ${
            mobileShowThread ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="p-3.5 border-b border-[#DDE4DE] bg-[#FFFFFF]">
            <div className="relative">
              <FiSearch
                size={15}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#4B5563]"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm khách hàng, email, nội dung..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#DDE4DE] bg-[#FAF9F6] text-sm text-[#1F2937] placeholder:text-[#4B5563]/70 focus:outline-none focus:border-[#1B4332]"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#DDE4DE]/60">
            {!initialLoaded ? (
              <div className="p-6 text-center text-sm text-[#4B5563]">
                Đang tải cuộc trò chuyện...
              </div>
            ) : filteredConversations.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#4B5563]">
                Chưa có cuộc trò chuyện nào thuộc quyền xử lý của bạn.
              </div>
            ) : (
              filteredConversations.map((conv) => {
                const isSelected = conv.id === selectedId
                const unread = Number(conv.chua_doc_admin || 0)
                const initial = (conv.ten_khach || 'K').trim().charAt(0).toUpperCase()
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => handleSelectConversation(conv)}
                    className={`w-full text-left px-4 py-3.5 flex items-start gap-3 transition-colors cursor-pointer border-l-4 ${
                      isSelected
                        ? 'bg-[#EBF3EC] border-l-[#1B4332]'
                        : 'bg-transparent border-l-transparent hover:bg-[#EBF3EC]/50'
                    }`}
                  >
                    <div
                      className={`w-10 h-10 rounded-full flex items-center justify-center font-semibold text-sm shrink-0 ${
                        isSelected
                          ? 'bg-[#1B4332] text-white'
                          : 'bg-[#C1ECD4] text-[#1B4332]'
                      }`}
                    >
                      {initial}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-[#1F2937] truncate">
                          {conv.ten_khach || 'Khách vãng lai'}
                        </span>
                        <span className="text-[11px] text-[#4B5563] shrink-0">
                          {formatDateTime(conv.ngay_cap_nhat)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-1">
                        <p className="text-xs text-[#4B5563] truncate m-0">
                          {conv.nguoi_gui_cuoi === 'admin' ? 'CSKH: ' : ''}
                          {conv.tin_nhan_cuoi || 'Bắt đầu trò chuyện'}
                        </p>
                        {unread > 0 && (
                          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#1B4332] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                            {unread}
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {renderOwnerBadge(conv)}
                        <span
                          className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${
                            conv.id_nguoi_dung
                              ? 'bg-[#C1ECD4]/70 text-[#1B4332]'
                              : 'bg-[#FFFFFF] border border-[#DDE4DE] text-[#4B5563]'
                          }`}
                        >
                          {conv.id_nguoi_dung ? 'Thành viên' : 'Khách vãng lai'}
                        </span>
                      </div>
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </aside>

        {/* Khung tin nhắn 1-1 */}
        <section
          className={`lg:col-span-8 flex flex-col min-h-0 bg-[#FAF9F6] ${
            mobileShowThread ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {!selectedId ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <div className="w-16 h-16 rounded-2xl bg-[#EBF3EC] text-[#1B4332] flex items-center justify-center mb-3">
                <FiMessageCircle size={28} />
              </div>
              <h3 className="text-base font-semibold text-[#1F2937] m-0">
                Chọn một cuộc trò chuyện
              </h3>
              <p className="text-sm text-[#4B5563] mt-1 max-w-sm">
                Tin nhắn từ khách hàng ở mục &ldquo;Chat với chúng tôi&rdquo; sẽ cập nhật tức thì qua Socket tại đây.
              </p>
            </div>
          ) : (
            <>
              {/* Top Bar hội thoại */}
              <div className="px-5 py-3.5 bg-[#FFFFFF] border-b border-[#DDE4DE] flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => setMobileShowThread(false)}
                    className="lg:hidden p-2 rounded-lg border border-[#DDE4DE] text-[#1F2937] bg-[#FAF9F6]"
                    aria-label="Quay lại danh sách"
                  >
                    <FiArrowLeft size={16} />
                  </button>
                  <div className="w-10 h-10 rounded-full bg-[#1B4332] text-white flex items-center justify-center font-semibold text-sm shrink-0">
                    {(activeConv?.ten_khach || 'K').trim().charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-[#1F2937] m-0 truncate">
                        {activeConv?.ten_khach || 'Khách hàng'}
                      </h3>
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#EBF3EC] text-[#1B4332]">
                        {activeConv?.id_nguoi_dung ? `TK #${activeConv.id_nguoi_dung}` : 'Khách'}
                      </span>
                      {activeConv && renderOwnerBadge(activeConv)}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-[#4B5563] mt-0.5">
                      {activeConv?.email_khach ? (
                        <span className="inline-flex items-center gap-1 truncate">
                          <FiMail size={12} />
                          {activeConv.email_khach}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1">
                          <FiUser size={12} />
                          Phiên hỗ trợ 1-1
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <span className="text-xs text-[#4B5563] hidden sm:inline">
                  NV: <strong className="text-[#1B4332]">{currentUser?.ho_ten || 'CSKH'}</strong>
                </span>
              </div>

              {/* Danh sách tin nhắn */}
              <div className="flex-1 overflow-y-auto p-5 space-y-3">
                {loadingMsgs && messages.length === 0 ? (
                  <div className="text-center text-sm text-[#4B5563] py-8">
                    Đang tải lịch sử tin nhắn...
                  </div>
                ) : messages.length === 0 ? (
                  <div className="text-center text-sm text-[#4B5563] py-8">
                    Chưa có tin nhắn nào trong hội thoại này.
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isStaff = msg.nguoi_gui === 'admin'
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${isStaff ? 'items-end' : 'items-start'}`}
                      >
                        <span className="text-[11px] text-[#4B5563] mb-1 px-1">
                          {msg.ten_nguoi_gui || (isStaff ? 'CSKH Aether' : 'Khách hàng')} ·{' '}
                          {formatTime(msg.ngay_tao)}
                        </span>
                        <div
                          className={`max-w-[78%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words shadow-2xs ${
                            isStaff
                              ? 'bg-[#1B4332] text-white rounded-br-sm'
                              : 'bg-[#FFFFFF] text-[#1F2937] border border-[#DDE4DE] rounded-bl-sm'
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
                                className={`max-w-[240px] max-h-[240px] rounded-xl object-cover border border-black/10 ${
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

              {/* Gợi ý câu trả lời nhanh + Ô nhập */}
              <div className="bg-[#FFFFFF] border-t border-[#DDE4DE] p-3.5 space-y-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_REPLIES.map((qr) => (
                    <button
                      key={qr}
                      type="button"
                      onClick={() => setReplyText(qr)}
                      className="text-xs px-3 py-1.5 rounded-full bg-[#EBF3EC] hover:bg-[#C1ECD4] text-[#1B4332] transition-colors cursor-pointer truncate max-w-full"
                    >
                      {qr}
                    </button>
                  ))}
                </div>

                {selectedImage?.previewUrl && (
                  <div className="flex items-center gap-3 px-3 py-2 rounded-xl bg-[#FAF9F6] border border-[#DDE4DE]">
                    <div className="relative inline-block">
                      <img
                        src={selectedImage.previewUrl}
                        alt="Xem trước ảnh phản hồi"
                        className="w-16 h-16 rounded-lg object-cover border border-[#DDE4DE]"
                      />
                      <button
                        type="button"
                        onClick={clearSelectedImage}
                        aria-label="Xóa ảnh đã chọn"
                        className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[#1F2937] text-white flex items-center justify-center hover:bg-[#97472E] cursor-pointer"
                      >
                        <FiX size={12} />
                      </button>
                    </div>
                    <span className="text-xs text-[#4B5563] truncate">
                      {selectedImage.file?.name || 'Ảnh đính kèm'}
                    </span>
                  </div>
                )}

                <form onSubmit={handleSend} className="flex items-end gap-2.5">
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
                    className="h-11 w-11 rounded-xl border border-[#DDE4DE] bg-[#FAF9F6] hover:bg-[#EBF3EC] text-[#1B4332] flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    <FiImage size={18} />
                  </button>
                  <textarea
                    rows={2}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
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
                    placeholder="Nhập tin nhắn trả lời khách hàng (Enter để gửi, Shift+Enter xuống dòng)..."
                    className="flex-1 resize-none rounded-xl border border-[#DDE4DE] bg-[#FAF9F6] px-3.5 py-2.5 text-sm text-[#1F2937] placeholder:text-[#4B5563]/70 focus:outline-none focus:border-[#1B4332]"
                  />
                  <button
                    type="submit"
                    disabled={sending || (!replyText.trim() && !selectedImage?.file)}
                    className="h-11 px-5 rounded-xl bg-[#1B4332] hover:bg-[#116C4A] disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer shrink-0"
                  >
                    <FiSend size={15} />
                    <span>{sending ? 'Đang gửi...' : 'Gửi'}</span>
                  </button>
                </form>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  )
}
