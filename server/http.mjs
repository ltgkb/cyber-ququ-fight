import { Duels } from './duels.mjs'
import { Core, HttpError } from './core.mjs'
import { Runtime } from './runtime.mjs'
import { testProvider } from './providers.mjs'
import { SECURITY_HEADERS, createRateLimiter } from './security.mjs'

export { SECURITY_HEADERS, createRateLimiter }

const json = (res, status, data, headers = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...headers })
  res.end(JSON.stringify(data))
}
const parseCookies = req => Object.fromEntries(String(req.headers.cookie || '').split(';')
  .map(v => { const i = v.indexOf('='); if (i < 0) return null
    try { return [v.slice(0, i).trim(), decodeURIComponent(v.slice(i + 1).trim())] } catch { return null } })
  .filter(v => v && v[0]))
async function body(req) {
  const chunks = []
  let bytes = 0
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes > 1_000_000) throw new HttpError(413, 'BODY_TOO_LARGE', '请求内容超过 1 MB')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (!text) return {}
  let parsed
  try { parsed = JSON.parse(text) } catch { throw new HttpError(400, 'INVALID_JSON', '请求 JSON 格式不正确') }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new HttpError(400, 'INVALID_JSON', '请求内容必须是 JSON 对象')
  return parsed
}
function setCookie(req, token, clear = false) {
  const secure = process.env.AI_COMMONS_COOKIE_SECURE === '1' ||
    String(req?.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https'
  return `commons_session=${clear ? '' : encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}; Max-Age=${clear ? 0 : 2592000}`
}
function download(res, name, exported) {
  res.writeHead(200, { 'Content-Type': `${exported.type}; charset=utf-8`, 'Cache-Control': 'no-store',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}.${exported.extension}`, ...SECURITY_HEADERS })
  res.end(exported.content)
}
// Rate limits (per process; self-hosted single instance by design).
const authLimiter = createRateLimiter({ limit: 30, windowMs: 5 * 60000 })
const mcpLimiter = createRateLimiter({ limit: 120, windowMs: 60000 })
const providerTestLimiter = createRateLimiter({ limit: 10, windowMs: 60000 })
const writeLimiter = createRateLimiter({ limit: 300, windowMs: 60000 })
const cricketLimiter = createRateLimiter({ limit: 30, windowMs: 60000 })
const promptLimiter = createRateLimiter({ limit: 30, windowMs: 60000 })
const clientIp = req => req.socket?.remoteAddress || 'unknown'
function requireRate(limiter, key, message = '请求过于频繁，请稍后再试') {
  if (!limiter.hit(key)) throw new HttpError(429, 'RATE_LIMITED', message, true)
}

export async function handleApi(core, runtime, req, res) {
  const url = new URL(req.url, 'http://localhost'), pathname = url.pathname
  const method = req.method || 'GET'
  try {
    if (method === 'OPTIONS') return json(res, 204, {})
    if (pathname === '/api/health') return json(res, 200, { ok: true, name: 'AI Commons', version: '0.3.0' })
    if (!['GET', 'HEAD'].includes(method) && req.headers.origin) {
      let origin
      try { origin = new URL(req.headers.origin) } catch { throw new HttpError(403, 'ORIGIN_REJECTED', '跨站请求已拒绝') }
      if (origin.host !== req.headers.host) throw new HttpError(403, 'ORIGIN_REJECTED', '跨站请求已拒绝')
    }
    if (pathname.startsWith('/api/mcp/external/')) {
      requireRate(mcpLimiter, `mcp:${clientIp(req)}`)
      const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')
      const grant = core.grantForToken(token)
      if (!grant) throw new HttpError(401, 'GRANT_UNAUTHORIZED', '外部授权无效或已撤销')
      const project = core.project(grant.userId, grant.projectId)
      if (pathname === '/api/mcp/external/context' && method === 'GET') {
        await core.touchGrant(grant)
        return json(res, 200, { schema: 'ai-commons.mcp-context/v1', project: { id: project.id, name: project.name, goal: project.goal, currentVersion: project.version },
          confirmedDecisions: project.decisions.filter(d => d.status === 'confirmed'), retractedDecisions: project.decisions.filter(d => d.status === 'retracted'), artifacts: project.artifacts, openTasks: project.tasks.filter(t => t.status !== 'done'),
          pendingChanges: project.changesets.filter(c => ['pending', 'conflict'].includes(c.status)), permissions: grant.permissions })
      }
      if (pathname === '/api/mcp/external/changes' && method === 'POST') {
        if (!grant.permissions.includes('submit')) throw new HttpError(403, 'GRANT_READ_ONLY', '只读授权不能提交')
        const external = await body(req), updated = await core.submitChange(grant.userId, grant.projectId, { ...external, author: `MCP · ${grant.name}` })
        await core.touchGrant(grant)
        return json(res, 201, { projectId: project.id, currentVersion: updated.version, change: updated.changesets.at(-1) })
      }
      throw new HttpError(404, 'API_NOT_FOUND', '外部接口不存在')
    }
    if (pathname === '/api/auth/status') {
      const user = core.userForToken(parseCookies(req).commons_session)
      return json(res, 200, { needsSetup: core.needsSetup(), user })
    }
    if (pathname === '/api/auth/setup' && method === 'POST') {
      requireRate(authLimiter, `auth:setup:${clientIp(req)}`)
      const input = await body(req), result = await core.setup(input.name, input.password)
      return json(res, 201, result.user, { 'Set-Cookie': setCookie(req, result.token) })
    }
    if (pathname === '/api/auth/join' && method === 'POST') {
      requireRate(authLimiter, `auth:join:${clientIp(req)}`)
      const input = await body(req), result = await core.join(input.name, input.password, input.code)
      return json(res, 201, result.user, { 'Set-Cookie': setCookie(req, result.token) })
    }
    if (pathname === '/api/auth/login' && method === 'POST') {
      requireRate(authLimiter, `auth:login:${clientIp(req)}`)
      const input = await body(req), result = await core.login(input.name, input.password)
      return json(res, 200, result.user, { 'Set-Cookie': setCookie(req, result.token) })
    }
    if (pathname === '/api/auth/logout' && method === 'POST') {
      await core.logout(parseCookies(req).commons_session)
      return json(res, 200, { ok: true }, { 'Set-Cookie': setCookie(req, '', true) })
    }
    const user = core.userForToken(parseCookies(req).commons_session)
    if (!user) throw new HttpError(401, 'UNAUTHORIZED', '请先登录')
    if (!['GET', 'HEAD'].includes(method)) requireRate(writeLimiter, `write:${user.id}`)
    const input = ['POST', 'PUT', 'PATCH'].includes(method) ? await body(req) : {}
    if (pathname === '/api/auth/logout-all' && method === 'POST') {
      await core.logoutAll(user.id)
      return json(res, 200, { ok: true }, { 'Set-Cookie': setCookie(req, '', true) })
    }
    if (pathname === '/api/auth/change-password' && method === 'POST') {
      requireRate(authLimiter, `auth:change:${user.id}`)
      const result = await core.changePassword(user.id, input.currentPassword, input.newPassword)
      return json(res, 200, result.user, { 'Set-Cookie': setCookie(req, result.token) })
    }

    if (pathname.startsWith('/api/duels') || ['/api/community/inbox','/api/community/unread'].includes(pathname)) {
      const arena = new Duels(core)
      await arena.sweep()
      if (pathname === '/api/duels' && method === 'POST') return json(res,201,await arena.create(user.id,input))
      const route = pathname.match(/^\/api\/duels(?:\/(duel_[a-f0-9-]+)(?:\/([a-z]+))?)?$/)
      if (route && !route[2] && method === 'GET') return json(res,200,arena.view(user.id,route[1]))
      if (route?.[2] && method === 'POST') return json(res,200,await arena.act(user.id,route[1],route[2],input))
    }
    let match
    if (pathname === '/api/bootstrap' && method === 'GET') {
      const crickets = core.cricketsView(user.id)
      return json(res, 200, { user, connections: core.connections(user.id), scenes: core.scenes(user.id), runs: core.runs(user.id), projects: core.projects(user.id), publications: core.publications(user.id), grants: core.grants(user.id), crickets: crickets.crickets, cricketRanking: crickets.ranking, promptBook: core.promptBook(user.id), achievements: core.achievementsFor(user.id), hostedSettings: core.hostedSettingsView(user.id) })
    }
    if (pathname === '/api/prompts' && method === 'GET') return json(res, 200, core.promptBook(user.id))
    match = pathname.match(/^\/api\/prompts\/([a-z]+)$/)
    if (match && method === 'PUT') {
      requireRate(promptLimiter, `prompt:${user.id}`, '提示词保存太频繁，请稍后再试')
      return json(res, 200, await core.updatePrompt(user.id, match[1], input.text, input.plan))
    }
    if (match && method === 'DELETE') {
      requireRate(promptLimiter, `prompt:${user.id}`, '提示词保存太频繁，请稍后再试')
      return json(res, 200, await core.resetPrompt(user.id, match[1], url.searchParams.get('plan') || undefined))
    }
    if (pathname === '/api/crickets' && method === 'GET') return json(res, 200, core.cricketsView(user.id))
    if (pathname === '/api/hosted-settings' && method === 'GET') return json(res, 200, core.hostedSettingsView(user.id))
    if (pathname === '/api/hosted-settings' && method === 'PUT') return json(res, 200, await core.updateHostedSettings(user.id, input))
    if (pathname === '/api/crickets' && method === 'POST') {
      requireRate(cricketLimiter, `cricket:${user.id}`, '领养/改名太频繁，请稍后再试')
      return json(res, 201, await core.createCricket(user.id, input))
    }
    match = pathname.match(/^\/api\/crickets\/([^/]+)\/restore$/)
    if (match && method === 'POST') return json(res, 200, await core.restoreCricket(user.id, match[1]))
    match = pathname.match(/^\/api\/crickets\/([^/]+)$/)
    if (match && method === 'GET') return json(res, 200, core.cricketView(user.id, match[1]))
    if (match && method === 'PATCH') {
      requireRate(cricketLimiter, `cricket:${user.id}`, '领养/改名太频繁，请稍后再试')
      return json(res, 200, await core.updateCricket(user.id, match[1], input))
    }
    if (match && method === 'DELETE') return json(res, 200, await core.deleteCricket(user.id, match[1]))
    if (pathname === '/api/connections' && method === 'GET') return json(res, 200, core.connections(user.id))
    if (pathname === '/api/connections' && method === 'POST') return json(res, 201, await core.addConnection(user.id, input))
    match = pathname.match(/^\/api\/connections\/([^/]+)\/test$/)
    if (match && method === 'POST') {
      requireRate(providerTestLimiter, `ptest:${user.id}`)
      const connection = core.providerConnection(user.id, match[1])
      try { const message = await testProvider(connection); return json(res, 200, { connection: await core.markConnectionTest(user.id, connection.id, true), message }) }
      catch (error) { await core.markConnectionTest(user.id, connection.id, false, error.message); throw error }
    }
    match = pathname.match(/^\/api\/connections\/([^/]+)$/)
    if (match && method === 'DELETE') { await core.revokeConnection(user.id, match[1]); return json(res, 200, { ok: true }) }

    if (pathname === '/api/scenes' && method === 'GET') return json(res, 200, core.scenes(user.id))
    if (pathname === '/api/scenes/import' && method === 'POST') {
      const source = input.scene || input
      const base = source.id && core.scenes(user.id).some(s => s.id === source.id) ? source.id : 'scene.debate.v01'
      return json(res, 201, await core.forkScene(user.id, base, { ...source, id: undefined, builtIn: false, userId: undefined }))
    }
    match = pathname.match(/^\/api\/scenes\/([^/]+)\/fork$/)
    if (match && method === 'POST') return json(res, 201, await core.forkScene(user.id, match[1], input))

    if (pathname === '/api/community/members' && method === 'GET') {
      const following = new Set(core.db.follows.filter(f => f.userId === user.id).map(f => f.targetId))
      return json(res, 200, core.db.users.map(({id, name, bio}) => ({ id, name, bio: bio || '', followed: following.has(id) })))
    }
    if (pathname === '/api/community/me' && method === 'PATCH') return json(res, 200, await core.updateBio(user.id, input.bio))
    match = pathname.match(/^\/api\/community\/profiles\/([^/]+)$/)
    if (match && method === 'GET') return json(res, 200, core.profile(user.id, match[1]))
    match = pathname.match(/^\/api\/community\/profiles\/([^/]+)\/follow$/)
    if (match && method === 'PUT') return json(res, 200, await core.setFollow(user.id, match[1], input.active))
    match = pathname.match(/^\/api\/community\/([^/]+)\/like$/)
    if (match && method === 'PUT') return json(res, 200, await core.setLike(user.id, match[1], input.commentId, input.active))
    if (pathname === '/api/community/inbox' && method === 'GET') return json(res, 200, core.inbox(user.id))
    if (pathname === '/api/community/unread' && method === 'GET') return json(res, 200, { count: core.db.notifications.filter(n => n.userId === user.id && !n.readAt).length })
    if (pathname === '/api/community/read' && method === 'POST') return json(res, 200, await core.readInbox(user.id, input.ids))
    if (pathname === '/api/community' && method === 'GET') return json(res, 200, core.publications(user.id))
    if (pathname === '/api/community/publish-scene' && method === 'POST') return json(res, 201, await core.publishScene(user.id, input.sceneId, input))
    if (pathname === '/api/community/preview-run' && method === 'POST') return json(res, 200, core.previewReplay(user.id, input.runId))
    if (pathname === '/api/community/publish-run' && method === 'POST') return json(res, 201, await core.publishRun(user.id, input.runId, input))
    if (pathname === '/api/community/invite' && method === 'POST') return json(res, 200, await core.invite(user.id, input.revoke === true))
    if (pathname === '/api/community/reports' && method === 'GET') return json(res, 200, core.reports(user.id))
    match = pathname.match(/^\/api\/community\/reports\/([^/]+)$/)
    if (match && method === 'POST') return json(res, 200, await core.resolveReport(user.id, match[1], input.decision))
    match = pathname.match(/^\/api\/community\/([^/]+)\/comments\/([^/]+)$/)
    if (match && method === 'DELETE') return json(res, 200, await core.deleteComment(user.id, match[1], match[2]))
    if (pathname === '/api/community/report' && method === 'POST') return json(res, 201, await core.reportContent(user.id, input))
    match = pathname.match(/^\/api\/community\/([^/]+)$/)
    if (match && method === 'GET') return json(res, 200, core.publication(user.id, match[1]))
    match = pathname.match(/^\/api\/community\/([^/]+)\/fork$/)
    if (match && method === 'POST') return json(res, 201, await core.forkPublication(user.id, match[1]))
    match = pathname.match(/^\/api\/community\/([^/]+)\/favorite$/)
    if (match && method === 'POST') return json(res, 200, await core.toggleFavorite(user.id, match[1]))
    match = pathname.match(/^\/api\/community\/([^/]+)\/comment$/)
    if (match && method === 'POST') return json(res, 201, await core.addComment(user.id, match[1], input.text, input.replyTo))
    match = pathname.match(/^\/api\/community\/([^/]+)\/withdraw$/)
    if (match && method === 'POST') return json(res, 200, await core.withdrawPublication(user.id, match[1]))

    if (pathname === '/api/runs' && method === 'GET') return json(res, 200, core.runs(user.id))
    if (pathname === '/api/runs' && method === 'POST') return json(res, 201, await core.createRun(user.id, input))
    // 合作模式：凭邀请码加入、席位认领/指派、踢人/转让、开赛、队内频道、强制推进。
    if (pathname === '/api/coop/join' && method === 'POST') return json(res, 200, await core.joinCoop(user.id, input.code))
    if (pathname === '/api/coop/preview' && method === 'POST') return json(res, 200, core.coopPreview(input.code))
    match = pathname.match(/^\/api\/runs\/([^/]+)\/coop\/(claim|release|assign|kick|transfer|leave|start|force-advance|chat)$/)
    if (match && method === 'GET' && match[2] === 'chat') return json(res, 200, core.coopChat(user.id, match[1]))
    if (match && method === 'POST') {
      const [, runId, action] = match
      if (action === 'claim') return json(res, 200, await core.claimCoopSeat(user.id, runId, input.seat))
      if (action === 'release') return json(res, 200, await core.releaseCoopSeat(user.id, runId))
      if (action === 'assign') return json(res, 200, await core.assignCoopSeat(user.id, runId, input.seat, input))
      if (action === 'kick') return json(res, 200, await runtime.kickCoop(user.id, runId, input.userId))
      if (action === 'transfer') return json(res, 200, await core.transferCoopHost(user.id, runId, input.userId))
      if (action === 'leave') return json(res, 200, await core.leaveCoop(user.id, runId))
      if (action === 'start') return json(res, 200, await runtime.startCoop(user.id, runId))
      if (action === 'force-advance') return json(res, 200, await runtime.forceAdvanceCoop(user.id, runId))
      if (action === 'chat') return json(res, 201, await core.postCoopChat(user.id, runId, input.text))
    }
    match = pathname.match(/^\/api\/runs\/([^/]+)$/)
    if (match && method === 'GET') return json(res, 200, core.runView(user.id, match[1]))
    match = pathname.match(/^\/api\/runs\/([^/]+)\/start$/)
    if (match && method === 'POST') return json(res, 200, await runtime.start(user.id, match[1]))
    match = pathname.match(/^\/api\/runs\/([^/]+)\/pause$/)
    if (match && method === 'POST') return json(res, 200, await runtime.pause(user.id, match[1]))
    match = pathname.match(/^\/api\/runs\/([^/]+)\/resume$/)
    if (match && method === 'POST') return json(res, 200, await runtime.resume(user.id, match[1]))
    match = pathname.match(/^\/api\/runs\/([^/]+)\/cancel$/)
    if (match && method === 'POST') return json(res, 200, await runtime.cancel(user.id, match[1]))
    match = pathname.match(/^\/api\/runs\/([^/]+)\/clone$/)
    if (match && method === 'POST') return json(res, 201, await runtime.cloneRun(user.id, match[1]))
    match = pathname.match(/^\/api\/runs\/([^/]+)\/speak$/)
    if (match && method === 'POST') return json(res, 200, await runtime.afterHumanSubmit(user.id, match[1], input))
    match = pathname.match(/^\/api\/runs\/([^/]+)\/pass$/)
    if (match && method === 'POST') return json(res, 200, await runtime.afterHumanPass(user.id, match[1]))
    match = pathname.match(/^\/api\/runs\/([^/]+)\/request-speech$/)
    if (match && method === 'POST') return json(res, 200, await core.requestSpeech(user.id, match[1]))
    match = pathname.match(/^\/api\/runs\/([^/]+)\/vote$/)
    if (match && method === 'POST') return json(res, 200, await core.voteDesign(user.id, match[1], input.submissionEventId))
    match = pathname.match(/^\/api\/runs\/([^/]+)\/intervene$/)
    if (match && method === 'POST') return json(res, 200, await core.intervene(user.id, match[1], input))
    match = pathname.match(/^\/api\/runs\/([^/]+)\/notes$/)
    if (match && method === 'PUT') { await core.updateTeamNotes(user.id, match[1], input.team, input.notes); return json(res, 200, { ok: true }) }
    match = pathname.match(/^\/api\/runs\/([^/]+)\/export$/)
    if (match && method === 'GET') return download(res, `debate-${match[1]}`, core.exportRun(user.id, match[1], url.searchParams.get('format') || 'json', url.searchParams.get('private') !== '1'))

    if (pathname === '/api/projects' && method === 'GET') return json(res, 200, core.projects(user.id))
    if (pathname === '/api/projects' && method === 'POST') return json(res, 201, await core.createProject(user.id, input))
    match = pathname.match(/^\/api\/projects\/([^/]+)$/)
    if (match && method === 'GET') return json(res, 200, core.project(user.id, match[1]))
    match = pathname.match(/^\/api\/projects\/([^/]+)\/tasks$/)
    if (match && method === 'POST') return json(res, 201, await core.addTask(user.id, match[1], input))
    match = pathname.match(/^\/api\/projects\/([^/]+)\/tasks\/([^/]+)$/)
    if (match && method === 'PATCH') return json(res, 200, await core.updateTask(user.id, match[1], match[2], input.status))
    match = pathname.match(/^\/api\/projects\/([^/]+)\/participants$/)
    if (match && method === 'POST') return json(res, 201, await core.addParticipant(user.id, match[1], input.name))
    match = pathname.match(/^\/api\/projects\/([^/]+)\/grants$/)
    if (match && method === 'POST') return json(res, 201, await core.createGrant(user.id, match[1], input))
    match = pathname.match(/^\/api\/grants\/([^/]+)$/)
    if (match && method === 'DELETE') { await core.revokeGrant(user.id, match[1]); return json(res, 200, { ok: true }) }
    match = pathname.match(/^\/api\/projects\/([^/]+)\/changes$/)
    if (match && method === 'POST') return json(res, 201, await core.submitChange(user.id, match[1], input))
    match = pathname.match(/^\/api\/projects\/([^/]+)\/changes\/([^/]+)\/approve$/)
    if (match && method === 'POST') return json(res, 200, await core.approveChange(user.id, match[1], match[2], input.mergeNote))
    match = pathname.match(/^\/api\/projects\/([^/]+)\/decisions\/([^/]+)\/retract$/)
    if (match && method === 'POST') return json(res, 200, await core.retractDecision(user.id, match[1], match[2], input.reason))
    match = pathname.match(/^\/api\/projects\/([^/]+)\/handoff$/)
    if (match && method === 'GET') return json(res, 200, core.handoff(user.id, match[1], url.searchParams.get('cursor')))
    match = pathname.match(/^\/api\/projects\/([^/]+)\/sync$/)
    if (match && method === 'POST') return json(res, 200, await core.markSynced(user.id, match[1], input.cursorId))
    match = pathname.match(/^\/api\/projects\/([^/]+)\/export$/)
    if (match && method === 'GET') return download(res, `project-${match[1]}`, core.exportProject(user.id, match[1], url.searchParams.get('format') || 'json'))

    throw new HttpError(404, 'API_NOT_FOUND', '接口不存在')
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500
    if (status === 500) console.error('[api]', error)
    return json(res, status, { error: { code: error instanceof HttpError ? error.code : 'INTERNAL_ERROR', message: error instanceof HttpError ? error.message : '服务端发生未预期错误', retryable: Boolean(error.retryable) } })
  }
}

export async function createRuntime(dataDir, options = {}) {
  const core = await new Core(dataDir).init()
  const runtime = new Runtime(core, options)
  await runtime.resumePersisted()
  return { core, runtime }
}

export function apiPlugin(core, runtime) {
  const middleware = (req, res, next) => {
    if (!req.url?.startsWith('/api')) return next()
    void handleApi(core, runtime, req, res)
  }
  return {
    name: 'ai-commons-api',
    configureServer(server) { server.middlewares.use(middleware) },
    configurePreviewServer(server) { server.middlewares.use(middleware) },
  }
}
