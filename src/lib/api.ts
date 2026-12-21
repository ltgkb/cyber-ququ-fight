export class ApiError extends Error {
  code: string
  status: number
  retryable: boolean
  constructor(status: number, error: any) {
    super(error?.message || '请求失败')
    this.status = status; this.code = error?.code || 'REQUEST_FAILED'; this.retryable = Boolean(error?.retryable)
  }
}
export async function api<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event('commons:unauthorized'))
    throw new ApiError(response.status, data.error)
  }
  return data
}
export const post = <T = any>(path: string, body: any = {}) => api<T>(path, { method: 'POST', body: JSON.stringify(body) })
export const patch = <T = any>(path: string, body: any = {}) => api<T>(path, { method: 'PATCH', body: JSON.stringify(body) })
export const put = <T = any>(path: string, body: any = {}) => api<T>(path, { method: 'PUT', body: JSON.stringify(body) })
export function download(path: string) {
  const anchor = document.createElement('a'); anchor.href = `/api${path}`; anchor.click()
}
export function downloadText(name: string, value: any, markdown = false) {
  const content = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  const url = URL.createObjectURL(new Blob([content], { type: markdown ? 'text/markdown' : 'application/json' }))
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = name; anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
