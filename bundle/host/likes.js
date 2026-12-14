/** 喜欢/不喜欢（三期批1 likes，八期④数据层扩展）：本地 likes.json v2，key=简繁归一后的「歌手::歌名」。
 * 语义：喜欢才下载入库——liked=true 且曲不在曲库且带有效 verification → 自动触发
 * download 管线下载入库；已在曲库的曲只标记不重复下载。unlike 只去标记，绝不删文件
 * （红线：删除仅由用户主动触发）。不喜欢（dislike）只记口味信号，永不下载、永不删文件。
 * 喜欢与不喜欢互斥（同一 key 不能同时成立）：口味是二值信号，避免推荐读到矛盾偏好；
 * 切换方向只改标记，不动本地文件。数据仅存 ~/.dsh/dsh-music/，不上传。
 * importItems：外部平台（QQ音乐/网易云）喜欢列表的只读导入入口——只打 ♥、不下载、不写平台账号。
 * 取消喜欢名单（removed）：取消喜欢的歌记入 likes.json.removed，平台同步先过一遍这份名单再入库——
 * 本地取消但云端仍喜欢的歌不会再被同步加回；重新喜欢即移出名单。名单只做同步过滤，不影响播放与推荐。 */
import fs from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { normalizeZh } from './t2s.js'
import { normalizeIsrc } from './match-text.js'

const ID_RE = /^[a-f0-9]{16}$/

/* 十七期：Spotify 曲目的 ISRC 来自 spotify-sync 写的 ~/Music/spotify-liked/manifest.json（条目形如
 * {artist, title, isrc, …}，音频文件名 = sanitize('歌手 - 歌名')）。曲库扫描只读音频标签，不带 isrc，
 * 这里按文件名反查 manifest 补上——只在需要时（♥ 一首 spotify-liked 来源的曲）读一次，按 mtime 缓存。
 * 只读 manifest，绝不碰 refresh_token，也不改 ~/Music/spotify-liked/ 里的任何文件。 */
const MANIFEST_STEM_RE = /[/\\:*?"<>|]/g
let manifestCache = { path: null, mtimeMs: -1, byStem: new Map() }
function manifestStem(entry) {
  return String(`${entry.artist || ''} - ${entry.title || ''}`).replace(MANIFEST_STEM_RE, '_').trim().slice(0, 180)
}
export async function isrcFromManifest(record, io = fs) {
  if (!record || !record.filePath) return null
  const dir = dirname(record.filePath)
  if (basename(dir) !== 'spotify-liked') return null
  const path = join(dir, 'manifest.json')
  try {
    const st = await io.promises.stat(path)
    if (manifestCache.path !== path || manifestCache.mtimeMs !== st.mtimeMs) {
      const list = JSON.parse(await io.promises.readFile(path, 'utf8'))
      const byStem = new Map()
      for (const entry of Array.isArray(list) ? list : []) {
        const code = normalizeIsrc(entry && entry.isrc)
        if (code && !byStem.has(manifestStem(entry))) byStem.set(manifestStem(entry), code)
      }
      manifestCache = { path, mtimeMs: st.mtimeMs, byStem }
    }
    const stem = basename(record.filePath).replace(/\.(m4a|opus|mp3|flac|wav)$/i, '')
    return manifestCache.byStem.get(stem) || null
  } catch { return null }
}

export function likeKey(artist, title) {
  return `${normalizeZh(artist).trim()}::${normalizeZh(title).trim()}`
}

/** 条目带 ISRC 时才加字段（没有就不留 undefined 键）。 */
function withIsrc(entry, isrc) {
  return isrc ? { ...entry, isrc } : entry
}

export function createLikes({ storage, library, download, logger, history, platform }) {
  const warn = (msg) => logger?.warn?.(msg)
  const file = () => `${storage.dataDir}/likes.json`
  let cache = null // { items, dislikes, removed }

  async function load() {
    if (cache) return cache
    const saved = await storage.readJson(file(), null)
    const items = saved && typeof saved.items === 'object' && saved.items !== null ? saved.items : {}
    const dislikes = saved && typeof saved.dislikes === 'object' && saved.dislikes !== null ? saved.dislikes : {}
    // v1（只有 items）自然迁移为 v2：dislikes 为空，下次写入升版；removed（取消喜欢名单）同理，旧文件没有即空
    const removed = saved && typeof saved.removed === 'object' && saved.removed !== null ? saved.removed : {}
    cache = { items, dislikes, removed }
    return cache
  }

  async function persist() {
    const data = await load()
    // 同路径串行与失败隔离在 storage.writeJson 内部（withLock）
    return storage.writeJson(file(), { v: 2, items: data.items, dislikes: data.dislikes, removed: data.removed })
      .catch((err) => warn(`dsh-music: 写 likes.json 失败: ${err.message}`))
  }

  /** 在曲库中按 key 找曲（完整 track 对象）。 */
  /* 宽松索引：按曲库快照缓存一次，供 findInLibrary 回退使用 */
  let looseIdx = { tracks: null, map: null }
  function looseMap(tracks) {
    if (looseIdx.tracks !== tracks) {
      const map = new Map()
      for (const t of tracks) {
        const k = looseKey(t.artist, t.title)
        if (!map.has(k)) map.set(k, t)
      }
      looseIdx = { tracks, map }
    }
    return looseIdx.map
  }
  /** 先按精确 key 找；找不到再按宽松 key（导入条目与本地入库曲目的歌手分隔符/空白写法常不一致） */
  function findInLibrary(key) {
    const tracks = library.snapshot().tracks
    const exact = tracks.find((t) => likeKey(t.artist, t.title) === key)
    if (exact) return exact
    const parts = String(key).split('::')
    if (parts.length !== 2) return null
    return looseMap(tracks).get(looseKey(parts[0], parts[1])) ?? null
  }

  /** 解析入参公共部分：trackId 或 artist/title，返回规整后的元数据。 */
  async function resolveInput(input = {}) {
    await library.ensureScanned()
    let artist = typeof input.artist === 'string' ? input.artist.trim() : ''
    let title = typeof input.title === 'string' ? input.title.trim() : ''
    let durationMs = Number.isFinite(input.durationMs) && input.durationMs > 0 ? input.durationMs : null
    let album = typeof input.album === 'string' && input.album ? input.album : null
    let trackId = typeof input.trackId === 'string' && ID_RE.test(input.trackId) ? input.trackId : null
    /* 十七期：ISRC（Spotify 等平台的录音唯一码）——有则匹配音源时先用 isrc: 查 MusicBrainz，比歌手+歌名可靠得多 */
    let isrc = normalizeIsrc(input.isrc)
    let record = null

    if (input.trackId !== undefined && !trackId) {
      const e = new Error('无效的曲目 id'); e.status = 404; throw e
    }
    if (trackId) {
      record = library.getRecord(trackId)
      if (!record) {
        const e = new Error('曲目不存在或尚未扫描，请先重新扫描'); e.status = 404; throw e
      }
      artist = record.meta.artist || artist
      title = record.meta.title || title
      album = record.meta.album || album
      durationMs = record.meta.duration ? Math.round(record.meta.duration * 1000) : durationMs
      isrc = isrc || await isrcFromManifest(record)
    }
    if (!artist || !title) {
      const e = new Error('缺少歌手名 artist 或歌名 title'); e.status = 400; throw e
    }
    return { artist, title, album, durationMs, isrc, trackId, record }
  }

  /** 记录口味事件到收听历史（type=dislike/undislike，只进历史与统计，不算播放）。 */
  async function logTaste(kind, { artist, title, trackId }) {
    if (!history || typeof history.appendTaste !== 'function') return null
    try {
      return await history.appendTaste({ kind, artist, title, trackId })
    } catch (err) {
      warn(`dsh-music: 写口味事件失败: ${err.message}`)
      return null
    }
  }

  /** 标记喜欢/取消。入参：{trackId} 或 {artist,title,...元数据}；liked 布尔。 */
  async function set(input = {}) {
    const { artist, title, album, durationMs, isrc, trackId } = await resolveInput(input)
    const liked = input.liked === true
    const key = likeKey(artist, title)
    const data = await load()
    const local = findInLibrary(key)
    const resolvedId = local ? local.id : (trackId || null)
    // 带了 ISRC 就补进条目（已有条目缺 isrc 时也补），供音源匹配用
    if (liked && isrc && data.items[key] && !data.items[key].isrc) data.items[key].isrc = isrc

    if (!liked) {
      const existed = Boolean(data.items[key])
      const entry = data.items[key]
      delete data.items[key]
      // 取消喜欢 → 记入「取消喜欢名单」：平台同步（importItems）按这份名单跳过，云端仍喜欢的歌不会被加回。
      // 保留原条目的 sources / isrc / likedAt，名单页能看到它来自哪个平台、何时喜欢。
      // （从不曾 ♥ 的歌走 dislikes，不进这份名单；👎 掉一首已 ♥ 的歌则两处都记——见 setDislike）
      if (existed) {
        const { source: _scanHit, ...rest } = entry || {}
        data.removed[key] = { ...rest, key, artist, title, removedAt: Date.now() }
      }
      if (existed) await persist()
      // 取消 ♥ 不碰 👎：这首歌若还标着「不喜欢」，响应里如实回报 disliked:true（客户端据 res.disliked 决定 👎 按钮开态）
      return { key, liked: false, disliked: Boolean(data.dislikes[key]), trackId: resolvedId, inLibrary: Boolean(local), removed: existed }
    }

    // 喜欢与不喜欢互斥：置喜欢时清掉不喜欢标记；重新喜欢 = 移出取消喜欢名单（下次同步恢复合并来源）
    const clearedDislike = Boolean(data.dislikes[key])
    if (clearedDislike) delete data.dislikes[key]
    const wasRemoved = Boolean(data.removed[key])
    if (wasRemoved) delete data.removed[key]

    const extraSources = (() => {
      if (!input.sources || typeof input.sources !== 'object' || Array.isArray(input.sources)) return null
      const out = {}
      for (const p of ['netease', 'qq', 'qishui']) {
        const s = input.sources[p]
        const id = s && typeof s === 'object' ? s.id : null
        if (id != null && String(id).trim()) out[p] = { id: String(id).trim().slice(0, 64), likedAt: Date.now() }
      }
      return Object.keys(out).length ? out : null
    })()

    if (local) {
      if (!data.items[key]) data.items[key] = withIsrc({ key, artist, title, album, durationMs, likedAt: Date.now(), ...(extraSources ? { sources: extraSources } : {}) }, isrc)
      else if (extraSources) data.items[key].sources = { ...extraSources, ...(data.items[key].sources || {}) }
      await persist()
      return { key, liked: true, disliked: false, trackId: local.id, inLibrary: true, already: true }
    }

    // 不在曲库 → 喜欢才下载入库（需有效核实记录）
    const prevSources = data.items[key] && data.items[key].sources && typeof data.items[key].sources === 'object' ? data.items[key].sources : null
    const mergedSources = extraSources || prevSources ? { ...(extraSources || {}), ...(prevSources || {}) } : null
    const entry = withIsrc({ key, artist, title, album, durationMs, likedAt: Date.now(), ...(mergedSources ? { sources: mergedSources } : {}) }, isrc)
    data.items[key] = entry
    await persist()
    const v = input.verification
    if (!v) {
      return { key, liked: true, disliked: false, inLibrary: false, downloading: false, message: '已标记喜欢，但缺少联网核实记录，未能下载入库' }
    }
    const item = { artist, title, album: album || undefined, durationMs: durationMs || undefined, coverUrl: typeof input.coverUrl === 'string' ? input.coverUrl : undefined, verification: v }
    const verr = await download.core.checkVerification(item)
    if (verr) {
      return { key, liked: true, disliked: false, inLibrary: false, downloading: false, message: verr }
    }
    await download.archiveVerification(item)
    /* 管线正忙时并入队列（排在队尾），不再让用户「稍后重试」。 */
    const launchOne = download.enqueue ? (its) => download.enqueue(its).snapshot : download.start
    const snapshot = launchOne([item])
    return { key, liked: true, disliked: false, inLibrary: false, downloading: true, runId: snapshot.runId }
  }

  /** 设置/取消「不喜欢」。入参 {trackId} 或 {artist,title,...}；disliked 布尔。
   * 不喜欢绝不下载、绝不删文件；取消不喜欢（disliked=false）也不影响其他标记。
   * 不喜欢一首已 ♥ 的歌 = 顺带取消 ♥，并像取消喜欢一样记入「取消喜欢名单」（删文件入口在那份名单里）。 */
  async function setDislike(input = {}) {
    const { artist, title, album, durationMs, trackId } = await resolveInput(input)
    const disliked = input.disliked === true
    const key = likeKey(artist, title)
    const data = await load()
    const local = findInLibrary(key)
    const resolvedId = local ? local.id : (trackId || null)

    if (!disliked) {
      const existed = Boolean(data.dislikes[key])
      delete data.dislikes[key]
      if (existed) {
        await persist()
        await logTaste('undislike', { artist, title, trackId: resolvedId })
      }
      return { key, disliked: false, liked: Boolean(data.items[key]), trackId: resolvedId, inLibrary: Boolean(local) }
    }

    const clearedLike = Boolean(data.items[key])
    const entry = data.items[key]
    if (clearedLike) delete data.items[key]
    const newlyDisliked = !data.dislikes[key]
    if (newlyDisliked) {
      data.dislikes[key] = { key, artist, title, album, durationMs, dislikedAt: Date.now() }
    }
    // 二十五期：👎 一首已 ♥ 的歌 = 同时取消 ♥ → 与 set({liked:false}) 同口径记入「取消喜欢名单」
    // （保留 sources / isrc / likedAt）。删本地文件的入口只在这份名单里（客户端二次确认后才删），
    // 平台同步（importItems）先查 dislikes 再查 removed，两处都有也只是按「不喜欢」跳过，不会加回。
    if (clearedLike) {
      const { source: _scanHit, ...rest } = entry || {}
      data.removed[key] = { ...rest, key, artist, title, removedAt: Date.now() }
    }
    await persist()
    // 口味事件只在「新标记」时记一条：重复提交 disliked:true（双击 / 两处界面同时点）不刷新 👎 计数
    if (newlyDisliked) await logTaste('dislike', { artist, title, trackId: resolvedId })
    return { key, disliked: true, liked: false, clearedLike, removed: clearedLike, trackId: resolvedId, inLibrary: Boolean(local) }
  }

  /** 宽松键：仅用于导入去重（歌手分隔符 / feat. / 空白差异），不改变 likeKey 体系与既有数据。 */
  function looseKey(artist, title) {
    const norm = (s) => normalizeZh(String(s || ''))
      .replace(/\s*(\/|、|，|,|;|；|&|\+|feat\.?|ft\.?)\s*/gi, '/')
      .replace(/\s+/g, '')
      .trim()
    return `${norm(artist)}::${norm(title)}`
  }

  /**
   * 批量导入外部平台（QQ音乐 / 网易云）的喜欢列表——只打 ♥ 标记，绝不触发下载（导入 ≠ 自动入库）。
   * - 已在「不喜欢」里的曲跳过并计数（本地显式 👎 优先于平台旧喜欢）；
   * - 在「取消喜欢名单」里的曲同样跳过并计数（skippedRemoved）：本地取消过、云端仍喜欢的歌不加回；
   * - 同一曲多平台来源合并进同一条目的 sources（{ netease: {id, likedAt}, qq: {...} }）；
   * - 去重：先按 likeKey 精确命中，再按 looseKey 宽松命中，命中即视为「已在喜欢」只补来源。
   * tracks: [{ platformId, title, artist, album, durationMs, likedAt }]
   */
  async function importItems(source, tracks = []) {
    await library.ensureScanned()
    const data = await load()
    const looseItems = new Map()
    const looseDislikes = new Map()
    const looseRemoved = new Map()
    for (const key of Object.keys(data.items)) {
      const e = data.items[key]
      looseItems.set(looseKey(e.artist, e.title), key)
    }
    for (const key of Object.keys(data.dislikes)) {
      const e = data.dislikes[key]
      looseDislikes.set(looseKey(e.artist, e.title), key)
    }
    for (const key of Object.keys(data.removed)) {
      const e = data.removed[key]
      looseRemoved.set(looseKey(e.artist, e.title), key)
    }
    const now = Date.now()
    let added = 0
    let existed = 0
    let skippedDisliked = 0
    let skippedRemoved = 0
    for (const tr of Array.isArray(tracks) ? tracks : []) {
      const artist = typeof tr.artist === 'string' ? tr.artist.trim() : ''
      const title = typeof tr.title === 'string' ? tr.title.trim() : ''
      if (!artist || !title) continue
      const key = likeKey(artist, title)
      const lk = looseKey(artist, title)
      const itemKey = data.items[key] ? key : looseItems.get(lk)
      const src = {
        id: tr.platformId == null ? null : String(tr.platformId),
        likedAt: Number.isFinite(tr.likedAt) && tr.likedAt > 0 ? tr.likedAt : null,
      }
      if (!itemKey) {
        if (data.dislikes[key] || looseDislikes.has(lk)) { skippedDisliked++; continue }
        if (data.removed[key] || looseRemoved.has(lk)) { skippedRemoved++; continue }
        data.items[key] = {
          key, artist, title,
          album: typeof tr.album === 'string' && tr.album ? tr.album : null,
          durationMs: Number.isFinite(tr.durationMs) && tr.durationMs > 0 ? tr.durationMs : null,
          likedAt: src.likedAt || now,
          sources: { [source]: src },
        }
        if (normalizeIsrc(tr.isrc)) data.items[key].isrc = normalizeIsrc(tr.isrc)
        looseItems.set(lk, key)
        added++
      } else {
        const entry = data.items[itemKey]
        entry.sources = { ...(entry.sources || {}), [source]: src }
        /* 已在喜欢表却还挂着名单里（手动改过文件）→ 以喜欢表为准 */
        if (data.removed[itemKey]) { delete data.removed[itemKey]; looseRemoved.delete(lk) }
        /* 十九期：条目还没有 ISRC 而这次导入带来了（Apple Music 目录 / Spotify）→ 回填，供音源匹配用 */
        if (!entry.isrc && normalizeIsrc(tr.isrc)) entry.isrc = normalizeIsrc(tr.isrc)
        existed++
      }
    }
    await persist()
    return { source, added, existed, skippedDisliked, skippedRemoved }
  }

  /**
   * 十九期：撤销某平台的收藏关系（Apple Music 取消喜欢 / 断开连接）。只动 entry.sources[source]，
   * 其他平台的来源与本地 ♥ 一律保留；条目没有任何来源且是外部导入创建的（keys 在 createdKeys 里）才整条删除，
   * 且不进「取消喜欢名单」（那是用户在本地的显式决定，不该被远端状态写入）。
   * 返回 { source, unlinked, deleted, kept }。
   */
  async function removeSource(source, keys = [], createdKeys = []) {
    if (!source) return { source, unlinked: 0, deleted: 0, kept: 0 }
    const created = new Set(Array.isArray(createdKeys) ? createdKeys : [])
    const data = await load()
    let unlinked = 0
    let deleted = 0
    let kept = 0
    for (const raw of Array.isArray(keys) ? keys : []) {
      const key = String(raw || '')
      const entry = data.items[key]
      if (!entry || !entry.sources || !entry.sources[source]) continue
      delete entry.sources[source]
      unlinked++
      const others = Object.keys(entry.sources)
      if (others.length === 0 && !entry.source && created.has(key)) {
        delete data.items[key]
        deleted++
      } else {
        kept++
      }
    }
    if (unlinked) await persist()
    return { source, unlinked, deleted, kept }
  }

  function findForEntry(entry) {
    if (!entry) return null
    const direct = findInLibrary(entry.key)
    if (direct) return direct
    const hit = entry.source && entry.source.hit
    if (hit && hit.artist && hit.title) {
      return findInLibrary(likeKey(hit.artist, hit.title))
    }
    return null
  }

  function decorate(entry) {
    const local = findForEntry(entry)
    return {
      ...entry,
      trackId: local ? local.id : null,
      audioUrl: local ? local.audioUrl : null,
      coverUrl: local ? local.coverUrl : null,
      inLibrary: Boolean(local),
      /* 十三期：后台音源扫描结果（source-scan.js 写入）——found 带 hit（含 MusicBrainz 核实留档），none 为暂未找到 */
      source: entry.source && typeof entry.source === 'object' ? entry.source : null,
    }
  }

  /** 原始条目（不走 decorate）。 */
  async function get(key) {
    const data = await load()
    return data.items[key] || null
  }

  /** 十三期：写入后台音源扫描结果（status: 'found' | 'none'；found 带 hit）。 */
  async function setSource(key, source) {
    const data = await load()
    const entry = data.items[key]
    if (!entry) return false
    entry.source = source && typeof source === 'object' ? source : null
    await persist()
    return true
  }

  /** 还不在曲库里的喜欢条目 key（后台扫描 / 「入库 N 首」的候选）。 */
  async function missingKeys() {
    await library.ensureScanned()
    const data = await load()
    return Object.keys(data.items).filter((key) => !findForEntry(data.items[key]))
  }

  /** §3.16 在线歌直接播：要这首歌的平台播放 id。有条目就查（没有就按歌手 + 歌名到平台搜），
   * 搜到就写回该条目的 sources（下次不用再搜）。命中 → { platform, id }；没有 → null。 */
  async function playSource(key) {
    if (!platform || typeof platform.findSource !== 'function') return null
    const data = await load()
    /* 客户端传的 key 已是 likeKey 形态（normalizeZh 后的「歌手::歌名」）；
     * 条目缺失（只在取消喜欢名单里、或键写法有出入）时按 key 尾段的歌名直接搜平台。 */
    const parts = String(key).split('::')
    const fallback = { artist: parts.length === 2 ? parts[0] : null, title: parts[parts.length - 1] || '' }
    const hit = await platform.findSource(data.items[key] || fallback)
    if (!hit || !hit.platform || hit.id == null) return null
    const entry = data.items[key]
    if (entry) {
      const src = entry.sources && entry.sources[hit.platform]
      if (!(src && src.id != null && String(src.id).trim())) {
        entry.sources = { ...(entry.sources || {}), [hit.platform]: { id: String(hit.id), likedAt: entry.likedAt || Date.now() } }
        await persist()
      }
    }
    return hit
  }

  /** 某 key 是否已在曲库（宽松匹配同 decorate）。 */
  async function inLibrary(key) {
    await library.ensureScanned()
    if (findInLibrary(key)) return true
    const data = await load()
    return Boolean(data.items[key] && findForEntry(data.items[key]))
  }

  /** 喜欢列表：曲库内条目实时解析 trackId/audioUrl/coverUrl（前端可直接播）；removedCount 给设置页「取消喜欢名单」入口计数。 */
  async function list() {
    await library.ensureScanned()
    const data = await load()
    const out = Object.values(data.items).map(decorate)
    out.sort((a, b) => (b.likedAt ?? 0) - (a.likedAt ?? 0))
    return { items: out, total: out.length, removedCount: Object.keys(data.removed).length }
  }

  /** 不喜欢列表：同样实时解析曲库状态；不入库的条目 inLibrary=false。 */
  async function listDislikes() {
    await library.ensureScanned()
    const data = await load()
    const out = Object.values(data.dislikes).map(decorate)
    out.sort((a, b) => (b.dislikedAt ?? 0) - (a.dislikedAt ?? 0))
    return { items: out, total: out.length }
  }

  /** 取消喜欢名单：平台同步按它跳过；条目带 sources（来自哪个平台）与 removedAt，供名单页展示。 */
  async function listRemoved() {
    await library.ensureScanned()
    const data = await load()
    const out = Object.values(data.removed).map(decorate)
    out.sort((a, b) => (b.removedAt ?? 0) - (a.removedAt ?? 0))
    return { items: out, total: out.length }
  }

  /** 把一首歌移出取消喜欢名单（「忘记」）：下次平台同步会按云端状态重新加回；不改喜欢/不喜欢标记。 */
  async function forgetRemoved(input = {}) {
    const { artist, title, trackId } = await resolveInput(input)
    const key = likeKey(artist, title)
    const data = await load()
    const lk = looseKey(artist, title)
    const hit = data.removed[key] ? key : Object.keys(data.removed).find((k) => looseKey(data.removed[k].artist, data.removed[k].title) === lk)
    if (hit) delete data.removed[hit]
    if (hit) await persist()
    return { key, forgotten: Boolean(hit), trackId }
  }

  /** 统计卡用摘要（不返回全部条目，避免 stats 响应变大）。 */
  async function summary(limit = 10) {
    const { items, total } = await listDislikes()
    return {
      count: total,
      songs: items.slice(0, Math.max(0, limit)).map((e) => ({ title: e.title, artist: e.artist, dislikedAt: e.dislikedAt ?? null, inLibrary: e.inLibrary })),
    }
  }

  /** 按 key 查单个标记状态（渲染 ♥ 用）。 */
  async function statusOf(artist, title) {
    const data = await load()
    return data.items[likeKey(artist, title)] !== undefined
  }

  /** 同时返回喜欢/不喜欢状态（渲染 ♥/👎 用）；trackId 优先，其次 artist+title。 */
  async function tasteOf(input = {}) {
    let artist = typeof input.artist === 'string' ? input.artist.trim() : ''
    let title = typeof input.title === 'string' ? input.title.trim() : ''
    let trackId = typeof input.trackId === 'string' && ID_RE.test(input.trackId) ? input.trackId : null
    if (trackId) {
      const rec = library.getRecord(trackId)
      if (!rec) {
        const e = new Error('曲目不存在或尚未扫描，请先重新扫描'); e.status = 404; throw e
      }
      artist = rec.meta.artist || artist
      title = rec.meta.title || title
    }
    if (!artist || !title) {
      const e = new Error('缺少歌手名 artist 或歌名 title'); e.status = 400; throw e
    }
    const key = likeKey(artist, title)
    const data = await load()
    const local = findInLibrary(key)
    return {
      key,
      liked: data.items[key] !== undefined,
      disliked: data.dislikes[key] !== undefined,
      trackId: local ? local.id : (trackId || null),
      inLibrary: Boolean(local),
    }
  }

  /* §4.2：清数据时丢掉内存里的副本——不丢的话，下一次取消 ♥ 会把一首「已经不存在的喜欢」记进取消名单 */
  function forget() {
    cache = null
    looseIdx = { tracks: null, map: null }
  }

  return { set, setDislike, importItems, removeSource, list, listDislikes, listRemoved, forgetRemoved, summary, statusOf, tasteOf, file, get, setSource, missingKeys, inLibrary, playSource, forget }
}

export function registerLikesRoutes(webServer, { likes, logger, scan }) {
  const warn = (msg) => logger?.warn?.(msg)
  const sendJson = (res, status, value) => {
    const body = JSON.stringify(value)
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
    })
    res.end(body)
  }
  const readBody = (req, limit = 256 * 1024) => new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size > limit) { reject(new Error('请求体过大')); req.destroy() } else chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
  const readJsonBody = async (req, res) => {
    let body
    try {
      body = JSON.parse((await readBody(req)) || '{}')
    } catch {
      sendJson(res, 400, { error: '请求体不是合法 JSON' })
      return null
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      sendJson(res, 400, { error: '请求体必须是 JSON 对象' })
      return null
    }
    return body
  }
  const handle = async (res, fn, label) => {
    try {
      return sendJson(res, 200, await fn())
    } catch (err) {
      if (err.status) return sendJson(res, err.status, { error: err.message })
      warn(`dsh-music: ${label}错误: ${err.message}`)
      return sendJson(res, 500, { error: `${label}内部错误` })
    }
  }

  const disposers = []
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/library/like',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '方法不允许' })
      const body = await readJsonBody(req, res)
      if (!body) return
      return handle(res, () => likes.set(body), '喜欢服务')
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/library/likes',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '方法不允许' })
      return handle(res, async () => ({ ...(await likes.list()), scan: scan ? scan.status() : null }), '喜欢列表')
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/library/dislike',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '方法不允许' })
      const body = await readJsonBody(req, res)
      if (!body) return
      return handle(res, () => likes.setDislike(body), '不喜欢服务')
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/library/dislikes',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '方法不允许' })
      return handle(res, () => likes.listDislikes(), '不喜欢列表')
    },
  }))
  /* 取消喜欢名单（九期）：GET 列表；POST /removed/forget {trackId | artist,title} 移出名单（下次同步可再加回） */
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/library/removed',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '方法不允许' })
      return handle(res, () => likes.listRemoved(), '取消喜欢名单')
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/library/removed/forget',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '方法不允许' })
      const body = await readJsonBody(req, res)
      if (!body) return
      return handle(res, () => likes.forgetRemoved(body), '取消喜欢名单')
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/library/play-source',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '方法不允许' })
      const body = await readJsonBody(req, res)
      if (!body) return
      const key = String(body.key ?? '')
      if (!key) return sendJson(res, 400, { error: '缺少 key' })
      return handle(res, async () => {
        const hit = await likes.playSource(key)
        return hit ? { ...hit } : { found: false }
      }, '播放音源')
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/library/taste',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '方法不允许' })
      const url = new URL(req.url ?? '/', 'http://dsh-music.local')
      const query = {
        trackId: url.searchParams.get('trackId') ?? undefined,
        artist: url.searchParams.get('artist') ?? undefined,
        title: url.searchParams.get('title') ?? undefined,
      }
      return handle(res, () => likes.tasteOf(query), '口味状态')
    },
  }))
  return disposers
}
