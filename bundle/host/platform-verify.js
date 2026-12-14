/* 0.8.12 平台核实层：MusicBrainz 没收录的「我喜欢」曲目，若它是网易云 / QQ 音乐导入的（likes 条目 sources.netease.id / sources.qq.id），
 * 就到它自己平台上的歌曲页联网核实一次——公开的歌曲详情接口，不用登录态、不碰账号 cookie——歌名对得上就生成核实记录并留档，
 * 于是能走和 MusicBrainz 命中完全相同的下载管线（checkVerification → YouTube 候选打分 → 下载封装）。
 * 为什么要有这一层：用户导入的 1000 多首喜欢里，MusicBrainz 查不到的有 170 首（影视配乐、华语新歌、预告片音乐…），按旧规则它们永远入不了库。
 * 用户已同意（2026-12-01）：核实来源官网从 musicbrainz.org / music.163.com 扩到 y.qq.com。
 * 0.8.25：汽水音乐「我收藏的」导入（sources.qishui.id）同样走这一层——官网歌曲页 www.qishui.com/track/{id}，
 *   数据来自公开的 /luna/h5/seo_track（不带登录态），与网易云 / QQ 同一口径（level: 'platform'）。
 * 没有平台 id 的条目（"未知歌手 - 027.陈奕迅、王菲-因为爱情" 这类把歌手裹在标题里的本地导入）：把标题拆成 歌手 + 歌名，
 * 到网易云公开搜索（不带登录态）找自己的歌曲页，歌手和歌名都对上才认；有 id 但两个平台都对不上歌名的也退到搜索再试一次。
 * 边界：只对用户自己喜欢的歌生效（ingest 一键入库 / 行尾「入库」/ 后台扫描）；推荐候选不走这条路。
 * 留档：verification { source, url(官网 https 歌曲页), verifiedAt, level: 'platform', evidence: { 平台返回的 歌名/歌手/专辑/时长 } }，
 *   由调用方 download.archiveVerification() 写进 ~/.dsh/dsh-music/verifications/，与 MusicBrainz 的留档同一目录、同一交叉比对口径。 */

import { normText, isUnknownArtist } from './match-text.js'
import { PROVIDERS as PROVIDER_SPECS } from './providers/index.js'

export const PLATFORM_SONG_URL = Object.freeze({
  netease: (id) => `https://music.163.com/song?id=${encodeURIComponent(id)}`,
  qq: (id) => `https://y.qq.com/n/ryqq/songDetail/${encodeURIComponent(id)}`,
  qishui: (id) => `https://www.qishui.com/track/${encodeURIComponent(id)}`,
})

/** 歌名是否对得上：归一（简繁 / 大小写 / 去标点空白）后相等，或一方包含另一方（导入时标题常带「电影《…》插曲」之类的尾巴）。 */
export function titleMatches(want, got) {
  const a = normText(want)
  const b = normText(got)
  if (!a || !b) return false
  if (a === b) return true
  const short = a.length <= b.length ? a : b
  const long = short === a ? b : a
  return short.length >= 2 && long.includes(short)
}

/** 条目能走平台核实的平台列表（有导入 id 的）；取流顺序（streamFirst）同此序：netease → qq → qishui。 */
export function platformIds(item) {
  const out = []
  const sources = item && item.sources && typeof item.sources === 'object' ? item.sources : {}
  for (const platform of Object.keys(PLATFORM_SONG_URL)) {
    const id = sources[platform] && sources[platform].id
    if (id != null && String(id).trim()) out.push({ platform, id: String(id).trim() })
  }
  return out
}

/** 条目自己的歌手 + 歌名（拆多人歌手串）：平台搜索兜底的入参。 */
export function searchItem(item) {
  const title = String((item && item.title) || '').trim()
  if (!title) return null
  const artist = String((item && item.artist) || '').trim()
  return { artists: artist && !isUnknownArtist(artist) ? splitArtists(artist) : [], title }
}

/** 把"歌手裹在标题里"的导入标题拆成歌手 + 歌名："027.陈奕迅、王菲-因为爱情" → { artists: ['陈奕迅', '王菲'], title: '因为爱情' }。
 *  规则：去掉开头的序号，按第一个分隔符（- － — – 或 " - "）切一次；左边当歌手（可含 、，, / & 分隔的多人），右边当歌名；没有分隔符返回 null。 */
export function parseEmbeddedArtist(title) {
  const raw = String(title || '').replace(/^\s*\d{1,4}\s*[.、．:：)\]-]+\s*/, '').trim()
  const m = raw.match(/^([^－—–\-]{1,40}?)\s*[－—–\-]\s*(.+)$/)
  if (!m) return null
  const left = m[1].trim()
  const right = m[2].trim()
  if (!left || !right || normText(left).length < 1 || normText(right).length < 1) return null
  const artists = splitArtists(left)
  if (!artists.length) return null
  return { artists, title: right }
}

/** 用平台返回的歌手 / 歌名替换条目里的"坏"字段：歌手是「未知歌手」、或标题里裹着歌手名（"027.陈奕迅、王菲-因为爱情"）时，
 *  平台给的规范字段更可信——YouTube 搜索用它命中率更高。 */
export function pickHitMeta(item, detail) {
  const itemTitle = String(item.title || '').trim()
  const detailTitle = String((detail && detail.title) || '').trim()
  const title = detailTitle && titleMatches(itemTitle, detailTitle) && normText(detailTitle).length <= normText(itemTitle).length ? detailTitle : itemTitle
  const itemArtist = String(item.artist || '').trim()
  const detailArtist = String((detail && detail.artist) || '').trim()
  const artist = detailArtist && (isUnknownArtist(itemArtist) || !itemArtist) ? detailArtist : itemArtist
  return { artist, title }
}

function buildHit({ artist, title, album, durationMs }, platform, id, detail, extraEvidence, now) {
  return {
    kind: 'song',
    artist,
    title,
    ...(album ? { album } : {}),
    ...(durationMs ? { durationMs } : {}),
    source: platform,
    verification: {
      source: platform,
      url: PLATFORM_SONG_URL[platform](id),
      verifiedAt: now(),
      level: 'platform',
      evidence: {
        platform, platformId: String(id),
        platformTitle: String(detail.title || '').slice(0, 200),
        platformArtist: detail.artist || null,
        platformAlbum: detail.album || null,
        ...(detail.durationMs ? { platformDurationMs: Number(detail.durationMs) || undefined } : {}),
        ...extraEvidence,
      },
    },
  }
}

/**
 * netease: providers/netease.js 实例（需 songDetails(cookie, ids)、search(keyword)）；qq: providers/qqmusic.js 实例（需 songDetails(mids)）。
 * verify(item) → { hit } 或 { hit: null, reason }。hit 形如 match.js sanitizeHit 的产出 + verification。
 */
export function createPlatformVerifier(opts = {}) {
  const warn = (msg) => logger?.warn?.(msg)
  const { logger, now = () => Date.now() } = opts
  /* 兼容两种形状：新调用方传 providers 字典（{netease,qq,qishui}，createProviders 的 instances）；
   * 既有调用方把平台实例平铺在 opts 顶层（{netease, qq, qishui, …}）。 */
  const byProvider = opts.providers && typeof opts.providers === 'object' ? opts.providers : opts
  const netease = byProvider.netease
  const canSearch = typeof netease?.search === 'function'
  /* 平台公开详情接口在注册表里（providers/index.js 的 verifyDetail）：各平台 songDetails 的原始形状由 spec 抹平 */
  const detailOf = (platform, id) => {
    const spec = PROVIDER_SPECS[platform]
    if (!spec || !byProvider[platform]) throw new Error(`未知平台 ${platform}`)
    return spec.verifyDetail(byProvider[platform], id)
  }

  /** 没有平台 id（或 id 对不上歌名）时的兜底：网易云公开搜索。歌手列表 + 歌名都对上才认。 */
  async function searchFallback({ artists, title }, item) {
    if (!canSearch) return { hit: null, reason: 'no-search' }
    const query = `${artists.join(' ')} ${title}`.trim()
    if (!query) return { hit: null, reason: 'no-search' }
    let results = []
    try {
      results = await netease.search(query, { limit: 5 })
    } catch (err) {
      return { hit: null, reason: `netease:搜索失败 ${String(err && err.message || err).slice(0, 80)}` }
    }
    const wantArtists = artists.map((a) => normText(a)).filter(Boolean)
    const matches = results.filter((r) => r && r.id != null && titleMatches(title, r.title)
      && wantArtists.every((a) => normText(r.artist || '').includes(a)))
    const wantMs = Number(item && item.durationMs) > 0 ? Number(item.durationMs) : 0
    const pick = wantMs && matches.length > 1
      ? matches.slice().sort((a, b) => {
          const da = Number(a.durationMs) > 0 ? Math.abs(Number(a.durationMs) - wantMs) : Infinity
          const db = Number(b.durationMs) > 0 ? Math.abs(Number(b.durationMs) - wantMs) : Infinity
          return da - db
        })[0]
      : matches[0]
    if (!pick) return { hit: null, reason: `netease:搜索无匹配（${results.length} 条）` }
    const canonicalTitle = titleMatches(title, pick.title) && normText(pick.title).length <= normText(title).length ? pick.title : title
    const durationMs = Number(item.durationMs) > 0 ? Number(item.durationMs) : (Number(pick.durationMs) > 0 ? Number(pick.durationMs) : undefined)
    const album = item.album || pick.album || undefined
    return {
      hit: buildHit({ artist: pick.artist, title: canonicalTitle, album, durationMs }, 'netease', pick.id, pick, { foundBy: 'search', platformQuery: query.slice(0, 120) }, now),
    }
  }

  async function verify(item) {
    const ids = platformIds(item)
    if (!ids.length) {
      // 没有导入 id：标题里裹着歌手名的本地导入才试搜索，否则交给 MusicBrainz
      const parsed = (!item.artist || isUnknownArtist(item.artist)) ? parseEmbeddedArtist(item.title) : null
      if (!parsed || !canSearch) return { hit: null, reason: 'no-platform-id' }
      const r = await searchFallback(parsed, item)
      if (!r.hit) warn(`dsh-music: 平台搜索核实未通过: ${item.artist || '?'} - ${item.title || '?'}: ${r.reason}`)
      return r
    }
    let reason = 'no-platform-id'
    for (const { platform, id } of ids) {
      let detail = null
      try {
        detail = await detailOf(platform, id)
      } catch (err) {
        reason = `${platform}:接口失败 ${String(err && err.message || err).slice(0, 80)}`
        continue
      }
      if (!detail || !detail.title) { reason = `${platform}:平台无此曲`; continue }
      if (!titleMatches(item.title, detail.title)) { reason = `${platform}:歌名不符「${detail.title.slice(0, 40)}」`; continue }
      const { artist, title } = pickHitMeta(item, detail)
      const durationMs = Number(item.durationMs) > 0 ? Number(item.durationMs) : (Number(detail.durationMs) > 0 ? Number(detail.durationMs) : undefined)
      const album = (item.album || detail.album || undefined)
      return { hit: buildHit({ artist, title, album, durationMs }, platform, id, detail, {}, now) }
    }
    // 有 id 但两个平台都对不上歌名：用条目自己的歌手 + 歌名到网易云搜索再试一次（同一平台核实层，口径不变）
    const artist = String(item.artist || '').trim()
    if (artist && !isUnknownArtist(artist) && String(item.title || '').trim()) {
      const r = await searchFallback({ artists: splitArtists(artist), title: String(item.title).trim() }, item)
      if (r.hit) { warn(`dsh-music: 平台 id 对不上，改用搜索核实: ${artist} - ${item.title}`); return r }
    }
    warn(`dsh-music: 平台核实未通过: ${item.artist || '?'} - ${item.title || '?'}: ${reason}`)
    return { hit: null, reason }
  }

  return {
    verify,
    canVerify: (item) => platformIds(item).length > 0
      || (canSearch && (!item?.artist || isUnknownArtist(item.artist)) && parseEmbeddedArtist(item?.title) !== null),
    /** §3.16 在线歌直接播：拿条目的平台 id（没有就搜索）；命中顺手带规范曲名。 */
    findSource: (item) => {
      const ids = platformIds(item)
      if (ids.length) return { platform: ids[0].platform, id: ids[0].id }
      const s = searchItem(item)
      if (!s) return null
      return searchFallback(s, item).then((r) => {
        const e = r.hit && r.hit.verification && r.hit.verification.evidence
        return e ? { platform: e.platform, id: e.platformId, title: r.hit.title, artist: r.hit.artist } : null
      })
    },
  }
}

/** 多人歌手串拆成列表（"Kevin Rudolf / Lil Wayne" → 两个，每个都要在平台歌手里出现）。 */
export function splitArtists(artist) {
  return String(artist || '').split(/\s*[\/＆&、，,]\s*|\s+ft\.?\s+/i).map((x) => x.trim()).filter(Boolean)
}
