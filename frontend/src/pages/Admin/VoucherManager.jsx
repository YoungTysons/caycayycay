import { API_ORIGIN } from '../../config'
import { useState, useEffect, useCallback } from 'react'
import {
  FiSearch, FiPlus, FiEdit2, FiTrash2, FiX, FiTag,
  FiChevronLeft, FiChevronRight, FiToggleLeft, FiToggleRight
} from 'react-icons/fi'
import './ProductManager.css'
import { showToast } from '../../components/Toast/Toast'
import { showConfirm } from '../../components/ConfirmModal/ConfirmModal'

const API = API_ORIGIN
const formatPrice = (n) =>
  new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(Number(n || 0))

function toDateInputValue(val) {
  if (!val) return ''
  const d = new Date(val)
  if (Number.isNaN(d.getTime())) return String(val).slice(0, 10)
  return d.toISOString().slice(0, 10)
}

function formatDateVN(val) {
  if (!val) return 'Không giới hạn'
  const d = new Date(val)
  if (Number.isNaN(d.getTime())) return String(val).slice(0, 10)
  return d.toLocaleDateString('vi-VN')
}

function getVoucherStatus(v) {
  const now = new Date()
  if (!v.trang_thai) return { key: 'inactive', label: 'Tạm tắt', bg: '#f3f4f6', color: '#4b5563' }
  if (v.ngay_ket_thuc && new Date(v.ngay_ket_thuc) < now) {
    return { key: 'expired', label: 'Hết hạn', bg: '#fef2f2', color: '#dc2626' }
  }
  if (Number(v.so_luong) <= 0) {
    return { key: 'empty', label: 'Hết lượt', bg: '#fff7ed', color: '#ea580c' }
  }
  if (v.ngay_bat_dau && new Date(v.ngay_bat_dau) > now) {
    return { key: 'upcoming', label: 'Sắp diễn ra', bg: '#eff6ff', color: '#1d4ed8' }
  }
  return { key: 'active', label: 'Đang hoạt động', bg: '#e8f5e9', color: '#2e7d32' }
}

const createEmptyVoucher = () => ({
  id: null,
  ma_voucher: '',
  mo_ta: '',
  loai_giam_gia: 'PhanTram',
  gia_tri: 10,
  gia_tri_don_hang_toi_thieu: 0,
  giam_toi_da: '',
  so_luong: 50,
  ngay_bat_dau: new Date().toISOString().slice(0, 10),
  ngay_ket_thuc: '',
  trang_thai: 1,
})

function VoucherManager() {
  const [vouchers, setVouchers] = useState([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [currentPage, setCurrentPage] = useState(1)
  const perPage = 10
  const [modal, setModal] = useState({ open: false, mode: 'add', item: createEmptyVoucher() })

  const loadVouchers = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`${API}/api/vouchers`)
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.message || 'Không thể tải danh sách phiếu giảm giá')
      }
      setVouchers(Array.isArray(data) ? data : [])
    } catch (err) {
      showToast({ type: 'error', title: 'Lỗi tải dữ liệu', message: err.message })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadVouchers()
  }, [loadVouchers])

  const filtered = vouchers.filter((v) => {
    const status = getVoucherStatus(v)
    if (statusFilter !== 'all' && status.key !== statusFilter) return false
    if (!searchQuery.trim()) return true
    const q = searchQuery.trim().toLowerCase()
    return (
      String(v.ma_voucher || '').toLowerCase().includes(q) ||
      String(v.mo_ta || '').toLowerCase().includes(q)
    )
  })

  const totalPages = Math.max(1, Math.ceil(filtered.length / perPage))
  const startIdx = (currentPage - 1) * perPage
  const paginated = filtered.slice(startIdx, startIdx + perPage)

  useEffect(() => {
    setCurrentPage(1)
  }, [searchQuery, statusFilter])

  const activeCount = vouchers.filter((v) => getVoucherStatus(v).key === 'active').length
  const totalRemainingUses = vouchers.reduce((sum, v) => sum + Number(v.so_luong || 0), 0)

  const handleOpenAdd = () => {
    setModal({ open: true, mode: 'add', item: createEmptyVoucher() })
  }

  const handleOpenEdit = (v) => {
    setModal({
      open: true,
      mode: 'edit',
      item: {
        id: v.id,
        ma_voucher: v.ma_voucher || '',
        mo_ta: v.mo_ta || '',
        loai_giam_gia: v.loai_giam_gia === 'TienMat' ? 'TienMat' : 'PhanTram',
        gia_tri: Number(v.gia_tri || 0),
        gia_tri_don_hang_toi_thieu: Number(v.gia_tri_don_hang_toi_thieu || 0),
        giam_toi_da: v.giam_toi_da !== null && v.giam_toi_da !== undefined ? Number(v.giam_toi_da) : '',
        so_luong: Number(v.so_luong || 0),
        ngay_bat_dau: toDateInputValue(v.ngay_bat_dau),
        ngay_ket_thuc: toDateInputValue(v.ngay_ket_thuc),
        trang_thai: v.trang_thai ? 1 : 0,
      },
    })
  }

  const handleSave = async (e) => {
    e.preventDefault()
    const item = modal.item
    setSaving(true)

    const payload = {
      ma_voucher: String(item.ma_voucher || '').trim().toUpperCase(),
      mo_ta: String(item.mo_ta || '').trim(),
      loai_giam_gia: item.loai_giam_gia,
      gia_tri: Number(item.gia_tri),
      gia_tri_don_hang_toi_thieu: Number(item.gia_tri_don_hang_toi_thieu || 0),
      giam_toi_da: item.giam_toi_da === '' ? null : Number(item.giam_toi_da),
      so_luong: parseInt(item.so_luong, 10),
      ngay_bat_dau: item.ngay_bat_dau || null,
      ngay_ket_thuc: item.ngay_ket_thuc || null,
      trang_thai: item.trang_thai ? 1 : 0,
    }

    try {
      const isEdit = modal.mode === 'edit' && item.id
      const res = await fetch(
        isEdit ? `${API}/api/vouchers/${item.id}` : `${API}/api/vouchers`,
        {
          method: isEdit ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      )
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.message || data.error || 'Không thể lưu phiếu giảm giá!')
      }

      showToast({
        type: 'success',
        title: isEdit ? 'Cập nhật thành công' : 'Thêm phiếu thành công',
        message: data.message,
      })
      setModal({ open: false, mode: 'add', item: createEmptyVoucher() })
      loadVouchers()
    } catch (err) {
      showToast({ type: 'error', title: 'Lưu thất bại', message: err.message })
    } finally {
      setSaving(false)
    }
  }

  const handleToggle = async (v) => {
    try {
      const res = await fetch(`${API}/api/vouchers/${v.id}/toggle`, { method: 'PATCH' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.message || 'Lỗi đổi trạng thái!')
      showToast({ type: 'success', title: 'Đã cập nhật', message: data.message })
      loadVouchers()
    } catch (err) {
      showToast({ type: 'error', title: 'Lỗi', message: err.message })
    }
  }

  const handleDelete = async (v) => {
    const ok = await showConfirm({
      title: 'Xóa phiếu giảm giá',
      message: `Bạn có chắc muốn xóa mã "${v.ma_voucher}"? Khách hàng sẽ không thể sử dụng mã này nữa.`,
      confirmText: 'Xóa mã',
      cancelText: 'Hủy',
      variant: 'danger',
    })
    if (!ok) return

    try {
      const res = await fetch(`${API}/api/vouchers/${v.id}`, { method: 'DELETE' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.message || 'Lỗi xóa phiếu giảm giá!')
      showToast({ type: 'success', title: 'Đã xóa', message: data.message })
      loadVouchers()
    } catch (err) {
      showToast({ type: 'error', title: 'Lỗi', message: err.message })
    }
  }

  return (
    <div className="pm">
      <div className="pm-page-header">
        <div className="pm-page-header__left">
          <h1>Quản lý phiếu giảm giá</h1>
          <p>Tạo, chỉnh sửa và theo dõi các mã ưu đãi cho khách hàng</p>
        </div>
        <div className="pm-page-header__stats">
          <div className="pm-stat-card">
            <div className="pm-stat-card__value">{vouchers.length}</div>
            <div className="pm-stat-card__label">Tổng mã</div>
          </div>
          <div className="pm-stat-card">
            <div className="pm-stat-card__value">{activeCount}</div>
            <div className="pm-stat-card__label">Đang hoạt động</div>
          </div>
          <div className="pm-stat-card">
            <div className="pm-stat-card__value">{totalRemainingUses}</div>
            <div className="pm-stat-card__label">Lượt còn lại</div>
          </div>
        </div>
      </div>

      <div className="pm-toolbar">
        <div className="pm-toolbar__left">
          <div className="pm-search">
            <FiSearch className="pm-search__icon" size={16} />
            <input
              type="text"
              className="pm-search__input"
              placeholder="Tìm theo mã hoặc mô tả..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <select
            className="pm-btn"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="all">Tất cả trạng thái</option>
            <option value="active">Đang hoạt động</option>
            <option value="upcoming">Sắp diễn ra</option>
            <option value="expired">Hết hạn</option>
            <option value="empty">Hết lượt</option>
            <option value="inactive">Tạm tắt</option>
          </select>
        </div>
        <div className="pm-toolbar__right">
          <button type="button" className="pm-btn pm-btn--primary" onClick={handleOpenAdd}>
            <FiPlus size={16} /> Thêm phiếu giảm giá
          </button>
        </div>
      </div>

      <div className="pm-table-wrap">
        <div className="pm-table-scroll">
          <table className="pm-table">
            <thead>
              <tr>
                <th>Mã Voucher</th>
                <th>Mô tả</th>
                <th>Mức giảm</th>
                <th>Đơn tối thiểu</th>
                <th>Lượt còn</th>
                <th>Hiệu lực</th>
                <th>Trạng thái</th>
                <th style={{ width: '130px' }}>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '40px' }}>
                    Đang tải danh sách phiếu giảm giá...
                  </td>
                </tr>
              ) : paginated.length === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <div className="pm-empty">
                      <FiTag className="pm-empty__icon" size={44} />
                      <div className="pm-empty__title">Chưa có phiếu giảm giá nào</div>
                    </div>
                  </td>
                </tr>
              ) : (
                paginated.map((v) => {
                  const status = getVoucherStatus(v)
                  const isPercent = v.loai_giam_gia === 'PhanTram'
                  return (
                    <tr key={v.id}>
                      <td>
                        <span className="pm-table__product-name" style={{ fontFamily: 'monospace', letterSpacing: '0.5px' }}>
                          {v.ma_voucher}
                        </span>
                      </td>
                      <td>{v.mo_ta || '—'}</td>
                      <td>
                        <strong>{isPercent ? `${Number(v.gia_tri)}%` : formatPrice(v.gia_tri)}</strong>
                        {isPercent && v.giam_toi_da ? (
                          <div style={{ fontSize: '12px', color: '#6b7280' }}>
                            Tối đa {formatPrice(v.giam_toi_da)}
                          </div>
                        ) : null}
                      </td>
                      <td>{formatPrice(v.gia_tri_don_hang_toi_thieu)}</td>
                      <td>
                        <strong>{v.so_luong}</strong>
                      </td>
                      <td style={{ fontSize: '12px', color: '#4b5563' }}>
                        <div>Từ: {formatDateVN(v.ngay_bat_dau)}</div>
                        <div>Đến: {formatDateVN(v.ngay_ket_thuc)}</div>
                      </td>
                      <td>
                        <span
                          style={{
                            display: 'inline-block',
                            padding: '4px 10px',
                            borderRadius: '999px',
                            fontSize: '12px',
                            fontWeight: 600,
                            background: status.bg,
                            color: status.color,
                          }}
                        >
                          {status.label}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '6px' }}>
                          <button
                            type="button"
                            className="pm-table__action-btn"
                            title={v.trang_thai ? 'Tạm tắt mã' : 'Bật mã'}
                            onClick={() => handleToggle(v)}
                          >
                            {v.trang_thai ? <FiToggleRight size={16} color="#2e7d32" /> : <FiToggleLeft size={16} />}
                          </button>
                          <button
                            type="button"
                            className="pm-table__action-btn"
                            title="Sửa phiếu"
                            onClick={() => handleOpenEdit(v)}
                          >
                            <FiEdit2 size={15} />
                          </button>
                          <button
                            type="button"
                            className="pm-table__action-btn pm-table__action-btn--delete"
                            title="Xóa phiếu"
                            onClick={() => handleDelete(v)}
                          >
                            <FiTrash2 size={15} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        {filtered.length > 0 && (
          <div className="pm-pagination">
            <div className="pm-pagination__info">
              Hiển thị <strong>{startIdx + 1}-{Math.min(startIdx + perPage, filtered.length)}</strong> /{' '}
              <strong>{filtered.length}</strong>
            </div>
            <div className="pm-pagination__controls">
              <button
                type="button"
                className="pm-pagination__btn"
                disabled={currentPage === 1}
                onClick={() => setCurrentPage((p) => p - 1)}
              >
                <FiChevronLeft size={16} />
              </button>
              <span style={{ padding: '0 8px', fontSize: '13px' }}>
                {currentPage} / {totalPages}
              </span>
              <button
                type="button"
                className="pm-pagination__btn"
                disabled={currentPage === totalPages}
                onClick={() => setCurrentPage((p) => p + 1)}
              >
                <FiChevronRight size={16} />
              </button>
            </div>
          </div>
        )}
      </div>

      {modal.open && (
        <div
          className="pm-modal-overlay"
          onClick={() => setModal({ open: false, mode: 'add', item: createEmptyVoucher() })}
        >
          <div className="pm-modal" onClick={(e) => e.stopPropagation()}>
            <div className="pm-modal__header">
              <h2 className="pm-modal__title">
                <FiTag size={18} />
                {modal.mode === 'edit' ? `Sửa phiếu ${modal.item.ma_voucher}` : 'Thêm phiếu giảm giá mới'}
              </h2>
              <button
                type="button"
                className="pm-modal__close"
                onClick={() => setModal({ open: false, mode: 'add', item: createEmptyVoucher() })}
              >
                <FiX size={18} />
              </button>
            </div>
            <form onSubmit={handleSave}>
              <div className="pm-modal__body">
                <div className="pm-form">
                  <div className="pm-form__group">
                    <label className="pm-form__label">Mã Voucher *</label>
                    <input
                      type="text"
                      className="pm-form__input"
                      placeholder="VD: AETHER20"
                      value={modal.item.ma_voucher}
                      onChange={(e) =>
                        setModal((prev) => ({
                          ...prev,
                          item: { ...prev.item, ma_voucher: e.target.value.toUpperCase() },
                        }))
                      }
                      required
                    />
                  </div>

                  <div className="pm-form__group">
                    <label className="pm-form__label">Loại giảm giá *</label>
                    <select
                      className="pm-form__select"
                      value={modal.item.loai_giam_gia}
                      onChange={(e) =>
                        setModal((prev) => ({
                          ...prev,
                          item: { ...prev.item, loai_giam_gia: e.target.value },
                        }))
                      }
                    >
                      <option value="PhanTram">Theo phần trăm (%)</option>
                      <option value="TienMat">Giảm tiền trực tiếp (VNĐ)</option>
                    </select>
                  </div>

                  <div className="pm-form__group">
                    <label className="pm-form__label">
                      {modal.item.loai_giam_gia === 'PhanTram' ? 'Phần trăm giảm (%) *' : 'Số tiền giảm (VNĐ) *'}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={modal.item.loai_giam_gia === 'PhanTram' ? 100 : undefined}
                      className="pm-form__input"
                      value={modal.item.gia_tri}
                      onChange={(e) =>
                        setModal((prev) => ({
                          ...prev,
                          item: { ...prev.item, gia_tri: e.target.value },
                        }))
                      }
                      required
                    />
                  </div>

                  <div className="pm-form__group">
                    <label className="pm-form__label">Giảm tối đa (VNĐ, bỏ trống nếu không giới hạn)</label>
                    <input
                      type="number"
                      min={0}
                      className="pm-form__input"
                      placeholder="VD: 50000"
                      value={modal.item.giam_toi_da}
                      onChange={(e) =>
                        setModal((prev) => ({
                          ...prev,
                          item: { ...prev.item, giam_toi_da: e.target.value },
                        }))
                      }
                    />
                  </div>

                  <div className="pm-form__group">
                    <label className="pm-form__label">Đơn hàng tối thiểu (VNĐ)</label>
                    <input
                      type="number"
                      min={0}
                      className="pm-form__input"
                      value={modal.item.gia_tri_don_hang_toi_thieu}
                      onChange={(e) =>
                        setModal((prev) => ({
                          ...prev,
                          item: { ...prev.item, gia_tri_don_hang_toi_thieu: e.target.value },
                        }))
                      }
                    />
                  </div>

                  <div className="pm-form__group">
                    <label className="pm-form__label">Số lượng lượt dùng *</label>
                    <input
                      type="number"
                      min={0}
                      className="pm-form__input"
                      value={modal.item.so_luong}
                      onChange={(e) =>
                        setModal((prev) => ({
                          ...prev,
                          item: { ...prev.item, so_luong: e.target.value },
                        }))
                      }
                      required
                    />
                  </div>

                  <div className="pm-form__group">
                    <label className="pm-form__label">Ngày bắt đầu</label>
                    <input
                      type="date"
                      className="pm-form__input"
                      value={modal.item.ngay_bat_dau}
                      onChange={(e) =>
                        setModal((prev) => ({
                          ...prev,
                          item: { ...prev.item, ngay_bat_dau: e.target.value },
                        }))
                      }
                    />
                  </div>

                  <div className="pm-form__group">
                    <label className="pm-form__label">Ngày kết thúc (bỏ trống nếu vô thời hạn)</label>
                    <input
                      type="date"
                      className="pm-form__input"
                      value={modal.item.ngay_ket_thuc}
                      onChange={(e) =>
                        setModal((prev) => ({
                          ...prev,
                          item: { ...prev.item, ngay_ket_thuc: e.target.value },
                        }))
                      }
                    />
                  </div>

                  <div className="pm-form__group pm-form__group--full">
                    <label className="pm-form__label">Mô tả chương trình ưu đãi</label>
                    <input
                      type="text"
                      maxLength={255}
                      className="pm-form__input"
                      placeholder="VD: Giảm 10% tối đa 50.000đ cho đơn từ 200.000đ"
                      value={modal.item.mo_ta}
                      onChange={(e) =>
                        setModal((prev) => ({
                          ...prev,
                          item: { ...prev.item, mo_ta: e.target.value },
                        }))
                      }
                    />
                  </div>

                  <div className="pm-form__group pm-form__group--full">
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '14px' }}>
                      <input
                        type="checkbox"
                        checked={Boolean(modal.item.trang_thai)}
                        onChange={(e) =>
                          setModal((prev) => ({
                            ...prev,
                            item: { ...prev.item, trang_thai: e.target.checked ? 1 : 0 },
                          }))
                        }
                      />
                      Kích hoạt cho phép khách hàng sử dụng mã này ngay
                    </label>
                  </div>
                </div>
              </div>

              <div className="pm-modal__footer">
                <button
                  type="button"
                  className="pm-btn"
                  onClick={() => setModal({ open: false, mode: 'add', item: createEmptyVoucher() })}
                >
                  Hủy
                </button>
                <button type="submit" className="pm-btn pm-btn--primary" disabled={saving}>
                  {saving ? 'Đang lưu...' : modal.mode === 'edit' ? 'Cập nhật phiếu' : 'Tạo phiếu giảm giá'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

export default VoucherManager
