const express = require('express')
const router = express.Router()
const { prisma } = require('../db')
const { verifyToken, requireAdmin } = require('../middleware/authMiddleware')

// GET /api/experts - Lấy danh sách các chuyên gia
router.get('/', async (req, res) => {
  try {
    const data = await prisma.chuyenGia.findMany({ orderBy: { id: 'asc' } })
    res.json({ success: true, data })
  } catch (error) {
    res.status(500).json({ success: false, message: 'Không thể lấy danh sách chuyên gia.' })
  }
})

// POST /api/experts - Thêm chuyên gia mới
router.post('/', verifyToken, requireAdmin, async (req, res) => {
  const { ho_ten, vai_tro, hinh_anh, mo_ta, kinh_nghiem, chuyen_mon, email, social_fb, social_ig } = req.body
  try {
    await prisma.chuyenGia.create({
      data: { ho_ten, vai_tro, hinh_anh, mo_ta, kinh_nghiem, chuyen_mon, email, social_fb, social_ig },
    })
    res.json({ success: true, message: 'Thêm chuyên gia thành công' })
  } catch (error) {
    res.status(500).json({ success: false, message: error.message })
  }
})

// PUT /api/experts/:id - Cập nhật thông tin chuyên gia
router.put('/:id', verifyToken, requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10)
  const { ho_ten, vai_tro, hinh_anh, mo_ta, kinh_nghiem, chuyen_mon, email, social_fb, social_ig } = req.body
  try {
    await prisma.chuyenGia.update({
      where: { id },
      data: { ho_ten, vai_tro, hinh_anh, mo_ta, kinh_nghiem, chuyen_mon, email, social_fb, social_ig },
    })
    res.json({ success: true, message: 'Cập nhật thành công' })
  } catch (error) {
    res.status(500).json({ success: false, message: error.message })
  }
})

// DELETE /api/experts/:id - Xóa chuyên gia
router.delete('/:id', verifyToken, requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10)
  try {
    await prisma.chuyenGia.delete({ where: { id } })
    res.json({ success: true, message: 'Xóa thành công' })
  } catch (error) {
    res.status(500).json({ success: false, message: error.message })
  }
})

module.exports = router
