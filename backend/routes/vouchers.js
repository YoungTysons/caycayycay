const express = require('express')
const router = express.Router()
const { query } = require('../db')
const { verifyToken, requireAdmin } = require('../middleware/authMiddleware')
const { logAudit } = require('../utils/auditLogger')

const VALID_DISCOUNT_TYPES = new Set(['PhanTram', 'TienMat'])

function normalizeDateTimeInput(val) {
  if (val === undefined || val === null) return null
  const trimmed = String(val).trim()
  if (!trimmed) return null
  // Chấp nhận "YYYY-MM-DD" hoặc "YYYY-MM-DDTHH:mm" -> chuẩn hóa thành "YYYY-MM-DD HH:mm:ss"
  const normalized = trimmed.replace('T', ' ')
  const parsed = new Date(trimmed)
  if (Number.isNaN(parsed.getTime())) return undefined
  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    return `${normalized} 00:00:00`
  }
  if (/^\d{4}-\d{2}-\d{2}\s\d{2}:\d{2}$/.test(normalized)) {
    return `${normalized}:00`
  }
  return normalized.slice(0, 19)
}

function validateVoucherPayload(body = {}) {
  const ma_voucher = String(body.ma_voucher || '').trim().toUpperCase()
  if (!/^[A-Z0-9_-]{2,50}$/.test(ma_voucher)) {
    return {
      error: 'Mã phiếu giảm giá phải từ 2–50 ký tự, chỉ gồm chữ in hoa không dấu, số, "_" hoặc "-".',
    }
  }

  const mo_ta = String(body.mo_ta || '').trim().slice(0, 255)
  const loai_giam_gia = VALID_DISCOUNT_TYPES.has(body.loai_giam_gia)
    ? body.loai_giam_gia
    : 'PhanTram'

  const gia_tri = Number(body.gia_tri)
  if (!Number.isFinite(gia_tri) || gia_tri <= 0) {
    return { error: 'Giá trị giảm phải lớn hơn 0!' }
  }
  if (loai_giam_gia === 'PhanTram' && gia_tri > 100) {
    return { error: 'Giá trị giảm theo phần trăm không được vượt quá 100%!' }
  }

  const minOrderRaw = body.gia_tri_don_hang_toi_thieu
  const gia_tri_don_hang_toi_thieu =
    minOrderRaw === '' || minOrderRaw === null || minOrderRaw === undefined
      ? 0
      : Number(minOrderRaw)
  if (!Number.isFinite(gia_tri_don_hang_toi_thieu) || gia_tri_don_hang_toi_thieu < 0) {
    return { error: 'Giá trị đơn hàng tối thiểu phải >= 0!' }
  }

  const maxDiscountRaw = body.giam_toi_da
  let giam_toi_da = null
  if (maxDiscountRaw !== '' && maxDiscountRaw !== null && maxDiscountRaw !== undefined) {
    giam_toi_da = Number(maxDiscountRaw)
    if (!Number.isFinite(giam_toi_da) || giam_toi_da < 0) {
      return { error: 'Mức giảm tối đa phải >= 0!' }
    }
  }

  const so_luong = parseInt(body.so_luong, 10)
  if (!Number.isInteger(so_luong) || so_luong < 0) {
    return { error: 'Số lượng lượt sử dụng phải là số nguyên >= 0!' }
  }

  const ngay_bat_dau = normalizeDateTimeInput(body.ngay_bat_dau)
  if (ngay_bat_dau === undefined) {
    return { error: 'Ngày bắt đầu không hợp lệ!' }
  }

  let ngay_ket_thuc = normalizeDateTimeInput(body.ngay_ket_thuc)
  if (ngay_ket_thuc === undefined) {
    return { error: 'Ngày kết thúc không hợp lệ!' }
  }
  // Nếu chỉ nhập ngày YYYY-MM-DD cho ngày kết thúc -> mặc định hết ngày 23:59:59
  if (
    ngay_ket_thuc &&
    typeof body.ngay_ket_thuc === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(body.ngay_ket_thuc.trim())
  ) {
    ngay_ket_thuc = `${body.ngay_ket_thuc.trim()} 23:59:59`
  }

  if (ngay_bat_dau && ngay_ket_thuc && new Date(ngay_ket_thuc) <= new Date(ngay_bat_dau)) {
    return { error: 'Ngày kết thúc phải sau ngày bắt đầu!' }
  }

  const trang_thai = body.trang_thai === false || Number(body.trang_thai) === 0 ? 0 : 1

  return {
    data: {
      ma_voucher,
      mo_ta: mo_ta || null,
      loai_giam_gia,
      gia_tri,
      gia_tri_don_hang_toi_thieu,
      giam_toi_da,
      so_luong,
      ngay_bat_dau,
      ngay_ket_thuc,
      trang_thai,
    },
  }
}

// GET /api/vouchers - [ADMIN] Lấy tất cả phiếu giảm giá
router.get('/', verifyToken, requireAdmin, async (req, res) => {
  try {
    const result = await query(`
      SELECT id, ma_voucher, mo_ta, loai_giam_gia, gia_tri,
             gia_tri_don_hang_toi_thieu, giam_toi_da, so_luong,
             ngay_bat_dau, ngay_ket_thuc, trang_thai
      FROM Vouchers
      ORDER BY id DESC
    `)
    res.json(result.recordset)
  } catch (err) {
    console.error('[Vouchers/GET] Error:', err.message)
    res.status(500).json({ success: false, message: 'Lỗi lấy danh sách phiếu giảm giá!' })
  }
})

// POST /api/vouchers - [ADMIN] Thêm phiếu giảm giá mới
router.post('/', verifyToken, requireAdmin, async (req, res) => {
  const { error, data } = validateVoucherPayload(req.body)
  if (error) {
    return res.status(400).json({ success: false, message: error })
  }

  try {
    const exist = await query(
      `SELECT id FROM Vouchers WHERE UPPER(ma_voucher) = @ma_voucher LIMIT 1`,
      { ma_voucher: data.ma_voucher }
    )
    if (exist.recordset.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Mã giảm giá "${data.ma_voucher}" đã tồn tại!`,
      })
    }

    const insertRes = await query(
      `INSERT INTO Vouchers (
        ma_voucher, mo_ta, loai_giam_gia, gia_tri,
        gia_tri_don_hang_toi_thieu, giam_toi_da, so_luong,
        ngay_bat_dau, ngay_ket_thuc, trang_thai
      ) VALUES (
        @ma_voucher, @mo_ta, @loai_giam_gia, @gia_tri,
        @gia_tri_don_hang_toi_thieu, @giam_toi_da, @so_luong,
        COALESCE(@ngay_bat_dau, NOW()), @ngay_ket_thuc, @trang_thai
      )`,
      data
    )

    const created = await query(`SELECT * FROM Vouchers WHERE id = @id`, { id: insertRes.insertId })
    logAudit(req, 'THEM_VOUCHER', `Vouchers#${insertRes.insertId}`, {
      ma_voucher: data.ma_voucher,
      loai_giam_gia: data.loai_giam_gia,
      gia_tri: data.gia_tri,
    })

    return res.status(201).json({
      success: true,
      message: `Đã tạo phiếu giảm giá ${data.ma_voucher}!`,
      voucher: created.recordset[0],
    })
  } catch (err) {
    console.error('[Vouchers/POST] Error:', err.message)
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ success: false, message: 'Mã phiếu giảm giá đã tồn tại!' })
    }
    return res.status(500).json({ success: false, message: 'Lỗi tạo phiếu giảm giá!' })
  }
})

// PUT /api/vouchers/:id - [ADMIN] Cập nhật phiếu giảm giá
router.put('/:id', verifyToken, requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ success: false, message: 'ID phiếu giảm giá không hợp lệ!' })
  }

  const { error, data } = validateVoucherPayload(req.body)
  if (error) {
    return res.status(400).json({ success: false, message: error })
  }

  try {
    const existing = await query(`SELECT id FROM Vouchers WHERE id = @id`, { id })
    if (!existing.recordset.length) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy phiếu giảm giá!' })
    }

    const dup = await query(
      `SELECT id FROM Vouchers WHERE UPPER(ma_voucher) = @ma_voucher AND id <> @id LIMIT 1`,
      { ma_voucher: data.ma_voucher, id }
    )
    if (dup.recordset.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Mã giảm giá "${data.ma_voucher}" đã được dùng bởi phiếu khác!`,
      })
    }

    await query(
      `UPDATE Vouchers SET
        ma_voucher = @ma_voucher,
        mo_ta = @mo_ta,
        loai_giam_gia = @loai_giam_gia,
        gia_tri = @gia_tri,
        gia_tri_don_hang_toi_thieu = @gia_tri_don_hang_toi_thieu,
        giam_toi_da = @giam_toi_da,
        so_luong = @so_luong,
        ngay_bat_dau = COALESCE(@ngay_bat_dau, ngay_bat_dau),
        ngay_ket_thuc = @ngay_ket_thuc,
        trang_thai = @trang_thai
       WHERE id = @id`,
      { ...data, id }
    )

    const updated = await query(`SELECT * FROM Vouchers WHERE id = @id`, { id })
    logAudit(req, 'SUA_VOUCHER', `Vouchers#${id}`, {
      ma_voucher: data.ma_voucher,
      loai_giam_gia: data.loai_giam_gia,
      gia_tri: data.gia_tri,
    })

    return res.json({
      success: true,
      message: `Đã cập nhật phiếu giảm giá ${data.ma_voucher}!`,
      voucher: updated.recordset[0],
    })
  } catch (err) {
    console.error('[Vouchers/PUT] Error:', err.message)
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ success: false, message: 'Mã phiếu giảm giá đã tồn tại!' })
    }
    return res.status(500).json({ success: false, message: 'Lỗi cập nhật phiếu giảm giá!' })
  }
})

// PATCH /api/vouchers/:id/toggle - [ADMIN] Bật / tắt nhanh trạng thái phiếu
router.patch('/:id/toggle', verifyToken, requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ success: false, message: 'ID không hợp lệ!' })
  }

  try {
    const existing = await query(`SELECT id, ma_voucher, trang_thai FROM Vouchers WHERE id = @id`, { id })
    if (!existing.recordset.length) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy phiếu giảm giá!' })
    }

    const nextState = existing.recordset[0].trang_thai ? 0 : 1
    await query(`UPDATE Vouchers SET trang_thai = @nextState WHERE id = @id`, { nextState, id })
    logAudit(req, 'TOGGLE_VOUCHER', `Vouchers#${id}`, {
      ma_voucher: existing.recordset[0].ma_voucher,
      trang_thai: nextState,
    })

    return res.json({
      success: true,
      trang_thai: nextState,
      message: nextState ? 'Đã kích hoạt phiếu giảm giá!' : 'Đã tạm tắt phiếu giảm giá!',
    })
  } catch (err) {
    console.error('[Vouchers/Toggle] Error:', err.message)
    return res.status(500).json({ success: false, message: 'Lỗi đổi trạng thái phiếu giảm giá!' })
  }
})

// DELETE /api/vouchers/:id - [ADMIN] Xóa phiếu giảm giá
router.delete('/:id', verifyToken, requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ success: false, message: 'ID phiếu giảm giá không hợp lệ!' })
  }

  try {
    const existing = await query(`SELECT id, ma_voucher FROM Vouchers WHERE id = @id`, { id })
    if (!existing.recordset.length) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy phiếu giảm giá!' })
    }

    await query(`DELETE FROM Vouchers WHERE id = @id`, { id })
    logAudit(req, 'XOA_VOUCHER', `Vouchers#${id}`, { ma_voucher: existing.recordset[0].ma_voucher })

    return res.json({
      success: true,
      message: `Đã xóa phiếu giảm giá ${existing.recordset[0].ma_voucher}!`,
    })
  } catch (err) {
    console.error('[Vouchers/DELETE] Error:', err.message)
    return res.status(500).json({ success: false, message: 'Lỗi xóa phiếu giảm giá!' })
  }
})

module.exports = router
