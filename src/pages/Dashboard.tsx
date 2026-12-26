import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { ArrowUpRight, Swords, Trophy, Compass, BriefcaseBusiness, Palette, Dna, Users, KeyRound, Bot, Vote, CircleHelp, X } from 'lucide-react'
import { useStore, time } from '@/store'
import { api, post } from '@/lib/api'
import { topics } from '@/lib/challenges'
import { Status, Empty, Spinner } from '@/components/UI'

type Match = {
  id: string; topic: string; status: string; pro: string; con?: string; proName: string; conName?: string
  invitee?: string; turns: number; voteCount: number; myVote?: string
}
type Board = { matches: Match[]; ranking: { userId: string; name: string; points: number; games: number; wins: number; draws: number }[] }
const statusText: Record<string, string> = { open: '待应战', live: '交锋中', voting: '投票中', finished: '已完赛' }
const rounds = ['立论', '反驳', '结辩']
const ONBOARD_KEY = 'commons-core-onboarding-v1'

export default function Dashboard() {
  const { user, runs, scenes, refresh, notify, crickets = [], cricketRanking = [] } = useStore(), navigate = useNavigate()
  const [board, setBoard] = useState<Board | null>(null)
  const [boardError, setBoardError] = useState('')
  const [busy, setBusy] = useState(false)
  const myCrickets = (crickets as any[]).filter(c => !c.retired)
  const [cricketId, setCricketId] = useState('')
  const [onboard, setOnboard] = useState(() => { try { return !localStorage.getItem(ONBOARD_KEY) } catch { return false } })
  const today = Math.floor(Date.now() / 86400000) % topics.length
  const [topic, proPosition, conPosition] = topics[today]

  const load = useCallback(async () => {
    try { setBoard(await api<Board>('/duels')); setBoardError('') }
    catch (e: any) { setBoardError(e.message || '擂台数据加载失败') }
  }, [])
  useEffect(() => { load() }, [load])

  function dismissOnboard() {
    setOnboard(false)
    try { localStorage.setItem(ONBOARD_KEY, '1') } catch { /* private mode */ }
  }

  async function quickAiDebate() {
    if (busy) return
    const scene = scenes.find((s: any) => s.kind === 'debate')
    setBusy(true)
    try {
      const run = await post('/runs', {
        sceneId: scene?.id, topic, proPosition, conPosition, mode: 'ai',
        maxCalls: 20, maxMinutes: 40, connections: { pro: 'mock', con: 'mock', judge: 'mock' },
        ...(cricketId ? { cricketId } : {}),
      })
      await post(`/runs/${run.id}/start`)
      await refresh()
      notify(cricketId ? '你的蛐蛐已下场，完赛自动结算战绩' : 'AI 已下场，本地 Mock 免费开打')
      navigate(`/runs/${run.id}`)
    } catch (e: any) { notify(e.message, 'error') } finally { setBusy(false) }
  }

  const matches = board?.matches ?? []
  const active = matches.filter(m => ['open', 'live', 'voting'].includes(m.status))
  const myTurn = (m: Match) => m.status === 'live' && (m.turns % 2 ? m.con : m.pro) === user.id
  const todos = matches.filter(m =>
    (m.status === 'open' && m.invitee === user.id) || myTurn(m) ||
    (m.status === 'voting' && m.pro !== user.id && m.con !== user.id && !m.myVote))
  const todoLabel = (m: Match) => m.status === 'open' ? '邀请你应战' : myTurn(m) ? '轮到你发言' : '等你投票'
  const recentRuns = runs.slice(0, 3)

  const matchCard = (m: Match, cta?: string) =>
    <Link className="core-match" key={m.id} to={`/duels/${m.id}`}>
      <div className="duel-line"><span className={`duel-state ${m.status}`}>{statusText[m.status]}</span>
        <small>{m.status === 'voting' ? `${m.voteCount} 人已投` : m.status === 'live' ? `${rounds[Math.floor(m.turns / 2)]} · ${m.turns}/6` : m.invitee ? '定向邀请' : '公开招募'}</small>
        {cta && <small className="core-cta">{cta} →</small>}</div>
      <h3>{m.topic}</h3>
      <div className="duel-line"><span className="duel-pro">{m.proName}</span><small>VS</small><span className="duel-con">{m.conName || '等待对手'}</span></div>
    </Link>

  return <div className="core-home">
    <section className="core-hero">
      <span className="eyebrow">今日辩题 · 赛博斗蛐蛐</span>
      <h1>{topic}</h1>
      <div className="core-positions">
        <div className="pro"><b>正方</b>{proPosition}</div>
        <div className="vs">VS</div>
        <div className="con"><b>反方</b>{conPosition}</div>
      </div>
      <div className="core-actions">
        <Link className="btn acid" to={`/duels?topic=${today}`}><Swords size={17} />用此题开擂</Link>
        <button className="btn primary" disabled={busy} onClick={quickAiDebate}>{busy ? <Spinner label="开赛中" /> : <><Bot size={17} />AI 立刻打一场</>}</button>
        <Link className="btn ghost" to="/duels"><Vote size={17} />围观 / 投票</Link>
        {myCrickets.length > 0
          ? <label className="core-cricket-pick">派蛐蛐出战
              <select aria-label="选择出战蛐蛐" value={cricketId} onChange={e => setCricketId(e.target.value)}>
                <option value="">不派蛐蛐（无名 AI）</option>
                {myCrickets.map((c: any) => <option key={c.id} value={c.id} disabled={c.status === 'fighting'}>
                  {c.name} · {c.personalityLabel} · {c.rank.label} {c.rating}{c.status === 'fighting' ? '（出战中）' : ''}</option>)}
              </select></label>
          : <Link className="btn ghost" to="/crickets">领养第一只蛐蛐</Link>}
        <small>AI 场用本地 Mock，免 Key、免费用；开擂是真人三轮交锋，观众投票定胜负。</small>
      </div>
    </section>

    {onboard && <section aria-label="新手引导">
      <div className="panel-head"><div><span className="eyebrow">30 秒上手</span><h2>斗蛐蛐就三步</h2></div>
        <button className="icon-btn" aria-label="跳过引导" onClick={dismissOnboard}><X size={16} /></button></div>
      <div className="onboard">
        <section><span>01 选辩题</span><h3>今日辩题或自己出题</h3><p>点「用此题开擂」公开招募对手，或定向邀请社区成员；只想看 AI 打，点「AI 立刻打一场」。</p></section>
        <section><span>02 下场或围观</span><h3>立论 / 反驳 / 结辩</h3><p>真人擂台每轮限时 24 小时，不用守着打完；没下场也能全程围观交锋记录。</p></section>
        <section><span>03 投票上榜</span><h3>观众定胜负</h3><p>六次发言后观众每人一票，胜 3 分、平 1 分。赛后复盘、再战一场，循环就转起来了。</p></section>
      </div>
    </section>}

    {todos.length > 0 && <section className="panel core-todo">
      <div className="panel-head"><div><span className="eyebrow">轮到你了</span><h2>待你处理 · {todos.length}</h2></div><Link to="/duels">去擂台<ArrowUpRight size={16} /></Link></div>
      <div className="core-list">{todos.slice(0, 4).map(m => matchCard(m, todoLabel(m)))}</div>
    </section>}

    <div className="core-grid">
      <section className="panel">
        <div className="panel-head"><div><span className="eyebrow">LIVE ARENA</span><h2>正在打的擂台</h2></div><Link to="/duels">全部对局<ArrowUpRight size={16} /></Link></div>
        {boardError ? <div className="core-empty"><b>擂台数据没加载出来</b>{boardError}<br /><button className="btn secondary" onClick={load}>重试</button></div>
          : !board ? <Spinner />
          : active.length ? <div className="core-list">{active.slice(0, 5).map(m =>
              matchCard(m, m.status === 'voting' ? '去投票' : m.status === 'open' && !m.invitee ? '可应战' : undefined))}</div>
          : <div className="core-empty"><b>还没有擂台</b>第一场由你开：用今日辩题公开招募，或让 AI 先打一场热热场。<br />
              <Link className="btn acid" to={`/duels?topic=${today}`}>发起第一场</Link></div>}
        {recentRuns.length > 0 && <>
          <div className="panel-head" style={{ marginTop: 22 }}><div><span className="eyebrow">AI RUNS</span><h2>最近 AI 对局</h2></div><Link to="/arena">查看全部<ArrowUpRight size={16} /></Link></div>
          <div className="run-list">{recentRuns.map((run: any) =>
            <button className="run-row" key={run.id} onClick={() => navigate(`/runs/${run.id}`)}>
              <span className="run-icon"><Swords size={19} /></span>
              <span className="run-main"><b>{run.topic}</b><small>{run.sceneName} · {time(run.createdAt)}</small></span>
              <Status value={run.status} />
            </button>)}</div>
        </>}
      </section>

      <aside className="panel">
        <div className="panel-head"><div><span className="eyebrow">RANKING</span><h2><Trophy size={18} /> 积分榜</h2></div><Link to="/duels#ranking">完整榜单<ArrowUpRight size={16} /></Link></div>
        {board?.ranking.length ? <div className="core-rank">{board.ranking.slice(0, 5).map((r, i) =>
          <Link key={r.userId} to={`/people/${r.userId}`} className="score-row">
            <b>{String(i + 1).padStart(2, '0')}</b>
            <div>{r.name}<small>{r.wins} 胜 / {r.draws} 平 / {r.games - r.wins - r.draws} 负</small></div>
            <strong>{r.points} 分</strong>
          </Link>)}</div>
          : <p style={{ color: 'var(--muted)', fontSize: 14 }}>首场有效投票结算后，参赛双方将在这里上榜。胜 3 分、平 1 分、负 0 分。</p>}
        <div className="panel-head" style={{ marginTop: 22 }}><h2>蛐蛐榜</h2><Link to="/crickets">我的蛐蛐<ArrowUpRight size={16} /></Link></div>
        {(cricketRanking as any[]).length ? <div className="core-rank">{(cricketRanking as any[]).slice(0, 5).map((c: any, i: number) =>
          <Link key={c.id} to={`/crickets/${c.id}`} className="score-row">
            <b>{String(i + 1).padStart(2, '0')}</b>
            <div>{c.name}<small>{c.personalityLabel} · {c.rank.label} · 主人 {c.ownerName}</small></div>
            <strong>{c.rating}</strong>
          </Link>)}</div>
          : <p style={{ color: 'var(--muted)', fontSize: 14 }}>还没有蛐蛐上榜。领养一只、派它打一场，战绩与段位就从这里开始。</p>}
        <div className="panel-head" style={{ marginTop: 22 }}><h2>快速入口</h2></div>
        <Link to="/duels?new=1" className="quick-link"><span className="quick-num">01</span><span><b>自己出题开擂</b><small>公开招募或定向邀请</small></span><ArrowUpRight /></Link>
        <Link to="/debate/new" className="quick-link"><span className="quick-num">02</span><span><b>配置 AI 辩论</b><small>选模型、真人占席、预算</small></span><ArrowUpRight /></Link>
        <Link to="/discover" className="quick-link"><span className="quick-num">03</span><span><b>发现 / 社区</b><small>公开回放、每日辩题榜</small></span><ArrowUpRight /></Link>
        {!onboard && <button className="quick-link" style={{ width: '100%', textAlign: 'left', background: 'none', border: 0, cursor: 'pointer' }} onClick={() => setOnboard(true)}>
          <span className="quick-num"><CircleHelp size={15} /></span><span><b>玩法说明</b><small>三步看懂斗蛐蛐</small></span><ArrowUpRight /></button>}
      </aside>
    </div>

    <section className="feature-launchpad" aria-label="实验室">
      <div className="launchpad-head"><div><span className="eyebrow">LAB / 实验室</span><h2>更多玩法，慢慢探索</h2></div></div>
      <div className="launchpad-grid">
        <Link to="/create/interview" className="launch-card interview"><BriefcaseBusiness /><span><b>赛博群面</b><small>1 真人 + 5 AI · 行为复盘</small></span><ArrowUpRight /></Link>
        <Link to="/create/design" className="launch-card design"><Palette /><span><b>盲评设计竞赛</b><small>独立创作 · 匿名评审 · 投票</small></span><ArrowUpRight /></Link>
        <Link to="/create/evolution" className="launch-card evolution"><Dna /><span><b>生物进化</b><small>种群、资源、世代与随机种子</small></span><ArrowUpRight /></Link>
        <Link to="/create/society" className="launch-card society"><Users /><span><b>社会实验</b><small>协作、交易、组织与守恒账本</small></span><ArrowUpRight /></Link>
        <Link to="/projects" className="launch-card projects"><KeyRound /><span><b>项目 + MCP / CLI</b><small>版本交接、Scoped Token、外部提案</small></span><ArrowUpRight /></Link>
        <Link to="/discover" className="launch-card discover"><Compass /><span><b>发现 / 社区</b><small>公开场景、回放、Fork、评论</small></span><ArrowUpRight /></Link>
      </div>
    </section>
    {runs.length === 0 && matches.length === 0 && !boardError && board &&
      <Empty icon={<Swords size={30} />} title="新实例，从第一场开始" text="不用配置任何 Key：AI 立刻打一场看流程，或用今日辩题开擂等社区成员应战。" />}
  </div>
}
