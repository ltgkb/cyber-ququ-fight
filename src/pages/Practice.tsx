import { Link } from 'react-router'
import { Swords, BriefcaseBusiness, ArrowRight, CheckCircle2, User, Bot, FileText, RotateCcw } from 'lucide-react'
import { useStore, time } from '@/store'
import { PageTitle, Empty, Status } from '@/components/UI'

export default function Practice() {
  const { runs } = useStore(), training = runs.filter(r => ['debate', 'interview', undefined].includes(r.kind))
  return <div><PageTitle eyebrow="PRACTICE / 可参与、可复盘" title="训练场" description="从完整辩论到真人群面，所有反馈都引用实际事件，不冒充正式赛事或真实招聘评价。" />
    <div className="practice-hero-grid"><Link to="/debate/new" className="practice-type debate"><span className="practice-type-icon"><Swords /></span><span className="eyebrow">DEBATE / P0</span><h2>AI 辩论赛</h2><p>四人制正反交锋，支持全 AI、真人占席、队伍策略隔离、独立裁判与攻防复盘。</p><div className="practice-tags"><span>完整赛制</span><span>真人占席</span><span>引用报告</span></div><b>创建辩论 <ArrowRight size={17} /></b></Link>
      <Link to="/create/interview" className="practice-type interview"><span className="practice-type-icon"><BriefcaseBusiness /></span><span className="eyebrow">GROUP INTERVIEW / P1</span><h2>赛博群面</h2><p>你与五位 AI 候选人围绕同一案例表达、质疑、协调并形成共同方案，可请求发言或暂停。</p><div className="practice-tags"><span>1 真人 + 5 AI</span><span>行为复盘</span><span>共同方案</span></div><b>开始群面 <ArrowRight size={17} /></b></Link></div>
    <section className="panel training-principles"><div><User /><span><b>人类拥有明确操作窗口</b><small>轮到真人时才允许提交；可选讨论可跳过。</small></span></div><div><Bot /><span><b>AI 不暗中让分</b><small>不同人格体现策略，而不是攻击参与者。</small></span></div><div><FileText /><span><b>报告只描述可观察行为</b><small>没有人格诊断、录用概率或真实 HR 评分。</small></span></div></section>
    <section className="panel practice-history"><div className="panel-head"><div><span className="eyebrow">TRAINING ARCHIVE</span><h2>训练档案</h2></div><span>{training.length} 场</span></div>{training.length ? <div className="run-list">{training.map(run => <Link className="run-row" to={`/runs/${run.id}`} key={run.id}><span className="run-icon">{run.kind === 'interview' ? <BriefcaseBusiness size={19} /> : <Swords size={19} />}</span><span className="run-main"><b>{run.topic}</b><small>{run.sceneName} · {time(run.createdAt)}</small></span><span className="run-usage">{run.result ? <><CheckCircle2 size={14} /> 已生成报告</> : <><RotateCcw size={14} /> 可继续</>}</span><Status value={run.status} /><ArrowRight size={16} /></Link>)}</div> : <Empty title="还没有训练记录" text="选择辩论或群面，用 Mock 完成第一场训练。" />}</section>
  </div>
}
