const { prisma } = require('../db')

function getClientIp(req) {
  const fwd = req.headers && req.headers['x-forwarded-for']
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim()
  }
  return req.ip || req.socket?.remoteAddress || 'unknown'
}

async function logAudit(req, hanhDong, doiTuong = null, chiTiet = null, userOverride = null) {
  try {
    const user = userOverride || req.user || {}
    const detailStr =
      chiTiet == null
        ? null
        : typeof chiTiet === 'string'
          ? chiTiet.slice(0, 1000)
          : JSON.stringify(chiTiet).slice(0, 1000)

    await prisma.nhatKyHeThong.create({
      data: {
        id_nguoi_dung: user.id || null,
        email: user.email || null,
        vai_tro: user.vai_tro || null,
        hanh_dong: String(hanhDong).slice(0, 120),
        doi_tuong: doiTuong ? String(doiTuong).slice(0, 120) : null,
        chi_tiet: detailStr,
        ip_address: getClientIp(req),
      },
    })
  } catch (err) {
    console.error('[AuditLog Error]:', err.message)
  }
}

module.exports = { logAudit, getClientIp }
