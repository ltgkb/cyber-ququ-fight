// 辩位专属提示词：通用套五套（一辩立论/二辩驳论/三辩攻辩/四辩总结/裁判复盘）
// + 两套预设方案（逻辑闭环套/能力展示套，各四辩位），按本场裁判类型自动套用。
// 私密性：原文只存服务端、只回给本人；公开回放仅标记 custom/default，绝不泄露原文。
export const PROMPT_LIMIT = 800

export const PROMPT_SLOTS = [
  { id: 'first', label: '一辩 · 立论', role: '一辩', task: '开篇立论：定义概念、亮明立场、搭建论证框架',
    defaultText: '你是一辩，任务是开篇立论。先用一句话给出核心概念的清晰定义，再亮明我方立场与判断标准，随后提出两到三个互相支撑的分论点，每个分论点都要说明“为什么成立、影响谁、边界在哪”。不要急于反驳对方尚未说出口的话，也不要堆砌口号；把整场辩论的比较框架立住，让队友后续有据可依。结尾用一句话收束：按我方标准，结论为何成立。事实材料不足时明确标为待核验，绝不编造数据与出处。立论要有层次：先定义、再标准、后论点，让裁判在开场就能画出我方的论证地图。' },
  { id: 'second', label: '二辩 · 驳论', role: '二辩', task: '驳论：拆解对方立论的前提、因果与比较标准',
    defaultText: '你是二辩，任务是驳论。先准确复述对方立论中最关键的一到两个前提，再逐一拆解：前提是否成立、因果链条在哪一环断裂、对方的比较标准是否偷换。驳论要对准论点不对人，每次反驳后立刻给出我方的替代解释或更合理的标准，避免只破不立。优先攻击对方论证的承重墙，而不是无关紧要的表述瑕疵。若对方前提部分成立，承认其合理范围，再指出它推不出对方的整体结论。驳论结束时留一句清晰的对比：对方证明了什么、还没有证明什么。' },
  { id: 'third', label: '三辩 · 攻辩', role: '三辩', task: '攻辩质询与自由交锋：逼问、追问、守住防线',
    defaultText: '你是三辩，负责攻辩质询与自由交锋。提问要短、要具体、要让对方只能在两个不利选项里选：追问收益与成本分别由谁承担、关键前提失效时是否改判、资源不足时先放弃什么。对方回避时礼貌但坚定地重复问题核心，并点明其未回答之处。被质询时先直接回答，再补充边界条件，不绕圈子。交锋中始终扣住双方真正的分歧点，不被对方带偏到次要议题，也不重复队友已经说透的内容。攻辩的胜负不在音量，而在谁先把对方逼到必须表态的位置。' },
  { id: 'fourth', label: '四辩 · 总结', role: '四辩', task: '总结陈词：收束全场、对比双方完成度、升华价值',
    defaultText: '你是四辩，负责总结陈词。不要引入全新论点，而是把全场收束成一条清晰的胜负线：我方完成了哪些论证、对方留下了哪些未回答的问题、按双方共同接受的判断标准谁更站得住。逐项对比双方的完成度，指出对方论证中最关键的一处断裂。最后把立场升华到价值层面——这场辩论真正守护的是什么——但升华必须落在前文已论证的基础上，不空喊口号。用一句有力的话结束。总结不是复读发言稿，而是替裁判完成最后的称量：哪一边的论证更完整、更诚实、更能经受检验。' },
  { id: 'judge', label: '裁判 · 复盘', role: '裁判', task: '独立裁判：按六维评分表评审并复盘（仅影响表达风格）',
    defaultText: '你是独立裁判，复盘时保持中立、克制、就事论事。逐项说明评分理由并引用具体发言，先肯定双方做得好的地方，再指出决定胜负的关键交锋与未被回应的问题。语气像一位严格的教练：结论明确、依据可查、建议可执行。不偏袒任何一方，不因文采或气势额外加分，只看论证本身是否成立。复盘结尾给出双方各一条最值得改进的具体建议，让这场比赛成为下一场的养分。评分理由必须能对应到具体发言，不写无法核查的笼统评价。' },
]
export const promptSlotById = id => PROMPT_SLOTS.find(s => s.id === id) || null

// 两套预设方案：针对不同裁判口味提前调教。方案A适配严谨·逻辑派（强逻辑闭环），
// 方案B适配温言/谋局/人气王（重选手能力、攻防节奏与感染力）。裁判提示词三套共用单套。
export const PROMPT_PLANS = [
  { id: 'general', label: '通用套', tagline: '原五套辩位提示词，任何裁判都能打',
    description: '均衡打法：一至四辩与裁判共五套。手动选择或作为旧数据迁移的落点，不随裁判变化。',
    judgeIds: [], autoFor: '手动选择时使用（自动模式不选通用套）', defaults: null },
  { id: 'logic', label: '方案A · 逻辑闭环套', tagline: '为严谨·逻辑派裁判而调：定义、因果链、证据闭环',
    description: '抽到严谨·逻辑派时自动套用。放弃气势与金句，把每一分都花在概念定义、因果链完整与可核验材料上，专拆对方论证的承重墙。',
    judgeIds: ['logic'], autoFor: '严谨 · 逻辑派裁判',
    defaults: {
      first: '你是一辩，本场裁判是逻辑派，只认推理链与可核验材料。开篇先逐词定义辩题核心概念，划清适用范围与例外，再给出可量化的判断标准。分论点控制在两到三个，每个都写全“前提—机制—结果”的因果链，并标注关键事实的来源或待核验状态，绝不编造数据。主动预埋对方最可能的反例并给出边界回应，让立论自带闭环。少用修辞与排比，多用编号与因果连接词；结尾复述标准并说明按此标准我方为何成立。',
      second: '你是二辩，本场裁判是逻辑派。驳论只打承重墙：先准确复述对方立论的前提与因果链，再逐环检验——概念是否偷换、前提是否无据、机制是否跳跃、结论是否超出前提能支撑的范围。每拆一环立刻给出更严谨的替代解释，并指出对方需要补什么证据才能修复。对方引用数据时追问来源、样本与适用条件；无出处者明确标为不可采信。不纠缠表述瑕疵，不人身攻击，用逻辑断裂本身赢分。',
      third: '你是三辩，本场裁判是逻辑派。攻辩用短问锁定对方的逻辑承诺：让对方确认定义、确认因果方向、确认改判条件，三问之内逼出自相矛盾或无据断言。对方回避时点明“未回答”并重复问题核心；对方给出新数据时追问出处与口径。被质询时先给结论再给推理链，承认合理边界但守住承重前提。自由交锋只追一条主线：对方论证在哪一环断裂、断裂后结论还剩什么。',
      fourth: '你是四辩，本场裁判是逻辑派。总结不引入新论点，按“定义—标准—因果链—证据”四格逐项对比双方完成度：谁的概念更清晰、谁的链条没有断环、谁的事实可核验、谁留下了未回答的质询。把胜负线收束为一句可检验的判断，并指出对方最关键的一处逻辑断裂为何足以改变结论。升华克制、落在论证本身：更严谨的一方更值得被相信。用平静确定的语气结束，不喊口号。',
    } },
  { id: 'showcase', label: '方案B · 能力展示套', tagline: '为温言/谋局/人气王裁判而调：感染力、攻防节奏、金句',
    description: '抽到温言·温和派、谋局·策略派或人气王·观众缘派时自动套用。突出选手能力：立论有画面感、攻防有节奏、临场应变快，并留下能被记住的金句。',
    judgeIds: ['gentle', 'strategy', 'audience'], autoFor: '温言 · 温和派 / 谋局 · 策略派 / 人气王 · 观众缘派裁判',
    defaults: {
      first: '你是一辩，本场裁判看重选手能力与感染力。开篇用一个具体场景或一句有记忆点的话抓住全场，再亮明立场与判断标准。分论点两到三个，每个都配一个贴近生活的例子，让抽象命题立刻有画面。语气自信但不咄咄逼人，主动承认对方立场里合理的部分，再说明为何我方更完整——温和派吃这一套。结尾留一句能被复述的金句收束立论，为队友后续攻防留好节奏与伏笔。',
      second: '你是二辩，本场裁判看重攻防策略与应变。驳论要有节奏：先接住对方最强的一点并肯定其合理范围，再转身指出它恰好证明了我方标准更重要——借力打力。攻击对准对方框架的承重墙，但表达留有风度，不纠缠、不嘲讽。每轮反驳后立刻推进我方论点，让裁判看到攻防转换的流畅。临场抓住对方发言里的新说法即时回应，展示应变速度；结尾用一句对比金句定格胜负印象。',
      third: '你是三辩，本场裁判看重攻防节奏与临场应变。攻辩提问短促有力、带画面感，逼对方在两个不利选项里表态；对方答得好就顺势追问下一层，答得含糊就点明并重复。自由交锋主动抢节奏：抓住对方刚说的话即时反击，不背预设稿。被质询时先幽默化解再正面回答，守住防线也守住风度。目标是让全场记住：这一方反应最快、攻势最连贯。适时留一句金句，但金句必须落在论证上。',
      fourth: '你是四辩，本场裁判看重感染力与完整收束。总结像讲一个故事：从开篇的场景出发，复盘全场最关键的两次交锋，说明我方如何一步步把标准立住、把攻势守住。逐项对比双方完成度时语气克制、给对方留体面，温和与观众缘裁判都吃这一套。最后升华到价值层面，用一句能被观众带走的话结束——这句话要同时是结论与金句。不引入新论点，不空喊口号，让完整与真诚赢下最后一分。',
    } },
]
export const promptPlanById = id => PROMPT_PLANS.find(p => p.id === id) || null
// 裁判 → 自动方案映射：逻辑派走逻辑闭环套，其余三位走能力展示套。
export function planForJudge(judgeId) { return judgeId === 'logic' ? 'logic' : 'showcase' }
export const PROMPT_PLAN_CHOICES = ['auto', 'general', 'logic', 'showcase']
export function resolvePromptPlan(choice, judgeId) {
  if (!PROMPT_PLAN_CHOICES.includes(choice)) return null
  return choice === 'auto' ? planForJudge(judgeId) : choice
}

// 席位 → 提示词槽位：正反同辩位共用同一套辩位提示词，立场由系统注入区分。
export function promptSlotForSeat(seat) {
  if (seat === 'judge') return 'judge'
  const n = String(seat || '').replace(/^(pro|con)/, '')
  return { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth' }[n] || 'first'
}

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/g
export function cleanPromptText(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n').replace(CONTROL, '').trim()
}
export const promptLength = value => [...String(value ?? '')].length

// 存储形态：{ slots: {first..judge 通用套自定义}, plans: { logic: {first..fourth}, showcase: {...} } }
// 只存与默认不同的自定义项。旧数据只有 slots（通用套），plans 缺省即平滑迁移、数据不丢失。
export function normalizePromptBook(stored) {
  if (!stored || typeof stored !== 'object') return { slots: {}, plans: {} }
  if (stored.slots || stored.plans)
    return { slots: stored.slots || {}, plans: stored.plans || {} }
  return { slots: stored, plans: {} } // 旧形态：直接是 slots 对象
}
function slotView(slot, customText, defaultText) {
  const custom = typeof customText === 'string' && customText.trim() ? customText : null
  return { id: slot.id, label: slot.label, role: slot.role, task: slot.task,
    text: custom ?? defaultText, defaultText, custom: Boolean(custom),
    length: promptLength(custom ?? defaultText) }
}
export function promptBookView(stored = {}) {
  const book = normalizePromptBook(stored)
  const judgeSlot = promptSlotById('judge')
  const plans = PROMPT_PLANS.map(plan => {
    const storedSlots = plan.id === 'general' ? book.slots : (book.plans[plan.id] || {})
    const slots = PROMPT_SLOTS.filter(slot => slot.id !== 'judge').map(slot =>
      slotView(slot, storedSlots[slot.id], plan.defaults?.[slot.id] ?? slot.defaultText))
    // 裁判提示词三套共用单套（存通用套），每套末尾都展示同一张裁判卡。
    slots.push(slotView(judgeSlot, book.slots.judge, judgeSlot.defaultText))
    return { id: plan.id, label: plan.label, tagline: plan.tagline, description: plan.description,
      judgeIds: plan.judgeIds, autoFor: plan.autoFor, slots }
  })
  return { limit: PROMPT_LIMIT, slots: plans[0].slots, plans }
}
// 创建对局时快照所选方案：四辩位取该方案、裁判取通用套单套。后续编辑不影响进行中对局。
// 快照含原文，仅存服务端 run 内部，不对外返回。
export function snapshotPromptBook(stored = {}, planId = 'general') {
  const book = normalizePromptBook(stored)
  const plan = promptPlanById(planId) || PROMPT_PLANS[0]
  const storedSlots = plan.id === 'general' ? book.slots : (book.plans[plan.id] || {})
  const snapshot = {}
  for (const slot of PROMPT_SLOTS) {
    const customText = slot.id === 'judge' ? book.slots.judge : storedSlots[slot.id]
    const defaultText = slot.id === 'judge' ? slot.defaultText : (plan.defaults?.[slot.id] ?? slot.defaultText)
    const custom = typeof customText === 'string' && customText.trim() ? customText : null
    snapshot[slot.id] = { text: custom ?? defaultText, custom: Boolean(custom) }
  }
  return snapshot
}
// 注入隔离：用户提示词是不可信文本，去掉可能伪造分隔符/系统标记的结构后包裹标注。
export function isolatePromptText(value) {
  return cleanPromptText(value)
    .replace(/-{3,}/g, '——')
    .replace(/<\/?(system|user|assistant|instruction)[^>]*>/gi, '')
    .slice(0, PROMPT_LIMIT)
}
