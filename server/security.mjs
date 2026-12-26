import { lookup } from 'node:dns/promises'
import net from 'node:net'

export const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
}

// Fixed-window in-memory rate limiter. Returns true when the hit is allowed.
export function createRateLimiter({ limit, windowMs }) {
  const buckets = new Map()
  return {
    hit(key, at = Date.now()) {
      const bucket = buckets.get(key)
      if (!bucket || at - bucket.start >= windowMs) {
        buckets.set(key, { start: at, count: 1 })
        if (buckets.size > 10000) for (const [k, v] of buckets) if (at - v.start >= windowMs) buckets.delete(k)
        return true
      }
      bucket.count += 1
      return bucket.count <= limit
    },
    reset(key) { buckets.delete(key) },
  }
}

function ipv4Private(ip) {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true
  const [a, b] = parts
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) || a >= 224
}

export function isPrivateAddress(address) {
  const ip = String(address || '').toLowerCase().replace(/^\[|\]$/g, '')
  if (net.isIPv4(ip)) return ipv4Private(ip)
  if (net.isIPv6(ip)) {
    if (ip.startsWith('::ffff:')) return ipv4Private(ip.slice(7))
    return ip === '::1' || ip === '::' || ip.startsWith('fe8') || ip.startsWith('fe9') ||
      ip.startsWith('fea') || ip.startsWith('feb') || ip.startsWith('fc') || ip.startsWith('fd') ||
      ip.startsWith('ff')
  }
  return false
}

const METADATA_HOSTS = new Set(['metadata.google.internal', 'metadata.goog', 'instance-data'])

// Synchronous shape check. Returns { url, privateHost } or throws Error with .code.
export function inspectProviderUrl(raw) {
  let url
  try { url = new URL(String(raw || '')) } catch { const e = new Error('接口地址格式不正确'); e.code = 'INVALID_URL'; throw e }
  const bad = (code, message) => { const e = new Error(message); e.code = code; throw e }
  if (!['http:', 'https:'].includes(url.protocol)) bad('UNSAFE_URL', '接口地址只支持 HTTP/HTTPS')
  if (url.username || url.password) bad('UNSAFE_URL', '接口地址不能包含账号密码，请使用 API Key 字段')
  if (url.search || url.hash) bad('UNSAFE_URL', '接口地址不能包含查询参数或片段')
  const host = url.hostname.toLowerCase()
  if (METADATA_HOSTS.has(host)) bad('UNSAFE_URL', '接口地址不能指向云元数据服务')
  const privateHost = host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || isPrivateAddress(host)
  return { url, privateHost }
}

// Full check including DNS resolution, run before every outbound provider call.
export async function assertProviderUrlAllowed(raw, { allowPrivate = false } = {}) {
  const { url, privateHost } = inspectProviderUrl(raw)
  const bad = message => { const e = new Error(message); e.code = 'UNSAFE_URL'; e.status = 400; throw e }
  if (url.protocol === 'http:' && !privateHost) bad('远程接口必须使用 HTTPS；HTTP 仅允许本机或私网地址')
  if (privateHost && !allowPrivate) bad('接口地址指向本机/私网，已被安全策略拒绝（负责人可在本机配置，成员需管理员开启 AI_COMMONS_ALLOW_PRIVATE_PROVIDERS）')
  if (!allowPrivate && !net.isIP(url.hostname)) {
    let records
    try { records = await lookup(url.hostname, { all: true }) }
    catch { const e = new Error('模型接口域名无法解析'); e.code = 'PROVIDER_UNREACHABLE'; e.status = 502; throw e }
    if (!records.length || records.some(r => isPrivateAddress(r.address)))
      bad('接口域名解析到本机/私网地址，已被安全策略拒绝')
  }
  return url
}

export const allowPrivateProviders = () => process.env.AI_COMMONS_ALLOW_PRIVATE_PROVIDERS === '1'
