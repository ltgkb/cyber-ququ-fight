import { X, LoaderCircle, CheckCircle2, AlertTriangle } from 'lucide-react'
import type { ReactNode } from 'react'

export function Logo({ compact = false }: { compact?: boolean }) {
  return <div className={`logo ${compact ? 'compact' : ''}`}>
    <span className="logo-mark"><i /><i /><i /><i /><b /></span>
    {!compact && <span><strong>AI COMMONS</strong><small>赛博斗蛐蛐</small></span>}
  </div>
}
export function Modal({ title, children, onClose, wide = false }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
    <section className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} onKeyDown={e => { if (e.key === 'Escape') onClose() }}>
      <div className="modal-head"><h2>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="关闭"><X size={18} /></button></div>
      {children}
    </section>
  </div>
}
export function Empty({ icon, title, text, action }: { icon?: ReactNode; title: string; text: string; action?: ReactNode }) {
  return <div className="empty-state">{icon}<h3>{title}</h3><p>{text}</p>{action}</div>
}
export function Spinner({ label = '处理中' }: { label?: string }) { return <span className="spinner"><LoaderCircle size={16} className="spin" />{label}</span> }
export function Toast({ toast, onClose }: { toast: { message: string; tone: string } | null; onClose: () => void }) {
  if (!toast) return null
  return <div className={`toast ${toast.tone}`} role="status">{toast.tone === 'error' ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}<span>{toast.message}</span><button onClick={onClose} aria-label="关闭提示"><X size={15} /></button></div>
}
export function Status({ value }: { value: string }) {
  const labels: Record<string, string> = { ready: '就绪', lobby: '合作大厅', running: '运行中', waiting: '等待真人', paused: '已暂停', completed: '已完成', failed: '异常', cancelled: '已终止', ready_connection: '可用', untested: '未测试', error: '连接异常' }
  return <span className={`status status-${value}`}><i />{labels[value] || value}</span>
}
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
}
export function PageTitle({ eyebrow, title, description, actions }: { eyebrow?: string; title: string; description: string; actions?: ReactNode }) {
  return <div className="page-title"><div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h1>{title}</h1><p>{description}</p></div>{actions && <div className="page-actions">{actions}</div>}</div>
}
