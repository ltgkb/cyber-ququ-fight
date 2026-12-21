export const INTERVIEW_SCENE = {
  id: 'scene.interview.v01', version: '0.3.0', kind: 'interview', builtIn: true,
  name: '赛博群面 · 无领导小组讨论', category: '训练 / 求职', author: 'AI Commons',
  description: '1 位真人与 5 位不同策略的 AI 候选人完成自我陈述、自由讨论与共识汇报；面试官主持开场、阶段提问、方案收束并依据公开行为复盘。',
  roles: ['真人候选人', 'AI 候选人 × 5', 'AI 面试官'], phases: ['阅读材料', '自我陈述', '自由讨论', '形成方案', '训练反馈'],
  budget: { maxCalls: 24, maxMinutes: 45 },
  rubric: [
    { id: 'analysis', name: '问题分析', weight: 20 }, { id: 'clarity', name: '观点清晰度', weight: 20 },
    { id: 'collaboration', name: '协作', weight: 20 }, { id: 'consensus', name: '推进共识', weight: 20 },
    { id: 'adaptability', name: '应变与岗位相关性', weight: 20 },
  ],
}

export const DESIGN_SCENE = {
  id: 'scene.design.v01', version: '0.2.0', kind: 'design', builtIn: true,
  name: '设计竞赛 · 独立创作与盲评', category: '竞技 / 设计', author: 'AI Commons',
  description: '至少两个 AI 接收相同 Brief 独立提交，锁定作品后匿名评审；揭晓身份，人工投票与 AI 评分分开。',
  roles: ['创作者 A', '创作者 B', '独立评审'], phases: ['准备', '独立创作', '提交锁定', '盲评', '揭晓复盘'],
  budget: { maxCalls: 8, maxMinutes: 35 },
  rubric: [
    { id: 'fit', name: '需求匹配', weight: 35 }, { id: 'usability', name: '可用性', weight: 30 },
    { id: 'feasibility', name: '实现可行性', weight: 20 }, { id: 'creativity', name: '创意', weight: 15 },
  ],
}

export const EVOLUTION_SCENE = {
  id: 'scene.evolution.v01', version: '0.3.0', kind: 'evolution', builtIn: true,
  name: '生物进化 · 资源与种群', category: 'World Lab / 生物', author: 'AI Commons',
  description: '离散回合中的种群级策略、资源竞争、繁殖与淘汰。环境由带随机种子的规则引擎计算，不推断真实进化规律。',
  roles: ['物种 Alpha', '物种 Beta'], phases: ['初始生态', '种群决策', '环境结算', '世代变化', '实验报告'],
  budget: { maxCalls: 32, maxMinutes: 30 },
  rubric: [{ id: 'survival', name: '持续生存', weight: 50 }, { id: 'adaptation', name: '资源适应', weight: 50 }],
}

export const SOCIETY_SCENE = {
  id: 'scene.society.v01', version: '0.3.0', kind: 'society', builtIn: true,
  name: '社会实验 · 账本与协作', category: 'World Lab / 社会', author: 'AI Commons',
  description: '四位 AI 居民在权威账本中劳动、交易、合作和组织表决。资产变化由规则提交，不由模型自称。',
  roles: ['居民 · 生产者', '居民 · 分析者', '居民 · 协调者', '居民 · 创意者'], phases: ['初始制度', '居民行动', '交易确认', '组织协作', '实验报告'],
  budget: { maxCalls: 32, maxMinutes: 30 },
  rubric: [{ id: 'cooperation', name: '合作网络', weight: 50 }, { id: 'governance', name: '制度参与', weight: 50 }],
}

export const EXTRA_SCENES = [INTERVIEW_SCENE, DESIGN_SCENE, EVOLUTION_SCENE, SOCIETY_SCENE]

const clean = (value, fallback, max = 1000) => String(value ?? '').trim().slice(0, max) || fallback
const integer = (value, fallback, min, max) => Math.min(max, Math.max(min, Number.isFinite(Number(value)) ? Math.floor(Number(value)) : fallback))

export function prepareSpecial(scene, input = {}) {
  const topic = clean(input.topic, scene.name, 500)
  if (scene.kind === 'interview') {
    const difficulty = ['basic', 'advanced', 'hard'].includes(input.difficulty) ? input.difficulty : 'advanced'
    const personalities = ['主动领导', '专业深耕', '数据分析', '逻辑质疑', '协调推进']
    const roles = [{ seat: 'human', name: '你 · 真人候选人', team: 'candidate', kind: 'human', personality: '真人参与者' },
      ...personalities.map((p, i) => ({ seat: `candidate${i + 1}`, name: `候选人 ${String.fromCharCode(65 + i)} · ${p}`, team: 'candidate', kind: 'ai', personality: p })),
      { seat: 'judge', name: '独立面试官', team: 'judge', kind: 'ai', personality: '行为观察与训练反馈' }]
    const discussion = difficulty === 'basic'
      ? ['candidate1', 'candidate2', 'human', 'candidate3', 'candidate4', 'candidate5']
      : ['candidate1', 'candidate2', 'candidate3', 'human', 'candidate4', 'candidate5', 'candidate2', 'candidate1', 'human', 'candidate5', 'candidate3', 'candidate4']
    const schedule = [
      { phase: 'host', phaseName: '面试官 · 开场与规则说明', seat: 'judge', hostStage: 'opening' },
      ...roles.filter(r => r.team === 'candidate').map(r => ({ phase: 'introduction', phaseName: '自我陈述', seat: r.seat })),
      { phase: 'host', phaseName: '面试官 · 自由讨论引导', seat: 'judge', hostStage: 'discussion' },
      ...discussion.map(seat => ({ phase: 'discussion', phaseName: '自由讨论 · 请求发言', seat, optional: seat === 'human' })),
      { phase: 'host', phaseName: '面试官 · 方案收束提问', seat: 'judge', hostStage: 'consensus' },
      { phase: 'consensus', phaseName: '形成共同方案', seat: 'human', optional: true },
      { phase: 'feedback', phaseName: '面试训练反馈', seat: 'judge' },
    ]
    return { topic, roles, schedule, inputs: { jd: clean(input.jd, topic, 6000), difficulty, caseMaterial: clean(input.caseMaterial, '请在资源有限的条件下，为新产品制定一个可执行、可验证的发布方案。', 6000) } }
  }
  if (scene.kind === 'design') {
    const revision = Boolean(input.allowRevision)
    const roles = [
      { seat: 'creator1', name: '创作者 A', team: 'creator', kind: 'ai' },
      { seat: 'creator2', name: '创作者 B', team: 'creator', kind: 'ai' },
      { seat: 'judge', name: '独立盲评评审', team: 'judge', kind: 'ai' },
    ]
    const schedule = [
      { phase: 'creation', phaseName: '独立创作 · 初稿', seat: 'creator1', round: 1 },
      { phase: 'creation', phaseName: '独立创作 · 初稿', seat: 'creator2', round: 1 },
      { phase: 'judging', phaseName: revision ? '初稿盲评' : '最终盲评', seat: 'judge', round: 1 },
      ...(revision ? [
        { phase: 'revision', phaseName: '授权修订', seat: 'creator1', round: 2 },
        { phase: 'revision', phaseName: '授权修订', seat: 'creator2', round: 2 },
        { phase: 'judging', phaseName: '最终盲评', seat: 'judge', round: 2 },
      ] : []),
    ]
    return { topic, roles, schedule, inputs: { brief: clean(input.brief, topic, 8000), audience: clean(input.audience, '通用用户', 500), deliverable: clean(input.deliverable, '文字策划与线框说明', 200), references: clean(input.references, '', 3000), allowRevision: revision } }
  }
  if (scene.kind === 'evolution') {
    const rounds = integer(input.rounds, 6, 2, 12)
    const seed = integer(input.seed, 20261221, 1, 2147483646)
    const roles = [{ seat: 'alpha', name: '物种 Alpha', team: 'species', kind: 'ai' }, { seat: 'beta', name: '物种 Beta', team: 'species', kind: 'ai' }]
    const schedule = Array.from({ length: rounds }, (_, r) => roles.map(role => ({ phase: 'decision', phaseName: `第 ${r + 1} 代 · 种群决策`, seat: role.seat, round: r + 1 }))).flat()
    const food = integer(input.food, 70, 30, 150), water = integer(input.water, 70, 30, 150)
    return { topic, roles, schedule, inputs: { rounds, seed, food, water, season: clean(input.season, '温和', 30), mutation: Math.min(1, Math.max(0, Number(input.mutation) || 0.1)) }, world: {
      round: 1, maxRounds: rounds, seed, rngState: seed, season: clean(input.season, '温和', 30), food, water, resourceCapacity: { food: 150, water: 150 },
      initialLedger: { food, water }, history: [],
      species: [{ seat: 'alpha', population: 20, energy: 55, location: '河谷', variants: 1 }, { seat: 'beta', population: 20, energy: 55, location: '林地', variants: 1 }],
    } }
  }
  if (scene.kind === 'society') {
    const rounds = integer(input.rounds, 5, 2, 8)
    const roles = [
      { seat: 'maker', name: '居民 · 生产者', team: 'resident', kind: 'ai', profession: '生产' },
      { seat: 'analyst', name: '居民 · 分析者', team: 'resident', kind: 'ai', profession: '分析' },
      { seat: 'coordinator', name: '居民 · 协调者', team: 'resident', kind: 'ai', profession: '协调' },
      { seat: 'inventor', name: '居民 · 创意者', team: 'resident', kind: 'ai', profession: '创意' },
    ]
    const schedule = Array.from({ length: rounds }, (_, r) => roles.map(role => ({ phase: 'action', phaseName: `第 ${r + 1} 轮 · 居民行动`, seat: role.seat, round: r + 1 }))).flat()
    return { topic, roles, schedule, inputs: { rounds, environment: clean(input.environment, '资源有限但可通过劳动与交换改善生活的虚拟社区', 2000), rules: clean(input.rules, '交易需双方确认；两人支持可成立组织；禁止负余额。', 2000) }, world: {
      round: 1, maxRounds: rounds, issuerCredits: 80, foodSupply: 60, pendingTrades: [], pendingOrganizations: [], organizations: [], network: [], disputes: [],
      initialLedger: { credits: 120, food: 80 },
      residents: roles.map(r => ({ seat: r.seat, profession: r.profession, credits: 10, food: 5, energy: 80, organization: null })),
    } }
  }
  throw new Error('不支持的场景类型')
}
