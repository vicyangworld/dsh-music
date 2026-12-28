/** metadata 路由注册（拾词写范围）。由磐石在 host/main.js 接线：
 *   import { registerMetadataRoutes } from './metadata/index.js'
 *   const metaDisposers = registerMetadataRoutes(ctx.webServer, { library, storage, logger, config })
 * 路由：GET exact /dsh-music/api/lyrics?track=<id>[&artist=&title=]；GET exact /dsh-music/api/artist?name=<歌手>；
 *   GET  /dsh-music/api/lyrics/candidates?track=<id>[&artist=&title=]  修正弹窗的候选清单（LRCLIB + 网易云 + QQ）
 *   POST /dsh-music/api/lyrics/pick     { track, candidate, reason, note }   选一版歌词
 *   POST /dsh-music/api/lyrics/edit     { track, text | instrumental, reason, note }   手动粘贴 / 标纯音乐
 *   POST /dsh-music/api/lyrics/reset    { track, reason, note }   恢复自动匹配
 *   POST /dsh-music/api/lyrics/feedback { track, reason, note }   只反馈不改
 * track 可以是客户端的合成 id（liked::… / preview:… / online:… / pl::…，未入库 / 在线 / 歌单条目）：
 * 带 artist + title 时管线按「歌手 + 歌名」在曲库里找回那条曲目（精确 → 宽松），
 * 找回即共用那条记录的歌词缓存；对不上 → 404。真实 16 位 id 行为不变。
 * 错误自捕写中文 JSON；降级走 200 + source:none，绝不 5xx。零外部依赖（node22 全局 fetch）。 */
import { createMetadataCache } from './cache.js'
import { createEmbeddedLyrics } from './embedded.js'
import { createSidecarLyrics } from './sidecar.js'
import { createLyricsPipeline } from './lyrics.js'
import { createArtistContent } from './artist.js'

const ID_RE = /^[a-f0-9]{16}$/

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

function fail(res, status, error) {
  sendJson(res, status, { error })
}

const BODY_LIMIT = 256 * 1024

function readBody(req, limit = BODY_LIMIT) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(Object.assign(new Error('请求体过大'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

async function readJsonBody(req) {
  const text = await readBody(req)
  let value
  try {
    value = JSON.parse(text || '{}')
  } catch {
    throw Object.assign(new Error('请求体不是合法 JSON'), { status: 400 })
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw Object.assign(new Error('请求体必须是 JSON 对象'), { status: 400 })
  }
  return value
}

/** 把管线返回的 {error} 映射成 HTTP 响应：id 不在曲库 → 404；候选 / 文本不完整 → 400 带中文说明。 */
function sendFixResult(res, result) {
  if (!result || !result.error) return sendJson(res, 200, result)
  if (result.error === 'notfound') return fail(res, 404, '曲目不存在或尚未扫描，请先重新扫描')
  if (result.error === 'unmatched') return fail(res, 404, '这首没能在曲库里对上（歌手 + 歌名），先试试「重新扫描」')
  return sendJson(res, 400, { error: result.error, message: result.message ?? '请求不完整' })
}

export function createMetadataServices({ library, storage, logger, config = {} }) {
  const cache = createMetadataCache(storage.dataDir)
  const embedded = createEmbeddedLyrics(config)
  const sidecar = createSidecarLyrics()
  const lyrics = createLyricsPipeline({ library, cache, embedded, sidecar, logger })
  const artist = createArtistContent({ cache, logger })
  return { cache, lyrics, artist }
}

export function registerMetadataRoutes(webServer, { library, storage, logger, config = {}, lyrics: injectedLyrics = null, artist: injectedArtist = null }) {
  const warn = (msg) => logger?.warn?.(msg)
  const services = (!injectedLyrics || !injectedArtist)
    ? createMetadataServices({ library, storage, logger, config })
    : null
  const lyrics = injectedLyrics || services.lyrics
  const artist = injectedArtist || services.artist
  const disposers = []

  disposers.push(
    webServer.register({
      kind: 'exact',
      path: '/dsh-music/api/lyrics',
      handler: async (req, res) => {
        if (req.method !== 'GET') return fail(res, 405, '方法不允许')
        try {
          const url = new URL(req.url ?? '/', 'http://dsh-music.local')
          const id = url.searchParams.get('track') ?? ''
          const artist = nameOf(url.searchParams.get('artist'))
          const title = nameOf(url.searchParams.get('title'))
          /* 合成 id 的曲目也带歌手 / 歌名，主机按它到曲库里找回那条记录 */
          if (!ID_RE.test(id) && !artist && !title) return fail(res, 404, '无效的曲目 id')
          /* refresh=1：用户在「正在播放」里点「重新查找」，跳过 none 缓存再走一遍所有渠道 */
          const refresh = url.searchParams.get('refresh') === '1'
          await library.ensureScanned()
          const result = await lyrics.get(id, { refresh, artist, title })
          if (result?.error === 'notfound') return fail(res, 404, '曲目不存在或尚未扫描，请先重新扫描')
          if (result?.error === 'unmatched') return fail(res, 404, '这首没能在曲库里对上（歌手 + 歌名），先试试「重新扫描」')
          return sendJson(res, 200, result)
        } catch (err) {
          warn(`dsh-music: 歌词服务错误: ${err.message}`)
          return fail(res, 500, '歌词服务内部错误')
        }
      },
    }),
  )

  disposers.push(
    webServer.register({
      kind: 'exact',
      path: '/dsh-music/api/artist',
      handler: async (req, res) => {
        if (req.method !== 'GET') return fail(res, 405, '方法不允许')
        try {
          const url = new URL(req.url ?? '/', 'http://dsh-music.local')
          const name = (url.searchParams.get('name') ?? '').trim()
          if (!name) return fail(res, 400, '缺少歌手名')
          const result = await artist.get(name)
          return sendJson(res, 200, result)
        } catch (err) {
          warn(`dsh-music: 歌手内容服务错误: ${err.message}`)
          return fail(res, 500, '歌手内容服务内部错误')
        }
      },
    }),
  )

  /* ---- 歌词反馈与修正（0.8.23）：候选清单 / 选一版 / 手动粘贴 / 恢复自动 / 只反馈 ---- */
  const trackOf = (raw) => (typeof raw === 'string' ? raw.trim() : '')
  /* 合成 id 也带歌手 / 歌名（查询参数 / body 字段）：管线按它到曲库里找回那条曲目 */
  const nameOf = (raw) => { const s = typeof raw === 'string' ? raw.trim() : ''; return s || null }

  disposers.push(
    webServer.register({
      kind: 'exact',
      path: '/dsh-music/api/lyrics/candidates',
      handler: async (req, res) => {
        if (req.method !== 'GET') return fail(res, 405, '方法不允许')
        try {
          const url = new URL(req.url ?? '/', 'http://dsh-music.local')
          const id = url.searchParams.get('track') ?? ''
          const artist = nameOf(url.searchParams.get('artist'))
          const title = nameOf(url.searchParams.get('title'))
          if (!ID_RE.test(id) && !artist && !title) return fail(res, 404, '无效的曲目 id')
          await library.ensureScanned()
          return sendFixResult(res, await lyrics.candidates(id, artist, title))
        } catch (err) {
          warn(`dsh-music: 歌词候选服务错误: ${err.message}`)
          return fail(res, 500, '歌词候选服务内部错误')
        }
      },
    }),
  )

  disposers.push(
    webServer.register({
      kind: 'exact',
      path: '/dsh-music/api/lyrics/pick',
      handler: async (req, res) => {
        if (req.method !== 'POST') return fail(res, 405, '方法不允许')
        try {
          const body = await readJsonBody(req)
          const id = trackOf(body.track)
          const artist = nameOf(body.artist)
          const title = nameOf(body.title)
          if (!ID_RE.test(id) && !artist && !title) return fail(res, 404, '无效的曲目 id')
          await library.ensureScanned()
          return sendFixResult(res, await lyrics.pick(id, body.candidate, { reason: body.reason, note: body.note }, artist, title))
        } catch (err) {
          warn(`dsh-music: 选歌词版本错误: ${err.message}`)
          return fail(res, err.status ?? 500, err.status ? err.message : '歌词服务内部错误')
        }
      },
    }),
  )

  disposers.push(
    webServer.register({
      kind: 'exact',
      path: '/dsh-music/api/lyrics/edit',
      handler: async (req, res) => {
        if (req.method !== 'POST') return fail(res, 405, '方法不允许')
        try {
          const body = await readJsonBody(req)
          const id = trackOf(body.track)
          const artist = nameOf(body.artist)
          const title = nameOf(body.title)
          if (!ID_RE.test(id) && !artist && !title) return fail(res, 404, '无效的曲目 id')
          await library.ensureScanned()
          return sendFixResult(res, await lyrics.edit(id, { text: body.text, instrumental: !!body.instrumental, reason: body.reason, note: body.note, artist, title }))
        } catch (err) {
          warn(`dsh-music: 手动修正歌词错误: ${err.message}`)
          return fail(res, err.status ?? 500, err.status ? err.message : '歌词服务内部错误')
        }
      },
    }),
  )

  disposers.push(
    webServer.register({
      kind: 'exact',
      path: '/dsh-music/api/lyrics/reset',
      handler: async (req, res) => {
        if (req.method !== 'POST') return fail(res, 405, '方法不允许')
        try {
          const body = await readJsonBody(req)
          const id = trackOf(body.track)
          const artist = nameOf(body.artist)
          const title = nameOf(body.title)
          if (!ID_RE.test(id) && !artist && !title) return fail(res, 404, '无效的曲目 id')
          await library.ensureScanned()
          return sendFixResult(res, await lyrics.reset(id, { reason: body.reason, note: body.note }, artist, title))
        } catch (err) {
          warn(`dsh-music: 恢复歌词自动匹配错误: ${err.message}`)
          return fail(res, err.status ?? 500, err.status ? err.message : '歌词服务内部错误')
        }
      },
    }),
  )

  disposers.push(
    webServer.register({
      kind: 'exact',
      path: '/dsh-music/api/lyrics/feedback',
      handler: async (req, res) => {
        if (req.method !== 'POST') return fail(res, 405, '方法不允许')
        try {
          const body = await readJsonBody(req)
          const id = trackOf(body.track)
          const artist = nameOf(body.artist)
          const title = nameOf(body.title)
          if (!ID_RE.test(id) && !artist && !title) return fail(res, 404, '无效的曲目 id')
          await library.ensureScanned()
          return sendFixResult(res, await lyrics.feedback(id, { reason: body.reason, note: body.note, artist, title }))
        } catch (err) {
          warn(`dsh-music: 歌词反馈错误: ${err.message}`)
          return fail(res, err.status ?? 500, err.status ? err.message : '歌词服务内部错误')
        }
      },
    }),
  )

  return disposers
}