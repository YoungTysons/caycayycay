const express = require('express')
const router = express.Router()
const { getPool, query } = require('../db')
const { verifyToken, requireAdmin } = require('../middleware/authMiddleware')
const { sendOrderConfirmationEmail } = require('../utils/emailService')
const FRONTEND_URL = process.env.FRONTEND_URL || 'https://duancaycanh.vercel.app'
const { PayOS } = require("@payos/node");

// Khởi tạo PayOS an toàn (Bản 2.x dùng Object)
let payos = null;
try {
  if (process.env.PAYOS_CLIENT_ID && process.env.PAYOS_API_KEY && process.env.PAYOS_CHECKSUM_KEY) {
    payos = new PayOS({
      clientId: process.env.PAYOS_CLIENT_ID,
      apiKey: process.env.PAYOS_API_KEY,
      checksumKey: process.env.PAYOS_CHECKSUM_KEY
    });
    console.log("✅ PayOS v2 đã được khởi tạo.");
  } else {
    console.warn("⚠️ Cảnh báo: Thiếu cấu hình PayOS trong .env");
  }
} catch (err) {
  console.error("❌ Lỗi khởi tạo PayOS:", err.message);
}

// ─────────────────────────────────────────────────
// 1. [ADMIN] GET /api/don-hang - Lấy tất cả đơn hàng
// ─────────────────────────────────────────────────
router.get('/', verifyToken, requireAdmin, async (req, res) => {
  try {
    const result = await query(`
      SELECT 
        d.*, 
        n.ho_ten AS ten_khach, 
        n.email,
        n.so_dien_thoai,
        (
          SELECT GROUP_CONCAT(s.ten_san_pham SEPARATOR ', ')
          FROM ChiTietDonHang c
          INNER JOIN SanPham s ON c.id_san_pham = s.id
          WHERE c.id_don_hang = d.id
        ) AS ten_san_pham_list
      FROM DonHang d
      INNER JOIN NguoiDung n ON d.id_nguoi_dung = n.id
      ORDER BY d.ngay_dat DESC
    `)
    res.json(result.recordset)
  } catch (err) {
    res.status(500).json({ error: 'Lỗi lấy danh sách đơn hàng' })
  }
})

// ─────────────────────────────────────────────────
// 2. GET /api/don-hang/my-orders - Xem lịch sử đơn hàng của tôi
// ─────────────────────────────────────────────────
router.get('/my-orders', verifyToken, async (req, res) => {
  const userId = req.user.id
  try {
    const result = await query(`
      SELECT * FROM DonHang 
      WHERE id_nguoi_dung = @userId 
      ORDER BY ngay_dat DESC
    `, { userId })

    let orders = result.recordset;

    res.json(orders)
  } catch (err) {
    console.error('Fetch My Orders Error:', err)
    res.status(500).json({ message: 'Lỗi khi lấy danh sách đơn hàng' })
  }
})

// ─────────────────────────────────────────────────
// 2. [USER] POST /api/don-hang/checkout
// Xử lý thanh toán đơn hàng với Transaction
// ─────────────────────────────────────────────────
router.post('/checkout', verifyToken, async (req, res) => {
  const { cartItems, totalAmount, dia_chi, phuong_thuc_thanh_toan, so_dien_thoai, ho_ten } = req.body
  const userId = req.user.id

  if (!cartItems || cartItems.length === 0) {
    return res.status(400).json({ success: false, message: 'Giỏ hàng của bạn đang trống!' })
  }

  if (!dia_chi) {
    return res.status(400).json({ success: false, message: 'Vui lòng nhập địa chỉ giao hàng!' })
  }

  const pool = await getPool()
  const conn = await pool.getConnection()
  let transactionActive = false

  try {
    await conn.beginTransaction()
    transactionActive = true

    // Nếu là chuyển khoản thì để 'Chờ thanh toán', nếu là COD thì để 'Chờ xác nhận'
    const initialStatus = phuong_thuc_thanh_toan === 'Chuyển khoản' ? 'Chờ thanh toán' : 'Chờ xác nhận'

    const orderResult = await query(`
      INSERT INTO DonHang (id_nguoi_dung, tong_tien_hang, dia_chi_giao_hang, phuong_thuc_thanh_toan, trang_thai_don_hang, ngay_dat)
      VALUES (@userId, @totalAmount, @address, @paymentMethod, @status, UTC_TIMESTAMP())
    `, {
      userId,
      totalAmount: Number(totalAmount),
      address: dia_chi,
      paymentMethod: phuong_thuc_thanh_toan || 'COD',
      status: initialStatus,
    }, conn)

    const orderId = orderResult.insertId

    for (const item of cartItems) {
      // ── Kiểm tra & trừ tồn kho (dùng FOR UPDATE trong InnoDB transaction để tránh race condition) ──
      const stockResult = await query(`
        SELECT ten_san_pham, so_luong_kho
        FROM SanPham
        WHERE id = @productId
        FOR UPDATE
      `, { productId: item.id }, conn)

      if (stockResult.recordset.length === 0) {
        await conn.rollback()
        transactionActive = false
        conn.release()
        return res.status(400).json({ success: false, message: `Sản phẩm ID ${item.id} không tồn tại!` })
      }

      const { ten_san_pham, so_luong_kho } = stockResult.recordset[0]
      if (so_luong_kho < item.quantity) {
        await conn.rollback()
        transactionActive = false
        conn.release()
        return res.status(400).json({
          success: false,
          message: `Sản phẩm "${ten_san_pham}" không đủ hàng! Tồn kho: ${so_luong_kho}, bạn đặt: ${item.quantity}.`
        })
      }

      // Trừ tồn kho
      await query(`
        UPDATE SanPham SET so_luong_kho = so_luong_kho - @quantity WHERE id = @productId
      `, { productId: item.id, quantity: item.quantity }, conn)

      // Insert chi tiết đơn hàng
      await query(`
        INSERT INTO ChiTietDonHang (id_don_hang, id_san_pham, so_luong, gia_don_vi)
        VALUES (@orderId, @productId, @quantity, @price)
      `, {
        orderId,
        productId: item.id,
        quantity: item.quantity,
        price: Number(item.gia_ban),
      }, conn)
    }

    await conn.commit()
    transactionActive = false
    conn.release()

    // --- GỬI GMAIL XÁC NHẬN ĐƠN HÀNG & NGÀY DỰ KIẾN GIAO HÀNG ---
    let emailResult = null
    try {
      let customerPhone = (so_dien_thoai || '').trim()
      let customerName = (ho_ten || '').trim()
      let customerEmail = (req.user?.email || '').trim()

      const userRes = await query(
        'SELECT email, ho_ten, so_dien_thoai FROM NguoiDung WHERE id = @userId',
        { userId }
      )
      if (userRes.recordset.length > 0) {
        customerEmail = customerEmail || userRes.recordset[0].email || ''
        customerPhone = customerPhone || userRes.recordset[0].so_dien_thoai || ''
        customerName = customerName || userRes.recordset[0].ho_ten || ''
      }

      emailResult = await sendOrderConfirmationEmail({
        orderId,
        toEmail: customerEmail,
        customerName,
        customerPhone,
        address: dia_chi,
        cartItems,
        totalAmount,
        paymentMethod: phuong_thuc_thanh_toan || 'COD',
      })
    } catch (emailErr) {
      console.error('Lỗi gửi Gmail xác nhận đơn hàng:', emailErr.message)
    }

    // --- THÊM THÔNG BÁO TỚI NGƯỜI DÙNG ---
    try {
      const laCK = phuong_thuc_thanh_toan === 'Chuyển khoản'
      const tieuDe = laCK ? `Đơn hàng #${orderId} đang chờ thanh toán` : `Đặt hàng thành công`
      const ngayDuKienText = emailResult?.estimatedDeliveryDate
        ? ` Dự kiến giao hàng: ${emailResult.estimatedDeliveryDate}.`
        : ''
      const noiDungCheckout = laCK
        ? `Đơn hàng #${orderId} đã được tạo.${ngayDuKienText} Vui lòng hoàn tất thanh toán chuyển khoản để chúng tôi xử lý.`
        : `Đơn hàng #${orderId} của bạn đã được đặt thành công. Phương thức: ${phuong_thuc_thanh_toan || 'COD'}.${ngayDuKienText}`
      await query(`
        INSERT INTO ThongBao (id_nguoi_dung, tieu_de, noi_dung, loai, ngay_tao)
        VALUES (@userId, @tieuDe, @noiDung, 'DonHang', UTC_TIMESTAMP())
      `, { userId, tieuDe, noiDung: noiDungCheckout })
    } catch (notifErr) {
      console.error('Lỗi tạo thông báo checkout:', notifErr)
    }

    // --- GHI THU VÀO TU CHI (chỉ khi COD - thanh toán ngay) ---
    if (phuong_thuc_thanh_toan !== 'Chuyển khoản') {
      try {
        const maThu = 'TN' + String(Date.now()).slice(-6) + orderId
        const moTaThu = `Đơn hàng #${orderId} - ${cartItems.map(i => i.ten_san_pham).join(', ')}`
        await query(`
          INSERT INTO ThuChi (ma_giao_dich, loai, danh_muc, mo_ta, so_tien, ngay_giao_dich)
          VALUES (@ma, 'Thu', 'Bán hàng', @moTa, @soTien, UTC_DATE())
        `, { ma: maThu, moTa: moTaThu, soTien: totalAmount })
      } catch (thuChiErr) {
        console.error('Lỗi ghi thu chi COD:', thuChiErr)
      }
    }

    // 5. Nếu là chuyển khoản -> Tạo link PayOS
    if (phuong_thuc_thanh_toan === 'Chuyển khoản') {
      if (!payos) {
        return res.status(201).json({
          success: true,
          message: 'Đơn hàng đã tạo nhưng PayOS chưa cấu hình. Vui lòng thanh toán thủ công.',
          orderId
        });
      }

      try {
        const orderCode = Number(orderId.toString() + Date.now().toString().slice(-6));
        
        const body = {
          orderCode: orderCode,
          amount: Number(totalAmount),
          description: `AetherOrder ${orderId}`,
          items: cartItems.map(item => ({
            name: item.ten_san_pham,
            quantity: item.quantity,
            price: Number(item.gia_ban)
          })),
          returnUrl: `${FRONTEND_URL}/my-orders`,
          cancelUrl: `${FRONTEND_URL}/checkout`,
          expiredAt: Math.floor(Date.now() / 1000) + 600
        };

        const paymentLinkResponse = await payos.paymentRequests.create(body);

        // Lưu cả mã, link và QR code vào DB
        await query("UPDATE DonHang SET PayOSOrderCode = @code, PayOSCheckoutUrl = @url, PayOSQrCode = @qrCode WHERE id = @id", { 
          code: paymentLinkResponse.orderCode, 
          url: paymentLinkResponse.checkoutUrl,
          qrCode: paymentLinkResponse.qrCode || '',
          id: orderId 
        });

        return res.status(201).json({
          success: true,
          message: 'Đang chuyển hướng thanh toán...',
          orderId: orderId,
          checkoutUrl: paymentLinkResponse.checkoutUrl,
          emailNotification: emailResult
        });
      } catch (payosError) {
        console.error('❌ Lỗi PayOS Checkout:', payosError);
        return res.status(201).json({
          success: true,
          message: 'Lỗi PayOS: ' + payosError.message,
          orderId
        });
      }
    }

    // Nếu là COD
    res.status(201).json({
      success: true,
      message: 'Đặt hàng thành công!',
      orderId,
      emailNotification: emailResult
    })

  } catch (err) {
    if (transactionActive) {
      try { await conn.rollback() } catch {}
    }
    try { conn.release() } catch {}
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
  const id = req.params.id
  console.log(`[Admin] Cập nhật trạng thái đơn hàng ${id} thành: ${status}`)

  try {
    const result = await query(`
      UPDATE DonHang SET trang_thai_don_hang = @status WHERE id = @id
    `, { status, id })

    if (result.rowsAffected[0] === 0) {
      return res.status(404).json({ error: 'Không tìm thấy đơn hàng' })
    }

    // --- THÊM THÔNG BÁO CẬP NHẬT TRẠNG THÁI ---
    try {
      const orderInfo = await query("SELECT id_nguoi_dung FROM DonHang WHERE id = @id", { id })
      if (orderInfo.recordset.length > 0) {
        const userId = orderInfo.recordset[0].id_nguoi_dung
        const tieuDeStatus = `Cập nhật đơn hàng #${id}`
        const noiDungStatus = `Đơn hàng #${id} của bạn đã được cập nhật sang trạng thái: "${status}".`
        await query(`
          INSERT INTO ThongBao (id_nguoi_dung, tieu_de, noi_dung, loai, ngay_tao)
          VALUES (@userId, @tieuDe, @noiDung, 'DonHang', UTC_TIMESTAMP())
        `, { userId, tieuDe: tieuDeStatus, noiDung: noiDungStatus })
      }
    } catch (notifErr) {
      console.error('Lỗi tạo thông báo cập nhật status:', notifErr)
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
    const result = await query(`
      SELECT * FROM Vouchers 
      WHERE (ngay_bat_dau IS NULL OR ngay_bat_dau <= NOW())
      AND (ngay_ket_thuc IS NULL OR ngay_ket_thuc >= NOW())
      AND trang_thai = 1
      AND so_luong > 0
      ORDER BY gia_tri DESC
    `)
    res.json(result.recordset)
  } catch (err) {
    res.status(500).json({ error: 'Lỗi lấy danh sách voucher' })
  }
})

// [NEW] GET /api/don-hang/checkout-data - Chuẩn bị dữ liệu thanh toán (chỉ lấy user đang đăng nhập)
router.get('/checkout-data', verifyToken, async (req, res) => {
  const userId = req.user.id;
  try {
    const userRes = await query(
      `SELECT ho_ten, so_dien_thoai, dia_chi, so_cccd, ngay_sinh, gioi_tinh, que_quan
       FROM NguoiDung WHERE id = @userId`,
      { userId }
    )
    const voucherRes = await query(`
      SELECT * FROM Vouchers 
      WHERE (ngay_ket_thuc IS NULL OR ngay_ket_thuc > NOW())
    `).catch(() => ({ recordset: [] }))

    res.json({
      user: userRes.recordset[0],
      vouchers: voucherRes.recordset,
      shippingFee: 15000,
      deliveryDate: "3-5 ngày làm việc"
    })
  } catch (err) {
    console.error('Lỗi checkout-data:', err.message)
    res.status(500).json({ error: 'Lỗi lấy dữ liệu checkout', detail: err.message })
  }
})

// Kiểm tra mã giảm giá
router.get('/check-voucher', async (req, res) => {
    const { code, totalAmount } = req.query;
    const cleanCode = String(code || '').trim().toUpperCase();
    try {
        const result = await query(`
            SELECT * FROM Vouchers 
            WHERE UPPER(ma_voucher) = @code 
            AND (ngay_bat_dau IS NULL OR ngay_bat_dau <= NOW())
            AND (ngay_ket_thuc IS NULL OR ngay_ket_thuc >= NOW())
            AND trang_thai = 1
        `, { code: cleanCode });

        if (result.recordset.length === 0) {
            return res.status(404).json({ message: 'Mã giảm giá không tồn tại hoặc đã hết hạn!' });
        }

        const voucher = result.recordset[0];

        if (totalAmount < voucher.gia_tri_don_hang_toi_thieu) {
            return res.status(400).json({ 
                message: `Đơn hàng tối thiểu ${new Intl.NumberFormat('vi-VN').format(voucher.gia_tri_don_hang_toi_thieu)}đ mới được áp dụng mã này!` 
            });
        }

        if (voucher.so_luong <= 0) {
            return res.status(400).json({ message: 'Mã giảm giá này đã hết lượt sử dụng!' });
        }

        res.json(voucher);
    } catch (err) {
        res.status(500).json({ error: 'Lỗi server: ' + err.message });
    }
});

// [NEW] GET /api/don-hang/bank-info - Lấy thông tin tài khoản ngân hàng Mặc định của Admin
router.get('/bank-info', async (req, res) => {
  try {
    const result = await query('SELECT * FROM TaiKhoanThuHuong WHERE is_mac_dinh = 1 AND trang_thai = 1 LIMIT 1');
    if (result.recordset.length === 0) {
      // Nếu không có cái nào mặc định, lấy đại cái nào đang bật
      const fallback = await query('SELECT * FROM TaiKhoanThuHuong WHERE trang_thai = 1 LIMIT 1');
      if (fallback.recordset.length === 0) {
        return res.status(404).json({ error: 'Chưa cấu hình tài khoản thụ hưởng' });
      }
      return res.json(fallback.recordset[0]);
    }
    res.json(result.recordset[0]);
  } catch (err) {
    res.status(500).json({ error: 'Lỗi lấy thông tin ngân hàng' });
  }
});

// [NEW] GET /api/don-hang/status/:id - Kiểm tra trạng thái đơn hàng (chỉ chủ đơn hoặc Admin)
router.get('/status/:id', verifyToken, async (req, res) => {
  const { id } = req.params;
  const isAdmin = ['Admin', 'Admin Tổng'].includes(req.user.vai_tro);
  try {
    // 1. Kiểm tra trong DB trước
    let result = await query("SELECT id_nguoi_dung, trang_thai_don_hang as trang_thai, PaymentStatus as status, PayOSOrderCode FROM DonHang WHERE id = @id", { id });
    
    if (!result.recordset || result.recordset.length === 0) {
      return res.status(404).json({ error: 'Không tìm thấy đơn hàng' });
    }

    let order = result.recordset[0];
    if (!isAdmin && Number(order.id_nguoi_dung) !== Number(req.user.id)) {
      return res.status(403).json({ error: 'Bạn không có quyền xem đơn hàng này!' });
    }
    console.log(`📊 Đang kiểm tra đơn #${id}: Trạng thái DB = ${order.trang_thai}, Code = ${order.PayOSOrderCode}`);

    // 2. Nếu trong DB vẫn là "Chờ thanh toán", hãy hỏi trực tiếp PayOS cho chắc
    if (order.trang_thai === 'Chờ thanh toán' && payos && order.PayOSOrderCode) {
      try {
        console.log(`🔍 Đang hỏi PayOS cho đơn #${id} với mã code: ${order.PayOSOrderCode}`);
        const paymentInfo = await payos.paymentRequests.get(order.PayOSOrderCode);
        console.log(`📡 Phản hồi từ PayOS cho đơn #${id}:`, paymentInfo.status);
        
        if (paymentInfo.status === 'PAID' || paymentInfo.status === 'paid') {
          console.log(`💰 Xác nhận thanh toán THÀNH CÔNG cho đơn #${id}. Đang cập nhật DB...`);
          await query(
            `UPDATE DonHang SET 
              trang_thai_don_hang = 'Chờ xác nhận', 
              PaymentStatus = 'Paid', 
              PaymentDate = UTC_TIMESTAMP() 
             WHERE id = @id`, 
            { id }
          );
          order.trang_thai = 'Chờ xác nhận';
          order.status = 'Paid';
          // Gửi thông báo thanh toán thành công
          try {
            const orderInfo = await query('SELECT id_nguoi_dung, tong_tien_hang FROM DonHang WHERE id = @id', { id })
            if (orderInfo.recordset.length > 0) {
              const uid = orderInfo.recordset[0].id_nguoi_dung
              const tongTien = orderInfo.recordset[0].tong_tien_hang
              await query(`
                INSERT INTO ThongBao (id_nguoi_dung, tieu_de, noi_dung, loai, ngay_tao)
                VALUES (@uid, 'Đặt hàng thành công', @msg, 'DonHang', UTC_TIMESTAMP())
              `, { uid, msg: `Thanh toán đơn hàng #${id} đã được xác nhận. Chúng tôi sẽ xử lý và giao hàng sớm nhất!` })
              // Ghi thu vào ThuChi khi CK xác nhận qua polling
              const maThu = 'TN' + String(Date.now()).slice(-6) + id
              await query(`
                INSERT INTO ThuChi (ma_giao_dich, loai, danh_muc, mo_ta, so_tien, ngay_giao_dich)
                VALUES (@ma, 'Thu', 'Bán hàng', @moTa, @soTien, UTC_DATE())
              `, { ma: maThu, moTa: `Đơn hàng #${id} (Chuyển khoản)`, soTien: tongTien })
            }
          } catch (nErr) { console.error('Lỗi thông báo thanh toán:', nErr) }
        }
      } catch (payosErr) {
        console.error(`❌ Lỗi khi hỏi PayOS cho đơn #${id}:`, payosErr.message);
      }
    }

    res.json(order);
  } catch (err) {
    console.error("Lỗi kiểm tra trạng thái:", err);
    res.status(500).json({ error: 'Lỗi kiểm tra trạng thái đơn hàng' });
  }
});

// [NEW] POST /api/don-hang/create-payment-link - Tạo link thanh toán PayOS
router.post('/create-payment-link', verifyToken, async (req, res) => {
  const { orderId } = req.body;
  const isAdmin = ['Admin', 'Admin Tổng'].includes(req.user.vai_tro);

  try {
    // 1. Lấy thông tin đơn hàng từ DB
    const result = await query("SELECT * FROM DonHang WHERE id = @id", { id: orderId });
    if (!result.recordset || result.recordset.length === 0) {
      return res.status(404).json({ message: "Không tìm thấy đơn hàng" });
    }

    const order = result.recordset[0];
    if (!isAdmin && Number(order.id_nguoi_dung) !== Number(req.user.id)) {
      return res.status(403).json({ message: "Bạn không có quyền thao tác đơn hàng này!" });
    }
    const totalAmount = order.tong_tien_hang || order.tong_tien;

    // NẾU ĐÃ CÓ LINK TRONG DB THÌ LẤY LẠI TỪ PAYOS
    if (order.PayOSOrderCode) {
      console.log(`♻️ Dùng lại link cũ cho đơn #${orderId}`);
      try {
        const paymentInfo = await payos.paymentRequests.get(order.PayOSOrderCode);
        // Gắn thêm qrCode từ DB vì paymentRequests.get không trả về qrCode
        paymentInfo.qrCode = order.PayOSQrCode || '';
        return res.json(paymentInfo);
      } catch (e) {
        console.error("Lỗi lấy lại link PayOS:", e);
        // Nếu lỗi (ví dụ hết hạn), tạo mới bỏ qua
      }
    }

    // Nếu chưa có, tạo mới
    const orderCode = Number(orderId.toString() + Date.now().toString().slice(-6));
    const body = {
      orderCode: Number(orderCode), 
      amount: Math.round(totalAmount),
      description: `Thanh toan don hang #${orderId}`,
      items: [], 
      returnUrl: `${FRONTEND_URL}/my-orders`,
      cancelUrl: `${FRONTEND_URL}/checkout`,
      expiredAt: Math.floor(Date.now() / 1000) + 600
    };

    // 5. Gọi PayOS tạo link
    const paymentLinkResponse = await payos.paymentRequests.create(body);

    // Cập nhật vào DB
    await query("UPDATE DonHang SET PayOSOrderCode = @code, PayOSCheckoutUrl = @url, PayOSQrCode = @qrCode WHERE id = @id", { 
      code: paymentLinkResponse.orderCode, 
      url: paymentLinkResponse.checkoutUrl,
      qrCode: paymentLinkResponse.qrCode || '',
      id: orderId 
    });

    return res.json(paymentLinkResponse);
  } catch (err) {
    console.error("Lỗi tạo link PayOS:", err);
    res.status(500).json({ error: "Không thể tạo link thanh toán" });
  }
});

// [NEW] POST /api/don-hang/payment-webhook - Nhận thông báo từ PayOS
router.post('/payment-webhook', async (req, res) => {
  try {
    const webhookData = payos.webhooks.verify(req.body);

    if (webhookData.description === 'success' || req.body.code === '00') {
      const payosOrderCode = webhookData.orderCode;

      await query(
        `UPDATE DonHang SET 
          trang_thai_don_hang = 'Chờ xác nhận', 
          PaymentStatus = 'Paid', 
          PaymentDate = UTC_TIMESTAMP() 
         WHERE PayOSOrderCode = @payosOrderCode`, 
        { payosOrderCode }
      );
      
      console.log(`✅ Đã nhận thanh toán PayOS cho mã code #${payosOrderCode}`);

      // Gửi thông báo thanh toán thành công qua webhook
      try {
        const orderInfo = await query('SELECT id, id_nguoi_dung, tong_tien_hang FROM DonHang WHERE PayOSOrderCode = @payosOrderCode', { payosOrderCode })
        if (orderInfo.recordset.length > 0) {
          const { id: oid, id_nguoi_dung: uid, tong_tien_hang: tongTien } = orderInfo.recordset[0]
          await query(`
            INSERT INTO ThongBao (id_nguoi_dung, tieu_de, noi_dung, loai, ngay_tao)
            VALUES (@uid, 'Đặt hàng thành công', @msg, 'DonHang', UTC_TIMESTAMP())
          `, { uid, msg: `Thanh toán đơn hàng #${oid} đã được xác nhận. Chúng tôi sẽ xử lý và giao hàng sớm nhất!` })
          // Ghi thu vào ThuChi khi webhook xác nhận
          const maThu = 'TN' + String(Date.now()).slice(-6) + oid
          await query(`
            INSERT INTO ThuChi (ma_giao_dich, loai, danh_muc, mo_ta, so_tien, ngay_giao_dich)
            VALUES (@ma, 'Thu', 'Bán hàng', @moTa, @soTien, UTC_DATE())
          `, { ma: maThu, moTa: `Đơn hàng #${oid} (Chuyển khoản)`, soTien: tongTien })
        }
      } catch (nErr) { console.error('Lỗi thông báo webhook:', nErr) }
    }

    res.json({ success: true });
  } catch (err) {
    console.error("Lỗi Webhook PayOS:", err);
    res.status(500).json({ error: "Webhook verification failed" });
  }
});

router.post('/payment-failed/:id', verifyToken, async (req, res) => {
  const { id } = req.params;
  const isAdmin = ['Admin', 'Admin Tổng'].includes(req.user.vai_tro);
  try {
    if (isAdmin) {
      await query("UPDATE DonHang SET trang_thai_don_hang = 'Thanh toán thất bại', PaymentStatus = 'Failed' WHERE id = @id", { id });
    } else {
      const r = await query(
        "UPDATE DonHang SET trang_thai_don_hang = 'Thanh toán thất bại', PaymentStatus = 'Failed' WHERE id = @id AND id_nguoi_dung = @userId",
        { id, userId: req.user.id }
      );
      if (r.rowsAffected[0] === 0) {
        return res.status(403).json({ error: 'Không có quyền cập nhật đơn hàng này' });
      }
    }
    res.json({ message: 'Đã cập nhật trạng thái thanh toán thất bại' });
  } catch (err) {
    res.status(500).json({ error: 'Lỗi cập nhật trạng thái thất bại' });
  }
});

module.exports = router;
