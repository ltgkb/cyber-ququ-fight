import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import {
  ArrowLeft, ArrowUpRight, Bug, Flame, History, Pencil, Plus, RotateCcw,
  Shuffle, Swords, Trash2, Trophy,
} from 'lucide-react'
import { api, patch, post, put } from '@/lib/api'
import { topics } from '@/lib/challenges'
import { time, useStore } from '@/store'
import { Empty, Field, Modal, PageTitle, Spinner } from '@/components/UI'
import './crickets.css'
import Radar, { ABILITY_DIMS } from '@/components/Radar'

/* ---------- 服务端数据形状（与协调者的 /api/crickets 对接） ---------- */

export type CricketStats = {
  wins: number; draws: number; losses: number; games: number
  winRate: number; streak: number; bestStreak: number
}
export type CricketHistoryItem = {
  runId: string; topic: string; result: 'win' | 'draw' | 'loss'
  delta: number; ratingAfter: number; opponentName: string
  weight?: number; capped?: boolean; at: string | number
}
export type Cricket = {
  id: string; userId: string; ownerName?: string; name: string
  personality: string; personalityLabel: string; motto: string; bio: string
  connectionId: string; color?: string; initial?: string
  status: 'idle' | 'fighting' | 'resting'; retired: boolean
  rating: number
  rank: { id: string; label: string; min: number; nextLabel?: string | null; nextMin?: number | null }
  stats: CricketStats; history?: CricketHistoryItem[]
  ability?: { values: Record<string, number>; games: number } | null
  createdAt?: string; lastMatchAt?: string | null
}
export type Personality = { id: string; label: string; tagline: string; style: string }
export type RankTier = { id: string; label: string; min: number }
type CricketBoard = {
  crickets: Cricket[]; ranking: Cricket[]
  personalities: Personality[]; ranks: RankTier[]
}

const MAX_CRICKETS = 5
const statusText: Record<Cricket['status'], string> = {
  idle: '空闲 · 可出战', fighting: '交锋中', resting: '休整中',
}
const resultText = { win: '胜', draw: '平', loss: '负' } as const
const chars = (s: string) => [...s].length
const pct = (v: number) => `${Math.round((v > 1 ? v : v * 100) * 10) / 10}%`
const streakText = (n: number) => (n > 0 ? `${n} 连胜` : n < 0 ? `${-n} 连败` : '—')
const stamp = (at?: string | number | null) =>
  at == null ? '尚未' : time(typeof at === 'number' ? new Date(at).toISOString() : at)
const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`)

function useCricketBoard() {
  const [board, setBoard] = useState<CricketBoard | null>(null)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    try {
      const data = await api<CricketBoard>('/crickets')
      setBoard({
        crickets: data.crickets ?? [], ranking: data.ranking ?? [],
        personalities: data.personalities ?? [], ranks: data.ranks ?? [],
      })
      setError('')
    } catch (e: any) { setError(e.message || '蛐蛐馆数据加载失败') }
  }, [])
  useEffect(() => {
    load()
    const onFocus = () => { if (!document.hidden) load() }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load])
  return { board, error, load }
}

/* ---------- 小部件 ---------- */

function Avatar({ cricket, size = 'md' }: { cricket: Cricket; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <span
      className={`ck-avatar ck-avatar-${size}${cricket.retired ? ' is-retired' : ''}`}
      style={{ background: cricket.color || 'var(--acid)' }}
      aria-hidden="true"
    >
      {cricket.initial || [...cricket.name][0] || '蛐'}
    </span>
  )
}

function StatusPill({ cricket }: { cricket: Cricket }) {
  if (cricket.retired) return <span className="ck-pill ck-pill-retired">已退役</span>
  return <span className={`ck-pill ck-pill-${cricket.status}`}>{statusText[cricket.status] || cricket.status}</span>
}

function RankBadge({ cricket }: { cricket: Cricket }) {
  return <span className="ck-rank-badge" title={`段位门槛 ${cricket.rank.min} 分`}>{cricket.rank.label}</span>
}

function RecordLine({ cricket }: { cricket: Cricket }) {
  const s = cricket.stats
  return (
    <span className="ck-record">
      <b className="ck-win">{s.wins} 胜</b> · {s.draws} 平 · <b className="ck-loss">{s.losses} 负</b>
      <span className="ck-record-sep">胜率 {s.games ? pct(s.winRate) : '—'}</span>
      {s.streak > 1 && <span className="ck-streak"><Flame size={13} />{s.streak} 连胜</span>}
      {s.streak < -1 && <span className="ck-streak is-cold">{-s.streak} 连败</span>}
    </span>
  )
}

/* ---------- 领养 / 编辑表单 ---------- */

type CricketDraft = { name: string; personality: string; motto: string; bio: string; connectionId: string }

function CricketForm({ personalities, initial, submitLabel, onSubmit, onClose }: {
  personalities: Personality[]
  initial: CricketDraft
  submitLabel: string
  onSubmit: (draft: CricketDraft) => Promise<void>
  onClose: () => void
}) {
  const { connections, notify } = useStore()
  const [draft, setDraft] = useState<CricketDraft>(initial)
  const [busy, setBusy] = useState(false)
  const set = (key: keyof CricketDraft, value: string) => setDraft(d => ({ ...d, [key]: value }))

  const nameLen = chars(draft.name.trim())
  const mottoLen = chars(draft.motto.trim())
  const bioLen = chars(draft.bio.trim())
  const problem =
    nameLen < 2 || nameLen > 12 ? '名字要 2–12 个字，叫得响才镇得住场。'
    : !draft.personality ? '先给它选一种性子。'
    : mottoLen > 30 ? '口头禅最多 30 个字，喊太长气势就散了。'
    : bioLen > 120 ? '简介最多 120 个字，留点悬念给对手。'
    : ''

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    if (problem) { notify(problem, 'error'); return }
    setBusy(true)
    try {
      await onSubmit({
        name: draft.name.trim(), personality: draft.personality,
        motto: draft.motto.trim(), bio: draft.bio.trim(),
        connectionId: draft.connectionId || 'mock',
      })
    } catch (err: any) { notify(err.message || '保存失败', 'error') }
    finally { setBusy(false) }
  }

  const connectionOptions = connections.some((c: any) => c.id === 'mock')
    ? connections
    : [{ id: 'mock', name: '本地 Mock', model: 'mock' }, ...connections]

  return (
    <form className="ck-form" onSubmit={submit}>
      <Field label="名字" hint={`${nameLen}/12 · 2–12 个字`}>
        <input autoFocus value={draft.name} maxLength={24} placeholder="例如：青头将军"
          onChange={e => set('name', e.target.value)} />
      </Field>
      <div className="ck-form-label">性子（决定它下场怎么说话）</div>
      {personalities.length ? (
        <div className="ck-personalities" role="radiogroup" aria-label="选择人格">
          {personalities.map(p => (
            <button type="button" key={p.id} role="radio" aria-checked={draft.personality === p.id}
              className={`ck-personality${draft.personality === p.id ? ' selected' : ''}`}
              onClick={() => set('personality', p.id)}>
              <b>{p.label}</b>
              <span>{p.tagline}</span>
              <small>{p.style}</small>
            </button>
          ))}
        </div>
      ) : <p className="ck-form-note">人格列表还没加载出来，稍后再试。</p>}
      <Field label="口头禅" hint={`${mottoLen}/30 · 开打前喊的那一句`}>
        <input value={draft.motto} maxLength={60} placeholder="例如：先声夺人，后发制人"
          onChange={e => set('motto', e.target.value)} />
      </Field>
      <Field label="简介" hint={`${bioLen}/120 · 它的来历与打法`}>
        <textarea rows={3} value={draft.bio} maxLength={240}
          placeholder="例如：专攻定义之争，喜欢把对手的例子拆开重组。"
          onChange={e => set('bio', e.target.value)} />
      </Field>
      <Field label="绑定连接" hint="它下场时用的模型；本地 Mock 免费，真实模型费用由连接持有人承担">
        <select value={draft.connectionId || 'mock'} onChange={e => set('connectionId', e.target.value)}>
          {connectionOptions.map((c: any) => (
            <option key={c.id} value={c.id}>
              {c.name}{c.model ? ` · ${c.model}` : ''}{c.id === 'mock' ? '（免费）' : ''}
            </option>
          ))}
        </select>
      </Field>
      {problem && draft.name && <p className="form-error" role="alert">{problem}</p>}
      <div className="modal-actions">
        <button type="button" className="btn secondary" disabled={busy} onClick={onClose}>取消</button>
        <button className="btn acid" disabled={busy || !!problem || !personalities.length}>
          {busy ? <Spinner label="入馆中" /> : submitLabel}
        </button>
      </div>
    </form>
  )
}

/* ---------- 派战 ---------- */

function DispatchModal({ cricket, board, onClose }: {
  cricket: Cricket; board: CricketBoard; onClose: () => void
}) {
  const { scenes, refresh, notify } = useStore()
  const navigate = useNavigate()
  const today = Math.floor(Date.now() / 86400000) % topics.length
  const [topicIndex, setTopicIndex] = useState(today)
  const [custom, setCustom] = useState(false)
  const [customTopic, setCustomTopic] = useState('')
  const [proPosition, setProPosition] = useState('')
  const [conPosition, setConPosition] = useState('')
  const [opponentId, setOpponentId] = useState('')
  const [busy, setBusy] = useState(false)

  const [topic, pro, con] = custom
    ? [customTopic.trim(), proPosition.trim() || '支持该命题成立', conPosition.trim() || '反对该命题成立']
    : topics[topicIndex]

  const opponents = useMemo(() => {
    const seen = new Set<string>([cricket.id])
    const list: Cricket[] = []
    for (const c of board.crickets) {
      if (seen.has(c.id) || c.retired || c.status === 'fighting') continue
      seen.add(c.id)
      list.push(c)
    }
    return list
  }, [board, cricket.id])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    if (custom && chars(topic) < 4) { notify('辩题至少 4 个字，得是个能吵起来的命题。', 'error'); return }
    const scene = scenes.find((s: any) => s.kind === 'debate')
    if (!scene) { notify('没找到辩论场景模板，暂时开不了场。', 'error'); return }
    setBusy(true)
    try {
      const run = await post('/runs', {
        sceneId: scene.id, topic, proPosition: pro, conPosition: con,
        mode: 'ai', cricketId: cricket.id,
        ...(opponentId ? { opponentCricketId: opponentId } : {}),
      })
      try {
        await post(`/runs/${run.id}/start`)
        notify(`「${cricket.name}」已下场，围观席给你留好了`)
      } catch (err: any) {
        notify(`对局已创建，但开赛失败：${err.message || '请到对局页重试'}`, 'error')
      }
      await refresh().catch(() => {})
      navigate(`/runs/${run.id}`)
    } catch (err: any) {
      notify(err.message || '派战失败', 'error')
      setBusy(false)
    }
  }

  return (
    <Modal title={`派「${cricket.name}」出战`} onClose={onClose} wide>
      <form className="ck-form" onSubmit={submit}>
        <div className="ck-dispatch-head">
          <Avatar cricket={cricket} />
          <div>
            <b>{cricket.name}</b> <RankBadge cricket={cricket} />
            <small>{cricket.personalityLabel} · {cricket.rating} 分 · 持正方</small>
          </div>
          {cricket.motto && <span className="ck-motto">「{cricket.motto}」</span>}
        </div>

        <div className="segmented ck-segmented" role="tablist" aria-label="辩题来源">
          <button type="button" role="tab" aria-selected={!custom} className={!custom ? 'active' : ''}
            onClick={() => setCustom(false)}>今日辩题</button>
          <button type="button" role="tab" aria-selected={custom} className={custom ? 'active' : ''}
            onClick={() => setCustom(true)}>自己出题</button>
        </div>

        {!custom ? (
          <div className="ck-topic-card">
            <span className="eyebrow">{topicIndex === today ? '今日辩题' : '题库辩题'} · {topicIndex + 1}/{topics.length}</span>
            <h3>{topic}</h3>
            <div className="ck-positions">
              <div className="pro"><b>正方 · {cricket.name}</b>{pro}</div>
              <div className="con"><b>反方</b>{con}</div>
            </div>
            <button type="button" className="author-link"
              onClick={() => setTopicIndex(i => (i + 1) % topics.length)}>
              <Shuffle size={14} />换一题
            </button>
          </div>
        ) : (
          <>
            <Field label="辩题" hint="一个可以从两面论证的命题">
              <textarea rows={2} value={customTopic} maxLength={120} autoFocus
                placeholder="例如：城市应该为流浪动物设立公共食堂"
                onChange={e => setCustomTopic(e.target.value)} />
            </Field>
            <div className="two-cols">
              <Field label="正方立场（选填）">
                <input value={proPosition} maxLength={120} placeholder="支持该命题成立"
                  onChange={e => setProPosition(e.target.value)} />
              </Field>
              <Field label="反方立场（选填）">
                <input value={conPosition} maxLength={120} placeholder="反对该命题成立"
                  onChange={e => setConPosition(e.target.value)} />
              </Field>
            </div>
          </>
        )}

        <Field label="对手蛐蛐" hint="不选则由系统安排对手；点名挑战，赢了涨分更痛快">
          <select value={opponentId} onChange={e => setOpponentId(e.target.value)}>
            <option value="">系统安排对手</option>
            {opponents.map(c => (
              <option key={c.id} value={c.id}>
                {c.name} · {c.rank.label} {c.rating} 分
                {board.crickets.some(mine => mine.id === c.id) ? '（我的）' : c.ownerName ? `（${c.ownerName}）` : ''}
              </option>
            ))}
          </select>
        </Field>

        <div className="modal-actions">
          <button type="button" className="btn secondary" disabled={busy} onClick={onClose}>再养养</button>
          <button className="btn acid" disabled={busy || (custom && chars(topic) < 4)}>
            {busy ? <Spinner label="开赛中" /> : <><Swords size={16} />开打</>}
          </button>
        </div>
      </form>
    </Modal>
  )
}

/* ---------- 卡片与榜单 ---------- */

function CricketCard({ cricket, busyKey, onDispatch, onEdit, onRemove, onRestore }: {
  cricket: Cricket
  busyKey: string
  onDispatch: (c: Cricket) => void
  onEdit: (c: Cricket) => void
  onRemove: (c: Cricket) => void
  onRestore: (c: Cricket) => void
}) {
  const busy = busyKey === cricket.id
  const canFight = !cricket.retired && cricket.status !== 'fighting'
  return (
    <article className={`ck-card${cricket.retired ? ' is-retired' : ''}`}>
      <div className="ck-card-head">
        <Avatar cricket={cricket} />
        <div className="ck-card-title">
          <Link to={`/crickets/${cricket.id}`} className="ck-card-name">{cricket.name}</Link>
          <small>{cricket.personalityLabel}</small>
        </div>
        <div className="ck-card-rating">
          <b>{cricket.rating}</b>
          <RankBadge cricket={cricket} />
        </div>
      </div>
      {cricket.motto && <p className="ck-motto">「{cricket.motto}」</p>}
      {cricket.bio && <p className="ck-bio">{cricket.bio}</p>}
      <div className="ck-card-meta">
        <RecordLine cricket={cricket} />
        <StatusPill cricket={cricket} />
      </div>
      <small className="ck-last-match">
        {cricket.stats.games ? `共 ${cricket.stats.games} 场 · 最近出战 ${stamp(cricket.lastMatchAt)}` : '还没下过场，首战等你发令'}
      </small>
      <div className="ck-card-actions">
        {cricket.retired ? (
          <button className="btn acid tiny" disabled={busy} onClick={() => onRestore(cricket)}>
            {busy ? <Spinner label="恢复中" /> : <><RotateCcw size={14} />恢复出战</>}
          </button>
        ) : (
          <button className="btn acid tiny" disabled={busy || !canFight}
            title={canFight ? undefined : cricket.status === 'fighting' ? '它正在场上交锋' : '休整中，缓一缓再战'}
            onClick={() => onDispatch(cricket)}>
            <Swords size={14} />派它出战
          </button>
        )}
        <Link className="btn secondary tiny" to={`/crickets/${cricket.id}`}>战绩</Link>
        <button className="btn ghost tiny" disabled={busy} onClick={() => onEdit(cricket)}>
          <Pencil size={14} />编辑
        </button>
        {!cricket.retired && (
          <button className="btn danger-ghost tiny" disabled={busy} onClick={() => onRemove(cricket)}>
            <Trash2 size={14} />{cricket.stats.games > 0 ? '退役' : '删除'}
          </button>
        )}
      </div>
    </article>
  )
}

function RankingPanel({ board, myId }: { board: CricketBoard; myId?: string }) {
  return (
    <aside className="ck-side">
      <section className="panel ck-ranking">
        <div className="panel-head">
          <div><span className="eyebrow">RANKING</span><h2><Trophy size={18} /> 蛐蛐榜</h2></div>
          <small>全站 Top 10</small>
        </div>
        {board.ranking.length ? board.ranking.slice(0, 10).map((c, i) => (
          <Link key={c.id} to={`/crickets/${c.id}`}
            className={`ck-rank-row${c.userId === myId ? ' is-mine' : ''}${i < 3 ? ' is-top' : ''}`}>
            <b className="ck-rank-no">{String(i + 1).padStart(2, '0')}</b>
            <Avatar cricket={c} size="sm" />
            <span className="ck-rank-main">
              <span className="ck-rank-name">{c.name}{c.userId === myId && <em>我的</em>}</span>
              <small>{c.ownerName ? `${c.ownerName} · ` : ''}{c.personalityLabel} · {c.stats.wins} 胜 {c.stats.draws} 平 {c.stats.losses} 负</small>
            </span>
            <span className="ck-rank-score"><b>{c.rating}</b><small>{c.rank.label}</small></span>
          </Link>
        )) : (
          <p className="ck-side-empty">榜上还空着。第一场结算之后，这里就会有名字——谁先打，谁先上榜。</p>
        )}
      </section>
      {board.ranks.length > 0 && (
        <section className="panel ck-ladder">
          <div className="panel-head"><div><span className="eyebrow">RANKS</span><h2>段位阶梯</h2></div></div>
          {[...board.ranks].sort((a, b) => b.min - a.min).map(r => (
            <div className="ck-ladder-row" key={r.id}><span>{r.label}</span><small>{r.min} 分起</small></div>
          ))}
          <p className="ck-side-note">赢强敌涨得多，输弱旅掉得狠。点名挑战榜上蛐蛐，是冲段最快的路。</p>
        </section>
      )}
    </aside>
  )
}

/* ---------- 列表页 ---------- */

export default function Crickets() {
  const { user, notify, hostedSettings, refresh } = useStore()
  const [hosted, setHosted] = useState<any>(null)
  useEffect(() => { if (hostedSettings) setHosted(hostedSettings) }, [hostedSettings])
  async function saveHosted(next: any) {
    setHosted(next)
    try { setHosted(await put('/hosted-settings', next)); await refresh(); notify('托管设置已保存') }
    catch (e: any) { notify(e.message, 'error') }
  }
  const { board, error, load } = useCricketBoard()
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Cricket | null>(null)
  const [dispatching, setDispatching] = useState<Cricket | null>(null)
  const [removing, setRemoving] = useState<Cricket | null>(null)
  const [busyKey, setBusyKey] = useState('')

  const mine = board?.crickets ?? []
  const active = mine.filter(c => !c.retired)
  const retired = mine.filter(c => c.retired)
  const full = active.length >= MAX_CRICKETS

  async function create(draft: CricketDraft) {
    const created = await post<Cricket>('/crickets', draft)
    setCreating(false)
    await load()
    notify(`「${created?.name || draft.name}」已入馆，先派它打一场热热身`)
  }

  async function saveEdit(draft: CricketDraft) {
    if (!editing) return
    await patch(`/crickets/${editing.id}`, draft)
    setEditing(null)
    await load()
    notify(`「${draft.name}」的档案已更新`)
  }

  async function remove() {
    if (!removing || busyKey) return
    setBusyKey(removing.id)
    try {
      const result = await api(`/crickets/${removing.id}`, { method: 'DELETE' })
      notify(result?.retired
        ? `「${removing.name}」已退役，战绩封存，随时可以恢复出战`
        : `「${removing.name}」已删除`)
      setRemoving(null)
      await load()
    } catch (e: any) { notify(e.message || '操作失败', 'error') }
    finally { setBusyKey('') }
  }

  async function restore(cricket: Cricket) {
    if (busyKey) return
    setBusyKey(cricket.id)
    try {
      await post(`/crickets/${cricket.id}/restore`)
      await load()
      notify(`「${cricket.name}」重出江湖，段位与战绩都在`)
    } catch (e: any) { notify(e.message || '恢复失败', 'error') }
    finally { setBusyKey('') }
  }

  const cardProps = {
    busyKey,
    onDispatch: setDispatching,
    onEdit: setEditing,
    onRemove: setRemoving,
    onRestore: restore,
  }

  return (
    <div className="ck-page">
      <PageTitle
        eyebrow="CRICKETS / AI 蛐蛐养成"
        title="我的蛐蛐馆"
        description="领养一只 AI 蛐蛐，给它起名、定性子、绑模型，再派它下场辩论。胜负涨落 rating，段位一路往上爬——养得好不好，榜上见分晓。"
        actions={
          <button className="btn acid" disabled={!board || full} onClick={() => setCreating(true)}
            title={full ? `在役上限 ${MAX_CRICKETS} 只` : undefined}>
            <Plus size={16} />领养新蛐蛐
          </button>
        }
      />

      {hosted && <section className="panel" style={{ padding: 18, margin: '0 0 16px' }} aria-label="托管出战设置">
        <h2 style={{ marginTop: 0 }}>异步托管出战（预留）</h2>
        <p style={{ color: 'var(--dim)', lineHeight: 1.7 }}>异步挑战玩法尚未开放，先把费用护栏设好：托管默认关闭，须你显式开启；挑战方买单——整场 token 算挑战方连接，托管方不花钱。每日场次上限是可选保护，防被频繁抽中打扰。</p>
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'end' }}>
          <label><input type="checkbox" checked={hosted.enabled} onChange={e => saveHosted({ ...hosted, enabled: e.target.checked })} /> 开启托管出战</label>
          <Field label="每日场次上限（可选保护，0=不限）"><input type="number" min={0} max={50} value={hosted.dailyMatchLimit}
            onChange={e => setHosted({ ...hosted, dailyMatchLimit: Number(e.target.value) })}
            onBlur={() => saveHosted(hosted)} /></Field>
          <Field label="我发起挑战的每日调用预算"><input type="number" min={0} max={5000} value={hosted.dailyChallengerCallLimit ?? 200}
            onChange={e => setHosted({ ...hosted, dailyChallengerCallLimit: Number(e.target.value) })}
            onBlur={() => saveHosted(hosted)} /></Field>
          <span>今日托管出战 {hosted.usedToday?.matches ?? 0} 场（不扣你的调用）· 我发起挑战已用 {hosted.usedToday?.challengerCalls ?? 0} 次调用</span>
          {hosted.paused && <b style={{ color: '#f76b15' }}>托管已暂停（{hosted.pausedReason}），重新开启可恢复</b>}
        </div>
      </section>}
      {!board && !error && <Spinner label="正在开馆" />}
      {error && !board && (
        <Empty icon={<Bug size={30} />} title="蛐蛐馆没打开" text={error}
          action={<button className="btn secondary" onClick={load}>重试</button>} />
      )}

      {board && (
        <div className="ck-layout">
          <main className="ck-main">
            <div className="ck-section-head">
              <h2>在役蛐蛐</h2>
              <small>{active.length}/{MAX_CRICKETS} 只{full ? ' · 馆里满员，先退役一只再领养' : ''}</small>
            </div>
            {active.length ? (
              <div className="ck-grid">
                {active.map(c => <CricketCard key={c.id} cricket={c} {...cardProps} />)}
              </div>
            ) : (
              <Empty
                icon={<Bug size={30} />}
                title="馆里还空着"
                text="领养你的第一只蛐蛐：起个响亮的名字，选一种性子，绑上模型，它就能替你下场辩论、冲段上榜。"
                action={<button className="btn acid" onClick={() => setCreating(true)}><Plus size={16} />领养第一只</button>}
              />
            )}

            {retired.length > 0 && (
              <>
                <div className="ck-section-head ck-section-retired">
                  <h2>退役封存</h2>
                  <small>战绩与段位保留，恢复即可再战</small>
                </div>
                <div className="ck-grid">
                  {retired.map(c => <CricketCard key={c.id} cricket={c} {...cardProps} />)}
                </div>
              </>
            )}
          </main>

          <RankingPanel board={board} myId={user?.id} />
        </div>
      )}

      {creating && board && (
        <Modal title="领养一只蛐蛐" onClose={() => setCreating(false)} wide>
          <CricketForm
            personalities={board.personalities}
            initial={{ name: '', personality: board.personalities[0]?.id || '', motto: '', bio: '', connectionId: 'mock' }}
            submitLabel="领养入馆"
            onSubmit={create}
            onClose={() => setCreating(false)}
          />
        </Modal>
      )}
      {editing && board && (
        <Modal title={`编辑「${editing.name}」`} onClose={() => setEditing(null)} wide>
          <CricketForm
            personalities={board.personalities}
            initial={{
              name: editing.name, personality: editing.personality,
              motto: editing.motto || '', bio: editing.bio || '',
              connectionId: editing.connectionId || 'mock',
            }}
            submitLabel="保存档案"
            onSubmit={saveEdit}
            onClose={() => setEditing(null)}
          />
        </Modal>
      )}
      {dispatching && board && (
        <DispatchModal cricket={dispatching} board={board} onClose={() => setDispatching(null)} />
      )}
      {removing && (
        <Modal title={removing.stats.games > 0 ? `让「${removing.name}」退役？` : `删除「${removing.name}」？`}
          onClose={() => setRemoving(null)}>
          <p className="modal-copy">
            {removing.stats.games > 0
              ? `它已经打了 ${removing.stats.games} 场（${removing.stats.wins} 胜 ${removing.stats.draws} 平 ${removing.stats.losses} 负，${removing.rating} 分）。退役后战绩与段位封存保留，不再占在役名额，之后随时可以恢复出战。`
              : '它还没有下过场，删除后不留记录。想好了再动手。'}
          </p>
          <div className="modal-actions">
            <button className="btn secondary" disabled={busyKey === removing.id} onClick={() => setRemoving(null)}>再想想</button>
            <button className="btn danger" disabled={busyKey === removing.id} onClick={remove}>
              {busyKey === removing.id ? <Spinner label="处理中" /> : removing.stats.games > 0 ? '确认退役' : '确认删除'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}

/* ---------- 详情页 ---------- */

function RatingChart({ history }: { history: CricketHistoryItem[] }) {
  const points = useMemo(
    () => [...history].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime()),
    [history],
  )
  if (!points.length) {
    return (
      <Empty icon={<History size={28} />} title="还没有走势"
        text="派它打完第一场，这里就会画出 rating 的起落。涨分的那条线，最好看。" />
    )
  }
  const W = 640, H = 220, PAD = { top: 18, right: 16, bottom: 26, left: 44 }
  const values = points.map(p => p.ratingAfter)
  const rawMin = Math.min(...values), rawMax = Math.max(...values)
  const span = Math.max(rawMax - rawMin, 40)
  const min = rawMin - span * 0.15, max = rawMax + span * 0.15
  const x = (i: number) => points.length === 1
    ? (PAD.left + W - PAD.right) / 2
    : PAD.left + (i / (points.length - 1)) * (W - PAD.left - PAD.right)
  const y = (v: number) => PAD.top + (1 - (v - min) / (max - min)) * (H - PAD.top - PAD.bottom)
  const line = points.map((p, i) => `${x(i)},${y(p.ratingAfter)}`).join(' ')
  const area = `${PAD.left},${H - PAD.bottom} ${line} ${x(points.length - 1)},${H - PAD.bottom}`
  const gridValues = [rawMin, Math.round((rawMin + rawMax) / 2), rawMax]
  return (
    <figure className="ck-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img"
        aria-label={`rating 走势，共 ${points.length} 场，最高 ${rawMax}，最低 ${rawMin}，最近 ${values[values.length - 1]}`}>
        {gridValues.map(v => (
          <g key={v}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} className="ck-chart-grid" />
            <text x={PAD.left - 8} y={y(v) + 4} textAnchor="end" className="ck-chart-label">{v}</text>
          </g>
        ))}
        {points.length > 1 && <polygon points={area} className="ck-chart-area" />}
        {points.length > 1 && <polyline points={line} className="ck-chart-line" />}
        {points.map((p, i) => (
          <circle key={`${p.runId}-${i}`} cx={x(i)} cy={y(p.ratingAfter)} r={i === points.length - 1 ? 4.5 : 3}
            className={`ck-chart-dot ck-chart-dot-${p.result}`}>
            <title>{`${stamp(p.at)} · ${resultText[p.result]} · ${signed(p.delta)} → ${p.ratingAfter} 分`}</title>
          </circle>
        ))}
        <text x={PAD.left} y={H - 6} className="ck-chart-label">{stamp(points[0].at)}</text>
        <text x={W - PAD.right} y={H - 6} textAnchor="end" className="ck-chart-label">
          {stamp(points[points.length - 1].at)} · 现 {values[values.length - 1]} 分
        </text>
      </svg>
      {points.length === 1 && <figcaption>首战已记下，再打几场，走势就成线了。</figcaption>}
    </figure>
  )
}

export function CricketDetail() {
  const { id } = useParams()
  const { user, notify } = useStore()
  const navigate = useNavigate()
  const { board, error, load } = useCricketBoard()
  const [editing, setEditing] = useState(false)
  const [dispatching, setDispatching] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [busy, setBusy] = useState(false)

  const cricket = board
    ? board.crickets.find(c => c.id === id) || board.ranking.find(c => c.id === id)
    : undefined
  const isMine = !!cricket && (cricket.userId === user?.id || board!.crickets.some(c => c.id === cricket.id))

  if (!board && !error) return <Spinner label="正在找这只蛐蛐" />
  if (error && !board) {
    return <Empty icon={<Bug size={30} />} title="蛐蛐馆没打开" text={error}
      action={<button className="btn secondary" onClick={load}>重试</button>} />
  }
  if (!cricket) {
    return <Empty icon={<Bug size={30} />} title="没找到这只蛐蛐"
      text="它可能已被删除，或不在当前实例的榜单上。"
      action={<Link className="btn secondary" to="/crickets">回蛐蛐馆</Link>} />
  }

  const { rank, stats } = cricket
  const history = cricket.history ?? []
  const recent = [...history]
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
    .slice(0, 10)
  const progress = rank.nextMin != null && rank.nextMin > rank.min
    ? Math.min(100, Math.max(0, ((cricket.rating - rank.min) / (rank.nextMin - rank.min)) * 100))
    : 100

  async function saveEdit(draft: CricketDraft) {
    await patch(`/crickets/${cricket!.id}`, draft)
    setEditing(false)
    await load()
    notify(`「${draft.name}」的档案已更新`)
  }

  async function remove() {
    if (busy) return
    setBusy(true)
    try {
      const result = await api(`/crickets/${cricket!.id}`, { method: 'DELETE' })
      setRemoving(false)
      if (result?.retired) {
        notify(`「${cricket!.name}」已退役，战绩封存`)
        await load()
      } else {
        notify(`「${cricket!.name}」已删除`)
        navigate('/crickets')
      }
    } catch (e: any) { notify(e.message || '操作失败', 'error') }
    finally { setBusy(false) }
  }

  async function restore() {
    if (busy) return
    setBusy(true)
    try {
      await post(`/crickets/${cricket!.id}/restore`)
      await load()
      notify(`「${cricket!.name}」重出江湖，段位与战绩都在`)
    } catch (e: any) { notify(e.message || '恢复失败', 'error') }
    finally { setBusy(false) }
  }

  return (
    <div className="ck-page ck-detail">
      <Link className="social-back" to="/crickets"><ArrowLeft size={15} />回蛐蛐馆</Link>

      <section className={`ck-hero${cricket.retired ? ' is-retired' : ''}`}>
        <Avatar cricket={cricket} size="lg" />
        <div className="ck-hero-main">
          <div className="ck-hero-title">
            <h1>{cricket.name}</h1>
            <RankBadge cricket={cricket} />
            <StatusPill cricket={cricket} />
          </div>
          <p className="ck-hero-sub">
            {cricket.personalityLabel}
            {cricket.ownerName && !isMine ? ` · 主人 ${cricket.ownerName}` : isMine ? ' · 我的蛐蛐' : ''}
            {cricket.createdAt ? ` · ${stamp(cricket.createdAt)} 入馆` : ''}
          </p>
          {cricket.motto && <p className="ck-motto ck-motto-lg">「{cricket.motto}」</p>}
          {cricket.bio && <p className="ck-bio">{cricket.bio}</p>}
          <div className="ck-progress-wrap">
            <div className="ck-progress-head">
              <span>{rank.label} · {cricket.rating} 分</span>
              <span>{rank.nextLabel && rank.nextMin != null
                ? `距「${rank.nextLabel}」还差 ${Math.max(0, rank.nextMin - cricket.rating)} 分`
                : '已登顶最高段位'}</span>
            </div>
            <div className="ck-progress" role="progressbar" aria-valuemin={rank.min}
              aria-valuemax={rank.nextMin ?? cricket.rating} aria-valuenow={cricket.rating}
              aria-label={`段位进度，当前 ${rank.label}`}>
              <i style={{ width: `${progress}%` }} />
            </div>
          </div>
        </div>
        <div className="ck-hero-rating">
          <b>{cricket.rating}</b>
          <small>RATING</small>
        </div>
      </section>

      {isMine && (
        <div className="ck-detail-actions">
          {cricket.retired ? (
            <button className="btn acid" disabled={busy} onClick={restore}>
              {busy ? <Spinner label="恢复中" /> : <><RotateCcw size={16} />恢复出战</>}
            </button>
          ) : (
            <button className="btn acid" disabled={busy || cricket.status === 'fighting'}
              title={cricket.status !== 'fighting' ? undefined : cricket.status === 'fighting' ? '它正在场上交锋' : '休整中，缓一缓再战'}
              onClick={() => setDispatching(true)}>
              <Swords size={16} />派它出战
            </button>
          )}
          <button className="btn secondary" disabled={busy} onClick={() => setEditing(true)}>
            <Pencil size={15} />编辑档案
          </button>
          {!cricket.retired && (
            <button className="btn danger-ghost" disabled={busy} onClick={() => setRemoving(true)}>
              <Trash2 size={15} />{stats.games > 0 ? '退役' : '删除'}
            </button>
          )}
        </div>
      )}

      <section className="ck-stats" aria-label="战绩统计">
        {[
          ['胜', stats.wins], ['平', stats.draws], ['负', stats.losses],
          ['总场次', stats.games],
          ['胜率', stats.games ? pct(stats.winRate) : '—'],
          ['当前势头', streakText(stats.streak)],
          ['最佳连胜', stats.bestStreak ? `${stats.bestStreak} 连胜` : '—'],
          ['最近出战', stamp(cricket.lastMatchAt)],
        ].map(([label, value]) => (
          <div key={label as string}><small>{label}</small><b>{value}</b></div>
        ))}
      </section>

      <section className="panel ck-panel" aria-label="六维能力评级">
        <div className="panel-head"><div><span className="eyebrow">ABILITY</span><h2>六维能力评级</h2></div>
        {cricket.ability && <small>已累计 {cricket.ability.games} 场 · EMA</small>}</div>
        {cricket.ability?.values ? <>
          <Radar series={[{ label: cricket.name, color: cricket.color || '#b6f09c', values: cricket.ability.values }]} />
          <div className="ck-stats">{ABILITY_DIMS.map(d => <div key={d.id}><small>{d.label}</small><b>{Math.round(cricket.ability!.values[d.id] ?? 0)}</b></div>)}</div>
          <p className="muted">裁判每场按立论/攻击/防御/逻辑/证据/应变给所在队打分，蛐蛐画像以 EMA 累计（首场直接取值，之后旧值×0.65+本场×0.35）。</p>
        </> : <Empty icon={<Bug size={28} />} title="还没有能力数据"
          text="派它打完第一场 4v4 辩论，裁判的六维评分就会在这里画出它的能力雷达图。没打过就不编造分数。" />}
      </section>

      <div className="ck-detail-grid">
        <section className="panel ck-panel">
          <div className="panel-head"><div><span className="eyebrow">RATING</span><h2>积分走势</h2></div></div>
          <RatingChart history={history} />
        </section>

        <section className="panel ck-panel">
          <div className="panel-head">
            <div><span className="eyebrow">HISTORY</span><h2>近 {recent.length} 场</h2></div>
            <small>点击看对局回放</small>
          </div>
          {recent.length ? recent.map((h, i) => (
            <Link key={`${h.runId}-${i}`} className="ck-history-row" to={`/runs/${h.runId}`}>
              <span className={`ck-result ck-result-${h.result}`}>{resultText[h.result]}</span>
              <span className="ck-history-main">
                <b>{h.topic}</b>
                <small>
                  对手 {h.opponentName || '系统对手'} · {stamp(h.at)}
                  {h.weight != null ? ` · 权重 ${h.weight}` : ''}
                  {h.capped ? ' · 积分已封顶' : ''}
                </small>
              </span>
              <span className="ck-history-delta">
                <b className={h.delta > 0 ? 'ck-win' : h.delta < 0 ? 'ck-loss' : ''}>{signed(h.delta)}</b>
                <small>{h.ratingAfter} 分</small>
              </span>
              <ArrowUpRight size={16} />
            </Link>
          )) : (
            <Empty icon={<History size={28} />} title="还没打过"
              text={isMine ? '首战的胜负、对手与积分变化都会记在这里。' : '这只蛐蛐的对局记录暂未公开到这里。'} />
          )}
        </section>
      </div>

      {editing && board && (
        <Modal title={`编辑「${cricket.name}」`} onClose={() => setEditing(false)} wide>
          <CricketForm
            personalities={board.personalities}
            initial={{
              name: cricket.name, personality: cricket.personality,
              motto: cricket.motto || '', bio: cricket.bio || '',
              connectionId: cricket.connectionId || 'mock',
            }}
            submitLabel="保存档案"
            onSubmit={saveEdit}
            onClose={() => setEditing(false)}
          />
        </Modal>
      )}
      {dispatching && board && (
        <DispatchModal cricket={cricket} board={board} onClose={() => setDispatching(false)} />
      )}
      {removing && (
        <Modal title={stats.games > 0 ? `让「${cricket.name}」退役？` : `删除「${cricket.name}」？`}
          onClose={() => setRemoving(false)}>
          <p className="modal-copy">
            {stats.games > 0
              ? `它已经打了 ${stats.games} 场（${stats.wins} 胜 ${stats.draws} 平 ${stats.losses} 负，${cricket.rating} 分）。退役后战绩与段位封存保留，之后随时可以恢复出战。`
              : '它还没有下过场，删除后不留记录。想好了再动手。'}
          </p>
          <div className="modal-actions">
            <button className="btn secondary" disabled={busy} onClick={() => setRemoving(false)}>再想想</button>
            <button className="btn danger" disabled={busy} onClick={remove}>
              {busy ? <Spinner label="处理中" /> : stats.games > 0 ? '确认退役' : '确认删除'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
