const fs = require('fs')
const path = require('path')
const { GoogleGenerativeAI } = require('@google/generative-ai')
const { query } = require('../db')

const HANDBOOK_PATH = path.resolve(
  __dirname,
  '../c_m_nang_ch_m_s_c_t_v_n_c_y_c_nh_aetherplant.md'
)
const NON_PLANT_CATEGORIES = new Set(['Chậu & Bình Hoa', 'Chăm Sóc Cây'])

let cachedHandbookMtime = 0
let cachedParsedProfiles = []

function sanitizeCell(str = '') {
  return String(str || '')
    .replace(/[\r\n|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function sanitizeBullet(str = '') {
  return String(str || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeGroup(rawGroup = '', categoryName = '', sku = '') {
  const g = String(rawGroup || '').toLowerCase()
  const c = String(categoryName || '').toLowerCase()
  const s = String(sku || '').toUpperCase()

  if (g.includes('sen') || g.includes('xương rồng') || c.includes('sen đá') || c.includes('xương rồng') || s.startsWith('SUC-')) {
    return 'Sen đá / Xương rồng'
  }
  if (g.includes('ngoài') || c.includes('ngoài trời') || s.startsWith('OUT-')) {
    return 'Ngoài trời'
  }
  return 'Trong nhà'
}

function isNonPlantProduct({ categoryName = '', sku = '' }) {
  const s = String(sku || '').trim().toUpperCase()
  const c = String(categoryName || '').trim()
  return s.startsWith('POT-') || s.startsWith('CARE-') || NON_PLANT_CATEGORIES.has(c)
}

function inferIntervalDaysFromText(text = '', group = 'Trong nhà') {
  const lower = String(text || '').toLowerCase()
  if (lower.includes('hàng ngày') || lower.includes('mỗi ngày') || lower.includes('1 lần/ngày')) return 1
  if (lower.includes('10 – 14') || lower.includes('10-14')) return 12
  if (lower.includes('7 – 10') || lower.includes('7-10')) return 8
  if (lower.includes('1 lần/tuần') || lower.includes('1 lần / tuần')) return 7
  if (lower.includes('1 – 2 lần/tuần') || lower.includes('1-2 lần/tuần')) return 4
  if (lower.includes('2 – 3 lần/tuần') || lower.includes('2-3 lần/tuần') || lower.includes('2 lần/tuần')) return 3

  if (group === 'Ngoài trời') return 1
  if (group === 'Sen đá / Xương rồng') return 8
  return 3
}

function buildFallbackCareData({ ten_san_pham, sku, categoryName, mo_ta, huong_dan_cham_soc }) {
  const nhom_cay = normalizeGroup('', categoryName, sku)
  const desc = sanitizeBullet(mo_ta)
  const guide = sanitizeBullet(huong_dan_cham_soc)

  if (nhom_cay === 'Ngoài trời') {
    return {
      nhom_cay,
      anh_sang_chuan: 'Nắng trực tiếp 4–6h/ngày',
      lich_tuoi_tieu_chuan: '1 lần/ngày vào sáng sớm',
      muc_do_de_cham: 'Dễ',
      dac_diem_tu_van: desc || `${ten_san_pham} là dòng cây ngoài trời khỏe khoắn, phù hợp trang trí ban công, sân thượng và sân vườn.`,
      nuoc_va_dat: guide || 'Tưới đẫm mỗi sáng (ngày nắng gắt có thể tưới thêm chiều mát). Dùng đất tơi xốp, đảm bảo lỗ thoát nước đáy chậu thông thoáng.',
      anh_sang_vi_tri: 'Đặt nơi đón nắng trực tiếp hoặc bán phần thoáng gió; tránh khuất sáng kéo dài.',
      cham_soc_dinh_ky: 'Cắt tỉa cành già, lá úa sau mỗi đợt sinh trưởng và bổ sung phân hữu cơ/NPK định kỳ 2–4 tuần/lần.',
      source: 'fallback',
    }
  }

  if (nhom_cay === 'Sen đá / Xương rồng') {
    return {
      nhom_cay,
      anh_sang_chuan: 'Nắng sáng nhẹ / thoáng gió',
      lich_tuoi_tieu_chuan: '7 – 10 ngày/lần (tưới sát gốc)',
      muc_do_de_cham: 'Trung bình',
      dac_diem_tu_van: desc || `${ten_san_pham} có dáng nhỏ gọn, mọng nước, rất hợp trang trí bàn làm việc hoặc bệ cửa sổ nhiều sáng.`,
      nuoc_va_dat: guide || 'Chỉ tưới 7–10 ngày/lần khi giá thể khô hoàn toàn. Tưới sát mép chậu, tránh làm đọng nước lên ngọn lá; giá thể trộn nhiều đá perlite/pumice thoát nước nhanh.',
      anh_sang_vi_tri: 'Ưa nắng sáng nhẹ (7h–10h) và nơi thoáng gió; tránh mưa tạt trực tiếp và nắng trưa gắt.',
      cham_soc_dinh_ky: 'Kiểm tra rễ định kỳ nếu thấy lá mềm nhũn do dư ẩm; hạn chế tưới vào mùa mưa nồm ẩm.',
      source: 'fallback',
    }
  }

  return {
    nhom_cay: 'Trong nhà',
    anh_sang_chuan: 'Sáng gián tiếp / râm mát',
    lich_tuoi_tieu_chuan: '2 lần/tuần (kiểm tra đất 2–3cm)',
    muc_do_de_cham: 'Dễ',
    dac_diem_tu_van: desc || `${ten_san_pham} phù hợp không gian nội thất và văn phòng, giúp thanh lọc không khí và tạo mảng xanh thư giãn.`,
    nuoc_va_dat: guide || 'Tưới 2 lần/tuần khi kiểm tra 2–3cm lớp đất mặt đã khô ráo; tưới đẫm quanh gốc và đổ bỏ nước đọng ở đĩa lót.',
    anh_sang_vi_tri: 'Đặt nơi có ánh sáng gián tiếp gần cửa sổ hoặc ánh đèn văn phòng; tránh nắng trưa chiếu thẳng và luồng gió điều hòa thổi trực tiếp.',
    cham_soc_dinh_ky: 'Lau sạch bụi mặt lá 1–2 tuần/lần, cắt tỉa lá vàng và bón phân tan chậm định kỳ 1 tháng/lần.',
    source: 'fallback',
  }
}

async function generatePlantCareViaAI({ ten_san_pham, sku, categoryName, mo_ta, huong_dan_cham_soc }) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim()
  if (!apiKey) {
    return buildFallbackCareData({ ten_san_pham, sku, categoryName, mo_ta, huong_dan_cham_soc })
  }

  try {
    const genAI = new GoogleGenerativeAI(apiKey)
    const model = genAI.getGenerativeModel({
      model: 'gemini-3.5-flash',
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 700,
        responseMimeType: 'application/json',
      },
    })

    const prompt = `Bạn là chuyên gia thực vật học của Aether Plant Shop. Hãy phân tích cây mới thêm vào cửa hàng và trả về ĐÚNG 1 JSON object tiếng Việt theo mẫu chuẩn để lưu vào cẩm nang chăm sóc:

Thông tin cây mới:
- Tên cây: ${ten_san_pham}
- Mã SKU: ${sku}
- Danh mục: ${categoryName || 'Không rõ'}
- Mô tả hiện có: ${mo_ta || 'Chưa có'}
- Hướng dẫn sẵn có: ${huong_dan_cham_soc || 'Chưa có'}

Yêu cầu JSON schema:
{
  "nhom_cay": "Trong nhà" | "Ngoài trời" | "Sen đá / Xương rồng",
  "anh_sang_chuan": "Chuỗi ngắn <= 45 ký tự cho bảng tra cứu nhanh",
  "lich_tuoi_tieu_chuan": "Chuỗi ngắn <= 45 ký tự cho bảng tra cứu nhanh (ví dụ: 2 lần/tuần (kiểm tra đất 2–3cm))",
  "muc_do_de_cham": "Rất dễ" | "Dễ" | "Trung bình" | "Cần chăm kỹ",
  "dac_diem_tu_van": "1-2 câu ngắn nêu đặc điểm nổi bật và gợi ý không gian đặt cây",
  "nuoc_va_dat": "Hướng dẫn chi tiết tần suất tưới, cách kiểm tra đất và loại giá thể",
  "anh_sang_vi_tri": "Hướng dẫn ánh sáng, vị trí đặt và điều kiện môi trường",
  "cham_soc_dinh_ky": "Hướng dẫn bón phân, cắt tỉa, bệnh thường gặp và lưu ý an toàn thú cưng nếu có"
}`

    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Gemini handbook scan timeout')), 10000)
    )
    const result = await Promise.race([model.generateContent(prompt), timeoutPromise])
    const rawText = result.response.text()
    const parsed = JSON.parse(rawText)

    const fallback = buildFallbackCareData({ ten_san_pham, sku, categoryName, mo_ta, huong_dan_cham_soc })
    const nhom_cay = normalizeGroup(parsed.nhom_cay, categoryName, sku)

    return {
      nhom_cay,
      anh_sang_chuan: sanitizeCell(parsed.anh_sang_chuan) || fallback.anh_sang_chuan,
      lich_tuoi_tieu_chuan: sanitizeCell(parsed.lich_tuoi_tieu_chuan) || fallback.lich_tuoi_tieu_chuan,
      muc_do_de_cham: sanitizeCell(parsed.muc_do_de_cham) || fallback.muc_do_de_cham,
      dac_diem_tu_van: sanitizeBullet(parsed.dac_diem_tu_van) || fallback.dac_diem_tu_van,
      nuoc_va_dat: sanitizeBullet(parsed.nuoc_va_dat) || fallback.nuoc_va_dat,
      anh_sang_vi_tri: sanitizeBullet(parsed.anh_sang_vi_tri) || fallback.anh_sang_vi_tri,
      cham_soc_dinh_ky: sanitizeBullet(parsed.cham_soc_dinh_ky) || fallback.cham_soc_dinh_ky,
      source: 'ai',
    }
  } catch (err) {
    console.warn('[HandbookSync] Gemini scan fallback used:', err.message)
    return buildFallbackCareData({ ten_san_pham, sku, categoryName, mo_ta, huong_dan_cham_soc })
  }
}

function insertPlantIntoHandbookMarkdown({ sku, ten_san_pham, careData }) {
  if (!fs.existsSync(HANDBOOK_PATH)) {
    throw new Error('Không tìm thấy file cẩm nang markdown!')
  }

  let content = fs.readFileSync(HANDBOOK_PATH, 'utf8')
  const cleanSku = sanitizeCell(sku)
  const cleanName = sanitizeCell(ten_san_pham)

  // Tránh thêm trùng SKU hoặc trùng tiêu đề cây
  const hasSkuRow = new RegExp(`\\|\\s*\\*\\*${cleanSku.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\*\\*\\s*\\|`, 'i').test(content)
  const hasDetailTitle = new RegExp(`^####\\s+\\d+\\.\\d+\\.\\s+${cleanName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\(`, 'im').test(content)
  if (hasSkuRow || hasDetailTitle) {
    return { added: false, reason: 'Cây đã có trong cẩm nang', sku: cleanSku }
  }

  // 1. Chèn dòng mới ngay sau dòng bảng cuối cùng của Bảng II (tránh chèn sau dòng trống làm ngắt bảng)
  const tableRow = `| **${cleanSku}** | ${cleanName} | ${careData.nhom_cay} | ${careData.anh_sang_chuan} | ${careData.lich_tuoi_tieu_chuan} | ${careData.muc_do_de_cham} |`
  const section3Marker = '\n---\n\n## III.'
  const sec3Idx = content.indexOf(section3Marker)
  if (sec3Idx !== -1) {
    const beforeSec3 = content.slice(0, sec3Idx).trimEnd()
    content = beforeSec3 + '\n' + tableRow + '\n' + content.slice(sec3Idx)
  } else {
    content += `\n${tableRow}\n`
  }

  // 2. Chèn mục chi tiết vào đúng nhóm trong Phần III
  const groupConfig =
    careData.nhom_cay === 'Ngoài trời'
      ? { num: 2, headerPrefix: '### 2. Nhóm Cây Ngoài Trời' }
      : careData.nhom_cay === 'Sen đá / Xương rồng'
        ? { num: 3, headerPrefix: '### 3. Nhóm Sen Đá & Xương Rồng' }
        : { num: 1, headerPrefix: '### 1. Nhóm Cây Trong Nhà' }

  const groupIdx = content.indexOf(groupConfig.headerPrefix)
  if (groupIdx !== -1) {
    // Tìm điểm kết thúc của nhóm (trước "\n---\n\n### " hoặc EOF)
    const nextGroupSep = content.indexOf('\n---\n\n### ', groupIdx + groupConfig.headerPrefix.length)
    const sectionEndIdx = nextGroupSep !== -1 ? nextGroupSep : content.length
    const sectionSlice = content.slice(groupIdx, sectionEndIdx)

    const subMatches = [...sectionSlice.matchAll(new RegExp(`^####\\s+${groupConfig.num}\\.(\\d+)\\.`, 'gm'))]
    const maxSub = subMatches.reduce((mx, m) => Math.max(mx, parseInt(m[1], 10) || 0), 0)
    const nextNum = `${groupConfig.num}.${maxSub + 1}`

    const detailBlock =
      `\n\n#### ${nextNum}. ${cleanName} (\`${cleanSku}\`)\n` +
      `* **Đặc điểm tư vấn:** ${careData.dac_diem_tu_van}\n` +
      `* **Nước & Đất:** ${careData.nuoc_va_dat}\n` +
      `* **Ánh sáng & Vị trí:** ${careData.anh_sang_vi_tri}\n` +
      `* **Chăm sóc định kỳ:** ${careData.cham_soc_dinh_ky}`

    content = content.slice(0, sectionEndIdx).trimEnd() + detailBlock + (nextGroupSep !== -1 ? '\n' + content.slice(sectionEndIdx) : '\n')
  }

  fs.writeFileSync(HANDBOOK_PATH, content, 'utf8')
  cachedHandbookMtime = 0 // Reset cache parser
  return { added: true, sku: cleanSku, group: careData.nhom_cay, source: careData.source }
}

/**
 * Quét thông tin cây mới bằng AI (hoặc fallback) và cập nhật file cẩm nang + cột huong_dan_cham_soc nếu đang trống.
 */
async function scanAndSyncNewPlantToHandbook({
  productId,
  sku,
  ten_san_pham,
  categoryName = '',
  mo_ta = '',
  huong_dan_cham_soc = '',
}) {
  if (isNonPlantProduct({ categoryName, sku })) {
    return { added: false, skipped: true, reason: 'Sản phẩm phụ kiện/chậu không cần thêm vào cẩm nang cây' }
  }

  const careData = await generatePlantCareViaAI({
    ten_san_pham,
    sku,
    categoryName,
    mo_ta,
    huong_dan_cham_soc,
  })

  const mdRes = insertPlantIntoHandbookMarkdown({ sku, ten_san_pham, careData })

  if (productId && !String(huong_dan_cham_soc || '').trim()) {
    const dbGuide = `${careData.nuoc_va_dat} ${careData.anh_sang_vi_tri}`.trim()
    try {
      await query(
        `UPDATE SanPham
         SET huong_dan_cham_soc = @guide
         WHERE id = @id AND (huong_dan_cham_soc IS NULL OR huong_dan_cham_soc = '')`,
        { guide: dbGuide, id: productId }
      )
    } catch (err) {
      console.warn('[HandbookSync] Update SanPham.huong_dan_cham_soc failed:', err.message)
    }
  }

  return {
    ...mdRes,
    careData,
  }
}

/**
 * Đọc động bảng tra cứu + chi tiết từ file markdown để Agent & Chatbot nhận ngay cây mới thêm.
 */
function parseHandbookPlants() {
  try {
    if (!fs.existsSync(HANDBOOK_PATH)) return []
    const stat = fs.statSync(HANDBOOK_PATH)
    if (stat.mtimeMs === cachedHandbookMtime && cachedParsedProfiles.length > 0) {
      return cachedParsedProfiles
    }

    const content = fs.readFileSync(HANDBOOK_PATH, 'utf8')
    const tableLines = content.split(/\r?\n/).filter((l) => /^\|\s*\*\*[A-Z0-9_-]+\*\*\s*\|/i.test(l.trim()))

    const detailSections = new Map()
    const detailMatches = content.split(/\n(?=####\s+\d+\.\d+\.)/)
    for (const block of detailMatches) {
      const head = block.match(/^####\s+\d+\.\d+\.\s+.+?\(`([^`]+)`\)/)
      if (!head) continue
      const skuKey = head[1].trim().toUpperCase()
      const waterMatch = block.match(/\*\s+\*\*(?:Nước[^:]*|Lịch tưới[^:]*|Quy tắc tưới[^:]*):\*\*\s*([^\n]+)/i)
      const lightMatch = block.match(/\*\s+\*\*Ánh sáng[^:]*:\*\*\s*([^\n]+)/i)
      const careMatch = block.match(/\*\s+\*\*(?:Chăm sóc[^:]*|Bón phân[^:]*|Dinh dưỡng[^:]*):\*\*\s*([^\n]+)/i)
      const warnMatch = block.match(/\*\s+\*\*Lưu ý[^:]*:\*\*\s*([^\n]+)/i)
      detailSections.set(skuKey, {
        wateringSummary: waterMatch ? waterMatch[1].trim() : '',
        lightSummary: lightMatch ? lightMatch[1].trim() : '',
        periodicCare: careMatch ? careMatch[1].trim() : '',
        warnings: warnMatch ? warnMatch[1].trim() : '',
        fullBlock: block,
      })
    }

    const profiles = []
    for (const line of tableLines) {
      const cells = line.split('|').slice(1, -1).map((c) => c.trim())
      if (cells.length < 5) continue
      const sku = cells[0].replace(/\*/g, '').trim().toUpperCase()
      const name = cells[1]
      const group = normalizeGroup(cells[2], '', sku)
      const lightShort = cells[3]
      const waterShort = cells[4]
      const detail = detailSections.get(sku) || {}
      const intervalDays = inferIntervalDaysFromText(`${waterShort} ${detail.wateringSummary || ''}`, group)
      const combinedText = `${waterShort} ${detail.wateringSummary || ''} ${detail.fullBlock || ''}`.toLowerCase()

      profiles.push({
        sku,
        name,
        group,
        intervalDays,
        frequencyLabel: waterShort,
        wateringSummary: detail.wateringSummary || waterShort,
        lightSummary: detail.lightSummary || lightShort,
        periodicCare: detail.periodicCare || 'Kiểm tra đất 2–3cm trước khi tưới và lau bụi lá định kỳ.',
        warnings: detail.warnings || '',
        sprayLeaves: combinedText.includes('phun sương') && !combinedText.includes('hạn chế phun sương') && !combinedText.includes('không tưới'),
      })
    }

    cachedHandbookMtime = stat.mtimeMs
    cachedParsedProfiles = profiles
    return profiles
  } catch (err) {
    console.warn('[HandbookSync] Parse markdown failed:', err.message)
    return []
  }
}

module.exports = {
  HANDBOOK_PATH,
  scanAndSyncNewPlantToHandbook,
  parseHandbookPlants,
  generatePlantCareViaAI,
  insertPlantIntoHandbookMarkdown,
}
