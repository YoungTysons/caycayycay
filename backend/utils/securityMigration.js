const { query } = require('../db')

async function ensureColumn(tableName, columnName, columnDef) {
  const res = await query(
    `SELECT COUNT(*) AS cnt
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND LOWER(TABLE_NAME) = LOWER(@tableName)
       AND LOWER(COLUMN_NAME) = LOWER(@columnName)`,
    { tableName, columnName }
  )
  if (!res.recordset[0] || Number(res.recordset[0].cnt) === 0) {
    await query(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnDef}`)
    console.log(`✅ [Security Migration] Đã thêm cột ${tableName}.${columnName}`)
  }
}

/**
 * Đảm bảo bảng NguoiDung và LichSuMatKhau có đủ cột/bảng phục vụ:
 * - Đổi mật khẩu định kỳ 90 ngày (ngay_doi_mat_khau)
 * - Chống tái sử dụng mật khẩu cũ (LichSuMatKhau)
 * - Xác thực đa nhân tố MFA/2FA (two_factor_enabled, two_factor_method, two_factor_secret, email_otp_hash, email_otp_expires)
 */
async function ensureSecuritySchema() {
  try {
    await ensureColumn('NguoiDung', 'ngay_doi_mat_khau', 'DATETIME NULL DEFAULT CURRENT_TIMESTAMP')
    await ensureColumn('NguoiDung', 'two_factor_enabled', 'TINYINT(1) NOT NULL DEFAULT 0')
    await ensureColumn('NguoiDung', 'two_factor_method', "VARCHAR(20) NOT NULL DEFAULT 'totp'")
    await ensureColumn('NguoiDung', 'two_factor_secret', 'VARCHAR(128) NULL')
    await ensureColumn('NguoiDung', 'email_otp_hash', 'VARCHAR(128) NULL')
    await ensureColumn('NguoiDung', 'email_otp_expires', 'DATETIME NULL')
    await ensureColumn('NguoiDung', 'google_id', 'VARCHAR(128) NULL')
    await ensureColumn('DonHang', 'nhan_thong_bao_cham_soc', 'TINYINT(1) NOT NULL DEFAULT 0')
    await ensureColumn('DonHang', 'ma_don_hang', 'VARCHAR(32) NULL UNIQUE')

    // Backfill mã đơn hàng duy nhất (chữ + số) cho các đơn hàng cũ chưa có
    await query(`
      UPDATE DonHang
      SET ma_don_hang = CONCAT(
        'AE',
        DATE_FORMAT(COALESCE(ngay_dat, NOW()), '%y%m%d'),
        '-',
        UPPER(LPAD(CONV(id * 7919 + 104729, 10, 36), 6, '0'))
      )
      WHERE ma_don_hang IS NULL OR ma_don_hang = ''
    `)

    await query(`
      CREATE TABLE IF NOT EXISTS LichSuMatKhau (
        id INT AUTO_INCREMENT PRIMARY KEY,
        id_nguoi_dung INT NOT NULL,
        mat_khau_hash VARCHAR(255) NOT NULL,
        ngay_tao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_user_pw_history (id_nguoi_dung, ngay_tao)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `)

    await query(`
      CREATE TABLE IF NOT EXISTS NhatKyHeThong (
        id INT AUTO_INCREMENT PRIMARY KEY,
        id_nguoi_dung INT NULL,
        email VARCHAR(255) NULL,
        vai_tro VARCHAR(100) NULL,
        hanh_dong VARCHAR(120) NOT NULL,
        doi_tuong VARCHAR(120) NULL,
        chi_tiet TEXT NULL,
        ip_address VARCHAR(64) NULL,
        ngay_tao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_audit_time (ngay_tao),
        INDEX idx_audit_user (id_nguoi_dung)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `)

    await query(`
      CREATE TABLE IF NOT EXISTS EmailOtpCodes (
        id INT AUTO_INCREMENT PRIMARY KEY,
        email VARCHAR(255) NOT NULL,
        purpose VARCHAR(40) NOT NULL,
        otp_hash VARCHAR(128) NOT NULL,
        expires_at DATETIME NOT NULL,
        used TINYINT(1) NOT NULL DEFAULT 0,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_email_purpose (email, purpose, expires_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `)

    await query(`
      CREATE TABLE IF NOT EXISTS LichChamSocCay (
        id INT AUTO_INCREMENT PRIMARY KEY,
        id_don_hang INT NOT NULL,
        id_nguoi_dung INT NOT NULL,
        id_san_pham INT NOT NULL,
        ten_san_pham VARCHAR(255) NOT NULL,
        ma_sku VARCHAR(50) NULL,
        nhom_cay VARCHAR(50) NOT NULL DEFAULT 'Trong nhà',
        email_nhan VARCHAR(255) NOT NULL,
        dia_chi_giao_hang VARCHAR(500) NOT NULL,
        tan_suat_ngay INT NOT NULL DEFAULT 3,
        ngay_bat_dau DATE NOT NULL,
        ngay_nhac_tiep_theo DATE NOT NULL,
        lan_nhac_cuoi DATE NULL,
        trang_thai TINYINT(1) NOT NULL DEFAULT 1,
        ghi_chu_thoi_tiet VARCHAR(500) NULL,
        ngay_tao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        ngay_cap_nhat DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uq_care_order_product (id_don_hang, id_san_pham),
        INDEX idx_care_due (trang_thai, ngay_nhac_tiep_theo),
        INDEX idx_care_user (id_nguoi_dung)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `)

    await query(`
      CREATE TABLE IF NOT EXISTS CuocTroChuyenCSKH (
        id INT AUTO_INCREMENT PRIMARY KEY,
        conversation_key VARCHAR(100) NOT NULL UNIQUE,
        id_nguoi_dung INT NULL,
        ten_khach VARCHAR(255) NOT NULL DEFAULT 'Khách vãng lai',
        email_khach VARCHAR(255) NULL,
        tin_nhan_cuoi TEXT NULL,
        nguoi_gui_cuoi VARCHAR(20) NOT NULL DEFAULT 'customer',
        chua_doc_admin INT NOT NULL DEFAULT 0,
        chua_doc_khach INT NOT NULL DEFAULT 0,
        id_cskh INT NULL,
        ten_cskh VARCHAR(255) NULL,
        ngay_tao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        ngay_cap_nhat DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_cskh_updated (ngay_cap_nhat),
        INDEX idx_cskh_owner (id_cskh)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `)

    await ensureColumn('CuocTroChuyenCSKH', 'id_cskh', 'INT NULL')
    await ensureColumn('CuocTroChuyenCSKH', 'ten_cskh', 'VARCHAR(255) NULL')

    await query(`
      CREATE TABLE IF NOT EXISTS TinNhanCSKH (
        id INT AUTO_INCREMENT PRIMARY KEY,
        id_cuoc_tro_chuyen INT NOT NULL,
        nguoi_gui VARCHAR(20) NOT NULL,
        id_nguoi_gui INT NULL,
        ten_nguoi_gui VARCHAR(255) NULL,
        noi_dung TEXT NOT NULL,
        hinh_anh VARCHAR(500) NULL,
        da_doc TINYINT(1) NOT NULL DEFAULT 0,
        ngay_tao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_cskh_msg_conv (id_cuoc_tro_chuyen, id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `)

    await ensureColumn('TinNhanCSKH', 'hinh_anh', 'VARCHAR(500) NULL')

    // Khởi tạo ngay_doi_mat_khau cho các tài khoản cũ nếu đang NULL
    await query(`
      UPDATE NguoiDung
      SET ngay_doi_mat_khau = COALESCE(ngay_tao, NOW())
      WHERE ngay_doi_mat_khau IS NULL
    `)
  } catch (err) {
    console.error('⚠️ [Security Migration] Lỗi kiểm tra schema bảo mật:', err.message)
  }
}

module.exports = { ensureSecuritySchema }
