/* 0.8.12 平台核实层：MusicBrainz 没收录、但来自网易云 / QQ 导入的喜欢曲目，到自己平台的歌曲页核实留档（用户同意，2026-12-01）。
 * 不联网：假的 netease / qq songDetails；验证 hit 形状、checkVerification 通过、ingest 接入（含 MB 负缓存不受影响、歌名不符时回退到 MB 链）。
 * 运行：node --test tests/platform-verify.test.mjs */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPlatformVerifier, titleMatches, platformIds, pickHitMeta, parseEmbeddedArtist, splitArtists } from '../bundle/host/platform-verify.js'
import { createMediaCore } from '../bundle/host/media-core.js'
import { createIngest } from '../bundle/host/ingest.js'
import { SCAN_VERSION } from '../bundle/host/match.js'

const ITEM = { artist: '赵英俊', title: '都选C', album: '以电影的名义歌唱', durationMs: 177806, sources: { netease: { id: '1430560280' }, qq: { id: '004b1qRy1RcEYc' } } }

function fakePlatforms({ neteaseTitle = '都选C', qqTitle = '都选C', neteaseArtist = '赵英俊', qqArtist = '赵英俊', failNetease = false, failQishui = false } = {}) {
  const calls = []
  const netease = {
    async songDetails(cookie, ids) {
      calls.push('netease:' + ids.join(','))
      assert.equal(cookie, undefined, '平台核实不得带登录 cookie')
      if (failNetease) throw new Error('接口超时')
      const m = new Map()
      m.set(String(ids[0]), { id: ids[0], name: neteaseTitle, ar: neteaseArtist ? [{ name: neteaseArtist }] : [], al: { name: '平台专辑' }, dt: 177806 })
      return m
    },
  }
  const qq = {
    async songDetails(mids) {
      calls.push('qq:' + mids.join(','))
      const m = new Map()
      m.set(String(mids[0]), { mid: mids[0], name: qqTitle, singer: qqArtist ? [{ name: qqArtist }] : [], album: { name: 'QQ 专辑' }, interval: 177 })
      return m
    },
  }
  /* 0.8.25 汽水：公开 seo_track 详情（不带 cookie），字段 name / artists[].name / album.name / durationMs */
  const qishui = {
    async songDetails(ids) {
      calls.push('qishui:' + ids.join(','))
      assert.equal(arguments.length, 1, '汽水平台核实不带登录 cookie')
      if (failQishui) throw new Error('接口超时')
      const m = new Map()
      /* 与 providers/qishui.js songDetails 同形：artists 是名字数组、album 是字串 */
      m.set(String(ids[0]), { name: '都选C', artists: ['赵英俊'], album: '汽水专辑', durationMs: 177806 })
      return m
    },
  }
  return { netease, qq, qishui, calls }
}

async function tmpStorage(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dshm-pv-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return { dataDir: dir }
}

test('网易云 id 在前 → 用网易云核实：hit 带官网歌曲页 + level platform + 平台证据；留档后 checkVerification 通过', async (t) => {
  const p = fakePlatforms()
  const v = createPlatformVerifier({ ...p, logger: null })
  const r = await v.verify(ITEM)
  assert.ok(r.hit)
  assert.equal(r.hit.kind, 'song')
  assert.equal(r.hit.artist, '赵英俊')
  assert.equal(r.hit.title, '都选C')
  assert.equal(r.hit.album, '以电影的名义歌唱', '条目自己的专辑优先')
  assert.equal(r.hit.source, 'netease')
  assert.equal(r.hit.verification.source, 'netease')
  assert.equal(r.hit.verification.url, 'https://music.163.com/song?id=1430560280')
  assert.equal(r.hit.verification.level, 'platform')
  assert.equal(r.hit.verification.evidence.platformTitle, '都选C')
  assert.equal(r.hit.verification.evidence.platformDurationMs, 177806)
  assert.deepEqual(p.calls, ['netease:1430560280'], '第一个平台对上了就不再查第二个')
  const storage = await tmpStorage(t)
  const core = createMediaCore({ storage, config: {}, logger: null })
  assert.match(await core.checkVerification(r.hit), /留档中不存在/, '没留档照样拒绝')
  await core.archiveVerification(r.hit)
  assert.equal(await core.checkVerification(r.hit), null, '留档后放行')
})

test('只有 QQ 来源 → QQ 歌曲页核实（y.qq.com 在白名单）；网易云接口失败时顺位退到 QQ', async (t) => {
  const p = fakePlatforms({ failNetease: true })
  const v = createPlatformVerifier({ ...p, logger: null })
  const r = await v.verify(ITEM)
  assert.ok(r.hit)
  assert.equal(r.hit.verification.source, 'qq')
  assert.equal(r.hit.verification.url, 'https://y.qq.com/n/ryqq/songDetail/004b1qRy1RcEYc')
  assert.equal(r.hit.verification.evidence.platformAlbum, 'QQ 专辑')
  const storage = await tmpStorage(t)
  const core = createMediaCore({ storage, config: {}, logger: null })
  await core.archiveVerification(r.hit)
  assert.equal(await core.checkVerification(r.hit), null)
})

test('只有汽水来源 → 汽水歌曲页核实（www.qishui.com 在白名单，与 QQ 同一口径）；汽水接口失败 → null 交回 MB 链；QQ 排在汽水前面', async (t) => {
  const p = fakePlatforms({ failNetease: true })
  const v = createPlatformVerifier({ ...p, logger: null })
  const r = await v.verify({ ...ITEM, sources: { qishui: { id: '7079108541549643812' } } })
  assert.ok(r.hit)
  assert.equal(r.hit.verification.source, 'qishui')
  assert.equal(r.hit.verification.url, 'https://www.qishui.com/track/7079108541549643812')
  assert.equal(r.hit.verification.level, 'platform')
  assert.equal(r.hit.verification.evidence.platformAlbum, '汽水专辑')
  assert.equal(r.hit.verification.evidence.platformDurationMs, 177806)
  assert.deepEqual(p.calls, ['qishui:7079108541549643812'])
  const storage = await tmpStorage(t)
  const core = createMediaCore({ storage, config: {}, logger: null })
  await core.archiveVerification(r.hit)
  assert.equal(await core.checkVerification(r.hit), null, '留档后放行')
  assert.equal(core.checkVerification({ ...r.hit, verification: { ...r.hit.verification, url: 'https://qishui.evil.example/track/1' } }) instanceof Promise, true)
  // 汽水接口失败、又没有别的平台 id → null，原因带平台名（交给 MusicBrainz 链）
  const p2 = fakePlatforms({ failQishui: true })
  const v2 = createPlatformVerifier({ ...p2, logger: null })
  const r2 = await v2.verify({ ...ITEM, sources: { qishui: { id: 'x1' } } })
  assert.equal(r2.hit, null)
  assert.match(r2.reason, /^qishui:接口失败/)
  assert.deepEqual(p2.calls, ['qishui:x1'])
  // 同时有 QQ 和汽水 id：按 netease → qq → qishui 顺序，QQ 对上了就不再查汽水
  const p3 = fakePlatforms()
  const v3 = createPlatformVerifier({ ...p3, logger: null })
  const r3 = await v3.verify({ ...ITEM, sources: { qishui: { id: 'x1' }, qq: { id: '004b1qRy1RcEYc' } } })
  assert.equal(r3.hit.verification.source, 'qq')
  assert.deepEqual(p3.calls, ['qq:004b1qRy1RcEYc'])
  // platformIds 顺序跟 PLATFORM_SONG_URL：netease → qq → qishui
  assert.deepEqual(platformIds({ sources: { qishui: { id: 'q' }, qq: { id: 'q2' }, netease: { id: 'n' } } }), [{ platform: 'netease', id: 'n' }, { platform: 'qq', id: 'q2' }, { platform: 'qishui', id: 'q' }])
})

test('歌名对不上 → 不生成 hit（两个平台都不对就 null，带原因）；没有导入 id 的条目直接 no-platform-id', async () => {
  const p = fakePlatforms({ neteaseTitle: '别的歌', qqTitle: '另一首' })
  const v = createPlatformVerifier({ ...p, logger: null })
  const r = await v.verify(ITEM)
  assert.equal(r.hit, null)
  assert.match(r.reason, /歌名不符/)
  assert.deepEqual(p.calls, ['netease:1430560280', 'qq:004b1qRy1RcEYc'], '第一个平台不对要再试第二个')
  const r2 = await v.verify({ artist: 'a', title: 'b' })
  assert.equal(r2.hit, null)
  assert.equal(r2.reason, 'no-platform-id')
  assert.equal(v.canVerify({ artist: 'a', title: 'b' }), false)
  assert.deepEqual(platformIds(ITEM), [{ platform: 'netease', id: '1430560280' }, { platform: 'qq', id: '004b1qRy1RcEYc' }])
})

test('titleMatches：简繁 / 大小写 / 标点无关；一方包含另一方也算；纯函数 pickHitMeta 用平台规范字段替换坏字段', () => {
  assert.equal(titleMatches('Because of Love（因为爱情）', '因为爱情'), true)
  assert.equal(titleMatches('Because Of Love', 'because of love'), true)
  assert.equal(titleMatches('都选C', '都选C (Live)'), true)
  assert.equal(titleMatches('都选C', '都选A'), false)
  assert.equal(titleMatches('', 'x'), false)
  assert.equal(titleMatches('a', 'ab'), false, '单字包含不算')
  assert.deepEqual(pickHitMeta({ artist: '未知歌手', title: '027.陈奕迅、王菲-因为爱情' }, { title: '因为爱情', artist: '陈奕迅 / 王菲' }), { artist: '陈奕迅 / 王菲', title: '因为爱情' })
  assert.deepEqual(pickHitMeta({ artist: '陈奕迅', title: '因为爱情' }, { title: '因为爱情', artist: '别人' }), { artist: '陈奕迅', title: '因为爱情' }, '条目歌手正常时不用平台歌手')
  assert.deepEqual(pickHitMeta({ artist: '赵英俊', title: '都选C' }, { title: '都选C (电影版)', artist: '' }), { artist: '赵英俊', title: '都选C' }, '平台标题更长（不是子集）时保留条目标题')
})

function fakeIngestWorld(items, { prevNoneRecent = false } = {}) {
  const archived = []
  const enqueued = []
  const sources = []
  const matched = []
  const data = {}
  for (const it of items) {
    data[it.key] = { key: it.key, artist: it.artist, title: it.title, album: it.album, durationMs: it.durationMs, sources: it.sources,
      ...(prevNoneRecent ? { source: { status: 'none', checkedAt: Date.now(), v: SCAN_VERSION, candidates: [] } } : {}) }
  }
  const likes = {
    get: async (key) => data[key] || null,
    inLibrary: async () => false,
    setSource: async (key, src) => { sources.push([key, src]); return true },
  }
  const matcher = { match: async (item) => { matched.push(item.key); return { hit: null, candidates: [] } } }
  const download = {
    archiveVerification: async (hit) => { archived.push(hit) },
    enqueue: (list) => { enqueued.push(...list); return { snapshot: { runId: 'r1' }, dropped: [] } },
    isRunning: () => false,
    busyKeys: () => new Set(),
  }
  return { data, likes, matcher, download, archived, enqueued, sources, matched }
}

async function settle(ingest) {
  for (let i = 0; i < 200; i++) {
    const s = ingest.status()
    if (!s.running && s.finishedAt) return s
    await new Promise((r) => setTimeout(r, 5))
  }
  throw new Error('ingest 未结束')
}

test('ingest 接入：MB 没找到的导入曲 → 平台核实 → 留档 + 写回 likes.source(found/platform) + 交给下载管线（带 key）', async () => {
  const w = fakeIngestWorld([{ key: '赵英俊::都选c', ...ITEM }, { key: 'x::y', artist: 'x', title: 'y' }])
  const p = fakePlatforms()
  const ingest = createIngest({ likes: w.likes, matcher: w.matcher, download: w.download, logger: null, platform: createPlatformVerifier({ ...p, logger: null }), gapMs: 0 })
  await ingest.accept({ keys: ['赵英俊::都选c', 'x::y'] })
  const s = await settle(ingest)
  assert.equal(s.found, 1)
  assert.equal(s.none, 1)
  assert.equal(s.queued, 1)
  assert.equal(w.archived.length, 1)
  assert.equal(w.archived[0].verification.level, 'platform')
  assert.equal(w.enqueued.length, 1)
  assert.equal(w.enqueued[0].key, '赵英俊::都选c')
  assert.equal(w.enqueued[0].verification.url, 'https://music.163.com/song?id=1430560280')
  assert.equal(w.sources.length, 1)
  assert.equal(w.sources[0][1].status, 'found')
  assert.equal(w.sources[0][1].level, 'platform')
  assert.equal(w.sources[0][1].v, SCAN_VERSION)
  assert.deepEqual(w.matched, ['x::y'], '平台核实成功的不再走 MB 链；没有导入 id 的照旧走 MB')
  const row = s.items.find((i) => i.key === '赵英俊::都选c')
  assert.equal(row.status, 'queued')
  assert.equal(row.note, 'platform')
})

test('ingest 接入：MB 负缓存（7 天内查过 none）不挡平台核实；平台歌名不符时回退到 MB 链并如实记 none', async () => {
  const w = fakeIngestWorld([{ key: '赵英俊::都选c', ...ITEM }], { prevNoneRecent: true })
  const p = fakePlatforms({ neteaseTitle: '不对', qqTitle: '也不对' })
  const ingest = createIngest({ likes: w.likes, matcher: w.matcher, download: w.download, logger: null, platform: createPlatformVerifier({ ...p, logger: null }), gapMs: 0 })
  await ingest.accept({ keys: ['赵英俊::都选c'] })
  let s = await settle(ingest)
  assert.equal(s.none, 1, '两个平台都对不上 → none（走的是负缓存，不再联网 MB）')
  assert.equal(w.matched.length, 0, '近期查过 none：MB 负缓存仍然生效')
  assert.equal(w.enqueued.length, 0)
  // 平台对得上时，负缓存不该拦住它
  const w2 = fakeIngestWorld([{ key: '赵英俊::都选c', ...ITEM }], { prevNoneRecent: true })
  const p2 = fakePlatforms()
  const ingest2 = createIngest({ likes: w2.likes, matcher: w2.matcher, download: w2.download, logger: null, platform: createPlatformVerifier({ ...p2, logger: null }), gapMs: 0 })
  await ingest2.accept({ keys: ['赵英俊::都选c'] })
  s = await settle(ingest2)
  assert.equal(s.found, 1)
  assert.equal(w2.enqueued.length, 1)
})

test('没有注入 platform（老调用方 / 测试）时 ingest 行为不变', async () => {
  const w = fakeIngestWorld([{ key: '赵英俊::都选c', ...ITEM }])
  const ingest = createIngest({ likes: w.likes, matcher: w.matcher, download: w.download, logger: null, gapMs: 0 })
  await ingest.accept({ keys: ['赵英俊::都选c'] })
  const s = await settle(ingest)
  assert.equal(s.none, 1)
  assert.deepEqual(w.matched, ['赵英俊::都选c'])
})

/* ---- 搜索兜底：没有平台 id 的条目（歌手裹在标题里）→ 网易云公开搜索 ---- */
function searchable({ results, fail = false } = {}) {
  const calls = []
  const netease = {
    search: async (q, { limit } = {}) => { calls.push([q, limit]); if (fail) throw new Error('接口超时'); return results },
    songDetails: async () => { throw new Error('搜索兜底不该查详情') },
  }
  return { netease, calls }
}

test('parseEmbeddedArtist：去序号、按第一个分隔符切成 歌手 + 歌名；没有分隔符 / 分隔符在开头的不算', () => {
  assert.deepEqual(parseEmbeddedArtist('027.陈奕迅、王菲-因为爱情'), { artists: ['陈奕迅', '王菲'], title: '因为爱情' })
  assert.deepEqual(parseEmbeddedArtist('周杰伦 - 晴天'), { artists: ['周杰伦'], title: '晴天' })
  assert.deepEqual(parseEmbeddedArtist('12. 《权力的游戏》— 主旋律'), { artists: ['《权力的游戏》'], title: '主旋律' })
  assert.equal(parseEmbeddedArtist('因为爱情'), null)
  assert.equal(parseEmbeddedArtist('-晴天'), null)
  assert.equal(parseEmbeddedArtist(''), null)
  assert.deepEqual(splitArtists('Kevin Rudolf / Lil Wayne'), ['Kevin Rudolf', 'Lil Wayne'])
  assert.deepEqual(splitArtists('A & B ft. C'), ['A', 'B', 'C'])
})

test('搜索兜底：未知歌手 + 标题裹歌手 → 网易云搜索 → 歌手歌名都对上才认；hit 用平台规范字段 + 歌曲页 + foundBy search', async (t) => {
  const p = searchable({ results: [
    { id: '1', title: '爱情转移', artist: '陈奕迅', album: '认了吧', durationMs: 260000 },
    { id: '64317', title: '因为爱情', artist: '陈奕迅 / 王菲', album: 'Stranger Under My Skin', durationMs: 218000 },
  ] })
  const v = createPlatformVerifier({ netease: p.netease, qq: {}, logger: null })
  const item = { artist: '未知歌手', title: '027.陈奕迅、王菲-因为爱情', durationMs: 220333 }
  assert.equal(v.canVerify(item), true)
  const r = await v.verify(item)
  assert.ok(r.hit)
  assert.equal(r.hit.artist, '陈奕迅 / 王菲')
  assert.equal(r.hit.title, '因为爱情')
  assert.equal(r.hit.album, 'Stranger Under My Skin')
  assert.equal(r.hit.durationMs, 220333, '条目自带的时长优先')
  assert.equal(r.hit.verification.url, 'https://music.163.com/song?id=64317')
  assert.equal(r.hit.verification.level, 'platform')
  assert.equal(r.hit.verification.evidence.foundBy, 'search')
  assert.equal(r.hit.verification.evidence.platformQuery, '陈奕迅 王菲 因为爱情')
  assert.deepEqual(p.calls, [['陈奕迅 王菲 因为爱情', 5]])
  const storage = await tmpStorage(t)
  const core = createMediaCore({ storage, config: {}, logger: null })
  await core.archiveVerification(r.hit)
  assert.equal(await core.checkVerification(r.hit), null)
})

test('搜索兜底：歌手对不上 / 搜索失败 / 没有搜索接口 → 不认，带原因；歌手正常的无 id 条目不走搜索', async () => {
  const miss = searchable({ results: [{ id: '9', title: '因为爱情', artist: '翻唱小哥', durationMs: 1 }] })
  let v = createPlatformVerifier({ netease: miss.netease, qq: {}, logger: null })
  let r = await v.verify({ artist: '未知歌手', title: '027.陈奕迅、王菲-因为爱情' })
  assert.equal(r.hit, null)
  assert.match(r.reason, /搜索无匹配/)
  const broken = searchable({ fail: true })
  v = createPlatformVerifier({ netease: broken.netease, qq: {}, logger: null })
  r = await v.verify({ artist: '未知歌手', title: '027.陈奕迅、王菲-因为爱情' })
  assert.equal(r.hit, null)
  assert.match(r.reason, /搜索失败/)
  v = createPlatformVerifier({ netease: { songDetails: async () => new Map() }, qq: {}, logger: null })
  assert.equal(v.canVerify({ artist: '未知歌手', title: '周杰伦-晴天' }), false, '没有 search 就不该接')
  r = await v.verify({ artist: '未知歌手', title: '周杰伦-晴天' })
  assert.equal(r.hit, null)
  assert.equal(r.reason, 'no-platform-id')
  assert.equal(v.canVerify({ artist: '陈奕迅', title: '周杰伦-晴天' }), false, '歌手正常的条目标题里即使有分隔符也不拆')
})

test('搜索兜底：有平台 id 但两个平台歌名都不符 → 用条目歌手 + 歌名到网易云搜索再试一次', async () => {
  const p = fakePlatforms({ neteaseTitle: '别的歌', qqTitle: '另一首' })
  p.netease.search = async (q) => (q === '赵英俊 都选C' ? [{ id: '1430560280', title: '都选C', artist: '赵英俊', album: '以电影的名义歌唱', durationMs: 177806 }] : [])
  const v = createPlatformVerifier({ ...p, logger: null })
  const r = await v.verify(ITEM)
  assert.ok(r.hit)
  assert.equal(r.hit.verification.url, 'https://music.163.com/song?id=1430560280')
  assert.equal(r.hit.verification.evidence.foundBy, 'search')
  assert.deepEqual(p.calls, ['netease:1430560280', 'qq:004b1qRy1RcEYc'], '详情接口各查一次，搜索是另一条路')
})

test('netease.search：公开搜索接口，不带 cookie；老格式 artists/album/duration 与新格式 ar/al/dt 都归一成同一形状', async () => {
  const { createNetease } = await import('../bundle/host/providers/netease.js')
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url)
    calls.push({ path: u.pathname, form: Object.fromEntries(new URLSearchParams(init.body || '')), cookie: init.headers?.Cookie || '' })
    const songs = init.body.includes('s=old')
      ? [{ id: 1, name: '老歌', artists: [{ name: '甲' }, { name: '乙' }], album: { name: '老专辑' }, duration: 123000 }]
      : [{ id: 2, name: '新歌', ar: [{ name: '丙' }], al: { name: '新专辑' }, dt: 456000 }]
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, text: async () => JSON.stringify({ code: 200, result: { songs } }), json: async () => ({ code: 200, result: { songs } }) }
  }
  const ne = createNetease({ fetchImpl })
  assert.deepEqual(await ne.search('old', { limit: 3 }), [{ id: '1', title: '老歌', artist: '甲 / 乙', album: '老专辑', durationMs: 123000 }])
  assert.deepEqual(await ne.search('new'), [{ id: '2', title: '新歌', artist: '丙', album: '新专辑', durationMs: 456000 }])
  assert.equal(calls[0].path, '/api/search/get/web')
  assert.equal(calls[0].form.s, 'old')
  assert.equal(calls[0].form.type, '1')
  assert.equal(calls[0].form.limit, '3')
  assert.doesNotMatch(calls[0].cookie, /MUSIC_U/, '公开搜索不带登录态（只带匿名设备 cookie）')
})

test('findSource 搜索兜底：多个同名录音匹配且条目带 durationMs 时优先选时长最贴近的版本', async () => {
  const v = createPlatformVerifier({
    netease: {
      search: async () => [
        { id: '60263', title: '他一定很爱你', artist: '阿杜', album: '天黑', durationMs: 214773 },
        { id: '5268827', title: '他一定很爱你', artist: '阿杜', album: '精選', durationMs: 212800 },
      ],
    },
    qq: {},
    logger: null,
  })
  const hit = await v.findSource({ artist: '阿杜', title: '他一定很愛妳', durationMs: 213000 })
  assert.equal(hit.platform, 'netease')
  assert.equal(hit.id, '5268827', '212.8s 比 214.8s 更接近 213s')
})
