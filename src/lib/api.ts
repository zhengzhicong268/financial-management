const API_PREFIX = '/api/v1'
const CSRF_STORAGE_KEY = 'mingxi-csrf-token-v1'

let csrfToken: string | null = null
try { csrfToken = sessionStorage.getItem(CSRF_STORAGE_KEY) } catch { /* ignore */ }

let csrfRefreshPromise: Promise<string | null> | null = null

const unauthorizedListeners = new Set<() => void>()

export class ApiError extends Error {
  status: number
  code: string
  details?: unknown
  constructor(message: string, status: number, code = 'HTTP_ERROR', details?: unknown) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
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

/** 并发请求遇到 CSRF 失效时共享同一次 /auth/me 刷新，避免相互覆盖令牌。 */
function refreshCsrfFromServer(): Promise<string | null> {
  if (!csrfRefreshPromise) {
    csrfRefreshPromise = (async () => {
      try {
        const response = await fetch(`${API_PREFIX}/auth/me`, { credentials: 'same-origin' })
        if (!response.ok) return null
        const json = (await response.json()) as { csrfToken?: string }
        if (json.csrfToken) {
          setCsrfToken(json.csrfToken)
          return json.csrfToken
        }
        return null
      } catch {
        return null
      }
    })().finally(() => { csrfRefreshPromise = null })
  }
  return csrfRefreshPromise
}

interface RequestOptions {
  method?: string
  body?: unknown
  headers?: Record<string, string>
}

export async function apiRequest<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method || 'GET'
  const canHaveBody = options.body !== undefined
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData
  const isSafeMethod = ['GET', 'HEAD'].includes(method)

  for (let attempt = 0; attempt < 2; attempt++) {
    const headers: Record<string, string> = { ...options.headers }
    if (canHaveBody && !isFormData) headers['content-type'] = 'application/json'
    if (!isSafeMethod && csrfToken) headers['x-csrf-token'] = csrfToken

    let response: Response
    try {
      response = await fetch(`${API_PREFIX}${path}`, {
        method,
        headers,
        credentials: 'same-origin',
        body: canHaveBody ? (isFormData ? options.body as FormData : JSON.stringify(options.body)) : undefined,
      })
    } catch {
      throw new ApiError('无法连接后端服务，请确认后端 API 已在 3000 端口启动（可运行 start-mingxi.bat）。', 0, 'NETWORK_ERROR')
    }

    const text = await response.text()
    let json: Record<string, unknown> | null = null
    try { json = text ? JSON.parse(text) as Record<string, unknown> : null } catch { /* non-json */ }

    if (!response.ok) {
      const errBody = (json?.error || {}) as { message?: string; code?: string; details?: unknown }
      const code = errBody.code || `HTTP_${response.status}`
      if (response.status === 401 && path !== '/auth/login') {
        setCsrfToken(null)
        for (const listener of unauthorizedListeners) listener()
      }
      // CSRF 过期/跨标签页覆盖时自动向服务端换新并重试一次（multipart 的 FormData 可安全重复提交）
      if (response.status === 403 && code === 'CSRF_INVALID' && !isSafeMethod && path !== '/auth/login' && attempt === 0) {
        const refreshed = await refreshCsrfFromServer()
        if (refreshed) continue
      }
      throw new ApiError(errBody.message || `请求失败（HTTP ${response.status}）`, response.status, code, errBody.details)
    }

    return json as T
  }

  throw new ApiError('安全校验刷新失败，请重新登录后再试。', 403, 'CSRF_INVALID')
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

export async function apiPostBlob(path: string, body: unknown): Promise<Blob> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (csrfToken) headers['x-csrf-token'] = csrfToken
    const response = await fetch(`${API_PREFIX}${path}`, {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      body: JSON.stringify(body),
    })
    if (!response.ok) {
      let message = `下载失败（HTTP ${response.status}）`
      let code = `HTTP_${response.status}`
      try {
        const json = await response.json()
        message = json?.error?.message || message
        code = json?.error?.code || code
      } catch { /* ignore */ }
      if (response.status === 403 && code === 'CSRF_INVALID' && attempt === 0) {
        const refreshed = await refreshCsrfFromServer()
        if (refreshed) continue
      }
      throw new ApiError(message, response.status, code)
    }
    return response.blob()
  }
  throw new ApiError('安全校验刷新失败，请重新登录后再试。', 403, 'CSRF_INVALID')
}

export function saveBlobAsFile(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
