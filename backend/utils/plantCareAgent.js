const { query } = require('../db')
const {
  calculateEstimatedDelivery,
  sendPlantCareGuideEmail,
  sendDailyPlantCareReminderEmail,
} = require('./emailService')
const { parseHandbookPlants } = require('./handbookSync')

// Danh mục không phải cây sống (không lên lịch tưới nước)
const NON_PLANT_CATEGORIES = new Set(['Chậu & Bình Hoa', 'Chăm Sóc Cây'])

// Kiến thức chuẩn từ Cẩm Nang AetherPlant (backend/c_m_nang_ch_m_s_c_t_v_n_c_y_c_nh_aetherplant.md)
const PLANT_PROFILES_BY_SKU = {
  'IN-001': {
    sku: 'IN-001',
    name: 'Monstera Deliciosa',
    group: 'Trong nhà',
    intervalDays: 4,
    frequencyLabel: '1–2 lần / tuần',
    wateringSummary: 'Tưới 1–2 lần/tuần khi 2–3cm lớp đất mặt đã khô hẳn. Phun sương lên lá 2 lần/tuần để giữ độ ẩm.',
    lightSummary: 'Ưa sáng gián tiếp (cách cửa sổ 1–2m), tránh nắng trưa chiếu thẳng gây cháy viền lá.',
    periodicCare: 'Lau bụi lá bằng khăn ẩm 2 tuần/lần; bón phân NPK hoặc hữu cơ tan chậm 1 tháng/lần.',
    warnings: 'Vàng lá gốc và rủ là do thừa nước; mép lá khô nâu giòn là do thiếu ẩm không khí.',
    sprayLeaves: true,
  },
  'IN-002': {
    sku: 'IN-002',
    name: 'Kim Tiền Lộc',
    group: 'Trong nhà',
    intervalDays: 8,
    frequencyLabel: '7–10 ngày / lần',
    wateringSummary: 'Tưới 7–10 ngày/lần (mùa lạnh 2 tuần/lần), chỉ tưới lượng vừa đủ ẩm bầu đất.',
    lightSummary: 'Chịu bóng tốt, hợp ánh đèn văn phòng; mỗi tuần tắm nắng sáng nhẹ 1–2 tiếng.',
    periodicCare: 'Hạn chế phun sương vào bẹ lá dễ gây úng thân. Bón phân định kỳ 1–2 tháng/lần.',
    warnings: 'Nhựa cây có canxi oxalat, để xa tầm tay trẻ nhỏ và thú cưng.',
    sprayLeaves: false,
  },
  'IN-003': {
    sku: 'IN-003',
    name: 'Lưỡi Hổ Thái',
    group: 'Trong nhà',
    intervalDays: 8,
    frequencyLabel: '7–10 ngày / lần',
    wateringSummary: 'Tưới 7–10 ngày/lần thẳng vào đất quanh chậu, tuyệt đối không đổ nước vào giữa nách lá.',
    lightSummary: 'Sống khỏe từ nơi thiếu sáng đến nơi có nắng nhẹ.',
    periodicCare: 'Cây chịu hạn cực tốt, sợ úng hơn sợ khô. 2 tháng bón phân 1 lần.',
    warnings: 'Không đổ nước vào nách lá để tránh thối nõn.',
    sprayLeaves: false,
  },
  'IN-004': {
    sku: 'IN-004',
    name: 'Bàng Singapore',
    group: 'Trong nhà',
    intervalDays: 3,
    frequencyLabel: '2 lần / tuần',
    wateringSummary: 'Tưới 2 lần/tuần, giữ đất ẩm nhẹ nhưng không sũng nước.',
    lightSummary: 'Cần ánh sáng tán xạ mạnh gần cửa sổ có rèm che hoặc ban công có mái che.',
    periodicCare: 'Lau bụi mặt lá hàng tuần và xoay chậu 90 độ mỗi tuần để cây mọc thẳng đều.',
    warnings: 'Không di chuyển vị trí cây liên tục vì dễ sốc môi trường và rụng lá.',
    sprayLeaves: true,
  },
  'IN-005': {
    sku: 'IN-005',
    name: 'Trầu Bà Đế Vương Đỏ',
    group: 'Trong nhà',
    intervalDays: 3,
    frequencyLabel: '2 lần / tuần',
    wateringSummary: 'Tưới 2 lần/tuần, ưa độ ẩm trung bình.',
    lightSummary: 'Ưa bóng râm, ánh sáng dịu nhẹ (quá tối lá nhạt màu, nắng gắt dễ cháy lá).',
    periodicCare: 'Cắt tỉa lá già sát gốc để cây dồn dinh dưỡng nuôi chồi non đỏ đẹp.',
    warnings: '',
    sprayLeaves: true,
  },
  'IN-006': {
    sku: 'IN-006',
    name: 'Lan Ý (Huệ Hòa Bình)',
    group: 'Trong nhà',
    intervalDays: 3,
    frequencyLabel: '2–3 lần / tuần',
    wateringSummary: 'Tưới 2–3 lần/tuần; khi thấy lá hơi rũ là dấu hiệu cây cần tưới đẫm nước.',
    lightSummary: 'Ánh sáng nhẹ hoặc dưới ánh đèn bàn làm việc.',
    periodicCare: 'Cắt bỏ cuống hoa khi hoa chuyển xanh hoặc héo để kích thích đợt hoa mới.',
    warnings: '',
    sprayLeaves: true,
  },
  'IN-007': {
    sku: 'IN-007',
    name: 'Cau Tiểu Trâm',
    group: 'Trong nhà',
    intervalDays: 3,
    frequencyLabel: '2–3 lần / tuần',
    wateringSummary: 'Tưới 2–3 lần/tuần (nếu trồng thủy canh thay nước 1 lần/tuần, ngập 1/3 rễ). Phun sương nhẹ 2–3 lần/tuần.',
    lightSummary: 'Nơi râm mát, thoáng gió nhẹ.',
    periodicCare: 'Dùng kéo tỉa gọn đầu lá nếu bị khô nâu do không khí điều hòa.',
    warnings: '',
    sprayLeaves: true,
  },
  'OUT-001': {
    sku: 'OUT-001',
    name: 'Hoa Giấy Ngũ Sắc',
    group: 'Ngoài trời',
    intervalDays: 1,
    frequencyLabel: 'Hàng ngày (1–2 lần)',
    wateringSummary: 'Tưới 1 lần/ngày vào sáng sớm (ngày nắng gắt mùa hè tưới 2 lần sáng – chiều).',
    lightSummary: 'Nắng trực tiếp toàn phần tối thiểu 6–8 tiếng/ngày để cây sai hoa đậm màu.',
    periodicCare: 'Khi muốn kích hoa đồng loạt, ngưng tưới 3–4 ngày cho lá hơi rũ nhẹ rồi tưới đẫm kèm NPK 6-30-30.',
    warnings: '',
    sprayLeaves: false,
  },
  'OUT-002': {
    sku: 'OUT-002',
    name: 'Hoa Hồng Leo Cổ Hải Phòng',
    group: 'Ngoài trời',
    intervalDays: 1,
    frequencyLabel: 'Hàng ngày (1–2 lần)',
    wateringSummary: 'Tưới đẫm vào buổi sáng mỗi ngày (nắng nóng tưới thêm 16h–17h). Không tưới ướt lá vào ban đêm.',
    lightSummary: 'Nắng trực tiếp tối thiểu 6 tiếng/ngày, nơi thoáng gió.',
    periodicCare: 'Bón phân hữu cơ 2 tuần/lần; cắt tỉa cành tăm và hoa tàn (cắt xuống 2 nách lá).',
    warnings: 'Tránh tưới ướt lá buổi tối dễ gây nấm đen lá, phấn trắng.',
    sprayLeaves: false,
  },
  'OUT-003': {
    sku: 'OUT-003',
    name: 'Nguyệt Quế Leo',
    group: 'Ngoài trời',
    intervalDays: 1,
    frequencyLabel: 'Hàng ngày (buổi sáng)',
    wateringSummary: 'Tưới đẫm mỗi sáng 1 lần. Cây chịu nắng nóng tốt nhưng không chịu ngập úng kéo dài.',
    lightSummary: 'Nắng toàn phần hoặc bán phần (4–6 tiếng nắng/ngày).',
    periodicCare: 'Cắt tỉa cành già sau mỗi đợt hoa tàn và bổ sung NPK cho nụ mới.',
    warnings: '',
    sprayLeaves: false,
  },
  'SUC-001': {
    sku: 'SUC-001',
    name: 'Sen Đá Nâu',
    group: 'Sen đá / Xương rồng',
    intervalDays: 8,
    frequencyLabel: '7–10 ngày / lần',
    wateringSummary: 'Tưới 7–10 ngày/lần trực tiếp vào sát gốc/mép chậu, tuyệt đối không để nước đọng lên ngọn lá.',
    lightSummary: 'Cần nắng sáng (7h–10h) và thoáng gió để giữ màu nâu đậm và form lá cụp đẹp.',
    periodicCare: 'Tránh mưa tạt và độ ẩm cao kéo dài.',
    warnings: 'Không tưới lên ngọn lá dễ gây thối nhũn tâm cây.',
    sprayLeaves: false,
  },
  'SUC-002': {
    sku: 'SUC-002',
    name: 'Sen Đá Chuỗi Ngọc Bi',
    group: 'Sen đá / Xương rồng',
    intervalDays: 7,
    frequencyLabel: '1 lần / tuần',
    wateringSummary: 'Tưới 1 lần/tuần (khi các hạt ngọc hơi nhăn nhẹ là dấu hiệu cây khát nước).',
    lightSummary: 'Ánh sáng tán xạ mạnh hoặc nắng nhẹ buổi sáng, tránh mưa tạt và nắng trưa gắt.',
    periodicCare: 'Khi chuỗi mọc quá dài có thể cắt giâm xuống mặt đất để chậu sum suê.',
    warnings: 'Tránh nắng trưa gắt làm hỏng hạt lá.',
    sprayLeaves: false,
  },
  'SUC-003': {
    sku: 'SUC-003',
    name: 'Xương Rồng Tai Thỏ',
    group: 'Sen đá / Xương rồng',
    intervalDays: 12,
    frequencyLabel: '10–14 ngày / lần',
    wateringSummary: 'Tưới 10–14 ngày/lần (mùa đông 3 tuần/lần). Chờ đất khô hoàn toàn mới tưới đẫm một lần.',
    lightSummary: 'Ưa nắng nhiều, đặt sát bệ cửa sổ hướng Đông/Nam hoặc ban công có mái che mưa.',
    periodicCare: 'Đất phải thật tơi xốp, thoát nước nhanh.',
    warnings: 'Cây có gai tơ li ti (glochids), không chạm tay trần trực tiếp vào thân.',
    sprayLeaves: false,
  },
}

// Tọa độ các tỉnh/thành phố phổ biến tại Việt Nam để tra cứu thời tiết nhanh & chính xác
const VN_CITY_COORDS = [
  { keys: ['ha noi', 'hanoi', 'dong da', 'cau giay', 'thanh xuan', 'hoan kiem', 'ba dinh', 'hai ba trung', 'ha dong', 'long bien', 'nam tu liem', 'bac tu liem'], label: 'Hà Nội', lat: 21.0285, lon: 105.8542 },
  { keys: ['ho chi minh', 'hcm', 'tp hcm', 'tp.hcm', 'sai gon', 'saigon', 'thu duc', 'binh thanh', 'tan binh', 'go vap', 'phu nhuan', 'quan 1', 'quan 3', 'quan 7'], label: 'TP. Hồ Chí Minh', lat: 10.8231, lon: 106.6297 },
  { keys: ['da nang', 'danang', 'hai chau', 'son tra', 'ngu hanh son'], label: 'Đà Nẵng', lat: 16.0544, lon: 108.2022 },
  { keys: ['hai phong', 'haiphong'], label: 'Hải Phòng', lat: 20.8449, lon: 106.6881 },
  { keys: ['can tho', 'cantho'], label: 'Cần Thơ', lat: 10.0452, lon: 105.7469 },
  { keys: ['da lat', 'dalat', 'lam dong'], label: 'Đà Lạt', lat: 11.9404, lon: 108.4583 },
  { keys: ['nha trang', 'khanh hoa'], label: 'Nha Trang', lat: 12.2388, lon: 109.1967 },
  { keys: ['hue', 'thua thien hue'], label: 'Huế', lat: 16.4637, lon: 107.5909 },
  { keys: ['vung tau', 'ba ria'], label: 'Vũng Tàu', lat: 10.4114, lon: 107.1362 },
  { keys: ['binh duong', 'thu dau mot', 'di an', 'thuan an'], label: 'Bình Dương', lat: 10.9804, lon: 106.6519 },
  { keys: ['dong nai', 'bien hoa'], label: 'Biên Hòa', lat: 10.9574, lon: 106.8427 },
  { keys: ['quang ninh', 'ha long'], label: 'Hạ Long', lat: 20.9599, lon: 107.0425 },
  { keys: ['bac ninh'], label: 'Bắc Ninh', lat: 21.1861, lon: 106.0763 },
  { keys: ['hai duong'], label: 'Hải Dương', lat: 20.9373, lon: 106.3146 },
  { keys: ['nghe an', 'vinh'], label: 'Vinh', lat: 18.6796, lon: 105.6813 },
  { keys: ['thanh hoa'], label: 'Thanh Hóa', lat: 19.8067, lon: 105.7852 },
  { keys: ['thai nguyen'], label: 'Thái Nguyên', lat: 21.5672, lon: 105.8252 },
  { keys: ['vinh phuc', 'vinh yen'], label: 'Vĩnh Phúc', lat: 21.3609, lon: 105.5474 },
  { keys: ['long an', 'tan an'], label: 'Long An', lat: 10.533, lon: 106.416 },
  { keys: ['tien giang', 'my tho'], label: 'Tiền Giang', lat: 10.36, lon: 106.36 },
  { keys: ['an giang', 'long xuyen'], label: 'An Giang', lat: 10.3864, lon: 105.4352 },
  { keys: ['kien giang', 'phu quoc', 'rach gia'], label: 'Kiên Giang', lat: 10.0125, lon: 105.0809 },
  { keys: ['nam dinh'], label: 'Nam Định', lat: 20.4388, lon: 106.1621 },
  { keys: ['hung yen'], label: 'Hưng Yên', lat: 20.6464, lon: 106.0511 },
]

function removeVietnameseTones(str = '') {
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
}

function getTodayVNDateStr() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function getCurrentVNTimeParts() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date())

  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]))
  return {
    dateStr: `${map.year}-${map.month}-${map.day}`,
    hour: parseInt(map.hour, 10),
    minute: parseInt(map.minute, 10),
  }
}

function addDaysToDateStr(dateStr, days) {
  const base = new Date(`${String(dateStr).slice(0, 10)}T00:00:00Z`)
  base.setUTCDate(base.getUTCDate() + Number(days || 0))
  return base.toISOString().slice(0, 10)
}

function formatDateVN(dateStr) {
  if (!dateStr) return ''
  const s = String(dateStr).slice(0, 10)
  const [y, m, d] = s.split('-')
  return d && m && y ? `${d}/${m}/${y}` : s
}

function describeWmoCode(code) {
  const c = Number(code)
  if (c === 0) return 'Trời nắng quang'
  if (c === 1 || c === 2) return 'Ít mây, nắng nhẹ'
  if (c === 3) return 'Nhiều mây'
  if (c === 45 || c === 48) return 'Có sương mù'
  if (c >= 51 && c <= 57) return 'Mưa phùn / ẩm nhẹ'
  if (c >= 61 && c <= 67) return 'Có mưa'
  if (c >= 80 && c <= 82) return 'Mưa rào'
  if (c >= 95) return 'Có mưa dông'
  return 'Thời tiết ổn định'
}

function resolvePlantCareProfile(product) {
  const sku = String(product.ma_sku || '').trim().toUpperCase()
  const category = String(product.category || product.ten_danh_muc || '').trim()

  if (sku.startsWith('POT-') || NON_PLANT_CATEGORIES.has(category)) {
    return null
  }

  if (PLANT_PROFILES_BY_SKU[sku]) {
    return PLANT_PROFILES_BY_SKU[sku]
  }

  const nameClean = removeVietnameseTones(product.ten_san_pham || '').toLowerCase()
  for (const profile of Object.values(PLANT_PROFILES_BY_SKU)) {
    const profileClean = removeVietnameseTones(profile.name).toLowerCase()
    if (nameClean && (nameClean.includes(profileClean) || profileClean.includes(nameClean))) {
      return profile
    }
  }

  // Đọc động từ cẩm nang MD (cho các cây mới thêm gần đây)
  const dynamicProfiles = parseHandbookPlants()
  const bySku = dynamicProfiles.find((p) => sku && p.sku === sku)
  if (bySku) return bySku
  const byName = dynamicProfiles.find((p) => {
    const pName = removeVietnameseTones(p.name || '').toLowerCase()
    return nameClean && pName && (nameClean.includes(pName) || pName.includes(nameClean))
  })
  if (byName) return byName

  // Fallback theo danh mục hoặc hướng dẫn chăm sóc trong DB
  const customGuide = String(product.huong_dan_cham_soc || '').trim()
  if (category.includes('Sen Đá') || category.includes('Xương Rồng') || sku.startsWith('SUC-')) {
    return {
      sku: sku || 'SUC',
      name: product.ten_san_pham,
      group: 'Sen đá / Xương rồng',
      intervalDays: 8,
      frequencyLabel: '7–10 ngày / lần',
      wateringSummary: customGuide || 'Tưới trực tiếp vào sát gốc 7–10 ngày/lần khi đất khô hoàn toàn.',
      lightSummary: 'Ưa nắng sáng nhẹ và nơi thoáng gió, tránh mưa tạt.',
      periodicCare: 'Giữ đất thoát nước tốt, không tưới lên ngọn lá.',
      warnings: 'Tránh úng nước và mưa trực tiếp.',
      sprayLeaves: false,
    }
  }

  if (category.includes('Ngoài Trời') || sku.startsWith('OUT-')) {
    return {
      sku: sku || 'OUT',
      name: product.ten_san_pham,
      group: 'Ngoài trời',
      intervalDays: 1,
      frequencyLabel: 'Hàng ngày',
      wateringSummary: customGuide || 'Tưới đều mỗi sáng (hoặc thêm chiều mát nếu trời nắng gắt).',
      lightSummary: 'Ưa nắng trực tiếp ngoài trời / ban công thoáng gió.',
      periodicCare: 'Bón phân hữu cơ định kỳ và tỉa cành tàn.',
      warnings: 'Tránh ngập úng kéo dài khi mưa lớn.',
      sprayLeaves: false,
    }
  }

  return {
    sku: sku || 'IN',
    name: product.ten_san_pham,
    group: 'Trong nhà',
    intervalDays: 3,
    frequencyLabel: '2–3 lần / tuần',
    wateringSummary: customGuide || 'Tưới 2–3 lần/tuần khi 2–3cm lớp đất mặt khô ráo.',
    lightSummary: 'Ánh sáng tán xạ tự nhiên hoặc gần cửa sổ có rèm che.',
    periodicCare: 'Lau lá sạch bụi 2 tuần/lần và bón phân tan chậm định kỳ.',
    warnings: 'Đổ bỏ nước đọng ở đĩa lót sau khi tưới.',
    sprayLeaves: true,
  }
}

async function resolveCoordinatesForAddress(address) {
  const clean = removeVietnameseTones(address || '').toLowerCase()
  for (const city of VN_CITY_COORDS) {
    if (city.keys.some((k) => clean.includes(k))) {
      return { lat: city.lat, lon: city.lon, label: city.label }
    }
  }

  // Thử Open-Meteo Geocoding với phần tỉnh/thành phố cuối địa chỉ
  const parts = String(address || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const queryCity = parts.length > 0 ? parts[parts.length - 1] : ''

  if (queryCity) {
    try {
      const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(queryCity)}&count=1&language=vi&format=json`
      const res = await fetch(geoUrl, { signal: AbortSignal.timeout(5000) })
      if (res.ok) {
        const data = await res.json()
        const hit = data.results?.[0]
        if (hit && Number.isFinite(hit.latitude) && Number.isFinite(hit.longitude)) {
          return { lat: hit.latitude, lon: hit.longitude, label: hit.name || queryCity }
        }
      }
    } catch {
      // Fallback bên dưới
    }
  }

  return null
}

/**
 * Lấy dự báo thời tiết hôm nay từ Open-Meteo (miễn phí, không cần API key).
 */
async function getWeatherForAddress(address) {
  const coords = await resolveCoordinatesForAddress(address)
  if (!coords) return null

  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lon}` +
      '&current=temperature_2m,relative_humidity_2m,precipitation,weather_code' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max' +
      '&timezone=Asia%2FHo_Chi_Minh&forecast_days=1'

    const res = await fetch(url, { signal: AbortSignal.timeout(6000) })
    if (!res.ok) return null
    const data = await res.json()

    const daily = data.daily || {}
    const current = data.current || {}
    const weatherCode = daily.weather_code?.[0] ?? current.weather_code ?? 0

    return {
      locationLabel: coords.label,
      tempMin: Math.round(daily.temperature_2m_min?.[0] ?? current.temperature_2m ?? 24),
      tempMax: Math.round(daily.temperature_2m_max?.[0] ?? current.temperature_2m ?? 30),
      humidity: Math.round(current.relative_humidity_2m ?? 70),
      precipitationSum: Number((daily.precipitation_sum?.[0] ?? current.precipitation ?? 0).toFixed(1)),
      rainProbability: Math.round(daily.precipitation_probability_max?.[0] ?? 0),
      weatherCode,
      description: describeWmoCode(weatherCode),
    }
  } catch (err) {
    console.warn('[CareAgent] Open-Meteo weather fetch failed:', err.message)
    return null
  }
}

/**
 * Kết hợp cẩm nang chăm sóc AetherPlant + thời tiết thực tế để quyết định lịch tưới.
 */
function evaluateCareWithWeather({ profile, baseIntervalDays, weather }) {
  const interval = Math.max(1, Number(baseIntervalDays || profile?.intervalDays || 3))
  const group = profile?.group || 'Trong nhà'

  if (!weather) {
    return {
      shouldSkipToday: false,
      nextIntervalDays: interval,
      advice: `Hôm nay đến lịch chăm sóc cây ${profile.name}. ${profile.wateringSummary} Nhớ chạm tay kiểm tra 2–3cm lớp đất mặt trước khi tưới nhé!`,
      weatherNote: 'Lịch chuẩn theo cẩm nang AetherPlant',
    }
  }

  const isRainy = weather.precipitationSum >= 2 || weather.rainProbability >= 70
  const isHumid = weather.humidity >= 85
  const isHotDry = weather.tempMax >= 34 || weather.humidity <= 48

  if (isRainy) {
    if (group === 'Ngoài trời') {
      const delayDays = weather.precipitationSum >= 10 ? 2 : 1
      return {
        shouldSkipToday: true,
        nextIntervalDays: delayDays,
        advice: `Khu vực ${weather.locationLabel} hôm nay dự báo mưa (${weather.precipitationSum}mm, xác suất ${weather.rainProbability}%). Cây ngoài trời tạm hoãn tưới hôm nay, kiểm tra lỗ thoát nước đáy chậu để tránh ngập úng.`,
        weatherNote: `${weather.description} (${weather.rainProbability}% mưa) — hoãn tưới +${delayDays} ngày`,
      }
    }

    if (group === 'Sen đá / Xương rồng') {
      return {
        shouldSkipToday: true,
        nextIntervalDays: 2,
        advice: `Trời tại ${weather.locationLabel} có mưa và độ ẩm ${weather.humidity}%. Tuyệt đối tránh để nước mưa tạt trực tiếp vào ngọn lá; dời lịch tưới thêm 2 ngày cho bầu đất khô hẳn.`,
        weatherNote: `${weather.description}, ẩm ${weather.humidity}% — dời tưới +2 ngày`,
      }
    }

    if (isHumid) {
      return {
        shouldSkipToday: true,
        nextIntervalDays: 2,
        advice: `Trời tại ${weather.locationLabel} mưa ẩm (độ ẩm ${weather.humidity}%). Theo quy tắc trời nồm ẩm, chạm tay kiểm tra 2cm đất — nếu đất còn mát ẩm hãy giãn lịch tưới thêm 2 ngày.`,
        weatherNote: `Mưa ẩm ${weather.humidity}% — giãn lịch +2 ngày`,
      }
    }
  }

  if (isHumid && (group === 'Trong nhà' || group === 'Sen đá / Xương rồng')) {
    return {
      shouldSkipToday: true,
      nextIntervalDays: 2,
      advice: `Độ ẩm không khí tại ${weather.locationLabel} hôm nay cao (${weather.humidity}%). Trời ẩm khiến đất lâu khô, bạn tạm giãn lịch tưới thêm 2 ngày và kiểm tra 2cm đất mặt trước khi tưới.`,
      weatherNote: `Độ ẩm cao ${weather.humidity}% — giãn lịch +2 ngày`,
    }
  }

  if (isHotDry) {
    if (group === 'Ngoài trời') {
      return {
        shouldSkipToday: false,
        nextIntervalDays: 1,
        advice: `Thời tiết ${weather.locationLabel} hôm nay nắng nóng/khô (${weather.tempMax}°C, ẩm ${weather.humidity}%). Hãy tưới đẫm vào sáng sớm (06:00–09:00) và kiểm tra đất bổ sung vào chiều mát (16:30–18:00).`,
        weatherNote: `Nắng nóng ${weather.tempMax}°C — nhắc tưới sáng & kiểm tra chiều`,
      }
    }

    const shorter = Math.max(2, interval - 1)
    const mistTip = profile.sprayLeaves
      ? 'Có thể phun sương nhẹ lên lá nếu đặt trong phòng điều hòa khô.'
      : 'Không phun sương lên thân/nách lá; chỉ tưới vừa đủ vào đất quanh gốc.'
    return {
      shouldSkipToday: false,
      nextIntervalDays: shorter,
      advice: `Hôm nay ${weather.locationLabel} khá nóng/khô (${weather.tempMax}°C, ẩm ${weather.humidity}%). Đến lịch kiểm tra đất 2cm và tưới cho ${profile.name}. ${mistTip}`,
      weatherNote: `Nóng/khô ${weather.tempMax}°C — rút ngắn chu kỳ còn ${shorter} ngày`,
    }
  }

  return {
    shouldSkipToday: false,
    nextIntervalDays: interval,
    advice: `Thời tiết ${weather.locationLabel} hôm nay dịu nhẹ (${weather.tempMin}°C–${weather.tempMax}°C, ẩm ${weather.humidity}%). Đến lịch tưới cho ${profile.name}: ${profile.wateringSummary}`,
    weatherNote: `${weather.description} (${weather.tempMin}–${weather.tempMax}°C) — lịch chuẩn ${interval} ngày`,
  }
}

async function getOrderCareProfiles(orderId) {
  const itemsRes = await query(
    `SELECT s.id, s.ten_san_pham, s.ma_sku, s.huong_dan_cham_soc, dm.ten_danh_muc
     FROM ChiTietDonHang c
     INNER JOIN SanPham s ON s.id = c.id_san_pham
     LEFT JOIN DanhMuc dm ON dm.id = s.id_danh_muc
     WHERE c.id_don_hang = @orderId`,
    { orderId }
  )

  const profiles = []
  for (const prod of itemsRes.recordset || []) {
    const profile = resolvePlantCareProfile(prod)
    if (profile) {
      profiles.push({ product: prod, profile })
    }
  }
  return profiles
}

function isOrderPaymentEligible(order) {
  if (!order) return false
  if (order.phuong_thuc_thanh_toan === 'Chuyển khoản') {
    return String(order.PaymentStatus || '').trim().toUpperCase() === 'PAID'
  }
  return (
    order.trang_thai_don_hang !== 'Đã hủy' &&
    order.trang_thai_don_hang !== 'Thanh toán thất bại'
  )
}

/**
 * Tạo lịch chăm sóc cây & gửi cẩm nang cho 1 đơn hàng khi khách bật thông báo.
 */
async function setupCareForOrder({ orderId, sendGuideNow = true, startFromTodayOffsetDays = null }) {
  const orderRes = await query(
    `SELECT d.id, d.id_nguoi_dung, d.dia_chi_giao_hang, d.trang_thai_don_hang,
            d.phuong_thuc_thanh_toan, d.PaymentStatus, d.nhan_thong_bao_cham_soc,
            n.email, n.ho_ten
     FROM DonHang d
     INNER JOIN NguoiDung n ON n.id = d.id_nguoi_dung
     WHERE d.id = @orderId`,
    { orderId }
  )

  if (!orderRes.recordset.length) {
    return { created: 0, reason: 'Không tìm thấy đơn hàng' }
  }

  const order = orderRes.recordset[0]
  if (!isOrderPaymentEligible(order)) {
    return { created: 0, skipped: true, reason: 'Đơn hàng chưa thanh toán thành công' }
  }
  if (!order.email) {
    return { created: 0, reason: 'Tài khoản chưa có email' }
  }

  const orderProfiles = await getOrderCareProfiles(orderId)

  const delivery = calculateEstimatedDelivery(order.dia_chi_giao_hang)
  const todayStr = getTodayVNDateStr()
  const offsetDays =
    startFromTodayOffsetDays !== null
      ? Number(startFromTodayOffsetDays)
      : order.trang_thai_don_hang === 'Đã giao'
        ? 1
        : delivery.days
  const startDateStr = addDaysToDateStr(todayStr, Math.max(1, offsetDays))

  const careItemsForEmail = []
  let createdCount = 0

  for (const { product: prod, profile } of orderProfiles) {

    await query(
      `INSERT INTO LichChamSocCay (
        id_don_hang, id_nguoi_dung, id_san_pham, ten_san_pham, ma_sku, nhom_cay,
        email_nhan, dia_chi_giao_hang, tan_suat_ngay, ngay_bat_dau, ngay_nhac_tiep_theo, trang_thai
      ) VALUES (
        @orderId, @userId, @productId, @name, @sku, @group,
        @email, @address, @intervalDays, @startDate, @nextDate, 1
      )
      ON DUPLICATE KEY UPDATE
        trang_thai = 1,
        email_nhan = VALUES(email_nhan),
        dia_chi_giao_hang = VALUES(dia_chi_giao_hang),
        ngay_nhac_tiep_theo = IF(lan_nhac_cuoi IS NULL, VALUES(ngay_nhac_tiep_theo), ngay_nhac_tiep_theo)`,
      {
        orderId: order.id,
        userId: order.id_nguoi_dung,
        productId: prod.id,
        name: prod.ten_san_pham,
        sku: profile.sku,
        group: profile.group,
        email: order.email,
        address: order.dia_chi_giao_hang,
        intervalDays: profile.intervalDays,
        startDate: startDateStr,
        nextDate: startDateStr,
      }
    )

    createdCount += 1
    careItemsForEmail.push(profile)
  }

  let emailResult = null
  if (sendGuideNow && careItemsForEmail.length > 0) {
    emailResult = await sendPlantCareGuideEmail({
      toEmail: order.email,
      customerName: order.ho_ten,
      orderId: order.id,
      address: order.dia_chi_giao_hang,
      careItems: careItemsForEmail,
      startDateFormatted: formatDateVN(startDateStr),
    })

    try {
      await query(
        `INSERT INTO ThongBao (id_nguoi_dung, tieu_de, noi_dung, loai, ngay_tao)
         VALUES (@userId, @tieuDe, @noiDung, 'HeThong', UTC_TIMESTAMP())`,
        {
          userId: order.id_nguoi_dung,
          tieuDe: `Đã bật trợ lý chăm sóc cây (Đơn #${order.id})`,
          noiDung: `Đã gửi cẩm nang chăm sóc ${careItemsForEmail.map((i) => i.name).join(', ')} tới ${order.email}. Lịch nhắc tưới tự động theo thời tiết bắt đầu từ ${formatDateVN(startDateStr)}.`,
        }
      )
    } catch (notifErr) {
      console.error('[CareAgent] Lỗi tạo thông báo bật lịch:', notifErr.message)
    }
  }

  return {
    created: createdCount,
    startDate: startDateStr,
    startDateFormatted: formatDateVN(startDateStr),
    emailResult,
  }
}

/**
 * Kích hoạt lại ngày bắt đầu khi đơn hàng chuyển sang 'Đã giao'.
 */
async function activateCareOnDelivered(orderId) {
  const orderRes = await query(
    `SELECT id, nhan_thong_bao_cham_soc, phuong_thuc_thanh_toan, PaymentStatus, trang_thai_don_hang
     FROM DonHang WHERE id = @orderId`,
    { orderId }
  )
  const order = orderRes.recordset[0]
  if (!order || !order.nhan_thong_bao_cham_soc || !isOrderPaymentEligible(order)) {
    return
  }

  const existing = await query(
    `SELECT COUNT(*) AS cnt FROM LichChamSocCay WHERE id_don_hang = @orderId`,
    { orderId }
  )

  const tomorrow = addDaysToDateStr(getTodayVNDateStr(), 1)
  if (!existing.recordset[0] || Number(existing.recordset[0].cnt) === 0) {
    await setupCareForOrder({ orderId, sendGuideNow: true, startFromTodayOffsetDays: 1 })
    return
  }

  await query(
    `UPDATE LichChamSocCay
     SET ngay_bat_dau = @tomorrow,
         ngay_nhac_tiep_theo = @tomorrow
     WHERE id_don_hang = @orderId
       AND trang_thai = 1
       AND lan_nhac_cuoi IS NULL`,
    { orderId, tomorrow }
  )
}

/**
 * Chạy Agent kiểm tra thời tiết & gửi Gmail nhắc chăm sóc cây.
 */
async function runDailyPlantCareAgent({ scheduleId = null, onlyUserId = null, forceRun = false } = {}) {
  const todayStr = getTodayVNDateStr()
  const conditions = [
    'l.trang_thai = 1',
    "d.trang_thai_don_hang NOT IN ('Chờ thanh toán', 'Đã hủy', 'Thanh toán thất bại')",
    "(d.phuong_thuc_thanh_toan <> 'Chuyển khoản' OR UPPER(COALESCE(d.PaymentStatus, '')) = 'PAID')",
  ]
  const params = { today: todayStr }

  if (scheduleId) {
    conditions.push('l.id = @scheduleId')
    params.scheduleId = scheduleId
  }
  if (onlyUserId) {
    conditions.push('l.id_nguoi_dung = @onlyUserId')
    params.onlyUserId = onlyUserId
  }
  if (!forceRun) {
    conditions.push('l.ngay_nhac_tiep_theo <= @today')
    conditions.push('(l.lan_nhac_cuoi IS NULL OR l.lan_nhac_cuoi < @today)')
  }

  const rowsRes = await query(
    `SELECT l.*, n.ho_ten, s.huong_dan_cham_soc, dm.ten_danh_muc
     FROM LichChamSocCay l
     INNER JOIN DonHang d ON d.id = l.id_don_hang
     INNER JOIN NguoiDung n ON n.id = l.id_nguoi_dung
     LEFT JOIN SanPham s ON s.id = l.id_san_pham
     LEFT JOIN DanhMuc dm ON dm.id = s.id_danh_muc
     WHERE ${conditions.join(' AND ')}
     ORDER BY l.id_nguoi_dung ASC, l.id ASC`,
    params
  )

  const rows = rowsRes.recordset || []
  if (!rows.length) {
    return { processed: 0, emailsSent: 0, details: [] }
  }

  // Nhóm theo (email_nhan, dia_chi_giao_hang) để 1 khách ở 1 địa chỉ nhận 1 Gmail gộp gọn gàng
  const weatherCache = new Map()
  const grouped = new Map()

  for (const row of rows) {
    const addrKey = String(row.dia_chi_giao_hang || '').trim().toLowerCase()
    if (!weatherCache.has(addrKey)) {
      weatherCache.set(addrKey, await getWeatherForAddress(row.dia_chi_giao_hang))
    }
    const weather = weatherCache.get(addrKey)

    const profile =
      resolvePlantCareProfile({
        ten_san_pham: row.ten_san_pham,
        ma_sku: row.ma_sku,
        huong_dan_cham_soc: row.huong_dan_cham_soc,
        ten_danh_muc: row.ten_danh_muc,
      }) || PLANT_PROFILES_BY_SKU['IN-001']

    const evalRes = evaluateCareWithWeather({
      profile,
      baseIntervalDays: row.tan_suat_ngay,
      weather,
    })

    const nextDateStr = addDaysToDateStr(todayStr, evalRes.nextIntervalDays)
    const groupKey = `${row.id_nguoi_dung}::${row.email_nhan}::${addrKey}`

    if (!grouped.has(groupKey)) {
      grouped.set(groupKey, {
        userId: row.id_nguoi_dung,
        customerName: row.ho_ten,
        toEmail: row.email_nhan,
        address: row.dia_chi_giao_hang,
        weather,
        items: [],
      })
    }

    grouped.get(groupKey).items.push({
      scheduleId: row.id,
      orderId: row.id_don_hang,
      tenSanPham: row.ten_san_pham,
      shouldSkipToday: evalRes.shouldSkipToday,
      advice: evalRes.advice,
      weatherNote: evalRes.weatherNote,
      nextDateStr,
      nextDateFormatted: formatDateVN(nextDateStr),
    })
  }

  let emailsSent = 0
  const details = []

  for (const group of grouped.values()) {
    const emailRes = await sendDailyPlantCareReminderEmail({
      toEmail: group.toEmail,
      customerName: group.customerName,
      address: group.address,
      weather: group.weather,
      reminders: group.items,
    })

    if (emailRes?.sent) emailsSent += 1

    for (const item of group.items) {
      if (forceRun) {
        await query(
          `UPDATE LichChamSocCay SET ghi_chu_thoi_tiet = @note WHERE id = @id`,
          { note: item.weatherNote, id: item.scheduleId }
        )
      } else {
        await query(
          `UPDATE LichChamSocCay
           SET lan_nhac_cuoi = @today,
               ngay_nhac_tiep_theo = @nextDate,
               ghi_chu_thoi_tiet = @note
           WHERE id = @id`,
          {
            today: todayStr,
            nextDate: item.nextDateStr,
            note: item.weatherNote,
            id: item.scheduleId,
          }
        )
      }
      details.push({
        scheduleId: item.scheduleId,
        orderId: item.orderId,
        tenSanPham: item.tenSanPham,
        weather: group.weather,
        advice: item.advice,
        weatherNote: item.weatherNote,
        emailResult: emailRes,
      })
    }

    try {
      const summaryNames = group.items.map((i) => i.tenSanPham).join(', ')
      await query(
        `INSERT INTO ThongBao (id_nguoi_dung, tieu_de, noi_dung, loai, ngay_tao)
         VALUES (@userId, @tieuDe, @noiDung, 'HeThong', UTC_TIMESTAMP())`,
        {
          userId: group.userId,
          tieuDe: `Nhắc chăm sóc cây hôm nay (${group.items.length} cây)`,
          noiDung: `${group.weather ? `[${group.weather.locationLabel}: ${group.weather.description}, ${group.weather.tempMax}°C] ` : ''}${summaryNames} — ${group.items[0].advice}`,
        }
      )
    } catch (notifErr) {
      console.error('[CareAgent] Lỗi ghi ThongBao:', notifErr.message)
    }
  }

  return {
    processed: rows.length,
    emailsSent,
    details,
  }
}

let schedulerTimer = null
let isAgentRunning = false
let lastAutoRunDate = null

/**
 * Khởi động Agent tự động kiểm tra lịch chăm sóc cây mỗi sáng lúc 07:00 (giờ VN).
 */
function startPlantCareScheduler() {
  if (schedulerTimer) return

  const targetHour = Math.min(Math.max(parseInt(process.env.CARE_CRON_HOUR, 10) || 7, 0), 23)

  const tick = async () => {
    if (isAgentRunning) return
    const nowVN = getCurrentVNTimeParts()
    if (nowVN.hour < targetHour) return
    if (lastAutoRunDate === nowVN.dateStr) return

    isAgentRunning = true
    try {
      const res = await runDailyPlantCareAgent()
      lastAutoRunDate = nowVN.dateStr
      if (res.processed > 0) {
        console.log(
          `🌿 [CareAgent] Đã xử lý ${res.processed} lịch chăm sóc cây, gửi ${res.emailsSent} email nhắc lúc ${nowVN.dateStr} ${String(nowVN.hour).padStart(2, '0')}:${String(nowVN.minute).padStart(2, '0')} VN.`
        )
      }
    } catch (err) {
      console.error('❌ [CareAgent] Scheduler error:', err.message)
    } finally {
      isAgentRunning = false
    }
  }

  // Kiểm tra mỗi 60 giây
  schedulerTimer = setInterval(tick, 60 * 1000)
  if (typeof schedulerTimer.unref === 'function') schedulerTimer.unref()
  console.log(`🌱 [CareAgent] Trợ lý nhắc chăm sóc cây tự động đã bật (chạy hàng ngày từ ${String(targetHour).padStart(2, '0')}:00 giờ VN).`)
}

module.exports = {
  resolvePlantCareProfile,
  getOrderCareProfiles,
  isOrderPaymentEligible,
  getWeatherForAddress,
  evaluateCareWithWeather,
  setupCareForOrder,
  activateCareOnDelivered,
  runDailyPlantCareAgent,
  startPlantCareScheduler,
}
