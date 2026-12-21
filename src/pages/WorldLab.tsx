import { Link } from 'react-router'
import { Dna, Users, ArrowRight, Sprout, Landmark, FlaskConical, LineChart } from 'lucide-react'
import { useStore, time } from '@/store'
import { PageTitle, Status, Empty } from '@/components/UI'

export default function WorldLab() {
  const { runs } = useStore(), worlds = runs.filter(r => ['evolution', 'society'].includes(r.kind))
  return <div><PageTitle eyebrow="WORLD LAB / STATE BEFORE CHAT" title="持续世界实验室" description="种群、资源、资产与组织由规则引擎计算；模型只能选择合法动作。支持环境介入、事件回放与实验导出。" />
    <div className="world-grid"><Link to="/create/evolution" className="world-card evolution"><div className="world-card-art"><Dna /><i /><i /><i /></div><span className="eyebrow">ECOLOGY / SEEDED WORLD</span><h2>生物进化</h2><p>两个种群在离散回合中觅食、迁徙、繁殖和休息。资源守恒、环境结算、变异与灭绝都有记录。</p><div className="world-preview-stats"><span><Sprout size={15} />食物 / 水源</span><span><LineChart size={15} />世代曲线</span></div><b>创建生态实验 <ArrowRight size={17} /></b></Link>
      <Link to="/create/society" className="world-card society"><div className="world-card-art"><Users /><i /><i /><i /></div><span className="eyebrow">SOCIETY / ATOMIC LEDGER</span><h2>社会实验</h2><p>四位 AI 居民劳动、提出交易、确认交换、建立合作网络并为组织表决，账本不被提示词修改。</p><div className="world-preview-stats"><span><Landmark size={15} />权威账本</span><span><Users size={15} />合作网络</span></div><b>创建社会实验 <ArrowRight size={17} /></b></Link></div>
    <div className="lab-notice"><FlaskConical size={20} /><div><b>模拟不是现实证据</b><p>每个结果都标记模型、规则版本、随机种子（适用时）和样本轮数。相同已记录事件可回放；重新调用模型不保证得到相同策略。</p></div></div>
    <section className="panel practice-history"><div className="panel-head"><div><span className="eyebrow">EXPERIMENT ARCHIVE</span><h2>实验记录</h2></div><span>{worlds.length} 次</span></div>{worlds.length ? <div className="run-list">{worlds.map(run => <Link className="run-row" to={`/runs/${run.id}`} key={run.id}><span className="run-icon">{run.kind === 'evolution' ? <Dna size={19} /> : <Users size={19} />}</span><span className="run-main"><b>{run.topic}</b><small>{run.sceneName} · {time(run.createdAt)}</small></span><span className="run-usage">{run.world?.round || 0} / {run.world?.maxRounds || 0} 轮</span><Status value={run.status} /><ArrowRight size={16} /></Link>)}</div> : <Empty title="还没有世界实验" text="从生物进化或社会实验开始，运行结果会保留在这里。" />}</section>
  </div>
}
