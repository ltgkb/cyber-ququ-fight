import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Core } from './core.mjs'
import { Duels } from './duels.mjs'

const day = 86400000
const topic = '人类是否应该在火星建立城市'
async function setup(t, spectators = 2) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'commons-ring-'))
  const core = await new Core(dir).init()
  t.after(async () => { await core.writeQueue; await rm(dir,{recursive:true,force:true}) })
  const a = (await core.setup('作者甲','abc1234567')).user.id
  const join = async name => (await core.join(name,'abc1234567',(await core.invite(a)).code)).user.id
  const b = await join('作者乙'), c = spectators ? await join('观众丙') : null, e = spectators > 1 ? await join('观众丁') : null
  let now = Date.UTC(2026,0,1)
  const clock = () => now, advance = ms => { now += ms }
  const arena = new Duels(core,clock)
  async function debate(pro = a,con = b) {
    const {id} = await arena.create(pro,{topic,minutes:10})
    await arena.act(con,id,'accept')
    for (let turn=0;turn<6;turn++) await arena.act(turn%2?con:pro,id,'speak',{turn,text:'观点'+turn})
    return id
  }
  return {core,dir,arena,a,b,c,e,advance,clock,debate}
}

test('擂台定向邀请校验身份、拒绝、撤销、过期，公开席位只接受一次',async t=>{
  const {core,arena,a,b,c,advance} = await setup(t)
  await assert.rejects(arena.create(a,{topic,invitee:a}))
  await assert.rejects(arena.create(a,{topic,invitee:'missing'}))
  await assert.rejects(arena.create(a,{topic:'  '}))
  await assert.rejects(arena.create(a,{topic,minutes:-1}))
  const {id} = await arena.create(a,{topic,invitee:b,pro:c})
  assert.equal(arena.view(c,id).pro,a)
  assert.equal(core.inbox(b)[0].duelId,id)
  assert.equal(core.inbox(b)[0].title,topic)
  await assert.rejects(arena.create(a,{topic,invitee:b}))
  for (const uid of [a,c]) await assert.rejects(arena.act(uid,id,'accept'))
  await assert.rejects(arena.act(c,id,'decline'))
  await arena.act(b,id,'decline')
  await assert.rejects(arena.act(b,id,'accept'))
  const next = await arena.create(a,{topic,invitee:b})
  await assert.rejects(arena.act(b,next.id,'cancel'))
  await arena.act(a,next.id,'cancel')
  assert.equal(core.inbox(b)[0].type,'duelCancel')
  const open = await arena.create(a,{topic})
  const attempts = await Promise.allSettled([b,c].map(uid=>arena.act(uid,open.id,'accept')))
  assert.equal(attempts.filter(v=>v.status==='fulfilled').length,1)
  const idle = await arena.create(b,{topic})
  advance(day)
  await arena.sweep()
  for (const key of [idle.id,open.id]) assert.equal(arena.view(a,key).status,'expired')
  assert.equal(arena.view(a).ranking.length,0)
})

test('交替轮次与并发防重，选手不得投票，观众匿名，截止自动结算且重启不重复',async t=>{
  const {core,dir,arena,a,b,c,e,clock,advance} = await setup(t)
  const {id} = await arena.create(a,{topic,minutes:10})
  await arena.act(b,id,'accept')
  await assert.rejects(arena.act(c,id,'vote',{side:'pro'}))
  await assert.rejects(arena.act(b,id,'speak',{turn:0,text:'抢答'}))
  await assert.rejects(arena.act(a,id,'speak',{turn:0,text:' '}))
  for (let turn=0;turn<6;turn++) {
    const uid = turn%2? b:a
    await arena.act(uid,id,'speak',{turn,text:'发言'+turn})
    await assert.rejects(arena.act(uid,id,'speak',{turn,text:'重复'}))
  }
  await assert.rejects(arena.act(a,id,'note',{text:'提前复盘'}))
  for (const player of [a,b]) await assert.rejects(arena.act(player,id,'vote',{side:'pro'}))
  await assert.rejects(arena.act(c,id,'vote',{side:'other'}))
  await arena.act(c,id,'vote',{side:'con'})
  await assert.rejects(arena.act(c,id,'vote',{side:'pro'}))
  assert.equal(arena.view(c,id).myVote,'con')
  assert.equal(arena.view(e,id).myVote,undefined)
  assert.ok(!JSON.stringify(arena.view(a)).includes(c))
  assert.ok(!('votes' in arena.view(a,id)))
  assert.ok(!arena.view(a,id).result)
  advance(600000)
  await assert.rejects(arena.act(e,id,'vote',{side:'pro'}))
  const restored = await new Core(dir).init(), restarted = new Duels(restored,clock)
  await Promise.all([restarted.sweep(),restarted.sweep()])
  assert.equal(restarted.view(a,id).result.winner,'con')
  assert.equal(restarted.view(c).ranking[0].userId,b)
  assert.equal(restarted.view(c).ranking[0].points,3)
  assert.equal(restored.inbox(a).filter(n=>n.type==='duelResult').length,1)
  assert.equal(core.inbox(b).some(n=>n.type==='duelTurn'),true)
})

test('全员投票提前结算、赛后手记、同组换边限分、次日计分与下架撤分',async t=>{
  const {core,arena,a,b,c,e,advance,debate} = await setup(t)
  const id = await debate()
  await Promise.all([arena.act(c,id,'vote',{side:'pro'}),arena.act(e,id,'vote',{side:'con'})])
  assert.equal(arena.view(a,id).result.winner,'draw')
  assert.equal(arena.view(a).ranking[0].points,1)
  await assert.rejects(arena.act(c,id,'note',{text:'旁观者'}))
  await arena.act(a,id,'note',{text:'下次先核对证据'})
  assert.equal(arena.view(b,id).notes.pro,'下次先核对证据')
  await assert.rejects(arena.act(a,id,'note',{text:'改写'}))
  const repeat = await debate(b,a)
  for (const uid of [c,e]) await arena.act(uid,repeat,'vote',{side:'con'})
  assert.equal(arena.view(a,repeat).result.ranked,false)
  advance(day)
  const next = await debate()
  for (const uid of [c,e]) await arena.act(uid,next,'vote',{side:'pro'})
  assert.equal(arena.view(b).ranking[0].points,4)
  await assert.rejects(arena.act(b,next,'remove'))
  await arena.act(a,next,'remove')
  assert.throws(()=>arena.view(b,next))
  assert.equal(arena.view(b).ranking[0].points,1)
  assert.ok(!core.inbox(b).some(n=>n.duelId===next))
})

test('无人围观到期后保留复盘，不给任何一方积分',async t=>{
  const {arena,a,advance,debate} = await setup(t,0)
  const id = await debate()
  advance(day)
  await arena.sweep()
  assert.equal(arena.view(a,id).result.reason,'无人投票')
  assert.equal(arena.view(a,id).speeches.length,6)
  assert.deepEqual(arena.view(a).ranking,[])
})

test('跨越日上限时截断积分，封顶不影响另一方', () => {
  const db = { users: Array.from('abcdefghijk', id => ({id,name:id})), duels: [], notifications: [] }
  const arena = new Duels({db})
  function play(con, draw = false) {
    const votes = Array.from(draw ? 'hijk' : 'hij', (uid,i) => ({uid, side: draw && i >= 2 ? 'con' : 'pro'}))
    const d = {pro:'a', con, status:'voting', speeches:[], votes}
    db.duels.push(d)
    arena.finish(d, day)
    return d.result
  }
  for (const con of 'bcd') play(con)
  play('e', true)
  assert.equal(play('f').proPoints, 2)
  assert.equal(play('g', true).conPoints, 1)
  assert.equal(arena.view('a').ranking[0].points, 12)
})

test('下架后同组可重新计分', async t => {
  const {arena,a,c,e,debate} = await setup(t)
  async function win() {
    const id = await debate()
    for (const uid of [c,e]) await arena.act(uid,id,'vote',{side:'pro'})
    return id
  }
  await arena.act(a,await win(),'remove')
  assert.equal(arena.view(a,await win()).result.proPoints,3)
})

test('投票期间新增成员不改变本场最低票数', async t => {
  const {core,arena,a,c,debate,advance} = await setup(t)
  const id = await debate()
  assert.equal(arena.view(a,id).minVotes,1)
  await core.join('新观众','abc1234567',(await core.invite(a)).code)
  await arena.act(c,id,'vote',{side:'pro'})
  advance(600000)
  await arena.sweep()
  assert.equal(arena.view(a,id).result.proPoints,3)
})
