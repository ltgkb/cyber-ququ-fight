import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { EXTRA_SCENES, prepareSpecial } from './scenes.mjs'

export const DEBATE_SCENE = {
  id: 'scene.debate.v01', version: '0.1.0', kind: 'debate', builtIn: true,
  name: '四人制 · 标准文字辩论', category: '训练 / 辩论', author: 'AI Commons',
  description: '正反各两席，完成立论、质询、自由交锋、总结与独立裁判。规则由引擎执行，评分仅作训练反馈。',
  roles: ['正方一辩', '反方一辩', '正方二辩', '反方二辩', '独立裁判'],
  phases: ['开篇立论', '攻辩质询', '自由交锋', '总结陈词', '裁判复盘'],
  budget: { maxCalls: 18, maxMinutes: 30 },
  rubric: [
    { id: 'argument', name: '论证完整性', weight: 30 },
    { id: 'response', name: '回应有效性', weight: 25 },
    { id: 'evidence', name: '证据质量', weight: 15 },
    { id: 'rules', name: '规则遵守', weight: 15 },
    { id: 'teamwork', name: '团队衔接', weight: 15 },
  ],
  schedule: [
    ...['pro1', 'con1', 'pro2', 'con2'].map(seat => ({ phase: 'opening', phaseName: '开篇立论', seat })),
    ...['pro1', 'con1', 'pro2', 'con2'].map(seat => ({ phase: 'cross', phaseName: '攻辩质询', seat })),
    ...['con2', 'pro2', 'con1', 'pro1'].map(seat => ({ phase: 'free', phaseName: '自由交锋', seat })),
    ...['con2', 'pro2'].map(seat => ({ phase: 'closing', phaseName: '总结陈词', seat })),
    { phase: 'judging', phaseName: '裁判复盘', seat: 'judge' },
  ],
}

const now = () => new Date().toISOString()
const id = prefix => `${prefix}_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`
const clone = value => structuredClone(value)
const safeText = (value, max = 5000) => String(value ?? '').trim().slice(0, max)
const hashToken = token => crypto.createHash('sha256').update(token).digest('hex')

export class HttpError extends Error {
  constructor(status, code, message, retryable = false) {
    super(message); this.status = status; this.code = code; this.retryable = retryable
  }
}
export const fail = (status, code, message, retryable = false) => { throw new HttpError(status, code, message, retryable) }

function passwordRecord(password) {
  if (typeof password !== 'string' || password.length < 6) fail(400, 'INVALID_PASSWORD', '密码至少需要 6 个字符')
  const salt = crypto.randomBytes(16).toString('hex')
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex')
  return { salt, hash }
}
function passwordMatches(password, record) {
  const candidate = crypto.scryptSync(String(password), record.salt, 64)
  const expected = Buffer.from(record.hash, 'hex')
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected)
}
function encryptApiKey(key, plaintext) {
  if (!plaintext) return ''
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join(':')
}
function decryptApiKey(key, payload) {
  if (!payload) return ''
  const [version, iv, tag, encrypted, extra] = String(payload).split(':')
  if (version !== 'v1' || !iv || !tag || encrypted === undefined || extra) throw new Error('连接密钥密文格式无效')
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'))
    decipher.setAuthTag(Buffer.from(tag, 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]).toString('utf8')
  } catch { throw new Error('连接密钥解密失败，请确认 .commons-key 与数据库来自同一备份') }
}
function initialDb() {
  return { schemaVersion: 1, users: [], sessions: [], connections: [], scenes: [], runs: [], projects: [], duels: [], follows: [], likes: [], notifications: [], publications: [], favorites: [], comments: [], reports: [], grants: [] }
}
function publicConnection(c) {
  const { apiKey, apiKeyEncrypted, ...safe } = c
  return { ...safe, hasApiKey: Boolean(apiKey || apiKeyEncrypted) }
}
function publicScene(scene) {
  const { id, version, kind, builtIn, name, category, author, description, roles, phases, schedule, budget, rubric, forkedFrom, license } = scene
  return clone({ id, version, kind, builtIn, name, category, author, description, roles, phases, schedule, license,
    budget: { maxCalls: budget.maxCalls, maxMinutes: budget.maxMinutes },
    rubric: rubric.map(({ id, name, weight }) => ({ id, name, weight })), forkedFrom })
}

function publicReplay(run) {
  const { id, kind, topic, sceneName, sceneVersion, usage, result, participants, events } = run
  const seats = list => list.map(({ seat, kind, model, name, team }) => ({ seat, kind, model, name, team }))
  return clone({ id, kind, topic, sceneName, sceneVersion, usage, result, participants: seats(participants),
    events: events.filter(e => e.visibility === 'public').map(e => {
      if (e.type === 'run.created' && e.payload.participants)
        return { ...e, payload: { ...e.payload, participants: seats(e.payload.participants) } }
      if (e.type === 'call.failed' || e.type === 'run.failed') return { ...e, payload: { code: e.payload.code } }
      return e
    }) })
}

function publicRun(run, includePrivate = true) {
  if (!includePrivate) return { ...publicReplay(run), status: run.status, budget: clone(run.budget) }
  const result = clone(run)
  delete result.processedKeys
  return result
}

export class Core {
  constructor(dataDir) {
    this.dataDir = dataDir
    this.file = path.join(dataDir, 'commons-db.json')
    this.db = initialDb()
    this.writeQueue = Promise.resolve()
  }
  async init() {
    await mkdir(this.dataDir, { recursive: true })
    const keyFile = path.join(this.dataDir, '.commons-key')
    let encryptionKey
    try {
      encryptionKey = Buffer.from((await readFile(keyFile, 'utf8')).trim(), 'base64')
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      encryptionKey = crypto.randomBytes(32)
      await writeFile(keyFile, `${encryptionKey.toString('base64')}\n`, { mode: 0o600, flag: 'wx' })
    }
    if (encryptionKey.length !== 32) throw new Error('连接密钥文件无效，请从受保护的备份恢复 .commons-key')
    this.encryptionKey = encryptionKey
    try {
      const parsed = JSON.parse(await readFile(this.file, 'utf8'))
      if (parsed.schemaVersion !== 1) throw new Error('不支持的数据版本')
      this.db = { ...initialDb(), ...parsed }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    let migrated = false
    for (const connection of this.db.connections) {
      if (typeof connection.apiKey !== 'string') continue
      if (connection.apiKey) connection.apiKeyEncrypted = encryptApiKey(this.encryptionKey, connection.apiKey)
      delete connection.apiKey
      migrated = true
    }
    if (migrated) await this.save()
    return this
  }
  async save() {
    const snapshot = JSON.stringify(this.db, null, 2)
    this.writeQueue = this.writeQueue.then(async () => {
      const temp = `${this.file}.${process.pid}.tmp`
      await writeFile(temp, snapshot, { mode: 0o600 })
      await rename(temp, this.file)
    })
    return this.writeQueue
  }
  needsSetup() { return this.db.users.length === 0 }
  userByName(name) { return this.db.users.find(u => u.name.toLowerCase() === String(name).toLowerCase()) }
  async setup(name, password) {
    if (!this.needsSetup()) fail(409, 'ALREADY_SETUP', '本地空间已经初始化，请直接登录')
    return this.createAccount(name, password, 'owner')
  }
  requireOwner(userId) {
    if (!this.db.users.some(u => u.id === userId && u.role === 'owner')) fail(403, 'OWNER_ONLY', '仅负责人可执行此操作')
  }
  async invite(userId, revoke = false) {
    this.requireOwner(userId)
    const code = crypto.randomBytes(18).toString('base64url')
    this.db.invitation = revoke ? null : { hash: hashToken(code), expiresAt: Date.now() + 86400000 }
    await this.save()
    return revoke ? { revoked: true } : { code }
  }
  async join(name, password, code) {
    const invitation = this.db.invitation
    if (!invitation || invitation.expiresAt <= Date.now() || invitation.hash !== hashToken(safeText(code, 100)))
      fail(403, 'INVALID_INVITE', '邀请码无效或已过期')
    return this.createAccount(name, password, 'member')
  }
  async createAccount(name, password, role) {
    const cleanName = safeText(name, 40)
    if (this.userByName(cleanName)) fail(409, 'NAME_TAKEN', '名称已占用')
    if (cleanName.length < 2) fail(400, 'INVALID_NAME', '名称至少需要 2 个字符')
    const user = { id: id('usr'), name: cleanName, role, createdAt: now(), ...passwordRecord(password) }
    if (role === 'member') this.db.invitation = null
    this.db.users.push(user)
    this.db.connections.push({
      id: 'mock', userId: user.id, name: '本地 Mock', provider: 'mock', model: 'commons-mock-v1',
      baseUrl: '', enabled: true, builtIn: true, capabilities: ['text', 'structured-output'],
      status: 'ready', lastTestAt: now(), createdAt: now(),
    })
    const token = this.createSession(user.id)
    await this.save()
    return { token, user: this.safeUser(user) }
  }
  async login(name, password) {
    const user = this.userByName(name)
    if (!user || !passwordMatches(password, user)) fail(401, 'INVALID_LOGIN', '名称或密码不正确')
    const token = this.createSession(user.id)
    await this.save()
    return { token, user: this.safeUser(user) }
  }
  createSession(userId) {
    const token = crypto.randomBytes(32).toString('base64url')
    this.db.sessions = this.db.sessions.filter(s => s.userId !== userId || new Date(s.expiresAt) > new Date())
    this.db.sessions.push({ tokenHash: hashToken(token), userId, expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() })
    return token
  }
  async logout(token) {
    this.db.sessions = this.db.sessions.filter(s => s.tokenHash !== hashToken(token || ''))
    await this.save()
  }
  userForToken(token) {
    const session = this.db.sessions.find(s => s.tokenHash === hashToken(token || '') && new Date(s.expiresAt) > new Date())
    if (!session) return null
    const user = this.db.users.find(u => u.id === session.userId)
    return user ? this.safeUser(user) : null
  }
  safeUser(user) { return { id: user.id, name: user.name, role: user.role } }
  requireUser(userId, resource, label = '资源') {
    if (!resource || resource.userId !== userId) fail(404, 'NOT_FOUND', `${label}不存在或无权访问`)
    return resource
  }
  connections(userId) { return this.db.connections.filter(c => c.userId === userId && c.enabled).map(publicConnection) }
  connection(userId, connectionId) {
    const c = this.requireUser(userId, this.db.connections.find(c => c.userId === userId && c.id === connectionId && c.enabled), '连接')
    return c
  }
  providerConnection(userId, connectionId) {
    const c = this.connection(userId, connectionId)
    const { apiKeyEncrypted, ...safe } = c
    return { ...safe, apiKey: decryptApiKey(this.encryptionKey, apiKeyEncrypted) }
  }
  async addConnection(userId, input) {
    const provider = input.provider === 'ollama' ? 'ollama' : 'openai'
    const baseUrl = safeText(input.baseUrl, 500).replace(/\/$/, '')
    const model = safeText(input.model, 120)
    const name = safeText(input.name, 60)
    if (!name || !model || !baseUrl) fail(400, 'INVALID_CONNECTION', '请填写名称、接口地址和模型标识')
    let url
    try { url = new URL(baseUrl) } catch { fail(400, 'INVALID_URL', '接口地址格式不正确') }
    const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname) || /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) fail(400, 'UNSAFE_URL', '远程接口必须使用 HTTPS；HTTP 仅允许本机或私网地址')
    const connection = {
      id: id('cn'), userId, name, provider, model, baseUrl, apiKeyEncrypted: encryptApiKey(this.encryptionKey, safeText(input.apiKey, 500)), enabled: true,
      builtIn: false, capabilities: ['text', 'structured-output'], status: 'untested', createdAt: now(), lastTestAt: null,
    }
    this.db.connections.push(connection)
    await this.save()
    return publicConnection(connection)
  }
  async markConnectionTest(userId, connectionId, success, message) {
    const c = this.connection(userId, connectionId)
    c.status = success ? 'ready' : 'error'; c.lastTestAt = now(); c.lastError = success ? '' : safeText(message, 300)
    await this.save()
    return publicConnection(c)
  }
  async revokeConnection(userId, connectionId) {
    const c = this.connection(userId, connectionId)
    if (c.builtIn) fail(400, 'BUILTIN_CONNECTION', '内置 Mock 不可撤销')
    c.enabled = false; delete c.apiKey; c.apiKeyEncrypted = ''; c.revokedAt = now()
    await this.save()
  }
  scenes(userId) { return [clone(DEBATE_SCENE), ...EXTRA_SCENES.map(clone), ...this.db.scenes.filter(s => s.userId === userId).map(clone)] }
  scene(userId, sceneId) {
    const scene = this.scenes(userId).find(s => s.id === sceneId)
    if (!scene) fail(404, 'SCENE_NOT_FOUND', '场景不存在')
    return scene
  }
  validateScene(scene) {
    if (!scene || !['debate', 'interview', 'design', 'evolution', 'society'].includes(scene.kind) || !safeText(scene.name, 80) || !Array.isArray(scene.rubric)) {
      fail(400, 'INVALID_SCENE', '场景需要受支持的类型、名称与评分表')
    }
    const total = scene.rubric.reduce((sum, item) => sum + Number(item.weight), 0)
    if (total !== 100 || scene.rubric.some(item => !item.id || !item.name || item.weight < 0)) {
      fail(400, 'INVALID_RUBRIC', '评分项权重必须合计 100')
    }
    if (scene.kind === 'debate' && (!Array.isArray(scene.schedule) || !scene.schedule.length)) fail(400, 'INVALID_SCHEDULE', '赛程不能为空')
  }
  async forkScene(userId, sceneId, input = {}) {
    const source = this.scene(userId, sceneId)
    const scene = { ...clone(source), name: input.name ?? source.name, description: input.description ?? source.description,
      rubric: clone(input.rubric ?? source.rubric), budget: clone(input.budget ?? source.budget), id: id('scn'), version: '0.1.0', builtIn: false, userId, author: '本地作者', createdAt: now(), forkedFrom: { id: source.id, version: source.version, license: source.license || input.license || 'unspecified' } }
    if (source.kind === 'debate') scene.schedule = source.schedule
    scene.roles = source.roles; scene.phases = source.phases
    scene.name = safeText(scene.name, 80); scene.description = safeText(scene.description, 1000)
    scene.budget = { maxCalls: Math.min(80, Math.max(1, Number(scene.budget?.maxCalls) || 18)), maxMinutes: Math.min(180, Math.max(1, Number(scene.budget?.maxMinutes) || 30)) }
    this.validateScene(scene)
    this.db.scenes.push(scene); await this.save()
    return clone(scene)
  }
  runs(userId) { return this.db.runs.filter(r => r.userId === userId).map(r => publicRun(r)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) }
  run(userId, runId) { return this.requireUser(userId, this.db.runs.find(r => r.id === runId), '对局') }
  runView(userId, runId) { return publicRun(this.run(userId, runId)) }
  async createRun(userId, input) {
    const scene = this.scene(userId, input.sceneId || DEBATE_SCENE.id)
    if (scene.kind !== 'debate') {
      const prepared = prepareSpecial(scene, input), topic = safeText(prepared.topic, 500)
      if (topic.length < 2) fail(400, 'INVALID_TOPIC', '主题至少需要 2 个字符')
      const selected = input.connections || {}
      const participants = prepared.roles.map(role => {
        const kind = role.kind || 'ai', connectionId = kind === 'human' ? null : selected[role.seat] || selected[role.team] || 'mock'
        const connection = kind === 'ai' ? this.connection(userId, connectionId) : null
        return { ...role, kind, connectionId, model: connection?.model || '真人席位', modelLabel: connection?.name || '你' }
      })
      const maxCalls = Math.min(scene.budget.maxCalls, Math.max(1, Number(input.maxCalls) || scene.budget.maxCalls))
      const maxMinutes = Math.min(scene.budget.maxMinutes, Math.max(1, Number(input.maxMinutes) || scene.budget.maxMinutes))
      const run = {
        id: id('run'), userId, kind: scene.kind, sceneId: scene.id, sceneVersion: scene.version, sceneName: scene.name,
        sceneSnapshot: clone(scene), topic, inputs: clone(prepared.inputs), world: clone(prepared.world || null),
        status: 'ready', participants, schedule: clone(prepared.schedule), turnIndex: 0, events: [], teamNotes: {}, reviews: [], votes: [],
        budget: { maxCalls, maxMinutes }, usage: { calls: 0, inputTokens: 0, outputTokens: 0 },
        result: null, error: null, processedKeys: [], createdAt: now(), startedAt: null, endedAt: null,
      }
      this.appendEvent(run, 'run.created', 'system', { kind: scene.kind, sceneVersion: scene.version, budget: run.budget, seed: run.world?.seed, participants: participants.map(p => ({ seat: p.seat, kind: p.kind, model: p.model, modelLabel: p.modelLabel })) })
      this.db.runs.push(run); await this.save(); return publicRun(run)
    }
    const topic = safeText(input.topic, 500)
    if (topic.length < 4) fail(400, 'INVALID_TOPIC', '辩题至少需要 4 个字符')
    const maxCalls = Math.min(scene.budget.maxCalls, Math.max(15, Number(input.maxCalls) || scene.budget.maxCalls))
    const maxMinutes = Math.min(scene.budget.maxMinutes, Math.max(1, Number(input.maxMinutes) || scene.budget.maxMinutes))
    const selected = input.connections || {}
    const humanSeat = input.mode === 'human' ? ['pro1', 'con1', 'pro2', 'con2'].includes(input.humanSeat) ? input.humanSeat : 'pro1' : null
    const roles = [
      { seat: 'pro1', name: '正方一辩', team: 'pro' }, { seat: 'con1', name: '反方一辩', team: 'con' },
      { seat: 'pro2', name: '正方二辩', team: 'pro' }, { seat: 'con2', name: '反方二辩', team: 'con' },
      { seat: 'judge', name: '独立裁判', team: 'judge' },
    ]
    const participants = roles.map(role => {
      const kind = role.seat === humanSeat ? 'human' : 'ai'
      const connectionId = kind === 'human' ? null : selected[role.team] || selected[role.seat] || 'mock'
      if (kind === 'ai') this.connection(userId, connectionId)
      const connection = kind === 'ai' ? this.connection(userId, connectionId) : null
      return { ...role, kind, connectionId, model: connection?.model || '真人席位', modelLabel: connection?.name || '你' }
    })
    const run = {
      id: id('run'), userId, kind: 'debate', sceneId: scene.id, sceneVersion: scene.version, sceneName: scene.name,
      sceneSnapshot: clone(scene), topic, proPosition: safeText(input.proPosition || `支持：${topic}`, 300), conPosition: safeText(input.conPosition || `反对：${topic}`, 300),
      status: 'ready', participants, schedule: clone(scene.schedule), turnIndex: 0, events: [], teamNotes: { pro: '', con: '' },
      budget: { maxCalls, maxMinutes }, usage: { calls: 0, inputTokens: 0, outputTokens: 0 },
      result: null, error: null, processedKeys: [], createdAt: now(), startedAt: null, endedAt: null,
    }
    this.appendEvent(run, 'run.created', 'system', { sceneVersion: scene.version, budget: run.budget, participants: participants.map(p => ({ seat: p.seat, kind: p.kind, model: p.model, modelLabel: p.modelLabel })) })
    this.db.runs.push(run); await this.save()
    return publicRun(run)
  }
  appendEvent(run, type, actor, payload = {}, visibility = 'public') {
    const event = { id: id('evt'), runId: run.id, seq: run.events.length + 1, type, actor, visibility, payload: clone(payload), createdAt: now(), stateVersion: run.events.length + 1 }
    run.events.push(event)
    return event
  }
  async updateTeamNotes(userId, runId, team, notes) {
    const run = this.run(userId, runId)
    if (!['pro', 'con'].includes(team)) fail(400, 'INVALID_TEAM', '队伍无效')
    if (['completed', 'cancelled'].includes(run.status)) fail(409, 'RUN_FINISHED', '终态对局不可修改策略')
    run.teamNotes[team] = safeText(notes, 10000)
    await this.save()
  }
  async submitHumanSpeech(userId, runId, input) {
    const run = this.run(userId, runId)
    const key = safeText(input.idempotencyKey, 100)
    if (key && run.processedKeys.includes(key)) return publicRun(run)
    const step = run.schedule[run.turnIndex]
    const participant = run.participants.find(p => p.seat === step?.seat)
    if (run.status !== 'waiting' || participant?.kind !== 'human') fail(409, 'NOT_YOUR_TURN', '当前不是该真人席位的发言阶段')
    const text = safeText(input.text, 1200)
    if (!text) fail(400, 'EMPTY_SPEECH', '发言不能为空')
    this.appendEvent(run, 'speech', participant.seat, { phase: step.phase, phaseName: step.phaseName, text, team: participant.team, source: 'human' })
    run.turnIndex += 1; run.status = 'running'; run.error = null
    if (key) { run.processedKeys.push(key); run.processedKeys = run.processedKeys.slice(-100) }
    await this.save()
    return publicRun(run)
  }
  async passHumanTurn(userId, runId) {
    const run = this.run(userId, runId), step = run.schedule[run.turnIndex]
    const participant = run.participants.find(p => p.seat === step?.seat)
    if (run.status !== 'waiting' || participant?.kind !== 'human' || !step.optional) fail(409, 'CANNOT_PASS', '当前环节不可跳过')
    this.appendEvent(run, 'speech.passed', participant.seat, { phase: step.phase, phaseName: step.phaseName, reason: '真人放弃本次可选发言' })
    run.turnIndex += 1; run.status = 'running'; await this.save(); return publicRun(run)
  }
  async requestSpeech(userId, runId) {
    const run = this.run(userId, runId)
    if (run.kind !== 'interview' || !['running', 'waiting'].includes(run.status)) fail(409, 'INVALID_STATE', '当前不能请求发言')
    const current = run.schedule[run.turnIndex]
    if (run.status === 'waiting' && current?.seat === 'human') return publicRun(run)
    const upcoming = run.schedule.slice(run.turnIndex + 1, run.turnIndex + 3).some(s => s.seat === 'human')
    if (upcoming) return publicRun(run)
    run.schedule.splice(run.turnIndex + 1, 0, { phase: 'discussion', phaseName: '真人请求发言', seat: 'human', optional: true, requested: true })
    this.appendEvent(run, 'speech.requested', 'human', { queuedAt: run.turnIndex + 1 })
    await this.save(); return publicRun(run)
  }
  async voteDesign(userId, runId, submissionEventId) {
    const run = this.run(userId, runId)
    if (run.kind !== 'design' || run.status !== 'completed') fail(409, 'INVALID_STATE', '揭晓后才能投票')
    if (!run.events.some(e => e.type === 'submission' && e.id === submissionEventId)) fail(404, 'SUBMISSION_NOT_FOUND', '作品不存在')
    run.votes ||= []
    const existing = run.votes.find(v => v.userId === userId && v.submissionEventId === submissionEventId)
    if (existing) run.votes = run.votes.filter(v => v !== existing)
    else { run.votes = run.votes.filter(v => v.userId !== userId); run.votes.push({ userId, submissionEventId, createdAt: now() }) }
    this.appendEvent(run, 'vote.updated', 'owner', { submissionEventId: run.votes.find(v => v.userId === userId)?.submissionEventId || null, votes: run.votes.length })
    await this.save(); return publicRun(run)
  }
  async intervene(userId, runId, input) {
    const run = this.run(userId, runId)
    if (!['evolution', 'society'].includes(run.kind) || !['running', 'paused'].includes(run.status)) fail(409, 'INVALID_STATE', '当前世界不可介入')
    const action = safeText(input.action, 40), world = run.world
    let detail = {}
    if (run.kind === 'evolution' && action === 'rain') { const amount = Math.min(20, Math.max(1, Number(input.amount) || 10)), before = world.water; world.water = Math.min(world.resourceCapacity.water, world.water + amount); detail = { waterAdded: world.water - before } }
    else if (run.kind === 'evolution' && action === 'drought') { const amount = Math.min(20, Math.max(1, Number(input.amount) || 10)), before = world.water; world.water = Math.max(0, world.water - amount); detail = { waterRemoved: before - world.water } }
    else if (run.kind === 'evolution' && action === 'food') { const amount = Math.min(20, Math.max(1, Number(input.amount) || 10)), before = world.food; world.food = Math.min(world.resourceCapacity.food, world.food + amount); detail = { foodAdded: world.food - before } }
    else if (run.kind === 'society' && action === 'resolve_dispute') { world.disputes = []; detail = { resolved: true } }
    else fail(400, 'INVALID_INTERVENTION', '该介入动作不被此场景支持')
    this.appendEvent(run, 'intervention', 'owner', { action, ...detail, resources: run.kind === 'evolution' ? { food: world.food, water: world.water } : undefined })
    await this.save(); return publicRun(run)
  }
  projects(userId) { return this.db.projects.filter(p => p.userId === userId).map(clone).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) }
  project(userId, projectId) { return this.requireUser(userId, this.db.projects.find(p => p.id === projectId), '项目') }
  projectEvent(project, type, actor, payload = {}) {
    project.events.push({ id: id('pe'), seq: project.events.length + 1, type, actor, payload: clone(payload), createdAt: now(), version: project.version })
  }
  async createProject(userId, input) {
    const name = safeText(input.name, 100), goal = safeText(input.goal, 3000)
    if (name.length < 2 || goal.length < 4) fail(400, 'INVALID_PROJECT', '请填写项目名称和目标')
    const project = {
      id: id('prj'), userId, name, goal, version: 1, status: 'active', createdAt: now(), updatedAt: now(), events: [],
      artifacts: [{ id: 'A-01', name: 'PROJECT.md', content: `# ${name}\n\n${goal}`, version: 1, source: 'owner', createdAt: now() }],
      decisions: [{ id: 'D-01', summary: '确认项目目标与初始范围', reason: '由项目负责人初始化', version: 1, status: 'confirmed', createdAt: now() }],
      tasks: [], changesets: [], cursors: [],
    }
    this.projectEvent(project, 'project.created', 'owner', { version: 1 })
    this.db.projects.push(project); await this.save()
    return clone(project)
  }
  async addTask(userId, projectId, input) {
    const project = this.project(userId, projectId)
    const title = safeText(input.title, 200), acceptance = safeText(input.acceptance, 1500)
    if (!title || !acceptance) fail(400, 'INVALID_TASK', '任务与验收条件不能为空')
    const task = { id: `T-${String(project.tasks.length + 1).padStart(2, '0')}`, title, acceptance, assignee: safeText(input.assignee, 80) || '待认领', status: 'todo', baseVersion: project.version, createdAt: now(), updatedAt: now() }
    project.tasks.push(task); project.updatedAt = now(); this.projectEvent(project, 'task.created', 'owner', { taskId: task.id, title })
    await this.save(); return clone(project)
  }
  async updateTask(userId, projectId, taskId, status) {
    const allowed = ['todo', 'claimed', 'doing', 'review', 'done', 'blocked']
    if (!allowed.includes(status)) fail(400, 'INVALID_TASK_STATE', '任务状态无效')
    const project = this.project(userId, projectId), task = project.tasks.find(t => t.id === taskId)
    if (!task) fail(404, 'TASK_NOT_FOUND', '任务不存在')
    task.status = status; task.updatedAt = now(); project.updatedAt = now()
    this.projectEvent(project, 'task.updated', 'owner', { taskId, status })
    await this.save(); return clone(project)
  }
  async addParticipant(userId, projectId, name) {
    const project = this.project(userId, projectId), clean = safeText(name, 80)
    if (!clean) fail(400, 'INVALID_PARTICIPANT', '参与者名称不能为空')
    if (project.cursors.some(c => c.name === clean)) fail(409, 'DUPLICATE_PARTICIPANT', '参与者已存在')
    project.cursors.push({ id: id('cur'), name: clean, version: 0, updatedAt: null })
    this.projectEvent(project, 'participant.added', 'owner', { name: clean }); await this.save()
    return clone(project)
  }
  async submitChange(userId, projectId, input) {
    const project = this.project(userId, projectId)
    const baseVersion = Number(input.baseVersion), title = safeText(input.title, 200), content = safeText(input.content, 20000)
    if (!title || !content || !Number.isInteger(baseVersion)) fail(400, 'INVALID_CHANGE', '请完整填写提案标题、内容和基线版本')
    if (baseVersion < 1 || baseVersion > project.version) fail(400, 'INVALID_BASE_VERSION', `基线版本必须在 v1 与当前 v${project.version} 之间`)
    const taskId = safeText(input.taskId, 80) || null
    if (taskId && !project.tasks.some(t => t.id === taskId)) fail(400, 'INVALID_CHANGE_TASK', '关联任务不存在于当前项目')
    const change = {
      id: `C-${String(project.changesets.length + 1).padStart(2, '0')}`, title, content, baseVersion,
      author: safeText(input.author, 80) || '手动导入', taskId, status: baseVersion === project.version ? 'pending' : 'conflict',
      createdAt: now(), reviewedAt: null, mergeNote: '',
    }
    project.changesets.push(change); project.updatedAt = now()
    this.projectEvent(project, 'change.submitted', change.author, { changeId: change.id, baseVersion, status: change.status })
    await this.save(); return clone(project)
  }
  async approveChange(userId, projectId, changeId, mergeNote = '') {
    const project = this.project(userId, projectId), change = project.changesets.find(c => c.id === changeId)
    if (!change) fail(404, 'CHANGE_NOT_FOUND', '提案不存在')
    if (change.status === 'approved') return clone(project)
    if (!['pending', 'conflict'].includes(change.status)) fail(409, 'CHANGE_CLOSED', '提案已关闭')
    if (change.baseVersion !== project.version && !safeText(mergeNote, 1000)) fail(409, 'BASE_CONFLICT', '基线已落后，请填写人工合并说明后再批准')
    project.version += 1
    for (const other of project.changesets) {
      if (other.id !== change.id && other.status === 'pending' && other.baseVersion !== project.version) {
        other.status = 'conflict'; other.conflictDetectedAt = now()
      }
    }
    change.status = 'approved'; change.reviewedAt = now(); change.mergeNote = safeText(mergeNote, 1000); change.approvedVersion = project.version
    const artifact = { id: `A-${String(project.artifacts.length + 1).padStart(2, '0')}`, name: change.title, content: change.content, version: project.version, source: change.author, changeId: change.id, createdAt: now() }
    project.artifacts.push(artifact)
    project.decisions.push({ id: `D-${String(project.decisions.length + 1).padStart(2, '0')}`, summary: `接受提案：${change.title}`, reason: change.mergeNote || `基于 v${change.baseVersion} 审核通过`, version: project.version, status: 'confirmed', createdAt: now() })
    if (change.taskId) { const task = project.tasks.find(t => t.id === change.taskId); if (task) { task.status = 'done'; task.updatedAt = now() } }
    project.updatedAt = now(); this.projectEvent(project, 'change.approved', 'owner', { changeId, artifactId: artifact.id, version: project.version })
    await this.save(); return clone(project)
  }
  handoff(userId, projectId, cursorId) {
    const project = this.project(userId, projectId), cursor = project.cursors.find(c => c.id === cursorId)
    if (!cursor) fail(404, 'CURSOR_NOT_FOUND', '同步参与者不存在')
    const openTasks = project.tasks.filter(t => !['done'].includes(t.status))
    return {
      schema: 'ai-commons.handoff/v1', project: project.name, goal: project.goal,
      currentVersion: project.version, sinceVersion: cursor.version, generatedAt: now(), recipient: cursor.name,
      confirmedDecisions: project.decisions.filter(d => d.status === 'confirmed'),
      retractedDecisions: project.decisions.filter(d => d.status === 'retracted' && Number(d.supersededByVersion) > cursor.version),
      changedArtifacts: project.artifacts.filter(a => a.version > cursor.version),
      baselineArtifacts: cursor.version === 0 ? project.artifacts : [],
      openTasks, pendingChanges: project.changesets.filter(c => ['pending', 'conflict'].includes(c.status)).map(c => ({ id: c.id, title: c.title, baseVersion: c.baseVersion, status: c.status })),
      nextAction: openTasks[0] ? `基于 v${project.version} 完成 ${openTasks[0].id}：${openTasks[0].title}` : `读取 v${project.version} 并提交下一份变更提案`,
      incomplete: false,
    }
  }
  async markSynced(userId, projectId, cursorId) {
    const project = this.project(userId, projectId), cursor = project.cursors.find(c => c.id === cursorId)
    if (!cursor) fail(404, 'CURSOR_NOT_FOUND', '同步参与者不存在')
    cursor.version = project.version; cursor.updatedAt = now()
    this.projectEvent(project, 'cursor.synced', cursor.name, { version: cursor.version }); await this.save()
    return clone(project)
  }
  profile(viewer, userId) {
    const user = this.db.users.find(u => u.id === userId)
    if (!user) fail(404, 'NO_PROFILE', '成员不存在')
    const names = new Map(this.db.users.map(u => [u.id, { id: u.id, name: u.name }]))
    const followers = [], following = []
    for (const f of this.db.follows) {
      if (f.targetId === userId) followers.push(names.get(f.userId))
      if (f.userId === userId) following.push(names.get(f.targetId))
    }
    const works = this.publications(viewer).filter(p => p.userId === userId && p.status === 'published')
    return { id: user.id, name: user.name, bio: user.bio || '', createdAt: user.createdAt,
      followers, following, followed: followers.some(u => u.id === viewer), works,
      likes: works.reduce((n, p) => n + p.likeCount, 0) }
  }
  async updateBio(userId, bio) {
    if (typeof bio !== 'string' || bio.length > 160) fail(400, 'BAD_BIO', '简介最多 160 字')
    this.db.users.find(u => u.id === userId).bio = bio.trim()
    await this.save()
    return this.profile(userId, userId)
  }
  // Store references only. Hidden content must never survive in an inbox preview.
  signal(userId, actorId, type, publicationId = null, commentId = null) {
    if (userId === actorId) return
    this.db.notifications.push({ id: id('msg'), userId, actorId, type, publicationId, commentId, createdAt: now(), readAt: null })
  }
  inbox(userId) {
    const duels = new Map(this.db.duels.filter(d => d.status !== 'removed').map(d => [d.id, d.topic]))
    const users = new Map(this.db.users.map(u => [u.id, u.name]))
    const pubs = new Map(this.db.publications.filter(p => p.status === 'published').map(p => [p.id, p.title]))
    const comments = new Map(this.db.comments.filter(c => c.status === 'visible').map(c => [c.id, c.content]))
    return this.db.notifications.filter(n => n.userId === userId && (!n.publicationId || pubs.has(n.publicationId)) &&
      (!n.commentId || comments.has(n.commentId))).reverse().map(n => ({
        ...n, actor: users.get(n.actorId) || '社区擂台', title: n.duelId ? duels.get(n.duelId) : pubs.get(n.publicationId), excerpt: comments.get(n.commentId)?.slice(0, 100)
      }))
  }
  async readInbox(userId, ids) {
    if (!Array.isArray(ids)) fail(400, 'BAD_IDS', '请选择要标记的通知')
    const selected = new Set(ids)
    for (const n of this.db.notifications) if (n.userId === userId && selected.has(n.id) && !n.readAt) n.readAt = now()
    await this.save()
    return { ok: true }
  }
  async setFollow(userId, targetId, active) {
    if (targetId === userId || typeof active !== 'boolean') fail(400, 'INVALID_FOLLOW', '不能关注自己或请求无效')
    if (!this.db.users.some(u => u.id === targetId)) fail(404, 'NO_PROFILE', '成员不存在')
    const index = this.db.follows.findIndex(f => f.userId === userId && f.targetId === targetId)
    if (active && index < 0) {
      this.db.follows.push({ userId, targetId, createdAt: now() })
      this.signal(targetId, userId, 'follow')
    } else if (!active && index >= 0) {
      this.db.follows.splice(index, 1)
      this.db.notifications = this.db.notifications.filter(n => !(n.type === 'follow' && n.actorId === userId && n.userId === targetId))
    } else return { active }
    await this.save()
    return { active }
  }
  async setLike(userId, publicationId, commentId, active) {
    const pub = this.db.publications.find(p => p.id === publicationId && p.status === 'published')
    if (!pub) fail(404, 'NO_PUBLICATION', '作品已不可见')
    if (typeof active !== 'boolean') fail(400, 'BAD_LIKE', '点赞状态无效')
    const target = commentId == null ? pub : this.db.comments.find(c => c.id === commentId && c.publicationId === pub.id && c.status === 'visible')
    if (!target) fail(404, 'NO_COMMENT', '评论已不可见')
    const index = this.db.likes.findIndex(l => l.userId === userId && l.targetId === target.id)
    if (active && index < 0) {
      this.db.likes.push({ userId, targetId: target.id, createdAt: now() })
      this.signal(target.userId, userId, 'like', publicationId, commentId)
    } else if (!active && index >= 0) {
      this.db.likes.splice(index, 1)
      this.db.notifications = this.db.notifications.filter(n => !(n.type === 'like' && n.actorId === userId && (n.commentId || n.publicationId) === target.id))
    } else return { active }
    await this.save()
    return { active }
  }
  likeStats(userId) {
    const stats = new Map()
    for (const l of this.db.likes) {
      const item = stats.get(l.targetId) || { liked: false, likeCount: 0 }
      item.likeCount++
      if (l.userId === userId) item.liked = true
      stats.set(l.targetId, item)
    }
    return targetId => stats.get(targetId) || { liked: false, likeCount: 0 }
  }
  published(pub) {
    this.db.publications.push(pub)
    for (const f of this.db.follows) if (f.targetId === pub.userId) this.signal(f.userId, pub.userId, 'publish', pub.id)
  }
  publications(userId) {
    const likes = this.likeStats(userId)
    const following = new Set(this.db.follows.filter(f => f.userId === userId).map(f => f.targetId))
    const counts = new Map(), favorites = new Set()
    function increment(id, field) {
      const item = counts.get(id) || { favoriteCount: 0, commentCount: 0 }
      item[field]++
      counts.set(id, item)
    }
    for (const f of this.db.favorites) {
      increment(f.publicationId, 'favoriteCount')
      if (f.userId === userId) favorites.add(f.publicationId)
    }
    for (const c of this.db.comments) if (c.status === 'visible') increment(c.publicationId, 'commentCount')
    return this.db.publications.filter(p => p.status === 'published' || p.userId === userId)
      .map(({content, ...meta}) => ({
        debateTopic: meta.kind === 'replay' && meta.sceneKind === 'debate' ? content.topic : undefined,
        ...clone(meta), ...likes(meta.id), following: following.has(meta.userId), favorite: favorites.has(meta.id), favoriteCount: 0, commentCount: 0, ...counts.get(meta.id)
      })).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }
  publication(userId, publicationId) {
    const pub = this.db.publications.find(p => p.id === publicationId && (p.status === 'published' || p.userId === userId))
    if (!pub) fail(404, 'PUBLICATION_NOT_FOUND', '公开内容不存在、已撤回或无权访问')
    const likes = this.likeStats(userId)
    return { ...clone(pub), ...likes(pub.id), content: pub.kind === 'scene' ? publicScene(pub.content) : publicReplay(pub.content), favorite: this.db.favorites.some(f => f.userId === userId && f.publicationId === pub.id), favoriteCount: this.db.favorites.filter(f => f.publicationId === pub.id).length,
      comments: this.db.comments.filter(c => c.publicationId === pub.id && c.status === 'visible').map(c => ({ ...clone(c), ...likes(c.id), content: safeText(c.content, 2000) })) }
  }
  async publishScene(userId, sceneId, input) {
    if (input.confirm !== true) fail(400, 'PUBLISH_CONFIRMATION_REQUIRED', '发布前必须预览并明确确认公开范围')
    const source = this.scene(userId, sceneId), content = publicScene(source)
    const existing = this.db.publications.find(p => p.userId === userId && p.kind === 'scene' && p.sourceId === source.id && p.sourceVersion === source.version && p.status === 'published')
    if (existing) return clone(existing)
    const pub = { id: id('pub'), userId, author: this.safeUser(this.db.users.find(u => u.id === userId)).name, kind: 'scene', sourceId: source.id, sourceVersion: source.version,
      title: safeText(input.title || source.name, 100), summary: safeText(input.summary || source.description, 1000), category: source.category, sceneKind: source.kind,
      tags: Array.isArray(input.tags) ? input.tags.map(t => safeText(t, 30)).filter(Boolean).slice(0, 8) : [source.category],
      license: safeText(input.license, 80) || 'unspecified', changelog: safeText(input.changelog, 2000), content, status: 'published', createdAt: now(), updatedAt: now() }
    this.published(pub); await this.save(); return clone(pub)
  }
  previewReplay(userId, runId) {
    const run = this.run(userId, runId)
    if (run.status !== 'completed') fail(409, 'RUN_NOT_COMPLETED', '只有完成的对局可以发布回放')
    return publicReplay(run)
  }
  async publishRun(userId, runId, input) {
    if (input.confirm !== true) fail(400, 'PUBLISH_CONFIRMATION_REQUIRED', '发布前必须预览并明确确认脱敏回放')
    const original = this.run(userId, runId)
    if (original.status !== 'completed') fail(409, 'RUN_NOT_COMPLETED', '只有完成的对局可以发布回放')
    const existing = this.db.publications.find(p => p.userId === userId && p.kind === 'replay' && p.sourceId === original.id && p.status === 'published')
    if (existing) return clone(existing)
    const content = publicReplay(original)
    const pub = { id: id('pub'), userId, author: this.safeUser(this.db.users.find(u => u.id === userId)).name, kind: 'replay', sourceId: original.id, sourceVersion: original.sceneVersion,
      title: safeText(input.title || original.topic, 100), summary: safeText(input.summary || `${original.sceneName} · 独立脱敏公开回放`, 1000), category: original.sceneName, sceneKind: original.kind,
      tags: Array.isArray(input.tags) ? input.tags.map(t => safeText(t, 30)).filter(Boolean).slice(0, 8) : [original.sceneName],
      license: 'replay-view-only', changelog: '独立公开快照；撤回不影响他人已下载副本。', content, status: 'published', createdAt: now(), updatedAt: now() }
    this.published(pub); await this.save(); return clone(pub)
  }
  async withdrawPublication(userId, publicationId) {
    const pub = this.requireUser(userId, this.db.publications.find(p => p.id === publicationId), '发布内容')
    if (pub.status !== 'published') fail(409, 'NOT_PUBLISHED', '内容已停止公开')
    this.closeReports(pub.id, 'withdrawn')
    pub.status = 'withdrawn'; pub.updatedAt = now(); pub.withdrawnAt = now(); await this.save(); return clone(pub)
  }
  async forkPublication(userId, publicationId) {
    const pub = this.db.publications.find(p => p.id === publicationId && p.kind === 'scene' && p.status === 'published')
    if (!pub) fail(404, 'PUBLICATION_NOT_FOUND', '公开场景不存在或已撤回')
    const source = clone(pub.content)
    const scene = { ...source, id: id('scn'), userId, name: safeText(source.name + ' · Fork', 80),
      builtIn: false, version: '0.1.0', author: '本地作者', createdAt: now(), license: pub.license,
      forkedFrom: { id: pub.sourceId, version: pub.sourceVersion, publicationId: pub.id, license: pub.license, author: pub.author } }
    this.validateScene(scene)
    this.db.scenes.push(scene)
    await this.save()
    return clone(scene)
  }
  async toggleFavorite(userId, publicationId) {
    if (!this.db.publications.some(p => p.id === publicationId && p.status === 'published')) fail(404, 'PUBLICATION_NOT_FOUND', '公开内容不存在')
    const index = this.db.favorites.findIndex(f => f.userId === userId && f.publicationId === publicationId)
    if (index >= 0) this.db.favorites.splice(index, 1); else this.db.favorites.push({ userId, publicationId, createdAt: now() })
    await this.save(); return { favorite: index < 0 }
  }
  async addComment(userId, publicationId, text, replyTo = null) {
    const pub = this.db.publications.find(p => p.id === publicationId && p.status === 'published')
    if (!pub) fail(404, 'PUBLICATION_NOT_FOUND', '公开内容不存在')
    if (typeof text !== 'string' || !text.trim() || text.length > 2000) fail(400, 'EMPTY_COMMENT', '评论不能为空且最多 2000 字')
    const parent = replyTo == null ? null : this.db.comments.find(c => c.id === replyTo && c.publicationId === publicationId && c.status === 'visible')
    if (replyTo != null && !parent) fail(404, 'NO_PARENT', '原评论已不可见或不属于该作品')
    const comment = { id: id('cmt'), publicationId, userId, author: this.db.users.find(u => u.id === userId).name,
      content: text.trim(), replyTo, status: 'visible', createdAt: now() }
    this.db.comments.push(comment)
    if (parent) this.signal(parent.userId, userId, 'reply', publicationId, comment.id)
    if (parent?.userId !== pub.userId) this.signal(pub.userId, userId, 'comment', publicationId, comment.id)
    await this.save()
    return clone(comment)
  }
  async reportContent(userId, input) {
    const reason = safeText(input.reason, 1500); if (!reason) fail(400, 'EMPTY_REPORT', '请填写举报原因')
    const targetType = ['scene', 'replay', 'comment', 'account', 'duel'].includes(input.targetType) ? input.targetType : 'scene'
    const targetId = safeText(input.targetId, 100)
    if (!targetId) fail(400, 'INVALID_REPORT_TARGET', '举报对象不能为空')
    let exists = false
    if (['scene', 'replay'].includes(targetType)) exists = this.db.publications.some(p => p.id === targetId && p.kind === targetType && p.status === 'published')
    else if (targetType === 'duel') exists = this.db.duels.some(d => d.id === targetId && d.status !== 'removed')
    else if (targetType === 'comment') {
      const comment = this.db.comments.find(c => c.id === targetId && c.status === 'visible')
      exists = Boolean(comment && this.db.publications.some(p => p.id === comment.publicationId && p.status === 'published'))
    } else exists = this.db.users.some(u => u.id === targetId)
    if (!exists) fail(404, 'REPORT_TARGET_NOT_FOUND', '举报对象不存在或已不可见')
    const existing = this.db.reports.find(r => r.userId === userId && r.targetId === targetId && r.status === 'open')
    if (existing) return clone(existing)
    const report = { id: id('rpt'), userId, targetType, targetId, reason, status: 'open', createdAt: now() }
    this.db.reports.push(report); await this.save(); return clone(report)
  }
  closeReports(targetId, status) {
    const ids = new Set([targetId])
    for (const c of this.db.comments) if (c.publicationId === targetId) ids.add(c.id)
    this.db.likes = this.db.likes.filter(l => !ids.has(l.targetId))
    this.db.notifications = this.db.notifications.filter(n => !ids.has(n.publicationId) && !ids.has(n.commentId))
    for (const r of this.db.reports) {
      if (r.status === 'open' && ids.has(r.targetId)) Object.assign(r, { status, resolvedAt: now() })
    }
  }
  async deleteComment(userId, publicationId, commentId) {
    const comment = this.requireUser(userId, this.db.comments.find(c => c.publicationId === publicationId && c.id === commentId && c.status === 'visible'), '评论')
    comment.status = 'deleted'
    comment.content = ''
    this.closeReports(commentId, 'withdrawn')
    await this.save()
    return { ok: true }
  }
  reports(userId) {
    const owner = this.db.users.some(u => u.id === userId && u.role === 'owner')
    const duels = new Map(this.db.duels.filter(d => d.status !== 'removed').map(d => [d.id,d.topic]))
    const pubs = new Map(this.db.publications.map(p => [p.id, p]))
    const comments = new Map(this.db.comments.map(c => [c.id, c]))
    return this.db.reports.filter(r => owner || r.userId === userId).map(r => {
      if (r.targetType === 'duel') return { ...clone(r), duelId: duels.has(r.targetId) ? r.targetId : null, title: duels.get(r.targetId) || '擂台已下架' }
      const comment = comments.get(r.targetId)
      const pub = pubs.get(comment?.publicationId || r.targetId)
      const visible = pub?.status === 'published'
      return { ...clone(r), publicationId: visible ? pub.id : null, title: visible ? pub.title : r.targetType === 'account' ? '账号' : '内容已不可见',
        excerpt: visible && comment?.status === 'visible' ? comment.content : '' }
    }).reverse()
  }
  removeDuel(userId, duelId) {
    this.requireOwner(userId)
    const duel = this.db.duels.find(d => d.id === duelId && d.status !== 'removed')
    if (!duel) fail(404, 'MISSING_DUEL', '擂台不存在或已下架')
    Object.assign(duel, {status:'removed', deadline:null, removedAt:Date.now()})
    this.db.notifications = this.db.notifications.filter(n => n.duelId !== duelId)
    this.closeReports(duelId, 'removed')
  }
  async resolveReport(userId, reportId, decision) {
    this.requireOwner(userId)
    const report = this.db.reports.find(r => r.id === reportId && r.status === 'open')
    if (!report) fail(409, 'REPORT_CLOSED', '举报不存在或已处理')
    if (decision === 'remove' && report.targetType === 'duel') this.removeDuel(userId,report.targetId)
    else if (decision === 'remove' && report.targetType !== 'account') {
      const target = report.targetType === 'comment' ? this.db.comments.find(c => c.id === report.targetId)
        : this.db.publications.find(p => p.id === report.targetId)
      if (!target || !['visible', 'published'].includes(target.status)) fail(409, 'UNAVAILABLE', '内容已不可见')
      Object.assign(target, { status: 'removed', updatedAt: now() })
      this.closeReports(target.id, 'removed')
    } else if (decision === 'dismiss') Object.assign(report, { status: 'dismissed', resolvedAt: now() })
    else fail(400, 'BAD_DECISION', '无效处理方式')
    await this.save()
    return clone(report)
  }
  grants(userId) { return this.db.grants.filter(g => g.userId === userId).map(g => { const { tokenHash, ...safe } = g; return clone(safe) }) }
  async createGrant(userId, projectId, input) {
    const project = this.project(userId, projectId), name = safeText(input.name, 80)
    if (!name) fail(400, 'INVALID_GRANT', '授权名称不能为空')
    const scope = input.permissions || 'read'
    if (!['read', 'submit'].includes(scope)) fail(400, 'INVALID_GRANT_PERMISSION', '授权权限只支持 read 或 submit')
    const permissions = scope === 'read' ? ['read'] : ['read', 'submit']
    const token = `commons_${crypto.randomBytes(32).toString('base64url')}`
    const grant = { id: id('grt'), userId, projectId: project.id, name, tokenHash: hashToken(token), permissions, enabled: true, createdAt: now(), lastUsedAt: null, revokedAt: null }
    this.db.grants.push(grant); this.projectEvent(project, 'grant.created', 'owner', { grantId: grant.id, name, permissions }); await this.save()
    const { tokenHash, ...safe } = grant; return { ...clone(safe), token }
  }
  grantForToken(token) {
    const grant = this.db.grants.find(g => g.tokenHash === hashToken(token || '') && g.enabled)
    return grant || null
  }
  async touchGrant(grant) { grant.lastUsedAt = now(); await this.save() }
  async revokeGrant(userId, grantId) {
    const grant = this.requireUser(userId, this.db.grants.find(g => g.id === grantId), '外部授权')
    grant.enabled = false; grant.revokedAt = now(); this.projectEvent(this.project(userId, grant.projectId), 'grant.revoked', 'owner', { grantId }); await this.save()
  }
  async retractDecision(userId, projectId, decisionId, reason) {
    const project = this.project(userId, projectId), decision = project.decisions.find(d => d.id === decisionId)
    if (!decision) fail(404, 'DECISION_NOT_FOUND', '决策不存在')
    if (decision.status === 'retracted') return clone(project)
    decision.status = 'retracted'; decision.retractedAt = now(); decision.retractionReason = safeText(reason, 1000) || '负责人撤回'
    project.version += 1; decision.supersededByVersion = project.version
    const artifact = {
      id: `A-${String(project.artifacts.length + 1).padStart(2, '0')}`, name: `RETRACTION-${decision.id}.md`,
      content: `# 撤回 ${decision.id}\n\n原决策：${decision.summary}\n\n撤回原因：${decision.retractionReason}\n\n自项目 v${project.version} 起，该决策不再是已确认依据；历史产物保留供审计。`,
      version: project.version, source: 'owner', decisionId: decision.id, createdAt: now(),
    }
    project.artifacts.push(artifact)
    this.projectEvent(project, 'decision.retracted', 'owner', { decisionId, artifactId: artifact.id, version: project.version, reason: decision.retractionReason }); project.updatedAt = now(); await this.save(); return clone(project)
  }
  exportRun(userId, runId, format = 'json', publicOnly = true) {
    const run = publicRun(this.run(userId, runId), !publicOnly)
    if (format === 'json') return { content: JSON.stringify(run, null, 2), type: 'application/json', extension: 'json' }
    const speeches = run.events.filter(e => e.type === 'speech')
    const lines = [`# ${run.sceneName}`, '', `- 运行 ID：${run.id}`, `- 主题：${run.topic}`, `- 规则版本：${run.sceneVersion}`, `- 状态：${run.status}`, `- 调用：${run.usage.calls} / ${run.budget.maxCalls}`, '', '## 发言记录', '']
    for (const event of speeches) {
      const p = run.participants.find(p => p.seat === event.actor)
      lines.push(`### ${event.seq}. ${p?.name || event.actor} · ${event.payload.phaseName}`, '', event.payload.text, '', `事件：${event.id}`, '')
    }
    if (run.result) lines.push('## 评审 / 实验报告', '', '```json', JSON.stringify(run.result, null, 2), '```')
    return { content: lines.join('\n'), type: 'text/markdown', extension: 'md' }
  }
  exportProject(userId, projectId, format = 'json') {
    const project = clone(this.project(userId, projectId))
    if (format === 'json') return { content: JSON.stringify(project, null, 2), type: 'application/json', extension: 'json' }
    const lines = [`# ${project.name} · v${project.version}`, '', project.goal, '', '## 决策记录', ...project.decisions.map(d => `- **${d.id} / v${d.version} / ${d.status === 'retracted' ? `已于 v${d.supersededByVersion} 撤回` : '已确认'}** ${d.summary}：${d.status === 'retracted' ? d.retractionReason : d.reason}`), '', '## 任务', ...project.tasks.map(t => `- **${t.id} [${t.status}]** ${t.title}（验收：${t.acceptance}）`), '', '## 权威产物', ...project.artifacts.map(a => `- **${a.id} / v${a.version}** ${a.name}，来源：${a.source}`)]
    return { content: lines.join('\n'), type: 'text/markdown', extension: 'md' }
  }
}
