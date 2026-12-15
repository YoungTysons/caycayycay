const express = require('express')
const router = express.Router()
const bcrypt = require('bcrypt')
const { prisma, query } = require('../db')
const { verifyToken, requireAdmin, invalidateUserCache, ADMIN_ROLES } = require('../middleware/authMiddleware')
const { logAudit } = require('../utils/auditLogger')
const { normalizeShippingAddress, validateShippingAddress } = require('../utils/addressValidator')

const ASSIGNABLE_ROLES = ['Khách hàng', 'CSKH', 'Admin']

function canAccessUser(req, targetUserId) {
  if (!req.user) return false
  if (ADMIN_ROLES.includes(req.user.vai_tro)) return true
  return Number(req.user.id) === Number(targetUserId)
}

// GET /api/nguoi-dung - Lấy danh sách user (Admin) kèm số đơn hàng và tổng chi
router.get('/', verifyToken, requireAdmin, async (req, res) => {
  try {
    const users = await prisma.nguoiDung.findMany({
      select: {
        id: true,
        email: true,
        ho_ten: true,
        so_dien_thoai: true,
        vai_tro: true,
        dang_hoat_dong: true,
        ngay_tao: true,
        don_hang_list: {
          select: { tong_tien_hang: true }
        }
      },
      orderBy: { ngay_tao: 'desc' }
    })

    const formatted = users.map(({ don_hang_list, ...u }) => ({
      ...u,
      so_don_hang: don_hang_list.length,
      tong_chi_tieu: don_hang_list.reduce((sum, d) => sum + Number(d.tong_tien_hang || 0), 0)
    }))

    res.json(formatted)
  } catch (err) {
    console.error('Lỗi lấy danh sách người dùng:', err)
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
  const userId = Number(req.params.id)
  if (Number.isNaN(userId)) return res.status(400).json({ error: 'ID không hợp lệ' })

  try {
    const user = await prisma.nguoiDung.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        ho_ten: true,
        so_dien_thoai: true,
        dia_chi: true,
        anh_dai_dien: true,
        so_cccd: true,
        ngay_sinh: true,
        gioi_tinh: true,
        que_quan: true
      }
    })
    if (!user) return res.status(404).json({ error: 'Không tìm thấy người dùng' })
    res.json(user)
  } catch (err) {
    res.status(500).json({ error: 'Lỗi lấy hồ sơ' })
  }
})

// PUT /api/nguoi-dung/profile/:id - Cập nhật hồ sơ (chỉ chính chủ hoặc Admin)
router.put('/profile/:id', verifyToken, async (req, res) => {
  if (!canAccessUser(req, req.params.id)) {
    return res.status(403).json({ error: 'Bạn không có quyền sửa hồ sơ người khác!' })
  }
  const userId = Number(req.params.id)
  if (Number.isNaN(userId)) return res.status(400).json({ error: 'ID không hợp lệ' })

  const { ho_ten, so_dien_thoai, dia_chi, anh_dai_dien, so_cccd, ngay_sinh, gioi_tinh, que_quan } = req.body
  try {
    // Không lưu Base64 vào DB (quá lớn), chỉ lưu nếu là URL
    const anhToSave = (anh_dai_dien && !anh_dai_dien.startsWith('data:')) ? anh_dai_dien : null

    const dataToUpdate = {}
    if (ho_ten) dataToUpdate.ho_ten = ho_ten.trim()
    if (so_dien_thoai) dataToUpdate.so_dien_thoai = so_dien_thoai.replace(/\s/g, '')
    if (dia_chi) {
      const normalized = normalizeShippingAddress(dia_chi)
      if (normalized) dataToUpdate.dia_chi = normalized
    }
    if (anhToSave) dataToUpdate.anh_dai_dien = anhToSave
    if (so_cccd) dataToUpdate.so_cccd = so_cccd.trim()
    if (ngay_sinh) {
      const parsedDate = new Date(ngay_sinh)
      if (!Number.isNaN(parsedDate.getTime())) dataToUpdate.ngay_sinh = parsedDate
    }
    if (gioi_tinh) dataToUpdate.gioi_tinh = gioi_tinh
    if (que_quan) dataToUpdate.que_quan = que_quan.trim()

    if (Object.keys(dataToUpdate).length > 0) {
      await prisma.nguoiDung.update({
        where: { id: userId },
        data: dataToUpdate
      })
    }

    logAudit(req, 'CAP_NHAT_HO_SO', `NguoiDung#${req.params.id}`)
    res.json({ message: 'Cập nhật hồ sơ thành công!' })
  } catch (err) {
    console.error('Lỗi cập nhật hồ sơ:', err)
    res.status(500).json({ error: 'Lỗi cập nhật hồ sơ' })
  }
})

// GET /api/nguoi-dung/addresses - Lấy danh sách địa chỉ của user đăng nhập
router.get('/addresses', verifyToken, async (req, res) => {
  const userId = Number(
    ADMIN_ROLES.includes(req.user.vai_tro) && req.query.userId
      ? req.query.userId
      : req.user.id
  )
  try {
    const addresses = await prisma.diaChiNguoiDung.findMany({
      where: { user_id: userId }
    })
    res.json(addresses)
  } catch (err) {
    res.status(500).json({ error: 'Lỗi lấy danh sách địa chỉ' })
  }
})

// POST /api/nguoi-dung/addresses - Thêm địa chỉ mới
router.post('/addresses', verifyToken, async (req, res) => {
  const { ho_ten, so_dien_thoai, dia_chi } = req.body
  const addrCheck = validateShippingAddress(dia_chi)
  if (!addrCheck.valid) {
    return res.status(400).json({ error: addrCheck.message })
  }
  const uId = Number(req.user.id)
  try {
    const created = await prisma.diaChiNguoiDung.create({
      data: {
        user_id: uId,
        ho_ten: String(ho_ten || '').trim(),
        so_dien_thoai: String(so_dien_thoai || '').trim(),
        dia_chi: addrCheck.normalized,
        is_default: false
      }
    })
    res.status(201).json(created)
  } catch (err) {
    res.status(500).json({ error: 'Lỗi lưu địa chỉ' })
  }
})

// Cập nhật địa chỉ (chỉ chính chủ hoặc Admin)
router.put('/addresses/:id', verifyToken, async (req, res) => {
  const { ho_ten, so_dien_thoai, dia_chi } = req.body
  const addrCheck = validateShippingAddress(dia_chi)
  if (!addrCheck.valid) {
    return res.status(400).json({ error: addrCheck.message })
  }
  const addressId = Number(req.params.id)
  try {
    const whereClause = ADMIN_ROLES.includes(req.user.vai_tro)
      ? { id: addressId }
      : { id: addressId, user_id: Number(req.user.id) }

    await prisma.diaChiNguoiDung.updateMany({
      where: whereClause,
      data: {
        ho_ten: String(ho_ten || '').trim(),
        so_dien_thoai: String(so_dien_thoai || '').trim(),
        dia_chi: addrCheck.normalized
      }
    })
    res.json({ message: 'Cập nhật thành công!' })
  } catch (err) {
    res.status(500).json({ error: 'Lỗi cập nhật địa chỉ' })
  }
})

// Xóa địa chỉ (chỉ chính chủ hoặc Admin)
router.delete('/addresses/:id', verifyToken, async (req, res) => {
  const addressId = Number(req.params.id)
  try {
    const whereClause = ADMIN_ROLES.includes(req.user.vai_tro)
      ? { id: addressId }
      : { id: addressId, user_id: Number(req.user.id) }

    await prisma.diaChiNguoiDung.deleteMany({
      where: whereClause
    })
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
    invalidateUserCache(targetId)
    logAudit(req, 'CAP_NHAT_VAI_TRO', `NguoiDung#${targetId}`, `role=${finalRole},active=${finalActive}`)
    res.json({ success: true, message: 'Cập nhật tài khoản thành công!', vai_tro: finalRole, dang_hoat_dong: finalActive })
  } catch (err) {
    console.error('[NguoiDung/role] Error:', err.message)
    res.status(500).json({ success: false, message: 'Lỗi cập nhật tài khoản!' })
  }
})

module.exports = router
