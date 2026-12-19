/** 十九期：Apple Music 收藏 / 歌单同步编排（组合适配器）。
 *
 * 三条取数路径汇到同一个 applySnapshot()：
 *  - browser：用户在 music.apple.com 自己登录的页面里运行 dsh-music 给的书签脚本（方案 A），页面用自身 MusicKit 读数据，
 *             分批 POST 到本地 ingest 路由（一次性会话码 + Origin 校验 + CORS），脚本不接触任何凭证；跨 macOS/Windows/Linux；
 *  - native ：macOS Music.app（AppleScript 只读）读取本地已同步的 favorited 曲目与用户歌单（方案 D），可自动同步；
 *  - file   ：privacy.apple.com 导出或书签脚本导出的 JSON（方案 C），作为降级路径。
 *
 * 安全红线（见 docs/APPLE_MUSIC.md）：
 *  - 不完整的快照（complete=false）绝不触发移除；
 *  - 取消收藏只解除 apple 这一条来源关系，不碰其他平台的收藏与本地 ♥；
 *  - 认证失效 / 网络异常只记录 lastError，绝不改动已有数据。
 */
import { randomBytes } from 'node:crypto'
import { buildBookmarklet, pageScriptSource } from './providers/apple-bookmarklet.js'
import { parseAppleExportFile, selectFavoritesSource } from './providers/apple-import.js'
import { createAppleMusicNative, FAVORITE_PLAYLIST_NAMES, isFavoritePlaylistName } from './providers/apple-music-native.js'
import { likeKey } from './likes.js'
import { cleanText } from './providers/common.js'

const SOURCE = 'apple'
const SESSION_TTL_MS = 30 * 60 * 1000
/* 自动同步：启动后首次尝试 / 未成功时的重试间隔 / 距下次定时的最小间隔 */
const AUTO_BOOT_DELAY_MS = 15 * 1000
const AUTO_RETRY_MS = 10 * 60 * 1000
const AUTO_MIN_DELAY_MS = 60 * 1000
const DEFAULT_ALLOWED_ORIGINS = ['https://music.apple.com']
const REMOVED_PREVIEW = 10
const MAX_INGEST_BYTES = 48 * 1024 * 1024
const MAX_TRACKS = 200000

function httpError(message, status = 400, extra) {
  const err = new Error(message)
  err.status = status
  if (extra) Object.assign(err, extra)
  return err
}

function toMs(value) {
  if (value == null || value === '') return null
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null
  if (/^\d+$/.test(String(value))) return Number(value) > 0 ? Number(value) : null
  const t = Date.parse(String(value))
  return Number.isFinite(t) && t > 0 ? t : null
}

/** 规整一条外部曲目：补齐 artist（Music.app 里无标签的本地曲目 artist 为空，importItems 会跳过）、时长、日期。 */
function normalizeTrack(tr, position) {
  const title = cleanText(tr && tr.title, 300)
  if (!title) return null
  const artist = cleanText(tr && tr.artist, 300) || '未知歌手'
  const durationMs = Number.isFinite(tr.durationMs) && tr.durationMs > 0 ? Math.round(tr.durationMs) : null
  const out = {
    platformId: tr.platformId == null || tr.platformId === '' ? null : String(tr.platformId),
    catalogId: tr.catalogId ? String(tr.catalogId) : null,
    title, artist,
    album: cleanText(tr.album, 300) || null,
    durationMs,
    likedAt: toMs(tr.likedAt),
    isrc: typeof tr.isrc === 'string' && tr.isrc ? tr.isrc : undefined,
    artwork: typeof tr.artwork === 'string' && tr.artwork ? tr.artwork : null,
    url: typeof tr.url === 'string' && tr.url ? tr.url : null,
  }
  if (position != null) out.position = position
  return out
}

function fingerprintPlaylist(pl) {
  const ids = (pl.tracks || []).map((t) => t.platformId || likeKey(t.artist, t.title)).join('\u0001')
  return ids.length + ':' + simpleHash(ids + '\u0002' + (pl.name || ''))
}

function simpleHash(str) {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) }
  return (h >>> 0).toString(36)
}

function normalizePlaylist(pl, index) {
  if (!pl || typeof pl !== 'object') return null
  const name = cleanText(pl.name, 200) || '未命名歌单'
  const tracks = (Array.isArray(pl.tracks) ? pl.tracks : []).map((t, i) => normalizeTrack(t, t && t.position != null ? Number(t.position) : i + 1)).filter(Boolean)
  const id = pl.id ? String(pl.id) : 'name:' + name
  return {
    id,
    name,
    description: cleanText(pl.description, 1000) || null,
    favorite: pl.favorite === true || isFavoritePlaylistName(name),
    kind: pl.kind || (pl.favorite === true || isFavoritePlaylistName(name) ? 'favorites' : 'user'),
    complete: pl.complete !== false,
    count: tracks.length,
    tracks,
  }
}

/**
 * @param {{ likes: object, storage: object, logger?: {warn: Function}, native?: object, onImported?: Function,
 *           now?: Function, autoSyncHours?: number, allowedOrigins?: string[], allowNoOrigin?: boolean }} params
 */
export function createAppleSync(params) {
  const { likes, storage, logger, onImported } = params
  if (!likes || !storage) throw new Error('createAppleSync 需要 likes 与 storage')
  const now = params.now || (() => Date.now())
  const autoSyncHours = Number.isFinite(params.autoSyncHours) ? params.autoSyncHours : 6
  /* 自动同步定时器可注入（测试用假时钟）；默认走全局 setTimeout */
  const timers = params.timers && typeof params.timers.setTimeout === 'function' ? params.timers : null
  const setTimer = timers ? timers.setTimeout : setTimeout
  const clearTimer = timers && typeof timers.clearTimeout === 'function' ? timers.clearTimeout : clearTimeout
  const allowedOrigins = new Set((Array.isArray(params.allowedOrigins) && params.allowedOrigins.length ? params.allowedOrigins : DEFAULT_ALLOWED_ORIGINS).map((o) => String(o).replace(/\/+$/, '')))
  const allowNoOrigin = params.allowNoOrigin === true
  const warn = (msg) => logger?.warn?.(msg)
  const native = params.native || createAppleMusicNative({ logger })
  const dir = () => `${storage.dataDir}/apple-music`
  const stateFile = () => `${dir()}/sync.json`
  const playlistsFile = () => `${dir()}/playlists.json`

  let stateCache = null
  let busy = false
  let disposed = false
  let timer = null
  let autoRetrying = false
  let nativeStatusCache = null
  let exportToken = null
  let autoImport = null
  /* 桥接窗口监听器（main.js 挂的 providers/apple-bridge.js）：在听时长期书签里嵌桥页地址，脚本先走桥、再回退下载 */
  let bridge = null
  const bridgePageUrl = () => {
    try { return bridge && typeof bridge.status === 'function' && bridge.status().enabled && typeof bridge.pageUrl === 'function' ? bridge.pageUrl() : null } catch { return null }
  }
  const sessions = new Map()

  const emptyState = () => ({
    v: 1,
    exportToken: null,
    favorites: { ids: [], known: {}, createdKeys: [], lastSyncAt: null, lastResult: null, lastError: null, source: null, complete: false },
    playlists: { ids: [], known: {}, lastSyncAt: null, lastResult: null, lastError: null },
  })

  async function loadState() {
    if (stateCache) return stateCache
    const saved = await storage.readJson(stateFile(), null)
    const base = emptyState()
    if (saved && typeof saved === 'object') {
      for (const section of ['favorites', 'playlists']) {
        if (saved[section] && typeof saved[section] === 'object') base[section] = { ...base[section], ...saved[section] }
      }
      if (typeof saved.exportToken === 'string' && saved.exportToken) base.exportToken = saved.exportToken
    }
    /* createSession 可能先于 loadState 跑（面板一打开就预热书签）：以内存里已发出的 token 为准，别被旧文件盖掉 */
    if (exportToken) base.exportToken = exportToken
    exportToken = base.exportToken
    stateCache = base
    return base
  }

  /* 导出令牌：书签脚本把它写进下载的 JSON，本机只自动导入带正确令牌的文件——
   * 防止任意网页诱导浏览器下载一个同名文件就把 ♥ 列表改掉（手动「导入文件」不验令牌，因为那是用户亲手选的）。
   * 首次需要时生成并异步落盘到 sync.json；不是秘密（apple 页面里的脚本能看到），只用于证明「文件是本机书签导出的」。 */
  function ensureExportToken() {
    if (!exportToken) {
      exportToken = randomBytes(12).toString('base64url')
      loadState().then((st) => { st.exportToken = exportToken; return persistState() }).catch((err) => warn(`dsh-music: 写 apple-music 导出令牌失败: ${err.message}`))
    }
    return exportToken
  }

  function persistState() {
    // 同路径串行与失败隔离在 storage.writeJson 内部（withLock）
    return storage.writeJson(stateFile(), stateCache)
      .catch((err) => warn(`dsh-music: 写 apple-music/sync.json 失败: ${err.message}`))
  }

  async function readPlaylists() {
    const saved = await storage.readJson(playlistsFile(), null)
    return saved && typeof saved === 'object' && Array.isArray(saved.playlists) ? saved : { v: 1, syncedAt: null, playlists: [] }
  }

  // ---------- 会话（书签脚本 ↔ 本地） ----------
  function pruneSessions() {
    const t = now()
    for (const [code, s] of sessions) if (s.expiresAt < t || (s.doneAt && now() - s.doneAt > 10 * 60 * 1000)) sessions.delete(code)
  }

  /* bookmarkOnly：只拿长期书签、不建会话（面板打开时预热用，不占 30 分钟会话表）。
   * 长期书签带导出令牌：apple 页面的 CSP（connect-src 只放行 *.apple.com）会拦掉页内 fetch，
   * 带令牌的脚本不再尝试连本机，直接走「下载文件 + 本机监视下载目录自动导入」，令牌让本机敢自动导入。
   * 带会话码的一次性脚本不带令牌，维持旧行为（先试页内 fetch 分批回传，连不上再下载、需手动导入）——
   * 既给老书签 / 测试留一条真实回传路径，也不让一个 30 分钟就过期的会话把令牌模式绑死。 */
  function createSession({ kind = 'all', origin, bookmarkOnly = false } = {}) {
    if (!['all', 'favorites', 'playlists'].includes(kind)) throw httpError('kind 只能是 all / favorites / playlists', 400)
    pruneSessions()
    const base = String(origin || '').replace(/\/+$/, '')
    const token = bookmarkOnly ? ensureExportToken() : ''
    const cfg = { origin: base, kind, favoritesNames: FAVORITE_PLAYLIST_NAMES, token }
    /* 长期书签在令牌模式下不连 DSH 的端口（DSH 每次启动端口都会变）——真正与实例无关、永久有效。
     * 桥接窗口监听器（插件自己的固定回环端口）在听时，把桥页地址（含令牌）嵌进书签：脚本先 window.open 桥页、postMessage 回传，
     * 弹窗被拦 / 桥没响应再退回下载。端口固定所以书签仍长期有效；端口变了或没在听，老书签照旧走下载，不用重拖。 */
    if (bookmarkOnly) {
      const cfgB = { ...cfg, session: '', origin: '', bridge: bridgePageUrl() || '' }
      return { session: null, kind, origin: base, expiresAt: null, bookmark: buildBookmarklet(cfgB), token, source: null, bridge: bridgePageUrl() ? bridge.status() : null }
    }
    const code = randomBytes(16).toString('hex')
    const session = { code, kind, origin: base, createdAt: now(), expiresAt: now() + SESSION_TTL_MS, favorites: new Map(), playlists: [], progress: { favorites: null, playlists: null }, doneAt: null, error: null, result: null, batches: 0 }
    sessions.set(code, session)
    const script = buildBookmarklet({ ...cfg, session: code })
    /* bookmark：无会话码的长期书签——脚本在页面里先向本机申请新会话（/session 允许 music.apple.com 跨源），再用它回传 */
    const bookmark = buildBookmarklet({ ...cfg, session: '' })
    return { session: code, kind, origin: base, expiresAt: session.expiresAt, script, copy: script, bookmark, source: pageScriptSource({ ...cfg, session: code, collect: false }) }
  }

  function checkOrigin(reqOrigin) {
    if (reqOrigin) {
      const o = String(reqOrigin).replace(/\/+$/, '')
      if (!allowedOrigins.has(o)) throw httpError('来源不被允许：' + o, 403, { code: 'EORIGIN' })
      return o
    }
    if (!allowNoOrigin) throw httpError('缺少 Origin', 403, { code: 'EORIGIN' })
    return null
  }

  /** 书签脚本的分批回传（由路由层调用，已校验 Origin）。 */
  async function ingest(message, meta = {}) {
    const code = typeof message?.session === 'string' ? message.session : ''
    pruneSessions()
    const session = code ? sessions.get(code) : null
    if (!session) throw httpError('会话无效或已过期，请在 dsh-music 里重新生成脚本', 401, { code: 'ESESSION' })
    if (session.expiresAt < now()) { sessions.delete(code); throw httpError('会话已过期', 401, { code: 'ESESSION' }) }
    const type = message.type
    if (type === 'progress') {
      session.progress[message.kind] = { loaded: Number(message.loaded) || 0, total: message.total == null ? null : Number(message.total) || 0, at: now() }
      return { ok: true }
    }
    if (type === 'error') {
      session.error = cleanText(message.message, 300) || 'unknown'
      const st = await loadState()
      st.favorites.lastError = { at: now(), message: session.error === 'unauthorized' ? 'Apple Music 未登录或登录已过期' : '网页脚本失败：' + session.error, source: 'browser' }
      await persistState()
      return { ok: true, error: session.error }
    }
    if (type === 'batch') {
      const items = Array.isArray(message.items) ? message.items : []
      const from = Math.max(0, Number(message.from) || 0)
      if (message.kind === 'favorites') {
        if (session.favorites.size + items.length > MAX_TRACKS) throw httpError('收藏数量超出上限', 413, { code: 'ETOOLARGE' })
        items.forEach((t, i) => session.favorites.set(from + i, t))
      } else if (message.kind === 'playlists') {
        items.forEach((p, i) => { session.playlists[from + i] = p })
      } else throw httpError('未知的批次类型', 400)
      session.batches++
      return { ok: true, received: session.favorites.size }
    }
    if (type === 'done') {
      const favMeta = (message.meta && message.meta.favorites) || {}
      const tracks = [...session.favorites.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1])
      const favorites = { playlist: favMeta.id ? { id: String(favMeta.id), name: favMeta.name || '' } : null, complete: favMeta.complete === true, count: Number(favMeta.count) || tracks.length, tracks, note: favMeta.note || null }
      const playlists = session.playlists.filter(Boolean).map(normalizePlaylist).filter(Boolean)
      const result = await applySnapshot({ source: 'browser', favorites, playlists, storefront: message.meta && message.meta.storefront })
      session.doneAt = now()
      session.result = result
      return result
    }
    throw httpError('未知的消息类型', 400)
  }

  // ---------- 核心：应用一份快照 ----------
  /**
   * @param {{ source: 'browser'|'native'|'file', favorites: {playlist?, complete, count, tracks}|null, playlists: object[], storefront?: string|null, note?: string|null }} snapshot
   */
  async function applySnapshot(snapshot) {
    const st = await loadState()
    const startedAt = now()
    const result = { provider: SOURCE, source: snapshot.source, at: startedAt, durationMs: 0, storefront: snapshot.storefront || null }
    const tracks = snapshot.favorites && Array.isArray(snapshot.favorites.tracks) ? snapshot.favorites.tracks : []
    const complete = !!(snapshot.favorites && snapshot.favorites.complete && tracks.length >= (Number(snapshot.favorites.count) || tracks.length))

    /* 1. 收藏：先算差分再导入（导入会改 likes，差分必须基于导入前的 known） */
    const prevFav = st.favorites
    const normalized = tracks.map((t) => normalizeTrack(t, null)).filter(Boolean)
    if (normalized.length > MAX_TRACKS) throw httpError('收藏数量超出上限', 413, { code: 'ETOOLARGE' })
    const known = {}
    const ids = []
    const seen = new Set()
    const deduped = []
    for (const tr of normalized) {
      const key = likeKey(tr.artist, tr.title)
      if (seen.has(key)) continue // 同一首在「喜爱的歌曲」里出现两次（不同版本以歌手+歌名无法区分时）只取第一条
      seen.add(key)
      const id = tr.platformId || key
      known[id] = { key, title: tr.title, artist: tr.artist }
      ids.push(id)
      deduped.push(tr)
    }
    /* 新出现的 id 若在本地 ♥ 表里还不存在 → 这次导入会新建条目，记入 createdKeys（将来取消收藏时才允许整条删除） */
    const createdKeys = new Set(Array.isArray(prevFav.createdKeys) ? prevFav.createdKeys : [])
    for (const id of ids) if (!(id in prevFav.known)) {
      const k = known[id].key
      if (!(await likes.get(k))) createdKeys.add(k)
    }
    const removedKnown = prevFav.ids.filter((id) => !(id in known)).map((id) => prevFav.known[id]).filter(Boolean)
    const merged = await likes.importItems(SOURCE, deduped)
    let unlinked = { unlinked: 0, deleted: 0, kept: 0 }
    if (complete && removedKnown.length) {
      unlinked = await likes.removeSource(SOURCE, removedKnown.map((r) => r.key), [...createdKeys])
      for (const r of removedKnown) createdKeys.delete(r.key)
    }
    if (merged.added > 0 && typeof onImported === 'function') {
      try { onImported({ provider: SOURCE, added: merged.added }) } catch (err) { warn(`dsh-music: Apple 导入后扫描触发失败: ${err.message}`) }
    }
    result.total = deduped.length
    result.added = merged.added
    result.existed = merged.existed
    result.skippedDisliked = merged.skippedDisliked
    result.skippedRemoved = merged.skippedRemoved
    result.removed = complete ? removedKnown.length : 0
    result.removedItems = (complete ? removedKnown : []).slice(0, REMOVED_PREVIEW).map((r) => ({ title: r.title, artist: r.artist }))
    result.unlinked = unlinked.unlinked
    result.deleted = unlinked.deleted
    result.complete = complete
    result.playlistName = snapshot.favorites && snapshot.favorites.playlist ? cleanText(snapshot.favorites.playlist.name, 100) : null
    result.note = (snapshot.favorites && snapshot.favorites.note) || snapshot.note || null
    /* 不完整快照（CSV 导出 / 网页未找全「喜爱的歌曲」）只做增量：之前记住的 id/known 必须保留，
     * 否则这些歌会从差分状态里消失——以后再取消喜欢也解绑不掉，而下一次完整同步反而会误解绑这次导入的歌。 */
    let nextIds = ids, nextKnown = known
    if (!complete) {
      const prevKnown = prevFav.known && typeof prevFav.known === 'object' ? prevFav.known : {}
      nextKnown = { ...prevKnown, ...known }
      nextIds = [...(Array.isArray(prevFav.ids) ? prevFav.ids.filter((id) => !(id in known)) : []), ...ids]
    }
    st.favorites = { ids: nextIds, known: nextKnown, createdKeys: [...createdKeys], lastSyncAt: now(), lastResult: result, lastError: null, source: snapshot.source, complete }

    /* 2. 歌单：全量快照（按 id 比对新增 / 变更 / 移除） */
    const incoming = (Array.isArray(snapshot.playlists) ? snapshot.playlists : []).map(normalizePlaylist).filter(Boolean)
    const playlistsComplete = incoming.length > 0 && incoming.every((p) => p.complete !== false)
    const saved = await readPlaylists()
    const prevById = new Map((saved.playlists || []).map((p) => [p.id, p]))
    const addedPl = []
    const updatedPl = []
    const kept = []
    const seenIds = new Set()
    for (const pl of incoming) {
      seenIds.add(pl.id)
      const fp = fingerprintPlaylist(pl)
      const prev = prevById.get(pl.id)
      const record = { ...pl, fingerprint: fp, syncedAt: startedAt, addedAt: prev ? prev.addedAt || startedAt : startedAt, modifiedAt: !prev || prev.fingerprint !== fp ? startedAt : prev.modifiedAt || startedAt }
      if (!prev) { addedPl.push(pl.name); kept.push(record) } else if (prev.fingerprint !== fp) { updatedPl.push(pl.name); kept.push(record) } else kept.push(record)
    }
    const removedPl = playlistsComplete ? (saved.playlists || []).filter((p) => !seenIds.has(p.id)).map((p) => p.name) : []
    if (incoming.length || playlistsComplete) {
      if (!playlistsComplete) {
        // 不完整：保留远端没出现的旧歌单，避免误删
        for (const p of saved.playlists || []) if (!seenIds.has(p.id)) kept.push(p)
      }
      saved.playlists = kept
      saved.syncedAt = startedAt
      saved.source = snapshot.source
      await storage.writeJson(playlistsFile(), saved)
    }
    result.playlists = { total: kept.length, synced: incoming.length, added: addedPl.length, updated: updatedPl.length, removed: removedPl.length, addedItems: addedPl.slice(0, REMOVED_PREVIEW), updatedItems: updatedPl.slice(0, REMOVED_PREVIEW), removedItems: removedPl.slice(0, REMOVED_PREVIEW), complete: playlistsComplete }
    st.playlists = { ids: kept.map((p) => p.id), known: Object.fromEntries(kept.map((p) => [p.id, { name: p.name, count: p.count, fingerprint: p.fingerprint }])), lastSyncAt: incoming.length || playlistsComplete ? now() : st.playlists.lastSyncAt, lastResult: result.playlists, lastError: null }
    result.durationMs = now() - startedAt
    await persistState()
    return result
  }

  // ---------- 三条路径 ----------
  async function syncNative(options = {}) {
    if (!native.supported) throw httpError('当前平台没有 Apple Music 原生适配器，请使用网页脚本或文件导入', 400, { code: 'EUNSUPPORTED' })
    const status = await native.status()
    if (!status.running) {
      if (options.launch) await launchMusic()
      const again = await native.status()
      if (!again.running) throw httpError('Music.app 没有运行：请打开 Music.app（已登录 Apple Music）后重试', 409, { code: 'EMUSICNOTRUNNING' })
    }
    const fav = await native.favorites()
    let playlists = []
    let playlistsError = null
    try {
      const pl = await native.playlists()
      playlists = pl.playlists
    } catch (err) {
      playlistsError = err.message
      warn('dsh-music: apple native playlists failed: ' + err.message)
    }
    const snapshot = { source: 'native', favorites: { playlist: { id: 'native:favorited', name: 'Music.app · 喜爱的歌曲' }, complete: true, count: fav.count, tracks: fav.tracks }, playlists }
    const result = await applySnapshot(snapshot)
    if (playlistsError) result.playlistsError = playlistsError
    return result
  }

  async function launchMusic() {
    const { spawn } = await import('node:child_process')
    await new Promise((resolve) => {
      const child = spawn('open', ['-g', '-j', '-a', 'Music'], { stdio: 'ignore' })
      child.on('error', () => resolve())
      child.on('close', () => resolve())
      setTimeout(resolve, 3000)
    })
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 700))
      const s = await native.status()
      if (s.running) return true
    }
    return false
  }

  async function importFiles(files) {
    const list = (Array.isArray(files) ? files : [files]).filter((f) => f && typeof f.content === 'string')
    if (!list.length) throw httpError('没有可导入的文件内容', 400)
    const parsed = []
    const errors = []
    for (const f of list) {
      try { parsed.push(parseAppleExportFile(f.name || 'export', f.content)) } catch (err) { errors.push({ file: f.name || 'export', message: err.message }) }
    }
    const chosen = selectFavoritesSource(parsed)
    if (!chosen.favorites) {
      const reason = errors.length ? errors.map((e) => e.file + '：' + e.message).join('；') : (parsed.map((p) => p.warnings.join('；')).filter(Boolean).join('；') || '没有识别到收藏数据')
      throw httpError('导入失败：' + reason, 400, { code: 'ENOFAVORITES', errors, rejected: chosen.rejected.map((p) => ({ file: p.file, reason: p.reason, warnings: p.warnings })) })
    }
    const result = await applySnapshot({ source: 'file', favorites: chosen.favorites, playlists: chosen.playlists, note: chosen.favorites.note })
    result.files = parsed.map((p) => ({ file: p.file, accepted: p.accepted, favorites: p.favorites ? p.favorites.count : 0, playlists: (p.playlists || []).length, warnings: p.warnings }))
    result.rejected = chosen.rejected.map((p) => ({ file: p.file, reason: p.reason, warnings: p.warnings }))
    result.errors = errors
    return result
  }

  // ---------- 编排 ----------
  async function run(kind, options = {}) {
    if (busy) throw httpError('Apple Music 同步已在进行中，请稍候', 409, { code: 'EBUSY' })
    busy = true
    try {
      let result
      if (kind === 'native') result = await syncNative(options)
      else if (kind === 'file') result = await importFiles(options.files)
      else throw httpError('未知同步方式', 400)
      return result
    } catch (err) {
      const st = await loadState()
      st.favorites.lastError = { at: now(), message: err.message, source: kind, code: err.code || null }
      await persistState()
      throw err
    } finally {
      busy = false
    }
  }

  /** 自动同步：只在 macOS 且 Music.app 正在运行时静默执行；任何失败只记日志。 */
  async function refresh(options = {}) {
    if (!native.supported) return { skipped: 'unsupported' }
    const status = await native.status()
    if (!status.running) return { skipped: 'not-running' }
    if (busy) return { skipped: 'busy' }
    const result = await run('native')
    if (options.schedule !== false) schedule()
    return result
  }

  /* 自动同步节奏（目标：macOS 用户零操作）
   *  - 从未同步过、或距上次成功同步已超过 autoSyncHours：启动后 15 s 就试一次；
   *  - 那一次没成功（Music.app 没开 / 忙 / 报错）：之后每 10 分钟再试，直到成功为止——只在启动后这段时间，不是常驻轮询；
   *  - 成功过后：按「上次成功 + autoSyncHours」定时，刷新页 / 重启都不会清零。 */
  function schedule() {
    clearTimer(timer)
    timer = null
    if (disposed || !autoSyncHours || autoSyncHours <= 0) return
    const interval = autoSyncHours * 3600 * 1000
    const arm = (delay) => {
      timer = setTimer(() => {
        timer = null
        refresh({ schedule: false })
          .then((r) => { autoRetrying = r && typeof r.total === 'number' ? false : true; schedule() })
          .catch((err) => { autoRetrying = true; warn('dsh-music: apple auto sync failed: ' + err.message); schedule() })
      }, delay)
      timer.unref?.()
    }
    loadState()
      .then((st) => {
        if (disposed || timer) return
        const lastSyncAt = st && st.favorites && st.favorites.lastSyncAt ? st.favorites.lastSyncAt : 0
        const since = lastSyncAt ? now() - lastSyncAt : Infinity
        if (since >= interval) arm(autoRetrying ? AUTO_RETRY_MS : AUTO_BOOT_DELAY_MS)
        else arm(Math.max(AUTO_MIN_DELAY_MS, interval - since))
      })
      .catch((err) => warn('dsh-music: apple auto sync schedule failed: ' + err.message))
  }

  /* 下载目录监视器（main.js 挂的）把自己的状态登记进来，面板据此提示「导出后会自动导入」 */
  function setAutoImport(info) { autoImport = info || null }

  /* 桥接窗口监听器登记：status() 报给面板（不含令牌），createSession 据此决定书签里嵌不嵌桥页地址 */
  function setBridge(info) { bridge = info || null }
  function bridgeStatus() {
    let st = null
    try { st = bridge && typeof bridge.status === 'function' ? bridge.status() : null } catch { st = null }
    if (!st) return null
    return { enabled: !!st.enabled, port: st.port || null, host: st.host || null, url: st.enabled ? st.url : null, error: st.error || null }
  }

  async function status() {
    const st = await loadState()
    pruneSessions()
    const session = sessions.size ? [...sessions.values()].find((s) => !s.doneAt && !s.error) || null : null
    /* native.status() 要起 osascript：客户端轮询期间每 1.5s 一次，缓存 5s 避免抖动 */
    if (!nativeStatusCache || now() - nativeStatusCache.at > 5000) {
      let value = { supported: false, running: false }
      try { value = await native.status() } catch (err) { value = { supported: native.supported, running: false, error: err.message } }
      nativeStatusCache = { at: now(), value }
    }
    const nativeStatus = nativeStatusCache.value
    const saved = await readPlaylists()
    const f = st.favorites
    return {
      enabled: true,
      provider: SOURCE,
      platform: process.platform,
      busy,
      autoSyncHours,
      autoImport,
      bridge: bridgeStatus(),
      native: nativeStatus,
      session: session ? { kind: session.kind, createdAt: session.createdAt, expiresAt: session.expiresAt, batches: session.batches, received: session.favorites.size, progress: session.progress } : null,
      favorites: { knownCount: f.ids.length, lastSyncAt: f.lastSyncAt, lastResult: f.lastResult, lastError: f.lastError, source: f.source, complete: f.complete },
      playlists: { count: (saved.playlists || []).length, trackCount: (saved.playlists || []).reduce((n, p) => n + (p.count || 0), 0), lastSyncAt: st.playlists.lastSyncAt, lastResult: st.playlists.lastResult, syncedAt: saved.syncedAt || null },
    }
  }

  async function getPlaylists() {
    const saved = await readPlaylists()
    return { syncedAt: saved.syncedAt || null, source: saved.source || null, playlists: saved.playlists || [] }
  }

  async function clearCache() {
    const st = await loadState()
    await storage.writeJson(playlistsFile(), { v: 1, syncedAt: null, playlists: [] })
    st.playlists = { ids: [], known: {}, lastSyncAt: null, lastResult: null, lastError: null }
    await persistState()
    return { ok: true }
  }

  /** 断开：清会话、差分状态、歌单缓存，并解除全部 apple 来源关系；
   *  本地 ♥ 本身与其他平台的来源关系不动（已导入的歌仍留在喜欢列表，可在那里手动取消）。 */
  async function disconnect() {
    sessions.clear()
    stateCache = emptyState()
    let unlinked = 0
    try {
      const all = (await likes.list()).items || []
      const keys = all.filter((e) => e && e.sources && e.sources[SOURCE]).map((e) => e.key)
      unlinked = (await likes.removeSource(SOURCE, keys, [])).unlinked
    } catch (err) { warn(`dsh-music: apple disconnect 解除来源关系失败: ${err.message}`) }
    await persistState()
    await storage.writeJson(playlistsFile(), { v: 1, syncedAt: null, playlists: [] })
    nativeStatusCache = null
    return { ok: true, unlinked }
  }

  /* §4.2：清数据前问「导入 / 同步在不在跑」 */
  function isBusy() {
    return busy
  }

  /** 清「登录与账号」用：丢掉内存里的快照和没走完的导入会话。调用方先确认不忙；磁盘文件由调用方删。
   * 不调 disconnect()——那会解除 ♥ 的 apple 来源关系，♥ 是用户的数据，不在这一类里。 */
  async function forget() {
    await storage.settled?.(stateFile())
    await storage.settled?.(playlistsFile())
    sessions.clear()
    stateCache = null
    nativeStatusCache = null
    exportToken = null
  }

  schedule()
  return { SOURCE, native, status, createSession, ingest, checkOrigin, syncNative, importFiles, applySnapshot, run, refresh, getPlaylists, clearCache, disconnect, setAutoImport, setBridge, exportToken: () => ensureExportToken(), isBusy, forget, stateFile, playlistsFile, dispose() { disposed = true; clearTimer(timer); sessions.clear() } }
}

/** HTTP 路由。ingest 路由单独处理 CORS / OPTIONS / Origin 校验（书签脚本来自 https://music.apple.com）。 */
export function registerAppleSyncRoutes(webServer, { appleSync, logger }) {
  const warn = (msg) => logger?.warn?.(msg)
  const disposers = []
  const json = (res, status, value, extraHeaders) => {
    if (status === 204) { res.writeHead(204, extraHeaders || {}); res.end(); return }
    const body = JSON.stringify(value)
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store', ...(extraHeaders || {}) })
    res.end(body)
  }
  /* 超限：立刻 reject 让路由回 413，但不要 destroy socket——那样客户端只会看到 EPIPE / "Failed to fetch"，
   * 永远收不到 413。剩余请求体继续读走丢掉（只丢不存），连接按 keep-alive 正常收尾；实测 undici 能拿到 413。 */
  const readBody = (req, limit) => new Promise((resolve, reject) => {
    let size = 0, overflowed = false
    const chunks = []
    req.on('data', (c) => {
      if (overflowed) return
      size += c.length
      if (size > limit) { overflowed = true; chunks.length = 0; reject(httpError('请求体过大', 413)); return }
      chunks.push(c)
    })
    req.on('end', () => { if (!overflowed) resolve(Buffer.concat(chunks).toString('utf8')) })
    req.on('error', (err) => { if (!overflowed) reject(err) })
  })
  /* 路由层统一的错误响应体：message + code，再把 httpError 附带的明细（rejected / errors）带给客户端 */
  const errorPayload = (err) => ({ error: err && err.message || '内部错误', code: err && err.code || null, ...(err && (err.rejected || err.errors) ? { rejected: err.rejected || [], errors: err.errors || [] } : {}) })
  const handle = (fn) => async (req, res) => {
    try {
      const value = await fn(req, res)
      if (value !== undefined) json(res, 200, value)
    } catch (err) {
      if (err && err.code === 'EORIGIN') { json(res, 403, { error: err.message }); return }
      const status = err && err.status ? err.status : 500
      if (status >= 500) warn(`dsh-music: apple-music route error: ${err && err.stack || err}`)
      if (!res.headersSent) json(res, status, errorPayload(err))
      else res.end()
    }
  }
  const route = (method, path, fn) => webServer.register({
    kind: 'exact', path, handler: async (req, res) => {
      if (req.method !== method) { json(res, 405, { error: 'method not allowed' }); return }
      return fn(req, res)
    },
  })
  const parseJson = async (req, limit = 1024 * 1024) => {
    const body = await readBody(req, limit)
    if (!body.trim()) return {}
    try { return JSON.parse(body) } catch { throw httpError('JSON 解析失败', 400) }
  }

  // 书签脚本相关路由：跨源（music.apple.com → 127.0.0.1），需要 CORS + Private Network Access 头
  /* 只回显已经放行的 Origin（白名单跨源 / 面板同源）；无 Origin 的本机调用不带 CORS 头（ACAO 回显一个请求没发的 Origin 是错的） */
  const corsHeaders = (origin) => (origin ? {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-allow-private-network': 'true',
    'access-control-max-age': '600',
    vary: 'Origin',
  } : { vary: 'Origin' })
  /* 面板同源调用：网页版 DSH 的面板与宿主同一个来源（http://127.0.0.1:<端口>），浏览器对同源 POST 也会带 Origin，
   * 值就是这个宿主自己的来源——它不是 music.apple.com 白名单（默认 allowedOrigins）里的来源，但确实是宿主自己的页面。
   * 判法与 data-map 的清数据门一致：http(s) 且 Origin 的 host 等于本次请求的 Host 才是自己人；其它回环端口 / 外站仍交回白名单。
   * 桌面版 dsh-app://app 的请求经协议转发时 Origin 已被摘掉，仍走无 Origin 那条路。
   * （0.8.16 起这里以为同源 POST 不带 Origin，网页版 DSH 里点「生成脚本」就 403 EORIGIN。） */
  const isOwnHostOrigin = (req, origin) => {
    if (!origin) return false
    try {
      const url = new URL(origin)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
      return url.host === String(req.headers?.host ?? '').toLowerCase()
    } catch {
      return false
    }
  }
  // allowNoOrigin：面板自己的同源调用（桌面版 / 不带 Origin 的调用不带 Origin 也放行——它不可能是跨站页面）；
  // 网页版面板的同源 POST 带着宿主自己的 Origin，由 isOwnHostOrigin 放行。
  // ingest 不放行：跨源 POST 浏览器必带 Origin，缺 Origin 说明不是页面脚本发来的。
  const corsRoute = (method, path, fn, { allowNoOrigin = false } = {}) => webServer.register({
    kind: 'exact', path, handler: async (req, res) => {
      const origin = req.headers.origin ? String(req.headers.origin).replace(/\/+$/, '') : null
      const own = isOwnHostOrigin(req, origin)
      const check = () => { if (!own && (origin || !allowNoOrigin)) appleSync.checkOrigin(origin) }
      if (req.method === 'OPTIONS') {
        // Origin 不在白名单：拒绝且不回 Access-Control-Allow-Origin（浏览器会拦下响应，页面脚本读不到内容）
        try { if (!own) appleSync.checkOrigin(origin) } catch (err) { json(res, 403, { error: err.message, code: err.code }); return }
        json(res, 204, null, corsHeaders(origin)); return
      }
      if (req.method !== method) { json(res, 405, { error: 'method not allowed' }, corsHeaders(origin)); return }
      try {
        check()
        const value = await fn(req)
        json(res, 200, value, corsHeaders(origin))
      } catch (err) {
        const status = err && err.status ? err.status : 500
        if (status >= 500) warn(`dsh-music: apple-music route error: ${err && err.stack || err}`)
        const allowed = !(err && err.code === 'EORIGIN')
        if (!res.headersSent) json(res, status, errorPayload(err), allowed ? corsHeaders(origin) : undefined)
        else res.end()
      }
    },
  })
  /* config.appleMusic=false 时 appleSync 为 null：只留状态口（回 enabled:false，客户端据此收起入口、不再请求），其余路由不注册 */
  disposers.push(route('GET', '/dsh-music/api/apple-music/status', handle(async () => (appleSync ? appleSync.status() : { enabled: false }))))
  if (!appleSync) return disposers
  disposers.push(route('GET', '/dsh-music/api/apple-music/playlists', handle(async () => appleSync.getPlaylists())))
  disposers.push(corsRoute('POST', '/dsh-music/api/apple-music/session', async (req) => {
    const body = await parseJson(req)
    return appleSync.createSession({ kind: body.kind, origin: body.origin || (webServer.getOrigin ? webServer.getOrigin() : ''), bookmarkOnly: body.bookmarkOnly === true })
  }, { allowNoOrigin: true }))
  disposers.push(route('POST', '/dsh-music/api/apple-music/sync', handle(async (req) => {
    const body = await parseJson(req)
    const result = await appleSync.run(body.source === 'file' ? 'file' : 'native', { launch: body.launch === true, files: body.files })
    return result
  })))
  disposers.push(route('POST', '/dsh-music/api/apple-music/refresh', handle(async () => appleSync.refresh({ schedule: true }))))
  disposers.push(route('POST', '/dsh-music/api/apple-music/clear-cache', handle(async () => appleSync.clearCache())))
  disposers.push(route('POST', '/dsh-music/api/apple-music/disconnect', handle(async () => appleSync.disconnect())))
  disposers.push(webServer.register({
    kind: 'exact', path: '/dsh-music/api/apple-music/ingest',
    handler: async (req, res) => {
      const origin = req.headers.origin ? String(req.headers.origin).replace(/\/+$/, '') : null
      if (req.method === 'OPTIONS') {
        // Origin 不在白名单：拒绝且不回 Access-Control-Allow-Origin（浏览器会拦下响应，页面脚本读不到内容）
        try { appleSync.checkOrigin(origin) } catch (err) { json(res, 403, { error: err.message, code: err.code }); return }
        json(res, 204, null, corsHeaders(origin)); return
      }
      if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }, corsHeaders(origin)); return }
      try {
        appleSync.checkOrigin(origin)
        const message = await parseJson(req, MAX_INGEST_BYTES)
        const value = await appleSync.ingest(message, { origin })
        json(res, 200, value, corsHeaders(origin))
      } catch (err) {
        const status = err && err.status ? err.status : 500
        if (status >= 500) warn(`dsh-music: apple-music ingest error: ${err && err.stack || err}`)
        const allowed = !(err && err.code === 'EORIGIN')
        if (!res.headersSent) json(res, status, errorPayload(err), allowed ? corsHeaders(origin) : undefined)
        else res.end()
      }
    },
  }))
  return disposers
}
