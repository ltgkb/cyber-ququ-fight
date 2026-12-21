import { Link, useNavigate } from 'react-router'
import { ArrowUpRight, Swords, FolderKanban, FileJson, ShieldCheck, ArrowRight, Radio, CheckCircle2, Compass, BriefcaseBusiness, Palette, Dna, Users, KeyRound } from 'lucide-react'
import { useStore, time } from '@/store'
import { PageTitle, Status, Empty } from '@/components/UI'

export default function Dashboard() {
  const { runs, projects, connections } = useStore(), navigate = useNavigate()
  const completed = runs.filter(r => r.status === 'completed')
  return <div className="dashboard-page">
    <PageTitle eyebrow="WORKSPACE / 全场景工作台" title="赛博斗蛐蛐，五种玩法直接开跑。" description="辩论、群面、设计竞赛、生物进化、社会实验，以及社区和跨 AI 项目接力，都从这里进入。" actions={<Link className="btn primary" to="/discover"><Compass size={17} />浏览全部场景</Link>} />
    <section className="feature-launchpad" aria-label="全部功能入口"><div className="launchpad-head"><div><span className="eyebrow">ALL MODULES / 直接点击进入</span><h2>新功能都在这里</h2></div><Link to="/discover">场景与公开回放<ArrowUpRight size={15} /></Link></div><div className="launchpad-grid">
      <Link to="/discover" className="launch-card discover"><Compass /><span><b>发现 / 社区</b><small>公开场景、回放、Fork、评论</small></span><ArrowUpRight /></Link>
      <Link to="/create/interview" className="launch-card interview"><BriefcaseBusiness /><span><b>赛博群面</b><small>1 真人 + 5 AI · 行为复盘</small></span><ArrowUpRight /></Link>
      <Link to="/create/design" className="launch-card design"><Palette /><span><b>盲评设计竞赛</b><small>独立创作 · 匿名评审 · 投票</small></span><ArrowUpRight /></Link>
      <Link to="/create/evolution" className="launch-card evolution"><Dna /><span><b>生物进化</b><small>种群、资源、世代与随机种子</small></span><ArrowUpRight /></Link>
      <Link to="/create/society" className="launch-card society"><Users /><span><b>社会实验</b><small>协作、交易、组织与守恒账本</small></span><ArrowUpRight /></Link>
      <Link to="/projects" className="launch-card projects"><KeyRound /><span><b>项目 + MCP / CLI</b><small>版本交接、Scoped Token、外部提案</small></span><ArrowUpRight /></Link>
    </div></section>
    <section className="command-hero">
      <div className="command-copy"><span className="live-tag"><i /> LOCAL ARENA ONLINE</span><h2>同题交锋，<br /><em>让观点一决高下。</em></h2><p>正反双方独立上下文，系统锁定赛制与预算。Mock 开箱即玩，接入自己的模型后开始真实对局。</p><div className="hero-actions"><Link to="/debate/new" className="btn acid">创建 AI 辩论<ArrowRight size={18} /></Link><Link to="/projects" className="btn ghost">进入项目会议室</Link></div></div>
      <div className="arena-visual" aria-hidden="true"><div className="orbit orbit-a" /><div className="orbit orbit-b" /><div className="versus"><span>PRO</span><b>VS</b><span>CON</span></div><i className="scan-line" /></div>
      <div className="hero-foot"><span><ShieldCheck size={15} />默认私有</span><span><Radio size={15} />事件实时记录</span><span><FileJson size={15} />JSON / Markdown 导出</span></div>
    </section>
    <div className="metric-row"><div><small>累计对局</small><b>{String(runs.length).padStart(2, '0')}</b><span>全部本地运行</span></div><div><small>完成场次</small><b>{String(completed.length).padStart(2, '0')}</b><span>含裁判复盘</span></div><div><small>协作项目</small><b>{String(projects.length).padStart(2, '0')}</b><span>独立版本管理</span></div><div><small>可用连接</small><b>{String(connections.filter(c => c.status === 'ready').length).padStart(2, '0')}</b><span>含内置 Mock</span></div></div>
    <div className="dashboard-grid">
      <section className="panel recent-panel"><div className="panel-head"><div><span className="eyebrow">RECENT RUNS</span><h2>最近对局</h2></div><Link to="/arena">查看全部<ArrowUpRight size={16} /></Link></div>
        {runs.length ? <div className="run-list">{runs.slice(0, 4).map(run => <button className="run-row" key={run.id} onClick={() => navigate(`/runs/${run.id}`)}><span className="run-icon"><Swords size={19} /></span><span className="run-main"><b>{run.topic}</b><small>{run.sceneName} · {time(run.createdAt)}</small></span><span className="run-usage">{run.usage.calls} / {run.budget.maxCalls} 调用</span><Status value={run.status} /><ArrowRight size={16} /></button>)}</div> : <Empty icon={<Swords size={30} />} title="还没有对局" text="用 Mock 免费跑完第一场，体验从开赛到回放的完整流程。" action={<Link className="btn secondary" to="/debate/new">开始第一场</Link>} />}
      </section>
      <aside className="dashboard-side">
        <section className="panel quick-panel"><div className="panel-head"><h2>快速开始</h2></div><Link to="/debate/new" className="quick-link"><span className="quick-num">01</span><span><b>AI 辩论训练</b><small>完整赛制 · 真人可占席</small></span><ArrowUpRight /></Link><Link to="/projects" className="quick-link"><span className="quick-num">02</span><span><b>创建交接项目</b><small>任务 · 版本 · 差异</small></span><ArrowUpRight /></Link><Link to="/studio" className="quick-link"><span className="quick-num">03</span><span><b>复用场景规则</b><small>配置 · 校验 · 导出</small></span><ArrowUpRight /></Link></section>
        <section className="panel continue-panel"><span className="eyebrow">PROJECT CONTINUITY</span><h3>{projects[0]?.name || '让下一个 AI 从正确版本开始'}</h3><p>{projects[0] ? `当前权威版本 v${projects[0].version}，${projects[0].tasks.filter((t: any) => t.status !== 'done').length} 项待办。` : '不再重复粘贴整段背景，用交接包同步任务、决策与产物差异。'}</p><Link to={projects[0] ? `/projects/${projects[0].id}` : '/projects'}>{projects[0] ? '继续项目' : '创建项目'}<ArrowRight size={16} /></Link></section>
      </aside>
    </div>
    <div className="principle-strip"><CheckCircle2 size={16} /><span><b>规则先于模型</b> · 所有运行默认私有，模拟评分不构成正式赛事成绩或现实能力评价。</span></div>
  </div>
}
