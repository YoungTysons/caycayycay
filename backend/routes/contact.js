const express = require('express')
const router = express.Router()
const { prisma } = require('../db')
const { verifyToken, requireAdmin } = require('../middleware/authMiddleware')

// POST /api/contact - Nhận thông tin liên hệ từ khách hàng
router.post('/', async (req, res) => {
  const { ho_ten, email, tin_nhan } = req.body

  if (!ho_ten || !email || !tin_nhan) {
    return res.status(400).json({
      success: false,
      message: 'Vui lòng điền đầy đủ các trường: Họ tên, Email và Tin nhắn.',
    })
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  if (!emailRegex.test(email)) {
    return res.status(400).json({
      success: false,
      message: 'Định dạng email không hợp lệ.',
    })
  }

  try {
    await prisma.phanHoiKhachHang.create({
      data: {
        ho_ten,
        email,
        tin_nhan,
        so_sao: parseInt(req.body.so_sao, 10) || 5,
        ngay_gui: new Date(),
        trang_thai: 'Chờ phản hồi',
      },
    })

    res.status(201).json({
      success: true,
      message: 'Gửi đánh giá thành công! Cảm ơn bạn đã chia sẻ trải nghiệm với Aether.',
    })
  } catch (error) {
    console.error('Lỗi khi lưu thông tin liên hệ:', error)
    res.status(500).json({
      success: false,
      message: 'Đã có lỗi xảy ra khi gửi tin nhắn. Vui lòng thử lại sau.',
    })
  }
})

// GET /api/contact/admin - Lấy tất cả phản hồi khách hàng (Admin)
router.get('/admin', verifyToken, requireAdmin, async (req, res) => {
  try {
    const data = await prisma.phanHoiKhachHang.findMany({
      orderBy: { ngay_gui: 'desc' },
    })
    res.json({ success: true, data })
  } catch (error) {
    res.status(500).json({ success: false, message: error.message })
  }
})

// POST /api/contact/:id/respond - Admin phản hồi lại khách hàng
router.post('/:id/respond', verifyToken, requireAdmin, async (req, res) => {
  const { phan_hoi_admin } = req.body
  const id = parseInt(req.params.id, 10)

  if (!phan_hoi_admin) {
    return res.status(400).json({ success: false, message: 'Nội dung phản hồi không được để trống' })
  }

  try {
    const feedback = await prisma.phanHoiKhachHang.update({
      where: { id },
      data: {
        phan_hoi_admin,
        trang_thai: 'Đã phản hồi',
        ngay_phan_hoi: new Date(),
      },
    })

    const user = await prisma.nguoiDung.findUnique({
      where: { email: feedback.email },
      select: { id: true },
    })

    if (user) {
      await prisma.thongBao.create({
        data: {
          id_nguoi_dung: user.id,
          tieu_de: 'Admin đã phản hồi',
          noi_dung: 'Chúng tôi đã trả lời tin nhắn của bạn. Click để xem chi tiết.',
          loai: `PhanHoi:${id}`,
          ngay_tao: new Date(),
        },
      })
    }

    res.json({ success: true, message: 'Đã gửi phản hồi thành công' })
  } catch (error) {
    res.status(500).json({ success: false, message: error.message })
  }
})

// GET /api/contact/feedback/:id - Lấy chi tiết phản hồi theo ID cho người dùng hiện tại
router.get('/feedback/:id', verifyToken, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10)
    const userEmail = req.user.email

    const item = await prisma.phanHoiKhachHang.findFirst({
      where: { id, email: userEmail },
    })

    if (!item) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy phản hồi hoặc bạn không có quyền xem' })
    }

    res.json({ success: true, data: item })
  } catch (error) {
    res.status(500).json({ success: false, message: error.message })
  }
})

// GET /api/contact/testimonials - Lấy 3 đánh giá tiêu biểu cho trang chủ
router.get('/testimonials', async (req, res) => {
  try {
    const data = await prisma.phanHoiKhachHang.findMany({
      select: { ho_ten: true, tin_nhan: true, so_sao: true, ngay_gui: true },
      orderBy: { ngay_gui: 'desc' },
      take: 3,
    })
    res.json({ success: true, data })
  } catch (error) {
    res.status(500).json({ success: false, message: error.message })
  }
})

// GET /api/contact/all-testimonials - Lấy tất cả đánh giá cho trang Review
router.get('/all-testimonials', async (req, res) => {
  try {
    const data = await prisma.phanHoiKhachHang.findMany({
      select: { ho_ten: true, tin_nhan: true, so_sao: true, ngay_gui: true },
      orderBy: { ngay_gui: 'desc' },
    })
    res.json({ success: true, data })
  } catch (error) {
    res.status(500).json({ success: false, message: error.message })
  }
})

module.exports = router
