/** 歌词候选匹配：各渠道的搜索结果先按「歌名相似度 + 歌手重合 + 时长差」排序，
 * 再取前几条去拉歌词。搜索渠道的标题繁简不一、带 (Live)/(Cover)/影视副标题，
 * 所以比对前统一做 NFKC → 繁体转简体 → 去括号 / 标点。
 * 纯函数、零依赖，便于单测。 */
import { toSimplified } from './chinese.js'

const BRACKETS = /[（(【\[〔][^）)】\]〕]*[）)】\]〕]/g
const VERSION_RE = /(live|remix|cover|instrumental|karaoke|acoustic|demo|remaster(ed)?|version|edit|mix|现场|翻唱|伴奏|纯音乐|重置|重制|修复版|dj版|片段|试听|国语版|粤语版|英文版|日语版|女声版|男声版|童声版|钢琴版|吉他版|现场版)/i
const CREDIT_RE = /^\s*(作词|作曲|编曲|制作人|出品人|监制|混音|录音|母带|吉他|贝斯|鼓|键盘|和声|弦乐|词|曲|op|sp|发行|策划|统筹|封面|文案|演唱|原唱|制作)\s*[:：]/i

/** 统一大小写 / 全半角 / 繁简；去标点后只留字母数字与汉字。 */
export function normalizeText(text) {
  if (typeof text !== 'string') return ''
  return toSimplified(text.normalize('NFKC').toLowerCase())
}

/** 去掉括号补充（(Live) / （电影…主题曲） / 【…】）后的标题。 */
export function stripBrackets(text) {
  return normalizeText(text).replace(BRACKETS, ' ').replace(/\s+/g, ' ').trim()
}

/** 歌名比对键：去括号补充、去标点空白、繁转简。 */
export function titleKey(text) {
  return stripBrackets(text).replace(/[^\p{L}\p{N}]+/gu, '')
}

/** 完整歌名键（保留括号里的版本信息），用于区分同名的不同版本。 */
export function fullTitleKey(text) {
  return normalizeText(text).replace(/[^\p{L}\p{N}]+/gu, '')
}

/** 歌手名拆成单个名字：多人合唱 / feat. / & 都要能各自命中。 */
export function artistList(value) {
  const raw = Array.isArray(value) ? value : [value]
  const out = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    for (const part of item.split(/[/、,，&;；]|\bfeat\.?|\bft\.?|\bwith\b|\bvs\.?/i)) {
      const key = normalizeText(part).replace(/[^\p{L}\p{N}]+/gu, '')
      if (key) out.push(key)
    }
  }
  return [...new Set(out)]
}

/** 歌手是否重合：完整相等，或一方包含另一方（李宗盛 / 李宗盛,林忆莲）。 */
export function artistOverlap(target, candidates) {
  const a = artistList(target)
  const b = artistList(candidates)
  if (!a.length || !b.length) return false
  for (const x of a) {
    for (const y of b) {
      if (x === y) return true
      if (x.length >= 2 && y.length >= 2 && (x.includes(y) || y.includes(x))) return true
    }
  }
  return false
}

/** 字面相似度：Dice 系数与 LCS 取较大值（都基于去标点后的字符）。 */
export function textSimilarity(a, b) {
  if (!a || !b) return 0
  if (a === b) return 1
  if (a.length >= 2 && b.length >= 2 && (a.includes(b) || b.includes(a))) {
    return Math.min(a.length, b.length) / Math.max(a.length, b.length) * 0.5 + 0.5
  }
  const count = (s) => {
    const m = new Map()
    for (const ch of s) m.set(ch, (m.get(ch) || 0) + 1)
    return m
  }
  const ma = count(a)
  const mb = count(b)
  let common = 0
  for (const [ch, n] of ma) common += Math.min(n, mb.get(ch) || 0)
  const dice = (2 * common) / (a.length + b.length)
  // LCS：标题一般 < 40 字，O(n*m) 足够
  const n = a.length
  const m = b.length
  let prev = new Uint16Array(m + 1)
  let cur = new Uint16Array(m + 1)
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1])
    }
    const t = prev
    prev = cur
    cur = t
    cur.fill(0)
  }
  const lcs = (2 * prev[m]) / (n + m)
  return Math.max(dice, lcs)
}

function hasVersionMarker(text) {
  return VERSION_RE.test(String(text || ''))
}

/**
 * 给一个候选打分；明显不是同一首返回 null。
 * target: { title, artist, duration }（duration 秒）
 * candidate: { title, artists: string[]|string, duration, synced? }
 * @returns {{score:number,titleSim:number,artistMatch:boolean,durationDiff:number|null}|null}
 */
export function scoreCandidate(target, candidate) {
  if (!target || !candidate || typeof candidate.title !== 'string') return null
  const targetTitle = titleKey(target.title)
  const candTitle = titleKey(candidate.title)
  if (!targetTitle || !candTitle) return null

  const exactFull = fullTitleKey(target.title) === fullTitleKey(candidate.title) ? 1 : 0
  let titleSim = exactFull || textSimilarity(targetTitle, candTitle)
  if (!exactFull && hasVersionMarker(candidate.title) !== hasVersionMarker(target.title)) titleSim *= 0.88
  if (titleSim < 0.7) return null

  const artistMatch = artistOverlap(target.artist, candidate.artists)
  const td = Number(target.duration)
  const cd = Number(candidate.duration)
  const durationDiff = Number.isFinite(td) && td > 0 && Number.isFinite(cd) && cd > 0
    ? Math.abs(td - cd)
    : null

  // 歌手对不上时，只信时长；时长也对不上就放弃（避免「同名不同歌」）
  if (!artistMatch) {
    if (durationDiff === null || durationDiff > 4) return null
    if (titleSim < 0.78) return null
  }
  // 同步歌词按时间轴显示，时长差太大必然错位
  if (durationDiff !== null && durationDiff > 15) return null

  let score = titleSim * 100 + (artistMatch ? 30 : 0) - (durationDiff ?? 8) * 1.5
  // 原曲没标 Live/翻唱/国语版，候选却标了：歌词对但版本不对，重罚，别让它挤掉真正的原版
  if (!hasVersionMarker(target.title) && hasVersionMarker(candidate.title)) score -= 35
  if (candidate.synced) score += 4
  return { score, titleSim, artistMatch, durationDiff }
}

/** 排序并留下有希望的候选（默认前 3 条，供逐条拉歌词）。 */
export function rankCandidates(target, candidates, limit = 3) {
  const ranked = []
  for (const cand of Array.isArray(candidates) ? candidates : []) {
    const match = scoreCandidate(target, cand)
    if (match) ranked.push({ ...cand, match })
  }
  ranked.sort((a, b) => b.match.score - a.match.score)
  return ranked.slice(0, Math.max(1, limit))
}

/** LRC / 纯文本里的制作人员、标题行不算歌词；纯音乐占位单独识别。 */
export function isCreditLine(text) {
  const line = String(text || '').trim()
  if (!line) return false
  if (CREDIT_RE.test(line)) return true
  // 「(《小王子》电影中文主题曲)」这类带时间戳的括号说明，不是歌词
  if (/^[（(【\[].*(主题曲|片尾曲|插曲|推广曲|宣传曲|电影|电视剧|作词|作曲|编曲|演唱|制作).*[）)】\]]$/.test(line)) return true
  // 「浪人情歌 - 刘德华 (Andy Lau)」这类平台自动加的标题行
  if (/\s[-–—]\s/.test(line) && line.length < 60) return true
  return false
}

export function isInstrumentalPlaceholder(text) {
  const line = normalizeText(text)
  return /(纯音乐|純音樂|instrumental|没有填词|沒有填詞|请欣赏|請欣賞|暂无歌词|暫無歌詞)/.test(line)
}
