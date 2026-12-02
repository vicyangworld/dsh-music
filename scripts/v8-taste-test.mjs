/** 八期④ 口味数据层测试：node scripts/v8-taste-test.mjs
 * 覆盖：喜欢/不喜欢互斥、likes.json v1→v2 迁移、不喜欢不下载不删文件、
 * 口味事件进历史（默认 read 过滤、includeTaste 返回）、stats 只算播放并输出
 * dislikeEvents/undislikeEvents、stats 路由合并 dislikes 摘要、dislike/dislikes/taste
 * 路由 200/400/404/405。全部临时目录，零网络、零真实 ~/Music。 */
import { mkdtemp, mkdir, rm, writeFile, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStorage } from '../bundle/host/storage.js'
import { createLibrary } from '../bundle/host/library.js'
import { createLikes, likeKey, registerLikesRoutes } from '../bundle/host/likes.js'
import { createHistory, registerHistoryRoutes } from '../bundle/host/history.js'

let failures = 0
const assert = (cond, msg) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${msg}`)
  if (!cond) failures++
}
const routesOf = (register) => {
  const routes = []
  register({ register: (r) => { routes.push(r); return () => {} } })
  return routes
}
const call = async (route, req, body, rawBody) => {
  const out = { status: 0, body: null }
  const payload = rawBody !== undefined ? [Buffer.from(rawBody)] : body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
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

const tmp = await mkdtemp(join(tmpdir(), 'dshm-v8taste-'))
try {
  const likedDir = join(tmp, 'liked')
  await mkdir(likedDir, { recursive: true })
  await writeFile(join(likedDir, 'Beyond - 光辉岁月.m4a'), Buffer.from('dummy'))
  const storage = createStorage({ dataDir: join(tmp, 'data') })
  const logger = { warn: () => {} }
  const library = createLibrary({ storage, config: { directories: [{ path: likedDir, source: 'spotify-liked' }] }, logger })
  await library.scan()
  const gloryId = library.snapshot().tracks[0].id
  const history = createHistory({ storage, library, logger })
  const downloads = []
  const download = {
    core: { checkVerification: async () => null },
    isRunning: () => false,
    start: (items) => { downloads.push(items); return { runId: 'fake', total: 1 } },
    archiveVerification: async () => {},
  }
  const likes = createLikes({ storage, library, download, logger, history })

  // ---- 曲库内曲：喜欢 → 不喜欢（互斥）→ 再喜欢 ----
  const r1 = await likes.set({ trackId: gloryId, liked: true })
  assert(r1.liked === true && r1.disliked === false && r1.trackId === gloryId, '喜欢曲库内曲：liked=true 且 disliked 清零')
  assert(downloads.length === 0, '曲库内曲喜欢不触发下载')

  const r2 = await likes.setDislike({ trackId: gloryId, disliked: true })
  assert(r2.disliked === true && r2.liked === false && r2.clearedLike === true, '不喜欢清掉喜欢标记（互斥）')
  assert(downloads.length === 0, '不喜欢绝不触发下载')
  const t1 = await likes.tasteOf({ trackId: gloryId })
  assert(t1.liked === false && t1.disliked === true && t1.inLibrary === true, 'taste 状态 liked=false disliked=true')
  const st = await stat(join(likedDir, 'Beyond - 光辉岁月.m4a'))
  assert(st.size > 0, '不喜欢绝不删本地文件（红线）')

  // 文件已是 v2 且两表互斥
  const saved = JSON.parse(await readFile(join(storage.dataDir, 'likes.json'), 'utf8'))
  assert(saved.v === 2 && Object.keys(saved.items).length === 0 && Object.keys(saved.dislikes).length === 1, 'likes.json 升 v2 且喜欢表已清空')

  const r3 = await likes.set({ trackId: gloryId, liked: true })
  assert(r3.liked === true && r3.disliked === false, '再喜欢清掉不喜欢（反向互斥）')
  const saved2 = JSON.parse(await readFile(join(storage.dataDir, 'likes.json'), 'utf8'))
  assert(Object.keys(saved2.items).length === 1 && Object.keys(saved2.dislikes).length === 0, 'v2 文件喜欢表 1 条、不喜欢表 0 条')

  // ---- 非曲库曲：不喜欢只记信号，绝不下载 ----
  const r4 = await likes.setDislike({ artist: '不存在歌手', title: '不存在歌', disliked: true })
  assert(r4.disliked === true && r4.inLibrary === false, '非曲库曲不喜欢成功（inLibrary=false）')
  assert(downloads.length === 0, '非曲库曲不喜欢不调用下载')
  const dislikes = await likes.listDislikes()
  assert(dislikes.total === 1 && dislikes.items[0].title === '不存在歌' && dislikes.items[0].inLibrary === false, '不喜欢列表返回条目且实时解析曲库状态')

  // ---- 口味事件进历史：默认 read 过滤，includeTaste 返回 ----
  const evDefault = await history.read({ limit: 100 })
  assert(evDefault.events.every((e) => (e.type ?? 'play') === 'play') && evDefault.total === 0, '历史 read 默认过滤口味事件（reco 不受污染）')
  const evAll = await history.read({ limit: 100, includeTaste: true })
  assert(evAll.total === 2, `includeTaste 返回全部事件（含 2 条口味，实际 ${evAll.total}）`)
  const tasteEvents = evAll.events.filter((e) => e.type !== 'play')
  assert(tasteEvents.length === 2 && tasteEvents.every((e) => typeof e.reason === 'string'), '口味事件带 type/reason')
  assert(tasteEvents.some((e) => e.type === 'dislike' && e.trackId === gloryId), '曲库内曲不喜欢事件带 trackId')
  assert(tasteEvents.some((e) => e.type === 'dislike' && e.trackId === null && e.title === '不存在歌'), '非曲库曲不喜欢事件 trackId=null')

  // ---- 不喜欢后取消 → undislike 事件；喜欢标记独立 ----
  const r5 = await likes.setDislike({ trackId: gloryId, disliked: true })
  assert(r5.disliked === true, '再次不喜欢成功')
  const r5b = await likes.setDislike({ trackId: gloryId, disliked: false })
  assert(r5b.disliked === false && r5b.liked === false, '取消不喜欢后 liked 仍为 false（互斥语义）')
  const r5c = await likes.set({ trackId: gloryId, liked: true })
  assert(r5c.liked === true && r5c.disliked === false, '取消不喜欢后可重新喜欢')
  const after = await history.read({ limit: 100, includeTaste: true })
  assert(after.events.filter((e) => e.type === 'undislike').length === 1, '取消不喜欢写入 undislike 事件')
  assert((await likes.listDislikes()).total === 1, '取消后不喜欢列表只剩 1 条')

  // ---- stats：只算播放；taste 计数分离 ----
  await history.append({ trackId: gloryId, completion: 1 })
  const s = await history.stats()
  assert(s.totalPlays === 1 && s.uniqueSongs === 1, 'stats 只统计播放事件')
  assert(s.dislikeEvents === 3 && s.undislikeEvents === 1, `stats 口味计数 dislike=3 undislike=1（实际 ${s.dislikeEvents}/${s.undislikeEvents}）`)
  assert(s.topSongs.length === 1 && s.topSongs[0].trackId === gloryId, 'topSongs 不受口味事件影响')

  // ---- 路由 ----
  const likeRoutes = routesOf((ws) => registerLikesRoutes(ws, { likes, logger }))
  const historyRoutes = routesOf((ws) => registerHistoryRoutes(ws, { history, likes, logger }))
  const dislikeRoute = likeRoutes.find((r) => r.path === '/dsh-music/api/library/dislike')
  const dislikesRoute = likeRoutes.find((r) => r.path === '/dsh-music/api/library/dislikes')
  const tasteRoute = likeRoutes.find((r) => r.path === '/dsh-music/api/library/taste')
  assert(Boolean(dislikeRoute && dislikesRoute && tasteRoute), 'dislike/dislikes/taste 三条路由已注册（exact）')

  const rd = await call(dislikeRoute, { method: 'POST' }, { trackId: gloryId, disliked: true })
  assert(rd.status === 200 && rd.body.disliked === true, 'POST /dislike 200 且 disliked=true')
  const rd405 = await call(dislikeRoute, { method: 'GET' })
  assert(rd405.status === 405, 'GET /dislike → 405')
  const rdBad = await call(dislikeRoute, { method: 'POST' }, { artist: '', title: '' })
  assert(rdBad.status === 400 && /缺少歌手名/.test(rdBad.body.error), '缺 artist/title → 400 中文')
  const rd404 = await call(dislikeRoute, { method: 'POST' }, { trackId: 'ffffffffffffffff', disliked: true })
  assert(rd404.status === 404, '未知 trackId → 404')

  const dl = await call(dislikesRoute, { method: 'GET' })
  assert(dl.status === 200 && Array.isArray(dl.body.items) && dl.body.total === 2, 'GET /dislikes 200 返回 items/total（2 条）')
  const tasteResp = await call(tasteRoute, { method: 'GET' }, undefined)
  assert(tasteResp.status === 400, 'GET /taste 缺参数 → 400')
  const tasteResp2 = await call(tasteRoute, { method: 'GET', url: `/dsh-music/api/library/taste?trackId=${gloryId}` })
  assert(tasteResp2.status === 200 && tasteResp2.body.liked === false && tasteResp2.body.disliked === true, 'GET /taste 返回 liked=false disliked=true')
  const likeRoute = likeRoutes.find((r) => r.path === '/dsh-music/api/library/like')
  const lr = await call(likeRoute, { method: 'POST' }, { trackId: gloryId, liked: true })
  assert(lr.status === 200 && lr.body.disliked === false, 'like 路由响应含 disliked:false')

  const statsRoute = historyRoutes.find((r) => r.path === '/dsh-music/api/history/stats')
  const sr = await call(statsRoute, { method: 'GET' })
  assert(sr.status === 200 && sr.body.dislikes && sr.body.dislikes.count === 1, 'stats 路由合并 dislikes 摘要（count=1）')
  assert(sr.body.dislikes.events === 4 && sr.body.dislikes.songs.length === 1, 'stats.dislikes 含 events 计数与 songs 摘要')
  const histRoute = historyRoutes.find((r) => r.path === '/dsh-music/api/history')
  const hr = await call(histRoute, { method: 'GET', url: '/dsh-music/api/history?limit=50&includeTaste=1' })
  assert(hr.status === 200 && hr.body.events.some((e) => e.type === 'dislike'), 'GET /history?includeTaste=1 返回口味事件')

  // ---- 九期：取消喜欢名单（removed）——同步先过名单，云端仍喜欢也不加回 ----
  const a1 = await likes.set({ artist: '云歌手', title: '云歌A', album: '云专辑', durationMs: 200000, liked: true })
  assert(a1.liked === true && a1.inLibrary === false, '非曲库曲先喜欢（只标记不下载）')
  const un1 = await likes.set({ artist: '云歌手', title: '云歌A', liked: false })
  assert(un1.liked === false && un1.removed === true, '取消喜欢 → 响应 removed:true（已记入取消喜欢名单）')
  const un0 = await likes.set({ artist: '没喜欢过的歌手', title: '没喜欢过的歌', liked: false })
  assert(un0.removed === false, '取消一首本来就没喜欢的歌不进名单')
  const rl0 = await likes.listRemoved()
  assert(rl0.total === 1 && rl0.items[0].title === '云歌A' && typeof rl0.items[0].removedAt === 'number', 'listRemoved 返回条目（带 removedAt）')
  const l0 = await likes.list()
  assert(l0.removedCount === 1 && !l0.items.some((i) => i.title === '云歌A'), 'GET /likes 的 removedCount=1 且喜欢表里没有它')
  const savedRemoved = JSON.parse(await readFile(join(tmp, 'data', 'likes.json'), 'utf8'))
  assert(savedRemoved.removed && savedRemoved.removed[likeKey('云歌手', '云歌A')] && savedRemoved.v === 2, 'likes.json 持久化 removed 名单（仍为 v2，向下兼容）')

  const imp1 = await likes.importItems('netease', [
    { platformId: '1', artist: '云歌手', title: '云歌A', likedAt: 5 },
    { platformId: '2', artist: '云歌手', title: '云歌B' },
  ])
  assert(imp1.added === 1 && imp1.skippedRemoved === 1 && imp1.skippedDisliked === 0, '平台同步：名单里的歌跳过并计数 skippedRemoved=1，其余正常加回')
  assert((await likes.listRemoved()).total === 1, '同步不会动名单')
  const afterImp = await likes.list()
  assert(afterImp.items.some((i) => i.title === '云歌B') && !afterImp.items.some((i) => i.title === '云歌A'), '同步后喜欢表有 云歌B、没有 云歌A')

  // 宽松键：名单按 looseKey 命中（歌手分隔符 / 空白写法不一致）
  await likes.set({ artist: '云歌手 / 某和声', title: '云歌C', liked: true })
  await likes.set({ artist: '云歌手 / 某和声', title: '云歌C', liked: false })
  const imp2 = await likes.importItems('qq', [{ platformId: '3', artist: '云歌手/某和声', title: '云歌C' }])
  assert(imp2.added === 0 && imp2.skippedRemoved === 1, '名单宽松命中：写法不同的同一首也跳过')

  // 重新喜欢 = 移出名单
  const re1 = await likes.set({ artist: '云歌手', title: '云歌A', liked: true })
  const rl1 = await likes.listRemoved()
  assert(re1.liked === true && rl1.total === 1 && rl1.items[0].title === '云歌C', '重新喜欢 云歌A 后自动移出名单（名单只剩 云歌C）')
  const imp3 = await likes.importItems('qq', [{ platformId: '1', artist: '云歌手', title: '云歌A' }])
  assert(imp3.existed === 1 && imp3.skippedRemoved === 0, '重新喜欢后同步按「已在喜欢」合并来源，不再跳过')

  // 二十五期：👎 一首已 ♥ 的歌 = 顺带取消 ♥ → 和取消喜欢同口径记入名单（删文件的入口在那份名单里）；
  // 从不曾 ♥ 的歌走 dislikes，不进名单；取消不喜欢不动画名单（它仍是"已取消喜欢"）；重新喜欢才两处都清。
  const dis1 = await likes.setDislike({ artist: '云歌手', title: '云歌B', disliked: true })
  assert(dis1.disliked === true && dis1.clearedLike === true && dis1.removed === true && dis1.liked === false, 'setDislike 一首已 ♥ 的歌 → clearedLike:true + removed:true + liked:false')
  const rlDis = await likes.listRemoved()
  assert(rlDis.total === 2 && rlDis.items.some((i) => i.title === '云歌B' && typeof i.removedAt === 'number') && rlDis.items.some((i) => i.title === '云歌C'), '👎 掉已喜欢的歌：名单里有 云歌B（带 removedAt）和 云歌C')
  const lDis = await likes.list()
  assert(lDis.removedCount === 2 && !lDis.items.some((i) => i.title === '云歌B'), 'GET /likes 的 removedCount=2 且喜欢表里没有 云歌B')
  await likes.setDislike({ artist: '从未喜欢的歌手', title: '从未喜欢的歌', disliked: true })
  const rlNever = await likes.listRemoved()
  assert(rlNever.total === 2 && !rlNever.items.some((i) => i.title === '从未喜欢的歌'), '不喜欢一首从未喜欢的歌不进名单（dislikes 与 removed 各管各的）')
  const dis2 = await likes.setDislike({ artist: '云歌手', title: '云歌B', disliked: false })
  assert(dis2.disliked === false && dis2.liked === false && (await likes.listRemoved()).items.some((i) => i.title === '云歌B'), '取消不喜欢：云歌B 仍在名单（它仍是"已取消喜欢"，删文件入口还在）')
  const impDis = await likes.importItems('qq', [{ platformId: '2', artist: '云歌手', title: '云歌B' }])
  assert(impDis.added === 0 && impDis.skippedRemoved === 1, '名单 + 不喜欢都有的歌：同步按 skippedRemoved 跳过，不加回')
  /* 把 云歌B 忘掉，让后面的名单断言回到只有 云歌C 的基线 */
  const fgB = await likes.forgetRemoved({ artist: '云歌手', title: '云歌B' })
  assert(fgB.forgotten === true && (await likes.listRemoved()).total === 1, 'forgetRemoved 云歌B 后名单只剩 云歌C')
  const reB = await likes.set({ artist: '云歌手', title: '云歌B', liked: true })
  assert(reB.liked === true && reB.disliked === false && !(await likes.listDislikes()).items.some((i) => i.title === '云歌B'), '重新喜欢 → 不喜欢标记一并清掉')

  // 忘记：移出名单 → 下次同步可再加回
  const fg = await likes.forgetRemoved({ artist: '云歌手/某和声', title: '云歌C' })
  assert(fg.forgotten === true && (await likes.listRemoved()).total === 0, 'forgetRemoved 宽松命中并移出名单')
  const fg2 = await likes.forgetRemoved({ artist: '云歌手', title: '云歌C' })
  assert(fg2.forgotten === false, 'forgetRemoved 名单里没有 → forgotten:false')
  const imp4 = await likes.importItems('qq', [{ platformId: '3', artist: '云歌手/某和声', title: '云歌C' }])
  assert(imp4.added === 1, '忘记后同步重新加回 云歌C')

  // 路由（云歌C 刚被同步加回，条目 artist 为导入写法「云歌手/某和声」）
  await likes.set({ artist: '云歌手/某和声', title: '云歌C', liked: false })
  const removedRoute = likeRoutes.find((r) => r.path === '/dsh-music/api/library/removed')
  const forgetRoute = likeRoutes.find((r) => r.path === '/dsh-music/api/library/removed/forget')
  assert(Boolean(removedRoute && forgetRoute), 'removed / removed/forget 两条路由已注册（exact）')
  const rr = await call(removedRoute, { method: 'GET' })
  assert(rr.status === 200 && rr.body.total === 1 && rr.body.items[0].title === '云歌C', 'GET /removed 200 返回 items/total')
  const fr405 = await call(forgetRoute, { method: 'GET' })
  assert(fr405.status === 405, 'GET /removed/forget → 405')
  const fr = await call(forgetRoute, { method: 'POST' }, { artist: '云歌手 / 某和声', title: '云歌C' })
  assert(fr.status === 200 && fr.body.forgotten === true, 'POST /removed/forget 200 forgotten:true（宽松命中）')
  const fr404 = await call(forgetRoute, { method: 'POST' }, { trackId: 'ffffffffffffffff' })
  assert(fr404.status === 404, 'POST /removed/forget 未知 trackId → 404')

  // ---- v1 迁移 ----
  const v1Dir = join(tmp, 'v1')
  const v1Storage = createStorage({ dataDir: v1Dir })
  const key = likeKey('老歌手', '老歌')
  await mkdir(v1Dir, { recursive: true })
  await writeFile(join(v1Dir, 'likes.json'), JSON.stringify({ v: 1, items: { [key]: { key, artist: '老歌手', title: '老歌', likedAt: 1 } } }))
  const likesV1 = createLikes({ storage: v1Storage, library, download, logger })
  const v1list = await likesV1.list()
  assert(v1list.total === 1 && v1list.items[0].title === '老歌', 'v1 likes.json 读取兼容')
  await likesV1.setDislike({ artist: '老歌手', title: '老歌', disliked: true })
  const mig = JSON.parse(await readFile(join(v1Dir, 'likes.json'), 'utf8'))
  assert(mig.v === 2 && Object.keys(mig.items).length === 0 && Object.keys(mig.dislikes).length === 1, 'v1 读取后写入自动迁移 v2')
} finally {
  await rm(tmp, { recursive: true, force: true })
}
console.log(failures === 0 ? '全部通过' : `${failures} 项失败`)
process.exit(failures === 0 ? 0 : 1)
