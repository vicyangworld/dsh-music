/** §3.12 拼音首字母匹配：搜索词是「纯英文字母且至少 2 位」时，除了归一后的子串，再多匹配一路汉字首字母
 * （打 `zjl` 找到周杰伦、「重庆」打 `cq` 也行）。
 * 表是构建期用 pinyin-pro 生成的（pinyin-table.js），运行时零依赖；全拼不做（表要大七倍，还得发到浏览器）。
 * 下面 pinyin-core 标记之间是核心：scripts/build-pinyin-table.mjs 把它原样抄进客户端（去 export、加缩进），
 * 所以这一段只能用 normalizeZh 和两张表，别引用本文件之外的任何东西。 */
import { normalizeZh } from './t2s.js'
import { PINYIN_ALT, PINYIN_INITIALS } from './pinyin-table.js'

/* pinyin-core:start */
const PINYIN_BASE = 0x4E00
const PINYIN_END = 0x9FA5
const PINYIN_CACHE_MAX = 60000 /* 文本 → 首字母序列：一个上万首的曲库（歌名 / 歌手 / 专辑各一条）装得下，免得每敲一个字母全库重算 */

const pinyinCache = new Map()

/** 搜索词能不能走首字母这一路：纯英文字母、至少 2 位（1 位太泛，只当普通子串） */
function isLatinQuery(q) {
  return /^[a-z]{2,}$/.test(q)
}

/** 文本 → 两路首字母序列 { chars, words }，汉字都是一位：常用读音的首字母在前、多音字的其它读音跟在后面（重 → 'zc'）。
 * chars：ASCII 字母 / 数字也各占一位（jay → Jay Chou）；
 * words：连着的拉丁字母 / 数字算一个词、只留首字母（mj → Michael Jackson）。
 * 空格和标点跳过；基本区之外、表里查不到读音的字不算位。 */
function initialsSeq(text) {
  const key = String(text || '')
  const cached = pinyinCache.get(key)
  if (cached) return cached
  const chars = []
  let words = null /* 只有出现「多于一位的拉丁词」才另起一路；否则 words 就是 chars */
  let inWord = false /* 上一位是不是拉丁字母 / 数字 */
  for (const ch of key.toLowerCase()) {
    const code = ch.codePointAt(0)
    if (code >= PINYIN_BASE && code <= PINYIN_END) {
      const common = PINYIN_INITIALS[code - PINYIN_BASE]
      if (common !== '*') {
        const one = common + (PINYIN_ALT[code] || '')
        chars.push(one)
        if (words) words.push(one)
      }
      inWord = false
    } else if ((code >= 97 && code <= 122) || (code >= 48 && code <= 57)) {
      chars.push(ch)
      if (inWord) {
        if (!words) words = chars.slice(0, -1) /* 词里第二位起不算首字母：把之前的抄一份、去掉刚推进去的这一位 */
      } else if (words) {
        words.push(ch)
      }
      inWord = true
    } else if (!(code === 39 || code === 0x2019) || !inWord) {
      /* 其余（空格、标点）切断词；词中间的撇号（Don't）不算 */
      inWord = false
    }
  }
  const seq = { chars, words: words || chars }
  if (pinyinCache.size >= PINYIN_CACHE_MAX) pinyinCache.clear()
  pinyinCache.set(key, seq)
  return seq
}

/** latin 是不是 seq 里连续几位的首字母；多音字任一读音对上就算 */
function seqHas(seq, latin) {
  const n = latin.length
  for (let s = 0; s + n <= seq.length; s++) {
    let ok = true
    for (let j = 0; j < n && ok; j++) ok = seq[s + j].includes(latin[j])
    if (ok) return true
  }
  return false
}

/** 搜索词 latin（已转小写的纯字母串）是不是 text 里连续几位的首字母 */
function matchInitials(text, latin) {
  const { chars, words } = initialsSeq(text)
  return words === chars ? seqHas(chars, latin) : seqHas(chars, latin) || seqHas(words, latin)
}

/** 搜索口径（主机 localSearch 与客户端四处曲库过滤共用）：归一后的子串命中，或纯字母 ≥ 2 位时首字母命中 */
function queryMatcher(query) {
  const raw = String(query ?? '').trim()
  const nq = normalizeZh(raw)
  const lower = raw.toLowerCase()
  const latin = isLatinQuery(lower) ? lower : null
  return {
    nq,
    latin,
    hit: (...texts) => texts.some((x) => (nq && normalizeZh(x).includes(nq)) || (latin && matchInitials(x, latin))),
  }
}
/* pinyin-core:end */

export { PINYIN_CACHE_MAX, initialsSeq, isLatinQuery, matchInitials, queryMatcher }

/** 测试用：缓存里现在有多少条 */
export function pinyinCacheSize() {
  return pinyinCache.size
}
