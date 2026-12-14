import { useState, useEffect, useCallback } from 'react'
import { useSearchParams, Link } from 'react-router-dom'
import {
  FiSearch, FiPackage, FiCheckCircle, FiAlertTriangle,
  FiShield, FiCopy, FiRefreshCw, FiArrowLeft
} from 'react-icons/fi'
import { API_ORIGIN } from '../../config'
import { showToast } from '../../components/Toast/Toast'

const formatVND = (n) => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(n || 0)

function OrderTracking() {
  const [searchParams, setSearchParams] = useSearchParams()
  const initialCode = searchParams.get('code') || ''
  const [codeInput, setCodeInput] = useState(initialCode)
  const [order, setOrder] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  // Form Đổi trả / Bảo hành / Hoàn tiền
  const [supportType, setSupportType] = useState('Đổi trả')
  const [supportReason, setSupportReason] = useState('')
  const [submittingSupport, setSubmittingSupport] = useState(false)

  const fetchOrder = useCallback(async (rawCode) => {
    const clean = String(rawCode || '').trim().toUpperCase()
    if (!clean) {
      setError('Vui lòng nhập mã đơn hàng để tra cứu (ví dụ: AE261214-7K9P3M).')
      return
    }
    setLoading(true)
    setError('')
    setOrder(null)
    try {
      const token = sessionStorage.getItem('token')
      const headers = token ? { Authorization: `Bearer ${token}` } : {}
      const res = await fetch(`${API_ORIGIN}/api/don-hang/track/${encodeURIComponent(clean)}`, { headers })
      const data = await res.json()
      if (!res.ok || !data.success) {
        setError(data.message || 'Không tìm thấy đơn hàng!')
      } else {
        setOrder(data.order)
      }
    } catch {
      setError('Lỗi kết nối tới máy chủ khi tra cứu đơn hàng!')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (initialCode) {
      fetchOrder(initialCode)
    }
  }, [initialCode, fetchOrder])

  const handleSubmit = (e) => {
    e.preventDefault()
    const clean = codeInput.trim().toUpperCase()
    if (clean) {
      setSearchParams({ code: clean })
    }
    fetchOrder(clean)
  }

  const handleCopyCode = () => {
    if (!order?.ma_don_hang) return
    navigator.clipboard?.writeText(order.ma_don_hang)
    showToast('Đã sao chép mã đơn hàng!', 'success')
  }

  const handleSupportSubmit = async (e) => {
    e.preventDefault()
    if (!order?.ma_don_hang || !supportReason.trim()) {
      showToast('Vui lòng nhập lý do chi tiết!', 'error')
      return
    }
    setSubmittingSupport(true)
    try {
      const token = sessionStorage.getItem('token')
      const headers = {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      }
      const res = await fetch(`${API_ORIGIN}/api/don-hang/support-request`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ma_don_hang: order.ma_don_hang,
          loai_yeu_cau: supportType,
          ly_do: supportReason.trim(),
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        showToast(data.message || 'Không thể gửi yêu cầu!', 'error')
      } else {
        showToast(data.message, 'success')
        setSupportReason('')
      }
    } catch {
      showToast('Lỗi kết nối khi gửi yêu cầu!', 'error')
    } finally {
      setSubmittingSupport(false)
    }
  }

  return (
    <div className="min-h-screen bg-[#f5f7f2] py-10 px-4">
      <div className="max-w-3xl mx-auto">
        <Link
          to="/my-orders"
          className="inline-flex items-center gap-2 text-sm font-medium text-[#1B4332] hover:underline mb-5"
        >
          <FiArrowLeft /> Quay lại đơn hàng của tôi
        </Link>

        <div className="bg-white rounded-2xl shadow-sm border border-[#dde4de] p-6 sm:p-8 mb-6">
          <div className="flex items-center gap-3 mb-2">
            <div className="w-10 h-10 rounded-xl bg-[#ebf3ec] text-[#1B4332] flex items-center justify-center">
              <FiPackage size={20} />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-[#1B4332]">Tra cứu & Theo dõi đơn hàng</h1>
              <p className="text-sm text-gray-500">
                Nhập mã đơn hàng duy nhất (ví dụ <code className="font-mono bg-gray-100 px-1.5 py-0.5 rounded">AE261214-7K9P3M</code>) để theo dõi hành trình hoặc yêu cầu đổi trả/bảo hành.
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="mt-5 flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <FiSearch className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                placeholder="Nhập mã đơn hàng (VD: AE261214-7K9P3M)..."
                className="w-full pl-10 pr-4 py-3 rounded-xl border border-gray-300 font-mono text-sm focus:outline-none focus:border-[#1B4332]"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="px-6 py-3 rounded-xl bg-[#1B4332] text-white font-semibold text-sm hover:bg-[#143326] transition disabled:opacity-60 cursor-pointer"
            >
              {loading ? 'Đang tra cứu...' : 'Tra cứu ngay'}
            </button>
          </form>

          <div className="mt-4 flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
            <FiShield className="shrink-0 mt-0.5 text-amber-700" size={16} />
            <span>
              <strong>Lưu ý bảo mật:</strong> Không đăng công khai ảnh chụp màn hình chứa mã đơn hàng hoặc mã vận đơn lên mạng xã hội để tránh kẻ gian giả danh shipper lừa đảo thu tiền. Hệ thống tự động ẩn thông tin cá nhân nếu chưa đăng nhập đúng tài khoản chủ đơn.
            </span>
          </div>

          {error && (
            <div className="mt-4 p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm flex items-center gap-2">
              <FiAlertTriangle className="shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {order && (
          <div className="space-y-6">
            {/* Thông tin chung + Hành trình */}
            <div className="bg-white rounded-2xl shadow-sm border border-[#dde4de] p-6 sm:p-8">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-gray-100">
                <div>
                  <div className="text-xs text-gray-500 uppercase tracking-wider">Mã đơn hàng</div>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className="text-xl font-bold font-mono text-[#1B4332]">{order.ma_don_hang}</span>
                    <button
                      type="button"
                      onClick={handleCopyCode}
                      className="p-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-600 cursor-pointer"
                      title="Sao chép mã đơn hàng"
                    >
                      <FiCopy size={14} />
                    </button>
                  </div>
                </div>
                <span className="px-3.5 py-1.5 rounded-full text-xs font-semibold bg-[#ebf3ec] text-[#1B4332]">
                  {order.trang_thai_don_hang}
                </span>
              </div>

              {/* Timeline */}
              <div className="mt-6">
                <h2 className="text-sm font-semibold text-gray-700 mb-4">Hành trình xử lý đơn hàng</h2>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  {(order.timeline || []).map((step) => (
                    <div
                      key={step.key}
                      className={`p-3 rounded-xl border text-center ${
                        step.isError
                          ? 'bg-red-50 border-red-200 text-red-700'
                          : step.completed
                            ? 'bg-[#ebf3ec] border-[#B7E4C7] text-[#1B4332]'
                            : 'bg-gray-50 border-gray-200 text-gray-400'
                      }`}
                    >
                      <FiCheckCircle className="mx-auto mb-1.5" size={18} />
                      <div className="text-xs font-semibold">{step.label}</div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Người nhận (ẩn PII nếu không phải chủ đơn) */}
              <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-4 bg-gray-50 rounded-xl p-4 text-sm">
                <div>
                  <div className="text-xs text-gray-500">Người nhận {!order.isOwnerOrAdmin && '(đã ẩn bảo mật)'}</div>
                  <div className="font-medium text-gray-800 mt-0.5">{order.nguoi_nhan?.ho_ten}</div>
                  <div className="text-gray-600">{order.nguoi_nhan?.so_dien_thoai}</div>
                </div>
                <div>
                  <div className="text-xs text-gray-500">Địa chỉ giao hàng</div>
                  <div className="font-medium text-gray-800 mt-0.5">{order.nguoi_nhan?.dia_chi_giao_hang}</div>
                </div>
              </div>

              {/* Sản phẩm */}
              <div className="mt-6">
                <h2 className="text-sm font-semibold text-gray-700 mb-3">Chi tiết sản phẩm</h2>
                <div className="divide-y divide-gray-100 border border-gray-100 rounded-xl overflow-hidden">
                  {(order.items || []).map((item, idx) => (
                    <div key={idx} className="flex items-center justify-between px-4 py-3 text-sm bg-white">
                      <div>
                        <span className="font-medium text-gray-800">{item.ten_san_pham}</span>
                        <span className="text-gray-500 ml-2">x{item.so_luong}</span>
                      </div>
                      <span className="font-semibold text-[#1B4332]">
                        {formatVND(item.gia_don_vi * item.so_luong)}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="flex justify-between items-center mt-4 pt-3 border-t border-gray-100">
                  <span className="text-sm text-gray-600">
                    Phương thức: <strong>{order.phuong_thuc_thanh_toan || 'COD'}</strong>
                  </span>
                  <div className="text-right">
                    <span className="text-sm text-gray-500 mr-2">Tổng thanh toán:</span>
                    <span className="text-lg font-bold text-[#1B4332]">{formatVND(order.tong_tien_hang)}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Hỗ trợ đổi trả / hoàn tiền / bảo hành */}
            <div className="bg-white rounded-2xl shadow-sm border border-[#dde4de] p-6 sm:p-8">
              <div className="flex items-center gap-2.5 mb-2">
                <FiRefreshCw className="text-[#1B4332]" size={18} />
                <h2 className="text-lg font-bold text-[#1B4332]">Yêu cầu Đổi trả / Hoàn tiền / Bảo hành</h2>
              </div>
              <p className="text-xs text-gray-500 mb-4">
                Sử dụng mã đơn hàng <strong className="font-mono">{order.ma_don_hang}</strong> làm bằng chứng giao dịch khi cây bị lỗi, thiếu số lượng hoặc giao sai mẫu.
              </p>
              <form onSubmit={handleSupportSubmit} className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  {['Đổi trả', 'Hoàn tiền', 'Bảo hành', 'Hỗ trợ giao hàng'].map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setSupportType(t)}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border cursor-pointer ${
                        supportType === t
                          ? 'bg-[#1B4332] text-white border-[#1B4332]'
                          : 'bg-white text-gray-700 border-gray-300'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={3}
                  value={supportReason}
                  onChange={(e) => setSupportReason(e.target.value)}
                  placeholder="Mô tả tình trạng cây/đơn hàng cần hỗ trợ..."
                  className="w-full p-3 rounded-xl border border-gray-300 text-sm focus:outline-none focus:border-[#1B4332]"
                />
                <button
                  type="submit"
                  disabled={submittingSupport}
                  className="px-5 py-2.5 rounded-xl bg-[#1B4332] text-white text-sm font-semibold hover:bg-[#143326] disabled:opacity-60 cursor-pointer"
                >
                  {submittingSupport ? 'Đang gửi...' : 'Gửi yêu cầu với mã đơn hàng'}
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export default OrderTracking
