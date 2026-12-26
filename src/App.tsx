import Duels from '@/pages/Duels'
import { useCallback, useEffect, useState } from 'react'
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router'
import { Trophy, Swords, FolderKanban, Blocks, Cable, CircleHelp, LogOut, PanelLeftClose, PanelLeftOpen, ShieldCheck, Compass, GraduationCap, FlaskConical, Home, UserRound, LayoutGrid, Users } from 'lucide-react'
import { api, post } from '@/lib/api'
import { StoreContext } from '@/store'
import { Logo, Modal, Toast } from '@/components/UI'
import Auth from '@/pages/Auth'
import Dashboard from '@/pages/Dashboard'
import { Arena, NewDebate } from '@/pages/Arena'
import RunRoom from '@/pages/RunRoom'
import { Projects, ProjectDetail } from '@/pages/Projects'
import Studio from '@/pages/Studio'
import Connections from '@/pages/Connections'
import { MailLink, Profile, Inbox } from '@/pages/Social'
import Discover from '@/pages/Discover'
import Practice from '@/pages/Practice'
import WorldLab from '@/pages/WorldLab'
import CreateRun from '@/pages/CreateRun'
import Crickets, { CricketDetail } from '@/pages/Crickets'
import Prompts from '@/pages/Prompts'
import Coop from '@/pages/Coop'
import { ScrollText } from 'lucide-react'
import { Bug } from 'lucide-react'

const labNavigation = [
  { to: '/crickets', label: '我的蛐蛐', icon: Bug },
  { to: '/prompts', label: '我的提示词', icon: ScrollText },
  { to: '/arena', label: 'AI 对局', icon: Swords },
  { to: '/coop', label: '合作打机器人', icon: Users },
  { to: '/practice', label: '训练场', icon: GraduationCap },
  { to: '/world', label: 'World Lab', icon: FlaskConical },
  { to: '/projects', label: '项目会议室', icon: FolderKanban },
  { to: '/studio', label: '场景工坊', icon: Blocks },
  { to: '/connections', label: 'AI 连接', icon: Cable },
]

export default function App() {
  const [loading, setLoading] = useState(true), [needsSetup, setNeedsSetup] = useState(false), [user, setUser] = useState<any>(null)
  const [data, setData] = useState<any>({ connections: [], scenes: [], runs: [], projects: [], publications: [], grants: [], crickets: [], cricketRanking: [], promptBook: null, hostedSettings: null }), [toast, setToast] = useState<any>(null)
  const [collapsed, setCollapsed] = useState(false), [help, setHelp] = useState(false), [moreOpen, setMoreOpen] = useState(false), location = useLocation(), navigate = useNavigate()
  const notify = useCallback((message: string, tone: 'ok' | 'error' = 'ok') => setToast({ message, tone }), [])
  const refresh = useCallback(async () => { const result = await api('/bootstrap'); setData(result) }, [])
  useEffect(() => {
    api('/auth/status').then(async status => { setNeedsSetup(status.needsSetup); setUser(status.user); if (status.user) await refresh() }).catch(e => notify(e.message,'error')).finally(() => setLoading(false))
  }, [])
  useEffect(() => { const handler = () => setUser(null); window.addEventListener('commons:unauthorized',handler); return () => window.removeEventListener('commons:unauthorized',handler) }, [])
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(null), 3600); return () => clearTimeout(timer) }, [toast])
  async function loggedIn(user: any) { await refresh(); setNeedsSetup(false); setUser(user) }
  async function logout() { await post('/auth/logout'); setUser(null); setData({connections:[],scenes:[],runs:[],projects:[],publications:[],grants:[],crickets:[],cricketRanking:[],promptBook:null,hostedSettings:null}); navigate('/') }
  if (loading) return <div className="app-loading"><Logo /><span className="loading-line"><i /></span><p>正在恢复本地工作区</p></div>
  if (!user) return <><Auth needsSetup={needsSetup} onLogin={loggedIn} /><Toast toast={toast} onClose={() => setToast(null)} /></>
  const activeRun = data.runs.find((r: any) => ['running','waiting','lobby'].includes(r.status))
  const primaryNavigation = [
    { to: '/', label: '斗蛐蛐', icon: Home, end: true },
    { to: '/duels', label: '社区擂台', icon: Trophy },
    { to: '/discover', label: '发现 / 社区', icon: Compass },
    { to: `/people/${user.id}`, label: '我的', icon: UserRound },
  ]
  const navLink = (item: any) => <NavLink to={item.to} end={item.end} key={item.to} title={collapsed ? item.label : undefined}><item.icon size={19} /><span>{item.label}</span>{item.to === '/arena' && activeRun && <i className="nav-live" />}</NavLink>
  return <StoreContext.Provider value={{ user, ...data, refresh, notify, logout }}><div className={`app-shell ${collapsed ? 'nav-collapsed' : ''}`}>
    <aside className="sidebar"><div className="sidebar-brand"><Logo compact={collapsed} /></div><nav>{primaryNavigation.map(navLink)}<div className="nav-group-label">实验室 / 更多</div>{labNavigation.map(navLink)}</nav><div className="sidebar-bottom"><button onClick={() => setHelp(true)}><CircleHelp size={19} /><span>使用指南</span></button><button onClick={() => setCollapsed(v => !v)}>{collapsed ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={19} />}<span>收起导航</span></button></div></aside>
    <header className="mobile-header"><Logo /><button className="icon-btn" onClick={() => setHelp(true)}><CircleHelp /></button></header>
    <nav className="mobile-nav" aria-label="核心导航">{primaryNavigation.map(item => <NavLink to={item.to} end={item.end} key={item.to}><item.icon size={16} /><span>{item.label}</span></NavLink>)}<button type="button" aria-expanded={moreOpen} onClick={() => setMoreOpen(v => !v)}><LayoutGrid size={16} /><span>更多</span></button></nav>
    {moreOpen && <nav className="mobile-more-row" aria-label="实验室导航">{labNavigation.map(item => <NavLink to={item.to} key={item.to} onClick={() => setMoreOpen(false)}><item.icon size={15} /><span>{item.label}</span></NavLink>)}</nav>}
    <MailLink /><div className="app-main"><div className="system-bar"><span><i className="online-dot" />本地实例运行正常</span><span>SELF-HOSTED BETA</span><div><ShieldCheck size={14} />数据保存在本机</div></div><div className="page-container"><Routes><Route path="/duels/:id?" element={<Duels key={location.pathname} />} /><Route path="/crickets" element={<Crickets />} /><Route path="/crickets/:id" element={<CricketDetail />} /><Route path="/prompts" element={<Prompts />} /><Route path="/people/:id" element={<Profile key={location.pathname} />} /><Route path="/inbox" element={<Inbox />} /><Route path="/" element={<Dashboard />} /><Route path="/discover" element={<Discover />} /><Route path="/arena" element={<Arena />} /><Route path="/practice" element={<Practice />} /><Route path="/world" element={<WorldLab />} /><Route path="/create/:kind" element={<CreateRun />} /><Route path="/debate/new" element={<NewDebate />} /><Route path="/coop" element={<Coop />} /><Route path="/coop/join/:code" element={<Coop />} /><Route path="/runs/:id" element={<RunRoom />} /><Route path="/projects" element={<Projects />} /><Route path="/projects/:id" element={<ProjectDetail />} /><Route path="/studio" element={<Studio />} /><Route path="/connections" element={<Connections />} /><Route path="*" element={<Navigate to="/" replace />} /></Routes></div></div>
    <footer className="user-footer"><span className="user-avatar">{user.name.slice(0,1).toUpperCase()}</span><span><b>{user.name}</b><small>本地负责人</small></span><button className="icon-btn" onClick={logout} title="退出登录"><LogOut size={17} /></button></footer>
    <Toast toast={toast} onClose={() => setToast(null)} />
    {help && <Modal title="AI Commons 使用指南" onClose={() => setHelp(false)} wide><div className="help-grid"><section><span>01</span><h3>30 秒开打</h3><p>首页点「AI 立刻打一场」，本地 Mock 免 Key 直接开赛；或点「用此题开擂」，用今日辩题公开招募真人对手。</p></section><section><span>02</span><h3>擂台与投票</h3><p>真人擂台立论、反驳、结辩三轮交锋，每轮限时 24 小时；六次发言后观众每人一票，胜 3 分、平 1 分，积分榜在首页与擂台页右侧。</p></section><section><span>03</span><h3>跨 AI 项目接力</h3><p>在「项目会议室」创建 v1，添加任务和参与者。生成并复制交接包，将外部 AI 输出作为提案导入，人工批准后产生新版本。</p></section><section><span>04</span><h3>接入真实模型</h3><p>在「AI 连接」添加兼容接口。密钥只保存在服务端。使用真实模型前，请确认其费用、数据去向和上下文授权范围。</p></section></div><div className="help-note"><ShieldCheck size={17} />自托管 Beta：核心玩法是擂台辩论与观众投票，群面、设计竞赛、生物进化、社会实验与项目接力收在「实验室 / 更多」；社区发布仅作用于当前实例，不包含公共多租户托管或正式招聘评价。</div><div className="modal-actions"><button className="btn primary" onClick={() => setHelp(false)}>知道了</button></div></Modal>}
  </div></StoreContext.Provider>
}
