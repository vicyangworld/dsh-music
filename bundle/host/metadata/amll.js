/** AMLL 歌词库渠道：按平台歌曲 id 取 TTML 逐字歌词（https://api.amll.dev，免密钥）。
 * 它是「歌词库不是平台」：id 由管线在网易云 / QQ 搜索命中时记下；失败返回 null 走下一渠道。
 * TTML → 统一 lines 的转换在 parseTtml（逐字时间进 lines[i].words，§3.15）；ttmlToText 只留作兼容出口。 */
import { getJson } from './http.js'
import { shapeLyrics } from './lrc.js'

const API = 'https://api.amll.dev/v1/lyrics/get'
const TIMEOUT_MS = 6500
const round3 = (x) => Math.round(x * 1000) / 1000
const CJK_RE = /[\u3000-\u9fff\uf900-\ufaff\uff00-\uffef\u3040-\u30ff\uac00-\ud7af]/
const codePoint = (n) => { try { return String.fromCodePoint(n) } catch { return '' } }

/** TTML/SMIL 时间 → 秒；空的 / 非法的返回 null（没有 begin 的段落不算数）。 */
function ttmlSeconds(value) {
  const text = String(value ?? '').trim()
  if (text === '') return null
  const ms = /^(\d+(?:\.\d+)?)ms$/i.exec(text)
  if (ms) return Number(ms[1]) / 1000
  const s = /^(\d+(?:\.\d+)?)s$/i.exec(text)
  if (s) return Number(s[1])
  const clock = /^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(text)
  if (clock) return Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3])
  const mmss = /^(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(text)
  if (mmss) return Number(mmss[1]) * 60 + Number(mmss[2])
  const num = Number(text)
  return Number.isFinite(num) ? num : null
}

/** XML 实体 → 字符：命名的五个 + 十进制 / 十六进制数字实体（&amp; 放最后，免得把转义过的再解一层）。 */
function decodeEntities(text) {
  return text
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => codePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => codePoint(Number(d)))
    .replace(/&amp;/g, '&')
}

/** 一段 <p> 的正文 → 按先后排的片段。带 begin/end 的 <span> 里的直属文字是一个词；
 * span 外面的字没有自己的时间，记下它外层最近的带时间的 span（有就借它的时间）。
 * 纯空白单独记（gap），等着跟下一个词走。 */
function readParagraph(body) {
  const items = []
  const stack = []
  let buf = ''
  const take = () => {
    if (buf === '') return
    const raw = buf
    buf = ''
    const flat = raw.replace(/\s+/g, ' ').replace(/ $/, '')
    if (flat === '') { items.push({ gap: raw }); return }
    const box = [...stack].reverse().find((frame) => frame.t !== null) || null
    items.push({ raw, text: flat, box })
  }
  const tags = /<(\/?)([a-zA-Z][\w:.-]*)([^>]*?)(\/?)>|([^<]+)/g
  let m
  while ((m = tags.exec(body)) !== null) {
    if (m[5] !== undefined) { buf += decodeEntities(m[5]); continue }
    if (m[2].toLowerCase() !== 'span') { buf += ' '; continue }
    take()
    if (m[1] === '/') { stack.pop(); continue }
    const t = ttmlSeconds(/\bbegin\s*=\s*"([^"]*)"/i.exec(m[3])?.[1])
    const end = t === null ? null : ttmlSeconds(/\bend\s*=\s*"([^"]*)"/i.exec(m[3])?.[1])
    if (m[4] !== '/') stack.push({ t, d: t === null || end === null ? 0 : Math.max(0, end - t) })
  }
  take()
  return items
}

/** 片段 → 一句：先定空白归属（行首丢掉；排版换行夹在两个字之间不留；其余压成一个空格跟在后一个词前面），
 * 再给没时间的字补时间——外层有带时间的 span 用它的；否则前面有词就跟在前一个词唱完的时刻（整段一次亮），
 * 排在最前面就跟下一个词同时亮。整句一个带时间的词都没有 → 不出 words。 */
function assembleParagraph(items) {
  const words = []
  let ws = ''
  let timed = 0
  for (const item of items) {
    if (item.gap !== undefined) { ws += item.gap; continue }
    const lead = item.text.startsWith(' ')
    const text = lead ? item.text.slice(1) : item.text
    const prev = words[words.length - 1]
    const lineBreak = /\n/.test(ws) || (lead && /\n/.test(item.raw))
    const gap = lead || ws !== ''
    ws = ''
    const betweenCjk = !!prev && CJK_RE.test(prev.text.slice(-1)) && CJK_RE.test(text[0])
    const spaced = gap && !!prev && !(lineBreak && betweenCjk)
    words.push({ text: spaced ? ' ' + text : text, t: item.box ? item.box.t : null, d: item.box ? item.box.d : null })
    if (item.box) timed++
  }
  const text = words.map((w) => w.text).join('').trim()
  if (timed === 0) return { text, words: null }
  for (let i = 0; i < words.length; i++) {
    const before = words.slice(0, i).reverse().find((x) => x.t !== null)
    if (words[i].t === null && before) { words[i].t = round3(before.t + before.d); words[i].d = 0 }
  }
  for (let i = words.length - 1; i >= 0; i--) {
    const after = words.slice(i + 1).find((x) => x.t !== null)
    if (words[i].t === null) { words[i].t = after ? after.t : 0; words[i].d = 0 }
  }
  return { text, words: words.map((w) => ({ t: round3(w.t), d: round3(w.d), text: w.text })) }
}

/** TTML → 按开始时间排好的句子 [{ start, text, words? }]；words = [{ t, d, text }]（秒，起 + 时长）。 */
export function ttmlLines(ttml) {
  const lines = []
  const paragraphs = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi
  let m
  while ((m = paragraphs.exec(String(ttml || ''))) !== null) {
    const start = ttmlSeconds(/\bbegin\s*=\s*"([^"]*)"/i.exec(m[1])?.[1])
    if (start === null) continue
    const line = assembleParagraph(readParagraph(m[2]))
    if (line.text) lines.push({ start, text: line.text, ...(line.words ? { words: line.words } : {}) })
  }
  lines.sort((a, b) => a.start - b.start)
  return lines
}

/** TTML → 纯 LRC 文本（兼容出口：逐字 <span> 折叠成整句文本）。 */
export function ttmlToText(ttml) {
  return ttmlLines(ttml).map((l) => {
    const mm = Math.floor(l.start / 60)
    const ss = (l.start % 60).toFixed(2).padStart(5, '0')
    return `[${mm}:${ss}]${l.text}`
  }).join('\n')
}

/** TTML → 统一歌词载荷：句子照旧 { time, text }，带逐字时间的句子多一个 words。 */
export function parseTtml(ttml) {
  const lines = ttmlLines(ttml).map((l) => ({ time: round3(l.start), text: l.text, ...(l.words ? { words: l.words } : {}) }))
  return lines.length ? shapeLyrics(lines, { hasTime: true, plain: null }) : null
}

/** @param {'netease'|'qq'} platform @param {string|number} id 平台歌曲 id */
export async function fetchAmllLyric(platform, id) {
  if (id == null || !String(id).trim()) return null
  const key = platform === 'qq' ? 'qqMusicId' : 'ncmMusicId'
  const url = `${API}?${key}=${encodeURIComponent(String(id).trim())}`
  const json = await getJson(url, { timeoutMs: TIMEOUT_MS })
  const ttml = json?.data?.lyrics
  if (typeof ttml !== 'string' || !ttml.trim()) return null
  return { ttml, text: ttmlToText(ttml), parsed: parseTtml(ttml) }
}
