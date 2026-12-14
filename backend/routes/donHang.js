const express = require('express')
const router = express.Router()
const jwt = require('jsonwebtoken')
const { prisma, query } = require('../db')
const { verifyToken, requireAdmin } = require('../middleware/authMiddleware')
const { getJwtSecret } = require('../utils/security')
const { logAudit } = require('../utils/auditLogger')
const { sendOrderConfirmationEmail } = require('../utils/emailService')
const { setupCareForOrder, activateCareOnDelivered } = require('../utils/plantCareAgent')
const {
  generateOrderCode,
  maskName,
  maskPhone,
  maskAddress,
  buildOrderTimeline
} = require('../utils/orderCode')
const { validateShippingAddress } = require('../utils/addressValidator')
const FRONTEND_URL = process.env.FRONTEND_URL || 'https://duancaycanh.vercel.app'
const { PayOS } = require('@payos/node')

function resolveOptionalAuth(req) {
  try {
    const authHeader = req.headers['authorization']
    const token = authHeader && authHeader.split(' ')[1]
    if (!token) return null
    return jwt.verify(token, getJwtSecret())
  } catch {
    return null
  }
}

// Khởi tạo PayOS an toàn (Bản 2.x dùng Object)
let payos = null
try {
  if (process.env.PAYOS_CLIENT_ID && process.env.PAYOS_API_KEY && process.env.PAYOS_CHECKSUM_KEY) {
    payos = new PayOS({
      clientId: process.env.PAYOS_CLIENT_ID,
      apiKey: process.env.PAYOS_API_KEY,
      checksumKey: process.env.PAYOS_CHECKSUM_KEY
    })
    console.log('✅ PayOS v2 đã được khởi tạo.')
  } else {
    console.warn('⚠️ Cảnh báo: Thiếu cấu hình PayOS trong .env')
  }
} catch (err) {
  console.error('❌ Lỗi khởi tạo PayOS:', err.message)
}

function serializeOrder(o) {
  return {
    ...o,
    tong_tien_hang: Number(o.tong_tien_hang || 0),
    PayOSOrderCode: o.PayOSOrderCode ? Number(o.PayOSOrderCode) : null
  }
}

function serializeVoucher(v) {
  return {
    ...v,
    gia_tri: Number(v.gia_tri || 0),
    gia_tri_don_hang_toi_thieu: Number(v.gia_tri_don_hang_toi_thieu || 0),
    giam_toi_da: v.giam_toi_da !== null && v.giam_toi_da !== undefined ? Number(v.giam_toi_da) : null
  }
}

// ─────────────────────────────────────────────────
// 1. [ADMIN] GET /api/don-hang - Lấy tất cả đơn hàng
// ─────────────────────────────────────────────────
router.get('/', verifyToken, requireAdmin, async (req, res) => {
  try {
    const orders = await prisma.donHang.findMany({
      where: { nguoi_dung: { isNot: null } },
      include: {
        nguoi_dung: {
          select: { ho_ten: true, email: true, so_dien_thoai: true }
        },
        chi_tiet_list: {
          include: {
            san_pham: { select: { ten_san_pham: true } }
          }
        }
      },
      orderBy: { ngay_dat: 'desc' }
    })

    const formatted = orders.map(({ nguoi_dung, chi_tiet_list, ...o }) => ({
      ...serializeOrder(o),
      ten_khach: nguoi_dung?.ho_ten || '',
      email: nguoi_dung?.email || '',
      so_dien_thoai: nguoi_dung?.so_dien_thoai || '',
      ten_san_pham_list: chi_tiet_list
        .map(c => c.san_pham?.ten_san_pham)
        .filter(Boolean)
        .join(', ')
    }))

    res.json(formatted)
  } catch (err) {
    console.error('Lỗi lấy danh sách đơn hàng:', err)
    res.status(500).json({ error: 'Lỗi lấy danh sách đơn hàng' })
  }
})

// ─────────────────────────────────────────────────
// 2. GET /api/don-hang/my-orders - Xem lịch sử đơn hàng của tôi
// ─────────────────────────────────────────────────
router.get('/my-orders', verifyToken, async (req, res) => {
  const userId = Number(req.user.id)
  try {
    const orders = await prisma.donHang.findMany({
      where: { id_nguoi_dung: userId },
      orderBy: { ngay_dat: 'desc' }
    })
    res.json(orders.map(serializeOrder))
  } catch (err) {
    console.error('Fetch My Orders Error:', err)
    res.status(500).json({ message: 'Lỗi khi lấy danh sách đơn hàng' })
  }
})

// ─────────────────────────────────────────────────
// 2. [USER] POST /api/don-hang/checkout
// Xử lý thanh toán đơn hàng với Prisma Transaction
// ─────────────────────────────────────────────────
router.post('/checkout', verifyToken, async (req, res) => {
  const {
    cartItems,
    totalAmount,
    dia_chi,
    phuong_thuc_thanh_toan,
    so_dien_thoai,
    ho_ten,
    nhan_thong_bao_cham_soc,
  } = req.body
  const userId = Number(req.user.id)
  const enableCareAlerts = Boolean(nhan_thong_bao_cham_soc)

  if (!cartItems || cartItems.length === 0) {
    return res.status(400).json({ success: false, message: 'Giỏ hàng của bạn đang trống!' })
  }

  const addrCheck = validateShippingAddress(dia_chi)
  if (!addrCheck.valid) {
    return res.status(400).json({ success: false, message: addrCheck.message })
  }
  const normalizedAddress = addrCheck.normalized

  try {
    const isTransfer = phuong_thuc_thanh_toan === 'Chuyển khoản'
    const initialStatus = isTransfer ? 'Chờ thanh toán' : 'Chờ xác nhận'
    const initialPaymentStatus = isTransfer ? 'Pending' : 'COD'

    const createdOrder = await prisma.$transaction(async (tx) => {
      let maDonHang = generateOrderCode()
      for (let attempt = 0; attempt < 3; attempt++) {
        const dup = await tx.donHang.findUnique({ where: { ma_don_hang: maDonHang }, select: { id: true } })
        if (!dup) break
        maDonHang = generateOrderCode()
      }

      const order = await tx.donHang.create({
        data: {
          ma_don_hang: maDonHang,
          id_nguoi_dung: userId,
          tong_tien_hang: Number(totalAmount),
          dia_chi_giao_hang: normalizedAddress,
          phuong_thuc_thanh_toan: phuong_thuc_thanh_toan || 'COD',
          trang_thai_don_hang: initialStatus,
          PaymentStatus: initialPaymentStatus,
          nhan_thong_bao_cham_soc: enableCareAlerts,
          ngay_dat: new Date()
        }
      })

      for (const item of cartItems) {
        const productId = Number(item.id)
        const qty = Number(item.quantity)

        const sp = await tx.sanPham.findUnique({
          where: { id: productId },
          select: { id: true, ten_san_pham: true, so_luong_kho: true }
        })

        if (!sp) {
          const err = new Error(`Sản phẩm ID ${item.id} không tồn tại!`)
          err.statusCode = 400
          throw err
        }

        // Trừ tồn kho nguyên tử (chỉ thành công nếu so_luong_kho >= qty)
        const updatedStock = await tx.sanPham.updateMany({
          where: {
            id: productId,
            so_luong_kho: { gte: qty }
          },
          data: {
            so_luong_kho: { decrement: qty }
          }
        })

        if (updatedStock.count === 0) {
          const err = new Error(`Sản phẩm "${sp.ten_san_pham}" không đủ hàng! Tồn kho: ${sp.so_luong_kho}, bạn đặt: ${qty}.`)
          err.statusCode = 400
          throw err
        }

        await tx.chiTietDonHang.create({
          data: {
            id_don_hang: order.id,
            id_san_pham: productId,
            so_luong: qty,
            gia_don_vi: Number(item.gia_ban)
          }
        })
      }

      return order
    })

    const orderId = createdOrder.id
    const maDonHang = createdOrder.ma_don_hang || `DH${String(orderId).padStart(3, '0')}`

    // --- GỬI GMAIL XÁC NHẬN ĐƠN HÀNG (Chỉ gửi ngay với COD; Chuyển khoản sẽ kiểm tra PaymentStatus = 'Paid' rồi mới gửi) ---
    let emailResult = null
    if (!isTransfer) {
      try {
        let customerPhone = (so_dien_thoai || '').trim()
        let customerName = (ho_ten || '').trim()
        let customerEmail = (req.user?.email || '').trim()

        const userInfo = await prisma.nguoiDung.findUnique({
          where: { id: userId },
          select: { email: true, ho_ten: true, so_dien_thoai: true }
        })
        if (userInfo) {
          customerEmail = customerEmail || userInfo.email || ''
          customerPhone = customerPhone || userInfo.so_dien_thoai || ''
          customerName = customerName || userInfo.ho_ten || ''
        }

        emailResult = await sendOrderConfirmationEmail({
          orderId,
          maDonHang,
          toEmail: customerEmail,
          customerName,
          customerPhone,
          address: normalizedAddress,
          cartItems,
          totalAmount,
          paymentMethod: phuong_thuc_thanh_toan || 'COD'
        })
      } catch (emailErr) {
        console.error('Lỗi gửi Gmail xác nhận đơn hàng:', emailErr.message)
      }
    }

    // --- THÊM THÔNG BÁO TỚI NGƯỜI DÙNG ---
    try {
      const laCK = phuong_thuc_thanh_toan === 'Chuyển khoản'
      const tieuDe = laCK ? `Đơn hàng ${maDonHang} đang chờ thanh toán` : `Đặt hàng thành công (${maDonHang})`
      const ngayDuKienText = emailResult?.estimatedDeliveryDate
        ? ` Dự kiến giao hàng: ${emailResult.estimatedDeliveryDate}.`
        : ''
      const noiDungCheckout = laCK
        ? `Đơn hàng ${maDonHang} đã được tạo.${ngayDuKienText} Vui lòng hoàn tất thanh toán chuyển khoản để chúng tôi xử lý.`
        : `Đơn hàng ${maDonHang} của bạn đã được đặt thành công. Phương thức: ${phuong_thuc_thanh_toan || 'COD'}.${ngayDuKienText}`

      await prisma.thongBao.create({
        data: {
          id_nguoi_dung: userId,
          tieu_de: tieuDe,
          noi_dung: noiDungCheckout,
          loai: 'DonHang',
          ngay_tao: new Date()
        }
      })
    } catch (notifErr) {
      console.error('Lỗi tạo thông báo checkout:', notifErr)
    }

    // --- GHI THU VÀO THU CHI (chỉ khi COD - thanh toán ngay) ---
    if (phuong_thuc_thanh_toan !== 'Chuyển khoản') {
      try {
        const maThu = 'TN' + String(Date.now()).slice(-6) + orderId
        const moTaThu = `Đơn hàng ${maDonHang} (#${orderId}) - ${cartItems.map(i => i.ten_san_pham).join(', ')}`
        await prisma.thuChi.create({
          data: {
            ma_giao_dich: maThu,
            loai: 'Thu',
            danh_muc: 'Bán hàng',
            mo_ta: moTaThu.slice(0, 255),
            so_tien: Number(totalAmount),
            ngay_giao_dich: new Date()
          }
        })
      } catch (thuChiErr) {
        console.error('Lỗi ghi thu chi COD:', thuChiErr)
      }
    }

    // --- LÊN LỊCH CHĂM SÓC CÂY & GỬI CẨM NANG (nếu khách chọn bật khi thanh toán COD) ---
    let careScheduleResult = null
    if (enableCareAlerts && phuong_thuc_thanh_toan !== 'Chuyển khoản') {
      try {
        careScheduleResult = await setupCareForOrder({ orderId, sendGuideNow: true })
      } catch (careErr) {
        console.error('Lỗi tạo lịch chăm sóc cây:', careErr.message)
      }
    }

    // 5. Nếu là chuyển khoản -> Tạo link PayOS
    if (phuong_thuc_thanh_toan === 'Chuyển khoản') {
      if (!payos) {
        return res.status(201).json({
          success: true,
          message: 'Đơn hàng đã tạo nhưng PayOS chưa cấu hình. Vui lòng thanh toán thủ công.',
          orderId,
          ma_don_hang: maDonHang
        })
      }

      try {
        const orderCode = Number(orderId.toString() + Date.now().toString().slice(-6))
        const body = {
          orderCode,
          amount: Number(totalAmount),
          description: `Aether ${maDonHang}`.slice(0, 25),
          items: cartItems.map(item => ({
            name: item.ten_san_pham,
            quantity: item.quantity,
            price: Number(item.gia_ban)
          })),
          returnUrl: `${FRONTEND_URL}/my-orders`,
          cancelUrl: `${FRONTEND_URL}/checkout`,
          expiredAt: Math.floor(Date.now() / 1000) + 600
        }

        const paymentLinkResponse = await payos.paymentRequests.create(body)

        await prisma.donHang.update({
          where: { id: orderId },
          data: {
            PayOSOrderCode: BigInt(paymentLinkResponse.orderCode),
            PayOSCheckoutUrl: paymentLinkResponse.checkoutUrl,
            PayOSQrCode: paymentLinkResponse.qrCode || ''
          }
        })

        return res.status(201).json({
          success: true,
          message: 'Đang chuyển hướng thanh toán...',
          orderId,
          ma_don_hang: maDonHang,
          checkoutUrl: paymentLinkResponse.checkoutUrl,
          emailNotification: emailResult
        })
      } catch (payosError) {
        console.error('❌ Lỗi PayOS Checkout:', payosError)
        return res.status(201).json({
          success: true,
          message: 'Lỗi PayOS: ' + payosError.message,
          orderId,
          ma_don_hang: maDonHang
        })
      }
    }

    // Nếu là COD
    res.status(201).json({
      success: true,
      message: 'Đặt hàng thành công!',
      orderId,
      ma_don_hang: maDonHang,
      emailNotification: emailResult,
      careSchedule: careScheduleResult,
    })
  } catch (err) {
    if (err.statusCode === 400) {
      return res.status(400).json({ success: false, message: err.message })
    }
    console.error('[Checkout Error]:', err.message)
    res.status(500).json({
      success: false,
      message: 'Lỗi hệ thống khi xử lý thanh toán!',
      detail: err.message
    })
  }
})

// ─────────────────────────────────────────────────
// 3. [ADMIN] PUT /api/don-hang/:id/status - Cập nhật trạng thái
// ─────────────────────────────────────────────────
router.put('/:id/status', verifyToken, requireAdmin, async (req, res) => {
  const { status } = req.body
  const id = Number(req.params.id)
  console.log(`[Admin] Cập nhật trạng thái đơn hàng ${id} thành: ${status}`)

  try {
    const updated = await prisma.donHang.updateMany({
      where: { id },
      data: { trang_thai_don_hang: status }
    })

    if (updated.count === 0) {
      return res.status(404).json({ error: 'Không tìm thấy đơn hàng' })
    }

    try {
      const orderInfo = await prisma.donHang.findUnique({
        where: { id },
        select: { id_nguoi_dung: true, ma_don_hang: true }
      })
      if (orderInfo && orderInfo.id_nguoi_dung) {
        const orderLabel = orderInfo.ma_don_hang || `#${id}`
        await prisma.thongBao.create({
          data: {
            id_nguoi_dung: orderInfo.id_nguoi_dung,
            tieu_de: `Cập nhật đơn hàng ${orderLabel}`,
            noi_dung: `Đơn hàng ${orderLabel} của bạn đã được cập nhật sang trạng thái: "${status}".`,
            loai: 'DonHang',
            ngay_tao: new Date()
          }
        })
      }
    } catch (notifErr) {
      console.error('Lỗi tạo thông báo cập nhật status:', notifErr)
    }

    try {
      if (status === 'Đã giao') {
        await activateCareOnDelivered(id)
      } else if (status === 'Đã hủy' || status === 'Thanh toán thất bại') {
        await query(`UPDATE LichChamSocCay SET trang_thai = 0 WHERE id_don_hang = @id`, { id })
      }
    } catch (careStatusErr) {
      console.error('Lỗi cập nhật lịch chăm sóc theo status đơn:', careStatusErr.message)
    }
    res.json({ success: true, message: 'Cập nhật trạng thái thành công' })
  } catch (err) {
    console.error('[Update Status Error]:', err.message)
    res.status(500).json({ error: 'Lỗi cập nhật trạng thái đơn hàng: ' + err.message })
  }
})

// [NEW] GET /api/don-hang/vouchers - Lấy danh sách voucher khả dụng
router.get('/vouchers', async (req, res) => {
  try {
    const now = new Date()
    const vouchers = await prisma.vouchers.findMany({
      where: {
        AND: [
          { OR: [{ ngay_bat_dau: null }, { ngay_bat_dau: { lte: now } }] },
          { OR: [{ ngay_ket_thuc: null }, { ngay_ket_thuc: { gte: now } }] }
        ],
        trang_thai: true,
        so_luong: { gt: 0 }
      },
      orderBy: { gia_tri: 'desc' }
    })
    res.json(vouchers.map(serializeVoucher))
  } catch (err) {
    res.status(500).json({ error: 'Lỗi lấy danh sách voucher' })
  }
})

// [NEW] GET /api/don-hang/checkout-data - Chuẩn bị dữ liệu thanh toán (chỉ lấy user đang đăng nhập)
router.get('/checkout-data', verifyToken, async (req, res) => {
  const userId = Number(req.user.id)
  try {
    const user = await prisma.nguoiDung.findUnique({
      where: { id: userId },
      select: {
        ho_ten: true,
        so_dien_thoai: true,
        dia_chi: true,
        so_cccd: true,
        ngay_sinh: true,
        gioi_tinh: true,
        que_quan: true
      }
    })

    const vouchers = await prisma.vouchers.findMany({
      where: {
        OR: [{ ngay_ket_thuc: null }, { ngay_ket_thuc: { gt: new Date() } }]
      }
    }).catch(() => [])

    res.json({
      user,
      vouchers: vouchers.map(serializeVoucher),
      shippingFee: 15000,
      deliveryDate: '3-5 ngày làm việc'
    })
  } catch (err) {
    console.error('Lỗi checkout-data:', err.message)
    res.status(500).json({ error: 'Lỗi lấy dữ liệu checkout', detail: err.message })
  }
})

// Kiểm tra mã giảm giá
router.get('/check-voucher', async (req, res) => {
  const { code, totalAmount } = req.query
  const cleanCode = String(code || '').trim().toUpperCase()
  try {
    const now = new Date()
    const voucher = await prisma.vouchers.findFirst({
      where: {
        ma_voucher: cleanCode,
        AND: [
          { OR: [{ ngay_bat_dau: null }, { ngay_bat_dau: { lte: now } }] },
          { OR: [{ ngay_ket_thuc: null }, { ngay_ket_thuc: { gte: now } }] }
        ],
        trang_thai: true
      }
    })

    if (!voucher) {
      return res.status(404).json({ message: 'Mã giảm giá không tồn tại hoặc đã hết hạn!' })
    }

    const minOrder = Number(voucher.gia_tri_don_hang_toi_thieu || 0)
    if (Number(totalAmount) < minOrder) {
      return res.status(400).json({
        message: `Đơn hàng tối thiểu ${new Intl.NumberFormat('vi-VN').format(minOrder)}đ mới được áp dụng mã này!`
      })
    }

    if ((voucher.so_luong || 0) <= 0) {
      return res.status(400).json({ message: 'Mã giảm giá này đã hết lượt sử dụng!' })
    }

    res.json(serializeVoucher(voucher))
  } catch (err) {
    res.status(500).json({ error: 'Lỗi server: ' + err.message })
  }
})

// [NEW] GET /api/don-hang/bank-info - Lấy thông tin tài khoản ngân hàng Mặc định của Admin
router.get('/bank-info', async (req, res) => {
  try {
    let bank = await prisma.taiKhoanThuHuong.findFirst({
      where: { is_mac_dinh: true, trang_thai: true }
    })
    if (!bank) {
      bank = await prisma.taiKhoanThuHuong.findFirst({
        where: { trang_thai: true }
      })
      if (!bank) {
        return res.status(404).json({ error: 'Chưa cấu hình tài khoản thụ hưởng' })
      }
    }
    res.json(bank)
  } catch (err) {
    res.status(500).json({ error: 'Lỗi lấy thông tin ngân hàng' })
  }
})

// Xử lý khi đơn chuyển khoản được xác nhận thanh toán thành công (PaymentStatus -> 'Paid')
async function processSuccessfulTransferPayment(orderId) {
  const updRes = await query(
    `UPDATE DonHang
     SET trang_thai_don_hang = 'Chờ xác nhận',
         PaymentStatus = 'Paid',
         PaymentDate = UTC_TIMESTAMP()
     WHERE id = @orderId
       AND (PaymentStatus IS NULL OR UPPER(PaymentStatus) <> 'PAID')`,
    { orderId }
  )

  // Tránh xử lý trùng khi cả polling (/status/:id) và webhook (/payment-webhook) cùng gọi
  if (!updRes.rowsAffected?.[0]) {
    return null
  }

  const orderRes = await query(
    `SELECT d.id, d.id_nguoi_dung, d.tong_tien_hang, d.dia_chi_giao_hang,
            d.PaymentStatus, d.nhan_thong_bao_cham_soc,
            n.email, n.ho_ten, n.so_dien_thoai
     FROM DonHang d
     INNER JOIN NguoiDung n ON n.id = d.id_nguoi_dung
     WHERE d.id = @orderId`,
    { orderId }
  )

  if (!orderRes.recordset.length) return null
  const order = orderRes.recordset[0]

  // Kiểm tra chắc chắn cột thanh toán PaymentStatus đã là 'Paid' trước khi gửi mail
  if (String(order.PaymentStatus || '').trim().toUpperCase() !== 'PAID') {
    return null
  }

  const itemsRes = await query(
    `SELECT c.id_san_pham AS id, c.so_luong AS quantity, c.gia_don_vi AS gia_ban, s.ten_san_pham
     FROM ChiTietDonHang c
     INNER JOIN SanPham s ON s.id = c.id_san_pham
     WHERE c.id_don_hang = @orderId`,
    { orderId }
  )

  try {
    await query(
      `INSERT INTO ThongBao (id_nguoi_dung, tieu_de, noi_dung, loai, ngay_tao)
       VALUES (@uid, 'Thanh toán thành công', @msg, 'DonHang', UTC_TIMESTAMP())`,
      {
        uid: order.id_nguoi_dung,
        msg: `Cảm ơn bạn đã chuyển khoản thành công đơn hàng #${orderId}! Chúng tôi đã gửi thông tin hướng dẫn chăm sóc cây qua Gmail của bạn.`,
      }
    )
    const maThu = 'TN' + String(Date.now()).slice(-6) + orderId
    await query(
      `INSERT INTO ThuChi (ma_giao_dich, loai, danh_muc, mo_ta, so_tien, ngay_giao_dich)
       VALUES (@ma, 'Thu', 'Bán hàng', @moTa, @soTien, UTC_DATE())`,
      { ma: maThu, moTa: `Đơn hàng #${orderId} (Chuyển khoản)`, soTien: order.tong_tien_hang }
    )
  } catch (nErr) {
    console.error('Lỗi thông báo/thu chi thanh toán chuyển khoản:', nErr.message)
  }

  let careScheduleRes = null
  if (order.nhan_thong_bao_cham_soc) {
    try {
      careScheduleRes = await setupCareForOrder({ orderId, sendGuideNow: false })
    } catch (careErr) {
      console.error('Lỗi tạo lịch chăm sóc sau thanh toán:', careErr.message)
    }
  }

  let emailResult = null
  try {
    const orderProfiles = await getOrderCareProfiles(orderId)
    emailResult = await sendTransferThankYouAndCareEmail({
      orderId,
      toEmail: order.email,
      customerName: order.ho_ten,
      customerPhone: order.so_dien_thoai,
      address: order.dia_chi_giao_hang,
      cartItems: itemsRes.recordset || [],
      totalAmount: order.tong_tien_hang,
      careItems: orderProfiles.map((x) => x.profile),
      hasDailySchedule: Boolean(order.nhan_thong_bao_cham_soc && careScheduleRes?.created > 0),
      startDateFormatted: careScheduleRes?.startDateFormatted || '',
    })
  } catch (emailErr) {
    console.error('Lỗi gửi Gmail cảm ơn & chăm sóc cây:', emailErr.message)
  }

  return { emailResult, careScheduleRes }
}

// [NEW] GET /api/don-hang/status/:id - Kiểm tra trạng thái đơn hàng (chỉ chủ đơn hoặc Admin)
router.get('/status/:id', verifyToken, async (req, res) => {
  const id = Number(req.params.id)
  const isAdmin = ['Admin', 'Admin Tổng'].includes(req.user.vai_tro)
  try {
    const dbOrder = await prisma.donHang.findUnique({
      where: { id },
      select: {
        id_nguoi_dung: true,
        ma_don_hang: true,
        trang_thai_don_hang: true,
        PaymentStatus: true,
        PayOSOrderCode: true,
        tong_tien_hang: true
      }
    })

    if (!dbOrder) {
      return res.status(404).json({ error: 'Không tìm thấy đơn hàng' })
    }

    if (!isAdmin && Number(dbOrder.id_nguoi_dung) !== Number(req.user.id)) {
      return res.status(403).json({ error: 'Bạn không có quyền xem đơn hàng này!' })
    }

    const order = {
      id_nguoi_dung: dbOrder.id_nguoi_dung,
      trang_thai: dbOrder.trang_thai_don_hang,
      status: dbOrder.PaymentStatus,
      PayOSOrderCode: dbOrder.PayOSOrderCode ? Number(dbOrder.PayOSOrderCode) : null
    }

    console.log(`📊 Đang kiểm tra đơn #${id}: Trạng thái DB = ${order.trang_thai}, Code = ${order.PayOSOrderCode}`)

    if (order.trang_thai === 'Chờ thanh toán' && payos && order.PayOSOrderCode) {
      try {
        console.log(`🔍 Đang hỏi PayOS cho đơn #${id} với mã code: ${order.PayOSOrderCode}`)
        const paymentInfo = await payos.paymentRequests.get(order.PayOSOrderCode)
        console.log(`📡 Phản hồi từ PayOS cho đơn #${id}:`, paymentInfo.status)

        if (paymentInfo.status === 'PAID' || paymentInfo.status === 'paid') {
          console.log(`💰 Xác nhận thanh toán THÀNH CÔNG cho đơn #${id}. Đang cập nhật DB...`)
          await prisma.donHang.update({
            where: { id },
            data: {
              trang_thai_don_hang: 'Chờ xác nhận',
              PaymentStatus: 'Paid',
              PaymentDate: new Date()
            }
          })
          order.trang_thai = 'Chờ xác nhận'
          order.status = 'Paid'

          try {
            const orderLabel = dbOrder.ma_don_hang || `#${id}`
            if (dbOrder.id_nguoi_dung) {
              await prisma.thongBao.create({
                data: {
                  id_nguoi_dung: dbOrder.id_nguoi_dung,
                  tieu_de: `Đặt hàng thành công (${orderLabel})`,
                  noi_dung: `Thanh toán đơn hàng ${orderLabel} đã được xác nhận. Chúng tôi sẽ xử lý và giao hàng sớm nhất!`,
                  loai: 'DonHang',
                  ngay_tao: new Date()
                }
              })
            }
            const maThu = 'TN' + String(Date.now()).slice(-6) + id
            await prisma.thuChi.create({
              data: {
                ma_giao_dich: maThu,
                loai: 'Thu',
                danh_muc: 'Bán hàng',
                mo_ta: `Đơn hàng ${orderLabel} (#${id}) (Chuyển khoản)`,
                so_tien: Number(dbOrder.tong_tien_hang || 0),
                ngay_giao_dich: new Date()
              }
            })
          } catch (nErr) {
            console.error('Lỗi thông báo thanh toán:', nErr)
          }
        }
      } catch (payosErr) {
        console.error(`❌ Lỗi khi hỏi PayOS cho đơn #${id}:`, payosErr.message)
      }
    }

    res.json(order)
  } catch (err) {
    console.error('Lỗi kiểm tra trạng thái:', err)
    res.status(500).json({ error: 'Lỗi kiểm tra trạng thái đơn hàng' })
  }
})

// [NEW] POST /api/don-hang/create-payment-link - Tạo link thanh toán PayOS
router.post('/create-payment-link', verifyToken, async (req, res) => {
  const orderId = Number(req.body.orderId)
  const isAdmin = ['Admin', 'Admin Tổng'].includes(req.user.vai_tro)

  try {
    const order = await prisma.donHang.findUnique({ where: { id: orderId } })
    if (!order) {
      return res.status(404).json({ message: 'Không tìm thấy đơn hàng' })
    }

    if (!isAdmin && Number(order.id_nguoi_dung) !== Number(req.user.id)) {
      return res.status(403).json({ message: 'Bạn không có quyền thao tác đơn hàng này!' })
    }
    const totalAmount = Number(order.tong_tien_hang || 0)

    if (order.PayOSOrderCode) {
      console.log(`♻️ Dùng lại link cũ cho đơn #${orderId}`)
      try {
        const paymentInfo = await payos.paymentRequests.get(Number(order.PayOSOrderCode))
        paymentInfo.qrCode = order.PayOSQrCode || ''
        return res.json(paymentInfo)
      } catch (e) {
        console.error('Lỗi lấy lại link PayOS:', e)
      }
    }

    const orderCode = Number(orderId.toString() + Date.now().toString().slice(-6))
    const body = {
      orderCode,
      amount: Math.round(totalAmount),
      description: `Aether ${order.ma_don_hang || `#${orderId}`}`.slice(0, 25),
      items: [],
      returnUrl: `${FRONTEND_URL}/my-orders`,
      cancelUrl: `${FRONTEND_URL}/checkout`,
      expiredAt: Math.floor(Date.now() / 1000) + 600
    }

    const paymentLinkResponse = await payos.paymentRequests.create(body)

    await prisma.donHang.update({
      where: { id: orderId },
      data: {
        PayOSOrderCode: BigInt(paymentLinkResponse.orderCode),
        PayOSCheckoutUrl: paymentLinkResponse.checkoutUrl,
        PayOSQrCode: paymentLinkResponse.qrCode || ''
      }
    })

    return res.json(paymentLinkResponse)
  } catch (err) {
    console.error('Lỗi tạo link PayOS:', err)
    res.status(500).json({ error: 'Không thể tạo link thanh toán' })
  }
})

// [NEW] POST /api/don-hang/payment-webhook - Nhận thông báo từ PayOS
router.post('/payment-webhook', async (req, res) => {
  try {
    const webhookData = payos.webhooks.verify(req.body)

    if (webhookData.description === 'success' || req.body.code === '00') {
      const payosOrderCode = BigInt(webhookData.orderCode)

      await prisma.donHang.updateMany({
        where: { PayOSOrderCode: payosOrderCode },
        data: {
          trang_thai_don_hang: 'Chờ xác nhận',
          PaymentStatus: 'Paid',
          PaymentDate: new Date()
        }
      })

      console.log(`✅ Đã nhận thanh toán PayOS cho mã code #${webhookData.orderCode}`)

      try {
        const orderInfo = await prisma.donHang.findFirst({
          where: { PayOSOrderCode: payosOrderCode },
          select: { id: true, ma_don_hang: true, id_nguoi_dung: true, tong_tien_hang: true }
        })
        if (orderInfo) {
          const { id: oid, ma_don_hang, id_nguoi_dung: uid, tong_tien_hang: tongTien } = orderInfo
          const orderLabel = ma_don_hang || `#${oid}`
          if (uid) {
            await prisma.thongBao.create({
              data: {
                id_nguoi_dung: uid,
                tieu_de: `Đặt hàng thành công (${orderLabel})`,
                noi_dung: `Thanh toán đơn hàng ${orderLabel} đã được xác nhận. Chúng tôi sẽ xử lý và giao hàng sớm nhất!`,
                loai: 'DonHang',
                ngay_tao: new Date()
              }
            })
          }
          const maThu = 'TN' + String(Date.now()).slice(-6) + oid
          await prisma.thuChi.create({
            data: {
              ma_giao_dich: maThu,
              loai: 'Thu',
              danh_muc: 'Bán hàng',
              mo_ta: `Đơn hàng ${orderLabel} (#${oid}) (Chuyển khoản)`,
              so_tien: Number(tongTien || 0),
              ngay_giao_dich: new Date()
            }
          })
        }
      } catch (nErr) {
        console.error('Lỗi thông báo webhook:', nErr)
      }
    }

    res.json({ success: true })
  } catch (err) {
    console.error('Lỗi Webhook PayOS:', err)
    res.status(500).json({ error: 'Webhook verification failed' })
  }
})

router.post('/payment-failed/:id', verifyToken, async (req, res) => {
  const id = Number(req.params.id)
  const isAdmin = ['Admin', 'Admin Tổng'].includes(req.user.vai_tro)
  try {
    if (isAdmin) {
      await prisma.donHang.updateMany({
        where: { id },
        data: { trang_thai_don_hang: 'Thanh toán thất bại', PaymentStatus: 'Failed' }
      })
    } else {
      const r = await prisma.donHang.updateMany({
        where: { id, id_nguoi_dung: Number(req.user.id) },
        data: { trang_thai_don_hang: 'Thanh toán thất bại', PaymentStatus: 'Failed' }
      })
      if (r.count === 0) {
        return res.status(403).json({ error: 'Không có quyền cập nhật đơn hàng này' })
      }
    }
    res.json({ message: 'Đã cập nhật trạng thái thanh toán thất bại' })
  } catch (err) {
    res.status(500).json({ error: 'Lỗi cập nhật trạng thái thất bại' })
  }
})

// ─────────────────────────────────────────────────
// GET /api/don-hang/track/:code - Tra cứu & theo dõi hành trình theo Mã đơn hàng (ẩn PII nếu không phải chủ đơn/Admin)
// ─────────────────────────────────────────────────
router.get('/track/:code', async (req, res) => {
  const rawCode = String(req.params.code || '').trim().toUpperCase()
  if (!rawCode || rawCode.length < 4) {
    return res.status(400).json({ success: false, message: 'Vui lòng nhập mã đơn hàng hợp lệ (ví dụ: AE261214-7K9P3M).' })
  }

  try {
    const authUser = resolveOptionalAuth(req)
    const isAdmin = authUser && ['Admin', 'Admin Tổng'].includes(authUser.vai_tro)

    let order = await prisma.donHang.findUnique({
      where: { ma_don_hang: rawCode },
      include: {
        nguoi_dung: { select: { id: true, ho_ten: true, so_dien_thoai: true } },
        chi_tiet_list: {
          include: {
            san_pham: { select: { id: true, ten_san_pham: true } }
          }
        }
      }
    })

    // Chỉ cho phép tra cứu theo ID số nếu người dùng đã đăng nhập đúng chủ đơn hoặc Admin (chống dò ID tuần tự)
    if (!order && authUser && /^(DH)?#?\d+$/i.test(rawCode)) {
      const numericId = Number(rawCode.replace(/^(DH)?#?/i, ''))
      if (!Number.isNaN(numericId)) {
        const candidate = await prisma.donHang.findUnique({
          where: { id: numericId },
          include: {
            nguoi_dung: { select: { id: true, ho_ten: true, so_dien_thoai: true } },
            chi_tiet_list: {
              include: { san_pham: { select: { id: true, ten_san_pham: true } } }
            }
          }
        })
        if (candidate && (isAdmin || Number(candidate.id_nguoi_dung) === Number(authUser.id))) {
          order = candidate
        }
      }
    }

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy đơn hàng với mã này. Vui lòng kiểm tra lại!'
      })
    }

    const isOwnerOrAdmin = Boolean(
      authUser && (isAdmin || Number(order.id_nguoi_dung) === Number(authUser.id))
    )

    return res.json({
      success: true,
      order: {
        id: isOwnerOrAdmin ? order.id : undefined,
        ma_don_hang: order.ma_don_hang || `DH${String(order.id).padStart(3, '0')}`,
        trang_thai_don_hang: order.trang_thai_don_hang,
        phuong_thuc_thanh_toan: order.phuong_thuc_thanh_toan,
        PaymentStatus: order.PaymentStatus,
        ngay_dat: order.ngay_dat,
        tong_tien_hang: Number(order.tong_tien_hang || 0),
        timeline: buildOrderTimeline(order.trang_thai_don_hang),
        isOwnerOrAdmin,
        nguoi_nhan: isOwnerOrAdmin
          ? {
              ho_ten: order.nguoi_dung?.ho_ten || 'Khách hàng',
              so_dien_thoai: order.nguoi_dung?.so_dien_thoai || '—',
              dia_chi_giao_hang: order.dia_chi_giao_hang
            }
          : {
              ho_ten: maskName(order.nguoi_dung?.ho_ten),
              so_dien_thoai: maskPhone(order.nguoi_dung?.so_dien_thoai),
              dia_chi_giao_hang: maskAddress(order.dia_chi_giao_hang)
            },
        items: order.chi_tiet_list.map(c => ({
          id_san_pham: c.id_san_pham,
          ten_san_pham: c.san_pham?.ten_san_pham || `Sản phẩm #${c.id_san_pham}`,
          so_luong: c.so_luong,
          gia_don_vi: Number(c.gia_don_vi || 0)
        }))
      }
    })
  } catch (err) {
    console.error('[Track Order Error]:', err.message)
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi tra cứu đơn hàng!' })
  }
})

// ─────────────────────────────────────────────────
// POST /api/don-hang/support-request - Gửi yêu cầu đổi trả / hoàn tiền / bảo hành gắn với Mã đơn hàng
// ─────────────────────────────────────────────────
router.post('/support-request', async (req, res) => {
  const rawCode = String(req.body?.ma_don_hang || '').trim().toUpperCase()
  const loai = String(req.body?.loai_yeu_cau || 'Hỗ trợ').trim()
  const lyDo = String(req.body?.ly_do || '').trim()
  const email = String(req.body?.email || '').trim()
  const hoTen = String(req.body?.ho_ten || '').trim()

  if (!rawCode || !lyDo) {
    return res.status(400).json({ success: false, message: 'Vui lòng nhập đầy đủ mã đơn hàng và nội dung yêu cầu!' })
  }

  try {
    const order = await prisma.donHang.findUnique({
      where: { ma_don_hang: rawCode },
      include: { nguoi_dung: { select: { ho_ten: true, email: true } } }
    })

    if (!order) {
      return res.status(404).json({ success: false, message: 'Mã đơn hàng không tồn tại trong hệ thống!' })
    }

    await prisma.phanHoiKhachHang.create({
      data: {
        ho_ten: hoTen || order.nguoi_dung?.ho_ten || 'Khách hàng',
        email: email || order.nguoi_dung?.email || 'khachhang@aether.local',
        tin_nhan: `[${loai}] [Mã đơn: ${order.ma_don_hang}] ${lyDo}`,
        so_sao: 5,
        trang_thai: 'Chờ phản hồi',
        ngay_gui: new Date()
      }
    })

    const authUser = resolveOptionalAuth(req)
    if (authUser) {
      logAudit({ ...req, user: authUser }, 'YEU_CAU_DOI_TRA_BAO_HANH', `DonHang#${order.id}`, { ma_don_hang: order.ma_don_hang, loai })
    }

    return res.status(201).json({
      success: true,
      message: `Đã tiếp nhận yêu cầu ${loai.toLowerCase()} cho đơn hàng ${order.ma_don_hang}. Bộ phận CSKH sẽ phản hồi sớm nhất!`
    })
  } catch (err) {
    console.error('[Support Request Error]:', err.message)
    return res.status(500).json({ success: false, message: 'Lỗi gửi yêu cầu hỗ trợ đơn hàng!' })
  }
})

module.exports = router
