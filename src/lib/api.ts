const API_PREFIX = '/api/v1'
const CSRF_STORAGE_KEY = 'mingxi-csrf-token-v1'

let csrfToken: string | null = null
try { csrfToken = sessionStorage.getItem(CSRF_STORAGE_KEY) } catch { /* ignore */ }

const unauthorizedListeners = new Set<() => void>()

export class ApiError extends Error {
  status: number
  code: string
  constructor(message: string, status: number, code = 'HTTP_ERROR') {
    super(message)
    this.status = status
    this.code = code
  }
}

export function setCsrfToken(token: string | null) {
  csrfToken = token
  try {
    if (token) sessionStorage.setItem(CSRF_STORAGE_KEY, token)
    else sessionStorage.removeItem(CSRF_STORAGE_KEY)
  } catch { /* ignore */ }
}

export function onUnauthorized(listener: () => void) {
  unauthorizedListeners.add(listener)
  return () => { unauthorizedListeners.delete(listener) }
}

interface RequestOptions {
  method?: string
  body?: unknown
  headers?: Record<string, string>
}

export async function apiRequest<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method || 'GET'
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData
  const headers: Record<string, string> = { ...options.headers }
  if (options.body !== undefined && !isFormData) headers['content-type'] = 'application/json'
  if (!['GET', 'HEAD'].includes(method) && csrfToken) headers['x-csrf-token'] = csrfToken

  let response: Response
  try {
    response = await fetch(`${API_PREFIX}${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      body: options.body === undefined ? undefined : isFormData ? options.body as FormData : JSON.stringify(options.body),
    })
  } catch {
    throw new ApiError('无法连接后端服务，请确认后端 API 已在 3000 端口启动（可运行 start-mingxi.bat）。', 0, 'NETWORK_ERROR')
  }

  const text = await response.text()
  let json: Record<string, unknown> | null = null
  try { json = text ? JSON.parse(text) as Record<string, unknown> : null } catch { /* non-json */ }

  if (!response.ok) {
    const errBody = (json?.error || {}) as { message?: string; code?: string }
    const code = errBody.code || `HTTP_${response.status}`
    if (response.status === 401 && path !== '/auth/login') {
      setCsrfToken(null)
      for (const listener of unauthorizedListeners) listener()
    }
    throw new ApiError(errBody.message || `请求失败（HTTP ${response.status}）`, response.status, code)
  }

  return json as T
}

export async function apiBlob(path: string): Promise<Blob> {
  const response = await fetch(`${API_PREFIX}${path}`, { credentials: 'same-origin' })
  if (!response.ok) {
    let message = `读取附件失败（HTTP ${response.status}）`
    try { message = (await response.json())?.error?.message || message } catch { /* ignore */ }
    throw new ApiError(message, response.status)
  }
  return response.blob()
}
