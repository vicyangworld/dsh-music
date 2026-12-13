/**
 * 平台推荐聚合服务（只读）：将网易云 / QQ / 汽水等已登录平台的推荐内容纳入推荐页。
 *
 * - 账号与登录态沿用 accounts.js（Cookie 只在 Host 侧使用，绝不进入响应或日志）。
 * - 缓存按 provider + uid + 本地自然日隔离，落盘于 cache/reco/platforms.json（归属 data-map 的 reco 类别）。
 * - 同一平台同一账号并发请求去重；单平台未登录或 401 过期仅在该平台内优雅降级，不影响其他平台或本地推荐。
 */
import { join } from 'node:path'
import { readJsonWithBackup, writeJsonAtomic } from './storage.js'
import { SPECS } from './providers/index.js'

const SPEC_BY_ID = Object.fromEntries(SPECS.map((s) => [s.id, s]))
const MAX_BODY_BYTES = 16 * 1024
export const DEFAULT_TTL_MS = 2 * 60 * 60 * 1000

function fail(message, status) {
  const e = new Error(message)
  e.status = status
  throw e
}

function localDayKey(ts) {
  const d = new Date(ts)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function capsOf(spec) {
  return {
    dailySongs: Boolean(spec && spec.caps && spec.caps.dailySongs),
    recommendedPlaylists: Boolean(spec && spec.caps && spec.caps.recommendedPlaylists),
  }
}

export function recoSpecs() {
  return SPECS.filter((s) => s.caps && (s.caps.dailySongs || s.caps.recommendedPlaylists))
}

function normalizeSongs(list) {
  const seen = new Set()
  const out = []
  for (const raw of Array.isArray(list) ? list : []) {
    if (!raw || raw.platformId == null) continue
    const platformId = String(raw.platformId).trim()
    if (!platformId || seen.has(platformId)) continue
    seen.add(platformId)
    out.push({
      platformId,
      title: String(raw.title || ''),
      artist: String(raw.artist || ''),
      album: String(raw.album || ''),
      durationMs: Number(raw.durationMs) || 0,
      coverUrl: typeof raw.coverUrl === 'string' && raw.coverUrl ? raw.coverUrl : null,
      reason: typeof raw.reason === 'string' && raw.reason ? raw.reason : null,
    })
  }
  return out
}

function normalizePlaylists(list) {
  const seen = new Set()
  const out = []
  for (const raw of Array.isArray(list) ? list : []) {
    if (!raw || raw.id == null) continue
    const id = String(raw.id).trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push({
      id,
      name: String(raw.name || '歌单'),
      coverUrl: typeof raw.coverUrl === 'string' && raw.coverUrl ? raw.coverUrl : null,
      trackCount: Number(raw.trackCount) || 0,
      playCount: Number(raw.playCount) || 0,
      reason: typeof raw.reason === 'string' && raw.reason ? raw.reason : null,
      creator: String(raw.creator || ''),
    })
  }
  return out
}

export function createPlatformReco({ accounts, providers, storage, logger, now = () => Date.now(), ttlMs = DEFAULT_TTL_MS } = {}) {
  const warn = (msg) => logger?.warn?.(msg)
  const cacheFile = storage && storage.dataDir ? join(storage.dataDir, 'cache', 'reco', 'platforms.json') : null
  /** provider → { uid, day, fetchedAt, songs, playlists } */
  const cache = new Map()
  /** `${provider}:${uid}` → Promise<result> */
  const pending = new Map()
  let loaded = false
  let persistChain = Promise.resolve()

  async function ensureLoaded() {
    if (loaded) return
    loaded = true
    if (!cacheFile) return
    try {
      const data = await readJsonWithBackup(cacheFile, null)
      const entries = data && typeof data === 'object' && data.entries && typeof data.entries === 'object' ? data.entries : null
      if (!entries) return
      for (const [id, entry] of Object.entries(entries)) {
        if (!SPEC_BY_ID[id] || !entry || typeof entry !== 'object') continue
        cache.set(id, {
          uid: String(entry.uid || ''),
          day: String(entry.day || ''),
          fetchedAt: Number(entry.fetchedAt) || 0,
          songs: normalizeSongs(entry.songs),
          playlists: normalizePlaylists(entry.playlists),
        })
      }
    } catch (err) {
      warn(`dsh-music: 读取平台推荐缓存失败: ${err && err.message ? err.message : err}`)
    }
  }

  function schedulePersist() {
    if (!cacheFile) return
    const snapshot = { version: 1, entries: Object.fromEntries(cache.entries()) }
    persistChain = persistChain
      .then(() => writeJsonAtomic(cacheFile, snapshot))
      .catch((err) => warn(`dsh-music: 写入平台推荐缓存失败: ${err && err.message ? err.message : err}`))
  }

  function requireSpec(provider) {
    const id = String(provider || '').trim()
    const spec = SPEC_BY_ID[id]
    if (!spec) fail(`不支持的平台：${id || '空'}`, 400)
    const caps = capsOf(spec)
    if (!caps.dailySongs && !caps.recommendedPlaylists) fail(`${spec.label}暂不支持平台推荐`, 400)
    return { id, spec, caps }
  }

  async function readAccount(provider) {
    if (!accounts || typeof accounts.get !== 'function') return null
    try {
      return await accounts.get(provider)
    } catch {
      return null
    }
  }

  function formatResponse({ id, spec, caps, signedIn, authExpired = false, nickname = '', songs = [], playlists = [], fetchedAt = null, cached = false, stale = false, partialError = null, error = null }) {
    const out = {
      provider: id,
      name: spec.label,
      signedIn,
      authExpired,
      nickname,
      caps,
      songs,
      playlists,
      fetchedAt,
      cached,
    }
    if (stale) out.stale = true
    if (partialError) out.partialError = partialError
    if (error) out.error = error
    return out
  }

  /** 返回所有支持平台推荐的平台摘要（不打外网） */
  async function platforms() {
    await ensureLoaded()
    const specs = recoSpecs()
    const list = await Promise.all(specs.map(async (spec) => {
      const acc = await readAccount(spec.id)
      const signedIn = Boolean(acc && acc.cookie)
      const uid = signedIn ? String(acc.uid || '') : ''
      const hit = cache.get(spec.id)
      const cachedAt = signedIn && hit && hit.uid === uid ? hit.fetchedAt : null
      return {
        id: spec.id,
        name: spec.label,
        signedIn,
        nickname: signedIn ? String(acc.nickname || '') : '',
        uid,
        caps: capsOf(spec),
        cachedAt,
      }
    }))
    return { platforms: list }
  }

  async function fetchFresh(id, spec, caps, acc, prevEntry) {
    const client = providers && providers[id]
    if (!client) fail(`${spec.label}服务未就绪`, 503)
    const uid = String(acc.uid || '')
    const nickname = String(acc.nickname || '')
    const tasks = []
    if (caps.dailySongs && typeof spec.dailySongs === 'function') {
      tasks.push(['songs', Promise.resolve().then(() => spec.dailySongs(client, acc, { limit: 30, count: 20 }))])
    }
    if (caps.recommendedPlaylists && typeof spec.recommendedPlaylists === 'function') {
      tasks.push(['playlists', Promise.resolve().then(() => spec.recommendedPlaylists(client, acc, { limit: 12 }))])
    }
    const settled = await Promise.allSettled(tasks.map(([, p]) => p))
    let songs = []
    let playlists = []
    let succeeded = 0
    let authErr = null
    const errors = []

    for (let i = 0; i < tasks.length; i++) {
      const kind = tasks[i][0]
      const res = settled[i]
      if (res.status === 'fulfilled') {
        succeeded++
        if (kind === 'songs') songs = normalizeSongs(res.value)
        else playlists = normalizePlaylists(res.value)
      } else {
        const err = res.reason
        if (err && Number(err.status) === 401 && !authErr) authErr = err
        errors.push((err && err.message) || String(err))
      }
    }

    if (authErr) {
      cache.delete(id)
      schedulePersist()
      return formatResponse({
        id, spec, caps, signedIn: false, authExpired: true, nickname,
        error: authErr.message || `${spec.label}登录已失效，请重新登录`,
      })
    }

    if (succeeded === 0) {
      const msg = errors[0] || `获取${spec.label}推荐失败`
      if (prevEntry && prevEntry.uid === uid) {
        return formatResponse({
          id, spec, caps, signedIn: true, nickname,
          songs: prevEntry.songs, playlists: prevEntry.playlists,
          fetchedAt: prevEntry.fetchedAt, cached: true, stale: true, partialError: msg,
        })
      }
      fail(msg, 502)
    }

    const ts = now()
    const entry = { uid, day: localDayKey(ts), fetchedAt: ts, songs, playlists }
    cache.set(id, entry)
    schedulePersist()
    return formatResponse({
      id, spec, caps, signedIn: true, nickname,
      songs, playlists, fetchedAt: ts, cached: false,
      partialError: errors.length ? errors[0] : null,
    })
  }

  /** 读取单平台推荐（按 provider + uid + 自然日 + TTL 缓存；force=true 强刷） */
  async function get(provider, { force = false } = {}) {
    await ensureLoaded()
    const { id, spec, caps } = requireSpec(provider)
    const acc = await readAccount(id)
    if (!acc || !acc.cookie) {
      return formatResponse({ id, spec, caps, signedIn: false })
    }
    const uid = String(acc.uid || '')
    const nickname = String(acc.nickname || '')
    const hit = cache.get(id)
    const today = localDayKey(now())
    if (!force && hit && hit.uid === uid && hit.day === today && (now() - hit.fetchedAt) < ttlMs) {
      return formatResponse({
        id, spec, caps, signedIn: true, nickname,
        songs: hit.songs, playlists: hit.playlists, fetchedAt: hit.fetchedAt, cached: true,
      })
    }
    const key = `${id}:${uid}`
    if (!force && pending.has(key)) return pending.get(key)
    /* 强刷也带着旧缓存进去：全失败时能退回 stale（手动刷新不该把还能看的数据清空） */
    const work = fetchFresh(id, spec, caps, acc, hit).finally(() => {
      if (pending.get(key) === work) pending.delete(key)
    })
    pending.set(key, work)
    return work
  }

  function refresh(provider) {
    return get(provider, { force: true })
  }

  /** 只清内存缓存与在途状态（data-map clear 钩子要求不删文件、只丢内存副本） */
  function forget() {
    cache.clear()
    pending.clear()
    loaded = false
  }

  function dispose() {
    forget()
  }

  /** 等排队的落盘写完（测试与停用前用） */
  function flush() {
    return persistChain
  }

  return { platforms, get, refresh, forget, flush, dispose }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let bytes = 0
    req.on('data', (chunk) => {
      bytes += chunk.length
      if (bytes > MAX_BODY_BYTES) {
        req.destroy()
        const e = new Error('请求体过大')
        e.status = 413
        reject(e)
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim()
      if (!raw) return resolve({})
      try {
        const parsed = JSON.parse(raw)
        resolve(parsed && typeof parsed === 'object' ? parsed : {})
      } catch {
        const e = new Error('请求体不是合法 JSON')
        e.status = 400
        reject(e)
      }
    })
    req.on('error', reject)
  })
}

/**
 * 三条只读推荐路由：
 *   GET  /dsh-music/api/reco/platforms               → 各平台登录态与推荐能力（不打外网）
 *   GET  /dsh-music/api/reco/platform?provider=…     → 单平台推荐歌曲与歌单（带缓存）
 *   POST /dsh-music/api/reco/platform/refresh        → 强制刷新单平台推荐（body { provider }）
 */
export function registerPlatformRecoRoutes(webServer, { platformReco, logger }) {
  const warn = (msg) => logger?.warn?.(msg)
  const sendJson = (res, status, value) => {
    const body = JSON.stringify(value)
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' })
    res.end(body)
  }
  const handle = async (res, fn, label) => {
    try {
      return sendJson(res, 200, await fn())
    } catch (err) {
      if (err && err.status) return sendJson(res, err.status, { error: err.message })
      warn(`dsh-music: ${label}错误: ${err && err.message ? err.message : err}`)
      return sendJson(res, 500, { error: `${label}内部错误` })
    }
  }
  const query = (req) => new URL(req.url ?? '/', 'http://dsh-music.local').searchParams
  const route = (method, path, fn, label) => webServer.register({
    kind: 'exact',
    path,
    handler: async (req, res) => {
      if (req.method !== method) return sendJson(res, 405, { error: '方法不允许' })
      return handle(res, () => fn(req, res), label)
    },
  })

  return [
    route('GET', '/dsh-music/api/reco/platforms', () => platformReco.platforms(), '平台推荐列表'),
    route('GET', '/dsh-music/api/reco/platform', (req) => platformReco.get(query(req).get('provider')), '平台推荐内容'),
    route('POST', '/dsh-music/api/reco/platform/refresh', async (req) => {
      const body = await readJsonBody(req)
      const provider = body.provider || query(req).get('provider')
      return platformReco.refresh(provider)
    }, '刷新平台推荐'),
  ]
}
