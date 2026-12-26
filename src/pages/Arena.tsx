import { topics } from '@/lib/challenges'
import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Plus, Search, Swords, ArrowRight, SlidersHorizontal, Bot, User, Users, Clock3, Coins, ShieldCheck } from 'lucide-react'
import { useStore, time } from '@/store'
import { PageTitle, Status, Empty, Field, Spinner } from '@/components/UI'
import { post, put } from '@/lib/api'

export function Arena() {
  const { runs } = useStore(), [query, setQuery] = useState(''), [filter, setFilter] = useState('all')
  const list = runs.filter(r => r.topic.includes(query) && (filter === 'all' || r.status === filter))
  return <div><PageTitle eyebrow="ARENA / 竞技场" title="对局与回放" description="每一场都有独立运行 ID、锁定规则、模型配置和完整事件流。" actions={<><Link to="/coop" className="btn secondary"><Users size={17} />合作打机器人</Link><Link to="/debate/new" className="btn primary"><Plus size={17} />创建对局</Link></>} />
    <div className="toolbar"><div className="search-box"><Search size={17} /><input placeholder="搜索辩题或运行记录" value={query} onChange={e => setQuery(e.target.value)} /></div><div className="segmented">{[['all','全部'],['running','进行中'],['completed','已完成'],['failed','异常']].map(([v,l]) => <button className={filter === v ? 'active' : ''} onClick={() => setFilter(v)} key={v}>{l}</button>)}</div></div>
    {list.length ? <div className="arena-cards">{list.map(run => <Link to={`/runs/${run.id}`} className="arena-card" key={run.id}><div className="arena-card-top"><span className="run-id">{run.id}</span><Status value={run.status} /></div><h2>{run.topic}</h2><p>{run.sceneName} · 规则 v{run.sceneVersion}</p><div className="team-preview"><span className="pro">正方</span><b>{run.result?.scores?.pro ?? '—'}</b><i>VS</i><b>{run.result?.scores?.con ?? '—'}</b><span className="con">反方</span></div><div className="arena-card-foot"><span>{time(run.createdAt)}</span><span>{run.events.length} 事件 · {run.usage.calls} 调用</span><ArrowRight size={17} /></div></Link>)}</div> : <Empty icon={<Swords size={34} />} title="没有匹配的对局" text="调整筛选条件，或创建一场新的文字辩论。" action={<Link to="/debate/new" className="btn primary">创建对局</Link>} />}
  </div>
}

export function NewDebate() {
  const { scenes, connections, crickets, promptBook, refresh, notify } = useStore(), navigate = useNavigate(), [params] = useSearchParams()
  const debateScenes = scenes.filter(s => s.kind === 'debate')
  const challenge = params.has('challenge') ? topics[Number(params.get('challenge'))] : null
  const [form, setForm] = useState({ sceneId: params.get('scene') || debateScenes[0]?.id, topic: challenge?.[0] || '人工智能辅助学习应当成为中小学课堂的常规工具', proPosition: challenge?.[1] || 'AI 辅助学习能扩大个性化反馈的覆盖范围', conPosition: challenge?.[2] || 'AI 辅助学习会削弱学生独立思考和核验能力', mode: 'ai', humanSeat: 'pro1', maxCalls: 20, maxMinutes: 40 })
  const [teams, setTeams] = useState({ pro: 'mock', con: 'mock', judge: 'mock' }), [notes, setNotes] = useState({ pro: '', con: '' })
  const [promptPlan, setPromptPlan] = useState('auto'), [matchMode, setMatchMode] = useState('custom')
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [assignments, setAssignments] = useState<Record<string, string>>({})
  const seatOptions = ['pro1','pro2','pro3','pro4','con1','con2','con3','con4']
  const seatLabel = (seat: string) => `${seat.startsWith('pro') ? '正方' : '反方'}${'一二三四'[Number(seat[3]) - 1]}辩`
  const availableCrickets = (crickets || []).filter((c: any) => !c.retired && c.status !== 'fighting')
  const scene = useMemo(() => scenes.find(s => s.id === form.sceneId) || debateScenes[0], [form.sceneId, scenes])
  const set = (key: string, value: any) => setForm(f => ({ ...f, [key]: value }))
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const run = await post('/runs', { ...form, promptPlan, matchMode, connections: teams, cricketAssignments: Object.fromEntries(Object.entries(assignments).filter(([, v]) => v)) })
      if (notes.pro) await put(`/runs/${run.id}/notes`, { team: 'pro', notes: notes.pro })
      if (notes.con) await put(`/runs/${run.id}/notes`, { team: 'con', notes: notes.con })
      await post(`/runs/${run.id}/start`); await refresh(); notify('对局已创建，规则与预算已锁定'); navigate(`/runs/${run.id}`)
    } catch (error: any) { setError(error.message) } finally { setBusy(false) }
  }
  return <div className="new-debate"><PageTitle eyebrow="NEW RUN / 配置锁定后不可静默修改" title="创建一场辩论" description="同一辩题、独立队伍上下文、可验证赛制。Mock 全程无外部费用。" />
    <form onSubmit={submit} className="setup-layout"><div className="setup-main">
      <section className="panel form-section"><div className="section-number">01</div><div className="section-body"><h2>辩题与立场</h2><p>用可以比较和反驳的命题描述双方，不需要预先提供标准答案。</p><Field label="辩题"><textarea rows={3} value={form.topic} onChange={e => set('topic', e.target.value)} required /></Field><div className="two-cols"><Field label="正方命题"><textarea rows={3} value={form.proPosition} onChange={e => set('proPosition', e.target.value)} /></Field><Field label="反方命题"><textarea rows={3} value={form.conPosition} onChange={e => set('conPosition', e.target.value)} /></Field></div></div></section>
      <section className="panel form-section"><div className="section-number">02</div><div className="section-body"><h2>参与方式与模型</h2><p>同一连接可扮演多个隔离角色；真人只能控制自己的席位。</p><div className="mode-cards"><button type="button" className={form.mode === 'ai' ? 'selected' : ''} onClick={() => set('mode','ai')}><Bot /><b>全 AI 模拟</b><small>自动完成全部赛程</small></button><button type="button" className={form.mode === 'human' ? 'selected' : ''} onClick={() => set('mode','human')}><User /><b>真人占一席</b><small>轮到你时提交发言</small></button><button type="button" onClick={() => navigate('/coop')}><Users /><b>合作打机器人</b><small>四真人同队，凭邀请码组队</small></button></div>{form.mode === 'human' && <Field label="我的辩位"><select value={form.humanSeat} onChange={e => set('humanSeat', e.target.value)}>{seatOptions.map(seat => <option value={seat} key={seat}>{seatLabel(seat)}</option>)}</select></Field>}<div className="three-cols">{[['pro','正方模型'],['con','反方模型'],['judge','独立裁判']].map(([key,label]) => <Field label={label} key={key}><select value={(teams as any)[key]} onChange={e => setTeams(t => ({...t,[key]:e.target.value}))}>{connections.map(c => <option key={c.id} value={c.id}>{c.name} · {c.model}</option>)}</select></Field>)}</div><details className="notes-editor"><summary>配置队伍私有策略（可选）</summary><p>每队策略只注入本队模型上下文，不进入对方、裁判或公开回放。</p><div className="two-cols"><Field label="正方策略"><textarea value={notes.pro} onChange={e => setNotes(n => ({...n,pro:e.target.value}))} placeholder="仅正方可见的策略提示" /></Field><Field label="反方策略"><textarea value={notes.con} onChange={e => setNotes(n => ({...n,con:e.target.value}))} placeholder="仅反方可见的策略提示" /></Field></div></details>
      <details className="notes-editor"><summary>派蛐蛐组队出战（可选，最多正反各 4 只）</summary><p>把自己的蛐蛐指派到任意辩位；同一只不能重复占席。未指派的席位由上方模型扮演。</p><div className="two-cols">{seatOptions.map(seat => <Field label={seatLabel(seat)} key={seat}><select value={assignments[seat] || ''} disabled={form.mode === 'human' && form.humanSeat === seat} onChange={e => setAssignments(a => ({ ...a, [seat]: e.target.value }))}><option value="">{form.mode === 'human' && form.humanSeat === seat ? '真人占席' : '不派蛐蛐'}</option>{availableCrickets.map((c: any) => <option value={c.id} key={c.id} disabled={Object.entries(assignments).some(([s, v]) => v === c.id && s !== seat)}>{c.name} · {c.personalityLabel} · {c.rank?.label}</option>)}</select></Field>)}</div></details>
      <div className="two-cols">
        <Field label="提示词方案" hint="自动：逻辑派裁判套方案A，其余套方案B">
          <select value={promptPlan} onChange={e => setPromptPlan(e.target.value)}>
            <option value="auto">自动按裁判套用（推荐）</option>
            <option value="logic">方案A · 逻辑闭环套</option>
            <option value="showcase">方案B · 能力展示套</option>
            <option value="general">通用套（原五套）</option>
          </select>
        </Field>
        <Field label="本局模式" hint="PVP 计分局不使用用户裁判提示词">
          <select value={matchMode} onChange={e => setMatchMode(e.target.value)}>
            <option value="custom">custom · 自建训练局</option>
            <option value="pvp">pvp · 计分局</option>
          </select>
        </Field>
      </div>
      <div className="privacy-callout"><ShieldCheck size={17} /><span>本局模式：<b>{matchMode === 'pvp' ? 'PVP 计分局' : 'custom 自建训练局'}</b>。提示词方案：<b>{promptPlan === 'auto' ? '自动按裁判套用' : promptPlan === 'logic' ? '方案A · 逻辑闭环套' : promptPlan === 'showcase' ? '方案B · 能力展示套' : '通用套'}</b>（抽到严谨·逻辑派自动套方案A，抽到温言/谋局/人气王自动套方案B；也可手动覆盖）。创建时快照所选方案四辩位提示词，原文仅自己可见、不进入公开回放。裁判从四位风格化裁判中随机抽一位执裁，房间页只明示裁判名字与风格（如「严谨·逻辑派：重逻辑与证据」），六维具体权重不公开，抽定不可重抽。{matchMode === 'pvp' ? 'PVP 计分局完全不涉及用户裁判提示词，裁判只用系统裁判池风格与权重。' : '自建房可应用你的裁判提示词，但只能影响复盘表达。'}<Link to="/prompts">去编辑我的提示词</Link></span></div>
      </div></section>
      <section className="panel form-section"><div className="section-number">03</div><div className="section-body"><h2>规则与预算</h2><p>硬上限在调度前检查；真实接口费用取决于服务商，平台不作价格承诺。</p><Field label="规则模板"><select value={form.sceneId} onChange={e => set('sceneId',e.target.value)}>{debateScenes.map(s => <option value={s.id} key={s.id}>{s.name} · v{s.version}</option>)}</select></Field><div className="two-cols"><Field label="最大调用数" hint="含裁判调用"><input type="number" min={15} max={scene?.budget.maxCalls || 20} value={form.maxCalls} onChange={e => set('maxCalls',Number(e.target.value))} /></Field><Field label="最长运行时间（分钟）"><input type="number" min={1} max={scene?.budget.maxMinutes || 40} value={form.maxMinutes} onChange={e => set('maxMinutes',Number(e.target.value))} /></Field></div></div></section>
    </div><aside className="setup-summary panel"><span className="eyebrow">RUN SUMMARY</span><h3>启动前确认</h3><div className="summary-flow">{scene?.phases.map((p: string,i: number) => <div key={p}><span>{String(i+1).padStart(2,'0')}</span><b>{p}</b></div>)}</div><dl><div><dt>AI 席位</dt><dd>{form.mode === 'human' ? 8 : 9}</dd></div><div><dt>计划调用</dt><dd>15 次</dd></div><div><dt>调用上限</dt><dd>{form.maxCalls} 次</dd></div><div><dt>可见范围</dt><dd>仅本人</dd></div></dl><div className="privacy-callout"><ShieldCheck size={17} /><span>场景、队伍策略、发言与结果保存在本机。仅真实模型席位会把其授权上下文发送给对应服务商。</span></div>{error && <div className="form-error">{error}</div>}<button className="btn acid full" disabled={busy}>{busy ? <Spinner label="正在创建" /> : <><PlayIcon />确认并开赛</>}</button><small className="summary-note">开始即冻结场景、参与者与预算配置。</small></aside></form>
  </div>
}
function PlayIcon(){return <Swords size={18} />}
