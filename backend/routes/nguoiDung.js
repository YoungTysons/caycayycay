const express = require('express')
const router = express.Router()
const bcrypt = require('bcrypt')
const { query } = require('../db')
const { verifyToken, requireAdmin, ADMIN_ROLES } = require('../middleware/authMiddleware')
const { logAudit } = require('../utils/auditLogger')

const ASSIGNABLE_ROLES = ['Khách hàng', 'CSKH', 'Admin']

function canAccessUser(req, targetUserId) {
  if (!req.user) return false
  if (ADMIN_ROLES.includes(req.user.vai_tro)) return true
  return Number(req.user.id) === Number(targetUserId)
}

// GET /api/nguoi-dung - Lấy danh sách user (Admin) kèm số đơn hàng và tổng chi
router.get('/', verifyToken, requireAdmin, async (req, res) => {
  try {
    const result = await query(`
      SELECT 
        n.id, n.email, n.ho_ten, n.so_dien_thoai, n.vai_tro, n.dang_hoat_dong, n.ngay_tao,
        COUNT(d.id) AS so_don_hang,
        IFNULL(SUM(d.tong_tien_hang), 0) AS tong_chi_tieu
      FROM NguoiDung n
      LEFT JOIN DonHang d ON d.id_nguoi_dung = n.id
      GROUP BY n.id, n.email, n.ho_ten, n.so_dien_thoai, n.vai_tro, n.dang_hoat_dong, n.ngay_tao
      ORDER BY n.ngay_tao DESC
    `)
    res.json(result.recordset)
  } catch (err) {
    res.status(500).json({ error: 'Lỗi lấy danh sách người dùng' })
  }
})

// Vô hiệu hóa endpoint cũ không an toàn (không dùng bcrypt / không kiểm tra chính sách mật khẩu)
router.post('/dang-ky', (req, res) => {
  res.status(410).json({ error: 'Endpoint đã ngừng hỗ trợ. Vui lòng dùng /api/auth/register' })
})

router.post('/dang-nhap', (req, res) => {
  res.status(410).json({ error: 'Endpoint đã ngừng hỗ trợ. Vui lòng dùng /api/auth/login' })
})

// GET /api/nguoi-dung/profile/:id - Lấy hồ sơ cá nhân (chỉ chính chủ hoặc Admin)
router.get('/profile/:id', verifyToken, async (req, res) => {
  if (!canAccessUser(req, req.params.id)) {
    return res.status(403).json({ error: 'Bạn không có quyền xem hồ sơ người khác!' })
  }
  try {
    const result = await query(`
      SELECT id, email, ho_ten, so_dien_thoai, dia_chi, anh_dai_dien, so_cccd, ngay_sinh, gioi_tinh, que_quan 
      FROM NguoiDung WHERE id = @id
    `, { id: req.params.id })
    if (!result.recordset.length) return res.status(404).json({ error: 'Không tìm thấy người dùng' })
    res.json(result.recordset[0])
  } catch (err) {
    res.status(500).json({ error: 'Lỗi lấy hồ sơ' })
  }
})

// PUT /api/nguoi-dung/profile/:id - Cập nhật hồ sơ (chỉ chính chủ hoặc Admin)
router.put('/profile/:id', verifyToken, async (req, res) => {
  if (!canAccessUser(req, req.params.id)) {
    return res.status(403).json({ error: 'Bạn không có quyền sửa hồ sơ người khác!' })
  }
  const { ho_ten, so_dien_thoai, dia_chi, anh_dai_dien, so_cccd, ngay_sinh, gioi_tinh, que_quan } = req.body
  try {
    // Không lưu Base64 vào DB (quá lớn), chỉ lưu nếu là URL
    const anhToSave = (anh_dai_dien && !anh_dai_dien.startsWith('data:')) ? anh_dai_dien : null

    await query(`
      UPDATE NguoiDung SET
        ho_ten         = CASE WHEN @ho_ten IS NOT NULL THEN @ho_ten ELSE ho_ten END,
        so_dien_thoai  = CASE WHEN @so_dien_thoai IS NOT NULL THEN @so_dien_thoai ELSE so_dien_thoai END,
        dia_chi        = CASE WHEN @dia_chi IS NOT NULL THEN @dia_chi ELSE dia_chi END,
        anh_dai_dien   = CASE WHEN @anh_dai_dien IS NOT NULL THEN @anh_dai_dien ELSE anh_dai_dien END,
        so_cccd        = CASE WHEN @so_cccd IS NOT NULL THEN @so_cccd ELSE so_cccd END,
        ngay_sinh      = CASE WHEN @ngay_sinh IS NOT NULL THEN @ngay_sinh ELSE ngay_sinh END,
        gioi_tinh      = CASE WHEN @gioi_tinh IS NOT NULL THEN @gioi_tinh ELSE gioi_tinh END,
        que_quan       = CASE WHEN @que_quan IS NOT NULL THEN @que_quan ELSE que_quan END
      WHERE id = @id
    `, {
      id: req.params.id,
      ho_ten:         ho_ten          ? ho_ten.trim()          : null,
      so_dien_thoai:  so_dien_thoai   ? so_dien_thoai.replace(/\s/g, '') : null,
      dia_chi:        dia_chi         ? dia_chi.trim()         : null,
      anh_dai_dien:   anhToSave,
      so_cccd:        so_cccd         ? so_cccd.trim()         : null,
      ngay_sinh:      ngay_sinh       ? ngay_sinh              : null,
      gioi_tinh:      gioi_tinh       ? gioi_tinh              : null,
      que_quan:       que_quan        ? que_quan.trim()        : null,
    })
    logAudit(req, 'CAP_NHAT_HO_SO', `NguoiDung#${req.params.id}`)
    res.json({ message: 'Cập nhật hồ sơ thành công!' })
  } catch (err) {
    console.error('Lỗi cập nhật hồ sơ:', err)
    res.status(500).json({ error: 'Lỗi cập nhật hồ sơ' })
  }
})

// GET /api/nguoi-dung/addresses - Lấy danh sách địa chỉ của user đăng nhập
router.get('/addresses', verifyToken, async (req, res) => {
  const userId = ADMIN_ROLES.includes(req.user.vai_tro) && req.query.userId
    ? req.query.userId
    : req.user.id
  try {
    const result = await query(`
      SELECT * FROM DiaChiNguoiDung WHERE user_id = @userId
    `, { userId })
    res.json(result.recordset)
  } catch (err) {
    res.status(500).json({ error: 'Lỗi lấy danh sách địa chỉ' })
  }
})

// POST /api/nguoi-dung/addresses - Thêm địa chỉ mới
router.post('/addresses', verifyToken, async (req, res) => {
  const { ho_ten, so_dien_thoai, dia_chi } = req.body
  const uId = req.user.id
  try {
    const result = await query(`
      INSERT INTO DiaChiNguoiDung (user_id, ho_ten, so_dien_thoai, dia_chi, is_default)
      VALUES (@uId, @ho_ten, @so_dien_thoai, @dia_chi, 0)
    `, { uId, ho_ten, so_dien_thoai, dia_chi })
    const created = await query('SELECT * FROM DiaChiNguoiDung WHERE id = @id', { id: result.insertId })
    res.status(201).json(created.recordset[0])
  } catch (err) {
    res.status(500).json({ error: 'Lỗi lưu địa chỉ' })
  }
})

// Cập nhật địa chỉ (chỉ chính chủ hoặc Admin)
router.put('/addresses/:id', verifyToken, async (req, res) => {
  const { ho_ten, so_dien_thoai, dia_chi } = req.body
  try {
    const sql = ADMIN_ROLES.includes(req.user.vai_tro)
      ? `UPDATE DiaChiNguoiDung SET ho_ten=@ho_ten, so_dien_thoai=@so_dien_thoai, dia_chi=@dia_chi WHERE id=@id`
      : `UPDATE DiaChiNguoiDung SET ho_ten=@ho_ten, so_dien_thoai=@so_dien_thoai, dia_chi=@dia_chi WHERE id=@id AND user_id=@userId`

    await query(sql, { id: req.params.id, userId: req.user.id, ho_ten, so_dien_thoai, dia_chi })
    res.json({ message: 'Cập nhật thành công!' })
  } catch (err) {
    res.status(500).json({ error: 'Lỗi cập nhật địa chỉ' })
  }
})

// Xóa địa chỉ (chỉ chính chủ hoặc Admin)
router.delete('/addresses/:id', verifyToken, async (req, res) => {
  try {
    const sql = ADMIN_ROLES.includes(req.user.vai_tro)
      ? `DELETE FROM DiaChiNguoiDung WHERE id = @id`
      : `DELETE FROM DiaChiNguoiDung WHERE id = @id AND user_id = @userId`

    await query(sql, { id: req.params.id, userId: req.user.id })
    res.json({ message: 'Xóa thành công!' })
  } catch (err) {
    res.status(500).json({ error: 'Lỗi xóa địa chỉ' })
  }
})

// POST /api/nguoi-dung/admin/create - Admin tạo nhanh tài khoản CSKH / Khách hàng
router.post('/admin/create', verifyToken, requireAdmin, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase()
  const hoTen = String(req.body?.ho_ten || '').trim()
  const matKhau = String(req.body?.mat_khau || '')
  const soDienThoai = req.body?.so_dien_thoai ? String(req.body.so_dien_thoai).replace(/\s/g, '') : null
  const vaiTro = String(req.body?.vai_tro || 'CSKH').trim()

  if (!email || !hoTen || !matKhau) {
    return res.status(400).json({ success: false, message: 'Vui lòng nhập đầy đủ họ tên, email và mật khẩu!' })
  }
  if (matKhau.length < 6) {
    return res.status(400).json({ success: false, message: 'Mật khẩu tối thiểu 6 ký tự!' })
  }
  if (!ASSIGNABLE_ROLES.includes(vaiTro)) {
    return res.status(400).json({ success: false, message: 'Vai trò không hợp lệ!' })
  }
  if (vaiTro === 'Admin' && req.user.vai_tro !== 'Admin Tổng') {
    return res.status(403).json({ success: false, message: 'Chỉ Admin Tổng mới được tạo tài khoản Admin!' })
  }

  try {
    const dup = await query('SELECT id FROM NguoiDung WHERE email = @email', { email })
    if (dup.recordset.length > 0) {
      return res.status(409).json({ success: false, message: 'Email này đã tồn tại trong hệ thống!' })
    }

    const hash = await bcrypt.hash(matKhau, 10)
    const laAdmin = vaiTro === 'Admin' ? 1 : 0
    const ins = await query(
      `INSERT INTO NguoiDung (email, mat_khau_hash, ho_ten, so_dien_thoai, vai_tro, la_admin, dang_hoat_dong, ngay_doi_mat_khau)
       VALUES (@email, @hash, @hoTen, @sdt, @vaiTro, @laAdmin, 1, NOW())`,
      { email, hash, hoTen, sdt: soDienThoai, vaiTro, laAdmin }
    )

    const createdRes = await query(
      `SELECT id, email, ho_ten, so_dien_thoai, vai_tro, dang_hoat_dong, ngay_tao
       FROM NguoiDung WHERE id = @id`,
      { id: ins.insertId }
    )
    logAudit(req, 'TAO_TAI_KHOAN', `NguoiDung#${ins.insertId}`, `role=${vaiTro}`)
    res.status(201).json({ success: true, message: `Đã tạo tài khoản ${vaiTro} thành công!`, user: createdRes.recordset[0] })
  } catch (err) {
    console.error('[NguoiDung/admin/create] Error:', err.message)
    res.status(500).json({ success: false, message: 'Lỗi tạo tài khoản!' })
  }
})

// PATCH /api/nguoi-dung/:id/role - Admin cập nhật vai trò / trạng thái hoạt động
router.patch('/:id/role', verifyToken, requireAdmin, async (req, res) => {
  const targetId = parseInt(req.params.id, 10)
  if (!Number.isInteger(targetId) || targetId <= 0) {
    return res.status(400).json({ success: false, message: 'ID người dùng không hợp lệ!' })
  }

  const nextRole = req.body?.vai_tro ? String(req.body.vai_tro).trim() : null
  const nextActive = typeof req.body?.dang_hoat_dong === 'boolean' || req.body?.dang_hoat_dong === 0 || req.body?.dang_hoat_dong === 1
    ? (req.body.dang_hoat_dong ? 1 : 0)
    : null

  if (nextRole && !ASSIGNABLE_ROLES.includes(nextRole)) {
    return res.status(400).json({ success: false, message: 'Vai trò không hợp lệ!' })
  }

  try {
    const existingRes = await query('SELECT id, vai_tro, dang_hoat_dong FROM NguoiDung WHERE id = @id', { id: targetId })
    if (!existingRes.recordset.length) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy người dùng!' })
    }
    const target = existingRes.recordset[0]

    if (target.vai_tro === 'Admin Tổng' && req.user.vai_tro !== 'Admin Tổng') {
      return res.status(403).json({ success: false, message: 'Không thể chỉnh sửa tài khoản Admin Tổng!' })
    }
    if (nextRole === 'Admin' && req.user.vai_tro !== 'Admin Tổng') {
      return res.status(403).json({ success: false, message: 'Chỉ Admin Tổng mới được phân quyền Admin!' })
    }
    if (Number(targetId) === Number(req.user.id) && (nextActive === 0 || (nextRole && nextRole !== req.user.vai_tro))) {
      return res.status(400).json({ success: false, message: 'Không thể tự khóa hoặc hạ quyền chính mình!' })
    }

    const finalRole = nextRole || target.vai_tro
    const finalActive = nextActive !== null ? nextActive : target.dang_hoat_dong
    const laAdmin = ADMIN_ROLES.includes(finalRole) ? 1 : 0

    await query(
      `UPDATE NguoiDung SET vai_tro = @vaiTro, la_admin = @laAdmin, dang_hoat_dong = @active WHERE id = @id`,
      { id: targetId, vaiTro: finalRole, laAdmin, active: finalActive }
    )
    logAudit(req, 'CAP_NHAT_VAI_TRO', `NguoiDung#${targetId}`, `role=${finalRole},active=${finalActive}`)
    res.json({ success: true, message: 'Cập nhật tài khoản thành công!', vai_tro: finalRole, dang_hoat_dong: finalActive })
  } catch (err) {
    console.error('[NguoiDung/role] Error:', err.message)
    res.status(500).json({ success: false, message: 'Lỗi cập nhật tài khoản!' })
  }
})

module.exports = router
