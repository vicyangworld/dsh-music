/**
 * §3.6 说话 / 朗读时压低音量（接口形状参照 dsh-music-panel 的 audio-focus，代码自写）。
 *
 * 别的插件（朗读、语音助手、会议……）在自己要出声的时候调 POST /dsh-music/api/audio-focus/duck，
 * 音乐就按比例把音量压下去，说完了再调一次让它回来。每个理由（reason）各占一份：
 *  - 同时有几份时取压得最狠的那一份；
 *  - 每份带有效期（ttlMs，默认 60 秒，最长 5 分钟；给 0 = 不自动过期）——调用方崩了也不会把播放器一直压着；
 *  - 状态一变就经点歌队列广播给所有应用窗口（action: 'duck'），窗口里的播放器照着办。
 * 这里只算「现在该压到多少」，不碰音频：压音量在客户端做（乘在元素音量上，和响度均衡互不覆盖）。
 */

export const DEFAULT_DUCK_LEVEL = 0.3 // 压到原音量的 30%
export const DEFAULT_DUCK_FADE_MS = 300
export const DEFAULT_DUCK_TTL_MS = 60000
export const MAX_DUCK_TTL_MS = 300000

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const num = (v) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))

/** 理由只认小写字母、数字和 : _ -（1..64 位），别的字符一律当没给。 */
export function normalizeReason(value) {
  const reason = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return /^[a-z0-9:_-]{1,64}$/.test(reason) ? reason : ''
}

/**
 * 压低音量的登记簿。onChange(state)：状态变了（开始、结束、到期）时回调，回的是最新状态——
 * 由调用方决定怎么送到播放器。state: { active, level, fadeMs, reasons }；fadeMs 也用于「松开时淡回来」。
 */
export function createAudioFocus({ now = Date.now, onChange = null } = {}) {
  let duckLevel = DEFAULT_DUCK_LEVEL
  let duckFadeMs = DEFAULT_DUCK_FADE_MS
  const ducks = new Map() // reason → { level, fadeMs, expiresAt }
  let timer = null

  /** 清掉到期的，返回其中淡出最慢的那一份（松开时按它的 fadeMs 淡回来）。 */
  function prune(at) {
    let gone = null
    for (const [reason, entry] of ducks) {
      if (entry.expiresAt > 0 && entry.expiresAt <= at) {
        ducks.delete(reason)
        if (!gone || entry.fadeMs > gone.fadeMs) gone = entry
      }
    }
    return gone
  }

  function state(at = now()) {
    prune(at)
    let best = null
    for (const entry of ducks.values()) if (!best || entry.level < best.level) best = entry
    return { active: !!best, level: best ? best.level : 1, fadeMs: best ? best.fadeMs : 0, reasons: [...ducks.keys()] }
  }

  function emit(fadeOutMs = 0) {
    const next = state()
    if (!next.active && fadeOutMs > 0) next.fadeMs = fadeOutMs
    if (typeof onChange === 'function') onChange(next)
  }

  /** 盯着最早到期的那一份：到点清掉、通知出去，再接着盯剩下的里最早到期的那一份。
   *  只盯最早的一个就完了是不够的：两份同时在压、先到期的那份到点之后，后到期的那份就没有定时器了，
   *  它的到期只在下一次有人调 begin / end / 查状态时才顺带清掉——调用方要是已经崩了，播放器就一直被压着。 */
  // 定时器到点时偶尔比 Date.now() 早一两毫秒（两个钟不一样）：这时什么都没清掉，别白发一次一样的状态，至少等 1ms 再看。
  const EARLY_FIRE_RETRY_MS = 1

  function arm(minDelayMs = 0) {
    clearTimeout(timer)
    timer = null
    let first = 0
    for (const entry of ducks.values()) if (entry.expiresAt > 0 && (!first || entry.expiresAt < first)) first = entry.expiresAt
    if (!first) return
    timer = setTimeout(() => {
      timer = null
      const gone = prune(now())
      if (gone) emit(gone.fadeMs)
      arm(gone ? 0 : EARLY_FIRE_RETRY_MS)
    }, Math.max(minDelayMs, first - now()))
  }

  /** 听众的两项偏好：之后不带货（没给 level / fadeMs）的调用方按这个来。 */
  function configure(input) {
    if (!input || typeof input !== 'object') return { duckLevel, duckFadeMs }
    const level = num(input.duckLevel)
    const fade = num(input.duckFadeMs)
    if (level !== null) duckLevel = clamp(level, 0, 1)
    if (fade !== null) duckFadeMs = clamp(Math.round(fade), 0, 5000)
    return { duckLevel, duckFadeMs }
  }

  /** 开始压：{ reason, level?, fadeMs?, ttlMs? }。同一个理由重复调 = 续期 + 换参数。 */
  function begin(input = {}) {
    const reason = normalizeReason(input.reason)
    if (!reason) return null
    const level = num(input.level)
    const fade = num(input.fadeMs)
    const ttl = num(input.ttlMs)
    ducks.set(reason, {
      level: level === null ? duckLevel : clamp(level, 0, 1),
      fadeMs: fade === null ? duckFadeMs : clamp(Math.round(fade), 0, 5000),
      expiresAt: ttl === null ? now() + DEFAULT_DUCK_TTL_MS : ttl > 0 ? now() + clamp(Math.round(ttl), 0, MAX_DUCK_TTL_MS) : 0,
    })
    arm()
    emit()
    return state()
  }

  function end(reason) {
    const key = normalizeReason(reason)
    if (!key || !ducks.has(key)) return state()
    const gone = ducks.get(key)
    ducks.delete(key)
    arm()
    emit(gone.fadeMs)
    return state()
  }

  function clear() {
    ducks.clear()
    arm()
    emit()
    return state()
  }

  function dispose() {
    clearTimeout(timer)
    timer = null
    ducks.clear()
  }

  return { state, configure, begin, end, clear, dispose }
}

function readBody(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('请求体过大'))
        req.destroy()
      } else chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/** 三条路由：POST duck（开始 / 结束压低）、GET status（现在压到多少）、POST config（两项偏好）。 */
export function registerAudioFocusRoutes(webServer, { audioFocus, diagnostics }) {
  const info = (msg, data) => diagnostics?.info?.(msg, data)
  const sendJson = (res, status, value) => {
    const body = JSON.stringify(value)
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' })
    res.end(body)
  }
  const disposers = []
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/audio-focus/duck',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '方法不允许' })
      let body
      try { body = JSON.parse((await readBody(req)) || '{}') } catch { return sendJson(res, 400, { error: '请求体不是合法 JSON' }) }
      const reason = typeof body?.reason === 'string' ? body.reason.trim() : ''
      if (!reason) return sendJson(res, 400, { error: '缺少 reason' })
      if (!normalizeReason(reason)) return sendJson(res, 400, { error: 'reason 只能是小写字母、数字和 : _ -（1..64 位）' })
      if (typeof body?.active !== 'boolean') return sendJson(res, 400, { error: 'active 必须是布尔值' })
      const next = body.active ? audioFocus.begin({ reason, level: body.level, fadeMs: body.fadeMs, ttlMs: body.ttlMs }) : audioFocus.end(reason)
      info('audio-focus.duck', { reason, active: body.active, level: next.level })
      return sendJson(res, 200, { ok: true, ...next })
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/audio-focus/status',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '方法不允许' })
      return sendJson(res, 200, { ok: true, ...audioFocus.state() })
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/audio-focus/config',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '方法不允许' })
      let body
      try { body = JSON.parse((await readBody(req)) || '{}') } catch { return sendJson(res, 400, { error: '请求体不是合法 JSON' }) }
      return sendJson(res, 200, { ok: true, ...audioFocus.configure(body) })
    },
  }))
  return disposers
}
