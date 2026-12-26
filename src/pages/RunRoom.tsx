import { topics } from '@/lib/challenges'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Pause, Play, Square, RotateCcw, FileJson, FileText, Send, ShieldCheck, Bot, User, Scale, ListTree, CircleAlert, ArrowLeft, Copy, Check, Upload, Hand, LockKeyhole, ThumbsUp, Dna, Users, CloudRain, Sun, Wheat, BriefcaseBusiness, Palette } from 'lucide-react'
import { api, post } from '@/lib/api'
import { useStore, time } from '@/store'
import { Status, Spinner, Modal, Empty } from '@/components/UI'
import Radar, { ABILITY_DIMS } from '@/components/Radar'
import { Trophy, KeyRound, MessageSquare, FastForward } from 'lucide-react'
import './coop.css'

const kindLabel: Record<string, string> = { debate: 'LIVE DEBATE', interview: 'GROUP INTERVIEW', design: 'BLIND DESIGN CONTEST', evolution: 'ECOLOGY WORLD', society: 'SOCIETY WORLD' }

export default function RunRoom() {
  const { id = '' } = useParams(), { user, crickets, connections, refresh, notify } = useStore(), navigate = useNavigate()
  const [run, setRun] = useState<any>(null), [error, setError] = useState(''), [tab, setTab] = useState<'live'|'replay'|'report'>('live')
  const [speech, setSpeech] = useState(''), [expand, setExpand] = useState(true), [expandConnectionId, setExpandConnectionId] = useState(''), [pasteChars, setPasteChars] = useState(0), [busy, setBusy] = useState(false), [cancelOpen, setCancelOpen] = useState(false), [copied, setCopied] = useState(false)
  const [publishOpen, setPublishOpen] = useState<any>(null), [publishConfirmed, setPublishConfirmed] = useState(false)
  const [replayIndex, setReplayIndex] = useState(0), [replaying, setReplaying] = useState(false), speechKey = useRef('')
  const load = useCallback(async () => { try { setRun(await api(`/runs/${id}`)) } catch (e: any) { setError(e.message) } }, [id])
  useEffect(() => { load() }, [load])
  useEffect(() => { if (!run || (['completed','cancelled'].includes(run.status) && !run.coop)) return; const timer = setInterval(load, run.coop && ['completed','cancelled'].includes(run.status) ? 3000 : 900); return () => clearInterval(timer) }, [run?.status, Boolean(run?.coop), load])
  useEffect(() => { if (run?.result) setTab(current => current === 'live' && run.status === 'completed' ? 'report' : current) }, [run?.status, Boolean(run?.result)])
  useEffect(() => { if (!replaying || !run) return; if (replayIndex >= run.events.length) { setReplaying(false); return }; const timer = setTimeout(() => setReplayIndex(i => i + 1), 850); return () => clearTimeout(timer) }, [replaying, replayIndex, run?.events.length])
  const currentStep = run?.schedule[run.turnIndex]
  const participant = (seat: string) => run?.participants.find((p: any) => p.seat === seat)
  const speeches = useMemo(() => (run?.events || []).filter((e: any) => e.type === 'speech'), [run])
  async function control(action: string) {
    setBusy(true)
    try { const next = await post(`/runs/${id}/${action}`); setRun(next); await refresh(); if (action === 'clone') navigate(`/runs/${next.id}`) }
    catch (e: any) { notify(e.message, 'error') } finally { setBusy(false) }
  }
  async function coopAct(action: string, body: any = {}) {
    setBusy(true)
    try { const next = await post(`/runs/${id}/coop/${action}`, body); if (next?.id) setRun(next); else await load(); await refresh() }
    catch (e: any) { notify(e.message, 'error') } finally { setBusy(false) }
  }
  async function submitSpeech(e: React.FormEvent) {
    e.preventDefault(); if (!speech.trim()) return
    setBusy(true); speechKey.current ||= crypto.randomUUID()
    try { setRun(await post(`/runs/${id}/speak`, { text: speech, idempotencyKey: speechKey.current, pasteChars,
      expand: Boolean(kind === 'debate' && run?.coop?.difficulty !== 'hell' && expand), expandConnectionId: expandConnectionId || undefined })); setSpeech(''); setPasteChars(0); speechKey.current = ''; notify('发言已提交，事件序号已写入') }
    catch (e: any) { notify(e.message, 'error') } finally { setBusy(false) }
  }
  async function vote(submissionEventId: string) { setBusy(true); try { setRun(await post(`/runs/${id}/vote`, { submissionEventId })); notify('人工投票已更新，与 AI 评分分开记录') } catch (e: any) { notify(e.message, 'error') } finally { setBusy(false) } }
  async function intervene(action: string) { setBusy(true); try { setRun(await post(`/runs/${id}/intervene`, { action })); notify('人工介入已写入事件流') } catch (e: any) { notify(e.message, 'error') } finally { setBusy(false) } }
  function copySummary() {
    const text = run.kind === 'debate' && run.result ? `${run.topic}\n正方 ${run.result.scores.pro} / 反方 ${run.result.scores.con}\n${run.result.uncertainty}` : `${run.topic}\n${run.sceneName}\n${run.result ? JSON.stringify(run.result, null, 2) : `状态：${run.status}`}`
    navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1600)
  }
  if (error) return <Empty icon={<CircleAlert />} title="无法打开对局" text={error} action={<button className="btn secondary" onClick={() => navigate('/arena')}>返回列表</button>} />
  if (!run) return <div className="page-loading"><Spinner label="正在恢复对局记录" /></div>
  const kind = run.kind || 'debate', shownEvents = tab === 'replay' ? run.events.slice(0, replayIndex) : run.events
  const waitingHuman = run.status === 'waiting' && participant(currentStep?.seat)?.kind === 'human'
  const waitingMine = waitingHuman && (!participant(currentStep?.seat)?.userId || participant(currentStep?.seat)?.userId === user.id)
  const isCoopHost = Boolean(run.coop && run.coop.hostId === user.id)
  const speechLimit = run.coop?.difficulty === 'hell' ? 2000 : 1200
  const phaseProgress = Math.round(run.turnIndex / run.schedule.length * 100), judge = participant('judge')
  return <div className={`room-page kind-${kind}`}>
    <div className="room-top"><button className="back-link" onClick={() => navigate(kind === 'interview' ? '/practice' : ['evolution','society'].includes(kind) ? '/world' : '/arena')}><ArrowLeft size={16} />返回场景</button><div className="room-breadcrumb"><span>{run.sceneName}</span><i>/</i><span>{run.id}</span></div><div className="room-top-actions"><button className="btn tiny secondary" onClick={copySummary}>{copied ? <Check size={15} /> : <Copy size={15} />}复制摘要</button>{run.status === 'completed' && (!run.coop || isCoopHost) && <button className="btn tiny secondary" disabled={busy} onClick={async () => {
      setBusy(true); setPublishConfirmed(false)
      try { setPublishOpen(await post('/community/preview-run', { runId: run.id })) }
      catch (e: any) { notify(e.message, 'error') } finally { setBusy(false) }
    }}><Upload size={15} />发布脱敏回放</button>}<a className="btn tiny secondary" href={`/api/runs/${run.id}/export?format=json`}><FileJson size={15} />JSON</a><a className="btn tiny secondary" href={`/api/runs/${run.id}/export?format=md`}><FileText size={15} />Markdown</a></div></div>
    <header className="match-header"><div><span className="eyebrow">{kindLabel[kind]} · RULESET {run.sceneVersion}</span><h1>{run.topic}</h1><div className="match-meta"><Status value={run.status} /><span>当前：{currentStep?.phaseName || '赛程结束'}</span><span>创建于 {time(run.createdAt)}</span></div></div><div className="match-controls">{kind === 'interview' && run.status === 'running' && <button className="btn secondary" disabled={busy} onClick={() => control('request-speech')}><Hand size={16} />请求发言</button>}{['running','waiting'].includes(run.status) && (!run.coop || isCoopHost) && <button className="btn secondary" disabled={busy} onClick={() => control('pause')}><Pause size={16} />暂停</button>}{['paused','failed'].includes(run.status) && (!run.coop || isCoopHost) && <button className="btn primary" disabled={busy || ['BUDGET_CALLS','BUDGET_TIME'].includes(run.error?.code)} onClick={() => control('resume')}><Play size={16} />{run.status === 'failed' ? '重试当前席位' : '恢复对局'}</button>}{run.status === 'lobby' && isCoopHost && <button className="btn primary" disabled={busy} onClick={() => coopAct('start')}><Play size={16} />开始比赛</button>}{run.status === 'ready' && <button className="btn primary" onClick={() => control('start')}><Play size={16} />开始</button>}{!['completed','cancelled'].includes(run.status) && (!run.coop || isCoopHost) && <button className="btn danger-ghost" onClick={() => setCancelOpen(true)}><Square size={15} />终止</button>}{['completed','cancelled'].includes(run.status) && (!run.coop || isCoopHost) && <button className="btn primary" disabled={busy} onClick={() => control('clone')}><RotateCcw size={16} />同规则重跑</button>}</div></header>
    {kind === 'debate' ? <div className="scoreboard"><div className="score-team pro"><span>PROPOSITION / 正方</span><b>{run.result?.scores.pro ?? '—'}</b><div>{run.participants.filter((p: any) => p.team === 'pro').map((p: any) => <ParticipantChip p={p} key={p.seat} active={currentStep?.seat === p.seat} />)}</div></div><div className="score-center"><span>{currentStep?.phaseName || (run.status === 'completed' ? '比赛结束' : '等待控制')}</span><b>{String(run.turnIndex).padStart(2,'0')}<i>/</i>{String(run.schedule.length).padStart(2,'0')}</b><div className="progress-track"><i style={{ width: `${phaseProgress}%` }} /></div><small>赛程进度 {phaseProgress}%</small></div><div className="score-team con"><span>OPPOSITION / 反方</span><b>{run.result?.scores.con ?? '—'}</b><div>{run.participants.filter((p: any) => p.team === 'con').map((p: any) => <ParticipantChip p={p} key={p.seat} active={currentStep?.seat === p.seat} />)}</div></div></div> : <div className="special-runbar"><div className="special-participants">{run.participants.map((p: any) => <ParticipantChip p={p} key={p.seat} active={currentStep?.seat === p.seat} />)}</div><div className="special-progress"><span>{currentStep?.phaseName || '运行结束'}</span><b>{run.turnIndex} / {run.schedule.length}</b><div className="progress-track"><i style={{ width: `${phaseProgress}%` }} /></div></div></div>}
    <CricketCards run={run} />
    {run.coop && <CoopPanel run={run} user={user} crickets={crickets || []} busy={busy} act={coopAct} notify={notify} currentSeat={currentStep?.seat} />}
    {kind === 'debate' && run.judge && <section className="panel" aria-label="本场裁判" style={{ padding: '14px 18px', margin: '14px 0' }}>
      <span className="eyebrow">本场裁判 · 开赛前随机抽定，不可重抽</span>
      <h3 style={{ margin: '6px 0' }}><Scale size={17} /> {run.judge.name} · {run.judge.style}</h3>
      <p style={{ margin: '4px 0' }}>{run.judge.tagline}。{run.judge.description}</p>
      <small>六维加权总分定胜负，具体权重不公开，凭临场判断打。{run.promptPlan && <>本场提示词方案：<b>{run.promptPlan.label}</b>（{run.promptPlan.mode === 'auto' ? '按裁判自动套用' : '手动选择'}）。</>}{run.matchMode && <>本局模式：<b>{(run.matchMode === 'pvp' || (run.coop && (run.coop.feeMode || 'host') === 'split')) ? 'PVP 计分局（不使用用户裁判提示词）' : 'custom 自建训练局'}</b>。</>}</small>
    </section>}
    {run.error && <div className="room-alert"><CircleAlert size={18} /><div><b>{run.error.code}</b><p>{run.error.message}</p></div></div>}
    <div className="room-tabs"><button className={tab === 'live' ? 'active' : ''} onClick={() => setTab('live')}><ListTree size={16} />现场事件</button><button className={tab === 'replay' ? 'active' : ''} onClick={() => { setTab('replay'); setReplayIndex(run.events.length) }}><RotateCcw size={16} />事件回放</button><button className={tab === 'report' ? 'active' : ''} onClick={() => setTab('report')}><Scale size={16} />{kind === 'design' ? '盲评与揭晓' : ['evolution','society'].includes(kind) ? '实验报告' : '训练复盘'}{run.result && <i />}</button></div>
    <div className="room-layout"><main className="transcript-panel">
      {tab === 'report' ? <Report run={run} onVote={vote} busy={busy} /> : <>
        {tab === 'replay' && <div className="replay-controls"><button className="icon-btn" onClick={() => { if (replayIndex >= run.events.length) setReplayIndex(0); setReplaying(v => !v) }} aria-label={replaying ? '暂停回放' : '播放回放'}>{replaying ? <Pause /> : <Play />}</button><input aria-label="回放进度" type="range" min={0} max={run.events.length} value={replayIndex} onChange={e => { setReplayIndex(Number(e.target.value)); setReplaying(false) }} /><span>{replayIndex} / {run.events.length}</span><button className="btn tiny ghost" onClick={() => { setReplayIndex(0); setReplaying(false) }}>归零</button></div>}
        <div className="event-stream">{shownEvents.map((event: any) => <Event event={event} participant={participant} key={event.id} />)}{run.status === 'running' && tab === 'live' && <div className="thinking-row"><span className="thinking-dots"><i/><i/><i/></span><div><b>{participant(currentStep?.seat)?.name || '世界引擎'} 正在生成</b><small>{participant(currentStep?.seat)?.modelLabel || '权威状态计算'} · 晚到结果不会覆盖已提交事件</small></div></div>}{!shownEvents.length && <Empty title="事件流为空" text="开始运行后，系统事件和合法动作会按稳定序号写入。" />}</div>
      </>}
      {waitingHuman && !waitingMine && tab === 'live' && <div className="panel coop-panel" role="status"><b>等待队友 {participant(currentStep.seat).name} 发言</b><small>{currentStep.phaseName} · 只有席位本人能提交，你可以在队内频道商量战术。</small></div>}
      {waitingMine && tab === 'live' && <form className="speech-composer" onSubmit={submitSpeech}><div><span><User size={15} />轮到你了 · {participant(currentStep.seat).name}</span><small>{currentStep.phaseName} · 最多 {speechLimit} 字{run.coop?.difficulty === 'hell' ? ' · 地狱档无 AI 辅助，原文直交' : ''}</small></div><textarea autoFocus value={speech} onChange={e => setSpeech(e.target.value)} onPaste={e => setPasteChars(v => v + (e.clipboardData.getData('text')?.length || 0))} maxLength={speechLimit} placeholder={kind === 'debate' && run.coop?.difficulty !== 'hell' && expand ? '写要点/提纲即可，AI 会保留原意扩写成完整发言…' : currentStep.phase === 'cross' ? '提出明确问题，或回应对方质询…' : kind === 'interview' ? '表达观点、回应分歧或推进共同方案…' : '输入你的主张、回应或总结…'} required />{kind === 'debate' && <div className="expand-row">{run.coop?.difficulty === 'hell'
        ? <span>地狱档禁用 AI 扩写：真人原文直接提交，大段粘贴会被标注。</span>
        : <><label><input type="checkbox" checked={expand} onChange={e => setExpand(e.target.checked)} /> AI 扩写（写要点即可，保留原意，标注提纲+扩写，计入预算）</label>
          {(run.matchMode === 'pvp' || (run.coop && (run.coop.feeMode || 'host') === 'split'))
            ? <span>扩写用你自己的模型连接、各付各的：<select aria-label="扩写连接" value={expandConnectionId} onChange={e => setExpandConnectionId(e.target.value)}><option value="">自动选我的真实连接</option>{connections.filter((c: any) => c.provider !== 'mock').map((c: any) => <option key={c.id} value={c.id}>{c.name} · {c.model}</option>)}</select>{!connections.some((c: any) => c.provider !== 'mock') && '（无真实连接则不可扩写，请原文提交）'}</span>
            : <span>{run.coop ? ((run.coop.feeMode || 'host') === 'host' ? '扩写用房主模型连接、房主付费。' : '本房各付各的：扩写用你自己的模型连接，无连接请原文提交。') : '自建房扩写用房主模型连接。'}</span>}</>}</div>}<div><span>{speech.length} / {speechLimit}</span><div className="composer-actions">{currentStep.optional && <button type="button" className="btn secondary" disabled={busy} onClick={() => control('pass')}>跳过本次</button>}<button className="btn primary" disabled={busy || !speech.trim()}>{busy ? <Spinner /> : <><Send size={16} />提交发言</>}</button></div></div></form>}
    </main><aside className="room-aside"><section className="panel"><div className="panel-head"><h3>运行状态</h3><span className="mono">{run.id}</span></div><dl className="run-facts"><div><dt>规则版本</dt><dd>{run.sceneVersion}</dd></div><div><dt>状态版本</dt><dd>v{run.events.at(-1)?.stateVersion || 0}</dd></div><div><dt>调用预算</dt><dd>{run.usage.calls} / {run.budget.maxCalls}</dd></div><div><dt>Token 实测</dt><dd>{run.usage.inputTokens + run.usage.outputTokens || '未知'}</dd></div><div><dt>时间上限</dt><dd>{run.budget.maxMinutes} 分钟</dd></div><div><dt>可见范围</dt><dd>私有</dd></div></dl><div className="budget-bar"><i style={{ width: `${Math.min(100,run.usage.calls/run.budget.maxCalls*100)}%` }} /></div></section>
      {run.world && <WorldPanel run={run} onIntervene={intervene} busy={busy} />}
      <section className="panel"><div className="panel-head"><h3>模型与身份</h3></div>{judge && <div className="judge-chip"><Scale size={16} /><span><b>{judge.name}</b><small>{judge.modelLabel} · {judge.model} · {kind === 'design' ? '仅匿名作品' : '仅公开记录'}</small></span></div>}{run.participants.filter((p: any) => p.team !== 'judge').map((p: any) => <div className="model-row" key={p.seat}><span className={`team-dot ${p.team}`} /><span>{p.name}</span><small>{p.kind === 'human' ? '真人' : p.modelLabel}</small></div>)}</section><section className="privacy-note"><ShieldCheck size={17} /><p><b>公开回放独立脱敏</b><br />不包含 API Key、队伍私有策略、项目文件或未公开输入。</p></section></aside></div>
    {cancelOpen && <Modal title="终止这场运行？" onClose={() => setCancelOpen(false)}><p className="modal-copy">终止后不再发起模型调用。已提交的事件与用量会保留，此操作不会删除历史。</p><div className="modal-actions"><button className="btn secondary" onClick={() => setCancelOpen(false)}>继续运行</button><button className="btn danger" onClick={async () => { await control('cancel'); setCancelOpen(false) }}>确认终止</button></div></Modal>}
    {publishOpen && <Modal title="发布独立脱敏回放" onClose={() => setPublishOpen(false)} wide><p className="modal-copy">公开快照只包含主题、公共事件、模型标识、规则版本与结果；不会包含原始场景输入、私有策略、项目文件或连接凭据。请检查公共发言正文。</p><div className="publish-preview"><div className="world-stat-grid"><div><small>公共事件</small><b>{run.events.filter((e: any) => e.visibility === 'public').length}</b></div><div><small>参与者</small><b>{run.participants.length}</b></div><div><small>规则版本</small><b>{run.sceneVersion}</b></div></div><pre>{JSON.stringify(publishOpen, null, 2)}</pre></div><label className="check-row"><input type="checkbox" checked={publishConfirmed} onChange={e => setPublishConfirmed(e.target.checked)} />我已检查公共发言和结果，确认可以公开；撤回后无法追回他人已下载副本</label><div className="modal-actions"><button className="btn secondary" onClick={() => setPublishOpen(false)}>取消</button><button className="btn primary" disabled={!publishConfirmed || busy} onClick={async () => { setBusy(true); try { await post('/community/publish-run', { runId: run.id, confirm: true }); await refresh(); notify('脱敏回放已发布到发现页'); setPublishOpen(false)
      const challenge = topics.findIndex(([topic]) => topic === run.topic)
      if (run.kind === 'debate' && challenge >= 0) navigate('/discover?challenge=' + challenge) } catch (e: any) { notify(e.message, 'error') } finally { setBusy(false) } }}>确认公开发布</button></div></Modal>}
  </div>
}

function ParticipantChip({ p, active }: { p: any; active: boolean }) { return <span className={`participant-chip ${active ? 'active' : ''}`} title={p.cricket ? `${p.cricket.personalityLabel} · ${p.cricket.rank.label} ${p.cricket.rating}` : `${p.modelLabel} · ${p.model}`}>{p.cricket ? <i className="cricket-dot" style={{ background: p.cricket.color }}>{p.cricket.initial}</i> : p.kind === 'human' ? <User size={12} /> : <Bot size={12} />}{p.name}{p.cricket && <small> {p.cricket.rank.label}</small>}{p.promptSource && <small title="辩位提示词来源（原文仅本人可见）"> · {p.promptSource === 'custom' ? '自定义' : '默认'}</small>}</span> }
function CricketCards({ run }: { run: any }) {
  const fighters = (run.participants || []).filter((p: any) => p.cricket)
  if (!fighters.length) return null
  const settlement = new Map((run.cricketSettlement || []).map((s: any) => [s.cricketId, s]))
  return <section className="cricket-cards" aria-label="出战蛐蛐">{fighters.map((p: any) => {
    const c = p.cricket, s: any = settlement.get(c.id)
    return <Link key={p.seat} to={`/crickets/${c.id}`} className={`cricket-card ${p.team}`}>
      <i className="cricket-avatar" style={{ background: c.color }}>{c.initial}</i>
      <span><b>{c.name}</b><small>{p.team === 'pro' ? '正方' : '反方'}{'一二三四'[Number(p.seat[3]) - 1] || ''}辩 · {c.personalityLabel} · {c.rank.label} {c.rating} 分</small>
      <small>{c.stats.wins} 胜 / {c.stats.draws} 平 / {c.stats.losses} 负{c.motto ? ` · 「${c.motto}」` : ''}</small></span>
      {s && <strong className={s.delta > 0 ? 'up' : s.delta < 0 ? 'down' : ''}>{s.result === 'win' ? '胜' : s.result === 'draw' ? '平' : '负'} {s.delta > 0 ? '+' : ''}{s.delta}{s.capped ? '（防刷封顶）' : ''}</strong>}
    </Link>
  })}</section>
}
function Event({ event, participant }: { event: any; participant: (seat: string) => any }) {
  if (event.type === 'speech') { const p = participant(event.actor); const teamText = p?.team === 'pro' ? 'PRO' : p?.team === 'con' ? 'CON' : p?.kind === 'human' ? 'HUMAN' : 'AI'; return <article className={`speech-event ${p?.team}`} id={event.id}><div className="event-rail"><span>{String(event.seq).padStart(2,'0')}</span><i /></div><div className="speech-body"><div className="speech-head"><div><span className={`team-label ${p?.team}`}>{teamText}</span><b>{p?.name}</b><small>{event.payload.sourceLabel || (p?.kind === 'human' ? '真人原文' : `${p?.modelLabel} · ${p?.model}`)}{event.payload.suspectedPaste ? ' · 疑似粘贴' : ''}</small></div><span>{event.payload.phaseName}</span></div><p>{event.payload.text}</p>{event.payload.outline && <details className="speech-outline"><summary>真人提纲（扩写对照）</summary><p>{event.payload.outline}</p></details>}{event.payload.suspectedPaste && <p className="paste-flag">疑似大段粘贴（{event.payload.pasteChars} 字），荣誉制标注。</p>}<footer><span>{event.id}</span><time>{time(event.createdAt)}</time></footer></div></article> }
  if (event.type === 'submission') { const p = participant(event.actor); return <article className="speech-event submission-event" id={event.id}><div className="event-rail"><span>{String(event.seq).padStart(2,'0')}</span><i /></div><div className="speech-body"><div className="speech-head"><div><span className="team-label creator"><LockKeyhole size={11} />已锁定</span><b>{p?.name}</b><small>{p?.modelLabel}</small></div><span>{event.payload.phaseName}</span></div><p>{event.payload.text}</p><footer><span>{event.id}</span><time>{time(event.createdAt)}</time></footer></div></article> }
  if (event.type === 'world.action') return <article className="world-event" id={event.id}><span className="mono">#{event.seq}</span><div><b>{participant(event.actor)?.name} · {event.payload.action}</b><p>{JSON.stringify({ ...event.payload, ledger: undefined, resources: undefined, species: undefined })}</p></div><span>R{event.payload.round}</span></article>
  if (event.type === 'evaluation') return <article className="system-event important"><Scale size={16} /><div><b>结构化评审 / 实验报告已提交</b><p>评分、状态、理由和引用已锁定，可前往复盘查看。</p></div><span>#{event.seq}</span></article>
  if (event.type === 'call.started') return null
  if (event.type === 'call.failed' || event.type === 'run.failed') return <article className="system-event error"><CircleAlert size={16} /><div><b>{event.payload.code}</b><p>{event.payload.message}</p></div><span>#{event.seq}</span></article>
  const labels: Record<string,string> = { 'run.created':'运行配置已锁定','run.started':'运行开始','run.paused':'调度已暂停','run.resumed':'运行已恢复','run.waiting':'等待真人席位','run.completed':'运行完成','run.cancelled':'运行已终止','submission.locked':'作品提交已锁定','review.locked':'本轮盲评已锁定','speech.requested':'真人请求发言已排队','speech.passed':'真人跳过可选发言','environment.settled':'环境结算完成','intervention':'房主人工介入','vote.updated':'人工投票已更新','coop.lobby':'合作房大厅','coop.joined':'队友加入','coop.seat':'认领辩位','coop.kicked':'队友移出','coop.host':'房主转让','coop.locked':'席位锁定','coop.timeout':'AI 代打','coop.force':'房主强制推进','coop.reminder':'等待提醒' }
  return <article className={`system-event ${event.type === 'intervention' ? 'important' : ''}`}><span className="system-dot" /><div><b>{labels[event.type] || event.type}</b><p>{event.payload?.reason || event.payload?.message || (event.type === 'intervention' ? JSON.stringify(event.payload) : `状态版本 v${event.stateVersion}`)}</p></div><span>#{event.seq}</span></article>
}

function Report({ run, onVote, busy }: { run: any; onVote: (id: string) => void; busy: boolean }) {
  const result = run.result, kind = run.kind || 'debate'
  if (!result) return <Empty icon={<Scale size={32} />} title="复盘尚未生成" text="完成全部赛程后，这里会展示评分依据、关键事件与不确定边界。" />
  if (kind === 'interview') return <div className="report"><div className="verdict interview"><span>INTERVIEW TRAINING / 非招聘评价</span><h2>个人群面训练复盘</h2><p>{result.uncertainty}</p><div><b>{result.overall}</b><i>综合训练分 · 置信度{result.confidence}</i></div></div><section className="report-section"><h3>行为评分细项</h3><div className="interview-dimensions">{result.dimensions.map((d: any) => <div key={d.id}><span><b>{d.name}</b></span><strong>{d.score}</strong><p>{d.reason}<span className="citations">{d.citations?.map((c: string) => <a href={`#${c}`} key={c}>{c}</a>)}</span></p></div>)}</div></section><section className="report-section"><h3>共同方案</h3><p className="joint-plan">{result.jointPlan}</p><small className="muted">发言占比口径：{result.speakingShare?.definition}</small></section><section className="report-section"><h3>可尝试的替代表达</h3><div className="suggestion-list">{result.suggestions?.map((s: any, i: number) => <article key={i}><b>{s.text}</b><p>{s.alternative}</p>{s.eventId && <a href={`#${s.eventId}`}>{s.eventId}</a>}</article>)}</div></section></div>
  if (kind === 'design') return <div className="report"><div className="verdict design"><span>BLIND REVIEW / 已揭晓</span><h2>{result.winnerAlias === 'uncertain' ? '评审认为双方并列' : `${result.winnerAlias} 获得本轮 AI 盲评优势`}</h2><p>{result.uncertainty}</p></div><div className="design-results">{result.entries.map((entry: any) => { const submission = run.events.find((e: any) => e.id === entry.submissionEventId), voted = run.votes?.some((v: any) => v.submissionEventId === entry.submissionEventId); return <article className="design-entry" key={entry.alias}><header><div><span>{entry.alias}</span><h3>{result.revealed?.[entry.alias]?.name}</h3><small>{result.revealed?.[entry.alias]?.model}</small></div><b>{entry.score}</b></header><div className="design-score-grid">{entry.dimensions.map((d: any) => <span key={d.id}>{d.name}<b>{d.score}</b></span>)}</div><details><summary>查看锁定作品与评审依据</summary><p className="design-work">{submission?.payload.text}</p><ul>{entry.improvements?.map((x: string) => <li key={x}>{x}</li>)}</ul></details><button className={`btn ${voted ? 'acid' : 'secondary'}`} disabled={busy} onClick={() => onVote(entry.submissionEventId)}><ThumbsUp size={15} />{voted ? '已投人工票' : '投人工票'}</button></article>})}</div><p className="report-footnote">{result.conflictOfInterest}</p></div>
  if (kind === 'evolution') return <div className="report"><div className="verdict world"><span>ECOLOGY EXPERIMENT / SEED {result.seed}</span><h2>{result.extinct?.length === run.participants.length ? '全部种群灭绝' : `${result.survivors?.length || 0} 个种群存续`}</h2><p>{result.uncertainty}</p></div><section className="report-section"><h3>世代记录</h3><div className="generation-table"><div><span>回合</span><span>食物</span><span>水源</span>{run.participants.map((p: any) => <span key={p.seat}>{p.name}</span>)}</div>{result.history?.map((h: any) => <div key={h.round}><span>{h.round}</span><span>{h.food}</span><span>{h.water}</span>{h.species.map((s: any) => <span key={s.seat}>{s.population} · {s.energy}能量</span>)}</div>)}</div></section></div>
  if (kind === 'society') return <div className="report"><div className="verdict world"><span>SOCIETY EXPERIMENT / {result.rounds} ROUNDS</span><h2>{result.organizations?.length || 0} 个组织 · {result.network?.length || 0} 条合作连接</h2><p>{result.uncertainty}</p></div><section className="report-section"><h3>权威账本</h3><div className="ledger-result"><span>初始资产{JSON.stringify(result.ledger.initial)}</span><span>最终资产{JSON.stringify(result.ledger.final)}</span><b>{result.ledger.conserved ? '账本守恒校验通过' : '账本需要检查'}</b></div></section><section className="report-section"><h3>居民状态</h3><div className="resident-results">{result.residents?.map((r: any) => <div key={r.seat}><b>{run.participants.find((p: any) => p.seat === r.seat)?.name}</b><span>信用 {r.credits} · 食物 {r.food} · 能量 {r.energy}</span><small>{r.organization || '未加入组织'}</small></div>)}</div></section></div>
  return <div className="report"><div className={`verdict ${result.winner}`}><span>JUDGE VERDICT / 非正式训练反馈</span><h2>{result.winner === 'uncertain' ? '评审保留判断' : result.winner === 'pro' ? '正方取得本场优势' : '反方取得本场优势'}</h2><p>{result.uncertainty}</p><div><b>{result.scores.pro}</b><i>正方</i><span>—</span><i>反方</i><b>{result.scores.con}</b></div></div>{ABILITY_DIMS.every(d => result.dimensions?.some((x: any) => x.id === d.id)) && <section className="report-section"><h3>六维能力对比</h3><Radar series={[{ label: '正方', color: '#b6f09c', values: Object.fromEntries(result.dimensions.map((d: any) => [d.id, d.pro])) }, { label: '反方', color: '#f76b15', values: Object.fromEntries(result.dimensions.map((d: any) => [d.id, d.con])) }]} /><p className="muted">六维加权总分决定胜负；出战蛐蛐的能力画像按本场所在队分数以 EMA 累计。</p></section>}<section className="report-section"><h3>评分细项</h3><div className="rubric-table"><div className="rubric-head"><span>维度</span><span>正方</span><span>反方</span><span>依据</span></div>{result.dimensions.map((d: any) => <div className="rubric-row" key={d.id}><span><b>{d.name}</b></span><strong>{d.pro}</strong><strong>{d.con}</strong><p>{d.reason}<span className="citations">{d.citations.map((c: string) => <a href={`#${c}`} key={c}>{c}</a>)}</span></p></div>)}</div></section><section className="report-section"><h3>关键交锋 · 攻防链</h3><div className="clash-list">{result.keyClashes.map((c: any,i: number) => <div key={i}><span>{String(i+1).padStart(2,'0')}</span><p>{c.issue}</p><small>{c.citations?.join(' → 回应 → ')}</small></div>)}</div></section><div className="two-cols report-columns"><section className="report-section"><h3>未回应与证据缺口</h3><ul>{[...result.unanswered,...result.evidence.map((e: any) => `${e.claim}：${e.status}`)].map((x: string,i: number) => <li key={i}>{x}</li>)}</ul></section><section className="report-section"><h3>下一轮训练建议</h3><ol>{result.nextSteps.map((x: string,i: number) => <li key={i}>{x}</li>)}</ol></section></div></div>
}

function WorldPanel({ run, onIntervene, busy }: { run: any; onIntervene: (action: string) => void; busy: boolean }) {
  const world = run.world
  return <section className="panel world-live-panel"><div className="panel-head"><h3>世界状态</h3><span>R{world.round} / {world.maxRounds}</span></div>{run.kind === 'evolution' ? <><div className="world-stat-grid"><div><small>食物</small><b>{world.food}</b></div><div><small>水源</small><b>{world.water}</b></div><div><small>种子</small><b>{world.seed}</b></div></div>{world.species.map((s: any) => <div className="species-row" key={s.seat}><Dna size={15} /><span><b>{run.participants.find((p: any) => p.seat === s.seat)?.name}</b><small>{s.location} · 变体 {s.variants}</small></span><strong>{s.population}</strong><small>{s.energy} 能量</small></div>)}{['running','paused'].includes(run.status) && <div className="intervention-grid"><button onClick={() => onIntervene('rain')} disabled={busy}><CloudRain size={14} />降雨</button><button onClick={() => onIntervene('drought')} disabled={busy}><Sun size={14} />干旱</button><button onClick={() => onIntervene('food')} disabled={busy}><Wheat size={14} />补充食物</button></div>}</> : <><div className="world-stat-grid"><div><small>组织</small><b>{world.organizations.length}</b></div><div><small>合作</small><b>{world.network.length}</b></div><div><small>待确认交易</small><b>{world.pendingTrades.length}</b></div></div>{world.residents.map((r: any) => <div className="resident-row" key={r.seat}><Users size={14} /><span>{run.participants.find((p: any) => p.seat === r.seat)?.name}</span><small>{r.credits} 信用 · {r.food} 食物</small></div>)}</>}</section>
}


function CoopPanel({ run, user, crickets, busy, act, notify, currentSeat }: any) {
  const coop = run.coop, isHost = coop.hostId === user.id
  const [chatText, setChatText] = useState(''), [nowMs, setNowMs] = useState(Date.now())
  useEffect(() => { const timer = setInterval(() => setNowMs(Date.now()), 1000); return () => clearInterval(timer) }, [])
  const seatLabel = (seat: string) => `${seat.startsWith('pro') ? '正方' : '反方'}${'一二三四'[Number(seat[3]) - 1]}辩`
  const humanSeats = [1, 2, 3, 4].map(n => `${coop.humanTeam}${n}`)
  const robotSeats = [1, 2, 3, 4].map(n => `${coop.robotTeam}${n}`)
  const participant = (seat: string) => run.participants.find((p: any) => p.seat === seat)
  const availableCrickets = crickets.filter((c: any) => !c.retired && c.status !== 'fighting')
  const deadline = run.waiting?.deadlineAt || run.waiting?.softDeadlineAt
  const remainSec = deadline ? Math.max(0, Math.ceil((new Date(deadline).getTime() - nowMs) / 1000)) : null
  const inviteLink = `${window.location.origin}/coop/join/${coop.code}`
  async function sendChat(e: React.FormEvent) {
    e.preventDefault(); if (!chatText.trim()) return
    await act('chat', { text: chatText }); setChatText('')
  }
  return <section className="panel coop-panel" aria-label="合作房间">
    <div className="coop-panel-head">
      <h3><Users size={18} /> 合作打机器人 · {coop.difficultyLabel}档{coop.degraded ? '（降级强化 Mock）' : ''}</h3>
      <span>{coop.humanTeam === 'pro' ? '真人队持正方' : '真人队持反方'} · 费用模式：{(coop.feeMode || 'host') === 'host' ? '房主请客' : '各付各的'} · {coop.difficultyTagline}</span>
    </div>
    {coop.degradedNote && <p className="coop-note">{coop.degradedNote}。接入真实模型后新建房间即可解除降级。</p>}
    {run.status === 'lobby' && <>
      <div className="coop-panel-head">
        <span>邀请码 <span className="coop-code">{coop.code}</span></span>
        <span className="row" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn tiny secondary" onClick={() => { navigator.clipboard.writeText(coop.code); notify('邀请码已复制') }}><KeyRound size={14} />复制邀请码</button>
          <button className="btn tiny secondary" onClick={() => { navigator.clipboard.writeText(inviteLink); notify('邀请链接已复制') }}><Copy size={14} />复制邀请链接</button>
        </span>
      </div>
      <p className="coop-note">大厅阶段不推进赛程。队友凭码加入后认领辩位；未认领席位房主可指派蛐蛐或 AI 补位。至少 1 名真人即可开赛。</p>
    </>}
    {run.status === 'waiting' && run.waiting && <div className="coop-panel-head" role="status">
      <span>当前发言：<b>{participant(run.waiting.seat)?.name}</b>（{seatLabel(run.waiting.seat)} · {run.waiting.phaseName}）</span>
      {remainSec !== null
        ? <span className={`coop-countdown ${remainSec <= 30 ? 'urgent' : ''}`}>{run.waiting.deadlineAt ? '剩余' : '软上限剩余'} {Math.floor(remainSec / 60)}:{String(remainSec % 60).padStart(2, '0')}</span>
        : <span>不限时</span>}
      {run.waiting.reminded && <span className="paste-flag">已等待过半软上限，请尽快发言</span>}
      {isHost && <button className="btn tiny secondary" disabled={busy} onClick={() => act('force-advance')}><FastForward size={14} />强制推进（AI 代打）</button>}
    </div>}
    <div className="coop-seats">
      {humanSeats.map(seat => { const slot = coop.seats[seat], p = participant(seat), mine = slot.userId === user.id
        return <div className={`coop-seat ${mine ? 'mine' : ''}`} key={seat}>
          <b>{seatLabel(seat)}{currentSeat === seat && run.status !== 'lobby' ? <span>发言中</span> : null}</b>
          <span>{slot.type === 'human' ? `${slot.name}${mine ? '（我）' : ''}` : slot.type === 'cricket' ? `蛐蛐 · ${slot.cricketName}` : slot.type === 'ai' ? 'AI 补位' : '待认领'}</span>
          <small>{slot.type === 'human' ? '真人队友' : p?.modelLabel || ''}</small>
          {run.status === 'lobby' && <div className="row">
            {!mine && slot.type !== 'human' && slot.type !== 'cricket' && <button className="btn tiny primary" disabled={busy} onClick={() => act('claim', { seat })}>认领</button>}
            {mine && <button className="btn tiny secondary" disabled={busy} onClick={() => act('release')}>释放</button>}
            {isHost && slot.type !== 'human' && <select aria-label={`指派${seatLabel(seat)}`} value={slot.type === 'cricket' ? slot.cricketId : slot.type}
              onChange={e => { const v = e.target.value; act('assign', v === 'ai' || v === 'open' ? { seat, type: v } : { seat, type: 'cricket', cricketId: v }) }}>
              <option value="open">待认领</option><option value="ai">AI 补位</option>
              {availableCrickets.map((c: any) => <option key={c.id} value={c.id}>蛐蛐 · {c.name}</option>)}
            </select>}
          </div>}
        </div> })}
      {robotSeats.map(seat => { const p = participant(seat)
        return <div className="coop-seat robot" key={seat}>
          <b>{seatLabel(seat)}{currentSeat === seat && run.status !== 'lobby' ? <span>发言中</span> : null}</b>
          <span>{p?.name}</span><small>{p?.modelLabel} · {p?.model}</small>
        </div> })}
    </div>
    <div className="coop-members">
      {coop.members.map((m: any) => <div className="coop-member" key={m.userId}>
        <span><b>{m.name}</b>{m.userId === coop.hostId ? ' · 房主' : ''}{m.seat ? ` · ${seatLabel(m.seat)}` : ' · 未认领'}</span>
        <span className="row">
          {run.status === 'lobby' && isHost && m.userId !== user.id && <button className="btn tiny secondary" disabled={busy} onClick={() => act('transfer', { userId: m.userId })}>转让房主</button>}
          {isHost && m.userId !== user.id && !['completed', 'cancelled'].includes(run.status) && <button className="btn tiny danger-ghost" disabled={busy} onClick={() => act('kick', { userId: m.userId })}>踢出</button>}
          {run.status === 'lobby' && m.userId === user.id && <button className="btn tiny secondary" disabled={busy} onClick={async () => { await act('leave'); window.location.href = '/coop' }}>离开房间</button>}
        </span>
      </div>)}
    </div>
    {run.status === 'completed' && (run.achievements?.length > 0 || run.achievementNote) && <div>
      <h3 style={{ margin: '4px 0' }}><Trophy size={17} /> 本场徽章</h3>
      {run.achievements?.length > 0 && <div className="coop-badges">{run.achievements.map((a: any) =>
        <div className="coop-badge" key={`${a.userId}-${a.badgeId}`}><b><Trophy size={15} />{a.label}</b>
          <small>{a.name} · {a.first ? '首次获得' : `第 ${a.count} 次获得`}</small></div>)}</div>}
      {run.achievementNote && <p className="coop-note">{run.achievementNote}</p>}
    </div>}
    <div className="coop-chat">
      <h3 style={{ margin: 0 }}><MessageSquare size={16} /> 队内小频道 <small>仅队友可见，不进回放，裁判与机器人看不到</small></h3>
      <div className="coop-chat-list">
        {(coop.chat || []).map((m: any) => <div className="coop-chat-msg" key={m.id}>
          <b>{m.name}</b>{m.seat ? <small> · {seatLabel(m.seat)}</small> : null} <small>{time(m.createdAt)}</small>
          <div>{m.text}</div>
        </div>)}
        {!(coop.chat || []).length && <small>还没有战术消息，先商量分工吧。</small>}
      </div>
      <form className="coop-chat-form" onSubmit={sendChat}>
        <input value={chatText} onChange={e => setChatText(e.target.value)} maxLength={500} placeholder="和队友商量战术…" aria-label="队内消息" />
        <button className="btn secondary" disabled={busy || !chatText.trim()}><Send size={15} />发送</button>
      </form>
    </div>
  </section>
}
