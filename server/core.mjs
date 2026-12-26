import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { allowPrivateProviders, inspectProviderUrl } from './security.mjs'
import path from 'node:path'
import crypto from 'node:crypto'
import { EXTRA_SCENES, prepareSpecial } from './scenes.mjs'
import { JUDGES, publicJudge } from './judges.mjs'
import { PROMPT_LIMIT, cleanPromptText, normalizePromptBook, promptBookView, promptLength, promptPlanById, promptSlotById, promptSlotForSeat, resolvePromptPlan, snapshotPromptBook } from './prompts.mjs'
import { COOP_BADGES, PASTE_THRESHOLD, coopBadge, coopDifficulty, makeInviteCode, normalizeInviteCode, seatLabel as coopSeatLabel, seatTeam, teamSeats } from './coop.mjs'
import { CRICKET_LIMIT, DAILY_RATING_GAIN_CAP, GENERIC_OPPONENT_RATING, PERSONALITIES, RANKS, SAME_OPPONENT_DAILY_RATED, WEIGHTS, eloDelta, isolateUserText, personalityById, publicCricket, rankFor } from './crickets.mjs'

// 六维能力评分表即裁判 rubric：加权总分定胜负，六维同时沉淀为蛐蛐能力画像。
export const ABILITY_DIMS = [
  { id: 'opening', name: '立论', weight: 20 },
  { id: 'attack', name: '攻击', weight: 20 },
  { id: 'defense', name: '防御', weight: 15 },
  { id: 'logic', name: '逻辑', weight: 20 },
  { id: 'evidence', name: '证据', weight: 15 },
  { id: 'adaptation', name: '应变', weight: 10 },
]
export const DEBATE_SEATS = ['pro1', 'pro2', 'pro3', 'pro4', 'con1', 'con2', 'con3', 'con4']
export const DEBATE_SCENE = {
  id: 'scene.debate.v01', version: '0.2.0', kind: 'debate', builtIn: true,
  name: '八人制 · 标准文字辩论', category: '训练 / 辩论', author: 'AI Commons',
  description: '正反各四辩：一辩立论、二辩驳论、三辩攻辩、四辩总结，含自由交锋与独立裁判。每个辩位使用专属提示词，裁判按六维能力评分表判定胜负。',
  roles: ['正方一辩', '反方一辩', '正方二辩', '反方二辩', '正方三辩', '反方三辩', '正方四辩', '反方四辩', '独立裁判'],
  phases: ['一辩立论', '二辩驳论', '三辩攻辩', '自由交锋', '四辩总结', '裁判复盘'],
  budget: { maxCalls: 20, maxMinutes: 40 },
  rubric: ABILITY_DIMS.map(d => ({ ...d })),
  schedule: [
    { phase: 'opening', phaseName: '一辩立论', seat: 'pro1' },
    { phase: 'opening', phaseName: '一辩立论', seat: 'con1' },
    { phase: 'rebuttal', phaseName: '二辩驳论', seat: 'con2' },
    { phase: 'rebuttal', phaseName: '二辩驳论', seat: 'pro2' },
    { phase: 'cross', phaseName: '三辩攻辩', seat: 'pro3' },
    { phase: 'cross', phaseName: '三辩攻辩', seat: 'con3' },
    ...['pro3', 'con3', 'pro2', 'con2', 'pro1', 'con1'].map(seat => ({ phase: 'free', phaseName: '自由交锋', seat })),
    { phase: 'closing', phaseName: '四辩总结', seat: 'con4' },
    { phase: 'closing', phaseName: '四辩总结', seat: 'pro4' },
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

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }
const scryptAsync = (password, salt) => new Promise((resolve, reject) =>
  crypto.scrypt(String(password), salt, 64, SCRYPT_PARAMS, (error, key) => error ? reject(error) : resolve(key)))
async function passwordRecord(password) {
  if (typeof password !== 'string' || password.length < 10 || password.length > 128)
    fail(400, 'INVALID_PASSWORD', '密码需要 10–128 个字符')
  const salt = crypto.randomBytes(16).toString('hex')
  const hash = (await scryptAsync(password, salt)).toString('hex')
  return { salt, hash }
}
async function passwordMatches(password, record) {
  if (typeof password !== 'string' || password.length > 128) return false
  const candidate = await scryptAsync(password, record.salt)
  const expected = Buffer.from(record.hash, 'hex')
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected)
}
const DUMMY_RECORD = { salt: '0'.repeat(32), hash: '0'.repeat(128) }
export function cleanUserName(name) {
  const clean = safeText(name, 40).normalize('NFKC')
  if (/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/.test(clean))
    fail(400, 'INVALID_NAME', '名称不能包含控制字符或零宽字符')
  return clean
}
export function normalizeRubric(rubric) {
  if (!Array.isArray(rubric) || !rubric.length || rubric.length > 12)
    fail(400, 'INVALID_RUBRIC', '评分表需要 1–12 个评分项')
  const seen = new Set()
  return rubric.map(item => {
    const idValue = typeof item?.id === 'string' ? safeText(item.id, 40) : '', name = typeof item?.name === 'string' ? safeText(item.name, 80) : '', weight = Number(item?.weight)
    if (!idValue || !name || !Number.isFinite(weight) || weight < 0 || weight > 100 || seen.has(idValue))
      fail(400, 'INVALID_RUBRIC', '评分项需要唯一 id、名称与 0–100 的权重')
    seen.add(idValue)
    return { id: idValue, name, weight }
  })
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
  return { schemaVersion: 1, users: [], sessions: [], connections: [], scenes: [], runs: [], projects: [], duels: [], crickets: [], promptBooks: [], achievements: [], hostedSettings: [], follows: [], likes: [], notifications: [], publications: [], favorites: [], comments: [], reports: [], grants: [] }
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

const REPLAY_PAYLOAD_FIELDS = {
  'run.created': ['kind', 'sceneVersion', 'budget', 'seed'],
  'run.started': ['sceneVersion'], 'run.waiting': ['phase', 'phaseName', 'reason'],
  'run.paused': ['code', 'message', 'reason'], 'run.resumed': ['turnIndex'],
  'run.cancelled': ['reason'], 'run.completed': ['reason', 'winner', 'scores'],
  'call.started': ['phase', 'phaseName', 'model', 'call'],
  speech: ['phase', 'phaseName', 'text', 'team', 'source', 'sourceLabel', 'originalText', 'outline', 'expanded', 'pasteChars', 'suspectedPaste', 'model'],
  evaluation: ['schema', 'winner', 'uncertainty', 'scores', 'dimensions', 'keyClashes', 'unanswered', 'evidence', 'nextSteps'],
}
function pickFields(source, fields) {
  const out = {}
  if (source && typeof source === 'object') for (const f of fields) if (f in source) out[f] = source[f]
  return out
}
function publicResult(result) {
  if (!result || typeof result !== 'object') return result ?? null
  if (result.schema === 'ai-commons.debate-review/v1') {
    const picked = pickFields(result, REPLAY_PAYLOAD_FIELDS.evaluation)
    // 六维具体权重不公开：维度只留分数与依据，权重仅服务端内部算分。
    if (Array.isArray(picked.dimensions))
      picked.dimensions = picked.dimensions.map(({ weight, ...dim }) => dim)
    return picked
  }
  const { inputs, teamNotes, apiKey, connectionId, ...rest } = result
  return rest
}
function publicReplay(run) {
  const { id, kind, topic, sceneName, sceneVersion, usage, result, participants, events, promptPlan, matchMode } = run
  // 合作局公开回放只留难度/降级/徽章摘要：邀请码与队内频道绝不进入回放。
  const coop = run.coop ? { humanTeam: run.coop.humanTeam, robotTeam: run.coop.robotTeam, difficulty: run.coop.difficulty,
    difficultyLabel: run.coop.difficultyLabel, degraded: Boolean(run.coop.degraded), degradedNote: run.coop.degradedNote || null } : undefined
  const seats = list => (Array.isArray(list) ? list : []).map(({ seat, kind, model, name, team, cricket, promptSlot, promptSource, judge }) => ({ seat, kind, model, name, team, promptSlot, promptSource, judge: publicJudge(judge), cricket: cricket ? pickFields(cricket, ['id', 'name', 'personality', 'personalityLabel', 'motto', 'color', 'initial', 'rating', 'rank']) : undefined }))
  return clone({ id, kind, topic, sceneName, sceneVersion, promptPlan: promptPlan || null, matchMode: matchMode || 'custom', coop, achievements: run.achievements || [], achievementNote: run.achievementNote || null,
    usage: pickFields(usage, ['calls', 'inputTokens', 'outputTokens']),
    result: publicResult(result), participants: seats(participants),
    events: events.filter(e => e.visibility === 'public').map(e => {
      const base = pickFields(e, ['id', 'seq', 'type', 'actor', 'visibility', 'createdAt', 'stateVersion'])
      if (e.type === 'call.failed' || e.type === 'run.failed')
        return { ...base, payload: { code: safeText(e.payload?.code, 60) } }
      const fields = REPLAY_PAYLOAD_FIELDS[e.type]
      const payload = fields ? pickFields(e.payload, fields) : {}
      if (e.type === 'run.created') { payload.participants = seats(e.payload?.participants); if (e.payload?.judge) payload.judge = publicJudge(e.payload.judge); if (e.payload?.promptPlan) payload.promptPlan = e.payload.promptPlan; if (e.payload?.matchMode) payload.matchMode = e.payload.matchMode }
      if (e.type === 'evaluation') Object.assign(payload, publicResult(e.payload))
      return { ...base, payload }
    }) })
}

function publicRun(run, includePrivate = true, viewerId = null) {
  if (!includePrivate) return { ...publicReplay(run), status: run.status, budget: clone(run.budget) }
  const result = clone(run)
  delete result.processedKeys
  delete result.promptBook // 提示词快照原文仅供服务端注入，任何 API 响应都不回传
  delete result.robotPromptBook // 机器人逻辑闭环套快照同理不回传
  // 队内频道仅队友（合作房成员）可见：非成员视角一律剥离，裁判/机器人上下文从不读取它。
  if (result.coop && !(viewerId && result.coop.members?.some(m => m.userId === viewerId))) delete result.coop.chat
  // 合作房队伍策略：普通成员只看己方策略，机器人队策略仅房主/创建者可见。
  if (result.coop && result.teamNotes && viewerId && viewerId !== result.coop.hostId && viewerId !== result.userId)
    result.teamNotes = { [result.coop.humanTeam]: result.teamNotes[result.coop.humanTeam] || '' }
  // 裁判六维权重不公开：API 响应只留裁判名字与风格定性描述，权重仅服务端内部算分。
  if (result.judge) result.judge = publicJudge(result.judge)
  for (const participant of result.participants || [])
    if (participant.judge) participant.judge = publicJudge(participant.judge)
  if (result.kind === 'debate' && Array.isArray(result.sceneSnapshot?.rubric))
    result.sceneSnapshot.rubric = result.sceneSnapshot.rubric.map(({ weight, ...dim }) => dim)
  if (result.result) result.result = publicResult(result.result)
  for (const event of result.events || []) {
    if (event.payload?.judge) event.payload.judge = publicJudge(event.payload.judge)
    if (event.type === 'evaluation') event.payload = publicResult(event.payload)
    if (Array.isArray(event.payload?.participants))
      for (const participant of event.payload.participants)
        if (participant.judge) participant.judge = publicJudge(participant.judge)
  }
  return result
}

// 从裁判结果提取某队六维分数；旧对局无六维维度时返回 null（不回填、不推测）。
export function abilityScoresFor(result, team) {
  const dims = result?.dimensions
  if (!Array.isArray(dims)) return null
  const values = {}
  for (const dim of ABILITY_DIMS) {
    const found = dims.find(d => d.id === dim.id)
    const score = Number(found?.[team])
    if (!found || !Number.isFinite(score)) return null
    values[dim.id] = Math.min(100, Math.max(0, score))
  }
  return values
}

export class Core {
  constructor(dataDir) {
    this.dataDir = dataDir
    this.file = path.join(dataDir, 'commons-db.json')
    this.db = initialDb()
    this.writePromise = null; this.pendingSnapshot = null; this.grantTouchAt = new Map()
  }
  async init() {
    await mkdir(this.dataDir, { recursive: true, mode: 0o700 })
    await chmod(this.dataDir, 0o700).catch(() => {})
    const keyFile = path.join(this.dataDir, '.commons-key')
    let encryptionKey
    try {
      encryptionKey = Buffer.from((await readFile(keyFile, 'utf8')).trim(), 'base64')
      await chmod(keyFile, 0o600).catch(() => {})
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
    if (!Array.isArray(this.db.crickets)) this.db.crickets = []
    if (!Array.isArray(this.db.promptBooks)) this.db.promptBooks = []
    if (!Array.isArray(this.db.achievements)) this.db.achievements = []
    if (!Array.isArray(this.db.hostedSettings)) this.db.hostedSettings = []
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
    // Coalesce: while a write is in flight only the newest snapshot is kept,
    // so write bursts cannot queue unbounded full-DB copies in memory.
    this.pendingSnapshot = JSON.stringify(this.db, null, 2)
    if (!this.writePromise) {
      this.writePromise = (async () => {
        try {
          while (this.pendingSnapshot != null) {
            const snapshot = this.pendingSnapshot
            this.pendingSnapshot = null
            const temp = `${this.file}.${process.pid}.tmp`
            await writeFile(temp, snapshot, { mode: 0o600 })
            await rename(temp, this.file)
          }
        } finally { this.writePromise = null }
      })()
    }
    return this.writePromise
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
    const cleanName = cleanUserName(name)
    if (this.userByName(cleanName)) fail(409, 'NAME_TAKEN', '名称已占用')
    if (cleanName.length < 2) fail(400, 'INVALID_NAME', '名称至少需要 2 个字符')
    const user = { id: id('usr'), name: cleanName, role, createdAt: now(), ...(await passwordRecord(password)) }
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
    const user = this.userByName(safeText(name, 40).normalize('NFKC'))
    const ok = await passwordMatches(password, user || DUMMY_RECORD)
    if (!user || !ok) fail(401, 'INVALID_LOGIN', '名称或密码不正确')
    const token = this.createSession(user.id)
    await this.save()
    return { token, user: this.safeUser(user) }
  }
  createSession(userId) {
    const token = crypto.randomBytes(32).toString('base64url')
    this.db.sessions = this.db.sessions.filter(s => s.userId !== userId || new Date(s.expiresAt) > new Date())
    const mine = this.db.sessions.filter(s => s.userId === userId)
    if (mine.length >= 10) {
      const evict = new Set(mine.slice(0, mine.length - 9).map(s => s.tokenHash))
      this.db.sessions = this.db.sessions.filter(s => !evict.has(s.tokenHash))
    }
    this.db.sessions.push({ tokenHash: hashToken(token), userId, createdAt: now(), expiresAt: new Date(Date.now() + 30 * 86400000).toISOString() })
    return token
  }
  async logout(token) {
    const before = this.db.sessions.length
    this.db.sessions = this.db.sessions.filter(s => s.tokenHash !== hashToken(token || ''))
    if (this.db.sessions.length !== before) await this.save()
  }
  async logoutAll(userId) {
    this.db.sessions = this.db.sessions.filter(s => s.userId !== userId)
    await this.save()
    return { ok: true }
  }
  async changePassword(userId, currentPassword, newPassword) {
    const user = this.db.users.find(u => u.id === userId)
    if (!user || !(await passwordMatches(currentPassword, user)))
      fail(401, 'INVALID_LOGIN', '当前密码不正确')
    Object.assign(user, await passwordRecord(newPassword))
    this.db.sessions = this.db.sessions.filter(s => s.userId !== userId)
    const token = this.createSession(userId)
    await this.save()
    return { token, user: this.safeUser(user) }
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
    let inspected
    try { inspected = inspectProviderUrl(baseUrl) } catch (error) { fail(400, error.code || 'INVALID_URL', error.message) }
    const isOwner = this.db.users.some(u => u.id === userId && u.role === 'owner')
    if (inspected.url.protocol === 'http:' && !inspected.privateHost)
      fail(400, 'UNSAFE_URL', '远程接口必须使用 HTTPS；HTTP 仅允许本机或私网地址')
    if (inspected.privateHost && !isOwner && !allowPrivateProviders())
      fail(403, 'PRIVATE_PROVIDER_FORBIDDEN', '本机/私网模型接口仅负责人可配置（或由管理员开启 AI_COMMONS_ALLOW_PRIVATE_PROVIDERS）')
    const connection = {
      id: id('cn'), userId, name, provider, model, baseUrl: inspected.url.href.replace(/\/$/, ''), allowPrivate: inspected.privateHost && (isOwner || allowPrivateProviders()), apiKeyEncrypted: encryptApiKey(this.encryptionKey, safeText(input.apiKey, 500)), enabled: true,
      builtIn: false, capabilities: ['text', 'structured-output'], status: 'untested', createdAt: now(), lastTestAt: null,
    }
    this.db.connections.push(connection)
    await this.save()
    return publicConnection(connection)
  }
  async markConnectionTest(userId, connectionId, success, message) {
    const c = this.connection(userId, connectionId)
    c.status = success ? 'ready' : 'error'; c.lastTestAt = now(); c.lastError = success ? '' : safeText(message, 200)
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
    scene.rubric = normalizeRubric(scene.rubric)
    const total = scene.rubric.reduce((sum, item) => sum + item.weight, 0)
    if (Math.abs(total - 100) > 0.001) fail(400, 'INVALID_RUBRIC', '评分项权重必须合计 100')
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

  // ---- 辩位专属提示词（每用户五套，仅本人可见） ----
  storedPromptBook(userId) {
    const book = this.db.promptBooks.find(b => b.userId === userId)
    return normalizePromptBook(book ? { slots: book.slots, plans: book.plans } : {})
  }
  promptBook(userId) { return promptBookView(this.storedPromptBook(userId)) }
  // plan: general 通用套 / logic 方案A逻辑闭环套 / showcase 方案B能力展示套。
  // 裁判提示词三套共用单套，始终存通用套；仅 custom 自建房生效，PVP 计分局不注入。
  promptPlanTarget(book, planId, slotId) {
    const plan = promptPlanById(planId || 'general')
    if (!plan) fail(400, 'INVALID_PROMPT_PLAN', '提示词方案不存在')
    if (slotId === 'judge' || plan.id === 'general') return { plan, container: book.slots }
    book.plans[plan.id] = book.plans[plan.id] || {}
    return { plan, container: book.plans[plan.id] }
  }
  async updatePrompt(userId, slotId, text, planId = 'general') {
    const slot = promptSlotById(slotId)
    if (!slot) fail(404, 'PROMPT_SLOT_NOT_FOUND', '提示词槽位不存在')
    const clean = cleanPromptText(text)
    if (!clean) fail(400, 'EMPTY_PROMPT', '提示词不能为空；想用回默认请点「恢复默认」')
    if (promptLength(clean) > PROMPT_LIMIT)
      fail(400, 'PROMPT_TOO_LONG', `「${slot.label}」提示词最多 ${PROMPT_LIMIT} 字，当前 ${promptLength(clean)} 字，请精简后再保存`)
    let book = this.db.promptBooks.find(b => b.userId === userId)
    if (!book) { book = { userId, slots: {}, plans: {}, updatedAt: now() }; this.db.promptBooks.push(book) }
    book.slots = book.slots || {}; book.plans = book.plans || {}
    const { plan, container } = this.promptPlanTarget(book, planId, slotId)
    const defaultText = slotId === 'judge' ? slot.defaultText : (plan.defaults?.[slotId] ?? slot.defaultText)
    if (clean === defaultText) delete container[slotId]
    else container[slotId] = clean
    book.updatedAt = now()
    await this.save()
    return this.promptBook(userId)
  }
  async resetPrompt(userId, slotId, planId = 'general') {
    if (!promptSlotById(slotId)) fail(404, 'PROMPT_SLOT_NOT_FOUND', '提示词槽位不存在')
    const book = this.db.promptBooks.find(b => b.userId === userId)
    if (book) {
      book.slots = book.slots || {}; book.plans = book.plans || {}
      const { container } = this.promptPlanTarget(book, planId, slotId)
      delete container[slotId]; book.updatedAt = now(); await this.save()
    } else if (!promptPlanById(planId || 'general')) fail(400, 'INVALID_PROMPT_PLAN', '提示词方案不存在')
    return this.promptBook(userId)
  }

  // ---- AI 蛐蛐养成 ----
  cricketSnapshot(cricket) {
    const view = publicCricket(cricket, { ownerName: this.db.users.find(u => u.id === cricket.userId)?.name || '' })
    return { id: view.id, name: view.name, personality: view.personality, personalityLabel: view.personalityLabel,
      motto: view.motto, bio: view.bio, color: view.color, initial: view.initial,
      rating: view.rating, rank: view.rank, stats: view.stats, ownerName: view.ownerName }
  }
  ownCricket(userId, cricketId) {
    return this.requireUser(userId, this.db.crickets.find(c => c.id === cricketId), '蛐蛐')
  }
  validateCricketInput(userId, input, existing = null) {
    const name = cleanUserName(input.name ?? existing?.name ?? '')
    if (name.length < 2 || name.length > 12) fail(400, 'INVALID_CRICKET_NAME', '蛐蛐名字需要 2–12 个字符')
    const dup = this.db.crickets.some(c => c.userId === userId && c.id !== existing?.id && !c.retired &&
      c.name.toLowerCase() === name.toLowerCase())
    if (dup) fail(409, 'CRICKET_NAME_TAKEN', '你已经有一只同名的蛐蛐了')
    const personality = input.personality ?? existing?.personality
    if (!personalityById(personality)) fail(400, 'INVALID_PERSONALITY', '请选择一种人格')
    const motto = cleanUserName(input.motto ?? existing?.motto ?? '')
    if (motto.length > 30) fail(400, 'INVALID_MOTTO', '口头禅最多 30 个字符')
    const bio = cleanUserName(input.bio ?? existing?.bio ?? '')
    if (bio.length > 120) fail(400, 'INVALID_BIO', '简介最多 120 个字符')
    const connectionId = input.connectionId ?? existing?.connectionId ?? 'mock'
    this.connection(userId, connectionId)
    return { name, personality, motto, bio, connectionId }
  }
  cricketsView(userId) {
    const names = new Map(this.db.users.map(u => [u.id, u.name]))
    const mine = this.db.crickets.filter(c => c.userId === userId)
      .map(c => publicCricket(c, { ownerName: names.get(c.userId), detail: true }))
      .sort((a, b) => Number(a.retired) - Number(b.retired) || b.rating - a.rating)
    const ranking = this.db.crickets.filter(c => !c.retired)
      .map(c => publicCricket(c, { ownerName: names.get(c.userId) }))
      .sort((a, b) => b.rating - a.rating || b.stats.wins - a.stats.wins || a.createdAt.localeCompare(b.createdAt))
      .slice(0, 10)
    return { crickets: mine, ranking,
      personalities: PERSONALITIES.map(({ id, label, tagline, color }) => ({ id, label, tagline, color })),
      ranks: RANKS, limit: CRICKET_LIMIT }
  }
  cricketView(userId, cricketId) {
    const cricket = this.db.crickets.find(c => c.id === cricketId)
    if (!cricket) fail(404, 'NOT_FOUND', '蛐蛐不存在')
    const ownerName = this.db.users.find(u => u.id === cricket.userId)?.name || ''
    return { ...publicCricket(cricket, { ownerName, detail: true }), mine: cricket.userId === userId }
  }
  async createCricket(userId, input = {}) {
    const active = this.db.crickets.filter(c => c.userId === userId && !c.retired)
    if (active.length >= CRICKET_LIMIT) fail(409, 'CRICKET_LIMIT', `最多同时养 ${CRICKET_LIMIT} 只蛐蛐，先退役一只再领养`)
    const fields = this.validateCricketInput(userId, input)
    const cricket = { id: id('crk'), userId, ...fields, status: 'idle', retired: false,
      rating: 1000, stats: { wins: 0, draws: 0, losses: 0, streak: 0, bestStreak: 0 },
      history: [], createdAt: now(), updatedAt: now(), lastMatchAt: null }
    this.db.crickets.push(cricket)
    await this.save()
    return publicCricket(cricket, { detail: true })
  }
  async updateCricket(userId, cricketId, input = {}) {
    const cricket = this.ownCricket(userId, cricketId)
    if (cricket.status === 'fighting') fail(409, 'CRICKET_FIGHTING', '蛐蛐正在出战，完赛后再改')
    Object.assign(cricket, this.validateCricketInput(userId, input, cricket), { updatedAt: now() })
    await this.save()
    return publicCricket(cricket, { detail: true })
  }
  async deleteCricket(userId, cricketId) {
    const cricket = this.ownCricket(userId, cricketId)
    if (cricket.status === 'fighting') fail(409, 'CRICKET_FIGHTING', '蛐蛐正在出战，不能退役')
    const games = cricket.stats.wins + cricket.stats.draws + cricket.stats.losses
    if (games > 0) {
      cricket.retired = true; cricket.status = 'idle'; cricket.updatedAt = now()
      await this.save()
      return { ok: true, retired: true }
    }
    this.db.crickets = this.db.crickets.filter(c => c.id !== cricketId)
    await this.save()
    return { ok: true, retired: false }
  }
  async restoreCricket(userId, cricketId) {
    const cricket = this.ownCricket(userId, cricketId)
    if (!cricket.retired) return publicCricket(cricket, { detail: true })
    const active = this.db.crickets.filter(c => c.userId === userId && !c.retired)
    if (active.length >= CRICKET_LIMIT) fail(409, 'CRICKET_LIMIT', `在役蛐蛐已达 ${CRICKET_LIMIT} 只上限`)
    if (active.some(c => c.name.toLowerCase() === cricket.name.toLowerCase()))
      fail(409, 'CRICKET_NAME_TAKEN', '已有一只在役同名蛐蛐，先改名再恢复')
    cricket.retired = false; cricket.updatedAt = now()
    await this.save()
    return publicCricket(cricket, { detail: true })
  }
  dispatchCricket(userId, cricketId) {
    const cricket = this.ownCricket(userId, cricketId)
    if (cricket.retired) fail(409, 'CRICKET_RETIRED', '退役蛐蛐不能出战，先恢复它')
    if (cricket.status === 'fighting') fail(409, 'CRICKET_FIGHTING', '这只蛐蛐正在另一场对局中')
    return cricket
  }
  releaseCrickets(run, status = 'resting') {
    for (const entry of run.crickets || []) {
      const cricket = this.db.crickets.find(c => c.id === entry.cricketId)
      if (cricket && cricket.status === 'fighting') { cricket.status = status; cricket.updatedAt = now() }
    }
  }
  // 对局结束结算：幂等（run.cricketSettledAt + history.runId 双保险），服务端原子更新后由调用方 save。
  settleCrickets(run) {
    if (!run.crickets?.length || run.cricketSettledAt || !run.result?.winner) return []
    const winner = run.result.winner
    const weight = run.cricketWeight ?? WEIGHTS.mock
    const today = now().slice(0, 10)
    const settled = []
    const ratingBefore = new Map(this.db.crickets.map(c => [c.id, c.rating]))
    for (const entry of run.crickets) {
      const cricket = this.db.crickets.find(c => c.id === entry.cricketId)
      if (!cricket || cricket.history.some(h => h.runId === run.id)) continue
      const opponentEntries = run.crickets.filter(e => e.team !== entry.team)
      const opponentCrickets = opponentEntries.map(e => this.db.crickets.find(c => c.id === e.cricketId)).filter(Boolean)
      const opponentKey = opponentCrickets.length
        ? opponentCrickets.map(c => c.id).sort().join('+')
        : `generic-${weight >= WEIGHTS.model ? 'model' : 'mock'}`
      const opponentRating = opponentCrickets.length
        ? opponentCrickets.reduce((s, c) => s + (ratingBefore.get(c.id) ?? c.rating), 0) / opponentCrickets.length
        : GENERIC_OPPONENT_RATING
      const result = winner === 'uncertain' ? 'draw' : winner === entry.team ? 'win' : 'loss'
      const score = result === 'win' ? 1 : result === 'draw' ? 0.5 : 0
      const ratedTodayVsOpponent = cricket.history.filter(h => h.opponentKey === opponentKey && h.at.startsWith(today) && !h.capped).length
      const gainedToday = cricket.history.filter(h => h.at.startsWith(today)).reduce((s, h) => s + Math.max(0, h.delta), 0)
      let delta = eloDelta(ratingBefore.get(cricket.id) ?? cricket.rating, opponentRating, score, weight)
      let capped = false
      if (ratedTodayVsOpponent >= SAME_OPPONENT_DAILY_RATED) { delta = 0; capped = true }
      else if (delta > 0 && gainedToday >= DAILY_RATING_GAIN_CAP) { delta = 0; capped = true }
      else if (delta > 0) delta = Math.min(delta, DAILY_RATING_GAIN_CAP - gainedToday)
      cricket.rating = Math.max(0, cricket.rating + delta)
      if (result === 'win') { cricket.stats.wins++; cricket.stats.streak = Math.max(0, cricket.stats.streak) + 1 }
      else if (result === 'loss') { cricket.stats.losses++; cricket.stats.streak = Math.min(0, cricket.stats.streak) - 1 }
      else { cricket.stats.draws++; cricket.stats.streak = 0 }
      cricket.stats.bestStreak = Math.max(cricket.stats.bestStreak, cricket.stats.streak)
      // 六维能力画像：队伍级裁判分数归因到出战蛐蛐，EMA 累计（首场直接取值，之后 0.65/0.35）。
      const abilityScores = abilityScoresFor(run.result, entry.team)
      if (abilityScores) {
        const prev = cricket.ability?.values
        const values = {}
        for (const dim of ABILITY_DIMS)
          values[dim.id] = prev && Number.isFinite(prev[dim.id])
            ? Math.round((prev[dim.id] * 0.65 + abilityScores[dim.id] * 0.35) * 10) / 10
            : abilityScores[dim.id]
        cricket.ability = { values, games: (cricket.ability?.games || 0) + 1, updatedAt: now() }
      }
      cricket.status = 'resting'; cricket.lastMatchAt = now(); cricket.updatedAt = now()
      const record = { runId: run.id, topic: run.topic, team: entry.team, result, delta,
        ratingAfter: cricket.rating, rankAfter: rankFor(cricket.rating).label,
        opponentName: opponentCrickets.length ? opponentCrickets.map(c => c.name).join('、') : '无名 AI 对手', opponentKey, seat: entry.seat || null,
        weight, capped, scores: run.result.scores || null, at: now() }
      cricket.history.push(record)
      cricket.history = cricket.history.slice(-200)
      settled.push({ cricketId: cricket.id, name: cricket.name, ...record })
    }
    run.cricketSettledAt = now()
    run.cricketSettlement = settled
    return settled
  }
  // ---- 异步托管蛐蛐费用（异步 PVP 预留：校验函数先行，挑战玩法未实现） ----
  // 主规则：挑战方买单——整场 token 算挑战方连接，托管方不花钱。
  // 托管方只校验开启状态与可选每日场次上限（防被频繁抽中打扰）；默认关闭须显式开启。
  storedHostedSettings(userId) {
    let settings = this.db.hostedSettings.find(s => s.userId === userId)
    if (!settings) {
      settings = { userId, enabled: false, dailyMatchLimit: 3, dailyCallLimit: 0,
        dailyChallengerCallLimit: 200, usedDate: now().slice(0, 10),
        usedMatches: 0, usedCalls: 0, usedChallengerCalls: 0, pausedReason: null, updatedAt: now() }
      this.db.hostedSettings.push(settings)
    }
    const today = now().slice(0, 10)
    if (settings.usedDate !== today) {
      settings.usedDate = today; settings.usedMatches = 0; settings.usedCalls = 0; settings.usedChallengerCalls = 0
      if (settings.pausedReason?.startsWith('daily-')) settings.pausedReason = null
    }
    if (settings.dailyChallengerCallLimit == null) settings.dailyChallengerCallLimit = 200
    if (settings.usedChallengerCalls == null) settings.usedChallengerCalls = 0
    return settings
  }
  hostedSettingsView(userId) {
    const s = this.storedHostedSettings(userId)
    return { enabled: s.enabled, dailyMatchLimit: s.dailyMatchLimit, dailyCallLimit: s.dailyCallLimit,
      dailyChallengerCallLimit: s.dailyChallengerCallLimit,
      usedToday: { matches: s.usedMatches, calls: s.usedCalls, challengerCalls: s.usedChallengerCalls, date: s.usedDate },
      remainingToday: { matches: s.dailyMatchLimit > 0 ? Math.max(0, s.dailyMatchLimit - s.usedMatches) : null,
        challengerCalls: s.dailyChallengerCallLimit > 0 ? Math.max(0, s.dailyChallengerCallLimit - s.usedChallengerCalls) : null },
      pausedReason: s.pausedReason, paused: Boolean(s.pausedReason) }
  }
  // 挑战方发起时明示对方托管状态（开启/暂停/今日剩余场次），不暴露连接与密钥。
  hostedStatusFor(ownerId) {
    const view = this.hostedSettingsView(ownerId)
    return { enabled: view.enabled, paused: view.paused, pausedReason: view.pausedReason,
      remainingMatches: view.remainingToday.matches }
  }
  async updateHostedSettings(userId, input = {}) {
    const s = this.storedHostedSettings(userId)
    if (typeof input.enabled === 'boolean') { s.enabled = input.enabled; if (input.enabled) s.pausedReason = null }
    if (input.dailyMatchLimit != null) s.dailyMatchLimit = Math.min(50, Math.max(0, Math.round(Number(input.dailyMatchLimit) || 0)))
    if (input.dailyCallLimit != null) s.dailyCallLimit = Math.min(5000, Math.max(0, Math.round(Number(input.dailyCallLimit) || 0)))
    if (input.dailyChallengerCallLimit != null) s.dailyChallengerCallLimit = Math.min(5000, Math.max(0, Math.round(Number(input.dailyChallengerCallLimit) || 0)))
    s.updatedAt = now()
    await this.save()
    return this.hostedSettingsView(userId)
  }
  // 托管挑战校验：托管方只查开启+可选场次上限；费用查挑战方连接与挑战方预算。
  checkHostedMatch(ownerId, options = {}) {
    const estimatedCalls = typeof options === 'number' ? options : (options.estimatedCalls ?? 15)
    const challengerId = typeof options === 'object' ? options.challengerId : null
    const s = this.storedHostedSettings(ownerId)
    if (!s.enabled) return { allowed: false, degraded: false, reason: 'hosted-disabled', message: '对方未开启托管出战' }
    if (s.pausedReason) return { allowed: false, degraded: false, reason: s.pausedReason, message: '对方托管已暂停' }
    if (s.dailyMatchLimit > 0 && s.usedMatches >= s.dailyMatchLimit)
      return { allowed: false, degraded: false, reason: 'daily-match-limit', message: `对方今日托管已达 ${s.dailyMatchLimit} 场上限` }
    if (!challengerId) return { allowed: false, degraded: false, reason: 'challenger-required', message: '托管挑战须由挑战方买单，请提供挑战方' }
    const challengerConnections = this.db.connections.filter(c => c.userId === challengerId && c.enabled && c.provider !== 'mock')
    if (!challengerConnections.length)
      return { allowed: false, degraded: false, reason: 'challenger-no-connection', message: '挑战方买单：你还没有真实模型连接，无法发起托管挑战' }
    const challenger = this.storedHostedSettings(challengerId)
    if (challenger.dailyChallengerCallLimit > 0 && challenger.usedChallengerCalls + estimatedCalls > challenger.dailyChallengerCallLimit)
      return { allowed: false, degraded: false, reason: 'challenger-budget', message: '挑战方今日调用预算不足，无法发起托管挑战' }
    return { allowed: true, degraded: false, reason: null, message: null,
      payerId: challengerId, connectionId: challengerConnections[0].id, estimatedCalls }
  }
  // 实际出战扣量：挑战方扣调用预算，托管方只记场次、不扣费；达可选场次上限自动暂停通知。
  async recordHostedMatch(ownerId, options = {}) {
    const decision = this.checkHostedMatch(ownerId, options)
    if (!decision.allowed) return decision
    const s = this.storedHostedSettings(ownerId)
    const challenger = this.storedHostedSettings(decision.payerId)
    s.usedMatches += 1 // 托管方不扣调用量
    challenger.usedChallengerCalls += decision.estimatedCalls
    if (s.dailyMatchLimit > 0 && s.usedMatches >= s.dailyMatchLimit) {
      s.pausedReason = 'daily-match-limit'
      this.db.notifications.push({ id: id('msg'), userId: ownerId, actorId: null, type: 'hosted-paused',
        publicationId: null, commentId: null, createdAt: now(), readAt: null })
    }
    s.updatedAt = now(); challenger.updatedAt = now()
    await this.save()
    return { ...decision, usedToday: { matches: s.usedMatches, calls: s.usedCalls },
      challengerUsedCalls: challenger.usedChallengerCalls, pausedReason: s.pausedReason }
  }
  runs(userId) { return this.db.runs.filter(r => r.userId === userId || r.coop?.members?.some(m => m.userId === userId))
    .map(r => { const view = publicRun(r, true, userId); if (view.coop) delete view.coop.chat; return view })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt)) }
  // 合作房成员可查看对局与提交自己席位发言；其余对局仍仅创建者可见。
  run(userId, runId) {
    const run = this.db.runs.find(r => r.id === runId)
    if (!run || (run.userId !== userId && !run.coop?.members?.some(m => m.userId === userId)))
      fail(404, 'NOT_FOUND', '对局不存在或无权访问')
    return run
  }
  runView(userId, runId) { return publicRun(this.run(userId, runId), true, userId) }
  // 房主/创建者专属操作（暂停、终止、发布、导出、策略等）不因成员身份放行。
  requireRunHost(userId, run) {
    const hostId = run.coop ? run.coop.hostId : run.userId
    if (userId !== hostId && userId !== run.userId) fail(403, 'HOST_ONLY', '只有房主可以执行此操作')
    return run
  }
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
    if (input.mode === 'coop') return this.createCoopRun(userId, input, scene)
    const topic = safeText(input.topic, 500)
    if (topic.length < 4) fail(400, 'INVALID_TOPIC', '辩题至少需要 4 个字符')
    const maxCalls = Math.min(scene.budget.maxCalls, Math.max(15, Number(input.maxCalls) || scene.budget.maxCalls))
    const maxMinutes = Math.min(scene.budget.maxMinutes, Math.max(1, Number(input.maxMinutes) || scene.budget.maxMinutes))
    const selected = input.connections || {}
    const humanSeat = input.mode === 'human' ? DEBATE_SEATS.includes(input.humanSeat) ? input.humanSeat : 'pro1' : null
    // 蛐蛐指派：cricketAssignments {seat: cricketId} 为新接口；cricketId/opponentCricketId 兼容旧入口（一辩）。
    const assignments = { ...(input.cricketAssignments && typeof input.cricketAssignments === 'object' ? input.cricketAssignments : {}) }
    if (input.cricketId && !assignments.pro1) assignments.pro1 = input.cricketId
    if (input.opponentCricketId && !assignments.con1) assignments.con1 = input.opponentCricketId
    const cricketBySeat = {}
    const seenCrickets = new Set()
    for (const [seat, cricketId] of Object.entries(assignments)) {
      if (!cricketId) continue
      if (!DEBATE_SEATS.includes(seat)) fail(400, 'INVALID_SEAT', `辩位 ${seat} 不存在`)
      if (seat === humanSeat) fail(400, 'SEAT_TAKEN_BY_HUMAN', '真人占席的辩位不能再派蛐蛐')
      if (seenCrickets.has(cricketId)) fail(400, 'SAME_CRICKET', '同一只蛐蛐不能重复占席，也不能同时站两边')
      seenCrickets.add(cricketId)
      cricketBySeat[seat] = this.dispatchCricket(userId, cricketId)
    }
    // 对局模式：custom 自建训练局（默认）/ pvp 计分局（为跨用户挑战预留）。
    // 裁判提示词仅 custom 房主可设定并生效；PVP 完全不涉及用户裁判提示词，只用系统裁判池。
    const matchMode = input.matchMode || 'custom'
    if (!['custom', 'pvp'].includes(matchMode)) fail(400, 'INVALID_MATCH_MODE', '对局模式不存在')
    // 风格化裁判：服务端随机抽一位执裁，抽定写入对局记录、不可重抽（防刷裁判）。
    const judge = JUDGES[crypto.randomInt(JUDGES.length)]
    // 提示词方案：默认 auto 按裁判类型自动套用（逻辑派→方案A逻辑闭环套，其余→方案B能力展示套），
    // 创建时可手动覆盖为 general/logic/showcase。快照后续编辑不影响本场；原文仅服务端内部保存。
    const planChoice = input.promptPlan || 'auto'
    const resolvedPlanId = resolvePromptPlan(planChoice, judge.id)
    if (!resolvedPlanId) fail(400, 'INVALID_PROMPT_PLAN', '提示词方案不存在')
    const resolvedPlan = promptPlanById(resolvedPlanId)
    const promptPlan = { id: resolvedPlan.id, label: resolvedPlan.label, mode: planChoice === 'auto' ? 'auto' : 'manual', judgeId: judge.id }
    const promptBook = snapshotPromptBook(this.storedPromptBook(userId), resolvedPlanId)
    if (matchMode === 'pvp') {
      // PVP 公平底线：服务端强制忽略用户裁判提示词，快照只留系统默认，来源标记 default。
      const judgeSlot = promptSlotById('judge')
      promptBook.judge = { text: judgeSlot.defaultText, custom: false }
    }
    const sceneSnapshot = clone(scene)
    sceneSnapshot.rubric = ABILITY_DIMS.map(d => ({ ...d, weight: judge.weights[d.id] }))
    const seatNames = { pro: '正方', con: '反方' }
    const roles = [
      ...DEBATE_SEATS.map(seat => ({ seat, name: `${seatNames[seat.slice(0, 3)]}${'一二三四'[Number(seat[3]) - 1]}辩`, team: seat.slice(0, 3) })),
      { seat: 'judge', name: '独立裁判', team: 'judge' },
    ]
    const participants = roles.map(role => {
      const kind = role.seat === humanSeat ? 'human' : 'ai'
      const cricket = kind === 'ai' ? cricketBySeat[role.seat] : null
      const connectionId = kind === 'human' ? null : cricket ? cricket.connectionId : selected[role.team] || selected[role.seat] || 'mock'
      if (kind === 'ai') this.connection(userId, connectionId)
      const connection = kind === 'ai' ? this.connection(userId, connectionId) : null
      const promptSlot = promptSlotForSeat(role.seat)
      return { ...role, kind, connectionId, ...(kind === 'human' ? { userId } : {}), model: connection?.model || '真人席位', modelLabel: connection?.name || '你',
        ...(role.seat === 'judge' ? { name: `${judge.name} · ${judge.style}`, judge: publicJudge(judge) } : {}),
        promptSlot, promptSource: promptBook[promptSlot].custom ? 'custom' : 'default',
        ...(cricket ? { name: cricket.name, cricket: this.cricketSnapshot(cricket) } : {}) }
    })
    const runCrickets = participants.filter(p => p.cricket).map(p => ({ cricketId: p.cricket.id, team: p.team, seat: p.seat, connectionId: p.connectionId }))
    const cricketWeight = runCrickets.length
      ? (participants.some(p => p.kind === 'ai' && p.connectionId !== 'mock') ? WEIGHTS.model : WEIGHTS.mock) : null
    const run = {
      id: id('run'), userId, kind: 'debate', sceneId: scene.id, sceneVersion: scene.version, sceneName: scene.name,
      sceneSnapshot, judge: publicJudge(judge), topic, proPosition: safeText(input.proPosition || `支持：${topic}`, 300), conPosition: safeText(input.conPosition || `反对：${topic}`, 300),
      status: 'ready', participants, schedule: clone(scene.schedule), turnIndex: 0, events: [], teamNotes: { pro: '', con: '' },
      budget: { maxCalls, maxMinutes }, usage: { calls: 0, inputTokens: 0, outputTokens: 0 },
      result: null, error: null, processedKeys: [], createdAt: now(), startedAt: null, endedAt: null,
      crickets: runCrickets, cricketWeight, cricketSettledAt: null, cricketSettlement: [], promptBook, promptPlan, matchMode,
    }
    for (const entry of runCrickets) {
      const cricket = this.db.crickets.find(c => c.id === entry.cricketId)
      if (cricket) { cricket.status = 'fighting'; cricket.updatedAt = now() }
    }
    this.appendEvent(run, 'run.created', 'system', { sceneVersion: scene.version, budget: run.budget, promptPlan, matchMode, judge: publicJudge(judge), participants: participants.map(p => ({ seat: p.seat, kind: p.kind, model: p.model, modelLabel: p.modelLabel, promptSlot: p.promptSlot, promptSource: p.promptSource, cricket: p.cricket ? { id: p.cricket.id, name: p.cricket.name, personalityLabel: p.cricket.personalityLabel, rank: p.cricket.rank } : undefined })) })
    this.db.runs.push(run); await this.save()
    return publicRun(run)
  }
  // ---- 合作模式：四真人同队打机器人（PVC/PVE 自建房） ----
  // 房间即一局 debate run：status='lobby' 时不推进赛程，房主开赛后才锁定席位并激活 schedule。
  // run.userId 始终是创建者（连接/预算归属），coop.hostId 可转让；成员可看房与打自己席位。
  coopRunRaw(runId) { return this.db.runs.find(r => r.id === runId && r.coop) }
  requireCoopMember(userId, run) {
    if (!run?.coop?.members?.some(m => m.userId === userId)) fail(403, 'TEAM_ONLY', '只有本队队友可以访问队内频道')
  }
  requireCoopLobby(run) {
    if (!run.coop) fail(400, 'NOT_COOP', '这不是合作房间')
    if (run.status !== 'lobby') fail(409, 'COOP_ALREADY_STARTED', '合作房已开赛，席位已锁定')
  }
  syncCoopParticipants(run) {
    const coop = run.coop, difficulty = coopDifficulty(coop.difficulty)
    const robotSeats = teamSeats(coop.robotTeam)
    run.participants = [...DEBATE_SEATS.map(seat => {
      const team = seatTeam(seat), slot = run.coop.seats[seat] || { type: 'open' }
      const promptSlot = promptSlotForSeat(seat)
      const base = { seat, team, seatLabel: coopSeatLabel(seat), promptSlot,
        promptSource: team === coop.robotTeam && coop.difficulty === 'hell' ? 'default'
          : run.promptBook?.[promptSlot]?.custom ? 'custom' : 'default' }
      if (team === coop.robotTeam) {
        const personalityId = coop.robotPersonality || difficulty.personalities[robotSeats.indexOf(seat)] || 'gentle'
        const personality = personalityById(personalityId)
        const connection = this.connection(run.userId, coop.robotConnectionId)
        return { ...base, kind: 'ai', robot: true, difficulty: coop.difficulty, degraded: coop.degraded,
          persona: { personality: personalityId, label: personality?.label || personalityId },
          name: `机器人 · ${personality?.label || personalityId}`, connectionId: coop.robotConnectionId,
          model: connection.model, modelLabel: coop.degraded ? `${connection.name}（降级强化 Mock）` : connection.name }
      }
      if (slot.type === 'human') {
        const member = coop.members.find(m => m.userId === slot.userId)
        return { ...base, kind: 'human', userId: slot.userId, name: member?.name || slot.name || '真人队友',
          connectionId: null, fallbackConnectionId: coop.aiConnectionId, model: '真人席位', modelLabel: '真人队友' }
      }
      if (slot.type === 'cricket' && slot.cricketSnapshot) {
        const connection = this.connection(run.userId, slot.cricketSnapshot.connectionId || coop.aiConnectionId)
        return { ...base, kind: 'ai', name: slot.cricketSnapshot.name, cricket: clone(slot.cricketSnapshot),
          connectionId: connection.id, model: connection.model, modelLabel: connection.name }
      }
      const connection = this.connection(run.userId, coop.aiConnectionId)
      return { ...base, kind: 'ai', aiFill: true, name: `${coopSeatLabel(seat)} · AI补位`,
        connectionId: coop.aiConnectionId, model: connection.model, modelLabel: connection.name }
    }), (() => {
      const connection = this.connection(run.userId, coop.judgeConnectionId)
      return { seat: 'judge', team: 'judge', seatLabel: '独立裁判', kind: 'ai', name: `${run.judge.name} · ${run.judge.style}`,
        judge: publicJudge(run.judge), connectionId: coop.judgeConnectionId, model: connection.model, modelLabel: connection.name,
        promptSlot: 'judge', promptSource: run.promptBook?.judge?.custom ? 'custom' : 'default' }
    })()]
  }
  async createCoopRun(userId, input, scene) {
    const topic = safeText(input.topic, 500)
    if (topic.length < 4) fail(400, 'INVALID_TOPIC', '辩题至少需要 4 个字符')
    const humanTeam = input.humanTeam || input.team || 'pro'
    if (!['pro', 'con'].includes(humanTeam)) fail(400, 'INVALID_TEAM', '请选择己方为正方或反方')
    const robotTeam = humanTeam === 'pro' ? 'con' : 'pro'
    const difficulty = coopDifficulty(input.difficulty || 'normal')
    if (!difficulty) fail(400, 'INVALID_DIFFICULTY', '机器人难度不存在，请选择简单 / 普通 / 地狱')
    if (input.matchMode && input.matchMode !== 'custom') fail(400, 'INVALID_MATCH_MODE', '合作房为 custom 自建房，房主裁判提示词可生效')
    // 费用模式：host 房主请客（全队扩写+机器人走房主连接）/ split 各付各的（扩写走自己连接，机器人仍房主或 Mock）。
    const feeMode = input.feeMode || 'host'
    if (!['host', 'split'].includes(feeMode)) fail(400, 'INVALID_FEE_MODE', '费用模式不存在')
    const selected = input.connections || {}
    // 简单档强制 Mock；普通/地狱未指定连接时自动用房主的真实模型连接，没有则降级强化 Mock 并明示。
    let robotConnectionId = difficulty.id === 'easy' ? 'mock'
      : input.robotConnectionId || selected[robotTeam] ||
        this.db.connections.find(c => c.userId === userId && c.enabled && c.provider !== 'mock')?.id || 'mock'
    const robotConnection = this.connection(userId, robotConnectionId)
    const degraded = difficulty.id !== 'easy' && robotConnection.provider === 'mock'
    const aiConnectionId = input.aiConnectionId || selected[humanTeam] || 'mock'
    const judgeConnectionId = input.judgeConnectionId || selected.judge || 'mock'
    this.connection(userId, aiConnectionId); this.connection(userId, judgeConnectionId)
    const robotPersonality = input.robotPersonality || null
    if (robotPersonality && !personalityById(robotPersonality)) fail(400, 'INVALID_PERSONALITY', '机器人格不存在')
    // 发言时限按难度：简单不限时（永不代打）；普通默认 3 分钟、地狱默认 2 分钟，房主可配置。
    let turnTimeoutSec = null
    // 简单档不限时但有软上限防挂机锁房：默认 15 分钟提醒、30 分钟自动 AI 代打（可配置）。
    const softTimeoutSec = difficulty.id === 'easy'
      ? (Number.isFinite(Number(input.softTimeoutSec)) && input.softTimeoutSec != null
        ? Math.min(7200, Math.max(1, Math.round(Number(input.softTimeoutSec)))) : 1800)
      : null
    if (difficulty.id !== 'easy') {
      const fallback = difficulty.defaultTimeoutSec || 180
      turnTimeoutSec = Number.isFinite(Number(input.turnTimeoutSec)) && input.turnTimeoutSec != null
        ? Math.min(600, Math.max(1, Math.round(Number(input.turnTimeoutSec)))) : fallback
    }
    const judge = JUDGES[crypto.randomInt(JUDGES.length)]
    const planChoice = input.promptPlan || 'auto'
    const resolvedPlanId = resolvePromptPlan(planChoice, judge.id)
    if (!resolvedPlanId) fail(400, 'INVALID_PROMPT_PLAN', '提示词方案不存在')
    const resolvedPlan = promptPlanById(resolvedPlanId)
    const promptPlan = { id: resolvedPlan.id, label: resolvedPlan.label, mode: planChoice === 'auto' ? 'auto' : 'manual', judgeId: judge.id }
    const promptBook = snapshotPromptBook(this.storedPromptBook(userId), resolvedPlanId)
    const sceneSnapshot = clone(scene)
    sceneSnapshot.rubric = ABILITY_DIMS.map(d => ({ ...d, weight: judge.weights[d.id] }))
    let code = makeInviteCode()
    while (this.db.runs.some(r => r.coop?.code === code && !['completed', 'cancelled'].includes(r.status))) code = makeInviteCode()
    const host = this.db.users.find(u => u.id === userId)
    const seats = {}
    for (const seat of DEBATE_SEATS) seats[seat] = seatTeam(seat) === robotTeam ? { type: 'robot' } : { type: 'open' }
    const hostSeat = input.hostSeat === null || input.claimSeat === false ? null
      : teamSeats(humanTeam).includes(input.hostSeat) ? input.hostSeat : teamSeats(humanTeam)[0]
    if (hostSeat) seats[hostSeat] = { type: 'human', userId, name: host.name }
    const coop = { code, hostId: userId, humanTeam, robotTeam, difficulty: difficulty.id,
      difficultyLabel: difficulty.label, difficultyTagline: difficulty.tagline,
      degraded, degradedNote: degraded ? `无真实模型连接，${difficulty.label}档已降级为强化 Mock（不冒充真实模型）` : null,
      robotConnectionId, aiConnectionId, judgeConnectionId, robotPersonality, turnTimeoutSec, softTimeoutSec, feeMode,
      members: [{ userId, name: host.name, seat: hostSeat, joinedAt: now() }], seats, chat: [], startedAt: null }
    const run = { id: id('run'), userId, kind: 'debate', sceneId: scene.id, sceneVersion: scene.version, sceneName: scene.name,
      sceneSnapshot, judge: publicJudge(judge), topic,
      proPosition: safeText(input.proPosition || `支持：${topic}`, 300), conPosition: safeText(input.conPosition || `反对：${topic}`, 300),
      status: 'lobby', participants: [], schedule: clone(scene.schedule), turnIndex: 0, events: [], teamNotes: { pro: '', con: '' },
      budget: { maxCalls: 40, maxMinutes: Math.ceil((turnTimeoutSec || softTimeoutSec || 1800) * 14 / 60) + 60 },
      usage: { calls: 0, inputTokens: 0, outputTokens: 0 }, result: null, error: null, processedKeys: [],
      createdAt: now(), startedAt: null, endedAt: null, waiting: null,
      crickets: [], cricketWeight: null, cricketSettledAt: null, cricketSettlement: [],
      promptBook, robotPromptBook: snapshotPromptBook({}, 'logic'), promptPlan, matchMode: 'custom',
      coop, achievements: [], achievementNote: null }
    // 创建时可预指派蛐蛐到未认领席位（大厅内也可改派，开赛才锁定出战状态）。
    const assignments = input.cricketAssignments && typeof input.cricketAssignments === 'object' ? input.cricketAssignments : {}
    for (const [seat, cricketId] of Object.entries(assignments)) {
      if (!cricketId) continue
      this.assignCoopCricket(run, seat, cricketId, userId)
    }
    this.syncCoopParticipants(run)
    this.appendEvent(run, 'run.created', 'system', { sceneVersion: scene.version, budget: run.budget, promptPlan, matchMode: 'custom',
      judge: publicJudge(judge), coop: { humanTeam, robotTeam, difficulty: difficulty.id, degraded, turnTimeoutSec },
      participants: run.participants.map(p => ({ seat: p.seat, kind: p.kind, model: p.model, modelLabel: p.modelLabel, promptSlot: p.promptSlot, promptSource: p.promptSource })) })
    this.appendEvent(run, 'coop.lobby', 'system', { reason: `合作房已创建（${difficulty.label}档${degraded ? ' · 降级强化 Mock' : ''}），等待队友凭邀请码加入并认领辩位` })
    this.db.runs.push(run); await this.save()
    return publicRun(run, true, userId)
  }
  assignCoopCricket(run, seat, cricketId, ownerId = run.userId) {
    if (!teamSeats(run.coop.humanTeam).includes(seat)) fail(400, 'INVALID_SEAT', '只能给己方未认领席位指派蛐蛐')
    if (run.coop.seats[seat].type === 'human') fail(409, 'SEAT_TAKEN', '该辩位已被真人认领')
    if (Object.entries(run.coop.seats).some(([s, v]) => s !== seat && v.type === 'cricket' && v.cricketId === cricketId))
      fail(409, 'SAME_CRICKET', '同一只蛐蛐不能重复占席')
    const cricket = this.ownCricket(ownerId, cricketId)
    if (cricket.retired) fail(409, 'CRICKET_RETIRED', '退役蛐蛐不能出战，先恢复它')
    if (cricket.status === 'fighting') fail(409, 'CRICKET_FIGHTING', '这只蛐蛐正在另一场对局中')
    run.coop.seats[seat] = { type: 'cricket', cricketId, cricketOwnerId: ownerId, cricketName: cricket.name,
      cricketSnapshot: { ...this.cricketSnapshot(cricket), connectionId: cricket.connectionId } }
  }
  // 加入前预览：凭邀请码可见费用模式/难度/席位，确认后再加入（不泄露队内频道与提示词）。
  coopPreview(codeInput) {
    const code = normalizeInviteCode(codeInput)
    const run = this.db.runs.find(r => r.coop?.code === code && !['completed', 'cancelled'].includes(r.status))
    if (!run) fail(404, 'COOP_NOT_FOUND', '邀请码无效，或房间已结束')
    const coop = run.coop
    return { runId: run.id, topic: run.topic, status: run.status, hostName: coop.members.find(m => m.userId === coop.hostId)?.name || '',
      humanTeam: coop.humanTeam, difficulty: coop.difficulty, difficultyLabel: coop.difficultyLabel,
      degraded: coop.degraded, degradedNote: coop.degradedNote, feeMode: coop.feeMode || 'host',
      feeModeLabel: (coop.feeMode || 'host') === 'host' ? '房主请客' : '各付各的',
      turnTimeoutSec: coop.turnTimeoutSec, memberCount: coop.members.length,
      seats: teamSeats(coop.humanTeam).map(seat => ({ seat, type: coop.seats[seat].type, name: coop.seats[seat].name || coop.seats[seat].cricketName || null })) }
  }
  async joinCoop(userId, codeInput) {
    const code = normalizeInviteCode(codeInput)
    const run = this.db.runs.find(r => r.coop?.code === code && !['completed', 'cancelled'].includes(r.status))
    if (!run) fail(404, 'COOP_NOT_FOUND', '邀请码无效，或房间已结束')
    if (run.coop.members.some(m => m.userId === userId)) return publicRun(run, true, userId)
    if (run.status !== 'lobby') fail(409, 'COOP_ALREADY_STARTED', '合作房已开赛，不能再加入')
    if (run.coop.members.length >= 4) fail(409, 'COOP_FULL', '合作房已有 4 名队友，席位已满')
    const user = this.db.users.find(u => u.id === userId)
    run.coop.members.push({ userId, name: user.name, seat: null, joinedAt: now() })
    this.appendEvent(run, 'coop.joined', 'system', { reason: `${user.name} 加入了合作房` })
    await this.save()
    return publicRun(run, true, userId)
  }
  async claimCoopSeat(userId, runId, seat) {
    const run = this.run(userId, runId); this.requireCoopLobby(run)
    if (!teamSeats(run.coop.humanTeam).includes(seat)) fail(400, 'INVALID_SEAT', '只能认领己方一至四辩')
    const slot = run.coop.seats[seat]
    if (slot.type === 'human' && slot.userId !== userId) fail(409, 'SEAT_TAKEN', `${coopSeatLabel(seat)}已被队友认领`)
    if (slot.type === 'cricket') fail(409, 'SEAT_TAKEN', `${coopSeatLabel(seat)}已指派蛐蛐，请房主先取消指派`)
    const member = run.coop.members.find(m => m.userId === userId)
    if (member.seat && member.seat !== seat) run.coop.seats[member.seat] = { type: 'open' } // 换位释放旧席
    member.seat = seat
    run.coop.seats[seat] = { type: 'human', userId, name: member.name }
    this.syncCoopParticipants(run)
    this.appendEvent(run, 'coop.seat', 'system', { reason: `${member.name} 认领了${coopSeatLabel(seat)}` })
    await this.save()
    return publicRun(run, true, userId)
  }
  async releaseCoopSeat(userId, runId) {
    const run = this.run(userId, runId); this.requireCoopLobby(run)
    const member = run.coop.members.find(m => m.userId === userId)
    if (member.seat) { run.coop.seats[member.seat] = { type: 'open' }; member.seat = null }
    this.syncCoopParticipants(run)
    await this.save()
    return publicRun(run, true, userId)
  }
  async assignCoopSeat(userId, runId, seat, input = {}) {
    const run = this.run(userId, runId); this.requireCoopLobby(run)
    if (run.coop.hostId !== userId) fail(403, 'HOST_ONLY', '只有房主可以指派未认领席位')
    if (!teamSeats(run.coop.humanTeam).includes(seat)) fail(400, 'INVALID_SEAT', '只能指派己方席位')
    if (run.coop.seats[seat].type === 'human') fail(409, 'SEAT_TAKEN', '该辩位已被真人认领，不能改派')
    const type = input.type || (input.cricketId ? 'cricket' : 'ai')
    if (type === 'cricket') this.assignCoopCricket(run, seat, input.cricketId, userId)
    else if (type === 'ai') run.coop.seats[seat] = { type: 'ai' }
    else if (type === 'open') run.coop.seats[seat] = { type: 'open' }
    else fail(400, 'INVALID_ASSIGN', '指派类型不存在')
    this.syncCoopParticipants(run)
    await this.save()
    return publicRun(run, true, userId)
  }
  async kickCoopMember(userId, runId, targetUserId) {
    const run = this.run(userId, runId)
    if (!run.coop) fail(400, 'NOT_COOP', '这不是合作房间')
    if (['completed', 'cancelled'].includes(run.status)) fail(409, 'COOP_CLOSED', '对局已结束')
    if (run.coop.hostId !== userId) fail(403, 'HOST_ONLY', '只有房主可以踢人')
    if (targetUserId === userId) fail(400, 'CANNOT_KICK_SELF', '房主不能踢自己，可转让房主后离开')
    const member = run.coop.members.find(m => m.userId === targetUserId)
    if (!member) fail(404, 'MEMBER_NOT_FOUND', '该队友不在房间内')
    const kickedSeat = member.seat
    if (kickedSeat) run.coop.seats[kickedSeat] = { type: run.status === 'lobby' ? 'open' : 'ai' }
    run.coop.members = run.coop.members.filter(m => m.userId !== targetUserId)
    this.syncCoopParticipants(run)
    this.appendEvent(run, 'coop.kicked', 'system', { reason: `${member.name} 已被房主移出合作房${kickedSeat && run.status !== 'lobby' ? `，${coopSeatLabel(kickedSeat)}改由 AI 补位` : ''}` })
    await this.save()
    return publicRun(run, true, userId)
  }
  async transferCoopHost(userId, runId, targetUserId) {
    const run = this.run(userId, runId); this.requireCoopLobby(run)
    if (run.coop.hostId !== userId) fail(403, 'HOST_ONLY', '只有房主可以转让房主')
    const member = run.coop.members.find(m => m.userId === targetUserId)
    if (!member) fail(404, 'MEMBER_NOT_FOUND', '只能把房主转让给房内队友')
    run.coop.hostId = targetUserId
    this.appendEvent(run, 'coop.host', 'system', { reason: `房主已转让给 ${member.name}` })
    await this.save()
    return publicRun(run, true, userId)
  }
  async leaveCoop(userId, runId) {
    const run = this.run(userId, runId); this.requireCoopLobby(run)
    const member = run.coop.members.find(m => m.userId === userId)
    if (member.seat) run.coop.seats[member.seat] = { type: 'open' }
    run.coop.members = run.coop.members.filter(m => m.userId !== userId)
    if (!run.coop.members.length) { run.status = 'cancelled'; run.endedAt = now() }
    else if (run.coop.hostId === userId) run.coop.hostId = run.coop.members[0].userId
    this.syncCoopParticipants(run)
    await this.save()
    return { ok: true, cancelled: run.status === 'cancelled' }
  }
  // 开赛锁定：至少 1 名真人；未认领席位 AI 补位；蛐蛐此时才进入出战状态并按队结算。
  prepareCoopStart(userId, runId) {
    const run = this.run(userId, runId); this.requireCoopLobby(run)
    if (run.coop.hostId !== userId) fail(403, 'HOST_ONLY', '只有房主可以开始比赛')
    const humans = run.coop.members.filter(m => m.seat)
    if (!humans.length) fail(409, 'COOP_NO_HUMAN', '至少需要 1 名真人认领辩位才能开赛')
    for (const seat of teamSeats(run.coop.humanTeam))
      if (run.coop.seats[seat].type === 'open') run.coop.seats[seat] = { type: 'ai' }
    const runCrickets = []
    for (const seat of teamSeats(run.coop.humanTeam)) {
      const slot = run.coop.seats[seat]
      if (slot.type !== 'cricket') continue
      const cricket = this.dispatchCricket(slot.cricketOwnerId || run.userId, slot.cricketId)
      slot.cricketSnapshot = { ...this.cricketSnapshot(cricket), connectionId: cricket.connectionId }
      runCrickets.push({ cricketId: cricket.id, team: run.coop.humanTeam, seat, connectionId: cricket.connectionId })
    }
    this.syncCoopParticipants(run)
    run.crickets = runCrickets
    // 合作局蛐蛐补位结算权重固定降为 0.5 防刷 Elo；同队/同对手每日上限照旧。
    run.cricketWeight = runCrickets.length ? 0.5 : null
    for (const entry of runCrickets) {
      const cricket = this.db.crickets.find(c => c.id === entry.cricketId)
      if (cricket) { cricket.status = 'fighting'; cricket.updatedAt = now() }
    }
    run.coop.startedAt = now(); run.status = 'ready'
    this.appendEvent(run, 'coop.locked', 'system', { reason: `席位锁定：${humans.length} 名真人同队，对阵${run.coop.difficultyLabel}档机器人队${run.coop.degraded ? '（降级强化 Mock）' : ''}` })
    return run
  }
  // 队内小频道：仅队友可见，不进事件流/公开回放/导出，裁判与机器人上下文从不读取。
  coopChat(userId, runId) {
    const run = this.coopRunRaw(runId)
    if (!run) fail(404, 'NOT_FOUND', '合作房间不存在')
    this.requireCoopMember(userId, run)
    return { messages: clone(run.coop.chat || []) }
  }
  async postCoopChat(userId, runId, textInput) {
    const run = this.coopRunRaw(runId)
    if (!run) fail(404, 'NOT_FOUND', '合作房间不存在')
    this.requireCoopMember(userId, run)
    if (run.status === 'cancelled') fail(409, 'COOP_CLOSED', '房间已关闭')
    const text = safeText(textInput, 500)
    if (!text) fail(400, 'EMPTY_MESSAGE', '消息不能为空')
    const member = run.coop.members.find(m => m.userId === userId)
    const message = { id: id('msg'), userId, name: member.name, seat: member.seat, text, createdAt: now() }
    run.coop.chat = [...(run.coop.chat || []), message].slice(-200)
    await this.save()
    return { messages: clone(run.coop.chat) }
  }
  achievementsFor(userId) {
    return this.db.achievements.filter(a => a.userId === userId).map(a => ({
      ...clone(a), label: coopBadge(a.badgeId)?.label || a.badgeId,
      description: coopBadge(a.badgeId)?.description || '' }))
  }
  // 合作局徽章结算：幂等（achievementSettledAt + runIds 双保险），重复获得只累计次数。
  awardCoopAchievements(run) {
    if (!run.coop || run.achievementSettledAt || !run.result?.winner) return []
    run.achievementSettledAt = now()
    const won = run.result.winner === run.coop.humanTeam
    if (!won) { run.achievementNote = null; run.achievements = []; return [] }
    let badgeId = null
    if (run.coop.difficulty === 'hell') {
      if (run.coop.degraded) {
        run.achievementNote = '本场为 Mock 降级的地狱档，不发放「地狱终结者」徽章；接入真实模型战胜地狱档即可获得。'
        run.achievements = []; return []
      }
      badgeId = 'hell-terminator'
    } else if (run.coop.difficulty === 'normal') badgeId = 'rising-star'
    else { run.achievementNote = '简单档获胜不发放徽章；挑战普通档首胜可得「初露锋芒」。'; run.achievements = []; return [] }
    const badge = COOP_BADGES[badgeId], awards = []
    // 防蹭奖：本局至少提交 1 次本人发言（真人原文或 AI 扩写，AI 代打不算）才发放。
    const spokeSeats = new Set(run.events.filter(e => e.type === 'speech' && ['human', 'ai-expanded'].includes(e.payload.source)).map(e => e.actor))
    const allHumans = [...new Map(run.participants.filter(p => p.kind === 'human' && p.userId)
      .map(p => [p.userId, p])).values()]
    const humans = allHumans.filter(p => spokeSeats.has(p.seat))
    const skipped = allHumans.filter(p => !spokeSeats.has(p.seat))
    for (const participant of humans) {
      let record = this.db.achievements.find(a => a.userId === participant.userId && a.badgeId === badgeId)
      if (!record) {
        record = { id: id('ach'), userId: participant.userId, badgeId, count: 0,
          firstRunId: run.id, lastRunId: run.id, firstAt: now(), lastAt: now(), runIds: [] }
        this.db.achievements.push(record)
      }
      if (record.runIds.includes(run.id)) continue
      record.count += 1; record.lastRunId = run.id; record.lastAt = now()
      record.runIds = [...record.runIds, run.id].slice(-100)
      awards.push({ userId: participant.userId, name: participant.name, badgeId, label: badge.label,
        count: record.count, first: record.count === 1, runId: run.id, at: record.lastAt })
    }
    run.achievements = awards
    run.achievementNote = skipped.length ? `${skipped.map(p => p.name).join('、')} 本局未提交本人发言，不发放徽章。` : null
    return awards
  }
  appendEvent(run, type, actor, payload = {}, visibility = 'public') {
    const event = { id: id('evt'), runId: run.id, seq: run.events.length + 1, type, actor, visibility, payload: clone(payload), createdAt: now(), stateVersion: run.events.length + 1 }
    run.events.push(event)
    return event
  }
  async updateTeamNotes(userId, runId, team, notes) {
    const run = this.requireRunHost(userId, this.run(userId, runId))
    if (!['pro', 'con'].includes(team)) fail(400, 'INVALID_TEAM', '队伍无效')
    if (['completed', 'cancelled'].includes(run.status)) fail(409, 'RUN_FINISHED', '终态对局不可修改策略')
    run.teamNotes[team] = safeText(notes, 10000)
    await this.save()
  }
  async submitHumanSpeech(userId, runId, input, internal = {}) {
    const run = this.run(userId, runId)
    const key = safeText(input.idempotencyKey, 100)
    const scopedKey = key ? `${userId}:${key}` : ''
    if (scopedKey && run.processedKeys.includes(scopedKey)) return publicRun(run, true, userId)
    const step = run.schedule[run.turnIndex]
    const participant = run.participants.find(p => p.seat === step?.seat)
    if (run.status !== 'waiting' || participant?.kind !== 'human') fail(409, 'NOT_YOUR_TURN', '当前不是该真人席位的发言阶段')
    // 只有席位本人能提交自己辩位的发言（合作房多真人时服务端按 userId 校验）。
    if (participant.userId && participant.userId !== userId) fail(403, 'NOT_SEAT_OWNER', '只有该辩位的本人可以提交发言')
    if (!internal.skipDeadlineCheck && run.waiting?.deadlineAt && Date.now() > new Date(run.waiting.deadlineAt).getTime())
      fail(409, 'TURN_TIMEOUT', '发言时限已到，AI 正在代打本席位')
    const speechLimit = run.coop?.difficulty === 'hell' ? 2000 : 1200
    if (run.coop && String(input.text ?? '').trim().length > speechLimit)
      fail(400, 'SPEECH_TOO_LONG', `发言最多 ${speechLimit} 字，请精简后再提交`)
    const text = safeText(input.text, speechLimit)
    if (!text) fail(400, 'EMPTY_SPEECH', '发言不能为空')
    const source = internal.source === 'ai-expanded' ? 'ai-expanded' : 'human'
    const pasteChars = Math.max(0, Math.min(10000, Math.round(Number(input.pasteChars) || 0)))
    const suspectedPaste = pasteChars > PASTE_THRESHOLD
    this.appendEvent(run, 'speech', participant.seat, { phase: step.phase, phaseName: step.phaseName, text, team: participant.team,
      source, sourceLabel: source === 'ai-expanded' ? '提纲+AI扩写' : '真人原文',
      ...(pasteChars ? { pasteChars, suspectedPaste } : {}),
      ...(source === 'ai-expanded' ? { outline: safeText(internal.originalText, 1200), expanded: text, originalText: safeText(internal.originalText, 1200) } : {}) })
    run.turnIndex += 1; run.status = 'running'; run.error = null; run.waiting = null
    if (scopedKey) { run.processedKeys.push(scopedKey); run.processedKeys = run.processedKeys.slice(-100) }
    await this.save()
    return publicRun(run, true, userId)
  }
  async passHumanTurn(userId, runId) {
    const run = this.run(userId, runId), step = run.schedule[run.turnIndex]
    const participant = run.participants.find(p => p.seat === step?.seat)
    if (run.status !== 'waiting' || participant?.kind !== 'human' || !step.optional) fail(409, 'CANNOT_PASS', '当前环节不可跳过')
    if (participant.userId && participant.userId !== userId) fail(403, 'NOT_SEAT_OWNER', '只有该辩位的本人可以跳过发言')
    this.appendEvent(run, 'speech.passed', participant.seat, { phase: step.phase, phaseName: step.phaseName, reason: '真人放弃本次可选发言' })
    run.turnIndex += 1; run.status = 'running'; run.waiting = null; await this.save(); return publicRun(run, true, userId)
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
    if (project.changesets.filter(c => ['pending', 'conflict'].includes(c.status)).length >= 100)
      fail(429, 'CHANGE_QUOTA', '待审提案已达上限，请先处理现有提案')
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
    const crickets = this.db.crickets.filter(c => c.userId === userId && !c.retired)
      .map(c => publicCricket(c, { ownerName: user.name }))
      .sort((a, b) => b.rating - a.rating)
    return { id: user.id, name: user.name, bio: user.bio || '', createdAt: user.createdAt,
      followers, following, followed: followers.some(u => u.id === viewer), works, crickets,
      achievements: this.achievementsFor(userId),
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
    const selected = new Set(ids.slice(0, 500))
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
    if (active && target.userId === userId) fail(400, 'SELF_LIKE', '不能给自己的内容点赞')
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
    const run = this.requireRunHost(userId, this.run(userId, runId))
    if (run.status !== 'completed') fail(409, 'RUN_NOT_COMPLETED', '只有完成的对局可以发布回放')
    return publicReplay(run)
  }
  async publishRun(userId, runId, input) {
    if (input.confirm !== true) fail(400, 'PUBLISH_CONFIRMATION_REQUIRED', '发布前必须预览并明确确认脱敏回放')
    const original = this.requireRunHost(userId, this.run(userId, runId))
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
    const today = now().slice(0, 10)
    if (this.db.comments.filter(c => c.userId === userId && c.createdAt?.startsWith(today)).length >= 200)
      fail(429, 'COMMENT_LIMIT', '今日评论已达上限')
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
    if (targetType === 'account' && targetId === userId) fail(400, 'SELF_REPORT', '不能举报自己')
    const dismissed = this.db.reports.find(r => r.userId === userId && r.targetId === targetId && r.status === 'dismissed' &&
      Date.now() - new Date(r.resolvedAt || 0).getTime() < 86400000)
    if (dismissed) fail(429, 'REPORT_COOLDOWN', '该举报刚被驳回，24 小时内不能重复举报同一对象')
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
    } else if (decision === 'remove' && report.targetType === 'account')
      Object.assign(report, { status: 'dismissed', resolvedAt: now(), resolution: 'account-report-reviewed' })
    else if (decision === 'dismiss') Object.assign(report, { status: 'dismissed', resolvedAt: now() })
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
    const grant = { id: id('grt'), userId, projectId: project.id, name, tokenHash: hashToken(token), permissions, enabled: true, createdAt: now(), expiresAt: new Date(Date.now() + 90 * 86400000).toISOString(), lastUsedAt: null, revokedAt: null }
    this.db.grants.push(grant); this.projectEvent(project, 'grant.created', 'owner', { grantId: grant.id, name, permissions }); await this.save()
    const { tokenHash, ...safe } = grant; return { ...clone(safe), token }
  }
  grantForToken(token) {
    const grant = this.db.grants.find(g => g.tokenHash === hashToken(token || '') && g.enabled &&
      (!g.expiresAt || new Date(g.expiresAt) > new Date()))
    return grant || null
  }
  async touchGrant(grant) {
    const last = this.grantTouchAt.get(grant.id) || 0
    grant.lastUsedAt = now()
    if (Date.now() - last < 60000) return
    this.grantTouchAt.set(grant.id, Date.now())
    await this.save()
  }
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
    const run = publicRun(this.requireRunHost(userId, this.run(userId, runId)), !publicOnly, userId)
    if (run.coop) delete run.coop.chat // 队内频道不进任何导出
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
