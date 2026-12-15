# Kiến Trúc Hệ Thống Chatbot AI & Chat 1-1 CSKH (Chịu Tải Cao)

Tài liệu này tóm tắt kiến trúc, cơ chế bảo mật và các kỹ thuật tối ưu chịu tải của 2 hệ thống chat trong **Aether Plant Shop**:
1. **Trợ lý Cây Xanh Aether AI** (Chatbot AI dùng Gemini + Function Calling).
2. **Chat 1-1 CSKH / Admin** (Realtime WebSocket qua Socket.IO + lưu trữ MySQL).

---

## 1. Bảo mật & Kiểm soát truy cập (Bắt buộc đăng nhập)

Cả hai hệ thống chat đều **khóa hoàn toàn đối với khách chưa đăng nhập** ở cả Frontend lẫn Backend để chống spam, chống lộ thông tin và bảo vệ quota API:

| Phân hệ | Phía Frontend | Phía Backend |
| :--- | :--- | :--- |
| **Chatbot Aether AI** | Hiển thị màn hình khóa + nút **Đăng nhập ngay / Tạo tài khoản**, ẩn quick chips, vô hiệu hóa ô nhập liệu, tự xóa lịch sử khi đăng xuất (`Chatbot.jsx`). | Gắn middleware `verifyToken` bắt buộc trên `POST /api/chatbot/chat` (`backend/routes/chatbot.js`). Request thiếu/sai JWT trả về `401`. |
| **Chat 1-1 CSKH** | Bỏ hoàn toàn 2 ô nhập tên/email khách vãng lai và `guestKey`; hiển thị màn hình khóa và không mở kết nối Socket khi chưa đăng nhập (`SupportChatModal.jsx`). | Bắt buộc `verifyToken` trên `GET /api/support-chat/my` và `POST /api/support-chat/my/send` (`backend/routes/supportChat.js`). Luôn lấy `id`, `ho_ten`, `email` trực tiếp từ `req.user`. |
| **Socket.IO Realtime** | Chỉ khởi tạo kết nối khi `isOpen && isAuthenticated` kèm JWT trong `auth.token`. | Từ chối handshake (`Unauthorized`) nếu thiếu token hoặc tài khoản bị vô hiệu hóa (`backend/socket/supportSocket.js`). |

- **Phân quyền CSKH**: `Admin` / `Admin Tổng` xem toàn bộ hội thoại; nhân viên role `CSKH` chỉ thấy hàng chờ chưa ai tiếp nhận (`id_cskh IS NULL`) và các hội thoại do chính mình phụ trách (`id_cskh = req.user.id`), tự động nhận quyền (claim) khi mở hoặc trả lời.

---

## 2. Luồng xử lý & Kiến trúc chịu tải 1.000 người cùng lúc

```mermaid
flowchart LR
    C["Khách hàng (1.000+ kết nối)"] -->|"1. Optimistic UI + Nén ảnh Canvas (~200KB)"| API["Express API + Rate Limiter"]
    API -->|"2. verifyToken"| CACHE["RAM User Cache (TTL 30s + Pre-warm + In-flight Dedup)"]
    CACHE -.->|"Cache miss"| DB[("MySQL Pool (30 connections)")]
    API -->|"3. Ghi tin nhắn (tối giản query)"| DB
    API -->|"4. Bắn 1 event duy nhất"| IO["Socket.IO Server"]
    IO -->|"5. support:new_message"| ADM["Admin / CSKH UI (Batch 400ms + Virtual Scroll 96px)"]
```

### Bảng tổng hợp các kỹ thuật chịu tải đã triển khai

| Tầng | Kỹ thuật áp dụng | Tác dụng thực tế | Vị trí trong code |
| :--- | :--- | :--- | :--- |
| **Chống spam** | **Rate Limiting riêng** cho chat CSKH và AI | Giới hạn **30 tin/phút/user**, **6 ảnh/phút/user** (chat CSKH) và **15 req/phút/user** (Chatbot AI) → chặn spam làm nghẽn DB và đầy ổ cứng. | `backend/server.js` |
| **Cache RAM** | **User Cache 30s** (`activeUserCache`, tối đa 5.000 mục) | Tránh lặp lại hàng nghìn câu `SELECT NguoiDung` vào MySQL khi 1.000 người nhắn tin liên tục. | `backend/middleware/authMiddleware.js` |
| **Chống Cold Start** | **Pre-warm Cache** lúc đăng nhập + **In-flight Deduplication** + **Invalidate tức thì** | Khách vừa đăng nhập đã có sẵn trong RAM (**0 query DB** khi mở chat). Nếu 1 user bắn Socket + `GET /my` cùng mili-giây khi chưa có cache, 2 luồng dùng chung 1 Promise query DB duy nhất. Khi Admin khóa/đổi quyền user thì xóa cache ngay lập tức. | `backend/middleware/authMiddleware.js`, `backend/routes/auth.js`, `backend/routes/nguoiDung.js`, `backend/socket/supportSocket.js` |
| **Database** | **Tăng MySQL Pool** (`connection_limit=30`, `pool_timeout=20`) + **Bỏ `SELECT` thừa** | Chịu được đột biến kết nối đồng thời; mỗi lần gửi tin giảm 2 câu `SELECT` thừa bằng cách dựng object trả về trực tiếp từ `insertId`. | `backend/db.js`, `backend/routes/supportChat.js` |
| **Phân trang** | **30 hội thoại / lần** & **50 tin nhắn / lần** | `GET /admin/conversations` mặc định tải 30 hội thoại (`limit=30&offset=0&q=...`) kèm nút *Tải thêm*; tin nhắn tải 50 tin gần nhất kèm `beforeId` để cuộn lên tải tin cũ. | `backend/routes/supportChat.js`, `ChatManager.jsx`, `SupportChatModal.jsx` |
| **WebSocket** | **Gộp event Socket** | Khi có tin nhắn mới chỉ bắn **1 event** `support:new_message` (kèm sẵn `{ conversation, message }`) thay vì bắn trùng 2 event → giảm **50% lưu lượng WebSocket**. | `backend/socket/supportSocket.js` |
| **Admin UI** | **Batch cập nhật 400ms** + **Virtual Scrolling** (`CONV_ROW_HEIGHT = 96px`) | Gom mọi thay đổi từ Socket trong 400ms rồi mới cập nhật React state 1 lần (~2–3 lần/giây thay vì 100+ lần/giây). Sidebar chỉ vẽ đúng **~18–20 dòng** đang lọt vào màn hình → dù có 1.000–5.000 hội thoại vẫn mượt 60fps. | `frontend/src/pages/Admin/ChatManager.jsx` |
| **Trải nghiệm chat** | **Optimistic UI** | Bấm Gửi là tin nhắn/ảnh hiện lên ngay lập tức (*"Đang gửi..."*), tự thay bằng dữ liệu thật khi server xác nhận hoặc tự hoàn tác khôi phục chữ nếu gửi lỗi. | `SupportChatModal.jsx`, `ChatManager.jsx` |
| **Tối ưu ảnh** | **Nén ảnh bằng Canvas trên trình duyệt** + `loading="lazy"` | Thu gọn cạnh dài tối đa `1280px`, nén WebP/JPEG chất lượng `0.8` (giữ nguyên GIF động và ảnh `< 250KB`) → giảm ảnh 5MB xuống còn **~150–300KB** trước khi upload. | `frontend/src/utils/compressImage.js` |

---

## 3. Phân tích kịch bản thực tế khi 1.000 khách chat cùng lúc

### Kịch bản A: 1.000 khách đăng nhập và nhắn tin rải rác (~20–100 tin/giây)
- **Server & DB**: Hoạt động ổn định trên 1 VPS tầm trung (2–4 vCPU, 2–4GB RAM). Thông tin user đọc từ RAM cache (`0ms`), pool 30 kết nối xử lý gọn các lệnh `INSERT`/`UPDATE`.
- **Trình duyệt Admin**: Không bị giật hay treo tab nhờ gom nhịp 400ms và Virtual Scrolling.
- **Vận hành**: Tin nhắn được xếp hàng ở trạng thái *"Chờ tiếp nhận"* để nhiều nhân viên `CSKH` cùng vào chia nhau xử lý.

### Kịch bản B: 1.000 khách chưa có trong cache cùng mở khung chat trong đúng 1 giây (Cold Start)
- Nhờ **Pre-warm lúc đăng nhập**, đa số khách đã nằm sẵn trong RAM cache ngay từ đầu.
- Trường hợp cực đoan (ví dụ server vừa restart xong và 1.000 khách reconnect cùng 1 giây):
  - **In-flight Deduplication** đảm bảo mỗi user chỉ phát sinh tối đa **1 câu `SELECT NguoiDung` theo Primary Key** (không bị nhân đôi giữa Socket và HTTP).
  - 1.000 query Primary Key xếp hàng qua pool 30 kết nối mất khoảng **0.5–2 giây**, không gây sập server; từ giây thứ 3 trở đi toàn bộ chạy từ RAM cache.

---

## 4. Lộ trình mở rộng cho quy mô lớn hơn (5.000 – 10.000+ người đồng thời)

Khi hệ thống vượt ngưỡng 1 server đơn lẻ hoặc có bài test cực đoan hàng nghìn `INSERT`/giây liên tục, có thể nâng cấp thêm hạ tầng mà không cần đập lại logic hiện tại:
1. **Socket.IO Redis Adapter** (`@socket.io/redis-adapter`): chạy nhiều instance Node.js song song sau Load Balancer để đồng bộ tin nhắn realtime giữa các server.
2. **Redis tập trung**: chuyển `activeUserCache` và `express-rate-limit` store sang Redis để dùng chung giữa các instance.
3. **Object Storage & CDN** (Cloudflare R2 / AWS S3 / Cloudinary): thay thế thư mục ổ đĩa local `backend/uploads/support-chat/`.
4. **Message Queue** (BullMQ / Kafka): đưa tác vụ ghi tin nhắn vào hàng đợi rồi batch-insert xuống DB nếu lưu lượng vượt hàng nghìn tin/giây.

---

## 5. Danh sách file liên quan

- **Backend**:
  - `backend/server.js` — Rate limiting cho AI Chatbot và Chat 1-1 CSKH (tin nhắn + ảnh).
  - `backend/db.js` — Cấu hình MySQL connection pool (`connection_limit=30`, `pool_timeout=20`).
  - `backend/middleware/authMiddleware.js` — `verifyToken`, `getCachedActiveUser`, `primeUserCache`, `invalidateUserCache`, in-flight deduplication.
  - `backend/routes/auth.js` — Gọi `primeUserCache` ngay khi đăng nhập thành công.
  - `backend/routes/nguoiDung.js` — Gọi `invalidateUserCache` ngay khi Admin khóa tài khoản / đổi vai trò.
  - `backend/routes/chatbot.js` — API Chatbot Aether AI (bắt buộc `verifyToken`).
  - `backend/routes/supportChat.js` — API Chat 1-1 CSKH (bắt buộc `verifyToken`, phân trang 30 hội thoại / 50 tin nhắn, tối giản query).
  - `backend/socket/supportSocket.js` — Xác thực JWT qua cache cho Socket.IO, gộp event chống nhân đôi lưu lượng.
- **Frontend**:
  - `frontend/src/components/Chatbot/Chatbot.jsx` — Khóa Chatbot Aether AI khi chưa đăng nhập.
  - `frontend/src/components/SupportChatModal/SupportChatModal.jsx` — Khóa Chat CSKH khi chưa đăng nhập, phân trang tin cũ, Optimistic UI, nén ảnh client.
  - `frontend/src/pages/Admin/ChatManager.jsx` — Phân trang 30 hội thoại + tìm kiếm server-side, batch Socket 400ms, Virtual Scrolling, Optimistic UI, nén ảnh client.
  - `frontend/src/utils/compressImage.js` — Tiện ích nén ảnh bằng HTML5 Canvas trước khi gửi.

