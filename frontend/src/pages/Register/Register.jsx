import { API_ORIGIN } from '../../config'
import { useState, useEffect } from 'react'
import { Link, useNavigate, useLocation } from 'react-router-dom'
import { FiEye, FiEyeOff, FiMail, FiLock, FiUser, FiShield } from 'react-icons/fi'
import { validateStrongPassword } from '../../utils/passwordPolicy'
import { showToast } from '../../components/Toast/Toast'
import '../Login/Auth.css'

function Register() {
  const navigate = useNavigate()
  const location = useLocation()
  const from = location.state?.from || '/'
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [otp, setOtp] = useState('')
  const [otpSending, setOtpSending] = useState(false)
  const [otpCountdown, setOtpCountdown] = useState(0)
  const [otpInfo, setOtpInfo] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (otpCountdown <= 0) return
    const timer = setTimeout(() => setOtpCountdown((c) => c - 1), 1000)
    return () => clearTimeout(timer)
  }, [otpCountdown])

  const handleSendOtp = async () => {
    const cleanEmail = email.trim()
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Vui lòng nhập địa chỉ Gmail hợp lệ trước khi gửi mã OTP!')
      return
    }
    setError(null)
    setOtpInfo('')
    setOtpSending(true)
    try {
      const response = await fetch(`${API_ORIGIN}/api/auth/send-register-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail, ho_ten: name.trim() }),
      })
      const data = await response.json()
      if (!response.ok) {
        throw new Error(data.message || 'Không thể gửi mã OTP!')
      }
      setOtpInfo(data.message)
      setOtpCountdown(60)
      showToast({
        type: 'success',
        title: 'Đã gửi mã OTP',
        message: data.message,
      })
    } catch (err) {
      setError(err.message)
    } finally {
      setOtpSending(false)
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!/^\d{6}$/.test(otp.trim())) {
      setError('Vui lòng nhập đúng mã OTP 6 số đã gửi về Gmail của bạn!')
      return
    }
    const pwError = validateStrongPassword(password)
    if (pwError) {
      setError(pwError)
      return
    }
    if (password !== confirmPassword) {
      setError('Mật khẩu xác nhận không khớp!')
      return
    }
    setError(null)
    setLoading(true)
    
    try {
      const response = await fetch(`${API_ORIGIN}/api/auth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          email: email.trim(),
          mat_khau: password,
          ho_ten: name.trim(),
          otp: otp.trim(),
        })
      })
      
      const data = await response.json()
      
      if (!response.ok) {
        throw new Error(data.message || data.error || 'Đăng ký thất bại')
      }
      
      showToast({
        type: 'success',
        title: 'Đăng ký thành công!',
        message: 'Tài khoản của bạn đã sẵn sàng. Mời bạn đăng nhập để tiếp tục.',
        duration: 4200,
      })
      navigate('/login', { state: { from, email: email.trim() } })
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="auth-page">
      {/* Left side - Form */}
      <div className="auth-page__form-side">
        {/* Logo */}
        <Link to="/" className="auth-page__logo">
          <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M12 2C6.48 2 2 6 2 10c0 3 2 5.5 5 7v5h10v-5c3-1.5 5-4 5-7 0-4-4.48-8-10-8z" />
            <path d="M12 2v10" />
            <path d="M8 6c2 2 6 2 8 0" />
          </svg>
          <span>Aether Plant Shop</span>
        </Link>

        <div className="auth-page__form-wrapper">
          <div className="auth-page__heading">
            <h1 className="auth-page__title">Tạo tài khoản</h1>
            <p className="auth-page__subtitle">Tham gia cộng đồng yêu cây xanh cùng Aether ngay hôm nay.</p>
            {error && <div style={{ color: '#d32f2f', background: '#ffebee', padding: '10px', borderRadius: '8px', marginTop: '15px', fontSize: '14px', border: '1px solid #ffcdd2' }}>{error}</div>}
          </div>

          <form className="auth-form" onSubmit={handleSubmit} id="register-form">
            {/* Full Name */}
            <div className="auth-form__group">
              <div className="auth-form__input-wrapper">
                <FiUser className="auth-form__input-icon" size={18} />
                <input
                  type="text"
                  id="register-name"
                  className="auth-form__input"
                  placeholder="Họ và tên"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  autoComplete="name"
                />
              </div>
            </div>

            {/* Email */}
            <div className="auth-form__group">
              <div className="auth-form__input-wrapper">
                <FiMail className="auth-form__input-icon" size={18} />
                <input
                  type="email"
                  id="register-email"
                  className="auth-form__input"
                  placeholder="Email (Gmail nhận mã xác thực OTP)"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoComplete="email"
                />
              </div>
            </div>

            {/* Gmail OTP Verification */}
            <div className="auth-form__group">
              <div style={{ display: 'flex', gap: '8px', alignItems: 'stretch' }}>
                <div className="auth-form__input-wrapper" style={{ flex: 1 }}>
                  <FiShield className="auth-form__input-icon" size={18} />
                  <input
                    type="text"
                    id="register-otp"
                    className="auth-form__input"
                    placeholder="Mã OTP 6 số từ Gmail"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    maxLength={6}
                    inputMode="numeric"
                    required
                    style={{ letterSpacing: otp ? '3px' : 'normal' }}
                  />
                </div>
                <button
                  type="button"
                  id="register-send-otp-btn"
                  onClick={handleSendOtp}
                  disabled={otpSending || otpCountdown > 0 || !email.trim()}
                  style={{
                    padding: '0 14px',
                    borderRadius: '10px',
                    border: '1px solid #1b4332',
                    background: otpCountdown > 0 ? '#e5e7eb' : '#1b4332',
                    color: otpCountdown > 0 ? '#4b5563' : '#fff',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: otpSending || otpCountdown > 0 || !email.trim() ? 'not-allowed' : 'pointer',
                    whiteSpace: 'nowrap',
                    opacity: otpSending || !email.trim() ? 0.65 : 1,
                  }}
                >
                  {otpSending
                    ? 'Đang gửi...'
                    : otpCountdown > 0
                      ? `Gửi lại (${otpCountdown}s)`
                      : 'Gửi mã OTP'}
                </button>
              </div>
              {otpInfo && (
                <p style={{ marginTop: '6px', fontSize: '12.5px', color: '#1b4332' }}>{otpInfo}</p>
              )}
            </div>

            {/* Password */}
            <div className="auth-form__group">
              <div className="auth-form__input-wrapper">
                <FiLock className="auth-form__input-icon" size={18} />
                <input
                  type={showPassword ? 'text' : 'password'}
                  id="register-password"
                  className="auth-form__input"
                  placeholder="Mật khẩu (> 12 ký tự, hoa, thường, số, ký tự đặc biệt)"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  className="auth-form__toggle-pw"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label="Hiển thị hoặc ẩn mật khẩu"
                >
                  {showPassword ? <FiEyeOff size={18} /> : <FiEye size={18} />}
                </button>
              </div>
            </div>

            {/* Confirm Password */}
            <div className="auth-form__group">
              <div className="auth-form__input-wrapper">
                <FiLock className="auth-form__input-icon" size={18} />
                <input
                  type={showConfirm ? 'text' : 'password'}
                  id="register-confirm-password"
                  className="auth-form__input"
                  placeholder="Xác nhận mật khẩu"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  className="auth-form__toggle-pw"
                  onClick={() => setShowConfirm(!showConfirm)}
                  aria-label="Hiển thị hoặc ẩn mật khẩu xác nhận"
                >
                  {showConfirm ? <FiEyeOff size={18} /> : <FiEye size={18} />}
                </button>
              </div>
            </div>

            {/* Submit */}
            <button type="submit" className="auth-form__submit" id="register-submit-btn" disabled={loading}>
              {loading ? 'Đang xử lý...' : 'Đăng ký'}
            </button>
          </form>

          {/* Switch to Login */}
          <p className="auth-page__switch">
            Đã có tài khoản?{' '}
            <Link to="/login" state={{ from }} className="auth-page__switch-link">Đăng nhập</Link>
          </p>
          <p className="auth-page__switch" style={{ marginTop: '10px' }}>
            <Link to="/" className="auth-page__switch-link">← Tiếp tục xem cửa hàng</Link>
          </p>
        </div>
      </div>

      {/* Right side - Decorative */}
      <div className="auth-page__decor-side auth-page__decor-side--register">
        <div className="auth-page__decor-content">
          {/* Concentric circles */}
          <div className="auth-page__circles">
            <div className="auth-page__circle auth-page__circle--1"></div>
            <div className="auth-page__circle auth-page__circle--2"></div>
            <div className="auth-page__circle auth-page__circle--3"></div>
          </div>
          {/* Center icon */}
          <div className="auth-page__decor-icon">
            <svg viewBox="0 0 80 80" width="80" height="80" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M40 70 C40 70 40 40 40 30 C40 15 55 10 55 25 C55 35 40 40 40 40" />
              <path d="M40 40 C40 40 25 35 25 25 C25 10 40 15 40 30" />
              <path d="M40 45 C40 45 55 50 60 40 C65 30 50 28 40 45" />
              <path d="M40 50 C40 50 25 55 20 45 C15 35 30 33 40 50" />
              <path d="M36 70 L44 70" />
            </svg>
          </div>
        </div>
      </div>
    </div>
  )
}

export default Register
