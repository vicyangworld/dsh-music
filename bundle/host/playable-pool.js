/** AI-Native 统一可播曲目池与本地缓存歌词闪电检索（零外部依赖、纯本地只读）：
 *  - 合并本地曲库（library）与跨平台已核实音源的在线喜欢曲目（likes.json），按「歌手::歌名」本地优先去重；
 *  - 为未下载到本地的喜欢曲目赋标准合成 ID `online:<provider>:<id>` 与 `/dsh-music/stream` 直连地址；
 *  - 全量扫描 `<dataDir>/cache/lyrics/*.json`（600+ 首实测 ~70ms，带短期内存快照缓存二次检索 < 2ms），
 *    支持跨曲库按意象/台词寻宝并返回精确时间戳与提前 3 秒的高光切入点 `seekSec`。
 */
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { likeKey } from './likes.js'

export const ONLINE_STREAM_PROVIDERS = Object.freeze(['netease', 'qq', 'qishui', 'youtube'])
const ONLINE_TRACK_RE = /^online:(netease|qq|qishui|youtube):([^:\s]+)$/

export function buildStreamUrl(provider, id) {
  return `/dsh-music/stream?provider=${encodeURIComponent(provider)}&id=${encodeURIComponent(id)}`
}

export function parseOnlineTrackId(trackId) {
  const m = ONLINE_TRACK_RE.exec(String(trackId ?? ''))
  if (!m) return null
  const provider = m[1]
  const id = m[2]
  return { provider, id, audioUrl: buildStreamUrl(provider, id), onlineSource: { provider, id } }
}

/** 从 likes.json 的单条记录提取可直接取流的平台音源（netease / qq / qishui / youtube）。 */
export function extractOnlineSource(entry) {
  if (!entry || typeof entry !== 'object') return null
  const sources = entry.sources && typeof entry.sources === 'object' ? entry.sources : null
  if (sources) {
    for (const provider of ONLINE_STREAM_PROVIDERS) {
      const raw = sources[provider]?.id
      const id = raw != null ? String(raw).trim() : ''
      if (id) return { provider, id }
    }
  }
  const hit = entry.source?.status === 'found' ? entry.source?.hit : null
  if (hit && typeof hit === 'object') {
    const vid = hit.verification?.videoId ? String(hit.verification.videoId).trim() : ''
    if (vid) return { provider: 'youtube', id: vid }
    const p = typeof hit.platform === 'string' ? hit.platform.trim() : ''
    const pid = hit.id != null ? String(hit.id).trim() : ''
    if (ONLINE_STREAM_PROVIDERS.includes(p) && pid) return { provider: p, id: pid }
  }
  return null
}

/** 将在线喜欢条目转为客户端与歌单通用的可播曲目对象。 */
export function onlineTrackFromLike(entry, src = extractOnlineSource(entry)) {
  if (!entry || !src || !entry.title) return null
  const id = `online:${src.provider}:${src.id}`
  const durationMs = Number(entry.durationMs) > 0 ? Number(entry.durationMs) : (Number(entry.source?.hit?.durationMs) > 0 ? Number(entry.source.hit.durationMs) : 0)
  const duration = durationMs > 0 ? Math.round(durationMs / 1000) : 0
  return {
    id,
    title: String(entry.title || '').trim(),
    artist: String(entry.artist || '').trim(),
    album: String(entry.album || entry.source?.hit?.album || '').trim(),
    duration,
    durationMs: durationMs || null,
    coverUrl: entry.coverUrl || null,
    audioUrl: buildStreamUrl(src.provider, src.id),
    onlineSource: { provider: src.provider, id: src.id },
    sources: entry.sources || { [src.provider]: { id: src.id } },
    origin: 'liked-online',
    liked: true,
  }
}

/** 客户端点歌执行者所需的精简可播载荷。 */
export function packPlayableTrack(t) {
  if (!t || !t.id) return null
  const online = t.onlineSource || parseOnlineTrackId(t.id)?.onlineSource || null
  const audioUrl = t.audioUrl || (online ? buildStreamUrl(online.provider, online.id) : `/dsh-music/audio/${encodeURIComponent(t.id)}`)
  return {
    id: t.id,
    title: t.title || '',
    artist: t.artist || '',
    album: t.album || '',
    duration: Number(t.duration) > 0 ? Math.round(Number(t.duration)) : null,
    coverUrl: t.coverUrl || (!online ? `/dsh-music/cover/${encodeURIComponent(t.id)}` : null),
    audioUrl,
    ...(online ? { onlineSource: online, provider: online.provider, platformId: online.id } : {}),
  }
}

async function readLikeEntries({ likes, storage }) {
  if (likes && typeof likes.list === 'function') {
    try {
      const snap = await likes.list()
      if (Array.isArray(snap?.items)) return snap.items
    } catch { /* 回退直接读盘 */ }
  }
  if (storage && typeof storage.readJson === 'function' && storage.dataDir) {
    try {
      const raw = await storage.readJson(join(storage.dataDir, 'likes.json'), null)
      if (raw?.items) return Array.isArray(raw.items) ? raw.items : Object.values(raw.items)
    } catch { /* ignore */ }
  }
  return []
}

/** 汇总「本地已扫曲目 + 未下载但带可播平台音源的喜欢曲目」（本地优先去重）。 */
export async function collectPlayablePool({ library, likes, storage, scanWaitMs = 8000 } = {}) {
  if (typeof library?.ensureScanned === 'function') {
    let timer = null
    await Promise.race([
      Promise.resolve().then(() => library.ensureScanned()).catch(() => {}),
      new Promise((resolve) => { timer = setTimeout(resolve, scanWaitMs) }),
    ])
    clearTimeout(timer)
  }
  const localTracks = ((library?.snapshot?.() || {}).tracks || []).filter((t) => t && t.id && t.title)
  const seenKeys = new Set()
  const pool = []
  for (const t of localTracks) {
    seenKeys.add(likeKey(t.artist || '', t.title || ''))
    pool.push({ ...t, origin: 'library' })
  }
  if (!likes && !storage) return { tracks: pool, localCount: localTracks.length, onlineCount: 0 }

  const likeEntries = await readLikeEntries({ likes, storage })
  let onlineCount = 0
  for (const entry of likeEntries) {
    if (!entry || !entry.title || entry.trackId) continue
    const k = entry.key || likeKey(entry.artist || '', entry.title || '')
    if (seenKeys.has(k)) continue
    const online = onlineTrackFromLike(entry)
    if (!online) continue
    seenKeys.add(k)
    pool.push(online)
    onlineCount++
  }
  return { tracks: pool, localCount: localTracks.length, onlineCount }
}

const synHash = (rawId) => `syn_${createHash('sha1').update(String(rawId)).digest('hex').slice(0, 16)}`
const LYRIC_INDEX_TTL_MS = 8000

export function createLyricSearchIndex({ storage, library, likes } = {}) {
  let memo = { at: 0, dir: '', docs: [] }

  async function loadDocs() {
    const dir = storage?.dataDir ? join(storage.dataDir, 'cache', 'lyrics') : ''
    if (!dir) return []
    const now = Date.now()
    if (memo.dir === dir && now - memo.at < LYRIC_INDEX_TTL_MS && memo.docs.length) return memo.docs
    let names = []
    try { names = await readdir(dir) } catch { return [] }
    const jsonFiles = names.filter((f) => f.endsWith('.json'))
    const docs = []
    await Promise.all(jsonFiles.map(async (f) => {
      try {
        const raw = await readFile(join(dir, f), 'utf8')
        const j = JSON.parse(raw)
        if (!j || j.source === 'none' || j.source === 'instrumental' || j.instrumental) return
        const lines = Array.isArray(j.data?.lines) ? j.data.lines : (Array.isArray(j.lines) ? j.lines : [])
        const plain = typeof j.data?.plain === 'string' ? j.data.plain : (typeof j.plain === 'string' ? j.plain : '')
        if (!lines.length && !plain) return
        docs.push({ cacheId: f.slice(0, -5), cand: j.cand || null, lines, plain })
      } catch { /* 单文件损坏忽略 */ }
    }))
    memo = { at: now, dir, docs }
    return docs
  }

  async function search(query, { limit = 8 } = {}) {
    const terms = String(query ?? '')
      .toLowerCase()
      .split(/[\s,，、/|;；]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 1)
      .slice(0, 8)
    if (!terms.length) return { totalScanned: 0, hits: [] }

    const [docs, { tracks }] = await Promise.all([
      loadDocs(),
      collectPlayablePool({ library, likes, storage }),
    ])
    const byId = new Map()
    const bySyn = new Map()
    for (const t of tracks) {
      byId.set(t.id, t)
      bySyn.set(synHash(t.id), t)
      if (t.artist || t.title) bySyn.set(synHash(`liked::${t.artist || ''}::${t.title || ''}`), t)
    }

    const scored = []
    for (const doc of docs) {
      const track = byId.get(doc.cacheId) || bySyn.get(doc.cacheId) || null
      const title = track?.title || doc.cand?.title || ''
      const artist = track?.artist || (Array.isArray(doc.cand?.artists) ? doc.cand.artists.join(' / ') : '')
      if (!title && !track) continue

      const matchedSet = new Set()
      let bestLine = null
      let bestScore = 0
      if (doc.lines.length) {
        for (const row of doc.lines) {
          const text = String(row?.text || '').trim()
          const trans = row?.trans ? String(row.trans).trim() : ''
          if (!text && !trans) continue
          const hay = `${text} ${trans}`.toLowerCase()
          const rowTerms = terms.filter((term) => hay.includes(term))
          if (!rowTerms.length) continue
          for (const rt of rowTerms) matchedSet.add(rt)
          const rowScore = rowTerms.length * 10 + (Number.isFinite(row.time) ? 2 : 0)
          if (rowScore > bestScore) {
            bestScore = rowScore
            bestLine = { timeSec: Number.isFinite(row.time) ? Math.round(row.time * 10) / 10 : null, text, trans: trans || null }
          }
        }
      } else if (doc.plain) {
        const hay = doc.plain.toLowerCase()
        for (const term of terms) if (hay.includes(term)) matchedSet.add(term)
        if (matchedSet.size) {
          const snippet = doc.plain.split(/\r?\n/).find((l) => terms.some((t) => l.toLowerCase().includes(t))) || doc.plain.slice(0, 80)
          bestLine = { timeSec: null, text: snippet.trim().slice(0, 120), trans: null }
        }
      }
      if (!matchedSet.size || !bestLine) continue

      const totalScore = matchedSet.size * 100 + bestScore + (track ? 20 : 0)
      scored.push({
        score: totalScore,
        trackId: track?.id || null,
        title: title || '未知曲目',
        artist: artist || '未知歌手',
        album: track?.album || '',
        origin: track?.origin || 'cache-only',
        playable: Boolean(track?.id),
        timeSec: bestLine.timeSec,
        seekSec: bestLine.timeSec != null ? Math.max(0, Math.round((bestLine.timeSec - 3) * 10) / 10) : null,
        line: bestLine.text,
        trans: bestLine.trans,
        matchedTerms: [...matchedSet],
      })
    }

    scored.sort((a, b) => b.score - a.score)
    const cap = Math.min(15, Math.max(1, Number(limit) || 8))
    return {
      totalScanned: docs.length,
      totalMatched: scored.length,
      hits: scored.slice(0, cap).map(({ score, ...rest }) => rest),
    }
  }

  return { search }
}
