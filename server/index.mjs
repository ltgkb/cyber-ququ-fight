import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRuntime, handleApi } from './http.mjs'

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
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' })
    res.end(content)
  } catch {
    res.writeHead(404); res.end('Not found')
  }
})
const port = Number(process.env.PORT || 4173)
server.listen(port, '0.0.0.0', () => console.log(`AI Commons → http://127.0.0.1:${port}`))
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { runtime.dispose(); server.close(() => process.exit(0)) })
