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

/** 去掉括号补充、feat./ft. 尾巴，用于第二次匹配与兜底查询。 */
export function cleanTitle(value) {
  return String(value ?? '')
    .replace(/[（(【[][^）)】\]]*[）)】\]]/g, ' ')
    .replace(/\b(?:feat|ft|featuring|with)\b.*$/i, ' ')
    .replace(/[!-/:-@[-`{-~\u2014\u2026·、，。！？；：""''…～]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export const ARTIST_SPLIT = /\s*(?:\/|、|,|，|;|；|&|\+|feat\.?|ft\.?)\s*/i

/** 歌手字串拆成多个歌手（归一后）；「未知歌手 / 群星 / 空」得到空数组。 */
export function artistsOf(artist) {
  return String(artist ?? '').split(ARTIST_SPLIT).map((a) => normText(a)).filter(Boolean)
}

/** 主歌手原文（第一个分段，不去标点）：用于 MusicBrainz 的 artist: 字段查询。 */
export function primaryArtist(artist) {
  return String(artist ?? '').split(ARTIST_SPLIT)[0].trim()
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
