import { randomUUID } from 'node:crypto'
import { fail } from './core.mjs'

const day = 86400000
const dailyLimit = 12
const requiredVotes = members => Math.min(3, Math.max(1, members - 3))
const countsForRanking = d => d.status === 'finished' && d.result?.ranked
const sideAt = turn => turn % 2 === 0 ? 'pro' : 'con'
const players = d => [d.pro, d.con].filter(Boolean)
const samePair = (a,b) => a.pro === b.pro && a.con === b.con || a.pro === b.con && a.con === b.pro
function check(ok, message, status = 409) {
  if (!ok) fail(status, 'DUEL_RULE', message)
}
function clean(value, min, max, label) {
  check(typeof value === 'string' && value.trim().length >= min && value.length <= max, label + '需要 ' + min + '–' + max + ' 个字符', 400)
  return value.trim()
}

// All transitions are synchronous until save(), including the last vote and settlement.
export class Duels {
  constructor(core, clock = Date.now) {
    this.core = core
    this.db = core.db
    this.clock = clock
  }
  alert(d, recipient, actor, type) {
    if (!recipient || recipient === actor) return
    this.db.notifications.push({id: 'msg_' + randomUUID(), userId: recipient, actorId: actor, type,
      duelId: d.id, createdAt: new Date(this.clock()).toISOString(), readAt: null})
  }
  broadcast(d, type, actor = null) {
    for (const uid of players(d)) this.alert(d, uid, actor, type)
  }
  close(d, status, at) {
    d.status = status
    d.endedAt = at
    d.deadline = null
  }
  finish(d, at) {
    if (d.status !== 'voting') return
    this.close(d, 'finished', at)
    const pro = d.votes.filter(v => v.side === 'pro').length, con = d.votes.length - pro
    const winner = pro === con ? 'draw' : pro > con ? 'pro' : 'con'
    const today = this.db.duels.filter(o => o !== d && countsForRanking(o) &&
      Math.floor(o.endedAt / day) === Math.floor(at / day))
    const repeated = today.some(other => samePair(d, other))
    const minVotes = d.minVotes ?? requiredVotes(this.db.users.length)
    const enoughVotes = d.votes.length >= minVotes
    const ranked = enoughVotes && !repeated
    const points = side => {
      if (!ranked) return 0
      const uid = d[side]
      const earned = today.reduce((sum, o) => sum +
        (o.pro === uid ? o.result.proPoints : o.con === uid ? o.result.conPoints : 0), 0)
      const base = winner === side ? 3 : winner === 'draw' ? 1 : 0
      return Math.min(base, Math.max(0, dailyLimit - earned))
    }
    const highlights = [0,1,2].map(round => d.votes.filter(v => v.round === round).length)
    d.result = { pro, con, winner, ranked, highlights, proPoints: points('pro'), conPoints: points('con'),
      reason: !d.votes.length ? '无人投票' : !enoughVotes ? `投票人数不足 ${minVotes} 人，不计分` : repeated ? '今日同组已计分' : '' }
    this.broadcast(d, 'duelResult')
  }
  async sweep() {
    const time = this.clock()
    const due = this.db.duels.filter(d => d.deadline != null && time >= d.deadline).sort((a,b) => a.deadline - b.deadline)
    for (const d of due) {
      if (d.status === 'voting') this.finish(d, d.deadline)
      else {
        this.close(d, 'expired', d.deadline)
        this.broadcast(d, 'duelExpired')
        if (!d.con) this.alert(d, d.invitee, null, 'duelExpired')
      }
    }
    if (due.length) await this.core.save()
  }
  async create(uid, input) {
    const topic = clean(input.topic, 4, 120, '辩题')
    const invitee = input.invitee || null
    const minutes = input.minutes ?? 60
    check([10,60,1440].includes(minutes), '投票时长无效', 400)
    if (invitee) check(invitee !== uid && this.db.users.some(u => u.id === invitee), '不能邀请自己或不存在的成员',400)
    const pending = this.db.duels.filter(d => d.status === 'open' && d.pro === uid)
    check(pending.length < 5, '最多同时发起五场待应战的挑战')
    const active = this.db.duels.filter(d => ['open', 'live', 'voting'].includes(d.status) && players(d).includes(uid))
    check(active.length < 10, '同时进行的擂台已达上限（10 场）')
    const createdToday = this.db.duels.filter(d => d.pro === uid && Math.floor(d.createdAt / day) === Math.floor(this.clock() / day))
    check(createdToday.length < 20, '今日发起擂台已达上限（20 场）')
    check(!pending.some(d => d.topic === topic && d.invitee === invitee), '已经发起相同挑战')
    const time = this.clock()
    const d = { id: 'duel_' + randomUUID(), topic, pro: uid, con: null, invitee, minutes,
      status: 'open', createdAt: time, deadline: time + day, speeches: [], votes: [], notes: {} }
    this.db.duels.push(d)
    this.alert(d, invitee, uid, 'duelInvite')
    await this.core.save()
    return { id: d.id }
  }
  async act(uid, id, action, input = {}) {
    const d = this.db.duels.find(item => item.id === id)
    check(d && d.status !== 'removed', '擂台不存在或已下架', 404)
    check(d.deadline == null || this.clock() < d.deadline, '已超过截止时间，请刷新')
    const time = this.clock()
    const player = players(d).includes(uid)
    if (action === 'remove') {
      this.core.removeDuel(uid,id)
    } else if (action === 'cancel') {
      check(uid === d.pro && d.status === 'open', '仅发起人可在应战前撤销',403)
      this.close(d, 'cancelled', time)
      this.alert(d,d.invitee,uid,'duelCancel')
    } else if (action === 'decline') {
      check(d.invitee === uid && d.status === 'open', '邀请无效',403)
      this.close(d, 'declined', time)
      this.alert(d,d.pro,uid,'duelDecline')
    } else if (action === 'accept') {
      check(d.status === 'open', '挑战已关闭或已有人应战')
      check(uid !== d.pro && (!d.invitee || d.invitee === uid), '你不能应战此场',403)
      const active = this.db.duels.filter(o => ['open', 'live', 'voting'].includes(o.status) && players(o).includes(uid))
      check(active.length < 10, '同时进行的擂台已达上限（10 场）')
      d.con = uid
      d.status = 'live'
      d.deadline = time + day
      this.alert(d,d.pro,uid,'duelAccept')
    } else if (action === 'speak') {
      check(d.status === 'live' && input.turn === d.speeches.length, '回合已改变，请刷新')
      const side = sideAt(input.turn)
      check(d[side] === uid, '还没有轮到你',403)
      const text = clean(input.text, 1, 1500, '发言')
      d.speeches.push({side,text,at:time})
      if (d.speeches.length === 6) {
        d.status = 'voting'
        d.minVotes = requiredVotes(this.db.users.length)
        d.deadline = time + d.minutes * 60000
        this.broadcast(d,'duelVoting')
      } else {
        d.deadline = time + day
        this.alert(d,d[sideAt(d.speeches.length)],uid,'duelTurn')
      }
    } else if (action === 'vote') {
      check(d.status === 'voting', '当前不在投票阶段')
      check(!player, '参赛双方不能投票',403)
      check(['pro','con'].includes(input.side), '请选择正方或反方',400)
      check(!d.votes.some(v => v.uid === uid), '你已经投过票了')
      check(input.round == null || [0,1,2].includes(input.round), '回合无效',400)
      d.votes.push({uid, side:input.side, round:input.round ?? null})
      if (d.votes.length === this.db.users.length - 2) this.finish(d, time)
    } else if (action === 'note') {
      check(d.status === 'finished' && player, '仅完赛双方可以复盘',403)
      const side = d.pro === uid ? 'pro' : 'con'
      check(!d.notes[side], '已提交赛后复盘')
      d.notes[side] = clean(input.text, 1, 800, '赛后复盘')
      this.broadcast(d, 'duelNote', uid)
    } else fail(400,'BAD_ACTION','操作无效')
    await this.core.save()
    return { id }
  }
  view(uid, id) {
    const names = new Map(this.db.users.map(u => [u.id, u.name]))
    const visible = this.db.duels.filter(d => d.status !== 'removed')
    const describe = d => {
      const { votes, speeches, notes, ...meta } = d
      return { ...meta, proName:names.get(d.pro), conName:names.get(d.con || d.invitee),
        turns: speeches.length, voteCount:votes.length, myVote:votes.find(v => v.uid === uid)?.side }
    }
    if (id) {
      const d = visible.find(item => item.id === id)
      check(d, '擂台不存在或已下架',404)
      return { ...describe(d), speeches:d.speeches, notes:d.notes }
    }
    const scores = new Map()
    for (const d of visible) {
      if (!countsForRanking(d)) continue
      for (const side of ['pro','con']) {
        const userId = d[side]
        const row = scores.get(userId) || { userId, name:names.get(userId), points:0, wins:0, draws:0, games:0 }
        row.games++
        row.points += d.result[side + 'Points']
        if (d.result.winner === side) row.wins++
        if (d.result.winner === 'draw') row.draws++
        scores.set(userId,row)
      }
    }
    const ranking = [...scores.values()].sort((a,b) => b.points-a.points || b.wins-a.wins || a.name.localeCompare(b.name,'zh-CN'))
    return { ranking, matches:visible.reverse().map(describe) }
  }
}
