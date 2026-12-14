import { useState, useEffect } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { useCart } from '../../context/CartContext'
import { API_BASE } from '../../config'
import { formatVND, getImageUrl } from '../../utils/format'
import { validateShippingAddress } from '../../utils/addressValidator'
import { showToast } from '../../components/Toast/Toast'
import { showConfirm } from '../../components/ConfirmModal/ConfirmModal'
import Icon from '../../components/Icon/Icon'

const SHIPPING_METHODS = [
  { id: 1, name: 'Giao hàng tiêu chuẩn', cost: 15000, desc: 'Dự kiến nhận: 3–5 ngày' },
  { id: 2, name: 'Giao hàng nhanh', cost: 35000, desc: 'Dự kiến nhận: 1–2 ngày' },
  { id: 3, name: 'Hỏa tốc (2H)', cost: 55000, desc: 'Nhận hàng ngay trong 2 giờ' },
]

function Checkout() {
  const navigate = useNavigate()
  const { currentUser } = useAuth()
  const { cartItems, cartTotal, updateQuantity, removeItem, clearCart } = useCart()

  const [loading, setLoading] = useState(false)
  const [selectedAddress, setSelectedAddress] = useState(null)
  const [allAddresses, setAllAddresses] = useState([])
  const [showAddressList, setShowAddressList] = useState(false)
  const [isAddingNew, setIsAddingNew] = useState(false)
  const [editingAddressId, setEditingAddressId] = useState(null)

  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [customerAddress, setCustomerAddress] = useState('')
  const [careNote, setCareNote] = useState('')

  const [voucherCode, setVoucherCode] = useState('')
  const [appliedVoucher, setAppliedVoucher] = useState(null)
  const [availableVouchers, setAvailableVouchers] = useState([])
  const [showVoucherModal, setShowVoucherModal] = useState(false)
  const [showVoucherDropdown, setShowVoucherDropdown] = useState(false)

  const [showQRModal, setShowQRModal] = useState(false)
  const [timeLeft, setTimeLeft] = useState(180)
  const [paymentOrderId, setPaymentOrderId] = useState(null)
  const [paymentOrderCode, setPaymentOrderCode] = useState('')
  const [addressError, setAddressError] = useState('')
  const [bankInfo, setBankInfo] = useState(null)

  const [newAddr, setNewAddr] = useState({
    ho_ten: '',
    so_dien_thoai: '',
    tinh: '',
    huyen: '',
    xa: '',
    chi_tiet: '',
  })

  const [provinces, setProvinces] = useState([])
  const [districts, setDistricts] = useState([])
  const [wards, setWards] = useState([])

  const [selectedShipping, setSelectedShipping] = useState(SHIPPING_METHODS[0])
  const [showShippingModal, setShowShippingModal] = useState(false)
  const [paymentMethod, setPaymentMethod] = useState('COD')
  const [enableCareAlerts, setEnableCareAlerts] = useState(false)

  useEffect(() => {
    fetch('https://provinces.open-api.vn/api/p/')
      .then((res) => res.json())
      .then((data) => setProvinces(Array.isArray(data) ? data : []))
      .catch(() => {})
  }, [])

  const handleProvinceChange = (e) => {
    const val = e.target.value
    setNewAddr({ ...newAddr, tinh: val, huyen: '', xa: '' })
    const province = provinces.find((p) => p.name === val)
    if (province) {
      fetch(`https://provinces.open-api.vn/api/p/${province.code}?depth=2`)
        .then((res) => res.json())
        .then((data) => setDistricts(data.districts || []))
        .catch(() => {})
    }
  }

  const handleDistrictChange = (e) => {
    const val = e.target.value
    setNewAddr({ ...newAddr, huyen: val, xa: '' })
    const district = districts.find((d) => d.name === val)
    if (district) {
      fetch(`https://provinces.open-api.vn/api/d/${district.code}?depth=2`)
        .then((res) => res.json())
        .then((data) => setWards(data.wards || []))
        .catch(() => {})
    }
  }

  const fetchBankInfo = async () => {
    try {
      const res = await fetch(`${API_BASE}/don-hang/bank-info`)
      const data = await res.json()
      if (res.ok) setBankInfo(data)
    } catch {
      console.log('Error fetching bank info')
    }
  }

  const fetchVouchers = async () => {
    try {
      const res = await fetch(`${API_BASE}/don-hang/vouchers`)
      const data = await res.json()
      if (res.ok) setAvailableVouchers(Array.isArray(data) ? data : [])
    } catch {
      console.log('Error fetching vouchers')
    }
  }

  const fetchCheckoutData = async () => {
    try {
      const token = sessionStorage.getItem('token')
      const res = await fetch(`${API_BASE}/don-hang/checkout-data?userId=${currentUser?.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()

      const rawUserAddr = data.user?.dia_chi || ''
      const userAddrCheck = validateShippingAddress(rawUserAddr)
      const fallback = {
        ho_ten: data.user?.ho_ten || currentUser?.ho_ten || '',
        so_dien_thoai: data.user?.so_dien_thoai || currentUser?.so_dien_thoai || '',
        dia_chi: userAddrCheck.valid ? userAddrCheck.normalized : '',
      }
      setSelectedAddress(fallback)
      setAllAddresses(Array.isArray(data.addresses) && data.addresses.length > 0 ? data.addresses : [fallback])
      setCustomerName((prev) => prev || fallback.ho_ten)
      setCustomerPhone((prev) => prev || fallback.so_dien_thoai)
      setCustomerAddress((prev) => prev || fallback.dia_chi)
    } catch (err) {
      console.error('Lỗi tải dữ liệu checkout:', err)
    }
  }

  useEffect(() => {
    if (currentUser?.id) {
      fetchCheckoutData()
    }
    fetchVouchers()
    fetchBankInfo()
  }, [currentUser])

  const selectSavedAddress = (addr) => {
    setSelectedAddress(addr)
    setCustomerName(addr.ho_ten || '')
    setCustomerPhone(addr.so_dien_thoai || '')
    setCustomerAddress(addr.dia_chi || '')
    setShowAddressList(false)
  }

  const handleAddNewAddress = async () => {
    if (
      !newAddr.ho_ten.trim() ||
      !newAddr.so_dien_thoai.trim() ||
      !newAddr.tinh.trim() ||
      !newAddr.huyen.trim() ||
      !newAddr.xa.trim() ||
      !newAddr.chi_tiet.trim()
    ) {
      showToast('Vui lòng điền đầy đủ tất cả các trường thông tin!', 'error')
      return
    }

    if (newAddr.ho_ten.trim().length < 2) {
      showToast('Họ tên không hợp lệ!', 'error')
      return
    }

    const rawPhone = newAddr.so_dien_thoai.replace(/\s/g, '')
    const vnfRegex = /((09|03|07|08|05)+([0-9]{8})\b)/g
    if (!vnfRegex.test(rawPhone)) {
      showToast('Số điện thoại không đúng định dạng Việt Nam!', 'error')
      return
    }

    const fullAddress = `${newAddr.chi_tiet}, ${newAddr.xa}, ${newAddr.huyen}, ${newAddr.tinh}`

    try {
      const url = editingAddressId
        ? `${API_BASE}/nguoi-dung/addresses/${editingAddressId}`
        : `${API_BASE}/nguoi-dung/addresses`
      const method = editingAddressId ? 'PUT' : 'POST'

      const res = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionStorage.getItem('token')}`,
        },
        body: JSON.stringify({
          ho_ten: newAddr.ho_ten,
          so_dien_thoai: newAddr.so_dien_thoai,
          dia_chi: fullAddress,
          userId: currentUser?.id,
        }),
      })
      if (res.ok) {
        await fetchCheckoutData()
        setCustomerName(newAddr.ho_ten)
        setCustomerPhone(newAddr.so_dien_thoai)
        setCustomerAddress(fullAddress)
        showToast('Lưu địa chỉ thành công!')
        setIsAddingNew(false)
        setEditingAddressId(null)
        setNewAddr({ ho_ten: '', so_dien_thoai: '', tinh: '', huyen: '', xa: '', chi_tiet: '' })
      }
    } catch {
      showToast('Lỗi kết nối server!', 'error')
    }
  }

  const handleDeleteAddress = async (id, e) => {
    e.stopPropagation()
    const ok = await showConfirm({
      title: 'Xóa địa chỉ giao hàng',
      message: 'Bạn có chắc chắn muốn xóa địa chỉ này khỏi sổ địa chỉ?',
      confirmText: 'Xóa địa chỉ',
      cancelText: 'Giữ lại',
      variant: 'danger',
    })
    if (!ok) return
    try {
      const res = await fetch(`${API_BASE}/nguoi-dung/addresses/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${sessionStorage.getItem('token')}` },
      })
      if (res.ok) {
        fetchCheckoutData()
        showToast('Đã xóa địa chỉ thành công!', 'success')
      } else {
        showToast('Không thể xóa địa chỉ này!', 'error')
      }
    } catch {
      showToast('Lỗi khi xóa địa chỉ', 'error')
    }
  }

  const handleEditClick = (addr, e) => {
    e.stopPropagation()
    const parts = (addr.dia_chi || '').split(', ')
    setNewAddr({
      ho_ten: addr.ho_ten || '',
      so_dien_thoai: addr.so_dien_thoai || '',
      chi_tiet: parts[0] || '',
      xa: parts[1] || '',
      huyen: parts[2] || '',
      tinh: parts[3] || '',
    })
    setEditingAddressId(addr.id)
    setIsAddingNew(true)
  }

  const handleApplyVoucher = async () => {
    if (!voucherCode.trim()) return
    try {
      const res = await fetch(
        `${API_BASE}/don-hang/check-voucher?code=${voucherCode}&totalAmount=${cartTotal}`
      )
      const data = await res.json()
      if (res.ok) {
        setAppliedVoucher(data)
        showToast(`Áp dụng mã ${data.ma_voucher || voucherCode} thành công!`)
      } else {
        showToast(data.message || 'Mã giảm giá không hợp lệ', 'error')
        setAppliedVoucher(null)
      }
    } catch {
      showToast('Lỗi hệ thống khi kiểm tra mã!', 'error')
    }
  }

  const calculateDiscount = () => {
    if (!appliedVoucher) return 0
    const isPercent =
      appliedVoucher.loai_giam_gia === 'PhanTram' || appliedVoucher.loai_voucher === 'percentage'
    if (isPercent) {
      const raw = (cartTotal * Number(appliedVoucher.gia_tri || 0)) / 100
      const cap = Number(appliedVoucher.giam_toi_da || 0)
      return cap > 0 ? Math.min(raw, cap) : raw
    }
    return Number(appliedVoucher.gia_tri || 0)
  }

  const discountAmount = calculateDiscount()
  const finalTotal = Math.max(0, cartTotal + (selectedShipping?.cost || 0) - discountAmount)

  // Countdown VietQR
  useEffect(() => {
    let timer
    if (showQRModal && timeLeft > 0) {
      timer = setInterval(() => {
        setTimeLeft((prev) => prev - 1)
      }, 1000)
    }

    if (timeLeft === 0 && showQRModal) {
      fetch(`${API_BASE}/don-hang/payment-failed/${paymentOrderId}`, { method: 'POST' }).catch(
        (err) => console.error('Lỗi báo thất bại:', err)
      )
      showToast({
        type: 'warning',
        title: 'Hết thời gian thanh toán',
        message: 'Giao dịch đã hết hạn thanh toán (10 phút). Trạng thái: Thanh toán thất bại.',
        duration: 5500,
      })
      setShowQRModal(false)
    }

    return () => {
      if (timer) clearInterval(timer)
    }
  }, [showQRModal, timeLeft, paymentOrderId])

  // Polling kiểm tra thanh toán
  useEffect(() => {
    let pollInterval
    if (showQRModal && paymentOrderId) {
      pollInterval = setInterval(async () => {
        try {
          const res = await fetch(`${API_BASE}/don-hang/status/${paymentOrderId}`)
          const data = await res.json()
          if (data.trang_thai === 'Chờ xác nhận' || data.status === 'Paid') {
            setShowQRModal(false)
            showToast({
              type: 'success',
              title: 'Thanh toán thành công!',
              message: 'Đơn hàng đang được chờ xác nhận.',
              duration: 4500,
            })
            clearCart()
            navigate('/my-orders')
          }
        } catch (err) {
          console.error('Lỗi kiểm tra thanh toán:', err)
        }
      }, 3000)
    }

    return () => {
      if (pollInterval) clearInterval(pollInterval)
    }
  }, [showQRModal, paymentOrderId, clearCart, navigate])

  const handleSubmit = async (e) => {
    if (e) e.preventDefault()

    const resolvedAddress =
      customerAddress.trim() ||
      (typeof selectedAddress === 'object' ? selectedAddress?.dia_chi : selectedAddress) ||
      ''

    if (!customerName.trim() || !customerPhone.trim() || !resolvedAddress) {
      showToast('Vui lòng điền đầy đủ họ tên, số điện thoại và địa chỉ giao hàng!', 'error')
      return
    }

    const addrCheck = validateShippingAddress(resolvedAddress)
    if (!addrCheck.valid) {
      setAddressError(addrCheck.message)
      showToast(addrCheck.message, 'error')
      return
    }
    setAddressError('')
    setCustomerAddress(addrCheck.normalized)

    setLoading(true)

    const orderData = {
      cartItems,
      totalAmount: finalTotal,
      ho_ten: customerName.trim(),
      so_dien_thoai: customerPhone.trim(),
      dia_chi: addrCheck.normalized,
      phuong_thuc_thanh_toan: paymentMethod,
      nhan_thong_bao_cham_soc: enableCareAlerts,
    }

    try {
      const res = await fetch(`${API_BASE}/don-hang/checkout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionStorage.getItem('token')}`,
        },
        body: JSON.stringify(orderData),
      })

      const data = await res.json()

      if (res.ok) {
        if (paymentMethod === 'Chuyển khoản') {
          try {
            const payosRes = await fetch(`${API_BASE}/don-hang/create-payment-link`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ orderId: data.orderId }),
            })
            const payosData = await payosRes.json()

            if (payosRes.ok) {
              setPaymentOrderId(data.orderId)
              setPaymentOrderCode(data.ma_don_hang || `#${data.orderId}`)
              setBankInfo(payosData)
              setTimeLeft(600)
              setShowQRModal(true)
            } else {
              showToast(payosData?.message || 'Lỗi tạo link thanh toán PayOS', 'error')
            }
          } catch (err) {
            console.error('Lỗi PayOS:', err)
            showToast('Lỗi kết nối đến cổng thanh toán!', 'error')
          }
          setLoading(false)
        } else {
          const emailInfo = data.emailNotification
          const deliveryInfo = emailInfo?.estimatedDeliveryDate
            ? ` Dự kiến giao: ${emailInfo.estimatedDeliveryDate}. Đã gửi Gmail xác nhận tới ${emailInfo.email || 'email của bạn'}.`
            : ''
          const orderCodeStr = data.ma_don_hang ? ` Mã đơn: ${data.ma_don_hang}.` : ''
          showToast(`Đặt hàng thành công!${orderCodeStr}${deliveryInfo}`)
          clearCart()
          navigate('/my-orders')
        }
      } else {
        showToast(data.message || 'Lỗi xử lý đơn hàng!', 'error')
        setLoading(false)
      }
    } catch (err) {
      console.error('Submit Error:', err)
      showToast('Lỗi kết nối hoặc hệ thống!', 'error')
      setLoading(false)
    }
  }

  const formatTimer = (seconds) => {
    const m = Math.floor(seconds / 60)
    const s = seconds % 60
    return `${m}:${s < 10 ? '0' : ''}${s}`
  }

  const totalUnits = cartItems.reduce((sum, item) => sum + item.quantity, 0)

  if (cartItems.length === 0) {
    return (
      <main className="flex-1 max-w-7xl w-full mx-auto px-gutter-md lg:px-page-margin py-20 text-center flex flex-col items-center gap-4">
        <div className="w-16 h-16 rounded-full bg-secondary-container text-primary flex items-center justify-center">
          <Icon name="shopping_bag" className="text-[32px]" />
        </div>
        <h1 className="font-headline text-headline-lg text-primary">
          Giỏ hàng của bạn đang trống
        </h1>
        <p className="font-body text-body-md text-on-surface-variant max-w-md">
          Vui lòng thêm sản phẩm vào giỏ hàng trước khi tiến hành thanh toán.
        </p>
        <Link
          to="/products"
          className="px-6 py-3 rounded-full bg-primary text-on-primary hover:bg-secondary font-label text-label-lg transition-colors"
        >
          Khám Phá Cây Cảnh
        </Link>
      </main>
    )
  }

  return (
    <main className="flex-1">
      <div className="max-w-7xl mx-auto px-gutter-md lg:px-page-margin py-8 lg:py-12">
        {/* Page Heading & Back Link */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 mb-8 border-b border-outline-variant">
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => navigate('/products')}
              className="inline-flex items-center gap-1.5 text-label-lg font-label text-primary hover:text-secondary w-fit"
            >
              <Icon name="arrow_back" className="text-[18px]" />
              <span>Tiếp tục mua sắm</span>
            </button>
            <h1 className="font-display text-headline-lg-mobile lg:text-headline-lg text-primary">
              Giỏ Hàng &amp; Thanh Toán
            </h1>
          </div>
          <span className="font-body text-body-md text-on-surface-variant tabular-nums">
            {cartItems.length} loại sản phẩm ({totalUnits} chậu)
          </span>
        </div>

        {/* 2-Column Checkout Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
          {/* Left Column */}
          <div className="lg:col-span-7 flex flex-col gap-8">
            {/* Cart Items List */}
            <section
              aria-labelledby="heading-cart-items"
              className="bg-surface-container-lowest border border-outline-variant rounded-xl p-5 sm:p-6 flex flex-col gap-5"
            >
              <h2 id="heading-cart-items" className="font-headline text-headline-md text-on-surface">
                Chi Tiết Đơn Hàng
              </h2>

              <div className="divide-y divide-outline-variant">
                {cartItems.map((item) => (
                  <article
                    key={item.id}
                    className="py-5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center gap-4"
                  >
                    <div className="w-24 h-24 rounded-md overflow-hidden border border-outline-variant bg-surface-container-low shrink-0">
                      <img
                        src={getImageUrl(item.anh_bia)}
                        alt={item.ten_san_pham}
                        className="w-full h-full object-cover"
                      />
                    </div>

                    <div className="flex-1 min-w-0 flex flex-col gap-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-title text-title-md text-on-surface">
                          {item.ten_san_pham}
                        </h3>
                        <button
                          type="button"
                          onClick={() => removeItem(item.id)}
                          aria-label={`Xóa ${item.ten_san_pham} khỏi giỏ hàng`}
                          className="text-on-surface-variant hover:text-error p-1 rounded-[8px] transition-colors"
                        >
                          <Icon name="delete_outline" className="text-[20px]" />
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {item.chat_lieu_chau && (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-surface-container text-on-surface-variant text-label-md font-label">
                            {item.chat_lieu_chau}
                          </span>
                        )}
                        {item.ma_sku && (
                          <span className="font-mono text-mono-sm text-on-surface-variant">
                            SKU: {item.ma_sku}
                          </span>
                        )}
                      </div>

                      <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-baseline gap-1.5 tabular-nums">
                          <span className="font-body text-body-md text-on-surface-variant">
                            Đơn giá:
                          </span>
                          <span className="font-label text-label-lg text-on-surface">
                            {formatVND(item.gia_ban)}
                          </span>
                        </div>

                        <div className="flex items-center gap-4">
                          <div className="inline-flex items-center border border-outline-variant bg-surface rounded-full px-1.5 py-0.5">
                            <button
                              type="button"
                              aria-label={`Giảm số lượng ${item.ten_san_pham}`}
                              disabled={item.quantity <= 1}
                              onClick={() => updateQuantity(item.id, -1)}
                              className="w-7 h-7 rounded-full inline-flex items-center justify-center text-on-surface hover:bg-surface-container-low disabled:opacity-40"
                            >
                              <Icon name="remove" className="text-[16px]" />
                            </button>
                            <span className="font-label text-label-lg text-on-surface tabular-nums px-2.5">
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              aria-label={`Tăng số lượng ${item.ten_san_pham}`}
                              onClick={() => updateQuantity(item.id, 1)}
                              className="w-7 h-7 rounded-full inline-flex items-center justify-center text-on-surface hover:bg-surface-container-low"
                            >
                              <Icon name="add" className="text-[16px]" />
                            </button>
                          </div>

                          <span className="font-title text-title-md text-primary tabular-nums min-w-[96px] text-right">
                            {formatVND(item.gia_ban * item.quantity)}
                          </span>
                        </div>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </section>

            {/* Shipping Info Form */}
            <section
              aria-labelledby="heading-shipping"
              className="bg-surface-container-lowest border border-outline-variant rounded-xl p-5 sm:p-6 flex flex-col gap-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 id="heading-shipping" className="font-headline text-headline-md text-on-surface">
                  Thông Tin Giao Hàng
                </h2>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setShowAddressList(true)}
                    className="font-label text-label-lg text-primary hover:text-secondary underline underline-offset-4"
                  >
                    Sổ địa chỉ
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('/profile')}
                    className="font-label text-label-lg text-on-surface-variant hover:text-primary"
                  >
                    Cập nhật hồ sơ
                  </button>
                </div>
              </div>

              <form id="checkout-form" onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="customer-name" className="font-label text-label-lg text-on-surface">
                    Họ tên
                  </label>
                  <input
                    id="customer-name"
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Nhập họ và tên người nhận"
                    className="rounded-[8px] border border-outline-variant bg-surface text-body-md text-on-surface px-3.5 py-2.5 focus:border-primary focus:ring-primary"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="customer-phone" className="font-label text-label-lg text-on-surface">
                    Số điện thoại
                  </label>
                  <input
                    id="customer-phone"
                    type="tel"
                    required
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="Ví dụ: 0909 123 456"
                    className="rounded-[8px] border border-outline-variant bg-surface text-body-md text-on-surface px-3.5 py-2.5 focus:border-primary focus:ring-primary tabular-nums"
                  />
                </div>

                <div className="sm:col-span-2 flex flex-col gap-1.5">
                  <label htmlFor="customer-address" className="font-label text-label-lg text-on-surface">
                    Địa chỉ giao hàng
                  </label>
                  <input
                    id="customer-address"
                    type="text"
                    required
                    value={customerAddress}
                    onChange={(e) => {
                      setCustomerAddress(e.target.value)
                      if (addressError) setAddressError('')
                    }}
                    onBlur={(e) => {
                      const val = e.target.value
                      if (!val.trim()) return
                      const check = validateShippingAddress(val)
                      setCustomerAddress(check.normalized)
                      setAddressError(check.valid ? '' : check.message)
                    }}
                    placeholder="Số nhà/tên đường, Phường/Xã, Quận/Huyện, Tỉnh/TP"
                    className={`rounded-[8px] border bg-surface text-body-md text-on-surface px-3.5 py-2.5 focus:ring-primary ${
                      addressError
                        ? 'border-red-500 focus:border-red-500'
                        : 'border-outline-variant focus:border-primary'
                    }`}
                  />
                  {addressError ? (
                    <span className="text-xs text-red-600">{addressError}</span>
                  ) : (
                    <span className="text-xs text-on-surface-variant">
                      Định dạng chuẩn: Số nhà/tên đường, Phường/Xã, Quận/Huyện, Tỉnh/TP (VD: 123 Hoàng Quốc Việt, Cầu Giấy, Hà Nội)
                    </span>
                  )}
                </div>

                <div className="sm:col-span-2 flex flex-col gap-1.5">
                  <label htmlFor="care-note" className="font-label text-label-lg text-on-surface">
                    Ghi chú chăm sóc/giao cây
                  </label>
                  <textarea
                    id="care-note"
                    rows={2}
                    value={careNote}
                    onChange={(e) => setCareNote(e.target.value)}
                    placeholder="Ví dụ: Giao giờ hành chính, gói kèm thiệp chúc mừng hoặc tư vấn vị trí đặt cây ít nắng..."
                    className="rounded-[8px] border border-outline-variant bg-surface text-body-md text-on-surface px-3.5 py-2.5 focus:border-primary focus:ring-primary"
                  />
                </div>
              </form>

              {/* Shipping method bar */}
              <div className="pt-3 border-t border-outline-variant flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span className="w-10 h-10 rounded-full bg-secondary-container text-primary flex items-center justify-center shrink-0">
                    <Icon name="local_shipping" className="text-[20px]" />
                  </span>
                  <div>
                    <div className="font-title text-title-md text-on-surface">
                      {selectedShipping.name} · {formatVND(selectedShipping.cost)}
                    </div>
                    <div className="font-body text-body-md text-on-surface-variant">
                      {selectedShipping.desc}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowShippingModal(true)}
                  className="px-4 py-2 rounded-full border border-outline-variant hover:border-primary font-label text-label-md text-on-surface transition-colors shrink-0"
                >
                  Đổi đơn vị
                </button>
              </div>
            </section>
          </div>

          {/* Right Column: Order Summary Card */}
          <aside className="lg:col-span-5 lg:sticky lg:top-28">
            <div className="bg-surface-container-lowest border border-outline-variant rounded-xl p-6 flex flex-col gap-6">
              <h2 className="font-headline text-headline-md text-on-surface">
                Tóm Tắt Đơn Hàng
              </h2>

              {/* Voucher input */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <label htmlFor="voucher-input" className="font-label text-label-lg text-on-surface">
                    Mã ưu đãi
                  </label>
                  {availableVouchers.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowVoucherModal(true)}
                      className="font-label text-label-md text-primary hover:underline"
                    >
                      Chọn mã ({availableVouchers.length})
                    </button>
                  )}
                </div>

                <div className="relative flex gap-2">
                  <div className="relative flex-1">
                    <input
                      id="voucher-input"
                      type="text"
                      placeholder="Nhập mã giảm giá..."
                      value={voucherCode}
                      onChange={(e) => setVoucherCode(e.target.value.toUpperCase())}
                      onFocus={() => setShowVoucherDropdown(true)}
                      onBlur={() => setTimeout(() => setShowVoucherDropdown(false), 200)}
                      autoComplete="off"
                      className="w-full rounded-[8px] border border-outline-variant bg-surface text-body-md text-on-surface px-3.5 py-2.5 focus:border-primary focus:ring-primary"
                    />
                    {showVoucherDropdown && availableVouchers.length > 0 && (
                      <div className="absolute left-0 right-0 mt-1 bg-surface-container-lowest border border-outline-variant rounded-lg shadow-xl z-20 max-h-56 overflow-y-auto divide-y divide-outline-variant">
                        {availableVouchers.map((v) => (
                          <button
                            key={v.ma_voucher}
                            type="button"
                            onClick={() => {
                              setVoucherCode(v.ma_voucher)
                              setShowVoucherDropdown(false)
                            }}
                            className="w-full text-left p-3 hover:bg-surface-container-low flex items-center justify-between gap-2"
                          >
                            <span className="font-mono text-label-lg text-primary font-semibold">
                              {v.ma_voucher}
                            </span>
                            <span className="font-body text-label-md text-on-surface-variant">
                              Giảm{' '}
                              {v.loai_giam_gia === 'PhanTram' || v.loai_voucher === 'percentage'
                                ? `${v.gia_tri}%`
                                : formatVND(v.gia_tri)}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleApplyVoucher}
                    disabled={!voucherCode.trim()}
                    className="px-4 py-2.5 rounded-[8px] bg-secondary-container text-primary hover:bg-primary hover:text-on-primary disabled:opacity-50 font-label text-label-lg transition-colors shrink-0"
                  >
                    Áp dụng
                  </button>
                </div>

                {appliedVoucher && (
                  <div className="flex items-center justify-between px-3 py-2 rounded-[8px] bg-secondary-container text-on-secondary-container text-label-md">
                    <span className="flex items-center gap-1.5">
                      <Icon name="check_circle" className="text-[16px]" />
                      Đã áp dụng: <strong>{appliedVoucher.ma_voucher}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setAppliedVoucher(null)
                        setVoucherCode('')
                      }}
                      className="underline hover:text-error"
                    >
                      Gỡ
                    </button>
                  </div>
                )}
              </div>

              {/* Price Breakdown */}
              <div className="flex flex-col gap-3 pb-5 border-b border-outline-variant">
                <div className="flex items-center justify-between tabular-nums">
                  <span className="font-body text-body-md text-on-surface-variant">Tạm tính</span>
                  <span className="font-title text-title-md text-on-surface">
                    {formatVND(cartTotal)}
                  </span>
                </div>
                <div className="flex items-center justify-between tabular-nums">
                  <span className="font-body text-body-md text-on-surface-variant">
                    Phí vận chuyển
                  </span>
                  <span className="font-title text-title-md text-on-surface">
                    {formatVND(selectedShipping?.cost || 0)}
                  </span>
                </div>
                {appliedVoucher && (
                  <div className="flex items-center justify-between tabular-nums text-secondary">
                    <span className="font-body text-body-md">Giảm giá</span>
                    <span className="font-title text-title-md">
                      -{formatVND(discountAmount)}
                    </span>
                  </div>
                )}
                <div className="pt-3 border-t border-outline-variant flex items-baseline justify-between tabular-nums">
                  <span className="font-title text-title-lg text-on-surface">Tổng thanh toán</span>
                  <span className="font-title text-headline-md text-primary">
                    {formatVND(finalTotal)}
                  </span>
                </div>
              </div>

              {/* Payment Method Selection */}
              <fieldset className="flex flex-col gap-3">
                <legend className="font-label text-label-lg text-on-surface mb-1">
                  Phương thức thanh toán
                </legend>

                <label
                  className={`flex items-start gap-3 p-3.5 rounded-lg border cursor-pointer transition-colors ${
                    paymentMethod === 'COD'
                      ? 'border-primary bg-secondary-container'
                      : 'border-outline-variant bg-surface-container-lowest hover:border-primary'
                  }`}
                >
                  <input
                    type="radio"
                    name="payment-method"
                    value="COD"
                    checked={paymentMethod === 'COD'}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                    className="mt-0.5 text-primary focus:ring-primary"
                  />
                  <div className="flex flex-col">
                    <span className="font-label text-label-lg text-on-surface">
                      Thanh toán khi nhận hàng (COD)
                    </span>
                    <span className="font-body text-body-md text-on-surface-variant">
                      Kiểm tra tình trạng cây và chậu trước khi thanh toán.
                    </span>
                  </div>
                </label>

                <label
                  className={`flex items-start gap-3 p-3.5 rounded-lg border cursor-pointer transition-colors ${
                    paymentMethod === 'Chuyển khoản'
                      ? 'border-primary bg-secondary-container'
                      : 'border-outline-variant bg-surface-container-lowest hover:border-primary'
                  }`}
                >
                  <input
                    type="radio"
                    name="payment-method"
                    value="Chuyển khoản"
                    checked={paymentMethod === 'Chuyển khoản'}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                    className="mt-0.5 text-primary focus:ring-primary"
                  />
                  <div className="flex flex-col">
                    <span className="font-label text-label-lg text-on-surface">
                      Chuyển khoản ngân hàng (PayOS)
                    </span>
                    <span className="font-body text-body-md text-on-surface-variant">
                      Quét mã VietQR xác nhận đơn hàng tức thì.
                    </span>
                  </div>
                </label>
              </fieldset>

              {/* Opt-in Lịch chăm sóc cây tự động qua Gmail & Thời tiết */}
              <label
                htmlFor="care-alerts-checkbox"
                className={`flex items-start gap-3 p-4 rounded-xl border cursor-pointer transition-colors ${
                  enableCareAlerts
                    ? 'border-primary bg-primary-container/25'
                    : 'border-outline-variant bg-surface hover:border-primary/60'
                }`}
              >
                <input
                  id="care-alerts-checkbox"
                  type="checkbox"
                  checked={enableCareAlerts}
                  onChange={(e) => setEnableCareAlerts(e.target.checked)}
                  className="mt-1 h-4 w-4 rounded border-outline-variant text-primary focus:ring-primary"
                />
                <div className="flex flex-col gap-1">
                  <span className="font-label text-label-lg text-on-surface flex items-center gap-1.5">
                    <Icon name="notifications_active" className="text-primary text-[18px]" />
                    Nhận thông báo lịch chăm sóc cây qua Gmail
                  </span>
                  <span className="font-body text-body-md text-on-surface-variant leading-relaxed">
                    Gửi ngay cẩm nang chăm sóc cây bạn mua và tự động kiểm tra thời tiết tại địa chỉ giao hàng mỗi sáng (07:00) để nhắc lịch tưới phù hợp.
                  </span>
                </div>
              </label>

              {/* CTA */}
              <button
                type="button"
                onClick={handleSubmit}
                disabled={loading}
                className="w-full inline-flex items-center justify-center gap-2 px-6 py-4 rounded-full bg-primary text-on-primary hover:bg-secondary disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-colors font-label text-label-lg"
              >
                <span>{loading ? 'Đang xử lý...' : 'Đặt Hàng Ngay'}</span>
                {!loading && <Icon name="arrow_forward" className="text-[18px]" />}
              </button>

              <div className="flex items-center gap-2.5 text-on-surface-variant pt-1">
                <Icon name="verified_user" className="text-secondary text-[18px] shrink-0" />
                <span className="font-label text-label-md">
                  Đóng gói chống sốc 3 lớp · Bảo hành cây khỏe 7 ngày.
                </span>
              </div>
            </div>
          </aside>
        </div>
      </div>

      {/* Modal Sổ địa chỉ */}
      {showAddressList && (
        <div
          onClick={() => setShowAddressList(false)}
          className="fixed inset-0 z-50 bg-charcoal/50 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-surface-container-lowest border border-outline-variant rounded-xl shadow-2xl overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-outline-variant flex items-center justify-between bg-surface-container-low">
              <h3 className="font-headline text-title-lg text-primary">Địa chỉ nhận hàng</h3>
              <button
                type="button"
                onClick={() => setShowAddressList(false)}
                className="w-8 h-8 rounded-full hover:bg-surface-container inline-flex items-center justify-center"
              >
                <Icon name="close" className="text-[20px]" />
              </button>
            </div>

            <div className="p-6 flex flex-col gap-4 max-h-[75vh] overflow-y-auto">
              {!isAddingNew ? (
                <>
                  <button
                    type="button"
                    onClick={() => setIsAddingNew(true)}
                    className="w-full py-2.5 rounded-full border border-dashed border-primary text-primary hover:bg-secondary-container font-label text-label-lg transition-colors"
                  >
                    + Thêm địa chỉ nhận hàng mới
                  </button>
                  <div className="flex flex-col gap-3">
                    {allAddresses.map((addr, idx) => (
                      <div
                        key={addr.id || idx}
                        onClick={() => selectSavedAddress(addr)}
                        className={`p-4 rounded-lg border cursor-pointer transition-colors flex items-start justify-between gap-3 ${
                          selectedAddress?.dia_chi === addr.dia_chi
                            ? 'border-primary bg-secondary-container/60'
                            : 'border-outline-variant hover:border-primary'
                        }`}
                      >
                        <div>
                          <p className="font-title text-title-md text-on-surface">
                            {addr.ho_ten} <span className="font-normal text-on-surface-variant">| {addr.so_dien_thoai}</span>
                          </p>
                          <p className="font-body text-body-md text-on-surface-variant mt-1">
                            {addr.dia_chi}
                          </p>
                        </div>
                        {addr.id && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              title="Sửa"
                              onClick={(e) => handleEditClick(addr, e)}
                              className="p-1.5 rounded-full hover:bg-surface-container text-on-surface-variant"
                            >
                              <Icon name="edit" className="text-[18px]" />
                            </button>
                            <button
                              type="button"
                              title="Xóa"
                              onClick={(e) => handleDeleteAddress(addr.id, e)}
                              className="p-1.5 rounded-full hover:bg-error-container text-error"
                            >
                              <Icon name="delete_outline" className="text-[18px]" />
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="flex flex-col gap-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      placeholder="Họ tên"
                      value={newAddr.ho_ten}
                      onChange={(e) => setNewAddr({ ...newAddr, ho_ten: e.target.value })}
                      className="rounded-[8px] border border-outline-variant bg-surface px-3 py-2 text-body-md"
                    />
                    <input
                      type="text"
                      placeholder="Số điện thoại"
                      value={newAddr.so_dien_thoai}
                      onChange={(e) => {
                        let val = e.target.value.replace(/\D/g, '')
                        if (val.length > 10) val = val.slice(0, 10)
                        let formatted = val
                        if (val.length > 4 && val.length <= 7) {
                          formatted = `${val.slice(0, 4)} ${val.slice(4)}`
                        } else if (val.length > 7) {
                          formatted = `${val.slice(0, 4)} ${val.slice(4, 7)} ${val.slice(7)}`
                        }
                        setNewAddr({ ...newAddr, so_dien_thoai: formatted })
                      }}
                      className="rounded-[8px] border border-outline-variant bg-surface px-3 py-2 text-body-md"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      placeholder="Tỉnh / Thành phố"
                      list="provinces-list"
                      value={newAddr.tinh}
                      onChange={handleProvinceChange}
                      className="rounded-[8px] border border-outline-variant bg-surface px-3 py-2 text-body-md"
                    />
                    <datalist id="provinces-list">
                      {provinces.map((p) => (
                        <option key={p.code} value={p.name} />
                      ))}
                    </datalist>
                    <input
                      type="text"
                      placeholder="Quận / Huyện"
                      list="districts-list"
                      value={newAddr.huyen}
                      onChange={handleDistrictChange}
                      className="rounded-[8px] border border-outline-variant bg-surface px-3 py-2 text-body-md"
                    />
                    <datalist id="districts-list">
                      {districts.map((d) => (
                        <option key={d.code} value={d.name} />
                      ))}
                    </datalist>
                  </div>
                  <input
                    type="text"
                    placeholder="Phường / Xã"
                    list="wards-list"
                    value={newAddr.xa}
                    onChange={(e) => setNewAddr({ ...newAddr, xa: e.target.value })}
                    className="rounded-[8px] border border-outline-variant bg-surface px-3 py-2 text-body-md"
                  />
                  <datalist id="wards-list">
                    {wards.map((w) => (
                      <option key={w.code} value={w.name} />
                    ))}
                  </datalist>
                  <textarea
                    placeholder="Địa chỉ chi tiết (Số nhà, tên đường...)"
                    value={newAddr.chi_tiet}
                    onChange={(e) => setNewAddr({ ...newAddr, chi_tiet: e.target.value })}
                    className="rounded-[8px] border border-outline-variant bg-surface px-3 py-2 text-body-md"
                  />
                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setIsAddingNew(false)
                        setEditingAddressId(null)
                        setNewAddr({
                          ho_ten: '',
                          so_dien_thoai: '',
                          tinh: '',
                          huyen: '',
                          xa: '',
                          chi_tiet: '',
                        })
                      }}
                      className="px-4 py-2 rounded-full border border-outline-variant font-label text-label-lg"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      onClick={handleAddNewAddress}
                      className="px-5 py-2 rounded-full bg-primary text-on-primary font-label text-label-lg"
                    >
                      {editingAddressId ? 'Cập nhật' : 'Lưu địa chỉ'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal Vận chuyển */}
      {showShippingModal && (
        <div
          onClick={() => setShowShippingModal(false)}
          className="fixed inset-0 z-50 bg-charcoal/50 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-surface-container-lowest border border-outline-variant rounded-xl shadow-2xl overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-outline-variant flex items-center justify-between bg-surface-container-low">
              <h3 className="font-headline text-title-lg text-primary">Phương thức vận chuyển</h3>
              <button
                type="button"
                onClick={() => setShowShippingModal(false)}
                className="w-8 h-8 rounded-full hover:bg-surface-container inline-flex items-center justify-center"
              >
                <Icon name="close" className="text-[20px]" />
              </button>
            </div>
            <div className="p-6 flex flex-col gap-3">
              {SHIPPING_METHODS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setSelectedShipping(m)
                    setShowShippingModal(false)
                  }}
                  className={`w-full text-left p-4 rounded-lg border transition-colors ${
                    selectedShipping.id === m.id
                      ? 'border-primary bg-secondary-container'
                      : 'border-outline-variant hover:border-primary'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-title text-title-md text-on-surface">{m.name}</span>
                    <span className="font-title text-title-md text-primary tabular-nums">
                      {formatVND(m.cost)}
                    </span>
                  </div>
                  <p className="font-body text-body-md text-on-surface-variant mt-1">{m.desc}</p>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modal Voucher */}
      {showVoucherModal && (
        <div
          onClick={() => setShowVoucherModal(false)}
          className="fixed inset-0 z-50 bg-charcoal/50 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-surface-container-lowest border border-outline-variant rounded-xl shadow-2xl overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-outline-variant flex items-center justify-between bg-surface-container-low">
              <h3 className="font-headline text-title-lg text-primary">Chọn mã giảm giá</h3>
              <button
                type="button"
                onClick={() => setShowVoucherModal(false)}
                className="w-8 h-8 rounded-full hover:bg-surface-container inline-flex items-center justify-center"
              >
                <Icon name="close" className="text-[20px]" />
              </button>
            </div>
            <div className="p-6 flex flex-col gap-3 max-h-[70vh] overflow-y-auto">
              {availableVouchers.length === 0 ? (
                <p className="text-center font-body text-body-md text-on-surface-variant py-6">
                  Hiện không có mã giảm giá nào khả dụng.
                </p>
              ) : (
                availableVouchers.map((v) => (
                  <div
                    key={v.id || v.ma_voucher}
                    onClick={() => {
                      setVoucherCode(v.ma_voucher)
                      setShowVoucherModal(false)
                    }}
                    className="p-4 rounded-lg border border-outline-variant hover:border-primary bg-surface cursor-pointer flex items-center justify-between gap-4"
                  >
                    <div>
                      <p className="font-title text-title-md text-on-surface">
                        {v.mo_ta || v.ten_voucher || v.ma_voucher}
                      </p>
                      <p className="font-mono text-label-md text-primary mt-0.5">
                        Mã: <strong>{v.ma_voucher}</strong>
                      </p>
                      <p className="font-body text-body-md text-on-surface-variant mt-0.5">
                        Đơn từ {formatVND(v.gia_tri_don_hang_toi_thieu)} · Giảm{' '}
                        {v.loai_giam_gia === 'PhanTram' || v.loai_voucher === 'percentage'
                          ? `${v.gia_tri}%${v.giam_toi_da ? ` (tối đa ${formatVND(v.giam_toi_da)})` : ''}`
                          : formatVND(v.gia_tri)}
                      </p>
                    </div>
                    <span className="px-3.5 py-1.5 rounded-full bg-primary text-on-primary font-label text-label-md shrink-0">
                      Dùng ngay
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal Thanh Toán PayOS */}
      {showQRModal && (
        <div className="fixed inset-0 z-50 bg-charcoal/60 flex items-center justify-center p-4">
          <div className="relative w-full max-w-md bg-surface-container-lowest border border-outline-variant rounded-xl shadow-2xl p-6 text-center flex flex-col gap-4">
            <button
              type="button"
              aria-label="Đóng"
              onClick={async () => {
                try {
                  await fetch(`${API_BASE}/don-hang/payment-failed/${paymentOrderId}`, {
                    method: 'POST',
                  })
                } catch {
                  // ignore
                }
                setShowQRModal(false)
              }}
              className="absolute top-3 right-3 w-8 h-8 rounded-full hover:bg-surface-container inline-flex items-center justify-center"
            >
              <Icon name="close" className="text-[20px]" />
            </button>

            <h3 className="font-headline text-headline-md text-primary">
              Thanh toán đơn hàng {paymentOrderCode || `#${paymentOrderId}`}
            </h3>

            <div className="px-4 py-2 rounded-full bg-tertiary-container text-on-tertiary-container font-label text-label-lg w-fit mx-auto tabular-nums">
              Hết hạn sau: {formatTimer(timeLeft)}
            </div>

            {bankInfo?.qrCode ? (
              <div className="flex flex-col items-center gap-2">
                <p className="font-body text-body-md text-on-surface-variant">
                  Quét mã VietQR dưới đây để hoàn tất thanh toán:
                </p>
                <img
                  src={`https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(
                    bankInfo.qrCode
                  )}`}
                  alt="VietQR"
                  className="w-64 h-64 rounded-lg border border-outline-variant p-2 bg-white object-contain"
                />
              </div>
            ) : (
              bankInfo?.checkoutUrl && (
                <a
                  href={bankInfo.checkoutUrl}
                  className="inline-flex items-center justify-center px-6 py-3 rounded-full bg-primary text-on-primary hover:bg-secondary font-label text-label-lg"
                >
                  Mở trang thanh toán PayOS
                </a>
              )
            )}

            <div className="bg-surface-container-low border border-outline-variant rounded-lg p-3.5 text-left flex flex-col gap-1.5 text-body-md">
              <div className="flex justify-between">
                <span className="text-on-surface-variant">Số tiền:</span>
                <strong className="text-primary tabular-nums">{formatVND(finalTotal)}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-on-surface-variant">Nội dung:</span>
                <strong className="font-mono">Aether {paymentOrderCode || paymentOrderId}</strong>
              </div>
            </div>

            <p className="font-body text-label-md text-secondary animate-pulse">
              Hệ thống đang tự động kiểm tra thanh toán (PayOS)...
            </p>
          </div>
        </div>
      )}
    </main>
  )
}

export default Checkout
