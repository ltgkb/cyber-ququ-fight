import { Challenge, Directory } from './Social'
import { ThumbsUp, Reply } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Search, Compass, GitFork, Play, Upload, Heart, MessageSquare, Flag, Eye, X, ShieldCheck, User, FileJson, RotateCcw, Download } from 'lucide-react'
import { useStore, time } from '@/store'
import { PageTitle, Empty, Modal, Field, Spinner } from '@/components/UI'
import { api, post, put, downloadText } from '@/lib/api'

const kindName: Record<string, string> = { debate: 'AI 辩论', interview: '赛博群面', design: '设计竞赛', evolution: '生物进化', society: '社会实验' }

export default function Discover() {
  const { scenes, publications = [], user, refresh, notify } = useStore(), navigate = useNavigate()
  const [query, setQuery] = useState(''), [filter, setFilter] = useState('all'), [kind, setKind] = useState('all'), [busy, setBusy] = useState(false)
  const [scene, setScene] = useState<any>(null), [pub, setPub] = useState<any>(null), [publish, setPublish] = useState<any>(null), [report, setReport] = useState<any>(null)
  const [license, setLicense] = useState('CC-BY-4.0'), [confirmed, setConfirmed] = useState(false), [comment, setComment] = useState(''), [reason, setReason] = useState('')
  const [reports, setReports] = useState<any[] | null>(null)
  const [invite, setInvite] = useState<string | null>(null)
  const [params, setParams] = useSearchParams()
  const [reply, setReply] = useState<any>(null)
  const [focusId, setFocusId] = useState('')
  const target = params.get('pub')
  const focusComment = params.get('comment')
  useEffect(() => {
    let active = true
    setPub(null); setReply(null); setComment(''); setReport(null)
    if (!target) { setBusy(false); return }
    if (!/^pub_[a-f0-9]+$/.test(target)) { setParams({}, { replace: true }); notify('作品地址无效', 'error'); return }
    setBusy(true)
    api('/community/' + encodeURIComponent(target)).then(data => {
      if (!active) return
      if (!data.content || data.status !== 'published') throw Error('作品已不可见')
      setPub(data); setFocusId(focusComment || '')
      if (focusComment && !data.comments.some((c: any) => c.id === focusComment)) notify('原评论已不可见')
    }).catch(e => { if (active) { notify(e.message, 'error'); setParams({}, { replace: true }) } })
      .finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [target, focusComment])
  useEffect(() => {
    if (pub && focusId) document.getElementById('comment-' + focusId)?.scrollIntoView({ block: 'center' })
  }, [pub?.id, focusId])
  const byId = new Map<string, any>(pub?.comments.map((c: any) => [c.id, c]) || [])
  function closePublication() { setParams({}, { replace: true }); setPub(null) }
  async function reloadDiscussion(id: string) {
    try {
      const latest = await api('/community/' + id)
      if (latest.status !== 'published') throw Error('作品已不可见')
      setPub(latest)
    }
    catch (e: any) { notify(e.message, 'error'); closePublication() }
  }
  async function like(work: any, c?: any) {
    const active = !(c || work).liked
    const result = await action(() => put('/community/' + work.id + '/like', { active, commentId: c?.id }), active ? '已点赞' : '已取消点赞')
    if (result && pub) await reloadDiscussion(work.id)
  }
  function likeButton(work: any, c?: any) {
    const item = c || work
    return <button className="reaction" aria-pressed={item.liked} disabled={busy} onClick={() => like(work, c)}
      aria-label={(item.liked ? '取消点赞' : '点赞') + (c ? '评论' : '作品')}><ThumbsUp size={14} />{item.likeCount}</button>
  }
  const owner = user.role === 'owner'
  async function loadReports() {
    try { setReports(await api('/community/reports')) }
    catch (e: any) { notify(e.message, 'error') }
  }
  async function moderate(id: string, decision: string) {
    if (decision === 'remove' && !window.confirm('下架后社区成员将无法查看该内容，确认处理？')) return
    if (await action(() => post('/community/reports/' + id, { decision }), '举报已处理')) await loadReports()
  }
  async function changeInvite(revoke: boolean) {
    const result = await action(() => post('/community/invite', { revoke }), revoke ? '邀请码已作废' : '邀请码已生成')
    if (result) setInvite(result.code || '')
  }
  useEffect(() => {
    if (filter === 'following') refresh().catch(e => notify(e.message, 'error'))
  }, [filter, refresh, notify])
  const cards = useMemo(() => {
    const official = scenes.filter(s => s.builtIn).map(s => ({ id: `local-${s.id}`, sourceId: s.id, kind: 'local', sceneKind: s.kind, title: s.name, summary: s.description, author: 'AI Commons', category: s.category, sourceVersion: s.version, scene: s, createdAt: '' }))
    return [...publications.filter(p => filter === 'mine' ? p.userId === user.id : p.status === 'published'), ...official].filter(p => (filter === 'all' || filter === 'mine' && p.userId === user.id || filter === 'following' && p.following || filter === 'favorites' && p.favorite || filter === p.kind || filter === 'scene' && p.kind === 'local') && (kind === 'all' || p.sceneKind === kind) && `${p.title}${p.summary}${p.author}`.toLowerCase().includes(query.trim().toLowerCase()))
  }, [scenes, publications, query, filter, kind, user.id])
  function run(scene: any) { navigate(scene.kind === 'debate' ? `/debate/new?scene=${scene.id}` : `/create/${scene.kind}?scene=${scene.id}`) }
  function openPublication(id: string) { setParams({ pub: id }) }
  async function action(fn: () => Promise<any>, message: string) {
    if (busy) return
    setBusy(true)
    try {
      const result = await fn()
      try {
        if (fn !== refresh) await refresh()
        window.dispatchEvent(new Event('inbox-change'))
        notify(message)
      } catch { notify(message + '，刷新失败，请手动刷新', 'error') }
      return result
    } catch (e: any) {
      notify(e.message, 'error')
    } finally { setBusy(false) }
  }
  return <div><PageTitle eyebrow="DISCOVER / SCENARIO ECOSYSTEM" title="发现场景与公开回放" description="官方模板可直接运行；公开内容是独立快照，Fork 保留来源、版本与许可，不携带原作者密钥或私人资料。" actions={<Link className="btn primary" to="/studio"><Upload size={16} />创作场景</Link>} />
    <Challenge works={publications} open={openPublication} />
    <div className="community-tools">
      <strong>共 {cards.length} 项</strong>
      <Link className="btn secondary" to={'/people/' + user.id}><User size={15} />我的主页</Link>
      <Directory />
      <button className="btn secondary" disabled={busy} onClick={() => action(refresh, '已刷新社区')}>刷新</button>
      <button className="btn secondary" onClick={loadReports}><Flag size={15} />{owner ? '举报管理' : '我的举报'}</button>
      {owner && <button className="btn secondary" onClick={() => setInvite('')}>邀请成员</button>}
    </div>
    <div className="toolbar community-search"><div className="search-box"><Search size={17} /><input placeholder="搜索场景、回放或作者" value={query} onChange={e => setQuery(e.target.value)} /></div><div className="segmented">{[['all','全部'],['following','关注动态'],['scene','场景'],['replay','回放'],['favorites','已收藏'],['mine','我的发布']].map(([v,l]) => <button className={filter === v ? 'active' : ''} onClick={() => setFilter(v)} key={v}>{l}</button>)}</div></div>
    <div className="discover-kind-filter">{[['all','全部用途'],['debate','辩论'],['interview','群面'],['design','设计'],['evolution','生物'],['society','社会']].map(([v,l]) => <button className={kind === v ? 'active' : ''} key={v} onClick={() => setKind(v)}>{l}</button>)}</div>
    {cards.length ? <div className="discover-grid">{cards.map(card => <article className="discover-card" key={card.id}><div className="discover-card-top"><span className={`scene-kind ${card.sceneKind}`}>{kindName[card.sceneKind]}</span><span>{card.kind === 'replay' ? '公开回放' : card.kind === 'local' ? '官方模板' : `v${card.sourceVersion}`}</span></div><h2>{card.title}</h2><p>{card.summary}</p><div className="discover-author">{card.userId ? <Link className="author-link" to={'/people/' + card.userId}><User size={13}/>{card.author}</Link> : <span><User size={13}/>{card.author}</span>}{card.createdAt && <time>{time(card.createdAt)}</time>}</div>{card.kind !== 'local' && <small className="community-count">{card.status === 'published' && likeButton(card)} {card.commentCount} 条评论 · {card.favoriteCount} 人收藏</small>}
      {card.status && card.status !== 'published' ? <strong>{card.status === 'removed' ? '已下架' : '已撤回'}</strong> : <div className="discover-card-actions">{card.kind === 'local' ? <><button className="btn acid" onClick={() => run(card.scene)}><Play size={15} />运行</button><button className="btn secondary" onClick={() => setScene(card.scene)}><Eye size={15} />详情</button></> : <button className="btn secondary" onClick={() => openPublication(card.id)}><Eye size={15} />打开{card.kind === 'scene' ? '场景' : '回放'}</button>}{card.kind !== 'replay' && <button className="icon-btn" disabled={busy} title="Fork 场景" onClick={() => action(() => post(card.kind === 'local' ? `/scenes/${card.sourceId}/fork` : `/community/${card.id}/fork`), '已创建独立 Fork，来源与许可已保留')}><GitFork size={16} /></button>}{card.kind !== 'local' && <button className={`icon-btn ${card.favorite ? 'favorite' : ''}`} disabled={busy} aria-pressed={!!card.favorite} title={card.favorite ? '取消收藏' : '收藏'} onClick={() => action(() => post(`/community/${card.id}/favorite`), card.favorite ? '已取消收藏' : '已收藏')}><Heart size={16} /></button>}</div>}{card.kind === 'local' && <button className="publish-link" onClick={() => { setPublish(card.scene); setConfirmed(false) }}><Upload size={13} />发布此规则版本</button>}</article>)}</div> : <Empty title={filter === 'following' ? '暂无匹配的关注动态' : '没有匹配内容'} text={filter === 'following' ? '通过社区成员或作品作者进入主页，关注后可在这里看到对方公开的作品。' : '调整搜索或用途筛选，也可以前往工坊发布一个场景。'} />}
    {scene && <Modal title={scene.name} onClose={() => setScene(null)} wide><div className="scene-detail-meta"><span className={`scene-kind ${scene.kind}`}>{kindName[scene.kind]}</span><span>规则 v{scene.version}</span><span>{scene.author}</span></div><p className="scene-detail-description">{scene.description}</p><div className="scene-detail-columns"><section><h3>角色</h3>{scene.roles.map((r: string) => <span className="detail-tag" key={r}>{r}</span>)}</section><section><h3>阶段</h3><ol>{scene.phases.map((p: string) => <li key={p}>{p}</li>)}</ol></section><section><h3>资源边界</h3><p>最大 {scene.budget.maxCalls} 次调用 · {scene.budget.maxMinutes} 分钟</p><h3>评分</h3>{scene.rubric.map((r: any) => <p key={r.id}>{r.name} {r.weight}%</p>)}</section></div><div className="privacy-note"><ShieldCheck size={17} /><p>试运行会锁定此版本；原始模板不会被修改。配置导出不含连接凭据。</p></div><div className="modal-actions"><button className="btn secondary" onClick={() => downloadText(`${scene.name}-v${scene.version}.json`, scene)}><Download size={15} />导出</button><button className="btn acid" onClick={() => run(scene)}><Play size={15} />使用此场景</button></div></Modal>}
    {publish && <Modal title="发布场景版本" onClose={() => setPublish(null)} wide><p className="modal-copy">公开发布的是独立规则快照。请确认你拥有发布权，并检查描述、规则与参考文本中不含私人信息。</p><div className="publish-preview"><b>{publish.name} · v{publish.version}</b><p>{publish.description}</p><pre>{JSON.stringify({ kind: publish.kind, roles: publish.roles, phases: publish.phases, rubric: publish.rubric, budget: publish.budget }, null, 2)}</pre></div><Field label="内容许可证"><select value={license} onChange={e => setLicense(e.target.value)}><option>CC-BY-4.0</option><option>CC0-1.0</option><option>MIT</option><option>unspecified</option></select></Field><label className="check-row"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />我已预览公开字段，确认不包含凭据、项目正文或未经授权材料</label><div className="modal-actions"><button className="btn secondary" onClick={() => setPublish(null)}>取消</button><button className="btn primary" disabled={!confirmed || busy} onClick={async () => { const result = await action(() => post('/community/publish-scene', { sceneId: publish.id, license, confirm: confirmed }), '场景版本已公开'); if (result) setPublish(null) }}>确认公开发布</button></div></Modal>}
    {pub && !report && <Modal title={pub.title} onClose={closePublication} wide><div className="scene-detail-meta"><span>{pub.kind === 'scene' ? '公开场景' : '脱敏回放'}</span><Link className="author-link" to={'/people/' + pub.userId}>{pub.author}</Link>{likeButton(pub)}<span>{pub.license}</span></div><p className="scene-detail-description">{pub.summary}</p>{pub.kind === 'scene' ? <div className="publish-preview"><pre>{JSON.stringify({ id: pub.content.id, version: pub.content.version, kind: pub.content.kind, roles: pub.content.roles, phases: pub.content.phases, budget: pub.content.budget, forkedFrom: pub.content.forkedFrom }, null, 2)}</pre></div> : <div className="public-replay"><div className="world-stat-grid"><div><small>事件</small><b>{pub.content.events.length}</b></div><div><small>调用</small><b>{pub.content.usage.calls}</b></div><div><small>规则</small><b>{pub.content.sceneVersion}</b></div></div>{pub.content.events.map((e: any) => <article key={e.id}><span>#{e.seq} · {e.type}</span><p>{e.payload.text || JSON.stringify(e.payload)}</p></article>)}</div>}<div className="community-comments"><h3><MessageSquare size={16} />讨论 {pub.comments?.length || 0}</h3>{pub.comments.map((c: any) => {
        const parent = byId.get(c.replyTo)
        return <div key={c.id} id={'comment-' + c.id} className={focusId === c.id ? 'focused-reply' : ''}>
          <Link className="author-link" to={'/people/' + c.userId}>{c.author}</Link>
          {c.replyTo && (parent ? <button className="quoted" onClick={() => { setFocusId(parent.id); document.getElementById('comment-' + parent.id)?.scrollIntoView({block:'center'}) }}>回复 {parent.author} · {parent.content.slice(0,80)}</button> : <small>原评论已不可见</small>)}
          <p>{c.content}</p>
          <div className="comment-controls"><time>{time(c.createdAt)}</time>{likeButton(pub,c)}
            <button className="reaction" onClick={() => { setReply(c); document.getElementById('compose')?.focus() }}><Reply size={14}/>回复</button>
            {c.userId === user.id ? <button className="reaction" disabled={busy} onClick={async () => {
              if (window.confirm('确认删除自己的评论？') && await action(() => api(`/community/${pub.id}/comments/${c.id}`, { method: 'DELETE' }), '评论已删除')) {
                if (reply?.id === c.id) setReply(null)
                await reloadDiscussion(pub.id)
              }
            }}>删除评论</button> : <button className="reaction" onClick={() => { setReport({ kind: 'comment', id: c.id }); setReason('') }}>举报评论</button>}
          </div>
        </div>
      })}
      {reply && <div className="comment-controls">正在回复 {reply.author}<button className="reaction" onClick={() => setReply(null)}>取消回复</button></div>}
      <form onSubmit={async e => {
        e.preventDefault()
        const created = await action(() => post(`/community/${pub.id}/comment`, { text: comment, replyTo: reply?.id }), reply ? '回复已发布' : '评论已发布')
        if (created) {
          setComment(''); setReply(null)
          await reloadDiscussion(pub.id); setFocusId(created.id)
        }
      }}><textarea id="compose" rows={2} maxLength={2000} value={comment} onChange={e => setComment(e.target.value)} placeholder="讨论规则、复用体验或回放细节" required /><button className="btn secondary" disabled={busy || !comment.trim()}>{reply ? '发表回复' : '发表评论'}</button></form></div><div className="modal-actions split"><button className="btn danger-ghost" onClick={() => { setReport(pub); setReason('') }}><Flag size={15} />举报</button><div>{pub.userId === user.id && pub.status === 'published' && <button className="btn secondary" onClick={async () => { if (window.confirm('确认撤回公开？已下载副本无法追回。') && await action(() => post(`/community/${pub.id}/withdraw`), '已撤回公开')) closePublication() }}>撤回公开</button>}{pub.kind === 'scene' && <button className="btn acid" onClick={async () => { if (await action(() => post(`/community/${pub.id}/fork`), 'Fork 已保存到我的工坊')) navigate('/studio') }}><GitFork size={15} />Fork 到我的工坊</button>}</div></div></Modal>}
    {report && <Modal title="举报公开内容" onClose={() => setReport(null)}><p className="modal-copy">举报会记录对象、原因和处理状态。私有项目正文不会进入举报内容。</p><Field label="举报原因"><textarea rows={5} maxLength={1500} value={reason} onChange={e => setReason(e.target.value)} placeholder="说明隐私、侵权、不安全内容或其他问题" required /></Field><div className="modal-actions"><button className="btn secondary" onClick={() => setReport(null)}>取消</button><button className="btn danger" disabled={busy || !reason.trim()} onClick={async () => { if (await action(() => post('/community/report', { targetType: report.kind === 'local' ? 'scene' : report.kind, targetId: report.id, reason }), '举报已提交')) setReport(null) }}>提交举报</button></div></Modal>}
    {invite !== null && <Modal title="邀请成员" onClose={() => setInvite(null)}>
      <p className="modal-copy">仅邀请可信成员。邀请码 24 小时内可用一次，重新生成会让旧码失效。请让对方在登录页选择「使用邀请码加入」。</p>
      {invite && <Field label="一次性邀请码"><input readOnly value={invite} onFocus={e => e.target.select()} /></Field>}
      <div className="modal-actions"><button className="btn secondary" disabled={busy} onClick={() => changeInvite(true)}>作废邀请码</button>
      <button className="btn primary" disabled={busy} onClick={() => changeInvite(false)}>生成邀请码</button></div>
    </Modal>}
    {reports && <Modal title={owner ? '举报管理' : '我的举报'} onClose={() => setReports(null)}>
      {!reports.length && <p className="modal-copy">暂无举报记录</p>}
      {reports.map(r => <article key={r.id} className="report-item">
        <strong>{r.title} · {({open:'待处理', removed:'已下架', dismissed:'已驳回', withdrawn:'已撤回'} as Record<string,string>)[r.status]}</strong>
        {r.excerpt && <blockquote>{r.excerpt}</blockquote>}
        <p>{r.reason}</p><small>{time(r.createdAt)}</small>
        <div className="modal-actions">
          {r.duelId && <Link className="btn secondary" to={'/duels/'+r.duelId}>查看擂台</Link>}
          {r.publicationId && <button className="btn secondary" onClick={() => { setReports(null); openPublication(r.publicationId) }}>查看原文</button>}
          {owner && r.status === 'open' && <>
            <button className="btn secondary" disabled={busy} onClick={() => moderate(r.id, 'dismiss')}>驳回</button>
            {r.targetType !== 'account' && <button className="btn danger" disabled={busy} onClick={() => moderate(r.id, 'remove')}>{r.targetType === 'comment' ? '下架评论' : r.targetType === 'duel' ? '下架擂台' : '下架作品'}</button>}
          </>}
        </div>
      </article>)}
    </Modal>}
    {busy && <div className="busy-indicator"><Spinner /></div>}
  </div>
}
