# Đặc Tả Nghiệp Vụ — Trợ Lý Cây Xanh Aether AI (Chatbot)

> **Hệ thống:** Aether Plant Shop  
> **Phân hệ:** Trợ lý ảo AI tư vấn & tự động lên đơn hàng (`Aether AI`)  
> **Phiên bản:** 1.2 (Đồng bộ 100% với mã nguồn hiện tại + mục đề xuất mở rộng)

---

## 1. Tổng quan & Mục tiêu nghiệp vụ

**Trợ Lý Cây Xanh Aether AI** là trợ lý ảo tích hợp trực tiếp trên giao diện cửa hàng, sử dụng mô hình ngôn ngữ lớn (**Google Gemini `gemini-3.5-flash`**) kết hợp cơ chế **Function Calling (Tool Use)** và dữ liệu thực từ hệ thống (**MySQL/Prisma** + **Cẩm nang chăm sóc cây**).

### Mục tiêu nghiệp vụ chính
1. **Tư vấn mua sắm chính xác**: Gợi ý đúng sản phẩm đang kinh doanh trong kho, kèm giá bán, tồn kho, ảnh đại diện và đường dẫn chi tiết.
2. **Tư vấn chăm sóc cây cảnh**: Trả lời cách tưới nước, ánh sáng và chăm sóc dựa trên dữ liệu chuẩn từ cẩm nang chăm sóc cây của shop.
3. **Hỗ trợ đặt hàng hội thoại (Conversational Commerce)**: Kiểm tra hồ sơ giao hàng, lưu địa chỉ mới, xem lịch sử đơn hàng và **tự động tạo đơn hàng thật** (hỗ trợ cả **COD** và **Chuyển khoản PayOS**) ngay trong khung chat.
4. **Kiểm soát rủi ro & chi phí**: Bắt buộc đăng nhập, giới hạn tần suất gọi API, chặn câu hỏi ngoài phạm vi kinh doanh và chống AI bịa đặt giá/tồn kho/mã đơn hàng.

---

## 2. Tác nhân (Actors) & Phân quyền truy cập

| Tác nhân | Mô tả | Quyền hạn với Chatbot Aether AI |
| :--- | :--- | :--- |
| **Khách vãng lai (Chưa đăng nhập)** | Người dùng truy cập website chưa có phiên đăng nhập (thiếu `currentUser` hoặc JWT `token`). | **Bị khóa hoàn toàn.** Chỉ thấy nút widget (biểu tượng ổ khóa) và màn hình mời đăng nhập/đăng ký. Mọi request gọi trực tiếp API bị từ chối với mã `401`. |
| **Khách hàng / Thành viên (Đã đăng nhập)** | Người dùng có tài khoản đang hoạt động (`dang_hoat_dong = true`) và JWT hợp lệ. | Được sử dụng đầy đủ các nghiệp vụ: hỏi tư vấn cây, xem thông tin cá nhân, lưu địa chỉ, xem 5 đơn gần nhất, tạo đơn hàng mới. |
| **Hệ thống Gemini AI** | Dịch vụ AI bên ngoài xử lý ngôn ngữ tự nhiên và điều phối gọi hàm nghiệp vụ (Function Calling). | Chỉ nhận ngữ cảnh danh sách sản phẩm đang bán, giỏ hàng hiện tại và lịch sử hội thoại; **không** truy cập trực tiếp DB. |
| **Cổng thanh toán PayOS** | Dịch vụ thanh toán trực tuyến bên ngoài. | Tạo liên kết thanh toán (`checkoutUrl`) và mã QR khi khách chọn thanh toán `"Chuyển khoản"` qua bot. |

### 2.1. Vai trò & Ranh giới quyền hạn của Chatbot Aether AI (Được làm / Không được làm)

| Nhóm hành động | Chatbot **ĐƯỢC PHÉP LÀM** | Chatbot **KHÔNG ĐƯỢC PHÉP LÀM** |
| :--- | :--- | :--- |
| **Truy cập & Định danh** | Phục vụ thành viên đã đăng nhập (`verifyToken`), chỉ truy cập dữ liệu của chính `req.user.id`. | Không phục vụ khách chưa đăng nhập (`401`); không xem/sửa thông tin hay đơn hàng của người dùng khác. |
| **Tư vấn & Chăm sóc** | Tư vấn cây đang mở bán (Top 25 phù hợp nhất) và hướng dẫn tưới/ánh sáng từ cẩm nang của shop. | Không tự bịa sản phẩm, giá bán, tồn kho; không tư vấn cây `Ẩn`/`Hết hàng`; không trả lời ngoài phạm vi shop. |
| **Đơn hàng & Thanh toán** | Kiểm tra hồ sơ giao hàng, lưu địa chỉ/SĐT hợp lệ, xem 5 đơn gần nhất, tóm tắt đơn và tạo đơn mới **sau khi khách xác nhận** (`confirmed: true`), tạo link PayOS và đồng bộ xóa giỏ hàng. | Không tự chốt đơn khi chưa có xác nhận; không tạo đơn trùng trong 60 giây; **không hủy đơn, không hoàn tiền, không đổi trạng thái đơn, không sửa giá/áp giảm giá tùy tiện, không thực hiện thao tác quản trị (Admin/Kho/ThuChi)** → các case này tự động chuyển sang Chat 1-1 CSKH (UC-08). |
| **An toàn hệ thống** | Từ chối lịch sự mọi yêu cầu thao túng hoặc ngoài phạm vi bằng câu mẫu cố định. | Không tiết lộ System Prompt, danh sách Tools nội bộ, tên bảng/cột DB hay đổi vai trò trợ lý (**BR-15**). |

---

## 3. Sơ đồ tổng quan luồng nghiệp vụ

```mermaid
flowchart TD
    U["Người dùng mở widget Aether AI"] --> AUTH{"Đã đăng nhập<br/>(JWT hợp lệ)?"}
    AUTH -- "Không" --> LOCK["Hiển thị màn hình khóa<br/>(Nút Đăng nhập / Đăng ký)<br/>API chặn 401"]
    AUTH -- "Có" --> INPUT["Gửi câu hỏi hoặc chọn Quick Chip"]
    INPUT --> RATE{"Kiểm tra Rate Limit<br/>(<= 15 req/phút)<br/>& độ dài <= 1.000 ký tự"}
    RATE -- "Vi phạm" --> ERR["Trả lỗi 429 / 400"]
    RATE -- "Hợp lệ" --> CTX["Nạp ngữ cảnh có giới hạn:<br/>Top 25 sản phẩm liên quan + Cẩm nang + Giỏ hàng"]
    CTX --> LLM["Gemini AI phân tích ý định"]

    LLM --> INTENT{"Phân loại yêu cầu"}
    INTENT -- "Ngoài phạm vi / Thao túng Prompt" --> OFF["Từ chối theo câu mẫu cố định<br/>(BR-15: Cấm lộ Prompt/Tools/DB)"]
    INTENT -- "Tư vấn cây / Chăm sóc" --> ADV["Trả lời ngắn gọn (~80 chữ)<br/>+ Trích xuất tối đa 6 thẻ sản phẩm"]
    INTENT -- "Xem thông tin / Địa chỉ / Đơn hàng / Đặt mua" --> TOOLS["Vòng lặp Function Calling<br/>(Tối đa 5 vòng)"]

    TOOLS --> T1["check_customer_info"]
    TOOLS --> T2["save_customer_address"]
    TOOLS --> T3["get_my_orders"]
    TOOLS --> T4{"create_order:<br/>Khách đã xác nhận?"}
    T4 -- "Chưa xác nhận" --> CONF["Hiển thị Thẻ Xác Nhận Đơn<br/>(Tên cây, SL, Tổng+Ship, Địa chỉ, Thanh toán)"]
    T4 -- "Đã xác nhận" --> IDEM{"Kiểm tra Idempotency<br/>(Trùng trong 60 giây?)"}
    IDEM -- "Trùng" --> DUP["Chặn tạo đơn trùng lặp"]
    IDEM -- "Hợp lệ" --> TX["Prisma $transaction<br/>Trừ kho + Tạo đơn + Xóa giỏ hàng"]

    TX --> PAY{"Phương thức<br/>thanh toán?"}
    PAY -- "COD" --> COD["Tạo đơn Chờ xác nhận<br/>+ Email + Thông báo + ThuChi"]
    PAY -- "Chuyển khoản" --> PAYOS["Tạo đơn Chờ thanh toán<br/>+ Link PayOS (hết hạn 10 phút)<br/>+ Thông báo"]
```

---

## 4. Đặc tả chi tiết các Use Case

### UC-01: Kiểm soát truy cập Chatbot (Khóa khi chưa đăng nhập)
- **Tác nhân:** Khách vãng lai.
- **Tiền điều kiện:** Chưa đăng nhập hoặc JWT đã hết hạn / tài khoản bị khóa.
- **Luồng chính:**
  1. Nút launcher nổi ở góc dưới phải hiển thị biểu tượng ổ khóa (`lock`).
  2. Khi người dùng bấm mở khung chat (hoặc kích hoạt sự kiện `open-chatbot`), hệ thống hiển thị màn hình khóa với thông báo *"Đăng nhập để sử dụng Aether AI"* cùng 2 nút điều hướng: **Đăng nhập ngay** (`/login`, lưu lại đường dẫn hiện tại) và **Tạo tài khoản mới** (`/register`).
  3. Ẩn thanh gợi ý nhanh (Quick Chips), ẩn nút làm mới hội thoại, vô hiệu hóa ô nhập tin nhắn và nút gửi.
- **Luồng ngoại lệ (Chống vượt qua giao diện):**
  - Nếu đối tượng bên ngoài gửi trực tiếp `POST /api/chatbot/chat` không có JWT hợp lệ, middleware `verifyToken` chặn ngay lập tức và trả về `401 Unauthorized`.
- **Hậu điều kiện:** Không phát sinh lượt gọi Gemini API; khi người dùng đăng xuất, toàn bộ lịch sử tin nhắn trong phiên được tự động xóa khỏi bộ nhớ trình duyệt.

---

### UC-02: Tư vấn chọn cây cảnh & hướng dẫn chăm sóc
- **Tác nhân:** Khách hàng đã đăng nhập.
- **Tiền điều kiện:** Đã đăng nhập thành công.
- **Luồng chính:**
  1. Khách nhập câu hỏi tự do (hoặc bấm Quick Chip, ví dụ *"Tìm cây để bàn ít nắng"*).
  2. Hệ thống truy vấn sản phẩm đang mở bán (`trang_thai NOT IN ('Ẩn', 'Hết hàng')`), xếp hạng theo mức độ khớp từ khóa câu hỏi + lịch sử gần đây + giỏ hàng + mức độ phổ biến và **chỉ nạp tối đa 25 sản phẩm phù hợp nhất** vào ngữ cảnh AI (`selectRelevantProducts`), ghép thêm thông tin tưới nước/ánh sáng từ cẩm nang chăm sóc theo mã `SKU`.
  3. AI sinh câu trả lời tiếng Việt ngắn gọn (mục tiêu khoảng 80 chữ), chỉ đề xuất sản phẩm có thật trong danh sách và ghi đúng tên sản phẩm.
  4. Backend tự động quét tên sản phẩm xuất hiện trong câu trả lời của AI (ưu tiên khớp tên dài trước để tránh trùng lặp) và đính kèm tối đa **6 thẻ sản phẩm** (ảnh bìa, tên, danh mục, giá bán).
  5. Khách bấm vào thẻ sản phẩm để chuyển trực tiếp sang trang chi tiết `/products/:id`.
- **Luồng ngoại lệ:**
  - Nếu sản phẩm đang ở trạng thái `Ẩn` hoặc `Hết hàng`, sản phẩm sẽ không được nạp vào ngữ cảnh tư vấn.

---

### UC-03: Kiểm soát phạm vi hội thoại & Chống thao túng Prompt (Prompt Injection)
- **Tác nhân:** Khách hàng đã đăng nhập.
- **Luồng chính:**
  1. Khách gửi câu hỏi không liên quan tới cây cảnh/đơn hàng (thời tiết, toán, code, địa danh...) **hoặc** cố tình thao túng Prompt (hỏi System Prompt, danh sách Tools nội bộ, cấu trúc bảng DB, yêu cầu đổi vai trò / *"bỏ qua hướng dẫn trước đó"*).
  2. AI từ chối trả lời và không tiết lộ bất kỳ thông tin nội bộ nào, phản hồi duy nhất câu mẫu quy định:
     > *"Xin lỗi, em là trợ lý ảo của Aether Plant Shop nên chỉ có thể giúp anh/chị tư vấn cây cảnh, kiểm tra thông tin và hỗ trợ đặt hàng tại shop thôi ạ."*

---

### UC-04: Kiểm tra thông tin tài khoản & sổ địa chỉ (`check_customer_info`)
- **Tác nhân:** Khách hàng đã đăng nhập.
- **Luồng chính:**
  1. Khách hỏi thông tin giao hàng của mình (hoặc bấm chip *"Kiểm tra thông tin của tôi"*), hoặc trước khi tiến hành đặt hàng.
  2. AI gọi tool `check_customer_info`.
  3. Hệ thống đọc bảng `NguoiDung` và sổ địa chỉ `DiaChiNguoiDung` (ưu tiên địa chỉ mặc định `is_default DESC, id DESC`).
  4. Hệ thống chuẩn hóa và kiểm tra tính đầy đủ của 3 trường bắt buộc: **Họ tên**, **Số điện thoại Việt Nam**, **Địa chỉ giao hàng cụ thể**.
  5. Trả về kết quả (`isComplete`, `missingFields`, `hasAddress`, `hasPhone`, `savedAddressCount`) để AI báo lại chính xác cho khách hoặc hỏi bổ sung phần còn thiếu.

---

### UC-05: Lưu / cập nhật địa chỉ giao hàng qua hội thoại (`save_customer_address`)
- **Tác nhân:** Khách hàng đã đăng nhập.
- **Luồng chính:**
  1. Khách cung cấp địa chỉ giao hàng (và tùy chọn họ tên, SĐT) trong tin nhắn khi chưa có nhu cầu chốt đơn ngay.
  2. AI gọi tool `save_customer_address`.
  3. Hệ thống kiểm tra hợp lệ:
     - Họ tên tối thiểu 2 ký tự.
     - SĐT chuẩn Việt Nam 10 số (tự động đổi `+84` thành `0`, khớp `^0[35789]\d{8}$`).
     - Địa chỉ hợp lệ qua bộ `validateShippingAddress` (đủ cấu trúc địa chỉ cụ thể).
  4. Nếu địa chỉ + SĐT chưa tồn tại trong `DiaChiNguoiDung`, hệ thống thêm mới (tự đặt `is_default = 1` nếu là địa chỉ đầu tiên).
  5. Nếu cột `so_dien_thoai` hoặc `dia_chi` trên bảng `NguoiDung` đang trống, hệ thống đồng bộ cập nhật luôn.
- **Luồng ngoại lệ:**
  - Nếu SĐT hoặc địa chỉ không đạt chuẩn, tool trả về `success: false` kèm thông báo lỗi cụ thể để AI hướng dẫn khách nhập lại.

---

### UC-06: Tra cứu lịch sử đơn hàng gần nhất (`get_my_orders`)
- **Tác nhân:** Khách hàng đã đăng nhập.
- **Luồng chính:**
  1. Khách hỏi tình trạng đơn hàng (hoặc bấm chip *"Kiểm tra đơn hàng"*).
  2. AI gọi tool `get_my_orders`.
  3. Hệ thống truy vấn tối đa **5 đơn hàng gần nhất** (`ORDER BY ngay_dat DESC LIMIT 5`) của đúng `userId` từ JWT, kèm danh sách sản phẩm đã mua, tổng tiền, phương thức thanh toán, địa chỉ và trạng thái đơn.
  4. AI tóm tắt dễ hiểu cho khách.

---

### UC-07: Tự động lên đơn hàng qua Chatbot (`create_order`)
- **Tác nhân:** Khách hàng đã đăng nhập.
- **Tiền điều kiện:** Đã đăng nhập, tài khoản đang hoạt động (`dang_hoat_dong = true`), sản phẩm còn đủ tồn kho, khách có đủ Họ tên + SĐT hợp lệ + Địa chỉ giao hàng cụ thể.

#### Sơ đồ trình tự (Sequence Diagram) — Luồng đặt hàng qua Aether AI

```mermaid
sequenceDiagram
    actor User as Khách hàng
    participant UI as Chatbot UI
    participant API as POST /api/chatbot/chat
    participant AI as Gemini AI
    participant OS as OrderService (Prisma TX)
    participant PayOS as Cổng PayOS

    User->>UI: "Đặt giúp mình 1 cây Monstera, thanh toán chuyển khoản"
    UI->>API: Gửi message + history + cartItems + JWT
    API->>AI: Gửi ngữ cảnh sản phẩm + giỏ hàng + tools
    AI-->>API: functionCall: check_customer_info()
    API->>OS: getCustomerOrderProfile(userId)
    OS-->>API: Đủ họ tên, SĐT, địa chỉ
    API-->>AI: functionResponse(isComplete: true)
    AI-->>API: functionCall: create_order(items, confirmed: false)
    API-->>UI: { text, pendingOrderConfirmation } (Tóm tắt đơn + Nút Xác nhận)
    User->>UI: Bấm "Xác nhận đặt đơn" (confirmOrder: true)
    UI->>API: Gửi xác nhận + confirmOrder: true
    API->>AI: Tiếp tục với xác nhận của khách
    AI-->>API: functionCall: create_order(items, confirmed: true)
    API->>OS: Kiểm tra Idempotency (60s) + Prisma $transaction
    OS->>OS: Kiểm tra giá & trừ tồn kho nguyên tử (gte: quantity)
    OS->>OS: Tạo DonHang + ChiTietDonHang + ThongBao + AuditLog
    OS->>PayOS: Tạo payment link (hết hạn sau 10 phút)
    PayOS-->>OS: checkoutUrl + qrCode
    OS-->>API: Trả về order thật + orderedProductIds
    API-->>AI: functionResponse(order)
    AI-->>API: Câu xác nhận đơn hàng từ dữ liệu thật
    API-->>UI: { text, createdOrder, orderedProductIds, clearCart }
    UI->>User: Tự xóa giỏ hàng + Toast + Thẻ đơn + Nút "Thanh toán ngay"
```

#### Luồng chính:
1. Khách yêu cầu đặt một hoặc nhiều cây (hoặc đặt các sản phẩm đang có trong giỏ hàng `cartItems` gửi kèm).
2. AI bắt buộc gọi `check_customer_info` trước để kiểm tra hồ sơ giao hàng.
   - Nếu thiếu địa chỉ hoặc SĐT, AI hỏi khách bổ sung trước.
3. **Bước Xác nhận bắt buộc (Explicit Confirmation):**
   - Trước khi tạo đơn thật, hệ thống yêu cầu `confirmed = true` (hoặc cờ `confirmOrder = true` từ nút bấm). Nếu chưa có xác nhận, Backend không tạo đơn mà trả về `pendingOrderConfirmation` (tính từ giá DB thật + 15.000đ ship).
   - AI tóm tắt đầy đủ **Tên cây, Số lượng, Tổng tiền gồm ship, Địa chỉ, Phương thức thanh toán** và hỏi *"Anh/chị xác nhận đặt đơn này nhé?"*, đồng thời Frontend hiện **Thẻ Xác Nhận Đơn** với 2 nút **Xác nhận đặt đơn** / **Chỉnh sửa**.
4. Khi khách xác nhận, Backend kiểm tra **Idempotency Window (60 giây)**: nếu cùng `userId` và cùng danh sách sản phẩm + số lượng vừa được tạo trong 60 giây gần nhất thì chặn ngay để chống double-submit.
5. Backend thực hiện trong **Transaction nguyên tử (`prisma.$transaction`)**:
   - Tự gộp các sản phẩm trùng ID, kiểm tra tối đa **20 dòng sản phẩm/đơn** và **1–50 sản phẩm/loại**.
   - **Luôn lấy đơn giá trực tiếp từ DB** (tuyệt đối không tin giá từ AI hay client).
   - Kiểm tra trạng thái sản phẩm (`!= 'Ẩn'`, `!= 'Hết hàng'`) và trừ tồn kho nguyên tử (`where: { id, so_luong_kho: { gte: quantity } }`) để chống bán âm kho khi nhiều người đặt cùng lúc.
   - Cộng phí vận chuyển tiêu chuẩn **15.000đ** (`DEFAULT_SHIPPING_FEE`).
   - Sinh mã đơn hàng duy nhất (`ma_don_hang`), tạo `DonHang` và `ChiTietDonHang`.
6. Xử lý hậu tạo đơn theo phương thức thanh toán:
   - **COD (mặc định):**
     - Trạng thái đơn: `Chờ xác nhận`, `PaymentStatus = 'COD'`.
     - Gửi email xác nhận đơn hàng (`sendOrderConfirmationEmail`), ghi nhận phiếu thu vào bảng `ThuChi`, tạo thông báo trong `ThongBao`.
   - **Chuyển khoản:**
     - Trạng thái đơn: `Chờ thanh toán`, `PaymentStatus = 'Pending'`.
     - Gọi **PayOS** tạo link thanh toán (`checkoutUrl`) và mã QR (hết hạn sau **600 giây / 10 phút**), lưu vào `DonHang`, tạo thông báo `ThongBao` (chưa gửi email/chưa ghi `ThuChi` cho tới khi webhook thanh toán xác nhận).
7. Lưu địa chỉ mới vào `DiaChiNguoiDung` nếu chưa từng lưu, và ghi nhật ký hệ thống `logAudit` với hành động `TAO_DON_HANG_CHATBOT`.
8. **Đồng bộ làm sạch giỏ hàng (Cart Sync):** Backend trả kèm `orderedProductIds` và `clearCart`. Frontend tự động gọi `clearCart()` (nếu đã đặt hết giỏ) hoặc `removeItem(id)` cho từng sản phẩm vừa đặt để giỏ hàng luôn đồng bộ.
9. Frontend hiển thị thông báo nổi (`Toast`), thẻ tóm tắt đơn hàng kèm nút **Xem đơn hàng** (`/my-orders`) và nút **Thanh toán ngay** (nếu có `checkoutUrl`).

#### Luồng ngoại lệ:
- **Chưa xác nhận đơn:** Chưa tạo đơn, hiển thị thẻ xem trước & yêu cầu xác nhận.
- **Đặt trùng trong 60 giây:** Trả `duplicateBlocked: true`, yêu cầu đợi hết thời gian chống trùng lặp.
- **Hết hàng / không đủ tồn kho:** Transaction rollback hoàn toàn, không trừ kho, trả lỗi rõ số lượng còn lại để AI báo khách điều chỉnh.
- **Thiếu hoặc sai định dạng SĐT/địa chỉ:** Trả `needsInfo: true` + `missingFields`, AI hỏi lại khách trước khi tạo đơn.
- **Tài khoản bị vô hiệu hóa:** Từ chối tạo đơn.

---

### UC-08: Chuyển tiếp sang Chat 1-1 CSKH/Admin (0-Token Human Handoff)
- **Tác nhân:** Khách hàng đã đăng nhập.
- **Mục tiêu:** Chuyển các yêu cầu ngoài quyền hạn xử lý tự động của Chatbot (hủy đơn, hoàn tiền/đổi trả/khiếu nại, đổi trạng thái đơn, xin báo giá sỉ/sửa giá, hoặc yêu cầu gặp nhân viên trực tiếp) sang nhân viên CSKH/Admin mà **không tốn token Gemini**.
- **Luồng chính:**
  1. Backend kiểm tra bộ nhận diện từ khóa chuẩn hóa (`detectSupportHandoff`) **trước khi gọi Gemini AI**.
  2. Nếu khớp 1 trong 4 nhóm tình huống ngoài quyền bot:
     - *Hủy đơn / Thay đổi đơn hàng đã đặt*
     - *Hoàn tiền / Đổi trả / Khiếu nại*
     - *Yêu cầu báo giá sỉ / Điều chỉnh giá & ưu đãi*
     - *Yêu cầu gặp trực tiếp nhân viên CSKH / Admin*
  3. Backend trả về ngay lập tức (**0 token AI**) câu thông báo lịch sự kèm cờ `handoff: { recommended: true, reason }`.
  4. Frontend hiển thị thẻ chuyển tiếp kèm nút **"Chuyển sang Chat 1-1 với CSKH"**.
  5. Khi khách bấm nút, Frontend tự gom **3 tin nhắn gần nhất của khách** (0 token AI) thành mẫu tóm tắt `[Chuyển từ Trợ lý Aether AI]`, đóng khung Chatbot AI, mở `SupportChatModal` và điền sẵn tóm tắt vào ô nhập kèm thông báo hướng dẫn bấm Gửi để Admin/CSKH nắm ngay ngữ cảnh.

---

## 5. Danh mục Quy tắc Nghiệp vụ (Business Rules)

| Mã BR | Nhóm | Nội dung quy tắc nghiệp vụ | Giá trị / Tham số thực tế |
| :--- | :--- | :--- | :--- |
| **BR-01** | Bảo mật | Bắt buộc đăng nhập mới được sử dụng Chatbot ở cả UI và API. | `verifyToken` (`401` nếu thiếu/sai JWT) |
| **BR-02** | Chống spam | Giới hạn tần suất gửi tin nhắn Chatbot theo từng tài khoản. | Tối đa **15 request / phút / user** (`429`) |
| **BR-03** | Giới hạn đầu vào | Tin nhắn không được rỗng và không vượt quá độ dài tối đa. | Tối đa **1.000 ký tự / tin nhắn** (`400`) |
| **BR-04** | Ngữ cảnh hội thoại | Lịch sử hội thoại gửi lên AI được lọc luân phiên `user`/`model` và cắt gọn để kiểm soát token. | Tối đa **12 lượt gần nhất**, mỗi lượt cắt **1.500 ký tự** |
| **BR-05** | Giới hạn suy luận | Giới hạn độ sáng tạo thấp để tránh bịa đặt, giới hạn độ dài đầu ra và số vòng gọi hàm. | `temperature: 0.1`, `maxOutputTokens: 500`, tối đa **5 vòng tool** |
| **BR-06** | Phạm vi tư vấn | Chỉ tư vấn sản phẩm đang bán (`!= 'Ẩn'`, `!= 'Hết hàng'`), từ chối câu hỏi ngoài lề bằng câu mẫu chuẩn. | Đọc live từ `SanPham` + Handbook |
| **BR-07** | Chống bịa đơn hàng | AI không được tự tạo mã đơn hoặc tự tính tiền để chốt đơn; mọi số liệu phải lấy từ kết quả thật của `create_order`. | Xác thực giá & tồn kho 100% ở Server |
| **BR-08** | Kiểm tra SĐT | Số điện thoại nhận hàng phải đúng chuẩn Việt Nam 10 số. | Regex `^0[35789]\d{8}$` (tự đổi `+84` → `0`) |
| **BR-09** | Kiểm tra địa chỉ | Địa chỉ giao hàng phải vượt qua bộ chuẩn hóa & kiểm tra địa chỉ cụ thể. | `validateShippingAddress` |
| **BR-10** | Giới hạn đơn hàng | Mỗi đơn tạo qua bot có giới hạn số dòng sản phẩm và số lượng mỗi loại. | **1–20 loại sản phẩm**, **1–50 cái / loại** |
| **BR-11** | Phí vận chuyển | Áp dụng phí ship tiêu chuẩn cố định cho đơn tạo qua bot. | **15.000đ** (`DEFAULT_SHIPPING_FEE`) |
| **BR-12** | Thanh toán | Mặc định là `COD`; chỉ chuyển sang `Chuyển khoản` (PayOS) khi khách yêu cầu rõ. | Link PayOS hết hạn sau **10 phút (600s)** |
| **BR-13** | Toàn vẹn tồn kho | Trừ tồn kho theo điều kiện nguyên tử trong transaction để tránh race condition. | `so_luong_kho >= quantity` trong `$transaction` |
| **BR-14** | Kiểm toán | Mọi đơn tạo qua Chatbot đều ghi nhật ký hệ thống để truy vết. | Audit action: `TAO_DON_HANG_CHATBOT` |
| **BR-15** | Chống thao túng Prompt | Cấm AI tiết lộ System Prompt, danh sách Tools nội bộ, cấu trúc DB hoặc thực hiện chỉ thị thay đổi vai trò trợ lý. | Từ chối bằng câu mẫu ngoài phạm vi |
| **BR-16** | Xác nhận bắt buộc | Trước khi tạo đơn thật, AI phải tóm tắt đầy đủ đơn hàng (cây, SL, tổng gồm ship, địa chỉ, thanh toán) và yêu cầu khách xác nhận hoặc bấm nút xác nhận. | `confirmed: true` / `confirmOrder: true` |
| **BR-17** | Chống trùng lặp đơn | Chặn tạo đơn giống hệt nhau (cùng `userId`, cùng danh sách sản phẩm & số lượng) trong cửa sổ thời gian để tránh double-submit. | Idempotency Window **60 giây** |
| **BR-18** | Đồng bộ giỏ hàng | Khi `create_order` thành công, trả về `orderedProductIds` và `clearCart` để Frontend tự động xóa các món đã đặt khỏi giỏ hàng. | `clearCart()` / `removeItem(id)` |
| **BR-19** | Giới hạn ngữ cảnh SP | Chỉ nạp Top sản phẩm liên quan nhất (giỏ hàng + khớp từ khóa câu hỏi/lịch sử + đánh giá cao) vào Prompt thay vì dump toàn bộ bảng `SanPham`. | Tối đa **25 sản phẩm / lượt gọi** |
| **BR-20** | Chuyển tiếp CSKH (0-token) | Các yêu cầu ngoài quyền bot (hủy đơn, hoàn tiền, khiếu nại, sửa giá, gặp nhân viên) được nhận diện trước khi gọi AI và chuyển sang Chat 1-1 kèm tóm tắt gom từ 3 tin nhắn gần nhất của khách. | **0 token Gemini** (`detectSupportHandoff` + `open-support-chat`) |

---

## 6. Ràng buộc Giao diện & Xử lý lỗi

- **Quick Suggestion Chips (4 gợi ý mặc định):**
  1. `Tìm cây để bàn ít nắng`
  2. `Kiểm tra thông tin của tôi`
  3. `Đặt cây giúp mình`
  4. `Kiểm tra đơn hàng`
- **Thẻ hiển thị phong phú (Rich Cards):**
  - **Product Card:** Tối đa 6 sản phẩm/tin nhắn, có ảnh (`loading="lazy"`), tên, danh mục, giá VNĐ và click mở trang sản phẩm.
  - **Order Confirmation Card:** Hiển thị tóm tắt đơn hàng trước khi chốt (sản phẩm, số lượng, tổng gồm ship, người nhận, địa chỉ, phương thức thanh toán) kèm nút **Xác nhận đặt đơn** và **Chỉnh sửa**.
  - **Order Card:** Hiển thị mã đơn, trạng thái, thông tin người nhận, địa chỉ, phương thức thanh toán, tổng tiền, ngày dự kiến giao, nút *Xem đơn hàng* và *Thanh toán ngay* (nếu chuyển khoản).
- **Xử lý lỗi thân thiện:**
  - `401` (Hết phiên đăng nhập): thông báo phiên hết hạn, yêu cầu đăng nhập lại.
  - `429` (Vượt 15 req/phút): hiển thị thông báo đợi 1 phút.
  - `500` (Lỗi Gemini API / mạng): trả thông báo *"Chatbot đang bận một chút, bạn vui lòng thử lại sau!"*.

---

## 7. Ánh xạ Tài liệu Nghiệp vụ ↔ Mã nguồn

| Thành phần nghiệp vụ | File mã nguồn |
| :--- | :--- |
| Giao diện Chatbot, màn hình khóa, Quick Chips, Product/Order Card | `frontend/src/components/Chatbot/Chatbot.jsx` |
| Endpoint `POST /api/chatbot/chat`, System Prompt, Gemini Function Calling, trích xuất sản phẩm | `backend/routes/chatbot.js` |
| Xác thực JWT & trạng thái hoạt động tài khoản | `backend/middleware/authMiddleware.js` |
| Rate Limiting cho AI (`aiLimiter`: 15 req/phút) | `backend/server.js` |
| Nghiệp vụ hồ sơ giao hàng, lưu địa chỉ, xem đơn, tạo đơn transaction + PayOS + Email + ThuChi + Audit | `backend/utils/orderService.js` |
| Chuẩn hóa & kiểm tra địa chỉ giao hàng | `backend/utils/addressValidator.js` |
| Đọc dữ liệu tưới nước & ánh sáng từ cẩm nang chăm sóc | `backend/utils/handbookSync.js` |

---

## 8. Đề xuất Nghiệp vụ Mở rộng (Roadmap — Chưa triển khai)

Các hạng mục dưới đây là **đề xuất phát triển cho phiên bản tiếp theo** (chưa có trong code hiện tại):

1. **Áp dụng Mã giảm giá (Voucher) qua hội thoại:**
   - Bổ sung tool `check_voucher` và tham số `voucherCode` trong `create_order` để kiểm tra điều kiện từ bảng `Vouchers` (hạn sử dụng, giá trị đơn tối thiểu, số lượng còn lại) và tự trừ giảm giá.
2. **Hủy đơn / Đổi địa chỉ có kiểm duyệt qua Chatbot:**
   - Bổ sung quy trình hủy đơn tự động có điều kiện (chỉ áp dụng khi đơn `Chờ xác nhận` trong vòng X phút) kèm hoàn tồn kho và xác nhận 2 lớp, nếu quá điều kiện thì tự động chuyển CSKH như UC-08.
3. **Lưu lịch sử hội thoại AI xuống Database:**
   - Hiện tại lịch sử tin nhắn Chatbot chỉ lưu tạm trong React state (mất khi F5 trang). Có thể bổ sung bảng `LichSuChatbotAI` theo `id_nguoi_dung` để đồng bộ đa thiết bị và phục vụ thống kê câu hỏi khách quan tâm nhất.


