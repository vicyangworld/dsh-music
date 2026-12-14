/* 找整首（在线歌单的会员歌）：一个平台只给 30 秒试听、或整首放不了时，按「歌名 + 歌手 + 时长」到别的平台搜同一个录音，
 * 再问那个平台肯不肯给整首。
 *
 * 不绕过任何限制：搜到以后照样走 stream.resolveStreamInfo，对方只给试听 / 要会员 / 地区没有 → 就是没有。
 * 所以这里只会「换一个本来就能整首播的平台」，不会把试听拼成整首，也不碰没登录的会员曲。
 *
 * createStreamFinder({ stream, providers, accounts, logger, now, ttlMs, finder }).findFullTrack({ title, artist, durationMs, skip }) →
 *   { ok: true, provider, id, title, artist, durationMs, quality }                      换到了
 *   { ok: false, reason: 'no-source', searched: [] }                                     没有能搜的平台
 *   { ok: false, reason: 'no-match', searched: ['netease', 'qq'] }                       搜了，没有同名录音
 *   { ok: false, reason: 'all-restricted', searched, cases: [{ provider, case }] }       有同名录音，但都不给整首
 * skip = ['netease:123', …] 不再考虑的 平台:id（原平台那一条）。
 * 结果在内存里留 ttlMs（默认 10 分钟）：同一首歌连着切回来不用再搜。
 *
 * finder（三十五期，可选）：平台循环搜不到同名录音、或搜到的都只给试听时，调一次 finder 兜底
 * （main.js 注入 YouTube / yt-dlp）。finder({ title, artist, durationMs, skip }) →
 *   { provider, id, title?, artist?, durationMs?, quality?, url? } 命中；null 没有。
 * 带 url = 直链已经解好：交给取流服务记进地址缓存（stream.offer），紧接着的 /dsh-music/stream 不再解第二次。 */
import { artistsOf, normText, primaryArtist } from './match-text.js'

/** 两段时长差多少算同一个录音（平台标的时长有 1–2 秒出入，现场 / 混音版通常差好几秒以上） */
export const DURATION_TOLERANCE_MS = 8000
const MAX_CANDIDATES = 8

/** 候选（来自各平台 search，{ provider, id, title, artist, durationMs }）里挑「同一个录音」：按贴合度排好序的数组。
 *  标题：去标点空白后全等（"El Dorado (Dubstep Remix)" 对得上 "El Dorado Dubstep Remix"，对不上原版 "El Dorado"——
 *  会员的恰恰是混音版，换成原版不算换到）。
 *  歌手：第一位歌手对上最好；至少要有一位对上。
 *  时长：两边都有 → 差 ≤ DURATION_TOLERANCE_MS；排序用差值。 */
export function pickMatch(candidates, { title, artist, durationMs } = {}) {
  const wantTitle = normText(title || '')
  const wantArtists = artistsOf(artist || '')
  const wantPrimary = wantArtists[0] || ''
  const wantMs = Number(durationMs) > 0 ? Number(durationMs) : 0
  if (!wantTitle) return []
  const out = []
  for (const c of Array.isArray(candidates) ? candidates : []) {
    if (!c || !c.id || !c.provider) continue
    const gotTitle = normText(c.title || '')
    if (!gotTitle) continue
    /* 标题去标点 / 空白后要全等："El Dorado (Dubstep Remix)" = "El Dorado Dubstep Remix" ≠ 原版 "El Dorado" ≠ "[Lyrics]" */
    if (gotTitle !== wantTitle) continue
    const gotArtists = artistsOf(c.artist || '')
    const overlap = gotArtists.some((a) => wantArtists.includes(a))
    if (wantArtists.length && gotArtists.length && !overlap) continue
    const gotMs = Number(c.durationMs) > 0 ? Number(c.durationMs) : 0
    const diff = wantMs && gotMs ? Math.abs(wantMs - gotMs) : null
    if (diff !== null && diff > DURATION_TOLERANCE_MS) continue
    const primary = gotArtists[0] || ''
    out.push({ ...c, rank: [wantPrimary && primary === wantPrimary ? 1 : 0, diff === null ? 0 : 1, -(diff === null ? 0 : diff)] })
  }
  return out.sort((a, b) => {
    for (let i = 0; i < a.rank.length; i++) if (a.rank[i] !== b.rank[i]) return b.rank[i] - a.rank[i]
    return String(a.provider).localeCompare(String(b.provider))
  })
}

export function createStreamFinder(opts = {}) {
  const stream = opts.stream
  const providers = opts.providers || {}
  const accounts = opts.accounts || null
  const logger = opts.logger || null
  const now = typeof opts.now === 'function' ? opts.now : Date.now
  const ttlMs = typeof opts.ttlMs === 'number' ? opts.ttlMs : 600000
  /* 三十五期：平台全搜完 / 都只给试听时，还可以注入一个「兜底来源」（YouTube 等）。
   * finder(input) → 命中回 { provider, id, title?, artist?, durationMs?, quality? }，没有回 null。
   * 兜底自己负责「是同一个录音」（平台循环的 pickMatch 标题全等对 YouTube 标题太严，塞不进去）。 */
  const finder = typeof opts.finder === 'function' ? opts.finder : null
  const memo = new Map() // key → { at, value }

  /** 能搜的平台：注册了 search、也能取流。只找「本来就能整首播」的来源，所以不在这里要登录；账号有没有由取流那一步说了算。
   *  兜底来源（youtube）自己注册 search：finder 已经搜过了，这里 search 返回空数组 → 下面 continue，不会把它记成 searched。 */
  function searchable() {
    return Object.keys(providers).filter((p) => providers[p] && typeof providers[p].search === 'function' && typeof providers[p].stream === 'function').sort()
  }

  async function findFullTrack(input = {}) {
    const title = String(input.title || '').trim()
    const artist = String(input.artist || '').trim()
    const durationMs = Number(input.durationMs) > 0 ? Number(input.durationMs) : 0
    const skip = new Set((Array.isArray(input.skip) ? input.skip : []).map((x) => String(x || '').trim()).filter(Boolean))
    const key = [artist, title, durationMs, [...skip].sort().join(',')].join('|')
    const hit = memo.get(key)
    if (hit && now() - hit.at < ttlMs) return hit.value
    const value = await run(title, artist, durationMs, skip)
    memo.set(key, { at: now(), value })
    if (memo.size > 500) memo.delete(memo.keys().next().value)
    return value
  }

  async function run(title, artist, durationMs, skip) {
    const platforms = searchable()
    if (!platforms.length && !finder) return { ok: false, reason: 'no-source', searched: [] }
    if (!title) return { ok: false, reason: 'no-source', searched: [] }
    const query = [primaryArtist(artist) || artist, title].filter(Boolean).join(' ')
    const cookieOf = (platform) => {
      if (!accounts || typeof accounts.get !== 'function') return ''
      const acc = accounts.get(platform)
      return acc && typeof acc.cookie === 'string' ? acc.cookie : ''
    }
    const perPlatform = await Promise.all(platforms.map(async (platform) => {
      try {
        const cookie = cookieOf(platform)
        const list = await providers[platform].search(query, cookie ? { limit: 10, cookie } : { limit: 10 })
        return { platform, list: Array.isArray(list) ? list : [] }
      } catch (err) {
        if (logger) logger.warn(`dsh-music: 找整首，${platform} 搜索失败「${query}」: ${err && err.message ? err.message : String(err)}`)
        return { platform, list: [] }
      }
    }))
    const searched = []
    const candidates = []
    for (const { platform, list } of perPlatform) {
      if (!list.length) continue
      searched.push(platform)
      for (const c of list) if (!skip.has(`${platform}:${c.id}`)) candidates.push({ ...c, provider: platform })
    }
    const ranked = pickMatch(candidates, { title, artist, durationMs })
    if (!ranked.length) {
      /* 平台都搜了没有同名录音（或一家都没搜到）→ 兜底来源（YouTube）再找一次 */
      const hit = await fallback({ title, artist, durationMs, skip, reason: 'no-match' })
      if (hit) return hit
      return { ok: false, reason: 'no-match', searched }
    }

    const cases = []
    for (const c of ranked.slice(0, MAX_CANDIDATES)) {
      let info = null
      try {
        info = await stream.resolveStreamInfo(c.provider, c.id)
      } catch (err) {
        if (logger) logger.warn(`dsh-music: 找整首，取流失败 ${c.provider} ${c.id}: ${err && err.message ? err.message : String(err)}`)
      }
      if (info && info.ok && !info.preview) {
        return { ok: true, provider: c.provider, id: c.id, title: c.title, artist: c.artist, durationMs: c.durationMs || 0, quality: info.quality || '' }
      }
      cases.push({ provider: c.provider, case: (info && (info.case || info.code)) || (info && info.preview ? 'preview' : 'no-audio') })
    }
    /* 同名录音都有、但都只给试听 / 要会员 → 兜底来源再找一次 */
    const hit = await fallback({ title, artist, durationMs, skip, reason: 'all-restricted', cases })
    if (hit) return hit
    return { ok: false, reason: 'all-restricted', searched, cases }
  }

  /** 兜底来源（可选注入，见 createStreamFinder）：命中就包成和平台换源同形的成功回包。 */
  async function fallback({ title, artist, durationMs, skip, reason, cases }) {
    if (!finder) return null
    let got = null
    try {
      got = await finder({ title, artist, durationMs, skip: [...skip] })
    } catch (err) {
      if (logger) logger.warn(`dsh-music: 找整首，兜底来源失败「${title}」: ${err && err.message ? err.message : String(err)}`)
    }
    if (!got || !got.provider || got.id == null || !String(got.id).trim()) return null
    /* 兜底顺手解出了直链的（YouTube）：先交给取流服务记着——客户端紧接着播 /dsh-music/stream 时直接用，
     * 不再解第二次。回包里照旧只有 provider + id，直链不外传。 */
    if (got.url && stream && typeof stream.offer === 'function') {
      stream.offer(String(got.provider), String(got.id), { url: String(got.url), quality: got.quality }, got.quality)
    }
    return {
      ok: true,
      provider: String(got.provider),
      id: String(got.id),
      title: got.title || title,
      artist: got.artist || artist,
      durationMs: Number(got.durationMs) > 0 ? Number(got.durationMs) : durationMs,
      quality: got.quality || '',
    }
  }

  return { findFullTrack, pickMatch, searchable }
}
