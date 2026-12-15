/**
 * Email Service (Gmail SMTP via Nodemailer)
 * Tự động gửi email xác nhận đơn hàng & ngày dự kiến giao hàng tới Gmail khách hàng
 */

const nodemailer = require('nodemailer');
const fs = require('fs');
const path = require('path');

function removeVietnameseTones(str = '') {
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function calculateEstimatedDelivery(address = '') {
  const envDays = parseInt(process.env.DELIVERY_DAYS, 10);
  let days = Number.isFinite(envDays) && envDays > 0 ? envDays : 3;

  if (!Number.isFinite(envDays)) {
    const addrLower = removeVietnameseTones(address).toLowerCase();
    if (addrLower.includes('ha noi') || addrLower.includes('hanoi')) {
      days = 2;
    } else if (addrLower.includes('ho chi minh') || addrLower.includes('hcm') || addrLower.includes('da nang')) {
      days = 3;
    } else {
      days = 4;
    }
  }

  const target = new Date();
  target.setDate(target.getDate() + days);
  const dd = String(target.getDate()).padStart(2, '0');
  const mm = String(target.getMonth() + 1).padStart(2, '0');
  const yyyy = target.getFullYear();

  return {
    days,
    formatted: `${dd}/${mm}/${yyyy}`,
    iso: target.toISOString(),
  };
}

function formatVND(amount) {
  return `${Number(amount || 0).toLocaleString('vi-VN')}đ`;
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function writeEmailLog(entry) {
  try {
    const logDir = path.resolve(__dirname, '../logs');
    if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
    const logFile = path.join(logDir, 'email.log');
    fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${JSON.stringify(entry)}\n`, 'utf8');
  } catch (err) {
    console.error('[Email Log Error]:', err.message);
  }
}

function buildOrderEmailHtml({
  orderId,
  maDonHang,
  customerName,
  customerPhone,
  address,
  cartItems = [],
  totalAmount,
  paymentMethod,
  estimatedDeliveryDate,
}) {
  const orderCodeDisplay = maDonHang || `#${orderId}`;
  const rowsHtml = cartItems
    .map(
      (item) => `
      <tr>
        <td style="padding:10px 12px; border-bottom:1px solid #e5e7eb; color:#1f2937;">
          ${escapeHtml(item.ten_san_pham || `Sản phẩm #${item.id}`)}
        </td>
        <td style="padding:10px 12px; border-bottom:1px solid #e5e7eb; text-align:center; color:#4b5563;">
          ${Number(item.quantity || 1)}
        </td>
        <td style="padding:10px 12px; border-bottom:1px solid #e5e7eb; text-align:right; color:#1f2937; font-weight:600;">
          ${formatVND(Number(item.gia_ban || 0) * Number(item.quantity || 1))}
        </td>
      </tr>`
    )
    .join('');

  return `
  <div style="font-family:'Segoe UI',Arial,sans-serif; background:#f5f7f2; padding:24px; color:#1f2937;">
    <div style="max-width:600px; margin:0 auto; background:#ffffff; border-radius:16px; overflow:hidden; border:1px solid #dde4de;">
      <div style="background:#1B4332; padding:24px 28px; color:#ffffff;">
        <h1 style="margin:0; font-size:22px; letter-spacing:0.3px;">Aether Plant Shop</h1>
        <p style="margin:6px 0 0; font-size:14px; color:#c1ecd4;">Xác nhận đơn hàng ${escapeHtml(orderCodeDisplay)} thành công</p>
      </div>

      <div style="padding:24px 28px;">
        <p style="margin:0 0 14px; font-size:15px;">Xin chào <strong>${escapeHtml(customerName || 'Quý khách')}</strong>,</p>
        <p style="margin:0 0 18px; font-size:14px; line-height:1.6; color:#4b5563;">
          Cảm ơn bạn đã đặt hàng tại <strong>Aether Plant Shop</strong>! Đơn hàng của bạn đã được tiếp nhận và đang được chuẩn bị cẩn thận.
        </p>

        <div style="background:#ebf3ec; border-left:4px solid #1B4332; border-radius:8px; padding:14px 16px; margin-bottom:20px;">
          <p style="margin:0 0 6px; font-size:14px; color:#0e3727;">
            <strong>Mã đơn hàng:</strong> <span style="font-family:monospace; font-size:15px; color:#1B4332; font-weight:700;">${escapeHtml(orderCodeDisplay)}</span>
          </p>
          <p style="margin:0 0 6px; font-size:14px; color:#0e3727;">
            <strong>Dự kiến giao hàng:</strong> <span style="font-size:15px; color:#1B4332;">${estimatedDeliveryDate}</span>
          </p>
          <p style="margin:0 0 4px; font-size:13px; color:#374151;"><strong>Phương thức thanh toán:</strong> ${escapeHtml(paymentMethod || 'COD')}</p>
          ${customerPhone ? `<p style="margin:0 0 4px; font-size:13px; color:#374151;"><strong>Số điện thoại:</strong> ${escapeHtml(customerPhone)}</p>` : ''}
          <p style="margin:0; font-size:13px; color:#374151;"><strong>Địa chỉ giao hàng:</strong> ${escapeHtml(address || '')}</p>
        </div>

        <table style="width:100%; border-collapse:collapse; font-size:14px; margin-bottom:16px;">
          <thead>
            <tr style="background:#f4f3f1; text-align:left;">
              <th style="padding:10px 12px; color:#1f2937;">Sản phẩm</th>
              <th style="padding:10px 12px; text-align:center; color:#1f2937;">SL</th>
              <th style="padding:10px 12px; text-align:right; color:#1f2937;">Thành tiền</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>

        <div style="text-align:right; padding-top:10px; border-top:2px solid #1B4332;">
          <span style="font-size:14px; color:#4b5563;">Tổng thanh toán: </span>
          <strong style="font-size:18px; color:#1B4332;">${formatVND(totalAmount)}</strong>
        </div>

        <p style="margin:22px 0 0; font-size:13px; color:#6b7280; line-height:1.5;">
          Nếu bạn cần thay đổi thông tin giao hàng, vui lòng phản hồi lại email này hoặc liên hệ trực tiếp với Aether Plant Shop.
        </p>
      </div>

      <div style="background:#f4f3f1; padding:14px 28px; text-align:center; font-size:12px; color:#6b7280;">
        © Aether Plant Shop — Mang thiên nhiên vào không gian sống của bạn
      </div>
    </div>
  </div>`;
}

async function sendOrderConfirmationEmail({
  orderId,
  maDonHang,
  toEmail,
  customerName,
  customerPhone,
  address,
  cartItems,
  totalAmount,
  paymentMethod,
}) {
  const delivery = calculateEstimatedDelivery(address);
  const gmailUser = (process.env.GMAIL_USER || '').trim();
  const gmailPass = (process.env.GMAIL_APP_PASSWORD || '').trim().replace(/\s+/g, '');

  if (!toEmail) {
    const res = {
      sent: false,
      email: '',
      estimatedDeliveryDate: delivery.formatted,
      error: 'Không có địa chỉ email người nhận',
    };
    writeEmailLog(res);
    return res;
  }

  const orderCodeDisplay = maDonHang || `#${orderId}`;
  const subject = `[Aether Plant Shop] Xác nhận đơn hàng ${orderCodeDisplay} - Dự kiến giao ${delivery.formatted}`;
  const html = buildOrderEmailHtml({
    orderId,
    maDonHang,
    customerName,
    customerPhone,
    address,
    cartItems,
    totalAmount,
    paymentMethod,
    estimatedDeliveryDate: delivery.formatted,
  });

  const webhookUrl = (process.env.EMAIL_WEBHOOK_URL || '').trim();
  if (webhookUrl) {
    try {
      const hookRes = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: toEmail, subject, html }),
      });
      const hookData = await hookRes.json().catch(() => ({}));
      if (!hookRes.ok || hookData.ok === false) {
        throw new Error(hookData.error || `Webhook HTTP ${hookRes.status}`);
      }
      const res = { sent: true, simulated: false, via: 'webhook', email: toEmail, estimatedDeliveryDate: delivery.formatted };
      writeEmailLog(res);
      return res;
    } catch (err) {
      console.error('❌ [Order Email Webhook Error]:', err.message);
      const res = { sent: false, via: 'webhook', email: toEmail, estimatedDeliveryDate: delivery.formatted, error: err.message };
      writeEmailLog(res);
      return res;
    }
  }

  if (!gmailUser || !gmailPass) {
    console.log(`\n📧 [EMAIL MOCK -> ${toEmail}] ${subject}\n   (Điền GMAIL_USER & GMAIL_APP_PASSWORD trong backend/.env để gửi Gmail thật)\n`);
    const res = {
      sent: true,
      simulated: true,
      email: toEmail,
      estimatedDeliveryDate: delivery.formatted,
      subject,
    };
    writeEmailLog(res);
    return res;
  }

  try {
    const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: gmailUser,
        pass: gmailPass,
      },
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 10000,
    });

    const info = await transporter.sendMail({
      from: `"Aether Plant Shop" <${gmailUser}>`,
      to: toEmail,
      subject,
      html,
    });

    console.log(`✅ Đã gửi Gmail xác nhận đơn #${orderId} tới ${toEmail} (MessageId: ${info.messageId})`);
    const res = {
      sent: true,
      simulated: false,
      email: toEmail,
      estimatedDeliveryDate: delivery.formatted,
      messageId: info.messageId,
    };
    writeEmailLog(res);
    return res;
  } catch (err) {
    console.error('❌ [Gmail Error]:', err.message);
    const res = {
      sent: false,
      email: toEmail,
      estimatedDeliveryDate: delivery.formatted,
      error: err.message,
    };
    writeEmailLog(res);
    return res;
  }
}

/**
 * Gửi mã OTP xác thực qua Email (2FA, Đăng ký tài khoản, Quên mật khẩu)
 */
async function sendSecurityOtpEmail(toEmail, otp, userName = 'bạn', purpose = '2fa') {
  const gmailUser = (process.env.GMAIL_USER || '').trim();
  const gmailPass = (process.env.GMAIL_APP_PASSWORD || '').trim().replace(/\s+/g, '');

  const purposeCopy = {
    register: {
      subject: `[Aether Plant Shop] Mã OTP xác thực đăng ký: ${otp}`,
      heading: 'Xác thực email đăng ký tài khoản',
      desc: 'Mã xác thực (OTP) để hoàn tất đăng ký tài khoản Aether Plant Shop của bạn là:',
    },
    forgot_password: {
      subject: `[Aether Plant Shop] Mã OTP đặt lại mật khẩu: ${otp}`,
      heading: 'Đặt lại mật khẩu tài khoản',
      desc: 'Bạn vừa yêu cầu đặt lại mật khẩu tại Aether Plant Shop. Mã OTP xác nhận của bạn là:',
    },
    '2fa': {
      subject: `[Aether Plant Shop] Mã xác thực 2FA: ${otp}`,
      heading: 'Xác thực đăng nhập 2FA',
      desc: 'Mã xác thực (OTP) của bạn để đăng nhập hệ thống quản trị Aether Plant Shop là:',
    },
  };
  const meta = purposeCopy[purpose] || purposeCopy['2fa'];
  const subject = meta.subject;
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; border: 1px solid #e5e7eb; border-radius: 12px;">
      <h2 style="color: #1b4332; margin-top: 0;">${meta.heading}</h2>
      <p>Xin chào <strong>${escapeHtml(userName)}</strong>,</p>
      <p>${meta.desc}</p>
      <div style="font-size: 28px; font-weight: bold; letter-spacing: 6px; color: #1b4332; background: #f0fdf4; padding: 14px 20px; text-align: center; border-radius: 8px; margin: 16px 0;">
        ${escapeHtml(otp)}
      </div>
      <p style="color: #6b7280; font-size: 13px;">Mã có hiệu lực trong 5 phút. Tuyệt đối không chia sẻ mã này cho bất kỳ ai.</p>
    </div>
  `;

  const webhookUrl = (process.env.EMAIL_WEBHOOK_URL || '').trim();
  if (!gmailUser || !gmailPass) {
    if (!webhookUrl) {
      console.log(`\n🔐 [EMAIL OTP MOCK (${purpose}) -> ${toEmail}] Mã OTP của bạn là: ${otp} (hết hạn sau 5 phút)\n`);
      const res = { sent: true, simulated: true, purpose, email: toEmail, subject, otp };
      writeEmailLog(res);
      return res;
    }
  }

  if (webhookUrl) {
    try {
      const hookRes = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: toEmail, subject, html }),
      });
      const hookData = await hookRes.json().catch(() => ({}));
      if (!hookRes.ok || hookData.ok === false) {
        throw new Error(hookData.error || `Webhook HTTP ${hookRes.status}`);
      }
      const res = { sent: true, simulated: false, via: 'webhook', purpose, email: toEmail };
      writeEmailLog(res);
      return res;
    } catch (err) {
      console.error('❌ [OTP Webhook Error]:', err.message);
      const res = { sent: false, via: 'webhook', purpose, email: toEmail, error: err.message };
      writeEmailLog(res);
      return res;
    }
  }

  try {
    const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: { user: gmailUser, pass: gmailPass },
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 10000,
    });
    const info = await transporter.sendMail({
      from: `"Aether Plant Shop" <${gmailUser}>`,
      to: toEmail,
      subject,
      html,
    });
    const res = { sent: true, simulated: false, purpose, email: toEmail, messageId: info.messageId };
    writeEmailLog(res);
    return res;
  } catch (err) {
    console.error('❌ [OTP Gmail Error]:', err.message);
    const res = { sent: false, purpose, email: toEmail, error: err.message };
    writeEmailLog(res);
    return res;
  }
}

async function dispatchEmail({ toEmail, subject, html, logMeta = {}, mockNote = '' }) {
  const gmailUser = (process.env.GMAIL_USER || '').trim();
  const gmailPass = (process.env.GMAIL_APP_PASSWORD || '').trim().replace(/\s+/g, '');
  const webhookUrl = (process.env.EMAIL_WEBHOOK_URL || '').trim();

  if (!toEmail) {
    const res = { sent: false, email: '', error: 'Không có địa chỉ email người nhận', ...logMeta };
    writeEmailLog(res);
    return res;
  }

  if (webhookUrl) {
    try {
      const hookRes = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: toEmail, subject, html }),
      });
      const hookData = await hookRes.json().catch(() => ({}));
      if (!hookRes.ok || hookData.ok === false) {
        throw new Error(hookData.error || `Webhook HTTP ${hookRes.status}`);
      }
      const res = { sent: true, simulated: false, via: 'webhook', email: toEmail, ...logMeta };
      writeEmailLog(res);
      return res;
    } catch (err) {
      console.error('❌ [Email Webhook Error]:', err.message);
      const res = { sent: false, via: 'webhook', email: toEmail, error: err.message, ...logMeta };
      writeEmailLog(res);
      return res;
    }
  }

  if (!gmailUser || !gmailPass) {
    console.log(`\n📧 [EMAIL MOCK -> ${toEmail}] ${subject}${mockNote ? `\n   ${mockNote}` : ''}\n`);
    const res = { sent: true, simulated: true, email: toEmail, subject, ...logMeta };
    writeEmailLog(res);
    return res;
  }

  try {
    const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: { user: gmailUser, pass: gmailPass },
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 10000,
    });

    const info = await transporter.sendMail({
      from: `"Aether Plant Shop" <${gmailUser}>`,
      to: toEmail,
      subject,
      html,
    });

    const res = { sent: true, simulated: false, email: toEmail, messageId: info.messageId, ...logMeta };
    writeEmailLog(res);
    return res;
  } catch (err) {
    console.error('❌ [Gmail Error]:', err.message);
    const res = { sent: false, email: toEmail, error: err.message, ...logMeta };
    writeEmailLog(res);
    return res;
  }
}

function buildCareCardsHtml(careItems = []) {
  return careItems
    .map(
      (item) => `
      <div style="background:#f9faf7; border:1px solid #dde4de; border-radius:12px; padding:16px; margin-bottom:14px;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
          <strong style="font-size:16px; color:#1B4332;">${escapeHtml(item.name)}</strong>
          <span style="font-size:12px; background:#ebf3ec; color:#1B4332; padding:3px 10px; border-radius:999px; font-weight:600;">
            ${escapeHtml(item.group)} · ${escapeHtml(item.frequencyLabel)}
          </span>
        </div>
        <p style="margin:6px 0; font-size:13px; color:#374151; line-height:1.5;">
          <strong>Lịch tưới:</strong> ${escapeHtml(item.wateringSummary)}
        </p>
        <p style="margin:6px 0; font-size:13px; color:#374151; line-height:1.5;">
          <strong>Ánh sáng &amp; Vị trí:</strong> ${escapeHtml(item.lightSummary)}
        </p>
        <p style="margin:6px 0; font-size:13px; color:#374151; line-height:1.5;">
          <strong>Chăm sóc định kỳ:</strong> ${escapeHtml(item.periodicCare)}
        </p>
        ${item.warnings ? `<p style="margin:6px 0 0; font-size:12px; color:#b45309; background:#fef3c7; padding:8px 10px; border-radius:8px;"><strong>Lưu ý:</strong> ${escapeHtml(item.warnings)}</p>` : ''}
      </div>`
    )
    .join('');
}

async function sendPlantCareGuideEmail({
  toEmail,
  customerName,
  orderId,
  address,
  careItems = [],
  startDateFormatted,
}) {
  if (!careItems.length) {
    return { sent: false, skipped: true, reason: 'Đơn hàng không có cây cần lên lịch chăm sóc' };
  }

  const cardsHtml = buildCareCardsHtml(careItems);

  const subject = `[Aether Plant Shop] Cẩm nang chăm sóc cây đơn #${orderId} & Lịch nhắc hằng ngày`;
  const html = `
  <div style="font-family:'Segoe UI',Arial,sans-serif; background:#f5f7f2; padding:24px; color:#1f2937;">
    <div style="max-width:620px; margin:0 auto; background:#ffffff; border-radius:16px; overflow:hidden; border:1px solid #dde4de;">
      <div style="background:#1B4332; padding:22px 26px; color:#ffffff;">
        <h1 style="margin:0; font-size:21px;">Cẩm Nang Chăm Sóc Cây Riêng Cho Bạn</h1>
        <p style="margin:6px 0 0; font-size:13px; color:#c1ecd4;">Đơn hàng #${orderId} · Trợ lý chăm sóc Aether AI</p>
      </div>
      <div style="padding:22px 26px;">
        <p style="margin:0 0 12px; font-size:15px;">Xin chào <strong>${escapeHtml(customerName || 'Quý khách')}</strong>,</p>
        <p style="margin:0 0 16px; font-size:14px; color:#4b5563; line-height:1.6;">
          Bạn đã đăng ký nhận lịch nhắc chăm sóc cây tự động! Từ ngày <strong>${escapeHtml(startDateFormatted || 'nhận hàng')}</strong>, trợ lý AI sẽ theo dõi thời tiết tại <strong>${escapeHtml(address || 'khu vực của bạn')}</strong> mỗi sáng (07:00) và gửi Gmail nhắc tưới đúng lịch.
        </p>

        <div style="background:#ebf3ec; border-left:4px solid #1B4332; border-radius:8px; padding:12px 14px; margin-bottom:18px; font-size:13px; color:#0e3727; line-height:1.55;">
          <strong>3 Nguyên tắc vàng:</strong><br/>
          • <strong>Chạm tay 2cm:</strong> Chỉ tưới khi 2–3cm đất mặt đã khô ráo.<br/>
          • <strong>Tưới đẫm – Thoát tốt:</strong> Đổ bỏ nước đọng ở đĩa lót sau khi tưới để tránh thối rễ.<br/>
          • <strong>Khung giờ đẹp:</strong> Sáng sớm (06:00–09:00) hoặc chiều mát (16:30–18:00).
        </div>

        ${cardsHtml}

        <p style="margin:14px 0 0; font-size:12px; color:#6b7280;">
          Bạn có thể bật/tắt lịch nhắc bất kỳ lúc nào trong mục <strong>Đơn hàng của tôi</strong> trên website.
        </p>
      </div>
    </div>
  </div>`;

  return dispatchEmail({
    toEmail,
    subject,
    html,
    logMeta: { type: 'care_guide', orderId },
  });
}

async function sendDailyPlantCareReminderEmail({
  toEmail,
  customerName,
  address,
  weather,
  reminders = [],
}) {
  if (!reminders.length) {
    return { sent: false, skipped: true };
  }

  const weatherBox = weather
    ? `
      <div style="background:#eff6ff; border:1px solid #bfdbfe; border-radius:10px; padding:14px 16px; margin-bottom:18px;">
        <div style="font-size:14px; font-weight:700; color:#1e40af; margin-bottom:4px;">
          Thời tiết hôm nay tại ${escapeHtml(weather.locationLabel || address)}
        </div>
        <div style="font-size:13px; color:#1e3a8a; line-height:1.5;">
          ${escapeHtml(weather.description)} · Nhiệt độ: <strong>${weather.tempMin}°C – ${weather.tempMax}°C</strong>
          · Độ ẩm: <strong>${weather.humidity}%</strong> · Lượng mưa dự kiến: <strong>${weather.precipitationSum} mm (${weather.rainProbability}%)</strong>
        </div>
      </div>`
    : `
      <div style="background:#f3f4f6; border-radius:10px; padding:12px 16px; margin-bottom:18px; font-size:13px; color:#374151;">
        Khu vực giao hàng: <strong>${escapeHtml(address)}</strong> (áp dụng lịch chuẩn theo cẩm nang AetherPlant)
      </div>`;

  const itemsHtml = reminders
    .map(
      (r) => `
      <div style="border:1px solid #dde4de; border-radius:12px; padding:14px 16px; margin-bottom:12px; background:${r.shouldSkipToday ? '#fffbeb' : '#f9faf7'};">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
          <strong style="font-size:15px; color:#1B4332;">${escapeHtml(r.tenSanPham)} (Đơn #${r.orderId})</strong>
          <span style="font-size:12px; padding:3px 10px; border-radius:999px; font-weight:600; background:${r.shouldSkipToday ? '#fef3c7' : '#dcfce7'}; color:${r.shouldSkipToday ? '#92400e' : '#166534'};">
            ${r.shouldSkipToday ? 'Hoãn tưới hôm nay' : 'Đến lịch tưới'}
          </span>
        </div>
        <p style="margin:6px 0; font-size:13px; color:#1f2937; line-height:1.55;">
          <strong>Lời khuyên hôm nay:</strong> ${escapeHtml(r.advice)}
        </p>
        <p style="margin:4px 0 0; font-size:12px; color:#6b7280;">
          Lịch nhắc tiếp theo dự kiến: <strong>${escapeHtml(r.nextDateFormatted)}</strong> · Nhắc kiểm tra đất 2cm trước khi tưới nhé!
        </p>
      </div>`
    )
    .join('');

  const subject = `[Aether Plant Shop] Nhắc lịch chăm sóc ${reminders.length} cây hôm nay`;
  const html = `
  <div style="font-family:'Segoe UI',Arial,sans-serif; background:#f5f7f2; padding:24px; color:#1f2937;">
    <div style="max-width:620px; margin:0 auto; background:#ffffff; border-radius:16px; overflow:hidden; border:1px solid #dde4de;">
      <div style="background:#1B4332; padding:20px 26px; color:#ffffff;">
        <h1 style="margin:0; font-size:20px;">Nhắc Lịch Chăm Sóc Cây Hôm Nay</h1>
        <p style="margin:6px 0 0; font-size:13px; color:#c1ecd4;">Trợ lý thời tiết &amp; chăm sóc cây Aether AI</p>
      </div>
      <div style="padding:22px 26px;">
        <p style="margin:0 0 14px; font-size:15px;">Chào <strong>${escapeHtml(customerName || 'bạn')}</strong>, chúc bạn một ngày xanh mát!</p>
        ${weatherBox}
        ${itemsHtml}
        <p style="margin:14px 0 0; font-size:12px; color:#6b7280;">
          Thời điểm tưới tốt nhất: 06:00–09:00 sáng hoặc 16:30–18:00 chiều. Quản lý lịch nhắc tại mục <strong>Đơn hàng của tôi</strong>.
        </p>
      </div>
    </div>
  </div>`;

  return dispatchEmail({
    toEmail,
    subject,
    html,
    logMeta: { type: 'care_daily_reminder', count: reminders.length },
  });
}

async function sendTransferThankYouAndCareEmail({
  orderId,
  maDonHang,
  toEmail,
  customerName,
  customerPhone,
  address,
  cartItems = [],
  totalAmount,
  careItems = [],
  hasDailySchedule = false,
  startDateFormatted = '',
}) {
  const orderCodeDisplay = maDonHang || `#${orderId}`;
  const delivery = calculateEstimatedDelivery(address);
  const rowsHtml = cartItems
    .map(
      (item) => `
      <tr>
        <td style="padding:10px 12px; border-bottom:1px solid #e5e7eb; color:#1f2937;">
          ${escapeHtml(item.ten_san_pham || `Sản phẩm #${item.id}`)}
        </td>
        <td style="padding:10px 12px; border-bottom:1px solid #e5e7eb; text-align:center; color:#4b5563;">
          ${Number(item.quantity || item.so_luong || 1)}
        </td>
        <td style="padding:10px 12px; border-bottom:1px solid #e5e7eb; text-align:right; color:#1f2937; font-weight:600;">
          ${formatVND(Number(item.gia_ban || item.gia_don_vi || 0) * Number(item.quantity || item.so_luong || 1))}
        </td>
      </tr>`
    )
    .join('');

  const careSectionHtml = careItems.length
    ? `
      <div style="margin-top:24px; padding-top:20px; border-top:1px solid #dde4de;">
        <h2 style="margin:0 0 10px; font-size:17px; color:#1B4332;">Hướng dẫn chăm sóc cây bạn đã mua</h2>
        <p style="margin:0 0 14px; font-size:13px; color:#4b5563; line-height:1.55;">
          ${hasDailySchedule
            ? `Bạn đã bật nhắc lịch chăm sóc tự động! Từ ngày <strong>${escapeHtml(startDateFormatted || delivery.formatted)}</strong>, trợ lý Aether AI sẽ theo dõi thời tiết tại khu vực của bạn mỗi sáng (07:00) và gửi Gmail nhắc tưới đúng lịch.`
            : 'Dưới đây là thông tin chăm sóc chuẩn từ cẩm nang AetherPlant giúp cây luôn khỏe mạnh khi về nhà mới (bạn có thể bật nhắc lịch tưới tự động theo thời tiết trong mục Đơn hàng của tôi):'}
        </p>
        <div style="background:#ebf3ec; border-left:4px solid #1B4332; border-radius:8px; padding:12px 14px; margin-bottom:16px; font-size:13px; color:#0e3727; line-height:1.55;">
          <strong>3 Nguyên tắc vàng:</strong><br/>
          • <strong>Chạm tay 2–3cm:</strong> Kiểm tra đất khô ráo mới tưới, còn ẩm thì lùi lại 1–2 ngày.<br/>
          • <strong>Tưới đẫm – Thoát tốt:</strong> Đổ bỏ nước đọng ở đĩa lót sau khi tưới để tránh thối rễ.<br/>
          • <strong>Thời điểm tưới tốt nhất:</strong> Sáng sớm (06:00–09:00) hoặc chiều mát (16:30–18:00).
        </div>
        ${buildCareCardsHtml(careItems)}
      </div>`
    : '';

  const subject = `[Aether Plant Shop] Cảm ơn bạn đã thanh toán đơn hàng ${orderCodeDisplay} & Hướng dẫn chăm sóc cây`;
  const html = `
  <div style="font-family:'Segoe UI',Arial,sans-serif; background:#f5f7f2; padding:24px; color:#1f2937;">
    <div style="max-width:620px; margin:0 auto; background:#ffffff; border-radius:16px; overflow:hidden; border:1px solid #dde4de;">
      <div style="background:#1B4332; padding:24px 28px; color:#ffffff;">
        <h1 style="margin:0; font-size:21px;">Aether Plant Shop</h1>
        <p style="margin:6px 0 0; font-size:14px; color:#c1ecd4;">Cảm ơn bạn! Thanh toán đơn hàng ${escapeHtml(orderCodeDisplay)} thành công</p>
      </div>

      <div style="padding:24px 28px;">
        <p style="margin:0 0 14px; font-size:15px;">Xin chào <strong>${escapeHtml(customerName || 'Quý khách')}</strong>,</p>
        <p style="margin:0 0 18px; font-size:14px; line-height:1.6; color:#374151;">
          <strong>Aether Plant Shop xin chân thành cảm ơn bạn</strong> đã chuyển khoản thanh toán thành công cho đơn hàng <strong>${escapeHtml(orderCodeDisplay)}</strong>! Chúng tôi đã xác nhận giao dịch và đang tuyển chọn, đóng gói cây cẩn thận nhất để gửi đến bạn.
        </p>

        <div style="background:#ebf3ec; border-left:4px solid #1B4332; border-radius:8px; padding:14px 16px; margin-bottom:20px;">
          <p style="margin:0 0 6px; font-size:14px; color:#0e3727;">
            <strong>Mã đơn hàng:</strong> <span style="font-family:monospace; font-size:15px; color:#1B4332; font-weight:700;">${escapeHtml(orderCodeDisplay)}</span>
          </p>
          <p style="margin:0 0 6px; font-size:14px; color:#0e3727;">
            <strong>Trạng thái thanh toán:</strong> <span style="color:#15803d; font-weight:700;">Đã thanh toán (Chuyển khoản)</span>
          </p>
          <p style="margin:0 0 6px; font-size:14px; color:#0e3727;">
            <strong>Dự kiến giao hàng:</strong> <span style="color:#1B4332;">${delivery.formatted}</span>
          </p>
          ${customerPhone ? `<p style="margin:0 0 4px; font-size:13px; color:#374151;"><strong>Số điện thoại:</strong> ${escapeHtml(customerPhone)}</p>` : ''}
          <p style="margin:0; font-size:13px; color:#374151;"><strong>Địa chỉ giao hàng:</strong> ${escapeHtml(address || '')}</p>
        </div>

        <table style="width:100%; border-collapse:collapse; font-size:14px; margin-bottom:16px;">
          <thead>
            <tr style="background:#f4f3f1; text-align:left;">
              <th style="padding:10px 12px; color:#1f2937;">Sản phẩm</th>
              <th style="padding:10px 12px; text-align:center; color:#1f2937;">SL</th>
              <th style="padding:10px 12px; text-align:right; color:#1f2937;">Thành tiền</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>

        <div style="text-align:right; padding-top:10px; border-top:2px solid #1B4332;">
          <span style="font-size:14px; color:#4b5563;">Tổng đã thanh toán: </span>
          <strong style="font-size:18px; color:#1B4332;">${formatVND(totalAmount)}</strong>
        </div>

        ${careSectionHtml}

        <p style="margin:22px 0 0; font-size:12px; color:#6b7280; line-height:1.5;">
          Nếu bạn cần hỗ trợ thêm về đơn hàng hoặc cách chăm sóc cây, hãy phản hồi email này hoặc nhắn cho trợ lý Aether AI trên website nhé.
        </p>
      </div>
    </div>
  </div>`;

  const result = await dispatchEmail({
    toEmail,
    subject,
    html,
    logMeta: { type: 'transfer_paid_thank_you_care', orderId, careCount: careItems.length },
  });
  return { ...result, estimatedDeliveryDate: delivery.formatted };
}

module.exports = {
  sendOrderConfirmationEmail,
  sendSecurityOtpEmail,
  sendPlantCareGuideEmail,
  sendDailyPlantCareReminderEmail,
  sendTransferThankYouAndCareEmail,
  calculateEstimatedDelivery,
};
