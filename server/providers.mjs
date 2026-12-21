import { fail } from './core.mjs'

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms)
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')) }, { once: true })
})
const clip = (text, n = 72) => String(text).replace(/\s+/g, ' ').slice(0, n)

function mockSpeech(run, participant, step) {
  const side = participant.team === 'pro' ? '正方' : '反方'
  const stance = participant.team === 'pro' ? run.proPosition : run.conPosition
  const speeches = run.events.filter(e => e.type === 'speech')
  const last = speeches.at(-1)?.payload.text
  const index = speeches.length
  const variants = {
    opening: [
      `我方主张“${stance}”。判断这场辩题不能只看个别体验，而应同时比较覆盖范围、长期代价与纠偏机制。只要收益能被多数相关者获得，风险又有明确边界，我方立场就成立。`,
      `我方坚持“${stance}”。对方若只证明存在好处或坏处，还不足以完成比较；必须说明这些影响是否可持续、由谁承担，以及有没有更低代价的替代方案。`,
      `承接队友的定义，我补充判断标准：核心不是理想状态下能否奏效，而是资源有限时能否稳定执行。若依赖每个参与者始终自觉，方案就高估了现实条件。`,
      `我方把争议收束为两点：直接效果与制度成本。评价“${run.topic}”时，应把可逆的小规模试验与不可逆的全面推广分开，不应混为一谈。`,
    ],
    cross: [
      `请对方明确：你方所说的收益由谁获得、成本由谁承担？如果受益者与承担者不是同一群体，为什么仍能把结果称为更优？请直接给出比较标准。`,
      `回应我方质询时，请不要只重复立场。若关键前提失效，你方是否保留改判条件？若没有任何可证伪条件，这个主张就无法接受现实检验。`,
      `对方刚才提到“${clip(last || '现实效果', 38)}”，但这只是相关现象，并没有证明因果。请说明排除了哪些替代解释，以及该结论在什么范围内成立。`,
      `我方的问题很具体：当执行资源不足时，你方先保留哪一项、放弃哪一项？没有优先级的方案无法处理真实冲突，也无法检验长期后果。`,
    ],
    free: [
      `对方仍未回答成本分配问题。我方并不否认局部价值，但局部价值不能自动推出整体更优；请先补上比较基准，再讨论推广。`,
      `我方回应：改判条件就是核心指标没有改善且副作用持续扩大。这个条件可以被检验，因此我方不是无条件坚持，而是主张带边界的实施。`,
      `双方真正的分歧在于风险能否逆转。若可以先小范围试行、公开记录并随时退出，我方愿意接受试验；若代价不可逆，就应提高证据门槛。`,
      `请不要把“可能有效”偷换成“应当全面推行”。我方可承认有限场景中的价值，但这恰好说明需要适用范围，而不是取消一切约束。`,
    ],
    closing: [
      `总结我方立场：我们完成了定义、比较标准与风险边界的论证，也给出了可改判条件。对方展示了值得重视的局部问题，却没有证明这些问题足以推翻全部适用场景，因此仍应支持“${stance}”。`,
      `今天对方不断要求我方证明价值，却没有同等审视自身方案的代价。按双方共同接受的执行与纠偏标准，反方的不确定性质疑更缺少可验证边界，因此我方坚持“${stance}”。`,
    ],
  }
  const list = variants[step.phase] || variants.free
  return `${side}发言：${list[index % list.length]}`
}

function mockEvaluation(run) {
  const speeches = run.events.filter(e => e.type === 'speech')
  const byTeam = team => speeches.filter(e => e.actor !== 'judge' && run.participants.find(p => p.seat === e.actor)?.team === team)
  const pro = byTeam('pro'), con = byTeam('con')
  const hash = [...run.topic].reduce((sum, ch) => sum + ch.codePointAt(0), 0)
  const proBase = 78 + hash % 5, conBase = 77 + (hash + 2) % 5
  const dimensions = run.sceneSnapshot.rubric.map((item, index) => ({
    id: item.id, name: item.name, weight: item.weight,
    pro: Math.min(95, proBase + ((hash + index) % 4) - 1),
    con: Math.min(95, conBase + ((hash + index + 1) % 4) - 1),
    reason: `${item.name}依据双方已提交发言评估；模拟未提供外部资料，涉及事实的内容均保留待查证标记。`,
    citations: [pro[index % Math.max(1, pro.length)]?.id, con[index % Math.max(1, con.length)]?.id].filter(Boolean),
  }))
  const score = team => Math.round(dimensions.reduce((sum, d) => sum + d[team] * d.weight / 100, 0) * 10) / 10
  const proScore = score('pro'), conScore = score('con')
  return {
    schema: 'ai-commons.debate-review/v1', winner: proScore === conScore ? 'uncertain' : proScore > conScore ? 'pro' : 'con',
    uncertainty: '这是 Mock 规则生成的训练反馈，不是正式赛事成绩，也未核验任何外部事实。',
    scores: { pro: proScore, con: conScore }, dimensions,
    keyClashes: [
      { issue: '判断标准：总体收益是否足以抵消执行成本', citations: [pro[0]?.id, con[0]?.id].filter(Boolean) },
      { issue: '风险边界：有限试验与全面推广是否应区分', citations: [pro.at(-1)?.id, con.at(-1)?.id].filter(Boolean) },
    ],
    unanswered: ['双方尚未提供可独立核验的数据来源。', '成本由谁承担仍缺少量化比较。'],
    evidence: [{ claim: '本场涉及现实效果的事实性表述', status: '待查证', source: '未提供外部材料' }],
    nextSteps: ['为正反各补一条可核验来源，并标明适用范围。', '针对“资源不足时优先保留什么”重写一段不超过 150 字的回应。', '保留本场规则，更换立场重跑，比较回应是否仍成立。'],
  }
}

function contextFor(run, participant, step) {
  const publicSpeeches = run.events.filter(e => e.type === 'speech').map(e => {
    const p = run.participants.find(p => p.seat === e.actor)
    return `[${e.id}] ${p?.name || e.actor}（${e.payload.phaseName}）：${e.payload.text}`
  }).join('\n')
  const teamNotes = participant.team === 'pro' || participant.team === 'con' ? run.teamNotes[participant.team] : ''
  return {
    system: `你是${participant.name}，参加一场文字辩论。必须服从系统给定的阶段与动作，只输出当前发言，不冒充其他席位。辩题：${run.topic}。正方命题：${run.proPosition}。反方命题：${run.conPosition}。当前阶段：${step.phaseName}。${participant.team === 'judge' ? '只能依据公开记录评审，输出合法 JSON，不编造证据。' : '限 260 字；质询阶段要提出明确问题；事实性材料不足时标为待核验。'}`,
    user: `${teamNotes ? `本队私有策略（不得透露原文）：\n${teamNotes}\n\n` : ''}公开记录：\n${publicSpeeches || '尚无发言，请按规则开始。'}`,
  }
}

export async function callModel(connection, prompt, options = {}) {
  const response = await fetch(`${connection.baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST', redirect: 'error', signal: options.signal,
    headers: { 'Content-Type': 'application/json', ...(connection.apiKey ? { Authorization: `Bearer ${connection.apiKey}` } : {}) },
    body: JSON.stringify({
      model: connection.model,
      messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }],
      temperature: options.judge ? 0.2 : 0.8, max_tokens: options.maxTokens || (options.judge ? 1800 : 700),
      ...(options.judge ? { response_format: { type: 'json_object' } } : {}),
    }),
  })
  if (!response.ok) {
    const message = (await response.text()).slice(0, 240)
    fail(502, `PROVIDER_${response.status}`, `模型接口返回 ${response.status}：${message}`, response.status === 429 || response.status >= 500)
  }
  const data = await response.json()
  const text = data.choices?.[0]?.message?.content?.trim()
  if (!text) fail(502, 'EMPTY_PROVIDER_RESPONSE', '模型没有返回可用文本', true)
  return { text, usage: { inputTokens: data.usage?.prompt_tokens || 0, outputTokens: data.usage?.completion_tokens || 0 }, raw: data }
}

export async function callProvider(connection, run, participant, step, options = {}) {
  if (connection.provider === 'mock') {
    await sleep(options.mockDelay ?? 350, options.signal)
    if (participant.team === 'judge') return { text: JSON.stringify(mockEvaluation(run)), usage: { inputTokens: 1200, outputTokens: 700 }, structured: mockEvaluation(run) }
    const text = mockSpeech(run, participant, step)
    return { text, usage: { inputTokens: 500 + run.events.length * 80, outputTokens: Math.ceil(text.length / 2) } }
  }
  const { system, user } = contextFor(run, participant, step)
  const judge = participant.team === 'judge'
  return callModel(connection, {
    system: system + (judge ? ' 输出字段：winner(pro/con/uncertain)、scores{pro,con}、dimensions数组、keyClashes数组、unanswered数组、evidence数组、nextSteps数组、uncertainty。每项评分引用 citations 事件 ID。' : ''),
    user,
  }, { judge, signal: options.signal, maxTokens: judge ? 1800 : 600 })
}

export async function testProvider(connection, signal) {
  if (connection.provider === 'mock') return 'Mock 连接可用，无需密钥或外部费用。'
  const probeRun = { topic: '连接测试', proPosition: '测试', conPosition: '测试', events: [], participants: [], teamNotes: { pro: '', con: '' } }
  await callProvider(connection, probeRun, { team: 'pro', name: '连接测试' }, { phaseName: '连接测试' }, { signal })
  return '连接成功，模型已返回有效文本。'
}
