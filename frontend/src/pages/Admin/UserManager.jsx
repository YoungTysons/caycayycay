import { API_ORIGIN } from '../../config'
import { useState, useEffect, useCallback } from 'react'
import {
  FiSearch, FiCheck, FiX, FiEye, FiUser, FiUserPlus,
  FiChevronLeft, FiChevronRight, FiUsers, FiAlertCircle
} from 'react-icons/fi'
import { useAuth } from '../../context/AuthContext'
import '../Admin/ProductManager.css'

const API = API_ORIGIN
const formatPrice = (price) =>
  new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(price)

const ROLE_OPTIONS = ['Khách hàng', 'CSKH', 'Admin']

function getRoleBadgeStyle(role) {
  if (role === 'Admin' || role === 'Admin Tổng') {
    return { background: '#e3f2fd', color: '#1565c0' }
  }
  if (role === 'CSKH') {
    return { background: '#EBF3EC', color: '#1B4332', fontWeight: 600 }
  }
  return {}
}

function UserManager() {
  const { token, currentUser } = useAuth()
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('ALL')
  const [currentPage, setCurrentPage] = useState(1)
  const [perPage] = useState(10)
  const [modal, setModal] = useState({ open: false, user: null })
  const [createModalOpen, setCreateModalOpen] = useState(false)
  const [createForm, setCreateForm] = useState({
    ho_ten: '',
    email: '',
    so_dien_thoai: '',
    mat_khau: '',
    vai_tro: 'CSKH',
  })
  const [creating, setCreating] = useState(false)
  const [toast, setToast] = useState(null)

  const showToast = useCallback((msg, type = 'success') => {
    setToast({ message: msg, type })
    setTimeout(() => setToast(null), 3000)
  }, [])

  const fetchUsers = useCallback(async () => {
    if (!token) return
    setLoading(true)
    try {
      const res = await fetch(`${API}/api/nguoi-dung`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      if (!Array.isArray(data)) {
        throw new Error(data?.message || 'Không thể tải danh sách người dùng')
      }
      setUsers(
        data.map((u) => ({
          UserID: u.id,
          FullName: u.ho_ten || '(Chưa có tên)',
          Email: u.email || '',
          Phone: u.so_dien_thoai || '',
          Role: u.vai_tro || 'Khách hàng',
          Status: u.dang_hoat_dong ? 'Active' : 'Inactive',
          OrderCount: u.so_don_hang || 0,
          TotalSpent: u.tong_chi_tieu || 0,
          CreateDate: u.ngay_tao ? String(u.ngay_tao).split('T')[0] : '',
        }))
      )
    } catch {
      showToast('Không thể tải người dùng!', 'error')
    } finally {
      setLoading(false)
    }
  }, [token, showToast])

  useEffect(() => {
    fetchUsers()
  }, [fetchUsers])

  const filtered = users.filter((u) => {
    if (roleFilter !== 'ALL' && u.Role !== roleFilter) return false
    if (!searchQuery) return true
    const q = searchQuery.toLowerCase()
    return (
      u.FullName.toLowerCase().includes(q) ||
      u.Email.toLowerCase().includes(q) ||
      u.Phone.includes(q)
    )
  })

  const totalPages = Math.ceil(filtered.length / perPage)
  const startIdx = (currentPage - 1) * perPage
  const paginated = filtered.slice(startIdx, startIdx + perPage)

  const handleUpdateUser = async (userId, payload, successMsg) => {
    try {
      const res = await fetch(`${API}/api/nguoi-dung/${userId}/role`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      })
      const data = await res.json()
      if (!res.ok || !data?.success) {
        showToast(data?.message || 'Không thể cập nhật tài khoản!', 'error')
        return
      }
      setUsers((prev) =>
        prev.map((u) =>
          u.UserID === userId
            ? {
                ...u,
                Role: data.vai_tro ?? u.Role,
                Status: data.dang_hoat_dong ? 'Active' : 'Inactive',
              }
            : u
        )
      )
      showToast(successMsg)
    } catch {
      showToast('Lỗi kết nối máy chủ!', 'error')
    }
  }

  const handleCreateAccount = async (e) => {
    e.preventDefault()
    if (creating) return
    setCreating(true)
    try {
      const res = await fetch(`${API}/api/nguoi-dung/admin/create`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(createForm),
      })
      const data = await res.json()
      if (!res.ok || !data?.success) {
        showToast(data?.message || 'Không thể tạo tài khoản!', 'error')
        return
      }
      showToast(data.message || 'Đã tạo tài khoản thành công!')
      setCreateModalOpen(false)
      setCreateForm({
        ho_ten: '',
        email: '',
        so_dien_thoai: '',
        mat_khau: '',
        vai_tro: 'CSKH',
      })
      fetchUsers()
    } catch {
      showToast('Lỗi kết nối máy chủ!', 'error')
    } finally {
      setCreating(false)
    }
  }

  const getPageNumbers = () => {
    const pages = []
    const max = 5
    let start = Math.max(1, currentPage - Math.floor(max / 2))
    let end = Math.min(totalPages, start + max - 1)
    if (end - start + 1 < max) start = Math.max(1, end - max + 1)
    for (let i = start; i <= end; i++) pages.push(i)
    return pages
  }

  const cskhCount = users.filter((u) => u.Role === 'CSKH').length

  return (
    <div className="pm">
      <div className="pm-page-header">
        <div className="pm-page-header__left">
          <h1>Quản lý người dùng & CSKH</h1>
          <p>Quản lý tài khoản khách hàng, nhân viên CSKH và phân quyền vai trò</p>
        </div>
        <div className="pm-page-header__stats">
          <div className="pm-stat-card">
            <div className="pm-stat-card__value">{users.length}</div>
            <div className="pm-stat-card__label">Tổng tài khoản</div>
          </div>
          <div className="pm-stat-card">
            <div className="pm-stat-card__value">{cskhCount}</div>
            <div className="pm-stat-card__label">Nhân viên CSKH</div>
          </div>
        </div>
      </div>

      <div className="pm-toolbar">
        <div className="pm-toolbar__left" style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <div className="pm-search">
            <FiSearch className="pm-search__icon" size={16} />
            <input
              type="text"
              className="pm-search__input"
              placeholder="Tìm theo tên, email, SĐT..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value)
                setCurrentPage(1)
              }}
            />
          </div>
          <select
            className="pm-search__input"
            style={{ width: 'auto', paddingLeft: '12px', paddingRight: '28px' }}
            value={roleFilter}
            onChange={(e) => {
              setRoleFilter(e.target.value)
              setCurrentPage(1)
            }}
          >
            <option value="ALL">Tất cả vai trò</option>
            <option value="CSKH">CSKH</option>
            <option value="Khách hàng">Khách hàng</option>
            <option value="Admin">Admin</option>
            <option value="Admin Tổng">Admin Tổng</option>
          </select>
        </div>

        <button
          type="button"
          onClick={() => setCreateModalOpen(true)}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#1B4332] hover:bg-[#116C4A] text-white text-sm font-semibold cursor-pointer transition-colors"
        >
          <FiUserPlus size={16} />
          <span>Tạo tài khoản CSKH</span>
        </button>
      </div>

      <div className="pm-table-wrap">
        <div className="pm-table-scroll">
          <table className="pm-table">
            <thead>
              <tr>
                <th>Mã</th>
                <th>Họ tên</th>
                <th>Email</th>
                <th>SĐT</th>
                <th>Vai trò</th>
                <th>Đơn hàng</th>
                <th>Tổng chi</th>
                <th>Trạng thái</th>
                <th style={{ width: '80px' }}>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {loading && users.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ textAlign: 'center', padding: '24px' }}>
                    Đang tải dữ liệu...
                  </td>
                </tr>
              ) : paginated.length === 0 ? (
                <tr>
                  <td colSpan={9}>
                    <div className="pm-empty">
                      <FiUsers className="pm-empty__icon" size={48} />
                      <div className="pm-empty__title">Không có người dùng</div>
                    </div>
                  </td>
                </tr>
              ) : (
                paginated.map((user) => (
                  <tr key={user.UserID}>
                    <td>{user.UserID}</td>
                    <td>
                      <span className="pm-table__product-name">{user.FullName}</span>
                    </td>
                    <td>{user.Email}</td>
                    <td>{user.Phone || '—'}</td>
                    <td>
                      {user.Role === 'Admin Tổng' ? (
                        <span className="pm-table__type-badge" style={getRoleBadgeStyle(user.Role)}>
                          {user.Role}
                        </span>
                      ) : (
                        <select
                          aria-label={`Vai trò của ${user.FullName}`}
                          value={user.Role}
                          onChange={(e) =>
                            handleUpdateUser(
                              user.UserID,
                              { vai_tro: e.target.value },
                              `Đã đổi vai trò thành ${e.target.value}!`
                            )
                          }
                          className="pm-table__type-badge"
                          style={{
                            ...getRoleBadgeStyle(user.Role),
                            border: '1px solid #DDE4DE',
                            cursor: 'pointer',
                          }}
                        >
                          {ROLE_OPTIONS.filter(
                            (r) => r !== 'Admin' || currentUser?.vai_tro === 'Admin Tổng' || user.Role === 'Admin'
                          ).map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td>{user.OrderCount}</td>
                    <td>{formatPrice(user.TotalSpent)}</td>
                    <td>
                      <span
                        className="pm-table__type-badge"
                        style={
                          user.Status === 'Active'
                            ? { background: '#e8f5e9', color: '#4caf50', cursor: 'pointer' }
                            : { background: '#fef2f2', color: '#dc2626', cursor: 'pointer' }
                        }
                        onClick={() =>
                          handleUpdateUser(
                            user.UserID,
                            { dang_hoat_dong: user.Status !== 'Active' ? 1 : 0 },
                            'Đã cập nhật trạng thái hoạt động!'
                          )
                        }
                        role="button"
                        tabIndex={0}
                        title="Click để đổi trạng thái"
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            handleUpdateUser(
                              user.UserID,
                              { dang_hoat_dong: user.Status !== 'Active' ? 1 : 0 },
                              'Đã cập nhật trạng thái hoạt động!'
                            )
                          }
                        }}
                      >
                        {user.Status === 'Active' ? 'Hoạt động' : 'Vô hiệu'}
                      </span>
                    </td>
                    <td>
                      <button
                        className="pm-table__action-btn"
                        title="Xem"
                        onClick={() => setModal({ open: true, user })}
                      >
                        <FiEye size={15} />
                      </button>
                    </td>
                  </tr>
                ))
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
                className="pm-pagination__btn"
                disabled={currentPage === 1}
                onClick={() => setCurrentPage((p) => p - 1)}
              >
                <FiChevronLeft size={16} />
              </button>
              {getPageNumbers().map((p) => (
                <button
                  key={p}
                  className={`pm-pagination__btn ${currentPage === p ? 'pm-pagination__btn--active' : ''}`}
                  onClick={() => setCurrentPage(p)}
                >
                  {p}
                </button>
              ))}
              <button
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

      {/* Modal xem chi tiết */}
      {modal.open && modal.user && (
        <div className="pm-modal-overlay" onClick={() => setModal({ open: false, user: null })}>
          <div className="pm-modal" onClick={(e) => e.stopPropagation()}>
            <div className="pm-modal__header">
              <h2 className="pm-modal__title">
                <FiUser size={18} /> Thông tin người dùng
              </h2>
              <button
                className="pm-modal__close"
                onClick={() => setModal({ open: false, user: null })}
              >
                <FiX size={18} />
              </button>
            </div>
            <div className="pm-modal__body">
              <div className="pm-detail">
                <div className="pm-detail__item">
                  <span className="pm-detail__label">Mã</span>
                  <span className="pm-detail__value">{modal.user.UserID}</span>
                </div>
                <div className="pm-detail__item">
                  <span className="pm-detail__label">Vai trò</span>
                  <span className="pm-detail__value">{modal.user.Role}</span>
                </div>
                <div className="pm-detail__item">
                  <span className="pm-detail__label">Họ tên</span>
                  <span className="pm-detail__value">{modal.user.FullName}</span>
                </div>
                <div className="pm-detail__item">
                  <span className="pm-detail__label">Email</span>
                  <span className="pm-detail__value">{modal.user.Email}</span>
                </div>
                <div className="pm-detail__item">
                  <span className="pm-detail__label">Số điện thoại</span>
                  <span className="pm-detail__value">{modal.user.Phone || '—'}</span>
                </div>
                <div className="pm-detail__item">
                  <span className="pm-detail__label">Trạng thái</span>
                  <span className="pm-detail__value">
                    {modal.user.Status === 'Active' ? 'Đang hoạt động' : 'Vô hiệu'}
                  </span>
                </div>
                <div className="pm-detail__item">
                  <span className="pm-detail__label">Số đơn hàng</span>
                  <span className="pm-detail__value">{modal.user.OrderCount}</span>
                </div>
                <div className="pm-detail__item">
                  <span className="pm-detail__label">Tổng chi tiêu</span>
                  <span className="pm-detail__value">{formatPrice(modal.user.TotalSpent)}</span>
                </div>
                <div className="pm-detail__item">
                  <span className="pm-detail__label">Ngày đăng ký</span>
                  <span className="pm-detail__value">{modal.user.CreateDate}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal tạo tài khoản CSKH */}
      {createModalOpen && (
        <div className="pm-modal-overlay" onClick={() => setCreateModalOpen(false)}>
          <div className="pm-modal" onClick={(e) => e.stopPropagation()}>
            <div className="pm-modal__header">
              <h2 className="pm-modal__title">
                <FiUserPlus size={18} /> Tạo tài khoản nhân viên CSKH
              </h2>
              <button className="pm-modal__close" onClick={() => setCreateModalOpen(false)}>
                <FiX size={18} />
              </button>
            </div>
            <form onSubmit={handleCreateAccount} className="pm-modal__body space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#1F2937] mb-1">Họ tên</label>
                <input
                  type="text"
                  required
                  value={createForm.ho_ten}
                  onChange={(e) => setCreateForm((p) => ({ ...p, ho_ten: e.target.value }))}
                  placeholder="Ví dụ: CSKH Mai Anh"
                  className="w-full px-3 py-2 rounded-lg border border-[#DDE4DE] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#1F2937] mb-1">Email đăng nhập</label>
                <input
                  type="email"
                  required
                  value={createForm.email}
                  onChange={(e) => setCreateForm((p) => ({ ...p, email: e.target.value }))}
                  placeholder="cskh1@aether.vn"
                  className="w-full px-3 py-2 rounded-lg border border-[#DDE4DE] text-sm"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#1F2937] mb-1">Số điện thoại</label>
                  <input
                    type="text"
                    value={createForm.so_dien_thoai}
                    onChange={(e) => setCreateForm((p) => ({ ...p, so_dien_thoai: e.target.value }))}
                    placeholder="090xxxxxxx"
                    className="w-full px-3 py-2 rounded-lg border border-[#DDE4DE] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#1F2937] mb-1">Vai trò</label>
                  <select
                    value={createForm.vai_tro}
                    onChange={(e) => setCreateForm((p) => ({ ...p, vai_tro: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-[#DDE4DE] text-sm bg-white"
                  >
                    <option value="CSKH">CSKH (Chỉ Chat 1-1)</option>
                    <option value="Khách hàng">Khách hàng</option>
                    {currentUser?.vai_tro === 'Admin Tổng' && <option value="Admin">Admin</option>}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#1F2937] mb-1">
                  Mật khẩu (tối thiểu 6 ký tự)
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={createForm.mat_khau}
                  onChange={(e) => setCreateForm((p) => ({ ...p, mat_khau: e.target.value }))}
                  placeholder="••••••"
                  className="w-full px-3 py-2 rounded-lg border border-[#DDE4DE] text-sm"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreateModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-[#DDE4DE] text-sm cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 rounded-lg bg-[#1B4332] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
                >
                  {creating ? 'Đang tạo...' : 'Tạo tài khoản'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {toast && (
        <div className={`pm-toast pm-toast--${toast.type}`}>
          {toast.type === 'success' ? <FiCheck size={16} /> : <FiAlertCircle size={16} />}
          {toast.message}
        </div>
      )}
    </div>
  )
}

export default UserManager
