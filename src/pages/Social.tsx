import { topics } from '@/lib/challenges'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { Bell, CheckCheck, ArrowUpRight, Swords, Shuffle, ThumbsUp } from 'lucide-react'
import { api, patch, post, put } from '@/lib/api'
import { useStore, time } from '@/store'
import { Empty, PageTitle, Spinner, Modal } from '@/components/UI'
import Radar from '@/components/Radar'

type Member = { id: string; name: string }
type ProfileData = Member & {
  bio: string; followers: Member[]; following: Member[]; works: any[]
  followed: boolean; likes: number; createdAt: string; crickets?: any[]; achievements?: any[]
}
type Notice = {
  id: string; duelId?: string; actor: string; actorId: string; publicationId?: string; commentId?: string
  title?: string; excerpt?: string; type: string; createdAt: string; readAt?: string
}

export function MailLink() {
  const { user } = useStore()
  const [count, setCount] = useState(0)
  useEffect(() => {
    let active = true, version = 0
    async function check() {
      if (document.hidden) return
      const current = ++version
      try {
        const data = await api('/community/unread')
        if (active && current === version) setCount(data.count)
      } catch { /* Retry after focus or on the next interval. */ }
    }
    check()
    const timer = window.setInterval(check, 20000)
    window.addEventListener('inbox-change', check)
    window.addEventListener('focus', check)
    return () => {
      active = false
      clearInterval(timer)
      window.removeEventListener('inbox-change', check)
      window.removeEventListener('focus', check)
    }
  }, [user.id])
  return <Link className="mail-link" to="/inbox" aria-label={`消息通知，${count} 条未读`}><Bell size={18} /><span>消息通知</span>{count > 0 && <b>{count > 99 ? '99+' : count}</b>}</Link>
}

export function Directory() {
  const { user, notify } = useStore()
  const [members, setMembers] = useState<(Member & {bio:string; followed:boolean})[] | null>(null)
  const [query, setQuery] = useState('')
  async function open() {
    try {
      setQuery('')
      setMembers(await api('/community/members'))
    } catch (e: any) { notify(e.message, 'error') }
  }
  const list = members?.filter(m => m.name.toLowerCase().includes(query.trim().toLowerCase())) || []
  return <>
    <button className="btn secondary" onClick={open}>社区成员</button>
    {members && <Modal title="社区成员" onClose={() => setMembers(null)}>
      <input aria-label="搜索成员" placeholder="搜索成员名称" value={query} onChange={e => setQuery(e.target.value)} />
      {!list.length && <p className="modal-copy">没有匹配的成员</p>}
      {list.map(m => <Link key={m.id} className="social-row" to={'/people/' + m.id}>
        <div><strong>{m.name}</strong><small>{m.bio}</small></div>
        <small>{m.id === user.id ? '我' : m.followed ? '已关注' : '查看主页'}</small>
      </Link>)}
    </Modal>}
  </>
}

export function Profile() {
  const { id } = useParams()
  const { user, notify, refresh, logout } = useStore()
  const [profile, setProfile] = useState<ProfileData>()
  const [tab, setTab] = useState('works'), [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const path = '/community/profiles/' + id
  useEffect(() => {
    let live = true
    setTab('works'); setDraft(null); setError('')
    api(path).then(p => { if (live) setProfile(p) }).catch(e => { if (live) setError(e.message) })
    return () => { live = false }
  }, [path])
  if (error) return <Empty title={error} text="请检查主页地址" action={<Link to="/discover">返回社区</Link>} />
  if (!profile || profile.id !== id) return <Spinner />
  const isMe = user.id === id
  async function save() {
    if (!profile) return
    setBusy(true)
    try {
      if (isMe) {
        setProfile(await patch('/community/me', { bio: draft }))
        setDraft(null); notify('简介已更新')
      } else {
        await put(path + '/follow', { active: !profile.followed })
        setProfile(await api(path))
        await refresh()
      }
    } catch (e: any) { notify(e.message, 'error') } finally { setBusy(false) }
  }
  const people = tab === 'following' ? profile.following : profile.followers
  return <section className="social-page">
    <Link className="social-back" to="/discover">← 发现 / 社区</Link>
    <div className="profile-head">
      <div className="profile-initial">{Array.from(profile.name)[0]}</div>
      <div><h1>{profile.name}</h1><small>{profile.createdAt.slice(0,10)} 加入 · 作品获赞 {profile.likes}</small></div>
      {isMe ? <span style={{display:'flex',gap:8,flexWrap:'wrap'}}>
        <button className="btn secondary" onClick={() => setDraft(profile.bio)}>编辑简介</button>
        <button className="btn secondary" onClick={async () => {
          const currentPassword = window.prompt('输入当前密码'); if (!currentPassword) return
          const newPassword = window.prompt('输入新密码（10–128 个字符）'); if (!newPassword) return
          try { await post('/auth/change-password', { currentPassword, newPassword }); notify('密码已修改，其他设备已退出') }
          catch (e: any) { notify(e.message, 'error') }
        }}>修改密码</button>
        <button className="btn secondary" onClick={async () => {
          if (!window.confirm('退出所有设备上的登录？')) return
          try { await post('/auth/logout-all'); await logout() } catch (e: any) { notify(e.message, 'error') }
        }}>退出所有设备</button>
        <button className="btn secondary" onClick={() => void logout()}>退出登录</button>
      </span>
        : <button className={profile.followed ? 'btn secondary' : 'btn acid'} disabled={busy} onClick={save}>{profile.followed ? '取消关注' : '关注'}</button>}
      {!isMe && <Link className="author-link" style={{gridColumn:'1/-1'}} to={'/duels?invite='+profile.id}><Swords size={15}/>邀请应战</Link>}
      {draft === null ? <p>{profile.bio || '还没有填写个人简介'}</p> : <div className="bio-editor">
        <textarea aria-label="个人简介" rows={3} maxLength={160} value={draft} onChange={e => setDraft(e.target.value)} />
        <small>实例内可见 · {draft.length}/160</small>
        <button disabled={busy} className="btn secondary" onClick={() => setDraft(null)}>取消</button>
        <button disabled={busy} className="btn acid" onClick={save}>保存简介</button>
      </div>}
    </div>
    {(profile.achievements?.length ?? 0) > 0 && <section className="panel" style={{ padding: 18, margin: '18px 0' }}>
      <h2 style={{ marginTop: 0 }}>合作徽章</h2>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {(profile.achievements || []).map((a: any) => <div key={a.id} style={{ border: '1px solid #6b5a1e', background: '#211c0d', borderRadius: 8, padding: '10px 14px' }}>
          <b style={{ color: '#ffd43b' }}>🏆 {a.label}</b>
          <div><small>{a.description} · 获得 {a.count} 次 · 首次 {String(a.firstAt).slice(0, 10)}</small></div>
        </div>)}
      </div>
    </section>}
    {(profile.crickets?.length ?? 0) > 0 && <section className="panel" style={{ padding: 18, margin: '18px 0' }}>
      <h2 style={{ marginTop: 0 }}>{isMe ? '我的蛐蛐' : '他的蛐蛐'}</h2>
      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div style={{ flex: '1 1 260px', display: 'grid', gap: 8 }}>
          {profile.crickets!.map((c: any) => <Link key={c.id} className="social-row" to={`/crickets/${c.id}`}>
            <span><strong>{c.name}</strong><small> {c.personalityLabel} · {c.rank.label} · {c.rating} 分 · {c.stats.wins}胜/{c.stats.draws}平/{c.stats.losses}负</small></span>
            <ArrowUpRight size={18} /></Link>)}
          <small className="muted">雷达图为最高分蛐蛐的六维能力画像（EMA 累计）；辩位提示词仅本人可见，不在此展示。</small>
        </div>
        {profile.crickets![0]?.ability?.values
          ? <Radar series={[{ label: profile.crickets![0].name, color: profile.crickets![0].color || '#b6f09c', values: profile.crickets![0].ability.values }]} size={230} />
          : <Empty title="还没有能力数据" text="打完第一场 4v4 后，这里会出现六维雷达图。" />}
      </div>
    </section>}
    <div className="segmented">{[['works','公开作品',profile.works.length],['following','关注',profile.following.length],['followers','粉丝',profile.followers.length]].map(([key,label,n]) =>
      <button key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(String(key))}>{label} {n}</button>)}</div>
    {tab === 'works' ? profile.works.length ? profile.works.map(p => <Link key={p.id} className="social-row" to={'/discover?pub=' + p.id}>
      <div><strong>{p.title}</strong><small>{p.kind === 'scene' ? '场景' : '回放'} · {p.likeCount} 赞 · {p.commentCount} 条评论</small></div><ArrowUpRight size={18} />
    </Link>) : <Empty title="还没有公开作品" text="公开的场景和回放会展示在这里。" /> :
      people.length ? people.map(person => <Link key={person.id} className="social-row" to={'/people/' + person.id}>{person.name}<ArrowUpRight size={18}/></Link>) :
      <Empty title={tab === 'following' ? '暂未关注其他作者' : '暂时还没有粉丝'} text="从社区作品或评论点击作者名，即可访问主页。" />}
  </section>
}

const phrases: Record<string,string> = {
  duelInvite: '邀请你应战', duelAccept: '已应战，轮到你立论', duelDecline: '婉拒了挑战', duelCancel: '已撤销邀请',
  duelTurn: '已发言，轮到你了', duelVoting: '已进入观众投票', duelResult: '已出赛果，去复盘', duelExpired: '挑战已超时', duelNote: '提交了赛后复盘',
  follow: '关注了你', publish: '发布了新作品', comment: '评论了你的作品', reply: '回复了你', like: '赞了你的作品' }
export function Inbox() {
  const { notify } = useStore(), navigate = useNavigate()
  const [items, setItems] = useState<Notice[]>([]), [unreadOnly, setUnreadOnly] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    async function load() {
      if (document.hidden) return
      try {
        const list = await api('/community/inbox')
        if (active) { setError(''); setItems(list); window.dispatchEvent(new Event('inbox-change')) }
      } catch (e: any) { if (active) setError(e.message) }
      finally { if (active) setLoading(false) }
    }
    load()
    const timer = setInterval(load, 20000)
    window.addEventListener('focus', load)
    return () => { active = false; clearInterval(timer); window.removeEventListener('focus', load) }
  }, [notify])
  const unread = items.filter(n => !n.readAt), list = unreadOnly ? unread : items
  async function read(item?: Notice) {
    const ids = item ? [item.id] : unread.map(n => n.id)
    try {
      if (!item?.readAt) await post('/community/read', { ids })
      setItems(old => old.map(n => ids.includes(n.id) ? { ...n, readAt: 'read' } : n))
      window.dispatchEvent(new Event('inbox-change'))
      if (item) navigate(item.duelId ? '/duels/' + item.duelId : item.publicationId ? '/discover?pub=' + item.publicationId + (item.commentId ? '&comment=' + item.commentId : '') : '/people/' + item.actorId)
    } catch (e: any) { notify(e.message, 'error') }
  }
  return <section className="social-page">
    <PageTitle eyebrow="COMMUNITY / INBOX" title="消息通知" description={`${unread.length} 条未读 · 打开消息查看原文`} actions={<button className="btn secondary" disabled={!unread.length} onClick={() => read()}><CheckCheck size={16}/>全部已读</button>} />
    <div className="segmented"><button className={!unreadOnly ? 'active' : ''} onClick={() => setUnreadOnly(false)}>全部</button><button className={unreadOnly ? 'active' : ''} onClick={() => setUnreadOnly(true)}>未读</button></div>
    {error && <p role="alert">消息加载失败，稍后自动重试。{error}</p>}
    {loading ? <Spinner/> : error && !items.length ? null : !list.length ? <Empty title={unreadOnly ? '消息都读完了' : '暂无消息'} text="关注、点赞、评论、回复和关注作者的新作品会出现在这里。" action={<Link to="/discover" className="btn secondary">去社区看看</Link>} /> :
      list.map(n => <button key={n.id} className={'social-row ' + (!n.readAt ? 'is-new' : '')} onClick={() => read(n)}>
        <div><strong>{n.actor} {n.type === 'like' && n.commentId ? '赞了你的评论' : phrases[n.type]}</strong>
          {n.title && <small>《{n.title}》</small>}{n.excerpt && <p>{n.excerpt}</p>}</div><small>{time(n.createdAt)}</small>
      </button>)}
  </section>
}

export function Challenge({ works, open }: { works: any[]; open: (id:string) => void }) {
  const today = Math.floor(Date.now() / 86400000) % topics.length
  const [params] = useSearchParams()
  const selected = Number(params.get('challenge'))
  const fromRun = params.has('challenge') && !!topics[selected]
  const [index, change] = useState(fromRun ? selected : today)
  const matches = works.filter(w => w.status === 'published' && w.kind === 'replay' && w.sceneKind === 'debate' && w.debateTopic === topics[index][0])
    .sort((a,b) => b.likeCount - a.likeCount)
  return <section className="challenge">
    <div className="challenge-top"><Link to="/duels" className="author-link">社区擂台 ↗</Link><span><Swords size={16}/> {index === today ? '每日辩题' : '灵感题库'} · 0{index + 1} / 0{topics.length}</span>
      <button onClick={() => change((index + 1) % topics.length)}><Shuffle size={14}/> 换一题</button></div>
    <h2>{topics[index][0]}</h2>
    <div className="challenge-foot"><p>邀人打三轮文字辩论，或用 AI 练习后公开回放。</p><Link className="btn acid" to={'/duels?topic=' + index}>用此题开擂 <Swords size={16}/></Link><Link className="btn secondary" to={'/debate/new?challenge=' + index}>AI 练习 <ArrowUpRight size={16}/></Link></div>
    {matches.length > 0 && <details open={fromRun || undefined}><summary>同题榜 · {matches.length} 场公开回放</summary>
      {matches.map((w,i) => <button key={w.id} onClick={() => open(w.id)}>#{i+1}　{w.author} · {time(w.createdAt)} <ThumbsUp size={13}/> {w.likeCount}</button>)}</details>}
  </section>
}
