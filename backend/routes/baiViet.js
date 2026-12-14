const express = require('express')
const router = express.Router()
const { prisma } = require('../db')
const { verifyToken, requireAdmin } = require('../middleware/authMiddleware')
const { logAudit } = require('../utils/auditLogger')

// GET /api/bai-viet - Lấy tất cả bài viết đã xuất bản
router.get('/', async (req, res) => {
  try {
    const posts = await prisma.baiViet.findMany({
      where: { trang_thai: 'Đã xuất bản' },
      include: {
        danh_muc_blog: { select: { ten: true } },
        tac_gia: { select: { ho_ten: true } },
      },
      orderBy: { ngay_tao: 'desc' },
    })

    res.json(
      posts.map((bv) => ({
        id: bv.id,
        ma_bai_viet: bv.ma_bai_viet,
        tieu_de: bv.tieu_de,
        duong_dan_seo: bv.duong_dan_seo,
        tom_tat: bv.tom_tat,
        anh_bia: bv.anh_bia,
        trang_thai: bv.trang_thai,
        ngay_tao: bv.ngay_tao,
        danh_muc: bv.danh_muc_blog?.ten || null,
        tac_gia: bv.tac_gia?.ho_ten || null,
      }))
    )
  } catch (err) {
    res.status(500).json({ error: 'Lỗi lấy bài viết' })
  }
})

// GET /api/bai-viet/all - Lấy tất cả (Admin - bao gồm cả nháp)
router.get('/all', verifyToken, requireAdmin, async (req, res) => {
  try {
    const posts = await prisma.baiViet.findMany({
      include: {
        danh_muc_blog: { select: { ten: true } },
        tac_gia: { select: { ho_ten: true } },
      },
      orderBy: { ngay_tao: 'desc' },
    })

    res.json(
      posts.map((bv) => ({
        ...bv,
        danh_muc_blog: undefined,
        tac_gia: bv.tac_gia?.ho_ten || null,
        danh_muc: bv.danh_muc_blog?.ten || null,
      }))
    )
  } catch (err) {
    res.status(500).json({ error: 'Lỗi lấy bài viết' })
  }
})

// POST /api/bai-viet - Tạo bài viết mới (Admin)
router.post('/', verifyToken, requireAdmin, async (req, res) => {
  const { ma_bai_viet, tieu_de, duong_dan_seo, id_danh_muc, id_tac_gia, tom_tat, noi_dung, anh_bia, trang_thai } = req.body
  try {
    await prisma.baiViet.create({
      data: {
        ma_bai_viet: ma_bai_viet || null,
        tieu_de,
        duong_dan_seo,
        id_danh_muc: id_danh_muc ? parseInt(id_danh_muc, 10) : null,
        id_tac_gia: id_tac_gia ? parseInt(id_tac_gia, 10) : null,
        tom_tat: tom_tat || '',
        noi_dung: noi_dung || '',
        anh_bia: anh_bia || '',
        trang_thai: trang_thai || 'Bản nháp',
      },
    })
    logAudit(req, 'TAO_BAI_VIET', tieu_de, { duong_dan_seo, trang_thai: trang_thai || 'Bản nháp' })
    res.status(201).json({ message: 'Đã tạo bài viết!' })
  } catch (err) {
    res.status(500).json({ error: 'Lỗi tạo bài viết' })
  }
})

// PUT /api/bai-viet/:id - Cập nhật bài viết (Admin)
router.put('/:id', verifyToken, requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10)
  const { tieu_de, tom_tat, noi_dung, anh_bia, trang_thai } = req.body
  try {
    await prisma.baiViet.update({
      where: { id },
      data: {
        tieu_de,
        tom_tat,
        noi_dung,
        anh_bia,
        trang_thai,
        ngay_cap_nhat: new Date(),
      },
    })
    logAudit(req, 'SUA_BAI_VIET', `BaiViet#${req.params.id}`, { tieu_de, trang_thai })
    res.json({ message: 'Cập nhật bài viết thành công!' })
  } catch (err) {
    res.status(500).json({ error: 'Lỗi cập nhật bài viết' })
  }
})

module.exports = router
