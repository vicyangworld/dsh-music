/** QQ 音乐歌词渠道：搜索 → songmid → LRC。免密钥公开接口；失败返回 null。 */
import { getJson, createThrottle } from './http.js'
import { rankCandidates } from './match.js'
import { parseLyricsText } from './lrc.js'
import { parseQrc, mergeTranslations } from './verbatim.js'

const HEADERS = { Referer: 'https://y.qq.com/' }
const schedule = createThrottle(140)

function decodeEntities(text) {
  return String(text || '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&nbsp;/g, ' ')
}

function songCandidate(song) {
  if (!song || typeof song.songname !== 'string') return null
  return {
    source: 'qq',
    id: song.songmid,
    title: song.songname,
    artists: (song.singer || []).map((a) => a && a.name).filter(Boolean),
    duration: Number(song.interval) > 0 ? Number(song.interval) : null,
    instrumental: Number(song.pure) === 1,
  }
}

async function searchOne(query, limit) {
  if (!query || !query.trim()) return []
  const url = `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?p=1&n=${limit}&w=${encodeURIComponent(query.trim())}&format=json`
  const json = await schedule(() => getJson(url, { headers: HEADERS, timeoutMs: 6500, retries: 0 }))
  return (((json && json.data && json.data.song && json.data.song.list) || [])).map(songCandidate).filter(Boolean)
}

/** 返回候选（已排序，默认最多 3 条；修正弹窗要列更多就传 rank）。 */
export async function searchQq(target, { limit = 10, rank = 3 } = {}) {
  const queries = []
  if (target.artist && target.title) queries.push(`${target.artist} ${target.title}`)
  if (target.title) queries.push(target.title)
  const seen = new Set()
  const all = []
  /* 两轮查询并行，最慢的接口只等一次超时；返回后合并去重再排序 */
  const lists = await Promise.all(queries.map((q) => searchOne(q, limit)))
  for (const rows of lists) {
    for (const row of rows) {
      const key = [row.id, row.title, (row.artists || []).join('/'), row.duration].join('|')
      const loose = [row.title, (row.artists || []).join('/'), row.duration].join('|')
      if (seen.has(key) || seen.has(loose)) continue
      seen.add(key)
      seen.add(loose)
      all.push(row)
    }
  }
  return rankCandidates(target, all, rank)
}

/** 取一首的歌词；识别明文 QRC 逐字，并对齐合并 trans 双语翻译。 */
export async function fetchQqLyric(songmid, target = {}) {
  const url = `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(songmid)}&format=json&nobase64=1`
  const json = await schedule(() => getJson(url, { headers: HEADERS, timeoutMs: 6500, retries: 0 }))
  if (!json || (json.retcode != null && json.retcode !== 0)) return null
  const text = decodeEntities(json.lyric)
  if (!text.trim()) return null
  const isQrc = /LyricContent="/i.test(text) || (/^\s*\[\d+,\d+\][^\n]*\(\d+,\d+\)/m.test(text))
  const qrcData = isQrc ? parseQrc(text, target) : null
  const data = (qrcData && qrcData.lines.length ? qrcData : null) || parseLyricsText(text, target)
  if (!data) return null
  if (data.instrumental) return { instrumental: true, data: null }
  if (typeof json.trans === 'string' && json.trans.trim()) mergeTranslations(data, decodeEntities(json.trans))
  return { instrumental: false, data }
}
