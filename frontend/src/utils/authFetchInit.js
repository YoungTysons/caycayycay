import axios from 'axios'
import { API_ORIGIN } from '../config'

// Tự động đính kèm Authorization Bearer token cho cả fetch và axios tới API_ORIGIN
if (typeof window !== 'undefined' && typeof window.fetch === 'function') {
  const originalFetch = window.fetch.bind(window)
  window.fetch = (input, init = {}) => {
    const url = typeof input === 'string' ? input : input?.url || ''
    if (url.startsWith(`${API_ORIGIN}/api`)) {
      const token = sessionStorage.getItem('token') || sessionStorage.getItem('adminToken')
      if (token) {
        const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined))
        if (!headers.has('Authorization')) {
          headers.set('Authorization', `Bearer ${token}`)
        }
        return originalFetch(input, { ...init, headers })
      }
    }
    return originalFetch(input, init)
  }
}

axios.interceptors.request.use((config) => {
  const url = config.url || ''
  if (url.startsWith(`${API_ORIGIN}/api`)) {
    const token = sessionStorage.getItem('token') || sessionStorage.getItem('adminToken')
    if (token && !config.headers?.Authorization) {
      config.headers = config.headers || {}
      config.headers.Authorization = `Bearer ${token}`
    }
  }
  return config
})
