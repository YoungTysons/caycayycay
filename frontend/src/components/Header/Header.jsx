import { useState, useEffect, useRef } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion as Motion } from 'framer-motion'
import { useCart } from '../../context/CartContext'
import { useAuth } from '../../context/AuthContext'
import { API_BASE } from '../../config'
import { formatVND, getImageUrl } from '../../utils/format'
import { showToast } from '../Toast/Toast'
import Icon from '../Icon/Icon'

const navLinks = [
  { label: 'Trang chủ', to: '/' },
  { label: 'Sản phẩm', to: '/products' },
  { label: 'Hướng dẫn chăm sóc', to: '/ho-tro' },
  { label: 'Blog', to: '/#blog' },
  { label: 'Về chúng tôi', to: '/about' },
  { label: 'Liên hệ', to: '/contact' },
]

function Header({ onOpenOrders, onOpenProfile }) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const [isAdmin, setIsAdmin] = useState(false)

  // Search states
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const [isSearchFocused, setIsSearchFocused] = useState(false)

  const userMenuRef = useRef(null)
  const location = useLocation()
  const navigate = useNavigate()
  const { cartCount, setIsCartOpen } = useCart()
  const { currentUser, logout, token } = useAuth()

  // Notification states
  const [notifications, setNotifications] = useState([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [showNotifications, setShowNotifications] = useState(false)
  const notificationRef = useRef(null)

  // Feedback Modal states
  const [feedbackModal, setFeedbackModal] = useState({ open: false, data: null })
  const [ticker, setTicker] = useState(0)

  useEffect(() => {
    let timer
    if (showNotifications) {
      timer = setInterval(() => setTicker((t) => t + 1), 5000)
    }
    return () => clearInterval(timer)
  }, [showNotifications])

  // Tìm kiếm Debounce
  useEffect(() => {
    const delayDebounceFn = setTimeout(() => {
      if (searchQuery.trim()) {
        fetch(`${API_BASE}/san-pham/search?q=${encodeURIComponent(searchQuery)}`)
          .then((res) => res.json())
          .then((data) => {
            setSearchResults(Array.isArray(data) ? data : [])
          })
          .catch((err) => {
            console.error('Search error:', err)
          })
      } else {
        setSearchResults([])
      }
    }, 400)

    return () => clearTimeout(delayDebounceFn)
  }, [searchQuery])

  const fetchNotifications = async () => {
    try {
      const res = await fetch(`${API_BASE}/notifications`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      if (data.success) {
        setNotifications(data.data)
        setUnreadCount(data.data.filter((n) => !n.da_doc).length)
      }
    } catch (err) {
      console.error('Fetch notifications error:', err)
    }
  }

  useEffect(() => {
    if (currentUser) {
      fetchNotifications()
      const interval = setInterval(fetchNotifications, 30000)
      return () => clearInterval(interval)
    }
  }, [currentUser])

  const markAsRead = async (id) => {
    try {
      await fetch(`${API_BASE}/notifications/${id}/read`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}` },
      })
      fetchNotifications()
    } catch (err) {
      console.error('Mark as read error:', err)
    }
  }

  const markAllAsRead = async () => {
    try {
      await fetch(`${API_BASE}/notifications/read-all`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}` },
      })
      fetchNotifications()
    } catch (err) {
      console.error('Mark all as read error:', err)
    }
  }

  const handleNotificationClick = async (n) => {
    if (!n.da_doc) {
      markAsRead(n.id)
    }
    setShowNotifications(false)

    if (n.loai && n.loai.startsWith('PhanHoi:')) {
      const feedbackId = n.loai.split(':')[1]
      try {
        const res = await fetch(`${API_BASE}/contact/feedback/${feedbackId}`, {
          headers: { Authorization: `Bearer ${token}` },
        })
        const data = await res.json()
        if (data.success) {
          setFeedbackModal({ open: true, data: data.data })
        }
      } catch (error) {
        console.error('Error fetching feedback details:', error)
      }
    } else if (n.loai === 'DonHang') {
      navigate('/my-orders')
    }
  }

  useEffect(() => {
    setIsAdmin(sessionStorage.getItem('adminAuth') === 'true')
    setMobileOpen(false)
  }, [location])

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target)) {
        setUserMenuOpen(false)
      }
      if (notificationRef.current && !notificationRef.current.contains(e.target)) {
        setShowNotifications(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setUserMenuOpen(false)
        setShowNotifications(false)
        setIsSearchFocused(false)
        setMobileOpen(false)
        setFeedbackModal((prev) => (prev.open ? { open: false, data: null } : prev))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const isActive = (link) => {
    if (link.to === '/') return location.pathname === '/' && !location.hash
    if (link.to.startsWith('/#')) return location.pathname === '/' && location.hash === link.to.slice(1)
    return location.pathname === link.to || (link.to === '/products' && location.pathname.startsWith('/products/'))
  }

  const handleSwitchToAdmin = () => {
    setUserMenuOpen(false)
    navigate('/admin/products')
  }

  const handleLogout = () => {
    sessionStorage.removeItem('adminAuth')
    setUserMenuOpen(false)
    setIsAdmin(false)
    logout()
    showToast({
      type: 'info',
      title: 'Đã đăng xuất',
      message: 'Hẹn gặp lại bạn tại Aether Plant Shop!',
    })
    navigate('/')
  }

  const handleBlogClick = (e) => {
    setMobileOpen(false)
    if (location.pathname === '/') {
      e.preventDefault()
      const element = document.getElementById('blog')
      if (element) {
        element.scrollIntoView({ behavior: 'smooth' })
      }
    }
  }

  const handleSearchSubmit = (e) => {
    e.preventDefault()
    if (searchQuery.trim()) {
      navigate('/products', { state: { searchQuery: searchQuery.trim() } })
      setIsSearchFocused(false)
      setMobileOpen(false)
    }
  }

  const formatTimeAgo = (ngayTao) => {
    const now = new Date(Date.now() + ticker * 0)
    const created = new Date(ngayTao)
    const diffMs = Math.max(0, now - created)
    const diffSecs = Math.floor(diffMs / 1000)
    const diffMins = Math.floor(diffSecs / 60)
    const diffHours = Math.floor(diffMins / 60)
    const diffDays = Math.floor(diffHours / 24)
    if (diffSecs < 10) return 'Vừa xong'
    if (diffSecs < 60) return `${diffSecs} giây trước`
    if (diffMins < 60) return `${diffMins} phút trước`
    if (diffHours < 24) return `${diffHours} giờ trước`
    return `${diffDays} ngày trước`
  }

  return (
    <>
      <header id="header" className="sticky top-0 z-40 bg-surface border-b border-outline-variant">
        <div className="max-w-7xl mx-auto px-gutter-md lg:px-page-margin h-20 flex items-center justify-between gap-4">
          {/* Left: Mobile toggle + Brand Logo */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setMobileOpen(!mobileOpen)}
              aria-label="Mở menu"
              className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-full text-on-surface hover:bg-surface-container-low transition-colors"
            >
              <Icon name={mobileOpen ? 'close' : 'menu'} className="text-[22px]" />
            </button>

            <Link
              to="/"
              className="flex items-center gap-2.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-[8px]"
            >
              <span className="w-9 h-9 rounded-full bg-primary text-on-primary flex items-center justify-center">
                <Icon name="eco" className="text-[20px]" />
              </span>
              <span className="font-headline text-title-lg text-primary tracking-tight">
                Aether Plant Shop
              </span>
            </Link>
          </div>

          {/* Center: Navigation Links */}
          <nav aria-label="Điều hướng chính" className="hidden lg:flex items-center gap-4 xl:gap-6">
            {navLinks.map((link) => {
              const active = isActive(link)
              const cls = `font-label text-label-lg whitespace-nowrap transition-colors duration-state-change ${
                active
                  ? 'text-primary font-semibold'
                  : 'text-on-surface-variant hover:text-primary'
              }`
              return (
                <Link
                  key={link.label}
                  to={link.to}
                  className={cls}
                  onClick={link.to === '/#blog' ? handleBlogClick : undefined}
                >
                  {link.label}
                </Link>
              )
            })}
          </nav>

          {/* Right: Search & Utility Actions */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {/* Searchbar */}
            <div className="relative hidden sm:block">
              <form
                onSubmit={handleSearchSubmit}
                role="search"
                className="flex items-center w-40 md:w-48 xl:w-56 bg-surface-container-low border border-outline-variant rounded-full px-3.5 py-2 focus-within:border-primary focus-within:bg-surface-container-lowest transition-colors duration-state-change ease-state-change"
              >
                <input
                  type="search"
                  aria-label="Tìm kiếm cây cảnh, chậu, mã SKU"
                  placeholder="Tìm kiếm cây cảnh..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onFocus={() => setIsSearchFocused(true)}
                  onBlur={() => setTimeout(() => setIsSearchFocused(false), 200)}
                  className="w-full bg-transparent border-0 p-0 pr-2 text-body-md text-on-surface placeholder:text-on-surface-variant focus:ring-0"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    aria-label="Xóa tìm kiếm"
                    onClick={() => setSearchQuery('')}
                    className="inline-flex items-center justify-center text-on-surface-variant hover:text-primary shrink-0 mr-1"
                  >
                    <Icon name="close" className="text-[18px]" />
                  </button>
                ) : null}
                <button
                  type="submit"
                  aria-label="Tìm kiếm"
                  className="inline-flex items-center justify-center text-on-surface-variant hover:text-primary shrink-0"
                >
                  <Icon name="search" className="text-[20px]" />
                </button>
              </form>

              {isSearchFocused && searchQuery && searchResults.length > 0 && (
                <div className="absolute right-0 mt-2 w-80 max-h-96 overflow-y-auto bg-surface-container-lowest border border-outline-variant rounded-lg shadow-xl z-50 divide-y divide-outline-variant">
                  {searchResults.map((item) => (
                    <Link
                      key={item.id}
                      to={`/products/${item.id}`}
                      onClick={() => {
                        setSearchQuery('')
                        setIsSearchFocused(false)
                      }}
                      className="flex items-center gap-3 p-3 hover:bg-surface-container-low transition-colors"
                    >
                      <img
                        src={getImageUrl(item.anh_chinh || item.anh_bia)}
                        alt={item.ten_san_pham}
                        className="w-11 h-11 rounded-[8px] object-cover bg-surface-container-low shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-title text-label-lg text-on-surface truncate">
                          {item.ten_san_pham}
                        </div>
                        <div className="font-label text-label-md text-primary tabular-nums">
                          {formatVND(item.gia_ban)}
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>

            {/* Notification Bell */}
            {currentUser && (
              <div className="relative" ref={notificationRef}>
                <button
                  type="button"
                  aria-label="Thông báo"
                  onClick={() => {
                    const next = !showNotifications
                    setShowNotifications(next)
                    if (next) fetchNotifications()
                  }}
                  className="relative inline-flex items-center justify-center w-10 h-10 rounded-full text-on-surface hover:bg-surface-container-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors duration-state-change"
                >
                  <Icon name="notifications" className="text-[22px]" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-terracotta text-on-tertiary text-label-sm font-label tabular-nums">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </button>

                <AnimatePresence>
                  {showNotifications && (
                    <Motion.div
                      initial={{ opacity: 0, y: -6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -6, scale: 0.98 }}
                      transition={{ duration: 0.16, ease: 'easeOut' }}
                      className="absolute right-0 mt-2 w-80 sm:w-96 bg-surface-container-lowest border border-outline-variant rounded-xl shadow-2xl z-50 overflow-hidden"
                    >
                      <div className="px-4 py-3 border-b border-outline-variant flex items-center justify-between bg-surface-container-low">
                        <div>
                          <h3 className="font-title text-title-md text-on-surface">Thông báo</h3>
                          {unreadCount > 0 && (
                            <span className="text-label-md text-secondary">{unreadCount} chưa đọc</span>
                          )}
                        </div>
                        {unreadCount > 0 && (
                          <button
                            type="button"
                            onClick={markAllAsRead}
                            className="font-label text-label-md text-primary hover:underline"
                          >
                            Đọc hết
                          </button>
                        )}
                      </div>
                      <div className="max-h-80 overflow-y-auto divide-y divide-outline-variant">
                        {notifications.length > 0 ? (
                          notifications.map((n) => (
                            <button
                              key={n.id}
                              type="button"
                              onClick={() => handleNotificationClick(n)}
                              className={`w-full text-left flex items-start gap-3 p-3.5 hover:bg-surface-container-low transition-colors ${
                                !n.da_doc ? 'bg-secondary-container/50' : ''
                              }`}
                            >
                              <span className="w-8 h-8 rounded-full bg-primary-container text-on-primary-container flex items-center justify-center shrink-0 mt-0.5">
                                <Icon
                                  name={n.loai === 'DonHang' ? 'local_shipping' : 'notifications_active'}
                                  className="text-[18px]"
                                />
                              </span>
                              <div className="flex-1 min-w-0">
                                <div className="font-label text-label-lg text-on-surface">{n.tieu_de}</div>
                                <div className="font-body text-body-md text-on-surface-variant line-clamp-2">
                                  {n.noi_dung}
                                </div>
                                <div className="font-label text-label-sm text-outline mt-1">
                                  {formatTimeAgo(n.ngay_tao)}
                                </div>
                              </div>
                              {!n.da_doc && (
                                <span className="w-2 h-2 rounded-full bg-terracotta shrink-0 mt-2" />
                              )}
                            </button>
                          ))
                        ) : (
                          <div className="py-8 text-center text-body-md text-on-surface-variant">
                            Chưa có thông báo nào
                          </div>
                        )}
                      </div>
                    </Motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}

            {/* Cart Button with Numeric Badge */}
            <button
              id="cart-btn"
              type="button"
              aria-label={`Giỏ hàng, ${cartCount} sản phẩm`}
              onClick={() => setIsCartOpen(true)}
              className="relative inline-flex items-center justify-center w-10 h-10 rounded-full text-on-surface hover:bg-surface-container-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors duration-state-change"
            >
              <Icon name="shopping_bag" className="text-[22px]" />
              {cartCount > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute -top-0.5 -right-0.5 inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-tertiary text-on-tertiary text-label-md font-label tabular-nums"
                >
                  {cartCount}
                </span>
              )}
            </button>

            {/* Account / Auth */}
            {currentUser || isAdmin ? (
              <div className="relative" ref={userMenuRef}>
                <button
                  id="user-profile-btn"
                  type="button"
                  aria-label="Tài khoản"
                  onClick={() => setUserMenuOpen(!userMenuOpen)}
                  className="inline-flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-full border border-outline-variant bg-surface-container-lowest hover:border-primary transition-colors"
                >
                  {currentUser?.anh_dai_dien ? (
                    <img
                      src={currentUser.anh_dai_dien}
                      alt={currentUser?.ho_ten || 'Người dùng'}
                      className="w-7 h-7 rounded-full object-cover"
                    />
                  ) : (
                    <span className="w-7 h-7 rounded-full bg-secondary-container text-primary flex items-center justify-center">
                      <Icon name="person" className="text-[18px]" />
                    </span>
                  )}
                  <span className="hidden xl:inline font-label text-label-lg text-on-surface max-w-[120px] truncate">
                    {currentUser?.ho_ten || 'Admin'}
                  </span>
                  <Icon name="expand_more" className="text-[18px] text-on-surface-variant" />
                </button>

                <AnimatePresence>
                  {userMenuOpen && (
                    <Motion.div
                      initial={{ opacity: 0, y: -6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -6, scale: 0.98 }}
                      transition={{ duration: 0.16, ease: 'easeOut' }}
                      className="absolute right-0 mt-2 w-64 bg-surface-container-lowest border border-outline-variant rounded-xl shadow-2xl z-50 overflow-hidden py-1.5"
                    >
                      <div className="px-4 py-3 border-b border-outline-variant flex items-center gap-3">
                        {currentUser?.anh_dai_dien ? (
                          <img
                            src={currentUser.anh_dai_dien}
                            alt="Avatar"
                            className="w-10 h-10 rounded-full object-cover shrink-0"
                          />
                        ) : (
                          <span className="w-10 h-10 rounded-full bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">
                            <Icon name="person" className="text-[20px]" />
                          </span>
                        )}
                        <div className="min-w-0">
                          <div className="font-title text-label-lg text-on-surface truncate">
                            {currentUser?.ho_ten || 'Admin'}
                          </div>
                          <div className="font-body text-label-md text-on-surface-variant truncate">
                            {currentUser?.email || 'admin@aether.com'}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setUserMenuOpen(false)
                          if (onOpenProfile && location.pathname === '/profile') {
                            onOpenProfile()
                          } else {
                            navigate('/profile')
                          }
                        }}
                        className="w-full flex items-center gap-2.5 px-4 py-2.5 text-left font-body text-body-md text-on-surface hover:bg-surface-container-low transition-colors"
                      >
                        <Icon name="account_circle" className="text-[18px] text-secondary" />
                        <span>Tài khoản của tôi</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setUserMenuOpen(false)
                          if (onOpenOrders && location.pathname === '/my-orders') {
                            onOpenOrders()
                          } else {
                            navigate('/my-orders')
                          }
                        }}
                        className="w-full flex items-center gap-2.5 px-4 py-2.5 text-left font-body text-body-md text-on-surface hover:bg-surface-container-low transition-colors"
                      >
                        <Icon name="receipt_long" className="text-[18px] text-secondary" />
                        <span>Đơn hàng của tôi</span>
                      </button>

                      {(isAdmin ||
                        currentUser?.la_admin ||
                        currentUser?.vai_tro === 'Admin Tổng' ||
                        currentUser?.vai_tro === 'Admin') && (
                        <button
                          type="button"
                          onClick={handleSwitchToAdmin}
                          className="w-full flex items-center gap-2.5 px-4 py-2.5 text-left font-label text-body-md text-primary bg-secondary-container/60 hover:bg-secondary-container transition-colors border-y border-outline-variant"
                        >
                          <Icon name="admin_panel_settings" className="text-[18px]" />
                          <span>Trang quản trị (Admin)</span>
                        </button>
                      )}

                      {currentUser?.vai_tro === 'CSKH' && (
                        <button
                          type="button"
                          onClick={() => {
                            setUserMenuOpen(false)
                            navigate('/admin/chat')
                          }}
                          className="w-full flex items-center gap-2.5 px-4 py-2.5 text-left font-label text-body-md text-primary bg-secondary-container/60 hover:bg-secondary-container transition-colors border-y border-outline-variant"
                        >
                          <Icon name="support_agent" className="text-[18px]" />
                          <span>Kênh Chat 1-1 CSKH</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={handleLogout}
                        className="w-full flex items-center gap-2.5 px-4 py-2.5 text-left font-body text-body-md text-error hover:bg-error-container/40 transition-colors"
                      >
                        <Icon name="logout" className="text-[18px]" />
                        <span>Đăng xuất</span>
                      </button>
                    </Motion.div>
                  )}
                </AnimatePresence>
              </div>
            ) : (
              <div className="flex items-center gap-2 shrink-0">
                <Link
                  id="login-btn"
                  to="/login"
                  className="inline-flex items-center justify-center h-9 px-4 rounded-full border border-outline-variant text-on-surface hover:border-primary hover:bg-surface-container-low font-label text-label-md whitespace-nowrap shrink-0 transition-colors"
                >
                  Đăng nhập
                </Link>
                <Link
                  id="register-btn"
                  to="/register"
                  className="hidden sm:inline-flex items-center justify-center h-9 px-4 rounded-full bg-primary text-on-primary hover:bg-secondary font-label text-label-md whitespace-nowrap shrink-0 transition-colors"
                >
                  Đăng ký
                </Link>
              </div>
            )}
          </div>
        </div>

        {/* Mobile Nav Drawer */}
        <AnimatePresence>
          {mobileOpen && (
            <Motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.16, ease: 'easeOut' }}
              className="lg:hidden border-t border-outline-variant bg-surface px-gutter-md py-4 flex flex-col gap-3"
            >
              <form
                onSubmit={handleSearchSubmit}
                role="search"
                className="sm:hidden flex items-center bg-surface-container-low border border-outline-variant rounded-full px-3.5 py-2"
              >
                <input
                  type="search"
                  placeholder="Tìm kiếm cây cảnh..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full bg-transparent border-0 p-0 pr-2 text-body-md text-on-surface placeholder:text-on-surface-variant focus:ring-0"
                />
                <button type="submit" aria-label="Tìm kiếm" className="text-on-surface-variant">
                  <Icon name="search" className="text-[20px]" />
                </button>
              </form>
              <nav className="flex flex-col gap-1">
                {navLinks.map((link) => (
                  <Link
                    key={link.label}
                    to={link.to}
                    onClick={link.to === '/#blog' ? handleBlogClick : () => setMobileOpen(false)}
                    className={`px-3 py-2.5 rounded-[8px] font-label text-label-lg ${
                      isActive(link)
                        ? 'bg-secondary-container text-primary'
                        : 'text-on-surface-variant hover:bg-surface-container-low'
                    }`}
                  >
                    {link.label}
                  </Link>
                ))}
              </nav>
            </Motion.div>
          )}
        </AnimatePresence>
      </header>

      {/* Feedback Modal */}
      {feedbackModal.open && feedbackModal.data && (
        <div
          onClick={() => setFeedbackModal({ open: false, data: null })}
          className="fixed inset-0 z-50 bg-charcoal/50 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-surface-container-lowest border border-outline-variant rounded-xl shadow-2xl overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-outline-variant flex items-center justify-between bg-surface-container-low">
              <h3 className="font-headline text-title-lg text-primary">Chi tiết phản hồi</h3>
              <button
                type="button"
                onClick={() => setFeedbackModal({ open: false, data: null })}
                className="w-8 h-8 rounded-full hover:bg-surface-container flex items-center justify-center text-on-surface-variant"
              >
                <Icon name="close" className="text-[20px]" />
              </button>
            </div>
            <div className="p-6 flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <span className="font-label text-label-md text-on-surface-variant">Tin nhắn của bạn:</span>
                <div className="p-3.5 rounded-lg bg-surface-container-low border border-outline-variant text-body-md text-on-surface">
                  {feedbackModal.data.tin_nhan}
                </div>
                <span className="text-label-sm text-outline">
                  Gửi lúc: {new Date(feedbackModal.data.ngay_gui).toLocaleString('vi-VN')}
                </span>
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="font-label text-label-md text-secondary">Phản hồi từ Aether:</span>
                <div className="p-3.5 rounded-lg bg-secondary-container border border-outline-variant text-body-md text-on-secondary-container">
                  {feedbackModal.data.phan_hoi_admin || 'Chưa có phản hồi'}
                </div>
                {feedbackModal.data.ngay_phan_hoi && (
                  <span className="text-label-sm text-outline">
                    Phản hồi lúc: {new Date(feedbackModal.data.ngay_phan_hoi).toLocaleString('vi-VN')}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

export default Header
