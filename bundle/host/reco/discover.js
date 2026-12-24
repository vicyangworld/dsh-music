/** 候选发现（传统算法，无 LLM）：
 * 相近位：MusicBrainz 歌手检索 → browse recordings by artist（高频歌手 + artist-rels 关系歌手），
 *         去掉曲库已有与近期播放，按批次游标轮换取样。
 * 探索位：按 quota.js 轮换轴选「与画像不同」的轴值，用代表曲目池（pools.js）+ MB tag 检索补充。
 * 所有发现结果只是候选，最终必须经 verify.js 逐首核实才进入推荐。
 * 发现缓存：~/.dsh/dsh-music/cache/reco/（歌手 30 天、曲目 7 天），二次生成提速。 */
import { readJsonWithBackup, writeJsonAtomic } from '../storage.js'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { mbJson, mbUrl } from './mb.js'
import { normKey } from './quota.js'
import { normText } from '../match-text.js'
import { GENRE_POOLS, LANGUAGE_POOLS, ERA_POOLS, SCENE_POOLS, WILDCARD_POOL } from './pools.js'

const ARTIST_TTL_MS = 30 * 24 * 3600 * 1000
const RECORDINGS_TTL_MS = 7 * 24 * 3600 * 1000

/** taste 归一化（v7 批2：客户端首启偏好透传）：genres 小写去空白；语言常见英文名映射到池键。 */
const TASTE_LANGUAGE_ALIASES = {
  japanese: '日语', korean: '韩语', french: '法语', spanish: '西班牙语',
  portuguese: '葡萄牙语', italian: '意大利语',
  chinese: '中文', mandarin: '中文', 华语: '中文', english: '英语', cantonese: '粤语',
}

export function normalizeTaste(taste) {
  const clean = (v) => (Array.isArray(v) ? v : [])
    .map((s) => String(s ?? '').trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 20)
  const languages = clean(taste?.languages).map((s) => TASTE_LANGUAGE_ALIASES[s] ?? s)
  return { genres: clean(taste?.genres), languages }
}

/** 软偏置排序：taste 命中的键排前面，其余保持原顺序（空 taste 原样返回，行为与现状完全一致）。 */
export function biasKeys(keys, prefer) {
  const list = Array.isArray(prefer) ? prefer.map((s) => String(s ?? '').trim().toLowerCase()).filter(Boolean) : []
  if (list.length === 0) return keys
  const hit = new Set(list)
  return [
    ...keys.filter((k) => hit.has(k.toLowerCase())),
    ...keys.filter((k) => !hit.has(k.toLowerCase())),
  ]
}

/** 新歌窗口：近 180 天新发行才算「新歌」（八期①纠偏；Chief 允许自定，取半年）。 */
export const NEW_RELEASE_DAYS = 180
/** 0.8.8 新歌栏加满：全部来源跑完仍不足时的放宽窗口（只补 180–365 天的发行，近半年的已取过）。 */
export const NEW_RELEASE_FALLBACK_DAYS = 365
/** 0.8.8 新歌栏加满：新歌候选发现的时间预算（MB 匿名限速 ≥1.05s/请求，约 55 次请求；缓存 7 天，下批续取）。 */
export const NEW_SOURCE_BUDGET_MS = 60_000
/** 0.8.11 冷启动兜底：首次安装（无播放历史、无曲库 → 没有种子歌手）时歌手栏/新歌栏原本只能算出 0 位/0 首。
 *  歌手栏按这些标签取 MB 热门歌手（每位自带 MB 歌手页核实）；新歌栏按标签取近 180 天新发行
 *  （MB 自家 release-group → recording，按构造核实）。顺序即优先级，游标轮换让每批从不同流派起步。 */
export const COLD_START_TAGS = ['pop', 'mandopop', 'hip hop', 'electronic', 'rock', 'r&b', 'indie', 'j-pop', 'k-pop', 'jazz', 'folk', 'country', 'soundtrack']
/** 头尾相接错开 step 位（空表安全）。 */
export function rotateList(list, step) {
  if (!list?.length) return []
  const k = ((step % list.length) + list.length) % list.length
  return [...list.slice(k), ...list.slice(0, k)]
}
/** 流派标签整形（0.8.8 新歌栏加满）：MB 歌手标签里混有非音乐标签（actor/seen live…），直接丢；
 * 过于宽泛的标签（rock/pop…）在 MB 近期发行里几乎等于随机，排到后面，让具体标签（contemporary christian /
 * cantonese / pop rock…）先用预算。入参顺序即优先级，输出保持该相对顺序。 */
const JUNK_TAGS = new Set(['actor', 'actress', 'seen live', 'favorites', 'favourites', 'favorite', 'favourite', 'band', 'singer'])
const GENERIC_TAGS = new Set(['rock', 'pop', 'hip hop', 'electronic', 'edm', 'folk', 'country', 'jazz', 'metal', 'dance', 'punk', 'indie', 'alternative', 'soul', 'blues', 'reggae', 'latin', 'rnb', 'rap', 'classical', 'soundtrack'])
export function orderTags(tags) {
  const list = [...new Set((tags ?? []).map((t) => String(t ?? '').trim().toLowerCase()).filter((t) => t && !JUNK_TAGS.has(t)))]
  return [...list.filter((t) => !GENERIC_TAGS.has(t)), ...list.filter((t) => GENERIC_TAGS.has(t))]
}

/** 新歌理由：发行年必须来自真实发行日期（不是入库时间）。 */
export function newReleaseReason(artist, releaseDate, album, releaseType = 'Album') {
  const year = String(releaseDate ?? '').slice(0, 4)
  const rel = releaseType === 'Single' ? '单曲' : releaseType === 'EP' ? 'EP' : album ? `专辑《${album}》` : '单曲'
  return year ? `新歌推荐：${artist} ${year} 年发行${rel}` : `新歌推荐：${artist} 近期发行${rel}`
}

export function createDiscover({ storage, logger } = {}) {
  const warn = (msg) => logger?.warn?.(msg)
  const dir = join(storage.dataDir, 'cache', 'reco')

  async function cacheRead(name, ttl) {
    const saved = await readJsonWithBackup(join(dir, name), null) /* 主文件半截 / 损坏 → 读 .bak */
    return saved?.fetchedAt && Date.now() - saved.fetchedAt < ttl ? saved : null
  }

  async function cacheWrite(name, value) {
    try {
      await writeJsonAtomic(join(dir, name), { ...value, fetchedAt: Date.now() })
    } catch (err) {
      warn?.(`dsh-music: 写发现缓存失败: ${err.message}`)
    }
  }

  /** 歌手检索：取归一化名字互相包含且 score 最高者。返回 {mbid, name, tags[]} 或 null。 */
  async function findArtist(name) {
    const key = `artist-${createHash('sha1').update(normText(name)).digest('hex').slice(0, 16)}.json`
    const cached = await cacheRead(key, ARTIST_TTL_MS)
    if (cached) return cached.artist ?? null
    let artist = null
    try {
      const data = await mbJson(mbUrl('artist', { query: `artist:"${name}"`, limit: 5 }), { logger })
      const q = normText(name)
      const hits = (data?.artists ?? []).filter((a) => {
        const n = normText(a.name)
        return n && (n.includes(q) || q.includes(n))
      })
      if (hits.length > 0) {
        const best = hits.reduce((a, b) => ((b.score ?? 0) > (a.score ?? 0) ? b : a))
        artist = {
          mbid: best.id,
          name: best.name,
          tags: (best.tags ?? []).slice(0, 5).map((t) => String(t.name).toLowerCase()),
        }
      }
    } catch (err) {
      warn?.(`dsh-music: 歌手检索失败 ${name}: ${err.message}`)
      return null // 失败不缓存，下次重试
    }
    if (artist) await cacheWrite(key, { artist })
    return artist
  }

  /** 只查本地缓存、不出网，缓存过期也算有（标签不会变）：听歌报告「广」相这类必须瞬时、离线的聚合用。 */
  async function findArtistCached(name) {
    const key = `artist-${createHash('sha1').update(normText(name)).digest('hex').slice(0, 16)}.json`
    const saved = await readJsonWithBackup(join(dir, key), null)
    return saved?.artist ?? null
  }

  /** browse recordings by artist：返回 [{artist, title, durationMs}]（过滤视频）。
   * browse 默认不带 artist-credit，必须 inc=artist-credits；另以种子歌手名兜底。 */
  async function browseRecordings(mbid, fallbackArtist) {
    const key = `recordings-${mbid}.json`
    const cached = await cacheRead(key, RECORDINGS_TTL_MS)
    if (cached) return cached.recordings ?? []
    let recordings = []
    try {
      const data = await mbJson(mbUrl('recording', { artist: mbid, limit: 50, inc: 'artist-credits' }), { logger })
      recordings = (data?.recordings ?? [])
        .filter((r) => !r.video && r.title)
        .map((r) => ({
          artist: r['artist-credit']?.[0]?.name ?? fallbackArtist,
          title: r.title,
          durationMs: Number.isFinite(r.length) ? r.length : undefined,
        }))
        .filter((r) => r.artist)
    } catch (err) {
      warn?.(`dsh-music: browse recordings 失败 ${mbid}: ${err.message}`)
      return [] // 失败不缓存，下次重试
    }
    await cacheWrite(key, { recordings })
    return recordings
  }

  /** artist-rels 关系歌手（双向），排除自身。返回 [{mbid, name}]。 */
  async function relatedArtists(mbid) {
    const key = `relations-${mbid}.json`
    const cached = await cacheRead(key, RECORDINGS_TTL_MS)
    if (cached) return cached.related ?? []
    let related = []
    try {
      const data = await mbJson(mbUrl(`artist/${mbid}`, { inc: 'artist-rels' }), { logger })
      const seen = new Set()
      for (const rel of data?.relations ?? []) {
        const a = rel.artist
        if (!a?.id || a.id === mbid || seen.has(a.id)) continue
        seen.add(a.id)
        related.push({ mbid: a.id, name: a.name })
      }
      related = related.slice(0, 4)
    } catch (err) {
      warn?.(`dsh-music: artist-rels 失败 ${mbid}: ${err.message}`)
      return [] // 失败不缓存
    }
    await cacheWrite(key, { related })
    return related
  }

  /** MB tag 检索录音（探索位补充候选）。返回 [{artist, title, durationMs}]。 */
  async function searchByTag(tag) {
    const key = `tag-${createHash('sha1').update(normText(tag)).digest('hex').slice(0, 16)}.json`
    const cached = await cacheRead(key, RECORDINGS_TTL_MS)
    if (cached) return cached.recordings ?? []
    let recordings = []
    try {
      const data = await mbJson(mbUrl('recording', { query: `tag:"${tag}"`, limit: 15 }), { logger })
      recordings = (data?.recordings ?? [])
        .filter((r) => !r.video && r.title && (r['artist-credit'] ?? []).length > 0)
        .map((r) => ({
          artist: r['artist-credit'][0].name,
          title: r.title,
          durationMs: Number.isFinite(r.length) ? r.length : undefined,
        }))
    } catch (err) {
      warn?.(`dsh-music: tag 检索失败 ${tag}: ${err.message}`)
      return [] // 失败不缓存
    }
    await cacheWrite(key, { recordings })
    return recordings
  }

  /** 通用 recording Lucene 检索（批3 风格搜索用；tag:"x" AND tag:"y" 等）。缓存 7 天，失败不缓存。 */
  async function searchRecordings(lucene, { limit = 20 } = {}) {
    const key = `search-${createHash('sha1').update(lucene).digest('hex').slice(0, 16)}.json`
    const cached = await cacheRead(key, RECORDINGS_TTL_MS)
    if (cached) return cached.recordings ?? []
    let recordings = []
    try {
      const data = await mbJson(mbUrl('recording', { query: lucene, limit }), { logger })
      recordings = (data?.recordings ?? [])
        .filter((r) => !r.video && r.title && (r['artist-credit'] ?? []).length > 0)
        .map((r) => ({
          artist: r['artist-credit'][0].name,
          title: r.title,
          durationMs: Number.isFinite(r.length) ? r.length : undefined,
        }))
      await cacheWrite(key, { recordings })
    } catch (err) {
      warn?.(`dsh-music: recording 检索失败 ${lucene}: ${err.message}`)
      return [] // 失败不缓存，下次重试
    }
    return recordings
  }

  /** 相近候选：高频/曲库种子歌手的作品 + 关系歌手作品。目标 ≥12 首供核实与替补。
   * extraKeys：近期已推荐过的歌（防重复推荐，S4 调优）。 */
  async function buildSimilarCandidates({ seedArtists, libraryKeys, recentKeys, extraKeys, cursor = 0 }) {
    const out = []
    const seen = new Set([...libraryKeys, ...recentKeys, ...(extraKeys ?? [])])
    // 去掉括号版本后缀再归一，避免同一首歌的 remix/现场版重复占位
    const baseKey = (artist, title) => normKey(artist, String(title).replace(/[（(].*?[)）]/g, ''))
    const push = (rec, reason) => {
      const key = baseKey(rec.artist, rec.title)
      if (!key || seen.has(key)) return
      seen.add(key)
      out.push({ category: 'similar', artist: rec.artist, title: rec.title, durationMs: rec.durationMs, reason })
    }
    const seeds = []
    for (const name of seedArtists.slice(0, 3)) {
      const a = await findArtist(name)
      if (a) seeds.push({ seedName: name, ...a })
    }
    // 种子歌手本人的作品（游标轮换取样，批间不重样）
    for (const s of seeds) {
      const recs = await browseRecordings(s.mbid, s.name)
      const fresh = recs.filter((r) => !seen.has(normKey(r.artist, r.title)))
      const start = fresh.length > 0 ? cursor % fresh.length : 0
      const ordered = [...fresh.slice(start), ...fresh.slice(0, start)]
      for (const r of ordered.slice(0, 8)) {
        const reason = normText(r.artist) === normText(s.seedName)
          ? `相近：您常听 ${s.seedName}，这首同风格作品延续您的口味`
          : `相近：${r.artist} 与您常听的 ${s.seedName} 曲风相近`
        push(r, reason)
      }
    }
    // 关系歌手（artist-rels）补充（三期：14 相近位需要更大候选池）
    if (seeds.length > 0 && out.length < 22) {
      const related = await relatedArtists(seeds[0].mbid)
      for (const rel of related.slice(0, 3)) {
        if (out.length >= 26) break
        const recs = await browseRecordings(rel.mbid, rel.name)
        const fresh = recs.filter((r) => !seen.has(normKey(r.artist, r.title)))
        for (const r of fresh.slice(0, 4)) {
          push(r, `相近：${rel.name} 与您常听的 ${seeds[0].seedName} 风格相关`)
        }
      }
    }
    return out
  }

  /** 探索候选：每个轴位选「不在画像里」的轴值（游标轮换），代表曲目池 + tag 检索补充。
   * 可选 taste（客户端首启偏好）：流派/语言轴上命中的轴值排在前面（软偏置，游标仍轮转），
   * 不传 taste 时顺序与现状完全一致。 */
  async function buildExploreCandidates({ slots, profileValues, cursors = {}, taste = {} }) {
    const out = []
    const nextCursors = { ...cursors }
    const tasteValues = normalizeTaste(taste)
    const pickValue = (pool, axis) => {
      const keys = Object.keys(pool).filter((k) => !profileValues.has(k.toLowerCase()))
      if (keys.length === 0) return null
      const prefer = axis === 'genre' ? tasteValues.genres : axis === 'language' ? tasteValues.languages : []
      const ordered = biasKeys(keys, prefer)
      const c = Number(nextCursors[axis]) || 0
      const value = ordered[c % ordered.length]
      nextCursors[axis] = c + 1
      return value
    }
    for (const slot of slots) {
      const axis = slot.axis
      let entries = []
      let value = null
      let hintField = null
      if (axis === 'genre') {
        value = pickValue(GENRE_POOLS, 'genre'); hintField = 'genreHint'
        if (value) entries = [...GENRE_POOLS[value]]
      } else if (axis === 'language') {
        value = pickValue(LANGUAGE_POOLS, 'language'); hintField = 'languageHint'
        if (value) entries = [...LANGUAGE_POOLS[value]]
      } else if (axis === 'era') {
        value = pickValue(ERA_POOLS, 'era'); hintField = 'eraHint'
        if (value) entries = [...ERA_POOLS[value]]
      } else if (axis === 'scene') {
        value = pickValue(SCENE_POOLS, 'scene'); hintField = 'sceneHint'
        if (value) entries = [...SCENE_POOLS[value]]
      } else {
        // wildcard：意外之喜位，池内游标轮换取 3 首
        const c = Number(nextCursors.wildcard) || 0
        nextCursors.wildcard = c + 1
        const ordered = [...WILDCARD_POOL.slice(c % WILDCARD_POOL.length), ...WILDCARD_POOL.slice(0, c % WILDCARD_POOL.length)]
        entries = ordered.slice(0, 3)
        value = '不设限'
      }
      if (!value) continue
      // genre/language 轴追加 MB tag 检索的真实发现（池条目优先，检索结果作替补）
      if ((axis === 'genre' || axis === 'language') && entries.length < 6) {
        const tagRecs = await searchByTag(axis === 'genre' ? value : value)
        for (const r of tagRecs.slice(0, 3)) entries.push(r)
      }
      for (const e of entries) {
        const reason = axis === 'wildcard'
          ? `意外之喜：${e.artist}《${e.title}》，风格不设限，也许正合你意`
          : `探索·${slot.label}：试试${value}——${e.artist}《${e.title}》，换换口味`
        out.push({
          category: 'explore',
          axis,
          artist: e.artist,
          title: e.title,
          durationMs: e.durationMs,
          reason,
          [hintField ?? 'sceneHint']: value === '不设限' ? '意外之喜' : value,
        })
      }
    }
    return { candidates: out, cursors: nextCursors }
  }

  /** 不算「新发行」的次级类型：现场/精选/混音/访谈/小样（新歌栏与流派检索共用一套口径）。 */
  const SKIP_SECONDARY = new Set(['Live', 'Compilation', 'Remix', 'Interview', 'Demo'])
  const isFreshReleaseGroup = (g) => ['Album', 'Single', 'EP'].includes(g.type)
    && !(g.secondary ?? []).some((t) => SKIP_SECONDARY.has(t))

  /** browse release-groups by artist：按首发日期降序。缓存 7 天。
   * 0.8.8 新歌栏加满：同时记下次级类型（secondary），旧缓存无此字段 → 视为无。 */
  async function browseReleaseGroups(mbid) {
    const key = `release-groups-${mbid}.json`
    const cached = await cacheRead(key, RECORDINGS_TTL_MS)
    if (cached) return cached.groups ?? []
    let groups = []
    try {
      const data = await mbJson(mbUrl('release-group', { artist: mbid, limit: 100 }), { logger })
      groups = (data?.['release-groups'] ?? [])
        .filter((g) => g['first-release-date'] && g.id)
        .map((g) => ({
          rgid: g.id, title: g.title, date: g['first-release-date'], type: g['primary-type'],
          secondary: (g['secondary-types'] ?? []).map(String),
        }))
        .sort((a, b) => b.date.localeCompare(a.date))
    } catch (err) {
      warn?.(`dsh-music: browse release-groups 失败 ${mbid}: ${err.message}`)
      return [] // 失败不缓存
    }
    await cacheWrite(key, { groups })
    return groups
  }

  /** 近期发行曲目（已实测路径：release-group → release → recording，recording 不支持直接按 rg browse）。
   * sinceDays 内的 Album/Single/EP，取最近 maxReleases 张、每张 perRelease 首。 */
  /** release-group → releases → recordings（各层缓存 7 天；recording 不支持直接按 rg browse）。
   * 0.8.8 新歌栏加满：录音缓存换 v2 键以带上 recording MBID（recordingMbid）——候选来自 MB 自家浏览，
   * 核实时可按构造直接落记录，不必再逐首文本检索（见 verify.js verifyRecording）。 */
  async function recordingsFromReleaseGroup(g, perRelease = 3) {
    const relKey = `releases-${g.rgid}.json`
    let releases = (await cacheRead(relKey, RECORDINGS_TTL_MS))?.releases
    if (!releases) {
      try {
        const data = await mbJson(mbUrl('release', { 'release-group': g.rgid, limit: 5 }), { logger })
        releases = (data?.releases ?? []).map((r) => ({ rid: r.id, title: r.title, date: r.date }))
        await cacheWrite(relKey, { releases })
      } catch (err) {
        warn?.(`dsh-music: browse releases 失败 ${g.rgid}: ${err.message}`)
        return []
      }
    }
    if (!releases?.[0]) return []
    const recKey = `recordings-release-v2-${releases[0].rid}.json`
    let recs = (await cacheRead(recKey, RECORDINGS_TTL_MS))?.recordings
    if (!recs) {
      try {
        const data = await mbJson(mbUrl('recording', { release: releases[0].rid, limit: 10, inc: 'artist-credits' }), { logger })
        recs = (data?.recordings ?? [])
          .filter((r) => !r.video && r.title && r['artist-credit']?.[0]?.name)
          .map((r) => ({
            artist: r['artist-credit'][0].name,
            title: r.title,
            durationMs: Number.isFinite(r.length) ? r.length : undefined,
            recordingMbid: r.id,
          }))
        await cacheWrite(recKey, { recordings: recs })
      } catch (err) {
        warn?.(`dsh-music: browse release recordings 失败 ${releases[0].rid}: ${err.message}`)
        return []
      }
    }
    return (recs ?? []).slice(0, perRelease).map((r) => ({
      ...r, album: g.title, releaseDate: g.date, releaseType: g.type, releaseGroupIds: g.rgid ? [g.rgid] : undefined,
    }))
  }

  /** 近期发行曲目（已实测路径：release-group → release → recording，recording 不支持直接按 rg browse）。
   * sinceDays 内的 Album/Single/EP（剔现场/精选），取最近 maxReleases 张、每张 perRelease 首。 */
  async function recentReleaseRecordings(mbid, { sinceDays = 730, maxReleases = 2, perRelease = 3 } = {}) {
    const cutoff = new Date(Date.now() - sinceDays * 24 * 3600 * 1000).toISOString().slice(0, 10)
    const groups = (await browseReleaseGroups(mbid))
      .filter((g) => g.date >= cutoff && isFreshReleaseGroup(g))
      .slice(0, maxReleases)
    const out = []
    for (const g of groups) out.push(...await recordingsFromReleaseGroup(g, perRelease))
    return out
  }

  /** 按流派标签检索「近 N 天首发」的专辑/单曲/EP（八期①拓宽新歌来源，不限于高频歌手）。
   * MB release-group search 支持 tag + firstreleasedate；结果按首发日期降序、剔除 Live/精选。
   * 缓存存完整过滤结果（最多 25 张），limit 只在返回时截取（新歌栏目重推按游标取不同窗口；
   * limit<=0 取全部）。旧键 rgsearch-* 存的是截到 6 张的列表，换 v2 键让其自然失效。 */
  async function searchRecentReleaseGroups(tag, { sinceDays = NEW_RELEASE_DAYS, limit = 6 } = {}) {
    const cutoff = new Date(Date.now() - sinceDays * 24 * 3600 * 1000).toISOString().slice(0, 10)
    const key = `rgsearch-v2-${createHash('sha1').update(`${normText(tag)}|${cutoff}`).digest('hex').slice(0, 16)}.json`
    const cached = await cacheRead(key, RECORDINGS_TTL_MS)
    let groups = cached?.groups ?? null
    if (!groups) {
      groups = []
      try {
        const query = `tag:"${tag}" AND firstreleasedate:[${cutoff} TO *]`
        const data = await mbJson(mbUrl('release-group', { query, limit: 25 }), { logger })
        const today = new Date().toISOString().slice(0, 10)
        groups = (data?.['release-groups'] ?? [])
          .filter((g) => g.id && g['first-release-date'] && g['first-release-date'] >= cutoff && g['first-release-date'] <= today
            && ['Album', 'Single', 'EP'].includes(g['primary-type'])
            && !(g['secondary-types'] ?? []).some((t) => SKIP_SECONDARY.has(t)))
          .sort((a, b) => String(b['first-release-date']).localeCompare(String(a['first-release-date'])))
          .map((g) => ({ rgid: g.id, title: g.title, date: g['first-release-date'], type: g['primary-type'] }))
        await cacheWrite(key, { groups })
      } catch (err) {
        warn?.(`dsh-music: 近期发行检索失败 ${tag}: ${err.message}`)
        return [] // 失败不缓存
      }
    }
    return limit > 0 ? groups.slice(0, limit) : groups
  }

  /** 歌手栏目候选：高频歌手 → MB artist-rels 相似歌手 → 其作品（不含种子本人）。
   * 游标轮换相似歌手取样，批间不重样。返回 {candidates, cursor}。 */
  async function buildArtistCandidates({ seedArtists, libraryKeys, recentKeys, extraKeys, cursor = 0, limit = 6 }) {
    const seen = new Set([...libraryKeys, ...recentKeys, ...(extraKeys ?? [])])
    const baseKey = (artist, title) => normKey(artist, String(title).replace(/[（(].*?[)）]/g, ''))
    const out = []
    let nextCursor = cursor
    for (const name of seedArtists.slice(0, 3)) {
      if (out.length >= limit + 4) break
      const a = await findArtist(name)
      if (!a) continue
      const related = await relatedArtists(a.mbid)
      if (related.length === 0) continue
      const start = nextCursor % related.length
      nextCursor++
      const ordered = [...related.slice(start), ...related.slice(0, start)]
      for (const rel of ordered.slice(0, 2)) {
        if (out.length >= limit + 4) break
        const recs = await browseRecordings(rel.mbid, rel.name)
        const fresh = recs.filter((r) => !seen.has(baseKey(r.artist, r.title)))
        for (const r of fresh.slice(0, 3)) {
          const key = baseKey(r.artist, r.title)
          if (seen.has(key)) continue
          seen.add(key)
          out.push({
            category: 'artist', artist: r.artist, title: r.title, durationMs: r.durationMs,
            reason: `歌手推荐：${rel.name} 与您常听的 ${name} 风格相近`,
          })
        }
      }
    }
    return { candidates: out, cursor: nextCursor }
  }

  /** 歌手详情（标签 + 关系歌手），缓存 7 天。返回 {mbid,name,tags,related:[{mbid,name}]} 或 null。 */
  async function artistInfo(mbid) {
    const key = `artistinfo-${mbid}.json`
    const cached = await cacheRead(key, RECORDINGS_TTL_MS)
    if (cached) return cached.info ?? null
    let info = null
    try {
      const data = await mbJson(mbUrl(`artist/${mbid}`, { inc: 'tags+artist-rels' }), { logger })
      info = {
        mbid: data.id,
        name: data.name,
        tags: (data.tags ?? []).slice(0, 5).map((t) => String(t.name).toLowerCase()),
        related: (data.relations ?? [])
          .map((r) => r.artist)
          .filter((a) => a?.id && a.id !== mbid)
          .slice(0, 6)
          .map((a) => ({ mbid: a.id, name: a.name })),
      }
    } catch (err) {
      warn?.(`dsh-music: artist 详情失败 ${mbid}: ${err.message}`)
      return null // 失败不缓存
    }
    await cacheWrite(key, { info })
    return info
  }

  /** 按标签检索歌手（探索补充），缓存 7 天。返回 [{mbid,name,tags}]。 */
  async function searchArtistsByTag(tag) {
    const key = `artisttag-${createHash('sha1').update(normText(tag)).digest('hex').slice(0, 16)}.json`
    const cached = await cacheRead(key, RECORDINGS_TTL_MS)
    if (cached) return cached.artists ?? []
    let artists = []
    try {
      const data = await mbJson(mbUrl('artist', { query: `tag:"${tag}"`, limit: 25 }), { logger })
      artists = (data?.artists ?? [])
        .filter((a) => a.id && a.name)
        .map((a) => ({ mbid: a.id, name: a.name, tags: (a.tags ?? []).slice(0, 5).map((t) => String(t.name).toLowerCase()) }))
      await cacheWrite(key, { artists })
    } catch (err) {
      warn?.(`dsh-music: 歌手标签检索失败 ${tag}: ${err.message}`)
      return [] // 失败不缓存
    }
    return artists
  }

  /** 歌手推荐列表（三期，20 位歌手对象）：高频歌手的 MB 关系歌手 + 同标签热门歌手补充。
   * 返回 {artists:[{id,name,genreHint,reason,similar,verification}], cursor, coldStart}。
   * 只做发现不逐首核实歌曲；歌手对象自带 MusicBrainz 歌手页核实记录。
   * 0.8.11 冷启动：seedArtists 为空（首次安装）且给了 fallbackTags 时，按热门流派标签取 MB 热门歌手——
   * 标签起点随游标轮换、每标签的取样窗口也随游标错开（每批 5 位/标签，批间不重样）。 */
  const JUNK_ARTISTS = new Set(['various artists', '[unknown]', 'unknown artist', 'unknown', 'va'])
  const isJunkArtist = (name) => JUNK_ARTISTS.has(String(name ?? '').trim().toLowerCase())
  const NOISE_TAG_RE = /\b(postage|stamps?|grammy|hall of fame|born in|died in|death|award|winner|fixme|seen live|my favorite)\b/i
  const pickGenreTag = (tags) => (tags ?? []).find((t) => {
    const s = String(t ?? '').trim()
    return s.length > 0 && s.length <= 24 && !NOISE_TAG_RE.test(s)
  })
  const COLD_START_TAGS_PER_BATCH = 6
  const COLD_START_ARTISTS_PER_TAG = 5
  async function buildArtistList({ seedArtists, exclude, cursor = 0, limit = 20, fallbackTags = [] }) {
    const out = []
    const seen = new Set(exclude ?? [])
    const seeds = []
    for (const name of (seedArtists ?? []).slice(0, 4)) {
      const a = await findArtist(name)
      if (a) seeds.push({ seedName: name, ...a })
    }
    const pushArtist = async (rel, reason, knownTags) => {
      if (isJunkArtist(rel.name) || seen.has(rel.name) || seen.has(rel.mbid) || out.length >= limit + 6) return
      // 标签检索来源已有 tags：直接用，省一次 artistInfo 请求（冷启动提速、减少 503 概率）
      const info = knownTags ? { name: rel.name, tags: knownTags, related: [] } : await artistInfo(rel.mbid)
      if (!info) return
      seen.add(rel.name)
      seen.add(rel.mbid)
      out.push({
        id: rel.mbid,
        name: info.name,
        genreHint: pickGenreTag(info.tags) ?? undefined,
        similar: info.related.map((r) => r.name).slice(0, 3),
        // reason 可为函数：拿到歌手自己的标签后再组文案（MB 按标签检索的相关度排序并不保证命中的就是该流派）
        reason: typeof reason === 'function' ? reason(info) : reason,
        verification: {
          source: 'musicbrainz',
          url: `https://musicbrainz.org/artist/${rel.mbid}`,
          verifiedAt: Date.now(),
        },
      })
    }
    // 1) 种子歌手的关系歌手（每种子 4 位，游标轮转起点）
    for (const [i, s] of seeds.entries()) {
      if (out.length >= limit + 4) break
      const related = await relatedArtists(s.mbid)
      if (related.length === 0) continue
      const start = (cursor + i) % related.length
      const ordered = [...related.slice(start), ...related.slice(0, start)]
      for (const rel of ordered.slice(0, 6)) {
        await pushArtist(rel, `相似歌手：与您常听的 ${s.seedName} 风格相近`)
      }
    }
    // 2) 不足则同标签热门歌手补充（种子歌手的首个标签）
    if (out.length < limit + 6) {
      for (const s of seeds) {
        if (out.length >= limit + 6) break
        for (const tag of (s.tags ?? []).slice(0, 2)) {
          if (out.length >= limit + 6) break
          const pool = await searchArtistsByTag(tag)
          for (const a of pool.slice(0, 8)) {
            await pushArtist({ mbid: a.mbid, name: a.name }, `热门${tag}歌手：值得探索`, a.tags)
          }
        }
      }
    }
    // 3) 0.8.11 冷启动：无种子歌手（首次安装）→ 按热门流派标签取 MB 热门歌手。
    //    标签起点随游标轮换（每批最多 6 个流派）；每标签的 5 位取样窗口也随游标错开，换一批才有新面孔。
    if (seeds.length === 0 && out.length < limit + 6 && fallbackTags.length) {
      const tags = rotateList(fallbackTags, cursor).slice(0, COLD_START_TAGS_PER_BATCH)
      for (const tag of tags) {
        if (out.length >= limit + 6) break
        const pool = await searchArtistsByTag(tag)
        const ordered = rotateList(pool, cursor * COLD_START_ARTISTS_PER_TAG)
        for (const a of ordered.slice(0, COLD_START_ARTISTS_PER_TAG)) {
          if (out.length >= limit + 6) break
          // 文案用歌手自己的首个标签，而不是检索标签（实测「hip hop」检索会把 Nirvana 排进来，照检索标签写会误导）
          await pushArtist({ mbid: a.mbid, name: a.name },
            (info) => `冷启动探索：热门 ${pickGenreTag(info.tags) ?? tag} 歌手 · 听几首、点几个喜欢，推荐会更懂你`, a.tags)
        }
      }
    }
    return { artists: out.slice(0, limit), cursor: cursor + 1, coldStart: seeds.length === 0 }
  }

  /** 新歌栏目候选：曲库近 30 天新增（本地，优先）+ 高频歌手 MB 近两年新发行（补充）。
   * 全部候选仍须过 verify.js 核实；本地曲核实失败则不输出（守「先核实再输出」红线）。 */
  /** 新歌候选（八期①）：新歌 = 真正的新发行（近 NEW_RELEASE_DAYS 天），不再把
   * 「曲库刚入库」当新歌（刚入库是用户已有的歌，不属于新歌发现）。
   * 每首仍必须经 verify.js 核实；去重曲库/近期播放/已推荐；跳过不喜欢过的曲目（只针对这一首，
   * 同歌手的其他歌照常推荐——九期起 dislikedArtists 恒为空集；只读 dislikes 标记，不把口味事件当播放画像）。
   * cursor（十一期①）：候选池是确定性的（MB 结果 7 天缓存），重推若不换窗口就会原样返回。
   * 游标错开各处取样窗口：种子歌手轮换 + 发行张数加多、流派标签顺序与专辑窗口错开、
   * 关系歌手起点错开。
   * 0.8.8（新歌栏加满，实测诊断：4 位种子歌手里 3 位近半年无发行、artist-rels 全是乐队成员
   * 也无发行、流派只查 1 个标签取 3 张单曲 → 候选仅 4–5 首）：
   *  - 流派成为主来源：tasteGenres（口味 ∪ 种子标签 ∪ 曲库高频歌手标签，由 index.js 汇总，最多 8 个）
   *    每个标签取最多 perTag 张（游标错开 step 张/批），跨标签按 release-group 去重；
   *  - 新增曲库高频歌手 extraSeedArtists 作补充种子（每位最近 2 张）；0.8.8 华语补位改为先筛「近一年有新发行」：
 *    每位 1 次发行组查询（缓存 7 天）看有没有 Album/Single/EP 新发行，有则按最新发行日排序取前 3 位，
 *    近一年没发行的直接跳过（老歌手居多，取了也是空）；
   *  - artist-rels 降到最后；全部来源跑完仍不足 limit 时流派窗口放宽到 365 天（缓存键含截止日）；
   *  - 候选携带 recordingMbid/releaseGroupIds（MB 自家 release-group→recording 浏览所得），
   *    verifyToItems 据此按构造落核实记录，省掉逐首文本检索；
   *  - budgetMs 预算：MB 全局限速 ≥1.05s/请求，超预算即返回已收集候选（缓存 7 天，下批续取）。
   * cursor=0 时种子/关系歌手行为与原版一致。 */
  async function buildNewCandidates({
    seedArtists = [], extraSeedArtists = [], libraryKeys = new Set(), recentKeys = new Set(), extraKeys = new Set(),
    tasteGenres = [], dislikedKeys = new Set(), dislikedArtists = new Set(), limit = 20, cursor = 0,
    budgetMs = NEW_SOURCE_BUDGET_MS, stats = null, maxLibraryArtists = 16, perTag = 6,
  }) {
    const cur = Math.max(0, Number(cursor) || 0)
    const started = Date.now()
    const overBudget = () => budgetMs <= 0 || Date.now() - started > budgetMs
    const rotate = rotateList // 头尾相接错开 step 位（空表安全）
    const seen = new Set([...recentKeys, ...(extraKeys ?? [])])
    const artistSeen = new Set()
    const baseKey = (artist, title) => normKey(artist, String(title).replace(/[（(].*?[)）]/g, ''))
    const dislikedArtist = (name) => dislikedArtists.has(String(name ?? '').trim().toLowerCase())
    const out = []
    const albumCount = new Map() // 同一专辑最多进 2 首，防一张专辑刷屏
    // 诊断计数（可选）：原始曲目数、各来源入选数、各过滤原因丢弃数
    const note = (bucket, key) => { if (!stats) return; const b = (stats[bucket] ??= {}); b[key] = (b[key] ?? 0) + 1 }
    const push = (c, source = 'seed') => {
      note('raw', source)
      const key = baseKey(c.artist, c.title)
      if (!key || seen.has(key) || libraryKeys.has(key)) return note('dropped', 'seenOrLibrary')
      if (dislikedKeys.has(normKey(c.artist, c.title)) || dislikedArtist(c.artist)) return note('dropped', 'disliked')
      const ak = c.album ? baseKey(c.artist, c.album) : null
      if (ak && (albumCount.get(ak) ?? 0) >= 2) return note('dropped', 'albumCap')
      seen.add(key)
      if (ak) albumCount.set(ak, (albumCount.get(ak) ?? 0) + 1)
      out.push({ ...c, source }) // 候选带上来源（seed/library/genre/related/library365/genre365），合并新歌栏时曲库歌手的优先保留
      note('admitted', source)
    }
    const takeArtist = (mbid, name) => {
      if (!mbid || artistSeen.has(mbid) || dislikedArtist(name)) return false
      artistSeen.add(mbid)
      return true
    }
    const enough = () => out.length >= limit + 4
    const candidate = (r) => ({
      category: 'new', artist: r.artist, title: r.title, album: r.album,
      durationMs: r.durationMs, releaseDate: r.releaseDate,
      recordingMbid: r.recordingMbid, releaseGroupIds: r.releaseGroupIds,
      reason: newReleaseReason(r.artist, r.releaseDate, r.album, r.releaseType),
    })
    const take = async (mbid, { maxReleases = 1, perRelease = 6, sinceDays = NEW_RELEASE_DAYS, source = 'seed' } = {}) => {
      const recs = await recentReleaseRecordings(mbid, { sinceDays, maxReleases, perRelease })
      const today = new Date().toISOString().slice(0, 10)
      const cutoff = new Date(Date.now() - sinceDays * 24 * 3600 * 1000).toISOString().slice(0, 10)
      for (const r of recs) {
        if (!r?.releaseDate || r.releaseDate < cutoff || r.releaseDate > today) continue
        push(candidate(r), source)
      }
    }
    const tags = orderTags(tasteGenres).slice(0, 8)
    if (stats) stats.tags = tags
    const groupSeen = new Set()
    /** 流派来源：标签顺序随游标轮换；每标签取 perTag 张（窗口错开 step 张/批）；跨标签去重 release-group。 */
    const takeGenres = async ({ sinceDays = NEW_RELEASE_DAYS, perTag = 6, step = 4, source = 'genre' } = {}) => {
      for (const tag of rotate(tags, cur)) {
        if (enough() || overBudget()) break
        const all = await searchRecentReleaseGroups(tag, { sinceDays, limit: 0 })
        if (stats) (stats.tagPool ??= {})[`${tag}@${sinceDays}d`] = all.length
        let n = 0
        for (const g of rotate(all, cur * step).slice(0, perTag)) {
          if (n >= perTag || enough() || overBudget()) break
          const today = new Date().toISOString().slice(0, 10)
          if (!g.date || g.date > today || groupSeen.has(g.rgid)) continue
          groupSeen.add(g.rgid)
          for (const r of await recordingsFromReleaseGroup(g, 6)) {
            push(candidate({ ...r, album: r.album ?? g.title, releaseDate: r.releaseDate ?? g.date, releaseType: r.releaseType ?? g.type }), source)
          }
          n++
        }
      }
    }
    // 1) 高频歌手（画像种子）：每位取最近 2 张发行；游标推进后种子窗口轮换、发行张数加多（封顶 8）
    for (const name of rotate(seedArtists.slice(0, 4), cur).slice(0, 3)) {
      if (enough() || overBudget()) break
      const a = await findArtist(name)
      if (!a || !takeArtist(a.mbid, a.name)) continue
      await take(a.mbid, { maxReleases: Math.min(2 + cur, 8) })
    }
    // 2) 曲库歌手（种子之外的补充，0.8.8）：先筛「近一年有新发行」的，并提到流派之前——自己曲库里的歌手
    //    比流派标签检索更贴近口味）：每位 1 次发行组查询（缓存 7 天）看近一年
    //    有没有 Album/Single/EP 新发行；有则按最新发行日排序、前 3 位各取最近 2 张每张 4 首；近一年没发行的直接跳过
    //    （实测曲库里的老歌手常常多年没有新发行——按权重硬取前 4 位会把名额浪费在空结果上）。
    const freshLibrary = []
    if (!enough() && extraSeedArtists.length) {
      const todayStr = new Date().toISOString().slice(0, 10)
      const yearAgo = new Date(Date.now() - NEW_RELEASE_FALLBACK_DAYS * 24 * 3600 * 1000).toISOString().slice(0, 10)
      // 新发行判定按歌手落缓存 library-fresh.json（7 天）：查过的歌手不再打 MB，每批只新查 maxLibraryArtists 位
      // （每位 2 次请求），几批之后整个曲库都查完；有新发行的歌手每批都在（不随游标窗口漏掉）。
      // 传入顺序由 index.js 决定（口味含中文/粤语或曲库中文占比高时中文歌手排前）。
      const freshFile = await cacheRead('library-fresh.json', Infinity)
      const freshMap = freshFile?.entries && typeof freshFile.entries === 'object' ? freshFile.entries : {}
      const freshKnown = (name) => {
        const e = freshMap[name]
        return e && Number.isFinite(e.checkedAt) && Date.now() - e.checkedAt < RECORDINGS_TTL_MS ? e : null
      }
      let checks = 0
      let dirty = false
      for (const name of extraSeedArtists) {
        if (overBudget()) break
        let e = freshKnown(name)
        if (!e) {
          if (checks >= maxLibraryArtists) continue // 本批名额用完，下一批接着查
          checks++
          const a = await findArtist(name)
          if (!a) { freshMap[name] = { latest: null, checkedAt: Date.now() }; dirty = true; continue } // MB 查无此人：也算查过
          if (!takeArtist(a.mbid, a.name)) continue
          const groups = await browseReleaseGroups(a.mbid)
          if (groups.length === 0) continue // 查询失败（不缓存），下次重试
          const latest = groups.filter((g) => isFreshReleaseGroup(g) && g.date && g.date <= todayStr && g.date >= yearAgo).map((g) => g.date).sort().pop() ?? null
          freshMap[name] = { latest, mbid: a.mbid, checkedAt: Date.now() }
          dirty = true
          e = freshMap[name]
          if (latest) takeArtist(a.mbid, a.name)
        }
        if (e.latest) {
          const a = await findArtist(name)
          if (a) freshLibrary.push({ a, latest: e.latest })
        }
      }
      if (dirty) await cacheWrite('library-fresh.json', { entries: freshMap })
      freshLibrary.sort((x, y) => y.latest.localeCompare(x.latest))
      if (stats) stats.freshLibrary = freshLibrary.map((x) => `${x.a.name}@${x.latest}`)
      if (stats) stats.freshChecks = checks
      for (const { a } of freshLibrary.slice(0, 4)) {
        if (enough() || overBudget()) break
        await take(a.mbid, { maxReleases: 2, perRelease: 4, source: 'library' })
      }
    }
    // 2b) 口味/画像流派（主来源）：按 tag + 首发日期直查近期发行（不限高频歌手）
    if (!enough()) await takeGenres({ perTag })
    // 4) 相似歌手（artist-rels，多为乐队成员、发行稀少，故降到最后）：cursor=0 取前 2 位种子 × 前 2 位关系歌手；
    //    之后全部种子参与、种子与关系歌手起点都随游标错开
    if (!enough()) {
      const relSeeds = cur === 0 ? seedArtists.slice(0, 2) : rotate(seedArtists.slice(0, 4), cur)
      for (const name of relSeeds) {
        if (enough() || overBudget()) break
        const a = await findArtist(name)
        if (!a) continue
        const rels = rotate(await relatedArtists(a.mbid), cur * 2)
        let n = 0
        for (const rel of rels) {
          if (n >= 2 || enough() || overBudget()) break
          if (!takeArtist(rel.mbid, rel.name)) continue
          await take(rel.mbid, { maxReleases: 1 + Math.min(cur, 2), source: 'related' })
          n++
        }
      }
    }
    // 5) 仍不足 limit：曲库歌手与流派窗口都放宽到 365 天（半年内的已取过，这里只会补 180–365 天的发行）
    if (out.length < limit && !overBudget()) {
      const halfYearAgo = new Date(Date.now() - NEW_RELEASE_DAYS * 24 * 3600 * 1000).toISOString().slice(0, 10)
      for (const { a, latest } of freshLibrary) {
        if (enough() || overBudget()) break
        if (latest >= halfYearAgo) continue // 半年内已有发行，上面按 180 天窗口取过了
        await take(a.mbid, { sinceDays: NEW_RELEASE_FALLBACK_DAYS, maxReleases: 2, perRelease: 4, source: 'library365' })
      }
      await takeGenres({ sinceDays: NEW_RELEASE_FALLBACK_DAYS, perTag: Math.min(perTag, 4), step: 2, source: 'genre365' })
    }
    if (stats) { stats.elapsedMs = Date.now() - started; stats.overBudget = overBudget(); stats.enough = enough() }
    // 真实发行日期降序（最新在前）
    out.sort((a, b) => String(b.releaseDate ?? '').localeCompare(String(a.releaseDate ?? '')))
    return out.slice(0, limit + 8)
  }

  return { findArtist, findArtistCached, artistInfo, searchArtistsByTag, buildArtistList, browseRecordings, relatedArtists, searchByTag, searchRecordings, buildSimilarCandidates, buildExploreCandidates, browseReleaseGroups, recordingsFromReleaseGroup, recentReleaseRecordings, searchRecentReleaseGroups, buildArtistCandidates, buildNewCandidates }
}
