import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Core } from './core.mjs'
import { Runtime } from './runtime.mjs'
import { applyJudgeWeightOverrides, JUDGES } from './judges.mjs'

const TOPIC = '远程办公应当成为默认选项' // Mock 裁判下正方占优，便于断言徽章
async function fixture() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'commons-coop-'))
  const core = await new Core(dir).init()
  const { user: host } = await core.setup('房主甲', 'secret12345')
  const runtime = new Runtime(core, { tickDelay: 0, mockDelay: 0 })
  let n = 0
  const addUser = async name => {
    const { code } = await core.invite(host.id)
    const { user } = await core.join(name || `队友${++n}`, 'secret12345', code)
    return user
  }
  return { dir, core, host, runtime, addUser }
}
async function cleanup(f) { for (const run of f.core.db.runs) if (!['completed', 'cancelled'].includes(run.status)) run.status = 'cancelled'; f.runtime.dispose(); await new Promise(r => setTimeout(r, 150)); f.runtime.dispose(); await f.core.save().catch(() => {}); await rm(f.dir, { recursive: true, force: true }) }
async function waitFor(fn, timeout = 6000) {
  const start = Date.now()
  while (Date.now() - start < timeout) { if (await fn()) return; await new Promise(r => setTimeout(r, 15)) }
  throw new Error('waitFor timeout')
}
// 驱动合作局到完赛：轮到真人就以席位本人提交（可扩写），机器人/AI 自动推进。
async function driveToEnd(f, runId, { expand = false } = {}) {
  for (let i = 0; i < 300; i++) {
    const run = f.core.db.runs.find(r => r.id === runId)
    if (run.status === 'completed') return run
    if (run.status === 'failed') throw new Error(`run failed: ${run.error?.message}`)
    if (run.status === 'waiting') {
      const step = run.schedule[run.turnIndex]
      const participant = run.participants.find(p => p.seat === step.seat)
      await f.runtime.afterHumanSubmit(participant.userId, runId,
        { text: `我方要点：标准可检验、成本可计量、边界可退出（${step.phaseName}）`, expand, idempotencyKey: `drive-${run.turnIndex}` })
    } else await new Promise(r => setTimeout(r, 15))
  }
  throw new Error('driveToEnd timeout')
}

test('邀请码加入、席位认领冲突/换位/释放、踢人、转让房主、加入前费用模式可见', async () => {
  const f = await fixture()
  try {
    const guest = await f.addUser('队友乙'), guest2 = await f.addUser('队友丙')
    const run = await f.core.createRun(f.host.id, { mode: 'coop', topic: TOPIC, humanTeam: 'con', difficulty: 'normal', feeMode: 'split' })
    assert.equal(run.status, 'lobby')
    assert.match(run.coop.code, /^[A-Z2-9]{6}$/)
    assert.equal(run.coop.members[0].seat, 'con1')
    const preview = f.core.coopPreview(run.coop.code.toLowerCase())
    assert.equal(preview.feeMode, 'split'); assert.equal(preview.feeModeLabel, '各付各的')
    assert.equal(preview.difficultyLabel, '普通'); assert.equal(preview.humanTeam, 'con')
    await assert.rejects(() => f.core.joinCoop(guest.id, 'ZZZZZZ'), /邀请码无效/)
    await f.core.joinCoop(guest.id, run.coop.code)
    await f.core.claimCoopSeat(guest.id, run.id, 'con2')
    await f.core.joinCoop(guest2.id, run.coop.code)
    await assert.rejects(() => f.core.claimCoopSeat(guest2.id, run.id, 'con2'), /已被队友认领/)
    await assert.rejects(() => f.core.claimCoopSeat(guest2.id, run.id, 'pro1'), /只能认领己方/)
    await f.core.claimCoopSeat(guest.id, run.id, 'con3') // 换位释放 con2
    await f.core.claimCoopSeat(guest2.id, run.id, 'con2')
    await f.core.releaseCoopSeat(guest2.id, run.id)
    await assert.rejects(() => f.core.kickCoopMember(guest.id, run.id, guest2.id), /只有房主/)
    await f.core.kickCoopMember(f.host.id, run.id, guest2.id)
    assert.equal(f.core.run(f.host.id, run.id).coop.members.length, 2)
    assert.throws(() => f.core.run(guest2.id, run.id), /无权访问/)
    await f.core.transferCoopHost(f.host.id, run.id, guest.id)
    assert.equal(f.core.run(f.host.id, run.id).coop.hostId, guest.id)
    // 大厅不推进：无发言事件、turnIndex 为 0
    const lobby = f.core.run(f.host.id, run.id)
    assert.equal(lobby.turnIndex, 0)
    assert.equal(lobby.events.filter(e => e.type === 'speech').length, 0)
  } finally { await cleanup(f) }
})

test('非席位提交被拒、队内频道权限隔离且不进公开回放/导出', async () => {
  const f = await fixture()
  try {
    const guest = await f.addUser('队友乙'), outsider = await f.addUser('路人丁')
    const run = await f.core.createRun(f.host.id, { mode: 'coop', topic: TOPIC, difficulty: 'easy' })
    await f.core.joinCoop(guest.id, run.coop.code)
    await f.core.claimCoopSeat(guest.id, run.id, 'pro2')
    await f.core.postCoopChat(f.host.id, run.id, '战术暗号：先立标准再拆前提')
    assert.equal(f.core.coopChat(guest.id, run.id).messages.length, 1)
    assert.throws(() => f.core.coopChat(outsider.id, run.id), /只有本队队友/)
    await assert.rejects(() => f.core.postCoopChat(outsider.id, run.id, '偷看'), /只有本队队友/)
    await f.runtime.startCoop(f.host.id, run.id)
    await waitFor(() => f.core.run(f.host.id, run.id).status === 'waiting')
    await assert.rejects(() => f.runtime.afterHumanSubmit(guest.id, run.id, { text: '抢一辩发言' }), /只有该辩位的本人/)
    await assert.rejects(() => f.runtime.afterHumanSubmit(outsider.id, run.id, { text: '路人插话' }), /无权访问/)
    const done = await driveToEnd(f, run.id)
    assert.equal(done.status, 'completed')
    const replay = f.core.previewReplay(f.host.id, run.id)
    assert.equal(JSON.stringify(replay).includes('战术暗号'), false)
    assert.equal(JSON.stringify(replay).includes(run.coop.code), false)
    const exported = f.core.exportRun(f.host.id, run.id, 'json', false)
    assert.equal(exported.content.includes('战术暗号'), false)
    // 机器人方自动推进：反方四席均为机器人发言
    const robotSpeeches = done.events.filter(e => e.type === 'speech' && e.actor.startsWith('con'))
    assert.ok(robotSpeeches.length >= 6)
    assert.ok(robotSpeeches.every(e => e.payload.source === 'ai'))
  } finally { await cleanup(f) }
})

test('普通档完整跑通：AI 扩写标注提纲对照、计入预算、普通首胜徽章与去重计数', async () => {
  const f = await fixture()
  try {
    const run = await f.core.createRun(f.host.id, { mode: 'coop', topic: TOPIC, difficulty: 'normal' })
    assert.equal(run.coop.turnTimeoutSec, 180)
    assert.equal(run.coop.degraded, true) // 无真实模型降级强化 Mock 并明示
    assert.match(run.coop.degradedNote, /降级为强化 Mock/)
    await f.runtime.startCoop(f.host.id, run.id)
    await waitFor(() => f.core.run(f.host.id, run.id).status === 'waiting')
    const callsBefore = f.core.run(f.host.id, run.id).usage.calls
    await f.runtime.afterHumanSubmit(f.host.id, run.id, { text: '要点：覆盖广、成本低', expand: true, idempotencyKey: 'expand-1' })
    const speech = f.core.run(f.host.id, run.id).events.find(e => e.type === 'speech')
    assert.equal(speech.payload.source, 'ai-expanded')
    assert.equal(speech.payload.sourceLabel, '提纲+AI扩写')
    assert.equal(speech.payload.outline, '要点：覆盖广、成本低')
    assert.ok(speech.payload.expanded.includes('要点：覆盖广、成本低'))
    assert.ok(f.core.run(f.host.id, run.id).usage.calls > callsBefore) // 扩写计入预算
    const done = await driveToEnd(f, run.id)
    assert.equal(done.result.winner, 'pro')
    assert.equal(done.achievements.length, 1)
    assert.equal(done.achievements[0].label, '初露锋芒')
    assert.equal(done.achievements[0].first, true)
    assert.ok(done.result.dimensions.length === 6) // 六维雷达数据照常
    // 重复结算不重复计数
    f.core.awardCoopAchievements(done)
    assert.equal(f.core.achievementsFor(f.host.id)[0].count, 1)
    // 再赢一场只累计次数、不重复建条目
    const run2 = await f.core.createRun(f.host.id, { mode: 'coop', topic: TOPIC, difficulty: 'normal' })
    await f.runtime.startCoop(f.host.id, run2.id)
    await driveToEnd(f, run2.id)
    const badges = f.core.achievementsFor(f.host.id)
    assert.equal(badges.length, 1); assert.equal(badges[0].count, 2)
    assert.equal(f.core.profile(f.host.id, f.host.id).achievements[0].label, '初露锋芒')
  } finally { await cleanup(f) }
})

test('三档选择与降级标注、地狱扩写被拒、字数上限与粘贴标注', async () => {
  const f = await fixture()
  try {
    const easy = await f.core.createRun(f.host.id, { mode: 'coop', topic: TOPIC, difficulty: 'easy' })
    assert.equal(easy.coop.turnTimeoutSec, null); assert.equal(easy.coop.degraded, false)
    assert.ok(easy.participants.filter(p => p.robot).every(p => p.persona.personality === 'gentle'))
    const hell = await f.core.createRun(f.host.id, { mode: 'coop', topic: TOPIC, difficulty: 'hell' })
    assert.equal(hell.coop.turnTimeoutSec, 180); assert.equal(hell.coop.degraded, true)
    assert.ok(hell.participants.filter(p => p.robot).every(p => ['sharp', 'sophist'].includes(p.persona.personality)))
    await f.runtime.startCoop(f.host.id, hell.id)
    await waitFor(() => f.core.run(f.host.id, hell.id).status === 'waiting')
    await assert.rejects(() => f.runtime.afterHumanSubmit(f.host.id, hell.id, { text: '要点', expand: true }), /地狱档无 AI 辅助/)
    await assert.rejects(() => f.runtime.afterHumanSubmit(f.host.id, hell.id, { text: '长'.repeat(2001) }), /最多 2000 字/)
    await f.runtime.afterHumanSubmit(f.host.id, hell.id, { text: '我方立论原文，标准明确。', pasteChars: 800, idempotencyKey: 'hell-1' })
    const speech = f.core.run(f.host.id, hell.id).events.find(e => e.type === 'speech')
    assert.equal(speech.payload.source, 'human'); assert.equal(speech.payload.sourceLabel, '真人原文')
    assert.equal(speech.payload.suspectedPaste, true); assert.equal(speech.payload.pasteChars, 800)
    // 有真实模型连接时普通档自动选用且不降级
    const conn = await f.core.addConnection(f.host.id, { name: '真模型', provider: 'openai', baseUrl: 'https://example.com/v1', model: 'm1', apiKey: 'sk-x' })
    const normal = await f.core.createRun(f.host.id, { mode: 'coop', topic: TOPIC, difficulty: 'normal' })
    assert.equal(normal.coop.robotConnectionId, conn.id); assert.equal(normal.coop.degraded, false)
  } finally { await cleanup(f) }
})

test('超时 AI 代打、简单档软上限代打、房主强制推进', async () => {
  const f = await fixture()
  try {
    const run = await f.core.createRun(f.host.id, { mode: 'coop', topic: TOPIC, difficulty: 'normal', turnTimeoutSec: 1 })
    await f.runtime.startCoop(f.host.id, run.id)
    await waitFor(() => f.core.db.runs.find(r => r.id === run.id).events.some(e => e.type === 'speech' && e.payload.source === 'ai-timeout'))
    const timeoutSpeech = f.core.db.runs.find(r => r.id === run.id).events.find(e => e.payload.source === 'ai-timeout')
    assert.match(timeoutSpeech.payload.sourceLabel, /AI代打/)
    await f.runtime.cancel(f.host.id, run.id)

    const easy = await f.core.createRun(f.host.id, { mode: 'coop', topic: TOPIC, difficulty: 'easy', softTimeoutSec: 2 })
    assert.equal(easy.coop.turnTimeoutSec, null); assert.equal(easy.coop.softTimeoutSec, 2)
    await f.runtime.startCoop(f.host.id, easy.id)
    await waitFor(() => f.core.run(f.host.id, easy.id).status === 'waiting')
    assert.equal(f.core.run(f.host.id, easy.id).waiting.deadlineAt, null) // 不限时无硬截止
    await waitFor(() => f.core.db.runs.find(r => r.id === easy.id).events.some(e => e.type === 'speech' && /软上限/.test(e.payload.sourceLabel || '')), 5000)
    await f.runtime.cancel(f.host.id, easy.id)

    const forced = await f.core.createRun(f.host.id, { mode: 'coop', topic: TOPIC, difficulty: 'easy' })
    const guest = await f.addUser('队友乙')
    await f.core.joinCoop(guest.id, forced.coop.code)
    await f.runtime.startCoop(f.host.id, forced.id)
    await waitFor(() => f.core.run(f.host.id, forced.id).status === 'waiting')
    await assert.rejects(() => f.runtime.forceAdvanceCoop(guest.id, forced.id), /只有房主/)
    await f.runtime.forceAdvanceCoop(f.host.id, forced.id)
    await waitFor(() => f.core.db.runs.find(r => r.id === forced.id).events.some(e => e.type === 'speech' && /强制推进/.test(e.payload.sourceLabel || '')))
  } finally { await cleanup(f) }
})

test('徽章：降级地狱不发、未发言不发、未降级地狱发地狱终结者', async () => {
  const f = await fixture()
  try {
    const guest = await f.addUser('队友乙')
    const run = await f.core.createRun(f.host.id, { mode: 'coop', topic: TOPIC, difficulty: 'hell' })
    await f.core.joinCoop(guest.id, run.coop.code)
    await f.core.claimCoopSeat(guest.id, run.id, 'pro2')
    await f.runtime.startCoop(f.host.id, run.id)
    const done = await driveToEnd(f, run.id) // 降级地狱（Mock）
    assert.equal(done.result.winner, 'pro')
    assert.deepEqual(done.achievements, [])
    assert.match(done.achievementNote, /Mock 降级.*不发放/)
    assert.equal(f.core.achievementsFor(f.host.id).length, 0)

    // 未降级地狱 + 发言门槛：构造结算（房主发言、队友全程代打未发言）
    const run2 = await f.core.createRun(f.host.id, { mode: 'coop', topic: TOPIC, difficulty: 'hell' })
    await f.core.joinCoop(guest.id, run2.coop.code)
    await f.core.claimCoopSeat(guest.id, run2.id, 'pro2')
    f.core.prepareCoopStart(f.host.id, run2.id)
    const raw = f.core.db.runs.find(r => r.id === run2.id)
    raw.coop.degraded = false; raw.status = 'completed'
    raw.result = { winner: 'pro', scores: { pro: 90, con: 80 } }
    f.core.appendEvent(raw, 'speech', 'pro1', { phase: 'opening', phaseName: '一辩立论', text: '房主原文', team: 'pro', source: 'human' })
    f.core.appendEvent(raw, 'speech', 'pro2', { phase: 'rebuttal', phaseName: '二辩驳论', text: '代打', team: 'pro', source: 'ai-timeout' })
    const awards = f.core.awardCoopAchievements(raw)
    assert.equal(awards.length, 1); assert.equal(awards[0].label, '地狱终结者'); assert.equal(awards[0].userId, f.host.id)
    assert.match(raw.achievementNote, /未提交本人发言/)
    assert.equal(f.core.achievementsFor(guest.id).length, 0)
  } finally { await cleanup(f) }
})

test('合作局蛐蛐补位结算权重 0.5', async () => {
  const f = await fixture()
  try {
    const cricket = await f.core.createCricket(f.host.id, { name: '补位蛐', personality: 'data' })
    const run = await f.core.createRun(f.host.id, { mode: 'coop', topic: TOPIC, difficulty: 'normal' })
    await f.core.assignCoopSeat(f.host.id, run.id, 'pro3', { type: 'cricket', cricketId: cricket.id })
    await assert.rejects(() => f.core.assignCoopSeat(f.host.id, run.id, 'pro4', { type: 'cricket', cricketId: cricket.id }), /不能重复占席/)
    await f.runtime.startCoop(f.host.id, run.id)
    const raw = f.core.db.runs.find(r => r.id === run.id)
    assert.equal(raw.cricketWeight, 0.5)
    const done = await driveToEnd(f, run.id)
    assert.equal(done.cricketSettlement.length, 1)
    assert.equal(done.cricketSettlement[0].weight, 0.5)
    assert.equal(done.cricketSettlement[0].cricketId, cricket.id)
  } finally { await cleanup(f) }
})

test('扩写付费：房主请客/各付各的/PVP 本人连接/无连接不可扩写/托管局无扩写', async () => {
  const f = await fixture()
  try {
    const guest = await f.addUser('队友乙')
    const hostConn = await f.core.addConnection(f.host.id, { name: '房主模型', provider: 'openai', baseUrl: 'https://example.com/v1', model: 'host-m' })
    const guestConn = await f.core.addConnection(guest.id, { name: '队友模型', provider: 'openai', baseUrl: 'https://example.com/v1', model: 'guest-m' })
    const treat = await f.core.createRun(f.host.id, { mode: 'coop', topic: TOPIC, difficulty: 'normal', feeMode: 'host', aiConnectionId: hostConn.id })
    assert.deepEqual(f.runtime.expandConnectionFor(f.core.db.runs.find(r => r.id === treat.id), guest.id, {}),
      { ownerId: f.host.id, connectionId: hostConn.id })
    const split = await f.core.createRun(f.host.id, { mode: 'coop', topic: TOPIC, difficulty: 'normal', feeMode: 'split' })
    assert.deepEqual(f.runtime.expandConnectionFor(f.core.db.runs.find(r => r.id === split.id), guest.id, {}),
      { ownerId: guest.id, connectionId: guestConn.id })
    const poor = await f.addUser('无连接丙')
    assert.throws(() => f.runtime.expandConnectionFor(f.core.db.runs.find(r => r.id === split.id), poor.id, {}), /各付各的.*原文提交/)
    // PVP：走本人连接；无真实连接不可扩写
    const pvp = await f.core.createRun(guest.id, { topic: TOPIC, mode: 'human', humanSeat: 'pro1', matchMode: 'pvp', connections: {} })
    assert.deepEqual(f.runtime.expandConnectionFor(f.core.db.runs.find(r => r.id === pvp.id), guest.id, {}),
      { ownerId: guest.id, connectionId: guestConn.id })
    const pvpPoor = await f.core.createRun(poor.id, { topic: TOPIC, mode: 'human', humanSeat: 'pro1', matchMode: 'pvp', connections: {} })
    assert.throws(() => f.runtime.expandConnectionFor(f.core.db.runs.find(r => r.id === pvpPoor.id), poor.id, {}), /PVP 扩写需用你自己的/)
    // 托管蛐蛐局（全 AI）扩写被接口拒绝
    const cricket = await f.core.createCricket(f.host.id, { name: '托管蛐', personality: 'sharp' })
    const managed = await f.core.createRun(f.host.id, { topic: TOPIC, cricketAssignments: { pro1: cricket.id }, connections: {} })
    await assert.rejects(() => f.runtime.afterHumanSubmit(f.host.id, managed.id, { text: '要点', expand: true }), /托管局没有 AI 扩写/)
  } finally { await cleanup(f) }
})

test('裁判权重环境变量覆盖（合法生效、非法保留默认）', () => {
  const overridden = applyJudgeWeightOverrides(JUDGES, JSON.stringify({
    logic: { opening: 10, attack: 10, defense: 10, logic: 40, evidence: 20, adaptation: 10 },
    gentle: { opening: 99, attack: 99, defense: 0, logic: 0, evidence: 0, adaptation: 0 },
  }))
  assert.equal(overridden.find(j => j.id === 'logic').weights.logic, 40)
  assert.equal(overridden.find(j => j.id === 'gentle').weights.opening,
    JUDGES.find(j => j.id === 'gentle').weights.opening)
  assert.equal(applyJudgeWeightOverrides(JUDGES, 'not-json'), JUDGES)
})

test('托管挑战方买单：未开启拒绝、挑战方无连接/预算不足拒绝、托管方不扣费、场次上限暂停', async () => {
  const f = await fixture()
  try {
    const challenger = await f.addUser('挑战方乙')
    // 默认关闭：托管方未开启拒绝
    assert.equal(f.core.hostedSettingsView(f.host.id).enabled, false)
    assert.equal(f.core.checkHostedMatch(f.host.id, { challengerId: challenger.id }).reason, 'hosted-disabled')
    await f.core.updateHostedSettings(f.host.id, { enabled: true, dailyMatchLimit: 2 })
    // 挑战方无真实连接拒绝（挑战方买单）
    assert.equal(f.core.checkHostedMatch(f.host.id, { challengerId: challenger.id }).reason, 'challenger-no-connection')
    const conn = await f.core.addConnection(challenger.id, { name: '挑战方模型', provider: 'openai', baseUrl: 'https://example.com/v1', model: 'c-m' })
    const ok = await f.core.recordHostedMatch(f.host.id, { challengerId: challenger.id, estimatedCalls: 15 })
    assert.equal(ok.allowed, true); assert.equal(ok.payerId, challenger.id); assert.equal(ok.connectionId, conn.id)
    // 托管方不扣费，只记场次；挑战方扣调用预算
    assert.equal(f.core.hostedSettingsView(f.host.id).usedToday.calls, 0)
    assert.equal(f.core.hostedSettingsView(f.host.id).usedToday.matches, 1)
    assert.equal(f.core.hostedSettingsView(challenger.id).usedToday.challengerCalls, 15)
    // 挑战方预算不足拒绝
    await f.core.updateHostedSettings(challenger.id, { dailyChallengerCallLimit: 20 })
    assert.equal(f.core.checkHostedMatch(f.host.id, { challengerId: challenger.id, estimatedCalls: 15 }).reason, 'challenger-budget')
    await f.core.updateHostedSettings(challenger.id, { dailyChallengerCallLimit: 200 })
    // 达可选场次上限自动暂停并通知托管方，之后拒绝
    await f.core.recordHostedMatch(f.host.id, { challengerId: challenger.id, estimatedCalls: 15 })
    assert.equal(f.core.hostedSettingsView(f.host.id).paused, true)
    assert.ok(f.core.db.notifications.some(n => n.userId === f.host.id && n.type === 'hosted-paused'))
    assert.equal(f.core.checkHostedMatch(f.host.id, { challengerId: challenger.id }).allowed, false)
    assert.equal(f.core.hostedStatusFor(f.host.id).remainingMatches, 0)
  } finally { await cleanup(f) }
})

test('同回合并发扩写只扣一次预算，冲突提交不覆盖发言', async () => {
  const f = await fixture()
  try {
    const { id } = await f.core.createRun(f.host.id, { mode: 'coop', topic: TOPIC, difficulty: 'normal' })
    const run = f.core.run(f.host.id, id)
    await f.runtime.startCoop(f.host.id, id)
    await waitFor(() => run.status === 'waiting')
    f.runtime.schedule = () => {} // 隔离后续机器人调用
    const calls = run.usage.calls
    const send = key => f.runtime.afterHumanSubmit(f.host.id, id, { text: '成本低', expand: true, idempotencyKey: key })
    const results = await Promise.allSettled([send('x'), send(' x '), send('y')])
    assert.equal(run.usage.calls, calls + 1)
    assert.deepEqual(results.map(r => r.status), ['fulfilled', 'fulfilled', 'rejected'])
    assert.equal(results[2].reason.code, 'SUBMIT_IN_PROGRESS')
    assert.equal(run.events.filter(e => e.type === 'speech').length, 1)
  } finally { await cleanup(f) }
})

test('上轮原文重试不会取消下一位真人的超时代打', async () => {
  const f = await fixture()
  try {
    const { id, coop } = await f.core.createRun(f.host.id, { mode: 'coop', topic: TOPIC, difficulty: 'normal', turnTimeoutSec: 1 })
    const guest = await f.addUser('队友甲')
    await f.core.joinCoop(guest.id, coop.code)
    await f.core.claimCoopSeat(guest.id, id, 'pro2')
    await f.runtime.startCoop(f.host.id, id)
    const run = f.core.run(f.host.id, id)
    await waitFor(() => run.status === 'waiting')
    const send = () => f.runtime.afterHumanSubmit(f.host.id, id, { text: '原文', idempotencyKey: 'retry' })
    await send()
    await waitFor(() => run.waiting?.seat === 'pro2')
    const turn = run.turnIndex
    await send()
    await waitFor(() => run.turnIndex > turn, 3000)
    assert.ok(run.events.some(e => e.type === 'coop.timeout'))
  } finally { await cleanup(f) }
})
