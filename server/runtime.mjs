import { fail } from './core.mjs'
import { callProvider } from './providers.mjs'
import { callSpecial, commitSpecial } from './special.mjs'

const now = () => new Date().toISOString()

function parseEvaluation(text, run) {
  let value
  try { value = JSON.parse(text.replace(/^```json\s*|\s*```$/g, '')) } catch { fail(422, 'INVALID_JUDGE_OUTPUT', '裁判输出不是合法 JSON，可重试当前席位', true) }
  if (!['pro', 'con', 'uncertain'].includes(value.winner) || !value.scores || !Array.isArray(value.dimensions) || !value.dimensions.length) {
    fail(422, 'INVALID_JUDGE_OUTPUT', '裁判输出缺少胜负、分数或评分细项', true)
  }
  const validScore = score => Number.isFinite(Number(score)) && Number(score) >= 0 && Number(score) <= 100
  if (!validScore(value.scores.pro) || !validScore(value.scores.con)) fail(422, 'INVALID_JUDGE_SCORE', '裁判总分必须是 0–100 的数字', true)
  const expectedWinner = Number(value.scores.pro) === Number(value.scores.con) ? 'uncertain' : Number(value.scores.pro) > Number(value.scores.con) ? 'pro' : 'con'
  if (value.winner !== expectedWinner) fail(422, 'INCONSISTENT_JUDGE_RESULT', '裁判胜负与总分不一致，可重试当前席位', true)
  const eventIds = new Set(run.events.map(e => e.id))
  for (const dimension of value.dimensions) {
    if (!validScore(dimension.pro) || !validScore(dimension.con)) fail(422, 'INVALID_JUDGE_SCORE', '评分细项必须包含 0–100 的正反分数', true)
    if (!Array.isArray(dimension.citations)) dimension.citations = []
    if (dimension.citations.some(id => !eventIds.has(id))) fail(422, 'INVALID_CITATION', '裁判引用了不存在的发言事件，可重试', true)
  }
  value.keyClashes ||= []; value.unanswered ||= []; value.evidence ||= []; value.nextSteps ||= []
  if (!Array.isArray(value.keyClashes) || value.keyClashes.some(c => c.citations?.some(id => !eventIds.has(id)))) fail(422, 'INVALID_CITATION', '关键交锋引用了不存在的事件', true)
  if (![value.unanswered, value.evidence, value.nextSteps].every(Array.isArray)) fail(422, 'INVALID_JUDGE_OUTPUT', '裁判复盘的列表字段格式不正确', true)
  value.schema = 'ai-commons.debate-review/v1'
  value.uncertainty ||= 'AI 评审仅作训练反馈，不是正式赛事成绩；外部事实需独立核验。'
  return value
}

export class Runtime {
  constructor(core, options = {}) {
    this.core = core; this.timers = new Map(); this.active = new Map(); this.tokens = new Map()
    this.tickDelay = options.tickDelay ?? 650; this.mockDelay = options.mockDelay ?? 350
  }
  async start(userId, runId) {
    const run = this.core.run(userId, runId)
    if (run.status !== 'ready') fail(409, 'INVALID_STATE', '只有就绪对局可以开始')
    run.status = 'running'; run.startedAt = now(); run.error = null
    this.core.appendEvent(run, 'run.started', 'system', { sceneVersion: run.sceneVersion })
    await this.core.save(); this.schedule(run.id, 0)
    return this.core.runView(userId, runId)
  }
  schedule(runId, delay = this.tickDelay) {
    clearTimeout(this.timers.get(runId))
    this.timers.set(runId, setTimeout(() => this.tick(runId).catch(async error => {
      const run = this.core.db.runs.find(r => r.id === runId)
      if (!run || ['paused', 'cancelled', 'completed'].includes(run.status)) return
      run.status = 'failed'; run.error = { code: error.code || 'RUNTIME_ERROR', message: error.message || '运行失败', retryable: error.retryable !== false }
      this.core.appendEvent(run, 'run.failed', 'system', run.error)
      await this.core.save()
    }), delay))
  }
  budgetError(run) {
    if (run.usage.calls >= run.budget.maxCalls) return { code: 'BUDGET_CALLS', message: `已达到 ${run.budget.maxCalls} 次调用上限，调度停止。` }
    if (run.startedAt && Date.now() - new Date(run.startedAt).getTime() >= run.budget.maxMinutes * 60000) return { code: 'BUDGET_TIME', message: `已达到 ${run.budget.maxMinutes} 分钟运行上限，调度停止。` }
    return null
  }
  async tick(runId) {
    const run = this.core.db.runs.find(r => r.id === runId)
    if (!run || run.status !== 'running') return
    if (this.active.has(runId)) { this.schedule(runId, 20); return }
    const budget = this.budgetError(run)
    if (budget) {
      run.status = 'paused'; run.error = budget; this.core.appendEvent(run, 'run.paused', 'system', budget)
      await this.core.save(); return
    }
    const step = run.schedule[run.turnIndex]
    if (!step) {
      run.status = 'completed'; run.endedAt = now(); this.core.appendEvent(run, 'run.completed', 'system', { reason: 'schedule_complete' })
      await this.core.save(); return
    }
    const participant = run.participants.find(p => p.seat === step.seat)
    if (!participant) throw new Error('赛程引用不存在的席位')
    if (participant.kind === 'human') {
      run.status = 'waiting'; this.core.appendEvent(run, 'run.waiting', participant.seat, { phase: step.phase, phaseName: step.phaseName, reason: '等待真人发言' })
      await this.core.save(); return
    }
    const connection = this.core.providerConnection(run.userId, participant.connectionId)
    run.usage.calls += 1
    const controller = new AbortController(), token = cryptoRandom()
    this.active.set(run.id, controller); this.tokens.set(run.id, token)
    this.core.appendEvent(run, 'call.started', participant.seat, { phase: step.phase, phaseName: step.phaseName, model: participant.model, call: run.usage.calls })
    await this.core.save()
    let timeout
    try {
      const timer = new Promise((_, reject) => { timeout = setTimeout(() => controller.abort(new Error('模型调用超时')), 45000) })
      const providerCall = run.kind && run.kind !== 'debate'
        ? callSpecial(connection, run, participant, step, { signal: controller.signal, mockDelay: this.mockDelay })
        : callProvider(connection, run, participant, step, { signal: controller.signal, mockDelay: this.mockDelay })
      const output = await Promise.race([providerCall, timer])
      if (controller.signal.aborted) throw controller.signal.reason || new DOMException('Aborted', 'AbortError')
      if (this.tokens.get(run.id) !== token || run.status !== 'running') return
      const text = output.text.trim()
      if (run.kind && run.kind !== 'debate') {
        commitSpecial(this.core, run, participant, step, output)
      } else if (participant.team === 'judge') {
        const result = output.structured || parseEvaluation(text, run)
        this.core.appendEvent(run, 'evaluation', 'judge', result)
        run.result = result; run.turnIndex += 1; run.status = 'completed'; run.endedAt = now()
        this.core.appendEvent(run, 'run.completed', 'system', { winner: result.winner, scores: result.scores })
      } else {
        this.core.appendEvent(run, 'speech', participant.seat, { phase: step.phase, phaseName: step.phaseName, text: text.slice(0, 1600), team: participant.team, source: 'ai', model: participant.model })
        run.turnIndex += 1
      }
      run.usage.inputTokens += output.usage?.inputTokens || 0; run.usage.outputTokens += output.usage?.outputTokens || 0
      run.error = null; await this.core.save()
      if (run.status === 'running') this.schedule(run.id)
    } catch (error) {
      if (this.tokens.get(run.id) !== token || ['paused', 'cancelled', 'completed'].includes(run.status)) { await this.core.save(); return }
      run.status = 'failed'
      run.error = { code: error.code || (controller.signal.aborted ? 'MODEL_ABORTED' : 'MODEL_ERROR'), message: error.message || '模型调用失败', retryable: true }
      this.core.appendEvent(run, 'call.failed', participant.seat, run.error)
      await this.core.save()
    } finally {
      clearTimeout(timeout)
      if (this.active.get(run.id) === controller) this.active.delete(run.id)
      if (this.tokens.get(run.id) === token) this.tokens.delete(run.id)
    }
  }
  async pause(userId, runId) {
    const run = this.core.run(userId, runId)
    if (!['running', 'waiting'].includes(run.status)) fail(409, 'INVALID_STATE', '当前状态不能暂停')
    run.status = 'paused'; run.error = null; this.tokens.delete(run.id)
    clearTimeout(this.timers.get(run.id)); this.active.get(run.id)?.abort()
    this.core.appendEvent(run, 'run.paused', 'owner', { reason: '房主暂停' }); await this.core.save()
    return this.core.runView(userId, runId)
  }
  async resume(userId, runId) {
    const run = this.core.run(userId, runId)
    if (!['paused', 'failed'].includes(run.status)) fail(409, 'INVALID_STATE', '当前状态不能恢复')
    if (run.error?.code === 'BUDGET_CALLS' || run.error?.code === 'BUDGET_TIME') fail(409, run.error.code, '预算已耗尽，请克隆新对局并提高上限')
    run.status = 'running'; run.error = null; this.core.appendEvent(run, 'run.resumed', 'owner', { turnIndex: run.turnIndex })
    await this.core.save(); this.schedule(run.id, 0); return this.core.runView(userId, runId)
  }
  async cancel(userId, runId) {
    const run = this.core.run(userId, runId)
    if (['completed', 'cancelled'].includes(run.status)) fail(409, 'INVALID_STATE', '对局已经结束')
    clearTimeout(this.timers.get(run.id)); this.tokens.delete(run.id); this.active.get(run.id)?.abort()
    run.status = 'cancelled'; run.endedAt = now(); this.core.appendEvent(run, 'run.cancelled', 'owner', { reason: '房主终止' })
    await this.core.save(); return this.core.runView(userId, runId)
  }
  async afterHumanSubmit(userId, runId, input) {
    const beforeTurn = this.core.run(userId, runId).turnIndex
    const view = await this.core.submitHumanSpeech(userId, runId, input)
    if (this.core.run(userId, runId).turnIndex !== beforeTurn) this.schedule(runId, 0)
    return view
  }
  async afterHumanPass(userId, runId) {
    const view = await this.core.passHumanTurn(userId, runId)
    this.schedule(runId, 0); return view
  }
  async cloneRun(userId, runId) {
    const old = this.core.run(userId, runId)
    if (old.kind && old.kind !== 'debate') return this.core.createRun(userId, {
      sceneId: old.sceneId, topic: old.topic, ...structuredClone(old.inputs), maxCalls: old.budget.maxCalls, maxMinutes: old.budget.maxMinutes,
      connections: Object.fromEntries(old.participants.filter(p => p.kind === 'ai').map(p => [p.seat, p.connectionId])),
    })
    return this.core.createRun(userId, { sceneId: old.sceneId, topic: old.topic, proPosition: old.proPosition, conPosition: old.conPosition, maxCalls: old.budget.maxCalls, maxMinutes: old.budget.maxMinutes, connections: Object.fromEntries(old.participants.filter(p => p.kind === 'ai').map(p => [p.team, p.connectionId])), mode: old.participants.some(p => p.kind === 'human') ? 'human' : 'ai', humanSeat: old.participants.find(p => p.kind === 'human')?.seat })
  }
  async resumePersisted() {
    for (const run of this.core.db.runs) {
      if (['running', 'waiting'].includes(run.status)) {
        run.status = 'paused'; run.error = { code: 'SERVICE_RESTARTED', message: '服务重启后已安全暂停，请确认后恢复。', retryable: true }
        this.core.appendEvent(run, 'run.paused', 'system', run.error)
      }
    }
    await this.core.save()
  }
  dispose() { for (const timer of this.timers.values()) clearTimeout(timer); for (const controller of this.active.values()) controller.abort() }
}
function cryptoRandom() { return Math.random().toString(36).slice(2) + Date.now().toString(36) }
