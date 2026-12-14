const express = require('express')
const router = express.Router()
const jwt = require('jsonwebtoken')
const { GoogleGenerativeAI, SchemaType } = require('@google/generative-ai')
const { prisma, query } = require('../db')
const { getJwtSecret } = require('../utils/security')
const {
  DEFAULT_SHIPPING_FEE,
  getCustomerOrderProfile,
  saveCustomerAddress,
  getCustomerRecentOrders,
  createOrderFromChatbot,
} = require('../utils/orderService')
const { parseHandbookPlants } = require('../utils/handbookSync')
require('dotenv').config()

const modelName = 'gemini-3.5-flash'
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '')

const MAX_MESSAGE_LENGTH = 1000
const MAX_HISTORY_ITEMS = 12
const MAX_TOOL_ROUNDS = 5

const CHATBOT_TOOLS = [
  {
    functionDeclarations: [
      {
        name: 'check_customer_info',
        description:
          'Kiểm tra khách hàng đã đăng nhập chưa và lấy thông tin họ tên, số điện thoại, địa chỉ giao hàng hiện có của khách trong hệ thống.',
        parameters: {
          type: SchemaType.OBJECT,
          properties: {},
        },
      },
      {
        name: 'save_customer_address',
        description:
          'Lưu thông tin họ tên, số điện thoại, địa chỉ giao hàng mới vào tài khoản của khách hàng khi khách cung cấp địa chỉ/SĐT.',
        parameters: {
          type: SchemaType.OBJECT,
          properties: {
            ho_ten: {
              type: SchemaType.STRING,
              description: 'Họ tên người nhận hàng (nếu khách cung cấp, bỏ trống nếu giữ theo tài khoản).',
            },
            so_dien_thoai: {
              type: SchemaType.STRING,
              description: 'Số điện thoại nhận hàng tại Việt Nam (10 số).',
            },
            dia_chi: {
              type: SchemaType.STRING,
              description: 'Địa chỉ giao hàng chi tiết (số nhà/đường, phường/xã, quận/huyện, tỉnh/thành phố).',
            },
          },
          required: ['dia_chi'],
        },
      },
      {
        name: 'get_my_orders',
        description: 'Xem tối đa 5 đơn hàng gần nhất của khách hàng đang đăng nhập.',
        parameters: {
          type: SchemaType.OBJECT,
          properties: {},
        },
      },
      {
        name: 'create_order',
        description:
          'Tạo đơn hàng chính thức cho khách hàng. CHỈ gọi hàm này sau khi đã kiểm tra thông tin qua check_customer_info, đã có đủ họ tên + SĐT hợp lệ + địa chỉ giao hàng cụ thể, và khách muốn đặt/lên đơn.',
        parameters: {
          type: SchemaType.OBJECT,
          properties: {
            items: {
              type: SchemaType.ARRAY,
              description: 'Danh sách sản phẩm khách đặt.',
              items: {
                type: SchemaType.OBJECT,
                properties: {
                  productId: {
                    type: SchemaType.INTEGER,
                    description: 'ID của sản phẩm trong danh sách sản phẩm.',
                  },
                  quantity: {
                    type: SchemaType.INTEGER,
                    description: 'Số lượng cần mua (từ 1 đến 50).',
                  },
                },
                required: ['productId', 'quantity'],
              },
            },
            recipientName: {
              type: SchemaType.STRING,
              description: 'Họ tên người nhận hàng.',
            },
            recipientPhone: {
              type: SchemaType.STRING,
              description: 'Số điện thoại người nhận hàng.',
            },
            shippingAddress: {
              type: SchemaType.STRING,
              description: 'Địa chỉ giao hàng đầy đủ.',
            },
            paymentMethod: {
              type: SchemaType.STRING,
              description: 'Phương thức thanh toán: "COD" hoặc "Chuyển khoản". Mặc định "COD".',
            },
          },
          required: ['items'],
        },
      },
    ],
  },
]

/**
 * Xác thực JWT tùy chọn: khách chưa đăng nhập vẫn chat hỏi cây được,
 * còn khách đã đăng nhập sẽ được gắn req.user để xem thông tin / lên đơn.
 */
async function resolveOptionalAuthUser(req) {
  const authHeader = req.headers['authorization']
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null

  if (!token) {
    return { user: null, tokenExpired: false }
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret())
    const userRes = await query(
      `SELECT id, email, ho_ten, vai_tro, dang_hoat_dong
       FROM NguoiDung
       WHERE id = @id`,
      { id: decoded.id }
    )
    const user = userRes.recordset[0]
    if (!user || !user.dang_hoat_dong) {
      return { user: null, tokenExpired: true }
    }
    req.user = {
      id: user.id,
      email: user.email,
      ho_ten: user.ho_ten,
      vai_tro: user.vai_tro,
    }
    return { user: req.user, tokenExpired: false }
  } catch {
    return { user: null, tokenExpired: true }
  }
}

function sanitizeHistory(rawHistory) {
  if (!Array.isArray(rawHistory)) return []
  const recent = rawHistory.slice(-MAX_HISTORY_ITEMS)
  const validHistory = []

  for (const item of recent) {
    if (!item || (item.role !== 'user' && item.role !== 'model')) continue
    const rawText = item.parts?.[0]?.text
    if (typeof rawText !== 'string' || !rawText.trim()) continue

    const expectedRole = validHistory.length % 2 === 0 ? 'user' : 'model'
    if (item.role !== expectedRole) continue

    validHistory.push({
      role: item.role,
      parts: [{ text: rawText.trim().slice(0, 1500) }],
    })
  }

  if (validHistory.length > 0 && validHistory[validHistory.length - 1].role === 'user') {
    validHistory.pop()
  }
  return validHistory
}

function buildCartContext(rawCartItems, allProducts) {
  if (!Array.isArray(rawCartItems) || rawCartItems.length === 0) {
    return 'Giỏ hàng hiện tại: (trống)'
  }

  const productById = new Map(allProducts.map((p) => [Number(p.id), p]))
  const lines = []
  for (const entry of rawCartItems.slice(0, 20)) {
    const pid = parseInt(entry?.id ?? entry?.productId, 10)
    const qty = Math.min(Math.max(parseInt(entry?.quantity, 10) || 1, 1), 50)
    const prod = productById.get(pid)
    if (prod) {
      lines.push(
        `- [ID=${prod.id}] ${prod.ten_san_pham} x${qty} (Đơn giá: ${Number(prod.gia_ban).toLocaleString('vi-VN')}đ, Tồn kho: ${prod.so_luong_kho})`
      )
    }
  }
  return lines.length ? `Giỏ hàng hiện tại của khách:\n${lines.join('\n')}` : 'Giỏ hàng hiện tại: (trống)'
}

router.post('/chat', async (req, res) => {
  const rawMessage = req.body?.message
  const rawHistory = req.body?.history
  const rawCartItems = req.body?.cartItems

  if (typeof rawMessage !== 'string' || !rawMessage.trim()) {
    return res.status(400).json({ error: 'Vui lòng nhập nội dung tin nhắn hợp lệ!' })
  }

  const message = rawMessage.trim()
  if (message.length > MAX_MESSAGE_LENGTH) {
    return res.status(400).json({
      error: `Tin nhắn quá dài (tối đa ${MAX_MESSAGE_LENGTH} ký tự).`,
    })
  }

  try {
    const { user: authUser, tokenExpired } = await resolveOptionalAuthUser(req)

    const rows = await prisma.sanPham.findMany({
      where: { trang_thai: { notIn: ['Ẩn', 'Hết hàng'] } },
      select: {
        id: true,
        ma_sku: true,
        ten_san_pham: true,
        gia_ban: true,
        so_luong_kho: true,
        danh_muc: { select: { ten_danh_muc: true } },
        anh_san_pham_list: {
          orderBy: [{ la_anh_chinh: 'desc' }, { id: 'asc' }],
          take: 1,
          select: { duong_dan_anh: true },
        },
      },
    })

    const allProducts = rows.map((p) => ({
      id: p.id,
      ma_sku: p.ma_sku,
      ten_san_pham: p.ten_san_pham,
      gia_ban: Number(p.gia_ban),
      so_luong_kho: p.so_luong_kho,
      ten_danh_muc: p.danh_muc?.ten_danh_muc || 'Cây cảnh',
      anh_bia: p.anh_san_pham_list[0]?.duong_dan_anh || null,
    }))
    const handbookPlants = parseHandbookPlants()
    const handbookBySku = new Map(handbookPlants.map((h) => [h.sku, h]))

    const productList = allProducts
      .map((p) => {
        const hb = handbookBySku.get(String(p.ma_sku || '').trim().toUpperCase())
        const careTip = hb
          ? `Tưới: ${hb.frequencyLabel}; Ánh sáng: ${hb.lightSummary}`
          : p.huong_dan_cham_soc || ''
        return `- [ID=${p.id}] ${p.ten_san_pham} (Loại: ${p.ten_danh_muc}, Giá: ${Number(p.gia_ban).toLocaleString('vi-VN')}đ, Tồn kho: ${p.so_luong_kho}${careTip ? `, Chăm sóc: ${careTip}` : ''})`
      })
      .join('\n')

    const cartContext = buildCartContext(rawCartItems, allProducts)
    const authStatusText = authUser
      ? `Khách hàng đang đăng nhập (tên tài khoản: "${authUser.ho_ten || 'Khách hàng'}").`
      : tokenExpired
        ? 'Phiên đăng nhập của khách đã hết hạn (cần đăng nhập lại nếu muốn xem thông tin cá nhân hoặc đặt hàng).'
        : 'Khách hàng CHƯA đăng nhập.'

    const systemContext = `Bạn là trợ lý ảo độc quyền của Aether Plant Shop.

TRẠNG THÁI KHÁCH HÀNG:
${authStatusText}
${cartContext}

DANH SÁCH SẢN PHẨM ĐANG BÁN:
${productList}

QUY TẮC TƯ VẤN & ĐẶT HÀNG:
1. Tư vấn cây cảnh: CHỈ tư vấn cây có trong danh sách trên, ghi ĐÚNG tên sản phẩm. Trả lời ngắn gọn, thân thiện bằng tiếng Việt.
2. Ngoài lề: Nếu khách hỏi chủ đề không liên quan tới cây cảnh hoặc đơn hàng/tài khoản tại Aether Plant Shop (thời tiết, toán, code, địa danh...), trả lời duy nhất: "Xin lỗi, em là trợ lý ảo của Aether Plant Shop nên chỉ có thể giúp anh/chị tư vấn cây cảnh, kiểm tra thông tin và hỗ trợ đặt hàng tại shop thôi ạ."
3. Kiểm tra thông tin & Tự lên đơn hàng:
   - Khi khách hỏi thông tin cá nhân, kiểm tra đơn hàng, hoặc muốn đặt/lên đơn hàng, LUÔN gọi hàm check_customer_info trước.
   - Nếu khách CHƯA đăng nhập (loggedIn = false): KHÔNG bịa đơn, lịch sự mời khách bấm nút đăng nhập ngay bên dưới để tiếp tục.
   - Nếu đã đăng nhập nhưng thiếu địa chỉ giao hàng (hasAddress = false) hoặc thiếu số điện thoại (hasPhone = false): thông báo rõ thông tin còn thiếu và HỎI khách cung cấp địa chỉ giao hàng cụ thể (số nhà/đường, phường/xã, quận/huyện, tỉnh/TP) và số điện thoại để em lưu lại và tự lên đơn.
   - Khi khách cung cấp địa chỉ/SĐT mới trong tin nhắn: nếu khách chưa có món nào để đặt thì gọi save_customer_address; nếu khách đã chọn sản phẩm (hoặc giỏ hàng) và muốn lên đơn thì gọi create_order luôn (create_order sẽ tự lưu địa chỉ nếu chưa có).
   - CHỈ gọi create_order khi đã có đủ: sản phẩm (ID và số lượng còn đủ tồn kho), họ tên, SĐT hợp lệ, địa chỉ giao hàng cụ thể, và khách muốn đặt hàng. Mặc định paymentMethod = "COD" trừ khi khách nói muốn "Chuyển khoản". Phí vận chuyển tiêu chuẩn là ${DEFAULT_SHIPPING_FEE.toLocaleString('vi-VN')}đ.
   - Tuyệt đối KHÔNG tự bịa mã đơn hàng hoặc tổng tiền — chỉ báo lại thông tin thật từ kết quả hàm create_order trả về.
   - Khi trả lời hỏi đáp cây thông thường (không phải tóm tắt đơn hàng), cố gắng gói gọn trong khoảng 80 chữ.`

    const strictModel = genAI.getGenerativeModel({
      model: modelName,
      systemInstruction: systemContext,
      tools: CHATBOT_TOOLS,
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 500,
      },
    })

    const validHistory = sanitizeHistory(rawHistory)
    const chat = strictModel.startChat({ history: validHistory })

    let requiresLogin = false
    let createdOrder = null

    const runTool = async (name, args = {}) => {
      if (!authUser) {
        requiresLogin = true
        return {
          loggedIn: false,
          tokenExpired,
          message: tokenExpired
            ? 'Phiên đăng nhập đã hết hạn, khách hàng cần đăng nhập lại.'
            : 'Khách hàng chưa đăng nhập tài khoản.',
        }
      }

      if (name === 'check_customer_info') {
        const profile = await getCustomerOrderProfile(authUser.id)
        if (!profile) {
          return { loggedIn: false, message: 'Không tìm thấy thông tin tài khoản.' }
        }
        return {
          loggedIn: true,
          hoTen: profile.resolved.hoTen,
          soDienThoai: profile.resolved.soDienThoai,
          diaChi: profile.resolved.diaChi,
          hasAddress: profile.hasAddress,
          hasPhone: profile.hasPhone,
          isComplete: profile.isComplete,
          missingFields: profile.missingFields,
          savedAddressCount: profile.addresses.length,
        }
      }

      if (name === 'save_customer_address') {
        return saveCustomerAddress(authUser.id, {
          ho_ten: args.ho_ten,
          so_dien_thoai: args.so_dien_thoai,
          dia_chi: args.dia_chi,
        })
      }

      if (name === 'get_my_orders') {
        const orders = await getCustomerRecentOrders(authUser.id, 5)
        return {
          success: true,
          orders: orders.map((o) => ({
            id: o.id,
            tong_tien_hang: Number(o.tong_tien_hang),
            trang_thai_don_hang: o.trang_thai_don_hang,
            phuong_thuc_thanh_toan: o.phuong_thuc_thanh_toan,
            dia_chi_giao_hang: o.dia_chi_giao_hang,
            san_pham: o.san_pham || '',
            ngay_dat: o.ngay_dat,
          })),
        }
      }

      if (name === 'create_order') {
        const orderRes = await createOrderFromChatbot({
          req,
          userId: authUser.id,
          userEmail: authUser.email,
          items: args.items,
          recipientName: args.recipientName,
          recipientPhone: args.recipientPhone,
          shippingAddress: args.shippingAddress,
          paymentMethod: args.paymentMethod,
        })
        if (orderRes.success && orderRes.order) {
          createdOrder = orderRes.order
        }
        return orderRes
      }

      return { error: `Unknown tool: ${name}` }
    }

    let result = await chat.sendMessage(message)
    let response = result.response

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const calls = typeof response.functionCalls === 'function' ? response.functionCalls() : null
      if (!calls || calls.length === 0) break

      const responseParts = []
      for (const call of calls) {
        const toolResult = await runTool(call.name, call.args || {})
        responseParts.push({
          functionResponse: {
            name: call.name,
            response: toolResult,
          },
        })
      }

      result = await chat.sendMessage(responseParts)
      response = result.response
    }

    let replyText = ''
    try {
      replyText = response.text()
    } catch {
      replyText = ''
    }

    if (!replyText) {
      replyText = createdOrder
        ? `Đã lên đơn hàng #${createdOrder.orderId} thành công cho anh/chị!`
        : 'Em đã kiểm tra xong thông tin. Anh/chị cần em hỗ trợ thêm gì nữa không ạ?'
    }

    // Tìm các sản phẩm được AI nhắc tên trong câu trả lời để gửi kèm ảnh & link
    let scanText = replyText.toLowerCase()
    const matchedWithPos = []
    const sortedByNameLen = [...allProducts].sort(
      (a, b) => (b.ten_san_pham?.length || 0) - (a.ten_san_pham?.length || 0)
    )

    for (const p of sortedByNameLen) {
      const nameLower = (p.ten_san_pham || '').trim().toLowerCase()
      if (!nameLower) continue
      const pos = scanText.indexOf(nameLower)
      if (pos !== -1) {
        matchedWithPos.push({
          pos,
          product: {
            id: p.id,
            ten_san_pham: p.ten_san_pham,
            gia_ban: p.gia_ban,
            ten_danh_muc: p.ten_danh_muc,
            anh_bia: p.anh_bia || null,
          },
        })
        scanText = scanText.slice(0, pos) + ' '.repeat(nameLower.length) + scanText.slice(pos + nameLower.length)
      }
    }

    const matchedProducts = matchedWithPos
      .sort((a, b) => a.pos - b.pos)
      .slice(0, 6)
      .map((item) => item.product)

    res.json({
      text: replyText,
      products: matchedProducts,
      createdOrder,
      requiresLogin,
    })
  } catch (error) {
    console.error('SERVER Gemini Error:', error.message)
    res.status(500).json({ error: 'Chatbot đang bận một chút, bạn vui lòng thử lại sau!' })
  }
})

module.exports = router
