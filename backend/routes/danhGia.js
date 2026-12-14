const express = require('express')
const router = express.Router()
const { prisma } = require('../db')
const { verifyToken, requireAdmin } = require('../middleware/authMiddleware')

// GET /api/danh-gia - Lấy tất cả đánh giá (Admin)
router.get('/', async (req, res) => {
  try {
    const reviews = await prisma.danhGia.findMany({
      include: {
        nguoi_dung: { select: { ho_ten: true, vai_tro: true } },
        san_pham: { select: { ten_san_pham: true } },
      },
      orderBy: { ngay_viet: 'desc' },
    })

    res.json(
      reviews.map((dg) => ({
        id: dg.id,
        so_sao: dg.so_sao,
        noi_dung: dg.noi_dung,
        ngay_viet: dg.ngay_viet,
        ten_khach: dg.nguoi_dung.ho_ten,
        vai_tro: dg.nguoi_dung.vai_tro,
        ten_san_pham: dg.san_pham.ten_san_pham,
      }))
    )
  } catch (err) {
    res.status(500).json({ error: 'Lỗi lấy đánh giá' })
  }
})

// DELETE /api/danh-gia/:id - Xóa đánh giá (Admin)
router.delete('/:id', verifyToken, requireAdmin, async (req, res) => {
  try {
    await prisma.danhGia.delete({ where: { id: parseInt(req.params.id, 10) } })
    res.json({ message: 'Đã xóa đánh giá!' })
  } catch (err) {
    res.status(500).json({ error: 'Lỗi xóa đánh giá' })
  }
})

// GET /api/danh-gia/:id_san_pham - Lấy đánh giá của 1 sản phẩm
router.get('/:id_san_pham', async (req, res) => {
  try {
    const reviews = await prisma.danhGia.findMany({
      where: { id_san_pham: parseInt(req.params.id_san_pham, 10) },
      include: {
        nguoi_dung: { select: { ho_ten: true, anh_dai_dien: true } },
      },
      orderBy: { ngay_viet: 'desc' },
    })

    res.json(
      reviews.map((dg) => ({
        id: dg.id,
        id_san_pham: dg.id_san_pham,
        id_nguoi_dung: dg.id_nguoi_dung,
        so_sao: dg.so_sao,
        noi_dung: dg.noi_dung,
        ngay_viet: dg.ngay_viet,
        ho_ten: dg.nguoi_dung.ho_ten,
        anh_dai_dien: dg.nguoi_dung.anh_dai_dien,
      }))
    )
  } catch (err) {
    res.status(500).json({ error: 'Lỗi lấy đánh giá' })
  }
})

// POST /api/danh-gia - Gửi đánh giá (bắt buộc đăng nhập, lấy user từ token)
router.post('/', verifyToken, async (req, res) => {
  const { id_san_pham, so_sao, noi_dung } = req.body
  const idSanPham = parseInt(id_san_pham, 10)
  const idNguoiDung = req.user.id

  try {
    await prisma.danhGia.create({
      data: {
        id_san_pham: idSanPham,
        id_nguoi_dung: idNguoiDung,
        so_sao: parseInt(so_sao, 10),
        noi_dung: noi_dung || '',
      },
    })

    const stats = await prisma.danhGia.aggregate({
      where: { id_san_pham: idSanPham },
      _avg: { so_sao: true },
      _count: { _all: true },
    })

    await prisma.sanPham.update({
      where: { id: idSanPham },
      data: {
        diem_danh_gia_tb: stats._avg.so_sao ? Number(stats._avg.so_sao.toFixed(2)) : 0,
        tong_luot_danh_gia: stats._count._all,
      },
    })

    res.status(201).json({ message: 'Cảm ơn bạn đã đánh giá!' })
  } catch (err) {
    res.status(500).json({ error: 'Lỗi gửi đánh giá' })
  }
})

module.exports = router
