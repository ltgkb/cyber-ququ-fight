// AI 蛐蛐养成：人格模板、段位、计分规则。纯函数与常量，状态存于 Core.db.crickets。
export const CRICKET_LIMIT = 5
export const SAME_OPPONENT_DAILY_RATED = 3
export const DAILY_RATING_GAIN_CAP = 60
export const GENERIC_OPPONENT_RATING = 1000

export const PERSONALITIES = [
  { id: 'sharp', label: '毒舌派', tagline: '句句扎心，专拆对方逻辑漏洞', color: '#e5484d',
    style: '言辞犀利、带一点嘲讽感，喜欢用反问和归谬拆解对方论证；但只攻击论点不攻击人身，不使用脏话。',
    mockOpeners: ['先把话说透：', '恕我直言，', '这逻辑经不起拆——'] },
  { id: 'data', label: '数据派', tagline: '没有数字的结论都是耍流氓', color: '#3e9be9',
    style: '强调量化比较、样本范围与可证伪指标，喜欢列举判断标准与改判条件；没有真实数据时明确标为待核验，绝不编造数字。',
    mockOpeners: ['先看可检验的指标：', '把问题量化一下：', '结论之前，先定标准——'] },
  { id: 'sophist', label: '诡辩派', tagline: '定义是我的主场，概念随我拿捏', color: '#a259e6',
    style: '擅长重新定义概念、转移举证责任与以子之矛攻子之盾，话术圆滑；仍须回应质询核心，不可完全回避问题。',
    mockOpeners: ['且慢，先厘清概念：', '这个问题的前提本身就值得商榷——', '换个角度看，'] },
  { id: 'gentle', label: '温和派', tagline: '先承认对方有理，再慢慢说服', color: '#46a758',
    style: '语气平和，先肯定对方合理之处再指出分歧，强调共识、边界与折中方案；不煽动对立。',
    mockOpeners: ['对方的担忧并非没有道理，不过', '我们其实有不少共识，分歧只在边界：', '不妨心平气和地比较：'] },
  { id: 'fiery', label: '热血派', tagline: '气势拉满，为立场燃到底', color: '#f76b15',
    style: '情绪饱满、排比与呼吁并用，强调价值与担当；气势之外仍要给出具体论证，不空喊口号。',
    mockOpeners: ['这件事值得认真捍卫：', '我们不能退让的理由很明确——', '请听清我方的立场：'] },
  { id: 'cool', label: '冷面派', tagline: '三句话说清，不多说一个字', color: '#8b9bab',
    style: '极简冷峻，只给结论与关键理由，拒绝修辞与情绪渲染；每句都有信息量。',
    mockOpeners: ['结论先行：', '只说三点。', '事实层面：'] },
]
export const personalityById = id => PERSONALITIES.find(p => p.id === id) || null

export const RANKS = [
  { id: 'bronze', label: '青铜蛐', min: 0 },
  { id: 'silver', label: '白银蛐', min: 1050 },
  { id: 'gold', label: '黄金蛐', min: 1120 },
  { id: 'platinum', label: '铂金蛐', min: 1200 },
  { id: 'diamond', label: '钻石蛐', min: 1300 },
  { id: 'king', label: '蛐王', min: 1450 },
]
export function rankFor(rating) {
  let current = RANKS[0]
  for (const rank of RANKS) if (rating >= rank.min) current = rank
  const next = RANKS[RANKS.indexOf(current) + 1] || null
  return { ...current, nextLabel: next?.label || null, nextMin: next?.min ?? null }
}

// Elo 结算：weight 区分对局含金量（Mock 0.5 / 真实模型 1.0 / 真人投票擂台预留 1.5）。
export function eloDelta(rating, opponentRating, score, weight = 1) {
  const expected = 1 / (1 + 10 ** ((opponentRating - rating) / 400))
  return Math.round(32 * weight * (score - expected))
}
export const WEIGHTS = { mock: 0.5, model: 1, duel: 1.5 }

// 用户自定义文本注入提示词前的隔离：去换行与指令性标点结构、限长。
export function isolateUserText(value, max = 120) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[`<>[\]{}]/g, '')
    .trim().slice(0, max)
}

export function publicCricket(cricket, { ownerName = '', detail = false, nowMs = Date.now() } = {}) {
  const stats = cricket.stats || { wins: 0, draws: 0, losses: 0, streak: 0, bestStreak: 0 }
  const games = stats.wins + stats.draws + stats.losses
  let status = cricket.status || 'idle'
  if (status === 'resting' && cricket.lastMatchAt && nowMs - new Date(cricket.lastMatchAt).getTime() > 30 * 60000)
    status = 'idle'
  const personality = personalityById(cricket.personality)
  const view = {
    id: cricket.id, userId: cricket.userId, ownerName,
    name: cricket.name, personality: cricket.personality,
    personalityLabel: personality?.label || cricket.personality,
    personalityTagline: personality?.tagline || '',
    motto: cricket.motto || '', bio: cricket.bio || '',
    connectionId: cricket.connectionId || 'mock',
    color: personality?.color || '#8b9bab',
    initial: [...cricket.name][0] || '蛐',
    status, retired: Boolean(cricket.retired),
    rating: cricket.rating, rank: rankFor(cricket.rating),
    stats: { ...stats, games, winRate: games ? Math.round(stats.wins / games * 1000) / 10 : 0 },
    ability: cricket.ability?.values ? { values: cricket.ability.values, games: cricket.ability.games || 0 } : null,
    createdAt: cricket.createdAt, lastMatchAt: cricket.lastMatchAt || null,
  }
  if (detail) view.history = [...(cricket.history || [])].reverse().slice(0, 50)
  return view
}
