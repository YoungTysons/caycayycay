const { prisma, query } = require('../db')
const { sendOrderConfirmationEmail } = require('./emailService')
const { logAudit } = require('./auditLogger')
const { generateOrderCode } = require('./orderCode')
const { normalizeShippingAddress, validateShippingAddress } = require('./addressValidator')
const { PayOS } = require('@payos/node')

const DEFAULT_SHIPPING_FEE = 15000
const ORDER_IDEMPOTENCY_WINDOW_MS = 60 * 1000
const recentChatbotOrders = new Map()

function buildOrderFingerprint(userId, mergedMap) {
  const itemsSig = Array.from(mergedMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([pid, qty]) => `${pid}:${qty}`)
    .join(',')
  return `${Number(userId)}|${itemsSig}`
}

function pruneExpiredOrderFingerprints(now) {
  if (recentChatbotOrders.size < 200) return
  for (const [key, entry] of recentChatbotOrders.entries()) {
    if (entry.expiresAt <= now) recentChatbotOrders.delete(key)
  }
}

let payosClient = null
try {
  if (process.env.PAYOS_CLIENT_ID && process.env.PAYOS_API_KEY && process.env.PAYOS_CHECKSUM_KEY) {
    payosClient = new PayOS({
      clientId: process.env.PAYOS_CLIENT_ID,
      apiKey: process.env.PAYOS_API_KEY,
      checksumKey: process.env.PAYOS_CHECKSUM_KEY,
    })
  }
} catch (err) {
  console.error('⚠️ [OrderService] PayOS init error:', err.message)
}

function normalizePhone(rawPhone) {
  const cleaned = String(rawPhone || '').replace(/[\s.-]/g, '')
  if (cleaned.startsWith('+84')) {
    return '0' + cleaned.slice(3)
  }
  return cleaned
}

function isValidVietnamesePhone(phone) {
  return /^0[35789]\d{8}$/.test(normalizePhone(phone))
}

function isValidShippingAddress(address) {
  return validateShippingAddress(address).valid
}

/**
 * Lấy thông tin khách hàng và danh sách địa chỉ giao hàng đã lưu.
 */
async function getCustomerOrderProfile(userId) {
  const userRes = await query(
    `SELECT id, email, ho_ten, so_dien_thoai, dia_chi, dang_hoat_dong
     FROM NguoiDung
     WHERE id = @userId`,
    { userId }
  )

  if (!userRes.recordset.length) {
    return null
  }

  const user = userRes.recordset[0]
  const addrRes = await query(
    `SELECT id, ho_ten, so_dien_thoai, dia_chi, is_default
     FROM DiaChiNguoiDung
     WHERE user_id = @userId
     ORDER BY is_default DESC, id DESC`,
    { userId }
  )

  const addresses = addrRes.recordset || []
  const primaryAddr = addresses[0] || null

  const hoTen = String(primaryAddr?.ho_ten || user.ho_ten || '').trim()
  const soDienThoai = String(primaryAddr?.so_dien_thoai || user.so_dien_thoai || '').trim()
  const diaChi = normalizeShippingAddress(String(primaryAddr?.dia_chi || user.dia_chi || '').trim())

  const missingFields = []
  if (!hoTen) missingFields.push('họ tên người nhận')
  if (!soDienThoai || !isValidVietnamesePhone(soDienThoai)) missingFields.push('số điện thoại')
  if (!diaChi || !isValidShippingAddress(diaChi)) missingFields.push('địa chỉ giao hàng')

  return {
    user: {
      id: user.id,
      ho_ten: user.ho_ten,
      so_dien_thoai: user.so_dien_thoai || '',
      dia_chi: user.dia_chi || '',
      dang_hoat_dong: Boolean(user.dang_hoat_dong),
    },
    addresses,
    resolved: {
      hoTen,
      soDienThoai: normalizePhone(soDienThoai),
      diaChi,
    },
    hasAddress: isValidShippingAddress(diaChi),
    hasPhone: isValidVietnamesePhone(soDienThoai),
    isComplete: missingFields.length === 0,
    missingFields,
  }
}

/**
 * Lưu địa chỉ giao hàng mới vào sổ địa chỉ (và cập nhật NguoiDung nếu đang trống).
 */
async function saveCustomerAddress(userId, { ho_ten, so_dien_thoai, dia_chi }) {
  const profile = await getCustomerOrderProfile(userId)
  if (!profile) {
    return { success: false, message: 'Không tìm thấy tài khoản khách hàng!' }
  }

  const cleanName = String(ho_ten || profile.resolved.hoTen || '').trim()
  const cleanPhone = normalizePhone(so_dien_thoai || profile.resolved.soDienThoai)
  const addrCheck = validateShippingAddress(dia_chi)
  if (!addrCheck.valid) {
    return { success: false, message: addrCheck.message }
  }
  const cleanAddr = addrCheck.normalized

  if (!cleanName || cleanName.length < 2) {
    return { success: false, message: 'Vui lòng cung cấp họ tên người nhận hợp lệ.' }
  }
  if (!isValidVietnamesePhone(cleanPhone)) {
    return { success: false, message: 'Số điện thoại chưa đúng định dạng Việt Nam (10 số, bắt đầu bằng 03/05/07/08/09).' }
  }

  const isFirstAddress = profile.addresses.length === 0
  const duplicate = profile.addresses.find(
    (a) =>
      String(a.dia_chi || '').trim().toLowerCase() === cleanAddr.toLowerCase() &&
      normalizePhone(a.so_dien_thoai) === cleanPhone
  )

  let addressId = duplicate?.id || null
  if (!duplicate) {
    const insertRes = await query(
      `INSERT INTO DiaChiNguoiDung (user_id, ho_ten, so_dien_thoai, dia_chi, is_default)
       VALUES (@userId, @hoTen, @phone, @addr, @isDefault)`,
      {
        userId,
        hoTen: cleanName,
        phone: cleanPhone,
        addr: cleanAddr,
        isDefault: isFirstAddress ? 1 : 0,
      }
    )
    addressId = insertRes.insertId
  }

  if (!profile.user.so_dien_thoai || !profile.user.dia_chi) {
    await query(
      `UPDATE NguoiDung
       SET so_dien_thoai = COALESCE(NULLIF(so_dien_thoai, ''), @phone),
           dia_chi = COALESCE(NULLIF(dia_chi, ''), @addr)
       WHERE id = @userId`,
      { phone: cleanPhone, addr: cleanAddr, userId }
    )
  }

  return {
    success: true,
    address: {
      id: addressId,
      ho_ten: cleanName,
      so_dien_thoai: cleanPhone,
      dia_chi: cleanAddr,
      is_default: isFirstAddress ? 1 : duplicate?.is_default || 0,
    },
  }
}

/**
 * Lấy tối đa 5 đơn hàng gần nhất của khách hàng.
 */
async function getCustomerRecentOrders(userId, limit = 5) {
  const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 5, 1), 10)
  const result = await query(
    `SELECT d.id, d.ma_don_hang, d.tong_tien_hang, d.dia_chi_giao_hang, d.phuong_thuc_thanh_toan,
            d.trang_thai_don_hang, d.PaymentStatus, d.ngay_dat,
            (
              SELECT GROUP_CONCAT(CONCAT(s.ten_san_pham, ' x', c.so_luong) SEPARATOR ', ')
              FROM ChiTietDonHang c
              INNER JOIN SanPham s ON c.id_san_pham = s.id
              WHERE c.id_don_hang = d.id
            ) AS san_pham
     FROM DonHang d
     WHERE d.id_nguoi_dung = @userId
     ORDER BY d.ngay_dat DESC
     LIMIT ${safeLimit}`,
    { userId }
  )
  return result.recordset || []
}

/**
 * Tra cứu 1 đơn hàng cụ thể của chính khách hàng theo mã đơn hàng (ma_don_hang) hoặc ID số.
 */
async function getCustomerOrderByCode(userId, rawCode) {
  const cleanCode = String(rawCode || '').trim().toUpperCase()
  if (!cleanCode) return null

  const numericMatch = cleanCode.match(/^(?:DH)?#?(\d+)$/i)
  const numericId = numericMatch ? parseInt(numericMatch[1], 10) : null

  const result = await query(
    `SELECT d.id, d.ma_don_hang, d.tong_tien_hang, d.dia_chi_giao_hang, d.phuong_thuc_thanh_toan,
            d.trang_thai_don_hang, d.PaymentStatus, d.ngay_dat,
            (
              SELECT GROUP_CONCAT(CONCAT(s.ten_san_pham, ' x', c.so_luong) SEPARATOR ', ')
              FROM ChiTietDonHang c
              INNER JOIN SanPham s ON c.id_san_pham = s.id
              WHERE c.id_don_hang = d.id
            ) AS san_pham
     FROM DonHang d
     WHERE d.id_nguoi_dung = @userId
       AND (UPPER(d.ma_don_hang) = @cleanCode ${numericId ? 'OR d.id = @numericId' : ''})
     LIMIT 1`,
    { userId, cleanCode, ...(numericId ? { numericId } : {}) }
  )
  return result.recordset?.[0] || null
}

/**
 * Tạo đơn hàng từ Chatbot: luôn lấy giá & kiểm tra tồn kho trực tiếp từ DB trong transaction.
 */
async function createOrderFromChatbot({
  req,
  userId,
  userEmail,
  items,
  recipientName,
  recipientPhone,
  shippingAddress,
  paymentMethod = 'COD',
  shippingFee = DEFAULT_SHIPPING_FEE,
}) {
  if (!Array.isArray(items) || items.length === 0 || items.length > 20) {
    return { success: false, message: 'Danh sách sản phẩm đặt hàng không hợp lệ!' }
  }

  // Gộp sản phẩm trùng ID và kiểm tra số lượng
  const mergedMap = new Map()
  for (const rawItem of items) {
    const productId = parseInt(rawItem?.productId ?? rawItem?.id, 10)
    const quantity = parseInt(rawItem?.quantity, 10) || 1
    if (!Number.isInteger(productId) || productId <= 0 || quantity < 1 || quantity > 50) {
      return { success: false, message: 'Mã sản phẩm hoặc số lượng đặt hàng không hợp lệ (tối đa 50 mỗi loại)!' }
    }
    mergedMap.set(productId, (mergedMap.get(productId) || 0) + quantity)
  }

  const profile = await getCustomerOrderProfile(userId)
  if (!profile) {
    return { success: false, message: 'Không tìm thấy tài khoản khách hàng!' }
  }
  if (!profile.user.dang_hoat_dong) {
    return { success: false, message: 'Tài khoản của bạn đã bị khóa!' }
  }

  const finalName = String(recipientName || profile.resolved.hoTen || '').trim()
  const finalPhone = normalizePhone(recipientPhone || profile.resolved.soDienThoai)
  const finalAddress = String(shippingAddress || profile.resolved.diaChi || '').trim()

  const missing = []
  if (!finalName || finalName.length < 2) missing.push('họ tên người nhận')
  if (!isValidVietnamesePhone(finalPhone)) missing.push('số điện thoại hợp lệ')
  if (!isValidShippingAddress(finalAddress)) missing.push('địa chỉ giao hàng cụ thể')

  if (missing.length > 0) {
    return {
      success: false,
      needsInfo: true,
      missingFields: missing,
      message: `Khách hàng chưa có đủ thông tin: ${missing.join(', ')}. Hãy hỏi khách hàng cung cấp trước khi lên đơn!`,
    }
  }

  const normalizedPayment = paymentMethod === 'Chuyển khoản' ? 'Chuyển khoản' : 'COD'
  const initialStatus = normalizedPayment === 'Chuyển khoản' ? 'Chờ thanh toán' : 'Chờ xác nhận'

  // Chống trùng lặp đơn hàng trong cửa sổ 60 giây (Idempotency Window)
  const now = Date.now()
  pruneExpiredOrderFingerprints(now)
  const fingerprint = buildOrderFingerprint(userId, mergedMap)
  const existingRecent = recentChatbotOrders.get(fingerprint)
  if (existingRecent && existingRecent.expiresAt > now) {
    const waitSecs = Math.max(1, Math.ceil((existingRecent.expiresAt - now) / 1000))
    const codeLabel = existingRecent.ma_don_hang ? ` (${existingRecent.ma_don_hang})` : ''
    return {
      success: false,
      duplicateBlocked: true,
      message: `Đơn hàng giống hệt vừa được xử lý${codeLabel}. Vui lòng đợi ${waitSecs} giây nếu bạn thực sự muốn đặt thêm đơn tương tự.`,
    }
  }
  recentChatbotOrders.set(fingerprint, {
    expiresAt: now + ORDER_IDEMPOTENCY_WINDOW_MS,
    orderId: null,
    ma_don_hang: null,
  })

  let orderId = null
  let maDonHang = null
  const resolvedItems = []
  let itemsTotal = 0

  try {
    const txResult = await prisma.$transaction(async (tx) => {
      for (const [productId, quantity] of mergedMap.entries()) {
        const product = await tx.sanPham.findUnique({
          where: { id: Number(productId) },
          select: { id: true, ten_san_pham: true, gia_ban: true, so_luong_kho: true, trang_thai: true }
        })

        if (!product) {
          const err = new Error(`Sản phẩm ID ${productId} không tồn tại!`)
          err.clientMessage = err.message
          throw err
        }

        if (product.trang_thai === 'Ẩn' || product.trang_thai === 'Hết hàng') {
          const err = new Error(`Sản phẩm "${product.ten_san_pham}" hiện đang ngừng bán hoặc hết hàng.`)
          err.clientMessage = err.message
          throw err
        }

        const updatedStock = await tx.sanPham.updateMany({
          where: { id: Number(productId), so_luong_kho: { gte: quantity } },
          data: { so_luong_kho: { decrement: quantity } }
        })

        if (updatedStock.count === 0) {
          const err = new Error(`Sản phẩm "${product.ten_san_pham}" không đủ tồn kho (còn ${product.so_luong_kho}, khách đặt ${quantity}).`)
          err.clientMessage = err.message
          throw err
        }

        const unitPrice = Number(product.gia_ban)
        itemsTotal += unitPrice * quantity
        resolvedItems.push({
          id: product.id,
          ten_san_pham: product.ten_san_pham,
          quantity,
          gia_ban: unitPrice,
        })
      }

      const totalAmount = itemsTotal + Number(shippingFee || 0)
      const initialPaymentStatus = normalizedPayment === 'Chuyển khoản' ? 'Pending' : 'COD'

      let code = generateOrderCode()
      for (let attempt = 0; attempt < 3; attempt++) {
        const dup = await tx.donHang.findUnique({ where: { ma_don_hang: code }, select: { id: true } })
        if (!dup) break
        code = generateOrderCode()
      }

      const created = await tx.donHang.create({
        data: {
          ma_don_hang: code,
          id_nguoi_dung: Number(userId),
          tong_tien_hang: totalAmount,
          dia_chi_giao_hang: finalAddress,
          phuong_thuc_thanh_toan: normalizedPayment,
          trang_thai_don_hang: initialStatus,
          PaymentStatus: initialPaymentStatus,
          ngay_dat: new Date()
        }
      })

      for (const item of resolvedItems) {
        await tx.chiTietDonHang.create({
          data: {
            id_don_hang: created.id,
            id_san_pham: item.id,
            so_luong: item.quantity,
            gia_don_vi: item.gia_ban
          }
        })
      }

      return created
    })

    orderId = txResult.id
    maDonHang = txResult.ma_don_hang || `DH${String(orderId).padStart(3, '0')}`
    recentChatbotOrders.set(fingerprint, {
      expiresAt: Date.now() + ORDER_IDEMPOTENCY_WINDOW_MS,
      orderId,
      ma_don_hang: maDonHang,
    })

    // Lưu địa chỉ mới nếu khách chưa từng lưu trước đó
    try {
      await saveCustomerAddress(userId, {
        ho_ten: finalName,
        so_dien_thoai: finalPhone,
        dia_chi: finalAddress,
      })
    } catch (addrErr) {
      console.error('[Chatbot Order] Lưu địa chỉ lỗi:', addrErr.message)
    }

    const totalAmountFinal = itemsTotal + Number(shippingFee || 0)
    let emailResult = null
    if (normalizedPayment !== 'Chuyển khoản') {
      try {
        emailResult = await sendOrderConfirmationEmail({
          orderId,
          maDonHang,
          toEmail: userEmail || '',
          customerName: finalName,
          customerPhone: finalPhone,
          address: finalAddress,
          cartItems: resolvedItems,
          totalAmount: totalAmountFinal,
          paymentMethod: normalizedPayment,
        })
      } catch (emailErr) {
        console.error('[Chatbot Order] Email error:', emailErr.message)
      }
    }

    try {
      const tieuDe = normalizedPayment === 'Chuyển khoản'
        ? `Đơn hàng ${maDonHang} đang chờ thanh toán`
        : `Đặt hàng thành công (${maDonHang})`
      const ngayDuKienText = emailResult?.estimatedDeliveryDate
        ? ` Dự kiến giao hàng: ${emailResult.estimatedDeliveryDate}.`
        : ''
      const noiDung = normalizedPayment === 'Chuyển khoản'
        ? `Đơn hàng ${maDonHang} đặt qua trợ lý AI đã được tạo.${ngayDuKienText} Vui lòng hoàn tất thanh toán chuyển khoản.`
        : `Đơn hàng ${maDonHang} đặt qua trợ lý AI đã được tiếp nhận (${normalizedPayment}).${ngayDuKienText}`

      await query(
        `INSERT INTO ThongBao (id_nguoi_dung, tieu_de, noi_dung, loai, ngay_tao)
         VALUES (@userId, @tieuDe, @noiDung, 'DonHang', UTC_TIMESTAMP())`,
        { userId, tieuDe, noiDung }
      )
    } catch (notifErr) {
      console.error('[Chatbot Order] ThongBao error:', notifErr.message)
    }

    if (normalizedPayment !== 'Chuyển khoản') {
      try {
        const maThu = 'TN' + String(Date.now()).slice(-6) + orderId
        const moTaThu = `Đơn hàng ${maDonHang} (#${orderId}) - ${resolvedItems.map((i) => i.ten_san_pham).join(', ')}`
        await query(
          `INSERT INTO ThuChi (ma_giao_dich, loai, danh_muc, mo_ta, so_tien, ngay_giao_dich)
           VALUES (@ma, 'Thu', 'Bán hàng', @moTa, @soTien, UTC_DATE())`,
          { ma: maThu, moTa: moTaThu, soTien: totalAmountFinal }
        )
      } catch (thuChiErr) {
        console.error('[Chatbot Order] ThuChi error:', thuChiErr.message)
      }
    }

    let checkoutUrl = null
    let qrCode = null
    let qrImageUrl = null
    let transferInfo = null

    if (normalizedPayment === 'Chuyển khoản') {
      // Shop chỉ dùng 1 tài khoản MB Bank (PayOS) nên cố định tên ngân hàng
      const SHOP_BANK_NAME = process.env.SHOP_BANK_NAME || 'MB Bank'
      const transferMemo = `Aether ${maDonHang}`.slice(0, 25)

      if (payosClient) {
        try {
          const frontendOrigin = process.env.FRONTEND_URL || 'http://localhost:5173'
          const orderCode = Number(orderId.toString() + Date.now().toString().slice(-6))
          const paymentLinkResponse = await payosClient.paymentRequests.create({
            orderCode,
            amount: Math.round(totalAmountFinal),
            description: transferMemo,
            items: resolvedItems.map((item) => ({
              name: item.ten_san_pham,
              quantity: item.quantity,
              price: item.gia_ban,
            })),
            returnUrl: `${frontendOrigin}/my-orders`,
            cancelUrl: `${frontendOrigin}/checkout`,
            expiredAt: Math.floor(Date.now() / 1000) + 600,
          })

          checkoutUrl = paymentLinkResponse.checkoutUrl || null
          qrCode = paymentLinkResponse.qrCode || null
          if (qrCode) {
            qrImageUrl = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(qrCode)}`
          }
          transferInfo = {
            bankBin: paymentLinkResponse.bin || null,
            bankName: SHOP_BANK_NAME,
            accountNumber: paymentLinkResponse.accountNumber || '',
            accountName: paymentLinkResponse.accountName || '',
            amount: Math.round(totalAmountFinal),
            description: paymentLinkResponse.description || transferMemo,
            payosOrderCode: paymentLinkResponse.orderCode || orderCode,
            expiresInSeconds: 600,
          }

          await query(
            'UPDATE DonHang SET PayOSOrderCode = @code, PayOSCheckoutUrl = @url, PayOSQrCode = @qrCode WHERE id = @id',
            {
              code: paymentLinkResponse.orderCode,
              url: checkoutUrl || '',
              qrCode: qrCode || '',
              id: orderId,
            }
          )
        } catch (payosErr) {
          console.error('[Chatbot Order] PayOS error:', payosErr.message)
        }
      }

      // Fallback lấy tài khoản ngân hàng mặc định từ bảng TaiKhoanThuHuong nếu PayOS chưa trả được mã QR
      if (!qrImageUrl && !transferInfo) {
        try {
          let bank = await prisma.taiKhoanThuHuong.findFirst({
            where: { is_mac_dinh: true, trang_thai: true },
          })
          if (!bank) {
            bank = await prisma.taiKhoanThuHuong.findFirst({ where: { trang_thai: true } })
          }
          if (bank) {
            const bankSlug = String(bank.ten_ngan_hang || '')
              .split('-')[0]
              .replace(/\s+/g, '')
              .trim()
            if (bankSlug && bank.so_tai_khoan) {
              qrImageUrl = `https://img.vietqr.io/image/${encodeURIComponent(bankSlug)}-${encodeURIComponent(bank.so_tai_khoan)}-compact2.png?amount=${Math.round(totalAmountFinal)}&addInfo=${encodeURIComponent(transferMemo)}&accountName=${encodeURIComponent(bank.chu_tai_khoan || '')}`
            }
            transferInfo = {
              bankBin: null,
              bankName: bank.ten_ngan_hang,
              accountNumber: bank.so_tai_khoan,
              accountName: bank.chu_tai_khoan,
              amount: Math.round(totalAmountFinal),
              description: transferMemo,
              payosOrderCode: null,
              expiresInSeconds: 600,
            }
          }
        } catch (bankErr) {
          console.error('[Chatbot Order] Fallback bank-info error:', bankErr.message)
        }
      }
    }

    if (req) {
      logAudit(req, 'TAO_DON_HANG_CHATBOT', `DonHang#${orderId}`, {
        totalAmount: totalAmountFinal,
        paymentMethod: normalizedPayment,
        itemCount: resolvedItems.length,
      })
    }

    return {
      success: true,
      order: {
        orderId,
        ma_don_hang: maDonHang,
        status: initialStatus,
        paymentMethod: normalizedPayment,
        shippingFee: Number(shippingFee || 0),
        itemsTotal,
        totalAmount: totalAmountFinal,
        recipientName: finalName,
        recipientPhone: finalPhone,
        shippingAddress: finalAddress,
        items: resolvedItems,
        orderedProductIds: resolvedItems.map((i) => i.id),
        checkoutUrl,
        qrCode,
        qrImageUrl,
        transferInfo,
        estimatedDeliveryDate: emailResult?.estimatedDeliveryDate || null,
      },
    }
  } catch (err) {
    recentChatbotOrders.delete(fingerprint)
    if (err.clientMessage) {
      return { success: false, message: err.clientMessage }
    }
    console.error('[Chatbot Order] Transaction error:', err.message)
    return { success: false, message: 'Lỗi hệ thống khi tạo đơn hàng!' }
  }
}

module.exports = {
  DEFAULT_SHIPPING_FEE,
  normalizePhone,
  isValidVietnamesePhone,
  isValidShippingAddress,
  getCustomerOrderProfile,
  saveCustomerAddress,
  getCustomerRecentOrders,
  getCustomerOrderByCode,
  createOrderFromChatbot,
}
