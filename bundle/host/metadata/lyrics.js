/** 歌词管线：缓存 → 本地 .lrc → 内嵌标签 → LRCLIB → 网易云 / QQ 音乐 → 联网调研缓存 → none。
 * 命中即原子写缓存（二次打开秒开）；同一 track 并发去重；任何渠道失败都只记一笔，绝不抛错给路由。
 * 纯音乐单独标成 source:'instrumental'，和「确实没找到歌词」区分开——后者才需要在播放栏提示。
 *
 * 0.8.23 歌词反馈与修正：
 * - 「弱命中」不再短路：LRCLIB 搜索命中但歌手对不上（只靠时长佐证）的结果，先让网易云 / QQ 说话，
 *   两家都没有才用弱命中兜底（窦唯《Don't Break My Heart》曾被 LRCLIB 上一首同名的英文歌顶掉）。
 * - 用户修正（选候选 / 手动粘贴 / 标纯音乐）写缓存时带 picked:true，之后 refresh 也不会覆盖，直到「恢复自动匹配」。
 * - 每次修正 / 反馈追加一行到 cache/lyrics/feedback.jsonl，只落本机。 */
import { parseLyricsText, fromLrclibRecord } from './lrc.js'
import { lrclibGet, lrclibGetById, lrclibSearch } from './lrclib.js'
import { rankCandidates, scoreCandidate, titleKey, artistList } from './match.js'
import { searchNetease, fetchNeteaseLyric } from './netease.js'
import { searchQq, fetchQqLyric } from './qq.js'
import { createSidecarLyrics } from './sidecar.js'
import { slugify } from './cache.js'

const NONE_TTL = 6 * 3600 * 1000
const INSTRUMENTAL_TTL = 30 * 24 * 3600 * 1000
const NONE_MESSAGE = '暂时没有找到歌词'
const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\u3040-\u30ff]/
const PICK_EMPTY_MESSAGE = '这一版没取到歌词，换一个试试'
const EDIT_EMPTY_MESSAGE = '没解析出歌词：粘贴带时间轴的 LRC，或逐行文本'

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

/** 把三个来源的候选合成一张给用户看的清单：歌手匹配的排最前，其次是通过了时长校验的，最后是同名但没过校验的；
 * 同键去重保留排位靠前的那条；current = 当前缓存用的那条。纯函数，便于单测。 */
export function mergeLyricsCandidates(target, groups, current = null) {
  const all = []
  for (const source of ['lrclib', 'netease', 'qq']) {
    for (const c of (groups && groups[source]) || []) {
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

export function createLyricsPipeline({ library, cache, embedded, sidecar, logger }) {
  const warn = (msg) => logger?.warn?.(msg)
  const inflight = new Map()
  const local = sidecar || createSidecarLyrics()

  function payload(trackId, source, data, cached, fetchedAt, message, extra = {}) {
    return {
      trackId,
      source,
      data: data ?? null,
      synced: data?.synced ?? false,
      lines: data?.lines ?? [],
      plain: data?.plain ?? null,
      instrumental: !!(extra.instrumental || data?.instrumental),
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
    const data = parseLyricsText(found.text, meta)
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

  /** 精确命中（歌手 + 歌名都对上）直接返回 { payload }；搜索命中返回 { data, cand, weak } 由调用方决定要不要让平台先说话；
   * weak = 歌手对不上、只靠时长佐证。 */
  async function useLrclib(record, meta, attempts) {
    const target = { title: meta.title, artist: meta.artist, duration: meta.duration }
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
        await save(record.id, 'lrclib', data, null, { attempts, cand: candInfo('lrclib', lrclibCandidate(exact)) })
        return { payload: payload(record.id, 'lrclib', data, false, Date.now(), null, { attempts, cand: candInfo('lrclib', lrclibCandidate(exact)) }) }
      }
    }
    attempts.push('lrclib:exact-miss')

    const queries = []
    if (meta.artist && meta.title) queries.push(`${meta.artist} ${meta.title}`)
    if (meta.title) queries.push(meta.title)
    let ranked = []
    for (const q of queries) {
      const rows = await lrclibSearch(q, 6000)
      const mapped = rows.filter((r) => r && !r.instrumental).map(lrclibCandidate)
      ranked = rankCandidates(target, mapped, 3)
      if (ranked.length > 0) break
    }
    if (!ranked.length) { attempts.push('lrclib:search-miss'); return null }
    for (const cand of ranked) {
      /* 搜索结果自带 id，按 id 取原文最稳（歌手 + 歌名再查一次可能因写法不同而 404） */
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

  async function viaNetease(target, ranked) {
    if (!ranked || !ranked.length) return null
    for (const cand of ranked.slice(0, 2)) {
      if (cand.instrumental) return { source: 'netease', instrumental: true, data: null, score: cand.match.score, artistMatch: !!cand.match.artistMatch, cand: candInfo('netease', cand) }
      const got = await fetchNeteaseLyric(cand.id, target)
      if (!got) continue
      if (got.instrumental) return { source: 'netease', instrumental: true, data: null, score: cand.match.score, artistMatch: !!cand.match.artistMatch, cand: candInfo('netease', cand) }
      if (got.data && got.data.lines.length) {
        return { source: 'netease', data: got.data, instrumental: false, score: cand.match.score, artistMatch: !!cand.match.artistMatch, cand: candInfo('netease', cand) }
      }
    }
    return null
  }

  async function viaQq(target, ranked) {
    if (!ranked || !ranked.length) return null
    for (const cand of ranked.slice(0, 2)) {
      if (cand.instrumental) return { source: 'qq', instrumental: true, data: null, score: cand.match.score, artistMatch: !!cand.match.artistMatch, cand: candInfo('qq', cand) }
      const got = await fetchQqLyric(cand.id, target)
      if (!got) continue
      if (got.instrumental) return { source: 'qq', instrumental: true, data: null, score: cand.match.score, artistMatch: !!cand.match.artistMatch, cand: candInfo('qq', cand) }
      if (got.data && got.data.lines.length) {
        return { source: 'qq', data: got.data, instrumental: false, score: cand.match.score, artistMatch: !!cand.match.artistMatch, cand: candInfo('qq', cand) }
      }
    }
    return null
  }

  /** 先并行搜两个平台（最慢的一步），LRCLIB 同时跑；LRCLIB 命中就直接用，
   * 未命中时搜索通常已经回来，只需再拉一次歌词，整体少等一个搜索往返。 */
  function searchProviders(target) {
    return Promise.allSettled([searchNetease(target), searchQq(target)]).then(([ne, qq]) => ({
      ne: ne.status === 'fulfilled' ? ne.value : [],
      qq: qq.status === 'fulfilled' ? qq.value : [],
    }))
  }

  async function useProviders(record, meta, attempts, prepared) {
    const target = { title: meta.title, artist: meta.artist, duration: meta.duration }
    const { ne, qq } = await prepared
    const [neOne, qqOne] = await Promise.allSettled([
      ne.length ? viaNetease(target, ne) : Promise.resolve(null),
      qq.length ? viaQq(target, qq) : Promise.resolve(null),
    ])
    const got = [neOne, qqOne]
      .filter((r) => r.status === 'fulfilled' && r.value)
      .map((r) => r.value)
    if (!got.some((r) => r.source === 'netease')) attempts.push('netease:miss')
    if (!got.some((r) => r.source === 'qq')) attempts.push('qq:miss')

    const withWords = got.filter((r) => r && r.data && r.data.lines && r.data.lines.length > 0)
    if (withWords.length) {
      /* 歌手对得上的优先，其次带时间轴的，再比匹配分 */
      withWords.sort((a, b) => (Number(b.artistMatch) - Number(a.artistMatch)) || (Number(b.data.synced) - Number(a.data.synced)) || (b.score - a.score))
      const best = withWords[0]
      attempts.push(`${best.source}:hit`)
      await save(record.id, best.source, best.data, null, { attempts, cand: best.cand })
      return payload(record.id, best.source, best.data, false, Date.now(), null, { attempts, cand: best.cand })
    }
    if (got.some((r) => r && r.instrumental)) {
      const inst = got.find((r) => r && r.instrumental)
      attempts.push('providers:instrumental')
      await save(record.id, 'instrumental', null, '纯音乐', { instrumental: true, attempts, cand: inst.cand })
      return payload(record.id, 'instrumental', null, false, Date.now(), '纯音乐', { instrumental: true, attempts, cand: inst.cand })
    }
    return null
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
          if (hit.cand !== undefined || hit.source !== 'lrclib') {
            return payload(id, hit.source, hit.data, true, hit.fetchedAt, null, { attempts: hit.attempts, cand: hit.cand ?? null })
          }
          attempts.push('cache:stale')
        }
      }
    }

    // 2) 本地同名 .lrc
    const fromSidecar = await useSidecar(record, meta, attempts)
    if (fromSidecar) return fromSidecar

    // 3) 内嵌标签
    const fromEmbedded = await useEmbedded(record, meta, attempts)
    if (fromEmbedded) return fromEmbedded

    // 4) LRCLIB（精确 → 搜索）；两个平台的搜索同时开始，精确 / 歌手对得上的命中就不用等它们
    const providerSearch = searchProviders({ title: meta.title, artist: meta.artist, duration: meta.duration })
    const lrclib = await useLrclib(record, meta, attempts)
    if (lrclib && lrclib.payload) return lrclib.payload
    if (lrclib && !lrclib.weak) return commitLrclib(record, lrclib, attempts)

    // 5) 网易云 / QQ 音乐（搜索通常已在上面并行完成，这里只拉歌词）
    const fromProviders = await useProviders(record, meta, attempts, providerSearch)
    if (fromProviders) return fromProviders

    // 5b) 歌手对不上的 LRCLIB 弱命中：两家都没有时才兜底，并在 attempts 里留痕
    if (lrclib) {
      attempts.push('lrclib:weak')
      return commitLrclib(record, lrclib, attempts)
    }

    // 6) 联网调研缓存
    const fromWeb = await useWebCache(record, meta, attempts)
    if (fromWeb) return fromWeb

    // 7) 降级：确实没有歌词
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

  async function candidates(trackId) {
    const record = library.getRecord(trackId)
    if (!record) return { error: 'notfound' }
    const meta = record.meta ?? {}
    const target = { title: meta.title, artist: meta.artist, duration: meta.duration }
    const hit = await cache.readJson(cache.lyricsFile(trackId))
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
      trackId,
      title: meta.title ?? null,
      artist: meta.artist ?? null,
      duration: meta.duration ?? null,
      current: hit ? { source: hit.source, picked: !!hit.picked, cand: hit.cand ?? null } : null,
      list,
    }
  }

  /* ---------------- 修正弹窗：选一版 / 手动粘贴 / 标纯音乐 / 恢复 / 只反馈 ---------------- */
  async function pick(trackId, cand, feedback = {}) {
    const record = library.getRecord(trackId)
    if (!record) return { error: 'notfound' }
    const meta = record.meta ?? {}
    const target = { title: meta.title, artist: meta.artist, duration: meta.duration }
    if (!cand || !['lrclib', 'netease', 'qq'].includes(cand.source) || cand.id == null || String(cand.id) === '') {
      return { error: 'badcandidate', message: '候选不完整，请重新选择' }
    }
    let got
    if (cand.source === 'lrclib') {
      const rec = await lrclibGetById(cand.id)
      const data = rec && !rec.instrumental ? fromLrclibRecord(rec) : null
      got = data && data.lines.length ? { instrumental: false, data } : (rec && rec.instrumental ? { instrumental: true, data: null } : null)
    } else if (cand.source === 'netease') {
      got = await fetchNeteaseLyric(cand.id, target)
    } else {
      got = await fetchQqLyric(cand.id, target)
    }
    if (!got) return { error: 'empty', message: PICK_EMPTY_MESSAGE }
    const info = candInfo(cand.source, cand)
    await recordFeedback(record, { ...feedback, action: 'pick', to: { source: cand.source, cand: info } })
    if (got.instrumental) {
      await save(trackId, 'instrumental', null, '纯音乐', { instrumental: true, attempts: ['user:pick-instrumental'], picked: true, cand: info })
      return payload(trackId, 'instrumental', null, false, Date.now(), '纯音乐', { instrumental: true, attempts: ['user:pick-instrumental'], picked: true, cand: info })
    }
    await save(trackId, cand.source, got.data, null, { attempts: ['user:pick'], picked: true, cand: info })
    return payload(trackId, cand.source, got.data, false, Date.now(), null, { attempts: ['user:pick'], picked: true, cand: info })
  }

  async function edit(trackId, { text, instrumental, ...feedback } = {}) {
    const record = library.getRecord(trackId)
    if (!record) return { error: 'notfound' }
    const meta = record.meta ?? {}
    const info = { source: 'manual', id: null, title: meta.title ?? '', artists: meta.artist ? [meta.artist] : [], duration: meta.duration ?? null }
    const data = instrumental ? { instrumental: true, lines: [], synced: false, plain: null } : parseLyricsText(String(text ?? ''), meta)
    if (!data || (!data.instrumental && !data.lines.length)) return { error: 'empty', message: EDIT_EMPTY_MESSAGE }
    await recordFeedback(record, { ...feedback, action: instrumental ? 'mark-instrumental' : 'edit', to: { source: 'manual', cand: info } })
    if (data.instrumental) {
      await save(trackId, 'instrumental', null, '纯音乐', { instrumental: true, attempts: ['user:instrumental'], picked: true, cand: info })
      return payload(trackId, 'instrumental', null, false, Date.now(), '纯音乐', { instrumental: true, attempts: ['user:instrumental'], picked: true, cand: info })
    }
    await save(trackId, 'manual', data, null, { attempts: ['user:edit'], picked: true, cand: info })
    return payload(trackId, 'manual', data, false, Date.now(), null, { attempts: ['user:edit'], picked: true, cand: info })
  }

  async function reset(trackId, feedback = {}) {
    const record = library.getRecord(trackId)
    if (!record) return { error: 'notfound' }
    await recordFeedback(record, { ...feedback, action: 'reset' })
    return resolve(record, { refresh: true, ignorePick: true })
  }

  async function feedback(trackId, { reason = null, note = null } = {}) {
    const record = library.getRecord(trackId)
    if (!record) return { error: 'notfound' }
    if (!reason && !note) return { error: 'empty', message: '请选一个原因，或写一句说明' }
    await recordFeedback(record, { action: 'feedback', reason, note })
    return { ok: true }
  }

  return {
    /** @returns 歌词载荷，或 {error:'notfound'}（id 不在曲库）。 */
    async get(trackId, opts = {}) {
      const record = library.getRecord(trackId)
      if (!record) return { error: 'notfound' }
      const key = opts.refresh ? `${trackId}:refresh:${Date.now()}` : trackId
      if (inflight.has(key)) return inflight.get(key)
      const job = resolve(record, opts).finally(() => inflight.delete(key))
      inflight.set(key, job)
      return job
    },
    candidates,
    pick,
    edit,
    reset,
    feedback,
  }
}
