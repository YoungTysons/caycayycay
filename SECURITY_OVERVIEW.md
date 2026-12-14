# Tổng Hợp Các Phương Pháp Bảo Mật — Dự Án Aether Plant Shop

Tài liệu này tổng hợp toàn bộ các lớp bảo mật đang được triển khai trong hệ thống **Aether Plant Shop**, kèm vị trí mã nguồn/cấu hình và tác dụng cụ thể của từng phương pháp.

---

## 1. Mã Hóa Truyền Tải & Bảo Mật HTTP Headers

| Phương pháp | Vị trí triển khai | Tác dụng |
| :--- | :--- | :--- |
| **HTTPS & HSTS (`Strict-Transport-Security`)** | `frontend/vercel.json`, `backend/server.js` (`helmet`) | Ép trình duyệt luôn kết nối qua HTTPS (`max-age=31536000; includeSubDomains; preload`), chống nghe lén và tấn công hạ cấp giao thức (SSL Stripping / MITM). |
| **Chống Clickjacking (`X-Frame-Options`)** | `frontend/vercel.json`, `backend/server.js` (`helmet`) | Đặt `SAMEORIGIN` để ngăn trang web lạ nhúng website vào `<iframe>` nhằm lừa người dùng click nhầm. |
| **Chống MIME Sniffing (`X-Content-Type-Options`)** | `frontend/vercel.json`, `backend/server.js` (`helmet`) | Đặt `nosniff` buộc trình duyệt tuân thủ đúng `Content-Type`, ngăn thực thi nhầm file giả mạo. |
| **Ẩn thông tin máy chủ (`X-Powered-By`)** | `backend/server.js` (`helmet`) | Gỡ bỏ header `X-Powered-By: Express`, giảm lộ thông tin công nghệ server cho kẻ tấn công dò quét. |
| **Kiểm soát Referrer & Quyền trình duyệt** | `frontend/vercel.json` | Thiết lập `Referrer-Policy: strict-origin-when-cross-origin` và `Permissions-Policy: camera=(), microphone=(), geolocation=()` để hạn chế rò rỉ URL và quyền phần cứng. |
| **Chống Mixed Content (Cấu hình API động)** | `frontend/src/config.js` | Tự động dùng `https://duancaycanh.onrender.com` khi chạy production và chỉ dùng `http://localhost:5000` ở local, tránh lỗi chặn nội dung không an toàn trên HTTPS. |

---

## 2. Chống DDoS Tầng Ứng Dụng, Brute-Force & Tường Lửa Web (WAF)

### Rate Limiting đa tầng (`express-rate-limit`)
Triển khai tại `backend/server.js` kết hợp `app.set('trust proxy', 1)` để nhận đúng IP thực qua Reverse Proxy (Render / Cloudflare):

- **Global API (`/api`):** Tối đa **120 request / phút / IP** *(bỏ qua `/api/don-hang/payment-webhook` để không rơi giao dịch PayOS)*.
- **Xác thực (`/api/auth/login`, `/google`, `/register`, `/verify-2fa`, `/change-password`):** Tối đa **10 request / 15 phút / IP** → chống dò mật khẩu tự động (Brute-force) và spam tạo tài khoản.
- **AI & OCR (`/api/chatbot`, `/api/ocr`):** Tối đa **15 request / phút / IP** → bảo vệ quota Gemini API khỏi bị đánh cạn.
- **Hành động nhạy cảm (`/api/don-hang/checkout`, `POST /api/contact`):** Tối đa **10 request / 5 phút / IP** → chống spam đơn hàng ảo và spam phản hồi.

### Tường lửa ứng dụng web (`wafMiddleware`)
Triển khai tại `backend/middleware/wafMiddleware.js` cho toàn bộ `query`, `params`, `body`:

- **Làm sạch ký tự nguy hiểm:** Loại bỏ null-byte (`\0`) và các ký tự điều khiển không hợp lệ.
- **Phát hiện & chặn payload tấn công:** Chặn các mẫu **XSS** (`<script>`, `on*=`, `javascript:`), **SQL Injection** (`UNION SELECT`, `DROP/TRUNCATE/ALTER`, `SLEEP/BENCHMARK`) và **Path Traversal** (`../../`).
- **Tự động khóa IP vi phạm:** IP vi phạm WAF **5 lần** sẽ bị tạm khóa **15 phút** (`HTTP 403`), đồng thời hỗ trợ danh sách chặn IP tĩnh qua biến môi trường `BLOCKED_IPS`.

### CORS Whitelist & Giới hạn kích thước dữ liệu
- **CORS chặt chẽ (`backend/server.js`):** Chỉ cho phép `https://duancaycanh.vercel.app`, các URL preview của dự án trên Vercel, `FRONTEND_URL` trong `.env` và `localhost` gọi API kèm `credentials: true`.
- **Giới hạn Payload (`backend/server.js`):** `express.json({ limit: '1mb' })` và `urlencoded({ limit: '1mb' })` → chống tấn công làm tràn RAM server bằng JSON khổng lồ.
- **Giới hạn Upload (`backend/routes/ocr.js`):** `multer` giới hạn file tối đa **5MB** và chỉ chấp nhận định dạng ảnh `image/jpeg`, `image/png`, `image/webp`.

---

## 3. Chống SQL Injection, Race Condition & XSS

- **Parameterized Queries (Prepared Statements):** `backend/db.js` (`prepareNamedSql`) tự động tách mọi tham số `@param` thành placeholder `?` của `mysql2` trước khi thực thi → triệt tiêu nguy cơ SQL Injection.
- **Khóa dòng Transaction (`SELECT ... FOR UPDATE`):** `backend/routes/donHang.js` bọc quy trình kiểm tra & trừ tồn kho khi đặt hàng trong InnoDB Transaction → ngăn lỗi đặt hàng đồng thời (Race Condition) làm âm kho.
- **Chống XSS ở Frontend:** Sử dụng cơ chế auto-escape mặc định của React JSX, không dùng `dangerouslySetInnerHTML`, `innerHTML` hay `eval()`.

---

## 4. Bảo Mật Xác Thực, Mật Khẩu & Tài Khoản Quản Trị (Admin Security)

- **Băm mật khẩu bằng `bcrypt` (`backend/routes/auth.js`):** Dùng `bcrypt` với `SALT_ROUNDS = 10`, không bao giờ lưu mật khẩu dạng văn bản thuần.
- **Chính sách mật khẩu mạnh (`backend/utils/security.js`, `frontend/src/utils/passwordPolicy.js`):** Bắt buộc mật khẩu **> 12 ký tự** (tối thiểu 13), kết hợp chữ hoa (`A-Z`), chữ thường (`a-z`), chữ số (`0-9`) và ký tự đặc biệt.
- **Chu kỳ đổi mật khẩu 90 ngày & Chống tái sử dụng:** Lưu lịch sử mật khẩu trong bảng `LichSuMatKhau` để cấm dùng lại **5 mật khẩu gần nhất** (`PASSWORD_HISTORY_LIMIT = 5`), đồng thời theo dõi `ngay_doi_mat_khau` và cảnh báo hết hạn sau **90 ngày** (`PASSWORD_MAX_AGE_DAYS = 90`).
- **Xác thực đa nhân tố (2FA / MFA) cho Admin (`backend/routes/auth.js`, `backend/utils/security.js`):** Hỗ trợ cả **TOTP** (ứng dụng Authenticator chuẩn RFC 6238) và **Email OTP** (mã 6 số băm SHA-256) khi tài khoản quản trị đăng nhập.
- **Quản lý JWT Secret an toàn (`backend/utils/security.js`):** Bắt buộc `JWT_SECRET >= 32 ký tự` trên môi trường production (không hardcode secret trong mã nguồn).
- **Đăng nhập Google OAuth (`backend/routes/auth.js`):** Xác thực ID Token / Access Token trực tiếp với Google API ở phía server trước khi cấp JWT nội bộ.

---

## 5. Quản Lý & Phân Quyền Người Dùng (RBAC & Chống IDOR)

- **Xác thực Token kiểm tra trực tiếp DB (`backend/middleware/authMiddleware.js`):** `verifyToken` truy vấn lại bảng `NguoiDung` để kiểm tra trạng thái `dang_hoat_dong = 1` và lấy `vai_tro` mới nhất → thu hồi quyền tức thì nếu tài khoản bị khóa hoặc hạ quyền.
- **Phân quyền theo vai trò (`requireAdmin`, `requireSuperAdmin`):** Bảo vệ toàn bộ các route quản trị (`sanPham`, `donHang`, `nguoiDung`, `kho`, `thuChi`, `baiViet`, `experts`, `danhGia`, `thongKe`, `notifications`) ở phía server.
- **Chống IDOR (Insecure Direct Object Reference):** Các API cá nhân (`donHang.js`, `nguoiDung.js`, `danhGia.js`, `notifications.js`) lấy `req.user.id` từ JWT hoặc đối chiếu quyền sở hữu trước khi cho phép xem/sửa/hủy dữ liệu.
- **Tự động đính kèm Token ở Frontend (`frontend/src/utils/authFetchInit.js`):** Tự động gắn header `Authorization: Bearer <token>` cho cả `fetch` và `axios` khi gọi API backend.

---

## 6. Ghi Log, Giám Sát & Bảo Vệ Bí Mật (Secrets)

- **Ghi Log truy cập & cảnh báo bảo mật (`backend/middleware/securityLogger.js`):** Ghi toàn bộ request vào `backend/logs/access.log` và các sự kiện bất thường (`401`, `403`, `429`, `5xx`, `auth`) vào `backend/logs/security.log` (tự xoay vòng khi đạt 5MB).
- **Audit Log thao tác hệ thống (`backend/utils/auditLogger.js`):** Lưu chi tiết các hành động quan trọng (đăng nhập thành công/thất bại, 2FA, đổi mật khẩu, cập nhật kho, thu chi, bài viết, hồ sơ) kèm IP vào bảng `NhatKyHeThong`.
- **Bảo vệ Secret khỏi Git (`.gitignore`):** Loại trừ `.env`, `node_modules/`, `*.log`, `backups/` để tránh lộ `GEMINI_API_KEY`, `JWT_SECRET`, thông tin database và khóa PayOS lên repository công khai.

---

## 7. Quản Lý Dependencies, Sao Lưu (Backup) & Tài Liệu Vận Hành

- **Kiểm tra lỗ hổng thư viện tự động:**
  - `.github/workflows/security-audit.yml`: chạy `npm audit --audit-level=high` định kỳ hàng tuần và mỗi khi push/PR vào `main`.
  - `.github/dependabot.yml`: tự động kiểm tra và tạo Pull Request cập nhật bảo mật cho `backend`, `frontend` và GitHub Actions.
- **Sao lưu & Phục hồi dữ liệu (Backup & Recovery):**
  - `tools/backup-db.ps1` (Windows), `tools/backup-db.sh` (Linux/VPS), `tools/restore-db.sh` (kiểm tra phục hồi) và `.github/workflows/db-backup.yml` (tự động sao lưu hàng ngày lúc 02:00 sáng UTC+7, giữ artifact 30 ngày).
- **Tài liệu chính sách & quy trình ứng phó sự cố (`SECURITY.md`):** Quy định chuẩn quản lý bí mật, cấu hình Cloudflare WAF, chiến lược backup 3-2-1, kiểm thử định kỳ và quy trình xử lý sự cố (Incident Response).
