/** 声音琥珀（Lyric Amber）：收藏此刻的歌词、曲目、窗外天气与一句随手注脚。
 *
 * 落盘：~/.dsh/dsh-music/amber.json（已登记到 data-map.js 的 history 类别）。
 * 纯本地、零上传，供面板「声音琥珀」书签与模型工具 `music_amber` / `music_context` 共用。 */
import { join } from 'node:path'

const FILE = 'amber.json'
const MAX_ITEMS = 500

const clip = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

function cleanCoverUrl(v) {
  const s = clip(v, 1024)
  if (!s) return null
  if (s.startsWith('/dsh-music/') || s.startsWith('https://') || s.startsWith('http://')) return s
  return null
}

function cleanWeather(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const scene = clip(v.scene, 32)
  const label = clip(v.label, 80)
  const phase = clip(v.phase, 16)
  if (!scene && !label) return null
  return { scene: scene || null, phase: phase || null, label: label || null }
}

export class AmberError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

export function createAmber({ storage, now = Date.now, logger } = {}) {
  const warn = (msg) => logger?.warn?.(msg)
  const file = () => join(storage.dataDir, FILE)
  let state = { version: 1, seq: 1, items: [] }
  let loaded = false
  let queue = Promise.resolve()
  const serialize = (fn) => {
    const p = queue.then(fn, fn)
    queue = p.catch(() => {})
    return p
  }

  async function load() {
    if (loaded) return state
    const saved = await storage.readJson(file(), null)
    if (saved && Array.isArray(saved.items)) {
      state = {
        version: 1,
        seq: Number(saved.seq) || saved.items.length + 1,
        items: saved.items.filter((it) => it && it.id && (it.lyric || it.title)),
      }
    }
    loaded = true
    return state
  }

  async function save() {
    await storage.writeJson(file(), state, { pretty: true })
  }

  function nextId() {
    state.seq = (Number(state.seq) || 1) + 1
    return `amb_${now().toString(36)}${state.seq.toString(36)}`
  }

  async function list({ limit = 100, offset = 0 } = {}) {
    await load()
    const lim = Math.min(Math.max(Number(limit) || 100, 1), MAX_ITEMS)
    const off = Math.max(Number(offset) || 0, 0)
    const items = state.items.slice(off, off + lim).map((it) => ({ ...it }))
    return { items, total: state.items.length }
  }

  async function add(input = {}) {
    return serialize(async () => {
      await load()
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new AmberError('请求体必须是 JSON 对象', 400)
      }
      const title = clip(input.title, 200)
      const lyric = clip(input.lyric, 600)
      if (!title && !lyric) {
        throw new AmberError('至少要有歌名或一句歌词才能封存声音琥珀', 400)
      }
      const timeSecRaw = Number(input.timeSec)
      const item = {
        id: nextId(),
        createdAt: Number.isFinite(Number(input.createdAt)) ? Number(input.createdAt) : now(),
        trackId: clip(input.trackId, 512) || null,
        title: title || '未命名曲目',
        artist: clip(input.artist, 200) || '未知歌手',
        album: clip(input.album, 200),
        coverUrl: cleanCoverUrl(input.coverUrl),
        lyric,
        trans: clip(input.trans, 600),
        note: clip(input.note, 300),
        timeSec: Number.isFinite(timeSecRaw) && timeSecRaw >= 0 ? Math.round(timeSecRaw * 10) / 10 : null,
        weather: cleanWeather(input.weather),
        source: clip(input.source, 32) || 'manual',
      }
      state.items.unshift(item)
      if (state.items.length > MAX_ITEMS) state.items.length = MAX_ITEMS
      await save()
      return { ...item }
    })
  }

  async function remove(id) {
    return serialize(async () => {
      await load()
      const clean = clip(id, 128)
      const before = state.items.length
      state.items = state.items.filter((it) => it.id !== clean)
      if (state.items.length === before) throw new AmberError('这条声音琥珀不存在', 404)
      await save()
      return { ok: true, id: clean }
    })
  }

  async function forget() {
    await queue.catch(() => {})
    state = { version: 1, seq: 1, items: [] }
    loaded = false
  }

  return { list, add, remove, file, forget, warn }
}

/** 路由：GET / POST /dsh-music/api/amber；DELETE /dsh-music/api/amber/<id> */
export function registerAmberRoutes(webServer, { amber, logger } = {}) {
  if (!webServer || typeof webServer.register !== 'function' || !amber) return []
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
  const readBody = (req, limit = 64 * 1024) => new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) { reject(new Error('请求体过大')); req.destroy() }
      else chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
  const handle = async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://dsh-music.local')
    if (!/^\/dsh-music\/api\/amber(\/|$)/.test(url.pathname)) return sendJson(res, 404, { error: 'not found' })
    const rest = url.pathname.replace(/^\/dsh-music\/api\/amber\/?/, '')
    if (req.method === 'GET' && !rest) {
      const limit = url.searchParams.get('limit')
      const offset = url.searchParams.get('offset')
      try {
        return sendJson(res, 200, await amber.list({ limit, offset }))
      } catch (err) {
        warn(`dsh-music: 读声音琥珀失败: ${err.message}`)
        return sendJson(res, 500, { error: '读声音琥珀失败' })
      }
    }
    if (req.method === 'POST' && !rest) {
      let body
      try {
        body = JSON.parse((await readBody(req)) || '{}')
      } catch {
        return sendJson(res, 400, { error: '请求体不是合法 JSON' })
      }
      try {
        const item = await amber.add(body)
        return sendJson(res, 200, { item })
      } catch (err) {
        if (err instanceof AmberError) return sendJson(res, err.status, { error: err.message })
        warn(`dsh-music: 保存声音琥珀失败: ${err.message}`)
        return sendJson(res, 500, { error: '保存声音琥珀失败' })
      }
    }
    if (req.method === 'DELETE' && rest && !rest.includes('/')) {
      try {
        return sendJson(res, 200, await amber.remove(decodeURIComponent(rest)))
      } catch (err) {
        if (err instanceof AmberError) return sendJson(res, err.status, { error: err.message })
        warn(`dsh-music: 删除声音琥珀失败: ${err.message}`)
        return sendJson(res, 500, { error: '删除声音琥珀失败' })
      }
    }
    return sendJson(res, 405, { error: '方法不允许' })
  }
  return [webServer.register({ kind: 'prefix', path: '/dsh-music/api/amber', handler: handle })]
}
