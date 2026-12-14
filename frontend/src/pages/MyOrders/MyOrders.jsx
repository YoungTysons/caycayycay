import { API_ORIGIN } from '../../config'
import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { FiPackage, FiClock, FiChevronRight, FiMapPin, FiBell, FiSend, FiCloud } from 'react-icons/fi'
import { useAuth } from '../../context/AuthContext'
import { useCart } from '../../context/CartContext'
import { showToast } from '../../components/Toast/Toast'
import './MyOrders.css'

const API = `${API_ORIGIN}/api`

function formatDateVN(val) {
  if (!val) return ''
  const s = String(val).slice(0, 10)
  const [y, m, d] = s.split('-')
  return d && m && y ? `${d}/${m}/${y}` : s
}

function MyOrders() {
  const [orders, setOrders] = useState([])
  const [careSchedules, setCareSchedules] = useState([])
  const [weatherByOrder, setWeatherByOrder] = useState({})
  const [busyOrderId, setBusyOrderId] = useState(null)
  const [testingScheduleId, setTestingScheduleId] = useState(null)
  const [loading, setLoading] = useState(true)
  const { currentUser } = useAuth()
  const { clearCart } = useCart()
  const navigate = useNavigate()

  const loadOrdersAndCare = useCallback(async () => {
    const token = sessionStorage.getItem('token')
    if (!token) return
    setLoading(true)
    try {
      const [ordersRes, careRes] = await Promise.all([
        fetch(`${API}/don-hang/my-orders`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch(`${API}/care-schedules/my?withWeather=1`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
      ])

      const ordersData = await ordersRes.json()
      if (!ordersRes.ok) {
        showToast(ordersData?.message || 'Không thể tải danh sách đơn hàng', 'error')
        setOrders([])
      } else {
        setOrders(Array.isArray(ordersData) ? ordersData : [])
      }

      if (careRes.ok) {
        const careData = await careRes.json()
        setCareSchedules(Array.isArray(careData.schedules) ? careData.schedules : [])
        setWeatherByOrder(careData.weatherByOrder || {})
      }
    } catch (err) {
      console.error('Error fetching orders:', err)
      showToast('Lỗi kết nối khi tải đơn hàng', 'error')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const queryParams = new URLSearchParams(window.location.search)
    if (queryParams.get('status') === 'PAID') {
      window.history.replaceState({}, document.title, window.location.pathname)
      clearCart()
      showToast({
        type: 'success',
        title: 'Thanh toán thành công!',
        message: 'Cảm ơn bạn đã mua hàng tại Aether Plant Shop.',
        duration: 4500,
      })
    }

    if (currentUser) {
      loadOrdersAndCare()
      window.addEventListener('focus', loadOrdersAndCare)
      return () => window.removeEventListener('focus', loadOrdersAndCare)
    } else {
      navigate('/login')
    }
  }, [currentUser, navigate, clearCart, loadOrdersAndCare])

  const handleToggleOrderCare = async (orderId) => {
    setBusyOrderId(orderId)
    try {
      const token = sessionStorage.getItem('token')
      const res = await fetch(`${API}/care-schedules/order/${orderId}/toggle`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.message || 'Không thể cập nhật lịch nhắc!')

      showToast({ type: 'success', title: 'Lịch chăm sóc cây', message: data.message })
      await loadOrdersAndCare()
    } catch (err) {
      showToast({ type: 'error', title: 'Lỗi', message: err.message })
    } finally {
      setBusyOrderId(null)
    }
  }

  const handleTestCareEmail = async (scheduleId) => {
    setTestingScheduleId(scheduleId)
    try {
      const token = sessionStorage.getItem('token')
      const res = await fetch(`${API}/care-schedules/${scheduleId}/test-email`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.message || 'Không thể gửi email thử!')

      showToast({
        type: 'success',
        title: 'Đã chạy trợ lý thời tiết & chăm sóc',
        message: data.detail?.advice || data.message,
        duration: 6000,
      })
      await loadOrdersAndCare()
    } catch (err) {
      showToast({ type: 'error', title: 'Lỗi', message: err.message })
    } finally {
      setTestingScheduleId(null)
    }
  }

  const formatVND = (n) => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(n)

  if (loading) {
    return (
      <div className="loading-screen flex flex-col items-center justify-center gap-3 min-h-[60vh]">
        <span className="w-8 h-8 rounded-full border-2 border-primary border-t-transparent animate-spin" />
        <span>Đang tải đơn hàng...</span>
      </div>
    )
  }

  return (
    <div className="my-orders-page">
      <div className="orders-container">
        <header className="orders-header">
          <div className="title-area">
            <FiPackage className="main-icon" />
            <div>
              <h1>Lịch sử đơn hàng</h1>
              <p>Theo dõi đơn hàng và lịch nhắc chăm sóc cây theo thời tiết</p>
            </div>
          </div>
          <button className="back-home-btn" onClick={() => navigate('/products')}>
            Tiếp tục mua sắm
          </button>
        </header>

        {orders.length === 0 ? (
          <div className="empty-orders">
            <FiPackage size={80} />
            <h2>Bạn chưa có đơn hàng nào</h2>
            <p>Hãy khám phá các sản phẩm tuyệt vời của chúng tôi!</p>
            <button onClick={() => navigate('/products')}>Đến cửa hàng ngay</button>
          </div>
        ) : (
          <div className="orders-list">
            {orders.map((order) => {
              const orderSchedules = careSchedules.filter((s) => Number(s.id_don_hang) === Number(order.id))
              const hasActiveCare = orderSchedules.some((s) => Boolean(s.trang_thai))
              const isCareCancelled =
                order.trang_thai_don_hang === 'Đã hủy' || order.trang_thai_don_hang === 'Thanh toán thất bại'
              const weather = weatherByOrder[order.id]

              return (
                <div key={order.id} className="order-card-v3">
                  <div className="order-id-section">
                    <span className="order-tag" style={{ fontFamily: 'monospace' }}>
                      {order.ma_don_hang || `Đơn hàng #${order.id.toString().padStart(3, '0')}`}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={() => navigate(`/tra-cuu-don-hang?code=${encodeURIComponent(order.ma_don_hang || order.id)}`)}
                        style={{
                          padding: '4px 10px',
                          borderRadius: '999px',
                          border: '1px solid #cbd5e1',
                          background: '#ffffff',
                          color: '#1B4332',
                          fontSize: '12px',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Theo dõi / Đổi trả
                      </button>
                      <span className={`status-pill ${order.trang_thai_don_hang.replace(/\s+/g, '-').toLowerCase()}`}>
                        {order.trang_thai_don_hang}
                      </span>
                    </div>
                  </div>

                  <div className="order-details-grid">
                    <div className="detail-item">
                      <FiClock />
                      <span>
                        Ngày đặt:{' '}
                        {new Date(order.ngay_dat).toLocaleString('vi-VN', {
                          hour: '2-digit',
                          minute: '2-digit',
                          day: '2-digit',
                          month: '2-digit',
                          year: 'numeric',
                        })}
                      </span>
                    </div>
                    <div className="detail-item">
                      <FiMapPin />
                      <span className="addr-text">{order.dia_chi_giao_hang}</span>
                    </div>
                  </div>

                  {!isCareCancelled && (
                    <div
                      style={{
                        marginTop: '14px',
                        padding: '12px 14px',
                        borderRadius: '12px',
                        background: hasActiveCare ? '#F0F7F2' : '#F8FAFC',
                        border: `1px solid ${hasActiveCare ? '#B7E4C7' : '#E2E8F0'}`,
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '12px',
                          flexWrap: 'wrap',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', fontWeight: 600, color: '#1B4332' }}>
                          <FiBell size={15} />
                          <span>
                            Trợ lý nhắc chăm sóc cây qua Gmail:{' '}
                            <strong style={{ color: hasActiveCare ? '#15803d' : '#64748b' }}>
                              {hasActiveCare ? 'Đang bật (07:00 hàng ngày)' : 'Đang tắt'}
                            </strong>
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={busyOrderId === order.id}
                          onClick={() => handleToggleOrderCare(order.id)}
                          style={{
                            padding: '6px 14px',
                            borderRadius: '999px',
                            border: '1px solid #1B4332',
                            background: hasActiveCare ? '#FFFFFF' : '#1B4332',
                            color: hasActiveCare ? '#1B4332' : '#FFFFFF',
                            fontSize: '12px',
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          {busyOrderId === order.id
                            ? 'Đang cập nhật...'
                            : hasActiveCare
                              ? 'Tắt thông báo'
                              : 'Bật nhận lịch tưới'}
                        </button>
                      </div>

                      {weather && (
                        <div
                          style={{
                            marginTop: '8px',
                            fontSize: '12px',
                            color: '#1e40af',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                          }}
                        >
                          <FiCloud size={14} />
                          <span>
                            Thời tiết {weather.locationLabel}: {weather.description}, {weather.tempMin}°C–{weather.tempMax}°C, ẩm {weather.humidity}%
                          </span>
                        </div>
                      )}

                      {orderSchedules.length > 0 && (
                        <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                          {orderSchedules.map((s) => (
                            <div
                              key={s.id}
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                gap: '10px',
                                flexWrap: 'wrap',
                                padding: '8px 10px',
                                borderRadius: '8px',
                                background: '#FFFFFF',
                                border: '1px solid #E5E7EB',
                                fontSize: '12px',
                              }}
                            >
                              <div>
                                <strong style={{ color: '#1B4332' }}>🌱 {s.ten_san_pham}</strong>{' '}
                                <span style={{ color: '#6b7280' }}>({s.nhom_cay} · chu kỳ {s.tan_suat_ngay} ngày)</span>
                                <div style={{ color: '#4b5563', marginTop: '2px' }}>
                                  Nhắc tiếp theo: <strong>{formatDateVN(s.ngay_nhac_tiep_theo)}</strong>
                                  {s.ghi_chu_thoi_tiet ? ` · ${s.ghi_chu_thoi_tiet}` : ''}
                                </div>
                              </div>
                              {Boolean(s.trang_thai) && (
                                <button
                                  type="button"
                                  disabled={testingScheduleId === s.id}
                                  onClick={() => handleTestCareEmail(s.id)}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    padding: '5px 10px',
                                    borderRadius: '999px',
                                    border: '1px solid #40916C',
                                    background: '#ECFDF5',
                                    color: '#1B4332',
                                    fontSize: '11px',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                  }}
                                >
                                  <FiSend size={12} />
                                  {testingScheduleId === s.id ? 'Đang gửi...' : 'Gửi nhắc thử ngay'}
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="order-footer-v3">
                    <div className="total-info">
                      <p>Tổng thanh toán</p>
                      <span className="price">{formatVND(order.tong_tien_hang)}</span>
                    </div>
                    <button className="view-detail-btn" onClick={() => navigate('/products')}>
                      Mua lại <FiChevronRight />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

export default MyOrders
