const express = require('express')
const router = express.Router()
const { prisma } = require('../db')

// GET /api/danh-muc - Lấy danh sách danh mục và số lượng sản phẩm mỗi loại
router.get('/', async (req, res) => {
  try {
    const categories = await prisma.danhMuc.findMany({
      include: {
        _count: { select: { san_pham_list: true } },
      },
      orderBy: { id: 'asc' },
    })

    const result = categories.map((c) => ({
      id: c.id,
      ten_danh_muc: c.ten_danh_muc,
      duong_dan_seo: c.duong_dan_seo,
      so_luong_sp: c._count.san_pham_list,
    }))
    res.json(result)
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Lỗi lấy danh sách danh mục' })
  }
})

module.exports = router
