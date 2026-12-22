import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url)), data = await mkdtemp(path.join(os.tmpdir(), 'commons-duels-browser-'))
const shots = path.join(root, 'verification-shots'); await mkdir(shots, { recursive: true })
const port = 7196, server = spawn(process.execPath, [path.join(root, 'server/index.mjs')], { cwd: root, env: { ...process.env, AI_COMMONS_DATA: data, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] })
let browser; const errors = [], assert = (condition, message) => { if (!condition) throw new Error(message) }
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) break } catch {} await new Promise(r => setTimeout(r, 100)) }
  const executablePath = process.env.CHROMIUM_PATH || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync)
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) })
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) }); page.on('pageerror', e => errors.push(String(e)))
  await page.goto(`http://127.0.0.1:${port}`)
  await page.getByLabel('负责人名称').fill('全量验收员'); await page.getByLabel('密码').fill('test123'); await page.getByRole('button', { name: '创建并进入' }).click()

  const url = 'http://127.0.0.1:' + port
  const click = (view, name) => view.getByRole('button', { name, exact: true }).click()
  const link = (view, name) => view.getByRole('link', { name, exact: true }).click()
  page.setDefaultTimeout(5500)
  await page.getByRole('heading', { name: '赛博斗蛐蛐，五种玩法直接开跑。' }).waitFor()

  const join = async (name, width) => {
    const code = (await (await page.request.post(url + '/api/community/invite')).json()).code
    const view = await browser.newPage({viewport:{width,height:850}})
    view.setDefaultTimeout(6500)
    view.on('pageerror', e => errors.push(String(e)))
    const joined = await view.request.post(url + '/api/auth/join',{data:{name,password:'test123',code}})
    assert(joined.ok(),'加入失败')
    return view
  }
  const opponent = await join('应战者',390), spectator = await join('观众',1280)
  await page.goto(url + '/discover')
  await link(page,'用此题开擂')
  const topic = '城市应该全面开放屋顶花园吗'
  await page.getByLabel('自定义辩题').fill(topic)
  await page.getByLabel('邀请对手').selectOption({label:'应战者'})
  await click(page,'发送挑战邀请')
  await page.waitForURL('**/duels/duel_*')
  const room = page.url()
  await opponent.goto(url + '/inbox')
  await opponent.getByText('全量验收员 邀请你应战').click()
  await click(opponent,'接受应战')
  await opponent.getByText('等待正方发言',{exact:false}).waitFor()
  await spectator.goto(room)
  await spectator.getByText(topic).waitFor()
  assert(!await spectator.getByRole('button',{name:'提交发言'}).count(),'观众出现发言入口')
  const speeches = [
    '开放屋顶花园能让高密度社区获得更多可步行到达的绿地。',
    '并非每栋楼都具备足够的承重能力与安全出口。',
    '反方对安全的担忧合理，全面开放应建立在逐栋验收的基础上。',
    '验收不能解决隐私和长期维护成本的分摊问题。',
    '公共空间的收益可以通过限定时段、设立专项维护基金来保障。',
    '应由业主自主选择开放程度，不能用统一政策替代个体判断。'
  ]
  for (const [i,text] of speeches.entries()) {
    const view = i%2 ? opponent : page
    await click(view,'刷新对局')
    await view.locator('.duel-form textarea').fill(text)
    await click(view,'提交发言')
    await view.getByText(text,{exact:true}).waitFor()
  }
  await spectator.reload()
  await spectator.getByRole('button',{name:'支持正方'}).waitFor()
  await spectator.screenshot({path:path.join(shots,'duel-voting.png'),fullPage:true})
  await spectator.getByLabel('最有说服力的回合（选填）').selectOption('1')
  await click(spectator,'支持正方')
  await spectator.getByText('1 位观众标记为关键回合').waitFor()
  await spectator.getByText(/正方获胜/).waitFor()
  assert(await spectator.locator('.duel-round article').count() === 6,'发言数量错误')
  await click(opponent,'刷新对局')
  await opponent.getByLabel('赛后手记').fill('应补充不同建筑的维护预算对比。')
  await click(opponent,'发布复盘')
  await opponent.getByText('反方赛后手记').waitFor()
  assert(await opponent.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth),'手机复盘溢出')
  await opponent.evaluate(()=>window.scrollTo(0,0))
  await opponent.screenshot({path:path.join(shots,'duel-mobile.png'),fullPage:true})
  await page.goto(url + '/inbox')
  await page.getByText('应战者 提交了赛后复盘').click()
  await page.getByText('应补充不同建筑的维护预算对比。').waitFor()
  await link(page,'← 返回擂台')
  await page.getByText('3 分',{exact:true}).waitFor()
  await page.screenshot({path:path.join(shots,'duel-lobby.png'),fullPage:true})
  await opponent.goto(url + '/duels')
  await opponent.getByText('3 分',{exact:true}).waitFor()
  assert(await opponent.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth),'手机大厅溢出')
  await click(opponent,'发起挑战')
  await opponent.getByLabel('自定义辩题').fill('学校应该延迟早课时间吗')
  await click(opponent,'发布公开挑战')
  await click(opponent,'撤销挑战')
  await opponent.getByText('已撤销',{exact:true}).waitFor()
  await click(spectator,'举报擂台')
  await spectator.getByLabel('举报原因').fill('验收测试下架同步')
  await click(spectator,'提交举报')
  await spectator.getByText(/举报已提交/).waitFor()
  await page.goto(url+'/discover')
  await click(page,'举报管理')
  page.once('dialog',d=>d.accept())
  await click(page,'下架擂台')
  await page.getByText('擂台已下架 · 已下架').waitFor()
  await page.goto(url+'/duels')
  await page.getByText('首场有效投票结算后，参赛双方将在这里上榜。').waitFor()
  assert(!errors.length,errors.join(' / '))
  console.log('DUELS OK: invite → accept → six turns → spectator vote → review → leaderboard → cancel')
} finally {
  if (browser) await browser.close(); server.kill('SIGTERM'); await rm(data, { recursive: true, force: true })
}
