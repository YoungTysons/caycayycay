const express = require('express')
const router = express.Router()
const { prisma } = require('../db')
const { verifyToken, requireAdmin } = require('../middleware/authMiddleware')
const { logAudit } = require('../utils/auditLogger')

// GET /api/thu-chi - Lấy tất cả giao dịch (Admin)
router.get('/', verifyToken, requireAdmin, async (req, res) => {
  try {
    const rows = await prisma.thuChi.findMany({
      orderBy: [{ ngay_giao_dich: 'desc' }, { ngay_tao: 'desc' }],
    })
    res.json(
      rows.map((r) => ({
        ...r,
        so_tien: Number(r.so_tien),
      }))
    )
  } catch (err) {
    console.error('Lỗi lấy thu chi:', err)
    res.status(500).json({ error: 'Lỗi lấy danh sách thu chi' })
  }
})

// POST /api/thu-chi - Thêm giao dịch mới (Admin)
router.post('/', verifyToken, requireAdmin, async (req, res) => {
  const { loai, danh_muc, mo_ta, so_tien, ngay_giao_dich, ghi_chu } = req.body
  if (!mo_ta || !so_tien || !loai) {
    return res.status(400).json({ error: 'Thiếu thông tin bắt buộc' })
  }
  try {
    const prefix = loai === 'Thu' ? 'TN' : 'TC'
    const ma = prefix + String(Date.now()).slice(-6) + Math.random().toString(36).slice(-2).toUpperCase()
    const ngayDate = ngay_giao_dich ? new Date(ngay_giao_dich) : new Date()

    const created = await prisma.thuChi.create({
      data: {
        ma_giao_dich: ma,
        loai,
        danh_muc: danh_muc || 'Khác',
        mo_ta,
        so_tien: Number(so_tien),
        ngay_giao_dich: ngayDate,
        ghi_chu: ghi_chu || '',
      },
    })
    logAudit(req, 'THEM_THU_CHI', `ThuChi#${created.id}`, { loai, so_tien, mo_ta })
    res.status(201).json({ ...created, so_tien: Number(created.so_tien) })
  } catch (err) {
    console.error('Lỗi thêm thu chi:', err)
    res.status(500).json({ error: 'Lỗi thêm giao dịch' })
  }
})

// PUT /api/thu-chi/:id - Cập nhật giao dịch (Admin)
router.put('/:id', verifyToken, requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10)
  const { loai, danh_muc, mo_ta, so_tien, ngay_giao_dich, ghi_chu } = req.body
  try {
    await prisma.thuChi.update({
      where: { id },
      data: {
        loai,
        danh_muc: danh_muc || 'Khác',
        mo_ta,
        so_tien: Number(so_tien),
        ngay_giao_dich: new Date(ngay_giao_dich),
        ghi_chu: ghi_chu || '',
      },
    })
    logAudit(req, 'SUA_THU_CHI', `ThuChi#${req.params.id}`, { loai, so_tien, mo_ta })
    res.json({ message: 'Cập nhật thành công' })
  } catch (err) {
    console.error('Lỗi sửa thu chi:', err)
    res.status(500).json({ error: 'Lỗi cập nhật giao dịch' })
  }
})

// DELETE /api/thu-chi/:id - Xóa giao dịch (Admin)
router.delete('/:id', verifyToken, requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10)
  try {
    await prisma.thuChi.delete({ where: { id } })
    logAudit(req, 'XOA_THU_CHI', `ThuChi#${req.params.id}`)
    res.json({ message: 'Đã xóa giao dịch' })
  } catch (err) {
    console.error('Lỗi xóa thu chi:', err)
    res.status(500).json({ error: 'Lỗi xóa giao dịch' })
  }
})

module.exports = router
