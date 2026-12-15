import { useState, useRef, useEffect } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { AnimatePresence, motion as Motion } from 'framer-motion'
import { API_BASE } from '../../config'
import { useAuth } from '../../context/AuthContext'
import { useCart } from '../../context/CartContext'
import { formatVND, getImageUrl } from '../../utils/format'
import { showToast } from '../Toast/Toast'
import Icon from '../Icon/Icon'

const QUICK_CHIPS = [
  'Tìm cây để bàn ít nắng',
  'Kiểm tra thông tin của tôi',
  'Đặt cây giúp mình',
  'Kiểm tra đơn hàng',
]

const createWelcomeMessage = () => ({
  id: 1,
  text: 'Xin chào! Mình là trợ lý Aether AI. Bạn cần tư vấn cây, kiểm tra thông tin địa chỉ, hay muốn mình tự lên đơn hàng giúp bạn?',
  sender: 'bot',
  time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
})

const Chatbot = () => {
  const navigate = useNavigate()
  const location = useLocation()
  const { currentUser, token } = useAuth()
  const { cartItems, removeItem, clearCart } = useCart()
  const isAuthenticated = Boolean(currentUser && token)
  const [isOpen, setIsOpen] = useState(false)
  const [messages, setMessages] = useState([createWelcomeMessage()])
  const [inputValue, setInputValue] = useState('')
  const [isTyping, setIsTyping] = useState(false)
  const messagesEndRef = useRef(null)

  useEffect(() => {
    if (!isAuthenticated) {
      setMessages([createWelcomeMessage()])
      setInputValue('')
    }
  }, [isAuthenticated])

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }

  useEffect(() => {
    if (isOpen) scrollToBottom()
  }, [messages, isOpen])

  useEffect(() => {
    const handleOpen = () => setIsOpen(true)
    window.addEventListener('open-chatbot', handleOpen)
    return () => window.removeEventListener('open-chatbot', handleOpen)
  }, [])

  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setIsOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen])

  const sendMessage = async (textToSend, { confirmOrder = false } = {}) => {
    if (!isAuthenticated) {
      showToast({
        type: 'info',
        title: 'Yêu cầu đăng nhập',
        message: 'Vui lòng đăng nhập để sử dụng Trợ lý Aether AI.',
      })
      return
    }
    const userText = (textToSend || '').trim()
    if (!userText || isTyping) return

    const newUserMessage = {
      id: Date.now(),
      text: userText,
      sender: 'user',
      time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
    }

    const updatedMessages = [...messages, newUserMessage]
    setMessages(updatedMessages)
    setInputValue('')
    setIsTyping(true)

    try {
      const history = messages.slice(1).map((msg) => ({
        role: msg.sender === 'bot' ? 'model' : 'user',
        parts: [{ text: msg.text }],
      }))

      const compactCart = Array.isArray(cartItems)
        ? cartItems.map((item) => ({ id: item.id, quantity: item.quantity }))
        : []

      const authToken = token || sessionStorage.getItem('token')
      const headers = { 'Content-Type': 'application/json' }
      if (authToken) {
        headers.Authorization = `Bearer ${authToken}`
      }

      const res = await fetch(`${API_BASE}/chatbot/chat`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          message: userText,
          history,
          cartItems: compactCart,
          confirmOrder,
        }),
      })

      const data = await res.json()

      if (!res.ok) {
        if (res.status === 401) {
          throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại để tiếp tục sử dụng Aether AI.')
        }
        throw new Error(data.error || data.message || 'Chatbot tạm thời không phản hồi')
      }

      if (data.createdOrder) {
        if (data.clearCart) {
          clearCart()
        } else if (Array.isArray(data.orderedProductIds) && data.orderedProductIds.length > 0) {
          data.orderedProductIds.forEach((pid) => removeItem(Number(pid)))
        }

        showToast({
          type: 'success',
          title: `Đã tạo đơn ${data.createdOrder.ma_don_hang || `#${data.createdOrder.orderId}`}`,
          message: 'Trợ lý Aether AI đã lên đơn hàng thành công cho bạn!',
        })
      }

      const botResponse = {
        id: Date.now() + 1,
        text: data.text || 'Mình đã xử lý yêu cầu của bạn.',
        products: Array.isArray(data.products) ? data.products : [],
        createdOrder: data.createdOrder || null,
        pendingOrderConfirmation: data.pendingOrderConfirmation || null,
        handoff: data.handoff || null,
        requiresLogin: Boolean(data.requiresLogin),
        sender: 'bot',
        time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
      }
      setMessages((prev) => [...prev, botResponse])
    } catch (error) {
      console.error('Chat error:', error)
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          text: error.message || 'Xin lỗi, kết nối tạm thời gián đoạn. Bạn vui lòng thử lại sau ít phút nhé.',
          sender: 'bot',
          time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
        },
      ])
    } finally {
      setIsTyping(false)
    }
  }

  const handleSend = (e) => {
    e.preventDefault()
    sendMessage(inputValue)
  }

  const handleRefresh = () => {
    setMessages([createWelcomeMessage()])
  }

  const handleTransferToSupport = (reason) => {
    const recentUserTexts = messages
      .filter((m) => m.sender === 'user' && m.text)
      .slice(-3)
      .map((m) => `- ${m.text.trim().slice(0, 250)}`)

    const summaryLines = [
      '[Chuyển từ Trợ lý Aether AI]',
      `• Vấn đề cần hỗ trợ: ${reason || 'Hỗ trợ trực tiếp từ CSKH'}`,
    ]
    if (recentUserTexts.length > 0) {
      summaryLines.push('• Nội dung khách vừa trao đổi:', ...recentUserTexts)
    }

    const handoffMessage = summaryLines.join('\n')
    setIsOpen(false)
    window.dispatchEvent(
      new CustomEvent('open-support-chat', {
        detail: { handoffMessage },
      })
    )
  }

  return (
    <div className="fixed bottom-6 right-6 z-40 flex flex-col items-end gap-3">
      <AnimatePresence>
        {isOpen && (
          <Motion.section
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            style={{ transformOrigin: 'bottom right' }}
            aria-label="Trợ Lý Cây Xanh Aether AI"
            className="w-[380px] max-w-[calc(100vw-2rem)] h-[600px] max-h-[calc(100vh-7rem)] bg-surface border border-outline-variant rounded-xl shadow-2xl overflow-hidden flex flex-col"
          >
          {/* 1. Chatbot Header */}
          <header className="bg-primary text-on-primary px-4 py-3.5 flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="relative w-10 h-10 rounded-full bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">
                <Icon name="eco" className="text-[22px]" />
                <span
                  aria-label="Đang trực tuyến"
                  className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-sage-leaf border-2 border-primary"
                />
              </div>
              <div className="flex flex-col min-w-0">
                <h2 className="font-title text-title-md text-on-primary truncate">
                  Trợ Lý Cây Xanh Aether AI
                </h2>
                <p className="font-label text-label-md text-primary-container truncate">
                  Tư vấn chọn cây, chăm sóc &amp; đơn hàng 24/7
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                aria-label="Thu gọn"
                onClick={() => setIsOpen(false)}
                className="w-8 h-8 rounded-full hover:bg-secondary inline-flex items-center justify-center transition-colors"
              >
                <Icon name="remove" className="text-[18px]" />
              </button>
              {isAuthenticated && (
                <button
                  type="button"
                  aria-label="Làm mới hội thoại"
                  onClick={handleRefresh}
                  className="w-8 h-8 rounded-full hover:bg-secondary inline-flex items-center justify-center transition-colors"
                >
                  <Icon name="refresh" className="text-[18px]" />
                </button>
              )}
              <button
                type="button"
                aria-label="Đóng chat"
                onClick={() => setIsOpen(false)}
                className="w-8 h-8 rounded-full hover:bg-secondary inline-flex items-center justify-center transition-colors"
              >
                <Icon name="close" className="text-[18px]" />
              </button>
            </div>
          </header>

          {!isAuthenticated ? (
            <>
              <div className="flex-1 p-6 flex flex-col items-center justify-center text-center bg-surface gap-4">
                <div className="w-16 h-16 rounded-full bg-secondary-container text-primary flex items-center justify-center">
                  <Icon name="lock" className="text-[32px]" />
                </div>
                <div className="space-y-1.5 max-w-[280px]">
                  <h3 className="font-title text-title-md text-on-surface font-semibold">
                    Đăng nhập để sử dụng Aether AI
                  </h3>
                  <p className="font-body text-body-md text-on-surface-variant">
                    Tính năng trợ lý tư vấn cây cảnh và hỗ trợ đặt hàng chỉ dành cho thành viên đã đăng nhập.
                  </p>
                </div>
                <div className="flex flex-col w-full max-w-[240px] gap-2 mt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setIsOpen(false)
                      navigate('/login', { state: { from: `${location.pathname}${location.search}` } })
                    }}
                    className="w-full inline-flex items-center justify-center gap-2 h-10 px-4 rounded-full bg-primary text-on-primary hover:bg-secondary font-label text-label-md transition-colors"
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
                    className="w-full inline-flex items-center justify-center h-10 px-4 rounded-full border border-outline-variant text-on-surface hover:border-primary hover:bg-surface-container-low font-label text-label-md transition-colors"
                  >
                    Tạo tài khoản mới
                  </button>
                </div>
              </div>

              <div className="bg-surface-container-lowest border-t border-outline-variant px-3 py-2.5 flex items-center gap-2 shrink-0 opacity-60 select-none">
                <input
                  type="text"
                  disabled
                  aria-label="Đăng nhập để trò chuyện"
                  placeholder="Vui lòng đăng nhập để trò chuyện..."
                  className="flex-1 bg-surface-container-low border border-outline-variant rounded-full px-3.5 py-2 text-body-md text-on-surface-variant cursor-not-allowed"
                />
                <button
                  type="button"
                  disabled
                  aria-label="Đã khóa"
                  className="w-9 h-9 rounded-full bg-outline-variant text-on-surface-variant inline-flex items-center justify-center shrink-0 cursor-not-allowed"
                >
                  <Icon name="lock" className="text-[18px]" />
                </button>
              </div>
            </>
          ) : (
            <>
              {/* 2. Quick Suggestion Chips */}
              <div className="bg-surface-container-low border-b border-outline-variant px-3 py-2.5 flex items-center gap-2 overflow-x-auto shrink-0">
                {QUICK_CHIPS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => sendMessage(prompt)}
                    className="shrink-0 px-3 py-1.5 rounded-full bg-surface-container-lowest border border-outline-variant text-on-surface hover:border-primary hover:bg-secondary-container transition-colors font-label text-label-md"
                  >
                    {prompt}
                  </button>
                ))}
              </div>

          {/* 3. Conversation Thread */}
          <div className="flex-1 p-3.5 flex flex-col gap-3 bg-surface overflow-y-auto">
            {messages.map((msg) =>
              msg.sender === 'user' ? (
                <div key={msg.id} className="flex justify-end">
                  <div className="bg-primary text-on-primary rounded-xl rounded-tr-sm px-3.5 py-2.5 max-w-[85%]">
                    <p className="font-body text-body-md whitespace-pre-line">{msg.text}</p>
                    <span className="block text-[10px] text-primary-container/80 mt-1 text-right">
                      {msg.time}
                    </span>
                  </div>
                </div>
              ) : (
                <div key={msg.id} className="flex items-start gap-2">
                  <div className="bg-surface-container-lowest border border-outline-variant rounded-xl rounded-tl-sm px-3.5 py-2.5 max-w-[90%]">
                    <p className="font-body text-body-md text-on-surface whitespace-pre-line">
                      {msg.text}
                    </p>
                    {msg.requiresLogin && (
                      <div className="mt-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setIsOpen(false)
                            navigate('/login', { state: { from: `${location.pathname}${location.search}` } })
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-primary text-on-primary hover:bg-secondary transition-colors font-label text-label-md"
                        >
                          <Icon name="login" className="text-[16px]" />
                          <span>Đăng nhập ngay</span>
                        </button>
                      </div>
                    )}
                    {msg.handoff?.recommended && (
                      <div className="mt-2.5 p-3 rounded-lg bg-secondary-container/40 border border-primary/30 flex flex-col gap-2">
                        <div className="text-[12px] text-on-surface-variant">
                          Chủ đề: <strong className="text-on-surface">{msg.handoff.reason}</strong>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleTransferToSupport(msg.handoff.reason)}
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-primary text-on-primary hover:bg-secondary transition-colors font-label text-label-md"
                        >
                          <Icon name="support_agent" className="text-[18px]" />
                          <span>Chuyển sang Chat 1-1 với CSKH</span>
                        </button>
                      </div>
                    )}
                    {msg.pendingOrderConfirmation && (
                      <div className="mt-2.5 p-3 rounded-lg bg-secondary-container/40 border border-primary/30 flex flex-col gap-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-title text-label-lg text-primary font-semibold">
                            Xác nhận đơn hàng
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-surface-container-lowest border border-outline-variant text-[11px] font-medium text-on-surface">
                            {msg.pendingOrderConfirmation.paymentMethod}
                          </span>
                        </div>
                        <div className="text-[12px] text-on-surface-variant flex flex-col gap-0.5">
                          {msg.pendingOrderConfirmation.items?.map((it) => (
                            <span key={it.productId}>
                              • <strong className="text-on-surface">{it.ten_san_pham}</strong> x{it.quantity}
                            </span>
                          ))}
                          <span>
                            Người nhận: <strong className="text-on-surface">{msg.pendingOrderConfirmation.recipientName}</strong> ({msg.pendingOrderConfirmation.recipientPhone})
                          </span>
                          <span>Địa chỉ: {msg.pendingOrderConfirmation.shippingAddress}</span>
                          <span>
                            Tổng cộng (gồm ship {formatVND(msg.pendingOrderConfirmation.shippingFee)}):{' '}
                            <strong className="text-primary font-mono">
                              {formatVND(msg.pendingOrderConfirmation.totalAmount)}
                            </strong>
                          </span>
                        </div>
                        {messages[messages.length - 1]?.id === msg.id && (
                          <div className="flex flex-wrap gap-2 mt-1">
                            <button
                              type="button"
                              disabled={isTyping}
                              onClick={() =>
                                sendMessage('Tôi xác nhận đặt đơn hàng trên', { confirmOrder: true })
                              }
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-primary text-on-primary hover:bg-secondary disabled:opacity-50 transition-colors font-label text-label-sm"
                            >
                              <Icon name="check_circle" className="text-[15px]" />
                              <span>Xác nhận đặt đơn</span>
                            </button>
                            <button
                              type="button"
                              disabled={isTyping}
                              onClick={() => setInputValue('Mình muốn chỉnh sửa lại đơn hàng: ')}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-outline-variant bg-surface-container-lowest text-on-surface hover:border-primary disabled:opacity-50 transition-colors font-label text-label-sm"
                            >
                              <span>Chỉnh sửa</span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                    {msg.createdOrder && (
                      <div className="mt-2.5 p-3 rounded-lg bg-primary-container/25 border border-primary/30 flex flex-col gap-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-title text-label-lg text-primary font-semibold">
                            Đơn hàng #{msg.createdOrder.orderId}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-primary text-on-primary text-[11px] font-medium">
                            {msg.createdOrder.status}
                          </span>
                        </div>
                        <div className="text-[12px] text-on-surface-variant flex flex-col gap-0.5">
                          <span>
                            Người nhận: <strong className="text-on-surface">{msg.createdOrder.recipientName}</strong> ({msg.createdOrder.recipientPhone})
                          </span>
                          <span>Địa chỉ: {msg.createdOrder.shippingAddress}</span>
                          <span>
                            Thanh toán: {msg.createdOrder.paymentMethod} • Tổng:{' '}
                            <strong className="text-primary font-mono">{formatVND(msg.createdOrder.totalAmount)}</strong>
                          </span>
                          {msg.createdOrder.estimatedDeliveryDate && (
                            <span>Dự kiến giao: {msg.createdOrder.estimatedDeliveryDate}</span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-2 mt-1">
                          <button
                            type="button"
                            onClick={() => {
                              setIsOpen(false)
                              navigate('/my-orders')
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-primary text-on-primary hover:bg-secondary transition-colors font-label text-label-sm"
                          >
                            <Icon name="receipt_long" className="text-[15px]" />
                            <span>Xem đơn hàng</span>
                          </button>
                          {msg.createdOrder.checkoutUrl && (
                            <a
                              href={msg.createdOrder.checkoutUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-tertiary text-on-tertiary hover:bg-primary transition-colors font-label text-label-sm"
                            >
                              <Icon name="qr_code_2" className="text-[15px]" />
                              <span>Thanh toán ngay</span>
                            </a>
                          )}
                        </div>
                      </div>
                    )}
                    {msg.products && msg.products.length > 0 && (
                      <div className="mt-2.5 flex flex-col gap-2">
                        {msg.products.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => navigate(`/products/${p.id}`)}
                            className="w-full text-left flex items-center gap-2.5 p-2 rounded-lg bg-surface-container-low hover:bg-secondary-container border border-outline-variant hover:border-primary transition-colors group"
                          >
                            <img
                              src={getImageUrl(p.anh_bia)}
                              alt={p.ten_san_pham}
                              loading="lazy"
                              className="w-12 h-12 rounded-md object-cover shrink-0 bg-surface-container"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="font-title text-label-lg text-on-surface truncate group-hover:text-primary">
                                {p.ten_san_pham}
                              </p>
                              <p className="font-label text-label-sm text-on-surface-variant truncate">
                                {p.ten_danh_muc}
                              </p>
                              <p className="font-mono text-label-md text-primary font-semibold mt-0.5">
                                {formatVND(p.gia_ban)}
                              </p>
                            </div>
                            <Icon
                              name="chevron_right"
                              className="text-[18px] text-outline group-hover:text-primary shrink-0"
                            />
                          </button>
                        ))}
                      </div>
                    )}
                    <span className="block text-[10px] text-outline mt-1.5">{msg.time}</span>
                  </div>
                </div>
              )
            )}

            {isTyping && (
              <div className="flex items-start gap-2">
                <div className="bg-surface-container-lowest border border-outline-variant rounded-xl rounded-tl-sm px-4 py-3 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-secondary animate-bounce" />
                  <span className="w-2 h-2 rounded-full bg-secondary animate-bounce [animation-delay:150ms]" />
                  <span className="w-2 h-2 rounded-full bg-secondary animate-bounce [animation-delay:300ms]" />
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* 4. Chat Input Bar */}
          <form
            onSubmit={handleSend}
            className="bg-surface-container-lowest border-t border-outline-variant px-3 py-2.5 flex items-center gap-2 shrink-0"
          >
            <input
              type="text"
              maxLength={1000}
              aria-label="Nhập câu hỏi về cây cảnh hoặc yêu cầu lên đơn"
              placeholder="Hỏi về cây hoặc nhắn đặt hàng..."
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              className="flex-1 bg-surface-container-low border border-outline-variant rounded-full px-3.5 py-2 text-body-md text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-0"
            />
            <button
              type="submit"
              disabled={!inputValue.trim() || isTyping}
              aria-label="Gửi tin nhắn"
              className="w-9 h-9 rounded-full bg-tertiary text-on-tertiary hover:bg-primary disabled:opacity-40 transition-colors inline-flex items-center justify-center shrink-0"
            >
              <Icon name="send" className="text-[18px]" />
            </button>
          </form>
            </>
          )}
          </Motion.section>
        )}
      </AnimatePresence>

      {/* Floating Widget Launcher Button */}
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        aria-label="Mở Trợ Lý Cây Xanh Aether AI"
        className="inline-flex items-center gap-2.5 px-4 py-3 rounded-full bg-primary text-on-primary shadow-xl hover:bg-secondary transition-colors"
      >
        <span className="relative flex items-center justify-center">
          <Icon name={isOpen ? 'close' : isAuthenticated ? 'eco' : 'lock'} className="text-[22px]" />
          {!isOpen && isAuthenticated && (
            <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-sage-leaf border border-primary" />
          )}
        </span>
        <span className="font-label text-label-lg whitespace-nowrap">Hỏi Aether AI</span>
      </button>
    </div>
  )
}

export default Chatbot
