/** AMLL 歌词库渠道：按平台歌曲 id 取 TTML 逐字歌词（https://api.amll.dev，免密钥）。
 * 它是「歌词库不是平台」：id 由管线在网易云 / QQ 搜索命中时记下；失败返回 null 走下一渠道。
 * TTML → 统一 lines 的转换在 ttmlToText / parseLyricsText（lrc.js），逐字时间戳暂不入 lines。 */
import { getJson } from './http.js'

const API = 'https://api.amll.dev/v1/lyrics/get'
const TIMEOUT_MS = 6500

/** TTML/SMIL 时间 → 秒；非法返回 null。 */
function ttmlSeconds(value) {
  const text = String(value ?? '').trim()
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

/** TTML → 纯 LRC 文本（逐字 <span> 折叠成整句文本）。 */
export function ttmlToText(ttml) {
  const lines = []
  const paragraphs = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi
  let m
  while ((m = paragraphs.exec(String(ttml || ''))) !== null) {
    const start = ttmlSeconds(/\bbegin\s*=\s*"([^"]*)"/i.exec(m[1])?.[1])
    if (start === null) continue
    const text = m[2].replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').trim()
    if (text) lines.push({ start, text })
  }
  lines.sort((a, b) => a.start - b.start)
  return lines.map((l) => {
    const mm = Math.floor(l.start / 60)
    const ss = (l.start % 60).toFixed(2).padStart(5, '0')
    return `[${mm}:${ss}]${l.text}`
  }).join('\n')
}

/** @param {'netease'|'qq'} platform @param {string|number} id 平台歌曲 id */
export async function fetchAmllLyric(platform, id) {
  if (id == null || !String(id).trim()) return null
  const key = platform === 'qq' ? 'qqMusicId' : 'ncmMusicId'
  const url = `${API}?${key}=${encodeURIComponent(String(id).trim())}`
  const json = await getJson(url, { timeoutMs: TIMEOUT_MS })
  const ttml = json?.data?.lyrics
  if (typeof ttml !== 'string' || !ttml.trim()) return null
  return { ttml, text: ttmlToText(ttml) }
}
