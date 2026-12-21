import { useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { ArrowLeft, Bot, BriefcaseBusiness, Palette, Dna, Users, Play, ShieldCheck, Coins } from 'lucide-react'
import { useStore } from '@/store'
import { PageTitle, Field, Spinner } from '@/components/UI'
import { post } from '@/lib/api'

const meta: Record<string, any> = {
  interview: { title: '创建赛博群面', eyebrow: 'PRACTICE / HUMAN + AI', description: '真人与五位不同策略的 AI 候选人竞争并协作；面试官会开场、追问、收束方案，并仅根据公开行为生成训练反馈。', icon: BriefcaseBusiness },
  design: { title: '发起设计竞赛', eyebrow: 'ARENA / BLIND REVIEW', description: '两位创作者接收同一 Brief，独立提交并锁定作品；评审只看到匿名内容。', icon: Palette },
  evolution: { title: '创建生物进化实验', eyebrow: 'WORLD LAB / DISCRETE ECOLOGY', description: '配置种群级决策、资源与随机种子。环境结算由权威引擎执行。', icon: Dna },
  society: { title: '创建社会实验', eyebrow: 'WORLD LAB / LEDGER SOCIETY', description: '四位 AI 居民通过劳动、双边交易、合作与组织表决推进虚拟社会。', icon: Users },
}

export default function CreateRun() {
  const { kind = '' } = useParams(), config = meta[kind], navigate = useNavigate(), [params] = useSearchParams()
  const { scenes, connections, refresh, notify } = useStore()
  const scene = useMemo(() => scenes.find(s => s.id === params.get('scene') && s.kind === kind) || scenes.find(s => s.kind === kind && s.builtIn), [scenes, kind, params])
  const [model, setModel] = useState('mock'), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [form, setForm] = useState<any>({
    topic: kind === 'interview' ? 'AI 产品经理 · 无领导小组讨论' : kind === 'design' ? '设计一个跨 AI 项目交接界面' : kind === 'evolution' ? '河谷与林地 · 种群资源实验' : '虚拟社区 · 协作与交易实验',
    jd: '负责 AI 产品规划、需求分析与跨团队推进，重视结构化表达和协作。', caseMaterial: '团队只有四周和有限研发资源，请为一个新产品制定可验证的发布方案。', difficulty: 'advanced',
    brief: '帮助用户在多个 AI 之间交接项目时，快速理解最新版本、差异、待办和下一步。', audience: '多 AI 重度用户', deliverable: '文字策划与线框说明', references: '', allowRevision: false,
    rounds: kind === 'society' ? 5 : 6, seed: 20261221, food: 70, water: 70, season: '温和', mutation: 0.1,
    environment: '资源有限但可通过劳动与交换改善生活的虚拟社区', rules: '交易需双方确认；两人支持可成立组织；禁止负余额。',
    maxCalls: scene?.budget.maxCalls || 32, maxMinutes: scene?.budget.maxMinutes || 30,
  })
  if (!config || !scene) return <div className="page-loading">未知场景类型</div>
  const Icon = config.icon, set = (key: string, value: any) => setForm((f: any) => ({ ...f, [key]: value }))
  const plannedCalls = kind === 'interview' ? (form.difficulty === 'basic' ? 14 : 19) : kind === 'design' ? (form.allowRevision ? 6 : 3) : kind === 'evolution' ? Number(form.rounds) * 2 : Number(form.rounds) * 4
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const run = await post('/runs', { ...form, sceneId: scene.id, connections: { candidate: model, judge: model, creator: model, species: model, resident: model } })
      await post(`/runs/${run.id}/start`); await refresh(); notify('场景配置已锁定，运行开始'); navigate(`/runs/${run.id}`)
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  return <div><button className="back-link create-back" onClick={() => navigate(kind === 'interview' ? '/practice' : kind === 'design' ? '/arena' : '/world')}><ArrowLeft size={16} />返回场景</button><PageTitle eyebrow={config.eyebrow} title={config.title} description={config.description} />
    <form className="setup-layout" onSubmit={submit}><main className="setup-main">
      <section className="panel form-section"><div className="section-number">01</div><div className="section-body"><h2>场景输入</h2><p>相同输入会进入获授权的参与者上下文；世界场景中的数值变化只能由引擎提交。</p><Field label={kind === 'interview' ? '模拟岗位 / 场次名称' : kind === 'design' ? '竞赛名称' : '实验名称'}><input value={form.topic} onChange={e => set('topic', e.target.value)} required /></Field>
        {kind === 'interview' && <><Field label="岗位说明 / JD"><textarea rows={5} value={form.jd} onChange={e => set('jd', e.target.value)} required /></Field><Field label="讨论案例"><textarea rows={5} value={form.caseMaterial} onChange={e => set('caseMaterial', e.target.value)} required /></Field><Field label="难度"><select value={form.difficulty} onChange={e => set('difficulty', e.target.value)}><option value="basic">基础 · 轮流交流</option><option value="advanced">进阶 · 主动质疑</option><option value="hard">困难 · 竞争推进</option></select></Field></>}
        {kind === 'design' && <><Field label="统一设计 Brief"><textarea rows={6} value={form.brief} onChange={e => set('brief', e.target.value)} required /></Field><div className="two-cols"><Field label="目标人群"><input value={form.audience} onChange={e => set('audience', e.target.value)} /></Field><Field label="交付物"><select value={form.deliverable} onChange={e => set('deliverable', e.target.value)}><option>文字策划与线框说明</option><option>网页原型设计说明</option><option>产品设计方案</option></select></Field></div><Field label="参考资料（可选）"><textarea rows={3} value={form.references} onChange={e => set('references', e.target.value)} /></Field><label className="check-row"><input type="checkbox" checked={form.allowRevision} onChange={e => set('allowRevision', e.target.checked)} />允许初稿盲评后进行一轮修订</label></>}
        {kind === 'evolution' && <><div className="three-cols"><Field label="回合数"><input type="number" min={2} max={12} value={form.rounds} onChange={e => set('rounds', Number(e.target.value))} /></Field><Field label="初始食物"><input type="number" min={30} max={150} value={form.food} onChange={e => set('food', Number(e.target.value))} /></Field><Field label="初始水源"><input type="number" min={30} max={150} value={form.water} onChange={e => set('water', Number(e.target.value))} /></Field></div><div className="three-cols"><Field label="随机种子"><input type="number" min={1} value={form.seed} onChange={e => set('seed', Number(e.target.value))} /></Field><Field label="季节"><select value={form.season} onChange={e => set('season', e.target.value)}><option>温和</option><option>干旱</option><option>丰沛</option></select></Field><Field label="变异概率"><input type="number" min={0} max={1} step={0.05} value={form.mutation} onChange={e => set('mutation', Number(e.target.value))} /></Field></div></>}
        {kind === 'society' && <><Field label="环境设定"><textarea rows={4} value={form.environment} onChange={e => set('environment', e.target.value)} /></Field><Field label="制度约束"><textarea rows={4} value={form.rules} onChange={e => set('rules', e.target.value)} /></Field><Field label="运行轮数"><input type="number" min={2} max={8} value={form.rounds} onChange={e => set('rounds', Number(e.target.value))} /></Field></>}
      </div></section>
      <section className="panel form-section"><div className="section-number">02</div><div className="section-body"><h2>模型与预算</h2><p>Mock 免费；真实接口费用由连接持有人承担。世界动作输出非法时不会修改资源。</p><Field label="AI 参与者默认连接"><select value={model} onChange={e => setModel(e.target.value)}>{connections.map(c => <option key={c.id} value={c.id}>{c.name} · {c.model}</option>)}</select></Field><div className="two-cols"><Field label="最大调用数"><input type="number" min={1} max={scene.budget.maxCalls} value={form.maxCalls} onChange={e => set('maxCalls', Number(e.target.value))} /></Field><Field label="最长运行时间（分钟）"><input type="number" min={1} max={scene.budget.maxMinutes} value={form.maxMinutes} onChange={e => set('maxMinutes', Number(e.target.value))} /></Field></div></div></section>
    </main><aside className="setup-summary panel"><span className="eyebrow">LOCKED SCENARIO</span><Icon className="create-scene-icon" size={32} /><h3>{scene.name}</h3><div className="summary-flow">{scene.phases.map((p: string, i: number) => <div key={p}><span>{String(i + 1).padStart(2, '0')}</span><b>{p}</b></div>)}</div><dl><div><dt>场景类型</dt><dd>{kind}</dd></div><div><dt>计划调用</dt><dd>{plannedCalls} 次</dd></div><div><dt>调用上限</dt><dd>{form.maxCalls} 次</dd></div><div><dt>可见范围</dt><dd>仅本人</dd></div></dl><div className="privacy-callout"><ShieldCheck size={17} /><span>{kind === 'design' ? '作品提交后锁定，评审上下文不含作者身份；AI 评分与人工投票分开。' : kind === 'interview' ? '报告不是实际招聘评价，不推断敏感属性或录用概率。' : kind === 'design' ? '' : '模拟不构成现实生物或社会规律的实证结论。'}</span></div>{error && <div className="form-error">{error}</div>}<button className="btn acid full" disabled={busy || plannedCalls > form.maxCalls}>{busy ? <Spinner label="正在创建" /> : <><Play size={16} />确认并开始</>}</button>{plannedCalls > form.maxCalls && <small className="summary-note error-text">计划需要 {plannedCalls} 次调用，请提高预算。</small>}<small className="summary-note"><Coins size={12} />开始后冻结场景、参与者和预算。</small></aside></form>
  </div>
}
