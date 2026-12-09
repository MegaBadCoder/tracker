import axios from 'axios'
import { safeAuthRedirect } from '@/lib/auth-redirect'
import { CLIENT_ID, CLIENT_ID_HEADER } from './client-id'
import { clearToken, getToken } from './tokenStorage'

const USER_PROFILE_KEY = 'user_profile'

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || 'http://localhost:3002',
  timeout: 10_000,
  headers: { 'Content-Type': 'application/json' },
})

// Attach token to every request
api.interceptors.request.use((config) => {
  const token = getToken()
  if (token) {
    config.headers['Authorization'] = `Bearer ${token}`
  }
  config.headers[CLIENT_ID_HEADER] = CLIENT_ID
  return config
})

// On 401 — clear auth state and redirect to login
api.interceptors.response.use(
  r => r,
  async (error) => {
    if (error.response?.status === 401) {
      clearToken()
      localStorage.removeItem(USER_PROFILE_KEY)
      if (window.location.pathname !== '/login') {
        const redirect = safeAuthRedirect(window.location.pathname + window.location.search + window.location.hash)
        window.location.href = `/login?redirect=${encodeURIComponent(redirect)}`
      }
    }
    return Promise.reject(error)
  },
)
