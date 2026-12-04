/** 喜欢 / 不喜欢 全状态矩阵测试：node scripts/like-dislike-matrix-test.mjs
 * 把一首歌的标记看成状态机 {♥, 👎, 名单}，对每个可达状态分别施加 like / unlike / dislike / undislike
 * 四种操作，每一步逐项核对：响应字段、likes.json 落盘、tasteOf / list / listDislikes / listRemoved 口径、
 * 口味事件（dislike / undislike）计数、音频文件从不动、👎 绝不触发下载、♥ 与 👎 永远互斥。
 * 三类歌曲各跑一遍：曲库内曲（按 trackId）、同一首按歌手+歌名（大小写 / 空白变体，必须落到同一把钥匙）、
 * 曲库外歌曲（无核实只标记）。另有手改文件才会出现的两种不一致态（同时 ♥+👎、♥+名单）——任一操作后都要修复为互斥。
 * 全部临时目录，零网络、零真实 ~/Music。 */
import { mkdtemp, mkdir, rm, writeFile, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStorage } from '../bundle/host/storage.js'
import { createLibrary } from '../bundle/host/library.js'
import { createLikes, likeKey, registerLikesRoutes } from '../bundle/host/likes.js'

let failures = 0
let passes = 0
const assert = (cond, msg) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${msg}`)
  if (cond) passes++
  else failures++
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/* ---- HTTP 层调用工具（与 v8-taste-test 同款） ---- */
const routesOf = (register) => {
  const routes = []
  register({ register: (r) => { routes.push(r); return () => {} } })
  return routes
}
const call = async (route, req, body) => {
  const out = { status: 0, body: null }
  const payload = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
  const fakeReq = {
    method: req.method,
    url: req.url ?? '/',
    on(ev, fn) {
      if (ev === 'data') for (const c of payload) fn(c)
      if (ev === 'end') process.nextTick(fn)
      return fakeReq
    },
    destroy() {},
  }
  const res = {
    writeHead: (c) => { out.status = c },
    end: (b) => { try { out.body = b ? JSON.parse(b) : null } catch { out.body = b } },
  }
  await route.handler(fakeReq, res)
  return out
}

const tmp = await mkdtemp(join(tmpdir(), 'dshm-matrix-'))
try {
  const likedDir = join(tmp, 'liked')
  await mkdir(likedDir, { recursive: true })
  const audioPath = join(likedDir, 'Beyond - 光辉岁月.m4a')
  await writeFile(audioPath, Buffer.from('dummy-audio'))
  const audioBefore = await stat(audioPath)
  const logger = { warn: () => {} }
  const library = createLibrary({ storage: createStorage({ dataDir: join(tmp, 'libdata') }), config: { directories: [{ path: likedDir, source: 'spotify-liked' }] }, logger })
  await library.scan()
  const glory = library.snapshot().tracks[0]
  const KEY = likeKey(glory.artist, glory.title)

  /* ---- 每一步都用全新实例：预置 likes.json、记录口味事件与下载调用 ---- */
  let runN = 0
  async function fresh(seed) {
    const dir = join(tmp, `run-${++runN}`)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'likes.json'), JSON.stringify(seed))
    const events = []
    const downloads = []
    const download = {
      core: { checkVerification: async () => null },
      isRunning: () => false,
      start: (items) => { downloads.push(items); return { runId: 'fake', total: 1 } },
      archiveVerification: async () => {},
    }
    const history = { appendTaste: async (e) => { events.push(e); return { ...e } } }
    const likes = createLikes({ storage: createStorage({ dataDir: dir }), library, download, logger, history })
    return {
      likes, events, downloads, dir,
      readDisk: async () => JSON.parse(await readFile(join(dir, 'likes.json'), 'utf8')),
    }
  }
  /* 预置某个模型状态对应的 likes.json */
  const seedOf = (song, m) => ({
    v: 2,
    items: m.liked ? { [song.key]: { key: song.key, artist: song.artist, title: song.title, album: song.album ?? null, durationMs: song.durationMs ?? null, likedAt: 1 } } : {},
    dislikes: m.disliked ? { [song.key]: { key: song.key, artist: song.artist, title: song.title, album: song.album ?? null, durationMs: song.durationMs ?? null, dislikedAt: 1 } } : {},
    removed: m.removed ? { [song.key]: { key: song.key, artist: song.artist, title: song.title, removedAt: 1 } } : {},
  })

  /* 四种操作：调用哪个接口、模型如何迁移、应记几条口味事件 */
  const OPS = {
    like: { fn: 'set', arg: { liked: true }, events: () => [],
      next: (m) => ({ liked: true, disliked: false, removed: false }) },
    unlike: { fn: 'set', arg: { liked: false }, events: () => [],
      next: (m) => ({ liked: false, disliked: m.disliked, removed: m.liked || m.removed }) },
    dislike: { fn: 'setDislike', arg: { disliked: true }, events: (m) => (m.disliked ? [] : ['dislike']),
      next: (m) => ({ liked: false, disliked: true, removed: m.liked || m.removed }) },
    undislike: { fn: 'setDislike', arg: { disliked: false }, events: (m) => (m.disliked ? ['undislike'] : []),
      next: (m) => ({ liked: m.liked, disliked: false, removed: m.removed }) },
  }
  const STATES = {
    '从未标记': { liked: false, disliked: false, removed: false },
    '已 ♥': { liked: true, disliked: false, removed: false },
    '已 👎': { liked: false, disliked: true, removed: false },
    '取消过喜欢（在名单）': { liked: false, disliked: false, removed: true },
    '👎 掉已 ♥ 的歌（👎 + 名单）': { liked: false, disliked: true, removed: true },
    '手改文件：同时 ♥ 与 👎': { liked: true, disliked: true, removed: false, handEdited: true },
    '手改文件：♥ 却还在名单': { liked: true, disliked: false, removed: true, handEdited: true },
  }

  /* 一步操作后的全部核对；问题收进 problems，一步只出一条断言 */
  async function verifyStep(ctx, song, mBefore, op, res, label) {
    const problems = []
    const expect = OPS[op].next(mBefore)
    const key = song.key
    const id = song.trackId || null
    const inLib = Boolean(song.trackId)
    /* 1. 响应字段 */
    const wantResp = op === 'like'
      ? { key, liked: true, disliked: false }
      : op === 'unlike'
        ? { key, liked: false, disliked: expect.disliked, removed: mBefore.liked }
        : op === 'dislike'
          ? { key, disliked: true, liked: false, clearedLike: mBefore.liked, removed: mBefore.liked }
          : { key, disliked: false, liked: expect.liked }
    for (const [k, v] of Object.entries(wantResp)) {
      if (res[k] !== v) problems.push(`响应 ${k}=${JSON.stringify(res[k])}，应为 ${JSON.stringify(v)}`)
    }
    if (op !== 'like') {
      if (res.trackId !== id) problems.push(`响应 trackId=${res.trackId}，应为 ${id}`)
      if (res.inLibrary !== inLib) problems.push(`响应 inLibrary=${res.inLibrary}，应为 ${inLib}`)
    } else if (inLib) {
      if (res.trackId !== id || res.inLibrary !== true || res.already !== true) problems.push('曲库内曲 ♥ 的响应应带 trackId / inLibrary:true / already:true')
      if ('downloading' in res) problems.push('曲库内曲 ♥ 不该有 downloading 字段')
    } else if (song.verification) {
      if (res.downloading !== true || res.runId !== 'fake' || res.inLibrary !== false) problems.push('带核实的曲库外曲 ♥ 应 downloading:true')
    } else if (res.downloading !== false || res.inLibrary !== false || typeof res.message !== 'string' || !res.message) {
      problems.push('无核实的曲库外曲 ♥ 应 downloading:false + 中文提示 message')
    }
    /* 2. 落盘 = 模型 */
    const disk = await ctx.readDisk()
    const got = { liked: Boolean(disk.items[key]), disliked: Boolean(disk.dislikes[key]), removed: Boolean(disk.removed[key]) }
    if (!same(got, expect)) problems.push(`likes.json=${JSON.stringify(got)}，应为 ${JSON.stringify(expect)}`)
    if (disk.v !== 2) problems.push('likes.json 版本应为 v2')
    if (op === 'dislike' && mBefore.disliked && disk.dislikes[key] && disk.dislikes[key].dislikedAt !== 1) problems.push('重复 👎 不该改写 dislikedAt')
    if (disk.items[key]) {
      const e = disk.items[key]
      if (e.key !== key || e.artist !== song.artist || e.title !== song.title) problems.push('喜欢条目应带 key / 歌手 / 歌名')
      if (typeof e.likedAt !== 'number') problems.push('喜欢条目应带 likedAt')
    }
    if (disk.dislikes[key] && typeof disk.dislikes[key].dislikedAt !== 'number') problems.push('不喜欢条目应带 dislikedAt')
    if (disk.removed[key] && typeof disk.removed[key].removedAt !== 'number') problems.push('名单条目应带 removedAt')
    /* 3. 口径一致：tasteOf（歌手+歌名 / trackId）、三张表 */
    const taste = await ctx.likes.tasteOf({ artist: song.artist, title: song.title })
    if (taste.liked !== expect.liked || taste.disliked !== expect.disliked || taste.key !== key) problems.push(`tasteOf(名字)=${JSON.stringify(taste)}`)
    if (id) {
      const tt = await ctx.likes.tasteOf({ trackId: id })
      if (tt.liked !== expect.liked || tt.disliked !== expect.disliked || tt.key !== key) problems.push(`tasteOf(trackId)=${JSON.stringify(tt)}`)
    }
    const [l, d, r] = await Promise.all([ctx.likes.list(), ctx.likes.listDislikes(), ctx.likes.listRemoved()])
    if (l.items.some((i) => i.key === key) !== expect.liked) problems.push('list() 含/不含此曲与模型不符')
    if (l.removedCount !== (expect.removed ? 1 : 0)) problems.push(`list().removedCount=${l.removedCount}`)
    if (l.items.some((i) => i.key === key && i.inLibrary !== inLib)) problems.push('list() 的 inLibrary 不符')
    if (d.items.some((i) => i.key === key) !== expect.disliked) problems.push('listDislikes() 含/不含此曲与模型不符')
    if (r.items.some((i) => i.key === key) !== expect.removed) problems.push('listRemoved() 含/不含此曲与模型不符')
    const status = await ctx.likes.statusOf(song.artist, song.title)
    if (status !== expect.liked) problems.push('statusOf 与模型不符')
    /* 4. 不变量：任何 key 都不会同时 ♥ 与 👎；正常数据里 ♥ 的歌也不会在名单 */
    /* （手改成「♥ 却还在名单」的数据，只有动 ♥/👎 的操作会顺手修复；单纯取消 👎 不碰那两张表，属已知） */
    const skipRemovedInvariant = mBefore.handEdited && mBefore.removed && op === 'undislike'
    for (const k of Object.keys(disk.items)) {
      if (disk.dislikes[k]) problems.push(`不变量破坏：${k} 同时在喜欢表与不喜欢表`)
      if (disk.removed[k] && !skipRemovedInvariant) problems.push(`不变量破坏：${k} 同时在喜欢表与名单`)
    }
    /* 5. 口味事件 */
    const wantEvents = OPS[op].events(mBefore)
    const gotEvents = ctx.events.map((e) => e.kind)
    if (!same(gotEvents, wantEvents)) problems.push(`口味事件=${JSON.stringify(gotEvents)}，应为 ${JSON.stringify(wantEvents)}`)
    /* 事件按入参的歌手/歌名原样记（大写/空白已 trim），但归一后必须是同一把钥匙 */
    for (const e of ctx.events) if (e.trackId !== id || likeKey(e.artist, e.title) !== key) problems.push(`口味事件字段不对：${JSON.stringify(e)}`)
    /* 6. 文件与下载 */
    const st = await stat(audioPath)
    if (st.size !== audioBefore.size || st.mtimeMs !== audioBefore.mtimeMs) problems.push('音频文件被动过')
    const wantDownloads = song.verification && op === 'like' ? 1 : 0
    if (ctx.downloads.length !== wantDownloads) problems.push(`下载调用 ${ctx.downloads.length} 次，应为 ${wantDownloads}（👎 绝不下载）`)
    assert(problems.length === 0, `${label}: ${problems.length ? problems.join('；') : '响应 / 落盘 / 口径 / 事件 / 文件 全部一致'}`)
    return expect
  }

  /* ---- 三类歌曲 ---- */
  const SONGS = [
    { name: '曲库内曲（按 trackId）', key: KEY, artist: glory.artist, title: glory.title, trackId: glory.id, inputs: (op) => ({ trackId: glory.id, ...OPS[op].arg }) },
    { name: '同一首按歌手+歌名（大小写/空白变体）', key: KEY, artist: glory.artist, title: glory.title, trackId: glory.id,
      inputs: (op, i) => (i % 2 ? { artist: `  ${glory.artist.toUpperCase()} `, title: `\t${glory.title} `, ...OPS[op].arg } : { trackId: glory.id, ...OPS[op].arg }) },
    { name: '曲库外歌曲（无核实）', key: likeKey('云歌手', '云歌X'), artist: '云歌手', title: '云歌X', album: '云专辑', durationMs: 200000,
      inputs: (op) => ({ artist: ' 云歌手 ', title: '云歌X ', album: '云专辑', durationMs: 200000, ...OPS[op].arg }) },
    { name: '曲库外歌曲（带核实 → ♥ 会下载）', key: likeKey('核歌手', '核歌'), artist: '核歌手', title: '核歌', verification: { source: 'MusicBrainz', url: 'https://musicbrainz.org/recording/x', verifiedAt: 1 },
      inputs: (op) => ({ artist: '核歌手', title: '核歌', verification: { source: 'MusicBrainz', url: 'https://musicbrainz.org/recording/x', verifiedAt: 1 }, ...OPS[op].arg }) },
  ]

  for (const song of SONGS) {
    console.log(`\n== ${song.name} ==`)
    let i = 0
    for (const [stateName, m] of Object.entries(STATES)) {
      for (const op of Object.keys(OPS)) {
        const ctx = await fresh(seedOf(song, m))
        const res = await ctx.likes[OPS[op].fn](song.inputs(op, i++))
        await verifyStep(ctx, song, m, op, res, `${stateName} → ${op}`)
      }
    }
  }

  /* ---- 参数校验：错误 id / 未知 id / 缺名字（两种操作同口径） ---- */
  console.log('\n== 参数校验 ==')
  {
    const ctx = await fresh({ v: 2, items: {}, dislikes: {}, removed: {} })
    const bad = async (fn, input, status, msg) => {
      try { await ctx.likes[fn](input); assert(false, `${fn}(${JSON.stringify(input)}) 应报 ${status}`) } catch (err) { assert(err.status === status && err.message === msg, `${fn}(${JSON.stringify(input)}) → ${status} ${err.message}`) }
    }
    await bad('set', { trackId: 'xyz', liked: true }, 404, '无效的曲目 id')
    await bad('setDislike', { trackId: 'xyz', disliked: true }, 404, '无效的曲目 id')
    await bad('set', { trackId: 'ffffffffffffffff', liked: true }, 404, '曲目不存在或尚未扫描，请先重新扫描')
    await bad('setDislike', { trackId: 'ffffffffffffffff', disliked: true }, 404, '曲目不存在或尚未扫描，请先重新扫描')
    await bad('set', { artist: '', title: '' }, 400, '缺少歌手名 artist 或歌名 title')
    await bad('setDislike', { artist: '只有歌手' }, 400, '缺少歌手名 artist 或歌名 title')
    await bad('tasteOf', { trackId: 'ffffffffffffffff' }, 404, '曲目不存在或尚未扫描，请先重新扫描')
    await bad('tasteOf', { artist: '只有歌手' }, 400, '缺少歌手名 artist 或歌名 title')
    const disk = await ctx.readDisk()
    assert(Object.keys(disk.items).length === 0 && Object.keys(disk.dislikes).length === 0, '参数校验失败不留半条数据')
    assert(ctx.events.length === 0, '参数校验失败不记口味事件')
  }

  /* ---- HTTP 层：路由原样透传响应（客户端靠 res.key / res.disliked / res.clearedLike 更新界面） ---- */
  console.log('\n== HTTP 路由 ==')
  {
    const ctx = await fresh({ v: 2, items: {}, dislikes: {}, removed: {} })
    const routes = routesOf((w) => registerLikesRoutes(w, { likes: ctx.likes, logger }))
    const like = routes.find((r) => r.path === '/dsh-music/api/library/like')
    const dislike = routes.find((r) => r.path === '/dsh-music/api/library/dislike')
    const taste = routes.find((r) => r.path === '/dsh-music/api/library/taste')
    let r = await call(dislike, { method: 'POST' }, { trackId: glory.id, disliked: true })
    assert(r.status === 200 && r.body.disliked === true && r.body.clearedLike === false && r.body.removed === false, 'POST /library/dislike 👎 曲库内曲 → 200 disliked:true clearedLike:false removed:false')
    r = await call(like, { method: 'POST' }, { trackId: glory.id, liked: true })
    assert(r.status === 200 && r.body.liked === true && r.body.disliked === false && r.body.already === true, 'POST /library/like 对已 👎 的歌 ♥ → 200 liked:true disliked:false（互斥：主机清掉了 👎）')
    r = await call(like, { method: 'POST' }, { trackId: glory.id, liked: true })
    assert(r.status === 200 && r.body.already === true && (await ctx.readDisk()).items[KEY] !== undefined, 'POST /library/like 重复 ♥ 幂等')
    r = await call(like, { method: 'POST' }, { trackId: glory.id, liked: false })
    assert(r.status === 200 && r.body.liked === false && r.body.disliked === false && r.body.removed === true, 'POST /library/like 取消 ♥ → removed:true')
    r = await call(like, { method: 'POST' }, { trackId: glory.id, liked: false })
    assert(r.status === 200 && r.body.removed === false, 'POST /library/like 取消一首已不喜欢的歌 → removed:false（幂等）')
    r = await call(dislike, { method: 'POST' }, { trackId: glory.id, disliked: true })
    assert(r.status === 200 && r.body.clearedLike === false && r.body.removed === false, 'POST /library/dislike 👎 一首不在喜欢表的歌 → clearedLike:false（名单不变）')
    /* 已 👎 的歌再取消 ♥：响应里的 disliked 必须如实为 true，客户端据此决定 👎 按钮的开态 */
    r = await call(like, { method: 'POST' }, { trackId: glory.id, liked: false })
    assert(r.status === 200 && r.body.liked === false && r.body.disliked === true, 'POST /library/like 取消 ♥ 一首已 👎 的歌 → 响应 disliked:true（如实回报 👎 仍在）')
    r = await call(taste, { method: 'GET', url: `/dsh-music/api/library/taste?trackId=${glory.id}` })
    assert(r.status === 200 && r.body.liked === false && r.body.disliked === true, 'GET /library/taste?trackId → 与上面一致')
    r = await call(like, { method: 'POST' }, { artist: ` ${glory.artist.toUpperCase()} `, title: ` ${glory.title}`, liked: true })
    assert(r.status === 200 && r.body.key === KEY && r.body.inLibrary === true, 'POST /library/like 大小写/空白变体 → 同一把 key 且识别为曲库内曲')
    r = await call(taste, { method: 'GET', url: `/dsh-music/api/library/taste?artist=${encodeURIComponent(glory.artist)}&title=${encodeURIComponent(glory.title)}` })
    assert(r.status === 200 && r.body.liked === true && r.body.disliked === false, 'GET /library/taste?artist&title → 已 ♥、👎 已清')
    r = await call(dislike, { method: 'POST' }, { artist: glory.artist, title: glory.title, disliked: false })
    assert(r.status === 200 && r.body.disliked === false && r.body.liked === true, 'POST /library/dislike 取消一首没 👎 的歌 → liked 不受影响、幂等')
    r = await call(like, { method: 'GET' })
    assert(r.status === 405, 'GET /library/like → 405')
    r = await call(dislike, { method: 'GET' })
    assert(r.status === 405, 'GET /library/dislike → 405')
    assert(ctx.events.map((e) => e.kind).join(',') === 'dislike,dislike', 'HTTP 层口味事件：两次 👎 各记一条，♥ / 取消 ♥ / 无效取消 👎 不记')
  }
} finally {
  await rm(tmp, { recursive: true, force: true })
}
console.log(failures === 0 ? `全部通过（${passes} 项）` : `${failures} 项失败（通过 ${passes} 项）`)
process.exit(failures === 0 ? 0 : 1)
