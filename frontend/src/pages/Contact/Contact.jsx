import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { API_BASE } from '../../config'
import { useAuth } from '../../context/AuthContext'
import Icon from '../../components/Icon/Icon'

const Contact = () => {
  const { currentUser } = useAuth()

  const [formData, setFormData] = useState({
    ho_ten: '',
    email: '',
    tin_nhan: '',
    so_sao: 5,
  })
  const [topic, setTopic] = useState('tu-van')
  const [skuCode, setSkuCode] = useState('')
  const [status, setStatus] = useState({ type: '', message: '' })
  const [loading, setLoading] = useState(false)
  const [showSuccess, setShowSuccess] = useState(false)

  useEffect(() => {
    if (currentUser) {
      setFormData((prev) => ({
        ...prev,
        ho_ten: currentUser.ho_ten || '',
        email: currentUser.email || '',
      }))
    }
  }, [currentUser])

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.id]: e.target.value })
  }

  const handleRatingChange = (rating) => {
    setFormData({ ...formData, so_sao: rating })
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setLoading(true)
    setStatus({ type: '', message: '' })

    const topicLabels = {
      'tu-van': 'Tư vấn chọn cây',
      'cham-soc': 'Hỗ trợ chăm sóc cây',
      'khieu-nai': 'Khiếu nại / Đổi trả đơn hàng',
      'cong-trinh': 'Đặt cây công trình số lượng lớn',
    }
    const prefix = [
      `[Chủ đề: ${topicLabels[topic] || topic}]`,
      skuCode.trim() ? `[Mã SKU/Đơn: ${skuCode.trim()}]` : '',
    ]
      .filter(Boolean)
      .join(' ')

    const payload = {
      ...formData,
      tin_nhan: prefix ? `${prefix}\n${formData.tin_nhan}` : formData.tin_nhan,
    }

    try {
      const response = await fetch(`${API_BASE}/contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      const data = await response.json()

      if (data.success) {
        setShowSuccess(true)
        setFormData({
          ho_ten: currentUser ? currentUser.ho_ten || '' : '',
          email: currentUser ? currentUser.email || '' : '',
          tin_nhan: '',
          so_sao: 5,
        })
        setSkuCode('')
        setTimeout(() => setShowSuccess(false), 5000)
      } else {
        setStatus({ type: 'error', message: data.message || 'Gửi tin nhắn thất bại.' })
      }
    } catch {
      setStatus({
        type: 'error',
        message: 'Không thể kết nối đến máy chủ. Vui lòng thử lại sau.',
      })
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="flex-1">
      <div className="max-w-7xl mx-auto px-gutter-md lg:px-page-margin py-8 lg:py-12 flex flex-col gap-10">
        {/* 1. Page Header */}
        <section
          aria-labelledby="heading-contact"
          className="flex flex-col gap-3 pb-6 border-b border-outline-variant"
        >
          <nav aria-label="Đường dẫn">
            <ol className="flex items-center gap-2 text-body-md font-body text-on-surface-variant">
              <li>
                <Link to="/" className="hover:text-primary transition-colors">
                  Trang chủ
                </Link>
              </li>
              <li aria-hidden="true">&gt;</li>
              <li aria-current="page">
                <span className="font-label text-label-lg text-primary">Liên hệ</span>
              </li>
            </ol>
          </nav>

          <h1
            id="heading-contact"
            className="font-display text-display-lg-mobile lg:text-display-lg text-primary text-balance"
          >
            Liên Hệ Với Aether Plant Shop
          </h1>
          <p className="font-body text-body-lg text-on-surface-variant max-w-2xl text-pretty">
            Đội ngũ kỹ sư nông nghiệp &amp; tư vấn không gian xanh luôn sẵn sàng hỗ trợ bạn.
          </p>
        </section>

        {/* Split 2-Column Main Section */}
        <section
          aria-label="Thông tin và biểu mẫu liên hệ"
          className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start"
        >
          {/* 2. Left Column — Store Information Cards */}
          <div className="lg:col-span-5 flex flex-col gap-4">
            <div>
              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-secondary-container text-on-secondary-container font-label text-label-md">
                <Icon name="schedule" className="text-[16px]" />
                <span>Phản hồi trong vòng 15 phút giờ hành chính</span>
              </span>
            </div>

            <article className="bg-surface-container-lowest border border-outline-variant rounded-xl p-5 flex items-start gap-4">
              <span className="w-11 h-11 rounded-full bg-secondary-container text-on-secondary-container flex items-center justify-center shrink-0">
                <Icon name="storefront" className="text-[22px]" />
              </span>
              <div className="flex flex-col gap-1">
                <h2 className="font-title text-title-md text-on-surface">
                  Vườn Ươm &amp; Showroom
                </h2>
                <p className="font-body text-body-md text-on-surface-variant">
                  142 Thảo Điền, Phường Thảo Điền, TP. Thủ Đức, TP. Hồ Chí Minh
                </p>
                <span className="font-label text-label-md text-secondary pt-1">
                  Giờ mở cửa: 08:30 – 20:30 hàng ngày
                </span>
              </div>
            </article>

            <article className="bg-surface-container-lowest border border-outline-variant rounded-xl p-5 flex items-center justify-between gap-4">
              <div className="flex items-start gap-4">
                <span className="w-11 h-11 rounded-full bg-tertiary-container text-on-tertiary-container flex items-center justify-center shrink-0">
                  <Icon name="call" className="text-[22px]" />
                </span>
                <div className="flex flex-col gap-1">
                  <h2 className="font-title text-title-md text-on-surface">
                    Hotline Tư Vấn Nhanh
                  </h2>
                  <span className="font-title text-title-lg text-primary tabular-nums">
                    0909 450 280
                  </span>
                </div>
              </div>
              <a
                href="tel:0909450280"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-primary text-on-primary hover:bg-secondary transition-colors shrink-0 font-label text-label-lg"
              >
                <Icon name="phone_in_talk" className="text-[16px]" />
                <span>Gọi Ngay</span>
              </a>
            </article>

            <article className="bg-surface-container-lowest border border-outline-variant rounded-xl p-5 flex items-start gap-4">
              <span className="w-11 h-11 rounded-full bg-secondary-container text-on-secondary-container flex items-center justify-center shrink-0">
                <Icon name="mail" className="text-[22px]" />
              </span>
              <div className="flex flex-col gap-1">
                <h2 className="font-title text-title-md text-on-surface">Email Hỗ Trợ</h2>
                <a
                  href="mailto:hello@aetherplant.vn"
                  className="font-body text-body-md text-primary hover:underline"
                >
                  hello@aetherplant.vn
                </a>
                <span className="font-body text-body-md text-on-surface-variant">
                  Hợp tác dự án cảnh quan &amp; hóa đơn doanh nghiệp
                </span>
              </div>
            </article>

            <article className="bg-surface-container-lowest border border-outline-variant rounded-xl p-5 flex flex-col gap-3">
              <h2 className="font-title text-title-md text-on-surface">Kênh Kết Nối</h2>
              <div className="flex flex-wrap items-center gap-2.5">
                {[
                  { label: 'Zalo', icon: 'chat_bubble' },
                  { label: 'Facebook', icon: 'public' },
                  { label: 'Instagram', icon: 'photo_camera' },
                  { label: 'TikTok', icon: 'play_circle' },
                ].map((ch) => (
                  <button
                    key={ch.label}
                    type="button"
                    onClick={() => window.dispatchEvent(new Event('open-chatbot'))}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-outline-variant bg-surface-container-low text-on-surface hover:border-primary hover:bg-secondary-container transition-colors font-label text-label-md"
                  >
                    <Icon name={ch.icon} className="text-[18px] text-primary" />
                    <span>{ch.label}</span>
                  </button>
                ))}
              </div>
            </article>

            <article className="bg-secondary-container/60 border border-outline-variant rounded-xl p-5 flex flex-col gap-3">
              <div className="flex items-start gap-4">
                <div className="w-11 h-11 rounded-full bg-primary text-on-primary flex items-center justify-center shrink-0">
                  <Icon name="support_agent" className="text-[22px]" />
                </div>
                <div className="flex flex-col gap-1">
                  <h2 className="font-title text-title-md text-on-surface">
                    Chat Với Chúng Tôi
                  </h2>
                  <p className="font-body text-body-md text-on-surface-variant">
                    Nhắn tin trực tiếp 1-1 với nhân viên chăm sóc khách hàng để được hỗ trợ đơn hàng và tư vấn cây cảnh.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => window.dispatchEvent(new Event('open-support-chat'))}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-primary text-on-primary hover:opacity-95 transition-opacity font-label text-label-md font-semibold cursor-pointer"
              >
                <Icon name="chat" className="text-[19px]" />
                <span>Mở chat với CSKH</span>
              </button>
            </article>
          </div>

          {/* 3. Right Column — Contact Form Card */}
          <div className="lg:col-span-7">
            <div className="bg-surface-container-lowest border border-outline-variant rounded-xl p-6 sm:p-8 flex flex-col gap-6">
              <h2 className="font-headline text-headline-md text-on-surface">
                Gửi Lời Nhắn Cho Chúng Tôi
              </h2>

              {status.message && (
                <div className="p-3.5 rounded-lg bg-error-container text-on-error-container font-body text-body-md border border-error/20">
                  {status.message}
                </div>
              )}

              <form id="contact-form" onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="ho_ten" className="font-label text-label-lg text-on-surface">
                    Họ và tên *
                  </label>
                  <input
                    id="ho_ten"
                    type="text"
                    required
                    placeholder="Nhập họ và tên của bạn"
                    value={formData.ho_ten}
                    onChange={handleChange}
                    className="rounded-[8px] border border-outline-variant bg-surface text-body-md text-on-surface px-3.5 py-2.5 focus:border-primary focus:ring-primary"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="email" className="font-label text-label-lg text-on-surface">
                    Email *
                  </label>
                  <input
                    id="email"
                    type="email"
                    required
                    placeholder="example@gmail.com"
                    value={formData.email}
                    onChange={handleChange}
                    className="rounded-[8px] border border-outline-variant bg-surface text-body-md text-on-surface px-3.5 py-2.5 focus:border-primary focus:ring-primary"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="contact-topic" className="font-label text-label-lg text-on-surface">
                    Chủ đề liên hệ
                  </label>
                  <select
                    id="contact-topic"
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    className="rounded-[8px] border border-outline-variant bg-surface text-body-md text-on-surface px-3.5 py-2.5 focus:border-primary focus:ring-primary"
                  >
                    <option value="tu-van">Tư vấn chọn cây</option>
                    <option value="cham-soc">Hỗ trợ chăm sóc cây</option>
                    <option value="khieu-nai">Khiếu nại/Đổi trả đơn hàng</option>
                    <option value="cong-trinh">Đặt cây công trình số lượng lớn</option>
                  </select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="contact-sku" className="font-label text-label-lg text-on-surface">
                    Mã đơn hàng hoặc SKU (nếu có)
                  </label>
                  <input
                    id="contact-sku"
                    type="text"
                    value={skuCode}
                    onChange={(e) => setSkuCode(e.target.value)}
                    placeholder="VD: IN-001, DH-102..."
                    className="rounded-[8px] border border-outline-variant bg-surface text-body-md text-on-surface px-3.5 py-2.5 focus:border-primary focus:ring-primary"
                  />
                </div>

                <div className="sm:col-span-2 flex flex-col gap-1.5">
                  <label htmlFor="tin_nhan" className="font-label text-label-lg text-on-surface">
                    Nội dung chi tiết *
                  </label>
                  <textarea
                    id="tin_nhan"
                    rows={4}
                    required
                    placeholder="Mô tả không gian đặt cây, ánh sáng hoặc tình trạng lá cần kỹ sư tư vấn..."
                    value={formData.tin_nhan}
                    onChange={handleChange}
                    className="rounded-[8px] border border-outline-variant bg-surface text-body-md text-on-surface px-3.5 py-2.5 focus:border-primary focus:ring-primary"
                  />
                </div>

                <div className="sm:col-span-2 flex flex-col gap-2">
                  <span className="font-label text-label-lg text-on-surface">
                    Đánh giá trải nghiệm của bạn
                  </span>
                  <div className="flex items-center gap-2">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        aria-label={`${star} sao`}
                        onClick={() => handleRatingChange(star)}
                        className={`p-0.5 transition-colors ${
                          formData.so_sao >= star ? 'text-amber-500' : 'text-outline-variant'
                        }`}
                      >
                        <Icon name="star" className="text-[24px]" />
                      </button>
                    ))}
                    <span className="font-label text-label-md text-on-surface-variant ml-1">
                      ({formData.so_sao}/5 sao)
                    </span>
                  </div>
                </div>

                <div className="sm:col-span-2 pt-2">
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full inline-flex items-center justify-center gap-2 px-6 py-4 rounded-full bg-primary text-on-primary hover:bg-secondary disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-colors font-label text-label-lg"
                  >
                    <span>{loading ? 'Đang gửi...' : 'Gửi Tin Nhắn'}</span>
                    {!loading && <Icon name="send" className="text-[18px]" />}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </section>

        {/* 4. Bottom Full-Width Section: Map Preview + Notes */}
        <section
          aria-labelledby="heading-map"
          className="bg-surface-container-low border border-outline-variant rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12"
        >
          <div className="lg:col-span-8 relative min-h-[280px] sm:min-h-[320px] bg-secondary-container overflow-hidden flex items-center justify-center">
            <svg
              aria-hidden="true"
              viewBox="0 0 800 360"
              preserveAspectRatio="xMidYMid slice"
              className="absolute inset-0 w-full h-full text-primary"
            >
              <rect width="800" height="360" fill="#EBF3EC" />
              <path
                d="M0 90H800M0 185H800M0 280H800M140 0V360M330 0V360M520 0V360M690 0V360"
                stroke="#C1C8C2"
                strokeWidth="2"
              />
              <path
                d="M80 360C120 260 220 220 380 185C540 150 660 110 760 0"
                stroke="#FFFFFF"
                strokeWidth="14"
                fill="none"
              />
              <path
                d="M0 150C180 130 340 240 520 260C640 272 720 240 800 210"
                stroke="#FFFFFF"
                strokeWidth="10"
                fill="none"
              />
              <circle cx="400" cy="175" r="56" fill="#C1ECD4" opacity="0.55" />
            </svg>

            <div className="relative z-10 flex flex-col items-center gap-2">
              <div className="px-4 py-2 rounded-full bg-surface-container-lowest border border-primary shadow-md flex items-center gap-2">
                <span className="w-3 h-3 rounded-full bg-tertiary" />
                <span className="font-label text-label-lg text-primary">
                  Aether Plant Shop · 142 Thảo Điền
                </span>
              </div>
              <span className="w-10 h-10 rounded-full bg-primary text-on-primary flex items-center justify-center shadow-lg">
                <Icon name="location_on" className="text-[22px]" />
              </span>
            </div>
          </div>

          <div className="lg:col-span-4 p-6 sm:p-8 flex flex-col justify-center gap-5 bg-surface-container-lowest border-t lg:border-t-0 lg:border-l border-outline-variant">
            <h2 id="heading-map" className="font-headline text-headline-md text-on-surface">
              Chỉ Đường &amp; Đón Khách
            </h2>

            <div className="flex flex-col gap-4">
              <div className="flex items-start gap-3">
                <Icon name="local_parking" className="text-primary text-[20px] mt-0.5 shrink-0" />
                <div className="flex flex-col gap-0.5">
                  <span className="font-label text-label-lg text-on-surface">
                    Bãi đậu xe rộng rãi
                  </span>
                  <span className="font-body text-body-md text-on-surface-variant">
                    Có chỗ đậu ô tô miễn phí trước sân vườn và khu vực để xe máy có bảo vệ.
                  </span>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <Icon name="local_shipping" className="text-secondary text-[20px] mt-0.5 shrink-0" />
                <div className="flex flex-col gap-0.5">
                  <span className="font-label text-label-lg text-on-surface">
                    Giao cây hỏa tốc nội thành
                  </span>
                  <span className="font-body text-body-md text-on-surface-variant">
                    Giao nhanh trong 2 giờ tại TP.HCM, hỗ trợ bưng bê và đặt cây tận vị trí.
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Success Modal */}
      {showSuccess && (
        <div
          onClick={() => setShowSuccess(false)}
          className="fixed inset-0 z-50 bg-charcoal/50 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-surface-container-lowest border border-outline-variant rounded-xl shadow-2xl p-8 text-center flex flex-col items-center gap-4"
          >
            <div className="w-16 h-16 rounded-full bg-secondary-container text-primary flex items-center justify-center">
              <Icon name="check_circle" className="text-[36px]" />
            </div>
            <h2 className="font-headline text-headline-md text-primary">Gửi thành công!</h2>
            <p className="font-body text-body-md text-on-surface">
              Cảm ơn bạn đã chia sẻ và liên hệ với Aether Plant Shop.
            </p>
            <p className="font-body text-body-md text-on-surface-variant">
              Chúng tôi đã ghi nhận tin nhắn và sẽ phản hồi sớm nhất có thể.
            </p>
            <button
              type="button"
              onClick={() => setShowSuccess(false)}
              className="mt-2 px-6 py-2.5 rounded-full bg-primary text-on-primary hover:bg-secondary font-label text-label-lg transition-colors"
            >
              Tuyệt vời
            </button>
          </div>
        </div>
      )}
    </main>
  )
}

export default Contact
