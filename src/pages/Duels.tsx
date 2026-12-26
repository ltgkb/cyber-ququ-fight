import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowUpRight, Clock3, RotateCw, Swords, Trophy, Users, Plus, Check } from 'lucide-react'
import { api, post, ApiError } from '@/lib/api'
import { topics } from '@/lib/challenges'
import { useStore } from '@/store'
import { Empty, Modal, Field, PageTitle, Spinner } from '@/components/UI'
import './duels.css'

type Side = 'pro' | 'con'
type Result = { highlights: number[]; pro: number; con: number; winner: Side | 'draw'; ranked: boolean; reason: string; proPoints: number; conPoints: number }
type Match = {
  id: string; topic: string; status: string; pro: string; con?: string; proName: string; conName?: string
  invitee?: string; turns: number; voteCount: number; minVotes?: number; myVote?: Side; minutes: number; deadline?: number
  createdAt: number; endedAt?: number; result?: Result
}
type Detail = Match & { speeches: {side: Side; text: string; at: number}[]; notes: Partial<Record<Side,string>> }
type Board = {matches: Match[]; ranking: {userId:string; name:string; points:number; games:number; wins:number; draws:number}[]}
type Member = {id:string; name:string}
const status: Record<string,string> = { open:'待应战', live:'交锋中', voting:'投票中', finished:'已完赛', declined:'已婉拒', cancelled:'已撤销', expired:'已超时' }
const rounds = ['立论','反驳','结辩']
const sides = ['pro','con'] as const
const labels = { pro:'正方', con:'反方' }
const stamp = (ms:number) => new Date(ms).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
const rules = '应战和每次发言限时 24 小时，超时终止。六次发言后，观众每人一票，投出后不可改。全员投完或到期结算。胜 3 分、平 1 分、负 0 分，投票开始时按成员总数固定最低票数，4 人及以下需 1 票，5 人需 2 票，6 人及以上需 3 票。按 UTC 结算日，同组每天仅首场达标且未下架的比赛计分。每人每天最多 12 分，封顶不影响对手。'
const involved = (d:Match, uid:string) => [d.pro,d.con,d.invitee].includes(uid)
const current = (d:Match) => d.turns % 2 ? 'con' : 'pro'
const active = (d:Match) => ['open','live','voting'].includes(d.status)

function useArena<T>(path:string) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState('')
  const version = useRef(0)
  const load = useCallback(async () => {
    const request = ++version.current
    try {
      const value = await api<T>(path)
      if (request === version.current) { setData(value); setError('') }
    } catch (e) {
      if (request !== version.current) return
      if (e instanceof ApiError && e.status === 404) setData(undefined)
      setError((e as Error).message)
    }
  }, [path])
  useEffect(() => {
    load()
    const poll = () => { if (!document.hidden) load() }
    const timer = window.setInterval(poll, 5000)
    window.addEventListener('focus',poll)
    return () => { ++version.current; clearInterval(timer); window.removeEventListener('focus',poll) }
  }, [load])
  return {data, load, error}
}

function Launch({close}: {close:()=>void}) {
  const {user,notify} = useStore(), navigate = useNavigate()
  const [params] = useSearchParams()
  const selected = params.has('topic') ? topics[Number(params.get('topic'))] : undefined
  const [topic, setTopic] = useState(selected?.[0] || params.get('again') || '')
  const [invitee,setInvitee] = useState(params.get('invite') || '')
  const [minutes,setMinutes] = useState(60), [busy,setBusy] = useState(false)
  const [members,setMembers] = useState<Member[]>()
  useEffect(() => {
    api('/community/members').then(setMembers).catch(e => notify(e.message,'error'))
  }, [notify])
  async function submit(e:React.FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      const result = await post('/duels',{topic,invitee,minutes})
      notify(invitee ? '挑战邀请已发送' : '已公开招募对手')
      navigate('/duels/' + result.id, { replace: true })
    } catch (e:any) { notify(e.message,'error') } finally { setBusy(false) }
  }
  return <Modal title="发起挑战" onClose={close}>
    <form className="duel-form" onSubmit={submit}>
      <Field label="自定义辩题"><textarea rows={3} value={topic} onChange={e=>setTopic(e.target.value)} minLength={4} maxLength={120} placeholder="写一个可以从两面论证的命题" required /></Field>
      <button type="button" className="author-link" onClick={()=>setTopic(topics[(topics.findIndex(t=>t[0]===topic)+1)%topics.length][0])}>从题库换一题 ↗</button>
      <Field label="邀请对手"><select value={invitee} onChange={e=>setInvitee(e.target.value)} disabled={!members}>
        <option value="">公开招募 · 先到先应战</option>
        {members?.filter(m=>m.id!==user.id).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
      </select></Field>
      <Field label="观众投票时长"><select value={minutes} onChange={e=>setMinutes(Number(e.target.value))}><option value="10">10 分钟</option><option value="60">1 小时</option><option value="1440">24 小时</option></select></Field>
      <p>你是正方，应战者为反方。定向邀请只限制应战资格，辩题、发言与复盘均向本社区公开。请勿填写私人信息。</p>
      <small>{rules}</small>
      <button className="btn acid" disabled={busy || topic.trim().length<4 || topic.length>120 || !!invitee && !members?.some(m=>m.id===invitee && m.id!==user.id)}><Swords size={16}/>{invitee ? '发送挑战邀请' : '发布公开挑战'}</button>
    </form>
  </Modal>
}

function State({match:d}:{match:Match}) {
  return <span className={'duel-state ' + d.status}>{status[d.status]}</span>
}
function ResultLabel({result:r}:{result:Result}) {
  return <>{r.pro + r.con === 0 ? '无票完赛' : r.winner === 'draw' ? '平局' : labels[r.winner] + '获胜'} · {r.pro} ∶ {r.con}</>
}
function Lobby() {
  const {user} = useStore(), [params,setParams] = useSearchParams()
  const {data,load,error} = useArena<Board>('/duels')
  const [filter,setFilter] = useState('all')
  const today = Math.floor(Date.now()/86400000)%topics.length
  const visible = data?.matches.filter(d => filter==='all' ? active(d) || d.status==='finished'
    : filter==='mine' ? involved(d,user.id) : filter==='invite' ? d.invitee===user.id && d.status==='open' : d.status===filter)
  const invitations = data?.matches.filter(d=>d.invitee===user.id && d.status==='open').length || 0
  useEffect(() => { if (window.location.hash === '#ranking') document.getElementById('ranking')?.scrollIntoView({ behavior: 'smooth' }) }, [data])
  return <>
    <PageTitle eyebrow="COMMUNITY / DUELS" title="社区擂台" description="三轮文字交锋，观众投票定胜负。选一个对手，或公开招募反方。" actions={<button className="btn acid" onClick={()=>setParams({new:'1'})}><Plus size={16}/>发起挑战</button>} />
    <div className="duel-layout"><div>
      <section className="challenge">
        <div className="challenge-top"><span><Swords size={16}/> 每日辩题</span><Link to={'/debate/new?challenge='+today}>AI 练习 ↗</Link></div>
        <h2>{topics[today][0]}</h2>
        <div className="challenge-foot"><p>立论　/　反驳　/　结辩</p><button className="btn secondary" onClick={()=>setParams({topic:String(today)})}>用此题开擂 <ArrowUpRight size={16}/></button></div>
      </section>
      <div className="duel-tabs">
        {[['all','全部'],['open','待应战'],['live','交锋中'],['voting','投票中'],['finished','赛后复盘'],['mine','我的'],['invite','邀请 ' + invitations]].map(([key,text])=>
          <button key={key} aria-pressed={filter===key} onClick={()=>setFilter(key)}>{text}</button>)}
        <button aria-label="刷新擂台" onClick={load}><RotateCw size={14}/></button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!data && !error ? <Spinner/> : visible?.length ? visible.map(d=>
        <Link className="duel-card" key={d.id} to={'/duels/'+d.id}>
          <div className="duel-line"><State match={d}/><small>{d.invitee===user.id && d.status==='open' ? '邀请你应战' : d.status==='live' ? rounds[Math.floor(d.turns/2)] + ' · ' + (d[current(d)]===user.id ? '轮到你了' : labels[current(d)]) : d.result ? <ResultLabel result={d.result}/> : d.status==='voting' ? d.voteCount+' 人已投 · 去投票 →' : d.invitee ? '定向邀请' : '公开挑战'}</small></div>
          <h3>{d.topic}</h3><div className="duel-line"><span className="duel-pro">{d.proName}</span><small>VS</small><span className="duel-con">{d.conName || '等待对手'}</span><ArrowUpRight size={16}/></div>
        </Link>) : !error && <Empty title="这里还没有对局" text="你可以自己出题，也可以选用每日辩题。" action={<button className="btn secondary" onClick={()=>setParams({new:'1'})}>我要出题</button>}/>}
    </div><aside className="duel-board" id="ranking">
      <h2><Trophy size={19}/> 积分排行榜</h2>
      <small>按总分、胜场排序 · 胜 / 平 / 负</small>
      {data?.ranking.length ? data.ranking.map((r,i)=><Link key={r.userId} to={'/people/'+r.userId} className="score-row">
        <b>{String(i+1).padStart(2,'0')}</b><div>{r.name}<small>{r.wins} / {r.draws} / {r.games-r.wins-r.draws}</small></div><strong>{r.points} 分</strong>
      </Link>) : <p>首场有效投票结算后，参赛双方将在这里上榜。</p>}
      <h3>赛制与积分</h3><p>{rules}</p>
    </aside></div>
    {(params.has('new') || params.has('topic') || params.has('invite')) && <Launch close={()=>setParams({}, {replace:true})}/>}
  </>
}

function Room({id}:{id:string}) {
  const {user,notify} = useStore(), navigate = useNavigate()
  const {data:d,load,error} = useArena<Detail>('/duels/'+id)
  const [busy,setBusy] = useState(false), [draft,setDraft] = useState('')
  const [round,setRound] = useState('')
  const [reason,setReason] = useState<string|null>(null)
  async function report() {
    if (!reason?.trim() || busy) return
    setBusy(true)
    try {
      await post('/community/report',{targetType:'duel',targetId:id,reason})
      setReason(null)
      notify('举报已提交，可在发现页查看进度')
    } catch (e:any) { notify(e.message,'error') } finally { setBusy(false) }
  }
  async function act(action:string, input:object = {}) {
    if (busy) return
    setBusy(true)
    try {
      await post('/duels/'+id+'/'+action,input)
      setDraft('')
      if (action==='remove') { navigate('/duels',{replace:true}); return }
      await load()
      window.dispatchEvent(new Event('inbox-change'))
    } catch (e:any) { notify(e.message,'error'); await load() }
    finally { setBusy(false) }
  }
  if (!d) return error ? <Empty title={error} text="请返回大厅查看其他对局。" action={<Link to="/duels">返回擂台</Link>}/> : <Spinner/>
  const side = d.pro===user.id ? 'pro' : d.con===user.id ? 'con' : null
  const playing = d.status==='live', voting = d.status==='voting'
  const canSpeak = playing && side===current(d)
  const review = d.result, canReview = review && side && !d.notes[side]
  const opponent = side==='pro' ? d.con : d.pro
  return <div className="duel-room">
    <div className="duel-line"><Link to="/duels" className="social-back">← 返回擂台</Link><button className="reaction" onClick={load}><RotateCw size={14}/>刷新对局</button></div>
    {error && <p role="alert">{error}</p>}
    <section className="duel-stage">
      <div className="duel-line"><State match={d}/><small>{d.deadline ? <><Clock3 size={13}/> {stamp(d.deadline)} 截止</> : d.endedAt && stamp(d.endedAt)}</small></div>
      <h1>{d.topic}</h1>
      <div className="duel-vs"><Link className="duel-pro" to={'/people/'+d.pro}>正方 · {d.proName}</Link><b>VS</b>
        {d.con || d.invitee ? <Link className="duel-con" to={'/people/'+(d.con || d.invitee)}>反方 · {d.conName}{!d.con && '（待确认）'}</Link> : <span>虚位以待</span>}
      </div>
      <div className="duel-progress">{[...rounds,'投票','复盘'].map((r,i)=><span key={r} className={review || (i<3 && d.turns>=i*2+2) || i===3 && voting || playing && Math.floor(d.turns/2)===i ? 'lit':''}>{r}</span>)}</div>
      {d.status==='open' && <>
        <p>应战后由正方先发言。比赛内容和赛后复盘在社区公开，投票限时 {d.minutes} 分钟。</p>
        <div className="duel-line">{side==='pro' ? <button disabled={busy} className="btn secondary" onClick={()=>act('cancel')}>撤销挑战</button>
          : !d.invitee || d.invitee===user.id ? <><button className="btn acid" disabled={busy} onClick={()=>act('accept')}>接受应战</button>
          {d.invitee && <button className="btn secondary" disabled={busy} onClick={()=>act('decline')}>婉拒邀请</button>}</> : <p>定向邀请中，开赛后可围观。</p>}</div>
      </>}
      {playing && <p>{rounds[Math.floor(d.turns/2)]} · {canSpeak ? '轮到你发言' : '等待'+labels[current(d)]+'发言'}　{d.turns}/6</p>}
      {voting && <p><Users size={15}/> 已有 {d.voteCount} 人投票 · {side ? '选手不参与投票' : d.myVote ? '你已投给'+labels[d.myVote] : '阅读下方交锋后投票'}{!side && !d.myVote && <> <a className="core-cta" href="#vote">直接去投票 ↓</a></>}</p>}
      {review && <div className="duel-verdict"><h2><ResultLabel result={review}/></h2>
        <p>{review.ranked ? '正方 +'+review.proPoints+' 分　反方 +'+review.conPoints+' 分' : review.reason+'，本场不计分'}</p>
        {review.pro + review.con > 0 && <div className="duel-meter"><i style={{width:(100*review.pro/(review.pro+review.con)||0)+'%'}}/></div>}
      </div>}
      {!active(d) && !review && <p>本场{status[d.status]}，不产生积分。</p>}
      <details><summary>查看赛制与计分规则</summary><p>{rules}</p></details>
    </section>
    {d.turns>0 && <h2>{review ? '赛后复盘' : '交锋记录'}</h2>}
    {rounds.map((round,i)=>d.turns>i*2 && <section className="duel-round" key={round}>
      <h3>0{i+1}　{round}　{review && !!review.highlights?.[i] && <small>{review.highlights[i]} 位观众标记为关键回合</small>}</h3>
      <div>{d.speeches.slice(i*2,i*2+2).map(s=><article key={s.side}>
        <div className="duel-line"><strong className={'duel-'+s.side}>{labels[s.side]} · {s.side==='pro'?d.proName:d.conName}</strong><small>{stamp(s.at)}</small></div><p>{s.text}</p>
      </article>)}</div>
    </section>)}
    {voting && d.minVotes != null && <p>本场至少需要 {d.minVotes} 票才计分，已收到 {d.voteCount} 票。</p>}
    {voting && !side && !d.myVote && <section className="duel-stage" id="vote">
      <h2>哪一方更有说服力？</h2><p>每人一票，投出后不可更改。结算前不展示双方票数。</p>
      <Field label="最有说服力的回合（选填）"><select value={round} onChange={e=>setRound(e.target.value)}>
        <option value="">不标记</option>{rounds.map((label,i)=><option key={label} value={i}>{label}</option>)}
      </select></Field>
      <div className="duel-line">{sides.map(s=><button className={'btn '+(s==='pro'?'acid':'secondary')} disabled={busy} key={s} onClick={()=>act('vote',{side:s,round:round==='' ? null : Number(round)})}>支持{labels[s]}</button>)}</div>
    </section>}
    {review && sides.map(s=>d.notes[s] && <section className="duel-card" key={s}><strong className={'duel-'+s}>{labels[s]}赛后手记</strong><p>{d.notes[s]}</p></section>)}
    {(canSpeak || canReview) && <form className="duel-form duel-stage" onSubmit={e=>{e.preventDefault(); act(canSpeak?'speak':'note',{turn:d.turns,text:draft})}}>
      <Field label={canSpeak ? rounds[Math.floor(d.turns/2)]+'发言' : '赛后手记'}><textarea rows={5} required maxLength={canSpeak?1500:800} value={draft} onChange={e=>setDraft(e.target.value)} placeholder={canSpeak ? '写下观点、理由与依据' : '最难回答的质疑是什么？再来一次会怎么说？'}/></Field>
      <small>提交后公开且不可修改 · {draft.length}/{canSpeak?1500:800}</small>
      <button disabled={busy || !draft.trim()} className="btn acid"><Check size={16}/>{canSpeak?'提交发言':'发布复盘'}</button>
    </form>}
    <div className="duel-line">
      {review && side && <Link className="btn secondary" to={'/duels?invite='+opponent+'&again='+encodeURIComponent(d.topic)}>再战一场</Link>}
      {review && !side && <><Link className="btn acid" to={'/duels?again='+encodeURIComponent(d.topic)}>我也开一擂</Link><Link className="btn secondary" to="/duels?new=1">换题开擂</Link></>}
      {user.role!=='owner' && <button disabled={busy} className="btn danger-ghost" onClick={()=>setReason('')}>举报擂台</button>}
      {reason!==null && <Modal title="举报擂台" onClose={()=>setReason(null)}>
        <Field label="举报原因"><textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={1500} rows={4}/></Field>
        <button className="btn danger" onClick={report} disabled={busy || !reason.trim()}>提交举报</button>
      </Modal>}
      {user.role==='owner' && <button disabled={busy} className="btn danger-ghost" onClick={()=>{if(window.confirm('确认下架整场擂台？内容与关联通知将隐藏，本场积分将从榜单取消。')) act('remove')}}>下架擂台</button>}
    </div>
  </div>
}

export default function Duels() {
  const {id} = useParams()
  return <div className="duels">{id ? <Room id={id}/> : <Lobby/>}</div>
}
