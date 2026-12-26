import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url)), data = await mkdtemp(path.join(os.tmpdir(), 'commons-extended-browser-'))
const shots = path.join(root, 'verification-shots'); await mkdir(shots, { recursive: true })
const port = 7198, server = spawn(process.execPath, [path.join(root, 'server/index.mjs')], { cwd: root, env: { ...process.env, AI_COMMONS_DATA: data, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] })
let browser; const errors = [], assert = (condition, message) => { if (!condition) throw new Error(message) }
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) break } catch {} await new Promise(r => setTimeout(r, 100)) }
  const executablePath = process.env.CHROMIUM_PATH || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync)
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) })
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) }); page.on('pageerror', e => errors.push(String(e)))
  await page.goto(`http://127.0.0.1:${port}`)
  await page.getByLabel('负责人名称').fill('全量验收员'); await page.getByLabel('密码').fill('test1234567'); await page.getByRole('button', { name: '创建并进入' }).click()
  await page.getByRole('link', { name: '用此题开擂' }).waitFor()

  await page.goto(`http://127.0.0.1:${port}/create/interview`)
  await page.getByRole('button', { name: '确认并开始' }).click(); await page.waitForURL(/\/runs\//)
  const interviewRunId = page.url().split('/').pop()
  for (let turn = 0; turn < 4; turn++) {
    const composer = page.locator('.speech-composer textarea'); await composer.waitFor({ timeout: 40000 })
    if (turn === 0) { await composer.fill('我先明确问题、评价标准与资源约束，再邀请大家提出反例，最后形成可验证的共同方案。'); await page.getByRole('button', { name: '提交发言' }).click() }
    else await page.getByRole('button', { name: '跳过本次' }).click()
    await composer.waitFor({ state: 'hidden' })
  }
  await page.getByRole('heading', { name: '个人群面训练复盘' }).waitFor({ timeout: 45000 })
  const interviewResponse = await page.request.get(`http://127.0.0.1:${port}/api/runs/${interviewRunId}`)
  assert(interviewResponse.ok(), '无法读取群面完整事件')
  const interviewRun = await interviewResponse.json()
  const interviewerSpeeches = interviewRun.events.filter(e => e.type === 'speech' && e.actor === 'judge')
  assert(interviewRun.sceneVersion === '0.3.0', '群面没有使用带主持赛程的新规则')
  assert(interviewRun.events.find(e => e.type === 'speech')?.actor === 'judge', '群面第一条发言不是面试官开场')
  assert(JSON.stringify(interviewerSpeeches.map(e => e.payload.hostStage || 'closing')) === JSON.stringify(['opening', 'discussion', 'consensus', 'closing']), '面试官主持阶段不完整或顺序错误')
  assert(interviewerSpeeches.every(e => e.payload.text.length >= 40), '面试官存在空泛或缺失主持文本')
  const candidateSpeechCount = interviewRun.events.filter(e => e.type === 'speech' && interviewRun.participants.find(p => p.seat === e.actor)?.team === 'candidate').length
  assert(interviewRun.result.speakingShare.totalEvents === candidateSpeechCount, '群面发言占比错误计入面试官')
  assert(await page.locator('.interview-dimensions>div').count() === 5, '群面报告缺少五个维度')
  await page.screenshot({ path: path.join(shots, '06-interview.png'), fullPage: true })

  await page.goto(`http://127.0.0.1:${port}/create/design`); await page.getByLabel('允许初稿盲评后进行一轮修订').check()
  await page.getByRole('button', { name: '确认并开始' }).click(); await page.waitForURL(/\/runs\//)
  await page.getByRole('heading', { name: /获得本轮 AI 盲评优势|评审认为双方并列/ }).waitFor({ timeout: 45000 })
  assert(await page.locator('.design-entry').count() === 2, '设计竞赛应展示两份揭晓作品')
  await page.getByRole('button', { name: '投人工票' }).first().click(); await page.getByRole('button', { name: '已投人工票' }).waitFor()
  await page.screenshot({ path: path.join(shots, '07-design.png'), fullPage: true })

  await page.goto(`http://127.0.0.1:${port}/create/evolution`); await page.getByLabel('回合数').fill('3'); await page.getByLabel('随机种子').fill('42')
  await page.getByRole('button', { name: '确认并开始' }).click(); await page.waitForURL(/\/runs\//)
  await page.getByRole('heading', { name: /个种群存续|全部种群灭绝/ }).waitFor({ timeout: 35000 })
  assert(await page.locator('.generation-table>div').count() === 4, '生态报告应包含三轮及表头')
  await page.screenshot({ path: path.join(shots, '08-evolution.png'), fullPage: true })

  await page.goto(`http://127.0.0.1:${port}/create/society`); await page.getByLabel('运行轮数').fill('3')
  await page.getByRole('button', { name: '确认并开始' }).click(); await page.waitForURL(/\/runs\//)
  await page.getByRole('heading', { name: /个组织 ·/ }).waitFor({ timeout: 40000 })
  await page.getByText('账本守恒校验通过').waitFor(); await page.screenshot({ path: path.join(shots, '09-society.png'), fullPage: true })

  await page.getByRole('button', { name: '发布脱敏回放' }).click(); await page.getByRole('checkbox').check(); await page.getByRole('button', { name: '确认公开发布' }).click()
  await page.getByText('脱敏回放已发布到发现页').waitFor()
  await page.goto(`http://127.0.0.1:${port}/discover`); await page.getByRole('button', { name: '打开回放' }).first().click()
  await page.getByPlaceholder('讨论规则、复用体验或回放细节').fill('账本和事件都能核对，适合复用。'); await page.getByRole('button', { name: '发表评论' }).click()
  await page.getByText('账本和事件都能核对，适合复用。').waitFor(); await page.screenshot({ path: path.join(shots, '10-community.png'), fullPage: true })
  await page.getByRole('button', { name: '关闭', exact: true }).click()

  // Exercise both roles with independent session cookies.
  const click = (view, name) => view.getByRole('button', { name, exact: true }).click({ timeout: 6000 })
  await click(page, '邀请成员')
  await click(page, '生成邀请码')
  const code = await page.getByLabel('一次性邀请码').inputValue({ timeout: 6000 })
  await click(page, '关闭')
  const member = await browser.newPage({ viewport: { width: 390, height: 844 } })
  member.on('pageerror', e => errors.push(String(e)))
  await member.goto(`http://127.0.0.1:${port}/discover`)
  await click(member, '使用邀请码加入')
  await member.getByLabel('账号名称').fill('社区验收成员')
  await member.getByLabel('密码').fill('test1234567')
  await member.getByLabel('邀请码', { exact: true }).fill(code)
  await click(member, '注册并进入')
  await click(member, '打开回放')
  await click(member, '举报评论')
  await member.getByPlaceholder('说明隐私、侵权、不安全内容或其他问题').fill('审核测试')
  await click(member, '提交举报')
  await member.getByText('举报已提交').waitFor()
  await click(member, '关闭')
  await click(page, '举报管理')
  page.once('dialog', dialog => dialog.accept())
  await click(page, '下架评论')
  await page.getByText(/已下架/).first().waitFor()
  await click(page, '关闭')
  await click(member, '我的举报')
  await member.getByText(/已下架/).first().waitFor()
  assert(await member.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), '成员手机布局溢出')
  await member.close()
  const projectResponse = await page.request.post(`http://127.0.0.1:${port}/api/projects`, { data: { name: 'MCP 浏览器验收', goal: '验证项目限定授权读取和提交' } })
  const project = await projectResponse.json()
  const readGrantResponse = await page.request.post(`http://127.0.0.1:${port}/api/projects/${project.id}/grants`, { data: { name: '只读验收 CLI', permissions: 'read' } })
  const readGrant = await readGrantResponse.json(), readAuth = { Authorization: `Bearer ${readGrant.token}` }
  const readContext = await page.request.get(`http://127.0.0.1:${port}/api/mcp/external/context`, { headers: readAuth })
  assert(readContext.ok() && (await readContext.json()).permissions.join(',') === 'read', '只读 Token 无法读取或权限被放大')
  const readOnlySubmit = await page.request.post(`http://127.0.0.1:${port}/api/mcp/external/changes`, { headers: readAuth, data: { title: '只读越权提案', content: '必须被拒绝', baseVersion: 1 } })
  assert(readOnlySubmit.status() === 403, '只读 Token 实际提交没有返回 403')
  const projectAfterReadOnly = await (await page.request.get(`http://127.0.0.1:${port}/api/projects/${project.id}`)).json()
  assert(projectAfterReadOnly.changesets.length === 0, '只读 Token 虽报错但仍写入了提案')
  const grantResponse = await page.request.post(`http://127.0.0.1:${port}/api/projects/${project.id}/grants`, { data: { name: '验收 CLI', permissions: 'submit' } })
  const grant = await grantResponse.json(), auth = { Authorization: `Bearer ${grant.token}` }
  const context = await page.request.get(`http://127.0.0.1:${port}/api/mcp/external/context`, { headers: auth }); assert(context.ok(), 'MCP 上下文读取失败')
  const submitted = await page.request.post(`http://127.0.0.1:${port}/api/mcp/external/changes`, { headers: auth, data: { title: '外部验收产物', content: '通过 Scoped Token 提交', baseVersion: 1 } })
  assert(submitted.status() === 201, 'MCP 提案提交失败')
  await page.request.delete(`http://127.0.0.1:${port}/api/grants/${grant.id}`)
  const revoked = await page.request.get(`http://127.0.0.1:${port}/api/mcp/external/context`, { headers: auth }); assert(revoked.status() === 401, '撤销后 Token 仍可使用')

  await page.setViewportSize({ width: 375, height: 812 }); await page.goto(`http://127.0.0.1:${port}/discover`)
  await page.getByRole('navigation', { name: '核心导航' }).waitFor({ state: 'visible' })
  await page.getByRole('button', { name: /更多/ }).click()
  await page.getByRole('navigation', { name: '实验室导航' }).waitFor({ state: 'visible' })
  const mobileRoutes = await page.locator('.mobile-nav a, .mobile-more-row a').evaluateAll(links => links.map(a => a.pathname))
  assert(['/','/discover','/duels','/arena','/practice','/world','/projects','/studio','/connections'].every(route => mobileRoutes.includes(route)), '手机导航缺少功能入口')
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), '发现页手机横向溢出')
  await page.screenshot({ path: path.join(shots, '11-discover-mobile.png'), fullPage: true })
  assert(errors.length === 0, `控制台错误：${errors.join('\n')}`)
  console.log('EXTENDED VERIFY OK: interview → blind design/vote → evolution → society/ledger → public replay/comment → MCP grant/revoke → mobile; zero console errors')
} finally {
  if (browser) await browser.close(); server.kill('SIGTERM'); await rm(data, { recursive: true, force: true })
}
