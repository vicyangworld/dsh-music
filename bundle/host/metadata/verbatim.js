/** 逐字歌词解析（YRC / QRC / KRC）与双语翻译对齐（零外部依赖，仅用 Node 内置 node:zlib 解压 .krc）。
 * 三种格式统一产出与 AMLL TTML 相同的数据形状：
 *   { synced: true, lines: [{ time, text, words?: [{ t, d, text }], trans?: string }], plain: null, instrumental: boolean, hasTrans?: boolean } */
import { inflateSync } from 'node:zlib'
import { isCreditLine } from './match.js'
import { parseLrc, parseLyricsText, shapeLyrics } from './lrc.js'

const KRC_KEY = Uint8Array.from([0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69])
const round3 = (n) => Math.round(n * 1000) / 1000

function decodeXmlEntities(text) {
  return String(text || '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&nbsp;/g, ' ')
}

/** 保持 words.map(w => w.text).join('') === line.text；仅去掉行首与行尾空白。 */
function finalizeWordLine(timeSec, rawWords, extra = {}) {
  const words = []
  for (const w of rawWords) {
    if (!w || !w.text) continue
    words.push({ t: round3(w.t), d: round3(Math.max(0, w.d || 0)), text: w.text })
  }
  while (words.length) {
    words[0].text = words[0].text.replace(/^\s+/, '')
    if (words[0].text) break
    words.shift()
  }
  while (words.length) {
    const last = words[words.length - 1]
    last.text = last.text.replace(/\s+$/, '')
    if (last.text) break
    words.pop()
  }
  const text = words.map((w) => w.text).join('')
  if (!text) return null
  return { time: round3(timeSec), text, words, ...extra }
}

/** 解码二进制 `krc1` 容器（4 字节魔数 + 16 字节循环异或 + zlib deflate），普通文本原样返回。 */
export function decodeKrcBytes(input) {
  if (typeof input === 'string') return input
  if (!input || !input.length) return ''
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input)
  if (buf.length > 4 && buf[0] === 0x6b && buf[1] === 0x72 && buf[2] === 0x63 && buf[3] === 0x31) {
    const raw = Buffer.allocUnsafe(buf.length - 4)
    for (let i = 0; i < raw.length; i += 1) raw[i] = buf[i + 4] ^ KRC_KEY[i & 15]
    const text = inflateSync(raw).toString('utf8')
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  }
  const utf8 = buf.toString('utf8')
  return utf8.charCodeAt(0) === 0xfeff ? utf8.slice(1) : utf8
}

/** 网易云 YRC：`[lineStartMs,lineDurMs](wordStartMs,wordDurMs,flag)word...` + JSON 制作人行。 */
export function parseYrc(text, _meta = {}) {
  if (typeof text !== 'string' || !text.trim()) return null
  const rawLines = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (line.startsWith('{')) {
      try {
        const obj = JSON.parse(line)
        const msg = Array.isArray(obj.c) ? obj.c.map((x) => x && x.tx).filter(Boolean).join('').trim() : ''
        if (msg && Number.isFinite(obj.t)) rawLines.push({ time: round3(obj.t / 1000), text: msg })
      } catch { /* ignore malformed metadata JSON */ }
      continue
    }
    const hm = /^\[(\d+),(\d+)\](.*)$/.exec(line)
    if (!hm) continue
    const lineStart = Number(hm[1]) / 1000
    const rest = hm[3]
    const re = /\((\d+),(\d+),\d+\)/g
    const matches = []
    let m
    while ((m = re.exec(rest)) !== null) matches.push(m)
    if (!matches.length) {
      const plain = rest.trim()
      if (plain) rawLines.push({ time: round3(lineStart), text: plain })
      continue
    }
    const words = []
    for (let i = 0; i < matches.length; i += 1) {
      const cur = matches[i]
      const endIdx = i + 1 < matches.length ? matches[i + 1].index : rest.length
      const token = rest.slice(cur.index + cur[0].length, endIdx)
      words.push({ t: Number(cur[1]) / 1000, d: Number(cur[2]) / 1000, text: token })
    }
    const built = finalizeWordLine(lineStart, words)
    if (built) rawLines.push(built)
  }
  if (!rawLines.length) return null
  rawLines.sort((a, b) => a.time - b.time)
  return shapeLyrics(rawLines, { hasTime: true, plain: null })
}

/** QQ 音乐 QRC（支持 XML 包裹或纯逐字文本）：`[lineStartMs,lineDurMs]word(startMs,durMs)...`。 */
export function parseQrc(text, _meta = {}) {
  if (typeof text !== 'string' || !text.trim()) return null
  let body = text
  const xml = /LyricContent="([\s\S]*?)"/i.exec(text)
  if (xml) body = decodeXmlEntities(xml[1])
  const rawLines = []
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const hm = /^\[(\d+),(\d+)\](.*)$/.exec(line)
    if (!hm) continue
    const lineStart = Number(hm[1]) / 1000
    const rest = hm[3]
    const re = /\((\d+),(\d+)\)/g
    const words = []
    let prev = 0
    let m
    while ((m = re.exec(rest)) !== null) {
      const token = rest.slice(prev, m.index)
      prev = m.index + m[0].length
      if (token) words.push({ t: Number(m[1]) / 1000, d: Number(m[2]) / 1000, text: token })
    }
    const tail = prev < rest.length ? rest.slice(prev) : ''
    if (tail && words.length) words[words.length - 1].text += tail
    if (!words.length) {
      const plain = rest.trim()
      if (plain) rawLines.push({ time: round3(lineStart), text: plain })
      continue
    }
    const built = finalizeWordLine(lineStart, words)
    if (built) rawLines.push(built)
  }
  if (!rawLines.length) return null
  rawLines.sort((a, b) => a.time - b.time)
  return shapeLyrics(rawLines, { hasTime: true, plain: null })
}

/** 酷狗 KRC（支持二进制 `krc1` 与明文）：`[lineStartMs,lineDurMs]<relMs,durMs,0>word...`；附带 `[language:]` 中文翻译提取。 */
export function parseKrc(input, _meta = {}) {
  const text = decodeKrcBytes(input)
  if (typeof text !== 'string' || !text.trim()) return null
  let transLines = null
  const langMatch = /^\s*\[language:([^\]]+)\]/m.exec(text)
  if (langMatch) {
    try {
      const info = JSON.parse(Buffer.from(langMatch[1].trim(), 'base64').toString('utf8'))
      const ch = Array.isArray(info && info.content) ? info.content.find((c) => c && c.type === 1 && Array.isArray(c.lyricContent)) : null
      if (ch) transLines = ch.lyricContent.map((row) => (Array.isArray(row) ? row.join('').trim() : String(row || '').trim()))
    } catch { /* ignore invalid language header */ }
  }
  const rawLines = []
  let lineIdx = 0
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const hm = /^\[(\d+),(\d+)\](.*)$/.exec(line)
    if (!hm) continue
    const startMs = Number(hm[1])
    const lineStart = startMs / 1000
    const rest = hm[3]
    const tr = transLines && transLines[lineIdx] ? transLines[lineIdx] : ''
    lineIdx += 1
    const re = /<(\d+),(\d+)(?:,\d+)?>/g
    const matches = []
    let m
    while ((m = re.exec(rest)) !== null) matches.push(m)
    if (!matches.length) {
      const plain = rest.trim()
      if (plain) rawLines.push({ time: round3(lineStart), text: plain, ...(tr && tr !== '//' ? { trans: tr } : {}) })
      continue
    }
    const words = []
    for (let i = 0; i < matches.length; i += 1) {
      const cur = matches[i]
      const endIdx = i + 1 < matches.length ? matches[i + 1].index : rest.length
      const token = rest.slice(cur.index + cur[0].length, endIdx)
      words.push({ t: (startMs + Number(cur[1])) / 1000, d: Number(cur[2]) / 1000, text: token })
    }
    const built = finalizeWordLine(lineStart, words, tr && tr !== '//' ? { trans: tr } : {})
    if (built) rawLines.push(built)
  }
  if (!rawLines.length) return null
  rawLines.sort((a, b) => a.time - b.time)
  const shaped = shapeLyrics(rawLines, { hasTime: true, plain: null })
  if (shaped && shaped.lines.some((l) => !!l.trans)) shaped.hasTrans = true
  return shaped
}

/** 将独立的双语 LRC（网易云 `tlyric` / QQ `trans`）按最近时间对齐贴到 `data.lines[i].trans`。 */
export function mergeTranslations(data, transText) {
  if (!data || !Array.isArray(data.lines) || typeof transText !== 'string' || !transText.trim()) return data
  const transLines = parseLrc(transText)
    .filter((l) => l.text && l.text !== '//' && !isCreditLine(l.text))
  if (!transLines.length) return data
  let cursor = 0
  let any = data.hasTrans === true
  for (const line of data.lines) {
    if (line.time == null || !line.text) continue
    while (cursor + 1 < transLines.length && transLines[cursor + 1].time <= line.time - 0.45) cursor += 1
    let best = null
    let bestDiff = 0.46
    for (let i = cursor; i < transLines.length; i += 1) {
      const cand = transLines[i]
      const diff = Math.abs(cand.time - line.time)
      if (diff < bestDiff) { bestDiff = diff; best = cand }
      if (cand.time > line.time + 0.46) break
    }
    if (best && best.text && best.text.toLowerCase() !== line.text.toLowerCase()) {
      line.trans = best.text
      any = true
    }
  }
  if (any) data.hasTrans = true
  return data
}

/** 按扩展名或内容特征自动选择 `.yrc` / `.qrc` / `.krc` / `.lrc` 解析器。 */
export function parseSidecarContent(input, ext = '.lrc', meta = {}) {
  const e = String(ext || '.lrc').toLowerCase()
  if (e === '.krc' || (Buffer.isBuffer(input) && input.length > 4 && input[0] === 0x6b && input[1] === 0x72 && input[2] === 0x63 && input[3] === 0x31)) {
    return parseKrc(input, meta)
  }
  const text = Buffer.isBuffer(input) ? input.toString('utf8') : String(input || '')
  if (e === '.yrc') return parseYrc(text, meta)
  if (e === '.qrc') return parseQrc(text, meta)
  if (/^\s*\[\d+,\d+\]\(\d+,\d+,\d+\)/m.test(text)) return parseYrc(text, meta)
  if (/^\s*\[\d+,\d+\]<\d+,\d+/m.test(text)) return parseKrc(text, meta)
  if (/LyricContent="/i.test(text) || /^\s*\[\d+,\d+\][^\n]*\(\d+,\d+\)/m.test(text)) return parseQrc(text, meta)
  return parseLyricsText(text, meta)
}
