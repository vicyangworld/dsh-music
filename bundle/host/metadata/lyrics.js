/** 歌词管线：缓存 → 本地 .lrc → 内嵌标签 → LRCLIB → 网易云 / QQ 音乐 → 联网调研缓存 → none。
 * 命中即原子写缓存（二次打开秒开）；同一 track 并发去重；任何渠道失败都只记一笔，绝不抛错给路由。
 * 纯音乐单独标成 source:'instrumental'，和「确实没找到歌词」区分开——后者才需要在播放栏提示。 */
import { parseLyricsText, fromLrclibRecord } from './lrc.js'
import { lrclibGet, lrclibSearch } from './lrclib.js'
import { rankCandidates, scoreCandidate } from './match.js'
import { searchNetease, fetchNeteaseLyric } from './netease.js'
import { searchQq, fetchQqLyric } from './qq.js'
import { createSidecarLyrics } from './sidecar.js'
import { slugify } from './cache.js'

const NONE_TTL = 6 * 3600 * 1000
const INSTRUMENTAL_TTL = 30 * 24 * 3600 * 1000
const NONE_MESSAGE = '暂时没有找到歌词'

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
      })
    } catch (err) {
      warn(`dsh-music: 写歌词缓存失败 ${id}: ${err.message}`)
    }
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
        return payload(record.id, 'instrumental', null, false, Date.now(), '纯音乐', { instrumental: true, attempts })
      }
      const data = fromLrclibRecord(exact)
      if (data && data.lines.length) {
        await save(record.id, 'lrclib', data, null, { attempts })
        return payload(record.id, 'lrclib', data, false, Date.now(), null, { attempts })
      }
    }
    attempts.push('lrclib:exact-miss')

    const queries = []
    if (meta.artist && meta.title) queries.push(`${meta.artist} ${meta.title}`)
    if (meta.title) queries.push(meta.title)
    const seen = new Set()
    let ranked = []
    for (const q of queries) {
      const rows = await lrclibSearch(q, 6000)
      const mapped = rows.filter((r) => r && !r.instrumental).map(lrclibCandidate)
      for (const row of mapped) seen.add(String(row.id))
      ranked = rankCandidates(target, mapped, 3)
      if (ranked.length > 0) break
    }
    if (!ranked.length) { attempts.push('lrclib:search-miss'); return null }
    for (const cand of ranked) {
      const rec = await lrclibGet({
        artist: (cand.artists || [])[0],
        title: cand.title,
        duration: cand.duration,
      }, 6000)
      const data = fromLrclibRecord(rec)
      if (data && data.lines.length) {
        attempts.push(`lrclib:${cand.title}`)
        await save(record.id, 'lrclib', data, null, { attempts })
        return payload(record.id, 'lrclib', data, false, Date.now(), null, { attempts })
      }
    }
    attempts.push('lrclib:lyric-miss')
    return null
  }

  async function viaNetease(target, ranked) {
    if (!ranked || !ranked.length) return null
    for (const cand of ranked.slice(0, 2)) {
      if (cand.instrumental) return { source: 'netease', instrumental: true, data: null, score: cand.match.score }
      const got = await fetchNeteaseLyric(cand.id, target)
      if (!got) continue
      if (got.instrumental) return { source: 'netease', instrumental: true, data: null, score: cand.match.score }
      if (got.data && got.data.lines.length) {
        return { source: 'netease', data: got.data, instrumental: false, score: cand.match.score }
      }
    }
    return null
  }

  async function viaQq(target, ranked) {
    if (!ranked || !ranked.length) return null
    for (const cand of ranked.slice(0, 2)) {
      if (cand.instrumental) return { source: 'qq', instrumental: true, data: null, score: cand.match.score }
      const got = await fetchQqLyric(cand.id, target)
      if (!got) continue
      if (got.instrumental) return { source: 'qq', instrumental: true, data: null, score: cand.match.score }
      if (got.data && got.data.lines.length) {
        return { source: 'qq', data: got.data, instrumental: false, score: cand.match.score }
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
      withWords.sort((a, b) => (Number(b.data.synced) - Number(a.data.synced)) || (b.score - a.score))
      const best = withWords[0]
      attempts.push(`${best.source}:hit`)
      await save(record.id, best.source, best.data, null, { attempts })
      return payload(record.id, best.source, best.data, false, Date.now(), null, { attempts })
    }
    if (got.some((r) => r && r.instrumental)) {
      attempts.push('providers:instrumental')
      await save(record.id, 'instrumental', null, '纯音乐', { instrumental: true, attempts })
      return payload(record.id, 'instrumental', null, false, Date.now(), '纯音乐', { instrumental: true, attempts })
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

  async function resolve(record, { refresh = false } = {}) {
    const id = record.id
    const meta = record.meta ?? {}
    const attempts = []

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
            return payload(id, 'instrumental', null, true, hit.fetchedAt, hit.message ?? '纯音乐', { instrumental: true, attempts: hit.attempts })
          }
        } else if (hit.data) {
          return payload(id, hit.source, hit.data, true, hit.fetchedAt, null, { attempts: hit.attempts })
        }
      }
    }

    // 2) 本地同名 .lrc
    const fromSidecar = await useSidecar(record, meta, attempts)
    if (fromSidecar) return fromSidecar

    // 3) 内嵌标签
    const fromEmbedded = await useEmbedded(record, meta, attempts)
    if (fromEmbedded) return fromEmbedded

    // 4) LRCLIB（精确 → 搜索）；两个平台的搜索同时开始，LRCLIB 命中就不用等它们
    const target = { title: meta.title, artist: meta.artist, duration: meta.duration }
    const providerSearch = searchProviders(target)
    const fromLrclib = await useLrclib(record, meta, attempts)
    if (fromLrclib) return fromLrclib

    // 5) 网易云 / QQ 音乐（搜索通常已在上面并行完成，这里只拉歌词）
    const fromProviders = await useProviders(record, meta, attempts, providerSearch)
    if (fromProviders) return fromProviders

    // 6) 联网调研缓存
    const fromWeb = await useWebCache(record, meta, attempts)
    if (fromWeb) return fromWeb

    // 7) 降级：确实没有歌词
    await save(id, 'none', null, NONE_MESSAGE, { attempts })
    return payload(id, 'none', null, false, Date.now(), NONE_MESSAGE, { attempts })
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
  }
}
