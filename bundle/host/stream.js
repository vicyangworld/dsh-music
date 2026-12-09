/**
 * 取流对齐（0.8.29，照面板 dsh-music-panel 的 online/stream）：
 *
 * 客户端要播某首歌时先经这里向平台要一个**临时播放地址**（带签名、几分钟有效），再由宿主
 * 透传上游音频（Range 透传 + 嗅探 content-type + 206 改写），不在本地存音频副本。
 * 拿不到地址（未登录 / 无版权 / VIP 只给试听）→ 返回 NO_STREAM，客户端回退本地音频。
 *
 * 两条路由（照面板 /online/stream-info + /online/stream）：
 *   - GET  /dsh-music/stream-info?provider=&id=&quality=  → 只查地址不取流
 *     { ok: true, url, quality, preview, clipStartMs? } 或 { ok: false, code, case?, message }
 *   - GET /dsh-music/stream?provider=&id=&quality=        → 查地址 + 透传音频（支持 Range / HEAD）
 *     content-type 嗅探上游；x-music-preview / x-music-preview-start-ms / replayGain 头；
 *     bytes=0-&&200&&content-length → 改写 206；seekStart>0&&200 → 全读切片 206；
 *     404 NO_STREAM（客户端回退本地）；416；502 UPSTREAM_FAILED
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

const ONLINE_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

/** 各平台 Referer（照面板 ONLINE_REFERERS）。 */
const ONLINE_REFERERS = {
  netease: 'https://music.163.com/',
  qq: 'https://y.qq.com/',
  qishui: 'https://music.douyin.com/',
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
      entries.set(key(provider, id, quality), { value, expiresAt: now() + ttlMs })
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
 *     { ok: false, code: 'NO_STREAM', case?: 'region-restricted'|'no-audio', message }
 *   地址缓存 4 分钟；缓存 miss 才打平台接口。
 */
export function createStreamService(opts = {}) {
  const providers = opts.providers || {}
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
    const p = providers[provider]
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
      value = await providers[key].stream(cookieOf(key), trackId, q)
    } catch (err) {
      if (logger) logger.warn(`dsh-music: 取流失败 ${key} ${trackId} ${q}: ${err && err.message ? err.message : String(err)}`)
      return { ok: false, code: 'NO_STREAM', case: 'no-audio', message: '取流失败' }
    }
    if (!value || !value.url) {
      return { ok: false, code: 'NO_STREAM', case: 'no-audio', message: '平台未返回播放地址' }
    }
    cache.remember(key, trackId, q, value)
    return { ok: true, ...value }
  }

  return { resolveStreamInfo, cache, cookieOf }
}

/**
 * 路由注册（照面板 online/stream 的代理流程；返回 disposers）。
 * 透传：上游 200/206/416 原样转；200 + bytes=0- 有 content-length → 改写 206；
 * seekStart>0 + 200 → 全读切片 206；404/408/429/>=500 → drop 缓存后 502。
 */
export function registerStreamRoutes(webServer, opts = {}) {
  const stream = opts.stream
  const logger = opts.logger || null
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

  /** 上游响应 → 客户端响应：嗅探 content-type、透传 Range 相关头、body 流式转发。 */
  async function proxy(req, res, provider, id, quality, info) {
    const rangeHeader = req.headers && req.headers.range ? String(req.headers.range) : ''
    const range = parseRange(rangeHeader)
    const seekStart = range && range.start != null ? range.start : 0
    const referer = ONLINE_REFERERS[provider] || ONLINE_REFERERS.qq
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 15000)
    const timeoutId = timeout
    if (typeof timeoutId.unref === 'function') timeoutId.unref()

    let upstream
    try {
      upstream = await fetch(info.url, {
        headers: {
          'User-Agent': ONLINE_UA,
          Referer: referer,
          ...(rangeHeader ? { Range: rangeHeader } : {}),
        },
        signal: controller.signal,
      })
    } catch (err) {
      clearTimeout(timeoutId)
      if (res.writableEnded || res.destroyed) return
      sendJson(res, 502, { ok: false, code: 'UPSTREAM_FAILED', message: err && err.message ? err.message : '上游取流失败' })
      return
    }
    clearTimeout(timeoutId)

    /* 416 → 416（带 content-range） */
    if (upstream.status === 416) {
      const headers = {}
      const cr = upstream.headers.get('content-range')
      if (cr) headers['content-range'] = cr
      res.writeHead(416, headers)
      res.end()
      return
    }

    /* CDN 失败 → 丢缓存 + 502 */
    if (!upstream.ok) {
      stream.cache.drop(provider, id, quality)
      if (retriableStatus(upstream.status)) {
        const msg = upstreamFailureMessage(upstream.status)
        if (logger) logger.warn(`dsh-music: 取流上游失败 ${provider} ${id} ${quality}: ${msg}`)
        sendJson(res, 502, { ok: false, code: 'UPSTREAM_FAILED', message: msg })
      } else {
        sendJson(res, 502, { ok: false, code: 'UPSTREAM_FAILED', message: upstreamFailureMessage(upstream.status) })
      }
      return
    }

    /* content-type：嗅探优先，其次按上游头 / URL / 音质猜 */
    const upstreamType = upstream.headers.get('content-type') || ''
    let sniffed = null
    let firstChunk = null
    let bodyReader = null
    const canSniff = (!rangeHeader) || seekStart === 0
    if (canSniff && upstream.body) {
      try {
        const reader = upstream.body.getReader()
        const { value, done } = await reader.read()
        if (done) {
          reader.releaseLock()
        } else {
          firstChunk = value
          sniffed = sniffAudioMime(value)
          bodyReader = reader
        }
      } catch {
        /* 嗅探失败：按头猜 */
      }
    }

    const contentType = sniffed || audioMime(upstreamType, info.url, quality)
    const headers = {
      'content-type': contentType,
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
    }
    if (upstream.headers.get('content-length')) headers['content-length'] = upstream.headers.get('content-length')
    if (upstream.headers.get('content-range')) headers['content-range'] = upstream.headers.get('content-range')
    if (info.preview) {
      headers['x-music-preview'] = '1'
      if (info.clipStartMs) headers['x-music-preview-start-ms'] = String(info.clipStartMs)
    }

    /* bytes=0- && 200 && 有 content-length → 改写 206（浏览器进度条/拖动需要 206） */
    if (upstream.status === 200 && range && range.start === 0 && range.end == null && headers['content-length']) {
      const total = Number(headers['content-length'])
      headers['content-range'] = `bytes 0-${Math.max(0, total - 1)}/${total}`
      res.writeHead(206, headers)
    } else if (upstream.status === 200 && seekStart > 0) {
      /* 全读切片 206（上游不支持 Range 时宿主自己切） */
      const chunks = []
      try {
        for await (const part of upstream.body) chunks.push(plainBytes(part))
      } catch (err) {
        sendJson(res, 502, { ok: false, code: 'UPSTREAM_RANGE_FAILED', message: err && err.message ? err.message : '切片失败' })
        return
      }
      const total = chunks.reduce((n, c) => n + c.length, 0)
      if (seekStart >= total) {
        res.writeHead(416, { 'content-range': `bytes */${total}` })
        res.end()
        return
      }
      headers['content-length'] = String(total - seekStart)
      headers['content-range'] = `bytes ${seekStart}-${total - 1}/${total}`
      res.writeHead(206, headers)
      res.end(Buffer.concat(chunks).subarray(seekStart))
      return
    } else {
      res.writeHead(upstream.status === 200 ? 200 : upstream.status, headers)
    }

    /* HEAD：不发 body */
    if (req.method === 'HEAD') {
      if (bodyReader) bodyReader.cancel().catch(() => {})
      res.end()
      return
    }

    /* body：有 firstChunk 先写它，再循环读 */
    const writeChunk = (chunk) => {
      if (!chunk || chunk.length === 0) return true
      return res.write(plainBytes(chunk))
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

    try {
      if (firstChunk) {
        if (!writeChunk(firstChunk)) await awaitDrain()
      }
      if (bodyReader) {
        for (;;) {
          const { value, done } = await bodyReader.read()
          if (done) break
          if (res.writableEnded || res.destroyed) {
            bodyReader.cancel().catch(() => {})
            break
          }
          if (!writeChunk(value)) await awaitDrain()
        }
      } else {
        for await (const part of upstream.body) {
          if (res.writableEnded || res.destroyed) break
          if (!writeChunk(part)) await awaitDrain()
        }
      }
    } catch (err) {
      if (logger) logger.warn(`dsh-music: 取流转发中断 ${provider} ${id} ${quality}: ${err && err.message ? err.message : String(err)}`)
    }
    res.end()
  }

  /** GET /dsh-music/stream-info：只查地址。 */
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/stream-info',
    handler: async (req, res) => {
      const q = query(req)
      const provider = String(q.get('provider') || '').trim()
      const id = String(q.get('id') || '').trim()
      const quality = String(q.get('quality') || '').trim() || DEFAULT_QUALITY
      if (!provider || !id) return sendJson(res, 400, { ok: false, code: 'BAD_REQUEST', message: 'provider 与 id 必填' })
      const info = await stream.resolveStreamInfo(provider, id, quality)
      if (!info.ok) {
        return sendJson(res, info.code === 'BAD_REQUEST' ? 400 : 404, info)
      }
      return sendJson(res, 200, info)
    },
  }))

  /** GET|HEAD /dsh-music/stream：查地址 + 透传音频。 */
  disposers.push(webServer.register({
    kind: 'prefix',
    path: '/dsh-music/stream',
    handler: async (req, res) => {
      if (mediaCors(req, res)) return
      const q = query(req)
      const provider = String(q.get('provider') || '').trim()
      const id = String(q.get('id') || '').trim()
      const quality = String(q.get('quality') || '').trim() || DEFAULT_QUALITY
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

function plainBytes(part) {
  if (part instanceof Uint8Array) return part
  if (part && typeof part === 'object' && typeof part.byteLength === 'number') return new Uint8Array(part)
  if (Buffer.isBuffer(part)) return new Uint8Array(part)
  return new Uint8Array(0)
}