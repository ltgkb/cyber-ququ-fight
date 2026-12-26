import { fail } from './core.mjs'
import { callProvider, expandSpeech } from './providers.mjs'
import { coopDifficulty } from './coop.mjs'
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
  // 评分表锁定：维度必须与场景 rubric 一一对应，总分必须等于加权合计（容忍四舍五入），胜负由总分决定。
  const rubric = run.sceneSnapshot?.rubric || []
  if (rubric.length) {
    for (const dim of rubric) {
      const found = value.dimensions.find(d => d?.id === dim.id)
      if (!found || !validScore(found.pro) || !validScore(found.con))
        fail(422, 'INVALID_JUDGE_DIMENSIONS', `裁判缺少评分维度「${dim.name}」或分数无效，可重试当前席位`, true)
      found.weight = dim.weight; found.name = dim.name
    }
    value.dimensions = rubric.map(dim => value.dimensions.find(d => d.id === dim.id))
    const total = team => Math.round(value.dimensions.reduce((s, d) => s + Number(d[team]) * d.weight / 100, 0) * 10) / 10
    const computed = { pro: total('pro'), con: total('con') }
    if (Math.abs(computed.pro - Number(value.scores.pro)) > 2 || Math.abs(computed.con - Number(value.scores.con)) > 2)
      fail(422, 'INCONSISTENT_JUDGE_RESULT', '裁判总分与六维加权合计不一致，可重试当前席位', true)
    value.scores = computed
  }
  const expectedWinner = Number(value.scores.pro) === Number(value.scores.con) ? 'uncertain' : Number(value.scores.pro) > Number(value.scores.con) ? 'pro' : 'con'
  if (value.winner !== expectedWinner) fail(422, 'INCONSISTENT_JUDGE_RESULT', '裁判胜负与总分不一致，可重试当前席位', true)
  const eventIds = new Set(run.events.map(e => e.id))
  for (const dimension of value.dimensions) { if (!dimension || typeof dimension !== 'object') fail(422, 'INVALID_JUDGE_OUTPUT', '评分细项格式不正确', true)
    if (!validScore(dimension.pro) || !validScore(dimension.con)) fail(422, 'INVALID_JUDGE_SCORE', '评分细项必须包含 0–100 的正反分数', true)
    if (!Array.isArray(dimension.citations)) dimension.citations = []
    if (dimension.citations.some(id => !eventIds.has(id))) fail(422, 'INVALID_CITATION', '裁判引用了不存在的发言事件，可重试', true)
  }
  const clipText = (v, n = 500) => String(v ?? '').slice(0, n)
  value.dimensions = value.dimensions.slice(0, 12).map(d => ({
    id: clipText(d.id, 40), name: clipText(d.name, 80), weight: Number(d.weight) || 0,
    pro: Number(d.pro), con: Number(d.con), reason: clipText(d.reason, 1000),
    citations: (Array.isArray(d.citations) ? d.citations : []).filter(id => eventIds.has(id)).slice(0, 10),
  }))
  value.keyClashes ||= []; value.unanswered ||= []; value.evidence ||= []; value.nextSteps ||= []
  if (!Array.isArray(value.keyClashes) || value.keyClashes.some(c => c.citations?.some(id => !eventIds.has(id)))) fail(422, 'INVALID_CITATION', '关键交锋引用了不存在的事件', true)
  if (![value.unanswered, value.evidence, value.nextSteps].every(Array.isArray)) fail(422, 'INVALID_JUDGE_OUTPUT', '裁判复盘的列表字段格式不正确', true)
  value.keyClashes = value.keyClashes.slice(0, 10).map(c => ({ issue: clipText(c?.issue, 500),
    citations: (Array.isArray(c?.citations) ? c.citations : []).filter(id => eventIds.has(id)).slice(0, 10) }))
  value.unanswered = value.unanswered.slice(0, 10).map(v => clipText(v, 500))
  value.evidence = value.evidence.slice(0, 10).map(v => ({ claim: clipText(v?.claim, 500), status: clipText(v?.status, 60), source: clipText(v?.source, 300) }))
  value.nextSteps = value.nextSteps.slice(0, 10).map(v => clipText(v, 500))
  value.scores = { pro: Number(value.scores.pro), con: Number(value.scores.con) }
  value.schema = 'ai-commons.debate-review/v1'
  value.uncertainty = clipText(value.uncertainty, 500) || 'AI 评审仅作训练反馈，不是正式赛事成绩；外部事实需独立核验。'
  return value
}

export class Runtime {
  constructor(core, options = {}) {
    this.core = core; this.timers = new Map(); this.humanTimers = new Map(); this.reminderTimers = new Map(); this.active = new Map(); this.tokens = new Map()
    this.submissions = new Map()
    this.tickDelay = options.tickDelay ?? 650; this.mockDelay = options.mockDelay ?? 350; this.disposed = false
  }
  assertCapacity(userId, exceptRunId) {
    const perUser = Number(process.env.AI_COMMONS_MAX_RUNNING_PER_USER || 2)
    const global = Number(process.env.AI_COMMONS_MAX_RUNNING || 4)
    const running = this.core.db.runs.filter(r => r.status === 'running' && r.id !== exceptRunId)
    if (running.filter(r => r.userId === userId).length >= perUser)
      fail(429, 'RUN_CONCURRENCY_LIMIT', `同时运行的对局已达上限（${perUser} 场），请等一场结束或暂停后再开`, true)
    if (running.length >= global)
      fail(429, 'RUN_CONCURRENCY_LIMIT', '实例同时运行的对局已达上限，请稍后再试', true)
    const dailyLimit = Number(process.env.AI_COMMONS_DAILY_CALL_LIMIT || 1000)
    const today = new Date().toISOString().slice(0, 10)
    const usedToday = this.core.db.runs
      .filter(r => r.userId === userId && (r.startedAt || r.createdAt || '').startsWith(today))
      .reduce((sum, r) => sum + (r.usage?.calls || 0), 0)
    if (usedToday >= dailyLimit)
      fail(429, 'DAILY_CALL_LIMIT', `今日模型调用已达上限（${dailyLimit} 次）`, true)
  }
  async start(userId, runId) {
    const run = this.core.requireRunHost(userId, this.core.run(userId, runId))
    if (run.status === 'lobby') fail(409, 'COOP_LOBBY', '合作房还在大厅，请房主点「开始比赛」锁定席位后开赛')
    if (run.status !== 'ready') fail(409, 'INVALID_STATE', '只有就绪对局可以开始')
    this.assertCapacity(run.userId, runId)
    run.status = 'running'; run.startedAt = now(); run.error = null
    this.core.appendEvent(run, 'run.started', 'system', { sceneVersion: run.sceneVersion })
    await this.core.save(); this.schedule(run.id, 0)
    return this.core.runView(userId, runId)
  }
  async startCoop(userId, runId) {
    this.core.prepareCoopStart(userId, runId)
    await this.core.save()
    return this.start(userId, runId)
  }
  schedule(runId, delay = this.tickDelay) {
    if (this.disposed) return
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
      run.status = 'completed'; run.endedAt = now(); this.core.releaseCrickets(run); this.core.appendEvent(run, 'run.completed', 'system', { reason: 'schedule_complete' })
      await this.core.save(); return
    }
    const participant = run.participants.find(p => p.seat === step.seat)
    if (!participant) throw new Error('赛程引用不存在的席位')
    const substitute = participant.kind === 'human' && run.timeoutSubstitute?.seat === step.seat &&
      run.timeoutSubstitute?.turnIndex === run.turnIndex
    if (participant.kind === 'human' && !substitute) {
      run.status = 'waiting'
      const timeoutSec = run.coop ? run.coop.turnTimeoutSec : null
      const softTimeoutSec = run.coop?.difficulty === 'easy' ? (run.coop.softTimeoutSec || 1800) : null
      const startedWaitingAt = Date.now()
      run.waiting = { seat: step.seat, userId: participant.userId || run.userId, phase: step.phase, phaseName: step.phaseName,
        timeoutSec, softTimeoutSec, reminded: false,
        deadlineAt: timeoutSec ? new Date(startedWaitingAt + timeoutSec * 1000).toISOString() : null,
        softDeadlineAt: softTimeoutSec ? new Date(startedWaitingAt + softTimeoutSec * 1000).toISOString() : null,
        remindAt: softTimeoutSec ? new Date(startedWaitingAt + softTimeoutSec * 500).toISOString() : null }
      this.core.appendEvent(run, 'run.waiting', participant.seat, { phase: step.phase, phaseName: step.phaseName,
        reason: timeoutSec ? `等待${participant.name}发言（限时 ${timeoutSec} 秒，超时 AI 代打）`
          : softTimeoutSec ? `等待${participant.name}发言（简单档不限时，${Math.round(softTimeoutSec / 60)} 分钟软上限后 AI 代打）`
          : `等待${participant.name}发言（不限时）` })
      await this.core.save()
      if (timeoutSec) this.scheduleHumanTimeout(run.id, run.turnIndex, timeoutSec * 1000, 'AI代打（超时）')
      else if (softTimeoutSec) {
        this.scheduleHumanTimeout(run.id, run.turnIndex, softTimeoutSec * 1000, 'AI代打（软上限）')
        clearTimeout(this.reminderTimers.get(run.id))
        const waitingTurn = run.turnIndex
        this.reminderTimers.set(run.id, setTimeout(async () => {
          const current = this.core.db.runs.find(r => r.id === run.id)
          if (!current || current.status !== 'waiting' || current.turnIndex !== waitingTurn || !current.waiting) return
          current.waiting.reminded = true
          this.core.appendEvent(current, 'coop.reminder', step.seat, { reason: `已等待过半软上限，请${participant.name}尽快发言，房主也可强制推进` })
          await this.core.save()
        }, softTimeoutSec * 500))
      }
      return
    }
    const connection = this.core.providerConnection(run.userId, participant.connectionId || participant.fallbackConnectionId || 'mock')
    run.usage.calls += 1
    const controller = new AbortController(), token = cryptoRandom()
    this.active.set(run.id, controller); this.tokens.set(run.id, token)
    this.core.appendEvent(run, 'call.started', participant.seat, { phase: step.phase, phaseName: step.phaseName, model: participant.model, call: run.usage.calls })
    await this.core.save()
    let timeout
    try {
      const remainingMs = run.startedAt ? run.budget.maxMinutes * 60000 - (Date.now() - new Date(run.startedAt).getTime()) : 45000
      const timer = new Promise((_, reject) => { timeout = setTimeout(() => controller.abort(new Error('模型调用超时')), Math.max(1000, Math.min(45000, remainingMs))) })
      const providerCall = run.kind && run.kind !== 'debate'
        ? callSpecial(connection, run, participant, step, { signal: controller.signal, mockDelay: this.mockDelay })
        : callProvider(connection, run, participant, step, { signal: controller.signal, mockDelay: this.mockDelay, maxTokens: participant.robot ? coopDifficulty(participant.difficulty)?.maxTokens : undefined })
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
        this.core.settleCrickets(run); this.core.awardCoopAchievements(run)
        this.core.appendEvent(run, 'run.completed', 'system', { winner: result.winner, scores: result.scores })
      } else {
        this.core.appendEvent(run, 'speech', participant.seat, { phase: step.phase, phaseName: step.phaseName, text: text.slice(0, 1600), team: participant.team,
          source: substitute ? 'ai-timeout' : 'ai', sourceLabel: substitute ? (run.timeoutSubstitute.label || 'AI代打（超时）') : participant.robot ? '机器人发言' : 'AI发言', model: participant.model })
        if (substitute) run.timeoutSubstitute = null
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
    const run = this.core.requireRunHost(userId, this.core.run(userId, runId))
    if (!['running', 'waiting'].includes(run.status)) fail(409, 'INVALID_STATE', '当前状态不能暂停')
    run.status = 'paused'; run.error = null; this.tokens.delete(run.id)
    clearTimeout(this.timers.get(run.id)); clearTimeout(this.humanTimers.get(run.id)); clearTimeout(this.reminderTimers.get(run.id)); this.active.get(run.id)?.abort()
    this.core.appendEvent(run, 'run.paused', 'owner', { reason: '房主暂停' }); await this.core.save()
    return this.core.runView(userId, runId)
  }
  async resume(userId, runId) {
    const run = this.core.requireRunHost(userId, this.core.run(userId, runId))
    if (!['paused', 'failed'].includes(run.status)) fail(409, 'INVALID_STATE', '当前状态不能恢复')
    if (run.error?.code === 'BUDGET_CALLS' || run.error?.code === 'BUDGET_TIME') fail(409, run.error.code, '预算已耗尽，请克隆新对局并提高上限')
    this.assertCapacity(run.userId, runId)
    run.status = 'running'; run.error = null; run.waiting = null; this.core.appendEvent(run, 'run.resumed', 'owner', { turnIndex: run.turnIndex })
    await this.core.save(); this.schedule(run.id, 0); return this.core.runView(userId, runId)
  }
  async cancel(userId, runId) {
    const run = this.core.requireRunHost(userId, this.core.run(userId, runId))
    if (['completed', 'cancelled'].includes(run.status)) fail(409, 'INVALID_STATE', '对局已经结束')
    clearTimeout(this.timers.get(run.id)); clearTimeout(this.humanTimers.get(run.id)); clearTimeout(this.reminderTimers.get(run.id)); this.tokens.delete(run.id); this.active.get(run.id)?.abort()
    run.status = 'cancelled'; run.endedAt = now(); this.core.releaseCrickets(run, 'idle'); this.core.appendEvent(run, 'run.cancelled', 'owner', { reason: '房主终止' })
    await this.core.save(); return this.core.runView(userId, runId)
  }
  scheduleHumanTimeout(runId, turnIndex, delayMs, label = 'AI代打（超时）') {
    if (this.disposed) return
    clearTimeout(this.humanTimers.get(runId)); clearTimeout(this.reminderTimers.get(runId))
    this.humanTimers.set(runId, setTimeout(async () => {
      const run = this.core.db.runs.find(r => r.id === runId)
      if (!run || run.status !== 'waiting' || run.turnIndex !== turnIndex) return
      const step = run.schedule[run.turnIndex]
      run.timeoutSubstitute = { seat: step.seat, turnIndex, label }
      run.status = 'running'; run.waiting = null
      clearTimeout(this.reminderTimers.get(runId))
      this.core.appendEvent(run, 'coop.timeout', step.seat, { reason: `${label}：真人未在时限内发言，AI 代打本席位` })
      await this.core.save(); this.schedule(runId, 0)
    }, delayMs))
  }
  // 房主强制推进：跳过当前真人席位由 AI 代打（简单档挂机锁房的解法，普通/地狱也可）。
  async forceAdvanceCoop(userId, runId) {
    const run = this.core.run(userId, runId)
    if (!run.coop) fail(400, 'NOT_COOP', '这不是合作房间')
    if (run.coop.hostId !== userId) fail(403, 'HOST_ONLY', '只有房主可以强制推进')
    const step = run.schedule[run.turnIndex]
    const participant = run.participants.find(p => p.seat === step?.seat)
    if (run.status !== 'waiting' || participant?.kind !== 'human') fail(409, 'NOT_WAITING_HUMAN', '当前没有等待中的真人席位')
    clearTimeout(this.humanTimers.get(runId)); clearTimeout(this.reminderTimers.get(runId))
    run.timeoutSubstitute = { seat: step.seat, turnIndex: run.turnIndex, label: 'AI代打（房主强制推进）' }
    run.status = 'running'; run.waiting = null
    this.core.appendEvent(run, 'coop.force', step.seat, { reason: `房主强制推进，${participant.name} 本席位由 AI 代打` })
    await this.core.save(); this.schedule(runId, 0)
    return this.core.runView(userId, runId)
  }
  async kickCoop(userId, runId, targetUserId) {
    const run = this.core.run(userId, runId)
    const member = run.coop?.members?.find(m => m.userId === targetUserId)
    const wasWaitingSeat = run.status === 'waiting' && member?.seat && run.schedule[run.turnIndex]?.seat === member.seat
    const view = await this.core.kickCoopMember(userId, runId, targetUserId)
    if (wasWaitingSeat) {
      clearTimeout(this.humanTimers.get(runId)); clearTimeout(this.reminderTimers.get(runId))
      const current = this.core.db.runs.find(r => r.id === runId)
      current.status = 'running'; current.waiting = null
      await this.core.save(); this.schedule(runId, 0)
      return this.core.runView(userId, runId)
    }
    return view
  }
  // 扩写付费规则：PVC/自建房（含合作局）用房主连接、房主付费、计入对局预算；
  // PVP 哪方扩写用哪方自己的连接、各付各的，无真实连接则不可扩写（原文提交）。
  expandConnectionFor(run, userId, input = {}) {
    if (run.coop && (run.coop.feeMode || 'host') === 'host')
      return { ownerId: run.userId, connectionId: run.coop.aiConnectionId || 'mock' }
    if (run.coop) { // 各付各的：扩写走自己连接，无真实连接不可扩写
      const own = this.core.db.connections.filter(c => c.userId === userId && c.enabled && c.provider !== 'mock')
      const chosen = input.expandConnectionId ? own.find(c => c.id === input.expandConnectionId) : own[0]
      if (!chosen) fail(403, 'EXPAND_NO_CONNECTION', '本房为各付各的：扩写需用你自己的模型连接；你还没有真实模型连接，请原文提交或先添加连接')
      return { ownerId: userId, connectionId: chosen.id }
    }
    if (run.matchMode === 'pvp') {
      const own = this.core.db.connections.filter(c => c.userId === userId && c.enabled && c.provider !== 'mock')
      const chosen = input.expandConnectionId ? own.find(c => c.id === input.expandConnectionId) : own[0]
      if (!chosen) fail(403, 'EXPAND_NO_CONNECTION', 'PVP 扩写需用你自己的模型连接；你还没有真实模型连接，请原文提交或先添加连接')
      return { ownerId: userId, connectionId: chosen.id }
    }
    return { ownerId: run.userId, connectionId: input.expandConnectionId || 'mock' }
  }
  async afterHumanSubmit(userId, runId, input) {
    const run = this.core.run(userId, runId)
    const key = String(input.idempotencyKey ?? '').trim().slice(0, 100)
    const scoped = key && `${userId}:${key}`
    if (scoped && run.processedKeys.includes(scoped)) return this.core.runView(userId, runId)
    const turn = run.turnIndex
    const slot = `${runId}:${turn}`
    const pending = this.submissions.get(slot)
    if (pending) {
      if (scoped && scoped === pending.scoped) return pending.promise
      fail(409, 'SUBMIT_IN_PROGRESS', '本回合发言正在提交，请稍候')
    }
    const promise = this.commitHumanTurn(userId, run, turn, input)
    this.submissions.set(slot, { scoped, promise })
    try { return await promise }
    finally { this.submissions.delete(slot) }
  }
  async commitHumanTurn(userId, run, beforeTurn, input) {
    const runId = run.id
    const timer = this.humanTimers.get(runId)
    const reminder = this.reminderTimers.get(runId)
    let view
    if (input.expand) {
      // AI 辅助梯度：合作简单/普通可扩写，地狱档无辅助、原文直交，扩写请求服务端拒绝。
      if (run.coop?.difficulty === 'hell') fail(403, 'EXPAND_FORBIDDEN', '地狱档无 AI 辅助，请提交真人原文')
      // 异步托管蛐蛐对战没有扩写环节：蛐蛐直接按提示词生成，接口层拒绝托管局扩写。
      if (!run.participants.some(p => p.kind === 'human'))
        fail(400, 'EXPAND_NOT_AVAILABLE', '托管局没有 AI 扩写环节，蛐蛐直接按提示词生成发言')
      const step = run.schedule[run.turnIndex]
      const participant = run.participants.find(p => p.seat === step?.seat)
      if (run.status !== 'waiting' || participant?.kind !== 'human') fail(409, 'NOT_YOUR_TURN', '当前不是该真人席位的发言阶段')
      if (participant.userId && participant.userId !== userId) fail(403, 'NOT_SEAT_OWNER', '只有该辩位的本人可以提交发言')
      if (run.waiting?.deadlineAt && Date.now() > new Date(run.waiting.deadlineAt).getTime())
        fail(409, 'TURN_TIMEOUT', '发言时限已到，AI 正在代打本席位')
      const points = String(input.text || '').trim().slice(0, 1200)
      if (!points) fail(400, 'EMPTY_SPEECH', '发言不能为空')
      if (run.usage.calls >= run.budget.maxCalls) fail(409, 'BUDGET_CALLS', '调用预算已耗尽，请取消扩写直接提交原文')
      const { ownerId, connectionId } = this.expandConnectionFor(run, userId, input)
      const connection = this.core.providerConnection(ownerId, connectionId)
      run.usage.calls += 1; await this.core.save()
      const output = await expandSpeech(connection, run, participant, step, points, { mockDelay: this.mockDelay })
      run.usage.inputTokens += output.usage?.inputTokens || 0
      run.usage.outputTokens += output.usage?.outputTokens || 0
      if (run.turnIndex !== beforeTurn || run.status !== 'waiting')
        fail(409, 'TURN_CHANGED', '扩写期间回合已变化，请刷新')
      view = await this.core.submitHumanSpeech(userId, runId,
        { text: output.text, idempotencyKey: input.idempotencyKey, pasteChars: input.pasteChars },
        { source: 'ai-expanded', originalText: points, skipDeadlineCheck: true })
    } else {
      view = await this.core.submitHumanSpeech(userId, runId, input)
    }
    if (run.turnIndex === beforeTurn + 1) {
      clearTimeout(timer)
      clearTimeout(reminder)
      if (run.status === 'running') this.schedule(runId, 0)
    }
    return view
  }
  async afterHumanPass(userId, runId) {
    const view = await this.core.passHumanTurn(userId, runId)
    clearTimeout(this.humanTimers.get(runId)); clearTimeout(this.reminderTimers.get(runId))
    this.schedule(runId, 0); return view
  }
  async cloneRun(userId, runId) {
    const old = this.core.requireRunHost(userId, this.core.run(userId, runId))
    if (old.coop) return this.core.createRun(userId, { mode: 'coop', topic: old.topic, proPosition: old.proPosition,
      conPosition: old.conPosition, humanTeam: old.coop.humanTeam, difficulty: old.coop.difficulty,
      turnTimeoutSec: old.coop.turnTimeoutSec, robotPersonality: old.coop.robotPersonality,
      hostSeat: old.coop.members.find(m => m.userId === userId)?.seat || undefined,
      connections: old.userId === userId ? { [old.coop.robotTeam]: old.coop.robotConnectionId,
        [old.coop.humanTeam]: old.coop.aiConnectionId, judge: old.coop.judgeConnectionId } : {} })
    if (old.kind && old.kind !== 'debate') return this.core.createRun(userId, {
      sceneId: old.sceneId, topic: old.topic, ...structuredClone(old.inputs), maxCalls: old.budget.maxCalls, maxMinutes: old.budget.maxMinutes,
      connections: Object.fromEntries(old.participants.filter(p => p.kind === 'ai').map(p => [p.seat, p.connectionId])),
    })
    return this.core.createRun(userId, { sceneId: old.sceneId, topic: old.topic, proPosition: old.proPosition, conPosition: old.conPosition, maxCalls: old.budget.maxCalls, maxMinutes: old.budget.maxMinutes, connections: Object.fromEntries(old.participants.filter(p => p.kind === 'ai').map(p => [p.team, p.connectionId])), mode: old.participants.some(p => p.kind === 'human') ? 'human' : 'ai', humanSeat: old.participants.find(p => p.kind === 'human')?.seat,
      cricketAssignments: Object.fromEntries((old.crickets || [])
        .map(e => [e.seat, this.cloneCricketById(e.cricketId)]).filter(([, v]) => v)) })
  }
  cloneCricketById(cricketId) {
    const cricket = this.core.db.crickets.find(c => c.id === cricketId)
    return cricket && !cricket.retired && cricket.status !== 'fighting' ? cricket.id : undefined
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
  dispose() { this.disposed = true; for (const timer of this.timers.values()) clearTimeout(timer); for (const timer of this.humanTimers.values()) clearTimeout(timer); for (const timer of this.reminderTimers.values()) clearTimeout(timer); for (const controller of this.active.values()) controller.abort() }
}
function cryptoRandom() { return Math.random().toString(36).slice(2) + Date.now().toString(36) }
