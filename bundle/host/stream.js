/**
 * 取流对齐（0.8.29，照面板 dsh-music-panel 的 online/stream；§3.16 第 4 步补「断了带位置重签」）：
 *
 * 客户端要播某首歌时先经这里向平台要一个**临时播放地址**（带签名、几分钟有效），再由宿主
 * 透传上游音频（Range 透传 + 嗅探 content-type + 206 改写），不在本地存音频副本。
 * 拿不到地址 → 返回 NO_STREAM + case（no-audio / region-restricted 无版权 / need-vip / need-login），
 * 客户端按 case 出人话、并回退本地音频。
 *
 * 两条路由（照面板 /online/stream-info + /online/stream）：
 *   - GET  /dsh-music/stream-info?provider=&id=&quality=  → 只查地址不取流
 *     { ok: true, url, quality, preview, clipStartMs? } 或 { ok: false, code, case?, message }
 *   - GET /dsh-music/stream?provider=&id=&quality=        → 查地址 + 透传音频（支持 Range / HEAD）
 *     content-type 嗅探上游；x-music-preview / x-music-preview-start-ms 头；
 *     bytes=0-&&200&&content-length → 改写 206；seekStart>0&&200 → 边收边丢的流式切片 206；
 *     404 NO_STREAM（客户端回退本地）；416；502 UPSTREAM_FAILED（case: upstream）
 *
 * 地址过期 / 被限流 / 断流（§3.16 第 4 步）：上游回 403 / 404 / 408 / 429 / 5xx、或传到一半断了
 * （连接被毁、说好的长度没给够、卡住不给了），就丢掉缓存的地址**带位置重新签一个**再接着开——
 * 带 Range 的请求只换地址不换音质（换文件就对不上了），整首请求一个字节都没给出去时第二次重签降一档；
 * 一条响应里最多重签 2 次，续不下去才结束。
 *
 * 地址缓存（照面板 stream-cache.js）：provider:id:quality → { url, expiresAt }，
 * 默认 4 分钟——播放地址签名几分钟就过期，取流前先查缓存，避免每次点播都打平台接口。
 */

import { mediaCors } from './media-cors.js'

/** 取流上限的默认音质档（客户端不传时用这个）。 */
const DEFAULT_QUALITY = 'high'

/** 合法音质档（照面板 online/stream.js 的 quality 白名单）。 */
const QUALITIES = ['standard', 'high', 'lossless', 'hires']

/** 播放地址缓存默认时长（照面板 stream-cache.js：4 分钟）。 */
const DEFAULT_TTL_MS = 4 * 60 * 1000

/** 一条响应里最多重签几次（地址过期 / 被限流 / 断流）。 */
const MAX_REFRESH = 2

/** 整首请求重签时的降档顺序（standard 以下没有更低）。 */
const LOWER_QUALITY = Object.freeze({ hires: 'lossless', lossless: 'high', high: 'standard' })

/** 「拿不到整首」的原因 → 中文说明（§3.16 第 4 步；客户端按 case 自己出文案，这里是兜底）。 */
export const NO_STREAM_CASES = Object.freeze({
  'no-audio': '平台未返回播放地址',
  'region-restricted': '这首歌在平台上没有可播的版权（可能已下架或当前地区放不了）',
  'need-vip': '这首歌是平台的会员歌曲，当前账号拿不到整首',
  'need-login': '这首歌是平台的会员歌曲，登录后再试',
})

const ONLINE_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

/** 各平台 Referer（照面板 ONLINE_REFERERS）。 */
const ONLINE_REFERERS = {
  netease: 'https://music.163.com/',
  qq: 'https://y.qq.com/',
  qishui: 'https://music.douyin.com/',
  youtube: 'https://www.youtube.com/',
}

/** content-type 嗅探（照面板 sniffAudioMime）：前几个字节定容器。 */
function sniffAudioMime(chunk) {
  if (!chunk || chunk.length < 4) return null
  const b = chunk
  if (b.length >= 4 && b[0] === 0x66 && b[1] === 0x4c && b[2] === 0x61 && b[3] === 0x43) return 'audio/flac' // fLaC
  if (b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return 'audio/ogg' // OggS
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x41 && b[10] === 0x56 && b[11] === 0x45) return 'audio/wav' // RIFF…WAVE
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return 'audio/mpeg' // ID3
  if (b.length >= 8 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return 'audio/mp4' // ftyp
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return 'audio/mpeg' // MPEG 帧同步
  return null
}

/** 按上游响应头 / URL / 音质档猜 content-type（照面板 onlineAudioMime）。 */
function audioMime(upstreamType, streamUrl, quality) {
  const type = String(upstreamType || '').toLowerCase()
  if (type.startsWith('audio/')) return type.split(';')[0].trim()
  const path = (() => { try { return new URL(streamUrl).pathname.toLowerCase() } catch { return '' } })()
  if (path.endsWith('.flac')) return 'audio/flac'
  if (path.endsWith('.m4a') || path.endsWith('.mp4')) return 'audio/mp4'
  if (path.endsWith('.ogg') || path.endsWith('.opus')) return 'audio/ogg'
  if (path.endsWith('.wav')) return 'audio/wav'
  if (path.endsWith('.mp3')) return 'audio/mpeg'
  if (quality === 'lossless' || quality === 'hires') return 'audio/flac'
  return 'audio/mpeg'
}

/** 透传 Range 解析（照面板 rangeStartOf）：`bytes=123-` / `bytes=123-456` → 起点 / 终点。 */
function parseRange(rangeHeader) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader || '').trim())
  if (!m) return null
  const start = m[1] === '' ? null : Number(m[1])
  const end = m[2] === '' ? null : Number(m[2])
  return { start, end }
}

/** content-range 解析：`bytes 10-29/100` → { start, end, total }（end / total 可以缺）。 */
function parseContentRange(value) {
  const m = /^bytes\s+(\d+)-(\d*)\/(\d+|\*)/i.exec(String(value || '').trim())
  if (!m) return null
  return { start: Number(m[1]), end: m[2] === '' ? null : Number(m[2]), total: m[3] === '*' ? 0 : Number(m[3]) }
}

/** 可重试的 CDN 状态（照面板 retriableCdnStatus）。 */
function retriableStatus(status) {
  return status === 403 || status === 404 || status === 408 || status === 429 || status >= 500
}

/** 502 文案（照面板 cdnFailureMessage）。 */
function upstreamFailureMessage(status) {
  if (status === 403) return '上游 CDN 拒绝（403）：播放地址过期或被风控'
  if (status === 404 || status === 410) return '上游地址不存在（404/410）：播放地址已失效'
  if (status === 429) return '上游限流（429）：稍后再试'
  return `上游错误（${status}）`
}

export function createStreamUrlCache(opts = {}) {
  const ttlMs = typeof opts.ttlMs === 'number' ? opts.ttlMs : DEFAULT_TTL_MS
  const now = typeof opts.now === 'function' ? opts.now : Date.now
  const entries = new Map()

  function key(provider, id, quality) {
    return `${String(provider)}:${String(id)}:${String(quality)}`
  }

  return {
    get(provider, id, quality) {
      const hit = entries.get(key(provider, id, quality))
      if (!hit) return null
      if (now() >= hit.expiresAt) {
        entries.delete(key(provider, id, quality))
        return null
      }
      return hit.value
    },
    remember(provider, id, quality, value) {
      if (!value || !value.url) return
      const cur = now()
      const defaultExp = cur + ttlMs
      const hinted = Number(value.expiresAt)
      let expiresAt = defaultExp
      if (Number.isFinite(hinted) && hinted > 0) {
        if (hinted <= cur) return
        const safe = hinted - 10000 > cur ? hinted - 10000 : hinted
        expiresAt = Math.min(defaultExp, safe)
      }
      const k = key(provider, id, quality)
      if (entries.has(k)) entries.delete(k)
      entries.set(k, { value, expiresAt })
      if (entries.size > 500) entries.delete(entries.keys().next().value)
    },
    drop(provider, id, quality) {
      entries.delete(key(provider, id, quality))
    },
    size() {
      return entries.size
    },
  }
}

/**
 * 取流服务：
 *   resolveStreamInfo(provider, id, quality) →
 *     { ok: true, url, quality, preview, clipStartMs? } 或
 *     { ok: false, code: 'NO_STREAM', case: 'no-audio'|'region-restricted'|'need-vip'|'need-login', message }
 *   地址缓存 4 分钟；缓存 miss 才打平台接口。
 */
export function createStreamService(opts = {}) {
  const providers = opts.providers || {}
  const extraProviders = opts.extraProviders || {} // 三十五期：stream-find 注册的额外平台（如 youtube）；/dsh-music/stream 也认
  const accounts = opts.accounts || null
  const logger = opts.logger || null // 与其他 Host 模块同形：{ warn(msg) }
  const cache = opts.cache || createStreamUrlCache({ now: opts.now })

  /** 平台账号的 cookie（provider → accounts.get(provider).cookie）。 */
  function cookieOf(provider) {
    if (!accounts || typeof accounts.get !== 'function') return ''
    const account = accounts.get(provider)
    return account && typeof account.cookie === 'string' ? account.cookie : ''
  }

  /** 平台实例是否支持取流（注册表 caps.stream）。 */
  function providerHasStream(provider) {
    /* 三十五期：extraProviders（如 YouTube 的 yt-dlp 直链平台）只挂在 stream-find 上，
     * /dsh-music/stream 也认——否则客户端换成 provider=youtube 的地址后在这里被挡成「未启用取流」。 */
    const p = providers[provider] || extraProviders[provider]
    return !!p && typeof p.stream === 'function'
  }

  async function resolveStreamInfo(provider, id, quality) {
    const key = String(provider || '').trim()
    const trackId = String(id == null ? '' : id).trim()
    if (!key || !trackId) return { ok: false, code: 'BAD_REQUEST', message: 'provider 与 id 必填' }
    if (!providerHasStream(key)) return { ok: false, code: 'NO_STREAM', case: 'no-audio', message: `${key} 未启用取流` }
    const q = QUALITIES.includes(String(quality)) ? quality : DEFAULT_QUALITY

    const cached = cache.get(key, trackId, q)
    if (cached) return { ok: true, ...cached }

    let value
    try {
      const p = providers[key] || extraProviders[key]
      value = await p.stream(cookieOf(key), trackId, q)
    } catch (err) {
      if (logger) logger.warn(`dsh-music: 取流失败 ${key} ${trackId} ${q}: ${err && err.message ? err.message : String(err)}`)
      return { ok: false, code: 'NO_STREAM', case: 'no-audio', message: '取流失败' }
    }
    if (!value || !value.url) {
      // 拿不到整首：provider 说得出原因（{ url: '', case }）就带回去，说不出就是 no-audio；都不进缓存
      const kase = value && typeof value.case === 'string' && Object.hasOwn(NO_STREAM_CASES, value.case) ? value.case : 'no-audio'
      return { ok: false, code: 'NO_STREAM', case: kase, message: NO_STREAM_CASES[kase] }
    }
    cache.remember(key, trackId, q, value)
    return { ok: true, ...value }
  }

  /** 别处已经解出来的播放地址先记进地址缓存（stream-find 的 YouTube 兜底：找的时候就解了直链）——
   *  客户端紧接着要 /dsh-music/stream 时直接用，不再解第二次（第二次要是失败，整首就放不了）。
   *  quality 不说 = 默认档（客户端的取流地址平时不带音质参数）。空地址、缺 provider 或 id → 不收，回 false。 */
  function offer(provider, id, value, quality) {
    if (!value || typeof value.url !== 'string' || !value.url) return false
    const key = String(provider || '').trim()
    const trackId = String(id == null ? '' : id).trim()
    if (!key || !trackId) return false
    const q = QUALITIES.includes(String(quality)) ? String(quality) : DEFAULT_QUALITY
    cache.remember(key, trackId, q, { ...value, quality: q })
    return true
  }

  return { resolveStreamInfo, offer, cache, cookieOf }
}

/**
 * 路由注册（照面板 online/stream 的代理流程；返回 disposers）。
 * 透传：上游 200/206/416 原样转；200 + bytes=0- 有 content-length → 改写 206；
 * 上游 200 不理 Range、客户端要 seek → 边收边丢的流式切片 206；
 * 上游失败（可重试状态）或断流 → 丢缓存重签再开（见文件头的说明），续不下去才 502 / 结束。
 */
export function registerStreamRoutes(webServer, opts = {}) {
  const stream = opts.stream
  const finder = opts.finder || null // stream-find.js：跨平台找整首（可选）
  const logger = opts.logger || null
  const fetchImpl = opts.fetchImpl || globalThis.fetch
  const headerTimeoutMs = typeof opts.timeoutMs === 'number' ? opts.timeoutMs : 15000 // 等上游响应头的上限
  const idleMs = typeof opts.idleMs === 'number' ? opts.idleMs : 30000 // body 两块之间最长等多久，超了视同断流
  const disposers = []

  function sendJson(res, status, value) {
    const body = JSON.stringify(value)
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(body),
      'cache-control': 'no-store',
    })
    res.end(body)
  }

  function query(req) {
    try {
      return new URL(req.url || '/', 'http://dsh-music.local').searchParams
    } catch {
      return new URLSearchParams()
    }
  }

  const log = (level, msg) => {
    if (logger && typeof logger[level] === 'function') logger[level](msg)
  }
  /** 音质档白名单外的值回默认档（与地址缓存的键保持一致）。 */
  const normQuality = (value) => (QUALITIES.includes(String(value)) ? String(value) : DEFAULT_QUALITY)

  /** 上游响应 → 客户端响应：嗅探 content-type、透传 Range 相关头、body 流式转发；断了带位置重签续传。 */
  async function proxy(req, res, provider, id, quality, info) {
    const rangeHeader = req.headers && req.headers.range ? String(req.headers.range) : ''
    const range = parseRange(rangeHeader)
    const referer = ONLINE_REFERERS[provider] || ONLINE_REFERERS.qq

    let current = info // 正在用的播放地址（重签后换成新的）
    let qualityNow = quality
    let refreshed = 0 // 已重签次数
    let headersSent = false
    let win = null // { total, from, to }：答应给客户端的字节窗口（total = 0 表示不知道总长）
    let sent = 0 // 窗口内已经写给客户端的字节数
    let gone = false // 客户端走了
    let idleTimer = null
    let active = null // 当前上游响应的 AbortController（空闲超时就掐它）
    if (typeof res.on === 'function') {
      res.on('close', () => { gone = true })
      res.on('error', () => { /* 客户端断开后残余的写会报错，接住就行 */ })
    }

    const clientLeft = () => gone || res.writableEnded || res.destroyed
    const abortActive = () => { if (active) active.abort() }
    const touchIdle = () => {
      clearTimeout(idleTimer)
      idleTimer = setTimeout(abortActive, idleMs)
      if (typeof idleTimer.unref === 'function') idleTimer.unref()
    }
    const stopIdle = () => clearTimeout(idleTimer)
    const discard = (up) => {
      if (up && up.body && typeof up.body.cancel === 'function') up.body.cancel().catch(() => {})
    }
    const awaitDrain = () => new Promise((resolve, reject) => {
      const onDrain = () => { cleanup(); resolve() }
      const onClose = () => { cleanup(); reject(new Error('closed')) }
      const onError = (err) => { cleanup(); reject(err) }
      const cleanup = () => {
        res.removeListener('drain', onDrain)
        res.removeListener('close', onClose)
        res.removeListener('error', onError)
      }
      res.once('drain', onDrain)
      res.once('close', onClose)
      res.once('error', onError)
    })

    /** 还没给客户端发响应头就失败了：能重签就重签（回 true = 换好地址了，再开一次），否则 502。 */
    const retryOrFail = async (message) => {
      if (refreshed >= MAX_REFRESH || clientLeft()) {
        log('warn', `dsh-music: 取流上游失败 ${provider} ${id} ${qualityNow}: ${message}`)
        if (!headersSent) sendJson(res, 502, { ok: false, code: 'UPSTREAM_FAILED', case: 'upstream', message })
        return false
      }
      // 第一次重签只换地址（多半是地址过期）；从头请求的整首（无 Range 或浏览器首帧 Range: bytes=0-）且尚未发出任何响应头，第二次降一档
      const isInitialWhole = !rangeHeader || (range && range.start === 0 && range.end == null)
      const baseQuality = current && QUALITIES.includes(current.quality) ? current.quality : qualityNow
      const nextQuality = refreshed >= 1 && !headersSent && isInitialWhole ? LOWER_QUALITY[baseQuality] || qualityNow : qualityNow
      const next = await resign(nextQuality)
      if (!next.ok) {
        log('warn', `dsh-music: 取流上游失败 ${provider} ${id} ${qualityNow}: ${message}；重新取地址也没成功（${next.message || 'NO_STREAM'}）`)
        if (!headersSent) sendJson(res, 502, { ok: false, code: 'UPSTREAM_FAILED', case: 'upstream', message: `${message}；重新取地址也没成功` })
        return false
      }
      log('info', `dsh-music: 取流重签 ${provider} ${id} ${qualityNow}（第 ${refreshed} 次：${message}）`)
      return true
    }

    /** 丢掉缓存的地址重新要一个（降档时把原档的旧地址也一起丢掉）。 */
    async function resign(quality) {
      refreshed += 1
      stream.cache.drop(provider, id, qualityNow)
      if (quality !== qualityNow) stream.cache.drop(provider, id, quality)
      const next = await stream.resolveStreamInfo(provider, id, quality)
      if (next.ok) {
        current = next
        qualityNow = quality
      }
      return next
    }

    /** 向上游开一条流：首次照原样透传客户端的 Range，续传带 `Range: bytes=<offset>-`。 */
    async function openUpstream(offset) {
      const controller = new AbortController()
      active = controller
      const timer = setTimeout(() => controller.abort(), headerTimeoutMs)
      if (typeof timer.unref === 'function') timer.unref()
      try {
        return await fetchImpl(current.url, {
          headers: {
            'User-Agent': ONLINE_UA,
            Referer: referer,
            ...(offset != null ? { Range: `bytes=${offset}-` } : rangeHeader ? { Range: rangeHeader } : {}),
          },
          signal: controller.signal,
        })
    } finally {
        clearTimeout(timer)
      }
    }

    /** 把一条上游响应的 body 转给客户端：先丢掉 skip 字节、最多写 limit 字节。
     *  回 'done'（窗口送完）/ 'break'（没送完就断了）/ 'gone'（客户端走了）。 */
    const pipe = async (reader, held, skip, limit) => {
      let remaining = limit
      const write = async (chunk0) => {
        let chunk = chunk0
        if (skip > 0) {
          const n = Math.min(skip, chunk.length)
          chunk = chunk.subarray(n)
          skip -= n
        }
        if (chunk.length > remaining) chunk = chunk.subarray(0, remaining)
        if (chunk.length) {
          if (!res.write(chunk)) await awaitDrain()
          remaining -= chunk.length
          sent += chunk.length
        }
        return remaining
      }
      try {
        if (held && (await write(held)) === 0) return 'done'
        if (!reader) return Number.isFinite(remaining) && remaining > 0 ? 'break' : 'done'
        for (;;) {
          if (clientLeft()) { reader.cancel().catch(() => {}); return 'gone' }
          touchIdle()
          let part
          try { part = await reader.read() } finally { stopIdle() }
          if (part.done) break
          if ((await write(plainBytes(part.value))) === 0) { reader.cancel().catch(() => {}); return 'done' }
        }
        return Number.isFinite(remaining) && remaining > 0 ? 'break' : 'done'
      } catch {
        return clientLeft() ? 'gone' : 'break'
      } finally {
        stopIdle()
      }
    }

    /* ── 第一条响应：拿到能开的头为止（失败就重签再开） ── */
    let up
    let reader = null
    let held = null
    let sniffed = null
    let skip = 0
    let limit = Infinity
    let outStatus = 200
    let outRange = ''
    let from = 0
    let to = null
    let total = 0
    open: for (;;) {
      up = null
      reader = null
      held = null
      sniffed = null
      skip = 0
      limit = Infinity
      try {
        up = await openUpstream(null)
      } catch (err) {
        if (!(await retryOrFail((err && err.message) || '上游取流失败'))) return
        continue
      }
      if (up.status === 416) {
        // 要的范围超出文件：原样透传（带 content-range）
        const headers = {}
        const cr = up.headers.get('content-range')
        if (cr) headers['content-range'] = cr
        res.writeHead(416, headers)
        res.end()
        return
      }
      if (!up.ok) {
        discard(up)
        if (!(await retryOrFail(upstreamFailureMessage(up.status)))) return
        continue
      }

      /* 算窗口：答应给客户端 from..to（to = null 表示到文件尾、且不知道总长） */
      const cr = up.status === 206 ? parseContentRange(up.headers.get('content-range')) : null
      from = cr ? cr.start : 0
      to = cr && cr.end != null ? cr.end : null
      total = cr ? cr.total : Number(up.headers.get('content-length')) || 0
      if (up.status === 200 && range && range.start != null && range.start > 0) {
        // 上游不理 Range、回整首：宿主边收边丢，只转 seek 起点之后的部分（流式切片，不整读进内存）
        from = range.start
        to = null
        if (total && from >= total) {
          discard(up)
          res.writeHead(416, { 'content-range': `bytes */${total}` })
          res.end()
          return
        }
        skip = from
        outStatus = 206
        outRange = total ? `bytes ${from}-${total - 1}/${total}` : ''
      } else {
        outStatus = up.status
        outRange = cr ? `bytes ${cr.start}-${cr.end != null ? cr.end : total ? total - 1 : ''}/${total || '*'}` : ''
        if (up.status === 200 && range && range.start === 0 && range.end == null && total) {
          // bytes=0- && 200 && 有 content-length → 改写 206（浏览器进度条 / 拖动需要 206）
          outStatus = 206
          outRange = `bytes 0-${total - 1}/${total}`
        }
      }
      if (total) to = to != null && to < total - 1 ? to : total - 1
      limit = to != null ? to - from + 1 : Infinity

      if (up.body) {
        reader = up.body.getReader()
        if (from === 0) {
          // 从头开始：第一块先读出来嗅探 content-type（顺带把「有头没数据」挡在发响应头之前）
          try {
            touchIdle()
            const first = await reader.read()
            stopIdle()
            if (first.done) {
              releaseReader(reader)
              reader = null
            } else {
              held = plainBytes(first.value)
              sniffed = sniffAudioMime(held)
            }
          } catch {
            stopIdle()
            reader = null
            if (!(await retryOrFail('上游没有给出数据'))) return
            continue
          }
        }
      }
      break
    }

    const contentType = sniffed || audioMime(up.headers.get('content-type') || '', current.url, current.quality || qualityNow)
    const headers = {
      'content-type': contentType,
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
    }
    if (Number.isFinite(limit)) headers['content-length'] = String(limit)
    if (outRange) headers['content-range'] = outRange
    if (current.preview) {
      headers['x-music-preview'] = '1'
      if (current.clipStartMs) headers['x-music-preview-start-ms'] = String(current.clipStartMs)
    }
    win = { total, from, to }
    res.writeHead(outStatus, headers)
    headersSent = true

    /* HEAD：不发 body */
    if (req.method === 'HEAD') {
      if (reader) reader.cancel().catch(() => {})
      else discard(up)
      res.end()
      return
    }

    /* body：有 firstChunk 先写它，再循环读 */
    let outcome = await pipe(reader, held, skip, limit)
    for (;;) {
      if (outcome !== 'break') {
        if (outcome !== 'gone' && !res.writableEnded) res.end()
        return
      }
      // 断流：知道总长、窗口没送完、还能重签、客户端还在 → 丢缓存重新要地址，带位置接着要
      if (!win.total || refreshed >= MAX_REFRESH || clientLeft()) {
        if (!clientLeft()) {
          log('warn', `dsh-music: 取流转发中断 ${provider} ${id} ${qualityNow}（已转 ${sent} 字节，续不上）`)
          res.end()
        }
        return
      }
      const next = await resign(qualityNow)
      const offset = win.from + sent
      let again = null
      if (next.ok) {
        try { again = await openUpstream(offset) } catch { again = null }
      }
      // 续传的回包得是同一个文件：206 且总长一致、起点不晚于续传点；或上游不理 Range 回整首（content-length = 总长）
      const cr2 = again && again.ok ? parseContentRange(again.headers.get('content-range')) : null
      let skip2 = offset
      if (!again || !again.ok || (again.status === 206 ? !cr2 || cr2.total !== win.total || cr2.start > offset : again.status !== 200 || Number(again.headers.get('content-length')) !== win.total)) {
        discard(again)
        log('warn', `dsh-music: 取流转发中断 ${provider} ${id} ${qualityNow}（已转 ${sent} 字节，重新取地址后对不上同一个文件）`)
        res.end()
        return
      }
      if (cr2) skip2 = offset - cr2.start
      log('info', `dsh-music: 取流中断续传 ${provider} ${id} ${qualityNow}（第 ${refreshed} 次，从第 ${offset} 字节接着）`)
      outcome = await pipe(again.body ? again.body.getReader() : null, null, skip2, win.to - offset + 1)
    }
  }

  /** GET /dsh-music/stream-info：只查地址。 */
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/stream-info',
    handler: async (req, res) => {
      const q = query(req)
      const provider = String(q.get('provider') || '').trim()
      const id = String(q.get('id') || '').trim()
      const quality = normQuality(String(q.get('quality') || '').trim())
      if (!provider || !id) return sendJson(res, 400, { ok: false, code: 'BAD_REQUEST', message: 'provider 与 id 必填' })
      const info = await stream.resolveStreamInfo(provider, id, quality)
      if (!info.ok) {
        return sendJson(res, info.code === 'BAD_REQUEST' ? 400 : 404, info)
      }
      return sendJson(res, 200, info)
    },
  }))

  /** GET /dsh-music/stream-find?title=&artist=&duration=&skip=netease:1,qq:2：原平台只给试听 / 放不了 → 到别的平台找同一个录音的整首
   *  （stream-find.js；不绕过限制，对方不给整首就是没有）。没配 finder 的宿主回 ok:false, reason:'unsupported'。 */
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/stream-find',
    handler: async (req, res) => {
      const q = query(req)
      const title = String(q.get('title') || '').trim()
      if (!title) return sendJson(res, 400, { ok: false, reason: 'bad-request', message: 'title 必填' })
      if (!finder || typeof finder.findFullTrack !== 'function') return sendJson(res, 200, { ok: false, reason: 'unsupported', searched: [] })
      const skip = String(q.get('skip') || '').split(',').map((x) => x.trim()).filter(Boolean)
      /* 客户端发 durationMs；老式写法 duration 也认（曲线兼容，不另开一条路由） */
      const durationMs = Number(q.get('durationMs') || q.get('duration')) || 0
      const out = await finder.findFullTrack({ title, artist: String(q.get('artist') || '').trim(), durationMs, skip })
      return sendJson(res, 200, out)
    },
  }))

  /** GET|HEAD /dsh-music/stream：查地址 + 透传音频。 */
  disposers.push(webServer.register({
    kind: 'prefix',
    path: '/dsh-music/stream',
    auth: 'anonymous',
    handler: async (req, res) => {
      if (mediaCors(req, res)) return
      const q = query(req)
      const provider = String(q.get('provider') || '').trim()
      const id = String(q.get('id') || '').trim()
      const quality = normQuality(String(q.get('quality') || '').trim())
      if (!provider || !id) return sendJson(res, 400, { ok: false, code: 'BAD_REQUEST', message: 'provider 与 id 必填' })
      const info = await stream.resolveStreamInfo(provider, id, quality)
      if (!info.ok) {
        if (logger) logger.warn(`dsh-music: 无播放地址 ${provider} ${id} ${quality}（${info.case || 'no-audio'}）→ 客户端回退本地`)
        return sendJson(res, 404, { ok: false, code: 'NO_STREAM', case: info.case || 'no-audio', message: info.message || '平台未返回播放地址' })
      }
      await proxy(req, res, provider, id, quality, info)
    },
  }))

  return disposers
}

function releaseReader(reader) {
  try { reader.releaseLock() } catch { /* 已经释放过了 */ }
}

function plainBytes(part) {
  if (part instanceof Uint8Array) return part
  if (part && typeof part === 'object' && typeof part.byteLength === 'number') return new Uint8Array(part)
  if (Buffer.isBuffer(part)) return new Uint8Array(part)
  return new Uint8Array(0)
}
