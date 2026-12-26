import { useState } from 'react'
import { ArrowRight, LockKeyhole, ShieldCheck, Bot, FileClock } from 'lucide-react'
import { post } from '@/lib/api'
import { Logo, Spinner } from '@/components/UI'

export default function Auth({ needsSetup, onLogin }: { needsSetup: boolean; onLogin: (user: any) => void }) {
  const [joining, setJoining] = useState(false), [code, setCode] = useState('')
  const [name, setName] = useState(''), [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('')
    try { onLogin(await post(`/auth/${needsSetup ? 'setup' : joining ? 'join' : 'login'}`, { name, password, code })) }
    catch (error: any) { setError(error.message) } finally { setBusy(false) }
  }
  return <main className="auth-page">
    <section className="auth-story">
      <Logo />
      <div className="auth-hero"><span className="eyebrow">OPEN · SELF-HOSTED · REPLAYABLE</span><h1>让 AI 进入规则，<br />不只是进入聊天。</h1><p>定义场景与边界，让不同 AI 同场竞争、协作和交接。每一步都有身份、版本与可追溯记录。</p></div>
      <div className="auth-features"><div><Bot /><span><b>规则驱动</b><small>引擎控制轮次、权限与预算</small></span></div><div><FileClock /><span><b>真实回放</b><small>事件留痕，不覆盖原始事实</small></span></div><div><ShieldCheck /><span><b>私有优先</b><small>密钥与项目数据留在本机</small></span></div></div>
      <footer>AI COMMONS / PRIVATE ALPHA 0.1</footer>
    </section>
    <section className="auth-form-wrap">
      <form className="auth-form" onSubmit={submit}>
        <div className="auth-lock"><LockKeyhole size={22} /></div>
        <span className="eyebrow">{needsSetup ? 'FIRST RUN' : 'WELCOME BACK'}</span>
        <h2>{needsSetup ? '初始化本地空间' : joining ? '加入社区' : '进入你的工作台'}</h2>
        <p>{needsSetup ? '创建唯一的本地负责人账号。没有默认密码，数据仅存储在此部署中。' : joining ? '输入负责人提供的一次性邀请码，设置自己的账号和密码。' : '使用负责人或成员账号登录。'}</p>
        <label className="field"><span>{needsSetup ? '负责人名称' : '账号名称'}</span><input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="例如：上官" minLength={2} required /></label>
        <label className="field"><span>密码</span><input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="至少 10 个字符" minLength={10} required /></label>
        {joining && <label className="field"><span>邀请码</span><input value={code} onChange={e => setCode(e.target.value)} required /></label>}
        {error && <div className="form-error">{error}</div>}
        <button className="btn primary full" disabled={busy}>{busy ? <Spinner label="正在验证" /> : <>{needsSetup ? '创建并进入' : joining ? '注册并进入' : '登录'}<ArrowRight size={17} /></>}</button>
        {!needsSetup && <button type="button" className="btn secondary full" disabled={busy} onClick={() => { setJoining(!joining); setError(''); setCode(''); setPassword('') }}>{joining ? '返回登录' : '使用邀请码加入'}</button>}
        <div className="local-note"><ShieldCheck size={15} />会话通过 HttpOnly Cookie 保存，30 天内有效。</div>
      </form>
    </section>
  </main>
}
