/** 歌单（播放列表）服务：曲库内智能歌单（方案 A）+ 手动/外部歌单的持久化 CRUD。
 *
 * 数据：~/.dsh/dsh-music/playlists.json（CONSTRAINTS #11：只写数据目录）
 *   { version: 1, seq, playlists: [Playlist] }
 * Playlist = { id, title, desc, source: 'generate'|'manual'|'story', frozen, params, createdAt, updatedAt,
 *              items: [{ trackId|null, artist, title, album, durationMs, coverUrl, reason, affinity, position }], durationMs }
 *
 * generate() 全程不联网做选歌（候选 100% 来自本地曲库、立即可播、零幻觉零核实）；MusicBrainz 歌手标签
 * 只作为「流派匹配」的辅助信号（可选注入 discover，带缓存、整体限时，失败自动退回字串匹配）。
 * 排序交给 reco/sequence.js（同歌手不连排 / 探索位交错 / 按时长截断）。不启用 LLM（2026-11-12 决定）。 */
import { join } from 'node:path'
import { interpretStyle, STYLE_DICT } from './reco/style.js'
import { normKey } from './reco/quota.js'
import { detectLanguage } from './reco/diversity.js'
import { scoreCandidate, describeCandidate, orderTracks, exploreEveryOf } from './reco/sequence.js'
import { onlineTrackFromLike } from './playable-pool.js'

const FILE = 'playlists.json'
const MAX_PLAYLISTS = 60
const MAX_QUERY = 200
const MAX_ITEMS = 500
const DAY = 24 * 60 * 60 * 1000

/** detectLanguage 的四类输出 ← 风格词典里的语言标签 / 客户端语言选项。 */
const LANGUAGE_ALIAS = {
  华语: ['华语', 'chinese', 'mandopop', 'cantonese', '国语', '中文', '中国风'],
  日语: ['日语', 'japanese', '日文'],
  韩语: ['韩语', 'korean', '韩文'],
  欧美: ['欧美', 'english', 'french', 'spanish', 'italian', 'portuguese', 'german', 'latin', '英语'],
}
const normTag = (tag) => String(tag ?? '').toLowerCase().trim().replace(/-/g, ' ').replace(/\s+/g, ' ')
/** style 词典里的语言标签 → detectLanguage 的四类语言。 */
const TAG_LANG = {
  mandopop: '华语', cantonese: '华语', chinese: '华语', japanese: '日语', korean: '韩语',
  english: '欧美', french: '欧美', spanish: '欧美', italian: '欧美', portuguese: '欧美', german: '欧美',
}

export class PlaylistError extends Error {
  constructor(message, status = 400) { super(message); this.status = status }
}

/** 语言偏好解析：'华语' → { label:'华语', langs:['华语'] }；'japanese' → 日语；'' → null。 */
export function resolveLanguage(value) {
  const v = String(value ?? '').toLowerCase().trim()
  if (!v) return null
  for (const [label, aliases] of Object.entries(LANGUAGE_ALIAS)) {
    if (aliases.some((a) => v === a.toLowerCase() || v.includes(a.toLowerCase()))) return { label, langs: [label] }
  }
  return null
}

/** 流派匹配：歌手 MB 标签（优先）/ 字串包含（兜底：英文标签或其中文词出现在歌手/标题/专辑里）。
 *  genreTerms = style 词典里 kind=genre 的词 [{term,tags}]，用于中文词兜底（例：专辑名带「爵士」）。返回命中的 wanted 标签列表。 */
export function matchGenres(track, wantedTags, artistTags, genreTerms = []) {
  if (!wantedTags.length) return []
  const text = `${track.artist ?? ''} ${track.title ?? ''} ${track.album ?? ''}`.toLowerCase()
  const tags = new Set((artistTags ?? []).map(normTag))
  const out = []
  for (const raw of wantedTags) {
    const tag = normTag(raw)
    if (!tag) continue
    if (tags.has(tag)) { out.push(raw); continue }
    const words = genreTerms.filter((g) => g.tags.some((x) => normTag(x) === tag)).map((g) => g.term)
    if (text.includes(tag) || text.includes(String(raw)) || words.some((w) => text.includes(w.toLowerCase()))) out.push(raw)
  }
  return out
}

/** 把请求参数整理成约束（纯函数）：{ query, durationMin, language, wantedGenres, genreTerms, tagLabels, label, excludeArtists, maxPerArtist, exploreRatio } */
export function normalizeParams(body = {}) {
  const query = String(body.query ?? '').trim().slice(0, MAX_QUERY)
  const clampInt = (v, lo, hi, dflt) => {
    if (v == null || v === '') return dflt
    const n = Number(v)
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : dflt
  }
  const durationMin = clampInt(body.durationMin, 10, 240, 60)
  const maxPerArtist = clampInt(body.maxPerArtist, 1, 10, 3)
  const exploreRatio = Math.min(0.6, Math.max(0, Number(body.exploreRatio ?? 0.25) || 0))
  const style = interpretStyle(query)
  // 语言约束：显式 language 优先；否则取风格词典里的语言词（「华语」「日语」…）
  const styleLang = style.byKind.language.map((t) => TAG_LANG[t]).find(Boolean) || null
  const language = resolveLanguage(body.language) || (styleLang ? { label: styleLang, langs: [styleLang] } : null)
  const excludeArtists = (Array.isArray(body.excludeArtists) ? body.excludeArtists : [])
    .map((s) => String(s ?? '').trim()).filter(Boolean).slice(0, 50)
  // 语言词（华语/日语…）也当作可匹配的标签：歌手 MB 标签常带 mandopop/jpop，比文字系统判断更准
  const wantedGenres = [...style.byKind.genre, ...style.byKind.language]
  // 词典里对应这些标签的词（中英文都算）：英文查询 "jazz" 也能用「爵士」做字串兜底、显示中文标签
  const genreTerms = STYLE_DICT.filter((d) => d.kind === 'genre' && d.tags.some((t) => wantedGenres.includes(t)))
  const tagLabels = {}
  for (const d of STYLE_DICT) for (const tag of d.tags) if (!tagLabels[tag]) tagLabels[tag] = d.term
  const labelParts = []
  if (query) labelParts.push(query)
  else if (language) labelParts.push(language.label + '随心听')
  if (!labelParts.length) labelParts.push('随心听')
  return {
    query, durationMin, maxPerArtist, exploreRatio, language, excludeArtists,
    wantedGenres, genreTerms, tagLabels, styleTerms: style.terms.map((x) => x.term),
    scene: style.byKind.scene, era: style.byKind.era,
    hasConstraints: !!(query || language),
    label: labelParts.join(' · '),
  }
}

/** 从播放事件里聚合每首曲目的收听特征（纯函数）。key = trackId 与 normKey 两种。 */
export function aggregateStats(events, { now = Date.now() } = {}) {
  const byId = new Map()
  const byKey = new Map()
  const artistPlays = new Map()
  const bump = (map, key, fn) => { if (!key) return; const cur = map.get(key) || { plays: 0, completions: 0, skips: 0, lastPlayedAt: 0 }; fn(cur); map.set(key, cur) }
  for (const e of events ?? []) {
    if (!e || e.type === 'dislike' || e.type === 'undislike') continue
    if (!e.artist && !e.title) continue
    const key = normKey(e.artist, e.title)
    const apply = (s) => {
      s.plays += 1
      s.completions += Math.min(1, Math.max(0, Number(e.completion) || 0))
      if (e.skipped) s.skips += 1
      s.lastPlayedAt = Math.max(s.lastPlayedAt, Number(e.timestamp) || 0)
    }
    if (e.trackId) bump(byId, e.trackId, apply)
    bump(byKey, key, apply)
    if (e.artist) bump(artistPlays, String(e.artist).trim().toLowerCase(), (s) => { s.plays += 1 })
  }
  const finish = (s) => ({
    plays: s.plays,
    avgCompletion: s.plays ? s.completions / s.plays : 0,
    skippedRate: s.plays ? s.skips / s.plays : 0,
    lastPlayedAt: s.lastPlayedAt || null,
    lastPlayedDays: s.lastPlayedAt ? Math.round((now - s.lastPlayedAt) / DAY) : null,
  })
  const stats = { byId: new Map(), byKey: new Map(), artistPlays: new Map([...artistPlays].map(([k, v]) => [k, v.plays])) }
  for (const [k, v] of byId) stats.byId.set(k, finish(v))
  for (const [k, v] of byKey) stats.byKey.set(k, finish(v))
  return stats
}

/** 给曲库每首曲目打分并标注 core/explore（纯函数）。 */
export function rankCandidates(tracks, { stats, params, likedKeys = new Set(), dislikeKeys = new Set(), dislikeArtists = new Set(), artistTags = new Map(), now = Date.now() } = {}) {
  const targetMs = params.durationMin * 60 * 1000
  const wantLangs = new Set(params.language ? params.language.langs : [])
  const excluded = new Set(params.excludeArtists.map((a) => a.toLowerCase()))
  const durations = tracks.map((t) => Number(t.duration) * 1000 || 0).filter(Boolean)
  const avg = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : 240000
  const estCount = Math.max(1, Math.ceil(targetMs / Math.max(30000, avg)))
  const exploreCap = Math.ceil(estCount * params.exploreRatio) + 2
  const core = []
  const explore = []
  for (const t of tracks) {
    if (!t || !t.title) continue
    const artist = String(t.artist ?? '').trim()
    const key = normKey(artist, t.title)
    if (dislikeKeys.has(key) || (artist && dislikeArtists.has(artist))) continue
    if (artist && excluded.has(artist.toLowerCase())) continue
    const s = (t.id && stats.byId.get(t.id)) || stats.byKey.get(key) || { plays: 0, avgCompletion: 0, skippedRate: 0, lastPlayedAt: null }
    const liked = likedKeys.has(key)
    const lang = detectLanguage(`${artist} ${t.title}`)
    const matched = []
    if (wantLangs.has(lang)) matched.push(lang)
    const label = (tag) => params.tagLabels?.[tag] ?? tag
    for (const g of matchGenres({ artist, title: t.title, album: t.album }, params.wantedGenres, artistTags.get(artist.toLowerCase()), params.genreTerms)) {
      if (label(g) !== lang) matched.push(label(g))
    }
    const tags = (artistTags.get(artist.toLowerCase()) ?? []).map(normTag)
    const artistTag = tags.find((x) => !params.wantedGenres.map(normTag).includes(x)) || null
    const artistPlaysN = artist ? (stats.artistPlays.get(artist.toLowerCase()) ?? 0) : 0
    // 有约束：命中 = core，未命中 = explore；无约束：全部 core，没听过且歌手也没听过 = explore（「曲库里没听过的歌」）
    let affinity
    if (params.hasConstraints) affinity = matched.length ? 'core' : 'explore'
    else affinity = (s.plays === 0 && artistPlaysN === 0) ? 'explore' : 'core'
    const score = scoreCandidate({ ...s, liked }, { now })
    const item = {
      id: t.id, artist, title: t.title, album: t.album ?? '', durationMs: Number(t.duration) * 1000 || 0,
      coverUrl: t.coverUrl ?? null, affinity, score,
      reason: describeCandidate(s, { matched, liked, exploreTag: affinity === 'explore' ? (artistTag || '曲库里没听过的') : null, now }),
      _matched: matched, _liked: liked, _plays: s.plays, _last: s.lastPlayedAt,
    }
    ;(affinity === 'explore' ? explore : core).push(item)
  }
  // 探索池：exploreRatio=0 → 不插探索位；有约束时只留「喜欢/常听」的非命中曲目（换换口味但不离谱）；无约束时按分数取前 exploreCap
  explore.sort((a, b) => b.score - a.score)
  const explorePool = params.exploreRatio <= 0 ? [] : (params.hasConstraints ? explore.filter((c) => c._liked || c._plays > 0 || c.score >= 0.45) : explore).slice(0, exploreCap)
  return { candidates: [...core, ...explorePool], estCount, avgMs: avg }
}

export function createPlaylists({ storage, library, history, discover = null, now = Date.now, logger = console, tagTimeoutMs = 3000 } = {}) {
  const warn = (msg) => logger?.warn?.(msg)
  const file = () => join(storage.dataDir, FILE)
  let state = { version: 1, seq: 1, playlists: [] }
  let loaded = false
  let queue = Promise.resolve()
  const serialize = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p }

  async function load() {
    if (loaded) return state
    const saved = await storage.readJson(file(), null)
    if (saved && Array.isArray(saved.playlists)) state = { version: 1, seq: Number(saved.seq) || saved.playlists.length + 1, playlists: saved.playlists.filter((p) => p && p.id && Array.isArray(p.items)) }
    loaded = true
    return state
  }
  async function save() { await storage.writeJson(file(), state) }

  function summarize(p) {
    const { items, ...rest } = p
    /* 三十三期②：列表摘要带 trackIds（界面判「这张歌单在播吗」= 当前曲 ∈ 歌单）与封面（第一首有封面的歌） */
    const withCover = items.find((it) => it.coverUrl)
    return {
      ...rest, count: items.length, playable: items.filter((it) => it.trackId).length,
      trackIds: items.map((it) => it.trackId).filter(Boolean),
      coverUrl: withCover ? withCover.coverUrl : null,
    }
  }
  function nextId() {
    state.seq = (Number(state.seq) || 1) + 1
    return 'pl_' + now().toString(36) + state.seq.toString(36)
  }
  async function readLikes() {
    const saved = await storage.readJson(join(storage.dataDir, 'likes.json'), null)
    const likedKeys = new Set(), dislikeKeys = new Set(), dislikeArtists = new Set()
    const onlineTracks = []
    // likes.json v2：items 是以 key 索引的对象（也兼容数组）
    const items = Array.isArray(saved?.items) ? saved.items : Object.values(saved?.items ?? {})
    for (const it of items) {
      if (it && it.artist && it.title) likedKeys.add(normKey(it.artist, it.title))
      const online = it && !it.trackId ? onlineTrackFromLike(it) : null
      if (online) onlineTracks.push(online)
    }
    const dislikes = saved && typeof saved.dislikes === 'object' && saved.dislikes ? saved.dislikes : {}
    for (const d of Object.values(dislikes)) {
      if (!d || !d.artist || !d.title) continue
      dislikeKeys.add(normKey(d.artist, d.title))
      dislikeArtists.add(String(d.artist))
    }
    return { likedKeys, dislikeKeys, dislikeArtists, onlineTracks }
  }
  /** 歌手 MB 标签（可选、整体限时）：只取曲库里曲目最多的前 80 位歌手；任何失败都退回空标签。 */
  async function artistTagsFor(tracks, timeoutMs = 8000) {
    const counts = new Map()
    for (const t of tracks) { const a = String(t.artist ?? '').trim().toLowerCase(); if (a) counts.set(a, (counts.get(a) ?? 0) + 1) }
    const names = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 80).map(([a]) => a)
    if (!discover || typeof discover.findArtist !== 'function' || !names.length) return new Map()
    const result = new Map()
    let timer = null
    const timeout = new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs) })
    const work = (async () => {
      await Promise.all(names.map(async (name) => {
        try {
          const a = await discover.findArtist(name)
          if (a && Array.isArray(a.tags) && a.tags.length) result.set(name, a.tags.map((t) => String(t).toLowerCase()))
        } catch { /* 失败即无标签 */ }
      }))
    })()
    await Promise.race([work, timeout])
    if (timer) clearTimeout(timer)
    return result
  }

  async function list() { await load(); return state.playlists.map(summarize) }
  async function get(id) { await load(); return state.playlists.find((p) => p.id === id) || null }

  async function create({ title, desc = '', items = [], source = 'manual', params = null, frozen = false } = {}) {
    await load()
    const cleanTitle = String(title ?? '').trim().slice(0, 80)
    if (!cleanTitle) throw new PlaylistError('歌单标题不能为空')
    if (!Array.isArray(items)) throw new PlaylistError('items 必须是数组')
    // 手动歌单可以先建一张空的，再从详情页往里加歌；生成 / 原声歌单必须带曲目
    if (!items.length && source !== 'manual') throw new PlaylistError('歌单至少要有一首歌')
    const cleanItems = items.slice(0, MAX_ITEMS).map((it, i) => ({
      trackId: it.trackId ?? null, artist: String(it.artist ?? '').trim(), title: String(it.title ?? '').trim(),
      album: it.album ? String(it.album) : '', durationMs: Math.max(0, Number(it.durationMs) || 0),
      coverUrl: it.coverUrl ?? null, reason: it.reason ? String(it.reason).slice(0, 60) : '', affinity: it.affinity === 'explore' ? 'explore' : 'core', position: i,
    }))
    const ts = now()
    const playlist = {
      id: nextId(), title: cleanTitle, desc: String(desc).slice(0, 300), source, frozen: !!frozen, params: params || null,
      createdAt: ts, updatedAt: ts, items: cleanItems,
      durationMs: cleanItems.reduce((a, it) => a + (it.durationMs || 0), 0),
    }
    state.playlists.unshift(playlist)
    // 超出上限：先淘汰最旧的「生成」歌单（手动 / 冻结的不动）
    while (state.playlists.length > MAX_PLAYLISTS) {
      const idx = state.playlists.map((p, i) => (!p.frozen && p.source === 'generate' ? i : -1)).filter((i) => i >= 0).pop()
      state.playlists.splice(idx >= 0 ? idx : state.playlists.length - 1, 1)
    }
    await save()
    return playlist
  }
  async function remove(id) {
    await load()
    const idx = state.playlists.findIndex((p) => p.id === id)
    if (idx < 0) throw new PlaylistError('歌单不存在', 404)
    if (state.playlists[idx].frozen) throw new PlaylistError('已封卷的歌单不能删除')
    const [gone] = state.playlists.splice(idx, 1)
    await save()
    return gone
  }
  async function rename(id, title) {
    await load()
    const p = state.playlists.find((x) => x.id === id)
    if (!p) throw new PlaylistError('歌单不存在', 404)
    const clean = String(title ?? '').trim().slice(0, 80)
    if (!clean) throw new PlaylistError('歌单标题不能为空')
    p.title = clean
    p.updatedAt = now()
    await save()
    return p
  }

  /** 重排 position、重算总时长，然后落盘 */
  async function commitItems(p) {
    p.items.forEach((it, i) => { it.position = i })
    p.durationMs = p.items.reduce((a, it) => a + (it.durationMs || 0), 0)
    p.updatedAt = now()
    await save()
    return p
  }

  /** 往歌单里加曲库曲目（按 trackId 到曲库快照取元数据）：已在歌单里的、曲库里没有的都跳过；
   *  封卷的歌单不能改；一首都没加上 → 400。返回更新后的完整歌单。 */
  async function addTracks(id, trackIds) {
    await load()
    const p = state.playlists.find((x) => x.id === id)
    if (!p) throw new PlaylistError('歌单不存在', 404)
    if (p.frozen) throw new PlaylistError('已封卷的歌单不能修改')
    const ids = (Array.isArray(trackIds) ? trackIds : [trackIds]).map((x) => String(x ?? '').trim()).filter(Boolean)
    const lib = new Map(((library && typeof library.snapshot === 'function' ? library.snapshot() : null)?.tracks || []).map((t) => [t.id, t]))
    const have = new Set(p.items.map((it) => it.trackId).filter(Boolean))
    let added = 0
    for (const tid of ids) {
      if (have.has(tid) || p.items.length >= MAX_ITEMS) continue
      const tr = lib.get(tid)
      if (!tr || !tr.title) continue
      p.items.push({
        trackId: tid, artist: String(tr.artist ?? '').trim(), title: String(tr.title ?? '').trim(),
        album: tr.album ? String(tr.album) : '', durationMs: Number(tr.duration) * 1000 || 0,
        coverUrl: tr.coverUrl ?? null, reason: '', affinity: 'core', position: p.items.length,
      })
      have.add(tid)
      added++
    }
    if (!added) throw new PlaylistError('没有可添加的歌：不在曲库里，或已经在这张歌单里', 400)
    return commitItems(p)
  }

  /** 从歌单里移除一首（按 trackId）；封卷的不能改；不在这张歌单里 → 404。返回更新后的完整歌单。 */
  async function removeTrack(id, trackId) {
    await load()
    const p = state.playlists.find((x) => x.id === id)
    if (!p) throw new PlaylistError('歌单不存在', 404)
    if (p.frozen) throw new PlaylistError('已封卷的歌单不能修改')
    const tid = String(trackId ?? '').trim()
    const before = p.items.length
    p.items = p.items.filter((it) => it.trackId !== tid)
    if (p.items.length === before) throw new PlaylistError('这首歌不在这张歌单里', 404)
    return commitItems(p)
  }

  /** 生成一首曲库内智能歌单：候选来自本地曲库 + 已核实音源的在线「我喜欢」；返回完整歌单（已持久化）。 */
  async function generate(body = {}) {
    await load()
    const params = normalizeParams(body)
    if (typeof library.ensureScanned === 'function') await library.ensureScanned()
    const localTracks = (library.snapshot()?.tracks ?? []).filter((t) => t && t.title)
    const likes = await readLikes()
    const seen = new Set(localTracks.map((t) => normKey(t.artist, t.title)))
    const extraOnline = body.includeOnlineLikes === false ? [] : (likes.onlineTracks || []).filter((t) => {
      const k = normKey(t.artist, t.title)
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
    const tracks = [...localTracks, ...extraOnline]
    if (!tracks.length) throw new PlaylistError('曲库还是空的：先在设置里添加音乐文件夹或同步喜欢列表', 400)
    const events = history && typeof history.read === 'function' ? (await history.read({ limit: 5000 })).events : []
    const stats = aggregateStats(events, { now: now() })
    /* 无约束（随心听）时标签用不上，不碰 MusicBrainz；有约束才查，整体限时 */
    const artistTags = params.hasConstraints ? await artistTagsFor(tracks, tagTimeoutMs) : new Map()
    const { candidates, estCount, avgMs } = rankCandidates(tracks, { stats, params, ...likes, artistTags, now: now() })
    if (!candidates.length) throw new PlaylistError('没有符合条件的曲目：换个说法或放宽语言/时长试试', 400)
    const targetMs = params.durationMin * 60 * 1000
    const ordered = orderTracks(candidates, { targetMs, maxPerArtist: params.maxPerArtist, leadCount: 2, exploreEvery: exploreEveryOf(params.exploreRatio) })
    const items = ordered.items.map((c, i) => ({
      trackId: c.id || null, artist: c.artist, title: c.title, album: c.album, durationMs: c.durationMs, coverUrl: c.coverUrl,
      reason: c.reason, affinity: c.affinity, position: i,
    }))
    const mins = Math.round(ordered.totalMs / 60000)
    const ts = now()
    const unplayed = ordered.items.filter((c) => !c._plays && !c._liked).length
    const stale = ordered.items.filter((c) => c._plays > 0 && c._last && ts - c._last >= 30 * DAY).length
    // 展示用偏好：标签换成中文词，去重；语言单独一项
    const prefTags = [...new Set(params.wantedGenres.filter((g) => !TAG_LANG[g]).map((g) => params.tagLabels?.[g] ?? g))]
    const pref = [...prefTags, ...(params.language ? [params.language.label] : [])].join(' / ')
    const customDesc = typeof body.linerNotes === 'string' ? body.linerNotes.trim().slice(0, 260) : ''
    const autoDesc = [
      `${items.length} 首 · 约 ${mins} 分钟`,
      ordered.counts.core - unplayed ? `常听 ${ordered.counts.core - unplayed} 首` : '',
      unplayed ? `没听过 ${unplayed} 首` : '',
      stale ? `久未听 ${stale} 首` : '',
      ordered.counts.explore ? `探索 ${ordered.counts.explore} 首` : '',
      pref ? `偏好「${pref}」` : '',
      params.era?.length ? '年代偏好暂无法在本地曲库识别' : '',
    ].filter(Boolean).join(' · ')
    const desc = customDesc ? `${customDesc}（${items.length} 首 · 约 ${mins} 分钟）` : autoDesc
    const customTitle = typeof body.title === 'string' ? body.title.trim().slice(0, 80) : ''
    const title = customTitle || `${params.label} · ${params.durationMin} 分钟`
    const playlist = await create({ title, desc, items, source: 'generate', params: { ...params, styleTerms: undefined, scene: undefined, era: undefined } })
    warn?.(`dsh-music: 生成歌单 ${playlist.id}「${title}」${items.length} 首/${mins} 分钟（候选 ${candidates.length}，估算 ${estCount} 首，均长 ${Math.round(avgMs / 1000)}s，截断 ${ordered.truncated}）`)
    return playlist
  }

  /* §4.2：清数据时丢掉内存里的歌单和自增序号；磁盘文件由调用方删，下次用时重读（= 从头开始） */
  async function forget() {
    await queue
    state = { version: 1, seq: 1, playlists: [] }
    loaded = false
  }

  return { list, get, create, remove, rename, generate, addTracks, removeTrack, file, forget }
}

/** 路由：GET/POST /dsh-music/api/playlists；POST /dsh-music/api/playlists/generate；
 *  /dsh-music/api/playlists/{id}（GET / DELETE / PATCH {title}）。generate 同时挂在 prefix 下，避免注册顺序问题。 */
export function registerPlaylistRoutes(webServer, { playlists, logger } = {}) {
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
  const run = async (res, fn) => {
    try { return sendJson(res, 200, await fn()) } catch (err) {
      if (err instanceof PlaylistError) return sendJson(res, err.status, { error: err.message })
      warn(`dsh-music: 歌单服务错误: ${err.message}`)
      return sendJson(res, 500, { error: '歌单服务内部错误' })
    }
  }
  const handle = async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://dsh-music.local')
    if (!/^\/dsh-music\/api\/playlists(\/|$)/.test(url.pathname)) return sendJson(res, 404, { error: 'not found' })
    const rest = url.pathname.replace(/^\/dsh-music\/api\/playlists\/?/, '')
    // 读 JSON 请求体：非法 JSON 直接 400 并返回 true（调用方据此结束）
    let body = null
    const readJsonBody = async () => {
      try { body = JSON.parse((await readBody(req)) || '{}') } catch { sendJson(res, 400, { error: '请求体不是合法 JSON' }); return false }
      return true
    }
    if (req.method === 'GET' && !rest) return run(res, async () => ({ playlists: await playlists.list() }))
    if (req.method === 'POST' && rest === 'generate') {
      if (!(await readJsonBody())) return undefined
      return run(res, () => playlists.generate(body))
    }
    if (req.method === 'POST' && !rest) {
      if (!(await readJsonBody())) return undefined
      if (body === null || typeof body !== 'object' || Array.isArray(body)) return sendJson(res, 400, { error: '请求体必须是 JSON 对象' })
      return run(res, () => playlists.create(body))
    }
    if (!rest) return sendJson(res, 405, { error: '方法不允许' })
    /* 三十四期：歌单成员——POST /{id}/items { trackIds: [...] } 加曲库曲目；DELETE /{id}/items/{trackId} 移除一首 */
    const parts = rest.split('/').map((s) => decodeURIComponent(s))
    if (parts[1] === 'items') {
      if (req.method === 'POST' && parts.length === 2) {
        if (!(await readJsonBody())) return undefined
        if (body === null || typeof body !== 'object' || Array.isArray(body)) return sendJson(res, 400, { error: '请求体必须是 JSON 对象' })
        return run(res, () => playlists.addTracks(parts[0], Array.isArray(body.trackIds) ? body.trackIds : body.trackId))
      }
      if (req.method === 'DELETE' && parts.length === 3) return run(res, () => playlists.removeTrack(parts[0], parts[2]))
      return sendJson(res, 405, { error: '方法不允许' })
    }
    const id = parts[0]
    if (req.method === 'GET') {
      const p = await playlists.get(id)
      return p ? sendJson(res, 200, p) : sendJson(res, 404, { error: '歌单不存在' })
    }
    if (req.method === 'DELETE') return run(res, async () => { await playlists.remove(id); return { ok: true } })
    if (req.method === 'PATCH') {
      if (!(await readJsonBody())) return undefined
      return run(res, () => playlists.rename(id, body?.title))
    }
    return sendJson(res, 405, { error: '方法不允许' })
  }
  return [webServer.register({ kind: 'prefix', path: '/dsh-music/api/playlists', handler: handle })]
}
