import { API_ORIGIN } from '../../config'
import { useState, useEffect, useRef, useCallback } from 'react'
import { Link, useNavigate, useLocation } from 'react-router-dom'
import { FiEye, FiEyeOff, FiMail, FiLock, FiShield } from 'react-icons/fi'
import { useAuth } from '../../context/AuthContext'
import { validateStrongPassword } from '../../utils/passwordPolicy'
import { showToast } from '../../components/Toast/Toast'
import './Auth.css'

const ENV_GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim()
const ENV_RECAPTCHA_SITE_KEY = (import.meta.env.VITE_RECAPTCHA_SITE_KEY || '').trim()

function loadRecaptchaScript() {
  return new Promise((resolve, reject) => {
    if (window.grecaptcha?.render) {
      resolve(window.grecaptcha)
      return
    }

    const waitReady = () => {
      let attempts = 0
      const timer = setInterval(() => {
        attempts += 1
        if (window.grecaptcha?.ready) {
          clearInterval(timer)
          window.grecaptcha.ready(() => resolve(window.grecaptcha))
        } else if (attempts >= 80) {
          clearInterval(timer)
          reject(new Error('Không thể tải Google reCAPTCHA. Vui lòng thử lại!'))
        }
      }, 100)
    }

    const existing = document.querySelector('script[data-recaptcha="v2"]')
    if (existing) {
      waitReady()
      return
    }

    const script = document.createElement('script')
    script.src = 'https://www.google.com/recaptcha/api.js?render=explicit&hl=vi'
    script.async = true
    script.defer = true
    script.dataset.recaptcha = 'v2'
    script.onload = waitReady
    script.onerror = () => reject(new Error('Không thể kết nối tới dịch vụ Google reCAPTCHA!'))
    document.head.appendChild(script)
  })
}

function loadGoogleIdentityScript() {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.oauth2) {
      resolve(window.google)
      return
    }

    const existingScript = document.querySelector('script[src="https://accounts.google.com/gsi/client"]')
    if (existingScript) {
      let attempts = 0
      const timer = setInterval(() => {
        attempts += 1
        if (window.google?.accounts?.oauth2) {
          clearInterval(timer)
          resolve(window.google)
        } else if (attempts >= 50) {
          clearInterval(timer)
          reject(new Error('Không thể tải Google Identity Services. Vui lòng thử lại!'))
        }
      }, 100)
      return
    }

    const script = document.createElement('script')
    script.src = 'https://accounts.google.com/gsi/client'
    script.async = true
    script.defer = true
    script.onload = () => {
      if (window.google?.accounts?.oauth2) {
        resolve(window.google)
      } else {
        reject(new Error('Google Identity Services không khả dụng trên trình duyệt này!'))
      }
    }
    script.onerror = () => reject(new Error('Không thể kết nối đến dịch vụ đăng nhập Google!'))
    document.head.appendChild(script)
  })
}

function Login() {
  const navigate = useNavigate()
  const location = useLocation()
  const from = location.state?.from || '/'
  const { login } = useAuth()
  const [email, setEmail] = useState(location.state?.email || '')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [googleLoading, setGoogleLoading] = useState(false)
  const [googleClientId, setGoogleClientId] = useState(ENV_GOOGLE_CLIENT_ID)
  const [recaptchaSiteKey, setRecaptchaSiteKey] = useState(ENV_RECAPTCHA_SITE_KEY)
  const [requiresCaptcha, setRequiresCaptcha] = useState(false)
  const [recaptchaToken, setRecaptchaToken] = useState('')
  const [recaptchaLoadError, setRecaptchaLoadError] = useState(null)
  const [error, setError] = useState(null)
  const [twoFactorStep, setTwoFactorStep] = useState(false)
  const [twoFactorMethod, setTwoFactorMethod] = useState('totp')
  const [tempToken, setTempToken] = useState('')
  const [otp, setOtp] = useState('')
  const recaptchaContainerRef = useRef(null)
  const recaptchaWidgetIdRef = useRef(null)

  const resetRecaptcha = useCallback(() => {
    setRecaptchaToken('')
    if (window.grecaptcha?.reset && recaptchaWidgetIdRef.current !== null) {
      try {
        window.grecaptcha.reset(recaptchaWidgetIdRef.current)
      } catch {
        // Ignore reset errors if widget was already unmounted
      }
    }
  }, [])

  useEffect(() => {
    let active = true
    if (!ENV_GOOGLE_CLIENT_ID) {
      fetch(`${API_ORIGIN}/api/auth/google-config`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (active && data?.clientId) {
            setGoogleClientId(data.clientId)
          }
        })
        .catch(() => {})
    }
    if (!ENV_RECAPTCHA_SITE_KEY) {
      fetch(`${API_ORIGIN}/api/auth/recaptcha-config`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (active && data?.siteKey) {
            setRecaptchaSiteKey(data.siteKey)
          }
        })
        .catch(() => {})
    }
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!requiresCaptcha || twoFactorStep || !recaptchaSiteKey) return
    const containerEl = recaptchaContainerRef.current
    if (!containerEl) return
    let cancelled = false
    setRecaptchaLoadError(null)

    loadRecaptchaScript()
      .then((grecaptcha) => {
        if (cancelled) return
        if (recaptchaWidgetIdRef.current !== null) return

        containerEl.innerHTML = ''
        recaptchaWidgetIdRef.current = grecaptcha.render(containerEl, {
          sitekey: recaptchaSiteKey,
          hl: 'vi',
          callback: (token) => {
            setRecaptchaToken(token || '')
            setError(null)
          },
          'expired-callback': () => {
            setRecaptchaToken('')
          },
          'error-callback': () => {
            setRecaptchaToken('')
            setRecaptchaLoadError('reCAPTCHA gặp sự cố, vui lòng thử tải lại trang.')
          },
        })
      })
      .catch((err) => {
        if (!cancelled) {
          setRecaptchaLoadError(err.message)
        }
      })

    return () => {
      cancelled = true
      recaptchaWidgetIdRef.current = null
      containerEl.innerHTML = ''
    }
  }, [requiresCaptcha, twoFactorStep, recaptchaSiteKey])

  const completeLogin = (data) => {
    login({ ...data.user, token: data.token })
    if (data.user.la_admin) {
      if (data.passwordExpired) {
        showToast({
          type: 'warning',
          title: 'Mật khẩu đã hết hạn',
          message: 'Mật khẩu quản trị của bạn đã quá hạn 90 ngày. Vui lòng đổi mật khẩu mới ngay!',
          duration: 6000,
        })
        navigate('/admin/config/accounts')
      } else {
        showToast({
          type: 'success',
          title: 'Đăng nhập thành công',
          message: `Chào mừng ${data.user.ho_ten || 'Admin'} quay trở lại!`,
        })
        navigate('/admin')
      }
    } else if (data.user.vai_tro === 'CSKH') {
      showToast({
        type: 'success',
        title: 'Đăng nhập thành công',
        message: `Chào mừng CSKH ${data.user.ho_ten || 'bạn'} quay trở lại!`,
      })
      navigate('/admin/chat')
    } else {
      showToast({
        type: 'success',
        title: 'Đăng nhập thành công',
        message: `Chào mừng ${data.user.ho_ten || 'bạn'} quay trở lại Aether!`,
      })
      navigate(from, { replace: true })
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError(null)

    if (requiresCaptcha && !recaptchaToken) {
      setError('Vui lòng tích vào ô "Tôi không phải người máy" để tiếp tục đăng nhập!')
      return
    }

    setLoading(true)

    try {
      const payload = {
        email,
        mat_khau: password,
      }
      if (requiresCaptcha) {
        payload.recaptchaToken = recaptchaToken
      }

      const response = await fetch(`${API_ORIGIN}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      })

      const data = await response.json()

      if (data.requiresCaptcha) {
        setRequiresCaptcha(true)
      }

      if (!response.ok) {
        if (requiresCaptcha || data.requiresCaptcha) {
          resetRecaptcha()
        }
        throw new Error(data.message || data.error || 'Đăng nhập thất bại')
      }

      setRequiresCaptcha(false)
      setRecaptchaToken('')

      if (data.requires2FA) {
        setTwoFactorStep(true)
        setTwoFactorMethod(data.twoFactorMethod || 'totp')
        setTempToken(data.tempToken)
        return
      }

      completeLogin(data)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  // ── Quên mật khẩu qua OTP Gmail ──
  const [forgotMode, setForgotMode] = useState(false)
  const [forgotOtpSent, setForgotOtpSent] = useState(false)
  const [forgotEmail, setForgotEmail] = useState('')
  const [forgotOtp, setForgotOtp] = useState('')
  const [forgotNewPw, setForgotNewPw] = useState('')
  const [forgotConfirmPw, setForgotConfirmPw] = useState('')
  const [forgotCountdown, setForgotCountdown] = useState(0)
  const [forgotInfo, setForgotInfo] = useState('')

  useEffect(() => {
    if (forgotCountdown <= 0) return
    const t = setTimeout(() => setForgotCountdown((c) => c - 1), 1000)
    return () => clearTimeout(t)
  }, [forgotCountdown])

  const handleSendForgotOtp = async (e) => {
    if (e) e.preventDefault()
    const cleanEmail = forgotEmail.trim()
    if (!cleanEmail) {
      setError('Vui lòng nhập email tài khoản của bạn!')
      return
    }
    setError(null)
    setForgotInfo('')
    setLoading(true)
    try {
      const response = await fetch(`${API_ORIGIN}/api/auth/forgot-password/send-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.message || 'Không thể gửi mã OTP!')
      setForgotOtpSent(true)
      setForgotCountdown(60)
      setForgotInfo(data.message)
      showToast({ type: 'success', title: 'Đã gửi mã OTP', message: data.message })
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const handleResetForgotPassword = async (e) => {
    e.preventDefault()
    const pwErr = validateStrongPassword(forgotNewPw)
    if (pwErr) {
      setError(pwErr)
      return
    }
    if (forgotNewPw !== forgotConfirmPw) {
      setError('Mật khẩu xác nhận không khớp!')
      return
    }
    setError(null)
    setLoading(true)
    try {
      const response = await fetch(`${API_ORIGIN}/api/auth/forgot-password/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: forgotEmail.trim(),
          otp: forgotOtp.trim(),
          mat_khau_moi: forgotNewPw,
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.message || 'Đặt lại mật khẩu thất bại!')
      showToast({
        type: 'success',
        title: 'Thành công',
        message: 'Mật khẩu đã được đặt lại. Vui lòng đăng nhập!',
      })
      setEmail(forgotEmail.trim())
      setPassword('')
      setForgotMode(false)
      setForgotOtpSent(false)
      setForgotOtp('')
      setForgotNewPw('')
      setForgotConfirmPw('')
      setForgotInfo('')
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const handleVerify2FA = async (e) => {
    e.preventDefault()
    setError(null)
    setLoading(true)

    try {
      const response = await fetch(`${API_ORIGIN}/api/auth/verify-2fa`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tempToken, otp })
      })

      const data = await response.json()
      if (!response.ok) {
        throw new Error(data.message || 'Xác thực 2FA thất bại')
      }

      completeLogin(data)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const handleGoogleLogin = async () => {
    setError(null)
    setGoogleLoading(true)

    try {
      let clientId = googleClientId
      if (!clientId) {
        const cfgRes = await fetch(`${API_ORIGIN}/api/auth/google-config`)
        if (cfgRes.ok) {
          const cfgData = await cfgRes.json()
          clientId = (cfgData?.clientId || '').trim()
          if (clientId) setGoogleClientId(clientId)
        }
      }

      if (!clientId) {
        throw new Error('Đăng nhập Google chưa được cấu hình (thiếu GOOGLE_CLIENT_ID trong file .env).')
      }

      const googleObj = await loadGoogleIdentityScript()

      const tokenClient = googleObj.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: 'openid email profile',
        callback: async (tokenResponse) => {
          if (tokenResponse?.error || !tokenResponse?.access_token) {
            if (tokenResponse?.error !== 'access_denied') {
              setError('Đăng nhập Google không thành công. Vui lòng thử lại!')
            }
            setGoogleLoading(false)
            return
          }

          try {
            const response = await fetch(`${API_ORIGIN}/api/auth/google`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ accessToken: tokenResponse.access_token }),
            })

            const data = await response.json()
            if (!response.ok) {
              throw new Error(data.message || data.error || 'Đăng nhập Google thất bại')
            }

            if (data.requires2FA) {
              setTwoFactorStep(true)
              setTwoFactorMethod(data.twoFactorMethod || 'totp')
              setTempToken(data.tempToken)
              return
            }

            completeLogin(data)
          } catch (err) {
            setError(err.message)
          } finally {
            setGoogleLoading(false)
          }
        },
        error_callback: (err) => {
          if (err?.type !== 'popup_closed') {
            setError('Không thể mở cửa sổ đăng nhập Google. Vui lòng cho phép popup và thử lại!')
          }
          setGoogleLoading(false)
        },
      })

      tokenClient.requestAccessToken({ prompt: 'select_account' })
    } catch (err) {
      setError(err.message)
      setGoogleLoading(false)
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
            <h1 className="auth-page__title">Chào mừng bạn quay lại!</h1>
            <p className="auth-page__subtitle">Đăng nhập để tiếp tục khám phá thế giới cây xanh.</p>
            {error && <div style={{ color: '#d32f2f', background: '#ffebee', padding: '10px', borderRadius: '8px', marginTop: '15px', fontSize: '14px', border: '1px solid #ffcdd2' }}>{error}</div>}
          </div>

          {forgotMode ? (
            <form
              className="auth-form"
              onSubmit={forgotOtpSent ? handleResetForgotPassword : handleSendForgotOtp}
              id="forgot-password-form"
            >
              <p style={{ fontSize: '14px', color: '#374151', marginBottom: '12px' }}>
                {forgotOtpSent
                  ? 'Nhập mã OTP 6 số đã gửi về Gmail và đặt mật khẩu mới:'
                  : 'Nhập Gmail đã đăng ký để nhận mã OTP đặt lại mật khẩu:'}
              </p>

              <div className="auth-form__group">
                <div className="auth-form__input-wrapper">
                  <FiMail className="auth-form__input-icon" size={18} />
                  <input
                    type="email"
                    className="auth-form__input"
                    placeholder="Gmail tài khoản của bạn"
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    required
                    disabled={forgotOtpSent}
                  />
                </div>
              </div>

              {forgotInfo && (
                <p style={{ fontSize: '12.5px', color: '#1b4332', marginBottom: '10px' }}>{forgotInfo}</p>
              )}

              {forgotOtpSent && (
                <>
                  <div className="auth-form__group">
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <div className="auth-form__input-wrapper" style={{ flex: 1 }}>
                        <FiShield className="auth-form__input-icon" size={18} />
                        <input
                          type="text"
                          className="auth-form__input"
                          placeholder="Mã OTP 6 số"
                          value={forgotOtp}
                          onChange={(e) => setForgotOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          maxLength={6}
                          required
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleSendForgotOtp}
                        disabled={loading || forgotCountdown > 0}
                        style={{
                          padding: '0 12px',
                          borderRadius: '10px',
                          border: '1px solid #1b4332',
                          background: forgotCountdown > 0 ? '#e5e7eb' : '#1b4332',
                          color: forgotCountdown > 0 ? '#4b5563' : '#fff',
                          fontSize: '13px',
                          fontWeight: 600,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {forgotCountdown > 0 ? `Gửi lại (${forgotCountdown}s)` : 'Gửi lại'}
                      </button>
                    </div>
                  </div>

                  <div className="auth-form__group">
                    <div className="auth-form__input-wrapper">
                      <FiLock className="auth-form__input-icon" size={18} />
                      <input
                        type="password"
                        className="auth-form__input"
                        placeholder="Mật khẩu mới (> 12 ký tự, hoa, thường, số, đặc biệt)"
                        value={forgotNewPw}
                        onChange={(e) => setForgotNewPw(e.target.value)}
                        required
                      />
                    </div>
                  </div>

                  <div className="auth-form__group">
                    <div className="auth-form__input-wrapper">
                      <FiLock className="auth-form__input-icon" size={18} />
                      <input
                        type="password"
                        className="auth-form__input"
                        placeholder="Xác nhận mật khẩu mới"
                        value={forgotConfirmPw}
                        onChange={(e) => setForgotConfirmPw(e.target.value)}
                        required
                      />
                    </div>
                  </div>
                </>
              )}

              <button type="submit" className="auth-form__submit" disabled={loading}>
                {loading
                  ? 'Đang xử lý...'
                  : forgotOtpSent
                    ? 'Đặt lại mật khẩu'
                    : 'Gửi mã OTP về Gmail'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setForgotMode(false)
                  setForgotOtpSent(false)
                  setError(null)
                  setForgotInfo('')
                }}
                style={{ marginTop: '10px', background: 'none', border: 'none', color: '#2d6a4f', cursor: 'pointer', fontSize: '14px' }}
              >
                ← Quay lại đăng nhập
              </button>
            </form>
          ) : twoFactorStep ? (
            <form className="auth-form" onSubmit={handleVerify2FA} id="login-2fa-form">
              <p style={{ fontSize: '14px', color: '#374151', marginBottom: '12px' }}>
                {twoFactorMethod === 'email'
                  ? 'Mã OTP 6 chữ số đã được gửi tới email của bạn. Vui lòng kiểm tra hộp thư:'
                  : 'Vui lòng nhập mã 6 chữ số từ ứng dụng Authenticator:'}
              </p>
              <div className="auth-form__group">
                <div className="auth-form__input-wrapper">
                  <FiLock className="auth-form__input-icon" size={18} />
                  <input
                    type="text"
                    className="auth-form__input"
                    placeholder="Nhập mã OTP 6 chữ số"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value)}
                    maxLength={6}
                    required
                    autoFocus
                  />
                </div>
              </div>
              <button type="submit" className="auth-form__submit" disabled={loading}>
                {loading ? 'Đang xác thực...' : 'Xác nhận mã 2FA'}
              </button>
              <button
                type="button"
                onClick={() => { setTwoFactorStep(false); setOtp(''); setError(null) }}
                style={{ marginTop: '10px', background: 'none', border: 'none', color: '#2d6a4f', cursor: 'pointer', fontSize: '14px' }}
              >
                ← Quay lại đăng nhập
              </button>
            </form>
          ) : (
            <form className="auth-form" onSubmit={handleSubmit} id="login-form">
              {/* Email */}
              <div className="auth-form__group">
                <div className="auth-form__input-wrapper">
                  <FiMail className="auth-form__input-icon" size={18} />
                  <input
                    type="email"
                    id="login-email"
                    className="auth-form__input"
                    placeholder="Email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    autoComplete="email"
                  />
                </div>
              </div>

              {/* Password */}
              <div className="auth-form__group">
                <div className="auth-form__input-wrapper">
                  <FiLock className="auth-form__input-icon" size={18} />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    id="login-password"
                    className="auth-form__input"
                    placeholder="Mật khẩu"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    autoComplete="current-password"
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

              {/* Forgot password */}
              <div className="auth-form__options">
                <button
                  type="button"
                  className="auth-form__forgot"
                  style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
                  onClick={() => {
                    setForgotMode(true)
                    setForgotEmail(email)
                    setForgotOtpSent(false)
                    setError(null)
                    setForgotInfo('')
                  }}
                >
                  Quên mật khẩu?
                </button>
              </div>

              {/* Google reCAPTCHA v2 (hiển thị sau 5 lần đăng nhập sai) */}
              {requiresCaptcha && (
                <div className="auth-captcha" id="login-recaptcha-box">
                  <p className="auth-captcha__note">
                    Vui lòng xác nhận bạn không phải người máy để tiếp tục đăng nhập:
                  </p>
                  {recaptchaSiteKey ? (
                    <div className="auth-captcha__widget" ref={recaptchaContainerRef} />
                  ) : (
                    <p className="auth-captcha__missing">
                      Chưa cấu hình <code>RECAPTCHA_SITE_KEY</code> trong <code>backend/.env</code>.
                    </p>
                  )}
                  {recaptchaLoadError && (
                    <p className="auth-captcha__missing">{recaptchaLoadError}</p>
                  )}
                </div>
              )}

              {/* Submit */}
              <button type="submit" className="auth-form__submit" id="login-submit-btn" disabled={loading || googleLoading}>
                {loading ? 'Đang đăng nhập...' : 'Đăng nhập'}
              </button>

              {/* Divider */}
              <div className="auth-divider" aria-hidden="true">
                <span>Hoặc</span>
              </div>

              {/* Google Login */}
              <button
                type="button"
                className="auth-form__google-btn"
                id="google-login-btn"
                onClick={handleGoogleLogin}
                disabled={loading || googleLoading}
              >
                <svg className="auth-form__google-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                  <path fill="#4285F4" d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
                  <path fill="#34A853" d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z" />
                  <path fill="#FBBC05" d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 000 10.76l3.98-3.09z" />
                  <path fill="#EA4335" d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
                </svg>
                <span>{googleLoading ? 'Đang kết nối Google...' : 'Đăng nhập với Google'}</span>
              </button>
            </form>
          )}

          {/* Switch to Register */}
          <p className="auth-page__switch">
            Chưa có tài khoản?{' '}
            <Link to="/register" state={{ from }} className="auth-page__switch-link">Đăng ký ngay</Link>
          </p>
          <p className="auth-page__switch" style={{ marginTop: '10px' }}>
            <Link to="/" className="auth-page__switch-link">← Tiếp tục xem cửa hàng</Link>
          </p>
        </div>
      </div>

      {/* Right side - Decorative */}
      <div className="auth-page__decor-side">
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

export default Login
