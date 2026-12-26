import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Core } from './core.mjs'
import { Runtime } from './runtime.mjs'
import { commitSpecial } from './special.mjs'

async function fixture() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'commons-extended-'))
  const core = await new Core(dir).init(), { user } = await core.setup('扩展验收员', 'secret12345')
  const runtime = new Runtime(core, { tickDelay: 0, mockDelay: 0 })
  return { dir, core, user, runtime }
}
async function cleanup(f) { f.runtime.dispose(); await f.core.writeQueue; await rm(f.dir, { recursive: true, force: true }) }
async function waitFor(fn, timeout = 5000) { const start = Date.now(); while (Date.now() - start < timeout) { if (await fn()) return; await new Promise(r => setTimeout(r, 10)) } throw new Error('waitFor timeout') }
async function finishHumanRun(f, runId) {
  await f.runtime.start(f.user.id, runId)
  for (let i = 0; i < 20; i++) {
    await waitFor(() => ['waiting', 'completed', 'failed'].includes(f.core.run(f.user.id, runId).status))
    const run = f.core.run(f.user.id, runId)
    if (run.status === 'completed') return run
    if (run.status === 'failed') throw new Error(run.error?.message)
    const step = run.schedule[run.turnIndex]
    if (step?.optional) await f.runtime.afterHumanPass(f.user.id, runId)
    else await f.runtime.afterHumanSubmit(f.user.id, runId, { text: '我先明确问题与评价标准，并提出一个可验证的共同方案。', idempotencyKey: `human-${run.turnIndex}` })
  }
  throw new Error('human run did not finish')
}

test('五类内置场景均可发现且类型完整', async () => {
  const f = await fixture()
  try { assert.deepEqual(new Set(f.core.scenes(f.user.id).map(s => s.kind)), new Set(['debate', 'interview', 'design', 'evolution', 'society'])) }
  finally { await cleanup(f) }
})

test('群面允许真人跳过可选发言并生成引用报告', async () => {
  const f = await fixture()
  try {
    const run = await f.core.createRun(f.user.id, { sceneId: 'scene.interview.v01', topic: '产品经理群面', jd: '负责 AI 产品规划', connections: {} })
    const done = await finishHumanRun(f, run.id)
    assert.equal(done.result.schema, 'ai-commons.interview-report/v1')
    assert.ok(done.events.some(e => e.type === 'speech.passed' && e.actor === 'human'))
    const interviewerSpeeches = done.events.filter(e => e.type === 'speech' && e.actor === 'judge')
    assert.deepEqual(interviewerSpeeches.map(e => e.payload.hostStage || 'closing'), ['opening', 'discussion', 'consensus', 'closing'])
    assert.equal(done.events.find(e => e.type === 'speech')?.actor, 'judge')
    assert.ok(interviewerSpeeches.every(e => e.payload.text.length >= 40))
    const candidateSpeechCount = done.events.filter(e => e.type === 'speech' && done.participants.find(p => p.seat === e.actor)?.team === 'candidate').length
    assert.equal(done.result.speakingShare.totalEvents, candidateSpeechCount)
    assert.ok(done.result.dimensions.every(d => d.citations.every(id => done.events.find(e => e.id === id)?.actor !== 'judge')))
    assert.equal(done.participants.filter(p => p.team === 'candidate').length, 6)
    const ids = new Set(done.events.map(e => e.id)); assert.ok(done.result.dimensions.every(d => d.citations.every(id => ids.has(id))))
  } finally { await cleanup(f) }
})

test('设计竞赛锁定独立作品、盲评揭晓并分离人工投票', async () => {
  const f = await fixture()
  try {
    const run = await f.core.createRun(f.user.id, { sceneId: 'scene.design.v01', topic: '设计一个任务交接界面', allowRevision: true, connections: {} })
    await f.runtime.start(f.user.id, run.id)
    await assert.rejects(() => f.core.voteDesign(f.user.id, run.id, 'not-revealed'), /揭晓后/)
    await waitFor(() => f.core.run(f.user.id, run.id).status === 'completed')
    let done = f.core.run(f.user.id, run.id)
    assert.equal(done.events.filter(e => e.type === 'submission').length, 4)
    assert.equal(done.reviews.length, 2); assert.equal(done.result.blind, true); assert.equal(Object.keys(done.result.revealed).length, 2)
    for (const entry of done.result.entries) {
      const submission = done.events.find(e => e.id === entry.submissionEventId)
      assert.equal(submission?.type, 'submission'); assert.equal(submission?.payload.round, 2)
      assert.ok(entry.dimensions.every(d => d.citations.every(id => id === submission.id)))
    }
    assert.notDeepEqual(done.reviews[0].entries.map(e => e.submissionEventId), done.reviews[1].entries.map(e => e.submissionEventId))
    const reviewBeforeVotes = JSON.stringify(done.result)
    const submission = done.events.find(e => e.type === 'submission')
    done = await f.core.voteDesign(f.user.id, run.id, submission.id); assert.equal(done.votes.length, 1); assert.equal(JSON.stringify(done.result), reviewBeforeVotes)
    done = await f.core.voteDesign(f.user.id, run.id, submission.id); assert.equal(done.votes.length, 0); assert.equal(JSON.stringify(done.result), reviewBeforeVotes)
  } finally { await cleanup(f) }
})

test('设计盲评由服务端绑定作品且拒绝跨作品引用', async () => {
  const f = await fixture()
  try {
    const created = await f.core.createRun(f.user.id, { sceneId: 'scene.design.v01', topic: '验证匿名作品绑定', connections: {} })
    const run = f.core.run(f.user.id, created.id)
    const first = f.core.appendEvent(run, 'submission', 'creator1', { text: '作品甲', round: 1 })
    const second = f.core.appendEvent(run, 'submission', 'creator2', { text: '作品乙', round: 1 })
    run.turnIndex = 2
    const judge = run.participants.find(p => p.seat === 'judge'), step = run.schedule[2]
    const entry = (alias, citation, score) => ({ alias, score, dimensions: [{ id: 'fit', score, citations: [citation] }] })
    assert.throws(() => commitSpecial(f.core, run, judge, step, { structured: { entries: [entry('作品 A', second.id, 80), entry('作品 B', first.id, 78)] } }), /其他作者/)
    commitSpecial(f.core, run, judge, step, { structured: { entries: [entry('作品 A', first.id, 80), entry('作品 B', second.id, 78)] } })
    assert.deepEqual(run.reviews[0].entries.map(e => e.submissionEventId), [first.id, second.id])
    assert.equal(run.reviews[0].winnerAlias, '作品 A')
  } finally { await cleanup(f) }
})

test('生物模拟资源不为负、种子留痕且回合可回放', async () => {
  const f = await fixture()
  try {
    const run = await f.core.createRun(f.user.id, { sceneId: 'scene.evolution.v01', topic: '河谷种群实验', rounds: 4, seed: 42, connections: {} })
    await f.runtime.start(f.user.id, run.id); await waitFor(() => f.core.run(f.user.id, run.id).status === 'completed')
    const done = f.core.run(f.user.id, run.id)
    assert.equal(done.result.schema, 'ai-commons.evolution-report/v1'); assert.equal(done.result.seed, 42); assert.equal(done.result.history.length, 4)
    assert.equal(done.events.find(e => e.type === 'evaluation')?.actor, 'system')
    assert.ok(done.events.filter(e => e.type === 'world.action').every(e => e.payload.resources.food >= 0 && e.payload.resources.water >= 0))
    assert.ok(done.result.history.every(h => h.species.every(s => s.population >= 0)))
  } finally { await cleanup(f) }
})

test('社会模拟双边交易与账本守恒', async () => {
  const f = await fixture()
  try {
    const run = await f.core.createRun(f.user.id, { sceneId: 'scene.society.v01', topic: '协作社区实验', rounds: 3, connections: {} })
    await f.runtime.start(f.user.id, run.id); await waitFor(() => f.core.run(f.user.id, run.id).status === 'completed')
    const done = f.core.run(f.user.id, run.id)
    assert.equal(done.result.schema, 'ai-commons.society-report/v1'); assert.deepEqual(done.result.ledger.initial, done.result.ledger.final)
    assert.equal(done.result.ledger.conserved, true)
    assert.ok(done.events.filter(e => e.type === 'world.action').every(e => e.payload.ledger.credits === done.result.ledger.initial.credits && e.payload.ledger.food === done.result.ledger.initial.food))
    assert.ok(done.result.organizations.every(o => o.members.length >= 2 && new Set(o.members).size === o.members.length))
    assert.equal(done.events.find(e => e.type === 'evaluation')?.actor, 'system')
    assert.ok(done.events.some(e => e.type === 'world.action' && e.payload.action === 'accept_trade' && e.payload.accepted))
  } finally { await cleanup(f) }
})

test('非法世界动作不改状态，介入记录实际量且交易不可重复结算', async () => {
  const f = await fixture()
  try {
    const evolution = await f.core.createRun(f.user.id, { sceneId: 'scene.evolution.v01', topic: '非法动作状态保护', connections: {} })
    const eco = f.core.run(f.user.id, evolution.id), alpha = eco.participants.find(p => p.seat === 'alpha')
    const initialWorld = JSON.stringify(eco.world), initialTurn = eco.turnIndex, initialEvents = eco.events.length
    assert.throws(() => commitSpecial(f.core, eco, alpha, eco.schedule[0], { structured: { action: 'migrate', target: '海洋' } }), /迁徙目标非法/)
    assert.equal(JSON.stringify(eco.world), initialWorld); assert.equal(eco.turnIndex, initialTurn); assert.equal(eco.events.length, initialEvents)
    eco.world.species[0].energy = 10
    const beforeBreed = JSON.stringify(eco.world)
    assert.throws(() => commitSpecial(f.core, eco, alpha, eco.schedule[0], { structured: { action: 'breed' } }), /前置资源不足/)
    assert.equal(JSON.stringify(eco.world), beforeBreed)
    eco.status = 'paused'; eco.world.water = 145
    await f.core.intervene(f.user.id, eco.id, { action: 'rain', amount: 10 })
    assert.equal(eco.world.water, 150); assert.equal(eco.events.at(-1).payload.waterAdded, 5)
    eco.world.water = 3; await f.core.intervene(f.user.id, eco.id, { action: 'drought', amount: 10 })
    assert.equal(eco.world.water, 0); assert.equal(eco.events.at(-1).payload.waterRemoved, 3)

    const society = await f.core.createRun(f.user.id, { sceneId: 'scene.society.v01', topic: '交易只能结算一次', connections: {} })
    const social = f.core.run(f.user.id, society.id), maker = social.participants.find(p => p.seat === 'maker'), analyst = social.participants.find(p => p.seat === 'analyst')
    commitSpecial(f.core, social, maker, social.schedule[0], { structured: { action: 'trade', target: 'analyst', credits: 2, food: 1 } })
    assert.equal(social.world.pendingTrades.length, 1)
    commitSpecial(f.core, social, analyst, social.schedule[1], { structured: { action: 'accept_trade', tradeId: social.world.pendingTrades[0].id } })
    assert.equal(social.world.pendingTrades.length, 0)
    assert.equal(social.events.at(-1).payload.accepted, true)
    assert.deepEqual(social.events.at(-1).payload.ledger, social.world.initialLedger)
    const settled = JSON.stringify(social.world), turn = social.turnIndex
    assert.throws(() => commitSpecial(f.core, social, analyst, social.schedule[1], { structured: { action: 'accept_trade', tradeId: 'TR-1-maker-analyst' } }), /没有可确认/)
    assert.equal(JSON.stringify(social.world), settled); assert.equal(social.turnIndex, turn)
  } finally { await cleanup(f) }
})

test('社区快照与源内容隔离，举报有效对象且撤回后关闭全部互动', async () => {
  const f = await fixture()
  try {
    const scene = await f.core.forkScene(f.user.id, 'scene.debate.v01', { name: '公开训练赛制', description: '发布时的原始说明' })
    const pub = await f.core.publishScene(f.user.id, scene.id, { confirm: true, license: 'CC-BY-4.0', changelog: '首次公开' })
    assert.equal(JSON.stringify(pub.content).includes('apiKey'), false)
    const source = f.core.db.scenes.find(s => s.id === scene.id)
    source.description = '源场景后续修改不得污染公开快照'
    await f.core.save()
    assert.equal(f.core.publication(f.user.id, pub.id).content.description, '发布时的原始说明')
    pub.content.description = '修改返回值也不得修改服务端快照'
    assert.equal(f.core.publication(f.user.id, pub.id).content.description, '发布时的原始说明')

    await f.core.toggleFavorite(f.user.id, pub.id)
    const comment = await f.core.addComment(f.user.id, pub.id, '可复用的规则')
    const detail = f.core.publication(f.user.id, pub.id)
    assert.equal(detail.favorite, true); assert.equal(detail.comments.length, 1)
    assert.equal((await f.core.reportContent(f.user.id, { targetType: 'scene', targetId: pub.id, reason: '核对公开范围' })).status, 'open')
    assert.equal((await f.core.reportContent(f.user.id, { targetType: 'comment', targetId: comment.id, reason: '核对评论举报' })).targetId, comment.id)
    await assert.rejects(() => f.core.reportContent(f.user.id, { targetType: 'scene', targetId: 'pub_missing', reason: '不存在的对象' }), /举报对象不存在/)
    const fork = await f.core.forkPublication(f.user.id, pub.id)
    assert.equal(fork.forkedFrom.publicationId, pub.id)
    assert.equal(fork.description, '发布时的原始说明')
    await f.core.withdrawPublication(f.user.id, pub.id)
    assert.throws(() => f.core.publication('another-user', pub.id), /撤回|无权/)
    await assert.rejects(() => f.core.forkPublication(f.user.id, pub.id), /撤回/)
    await assert.rejects(() => f.core.toggleFavorite(f.user.id, pub.id), /公开内容不存在/)
    await assert.rejects(() => f.core.addComment(f.user.id, pub.id, '撤回后不能评论'), /公开内容不存在/)
    await assert.rejects(() => f.core.reportContent(f.user.id, { targetType: 'scene', targetId: pub.id, reason: '撤回后不可见' }), /举报对象不存在/)
  } finally { await cleanup(f) }
})

test('公开回放重复发布幂等，快照脱敏且不随源对局变化', async () => {
  const f = await fixture()
  try {
    const created = await f.core.createRun(f.user.id, { topic: '公开回放必须隔离私有策略与源状态', connections: {} })
    await f.core.updateTeamNotes(f.user.id, created.id, 'pro', 'PRIVATE-STRATEGY')
    await f.runtime.start(f.user.id, created.id)
    await waitFor(() => f.core.run(f.user.id, created.id).status === 'completed')
    const original = f.core.run(f.user.id, created.id)
    f.core.appendEvent(original, 'private.note', 'owner', { text: 'PRIVATE-EVENT' }, 'private')
    const first = await f.core.publishRun(f.user.id, created.id, { confirm: true })
    const second = await f.core.publishRun(f.user.id, created.id, { confirm: true })
    assert.equal(second.id, first.id)
    assert.deepEqual(first.content, f.core.previewReplay(f.user.id, created.id))
    const serialized = JSON.stringify(first.content)
    for (const key of ['modelLabel', 'sceneSnapshot', 'world', 'schedule']) assert.equal(serialized.includes('"' + key + '":'), false)
    for (const privateField of ['inputs', 'votes', 'connectionId', 'teamNotes', 'processedKeys']) assert.equal(serialized.includes(privateField), false)
    assert.equal(serialized.includes('PRIVATE-STRATEGY'), false)
    assert.equal(serialized.includes('PRIVATE-EVENT'), false)
    assert.ok(first.content.events.every(e => e.visibility === 'public'))
    const publicSpeech = first.content.events.find(e => e.type === 'speech')
    original.events.find(e => e.id === publicSpeech.id).payload.text = '源对局后续修改'
    assert.equal(f.core.publication(f.user.id, first.id).content.events.find(e => e.id === publicSpeech.id).payload.text, publicSpeech.payload.text)
  } finally { await cleanup(f) }
})

test('同基线并发提案自动冲突，非法基线与任务不能进入项目', async () => {
  const f = await fixture()
  try {
    let project = await f.core.createProject(f.user.id, { name: '并发提案项目', goal: '验证版本冲突必须人工处理' })
    project = await f.core.addTask(f.user.id, project.id, { title: '合法任务', acceptance: '批准后完成' })
    for (const baseVersion of [0, 2, 1.5]) {
      await assert.rejects(() => f.core.submitChange(f.user.id, project.id, { title: '非法基线', content: '不得进入', baseVersion }), /基线版本/)
    }
    await assert.rejects(() => f.core.submitChange(f.user.id, project.id, { title: '非法任务', content: '不得进入', baseVersion: 1, taskId: 'T-99' }), /关联任务不存在/)
    project = await f.core.submitChange(f.user.id, project.id, { title: '提案甲', content: '甲的权威产物', baseVersion: 1, taskId: 'T-01', author: 'GPT' })
    project = await f.core.submitChange(f.user.id, project.id, { title: '提案乙', content: '乙的权威产物', baseVersion: 1, author: 'Claude' })
    assert.deepEqual(project.changesets.map(c => c.status), ['pending', 'pending'])
    project = await f.core.approveChange(f.user.id, project.id, 'C-01')
    assert.equal(project.version, 2)
    assert.equal(project.changesets.find(c => c.id === 'C-02').status, 'conflict')
    assert.equal(project.tasks[0].status, 'done')
    const beforeRejectedApproval = JSON.stringify(project)
    await assert.rejects(() => f.core.approveChange(f.user.id, project.id, 'C-02'), /人工合并说明/)
    assert.equal(JSON.stringify(f.core.project(f.user.id, project.id)), beforeRejectedApproval)
    project = await f.core.approveChange(f.user.id, project.id, 'C-02', '已对照 v2 保留双方修改')
    assert.equal(project.version, 3)
    assert.equal(project.artifacts.at(-1).name, '提案乙')
    assert.equal(project.changesets.find(c => c.id === 'C-02').mergeNote, '已对照 v2 保留双方修改')
    assert.equal(f.core.exportProject(f.user.id, project.id, 'md').content.includes('接受提案：提案乙'), true)
  } finally { await cleanup(f) }
})

test('MCP Scoped Token 最小权限、提交和撤销生效', async () => {
  const f = await fixture()
  try {
    const project = await f.core.createProject(f.user.id, { name: 'MCP 项目', goal: '验证外部授权闭环' })
    await assert.rejects(() => f.core.createGrant(f.user.id, project.id, { name: '危险客户端', permissions: 'admin' }), /只支持 read 或 submit/)
    await assert.rejects(() => f.core.createGrant(f.user.id, project.id, { name: '数组权限', permissions: ['read', 'submit'] }), /只支持 read 或 submit/)
    const read = await f.core.createGrant(f.user.id, project.id, { name: '只读客户端', permissions: 'read' })
    const write = await f.core.createGrant(f.user.id, project.id, { name: '执行客户端', permissions: 'submit' })
    assert.ok(read.token.startsWith('commons_')); assert.equal(JSON.stringify(f.core.grants(f.user.id)).includes(read.token), false)
    assert.deepEqual(f.core.grantForToken(read.token).permissions, ['read'])
    assert.deepEqual(f.core.grantForToken(write.token).permissions, ['read', 'submit'])
    const updated = await f.core.submitChange(write.userId, write.projectId, { title: '外部产物', content: '提交内容', baseVersion: 1, author: 'MCP · 执行客户端' })
    assert.equal(updated.changesets.at(-1).author, 'MCP · 执行客户端')
    await f.core.revokeGrant(f.user.id, read.id); assert.equal(f.core.grantForToken(read.token), null)
    assert.equal(f.core.grantForToken(write.token).id, write.id)
  } finally { await cleanup(f) }
})

test('撤回决策写入交接差异，同步游标后不重复投递', async () => {
  const f = await fixture()
  try {
    let project = await f.core.createProject(f.user.id, { name: '决策项目', goal: '验证撤回历史' })
    project = await f.core.addParticipant(f.user.id, project.id, '外部维护者')
    const cursor = project.cursors[0]
    project = await f.core.retractDecision(f.user.id, project.id, 'D-01', '范围已调整')
    assert.equal(project.version, 2); assert.equal(project.decisions[0].status, 'retracted'); assert.equal(project.decisions.length, 1)
    const artifact = project.artifacts.find(a => a.name === 'RETRACTION-D-01.md')
    assert.ok(artifact); assert.equal(artifact.version, 2)
    const handoff = f.core.handoff(f.user.id, project.id, cursor.id)
    assert.equal(handoff.confirmedDecisions.length, 0)
    assert.deepEqual(handoff.retractedDecisions.map(d => d.id), ['D-01'])
    assert.ok(handoff.changedArtifacts.some(a => a.id === artifact.id))
    const exported = f.core.exportProject(f.user.id, project.id, 'md').content
    assert.ok(exported.includes('已于 v2 撤回')); assert.ok(exported.includes('RETRACTION-D-01.md'))
    project = await f.core.markSynced(f.user.id, project.id, cursor.id)
    const synced = f.core.handoff(f.user.id, project.id, cursor.id)
    assert.equal(synced.sinceVersion, 2)
    assert.equal(synced.retractedDecisions.length, 0)
    assert.equal(synced.changedArtifacts.length, 0)
    const unchanged = await f.core.retractDecision(f.user.id, project.id, 'D-01', '重复撤回不应推进版本')
    assert.equal(unchanged.version, 2); assert.equal(unchanged.artifacts.length, project.artifacts.length)
  } finally { await cleanup(f) }
})
test('邀请单次生效，成员资源隔离，快照来源持久化，举报和删评闭环', async () => {
  const f = await fixture()
  const core = f.core, owner = f.user.id
  try {
    const { code } = await core.invite(owner)
    await assert.rejects(core.join(f.user.name, 'abc1234567', code), /占用/)
    const member = (await core.join('参与者', 'abc1234567', code)).user
    assert.equal(member.role, 'member')
    await assert.rejects(core.join('另一个人', 'abc1234567', code), /邀请码/)
    await assert.rejects(core.invite(member.id), /负责人/)
    assert.equal(core.connection(member.id, 'mock').userId, member.id)
    const pub = await core.publishScene(owner, 'scene.debate.v01', { confirm: true, license: 'MIT', author: 'fake' })
    assert.equal(pub.author, f.user.name)
    await assert.rejects(core.withdrawPublication(member.id, pub.id), /无权/)
    const fork = await core.forkPublication(member.id, pub.id)
    assert.equal(core.scene(member.id, fork.id).forkedFrom.publicationId, pub.id)
    assert.throws(() => core.scene(owner, fork.id))
    const comment = await core.addComment(member.id, pub.id, '体验反馈')
    await assert.rejects(core.deleteComment(owner, pub.id, comment.id), /无权/)
    const input = { targetId: comment.id, targetType: 'comment', reason: '核查内容' }
    const report = await core.reportContent(owner, input)
    assert.equal((await core.reportContent(owner, input)).id, report.id)
    assert.equal(core.reports(member.id).length, 0)
    await assert.rejects(core.resolveReport(member.id, report.id, 'remove'), /负责人/)
    await core.resolveReport(owner, report.id, 'remove')
    assert.equal(core.publications(owner)[0].commentCount, 0)
    assert.equal(core.reports(owner)[0].excerpt, '')
    await assert.rejects(core.resolveReport(owner, report.id, 'dismiss'), /已处理/)
    const other = await core.addComment(member.id, pub.id, '删除测试')
    await core.deleteComment(member.id, pub.id, other.id)
    assert.equal(core.publication(owner, pub.id).comments.length, 0)
    const flag = await core.reportContent(member.id, { targetId: pub.id, targetType: 'scene', reason: '检查作品' })
    await core.resolveReport(owner, flag.id, 'remove')
    assert.equal(core.reports(member.id)[0].status, 'removed')
    assert.equal(core.publications(member.id).length, 0)
    assert.equal(core.publications(owner)[0].author, f.user.name)
  } finally { await cleanup(f) }
})
