/** §3.5 模型点歌：找歌、动作队列、music_control 工具、两条路由（不联网、不扫描真曲库）。
 *  node --test tests/control.test.mjs */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import {
  ACTIONS, ANNOUNCE_MS, MAX_WAIT_MS, RESULT_WAIT_MS,
  createControlQueue, createControlTool, describe, matchTracks, nearTracks, normalizeText, registerControlRoutes,
} from '../bundle/host/control.js'

const tr = (id, title, artist, album = '') => ({ id, title, artist, album })
const LIB = [
  tr('a1', '晴天', '周杰伦', '叶惠美'),
  tr('a2', '七里香', '周杰伦', '七里香'),
  tr('a3', '晴天', '周深', '翻唱合集'),
  tr('a4', '夏天', '李玖哲', '夏天'),
  tr('a5', '稻香', '周杰伦', '魔杰座'),
  tr('a6', 'Hey Jude', 'The Beatles', 'Hey Jude'),
  tr('a7', '晴天 (Live)', '周杰伦', '演唱会'),
]
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/* ── 找歌 ── */

test('归一：大小写、标点、多余空白都不算差别', () => {
  assert.equal(normalizeText('  Hey   JUDE! '), 'hey jude')
  assert.equal(normalizeText('晴天（Live）— 周杰伦'), '晴天 live 周杰伦')
  assert.equal(normalizeText(null), '')
})

test('找歌：空格分开的每个词都要对上；歌名全中排最前，歌名 + 歌手次之；同分保持曲库顺序', () => {
  const out = matchTracks(LIB, { query: '晴天' })
  assert.deepEqual(out.map((x) => x.track.id), ['a1', 'a3', 'a7'])
  const both = matchTracks(LIB, { query: '周杰伦 晴天' })
  assert.deepEqual(both.map((x) => x.track.id), ['a1', 'a7'])
  assert.ok(both[0].score >= both[1].score)
  // 「叶惠美」只沾到专辑：排在歌名命中之后
  const album = matchTracks(LIB, { query: '叶惠美' })
  assert.deepEqual(album.map((x) => x.track.id), ['a1'])
  assert.equal(matchTracks(LIB, { query: '晴天 周杰伦 李玖哲' }).length, 0, '有一个词对不上就不算')
  assert.equal(matchTracks(LIB, { query: '稻香' })[0].score, 120, '歌名整串相等加分')
  assert.equal(matchTracks(LIB, { query: 'hey jude' })[0].track.id, 'a6', '英文不分大小写')
})

test('找歌：artist 给了先按歌手筛；只给 artist 不给 query → 这位歌手的歌全要（各 1 分，保持顺序）', () => {
  assert.deepEqual(matchTracks(LIB, { query: '晴天', artist: '周深' }).map((x) => x.track.id), ['a3'])
  assert.deepEqual(matchTracks(LIB, { artist: '周杰伦' }).map((x) => x.track.id), ['a1', 'a2', 'a5', 'a7'])
  assert.equal(matchTracks(LIB, { query: '晴天', artist: '李玖哲' }).length, 0)
  assert.equal(matchTracks(LIB, {}).length, LIB.length, '都不给 = 不过滤')
})

test('没找到时的「最接近的」：歌名和关键字有 ≥ 2 个字重合，重合多的在前，同名同歌手只留一条；单字关键字要 1 个字重合', () => {
  const near = nearTracks(LIB, '七里削')
  assert.deepEqual(near.map((t) => t.id), ['a2'])
  assert.deepEqual(nearTracks(LIB, '稻香号').map((t) => t.id), ['a5'])
  assert.deepEqual(nearTracks(LIB, '晴天哦', 2).map((t) => t.id), ['a1', 'a3'], '两条同名不同歌手都算；limit 管住条数')
  assert.deepEqual(nearTracks(LIB, 'zzzz'), [], '一个字都不沾 → 空')
  assert.deepEqual(nearTracks(LIB, '夏').map((t) => t.id), ['a4'])
  assert.deepEqual(nearTracks(LIB, '   '), [])
  assert.deepEqual(nearTracks(LIB, '稻香').map((t) => t.id), ['a5'], '其实找得到的不影响这个函数（调用方先试精确）')
})

/* ── 队列 ── */

test('play 只交给一扇窗口：两个都在等，只有先来的那扇拿到；另一扇等到超时拿到空', async () => {
  const q = createControlQueue({ maxWaitMs: 200 })
  const w1 = q.pending(200)
  const w2 = q.pending(200)
  await sleep(5)
  assert.deepEqual(q.stats(), { waiting: 2, open: 0, queued: 0 })
  const done = q.submit({ fanout: false, action: 'play', trackId: 'a1', queue: ['a1'], count: 1 })
  assert.deepEqual((await w1).actions.map((a) => a.id), ['c1'])
  assert.deepEqual((await w2).actions, [])
  assert.equal(await q.report('c1', { ok: true, track: LIB[0] }), true)
  const out = await done
  assert.equal(out.how, 'reported')
  assert.equal(out.taken, true)
  assert.equal(out.result.ok, true)
  assert.deepEqual(q.stats(), { waiting: 0, open: 0, queued: 0 })
})

test('pause / next / previous 广播给所有在等的窗口：有一份成功就定；都不成功要等齐（差一拍 → 宽限后按已有的算）', async () => {
  const q = createControlQueue({ graceMs: 40 })
  const w1 = q.pending(500)
  const w2 = q.pending(500)
  await sleep(5)
  const done = q.submit({ fanout: true, action: 'pause' })
  const [r1, r2] = await Promise.all([w1, w2])
  assert.deepEqual(r1.actions.map((a) => a.action), ['pause'])
  assert.deepEqual(r2.actions.map((a) => a.id), ['c1'])
  assert.equal(await q.report('c1', { ok: false, reason: 'not-playing' }), true)
  await sleep(10)
  assert.equal(q.stats().open, 1, '一份不成功的回执先不定')
  assert.equal(await q.report('c1', { ok: true, track: LIB[1] }), true)
  const out = await done
  assert.equal(out.expect, 2)
  assert.equal(out.replies.length, 2)
  assert.equal(out.result.ok, true, '挑成功的那份')
  assert.equal(out.result.track.id, 'a2')

  // 只有一扇在放、它回「不是我在放」，另一扇一直不回 → 宽限期后按已有的算
  const q2 = createControlQueue({ graceMs: 30 })
  const w3 = q2.pending(500)
  const w4 = q2.pending(500)
  await sleep(5)
  const done2 = q2.submit({ fanout: true, action: 'next' })
  await Promise.all([w3, w4])
  await q2.report('c1', { ok: false, reason: 'not-playing' })
  const out2 = await done2
  assert.equal(out2.how, 'grace')
  assert.equal(out2.result.reason, 'not-playing')
})

test('没人来取：play 到点回 no-client（taken=false）；广播类没人接也是 no-client；迟到的窗口在通告窗内还赶得上', async () => {
  const q = createControlQueue({ resultWaitMs: 40, announceMs: ANNOUNCE_MS })
  const out = await q.submit({ fanout: false, action: 'play', trackId: 'a1' })
  assert.equal(out.how, 'timeout')
  assert.equal(out.taken, false)
  assert.equal(describe({ action: 'play', query: '晴天' }, out).reason, 'no-client')

  const q2 = createControlQueue({ resultWaitMs: 300 })
  const done = q2.submit({ fanout: true, action: 'next' })
  await sleep(5)
  assert.deepEqual((await q2.pending(0, { cid: 'win-a' })).actions.map((a) => a.action), ['next'], '通告窗内来取的窗口能拿到')
  assert.equal((await q2.pending(0, { cid: 'win-a' })).actions.length, 0, '同一扇不会重复拿')
  assert.equal((await q2.pending(0, { cid: 'win-b' })).actions.length, 1, '别的窗口还赶得上')
  assert.equal((await done).result, null, '没人回执前这一单还开着')

  const q3 = createControlQueue({ resultWaitMs: 40 })
  const out3 = await q3.submit({ fanout: true, action: 'pause' })
  assert.equal(out3.expect, 0)
  assert.equal(describe({ action: 'pause' }, out3).reason, 'no-client')
  // 取走了却没回：no-reply
  const q4 = createControlQueue({ resultWaitMs: 40 })
  const w = q4.pending(500)
  await sleep(5)
  const done4 = q4.submit({ fanout: false, action: 'play', trackId: 'a1' })
  await w
  const out4 = await done4
  assert.equal(out4.taken, true)
  assert.equal(describe({ action: 'play', query: 'x' }, out4).reason, 'no-reply')
})

test('广播类：同一扇窗口（同一个 cid）通告窗内不会拿到第二次，别的窗口照拿', async () => {
  const q = createControlQueue({ resultWaitMs: 500 })
  const done = q.submit({ fanout: true, action: 'pause' })
  const a1 = (await q.pending(0, { cid: 'win-a' })).actions
  assert.equal(a1.length, 1)
  assert.equal((await q.pending(0, { cid: 'win-a' })).actions.length, 0)
  assert.equal((await q.pending(0, { cid: 'win-b' })).actions.length, 1, '另一扇窗口还赶得上')
  await q.report(a1[0].id, { ok: false, reason: 'not-playing' })
  await sleep(5)
  assert.equal(q.stats().open, 1, '两扇都该回：只回了一份先不定')
  await q.report(a1[0].id, { ok: false, reason: 'not-playing' })
  const out = await done
  assert.equal(out.expect, 2)
  assert.equal(out.how, 'reported')
  // 等着的时候排进来的也一样：两扇都在等，各拿一份
  const q2 = createControlQueue({ resultWaitMs: 500 })
  const w1 = q2.pending(500, { cid: 'win-a' })
  const w2 = q2.pending(500, { cid: 'win-a' })
  const w3 = q2.pending(500, { cid: 'win-b' })
  await sleep(5)
  const done2 = q2.submit({ fanout: true, action: 'next' })
  assert.equal((await w2).actions.length, 0, '同一个 cid 的第二把长轮询不重复给')
  assert.equal((await w1).actions.length, 1)
  assert.equal((await w3).actions.length, 1)
  assert.equal((await done2).expect, 2)
})

test('取动作：wait 夹在 0..MAX_WAIT_MS；wait=0 立刻回空；连接断了就别挂着；回执只认还开着的那一单', async () => {
  assert.equal(MAX_WAIT_MS, 25000)
  const q = createControlQueue({ maxWaitMs: 30 })
  let off
  const w = q.pending(999999, { onClose: (cancel) => { off = cancel } })
  assert.equal(q.stats().waiting, 1)
  off()
  assert.deepEqual(await w, { actions: [] }, '取消后立刻回空，不用等到点')
  assert.deepEqual(await q.pending(0), { actions: [] })
  assert.equal(q.report('nope', { ok: true }), false)
  const done = q.submit({ fanout: true, action: 'pause' })
  await sleep(2)
  assert.equal(await q.report('c1', { ok: true }), true)
  assert.equal(await q.report('c1', { ok: true }), false, '已经结束的单子再回执不认')
  await done
})

test('停用：还开着的单子全部收尾（dispose），挂着的轮询回空', async () => {
  const q = createControlQueue({ resultWaitMs: 5000 })
  const w = q.pending(5000)
  q.dispose()
  assert.deepEqual(await w, { actions: [] }, '挂着的轮询回空')
  const q2 = createControlQueue({ resultWaitMs: 5000 })
  const done = q2.submit({ fanout: false, action: 'play', trackId: 'a1' })
  const done2 = q2.submit({ fanout: true, action: 'pause' })
  q2.dispose()
  assert.equal((await done).how, 'dispose')
  assert.equal((await done2).how, 'dispose')
  assert.deepEqual(q2.stats(), { waiting: 0, open: 0, queued: 0 })
})

/* ── 回执 → 人话 ── */

test('回执翻成给模型的话：成功带歌名和队列；五种失败各说各的（含选好了却没出声）；下一首 / 上一首 / 从头播', () => {
  const say = (entry, result, extra = {}) => describe(entry, { result, how: 'reported', taken: true, expect: 1, ...extra }).text
  assert.equal(say({ action: 'play', query: '晴天', count: 3 }, { ok: true, track: LIB[0] }), '已开始播放：《晴天》 — 周杰伦（专辑：叶惠美）。同一批匹配到的另外 2 首排在它后面，播完自动接着放。')
  assert.equal(say({ action: 'play', query: '晴天', count: 1 }, { ok: true, track: LIB[1] }), '已开始播放：《七里香》 — 周杰伦（专辑：七里香）。')
  assert.equal(say({ action: 'play', query: '' }, { ok: true, resumed: true, track: LIB[1] }), '已继续播放：《七里香》 — 周杰伦。')
  assert.equal(say({ action: 'play', query: '' }, { ok: true, shuffle: true, track: LIB[1] }), '曲库里随机放：《七里香》 — 周杰伦。')
  assert.match(say({ action: 'play', query: '晴天' }, { ok: false, reason: 'needs-gesture', track: LIB[0] }), /^歌已经选好（《晴天》 — 周杰伦），但浏览器拦住了自动播放：需要用户在应用窗口里点一下播放键才会出声。$/)
  const miss = (entry) => describe(entry, { result: null, how: 'not-found', taken: false, expect: 0 }).text
  assert.equal(miss({ action: 'play', query: '七里削', suggestions: [LIB[1], LIB[4]] }), '曲库里没有匹配「七里削」的歌。名字最接近的是：《七里香》 — 周杰伦；《稻香》 — 周杰伦。可以改报这些名字再试。')
  assert.equal(miss({ action: 'play', query: 'zzz', suggestions: [] }), '曲库里没有匹配「zzz」的歌。也没有名字相近的歌。')
  assert.match(say({ action: 'play', query: 'a1' }, { ok: false, reason: 'play-failed', track: LIB[0], hint: '文件不在了' }), /^《晴天》 — 周杰伦 放不出来：文件不在了。.*music_diagnostics/)
  assert.match(say({ action: 'play', query: '晴天' }, { ok: false, reason: 'no-sound', track: LIB[0] }), /^歌已经选好（《晴天》 — 周杰伦），但一直没出声（可能还在加载，或这个文件放不了）。播放异常先用 music_diagnostics 看日志，不要凭现象猜。$/, '选好了却没出声：不报成功')
  assert.equal(say({ action: 'pause' }, { ok: true, track: LIB[0] }), '已暂停：《晴天》 — 周杰伦。')
  assert.match(describe({ action: 'pause' }, { result: null, how: 'timeout', taken: true, expect: 1 }).text, /^没能暂停：no-reply。.*music_diagnostics/, '广播类没等到回执：按 no-reply 说')
  assert.equal(say({ action: 'pause' }, { ok: false, reason: 'not-playing' }), '现在没有在放歌，不用暂停。')
  assert.equal(say({ action: 'next' }, { ok: true, track: LIB[1] }), '已切到下一首：《七里香》 — 周杰伦。')
  assert.equal(say({ action: 'previous' }, { ok: true, track: LIB[1] }), '已回到上一首：《七里香》 — 周杰伦。')
  assert.equal(say({ action: 'previous' }, { ok: true, restarted: true, track: LIB[1] }), '已从头播放：《七里香》 — 周杰伦。')
  assert.match(say({ action: 'next' }, { ok: false, reason: 'not-playing' }), /要放歌用 play/)
  assert.match(say({ action: 'play', query: 'x' }, null), /没能播放：reported/, '没有回执对象时按 how 说')
  const d = describe({ action: 'play', query: '晴天', count: 2 }, { result: { ok: true, track: LIB[0] }, how: 'reported', taken: true, expect: 0 })
  assert.deepEqual([d.ok, d.action, d.reason, d.count, d.track.id, d.track.album], [true, 'play', 'ok', 2, 'a1', '叶惠美'])
})

/* ── 工具 ── */

function fakeControl(result) {
  const calls = []
  return {
    calls,
    async submit(entry) { calls.push(entry); return { entry, result: typeof result === 'function' ? result(entry) : result, how: 'reported', taken: true, expect: entry.fanout ? 1 : 0 } },
  }
}
const fakeLibrary = (tracks, { scanned = true, ms = 0 } = {}) => ({
  snapshot: () => ({ tracks, scannedAt: 1 }),
  ensureScanned: async () => { if (!scanned) await sleep(ms) },
})
const fakeDiag = () => { const lines = []; return { lines, log(level, msg, data) { lines.push({ level, msg, data }) } } }

test('music_control：名字和 panel 对齐；描述写明「两秒内生效、面板不用开」和「先用 music_diagnostics」；只认四个动作', async () => {
  const tool = createControlTool({ control: fakeControl({ ok: true }), library: fakeLibrary(LIB) })
  assert.equal(tool.name, 'music_control')
  assert.match(tool.description, /两秒内生效/)
  assert.match(tool.description, /面板不需要是打开的/)
  assert.match(tool.description, /music_diagnostics/)
  assert.deepEqual([...tool.parameters.properties.action.enum], [...ACTIONS])
  assert.deepEqual(Object.keys(tool.parameters.properties).sort(), ['action', 'artist', 'mystery', 'query', 'seekSec'])
  assert.deepEqual(tool.parameters.required, ['action'])
  const bad = await tool.execute({ action: 'remove' })
  assert.equal(bad.ok, false)
  assert.equal(bad.reason, 'bad-action')
  assert.match(bad.text, /只会这四个/)
})

test('music_control play：主机自己找歌，排成「第一首 + 后面跟着匹配到的」；找不到回最接近的，不打扰播放器', async () => {
  const control = fakeControl({ ok: true, track: LIB[0] })
  const diag = fakeDiag()
  const tool = createControlTool({ control, library: fakeLibrary(LIB), diagnostics: diag })
  const out = await tool.execute({ action: 'play', query: '周杰伦 晴天' })
  assert.equal(control.calls.length, 1)
  assert.equal(control.calls[0].fanout, false)
  assert.equal(control.calls[0].trackId, 'a1')
  assert.deepEqual(control.calls[0].queue, ['a1', 'a7'])
  assert.equal(out.ok, true)
  assert.equal(out.count, 2)
  assert.match(out.text, /^已开始播放：《晴天》 — 周杰伦（专辑：叶惠美）。同一批匹配到的另外 1 首/)

  const miss = await tool.execute({ action: 'play', query: '七里削' })
  assert.equal(control.calls.length, 1, '没找到不进队列')
  assert.equal(miss.ok, false)
  assert.equal(miss.reason, 'not-found')
  assert.deepEqual(miss.suggestions.map((t) => t.id), ['a2'])

  const empty = await tool.execute({ action: 'play' })
  assert.equal(control.calls[1].trackId, undefined, '不写 query：交给客户端「接着放 / 随机放」')
  assert.equal(control.calls[1].queue, undefined)

  const many = await tool.execute({ action: 'play', query: '周杰伦', artist: '周杰伦' })
  assert.deepEqual(many.suggestions, [])
  assert.equal(control.calls[2].count, 4)

  assert.ok(diag.lines.length >= 4, '每次执行记一行诊断')
  assert.equal(diag.lines[0].level, 'info')
  assert.match(diag.lines[0].msg, /music_control play「周杰伦 晴天」 → 成功 晴天 — 周杰伦$/)
  assert.deepEqual([diag.lines[0].data.action, diag.lines[0].data.ok, diag.lines[0].data.trackId], ['play', true, 'a1'])
})

test('music_control pause / next / previous 是广播类；曲库没扫过最多等 SCAN_WAIT_MS', async () => {
  const control = fakeControl({ ok: true, track: LIB[0] })
  const tool = createControlTool({ control, library: fakeLibrary(LIB) })
  for (const action of ['pause', 'next', 'previous']) {
    const out = await tool.execute({ action })
    assert.equal(control.calls.at(-1).fanout, true)
    assert.equal(out.ok, true)
  }
  const slow = createControlTool({ control, library: fakeLibrary([], { scanned: false, ms: 200 }), scanWaitMs: 30 })
  const t0 = Date.now()
  const out = await slow.execute({ action: 'play', query: '晴天' })
  assert.ok(Date.now() - t0 < 180, '扫描太慢就不等了')
  assert.equal(out.reason, 'not-found')
  assert.match(out.text, /也没有名字相近的歌/)
  const none = createControlTool({ control, library: undefined })
  assert.equal((await none.execute({ action: 'play', query: '晴天' })).reason, 'not-found', '没有曲库也不抛')
})

/* ── 路由 ── */

function fakeServer() {
  const routes = new Map()
  return {
    routes,
    register({ path, handler }) { routes.set(path, handler); return () => routes.delete(path) },
  }
}
const fakeReq = (method, url, body = '') => {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  req.destroy = () => {}
  queueMicrotask(() => { if (body) req.emit('data', Buffer.from(body)); req.emit('end') })
  return req
}
const fakeRes = () => { const res = new EventEmitter(); res.writeHead = (status) => { res.status = status }; res.end = (body) => { res.body = body }; return res }

test('两条路由：pending 只收 GET、wait 从查询串来；result 只收 POST，坏 JSON 回 400，过期的单子回 404', async () => {
  const server = fakeServer()
  const q = createControlQueue({ maxWaitMs: 5000 })
  const disposers = registerControlRoutes(server, { control: q, logger: null })
  assert.equal(disposers.length, 2)
  const pending = server.routes.get('/dsh-music/api/control/pending')
  const result = server.routes.get('/dsh-music/api/control/result')
  const r405 = fakeRes()
  await pending(fakeReq('POST', '/dsh-music/api/control/pending'), r405)
  assert.equal(r405.status, 405)

  const held = fakeRes()
  const p = pending(fakeReq('GET', '/dsh-music/api/control/pending?wait=200&cid=win-a'), held)
  await sleep(5)
  assert.equal(q.stats().waiting, 1, '没动作就挂着')
  const done = q.submit({ fanout: false, action: 'next' })
  await p
  assert.equal(held.status, 200)
  assert.equal(JSON.parse(held.body).actions[0].action, 'next', '有动作立刻回')

  const res405 = fakeRes()
  await result(fakeReq('GET', '/dsh-music/api/control/result'), res405)
  assert.equal(res405.status, 405)
  const res400 = fakeRes()
  await result(fakeReq('POST', '/dsh-music/api/control/result', '{bad'), res400)
  assert.equal(res400.status, 400)
  const res200 = fakeRes()
  await result(fakeReq('POST', '/dsh-music/api/control/result', JSON.stringify({ id: 'c1', ok: true, track: LIB[1], hint: 'x'.repeat(500) })), res200)
  assert.equal(res200.status, 200)
  assert.deepEqual(JSON.parse(res200.body), { accepted: true })
  assert.equal((await done).result.hint.length, 200, '回执字段夹长度')
  const res404 = fakeRes()
  await result(fakeReq('POST', '/dsh-music/api/control/result', JSON.stringify({ id: 'c1', ok: true })), res404)
  assert.equal(res404.status, 404)

  const idle = fakeRes()
  await pending(fakeReq('GET', '/dsh-music/api/control/pending'), idle)
  assert.deepEqual(JSON.parse(idle.body), { actions: [] }, '不写 wait = 立刻回')
  for (const dispose of disposers) dispose()
  assert.equal(server.routes.size, 0)
  assert.equal(RESULT_WAIT_MS, 6000)
})

/* ── 接线 ── */

test('main.js 接线：建队列、注册两条路由、停用时收尾、tools 服务在才注册 music_control', () => {
  const main = fs.readFileSync(new URL('../bundle/host/main.js', import.meta.url), 'utf8')
  assert.match(main, /import \{ createControlQueue, createControlTool, registerControlRoutes \} from '\.\/control\.js'/)
  assert.match(main, /const control = createControlQueue\(/)
  assert.match(main, /\.\.\.registerControlRoutes\(ctx\.webServer, \{ control, logger \}\)/)
  assert.match(main, /control\.dispose\(\)/)
  assert.match(main, /tools\.register\(createControlTool\(\{ control, library, likes, storage, diagnostics \}\), \{\}\)/)
})

test('music_control 扩展：合并在线可播喜欢池、支持精确 trackId、seekSec 秒数切入与 mystery 盲盒遮面', async () => {
  const control = fakeControl((entry) => ({ ok: true, track: entry.tracks?.[0] || LIB[0] }))
  const fakeLikes = {
    async list() {
      return {
        items: [
          { key: '万能青年旅店::杀死那个石家庄人', title: '杀死那个石家庄人', artist: '万能青年旅店', album: '同名专辑', durationMs: 344000, sources: { netease: { id: '386538' } } },
        ],
      }
    },
  }
  const tool = createControlTool({ control, library: fakeLibrary(LIB), likes: fakeLikes })

  // 1) 点播仅存在于在线喜欢列表的曲目
  const onlineOut = await tool.execute({ action: 'play', query: '石家庄人', seekSec: 65 })
  assert.equal(onlineOut.ok, true)
  assert.equal(control.calls[0].trackId, 'online:netease:386538')
  assert.equal(control.calls[0].seekSec, 65)
  assert.equal(control.calls[0].tracks[0].audioUrl, '/dsh-music/stream?provider=netease&id=386538')
  assert.match(onlineOut.text, /已跳至 1:05 切入/)

  // 2) 精确 trackId 直达 + mystery 盲盒试听不剧透歌名
  const blindOut = await tool.execute({ action: 'play', query: 'online:netease:386538', seekSec: 30, mystery: true })
  assert.equal(blindOut.ok, true)
  assert.equal(control.calls[1].mystery, true)
  assert.match(blindOut.text, /盲盒试听（已跳至 0:30 切入）/)
  assert.doesNotMatch(blindOut.text, /杀死那个石家庄人/)
})
