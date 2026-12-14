const express = require('express')
const router = express.Router()
const { prisma } = require('../db')
const { verifyToken, requireAdmin } = require('../middleware/authMiddleware')
const { logAudit } = require('../utils/auditLogger')

// GET /api/kho - Lấy tồn kho (Admin InventoryManager)
router.get('/', verifyToken, requireAdmin, async (req, res) => {
  try {
    const products = await prisma.sanPham.findMany({
      include: { danh_muc: { select: { ten_danh_muc: true } } },
      orderBy: { so_luong_kho: 'asc' },
    })

    res.json(
      products.map((s) => ({
        ProductID: s.id,
        ma_sku: s.ma_sku,
        Name: s.ten_san_pham,
        Category: s.danh_muc?.ten_danh_muc || null,
        Unit: s.don_vi,
        Stock: s.so_luong_kho,
        MinStock: s.so_luong_toi_thieu,
        ImportPrice: Number(s.gia_nhap || 0),
        SellPrice: Number(s.gia_ban),
        LastImport: s.ngay_nhap_cuoi,
        trang_thai: s.trang_thai,
      }))
    )
  } catch (err) {
    res.status(500).json({ error: 'Lỗi lấy dữ liệu kho' })
  }
})

// PATCH /api/kho/:id - Cập nhật tồn kho
router.patch('/:id', verifyToken, requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10)
  const so_luong_kho = parseInt(req.body.so_luong_kho, 10)
  try {
    await prisma.sanPham.update({
      where: { id },
      data: {
        so_luong_kho,
        ngay_nhap_cuoi: new Date(),
      },
    })
    logAudit(req, 'CAP_NHAT_KHO', `SanPham#${req.params.id}`, { so_luong_kho })
    res.json({ message: 'Cập nhật tồn kho thành công!' })
  } catch (err) {
    res.status(500).json({ error: 'Lỗi cập nhật kho' })
  }
})

module.exports = router
