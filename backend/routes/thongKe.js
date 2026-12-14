const express = require('express')
const router = express.Router()
const { prisma } = require('../db')
const { verifyToken, requireAdmin } = require('../middleware/authMiddleware')

function getStatusColor(status) {
  switch (status) {
    case 'Chờ xác nhận': return '#e65100'
    case 'Đang xử lý': return '#1565c0'
    case 'Đang giao': return '#7b1fa2'
    case 'Đã giao': return '#4caf50'
    case 'Đã hủy': return '#d32f2f'
    default: return '#757575'
  }
}

// GET /api/thong-ke
router.get('/', verifyToken, requireAdmin, async (req, res) => {
  try {
    const now = new Date()
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1)
    const startOf4MonthsAgo = new Date(now.getFullYear(), now.getMonth() - 3, 1)

    const [
      totalProducts,
      monthlyOrders,
      monthlyRevenueAgg,
      totalUsers,
      recentOrders,
      topOrderItems,
      inventoryAgg,
      lowStock,
      recent4MonthsOrders,
    ] = await Promise.all([
      prisma.sanPham.count(),
      prisma.donHang.count({ where: { ngay_dat: { gte: startOfMonth } } }),
      prisma.donHang.aggregate({
        where: { trang_thai_don_hang: { not: 'Đã hủy' }, ngay_dat: { gte: startOfMonth } },
        _sum: { tong_tien_hang: true },
      }),
      prisma.nguoiDung.count({ where: { vai_tro: { not: 'admin' } } }),
      prisma.donHang.findMany({
        include: { nguoi_dung: { select: { ho_ten: true } } },
        orderBy: { ngay_dat: 'desc' },
        take: 5,
      }),
      prisma.chiTietDonHang.groupBy({
        by: ['id_san_pham'],
        _sum: { so_luong: true },
        orderBy: { _sum: { so_luong: 'desc' } },
        take: 5,
      }),
      prisma.sanPham.aggregate({ _sum: { so_luong_kho: true } }),
      prisma.sanPham.count({ where: { so_luong_kho: { lt: 10 } } }),
      prisma.donHang.findMany({
        where: { trang_thai_don_hang: { not: 'Đã hủy' }, ngay_dat: { gte: startOf4MonthsAgo } },
        select: { tong_tien_hang: true, ngay_dat: true },
      }),
    ])

    // Lấy tên sản phẩm & doanh thu cho top 5 bán chạy
    const topIds = topOrderItems.map((i) => i.id_san_pham)
    const [topProductsMeta, topDetails] = await Promise.all([
      topIds.length
        ? prisma.sanPham.findMany({
            where: { id: { in: topIds } },
            select: { id: true, ten_san_pham: true },
          })
        : [],
      topIds.length
        ? prisma.chiTietDonHang.findMany({
            where: { id_san_pham: { in: topIds } },
            select: { id_san_pham: true, so_luong: true, gia_don_vi: true },
          })
        : [],
    ])

    const nameById = new Map(topProductsMeta.map((p) => [p.id, p.ten_san_pham]))
    const revById = new Map()
    for (const d of topDetails) {
      const cur = revById.get(d.id_san_pham) || 0
      revById.set(d.id_san_pham, cur + Number(d.so_luong) * Number(d.gia_don_vi))
    }

    const topProducts = topOrderItems.map((item) => ({
      name: nameById.get(item.id_san_pham) || `SP #${item.id_san_pham}`,
      sold: item._sum.so_luong || 0,
      revenue: revById.get(item.id_san_pham) || 0,
    }))

    // Biểu đồ 4 tháng gần nhất
    const monthlyChart = []
    for (let offset = 3; offset >= 0; offset--) {
      const d = new Date(now.getFullYear(), now.getMonth() - offset, 1)
      const m = d.getMonth()
      const y = d.getFullYear()
      const sum = recent4MonthsOrders
        .filter((o) => {
          const od = new Date(o.ngay_dat)
          return od.getMonth() === m && od.getFullYear() === y
        })
        .reduce((acc, o) => acc + Number(o.tong_tien_hang || 0), 0)
      monthlyChart.push({
        month: `T${m + 1}`,
        revenue: Number((sum / 1000000).toFixed(4)),
        expense: Number(((sum * 0.7) / 1000000).toFixed(4)),
      })
    }

    res.json({
      totalProducts,
      monthlyOrders,
      monthlyRevenue: Number(monthlyRevenueAgg._sum.tong_tien_hang || 0),
      totalUsers,
      recentOrders: recentOrders.map((o) => ({
        id: `DH${String(o.id).padStart(3, '0')}`,
        customer: o.nguoi_dung?.ho_ten || 'Khách',
        total: Number(o.tong_tien_hang),
        status: o.trang_thai_don_hang,
        statusColor: getStatusColor(o.trang_thai_don_hang),
      })),
      topProducts,
      inventoryStats: {
        totalInventory: inventoryAgg._sum.so_luong_kho || 0,
        lowStock,
      },
      monthlyChart,
    })
  } catch (error) {
    console.error('Lỗi lấy thống kê:', error)
    res.status(500).json({ error: 'Lỗi hệ thống khi lấy dữ liệu thống kê' })
  }
})

module.exports = router
