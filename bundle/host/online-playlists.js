/** 各平台「我的歌单」（清单 §3.17）：只读——列歌单、看一张歌单的曲目；不加歌、不删歌、不建歌单。
 * - 账号与登录态沿用 liked-sync 那一套（accounts.js，0600 存本机），cookie 不进日志、不进任何响应。
 * - 歌单分「我建的」/「我收藏的」两组，哪家有哪几组看注册表 caps.playlistKinds
 *   （网易云两组都有；QQ 和汽水实测只有自建的一组，见 providers/qqmusic.js、qishui.js 的说明）。
 * - 同一账号的歌单列表缓存 CACHE_MS（换账号缓存自动作废）；同一平台同时来几条请求只打平台一次。
 * - 「我喜欢的音乐」不进这个列表：它有自己的「我喜欢」页。
 * - 能力声明随 liked-sync 的 status 下发（providers[平台].playlists），界面按声明出来。 */
import { cleanText } from './providers/common.js'
import { SPECS } from './providers/index.js'

const SPEC_BY_ID = Object.fromEntries(SPECS.map((s) => [s.id, s]))
export const PROVIDERS = Object.fromEntries(SPECS.map((s) => [s.id, { label: s.label }]))

/** 歌单 id：平台给的是纯数字，这里放宽到字母数字，短横线和下划线也认（别的平台以后可能用） */
export const PLAYLIST_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
export const PAGE_MAX = 100
export const CACHE_MS = 5 * 60 * 1000

function fail(message, status) {
  const e = new Error(message)
  e.status = status
  throw e
}

/** 每家平台声明自己有哪几组歌单；没有 userPlaylists 能力的平台是 false */
export function playlistDeclarations() {
  return Object.fromEntries(SPECS.map((s) => [s.id, declarationOf(s)]))
}

function declarationOf(spec) {
  if (!spec.caps.userPlaylists || typeof spec.userPlaylists !== 'function' || typeof spec.playlistTracks !== 'function') return false
  const kinds = Array.isArray(spec.caps.playlistKinds) ? spec.caps.playlistKinds.filter((k) => k === 'own' || k === 'collect') : []
  return { kinds: kinds.length > 0 ? kinds : ['own'] }
}

function normalizePlaylist(p) {
  return {
    id: String(p.id),
    name: cleanText(p.name, 100) || '未命名歌单',
    coverUrl: typeof p.coverUrl === 'string' && /^https?:\/\//.test(p.coverUrl) ? p.coverUrl : null,
    trackCount: Number(p.trackCount) || 0,
    kind: p.kind === 'collect' ? 'collect' : 'own',
    creator: cleanText(p.creator, 64) || null,
    specialType: Number(p.specialType) || 0,
  }
}

function normalizeTrack(t) {
  return {
    platformId: String(t.platformId),
    title: cleanText(t.title, 300),
    artist: cleanText(t.artist, 300),
    album: cleanText(t.album, 200) || null,
    durationMs: Number.isFinite(Number(t.durationMs)) && Number(t.durationMs) > 0 ? Number(t.durationMs) : null,
    coverUrl: typeof t.coverUrl === 'string' && /^https?:\/\//.test(t.coverUrl) ? t.coverUrl : null,
  }
}

/** accounts / providers 实例从 main.js 注入（与 liked-sync 同一套）；now 可注入（测试）。 */
export function createOnlinePlaylists({ accounts, providers, logger, now = () => Date.now() }) {
  const warn = (msg) => logger?.warn?.(msg)
  /** 歌单列表缓存：provider → { key: 账号 uid, at, list } */
  const cache = new Map()
  /** 进行中的列表请求：provider → Promise */
  const pending = new Map()

  /** 平台 + 登录态都齐了才返回 { spec, instance, account }；否则抛带 status 的错 */
  async function ready(provider) {
    const spec = provider && SPEC_BY_ID[provider]
    if (!spec) fail('未知平台', 404)
    if (!declarationOf(spec)) fail(`${spec.label}暂不支持查看歌单`, 501)
    const account = await accounts.get(provider)
    if (!account) fail(`请先登录${spec.label}`, 401)
    const instance = providers[provider]
    if (!instance) fail(`${spec.label}登录未启用`, 503)
    return { spec, instance, account }
  }

  /** 某平台我的歌单 → [{ id, name, coverUrl, trackCount, kind, creator, specialType }] */
  async function list(provider) {
    const { spec, instance, account } = await ready(provider)
    const key = String(account.uid)
    const hit = cache.get(provider)
    if (hit && hit.key === key && now() - hit.at < CACHE_MS) return hit.list
    if (!pending.has(provider)) {
      pending.set(provider, (async () => {
        const raw = await spec.userPlaylists(instance, account)
        const list = (Array.isArray(raw) ? raw : [])
          .filter((p) => p && p.id != null && PLAYLIST_ID_RE.test(String(p.id)))
          .map(normalizePlaylist)
        cache.set(provider, { key, at: now(), list })
        return list
      })().finally(() => pending.delete(provider)))
    }
    return pending.get(provider)
  }

  /** 一张歌单的一页曲目 → { playlist, tracks, offset, more } */
  async function tracks(provider, id, { offset, limit } = {}) {
    const { spec, instance, account } = await ready(provider)
    const pid = String(id == null ? '' : id).trim()
    if (!PLAYLIST_ID_RE.test(pid)) fail('歌单 id 不合法', 400)
    const from = Math.max(0, Math.min(Math.trunc(Number(offset) || 0), 1000000))
    const size = Math.max(1, Math.min(Math.trunc(Number(limit) || PAGE_MAX), PAGE_MAX))
    const page = await spec.playlistTracks(instance, account, pid, { offset: from, limit: size })
    const meta = page && page.playlist && typeof page.playlist === 'object' ? page.playlist : {}
    return {
      playlist: {
        id: pid,
        name: cleanText(meta.name, 100) || '歌单',
        coverUrl: typeof meta.coverUrl === 'string' && /^https?:\/\//.test(meta.coverUrl) ? meta.coverUrl : null,
        trackCount: Number(meta.trackCount) || 0,
      },
      tracks: (page && Array.isArray(page.tracks) ? page.tracks : []).filter((t) => t && t.platformId != null).map(normalizeTrack),
      offset: from,
      more: Boolean(page && page.more),
    }
  }

  /** 清缓存：不传 = 全清（断开 / 换账号由调用方决定要不要显式清；不清也不会串账号——缓存按 uid 认） */
  function invalidate(provider) {
    if (provider) cache.delete(provider)
    else cache.clear()
  }

  function dispose() {
    cache.clear()
    pending.clear()
  }

  return { list, tracks, invalidate, dispose }
}

/** 两条只读路由（挂在 /dsh-music/api/liked-sync/ 下，和登录态同一把 Cookie）：
 *   GET /dsh-music/api/liked-sync/playlists?provider=netease
 *   GET /dsh-music/api/liked-sync/playlist-tracks?provider=netease&id=123&offset=0&limit=100
 *  非 2xx 一律 JSON { error }；方法不对 405。 */
export function registerOnlinePlaylistRoutes(webServer, { onlinePlaylists, logger }) {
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
      if (err.status) return sendJson(res, err.status, { error: err.message })
      warn(`dsh-music: ${label}错误: ${err.message}`)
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

  const disposers = []
  disposers.push(route('GET', '/dsh-music/api/liked-sync/playlists', (req) => {
    const q = query(req)
    return onlinePlaylists.list(q.get('provider'))
  }, '在线歌单列表'))
  disposers.push(route('GET', '/dsh-music/api/liked-sync/playlist-tracks', (req) => {
    const q = query(req)
    return onlinePlaylists.tracks(q.get('provider'), q.get('id'), { offset: q.get('offset'), limit: q.get('limit') })
  }, '在线歌单曲目'))
  return disposers
}
