const express = require('express')
const router = express.Router()
const { prisma } = require('../db')
const { verifyToken, requireAdmin } = require('../middleware/authMiddleware')
const { logAudit } = require('../utils/auditLogger')
const { scanAndSyncNewPlantToHandbook } = require('../utils/handbookSync')

function formatProduct(s, soldMap = null) {
  return {
    id: s.id,
    ten_san_pham: s.ten_san_pham,
    duong_dan_seo: s.duong_dan_seo,
    ma_sku: s.ma_sku,
    id_danh_muc: s.id_danh_muc,
    chat_lieu_chau: s.chat_lieu_chau,
    don_vi: s.don_vi,
    nhan_san_pham: s.nhan_san_pham,
    gia_ban: Number(s.gia_ban),
    gia_cu: s.gia_cu !== null && s.gia_cu !== undefined ? Number(s.gia_cu) : null,
    gia_nhap: s.gia_nhap !== null && s.gia_nhap !== undefined ? Number(s.gia_nhap) : 0,
    so_luong_kho: s.so_luong_kho,
    so_luong_toi_thieu: s.so_luong_toi_thieu,
    trang_thai: s.trang_thai,
    diem_danh_gia_tb: s.diem_danh_gia_tb,
    tong_luot_danh_gia: s.tong_luot_danh_gia,
    mo_ta: s.mo_ta,
    huong_dan_cham_soc: s.huong_dan_cham_soc,
    ngay_tao: s.ngay_tao,
    ngay_cap_nhat: s.ngay_cap_nhat,
    category: s.danh_muc?.ten_danh_muc || null,
    anh_bia: s.anh_san_pham_list?.[0]?.duong_dan_anh || null,
    ...(soldMap ? { da_ban: soldMap.get(s.id) || 0 } : {}),
  }
}

// GET /api/san-pham - Lấy tất cả sản phẩm
router.get('/', async (req, res) => {
  const { admin } = req.query
  try {
    const where = admin ? {} : { trang_thai: { notIn: ['Ẩn', 'Hết hàng'] } }
    const [products, deliveredItems] = await Promise.all([
      prisma.sanPham.findMany({
        where,
        include: {
          danh_muc: { select: { ten_danh_muc: true } },
          anh_san_pham_list: {
            where: { la_anh_chinh: true },
            take: 1,
            select: { duong_dan_anh: true },
          },
        },
        orderBy: { id: 'desc' },
      }),
      prisma.chiTietDonHang.findMany({
        where: { don_hang: { trang_thai_don_hang: 'Đã giao' } },
        select: { id_san_pham: true, so_luong: true },
      }),
    ])

    const soldMap = new Map()
    for (const item of deliveredItems) {
      soldMap.set(item.id_san_pham, (soldMap.get(item.id_san_pham) || 0) + item.so_luong)
    }

    res.json(products.map((s) => formatProduct(s, soldMap)))
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Lỗi lấy danh sách sản phẩm' })
  }
})

// GET /api/san-pham/top-rated - Lấy 2 sản phẩm có đánh giá cao nhất
router.get('/top-rated', async (req, res) => {
  try {
    const products = await prisma.sanPham.findMany({
      where: { trang_thai: { notIn: ['Ẩn', 'Hết hàng'] } },
      select: {
        id: true,
        ten_san_pham: true,
        duong_dan_seo: true,
        gia_ban: true,
        diem_danh_gia_tb: true,
        anh_san_pham_list: {
          where: { la_anh_chinh: true },
          take: 1,
          select: { duong_dan_anh: true },
        },
      },
      orderBy: [{ diem_danh_gia_tb: 'desc' }, { tong_luot_danh_gia: 'desc' }],
      take: 2,
    })

    res.json(
      products.map((s) => ({
        id: s.id,
        ten_san_pham: s.ten_san_pham,
        duong_dan_seo: s.duong_dan_seo,
        gia_ban: Number(s.gia_ban),
        diem_danh_gia_tb: s.diem_danh_gia_tb,
        anh_bia: s.anh_san_pham_list[0]?.duong_dan_anh || null,
      }))
    )
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Lỗi lấy sản phẩm nổi bật' })
  }
})

function removeVietnameseTones(str) {
  if (!str) return ''
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function levenshteinDistance(a, b) {
  const matrix = []
  for (let i = 0; i <= b.length; i++) matrix[i] = [i]
  for (let j = 0; j <= a.length; j++) matrix[0][j] = j

  for (let i = 1; i <= b.length; i++) {
    for (let j = 1; j <= a.length; j++) {
      if (b.charAt(i - 1) === a.charAt(j - 1)) {
        matrix[i][j] = matrix[i - 1][j - 1]
      } else {
        matrix[i][j] = Math.min(
          matrix[i - 1][j - 1] + 1,
          matrix[i][j - 1] + 1,
          matrix[i - 1][j] + 1
        )
      }
    }
  }
  return matrix[b.length][a.length]
}

function calculateMatchScore(productName, categoryName, queryText) {
  const cleanName = removeVietnameseTones(productName)
  const cleanCategory = removeVietnameseTones(categoryName || '')
  const cleanQuery = removeVietnameseTones(queryText)

  if (cleanName === cleanQuery) return 100
  if (cleanName.startsWith(cleanQuery)) return 90 - (cleanName.length - cleanQuery.length)
  if (cleanName.includes(cleanQuery)) return 80 - cleanName.indexOf(cleanQuery) * 0.5
  if (cleanCategory === cleanQuery) return 70
  if (cleanCategory.includes(cleanQuery)) return 60

  const nameWords = cleanName.split(' ')
  const queryWords = cleanQuery.split(' ')
  let matchCount = 0
  let fuzzyMatchCount = 0

  for (const qWord of queryWords) {
    if (!qWord) continue
    let foundExact = false
    let foundFuzzy = false
    for (const nWord of nameWords) {
      if (!nWord) continue
      if (nWord === qWord) {
        foundExact = true
        break
      }
      const dist = levenshteinDistance(qWord, nWord)
      if ((qWord.length >= 3 && dist <= 1) || (qWord.length >= 5 && dist <= 2)) {
        foundFuzzy = true
      }
    }
    if (foundExact) matchCount++
    else if (foundFuzzy) fuzzyMatchCount++
  }

  const totalQueryWords = queryWords.filter(Boolean).length
  if (totalQueryWords === 0) return 0

  const matchRatio = (matchCount + fuzzyMatchCount * 0.7) / totalQueryWords
  if (matchRatio >= 0.5) return 50 * matchRatio

  const globalDist = levenshteinDistance(cleanQuery, cleanName)
  if (globalDist <= 2) return 40 - globalDist * 5
  return 0
}

// GET /api/san-pham/search - Tìm kiếm thông minh
router.get('/search', async (req, res) => {
  const { q } = req.query
  try {
    if (!q || q.trim() === '') {
      const trending = await prisma.sanPham.findMany({
        where: { trang_thai: { not: 'Ẩn' } },
        select: {
          id: true,
          ten_san_pham: true,
          gia_ban: true,
          gia_cu: true,
          duong_dan_seo: true,
          danh_muc: { select: { ten_danh_muc: true } },
          anh_san_pham_list: {
            where: { la_anh_chinh: true },
            take: 1,
            select: { duong_dan_anh: true },
          },
        },
        orderBy: [{ diem_danh_gia_tb: 'desc' }, { id: 'desc' }],
        take: 8,
      })

      return res.json(
        trending.map((p) => {
          const cat = p.danh_muc?.ten_danh_muc || null
          return {
            id: p.id,
            ten_san_pham: p.ten_san_pham,
            gia_ban: Number(p.gia_ban),
            gia_cu: p.gia_cu ? Number(p.gia_cu) : null,
            duong_dan_seo: p.duong_dan_seo,
            category: cat,
            anh_bia: p.anh_san_pham_list[0]?.duong_dan_anh || null,
            categoryPath: cat ? `${cat} > ${p.ten_san_pham}` : p.ten_san_pham,
          }
        })
      )
    }

    const cleanQ = q.trim()
    const rows = await prisma.sanPham.findMany({
      where: {
        trang_thai: { not: 'Ẩn' },
        OR: [
          { ten_san_pham: { contains: cleanQ } },
          { ma_sku: { contains: cleanQ } },
          { danh_muc: { ten_danh_muc: { contains: cleanQ } } },
        ],
      },
      select: {
        id: true,
        ten_san_pham: true,
        gia_ban: true,
        gia_cu: true,
        duong_dan_seo: true,
        danh_muc: { select: { ten_danh_muc: true } },
        anh_san_pham_list: {
          where: { la_anh_chinh: true },
          take: 1,
          select: { duong_dan_anh: true },
        },
      },
      take: 100,
    })

    const mapSearchRow = (p) => ({
      id: p.id,
      ten_san_pham: p.ten_san_pham,
      gia_ban: Number(p.gia_ban),
      gia_cu: p.gia_cu ? Number(p.gia_cu) : null,
      duong_dan_seo: p.duong_dan_seo,
      category: p.danh_muc?.ten_danh_muc || null,
      anh_bia: p.anh_san_pham_list[0]?.duong_dan_anh || null,
    })

    let dbProducts = rows.map(mapSearchRow)

    if (dbProducts.length < 6) {
      const fallbackRows = await prisma.sanPham.findMany({
        where: { trang_thai: { not: 'Ẩn' } },
        select: {
          id: true,
          ten_san_pham: true,
          gia_ban: true,
          gia_cu: true,
          duong_dan_seo: true,
          danh_muc: { select: { ten_danh_muc: true } },
          anh_san_pham_list: {
            where: { la_anh_chinh: true },
            take: 1,
            select: { duong_dan_anh: true },
          },
        },
        take: 200,
      })

      const existingIds = new Set(dbProducts.map((p) => p.id))
      for (const p of fallbackRows) {
        if (!existingIds.has(p.id)) dbProducts.push(mapSearchRow(p))
      }
    }

    const scoredProducts = dbProducts
      .map((p) => ({
        ...p,
        score: calculateMatchScore(p.ten_san_pham, p.category, cleanQ),
        categoryPath: p.category ? `${p.category} > ${p.ten_san_pham}` : p.ten_san_pham,
      }))
      .filter((p) => p.score > 0)
      .sort((a, b) => b.score - a.score)

    res.json(scoredProducts.slice(0, 10))
  } catch (err) {
    console.error('[BigData Advanced Search Error]:', err.message)
    res.status(500).json({ error: 'Lỗi tìm kiếm nâng cao' })
  }
})

// GET /api/san-pham/:id - Lấy 1 sản phẩm
router.get('/:id', async (req, res) => {
  try {
    const product = await prisma.sanPham.findUnique({
      where: { id: parseInt(req.params.id, 10) },
      include: {
        danh_muc: { select: { ten_danh_muc: true } },
        anh_san_pham_list: {
          where: { la_anh_chinh: true },
          take: 1,
          select: { duong_dan_anh: true },
        },
      },
    })
    if (!product) return res.status(404).json({ error: 'Không tìm thấy sản phẩm' })
    res.json(formatProduct(product))
  } catch (err) {
    res.status(500).json({ error: 'Lỗi lấy sản phẩm' })
  }
})

// POST /api/san-pham - Thêm sản phẩm mới (Admin)
router.post('/', verifyToken, requireAdmin, async (req, res) => {
  const {
    ten_san_pham, ma_sku, id_danh_muc,
    gia_ban, gia_cu, gia_nhap,
    chat_lieu_chau, don_vi, nhan_san_pham,
    so_luong_kho, so_luong_toi_thieu, mo_ta,
    huong_dan_cham_soc,
    anh_bia,
  } = req.body

  if (!ten_san_pham || gia_ban === undefined || gia_ban === null) {
    return res.status(400).json({ error: 'Tên sản phẩm và giá bán là bắt buộc!' })
  }

  const slug =
    ten_san_pham
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-') +
    '-' +
    Date.now()

  const sku = ma_sku || 'SP' + Date.now()
  const catId = id_danh_muc ? parseInt(id_danh_muc, 10) : null

  try {
    const created = await prisma.sanPham.create({
      data: {
        ten_san_pham,
        duong_dan_seo: slug,
        ma_sku: sku,
        id_danh_muc: catId,
        gia_ban: Number(gia_ban),
        gia_cu: gia_cu ? Number(gia_cu) : null,
        gia_nhap: gia_nhap ? Number(gia_nhap) : 0,
        chat_lieu_chau: chat_lieu_chau || null,
        don_vi: don_vi || 'Chậu',
        nhan_san_pham: nhan_san_pham || null,
        so_luong_kho: parseInt(so_luong_kho, 10) || 0,
        so_luong_toi_thieu: parseInt(so_luong_toi_thieu, 10) || 5,
        mo_ta: mo_ta || '',
        trang_thai: 'Đang bán',
        ...(anh_bia
          ? { anh_san_pham_list: { create: { duong_dan_anh: anh_bia, la_anh_chinh: true } } }
          : {}),
      },
      include: {
        danh_muc: { select: { ten_danh_muc: true } },
      },
    })

    let handbookSync = null
    try {
      handbookSync = await scanAndSyncNewPlantToHandbook({
        productId: created.id,
        sku,
        ten_san_pham,
        categoryName: created.danh_muc?.ten_danh_muc || '',
        mo_ta: mo_ta || '',
        huong_dan_cham_soc: huong_dan_cham_soc || '',
      })
    } catch (syncErr) {
      console.error('[SanPham/HandbookSync] Error:', syncErr.message)
      handbookSync = { added: false, error: syncErr.message }
    }

    res.status(201).json({
      message: 'Thêm sản phẩm thành công!',
      id: created.id,
      handbookSync,
    })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: err.message || 'Lỗi thêm sản phẩm' })
  }
})

// POST /api/san-pham/:id/sync-handbook - [ADMIN] Cho AI quét lại 1 cây và thêm vào cẩm nang MD
router.post('/:id/sync-handbook', verifyToken, requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10)
    const p = await prisma.sanPham.findUnique({
      where: { id },
      include: { danh_muc: { select: { ten_danh_muc: true } } },
    })

    if (!p) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy sản phẩm!' })
    }
    const syncRes = await scanAndSyncNewPlantToHandbook({
      productId: p.id,
      sku: p.ma_sku,
      ten_san_pham: p.ten_san_pham,
      categoryName: p.danh_muc?.ten_danh_muc || '',
      mo_ta: p.mo_ta || '',
      huong_dan_cham_soc: '',
    })
    return res.json({ success: true, ...syncRes })
  } catch (err) {
    console.error('[SanPham/SyncHandbook] Error:', err.message)
    return res.status(500).json({ success: false, message: 'Lỗi quét và cập nhật cẩm nang!' })
  }
})

// PUT /api/san-pham/:id - Cập nhật sản phẩm (Admin)
router.put('/:id', verifyToken, requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10)
  const {
    ten_san_pham, gia_ban, gia_cu, gia_nhap,
    so_luong_kho, so_luong_toi_thieu, trang_thai,
    nhan_san_pham, chat_lieu_chau, don_vi, mo_ta, anh_bia,
  } = req.body

  try {
    const updateData = {
      gia_cu: gia_cu ? Number(gia_cu) : null,
      nhan_san_pham: nhan_san_pham || null,
      ngay_cap_nhat: new Date(),
    }
    if (ten_san_pham) updateData.ten_san_pham = ten_san_pham
    if (gia_ban !== undefined) updateData.gia_ban = Number(gia_ban)
    if (gia_nhap !== undefined && gia_nhap !== null) updateData.gia_nhap = Number(gia_nhap)
    if (so_luong_kho !== undefined) updateData.so_luong_kho = parseInt(so_luong_kho, 10)
    if (so_luong_toi_thieu) updateData.so_luong_toi_thieu = parseInt(so_luong_toi_thieu, 10)
    if (trang_thai) updateData.trang_thai = trang_thai
    if (chat_lieu_chau) updateData.chat_lieu_chau = chat_lieu_chau
    if (don_vi) updateData.don_vi = don_vi
    if (mo_ta !== undefined && mo_ta !== null) updateData.mo_ta = mo_ta

    await prisma.sanPham.update({ where: { id }, data: updateData })

    if (anh_bia) {
      await prisma.anhSanPham.updateMany({
        where: { id_san_pham: id },
        data: { la_anh_chinh: false },
      })
      const existingImg = await prisma.anhSanPham.findFirst({
        where: { id_san_pham: id, duong_dan_anh: anh_bia },
        select: { id: true },
      })
      if (existingImg) {
        await prisma.anhSanPham.update({
          where: { id: existingImg.id },
          data: { la_anh_chinh: true },
        })
      } else {
        await prisma.anhSanPham.create({
          data: { id_san_pham: id, duong_dan_anh: anh_bia, la_anh_chinh: true },
        })
      }
    }

    res.json({ message: 'Cập nhật thành công!' })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: err.message || 'Lỗi cập nhật sản phẩm' })
  }
})

// DELETE /api/san-pham/:id - Xóa sản phẩm (Admin)
router.delete('/:id', verifyToken, requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10)
  try {
    await prisma.anhSanPham.deleteMany({ where: { id_san_pham: id } })
    await prisma.sanPham.delete({ where: { id } })
    res.json({ message: 'Đã xóa sản phẩm!' })
  } catch (err) {
    if (err.code === 'P2025') {
      return res.status(404).json({ error: 'Không tìm thấy sản phẩm để xóa' })
    }
    console.error(err)
    res.status(500).json({ error: err.message || 'Lỗi xóa sản phẩm' })
  }
})

module.exports = router
