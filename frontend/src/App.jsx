import { useState, useEffect } from 'react'
import { Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { MotionConfig, motion as Motion } from 'framer-motion'
import Header from './components/Header/Header'
import Hero from './components/Hero/Hero'
import Categories from './components/Categories/Categories'
import FeaturedProducts from './components/FeaturedProducts/FeaturedProducts'
import CareGuide from './components/CareGuide/CareGuide'
import Blog from './components/Blog/Blog'
import Testimonials from './components/Testimonials/Testimonials'
import Footer from './components/Footer/Footer'
import Login from './pages/Login/Login'
import Register from './pages/Register/Register'
import Shop from './pages/Shop/Shop'
import Products from './pages/Products/Products'
import ProductDetail from './pages/ProductDetail/ProductDetail'
import Checkout from './pages/Checkout/Checkout'
import MyOrders from './pages/MyOrders/MyOrders'
import OrderTracking from './pages/OrderTracking/OrderTracking'
import Profile from './pages/Profile/Profile'
import Support from './pages/Support/Support'
import AdminLayout from './pages/Admin/AdminLayout'
import Dashboard from './pages/Admin/Dashboard'
import ProductManager from './pages/Admin/ProductManager'
import BlogManager from './pages/Admin/BlogManager'
import OrderManager from './pages/Admin/OrderManager'
import FinanceManager from './pages/Admin/FinanceManager'
import InventoryManager from './pages/Admin/InventoryManager'
import SupplierManager from './pages/Admin/SupplierManager'
import UserManager from './pages/Admin/UserManager'
import ReviewManager from './pages/Admin/ReviewManager'
import BugReportManager from './pages/Admin/BugReportManager'
import VoucherManager from './pages/Admin/VoucherManager'
import PaymentConfig from './pages/Admin/ConfigManager/PaymentConfig'
import ChatManager from './pages/Admin/ChatManager'
import SupportChatModal from './components/SupportChatModal/SupportChatModal'
import AccountConfig from './pages/Admin/ConfigManager/AccountConfig'
import FeedbackManager from './pages/Admin/FeedbackManager'
import CartDrawer from './components/CartDrawer/CartDrawer'
import Chatbot from './components/Chatbot/Chatbot'
import MyOrdersModal from './components/MyOrdersModal/MyOrdersModal'
import UserProfileModal from './components/UserProfileModal/UserProfileModal'
import ToastContainer from './components/Toast/Toast'
import ConfirmModalHost from './components/ConfirmModal/ConfirmModal'
import NotFound from './pages/NotFound/NotFound'
import AboutUs from './pages/AboutUs/AboutUs'
import Contact from './pages/Contact/Contact'
import AllReviews from './pages/AllReviews/AllReviews'
import PrivacyPolicy from './pages/PrivacyPolicy/PrivacyPolicy'
import ExpertManager from './pages/Admin/ExpertManager'
import { useAuth } from './context/AuthContext'
import './App.css'

// Component xử lý cuộn đến phần hash (#blog, #about, v.v.) hoặc cuộn về đầu trang khi đổi route
const ScrollManager = () => {
  const { pathname, hash } = useLocation()
  useEffect(() => {
    if (hash) {
      const id = hash.replace('#', '')
      const element = document.getElementById(id)
      if (element) {
        setTimeout(() => {
          element.scrollIntoView({ behavior: 'smooth' })
        }, 100)
        return
      }
    }
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [pathname, hash])
  return null
}

// Thành phần bảo vệ route cho Người dùng (Phải đăng nhập mới xem được)
const UserRoute = ({ children }) => {
  const { currentUser, loading } = useAuth()
  const location = useLocation()

  if (loading) return null

  if (!currentUser) {
    return (
      <Navigate
        to="/login"
        state={{ from: `${location.pathname}${location.search}` }}
        replace
      />
    )
  }

  return children
}

// Thành phần bảo vệ route cho Admin & CSKH (CSKH chỉ được vào /admin/chat)
const AdminRoute = ({ children }) => {
  const { currentUser, loading } = useAuth()
  const location = useLocation()

  if (loading) return null

  const isAdmin = Boolean(currentUser?.la_admin)
  const isCSKH = currentUser?.vai_tro === 'CSKH'

  if (!currentUser || (!isAdmin && !isCSKH)) {
    return <Navigate to="/login" replace />
  }

  if (isCSKH && !location.pathname.startsWith('/admin/chat')) {
    return <Navigate to="/admin/chat" replace />
  }

  return children
}

// Thành phần bảo vệ route Công khai (Đã đăng nhập thì không vào Login/Register nữa)
const PublicRoute = ({ children }) => {
  const { currentUser, loading } = useAuth()
  const location = useLocation()

  if (loading) return null

  if (currentUser) {
    const dest = currentUser.la_admin
      ? '/admin'
      : currentUser.vai_tro === 'CSKH'
        ? '/admin/chat'
        : location.state?.from || '/'
    return <Navigate to={dest} replace />
  }
  return children
}

function HomePage() {
  return (
    <main className="flex-1">
      <Hero />
      <Categories />
      <FeaturedProducts />
      <CareGuide />
      <Blog />
      <Testimonials />
    </main>
  )
}

function App() {
  const [isOrdersOpen, setIsOrdersOpen] = useState(false)
  const [isProfileOpen, setIsProfileOpen] = useState(false)
  const location = useLocation()

  // Tự động mở Modal đơn hàng nếu được chuyển hướng từ Checkout
  useEffect(() => {
    if (location.state?.openOrders) {
      setIsOrdersOpen(true)
      window.history.replaceState({}, document.title)
    }
  }, [location.state])

  const isAdminPath = location.pathname.startsWith('/admin')
  const isAuthPath = location.pathname === '/login' || location.pathname === '/register'
  const hideHeaderFooter = isAdminPath || isAuthPath

  return (
    <MotionConfig reducedMotion="user">
      <div
        className={
          isAdminPath
            ? 'app'
            : 'app min-h-screen flex flex-col bg-surface text-on-surface font-body antialiased selection:bg-primary-container selection:text-on-primary-container'
        }
      >
        <ScrollManager />
        {!hideHeaderFooter && (
          <Header
            onOpenOrders={() => setIsOrdersOpen(true)}
            onOpenProfile={() => setIsProfileOpen(true)}
          />
        )}
        {!hideHeaderFooter && <CartDrawer />}
        {!hideHeaderFooter && <Chatbot />}
        {!hideHeaderFooter && <SupportChatModal />}

        <Motion.div
          key={isAdminPath ? 'admin-shell' : location.pathname}
          initial={isAdminPath ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18, ease: 'easeOut' }}
          className={isAdminPath ? undefined : 'flex-1 flex flex-col'}
        >
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/shop" element={<Shop />} />
            <Route path="/products" element={<Products />} />
            <Route path="/products/:id" element={<ProductDetail />} />
            <Route path="/checkout" element={<UserRoute><Checkout /></UserRoute>} />
            <Route path="/my-orders" element={<UserRoute><MyOrders /></UserRoute>} />
            <Route path="/tra-cuu-don-hang" element={<OrderTracking />} />
            <Route path="/profile" element={<UserRoute><Profile /></UserRoute>} />
            <Route path="/ho-tro" element={<Support />} />
            <Route path="/about" element={<AboutUs />} />
            <Route path="/about-us" element={<Navigate to="/about" replace />} />
            <Route path="/contact" element={<Contact />} />
            <Route path="/all-reviews" element={<AllReviews />} />
            <Route path="/chinh-sach-bao-mat" element={<PrivacyPolicy />} />

            <Route path="/login" element={<PublicRoute><Login /></PublicRoute>} />
            <Route path="/register" element={<PublicRoute><Register /></PublicRoute>} />

            <Route path="/admin" element={<AdminRoute><AdminLayout /></AdminRoute>}>
              <Route index element={<Navigate to="/admin/dashboard" replace />} />
              <Route path="dashboard" element={<Dashboard />} />
              <Route path="products" element={<ProductManager />} />
              <Route path="blogs" element={<BlogManager />} />
              <Route path="orders" element={<OrderManager />} />
              <Route path="vouchers" element={<VoucherManager />} />
              <Route path="finance" element={<FinanceManager />} />
              <Route path="inventory" element={<InventoryManager />} />
              <Route path="suppliers" element={<SupplierManager />} />
              <Route path="users" element={<UserManager />} />
              <Route path="reviews" element={<ReviewManager />} />
              <Route path="experts" element={<ExpertManager />} />
              <Route path="feedbacks" element={<FeedbackManager />} />
              <Route path="chat" element={<ChatManager />} />
              <Route path="config">
                <Route index element={<Navigate to="/admin/config/payment" replace />} />
                <Route path="payment" element={<PaymentConfig />} />
                <Route path="accounts" element={<AccountConfig />} />
              </Route>
              <Route path="bug-reports" element={<BugReportManager />} />
            </Route>

            <Route path="*" element={<NotFound />} />
          </Routes>
        </Motion.div>

        {!hideHeaderFooter && <Footer />}
        <ToastContainer />
        <ConfirmModalHost />

        <MyOrdersModal
          isOpen={isOrdersOpen}
          onClose={() => setIsOrdersOpen(false)}
        />
        <UserProfileModal
          isOpen={isProfileOpen}
          onClose={() => setIsProfileOpen(false)}
        />
      </div>
    </MotionConfig>
  )
}

export default App
