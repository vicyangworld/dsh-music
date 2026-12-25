/** LRC 歌词解析：syncedLyrics / 平台 LRC → 逐句 {time, text}；纯文本兜底。
 * 平台返回的 LRC 前后常夹着「作词 : …」「歌名 - 歌手」和纯音乐占位，统一在这里清掉，
 * 免得底部播放栏把制作人员当成第一句歌词。零依赖。 */
import { isCreditLine, isInstrumentalPlaceholder } from './match.js'

const CJK_TRANS_RE = /[\u4e00-\u9fff]/
const NON_ZH_LATIN_OR_KANA_RE = /[A-Za-z\u3040-\u30ff\uac00-\ud7af]/

/** 折叠同文件紧邻同时间戳的双语行（非中文原句 + 中文译文，不误伤中文复唱/英语分段）。 */
function foldSameTimeBilingual(lines) {
  const out = []
  for (let i = 0; i < lines.length; i += 1) {
    const cur = lines[i]
    const next = lines[i + 1]
    if (
      next && cur.time != null && next.time === cur.time
      && cur.text && next.text && !cur.trans
      && NON_ZH_LATIN_OR_KANA_RE.test(cur.text) && !CJK_TRANS_RE.test(cur.text)
      && CJK_TRANS_RE.test(next.text) && !isCreditLine(cur.text) && !isCreditLine(next.text)
    ) {
      out.push({ ...cur, trans: next.text })
      i += 1
      continue
    }
    out.push(cur)
  }
  return out
}

/** 解析单行 LRC 时间标签 [mm:ss.xx] / [mm:ss.xxx] / [mm:ss]，返回秒数；非法返回 null。 */
function parseTag(tag) {
  const m = /^(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?$/.exec(tag.trim())
  if (!m) return null
  const min = Number(m[1])
  const sec = Number(m[2])
  if (sec >= 60) return null
  let frac = 0
  if (m[3] !== undefined) {
    // .xx → 百分秒；.xxx → 毫秒
    frac = m[3].length === 3 ? Number(m[3]) / 1000 : Number(m[3]) / 100
  }
  return min * 60 + sec + frac
}

/**
 * 解析 syncedLyrics 字符串为按时间升序的 lines。
 * 一行可带多个时间标签（复用同文本）；空文本行保留（间奏）；无时间标签的行忽略。
 * @returns {{time:number, text:string}[]}
 */
export function parseLrc(synced) {
  if (typeof synced !== 'string' || synced.trim() === '') return []
  const lines = []
  for (const raw of synced.split(/\r?\n/)) {
    const tags = []
    let rest = raw
    // 连续提取行首时间标签
    for (;;) {
      const m = /^\s*\[([^\]]*)\]/.exec(rest)
      if (!m) break
      // 跳过非时间元标签（如 [ar:...] [ti:...] [offset:...]）
      const t = parseTag(m[1])
      if (t !== null) tags.push(t)
      rest = rest.slice(m[0].length)
    }
    if (tags.length === 0) continue
    const text = rest.trim()
    for (const time of tags) lines.push({ time: Math.round(time * 1000) / 1000, text })
  }
  lines.sort((a, b) => a.time - b.time)
  return lines
}

/** 纯文本歌词 → lines（time=null），保留空行作为分段。 */
export function plainToLines(plain) {
  if (typeof plain !== 'string' || plain.trim() === '') return []
  return plain.split(/\r?\n/).map((text) => ({ time: null, text: text.trim() }))
}

/** 去掉制作人员 / 平台标题行 / 纯音乐占位，压缩连续空行。返回是否看起来像纯音乐。
 * 行上多出来的字段（如 §3.15 的 words）原样带着。 */
export function cleanLines(lines) {
  const out = []
  let instrumental = false
  let seen = 0
  for (const line of lines) {
    const text = String(line.text || '').trim()
    if (!text) {
      if (out.length > 0 && out[out.length - 1].text !== '') out.push({ ...line, text: '' })
      continue
    }
    seen++
    if (isInstrumentalPlaceholder(text)) { instrumental = true; continue }
    // 只在前几行清理制作人员；正文里出现「曲：」这类字样不该删
    if ((seen <= 8 || (line.time != null && line.time < 15)) && isCreditLine(text)) continue
    out.push({ ...line, text })
  }
  // 去掉首尾空行
  while (out.length && !out[0].text) out.shift()
  while (out.length && !out[out.length - 1].text) out.pop()
  return { lines: out, instrumental }
}

/** 清理 + 定型：清完一句不剩 → 看着像纯音乐才算纯音乐，否则这个渠道算没货（null）。 */
export function shapeLyrics(parsed, { hasTime, plain }) {
  if (!parsed) return null
  const { lines, instrumental } = cleanLines(parsed)
  const words = lines.filter((line) => line.text).length
  if (words === 0) return instrumental ? { synced: false, lines: [], plain: null, instrumental: true } : null
  return {
    synced: hasTime && lines.some((line) => line.time != null),
    lines,
    plain: hasTime ? null : plain,
    instrumental,
  }
}

/**
 * 把任意渠道拿到的歌词文本解析成统一结构。
 * @param {string} text LRC 或纯文本
 * @param {{ title?:string, artist?:string }} [meta] 用来额外剔除「歌名 - 歌手」标题行
 * @returns {{synced:boolean, lines:{time:number|null,text:string}[], plain:string|null, instrumental:boolean}|null}
 */
export function parseLyricsText(text, meta = {}) {
  if (typeof text !== 'string' || text.trim() === '') return null
  const hasTime = /\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/.test(text)
  const raw = hasTime ? foldSameTimeBilingual(parseLrc(text)) : plainToLines(text)
  const data = shapeLyrics(raw, { hasTime, plain: text.trim() })
  if (data && data.lines.some((l) => !!l.trans)) data.hasTrans = true
  return data
}

/** 从 LRCLIB 记录构造统一歌词载荷。instrumental 视为无词。 */
export function fromLrclibRecord(rec) {
  if (!rec || rec.instrumental) return null
  const synced = typeof rec.syncedLyrics === 'string' && rec.syncedLyrics.trim() !== ''
  const parsed = parseLyricsText(synced ? rec.syncedLyrics : rec.plainLyrics)
  if (!parsed || parsed.instrumental || parsed.lines.length === 0) return null
  return {
    synced: parsed.synced,
    lines: parsed.lines,
    plain: synced ? parsed.plain : (typeof rec.plainLyrics === 'string' && rec.plainLyrics.trim() !== '' ? rec.plainLyrics : null),
  }
}
