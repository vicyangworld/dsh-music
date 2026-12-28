/** 歌词管线：缓存 → 本地 .lrc → 内嵌标签 → LRCLIB → 网易云 / QQ 音乐 → AMLL 歌词库 → 联网调研缓存 → none。
 * 命中即原子写缓存（二次打开秒开）；同一 track 并发去重；任何渠道失败都只记一笔，绝不抛错给路由。
 * 纯音乐单独标成 source:'instrumental'，和「确实没找到歌词」区分开——后者才需要在播放栏提示。
 *
 * 0.8.23 歌词反馈与修正：
 * - 「弱命中」不再短路：LRCLIB 搜索命中但歌手对不上（只靠时长佐证）的结果，先让网易云 / QQ 说话，
 *   两家都没有才用弱命中兜底（窦唯《Don't Break My Heart》曾被 LRCLIB 上一首同名的英文歌顶掉）。
 * - 用户修正（选候选 / 手动粘贴 / 标纯音乐）写缓存时带 picked:true，之后 refresh 也不会覆盖，直到「恢复自动匹配」。
 * - 每次修正 / 反馈追加一行到 cache/lyrics/feedback.jsonl，只落本机。
 *
 * 0.8.29 歌词渠道重构 + AMLL：
 * - 渠道声明式注册（LYRIC_SOURCES：search / fetch / 排序权重），新增渠道只写一个对象；
 *   「候选清单」= 各渠道 search 的合并，「管线」= 按顺序逐个渠道试。
 * - 0.8.23 的行为全部保留：歌手匹配的平台命中立即返回；平台都空手时按分数取各渠道最优候选
 *   （弱 LRCLIB / 平台弱命中 / AMLL）；web 调研缓存兜底；attempts 留痕。
 * - AMLL：平台搜索命中时记下平台歌曲 id，两家都没有时用 id 查 api.amll.dev 的 TTML 逐字歌词。
 *
 * 合成 id（ liked::… / preview:… / online:… / pl::…，客户端按「歌手 + 歌名」或平台 id 播放、未入库 / 不入库）：
 * 管线按歌手 + 歌名在曲库里找回那条记录（精确 → 宽松），用它的 id 做缓存名；曲库里没有 → {error:'unmatched'}
 * 合成 id 但连歌手 / 歌名都给不出 → {error:'notfound'}。 */
import { createHash } from 'node:crypto'
import { parseLyricsText, fromLrclibRecord } from './lrc.js'
import { parseSidecarContent } from './verbatim.js'
import { lrclibGet, lrclibGetById, lrclibSearch } from './lrclib.js'
import { rankCandidates, titleKey, artistList } from './match.js'
import { searchNetease, fetchNeteaseLyric } from './netease.js'
import { searchQq, fetchQqLyric } from './qq.js'
import { fetchAmllLyric } from './amll.js'
import { createSidecarLyrics } from './sidecar.js'
import { slugify } from './cache.js'
import { normalizeZh } from '../t2s.js'

const NONE_TTL = 6 * 3600 * 1000
/** AMLL 结果的缓存带这个标记 = 解析时已经会留词级时间。0.8.29 之前存的 AMLL 缓存没有它（只有行级）→ 视为过期，重查一次。 */
export const WORDS_FORMAT = 1
const INSTRUMENTAL_TTL = 30 * 24 * 3600 * 1000
const NONE_MESSAGE = '暂时没有找到歌词'
const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\u3040-\u30ff]/
const PICK_EMPTY_MESSAGE = '这一版没取到歌词，换一个试试'
const EDIT_EMPTY_MESSAGE = '没解析出歌词：粘贴带时间轴的 LRC，或逐行文本'

/** 合成 id 前缀（与客户端一致：喜欢未入库 / 试听 / 在线歌单 / 歌单无 trackId 条目）。 */
const SYNTHETIC_ID_RE = /^(liked::|preview:|online:|pl::)/
/** 在线曲目携带的平台直连 id（online:netease:<id> / online:qq:<mid>），可直接拉原平台歌词。 */
const ONLINE_PLATFORM_RE = /^online:(netease|qq):([^:\s]+)$/
const parseOnlinePlatform = (trackId) => {
  const m = ONLINE_PLATFORM_RE.exec(String(trackId ?? ''))
  return m ? { source: m[1], id: m[2] } : null
}
const syntheticCacheId = (trackId) => `syn_${createHash('sha1').update(String(trackId)).digest('hex').slice(0, 16)}`
/** 歌手/歌名比对键：简繁归一 + 小写 + 去首尾空白（与 likeKey 同口径）。 */
const nameKey = (s) => normalizeZh(String(s ?? '')).trim()
/** 宽松键：再压掉全部空白与常见分隔符（feat./ft./&/,/、/ 前后带不带空格都算同一人）。 */
const looseNameKey = (s) => normalizeZh(String(s ?? ''))
  .replace(/\s*(\/|、|，|,|;|；|&|\+|feat\.?|ft\.?)\s*/gi, '/')
  .replace(/\s+/g, '')
  .trim()

function lrclibCandidate(rec) {
  return {
    source: 'lrclib',
    id: rec.id,
    title: rec.trackName,
    artists: [rec.artistName].filter(Boolean),
    duration: Number.isFinite(rec.duration) ? rec.duration : null,
    instrumental: !!rec.instrumental,
    synced: !!(rec.syncedLyrics && rec.syncedLyrics.trim()),
  }
}

function candInfo(source, cand, extra = {}) {
  return {
    source,
    id: cand.id == null ? null : String(cand.id),
    title: cand.title || '',
    artists: Array.isArray(cand.artists) ? cand.artists.filter(Boolean) : [],
    duration: Number.isFinite(cand.duration) ? cand.duration : null,
    ...extra,
  }
}

/** 歌手名里有没有中日韩文字——「中文标签的歌却匹配到纯英文歌手」几乎是同名不同歌。 */
function hasCJK(text) {
  return typeof text === 'string' && CJK_RE.test(text)
}

/** 候选去重键：歌名键 + 歌手键集合 + 时长（5 秒一档）。同一首歌在网易云 / QQ 各有一条时只留一条。 */
export function candidateKey(c) {
  const artists = (c.artists || []).map((a) => artistList(a)).flat().map((k) => k.replace(/[^\p{L}\p{N}]+/gu, '')).filter(Boolean).sort().join('/')
  return `${titleKey(c.title)}|${artists}|${Math.round((c.duration || 0) / 5)}`
}

/** 把各渠道的候选合成一张给用户看的清单：歌手匹配的排最前，其次是通过了时长校验的，最后是同名但没过校验的；
 * 同键去重保留排位靠前的那条；current = 当前缓存用的那条。纯函数，便于单测。 */
export function mergeLyricsCandidates(target, groups, current = null) {
  const all = []
  for (const [source, cands] of Object.entries(groups || {})) {
    for (const c of cands || []) {
      if (!c || c.id == null || c.instrumental) continue
      const match = c.match || null
      const artists = Array.isArray(c.artists) ? c.artists.filter(Boolean) : []
      const scriptMiss = !!(target && hasCJK(target.artist) && artists.length && !artists.some(hasCJK))
      all.push({
        key: candidateKey(c),
        source,
        id: String(c.id),
        title: c.title || '',
        artists,
        duration: Number.isFinite(c.duration) ? c.duration : null,
        synced: source === 'lrclib' ? !!c.synced : null,
        instrumental: false,
        score: match ? Math.round(match.score * 10) / 10 : 0,
        artistMatch: !!(match && match.artistMatch),
        weak: !!c.weak,
        scriptMiss,
        current: !!(current && current.source === source && String(current.id) === String(c.id)),
      })
    }
  }
  const rank = (c) => (c.artistMatch ? 0 : 1) * 100 + (c.weak || c.scriptMiss ? 1 : 0) * 10 + 1
  const sorted = all.sort((a, b) => (rank(a) - rank(b)) || (b.score - a.score))
  const seen = new Set()
  const list = []
  for (const c of sorted) {
    if (seen.has(c.key)) continue
    seen.add(c.key)
    list.push(c)
  }
  return list
}

/** AMLL 渠道：按平台歌曲 id 查 TTML 歌词；cand.source 指明平台（'netease' / 'qq'）。 */
function amllFetch(target, cand) {
  return fetchAmllLyric(cand.source, cand.id).then((got) => {
    /* parsed 直接带逐字时间（§3.15）；万一没解析出来，再按 LRC 文本兜一次 */
    const data = got ? (got.parsed || parseLyricsText(got.text, target)) : null
    return data && data.lines.length ? { data } : null
  })
}

function sourceOf(name) {
  return LYRIC_SOURCES.find((s) => s.name === name) || null
}

/** 歌词渠道清单（管线兜底顺序；候选清单的渠道 search 也声明在这里）。
 *  fetch(target, cand) → { data } / { instrumental } / null；候选 = search(target) 的输出。 */
const LYRIC_SOURCES = [
  {
    name: 'lrclib',
    search: (target, { rank = 3 } = {}) => lrclibSearch(`${target.artist ?? ''} ${target.title ?? ''}`.trim())
      .then((rows) => rankCandidates(target, rows.filter((r) => r && !r.instrumental).map(lrclibCandidate), rank)),
    /* 按候选 id 取原文：歌手 + 歌名再查一次可能因写法不同而 404，id 最稳 */
    fetch: (target, cand) => lrclibGetById(cand.id).then((rec) => {
      if (!rec) return null
      if (rec.instrumental) return { instrumental: true, data: null }
      const data = fromLrclibRecord(rec)
      return data && data.lines.length ? { instrumental: false, data } : null
    }),
  },
  { name: 'netease', search: searchNetease, fetch: (target, cand) => fetchNeteaseLyric(cand.id, target) },
  { name: 'qq', search: searchQq, fetch: (target, cand) => fetchQqLyric(cand.id, target) },
  { name: 'amll', fetch: amllFetch },
]

export function createLyricsPipeline({ library, cache, embedded, sidecar, logger }) {
  const warn = (msg) => logger?.warn?.(msg)
  const inflight = new Map()
  const local = sidecar || createSidecarLyrics()

  /** 合成 id → 曲库记录或虚拟记录：客户端的 liked::… / preview:… / online:… / pl::… 不是曲库 id，
   * 先按歌手 + 歌名在曲库里找回那条曲目（精确 → 宽松，复用本地 .lrc / 内嵌标签与缓存）；
   * 曲库里没有时，只要有歌手/歌名或平台直连 id（online:netease:<id> / online:qq:<mid>），
   * 就构造虚拟记录直接走联网歌词管线（用稳定 hash 做缓存键），不再拦成 404。 */
  function resolveSynthetic(trackId, artist, title) {
    if (!SYNTHETIC_ID_RE.test(String(trackId ?? ''))) return undefined /* 不是合成 id：交给调用方按原逻辑 */
    const platform = parseOnlinePlatform(trackId)
    if (!artist && !title && !platform) return null
    if (artist || title) {
      const tracks = library.snapshot?.()?.tracks ?? []
      let exact = null
      let loose = null
      for (const t of tracks) {
        const ta = nameKey(t.artist)
        const tt = nameKey(t.title)
        if (!exact && ta && tt && ta === nameKey(artist) && tt === nameKey(title)) exact = t
        if (!loose && ta && tt && looseNameKey(ta) === looseNameKey(artist) && looseNameKey(tt) === looseNameKey(title)) loose = t
      }
      const hit = exact || loose
      if (hit) return library.getRecord?.(hit.id) ?? hit
    }
    return {
      id: syntheticCacheId(trackId),
      filePath: null,
      synthetic: true,
      platform,
      meta: { title: title || '', artist: artist || '', album: null, duration: null },
    }
  }

  /** 管线统一取记录：真实 id 直查；合成 id 按歌手 + 歌名找回曲库记录；
   * 曲库里没有 → {error:'unmatched'}（路由回 404，提示说人话）。 */
  function resolveRecord(trackId, artist, title) {
    const direct = library.getRecord(trackId)
    if (direct) return direct
    const syn = resolveSynthetic(trackId, artist, title)
    if (syn === undefined) return null /* 真实 id 且查不到：调用方回 notfound（曲目不存在或尚未扫描） */
    return syn ?? { error: 'unmatched' }
  }

  function payload(trackId, source, data, cached, fetchedAt, message, extra = {}) {
    return {
      trackId,
      source,
      data: data ?? null,
      synced: data?.synced ?? false,
      lines: data?.lines ?? [],
      plain: data?.plain ?? null,
      instrumental: !!(extra.instrumental || data?.instrumental),
      hasTrans: !!(data?.hasTrans || data?.lines?.some((l) => l.trans)),
      cached,
      fetchedAt,
      message: message ?? null,
      attempts: extra.attempts ?? null,
      picked: !!extra.picked,
      cand: extra.cand ?? null,
    }
  }

  async function save(id, source, data, message, extra = {}) {
    try {
      await cache.writeJson(cache.lyricsFile(id), {
        version: 2,
        source,
        data: source === 'instrumental' ? null : data,
        instrumental: !!extra.instrumental,
        message: message ?? null,
        attempts: extra.attempts ?? null,
        fetchedAt: Date.now(),
        picked: !!extra.picked,
        cand: extra.cand ?? null,
        wordsFormat: source === 'amll' ? WORDS_FORMAT : null,
      })
    } catch (err) {
      warn(`dsh-music: 写歌词缓存失败 ${id}: ${err.message}`)
    }
  }

  /** 用户修正 / 反馈留档（JSON Lines，只在本机）。from = 修正前缓存里的来源，to = 修正后的。 */
  async function recordFeedback(record, { action, reason = null, note = null, to = null }) {
    try {
      const meta = record.meta ?? {}
      const hit = await cache.readJson(cache.lyricsFile(record.id))
      await cache.appendLine(cache.feedbackFile(), {
        at: new Date().toISOString(),
        trackId: record.id,
        title: meta.title ?? null,
        artist: meta.artist ?? null,
        album: meta.album ?? null,
        duration: meta.duration ?? null,
        action,
        reason: reason ? String(reason).slice(0, 64) : null,
        note: note ? String(note).slice(0, 500) : null,
        from: hit ? { source: hit.source, cand: hit.cand ?? null, attempts: hit.attempts ?? null } : null,
        to,
      })
    } catch (err) {
      warn(`dsh-music: 写歌词反馈失败 ${record.id}: ${err.message}`)
    }
  }

  function cachedPayload(id, hit) {
    const instrumental = hit.source === 'instrumental' || !!hit.instrumental
    return payload(id, hit.source, hit.data, true, hit.fetchedAt, hit.message ?? null, {
      instrumental, attempts: hit.attempts ?? null, picked: !!hit.picked, cand: hit.cand ?? null,
    })
  }

  async function useSidecar(record, meta, attempts) {
    const found = await local.find(record.filePath)
    if (!found) { attempts.push('sidecar:none'); return null }
    const data = parseSidecarContent(found.buf ?? found.text, found.ext || '.lrc', meta)
    if (!data) { attempts.push('sidecar:bad'); return null }
    if (data.instrumental) {
      await save(record.id, 'instrumental', null, '纯音乐', { instrumental: true, attempts })
      return payload(record.id, 'instrumental', null, false, Date.now(), '纯音乐', { instrumental: true, attempts })
    }
    if (!data.lines.length) { attempts.push('sidecar:empty'); return null }
    await save(record.id, 'sidecar', data, null, { attempts })
    return payload(record.id, 'sidecar', data, false, Date.now(), null, { attempts })
  }

  async function useEmbedded(record, meta, attempts) {
    const emb = await embedded.extract(record.filePath)
    if (!emb) { attempts.push('embedded:none'); return null }
    if (emb.text) {
      const data = parseLyricsText(emb.text, meta)
      if (data && data.instrumental) {
        await save(record.id, 'instrumental', null, '纯音乐', { instrumental: true, attempts })
        return payload(record.id, 'instrumental', null, false, Date.now(), '纯音乐', { instrumental: true, attempts })
      }
      if (data && data.lines.length) {
        await save(record.id, 'embedded', data, null, { attempts })
        return payload(record.id, 'embedded', data, false, Date.now(), null, { attempts })
      }
    }
    if (emb.instrumental) {
      attempts.push('embedded:instrumental')
      await save(record.id, 'instrumental', null, '纯音乐', { instrumental: true, attempts })
      return payload(record.id, 'instrumental', null, false, Date.now(), '纯音乐', { instrumental: true, attempts })
    }
    attempts.push('embedded:empty')
    return null
  }

  /* ---- 0.8.29 渠道化歌词兜底：候选 = 各渠道 search 的合并；弱命中按分数跨渠道择优 ---- */

  /** 有 search 的渠道并行搜一遍（最慢的一步只等一次超时）。返回 groups = 各渠道候选，
   * ids = 各渠道最佳候选 id（平台渠道都没拿到歌词时留给 AMLL 按 id 查）。 */
  async function collectCandidates(target) {
    const names = LYRIC_SOURCES.filter((s) => s.search).map((s) => s.name)
    const found = await Promise.all(names.map((n) => Promise.allSettled([sourceOf(n).search(target, { rank: 3 })]).then(([r]) => r)))
    const groups = {}
    names.forEach((n, i) => { groups[n] = found[i].status === 'fulfilled' ? found[i].value : [] })
    const ids = []
    for (const n of names) {
      const best = (groups[n] || [])[0]
      if (best && best.id != null) ids.push({ source: n, id: String(best.id), title: best.title, artists: best.artists, duration: best.duration })
    }
    return { groups, ids }
  }

  /** 平台渠道（网易云 / QQ）：搜索已并行完成，这里只拉歌词，每家最多试 2 个候选。
   * 返回 hits = 平台命中，歌手匹配优先、其次带时间轴、再比匹配分。 */
  async function viaPlatforms(target, groups, attempts) {
    const hits = []
    for (const src of LYRIC_SOURCES.filter((s) => ['netease', 'qq'].includes(s.name))) {
      for (const cand of (groups[src.name] || []).slice(0, 2)) {
        let got
        try {
          got = cand.instrumental ? { instrumental: true, data: null } : await src.fetch(target, cand)
        } catch {
          got = null
        }
        if (got && got.instrumental) hits.push({ source: src.name, instrumental: true, data: null, score: cand.match?.score ?? 0, artistMatch: !!cand.match?.artistMatch, cand: candInfo(src.name, cand) })
        else if (got && got.data && got.data.lines.length) hits.push({ source: src.name, data: got.data, instrumental: false, score: cand.match?.score ?? 0, artistMatch: !!cand.match?.artistMatch, cand: candInfo(src.name, cand) })
      }
      if (!hits.some((h) => h.source === src.name)) attempts.push(`${src.name}:miss`)
    }
    hits.sort((a, b) => (Number(b.artistMatch) - Number(a.artistMatch)) || (Number(b.data && b.data.synced) - Number(a.data && a.data.synced)) || (b.score - a.score))
    return { hits }
  }

  /** 弱命中兜底：各渠道候选按匹配分取最高的一条去 fetch（窦唯《Don't Break My Heart》——LRCLIB 有同名英文歌，
   *  平台歌手对不上，弱命中先让平台说话、最后才轮到它）。 */
  async function viaBestWeak(target, groups, attempts) {
    const weak = []
    for (const src of LYRIC_SOURCES) {
      for (const cand of groups[src.name] || []) weak.push({ ...cand, source: src.name })
    }
    weak.sort((a, b) => (b.match?.score ?? 0) - (a.match?.score ?? 0))
    const [best] = weak
    if (!best) return null
    let got
    try {
      got = best.instrumental ? { instrumental: true, data: null } : await sourceOf(best.source).fetch(target, best)
    } catch {
      got = null
    }
    if (!got) { attempts.push(`${best.source}:weak-miss`); return null }
    if (got.instrumental) {
      attempts.push('weak:instrumental')
      return { source: best.source, instrumental: true, data: null, cand: candInfo(best.source, best) }
    }
    if (!got.data || !got.data.lines.length) return null
    attempts.push(`${best.source}:weak`)
    return { source: best.source, data: got.data, cand: candInfo(best.source, best) }
  }

  /** AMLL：平台搜索留下了 id 但两家都取不到歌词时，按 id 查歌词库。 */
  async function viaAmll(target, ids, attempts) {
    const seen = new Set()
    for (const id of ids.slice(0, 3)) {
      if (seen.has(`${id.source}:${id.id}`)) continue
      seen.add(`${id.source}:${id.id}`)
      let got
      try {
        got = await amllFetch(target, { source: id.source, id: id.id })
      } catch {
        got = null
      }
      if (got && got.data && got.data.lines.length) {
        attempts.push('amll:hit')
        return { source: 'amll', data: got.data, cand: candInfo('amll', id) }
      }
    }
    attempts.push('amll:miss')
    return null
  }

  /** 精确命中（歌手 + 歌名都对上）直接返回 { payload }；搜索命中返回 { data, cand, weak } 由调用方决定要不要让平台先说话；
   * weak = 歌手对不上、只靠时长佐证。groups.lrclib 是 collectCandidates 搜好的候选，不再重搜。 */
  async function useLrclib(record, meta, attempts, groups) {
    const exact = await lrclibGet({
      artist: meta.artist,
      title: meta.title,
      album: meta.album,
      duration: meta.duration,
    }, 6000)
    if (exact) {
      if (exact.instrumental) {
        await save(record.id, 'instrumental', null, '纯音乐', { instrumental: true, attempts })
        return { payload: payload(record.id, 'instrumental', null, false, Date.now(), '纯音乐', { instrumental: true, attempts }) }
      }
      const data = fromLrclibRecord(exact)
      if (data && data.lines.length) {
        const cand = candInfo('lrclib', lrclibCandidate(exact))
        await save(record.id, 'lrclib', data, null, { attempts, cand })
        return { payload: payload(record.id, 'lrclib', data, false, Date.now(), null, { attempts, cand }) }
      }
    }
    attempts.push('lrclib:exact-miss')

    for (const cand of ((groups && groups.lrclib) || []).slice(0, 3)) {
      const rec = await lrclibGetById(cand.id, 6000)
      const data = rec && !rec.instrumental ? fromLrclibRecord(rec) : null
      if (data && data.lines.length) {
        attempts.push(`lrclib:${cand.title}`)
        return { data, cand: candInfo('lrclib', cand), weak: !cand.match?.artistMatch }
      }
    }
    attempts.push('lrclib:lyric-miss')
    return null
  }

  function commitLrclib(record, hit, attempts) {
    return save(record.id, 'lrclib', hit.data, null, { attempts, cand: hit.cand })
      .then(() => payload(record.id, 'lrclib', hit.data, false, Date.now(), null, { attempts, cand: hit.cand }))
  }

  async function useWebCache(record, meta, attempts) {
    try {
      const slug = slugify(`${meta.artist ?? ''}-${meta.title ?? ''}`)
      const web = await cache.readJson(cache.webLyricsFile(slug))
      if (web && web.data && Array.isArray(web.data.lines) && web.data.lines.length) {
        await save(record.id, 'web', web.data, null, { attempts })
        return payload(record.id, 'web', web.data, false, web.fetchedAt ?? Date.now(), null, { attempts })
      }
    } catch {
      // 缓存读失败按未命中处理
    }
    attempts.push('web:none')
    return null
  }

  async function resolve(record, { refresh = false, ignorePick = false } = {}) {
    const id = record.id
    const meta = record.meta ?? {}
    const attempts = []

    // 0) 用户修正过（选了候选 / 手动粘贴 / 标了纯音乐）：优先于一切自动结果，refresh 也不动它，直到「恢复自动匹配」
    if (!ignorePick) {
      const pick = await cache.readJson(cache.lyricsFile(id))
      if (pick && pick.picked && (pick.source === 'instrumental' || pick.data)) return cachedPayload(id, pick)
    }

    // 1) 缓存命中（none 结果带 TTL，过期则按多渠道重查；instrumental 缓存更久）
    if (!refresh) {
      const hit = await cache.readJson(cache.lyricsFile(id))
      if (hit && (hit.version === 1 || hit.version === 2)) {
        if (hit.source === 'none') {
          /* v1 的 none 是旧管线（只有 LRCLIB）写下的，不能让它挡住新渠道：
           * 遇到 v1 直接按未命中重查，用户下次播放就能立刻拿到网易云 / QQ 的结果。 */
          if (hit.version === 2 && Date.now() - (hit.fetchedAt ?? 0) < NONE_TTL) {
            return payload(id, 'none', null, true, hit.fetchedAt, hit.message ?? NONE_MESSAGE, { attempts: hit.attempts })
          }
        } else if (hit.source === 'instrumental') {
          if (Date.now() - (hit.fetchedAt ?? 0) < INSTRUMENTAL_TTL) {
            return payload(id, 'instrumental', null, true, hit.fetchedAt, hit.message ?? '纯音乐', { instrumental: true, attempts: hit.attempts, cand: hit.cand ?? null })
          }
        } else if (hit.data) {
          /* 0.8.22 及更早的 LRCLIB 结果不带 cand：那时「歌手对不上、只有时长碰巧接近」的搜索命中也会直接采用并挡住网易云 / QQ。
           * 这类旧缓存视为过期，按新管线重查一次（结果会带着 cand 重新落盘，之后正常命中）。 */
          if (hit.source === 'amll' && hit.wordsFormat !== WORDS_FORMAT) {
            /* 0.8.29 之前存的 AMLL 缓存只有行级（那时解析就把词级时间丢了）：同样视为过期，重查一次拿到带词级时间的版本重新落盘。
             * 新缓存带 wordsFormat 标记——解析不出词级时间的也带，所以不会每次播放都重查。 */
            attempts.push('cache:stale')
          } else if (hit.cand !== undefined || hit.source !== 'lrclib') {
            return payload(id, hit.source, hit.data, true, hit.fetchedAt, null, { attempts: hit.attempts, cand: hit.cand ?? null })
          }
          attempts.push('cache:stale')
        }
      }
    }

    // 2) 本地同名 .lrc（仅已入库的本地文件）
    if (record.filePath) {
      const fromSidecar = await useSidecar(record, meta, attempts)
      if (fromSidecar) return fromSidecar

      // 3) 内嵌标签
      const fromEmbedded = await useEmbedded(record, meta, attempts)
      if (fromEmbedded) return fromEmbedded
    }

    const target = { title: meta.title, artist: meta.artist, duration: meta.duration }

    // 3b) 在线曲目平台直连：online:netease:<id> / online:qq:<mid> 自带精确平台 id，先直接拉原平台歌词
    if (record.platform) {
      const src = sourceOf(record.platform.source)
      if (src) {
        let got = null
        try {
          got = await src.fetch(target, { id: record.platform.id })
        } catch {
          got = null
        }
        const cand = candInfo(record.platform.source, {
          id: record.platform.id,
          title: meta.title || '',
          artists: meta.artist ? [meta.artist] : [],
          duration: meta.duration ?? null,
        })
        if (got && got.instrumental) {
          attempts.push(`${record.platform.source}:direct-instrumental`)
          await save(record.id, 'instrumental', null, '纯音乐', { instrumental: true, attempts, cand })
          return payload(record.id, 'instrumental', null, false, Date.now(), '纯音乐', { instrumental: true, attempts, cand })
        }
        if (got && got.data && got.data.lines.length) {
          attempts.push(`${record.platform.source}:direct`)
          await save(record.id, record.platform.source, got.data, null, { attempts, cand })
          return payload(record.id, record.platform.source, got.data, false, Date.now(), null, { attempts, cand })
        }
        attempts.push(`${record.platform.source}:direct-miss`)
      }
    }

    // 4) 联网渠道：各渠道的搜索并行跑（最慢的一步只等一次）；LRCLIB 精确命中就不等它们
    const { groups, ids } = await collectCandidates(target)
    if (record.platform) {
      ids.unshift({
        source: record.platform.source,
        id: record.platform.id,
        title: meta.title || '',
        artists: meta.artist ? [meta.artist] : [],
        duration: meta.duration ?? null,
      })
    }
    const lrclib = await useLrclib(record, meta, attempts, groups)
    if (lrclib && lrclib.payload) return lrclib.payload
    if (lrclib && !lrclib.weak) return commitLrclib(record, lrclib, attempts)

    // 5) 网易云 / QQ 音乐（搜索已完成，这里只拉歌词；歌手对得上的立即采用）
    const { hits } = await viaPlatforms(target, groups, attempts)
    if (hits.length) {
      const best = hits[0]
      attempts.push(`${best.source}:hit`)
      if (best.instrumental) {
        await save(record.id, 'instrumental', null, '纯音乐', { instrumental: true, attempts, cand: best.cand })
        return payload(record.id, 'instrumental', null, false, Date.now(), '纯音乐', { instrumental: true, attempts, cand: best.cand })
      }
      await save(record.id, best.source, best.data, null, { attempts, cand: best.cand })
      return payload(record.id, best.source, best.data, false, Date.now(), null, { attempts, cand: best.cand })
    }

    // 5b) 弱命中兜底：平台都没说话时，按匹配分取各渠道最优候选（含 LRCLIB 弱命中）
    const weak = await viaBestWeak(target, groups, attempts)
    if (weak && weak.instrumental) {
      await save(record.id, 'instrumental', null, '纯音乐', { instrumental: true, attempts, cand: weak.cand })
      return payload(record.id, 'instrumental', null, false, Date.now(), '纯音乐', { instrumental: true, attempts, cand: weak.cand })
    }
    if (weak) {
      await save(record.id, weak.source, weak.data, null, { attempts, cand: weak.cand })
      return payload(record.id, weak.source, weak.data, false, Date.now(), null, { attempts, cand: weak.cand })
    }

    // 5c) AMLL 歌词库：平台搜索留下了 id 但三家都没取到歌词时，按 id 查
    const amll = await viaAmll(target, ids, attempts)
    if (amll) {
      await save(record.id, 'amll', amll.data, null, { attempts, cand: amll.cand })
      return payload(record.id, 'amll', amll.data, false, Date.now(), null, { attempts, cand: amll.cand })
    }

    // 6) 联网调研缓存
    const fromWeb = await useWebCache(record, meta, attempts)
    if (fromWeb) return fromWeb

    // 7) 降级：确实没有歌词（记一行诊断：带了各渠道的尝试结果，用户说「没歌词」时能直接看到卡在哪一步；none 有缓存，不会每播一次记一次）
    if (logger) logger.warn?.(`dsh-music: 歌词未命中 ${id} «${meta.title ?? '?'}»: ${attempts.join(' ')}`)
    await save(id, 'none', null, NONE_MESSAGE, { attempts })
    return payload(id, 'none', null, false, Date.now(), NONE_MESSAGE, { attempts })
  }

  /* ---------------- 修正弹窗：候选清单 ---------------- */
  async function lrclibCandidates(target) {
    const queries = []
    if (target.artist && target.title) queries.push(`${target.artist} ${target.title}`)
    if (target.title) queries.push(target.title)
    const seen = new Set()
    const rows = []
    for (const q of queries) {
      const found = await lrclibSearch(q, 6000)
      for (const r of found) {
        if (r && r.id != null && !seen.has(String(r.id))) { seen.add(String(r.id)); rows.push(r) }
      }
      if (rows.length >= 8) break
    }
    const mapped = rows.filter((r) => !r.instrumental).map(lrclibCandidate)
    const ranked = rankCandidates(target, mapped, 6)
    const rankedIds = new Set(ranked.map((c) => String(c.id)))
    /* 同名但没过时长 / 歌手校验的也列出来（标 weak）：标签写错歌手时，用户自己认得出 */
    const loose = mapped
      .filter((c) => !rankedIds.has(String(c.id)) && titleKey(c.title) === titleKey(target.title))
      .slice(0, 3)
      .map((c) => ({ ...c, weak: true }))
    return [...ranked, ...loose]
  }

  async function candidates(trackId, artist = null, title = null) {
    const record = resolveRecord(trackId, artist, title)
    if (!record || record.error) return { error: record ? record.error : 'notfound' }
    const meta = record.meta ?? {}
    const target = { title: meta.title, artist: meta.artist, duration: meta.duration }
    const hit = await cache.readJson(cache.lyricsFile(record.id))
    const [lr, ne, qq] = await Promise.allSettled([
      lrclibCandidates(target),
      searchNetease(target, { rank: 5 }),
      searchQq(target, { rank: 5 }),
    ])
    const list = mergeLyricsCandidates(target, {
      lrclib: lr.status === 'fulfilled' ? lr.value : [],
      netease: ne.status === 'fulfilled' ? ne.value : [],
      qq: qq.status === 'fulfilled' ? qq.value : [],
    }, hit?.cand ?? null)
    return {
      trackId: record.id,
      title: meta.title ?? null,
      artist: meta.artist ?? null,
      duration: meta.duration ?? null,
      current: hit ? { source: hit.source, picked: !!hit.picked, cand: hit.cand ?? null } : null,
      list,
    }
  }

  /* ---------------- 修正弹窗：选一版 / 手动粘贴 / 标纯音乐 / 恢复 / 只反馈 ---------------- */
  async function pick(trackId, cand, feedback = {}, artist = null, title = null) {
    const record = resolveRecord(trackId, artist, title)
    if (!record || record.error) return { error: record ? record.error : 'notfound' }
    const meta = record.meta ?? {}
    const target = { title: meta.title, artist: meta.artist, duration: meta.duration }
    const src = cand && sourceOf(cand.source)
    if (!src || cand.id == null || String(cand.id) === '') {
      return { error: 'badcandidate', message: '候选不完整，请重新选择' }
    }
    const got = cand.instrumental ? { instrumental: true, data: null } : await src.fetch(target, cand)
    if (!got) return { error: 'empty', message: PICK_EMPTY_MESSAGE }
    const info = candInfo(cand.source, cand)
    await recordFeedback(record, { ...feedback, action: 'pick', to: { source: cand.source, cand: info } })
    if (got.instrumental) {
      await save(record.id, 'instrumental', null, '纯音乐', { instrumental: true, attempts: ['user:pick-instrumental'], picked: true, cand: info })
      return payload(record.id, 'instrumental', null, false, Date.now(), '纯音乐', { instrumental: true, attempts: ['user:pick-instrumental'], picked: true, cand: info })
    }
    await save(record.id, cand.source, got.data, null, { attempts: ['user:pick'], picked: true, cand: info })
    return payload(record.id, cand.source, got.data, false, Date.now(), null, { attempts: ['user:pick'], picked: true, cand: info })
  }

  async function edit(trackId, { text, instrumental, artist = null, title = null, ...fb } = {}) {
    const record = resolveRecord(trackId, artist, title)
    if (!record || record.error) return { error: record ? record.error : 'notfound' }
    const meta = record.meta ?? {}
    const info = { source: 'manual', id: null, title: meta.title ?? '', artists: meta.artist ? [meta.artist] : [], duration: meta.duration ?? null }
    const data = instrumental ? { instrumental: true, lines: [], synced: false, plain: null } : parseLyricsText(String(text ?? ''), meta)
    if (!data || (!data.instrumental && !data.lines.length)) return { error: 'empty', message: EDIT_EMPTY_MESSAGE }
    await recordFeedback(record, { ...fb, action: instrumental ? 'mark-instrumental' : 'edit', to: { source: 'manual', cand: info } })
    if (data.instrumental) {
      await save(record.id, 'instrumental', null, '纯音乐', { instrumental: true, attempts: ['user:instrumental'], picked: true, cand: info })
      return payload(record.id, 'instrumental', null, false, Date.now(), '纯音乐', { instrumental: true, attempts: ['user:instrumental'], picked: true, cand: info })
    }
    await save(record.id, 'manual', data, null, { attempts: ['user:edit'], picked: true, cand: info })
    return payload(record.id, 'manual', data, false, Date.now(), null, { attempts: ['user:edit'], picked: true, cand: info })
  }

  async function reset(trackId, fb = {}, artist = null, title = null) {
    const record = resolveRecord(trackId, artist, title)
    if (!record || record.error) return { error: record ? record.error : 'notfound' }
    await recordFeedback(record, { ...fb, action: 'reset' })
    return resolve(record, { refresh: true, ignorePick: true })
  }

  async function feedback(trackId, { reason = null, note = null, artist = null, title = null } = {}) {
    const record = resolveRecord(trackId, artist, title)
    if (!record || record.error) return { error: record ? record.error : 'notfound' }
    if (!reason && !note) return { error: 'empty', message: '请选一个原因，或写一句说明' }
    await recordFeedback(record, { action: 'feedback', reason, note })
    return { ok: true }
  }

  /** 仅本地瞬时读取歌词（缓存 → 同名 .lrc/.yrc/.qrc/.krc → 内嵌标签），绝不发网络请求；供 music_context 零延迟感知用。 */
  async function peek(trackId, opts = {}) {
    let record = resolveRecord(trackId, opts.artist ?? null, opts.title ?? null)
    if ((!record || record.error) && (opts.artist || opts.title)) {
      record = resolveSynthetic(`liked::${opts.artist ?? ''}::${opts.title ?? ''}`, opts.artist ?? null, opts.title ?? null)
    }
    if (!record || record.error) return null
    const id = record.id
    const meta = record.meta ?? {}
    try {
      const hit = await cache.readJson(cache.lyricsFile(id))
      if (hit && (hit.picked || (hit.source && hit.source !== 'none'))) {
        if (hit.source === 'instrumental' || hit.data) return cachedPayload(id, hit)
      }
    } catch { /* 读缓存失败忽略 */ }
    if (record.filePath) {
      const attempts = []
      const fromSidecar = await useSidecar(record, meta, attempts).catch(() => null)
      if (fromSidecar) return fromSidecar
      const fromEmbedded = await useEmbedded(record, meta, attempts).catch(() => null)
      if (fromEmbedded) return fromEmbedded
    }
    return null
  }

  return {
    /** @returns 歌词载荷，或 {error:'notfound'|'unmatched'}（id 不在曲库、合成 id 也没对上）。 */
    async get(trackId, opts = {}) {
      const record = resolveRecord(trackId, opts.artist ?? null, opts.title ?? null)
      if (!record || record.error) return { error: record ? record.error : 'notfound' }
      const key = opts.refresh ? `${record.id}:refresh:${Date.now()}` : record.id
      if (inflight.has(key)) return inflight.get(key)
      const job = resolve(record, opts).finally(() => inflight.delete(key))
      inflight.set(key, job)
      return job
    },
    peek,
    candidates,
    pick,
    edit,
    reset,
    feedback,
  }
}
