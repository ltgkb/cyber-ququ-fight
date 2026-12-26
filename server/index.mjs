import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRuntime, handleApi } from './http.mjs'
import { SECURITY_HEADERS } from './security.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const dist = path.join(root, 'dist')
const dataDir = process.env.AI_COMMONS_DATA || path.join(root, 'data')
const { core, runtime } = await createRuntime(dataDir)
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' }
const server = createServer(async (req, res) => {
  if (req.url?.startsWith('/api')) return handleApi(core, runtime, req, res)
  try {
    const url = new URL(req.url, 'http://localhost')
    let file = path.resolve(dist, `.${decodeURIComponent(url.pathname)}`)
    if (file !== dist && !file.startsWith(dist + path.sep)) throw new Error('invalid')
    try { if ((await stat(file)).isDirectory()) file = path.join(file, 'index.html') }
    catch { file = path.join(dist, 'index.html') }
    const content = await readFile(file)
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', ...SECURITY_HEADERS })
    res.end(content)
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS }); res.end('Not found')
  }
})
server.headersTimeout = 15000
server.requestTimeout = 120000
server.maxConnections = 200
const port = Number(process.env.PORT || 4173)
const host = process.env.HOST || '127.0.0.1'
server.listen(port, host, () => {
  console.log(`AI Commons → http://${host}:${port}`)
  if (host !== '127.0.0.1' && host !== 'localhost')
    console.warn('警告：已监听非回环地址，明文 HTTP 下密码与会话可在网络中被嗅探；公网部署请置于 HTTPS 反向代理之后。')
})
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { runtime.dispose(); server.close(() => process.exit(0)) })
