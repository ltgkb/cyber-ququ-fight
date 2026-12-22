import Duels from '@/pages/Duels'
import { useCallback, useEffect, useState } from 'react'
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router'
import { Trophy, LayoutDashboard, Swords, FolderKanban, Blocks, Cable, CircleHelp, LogOut, PanelLeftClose, PanelLeftOpen, ShieldCheck, Compass, GraduationCap, FlaskConical } from 'lucide-react'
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

const navigation = [
  { to: '/', label: '工作台', icon: LayoutDashboard, end: true },
  { to: '/discover', label: '发现 / 社区', icon: Compass },
  { to: '/duels', label: '社区擂台', icon: Trophy },
  { to: '/arena', label: '竞技场', icon: Swords },
  { to: '/practice', label: '训练场', icon: GraduationCap },
  { to: '/world', label: 'World Lab', icon: FlaskConical },
  { to: '/projects', label: '项目会议室', icon: FolderKanban },
  { to: '/studio', label: '场景工坊', icon: Blocks },
  { to: '/connections', label: 'AI 连接', icon: Cable },
]

export default function App() {
  const [loading, setLoading] = useState(true), [needsSetup, setNeedsSetup] = useState(false), [user, setUser] = useState<any>(null)
  const [data, setData] = useState({ connections: [], scenes: [], runs: [], projects: [], publications: [], grants: [] }), [toast, setToast] = useState<any>(null)
  const [collapsed, setCollapsed] = useState(false), [help, setHelp] = useState(false), location = useLocation(), navigate = useNavigate()
  const notify = useCallback((message: string, tone: 'ok' | 'error' = 'ok') => setToast({ message, tone }), [])
  const refresh = useCallback(async () => { const result = await api('/bootstrap'); setData(result) }, [])
  useEffect(() => {
    api('/auth/status').then(async status => { setNeedsSetup(status.needsSetup); setUser(status.user); if (status.user) await refresh() }).catch(e => notify(e.message,'error')).finally(() => setLoading(false))
  }, [])
  useEffect(() => { const handler = () => setUser(null); window.addEventListener('commons:unauthorized',handler); return () => window.removeEventListener('commons:unauthorized',handler) }, [])
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(null), 3600); return () => clearTimeout(timer) }, [toast])
  async function loggedIn(user: any) { await refresh(); setNeedsSetup(false); setUser(user) }
  async function logout() { await post('/auth/logout'); setUser(null); setData({connections:[],scenes:[],runs:[],projects:[],publications:[],grants:[]}); navigate('/') }
  if (loading) return <div className="app-loading"><Logo /><span className="loading-line"><i /></span><p>正在恢复本地工作区</p></div>
  if (!user) return <><Auth needsSetup={needsSetup} onLogin={loggedIn} /><Toast toast={toast} onClose={() => setToast(null)} /></>
  const activeRun = data.runs.find((r: any) => ['running','waiting'].includes(r.status))
  return <StoreContext.Provider value={{ user, ...data, refresh, notify }}><div className={`app-shell ${collapsed ? 'nav-collapsed' : ''}`}>
    <aside className="sidebar"><div className="sidebar-brand"><Logo compact={collapsed} /></div><nav>{navigation.map(item => <NavLink to={item.to} end={item.end} key={item.to} title={collapsed ? item.label : undefined}><item.icon size={19} /><span>{item.label}</span>{item.to === '/arena' && activeRun && <i className="nav-live" />}</NavLink>)}</nav><div className="sidebar-bottom"><button onClick={() => setHelp(true)}><CircleHelp size={19} /><span>使用指南</span></button><button onClick={() => setCollapsed(v => !v)}>{collapsed ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={19} />}<span>收起导航</span></button></div></aside>
    <header className="mobile-header"><Logo /><button className="icon-btn" onClick={() => setHelp(true)}><CircleHelp /></button></header>
    <nav className="mobile-nav" aria-label="全部功能导航">{navigation.map(item => <NavLink to={item.to} end={item.end} key={item.to}><item.icon size={16} /><span>{item.label}</span></NavLink>)}</nav>
    <MailLink /><div className="app-main"><div className="system-bar"><span><i className="online-dot" />本地实例运行正常</span><span>SELF-HOSTED BETA</span><div><ShieldCheck size={14} />数据保存在本机</div></div><div className="page-container"><Routes><Route path="/duels/:id?" element={<Duels key={location.pathname} />} /><Route path="/people/:id" element={<Profile key={location.pathname} />} /><Route path="/inbox" element={<Inbox />} /><Route path="/" element={<Dashboard />} /><Route path="/discover" element={<Discover />} /><Route path="/arena" element={<Arena />} /><Route path="/practice" element={<Practice />} /><Route path="/world" element={<WorldLab />} /><Route path="/create/:kind" element={<CreateRun />} /><Route path="/debate/new" element={<NewDebate />} /><Route path="/runs/:id" element={<RunRoom />} /><Route path="/projects" element={<Projects />} /><Route path="/projects/:id" element={<ProjectDetail />} /><Route path="/studio" element={<Studio />} /><Route path="/connections" element={<Connections />} /><Route path="*" element={<Navigate to="/" replace />} /></Routes></div></div>
    <footer className="user-footer"><span className="user-avatar">{user.name.slice(0,1).toUpperCase()}</span><span><b>{user.name}</b><small>本地负责人</small></span><button className="icon-btn" onClick={logout} title="退出登录"><LogOut size={17} /></button></footer>
    <Toast toast={toast} onClose={() => setToast(null)} />
    {help && <Modal title="AI Commons 使用指南" onClose={() => setHelp(false)} wide><div className="help-grid"><section><span>01</span><h3>无 Key 跑一场辩论</h3><p>进入「竞技场」→「创建对局」，保持三个席位为本地 Mock。确认开赛后可暂停、恢复、终止，完成后查看裁判复盘与事件回放。</p></section><section><span>02</span><h3>真人参与训练</h3><p>创建对局时选择「真人占一席」。只有轮到你的辩位时才能提交发言；重复点击不会重复推进赛程。</p></section><section><span>03</span><h3>跨 AI 项目接力</h3><p>在「项目会议室」创建 v1，添加任务和参与者。生成并复制交接包，将外部 AI 输出作为提案导入，人工批准后产生新版本。</p></section><section><span>04</span><h3>接入真实模型</h3><p>在「AI 连接」添加兼容接口。密钥只保存在服务端。使用真实模型前，请确认其费用、数据去向和上下文授权范围。</p></section></div><div className="help-note"><ShieldCheck size={17} />自托管 Beta：五类场景可从训练场、竞技场、World Lab 与发现页进入；社区发布仅作用于当前实例，不包含公共多租户托管、在线排行榜或正式招聘评价。</div><div className="modal-actions"><button className="btn primary" onClick={() => setHelp(false)}>知道了</button></div></Modal>}
  </div></StoreContext.Provider>
}
