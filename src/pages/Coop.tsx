import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ArrowLeft, Bot, KeyRound, Play, ShieldCheck, Trophy, Users } from 'lucide-react'
import { useStore } from '@/store'
import { Field, PageTitle, Spinner } from '@/components/UI'
import { post } from '@/lib/api'
import './coop.css'

export const COOP_DIFFICULTIES = [
  { id: 'easy', label: '简单', desc: '不限时（30 分钟软上限）· AI 可扩写 · Mock 温和人格，论证较弱' },
  { id: 'normal', label: '普通', desc: '限时 3 分钟 · 提交要点 AI 扩写 · 真实模型或强化 Mock，胜者得「初露锋芒」' },
  { id: 'hell', label: '地狱', desc: '限时 3 分钟 · 无 AI 辅助原文直交 · 强攻击人格+逻辑闭环套，胜者得「地狱终结者」' },
]

export default function Coop() {
  const { code: codeParam } = useParams()
  const { connections, crickets, refresh, notify } = useStore()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [joinCode, setJoinCode] = useState(codeParam || ''), [preview, setPreview] = useState<any>(null)
  const [form, setForm] = useState({
    topic: '人工智能辅助学习应当成为中小学课堂的常规工具',
    proPosition: 'AI 辅助学习能扩大个性化反馈的覆盖范围',
    conPosition: 'AI 辅助学习会削弱学生独立思考和核验能力',
    humanTeam: 'pro', difficulty: 'normal', hostSeat: 'pro1',
    robotConnectionId: '', aiConnectionId: 'mock', judgeConnectionId: 'mock',
    robotPersonality: '', turnTimeoutSec: '', feeMode: 'host',
  })
  const set = (key: string, value: any) => setForm(f => ({ ...f, [key]: value }))
  const teamSeats = [1, 2, 3, 4].map(n => `${form.humanTeam}${n}`)
  const seatLabel = (seat: string) => `${seat.startsWith('pro') ? '正方' : '反方'}${'一二三四'[Number(seat[3]) - 1]}辩`
  const realConnections = connections.filter((c: any) => c.provider !== 'mock')
  useEffect(() => { if (codeParam) setJoinCode(codeParam.toUpperCase()) }, [codeParam])

  async function create(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const run = await post('/runs', {
        mode: 'coop', topic: form.topic, proPosition: form.proPosition, conPosition: form.conPosition,
        humanTeam: form.humanTeam, difficulty: form.difficulty, hostSeat: form.hostSeat,
        robotConnectionId: form.robotConnectionId || undefined,
        aiConnectionId: form.aiConnectionId, judgeConnectionId: form.judgeConnectionId,
        robotPersonality: form.robotPersonality || undefined,
        turnTimeoutSec: form.turnTimeoutSec ? Number(form.turnTimeoutSec) : undefined, feeMode: form.feeMode,
      })
      await refresh(); notify(`合作房已创建，邀请码 ${run.coop.code}`); navigate(`/runs/${run.id}`)
    } catch (err: any) { setError(err.message) } finally { setBusy(false) }
  }
  async function loadPreview(code: string) {
    setBusy(true); setError('')
    try { setPreview(await post('/coop/preview', { code: code.trim() })) }
    catch (err: any) { setError(err.message); setPreview(null) } finally { setBusy(false) }
  }
  useEffect(() => { if (codeParam) void loadPreview(codeParam) }, [codeParam])
  async function join(e: React.FormEvent) {
    e.preventDefault()
    if (!preview) { await loadPreview(joinCode); return }
    setBusy(true); setError('')
    try {
      const run = await post('/coop/join', { code: joinCode.trim() })
      await refresh(); notify('已加入合作房，认领你的辩位吧'); navigate(`/runs/${run.id}`)
    } catch (err: any) { setError(err.message) } finally { setBusy(false) }
  }

  return <div className="coop-page">
    <button className="back-link" onClick={() => navigate('/arena')}><ArrowLeft size={16} />返回竞技场</button>
    <PageTitle eyebrow="COOP / PVC · 四真人同队" title="合作打机器人"
      description="最多四名真人同队认领一至四辩，对面四席全是机器人。凭邀请码拉队友进房，房主开赛后按 4v4 赛程轮流发言。" />
    {error && <div className="room-alert" role="alert">{error}</div>}
    <div className="coop-grid">
      <form className="panel coop-card" onSubmit={create}>
        <h2><Users size={19} /> 创建合作房</h2>
        <Field label="辩题"><textarea rows={2} value={form.topic} onChange={e => set('topic', e.target.value)} required /></Field>
        <div className="two-cols">
          <Field label="正方命题"><textarea rows={2} value={form.proPosition} onChange={e => set('proPosition', e.target.value)} /></Field>
          <Field label="反方命题"><textarea rows={2} value={form.conPosition} onChange={e => set('conPosition', e.target.value)} /></Field>
        </div>
        <Field label="己方（真人队）">
          <div className="mode-cards">
            <button type="button" className={form.humanTeam === 'pro' ? 'selected' : ''} onClick={() => { set('humanTeam', 'pro'); set('hostSeat', 'pro1') }}><b>正方</b><small>机器人队持反方</small></button>
            <button type="button" className={form.humanTeam === 'con' ? 'selected' : ''} onClick={() => { set('humanTeam', 'con'); set('hostSeat', 'con1') }}><b>反方</b><small>机器人队持正方</small></button>
          </div>
        </Field>
        <Field label="机器人难度">
          <div className="coop-difficulties">
            {COOP_DIFFICULTIES.map(d => <button type="button" key={d.id}
              className={form.difficulty === d.id ? 'selected' : ''} onClick={() => set('difficulty', d.id)}>
              <b>{d.id === 'hell' ? <Trophy size={15} /> : <Bot size={15} />} {d.label}档</b><small>{d.desc}</small>
            </button>)}
          </div>
        </Field>
        <div className="two-cols">
          <Field label="我的辩位（房主）">
            <select value={form.hostSeat} onChange={e => set('hostSeat', e.target.value)}>
              {teamSeats.map(seat => <option key={seat} value={seat}>{seatLabel(seat)}</option>)}
            </select>
          </Field>
          <Field label="发言时限（秒，可选）" hint={form.difficulty === 'easy' ? '简单档不限时，30 分钟软上限后 AI 代打' : '默认 180 秒，超时 AI 代打'}>
            <input type="number" min={30} max={600} disabled={form.difficulty === 'easy'}
              placeholder={form.difficulty === 'easy' ? '不限时' : '180'}
              value={form.turnTimeoutSec} onChange={e => set('turnTimeoutSec', e.target.value)} />
          </Field>
        </div>
        <div className="two-cols">
          <Field label="机器人模型连接" hint={form.difficulty === 'easy' ? '简单档固定 Mock' : realConnections.length ? '默认自动用你的真实模型' : '无真实模型，普通/地狱将降级强化 Mock 并明示'}>
            <select value={form.robotConnectionId} disabled={form.difficulty === 'easy'} onChange={e => set('robotConnectionId', e.target.value)}>
              <option value="">自动（真实模型优先）</option>
              {connections.map((c: any) => <option key={c.id} value={c.id}>{c.name} · {c.model}</option>)}
            </select>
          </Field>
          <Field label="机器人格（可选）" hint="不选则按难度自动搭配">
            <select value={form.robotPersonality} onChange={e => set('robotPersonality', e.target.value)}>
              <option value="">按难度自动</option>
              <option value="gentle">温和派</option><option value="data">数据派</option>
              <option value="sharp">毒舌派</option><option value="sophist">诡辩派</option>
              <option value="fiery">热血派</option><option value="cool">冷面派</option>
            </select>
          </Field>
        </div>
        <div className="two-cols">
          <Field label="AI 补位 / 扩写连接" hint="未认领席位与 AI 扩写用房主此连接，计入对局预算">
            <select value={form.aiConnectionId} onChange={e => set('aiConnectionId', e.target.value)}>
              {connections.map((c: any) => <option key={c.id} value={c.id}>{c.name} · {c.model}</option>)}
            </select>
          </Field>
          <Field label="裁判连接">
            <select value={form.judgeConnectionId} onChange={e => set('judgeConnectionId', e.target.value)}>
              {connections.map((c: any) => <option key={c.id} value={c.id}>{c.name} · {c.model}</option>)}
            </select>
          </Field>
        </div>
        <Field label="费用模式">
          <div className="mode-cards">
            <button type="button" className={form.feeMode === 'host' ? 'selected' : ''} onClick={() => set('feeMode', 'host')}><b>房主请客</b><small>全队扩写+机器人走房主连接</small></button>
            <button type="button" className={form.feeMode === 'split' ? 'selected' : ''} onClick={() => set('feeMode', 'split')}><b>各付各的</b><small>扩写走自己连接，机器人仍房主/Mock</small></button>
          </div>
        </Field>
        <p className="coop-note"><ShieldCheck size={15} />合作房为 custom 自建房：你的裁判提示词可生效，裁判权重不公开。未认领席位开赛后 AI 补位，房主也可在大厅指派自己的蛐蛐{(crickets || []).length ? `（你有 ${(crickets || []).filter((c: any) => !c.retired).length} 只在役）` : ''}。</p>
        <button className="btn primary coop-submit" disabled={busy}>{busy ? <Spinner /> : <><Play size={16} />创建房间并进入大厅</>}</button>
      </form>

      <form className="panel coop-card" onSubmit={join}>
        <h2><KeyRound size={19} /> 凭邀请码加入</h2>
        <p className="coop-note">向房主要 6 位邀请码，或打开房主分享的邀请链接。加入后在房间大厅认领一至四辩，每席一人。</p>
        <Field label="房间邀请码">
          <input value={joinCode} onChange={e => setJoinCode(e.target.value.toUpperCase())}
            placeholder="如 ABC234" maxLength={12} autoCapitalize="characters" required />
        </Field>
        {preview && <div className="coop-rules" role="status">
          <h3>{preview.topic}</h3>
          <p>房主 {preview.hostName} · {preview.difficultyLabel}档{preview.degraded ? '（降级强化 Mock）' : ''} · 真人队持{preview.humanTeam === 'pro' ? '正方' : '反方'} · 已有 {preview.memberCount}/4 人</p>
          <p><b>费用模式：{preview.feeModeLabel}</b>{preview.feeMode === 'host' ? '（全队扩写+机器人走房主连接）' : '（扩写走你自己的连接，无连接则原文提交；机器人仍房主/Mock）'}</p>
          <p>席位：{preview.seats.map((s: any) => `${s.seat}${s.name ? ` ${s.name}` : s.type === 'ai' ? ' AI补位' : ' 待认领'}`).join(' · ')}</p>
        </div>}
        <button className="btn primary coop-submit" disabled={busy || !joinCode.trim()}>{busy ? <Spinner /> : preview ? '确认加入合作房' : '查看房间信息'}</button>
        <div className="coop-rules">
          <h3>玩法速览</h3>
          <ul>
            <li>四名真人同队，队内小频道商量战术（仅队友可见，不进回放）。</li>
            <li>轮到你的辩位时提交发言，只有席位本人能提交。</li>
            <li>简单/普通可写要点让 AI 扩写（标注提纲+扩写）；地狱原文直交。</li>
            <li>普通胜得「初露锋芒」，未降级地狱胜得「地狱终结者」。</li>
          </ul>
          <Link to="/prompts">编辑我的辩位提示词 →</Link>
        </div>
      </form>
    </div>
  </div>
}
