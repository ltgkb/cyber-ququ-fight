import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Core, DEBATE_SCENE } from './core.mjs'
import { Runtime } from './runtime.mjs'

async function fixture() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'commons-test-'))
  const core = await new Core(dir).init()
  const { user } = await core.setup('测试负责人', 'secret12345')
  const runtime = new Runtime(core, { tickDelay: 0, mockDelay: 0 })
  return { dir, core, user, runtime }
}
async function cleanup(f) { f.runtime.dispose(); await f.core.writeQueue; await rm(f.dir, { recursive: true, force: true }) }
async function waitFor(fn, timeout = 4000) {
  const start = Date.now()
  while (Date.now() - start < timeout) { if (await fn()) return; await new Promise(r => setTimeout(r, 15)) }
  throw new Error('waitFor timeout')
}

test('首次初始化无默认凭据，登录与密钥脱敏有效', async () => {
  const f = await fixture()
  try {
    assert.equal(f.core.needsSetup(), false)
    assert.equal(f.core.userForToken('bad-token'), null)
    const { user, token } = await f.core.login('测试负责人', 'secret12345')
    assert.equal(user.role, 'owner'); assert.ok(f.core.userForToken(token))
    const c = await f.core.addConnection(user.id, { name: '私密接口', provider: 'openai', baseUrl: 'https://example.com/v1', model: 'test', apiKey: 'sk-secret' })
    assert.equal(c.apiKey, undefined); assert.equal(c.apiKeyEncrypted, undefined); assert.equal(c.hasApiKey, true)
    assert.equal(JSON.stringify(f.core.connections(user.id)).includes('sk-secret'), false)
    const persisted = await readFile(path.join(f.dir, 'commons-db.json'), 'utf8')
    assert.equal(persisted.includes('sk-secret'), false)
    assert.equal(persisted.includes('"apiKey"'), false)
    const provider = f.core.providerConnection(user.id, c.id)
    assert.equal(provider.apiKey, 'sk-secret'); assert.equal(provider.apiKeyEncrypted, undefined)
    const stored = f.core.connection(user.id, c.id)
    stored.apiKey = 'sk-legacy'; delete stored.apiKeyEncrypted; await f.core.save()
    const migrated = await new Core(f.dir).init()
    assert.equal(migrated.providerConnection(user.id, c.id).apiKey, 'sk-legacy')
    assert.equal((await readFile(path.join(f.dir, 'commons-db.json'), 'utf8')).includes('sk-legacy'), false)
    const key = Buffer.from((await readFile(path.join(f.dir, '.commons-key'), 'utf8')).trim(), 'base64')
    assert.equal(key.length, 32)
    await assert.rejects(() => f.core.addConnection(user.id, { name: '危险接口', baseUrl: 'http://example.com/v1', model: 'x' }), /HTTPS/)
  } finally { await cleanup(f) }
})

test('跨用户私有资源不可读取', async () => {
  const f = await fixture()
  try {
    const project = await f.core.createProject(f.user.id, { name: '私有项目', goal: '验证访问隔离' })
    assert.equal(f.core.project(f.user.id, project.id).id, project.id)
    assert.throws(() => f.core.project('another-user', project.id), /无权访问/)
    const run = await f.core.createRun(f.user.id, { topic: '私有辩论资源是否隔离', connections: {} })
    assert.throws(() => f.core.run('another-user', run.id), /无权访问/)
  } finally { await cleanup(f) }
})

test('Mock 完整赛程生成 15 次调用、稳定事件与可引用裁判报告', async () => {
  const f = await fixture()
  try {
    const run = await f.core.createRun(f.user.id, { topic: '人工智能辅助学习应当进入课堂', connections: { pro: 'mock', con: 'mock', judge: 'mock' } })
    await f.core.updateTeamNotes(f.user.id, run.id, 'pro', 'TOP-SECRET-PRO-NOTE')
    await f.runtime.start(f.user.id, run.id)
    await waitFor(() => f.core.run(f.user.id, run.id).status === 'completed')
    const done = f.core.run(f.user.id, run.id)
    assert.equal(done.turnIndex, 15); assert.equal(done.usage.calls, 15)
    assert.equal(done.events.filter(e => e.type === 'speech').length, 14)
    assert.equal(done.events.at(-1).type, 'run.completed')
    assert.deepEqual(done.events.map(e => e.seq), Array.from({ length: done.events.length }, (_, i) => i + 1))
    const ids = new Set(done.events.map(e => e.id))
    assert.ok(done.result.dimensions.every(d => d.citations.every(id => ids.has(id))))
    const exported = f.core.exportRun(f.user.id, run.id, 'json', true).content
    assert.equal(exported.includes('TOP-SECRET-PRO-NOTE'), false)
    assert.equal(exported.includes('apiKey'), false)
    assert.equal(exported.includes('connectionId'), false)
  } finally { await cleanup(f) }
})

test('真人占席强制执行轮次且重复请求幂等', async () => {
  const f = await fixture()
  try {
    const run = await f.core.createRun(f.user.id, { topic: '真人发言轮次必须受到保护', mode: 'human', humanSeat: 'pro1', connections: {} })
    await f.runtime.start(f.user.id, run.id)
    await waitFor(() => f.core.run(f.user.id, run.id).status === 'waiting')
    const before = f.core.run(f.user.id, run.id)
    assert.equal(before.events.filter(e => e.type === 'speech').length, 0)
    await f.runtime.afterHumanSubmit(f.user.id, run.id, { text: '这是我的真实发言。', idempotencyKey: 'same-request' })
    await f.runtime.afterHumanSubmit(f.user.id, run.id, { text: '重复内容不应出现。', idempotencyKey: 'same-request' })
    const after = f.core.run(f.user.id, run.id)
    assert.equal(after.events.filter(e => e.type === 'speech' && e.actor === 'pro1').length, 1)
    assert.equal(after.turnIndex, 1)
    await assert.rejects(() => f.core.submitHumanSpeech(f.user.id, run.id, { text: '越权插话', idempotencyKey: 'other' }), /当前不是/)
  } finally { await cleanup(f) }
})

test('真人重复提交不重复调度，暂停后立即恢复不会丢失新调用', async () => {
  const f = await fixture()
  try {
    f.runtime.mockDelay = 40
    const run = await f.core.createRun(f.user.id, { topic: '重复提交和暂停恢复必须保持调用代际一致', mode: 'human', humanSeat: 'pro1', connections: {} })
    await f.runtime.start(f.user.id, run.id)
    await waitFor(() => f.core.run(f.user.id, run.id).status === 'waiting')
    await Promise.all([
      f.runtime.afterHumanSubmit(f.user.id, run.id, { text: '只应提交一次的真人立论。', idempotencyKey: 'same-human-turn' }),
      f.runtime.afterHumanSubmit(f.user.id, run.id, { text: '重复请求不得再次推进。', idempotencyKey: 'same-human-turn' }),
    ])
    await waitFor(() => f.core.run(f.user.id, run.id).usage.calls === 1)
    await new Promise(r => setTimeout(r, 10))
    assert.equal(f.core.run(f.user.id, run.id).usage.calls, 1)
    await f.runtime.pause(f.user.id, run.id)
    await f.runtime.resume(f.user.id, run.id)
    for (let i = 0; i < 8; i++) {
      await waitFor(() => ['waiting', 'completed', 'failed'].includes(f.core.run(f.user.id, run.id).status)).catch(error => {
        const current = f.core.run(f.user.id, run.id)
        throw new Error(`${error.message}: ${JSON.stringify({ status: current.status, turnIndex: current.turnIndex, usage: current.usage, error: current.error, active: f.runtime.active.has(run.id), token: f.runtime.tokens.has(run.id) })}`)
      })
      const current = f.core.run(f.user.id, run.id)
      if (current.status === 'completed') break
      if (current.status === 'failed') throw new Error(current.error?.message)
      await f.runtime.afterHumanSubmit(f.user.id, run.id, { text: `真人后续发言 ${i}`, idempotencyKey: `later-human-${i}` })
    }
    const done = f.core.run(f.user.id, run.id)
    assert.equal(done.status, 'completed')
    assert.equal(done.turnIndex, 15)
    assert.equal(done.events.filter(e => e.type === 'speech' && e.actor !== 'judge').length, 14)
    assert.equal(done.events.filter(e => e.type === 'speech' && e.actor === 'pro1').length, 2) // 4v4 赛程：一辩立论 + 自由交锋
    assert.equal(done.events.filter(e => e.type === 'speech' && e.actor === 'pro1')[0].payload.text, '只应提交一次的真人立论。')
    assert.equal(done.usage.calls, 14) // 15 步 - 真人 2 席 + 暂停中止后重试 1 次
  } finally { await cleanup(f) }
})

test('暂停不启动新调用，恢复后继续同一席位', async () => {
  const f = await fixture()
  try {
    const run = await f.core.createRun(f.user.id, { topic: '暂停期间不应产生模型请求', connections: {} })
    await f.runtime.start(f.user.id, run.id)
    await f.runtime.pause(f.user.id, run.id)
    const count = f.core.run(f.user.id, run.id).usage.calls
    await new Promise(r => setTimeout(r, 80))
    assert.equal(f.core.run(f.user.id, run.id).usage.calls, count)
    await f.runtime.resume(f.user.id, run.id)
    await waitFor(() => f.core.run(f.user.id, run.id).status === 'completed')
    assert.equal(f.core.run(f.user.id, run.id).usage.calls, 15)
  } finally { await cleanup(f) }
})

test('调用硬上限自动暂停并保留已完成状态', async () => {
  const f = await fixture()
  try {
    const run = await f.core.createRun(f.user.id, { topic: '预算必须限制所有模型调用', connections: {} })
    f.core.run(f.user.id, run.id).budget.maxCalls = 2
    await f.runtime.start(f.user.id, run.id)
    await waitFor(() => f.core.run(f.user.id, run.id).status === 'paused')
    const paused = f.core.run(f.user.id, run.id)
    assert.equal(paused.usage.calls, 2); assert.equal(paused.error.code, 'BUDGET_CALLS'); assert.equal(paused.turnIndex, 2)
    await assert.rejects(() => f.runtime.resume(f.user.id, run.id), /预算已耗尽/)
  } finally { await cleanup(f) }
})

test('项目 v1 提案批准、旧基线冲突、交接与游标完整闭环', async () => {
  const f = await fixture()
  try {
    let p = await f.core.createProject(f.user.id, { name: 'Commons 研发', goal: '完成可验证的双闭环' })
    await f.core.addTask(f.user.id, p.id, { title: '验证调度', acceptance: '全部规则测试通过' })
    await f.core.addParticipant(f.user.id, p.id, 'GPT')
    await f.core.addParticipant(f.user.id, p.id, 'Claude')
    p = await f.core.submitChange(f.user.id, p.id, { title: '调度实现', content: '完成引擎与测试', baseVersion: 1, author: 'GPT', taskId: 'T-01' })
    assert.equal(p.changesets[0].status, 'pending')
    p = await f.core.approveChange(f.user.id, p.id, 'C-01')
    assert.equal(p.version, 2); assert.equal(p.tasks[0].status, 'done')
    const cursor = p.cursors.find(c => c.name === 'Claude')
    const handoff = f.core.handoff(f.user.id, p.id, cursor.id)
    assert.equal(handoff.currentVersion, 2); assert.equal(handoff.sinceVersion, 0); assert.equal(handoff.changedArtifacts.length, 2)
    p = await f.core.submitChange(f.user.id, p.id, { title: '过期修改', content: '不能静默覆盖', baseVersion: 1, author: 'GPT' })
    assert.equal(p.changesets.at(-1).status, 'conflict')
    await assert.rejects(() => f.core.approveChange(f.user.id, p.id, 'C-02'), /基线已落后/)
    p = await f.core.approveChange(f.user.id, p.id, 'C-02', '人工确认与 v2 兼容并合并')
    assert.equal(p.version, 3)
    await f.core.markSynced(f.user.id, p.id, p.cursors.find(c => c.name === 'Claude').id)
    p = f.core.project(f.user.id, p.id)
    assert.equal(p.cursors.find(c => c.name === 'Claude').version, 3)
    assert.equal(f.core.handoff(f.user.id, p.id, p.cursors.find(c => c.name === 'Claude').id).changedArtifacts.length, 0)
  } finally { await cleanup(f) }
})

test('场景权重校验与持久化重启恢复', async () => {
  const f = await fixture()
  try {
    await assert.rejects(() => f.core.forkScene(f.user.id, DEBATE_SCENE.id, { name: '非法评分', rubric: [{ id: 'x', name: 'X', weight: 20 }] }), /合计 100/)
    const p = await f.core.createProject(f.user.id, { name: '重启恢复', goal: '确认事件和版本不丢失' })
    await f.core.writeQueue
    const reopened = await new Core(f.dir).init()
    assert.equal(reopened.project(f.user.id, p.id).version, 1)
    assert.equal(reopened.needsSetup(), false)
  } finally { await cleanup(f) }
})
