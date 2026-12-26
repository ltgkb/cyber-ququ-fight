import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const data = await mkdtemp(path.join(os.tmpdir(), 'commons-browser-'))
const shots = path.join(root, 'verification-shots')
await mkdir(shots, { recursive: true })
const port = 7199
const server = spawn(process.execPath, [path.join(root, 'server/index.mjs')], { cwd: root, env: { ...process.env, AI_COMMONS_DATA: data, PORT: String(port) }, stdio: ['ignore','pipe','pipe'] })
let browser
const errors = []
const assert = (condition, message) => { if (!condition) throw new Error(message) }
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) break } catch {} await new Promise(r => setTimeout(r, 100)) }
  const executablePath = process.env.CHROMIUM_PATH || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync)
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) })
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 })
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', e => errors.push(String(e)))
  await page.goto(`http://127.0.0.1:${port}`, { waitUntil: 'networkidle' })
  await page.getByLabel('负责人名称').fill('验收员')
  await page.getByLabel('密码').fill('test1234567')
  await page.getByRole('button', { name: '创建并进入' }).click()
  await page.getByRole('link', { name: '用此题开擂' }).waitFor()
  await page.screenshot({ path: path.join(shots, '01-dashboard.png'), fullPage: true })

  await page.goto(`http://127.0.0.1:${port}/debate/new`)
  await page.getByRole('button', { name: '确认并开赛' }).click()
  await page.waitForURL(/\/runs\//)
  await page.waitForTimeout(1800)
  await page.getByRole('button', { name: '暂停', exact: true }).click()
  await page.getByText('已暂停', { exact: true }).first().waitFor()
  await page.getByRole('button', { name: '恢复对局' }).click()
  await page.getByRole('heading', { name: /正方取得本场优势|反方取得本场优势|评审保留判断/ }).waitFor({ timeout: 35000 })
  const eventCount = await page.locator('.speech-event').count()
  assert(eventCount === 0, '报告页不应混入全部发言')
  await page.screenshot({ path: path.join(shots, '02-report.png'), fullPage: true })
  await page.getByRole('button', { name: '现场事件' }).click()
  assert(await page.locator('.speech-event').count() === 14, '完整对局应有 14 条辩手发言')
  await page.screenshot({ path: path.join(shots, '03-live-room.png'), fullPage: true })
  await page.getByRole('button', { name: '事件回放' }).click()
  await page.getByRole('slider', { name: '回放进度' }).fill('5')
  const replaySpeeches = await page.locator('.speech-event').count()
  assert(replaySpeeches > 0 && replaySpeeches < 14, '回放应按事件序号裁剪发言')
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('link', { name: 'JSON', exact: true }).click()
  const download = await downloadPromise
  assert((await download.suggestedFilename()).endsWith('.json'), 'JSON 导出失败')

  await page.goto(`http://127.0.0.1:${port}/debate/new`)
  await page.getByRole('button', { name: /真人占一席/ }).click()
  await page.getByRole('button', { name: '确认并开赛' }).click()
  await page.waitForURL(/\/runs\//)
  for (let turn = 0; turn < 2; turn++) { // pro1 全程两次发言：立论 + 自由交锋
    const composer = page.locator('.speech-composer textarea')
    await composer.waitFor({ timeout: 35000 })
    await composer.fill(`真人第 ${turn + 1} 次发言：明确判断标准、回应对方问题，并给出可验证的改判条件。`)
    await page.getByRole('button', { name: '提交发言' }).click()
    await composer.waitFor({ state: 'hidden' })
  }
  await page.getByRole('heading', { name: /正方取得本场优势|反方取得本场优势|评审保留判断/ }).waitFor({ timeout: 35000 })
  await page.getByRole('button', { name: '现场事件' }).click()
  assert(await page.locator('.speech-event').count() === 14, '真人模式也应完成全部 14 条发言')

  await page.goto(`http://127.0.0.1:${port}/projects`)
  await page.getByRole('button', { name: '新建项目' }).click()
  await page.getByLabel('项目名称').fill('AI Commons 研发验收')
  await page.getByLabel('项目目标与范围').fill('验证真实跨 AI 项目版本、任务与交接闭环')
  await page.getByRole('button', { name: '创建 v1 项目' }).click()
  await page.waitForURL(/\/projects\/prj_/)
  await page.getByRole('button', { name: '添加任务', exact: true }).click()
  await page.getByLabel('任务描述').fill('完成规则引擎验收')
  await page.getByLabel('验收条件').fill('自动化与浏览器核心流程全部通过')
  await page.getByRole('button', { name: '保存任务' }).click()
  await page.getByTitle('添加参与者').click()
  await page.getByLabel('参与者名称').fill('Claude')
  await page.getByRole('button', { name: '添加参与者', exact: true }).last().click()
  await page.getByRole('button', { name: '提交外部 AI 成果' }).click()
  await page.getByLabel('提案标题').fill('规则验收产物')
  await page.getByLabel('产物正文 / 变更内容').fill('已完成规则、权限、暂停、预算和回放验证。')
  await page.getByLabel('关联任务').selectOption('T-01')
  await page.getByRole('button', { name: '提交待审提案' }).click()
  await page.getByRole('button', { name: '变更提案' }).click()
  await page.getByRole('button', { name: '审核并形成新版本' }).click()
  await page.getByText('v2', { exact: true }).first().waitFor()
  await page.getByRole('button', { name: '交接', exact: true }).click()
  await page.getByRole('heading', { name: '交接包 · Claude' }).waitFor()
  assert(await page.locator('.handoff-code').innerText().then(t => t.includes('规则验收产物')), '交接包缺少新产物')
  await page.getByRole('button', { name: '确认对方已读取' }).click()
  await page.getByRole('heading', { name: '交接包 · Claude' }).waitFor({ state: 'hidden' })
  await page.screenshot({ path: path.join(shots, '04-project.png'), fullPage: true })

  await page.goto(`http://127.0.0.1:${port}/connections`)
  await page.getByRole('button', { name: '测试连接' }).first().click()
  await page.getByText('Mock 连接可用，无需密钥或外部费用。').waitFor()
  await page.goto(`http://127.0.0.1:${port}/studio`)
  await page.getByLabel('场景名称').fill('验收专用辩论规则')
  await page.getByRole('button', { name: '保存为新版本' }).click()
  await page.getByText('新版本已保存，内置模板保持不变').waitFor()

  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(`http://127.0.0.1:${port}/`)
  await page.waitForTimeout(400)
  await page.getByRole('navigation', { name: '核心导航' }).waitFor({ state: 'visible' })
  const coreRoutes = await page.locator('.mobile-nav a').evaluateAll(links => links.map(a => a.pathname))
  assert(['/','/discover','/duels'].every(route => coreRoutes.includes(route)) && coreRoutes.some(route => route.startsWith('/people/')), '手机端缺少核心导航')
  await page.getByRole('button', { name: '更多' }).click()
  const labRoutes = await page.locator('.mobile-more-row a').evaluateAll(links => links.map(a => a.pathname))
  assert(['/arena','/practice','/world','/projects','/studio','/connections'].every(route => labRoutes.includes(route)), '手机端实验室导航不完整')
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
  assert(!overflow, '手机工作台存在横向溢出')
  await page.screenshot({ path: path.join(shots, '05-mobile.png'), fullPage: true })
  assert(errors.length === 0, `浏览器错误：${errors.join('\n')}`)
  console.log('VERIFY OK: setup → debate pause/resume → judge → replay/export → project v2/handoff → connection/studio → mobile; zero console errors')
} finally {
  if (browser) await browser.close()
  server.kill('SIGTERM')
  await rm(data, { recursive: true, force: true })
}
