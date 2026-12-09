import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPlaylists, registerPlaylistRoutes, normalizeParams, aggregateStats, rankCandidates, resolveLanguage, matchGenres } from '../bundle/host/playlists.js'
import { normKey } from '../bundle/host/reco/quota.js'

/* ---- 假件 ---- */
function fakeStorage(initial = {}) {
  const files = new Map(Object.entries(initial))
  return {
    dataDir: '/tmp/dsh-music-test',
    files,
    async readJson(file, fallback) { return files.has(file) ? JSON.parse(files.get(file)) : fallback },
    async writeJson(file, value) { files.set(file, JSON.stringify(value)) },
  }
}
const track = (id, artist, title, extra = {}) => ({ id, artist, title, album: extra.album || '专辑 ' + artist, duration: extra.duration ?? 240, coverUrl: null, ...extra })
const event = (trackId, artist, title, { completion = 1, skipped = false, ts = 1700000000000 } = {}) =>
  ({ type: 'play', trackId, artist, title, timestamp: ts, completion, skipped, durationSeconds: 240 })

function libraryOf(tracks) { return { ensureScanned: async () => {}, snapshot: () => ({ tracks, scannedAt: Date.now() }) } }
function historyOf(events) { return { read: async () => ({ events, total: events.length }) } }

const NOW = Date.UTC(2026, 11, 8, 2, 0, 0)

test('resolveLanguage / matchGenres / normalizeParams（纯函数）', () => {
  assert.equal(resolveLanguage(''), null)
  assert.deepEqual(resolveLanguage('华语'), { label: '华语', langs: ['华语'] })
  assert.deepEqual(resolveLanguage('japanese'), { label: '日语', langs: ['日语'] })
  assert.equal(resolveLanguage('火星语'), null)
  assert.deepEqual(matchGenres({ artist: 'X', title: 't' }, ['jazz'], ['jazz', 'rock']), ['jazz'])
  assert.deepEqual(matchGenres({ artist: 'X', title: 't', album: '爵士精选' }, ['jazz'], [], [{ term: '爵士', tags: ['jazz'] }]), ['jazz']) // 中文词兜底
  assert.deepEqual(matchGenres({ artist: 'X', title: 't', album: '爵士精选' }, ['jazz'], []), []) // 不给词典就不认中文词
  assert.deepEqual(matchGenres({ artist: 'X', title: 't' }, ['jazz'], []), [])
  assert.deepEqual(matchGenres({ artist: 'X', title: 't' }, ['hip-hop'], ['hip hop']), ['hip-hop']) // 连字符归一
  const p = normalizeParams({ query: '来点爵士 深夜', durationMin: 999, maxPerArtist: 0, exploreRatio: 2, language: '华语' })
  assert.equal(p.durationMin, 240)
  assert.equal(p.maxPerArtist, 1)
  assert.equal(p.exploreRatio, 0.6)
  assert.deepEqual(p.wantedGenres, ['jazz'])
  assert.deepEqual(p.genreTerms, [{ term: '爵士', tags: ['jazz'], kind: 'genre' }])
  assert.equal(p.tagLabels.jazz, '爵士')
  assert.equal(p.tagLabels.night, '深夜')
  assert.equal(normalizeParams({ query: 'jazz' }).tagLabels.jazz, '爵士') // 英文查询也有中文标签
  assert.deepEqual(normalizeParams({ query: 'jazz' }).genreTerms.map((g) => g.term), ['爵士'])
  assert.deepEqual(p.scene, ['night'])
  assert.equal(p.language.label, '华语')
  assert.equal(p.hasConstraints, true)
  assert.equal(p.label, '来点爵士 深夜')
  const empty = normalizeParams({})
  assert.equal(empty.hasConstraints, false)
  assert.equal(empty.label, '随心听')
  assert.equal(normalizeParams({ language: '日语' }).label, '日语随心听')
  assert.deepEqual(normalizeParams({ query: '日语 爵士' }).wantedGenres, ['jazz', 'japanese']) // 语言词也进可匹配标签
})

test('aggregateStats：完播率 / 跳过率 / 最近播放 / 歌手播放数；dislike 事件不计', () => {
  const stats = aggregateStats([
    event('t1', 'A', 'a1'), event('t1', 'A', 'a1', { completion: 0.5 }), event('t1', 'A', 'a1', { skipped: true }),
    event('t2', 'B', 'b1', { ts: NOW - 90 * 86400000 }),
    { type: 'dislike', artist: 'C', title: 'c1' },
  ], { now: NOW })
  assert.deepEqual(stats.byId.get('t1'), { plays: 3, avgCompletion: 2.5 / 3, skippedRate: 1 / 3, lastPlayedAt: 1700000000000, lastPlayedDays: Math.round((NOW - 1700000000000) / 86400000) })
  assert.equal(stats.byId.get('t2').lastPlayedDays, 90)
  assert.equal(stats.artistPlays.get('a'), 3)
  assert.equal(stats.byId.has('t3'), false)
  assert.equal(stats.byKey.size, 2) // key = normKey(歌手, 标题)，与喜欢/不喜欢的 key 同一套；dislike 不计
})

test('rankCandidates：有约束时命中 = core、未命中 = explore（只留喜欢/常听的）；排除不喜欢与指定歌手', () => {
  const tracks = [
    track('t1', 'A', 'a1'), track('t2', 'B', 'b2'), track('t3', 'C', 'c3'), track('t4', 'D', 'd4'), track('t5', 'E', 'e5'),
  ]
  const stats = aggregateStats([event('t1', 'A', 'a1'), event('t2', 'B', 'b2'), event('t5', 'E', 'e5')], { now: NOW })
  const params = normalizeParams({ query: 'jazz', durationMin: 60 })
  const r = rankCandidates(tracks, {
    stats, params, likedKeys: new Set([normKey('A', 'a1')]), dislikeKeys: new Set(['d::d4']), dislikeArtists: new Set(['E']),
    artistTags: new Map([['a', ['jazz']], ['b', ['rock']]]), now: NOW,
  })
  const ids = (aff) => r.candidates.filter((c) => c.affinity === aff).map((c) => c.id)
  assert.deepEqual(ids('core'), ['t1'])
  assert.ok(ids('explore').includes('t2'), 'B 常听但不是 jazz → explore')
  assert.ok(!ids('explore').includes('t3'), 'C 不喜欢也不常听 → 不进探索池')
  assert.ok(!r.candidates.some((c) => c.id === 't4' || c.id === 't5'), '不喜欢的曲目与歌手被排除')
  const t1 = r.candidates.find((c) => c.id === 't1')
  assert.ok(t1.reason.includes('匹配「爵士」') && t1.reason.includes('♥ 你喜欢'), t1.reason)
  const t2 = r.candidates.find((c) => c.id === 't2')
  assert.ok(t2.reason.includes('探索 · rock'), t2.reason)
  assert.equal(r.estCount, 15) // 60 分钟 / 4 分钟
  // 查询里写「日语」也能当语言约束（不靠 body.language）
  const r2 = rankCandidates(tracks, { stats, params: normalizeParams({ query: '日语' }), artistTags: new Map(), now: NOW })
  assert.deepEqual(r2.candidates.filter((c) => c.affinity === 'core'), []) // 没有日语歌 → 没有命中位
  assert.equal(normalizeParams({ query: '日语' }).language.label, '日语')
})

test('rankCandidates：无约束时全部 core、没听过且歌手也没听过的 = explore', () => {
  const tracks = [track('t1', 'A', 'a1'), track('t2', 'B', 'b2'), track('t3', 'C', 'c3')]
  const stats = aggregateStats([event('t1', 'A', 'a1'), event('x', 'B', 'other')], { now: NOW })
  const r = rankCandidates(tracks, { stats, params: normalizeParams({}), now: NOW })
  assert.deepEqual(r.candidates.filter((c) => c.affinity === 'core').map((c) => c.id), ['t1', 't2'])
  assert.deepEqual(r.candidates.filter((c) => c.affinity === 'explore').map((c) => c.id), ['t3'])
})

test('generate：曲库内智能歌单——只用本地曲目、按时长截断、同歌手不连排、持久化、描述与理由', async () => {
  const tracks = []
  for (let i = 0; i < 8; i++) tracks.push(track('a' + i, '周杰伦', '晴天' + i))
  for (let i = 0; i < 6; i++) tracks.push(track('b' + i, 'Norah Jones', 'Don\'t Know Why ' + i, { duration: 300 }))
  for (let i = 0; i < 6; i++) tracks.push(track('c' + i, '陈奕迅' + i, '浮夸' + i))
  const events = []
  for (let i = 0; i < 20; i++) events.push(event('a' + (i % 8), '周杰伦', '晴天' + (i % 8)))
  for (let i = 0; i < 5; i++) events.push(event('b' + i, 'Norah Jones', 'Don\'t Know Why ' + i, { completion: 0.9 }))
  const storage = fakeStorage({ '/tmp/dsh-music-test/likes.json': JSON.stringify({ v: 2, items: { 'norah jones::dont know why 0': { artist: 'Norah Jones', title: 'Don\'t Know Why 0' } }, dislikes: { '陈奕迅1::浮夸1': { artist: '陈奕迅1', title: '浮夸1' } }, removed: {} }) })
  const playlists = createPlaylists({ storage, library: libraryOf(tracks), history: historyOf(events), logger: { warn() {} }, now: () => NOW })
  const p = await playlists.generate({ query: 'jazz 华语', durationMin: 30, maxPerArtist: 2, exploreRatio: 0.25 })
  assert.ok(p.id.startsWith('pl_'))
  assert.equal(p.source, 'generate')
  assert.equal(p.title, 'jazz 华语 · 30 分钟')
  assert.ok(p.durationMs >= 30 * 60000 && p.durationMs <= 30 * 60000 + 300000, `总时长 ≥ 目标且最多超一首：${p.durationMs / 60000}`)
  const artists = p.items.map((it) => it.artist)
  for (let i = 1; i < artists.length; i++) assert.notEqual(artists[i], artists[i - 1], '同歌手不连排: ' + artists.join(','))
  assert.ok(artists.filter((a) => a === '周杰伦').length <= 2)
  assert.ok(!p.items.some((it) => it.artist === '陈奕迅1'), '不喜欢的歌手不进歌单')
  assert.ok(p.items.every((it) => tracks.some((t) => t.id === it.trackId)), '每一首都来自本地曲库')
  assert.equal(p.items[0].position, 0)
  assert.ok(p.desc.includes('首 · 约') && p.desc.includes('偏好「爵士 / 华语」'), p.desc)
  assert.ok(p.items.some((it) => it.reason.includes('匹配「华语」')), '语言匹配写进理由')
  assert.ok(p.items.some((it) => it.reason.includes('♥ 你喜欢')), '喜欢写进理由')
  // 持久化：playlists.json 落在数据目录，重开服务能读回
  const saved = JSON.parse(storage.files.get('/tmp/dsh-music-test/playlists.json'))
  assert.equal(saved.playlists.length, 1)
  const again = createPlaylists({ storage, library: libraryOf(tracks), history: historyOf(events), logger: { warn() {} } })
  const list = await again.list()
  assert.equal(list.length, 1)
  assert.equal(list[0].id, p.id)
  assert.equal(list[0].count, p.items.length)
  assert.equal(list[0].playable, p.items.length)
  assert.equal(list[0].items, undefined, '列表摘要不带 items')
  /* 三十三期②：摘要带 trackIds（界面判「在播」）与 coverUrl（第一首有封面的歌，没有则 null） */
  assert.deepEqual(list[0].trackIds, p.items.map((it) => it.trackId).filter(Boolean))
  assert.ok('coverUrl' in list[0])
  assert.equal(list[0].coverUrl, (p.items.find((it) => it.coverUrl) || {}).coverUrl || null)
  assert.equal((await again.get(p.id)).items.length, p.items.length)
})

test('generate：无约束 → 随心听（常听 + 久未听 + 没听过的）；exploreRatio=0 不插探索位', async () => {
  const tracks = [track('t1', 'A', 'a1'), track('t2', 'B', 'b2'), track('t3', 'C', 'c3')]
  const events = [event('t1', 'A', 'a1', { ts: NOW - 120 * 86400000 }), event('x', 'B', 'other')]
  const storage = fakeStorage()
  const mk = () => createPlaylists({ storage, library: libraryOf(tracks), history: historyOf(events), logger: { warn() {} }, now: () => NOW })
  const p = await mk().generate({ durationMin: 10, exploreRatio: 0 })
  assert.equal(p.title, '随心听 · 10 分钟')
  assert.deepEqual(p.items.map((it) => it.trackId), ['t1', 't2']) // t3 没听过且歌手也没听过 → 探索位；比例 0 → 不进
  assert.ok(p.items.every((it) => it.affinity === 'core'))
  assert.ok(p.items[0].reason.includes('个月没听'), p.items[0].reason)
  assert.ok(p.items[1].reason.includes('还没听过'))
  const p2 = await mk().generate({ durationMin: 10 })
  assert.deepEqual(p2.items.map((it) => it.affinity), ['core', 'core', 'explore'])
  assert.ok(p2.desc.includes('久未听 1 首') && p2.desc.includes('探索 1 首'))
})

test('CRUD：手动建单 / 改名 / 删除 / 上限淘汰 / 冻结不可删 / 参数校验', async () => {
  const storage = fakeStorage()
  const playlists = createPlaylists({ storage, library: libraryOf([]), history: historyOf([]), logger: { warn() {} }, now: () => NOW })
  await assert.rejects(() => playlists.create({ title: '', items: [{ artist: 'A', title: 'a' }] }), /标题不能为空/)
  // 手动歌单可以是空的（先建再往里加歌）；生成 / 原声歌单必须带曲目
  const empty = await playlists.create({ title: 'x', items: [] })
  assert.equal(empty.source, 'manual'); assert.equal(empty.items.length, 0); assert.equal(empty.durationMs, 0)
  await assert.rejects(() => playlists.create({ title: 'x', items: [], source: 'generate' }), /至少要有一首/)
  await assert.rejects(() => playlists.create({ title: 'x', items: 'nope' }), /必须是数组/)
  await playlists.remove(empty.id)
  const p = await playlists.create({ title: '我的歌单', items: [{ trackId: 't1', artist: 'A', title: 'a', durationMs: 1000 }, { artist: 'B', title: 'b' }], source: 'manual' })
  assert.equal(p.items[1].trackId, null)
  assert.equal(p.durationMs, 1000)
  assert.equal(p.items[1].affinity, 'core')
  await playlists.rename(p.id, '改名了')
  assert.equal((await playlists.get(p.id)).title, '改名了')
  await assert.rejects(() => playlists.remove('nope'), /不存在/)
  assert.equal((await playlists.remove(p.id)).id, p.id)
  assert.equal((await playlists.list()).length, 0)
  // 冻结歌单不能删；超过 60 个时淘汰最旧的生成歌单，手动的留着
  const frozen = await playlists.create({ title: '封卷', items: [{ artist: 'A', title: 'a' }], source: 'story', frozen: true })
  await assert.rejects(() => playlists.remove(frozen.id), /已封卷/)
  for (let i = 0; i < 61; i++) await playlists.create({ title: 'g' + i, items: [{ artist: 'A', title: 'a' + i }], source: 'generate' })
  const ids = (await playlists.list()).map((x) => x.id)
  assert.ok(ids.length <= 60)
  assert.ok(ids.includes(frozen.id))
})

test('addTracks / removeTrack：空手动歌单加曲库曲目（去重、跳过曲库外）、封卷不可改、移除重排', async () => {
  const tracks = [track('t1', 'A', 'a1', { album: '甲', duration: 120 }), track('t2', 'B', 'b2'), track('t3', 'C', 'c3')]
  const storage = fakeStorage()
  const playlists = createPlaylists({ storage, library: libraryOf(tracks), history: historyOf([]), logger: { warn() {} }, now: () => NOW })
  const p = await playlists.create({ title: '开车', items: [], source: 'manual' })
  // 加三首（其中一首重复传两次、一首曲库里没有）→ 只加两首；元数据从曲库取，时长按秒 ×1000
  const after = await playlists.addTracks(p.id, ['t2', 't2', 'ghost', 't1'])
  assert.equal(after.items.length, 2)
  assert.deepEqual(after.items.map((it) => it.trackId), ['t2', 't1'])
  assert.equal(after.items[1].album, '甲'); assert.equal(after.items[1].durationMs, 120000)
  assert.equal(after.items[0].position, 0); assert.equal(after.items[1].position, 1)
  assert.equal(after.durationMs, 120000 + 240000)
  assert.equal(after.affinity, undefined) // 歌单本身不带 affinity；条目都是 core
  assert.equal(after.items[0].affinity, 'core'); assert.equal(after.items[0].reason, '')
  // 已在歌单里的再加 → 400；单曲也可以传字符串
  await assert.rejects(() => playlists.addTracks(p.id, ['t1', 't2']), /没有可添加的歌/)
  await assert.rejects(() => playlists.addTracks('nope', ['t1']), /不存在/)
  // 移除一首：position 重排、总时长重算；不在歌单里 → 404
  const removed = await playlists.removeTrack(p.id, 't2')
  assert.deepEqual(removed.items.map((it) => it.trackId), ['t1'])
  assert.equal(removed.items[0].position, 0); assert.equal(removed.durationMs, 120000)
  await assert.rejects(() => playlists.removeTrack(p.id, 't2'), /不在这张歌单里/)
  await assert.rejects(() => playlists.removeTrack('nope', 't1'), /不存在/)
  // 落盘了
  assert.equal(JSON.parse(storage.files.get('/tmp/dsh-music-test/playlists.json')).playlists[0].items.length, 1)
  // 封卷歌单不能加也不能减
  const frozen = await playlists.create({ title: '封卷', items: [{ trackId: 't3', artist: 'C', title: 'c3' }], source: 'story', frozen: true })
  await assert.rejects(() => playlists.addTracks(frozen.id, ['t1']), /已封卷/)
  await assert.rejects(() => playlists.removeTrack(frozen.id, 't3'), /已封卷/)
  // 单曲传字符串也行
  const one = await playlists.addTracks(p.id, 't3')
  assert.deepEqual(one.items.map((it) => it.trackId), ['t1', 't3'])
})

test('generate：曲库为空 → 400；所有曲目都被排除 → 400', async () => {
  const storage = fakeStorage()
  const empty = createPlaylists({ storage, library: libraryOf([]), history: historyOf([]), logger: { warn() {} } })
  await assert.rejects(() => empty.generate({}), (e) => e.status === 400 && /曲库还是空的/.test(e.message))
  const disliked = createPlaylists({
    storage: fakeStorage({ '/tmp/dsh-music-test/likes.json': JSON.stringify({ v: 2, items: {}, dislikes: { 'a::a1': { artist: 'A', title: 'a1' } }, removed: {} }) }),
    library: libraryOf([track('t1', 'A', 'a1')]), history: historyOf([]), logger: { warn() {} },
  })
  await assert.rejects(() => disliked.generate({}), (e) => e.status === 400 && /没有符合条件/.test(e.message))
})

test('discover.findArtist 可选：有则用标签匹配，失败/超时不影响生成', async () => {
  const tracks = [track('t1', 'Miles Davis', 'So What'), track('t2', 'Nirvana', 'Smells Like Teen Spirit'), track('t3', 'John Coltrane', 'A Love Supreme', { album: '爵士精选' })]
  const slow = { async findArtist(name) { await new Promise((r) => setTimeout(r, 50)); return name === 'miles davis' ? { tags: ['jazz'] } : { tags: ['rock'] } } }
  const p = await createPlaylists({ storage: fakeStorage(), library: libraryOf(tracks), history: historyOf([]), discover: slow, logger: { warn() {} } })
    .generate({ query: 'jazz', durationMin: 10, exploreRatio: 0 })
  assert.deepEqual(p.items.map((it) => it.trackId), ['t1', 't3']) // t1 靠 MB 标签，t3 靠专辑名中文词兜底
  const broken = { async findArtist() { throw new Error('offline') } }
  const p2 = await createPlaylists({ storage: fakeStorage(), library: libraryOf(tracks), history: historyOf([]), discover: broken, logger: { warn() {} } })
    .generate({ query: 'jazz', durationMin: 10, exploreRatio: 0 })
  assert.deepEqual(p2.items.map((it) => it.trackId), ['t3'])
  // 整体限时：findArtist 永不返回也在超时后出结果
  const never = { findArtist() { return new Promise(() => {}) } }
  const p3 = await createPlaylists({ storage: fakeStorage(), library: libraryOf(tracks), history: historyOf([]), discover: never, logger: { warn() {} }, tagTimeoutMs: 50 })
    .generate({ query: 'jazz', durationMin: 10, exploreRatio: 0 })
  assert.deepEqual(p3.items.map((it) => it.trackId), ['t3'])
})

test('路由：列表 / 生成 / 手动建单 / 详情 / 改名 / 删除 / 400·404·405', async () => {
  const tracks = [track('t1', 'A', 'a1'), track('t2', 'B', 'b2')]
  const playlists = createPlaylists({ storage: fakeStorage(), library: libraryOf(tracks), history: historyOf([]), logger: { warn() {} } })
  const registered = []
  const webServer = { register(route) { registered.push(route); return () => {} } }
  const disposers = registerPlaylistRoutes(webServer, { playlists, logger: { warn() {} } })
  assert.equal(disposers.length, 1)
  assert.equal(registered[0].kind, 'prefix')
  assert.equal(registered[0].path, '/dsh-music/api/playlists')
  const call = async (method, url, body) => {
    const chunks = body == null ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]
    const req = { method, url, on(ev, fn) { if (ev === 'data') chunks.forEach((c) => fn(c)); if (ev === 'end') queueMicrotask(fn); if (ev === 'error') fn; return this }, destroy() {} }
    const out = { status: 0, json: null }
    await registered[0].handler(req, { writeHead(status) { out.status = status }, end(b) { out.json = JSON.parse(b) } })
    return out
  }
  let r = await call('GET', '/dsh-music/api/playlists')
  assert.equal(r.status, 200); assert.deepEqual(r.json, { playlists: [] })
  r = await call('POST', '/dsh-music/api/playlists/generate', { durationMin: 10 })
  assert.equal(r.status, 200); assert.equal(r.json.source, 'generate'); assert.ok(r.json.id)
  const id = r.json.id
  r = await call('POST', '/dsh-music/api/playlists', { title: '手动', items: [{ artist: 'A', title: 'a1', trackId: 't1' }] })
  assert.equal(r.status, 200); assert.equal(r.json.source, 'manual')
  // 成员：加曲库曲目（去重）/ 移除一首 / 不在歌单里 404 / 歌单不存在 404 / 方法不对 405
  const mid = r.json.id
  r = await call('POST', '/dsh-music/api/playlists/' + mid + '/items', { trackIds: ['t2', 't1', 'ghost'] })
  assert.equal(r.status, 200); assert.deepEqual(r.json.items.map((it) => it.trackId), ['t1', 't2'])
  r = await call('DELETE', '/dsh-music/api/playlists/' + mid + '/items/t1')
  assert.equal(r.status, 200); assert.deepEqual(r.json.items.map((it) => it.trackId), ['t2'])
  r = await call('DELETE', '/dsh-music/api/playlists/' + mid + '/items/t1')
  assert.equal(r.status, 404)
  r = await call('POST', '/dsh-music/api/playlists/nope/items', { trackIds: ['t1'] })
  assert.equal(r.status, 404); assert.equal(r.json.error, '歌单不存在')
  r = await call('PUT', '/dsh-music/api/playlists/' + mid + '/items')
  assert.equal(r.status, 405)
  r = await call('POST', '/dsh-music/api/playlists', 'not json')
  assert.equal(r.status, 400); assert.equal(r.json.error, '请求体不是合法 JSON')
  r = await call('POST', '/dsh-music/api/playlists', [1, 2])
  assert.equal(r.status, 400)
  r = await call('GET', '/dsh-music/api/playlists')
  assert.equal(r.json.playlists.length, 2)
  assert.equal(r.json.playlists[0].count, 1)
  r = await call('GET', '/dsh-music/api/playlists/' + id)
  assert.equal(r.status, 200); assert.equal(r.json.id, id)
  r = await call('GET', '/dsh-music/api/playlists/nope')
  assert.equal(r.status, 404)
  r = await call('PATCH', '/dsh-music/api/playlists/' + id, { title: '今晚' })
  assert.equal(r.status, 200); assert.equal(r.json.title, '今晚')
  r = await call('DELETE', '/dsh-music/api/playlists/' + id)
  assert.deepEqual(r.json, { ok: true })
  r = await call('DELETE', '/dsh-music/api/playlists/' + id)
  assert.equal(r.status, 404)
  r = await call('PUT', '/dsh-music/api/playlists')
  assert.equal(r.status, 405)
  r = await call('GET', '/dsh-music/api/playlistsfoo')
  assert.equal(r.status, 404)
  // 空的手动歌单也能建（先建再往里加歌）
  r = await call('POST', '/dsh-music/api/playlists', { title: '空单', items: [] })
  assert.equal(r.status, 200); assert.equal(r.json.source, 'manual'); assert.equal(r.json.items.length, 0)
})
