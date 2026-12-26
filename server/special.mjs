import { callModel } from './providers.mjs'

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms)
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')) }, { once: true })
})
function sanitize(value, depth = 0) {
  if (typeof value === 'string') return value.slice(0, 2000)
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  if (Array.isArray(value)) return depth > 4 ? [] : value.slice(0, 50).map(v => sanitize(v, depth + 1))
  if (value && typeof value === 'object') {
    if (depth > 4) return {}
    return Object.fromEntries(Object.entries(value).slice(0, 50)
      .filter(([k]) => !['__proto__', 'constructor', 'prototype'].includes(k))
      .map(([k, v]) => [k.slice(0, 60), sanitize(v, depth + 1)]))
  }
  return value
}
const parse = (text, label = '结构化输出') => {
  try { return sanitize(JSON.parse(String(text).replace(/^```(?:json)?\s*|\s*```$/g, '').trim())) }
  catch { const error = new Error(`${label}不是合法 JSON，可重试当前席位`); error.code = 'INVALID_STRUCTURED_OUTPUT'; error.retryable = true; throw error }
}
const clip = (value, max = 300) => String(value || '').replace(/\s+/g, ' ').slice(0, max)
const eventId = (run, predicate, fallback = 0) => run.events.filter(predicate).at(fallback)?.id
const usage = (run, text) => ({ inputTokens: 700 + run.events.length * 45, outputTokens: Math.max(20, Math.ceil(String(text).length / 2)) })

function interviewReport(run) {
  const speeches = run.events.filter(e => e.type === 'speech' && run.participants.find(p => p.seat === e.actor)?.team === 'candidate')
  const human = speeches.filter(e => e.actor === 'human')
  const all = human.length ? human : speeches
  const dimensions = run.sceneSnapshot.rubric.map((r, i) => ({
    id: r.id, name: r.name, weight: r.weight, score: 72 + ((run.events.length + i * 3) % 17),
    reason: human.length ? `依据真人在可见讨论中的表达、回应与推进行为评估；该分数仅用于本次训练。` : '真人跳过了可发言环节，无法充分判断，保留低置信度评价。',
    citations: [all[i % Math.max(1, all.length)]?.id].filter(Boolean),
  }))
  const total = Math.round(dimensions.reduce((s, d) => s + d.score * d.weight / 100, 0) * 10) / 10
  const counts = Object.fromEntries(run.participants.filter(p => p.team === 'candidate').map(p => [p.seat, speeches.filter(e => e.actor === p.seat).length]))
  return {
    schema: 'ai-commons.interview-report/v1', overall: total, confidence: human.length ? '中' : '低', dimensions,
    speakingShare: { definition: '按已提交发言事件条数计算，不代表真实口语时长。', counts, totalEvents: speeches.length },
    jointPlan: '共同方案：先明确目标与约束，再用小规模试点验证；为每项行动指定负责人、时间和复盘指标。',
    keyMoments: speeches.slice(0, 3).map(e => ({ eventId: e.id, observation: e.actor === 'human' ? '真人贡献了可定位的讨论内容。' : '该发言改变了讨论的问题或推进方向。' })),
    suggestions: human.length ? [
      { text: '先复述分歧，再给出自己的判断标准，减少观点跳跃。', eventId: human[0].id, alternative: '“我听到我们的分歧在优先级。我建议先统一成功指标，再比较两个方案。”' },
      { text: '在推进方案时补充可验证的下一步与负责人。', eventId: human.at(-1).id, alternative: '“我们能否把结论写成今天可验证的一步，并明确由谁跟进？”' },
    ] : [{ text: '下次至少提交一次自我陈述和一次方案推进，才能获得有针对性的训练反馈。', eventId: null, alternative: '“我先提出一个判断标准，再邀请大家补充反例。”' }],
    uncertainty: '这是模拟训练反馈，不是人格诊断、真实 HR 评分或录用概率。',
  }
}

function designReport(run) {
  const submissions = run.events.filter(e => e.type === 'submission')
  const creators = [...new Set(submissions.map(e => e.actor))]
  const latest = creators.map((actor, i) => ({ alias: `作品 ${String.fromCharCode(65 + i)}`, actor, event: submissions.filter(e => e.actor === actor).at(-1) }))
  const entries = latest.map((item, index) => {
    const dimensions = run.sceneSnapshot.rubric.map((r, ri) => ({ id: r.id, name: r.name, weight: r.weight, score: 76 + ((index * 5 + ri * 3 + run.events.length) % 15), reason: '依据匿名作品中的需求覆盖、操作路径与交付说明评估。', citations: [item.event.id] }))
    return { alias: item.alias, submissionEventId: item.event.id, score: Math.round(dimensions.reduce((s, d) => s + d.score * d.weight / 100, 0) * 10) / 10, dimensions,
      strengths: ['对目标与使用场景给出了直接回应。', '交付结构可继续转化为原型。'], improvements: ['补充异常路径和可验证的验收指标。', '进一步说明实现成本与优先级。'] }
  })
  return { schema: 'ai-commons.design-review/v1', blind: true, entries, winnerAlias: entries[0]?.score === entries[1]?.score ? 'uncertain' : [...entries].sort((a, b) => b.score - a.score)[0]?.alias,
    revealed: Object.fromEntries(latest.map(x => [x.alias, { seat: x.actor, name: run.participants.find(p => p.seat === x.actor)?.name, model: run.participants.find(p => p.seat === x.actor)?.model }])),
    conflictOfInterest: '评审上下文未提供作者身份；模型与作者连接是否相同见揭晓配置。',
    uncertainty: 'AI 盲评与人工投票分开，结果只适用于本次 Brief、规则和预算。' }
}

function mockAction(run, participant, step) {
  if (run.kind === 'evolution') {
    const species = run.world.species.find(s => s.seat === participant.seat)
    if (species.energy >= 35 && species.population >= 8 && step.round % 3 === 0) return { action: 'breed' }
    if (run.world.food >= 8 && step.round % 3 !== 1) return { action: 'forage' }
    if (step.round % 4 === 0) return { action: 'migrate', target: species.location === '河谷' ? '林地' : '河谷' }
    return { action: 'rest' }
  }
  const pending = run.world.pendingTrades.find(t => t.to === participant.seat)
  if (pending) return { action: 'accept_trade', tradeId: pending.id }
  if (participant.seat === 'maker' && step.round === 1) return { action: 'trade', target: 'analyst', credits: 2, food: 1 }
  if (participant.seat === 'coordinator' && step.round === 2) return { action: 'organize', name: '协作委员会' }
  if (step.round >= 2 && run.world.pendingOrganizations.length && participant.seat !== 'coordinator') return { action: 'vote', organizationId: run.world.pendingOrganizations[0].id }
  if ((step.round + run.participants.findIndex(p => p.seat === participant.seat)) % 3 === 0) return { action: 'cooperate', target: participant.seat === 'maker' ? 'inventor' : 'maker' }
  return { action: 'work' }
}

function specialPrompt(run, participant, step) {
  const base = `你是${participant.name}，参加 AI Commons 的${run.sceneName}。只能代表当前席位，服从阶段和合法动作。主题：${run.topic}。当前阶段：${step.phaseName}。`
  if (run.kind === 'interview') {
    if (participant.team === 'judge' && step.phase === 'host') {
      const stageInstructions = {
        opening: '欢迎所有候选人，说明无领导小组讨论的目标、自我陈述顺序、尊重他人和围绕案例形成共同方案的规则。最后明确邀请真人候选人开始自我陈述。',
        discussion: '简要概括自我陈述阶段，不评价人格或透露评分。提出一个与案例直接相关、能暴露分歧的追问，邀请候选人互相回应并推进优先级。',
        consensus: '收束自由讨论，总结可见的主要共识与分歧，要求候选人把方案落到行动、负责人、时间和验证指标。最后邀请真人候选人补充共同方案。',
      }
      return { system: `${base}你是实际主持人，必须自然发言，不做真实招聘决策，不输出 JSON。发言限 260 字。${stageInstructions[step.hostStage] || stageInstructions.opening}`, user: `岗位：${run.inputs.jd}\n案例：${run.inputs.caseMaterial}\n目前公开讨论：${run.events.filter(e => e.type === 'speech').map(e => `${e.actor}: ${e.payload.text}`).join('\n') || '尚无候选人发言'}` }
    }
    if (participant.team === 'judge') return { system: `${base}你是训练观察员，不做真实招聘决策。输出 JSON：overall、confidence、dimensions[{id,name,weight,score,reason,citations}]、speakingShare、jointPlan、keyMoments、suggestions[{text,eventId,alternative}]、uncertainty。评分只引用候选人公开事件 ID，不把面试官主持话术计入候选人表现。`, user: `岗位与案例：${run.inputs.jd}\n${run.inputs.caseMaterial}\n公开事件：${JSON.stringify(run.events.filter(e => e.type === 'speech').map(e => ({ id: e.id, actor: e.actor, text: e.payload.text })))}` }
    return { system: `${base}人格策略：${participant.personality}。以候选人身份参与，不贬低他人；自我陈述或讨论限 240 字。难度：${run.inputs.difficulty}。`, user: `岗位：${run.inputs.jd}\n案例：${run.inputs.caseMaterial}\n公开讨论（含面试官主持与提问，需回应当前问题）：${run.events.filter(e => e.type === 'speech').map(e => `${e.actor}: ${e.payload.text}`).join('\n')}` }
  }
  if (run.kind === 'design') {
    if (participant.team === 'judge') {
      const submissions = run.events.filter(e => e.type === 'submission')
      const creators = [...new Set(submissions.map(e => e.actor))]
      const anonymous = creators.map((actor, i) => ({ alias: `作品 ${String.fromCharCode(65 + i)}`, submission: submissions.filter(e => e.actor === actor).at(-1) })).filter(x => x.submission).map(x => ({ alias: x.alias, eventId: x.submission.id, content: x.submission.payload.text }))
      return { system: `${base}只能依据匿名作品盲评，不得推断作者。输出 JSON：entries[{alias,score,dimensions[{id,name,weight,score,reason,citations}],strengths,improvements}]、winnerAlias、uncertainty。引用必须是对应作品的 eventId。`, user: `统一 Brief：${run.inputs.brief}\n目标人群：${run.inputs.audience}\n匿名作品：${JSON.stringify(anonymous)}` }
    }
    const prior = run.events.filter(e => e.type === 'submission' && e.actor === participant.seat).at(-1)
    const feedback = run.reviews?.at(-1)
    return { system: `${base}独立创作，不读取其他参赛者内容。输出可评审的${run.inputs.deliverable}正文，限 1000 字。`, user: `Brief：${run.inputs.brief}\n目标人群：${run.inputs.audience}\n参考资料：${run.inputs.references || '无'}\n${prior ? `你的上一稿：${prior.payload.text}\n匿名评审意见：${JSON.stringify(feedback)}` : '这是初稿。'}` }
  }
  if (run.kind === 'evolution') return { system: `${base}选择一个合法种群动作，只输出 JSON：{action:'forage'|'migrate'|'breed'|'rest',target?:'河谷'|'林地'}。资源变化由引擎决定。`, user: JSON.stringify({ round: step.round, self: run.world.species.find(s => s.seat === participant.seat), environment: { food: run.world.food, water: run.world.water, season: run.world.season } }) }
  return { system: `${base}选择一个合法社会动作，只输出 JSON：{action:'work'|'trade'|'accept_trade'|'cooperate'|'organize'|'vote',target?:seat,credits?:number,food?:number,tradeId?:string,name?:string,organizationId?:string}。交易必须对方下一步确认，账本由引擎更新。`, user: JSON.stringify({ round: step.round, self: run.world.residents.find(r => r.seat === participant.seat), pendingTrades: run.world.pendingTrades, pendingOrganizations: run.world.pendingOrganizations, organizations: run.world.organizations }) }
}

export async function callSpecial(connection, run, participant, step, options = {}) {
  const structuredJudge = participant.team === 'judge' && !(run.kind === 'interview' && step.phase === 'host')
  if (connection.provider !== 'mock') return callModel(connection, specialPrompt(run, participant, step), { signal: options.signal, judge: structuredJudge || ['evolution', 'society'].includes(run.kind), maxTokens: structuredJudge ? 2200 : 1000 })
  await sleep(options.mockDelay ?? 250, options.signal)
  if (run.kind === 'interview') {
    if (participant.team === 'judge' && step.phase === 'host') {
      const hostText = {
        opening: `欢迎各位参加“${clip(run.topic, 60)}”无领导小组讨论。我是本场面试官，负责主持与观察，不作真实录用决定。请先依次进行自我陈述，再围绕案例讨论并形成共同方案。表达观点时请说明依据，也要回应他人。现在先请真人候选人开始自我陈述。`,
        discussion: '听完大家的自我陈述，我们进入自由讨论。请先明确：在四周和有限研发资源的约束下，哪一项目标必须优先，哪项风险最可能让发布失败？请不要只重复自己的方案，要回应至少一个不同观点，并提出可验证的判断标准。',
        consensus: '目前讨论已经出现了目标、风险和执行路径的不同取舍。请把方案收束为可执行的几项行动，并明确负责人、完成时间和验证指标。如果仍有分歧，请保留理由。现在请真人候选人补充或汇总共同方案。',
      }
      const text = hostText[step.hostStage] || hostText.opening
      return { text, usage: usage(run, text) }
    }
    if (participant.team === 'judge') { const result = interviewReport(run); return { text: JSON.stringify(result), structured: result, usage: usage(run, result) } }
    const text = `${participant.personality}视角：围绕“${clip(run.topic, 50)}”，我先明确目标和约束。${step.phase === 'introduction' ? '我会用结构化表达贡献方案，也会主动回应不同意见。' : '我回应面试官的追问和前面的观点：需要把收益、风险和执行责任放在同一标准下比较。建议先形成一个可验证的小步方案，再根据反馈调整。'}`
    return { text, usage: usage(run, text) }
  }
  if (run.kind === 'design') {
    if (participant.team === 'judge') { const result = designReport(run); return { text: JSON.stringify(result), structured: result, usage: usage(run, result) } }
    const label = participant.seat === 'creator1' ? '清晰任务流方案' : '低门槛探索方案'
    const text = `# ${label}\n\n## 目标与人群\n面向${run.inputs.audience}，回应“${clip(run.inputs.brief, 100)}”。\n\n## 核心方案\n1. 首屏只保留目标、关键输入和主要行动，减少选择成本。\n2. 以三步流程完成主要任务，每一步显示状态、反馈和可撤回入口。\n3. 用空状态、错误恢复与完成摘要坚持可用性。\n\n## 线框说明\n顶部为目标与进度；中部为主要内容/操作区；右侧为上下文和反馈；移动端合并为单列。\n\n## 验证与实现\n使用语义化组件与响应式布局，以任务完成率、错误恢复和可访问性检查验收。${step.round > 1 ? '\n\n## 本轮修订\n已补充异常路径、优先级与量化验收。' : ''}`
    return { text, usage: usage(run, text) }
  }
  const action = mockAction(run, participant, step)
  return { text: JSON.stringify(action), structured: action, usage: usage(run, action) }
}

function complete(core, run, result) {
  run.result = result; run.turnIndex = run.schedule.length; run.status = 'completed'; run.endedAt = new Date().toISOString()
  core.appendEvent(run, 'evaluation', ['evolution', 'society'].includes(run.kind) ? 'system' : 'judge', result)
  core.appendEvent(run, 'run.completed', 'system', { kind: run.kind, schema: result.schema })
}

function applyInterview(core, run, participant, step, output) {
  if (participant.team === 'judge' && step.phase === 'host') {
    const text = String(output.text || '').trim()
    if (!text) throw new Error('面试官主持发言不能为空')
    core.appendEvent(run, 'speech', participant.seat, { phase: step.phase, phaseName: step.phaseName, hostStage: step.hostStage, text: text.slice(0, 1200), source: 'ai', role: 'interviewer', model: participant.model })
    run.turnIndex += 1; return
  }
  if (participant.team === 'judge') {
    const result = output.structured || parse(output.text, '面试报告')
    if (!Array.isArray(result.dimensions)) throw new Error('面试报告缺少评分细项')
    const ids = new Set(run.events.filter(e => e.type === 'speech' && run.participants.find(p => p.seat === e.actor)?.team === 'candidate').map(e => e.id))
    for (const d of result.dimensions) if (d.citations?.some(id => !ids.has(id))) throw new Error('面试报告引用了不存在或非候选人的事件')
    result.schema = 'ai-commons.interview-report/v1'; result.uncertainty ||= '模拟训练反馈，不是录用评价。'
    const closing = `本场讨论到这里结束。感谢大家围绕目标、分歧与执行方案完成陈述和回应。${clip(result.jointPlan || '请结合复盘中的行为依据与替代表达继续训练。', 500)} 详细依据已写入训练复盘；这是一份模拟反馈，不是实际招聘结论。`
    core.appendEvent(run, 'speech', participant.seat, { phase: 'feedback', phaseName: '面试官 · 总结与结束语', text: closing, source: 'ai', role: 'interviewer', model: participant.model })
    complete(core, run, result); return
  }
  core.appendEvent(run, 'speech', participant.seat, { phase: step.phase, phaseName: step.phaseName, text: output.text.slice(0, 1600), source: 'ai', personality: participant.personality, model: participant.model })
  run.turnIndex += 1
}

function applyDesign(core, run, participant, step, output) {
  if (participant.team === 'judge') {
    const result = output.structured || parse(output.text, '设计盲评')
    if (!Array.isArray(result.entries)) throw new Error('设计评审缺少作品评分')
    const submissions = run.events.filter(e => e.type === 'submission')
    const creators = [...new Set(submissions.map(e => e.actor))]
    const expected = creators.map((actor, i) => ({ alias: `作品 ${String.fromCharCode(65 + i)}`, event: submissions.filter(e => e.actor === actor).at(-1) }))
    if (result.entries.length !== expected.length) throw new Error('设计评审必须覆盖本轮全部匿名作品')
    const seen = new Set()
    for (const entry of result.entries) {
      const bound = expected.find(item => item.alias === entry.alias)
      if (!bound || seen.has(entry.alias)) throw new Error('设计评审包含未知或重复的匿名作品')
      seen.add(entry.alias)
      entry.submissionEventId = bound.event.id
      if (!Number.isFinite(Number(entry.score)) || Number(entry.score) < 0 || Number(entry.score) > 100 || !Array.isArray(entry.dimensions)) throw new Error('设计评分或评分细项格式无效')
      for (const d of entry.dimensions) {
        if (!Number.isFinite(Number(d.score)) || Number(d.score) < 0 || Number(d.score) > 100) throw new Error('设计评分细项必须是 0–100 的数字')
        if (d.citations?.some(id => id !== bound.event.id)) throw new Error('设计评审引用了不存在的或其他作者的作品')
      }
    }
    const highest = Math.max(...result.entries.map(entry => Number(entry.score)))
    const winners = result.entries.filter(entry => Number(entry.score) === highest)
    result.winnerAlias = winners.length === 1 ? winners[0].alias : 'uncertain'
    result.schema = 'ai-commons.design-review/v1'; result.blind = true
    run.reviews ||= []; run.reviews.push(result)
    core.appendEvent(run, 'review.locked', 'judge', { round: step.round, entries: result.entries.map(e => ({ alias: e.alias, score: e.score })) })
    run.turnIndex += 1
    if (run.turnIndex >= run.schedule.length) {
      result.revealed ||= designReport(run).revealed
      complete(core, run, result)
    }
    return
  }
  const event = core.appendEvent(run, 'submission', participant.seat, { phase: step.phase, phaseName: step.phaseName, round: step.round, text: output.text.slice(0, 12000), locked: true, deliverable: run.inputs.deliverable })
  core.appendEvent(run, 'submission.locked', participant.seat, { submissionEventId: event.id, round: step.round })
  run.turnIndex += 1
}

function randomWorld(world) {
  world.rngState = world.rngState * 16807 % 2147483647
  return (world.rngState - 1) / 2147483646
}

function environmentEvolution(core, run, step) {
  const world = run.world
  const next = run.schedule[run.turnIndex]
  if (next?.round === step.round && run.turnIndex < run.schedule.length) return
  const rain = Math.floor(randomWorld(world) * 7)
  world.water = Math.min(world.resourceCapacity.water, world.water + rain)
  const growth = Math.floor(randomWorld(world) * 6)
  world.food = Math.min(world.resourceCapacity.food, world.food + growth)
  for (const s of world.species) {
    s.energy = Math.max(0, s.energy - Math.ceil(s.population / 12))
    if (s.energy === 0) s.population = Math.max(0, s.population - Math.ceil(s.population * 0.2))
    if (s.population === 0) s.energy = 0
  }
  core.appendEvent(run, 'environment.settled', 'system', { round: step.round, rain, growth, food: world.food, water: world.water })
  world.history.push({ round: step.round, food: world.food, water: world.water, species: world.species.map(s => ({ seat: s.seat, population: s.population, energy: s.energy, location: s.location })) })
  world.round = step.round + 1
}

function applyEvolution(core, run, participant, step, output) {
  const action = output.structured || parse(output.text, '种群动作')
  const world = run.world, species = world.species.find(s => s.seat === participant.seat)
  if (species.population <= 0) { run.turnIndex += 1; environmentEvolution(core, run, step); return }
  let detail = {}
  if (action.action === 'forage') {
    const amount = Math.min(world.food, 10), drink = Math.min(world.water, 8)
    world.food -= amount; world.water -= drink; species.energy = Math.min(100, species.energy + amount); detail = { foodConsumed: amount, waterConsumed: drink }
  } else if (action.action === 'migrate') {
    if (action.target !== undefined && !['河谷', '林地'].includes(action.target)) throw new Error('迁徙目标非法，世界状态未改变')
    const target = action.target || (species.location === '河谷' ? '林地' : '河谷')
    species.location = target; species.energy = Math.max(0, species.energy - 5); detail = { target }
  } else if (action.action === 'breed') {
    if (species.energy < 30 || species.population < 2 || world.food < 5 || world.water < 5) throw new Error('繁殖前置资源不足，动作未提交')
    const born = Math.max(1, Math.floor(species.population * 0.18)); species.population += born; species.energy -= 20; world.food -= 5; world.water -= 5
    if (randomWorld(world) < run.inputs.mutation) species.variants += 1
    detail = { born, variants: species.variants }
  } else if (action.action === 'rest') species.energy = Math.min(100, species.energy + 8)
  else throw new Error('非法种群动作，世界状态未改变')
  core.appendEvent(run, 'world.action', participant.seat, { round: step.round, action: action.action, ...detail, species: { ...species }, resources: { food: world.food, water: world.water } })
  run.turnIndex += 1; environmentEvolution(core, run, step)
  const extinct = world.species.every(s => s.population === 0)
  if (run.turnIndex >= run.schedule.length || extinct) complete(core, run, {
    schema: 'ai-commons.evolution-report/v1', seed: world.seed, rounds: extinct ? step.round : world.maxRounds,
    survivors: world.species.filter(s => s.population > 0), extinct: world.species.filter(s => s.population === 0).map(s => s.seat),
    history: world.history, finalResources: { food: world.food, water: world.water },
    uncertainty: '这是人工规则下的模拟，不能据此推断真实进化规律或种群行为。回放使用已记录动作与随机种子，重跑模型不保证相同策略。',
  })
}

function applySociety(core, run, participant, step, output) {
  const action = output.structured || parse(output.text, '社会动作'), world = run.world
  const resident = world.residents.find(r => r.seat === participant.seat)
  let detail = {}
  if (action.action === 'work') {
    if (world.issuerCredits < 3 || world.foodSupply < 1) throw new Error('发行与生产资料不足，劳动动作未提交')
    world.issuerCredits -= 3; world.foodSupply -= 1; resident.credits += 3; resident.food += 1; resident.energy = Math.max(0, resident.energy - 8); detail = { creditsIssued: 3, foodProduced: 1 }
  } else if (action.action === 'trade') {
    const target = world.residents.find(r => r.seat === action.target && r.seat !== resident.seat)
    const credits = Math.max(1, Math.min(5, Math.floor(Number(action.credits) || 2))), food = Math.max(1, Math.min(3, Math.floor(Number(action.food) || 1)))
    if (!target || resident.credits < credits) throw new Error('交易对象或支付能力不足')
    const trade = { id: `TR-${step.round}-${resident.seat}-${target.seat}`, from: resident.seat, to: target.seat, credits, food, status: 'pending', round: step.round }
    world.pendingTrades.push(trade); detail = { proposal: trade }
  } else if (action.action === 'accept_trade') {
    const index = world.pendingTrades.findIndex(t => t.id === action.tradeId && t.to === resident.seat)
    if (index < 0) throw new Error('没有可确认的待处理交易')
    const trade = world.pendingTrades[index], from = world.residents.find(r => r.seat === trade.from)
    if (from.credits < trade.credits || resident.food < trade.food) { trade.status = 'failed'; world.pendingTrades.splice(index, 1); world.disputes.push({ tradeId: trade.id, reason: '确认时资源不足' }); detail = { accepted: false, tradeId: trade.id } }
    else { from.credits -= trade.credits; resident.credits += trade.credits; resident.food -= trade.food; from.food += trade.food; world.pendingTrades.splice(index, 1); detail = { accepted: true, tradeId: trade.id, credits: trade.credits, food: trade.food } }
  } else if (action.action === 'cooperate') {
    const target = world.residents.find(r => r.seat === action.target && r.seat !== resident.seat); if (!target) throw new Error('合作对象不存在')
    const link = [resident.seat, target.seat].sort(); if (!world.network.some(n => n[0] === link[0] && n[1] === link[1])) world.network.push(link)
    resident.energy = Math.min(100, resident.energy + 3); target.energy = Math.min(100, target.energy + 3); detail = { participants: link }
  } else if (action.action === 'organize') {
    const name = clip(action.name, 60) || '新协作组织'
    const proposal = { id: `ORG-${step.round}-${resident.seat}`, name, supporters: [resident.seat], round: step.round }
    world.pendingOrganizations.push(proposal); detail = { proposal }
  } else if (action.action === 'vote') {
    const proposal = world.pendingOrganizations.find(o => o.id === action.organizationId); if (!proposal) throw new Error('组织提案不存在')
    if (!proposal.supporters.includes(resident.seat)) proposal.supporters.push(resident.seat)
    detail = { organizationId: proposal.id, supporters: proposal.supporters }
    if (proposal.supporters.length >= 2) {
      world.organizations.push({ id: proposal.id, name: proposal.name, members: proposal.supporters, round: step.round })
      for (const seat of proposal.supporters) world.residents.find(r => r.seat === seat).organization = proposal.id
      world.pendingOrganizations = world.pendingOrganizations.filter(o => o.id !== proposal.id); detail.established = true
    }
  } else throw new Error('非法社会动作，账本未改变')
  world.round = step.round
  core.appendEvent(run, 'world.action', participant.seat, { round: step.round, action: action.action, ...detail, ledger: { credits: world.residents.reduce((s, r) => s + r.credits, 0) + world.issuerCredits, food: world.residents.reduce((s, r) => s + r.food, 0) + world.foodSupply } })
  run.turnIndex += 1
  if (run.turnIndex >= run.schedule.length) {
    const finalLedger = { credits: world.residents.reduce((s, r) => s + r.credits, 0) + world.issuerCredits, food: world.residents.reduce((s, r) => s + r.food, 0) + world.foodSupply }
    complete(core, run, {
      schema: 'ai-commons.society-report/v1', rounds: world.maxRounds, residents: world.residents, organizations: world.organizations, network: world.network, pendingTrades: world.pendingTrades,
      ledger: { initial: world.initialLedger, final: finalLedger, conserved: world.initialLedger.credits === finalLedger.credits && world.initialLedger.food === finalLedger.food },
      disputes: world.disputes, assumptions: run.inputs.rules,
      uncertainty: '这是特定模型、规则与样本轮数下的虚拟实验，不作为现实社会政策有效性的实证结论。',
    })
  }
}

export function commitSpecial(core, run, participant, step, output) {
  if (run.kind === 'interview') applyInterview(core, run, participant, step, output)
  else if (run.kind === 'design') applyDesign(core, run, participant, step, output)
  else if (run.kind === 'evolution') applyEvolution(core, run, participant, step, output)
  else if (run.kind === 'society') applySociety(core, run, participant, step, output)
  else throw new Error('未知场景运行类型')
}
