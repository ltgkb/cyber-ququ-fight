// 风格化裁判池：每场开赛前服务端随机抽一位执裁，抽定写入对局记录、不可重抽。
// 六维权重仅服务端内部用于加权算分，不向玩家公开（防针对权重刷分、保留临场判断感）；
// 房间页只明示裁判名字与风格定性描述。用户裁判提示词只影响复盘表达，不改变风格与权重。
const BASE_JUDGES = [
  { id: 'gentle', name: '温言', style: '温和派裁判', tagline: '重共识与表达完整，主观包容',
    description: '欣赏把话说完整、承认对方合理之处再推进的打法；对攻击性言辞不加分，对共识构建与稳健防御更宽容。',
    weights: { opening: 30, attack: 10, defense: 20, logic: 15, evidence: 10, adaptation: 15 } },
  { id: 'strategy', name: '谋局', style: '策略派裁判', tagline: '重攻防策略与临场应变',
    description: '盯着攻防转换看：谁抓住了对方承重墙、谁在自由交锋里临场调整得快，谁就占便宜；套路化发言会被扣分。',
    weights: { opening: 15, attack: 25, defense: 15, logic: 10, evidence: 10, adaptation: 25 } },
  { id: 'logic', name: '严谨', style: '逻辑派裁判', tagline: '重逻辑严密与证据，客观严苛',
    description: '只认推理链与可核验材料：概念偷换、因果跳跃、无出处的数据都会被重扣；气势与文采在这里换不到分。',
    weights: { opening: 15, attack: 10, defense: 10, logic: 30, evidence: 25, adaptation: 10 } },
  { id: 'audience', name: '人气王', style: '观众缘派裁判', tagline: '重感染力与金句，观众爱看就是好',
    description: '偏爱有记忆点的表达与现场感染力：金句、反问、节奏感都能加分；但完全没有论证支撑的表演仍然过不了关。',
    weights: { opening: 20, attack: 20, defense: 10, logic: 10, evidence: 15, adaptation: 25 } },
]
export const judgeById = id => JUDGES.find(j => j.id === id) || null
export function publicJudge(judge) {
  if (!judge) return null
  const { id, name, style, tagline, description } = judge
  return { id, name, style, tagline, description } // 权重数值绝不进入公开响应
}

// 开源部署者可通过环境变量覆盖裁判权重（示例权重应自改，否则玩家可从源码推知配比）：
// AI_COMMONS_JUDGE_WEIGHTS='{"logic":{"opening":15,"attack":10,"defense":10,"logic":30,"evidence":25,"adaptation":10}}'
// 覆盖须六维齐全、非负且合计 100，否则该裁判保留默认权重。
export function applyJudgeWeightOverrides(judges, raw) {
  let parsed
  try { parsed = typeof raw === 'string' ? JSON.parse(raw) : raw } catch { return judges }
  if (!parsed || typeof parsed !== 'object') return judges
  const dims = ['opening', 'attack', 'defense', 'logic', 'evidence', 'adaptation']
  return judges.map(judge => {
    const override = parsed[judge.id]
    if (!override || typeof override !== 'object') return judge
    const weights = {}
    for (const dim of dims) {
      const value = Number(override[dim])
      if (!Number.isFinite(value) || value < 0 || value > 100) return judge
      weights[dim] = value
    }
    if (Math.abs(dims.reduce((s, d) => s + weights[d], 0) - 100) > 0.001) return judge
    return { ...judge, weights }
  })
}
export const JUDGES = applyJudgeWeightOverrides(BASE_JUDGES, process.env.AI_COMMONS_JUDGE_WEIGHTS)
