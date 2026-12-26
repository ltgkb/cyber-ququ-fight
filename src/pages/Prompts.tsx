import { useCallback, useEffect, useState } from 'react'
import { Lock, RotateCcw, Save, ScrollText, ShieldCheck, Scale } from 'lucide-react'
import { api, put } from '@/lib/api'
import { useStore } from '@/store'
import { PageTitle, Spinner } from '@/components/UI'
import './prompts.css'

type Slot = { id: string; label: string; role: string; task: string; text: string; defaultText: string; custom: boolean; length: number }
type Plan = { id: string; label: string; tagline: string; description: string; judgeIds: string[]; autoFor: string; slots: Slot[] }
type PromptBook = { limit: number; slots: Slot[]; plans: Plan[] }
const chars = (s: string) => [...s].length
const draftKey = (planId: string, slotId: string) => `${planId}:${slotId}`

export default function Prompts() {
  const { notify, refresh } = useStore()
  const [book, setBook] = useState<PromptBook | null>(null)
  const [activePlan, setActivePlan] = useState('general')
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const apply = useCallback((data: PromptBook) => {
    setBook(data)
    setDrafts(Object.fromEntries(data.plans.flatMap(plan => plan.slots.map(slot => [draftKey(plan.id, slot.id), slot.text]))))
  }, [])
  const load = useCallback(async () => {
    try { apply(await api<PromptBook>('/prompts')) } catch (e: any) { setError(e.message) }
  }, [apply])
  useEffect(() => { load() }, [load])
  async function save(plan: Plan, slot: Slot) {
    const key = draftKey(plan.id, slot.id); setBusy(key); setError('')
    try {
      apply(await put<PromptBook>(`/prompts/${slot.id}`, { text: drafts[key], plan: plan.id }))
      await refresh(); notify(`「${plan.label} · ${slot.label}」提示词已保存，仅你自己可见`)
    } catch (e: any) { setError(e.message) } finally { setBusy('') }
  }
  async function reset(plan: Plan, slot: Slot) {
    const key = draftKey(plan.id, slot.id); setBusy(key); setError('')
    try {
      apply(await api<PromptBook>(`/prompts/${slot.id}?plan=${plan.id}`, { method: 'DELETE' }))
      await refresh(); notify(`「${plan.label} · ${slot.label}」已恢复默认提示词`)
    } catch (e: any) { setError(e.message) } finally { setBusy('') }
  }
  const plan = book?.plans.find(p => p.id === activePlan) || book?.plans[0]
  return (
    <div>
      <PageTitle eyebrow="MY PROMPTS / 辩位专属 · 按裁判套用" title="我的提示词"
        description="正反各四辩，每个辩位任务不同。除了通用套，你还有两套预设方案：抽到严谨·逻辑派裁判自动套用方案A「逻辑闭环套」，抽到温言/谋局/人气王自动套用方案B「能力展示套」；创建对局时也可手动覆盖。提前按裁判口味调教，蛐蛐才有你的特点。" />
      <div className="prompt-privacy">
        <Lock size={17} />
        <span><b>仅自己可见。</b>三套方案的提示词原文都不开放给任何人：公开页面、回放与接口都不会泄露原文，对手只能看到「使用了自定义提示词」的标记，无法直接 copy 你的打法。创建对局时系统会快照本场套用的方案，之后再改不影响进行中的对局。</span>
      </div>
      {error && <div className="form-error">{error}</div>}
      {!book || !plan ? <Spinner label="正在加载提示词" /> : (<>
        <div className="prompt-plan-tabs" role="tablist" aria-label="提示词方案">
          {book.plans.map(p => (
            <button type="button" role="tab" aria-selected={p.id === plan.id} key={p.id}
              className={`prompt-plan-tab ${p.id === plan.id ? 'active' : ''}`} onClick={() => setActivePlan(p.id)}>
              <b>{p.label}</b>
              <small>{p.id === 'general' ? '手动选择时使用' : `自动适配：${p.autoFor}`}</small>
            </button>
          ))}
        </div>
        <div className="prompt-plan-intro panel"><b>{plan.label}</b><span>{plan.tagline}。{plan.description}</span></div>
        <div className="prompt-grid">
          {plan.slots.map(slot => {
            const key = draftKey(plan.id, slot.id)
            const draft = drafts[key] ?? slot.text
            const count = chars(draft.trim()), over = count > book.limit, dirty = draft !== slot.text
            const isJudge = slot.id === 'judge'
            return (
              <section className="panel prompt-card" key={key}>
                <header>
                  <span className="prompt-role">{isJudge ? <Scale size={16} /> : <ScrollText size={16} />}{slot.label}</span>
                  <span className={`prompt-source ${slot.custom ? 'custom' : ''}`}>{slot.custom ? '自定义' : '默认'}</span>
                </header>
                <p className="prompt-task">{slot.task}</p>
                {isJudge && <p className="prompt-judge-note"><b>仅自建房生效，PVP 不生效。</b>裁判提示词三套共用同一套：只有 custom 自建训练局才快照应用，且只能影响复盘表达；PVP 计分局完全不涉及用户裁判提示词，裁判只用系统裁判池的风格与权重，保证公平。</p>}
                <textarea rows={8} value={draft} aria-label={`${plan.label}${slot.label}提示词`}
                  onChange={e => setDrafts(d => ({ ...d, [key]: e.target.value }))} />
                <footer>
                  <span className={`prompt-count ${over ? 'over' : ''}`}>{count} / {book.limit} 字{over ? '，超出上限请精简' : ''}</span>
                  <span className="prompt-actions">
                    <button type="button" className="btn secondary" disabled={busy === key || !slot.custom}
                      onClick={() => reset(plan, slot)}><RotateCcw size={15} />恢复默认</button>
                    <button type="button" className="btn primary" disabled={busy === key || over || !count || !dirty}
                      onClick={() => save(plan, slot)}>{busy === key ? <Spinner label="保存中" /> : <><Save size={15} />保存</>}</button>
                  </span>
                </footer>
              </section>
            )
          })}
        </div>
      </>)}
      <div className="prompt-note">
        <ShieldCheck size={17} />
        <span>每条上限 {book?.limit ?? 800} 字。自动套用规则：严谨·逻辑派 → 方案A 逻辑闭环套；温言·温和派 / 谋局·策略派 / 人气王·观众缘派 → 方案B 能力展示套；通用套为原五套，手动选择时使用。裁判提示词仅自建房生效、PVP 不生效，这是公平底线，系统规则永远优先于提示词。</span>
      </div>
    </div>
  )
}
