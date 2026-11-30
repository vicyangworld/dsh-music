/** 十八期：喜欢列表「一键入库」任务——把还没入库的 ♥ 逐首核实音源，找到的就交给下载管线。
 * 一条路收口三种触发：曲库/「我喜欢」页头的「一键入库 N 首」、空态主按钮、点一首还没入库的歌（front=true 置顶）。
 * 语义：
 *  - 串行、跟随 MusicBrainz 全局限速（reco/mb.js ≤1 req/s，这里只在真的联网后才 sleep）；
 *  - 后台已找到的（likes.json source.status=found 且版本一致）直接用、不联网；none 且 7 天内查过的也不重查；
 *  - 其余走 match.js 浅层查询链（deep=false，与后台扫描同一套规则；候选由 match.js 写回，用户可在列表里拍板）；
 *  - 核实过的每凑满 20 首交给 download.enqueue（≤20 一批；front 的单独一批置顶），下载仍由既有串行管线完成；
 *  - 任务在主机端跑，面板切走也不中断；再点一次 = 把新 key 追加到同一任务（front → 插到队首）。
 * 进度：status() → { running, runId, total, done, found, none, failed, skipped, queued, pending, items, error, startedAt, finishedAt, cancelled }
 *   items（最近 MAX_ITEMS 条）：{ key, artist, title, status: checking|queued|none|skip|error, note, candidates, front, runId }
 * 红线：不并发、先核实再下载、只写 ~/Music/dsh-music/（由 download 管线保证）、绝不读 spotify-sync 凭据。 */
import { SCAN_VERSION } from './match.js'

const NONE_TTL_MS = 7 * 24 * 3600 * 1000
const GAP_MS = 400
const CHUNK = 20
const MAX_QUEUE = 5000
const MAX_ITEMS = 200

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function createIngest({ likes, matcher, download, logger, now = () => Date.now(), gapMs = GAP_MS, chunk = CHUNK }) {
  const warn = (msg) => logger?.warn?.(msg)
  const state = {
    running: false, runId: null, total: 0, done: 0, found: 0, none: 0, failed: 0, skipped: 0, queued: 0,
    error: null, startedAt: null, finishedAt: null, cancelled: false,
  }
  let items = [] // 明细（只保留最近 MAX_ITEMS 条；界面只展示尾部）
  const queue = [] // 待处理 { key, front }
  const queuedKeys = new Set()
  let buffer = [] // 已核实、等待成批交给下载管线 { hit, front, entry }
  let disposed = false

  function status() {
    return { ...state, pending: queue.length, items: items.slice(-MAX_ITEMS), downloadRunning: !!download.isRunning() }
  }

  /** 收下一批 key：all = 所有还没入库的喜欢条目；front = 插到队首（用户点了想先听的那首）。返回新收下的条数。 */
  async function accept({ keys, all = false, front = false, limit = 0 } = {}) {
    if (disposed) return 0
    let list = []
    if (all) list = await likes.missingKeys()
    else if (Array.isArray(keys)) list = keys.filter((k) => typeof k === 'string' && k)
    const add = []
    for (const key of list) {
      if (queuedKeys.has(key)) continue
      if (limit && add.length >= limit) break
      if (queue.length + add.length >= MAX_QUEUE) break
      queuedKeys.add(key)
      add.push({ key, front: !!front })
    }
    if (!add.length) return 0
    if (front) queue.unshift(...add)
    else queue.push(...add)
    // 运行中追加 → 同一任务继续计数；空闲时由 pump 开新任务并重置计数
    if (state.running) state.total += add.length
    state.finishedAt = null
    pump()
    return add.length
  }

  /** 停止：清掉还没开始的；正在核实的那首做完就收尾（已交给下载管线的照常下载）。 */
  function cancel() {
    /* 任务已经结束（或根本没在跑）时不改状态：否则前端会把一次正常完成误标成「已停止」 */
    if (!state.running && !queue.length) return 0
    state.cancelled = true
    for (const job of queue) queuedKeys.delete(job.key)
    const dropped = queue.length
    queue.length = 0
    return dropped
  }

  /** 把核实过的 hit 成批交给下载管线：front 的单独一批置顶，其余按 ≤chunk 一批排到队尾（运行中并入当前批次）。 */
  async function flush() {
    if (!buffer.length) return
    const batch = buffer
    buffer = []
    const deliver = async (list, isFront) => {
      for (let i = 0; i < list.length; i += chunk) {
        const part = list.slice(i, i + chunk)
        try {
          const { snapshot } = download.enqueue(part.map((p) => p.hit), { front: isFront })
          for (const p of part) {
            p.entry.status = 'queued'
            p.entry.runId = snapshot.runId
            state.queued += 1
          }
        } catch (err) {
          warn(`dsh-music: 入库任务交给下载管线失败: ${err.message}`)
          for (const p of part) {
            p.entry.status = 'error'
            p.entry.note = String(err.message || err).slice(0, 160)
            state.failed += 1
          }
        }
      }
    }
    await deliver(batch.filter((p) => p.front), true)
    await deliver(batch.filter((p) => !p.front), false)
  }

  /** 处理一首。返回是否联网过（调用方据此 sleep，跟随全局限速）。 */
  async function process(job) {
    const { key, front } = job
    const entry = { key, artist: '', title: '', status: 'checking', note: null, candidates: 0, front, runId: null }
    items.push(entry)
    if (items.length > MAX_ITEMS * 2) items = items.slice(-MAX_ITEMS)
    let item = null
    try { item = await likes.get(key) } catch { /* 读不到 = 当作不存在 */ }
    if (!item) {
      entry.status = 'skip'
      entry.note = 'removed'
      state.skipped += 1
      return false
    }
    entry.artist = item.artist || ''
    entry.title = item.title || ''
    let inLib = false
    try { inLib = await likes.inLibrary(key) } catch { /* 扫描失败就当没入库，继续核实 */ }
    if (inLib) {
      entry.status = 'skip'
      state.skipped += 1
      return false
    }
    const prev = item.source && typeof item.source === 'object' ? item.source : null
    let hit = prev && prev.status === 'found' && prev.hit && prev.hit.verification && prev.v === SCAN_VERSION ? prev.hit : null
    if (hit) {
      // 后台扫描已核实留档；这里再保险留档一次（与 POST /api/download 路由同口径）
      try { await download.archiveVerification(hit) } catch (err) { warn(`dsh-music: 匹配核实留档失败: ${err.message}`) }
      push(hit, front, entry)
      return false
    }
    if (prev && prev.status === 'none' && now() - (Number(prev.checkedAt) || 0) < NONE_TTL_MS) {
      entry.status = 'none'
      entry.candidates = Array.isArray(prev.candidates) ? prev.candidates.length : 0
      entry.note = 'recent'
      state.none += 1
      return false
    }
    let res = null
    try {
      res = await matcher.match(item, { deep: false, key })
    } catch (err) {
      entry.status = 'error'
      entry.note = String((err && err.message) || err).slice(0, 160)
      state.failed += 1
      state.error = entry.note
      return true
    }
    hit = res && res.hit && res.hit.verification ? res.hit : null
    if (hit) push(hit, front, entry)
    else {
      entry.status = 'none'
      entry.candidates = res && Array.isArray(res.candidates) ? res.candidates.length : 0
      state.none += 1
    }
    return true
  }

  function push(hit, front, entry) {
    buffer.push({ hit, front, entry })
    state.found += 1
    entry.status = 'verifying'
  }

  let pumping = null
  function pump() {
    if (pumping || disposed) return pumping
    if (!queue.length) return null
    if (!state.running) {
      // 新任务：清掉上一轮的计数与明细，换个 runId（前端据此区分"新的一轮"）
      Object.assign(state, {
        runId: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        total: queue.length, done: 0, found: 0, none: 0, failed: 0, skipped: 0, queued: 0, error: null, cancelled: false,
      })
      items = []
    }
    pumping = (async () => {
      state.running = true
      state.error = null
      state.startedAt = now()
      state.finishedAt = null
      try {
        while (queue.length && !disposed && !state.cancelled) {
          const job = queue.shift()
          queuedKeys.delete(job.key)
          const needNet = await process(job)
          state.done += 1
          if (buffer.length >= chunk) await flush()
          if (needNet) await sleep(gapMs)
        }
      } catch (err) {
        warn(`dsh-music: 入库任务出错: ${err.message}`)
        state.error = err.message
      } finally {
        try { await flush() } catch (err) { warn(`dsh-music: 入库任务收尾失败: ${err.message}`) }
        state.running = false
        state.finishedAt = now()
        pumping = null
        // 收尾期间又有新 key 进来 → 接着跑
        if (queue.length && !disposed && !state.cancelled) pump()
      }
    })()
    return pumping
  }

  function dispose() {
    disposed = true
    cancel()
  }

  return { accept, cancel, status, dispose }
}

export function registerIngestRoutes(webServer, { ingest, logger }) {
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
  const disposers = []
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/liked/ingest',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '方法不允许' })
      const body = await readJsonBody(req, res)
      if (!body) return
      try {
        const accepted = await ingest.accept({
          keys: body.keys,
          all: body.all === true,
          front: body.front === true,
          limit: Number.isFinite(body.limit) ? Math.max(0, Math.floor(body.limit)) : 0,
        })
        return sendJson(res, 202, { ...ingest.status(), accepted })
      } catch (err) {
        warn(`dsh-music: 入库任务错误: ${err.message}`)
        return sendJson(res, 500, { error: '入库任务内部错误' })
      }
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/liked/ingest/status',
    handler: (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '方法不允许' })
      return sendJson(res, 200, ingest.status())
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/liked/ingest/cancel',
    handler: (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '方法不允许' })
      ingest.cancel()
      return sendJson(res, 200, ingest.status())
    },
  }))
  return disposers
}
