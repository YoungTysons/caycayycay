const express = require('express')
const router = express.Router()
const { prisma } = require('../db')
const { verifyToken, requireAdmin } = require('../middleware/authMiddleware')

// GET /api/notifications/admin - Tổng hợp thông báo live cho Admin
router.get('/admin', verifyToken, requireAdmin, async (req, res) => {
  try {
    const [orders, allProductsForStock, feedbacks, reviews] = await Promise.all([
      prisma.donHang.findMany({
        where: { trang_thai_don_hang: { in: ['Chờ xác nhận', 'Chờ thanh toán'] } },
        select: { id: true, ngay_dat: true },
        orderBy: { ngay_dat: 'desc' },
      }),
      prisma.sanPham.findMany({
        select: { id: true, ten_san_pham: true, so_luong_kho: true, so_luong_toi_thieu: true },
        orderBy: { so_luong_kho: 'asc' },
      }),
      prisma.phanHoiKhachHang.findMany({
        where: { trang_thai: 'Chờ phản hồi' },
        select: { id: true, ho_ten: true, ngay_gui: true },
        orderBy: { ngay_gui: 'desc' },
      }),
      prisma.danhGia.findMany({
        include: {
          nguoi_dung: { select: { ho_ten: true } },
          san_pham: { select: { ten_san_pham: true } },
        },
        orderBy: { ngay_viet: 'desc' },
        take: 5,
      }),
    ])

    const lowStockProducts = allProductsForStock.filter(
      (p) => Number(p.so_luong_kho ?? 0) <= Number(p.so_luong_toi_thieu ?? 5)
    )

    const orderNotifications = orders.map((item) => ({
      id: `order-${item.id}`,
      type: 'order',
      text: `Đơn hàng mới #${item.id} cần xác nhận`,
      time: item.ngay_dat,
      unread: true,
      link: '/admin/orders',
    }))

    const stockNotifications = lowStockProducts.map((item) => ({
      id: `stock-${item.id}`,
      type: 'stock',
      text: `Sản phẩm "${item.ten_san_pham}" sắp hết hàng (còn ${item.so_luong_kho})`,
      time: new Date(),
      unread: true,
      link: '/admin/inventory',
    }))

    const feedbackNotifications = feedbacks.map((item) => ({
      id: `feedback-${item.id}`,
      type: 'feedback',
      text: `Phản hồi mới từ ${item.ho_ten} cần trả lời`,
      time: item.ngay_gui,
      unread: true,
      link: '/admin/feedbacks',
    }))

    const reviewNotifications = reviews.map((item) => {
      const isRecent = new Date() - new Date(item.ngay_viet) < 48 * 60 * 60 * 1000
      return {
        id: `review-${item.id}`,
        type: 'review',
        text: `Đánh giá ${item.so_sao} sao từ ${item.nguoi_dung.ho_ten} cho "${item.san_pham.ten_san_pham}"`,
        time: item.ngay_viet,
        unread: isRecent,
        link: '/admin/reviews',
      }
    })

    const allNotifications = [
      ...orderNotifications,
      ...stockNotifications,
      ...feedbackNotifications,
      ...reviewNotifications,
    ].sort((a, b) => new Date(b.time) - new Date(a.time))

    res.json({ success: true, data: allNotifications.slice(0, 15) })
  } catch (error) {
    console.error('❌ Lỗi lấy thông báo admin:', error.message)
    res.status(500).json({ success: false, message: error.message })
  }
})

// GET /api/notifications - Lấy danh sách thông báo của người dùng hiện tại
router.get('/', verifyToken, async (req, res) => {
  try {
    const data = await prisma.thongBao.findMany({
      where: { id_nguoi_dung: req.user.id },
      orderBy: { ngay_tao: 'desc' },
    })
    res.json({ success: true, data })
  } catch (error) {
    res.status(500).json({ success: false, message: error.message })
  }
})

// PUT /api/notifications/read-all - Đánh dấu tất cả là đã đọc
router.put('/read-all', verifyToken, async (req, res) => {
  try {
    await prisma.thongBao.updateMany({
      where: { id_nguoi_dung: req.user.id },
      data: { da_doc: true },
    })
    res.json({ success: true, message: 'Đã đánh dấu tất cả là đã đọc' })
  } catch (error) {
    res.status(500).json({ success: false, message: error.message })
  }
})

// PUT /api/notifications/:id/read - Đánh dấu 1 thông báo là đã đọc
router.put('/:id/read', verifyToken, async (req, res) => {
  try {
    await prisma.thongBao.updateMany({
      where: { id: parseInt(req.params.id, 10), id_nguoi_dung: req.user.id },
      data: { da_doc: true },
    })
    res.json({ success: true, message: 'Đã đọc thông báo' })
  } catch (error) {
    res.status(500).json({ success: false, message: error.message })
  }
})

module.exports = router
