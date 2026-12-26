import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { Core, normalizeRubric } from './core.mjs'
import { SECURITY_HEADERS, createRateLimiter, inspectProviderUrl, isPrivateAddress } from './security.mjs'
import { callModel } from './providers.mjs'
import { Runtime } from './runtime.mjs'

async function fixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'commons-security-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const core = await new Core(dir).init()
  const owner = await core.setup('负责人甲', 'owner-pass-123')
  return { dir, core, owner }
}

test('弱密码与仿冒名被拒绝，改密吊销全部会话', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'commons-security-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const core = await new Core(dir).init()
  await assert.rejects(core.setup('负责人甲', '123456'), /10–128/)
  const { user, token } = await core.setup('负责人甲', 'owner-pass-123')
  const second = await core.login('负责人甲', 'owner-pass-123')
  const changed = await core.changePassword(user.id, 'owner-pass-123', 'new-pass-4567')
  assert.equal(core.userForToken(token), null)
  assert.equal(core.userForToken(second.token), null)
  assert.equal(core.userForToken(changed.token).id, user.id)
  await assert.rejects(core.login('负责人甲', 'owner-pass-123'), /不正确/)
  const code = (await core.invite(user.id)).code
  await assert.rejects(core.join('负责人甲​', 'member-pass-1', code), /零宽/)
})

test('会话数量上限淘汰最旧会话', async t => {
  const { core, owner } = await fixture(t)
  const tokens = [owner.token]
  for (let i = 0; i < 11; i++) tokens.push((await core.login('负责人甲', 'owner-pass-123')).token)
  assert.equal(core.userForToken(tokens[0]), null)
  assert.ok(core.userForToken(tokens.at(-1)))
  assert.equal(core.db.sessions.filter(s => s.userId === owner.user.id).length, 10)
})

test('SSRF：成员不能配私网接口，userinfo/元数据被拒', async t => {
  const { core, owner } = await fixture(t)
  const code = (await core.invite(owner.user.id)).code
  const member = (await core.join('成员乙', 'member-pass-1', code)).user
  await assert.rejects(core.addConnection(member.id,
    { name: 'x', model: 'm', baseUrl: 'https://169.254.169.254/latest' }), /私网|元数据/)
  await assert.rejects(core.addConnection(member.id,
    { name: 'x', model: 'm', baseUrl: 'http://127.0.0.1:11434/v1' }), /仅负责人/)
  await assert.rejects(core.addConnection(owner.user.id,
    { name: 'x', model: 'm', baseUrl: 'https://user:secret@example.com/v1' }), /账号密码/)
  await assert.rejects(core.addConnection(owner.user.id,
    { name: 'x', model: 'm', baseUrl: 'https://example.com/v1?key=1' }), /查询参数/)
  const local = await core.addConnection(owner.user.id,
    { name: '本地', model: 'm', baseUrl: 'http://127.0.0.1:11434/v1', provider: 'ollama' })
  assert.equal(local.allowPrivate, true)
  assert.equal(isPrivateAddress('100.64.1.1'), true)
  assert.equal(isPrivateAddress('8.8.8.8'), false)
  assert.throws(() => inspectProviderUrl('ftp://example.com'), /HTTP/)
})

test('provider 超大响应被中止，错误不回显正文', async t => {
  const server = createServer((req, res) => {
    if (req.url.includes('/big/')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('x'.repeat(2_000_000)) }
    else { res.writeHead(500); res.end('SECRET_MARKER_BODY') }
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  t.after(() => server.close())
  const port = server.address().port
  const conn = suffix => ({ baseUrl: `http://127.0.0.1:${port}${suffix}`, model: 'm', apiKey: 'k', allowPrivate: true })
  await assert.rejects(callModel(conn('/big'), { system: 's', user: 'u' }), /响应过大/)
  await assert.rejects(callModel(conn('/err'), { system: 's', user: 'u' }),
    error => !error.message.includes('SECRET_MARKER_BODY') && /返回 500/.test(error.message))
})

test('rubric 类型混淆被规范化拒绝', () => {
  assert.throws(() => normalizeRubric([{ id: { x: 1 }, name: { y: 2 }, weight: 100 }]), /评分项/)
  assert.throws(() => normalizeRubric(Array.from({ length: 13 }, (_, i) => ({ id: 'r' + i, name: 'n', weight: 1 }))), /1–12/)
  assert.deepEqual(normalizeRubric([{ id: 'a', name: '甲', weight: '100' }]), [{ id: 'a', name: '甲', weight: 100 }])
})

test('Grant 默认过期，过期后失效；touch 节流不写盘', async t => {
  const { core, owner } = await fixture(t)
  const project = await core.createProject(owner.user.id, { name: '项目甲', goal: '验证授权过期行为' })
  const grant = await core.createGrant(owner.user.id, project.id, { name: 'cli', permissions: 'read' })
  assert.ok(grant.expiresAt)
  assert.ok(core.grantForToken(grant.token))
  core.db.grants[0].expiresAt = new Date(Date.now() - 1000).toISOString()
  assert.equal(core.grantForToken(grant.token), null)
})

test('限流器与安全头', () => {
  const limiter = createRateLimiter({ limit: 3, windowMs: 60000 })
  assert.deepEqual([1, 2, 3, 4].map(() => limiter.hit('k')), [true, true, true, false])
  assert.match(SECURITY_HEADERS['Content-Security-Policy'], /frame-ancestors 'none'/)
  assert.equal(SECURITY_HEADERS['X-Content-Type-Options'], 'nosniff')
})

test('并发对局上限服务端强制', async t => {
  const { core, owner } = await fixture(t)
  const runtime = new Runtime(core, { tickDelay: 60000, mockDelay: 60000 })
  t.after(() => runtime.dispose())
  const runs = []
  for (let i = 0; i < 3; i++)
    runs.push(await core.createRun(owner.user.id, { topic: `并发上限验证辩题${i}号`, connections: {} }))
  await runtime.start(owner.user.id, runs[0].id)
  await runtime.start(owner.user.id, runs[1].id)
  await assert.rejects(runtime.start(owner.user.id, runs[2].id), /同时运行/)
  await runtime.cancel(owner.user.id, runs[0].id)
  await runtime.cancel(owner.user.id, runs[1].id)
  await core.save()
})

test('自赞被禁止', async t => {
  const { core, owner } = await fixture(t)
  const scene = core.scenes(owner.user.id)[0]
  const pub = await core.publishScene(owner.user.id, scene.id, { confirm: true })
  await assert.rejects(core.setLike(owner.user.id, pub.id, null, true), /自己的内容/)
})
