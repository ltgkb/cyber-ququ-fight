// 合作模式（PVC/PVE 自建房）：四真人同队打机器人。
// 纯常量与纯函数；房间状态存于 run.coop，权威校验在 Core，推进在 Runtime。
import crypto from 'node:crypto'

// 机器人难度三档。degraded 由服务端按实际连接判定（普通/地狱无真实模型时降级强化 Mock），
// 房间页必须明示降级，绝不把 Mock 冒充真实模型。
export const COOP_DIFFICULTIES = {
  easy: {
    id: 'easy', label: '简单', tagline: '不限时 · AI 可扩写 · Mock 模板温和人格，论证较弱，适合练手与带新人', assist: 'expand', defaultTimeoutSec: null,
    personalities: ['gentle', 'gentle', 'gentle', 'gentle'],
    maxTokens: 400, speechHint: '发言简短温和，点到为止，不咄咄逼人；论证可以留有明显可反驳的余地。',
  },
  normal: {
    id: 'normal', label: '普通', tagline: '限时 3 分钟 · 提交要点 AI 扩写 · 真实模型（无则强化 Mock）标准辩位提示词', assist: 'expand', defaultTimeoutSec: 180,
    personalities: ['data', 'gentle', 'cool', 'fiery'],
    maxTokens: 700, speechHint: '按标准辩位任务发言，论证完整、回应对方要点。',
  },
  hell: {
    id: 'hell', label: '地狱', tagline: '限时 3 分钟 · 无 AI 辅助原文直交 · 强攻击人格 + 逻辑闭环套，发言更长更犀利', assist: 'none', defaultTimeoutSec: 180,
    personalities: ['sharp', 'sophist', 'sharp', 'sophist'],
    maxTokens: 1100, speechHint: '发言更长更犀利：逐环拆解对方前提与因果，追问改判条件，不放过任何无据断言；只攻击论点不攻击人身。',
  },
}
export const coopDifficulty = id => COOP_DIFFICULTIES[id] || null

// 成就徽章（最小版）：仅合作局结算发放，重复获得只累计次数。
export const COOP_BADGES = {
  'hell-terminator': { id: 'hell-terminator', label: '地狱终结者', description: '合作局战胜未降级的地狱档机器人队' },
  'rising-star': { id: 'rising-star', label: '初露锋芒', description: '合作局战胜普通档机器人队' },
}
export const coopBadge = id => COOP_BADGES[id] || null

// 邀请码：6 位短码，避开易混淆字符（0/O/1/I/L）。唯一性由调用方查库重试保证。
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export function makeInviteCode() {
  const bytes = crypto.randomBytes(6)
  return [...bytes].map(b => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('')
}
export const normalizeInviteCode = value => String(value ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12)

export const seatTeam = seat => String(seat || '').slice(0, 3)
export const seatLabel = seat => `${seatTeam(seat) === 'pro' ? '正方' : '反方'}${'一二三四'[Number(String(seat)[3]) - 1] || ''}辩`
export const teamSeats = team => [1, 2, 3, 4].map(n => `${team}${n}`)

// 地狱档粘贴检测：单次粘贴超过阈值字数即在发言上标注疑似粘贴（荣誉制，无法根除外部 AI）。
export const PASTE_THRESHOLD = 300
