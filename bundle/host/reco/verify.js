/** 候选联网核实：MusicBrainz 公开检索（无 key），核实真实存在后才允许进入推荐/下载。
 * 核实记录 {source, url, verifiedAt} 与磐石下载 API 的 checkVerification 完全对齐。
 * 缓存 ~/.dsh/dsh-music/cache/verifications/<key>.json（30 天复用）；限速/退避走共享 mb.js。
 * 0.8.8 华语补位：同一首歌可能同时有 MB 记录与平台记录（网易云新歌榜）——缓存文件允许是数组
 * [{verification}]，读时按 source 挑记录，写时替换同源记录、保留异源记录。 */
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { mbJson, mbUrl } from './mb.js'

const CACHE_TTL_MS = 30 * 24 * 3600 * 1000
const NEG_TTL_MS = 3 * 24 * 3600 * 1000 // 未命中负缓存 3 天（与 images.js 无图负缓存一致）
/** 平台来源（0.8.8 华语补位）：下载侧 media-core.js 的信任表与此一致 */
const PLATFORM_HOSTS = { netease: ['music.163.com'], qqmusic: ['y.qq.com'] }

function norm(s) {
  return String(s ?? '').toLowerCase().replace(/[\s'"’·・\-—–,，.。!！?？:：;；()（）\[\]【】]/g, '')
}

function cacheKey(artist, title) {
  return createHash('sha1').update(norm(`${artist}::${title}`)).digest('hex').slice(0, 16)
}

export function createVerifier({ storage, logger } = {}) {
  const warn = (msg) => logger?.warn?.(msg)
  const dir = join(storage.dataDir, 'cache', 'verifications')

  /** 读出该 key 下所有有效核实记录（单对象或数组；负缓存/坏文件 → []）。 */
  async function readAll(key) {
    let saved
    try {
      saved = JSON.parse(await readFile(join(dir, `${key}.json`), 'utf8'))
    } catch { return [] }
    const records = Array.isArray(saved) ? saved : [saved]
    return records.filter((r) => r?.verification?.verifiedAt && Number.isFinite(Number(r.verification.verifiedAt)))
  }

  /** MusicBrainz 记录（文本检索或按构造）：按 source 挑，30 天内有效。 */
  async function readCache(key) {
    const hit = (await readAll(key)).find((r) => r.verification?.source === 'musicbrainz')
    if (hit && Date.now() - hit.verification.verifiedAt < CACHE_TTL_MS) return hit
    return null
  }

  /** 未命中负缓存：只挡重查，绝不构成「核实通过」——下载前仍以 verify 返回记录为准。 */
  async function readNegative(key) {
    try {
      const saved = JSON.parse(await readFile(join(dir, `${key}.json`), 'utf8'))
      if (!Array.isArray(saved) && saved?.miss === true && Number.isFinite(saved.missedAt) && Date.now() - saved.missedAt < NEG_TTL_MS) return true
    } catch { /* 无缓存 */ }
    return false
  }

  async function writeNegative(key, artist, title) {
    try {
      // 0.8.8 华语补位：已有任何来源的核实记录就不覆盖（那首歌是真实存在的，MB 文本未命中只是检索问题）
      if ((await readAll(key)).length > 0) return
      await mkdir(dir, { recursive: true })
      const tmp = join(dir, `${key}.tmp-${process.pid}`)
      await writeFile(tmp, JSON.stringify({ miss: true, missedAt: Date.now(), artist, title }), 'utf8')
      await rename(tmp, join(dir, `${key}.json`))
    } catch (err) {
      warn?.(`dsh-music: 写核实负缓存失败: ${err.message}`)
    }
  }

  /** 写记录：同源旧记录被替换，异源记录保留（文件变数组）。 */
  async function writeCache(key, record) {
    try {
      const keep = (await readAll(key)).filter((r) => r.verification?.source !== record.verification?.source)
      const data = keep.length > 0 ? [...keep, record] : record
      await mkdir(dir, { recursive: true })
      const tmp = join(dir, `${key}.tmp-${process.pid}`)
      await writeFile(tmp, JSON.stringify(data), 'utf8')
      await rename(tmp, join(dir, `${key}.json`))
    } catch (err) {
      warn?.(`dsh-music: 写核实缓存失败: ${err.message}`)
    }
  }

  /** artist-credit 与查询歌手比对：任一名字归一后互相包含即认可（容忍 "Beyond" vs "Beyond (乐队)"）。 */
  function artistMatches(credits, artist) {
    const q = norm(artist)
    if (!q) return false
    return credits.some((c) => {
      const n = norm(c?.name ?? c?.artist?.name)
      if (!n) return false
      return n.includes(q) || q.includes(n)
    })
  }

  function titleMatches(candidate, title) {
    const a = norm(candidate)
    const b = norm(title)
    if (!a || !b) return false
    return a.includes(b) || b.includes(a)
  }

  /** 核实一首：命中返回 {verification, matched:{artist,title,durationMs,album}}，未命中返回 null。 */
  async function verify({ artist, title, durationMs }) {
    const key = cacheKey(artist, title)
    const cached = await readCache(key)
    if (cached) return cached
    if (await readNegative(key)) return null // 3 天内已确认未命中，不重复打 MusicBrainz

    const query = `artist:"${artist}" AND recording:"${title}"`
    const url = mbUrl('recording', { query, limit: 8 })
    let data = null
    try {
      data = await mbJson(url, { logger })
    } catch (err) {
      warn?.(`dsh-music: MusicBrainz 核实请求失败 ${artist}-${title}: ${err.message}`)
      return null
    }
    // MB recording.length 单位即毫秒；时长已知时选最接近的命中
    const target = Number(durationMs) > 0 ? Number(durationMs) : null
    const recordings = Array.isArray(data?.recordings) ? data.recordings : []
    const hits = recordings.filter((r) => artistMatches(r['artist-credit'] ?? [], artist) && titleMatches(r.title, title))
    if (hits.length === 0) {
      await writeNegative(key, artist, title) // 网络失败不落负缓存（仅确定性未命中）
      return null
    }
    let best = hits[0]
    if (target !== null) {
      const withDur = hits.filter((r) => Number.isFinite(r.length))
      if (withDur.length > 0) {
        best = withDur.reduce((a, b) => Math.abs(a.length - target) < Math.abs(b.length - target) ? a : b)
      }
    }
    const mbid = best.id
    const release = best.releases?.[0]?.title ?? undefined
    // 四期：release-group id 供封面（coverartarchive front-250）用
    const releaseGroupIds = [...new Set((best.releases ?? [])
      .map((r) => r?.['release-group']?.id)
      .filter(Boolean))].slice(0, 3)
    const record = {
      artist,
      title,
      matched: {
        title: best.title,
        durationMs: Number.isFinite(best.length) ? Math.round(best.length) : undefined,
        album: release,
      },
      releaseGroupIds,
      verification: {
        source: 'musicbrainz',
        url: `https://musicbrainz.org/recording/${mbid}`,
        verifiedAt: Date.now(),
        query,
      },
    }
    await writeCache(key, record)
    return record
  }

  /** 按构造核实（0.8.8 新歌栏加满）：候选本身来自 MB 的 release-group → recording 浏览（recording MBID 已知，
   * 见 discover.js recordingsFromReleaseGroup），不必再做文本检索；落一条同 key、同形的核实记录
   * （{source, url, verifiedAt}，url 指向该 recording 页），下载侧留档比对照常通过。
   * 已有文本核实的缓存记录优先复用（含更完整的 releaseGroupIds）；负缓存不适用——MBID 比
   * 文本检索更可信，之前因特殊字符检索落空的曲子在这里应能通过。 */
  async function verifyRecording({ artist, title, durationMs, mbid, album, releaseGroupIds }) {
    const id = String(mbid ?? '')
    if (!artist || !title || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null
    const key = cacheKey(artist, title)
    const cached = await readCache(key)
    if (cached) return cached
    const record = {
      artist,
      title,
      matched: {
        title,
        durationMs: Number(durationMs) > 0 ? Math.round(Number(durationMs)) : undefined,
        album: album || undefined,
      },
      releaseGroupIds: [...new Set((releaseGroupIds ?? []).filter(Boolean))].slice(0, 3),
      verification: {
        source: 'musicbrainz',
        url: `https://musicbrainz.org/recording/${id}`,
        verifiedAt: Date.now(),
        query: 'release-group browse',
      },
    }
    await writeCache(key, record)
    return record
  }

  /** 平台核实（0.8.8 华语补位）：歌曲来自平台官方榜单（网易云新歌榜），平台页面即凭证——校验 source/https 域名
   * 后落一条同 key、同形的记录（source 为平台名，url 指向歌曲页），下载侧 media-core.js 按来源白名单放行。 */
  async function verifyPlatform({ source, url, artist, title, durationMs, album }) {
    const src = String(source ?? '').trim().toLowerCase()
    const hosts = PLATFORM_HOSTS[src]
    let u
    try { u = new URL(String(url ?? '')) } catch { return null }
    if (!hosts || !artist || !title || u.protocol !== 'https:' || !hosts.includes(u.hostname)) return null
    const key = cacheKey(artist, title)
    const existing = (await readAll(key)).find((r) => r.verification?.url === u.href)
    if (existing && Date.now() - existing.verification.verifiedAt < CACHE_TTL_MS) return existing
    const ms = Number(durationMs)
    const record = {
      artist,
      title,
      matched: { title, durationMs: ms > 0 ? Math.round(ms) : undefined, album: album || undefined },
      platform: { source: src, id: u.searchParams.get('id') || undefined },
      verification: { source: src, url: u.href, verifiedAt: Date.now(), query: `${src} 新歌榜` },
    }
    await writeCache(key, record)
    return record
  }

  return { verify, verifyRecording, verifyPlatform }
}
