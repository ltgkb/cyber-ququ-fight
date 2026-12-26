import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, copyFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url)), data = await mkdtemp(path.join(os.tmpdir(), 'commons-coop-browser-'))
const shots = path.join(root, 'verification-shots'); await mkdir(shots, { recursive: true })
const port = 7197, server = spawn(process.execPath, [path.join(root, 'server/index.mjs')], { cwd: root, env: { ...process.env, AI_COMMONS_DATA: data, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] })
let browser; const errors = [], assert = (condition, message) => { if (!condition) throw new Error(message) }
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) break } catch {} await new Promise(r => setTimeout(r, 100)) }
  const executablePath = process.env.CHROMIUM_PATH || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync)
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) })
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } })
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) }); page.on('pageerror', e => errors.push(String(e)))
  const url = 'http://127.0.0.1:' + port
  await page.goto(url)
  await page.getByLabel('负责人名称').fill('合作房主'); await page.getByLabel('密码').fill('test1234567'); await page.getByRole('button', { name: '创建并进入' }).click()
  await page.getByRole('link', { name: '用此题开擂' }).waitFor()
  // 创建合作房（普通档、房主请客）
  await page.goto(url + '/coop')
  await page.getByRole('button', { name: /创建房间并进入大厅/ }).click()
  await page.waitForURL('**/runs/run_*')
  await page.getByText('合作打机器人 · 普通档').waitFor()
  const code = (await page.locator('.coop-code').innerText()).trim()
  assert(/^[A-Z2-9]{6}$/.test(code), '邀请码格式错误')
  // 队友凭码加入并认领二辩
  const invite = (await (await page.request.post(url + '/api/community/invite')).json()).code
  const guest = await browser.newPage({ viewport: { width: 390, height: 850 } })
  guest.on('pageerror', e => errors.push(String(e)))
  const joined = await guest.request.post(url + '/api/auth/join', { data: { name: '合作队友', password: 'test1234567', code: invite } })
  assert(joined.ok(), '队友加入实例失败')
  await guest.goto(`${url}/coop/join/${code}`)
  await guest.getByText('费用模式：房主请客').waitFor()
  await guest.getByRole('button', { name: '确认加入合作房' }).click()
  await guest.waitForURL('**/runs/run_*')
  await guest.getByRole('button', { name: '认领' }).first().click()
  await guest.getByText('合作队友（我）').waitFor()
  assert(await guest.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), '手机合作房间溢出')
  // 房主刷新看到队友与席位，截图席位页
  await page.reload()
  await page.getByText('合作队友').first().waitFor()
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: path.join(shots, 'coop-lobby.png'), fullPage: true })
  const yourFiles = path.resolve(root, '../your_files'); await mkdir(yourFiles, { recursive: true })
  await copyFile(path.join(shots, 'coop-lobby.png'), path.join(yourFiles, '赛博斗蛐蛐_合作房间.png'))
  // 开赛：房主一辩等待发言，扩写开关可见
  await page.getByRole('button', { name: '开始比赛' }).click()
  await page.locator('.speech-composer textarea').waitFor({ timeout: 15000 })
  await page.getByText(/AI 扩写（写要点即可/).waitFor()
  assert(!errors.length, errors.join(' / '))
  console.log('COOP OK: create lobby → invite preview/join → claim seat → mobile ok → start/waiting composer')
} finally {
  if (browser) await browser.close(); server.kill('SIGTERM'); await rm(data, { recursive: true, force: true })
}
