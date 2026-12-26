import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Core } from './core.mjs'

async function fixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'commons-social-'))
  const core = await new Core(dir).init()
  t.after(async () => { await core.writeQueue; await rm(dir, { recursive: true, force: true }) })
  const a = (await core.setup('作者甲', 'test1234567')).user.id
  const join = async name => (await core.join(name, 'test1234567', (await core.invite(a)).code)).user.id
  const b = await join('成员乙'), c = await join('成员丙')
  const publish = user => core.publishScene(user, 'scene.debate.v01', { confirm: true, author: '假冒作者' })
  return { core, dir, a, b, c, publish }
}

test('旧版本数据库平滑加载，主页只公开简介和公开作品，关注幂等且持久化', async t => {
  const { core, dir, a, b, publish } = await fixture(t)
  const legacy = JSON.parse(await readFile(core.file, 'utf8'))
  for (const k of ['likes', 'follows', 'notifications']) delete legacy[k]
  await writeFile(core.file, JSON.stringify(legacy))
  const old = await new Core(dir).init()
  assert.deepEqual(old.inbox(a), [])
  assert.equal(old.profile(b,a).followers.length, 0)
  await assert.rejects(core.updateBio(a, '字'.repeat(161)))
  await core.updateBio(a, '  欢迎来辩论  ')
  await assert.rejects(core.setFollow(a,a,true))
  await assert.rejects(core.setFollow(b,'missing',true))
  await Promise.all([core.setFollow(b,a,true), core.setFollow(b,a,true)])
  const work = await publish(a)
  await publish(a)
  assert.deepEqual(core.inbox(b).map(n => n.type), ['publish'])
  const restored = await new Core(dir).init()
  const profile = restored.profile(b,a)
  assert.equal(profile.name, '作者甲')
  assert.equal(profile.bio, '欢迎来辩论')
  assert.equal(profile.followers.length, 1)
  assert.equal(profile.followed, true)
  assert.equal(profile.works[0].author, '作者甲')
  assert.equal(profile.works[0].following, true)
  assert.deepEqual(restored.profile(a,b).following, [{ id:a, name:'作者甲' }])
  for (const key of ['salt','hash','role','password','connections','sessions']) assert.ok(!(key in profile))
  await restored.setFollow(b,a,false)
  assert.equal(restored.inbox(a).length, 0)
  await restored.withdrawPublication(a, work.id)
  assert.deepEqual(restored.profile(b,a).works, [])
  assert.deepEqual(restored.inbox(b), [])
  await restored.publishScene(a, 'scene.debate.v01', {confirm:true})
  assert.deepEqual(restored.inbox(b), [])
})

test('作品与评论点赞可撤销、隔离收藏、去重通知，无权标记他人已读', async t => {
  const { core, a, b, c, publish } = await fixture(t)
  const work = await publish(a)
  const comment = await core.addComment(a,work.id,'测试')
  await Promise.all([core.setLike(b,work.id,null,true), core.setLike(b,work.id,null,true)])
  await core.setLike(b,work.id,comment.id,true)
  assert.equal(core.profile(c,a).likes,1)
  assert.equal(core.publications(b)[0].favorite,false)
  assert.equal(core.publications(c)[0].liked,false)
  assert.equal(core.publication(b,work.id).comments[0].liked,true)
  const notices = core.inbox(a)
  assert.equal(notices.length,2)
  await core.readInbox(c,notices.map(n => n.id))
  assert.ok(core.inbox(a).every(n => !n.readAt))
  await core.readInbox(a,[notices[0].id])
  assert.equal(core.inbox(a).filter(n => n.readAt).length,1)
  await core.setLike(b,work.id,null,false)
  assert.equal(core.inbox(a)[0].commentId,comment.id)
  await core.setLike(b,work.id,comment.id,false)
  assert.equal(core.inbox(a).length,0)
  assert.equal(core.publication(b,work.id).comments[0].likeCount,0)
})

test('回复绑定同一作品，作者与被回复人各收一份，删除不泄露原文，下架清理互动', async t => {
  const { core, a, b, c, publish } = await fixture(t)
  const work = await publish(a), other = await publish(b)
  const parent = await core.addComment(b, work.id,'敏感原文')
  await assert.rejects(core.addComment(c,other.id,'跨帖',parent.id))
  await assert.rejects(core.setLike(c,other.id,parent.id,true))
  const reply = await core.addComment(c, work.id,'独立回复',parent.id)
  assert.equal(core.inbox(b)[0].type,'reply')
  assert.equal(core.inbox(a)[0].type,'comment')
  assert.equal(core.inbox(c).length,0)
  await core.deleteComment(b,work.id,parent.id)
  await assert.rejects(core.addComment(c,work.id,'过期',parent.id))
  await assert.rejects(core.setLike(c,work.id,parent.id,true))
  assert.equal(core.publication(a,work.id).comments[0].replyTo,parent.id)
  assert.ok(!JSON.stringify(core.inbox(a)).includes('敏感原文'))
  await core.setLike(a,work.id,reply.id,true)
  const report = await core.reportContent(b,{targetType:'comment',targetId:reply.id,reason:'违规'})
  await core.resolveReport(a,report.id,'remove')
  for (const user of [a,b,c]) assert.deepEqual(core.inbox(user),[])
  await core.withdrawPublication(a,work.id)
  await assert.rejects(core.setLike(b,work.id,null,true))
})
