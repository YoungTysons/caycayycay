const express = require('express')
const router = express.Router()
const { query } = require('../db')
const { verifyToken, requireAdmin } = require('../middleware/authMiddleware')
const {
  getWeatherForAddress,
  isOrderPaymentEligible,
  setupCareForOrder,
  runDailyPlantCareAgent,
} = require('../utils/plantCareAgent')

// GET /api/care-schedules/my - Lấy danh sách lịch chăm sóc cây của người dùng đang đăng nhập
router.get('/my', verifyToken, async (req, res) => {
  try {
    const rowsRes = await query(
      `SELECT l.id, l.id_don_hang, l.id_san_pham, l.ten_san_pham, l.ma_sku, l.nhom_cay,
              l.email_nhan, l.dia_chi_giao_hang, l.tan_suat_ngay, l.ngay_bat_dau,
              l.ngay_nhac_tiep_theo, l.lan_nhac_cuoi, l.trang_thai, l.ghi_chu_thoi_tiet,
              d.trang_thai_don_hang
       FROM LichChamSocCay l
       INNER JOIN DonHang d ON d.id = l.id_don_hang
       WHERE l.id_nguoi_dung = @userId
       ORDER BY l.id_don_hang DESC, l.id ASC`,
      { userId: req.user.id }
    )

    const schedules = rowsRes.recordset || []
    let weatherByOrder = {}

    if (req.query.withWeather === '1' && schedules.length > 0) {
      const addrCache = new Map()
      for (const s of schedules) {
        const key = String(s.dia_chi_giao_hang || '').trim().toLowerCase()
        if (!addrCache.has(key)) {
          addrCache.set(key, await getWeatherForAddress(s.dia_chi_giao_hang))
        }
        weatherByOrder[s.id_don_hang] = addrCache.get(key)
      }
    }

    res.json({ success: true, schedules, weatherByOrder })
  } catch (err) {
    console.error('[CareSchedules/my] Error:', err.message)
    res.status(500).json({ success: false, message: 'Lỗi tải lịch chăm sóc cây!' })
  }
})

// PATCH /api/care-schedules/:id/toggle - Bật/tắt nhắc lịch cho 1 cây
router.patch('/:id/toggle', verifyToken, async (req, res) => {
  const id = parseInt(req.params.id, 10)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ success: false, message: 'ID lịch chăm sóc không hợp lệ!' })
  }

  try {
    const existRes = await query(
      `SELECT id, id_nguoi_dung, trang_thai, ten_san_pham FROM LichChamSocCay WHERE id = @id`,
      { id }
    )
    if (!existRes.recordset.length) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy lịch chăm sóc!' })
    }
    const row = existRes.recordset[0]
    if (Number(row.id_nguoi_dung) !== Number(req.user.id)) {
      return res.status(403).json({ success: false, message: 'Bạn không có quyền chỉnh lịch của người khác!' })
    }

    const nextState = row.trang_thai ? 0 : 1
    await query(`UPDATE LichChamSocCay SET trang_thai = @nextState WHERE id = @id`, { nextState, id })

    res.json({
      success: true,
      trang_thai: nextState,
      message: nextState
        ? `Đã bật lại nhắc chăm sóc cho ${row.ten_san_pham}.`
        : `Đã tạm tắt nhắc chăm sóc cho ${row.ten_san_pham}.`,
    })
  } catch (err) {
    console.error('[CareSchedules/toggle] Error:', err.message)
    res.status(500).json({ success: false, message: 'Lỗi cập nhật trạng thái lịch chăm sóc!' })
  }
})

// PATCH /api/care-schedules/order/:orderId/toggle - Bật/tắt nhắc lịch cho toàn bộ đơn hàng
router.patch('/order/:orderId/toggle', verifyToken, async (req, res) => {
  const orderId = parseInt(req.params.orderId, 10)
  if (!Number.isInteger(orderId) || orderId <= 0) {
    return res.status(400).json({ success: false, message: 'Mã đơn hàng không hợp lệ!' })
  }

  try {
    const orderRes = await query(
      `SELECT id, id_nguoi_dung, nhan_thong_bao_cham_soc, trang_thai_don_hang,
              phuong_thuc_thanh_toan, PaymentStatus
       FROM DonHang WHERE id = @orderId`,
      { orderId }
    )
    if (!orderRes.recordset.length) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng!' })
    }
    const order = orderRes.recordset[0]
    if (Number(order.id_nguoi_dung) !== Number(req.user.id)) {
      return res.status(403).json({ success: false, message: 'Bạn không có quyền thao tác đơn hàng này!' })
    }
    if (!isOrderPaymentEligible(order)) {
      return res.status(400).json({
        success: false,
        message: 'Đơn hàng chuyển khoản cần thanh toán thành công (Paid) trước khi bật gửi mail chăm sóc!',
      })
    }

    const existing = await query(
      `SELECT id, trang_thai FROM LichChamSocCay WHERE id_don_hang = @orderId`,
      { orderId }
    )

    if (!existing.recordset.length) {
      await query(`UPDATE DonHang SET nhan_thong_bao_cham_soc = 1 WHERE id = @orderId`, { orderId })
      const setupRes = await setupCareForOrder({ orderId, sendGuideNow: true })
      if (setupRes.created === 0) {
        await query(`UPDATE DonHang SET nhan_thong_bao_cham_soc = 0 WHERE id = @orderId`, { orderId })
        return res.status(400).json({
          success: false,
          message: 'Đơn hàng này không có sản phẩm cây cảnh cần lên lịch tưới.',
        })
      }
      return res.json({
        success: true,
        enabled: true,
        message: `Đã bật nhắc chăm sóc cây & gửi cẩm nang cho đơn #${orderId}!`,
      })
    }

    const anyActive = existing.recordset.some((r) => Boolean(r.trang_thai))
    const nextState = anyActive ? 0 : 1
    await query(`UPDATE LichChamSocCay SET trang_thai = @nextState WHERE id_don_hang = @orderId`, {
      nextState,
      orderId,
    })
    await query(`UPDATE DonHang SET nhan_thong_bao_cham_soc = @nextState WHERE id = @orderId`, {
      nextState,
      orderId,
    })

    return res.json({
      success: true,
      enabled: Boolean(nextState),
      message: nextState
        ? `Đã bật nhận thông báo chăm sóc cây cho đơn #${orderId}!`
        : `Đã tạm tắt thông báo chăm sóc cây cho đơn #${orderId}.`,
    })
  } catch (err) {
    console.error('[CareSchedules/order/toggle] Error:', err.message)
    res.status(500).json({ success: false, message: 'Lỗi bật/tắt thông báo cho đơn hàng!' })
  }
})

// POST /api/care-schedules/:id/test-email - Gửi ngay email nhắc kèm thời tiết thật để kiểm tra
router.post('/:id/test-email', verifyToken, async (req, res) => {
  const id = parseInt(req.params.id, 10)
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ success: false, message: 'ID không hợp lệ!' })
  }

  try {
    const existRes = await query(
      `SELECT l.id, l.id_nguoi_dung, d.phuong_thuc_thanh_toan, d.PaymentStatus, d.trang_thai_don_hang
       FROM LichChamSocCay l
       INNER JOIN DonHang d ON d.id = l.id_don_hang
       WHERE l.id = @id`,
      { id }
    )
    if (!existRes.recordset.length) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy lịch chăm sóc!' })
    }
    if (Number(existRes.recordset[0].id_nguoi_dung) !== Number(req.user.id)) {
      return res.status(403).json({ success: false, message: 'Không có quyền thực hiện!' })
    }
    if (!isOrderPaymentEligible(existRes.recordset[0])) {
      return res.status(400).json({
        success: false,
        message: 'Đơn hàng chưa thanh toán thành công nên hệ thống chưa gửi mail chăm sóc!',
      })
    }

    const result = await runDailyPlantCareAgent({
      scheduleId: id,
      onlyUserId: req.user.id,
      forceRun: true,
    })

    if (!result.processed) {
      return res.status(400).json({
        success: false,
        message: 'Lịch chăm sóc đang tạm tắt hoặc đơn hàng không còn hiệu lực.',
      })
    }

    const detail = result.details[0]
    return res.json({
      success: true,
      message: detail?.emailResult?.simulated
        ? 'Đã chạy Agent thành công (chế độ log mô phỏng vì .env chưa điền Gmail App Password).'
        : `Đã kiểm tra thời tiết và gửi Gmail nhắc chăm sóc ${detail?.tenSanPham}!`,
      detail,
    })
  } catch (err) {
    console.error('[CareSchedules/test-email] Error:', err.message)
    res.status(500).json({ success: false, message: 'Lỗi gửi thử nhắc chăm sóc cây!' })
  }
})

// POST /api/care-schedules/run-due - [ADMIN] Kích hoạt Agent quét toàn bộ lịch đến hạn ngay
router.post('/run-due', verifyToken, requireAdmin, async (req, res) => {
  try {
    const result = await runDailyPlantCareAgent({ forceRun: false })
    res.json({
      success: true,
      message: `Agent đã xử lý ${result.processed} lịch và gửi ${result.emailsSent} email.`,
      ...result,
    })
  } catch (err) {
    console.error('[CareSchedules/run-due] Error:', err.message)
    res.status(500).json({ success: false, message: 'Lỗi chạy Agent chăm sóc cây!' })
  }
})

module.exports = router
