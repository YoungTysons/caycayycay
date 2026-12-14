import { useState, useRef, useEffect } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { AnimatePresence, motion as Motion } from 'framer-motion'
import { API_BASE } from '../../config'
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
  const { cartItems } = useCart()
  const [isOpen, setIsOpen] = useState(false)
  const [messages, setMessages] = useState([createWelcomeMessage()])
  const [inputValue, setInputValue] = useState('')
  const [isTyping, setIsTyping] = useState(false)
  const messagesEndRef = useRef(null)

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

  const sendMessage = async (textToSend) => {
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

      const token = sessionStorage.getItem('token')
      const headers = { 'Content-Type': 'application/json' }
      if (token) {
        headers.Authorization = `Bearer ${token}`
      }

      const res = await fetch(`${API_BASE}/chatbot/chat`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ message: userText, history, cartItems: compactCart }),
      })

      const data = await res.json()

      if (!res.ok) {
        throw new Error(data.error || data.message || 'Chatbot tạm thời không phản hồi')
      }

      if (data.createdOrder) {
        showToast({
          type: 'success',
          title: `Đã tạo đơn #${data.createdOrder.orderId}`,
          message: 'Trợ lý Aether AI đã lên đơn hàng thành công cho bạn!',
        })
      }

      const botResponse = {
        id: Date.now() + 1,
        text: data.text || 'Mình đã xử lý yêu cầu của bạn.',
        products: Array.isArray(data.products) ? data.products : [],
        createdOrder: data.createdOrder || null,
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
              <button
                type="button"
                aria-label="Làm mới hội thoại"
                onClick={handleRefresh}
                className="w-8 h-8 rounded-full hover:bg-secondary inline-flex items-center justify-center transition-colors"
              >
                <Icon name="refresh" className="text-[18px]" />
              </button>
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
          <Icon name={isOpen ? 'close' : 'eco'} className="text-[22px]" />
          {!isOpen && (
            <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-sage-leaf border border-primary" />
          )}
        </span>
        <span className="font-label text-label-lg">Hỏi Aether AI</span>
      </button>
    </div>
  )
}

export default Chatbot
