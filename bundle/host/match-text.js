/** 匹配用文本归一（主机端共用：match.js 音源匹配、source-scan.js 后台扫描、media-core.js YouTube 候选打分）。
 * 与客户端 bundle/client/index.js 的 likeKey 同源于 t2s.js 的简繁归一；这里再补一层港台繁体字表并去掉全部标点。 */
import { normalizeZh } from './t2s.js'
import { T2S_EXTRA } from './t2s-extra.js'

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/g

const PUNCT = /[\s·・,，、;；&+!-/:-@[-`{-~\u2000-\u206f\u3000-\u303f\uff00-\uffef\u2014\u2026（）()「」『』【】《》〈〉“”‘’]/g

/** 比较用归一：简繁 → 小写 → 去空白与标点。 */
export function normText(value) {
  return normalizeZh(String(value ?? ''))
    .replace(CJK, (c) => T2S_EXTRA[c] || c)
    .toLowerCase()
    .replace(PUNCT, '')
}

/** 去掉括号补充、feat./ft. 尾巴，用于第二次匹配与兜底查询。
 *  不能把 "with" 当合作标记裁掉：曾把 "Dancing With Your Ghost" 裁成 "Dancing"、"Here With You" 裁成 "Here"，
 *  导致 fields-clean / recording-clean 两级全在搜别的歌。Spotify 上 "with X" 形式的合作都写在括号里，第一行已经处理。 */
export function cleanTitle(value) {
  return String(value ?? '')
    .replace(/[（(【[][^）)】\]]*[）)】\]]/g, ' ')
    .replace(/\b(?:feat|ft|featuring)\b.*$/i, ' ')
    .replace(/[!-/:-@[-`{-~\u2014\u2026·、，。！？；：""''…～]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export const ARTIST_SPLIT = /\s*(?:\/|、|,|，|;|；|&|\+|feat\.?|ft\.?)\s*/i
/** 歌手名里的括号补充：「艺名(本名)」「本名(艺名)」「艺名（另一个艺名）」括号里是同一个人的另一个名字。 */
const PAREN_PART = /[（(【[]([^）)】\]]*)[）)】\]]/g

/** 歌手字串拆成多个歌手（归一后）；「未知歌手 / 群星 / 空」得到空数组。
 *  括号里的别名也拆出来单独算一个歌手：整串「艺名本名」连在一起在 MusicBrainz 永远对不上，
 *  而录音实际只署其中一个名字。 */
export function artistsOf(artist) {
  const out = []
  for (const piece of String(artist ?? '').split(ARTIST_SPLIT)) {
    const inner = [...piece.matchAll(PAREN_PART)].map((m) => m[1])
    for (const s of [piece.replace(PAREN_PART, ' '), ...inner]) {
      const n = normText(s)
      if (n && !out.includes(n)) out.push(n)
    }
  }
  return out
}

/** 主歌手原文（第一个分段，不去标点）：用于 MusicBrainz 的 artist: 字段查询。 */
export function primaryArtist(artist) {
  return String(artist ?? '').split(ARTIST_SPLIT)[0].trim()
}

/** artist: 字段查询用的歌手写法候选（原文，不去标点）：主歌手 → 主歌手括号外的名字 → 括号里的别名 → 整串。
 *  「艺名(本名)」→ ['艺名', '本名', '艺名(本名)']；无括号时与原先一致 [主歌手, 整串]。 */
export function artistVariants(artist) {
  const full = String(artist ?? '').trim()
  const primary = primaryArtist(full)
  const out = []
  const push = (v) => { v = String(v || '').trim(); if (v && !out.includes(v)) out.push(v) }
  const inner = [...primary.matchAll(PAREN_PART)].map((m) => m[1].trim())
  push(inner.length ? primary.replace(PAREN_PART, ' ').trim() : primary)
  for (const v of inner) push(v)
  push(full)
  return out
}

export const UNKNOWN_ARTIST = /^\s*(未知歌手|未知|unknown( artist)?|artist|群星|暂无|无|-)?\s*$/i

export function isUnknownArtist(artist) {
  return UNKNOWN_ARTIST.test(String(artist ?? '').trim())
}

/** ISRC：CC-XXX-YY-NNNNN 共 12 位（去分隔符、大写）；不合规返回 null。 */
const ISRC_RE = /^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/
export function normalizeIsrc(value) {
  const s = String(value ?? '').trim().toUpperCase().replace(/[-\s]/g, '')
  return ISRC_RE.test(s) ? s : null
}

/** 版本标记：录音标题里出现这些词说明不是「原版录音」。
 * 返回 { strong: [词…], weak: [词…] }（去重、小写）；目标标题自带的词在打分时会被抵消，所以这里不做判断。 */
const VERSION_STRONG = /\b(live|concert|tour|unplugged|acoustic|instrumental|karaoke|demo|cover|parody|tribute|rehearsal|session|alternate|alternative|a cappella|acapella|sketch|outtake|rough mix|first take|early version)\b|现场|演唱会|伴奏|纯音乐|翻唱|钢琴版|吉他版|小提琴版/gi
const VERSION_WEAK = /\b(remix|re-?mixed|edit|mono|stereo|mix|version|extended|deluxe|sped up|slowed|nightcore|8d|radio edit|single version|mv|m\/v|video)\b|版本|混音版/gi
export function versionMarkers(title) {
  const s = String(title ?? '')
  const uniq = (re) => [...new Set((s.match(re) || []).map((m) => m.toLowerCase()))]
  return { strong: uniq(VERSION_STRONG), weak: uniq(VERSION_WEAK) }
}
