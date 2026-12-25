/** 网易云音乐歌词渠道：搜索（歌手+歌名 / 仅歌名）→ 取 LRC → 统一解析。
 * 免密钥，公开接口；限流时返回 null，由管线继续走下一个渠道。 */
import { getJson, createThrottle } from './http.js'
import { rankCandidates } from './match.js'
import { parseLyricsText } from './lrc.js'
import { parseYrc, mergeTranslations } from './verbatim.js'

const API = 'https://music.163.com/api'
const HEADERS = { Referer: 'https://music.163.com/' }
const schedule = createThrottle(140)

function songCandidate(song) {
  if (!song || typeof song.name !== 'string') return null
  return {
    source: 'netease',
    id: song.id,
    title: song.name,
    artists: (song.artists || song.ar || []).map((a) => a && a.name).filter(Boolean),
    duration: song.duration ? Math.round(song.duration / 1000) : (song.dt ? Math.round(song.dt / 1000) : null),
    instrumental: false,
  }
}

async function searchOne(query, limit) {
  if (!query || !query.trim()) return []
  const url = `${API}/search/get/web?csrf_token=&s=${encodeURIComponent(query.trim())}&type=1&offset=0&total=true&limit=${limit}`
  const json = await schedule(() => getJson(url, { headers: HEADERS, timeoutMs: 6500, retries: 0 }))
  return ((json && json.result && json.result.songs) || []).map(songCandidate).filter(Boolean)
}

/** 返回候选（已按时长/歌名排序，默认最多 3 条；修正弹窗要列更多就传 rank）。 */
export async function searchNetease(target, { limit = 10, rank = 3 } = {}) {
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

/** 取一首的歌词；pureMusic / nolyric 明确返回纯音乐；优先 YRC 逐字，附带 tlyric 双语翻译。 */
export async function fetchNeteaseLyric(id, target = {}) {
  const url = `${API}/song/lyric?id=${encodeURIComponent(id)}&lv=1&kv=1&tv=-1&yv=1`
  const json = await schedule(() => getJson(url, { headers: HEADERS, timeoutMs: 6500, retries: 0 }))
  if (!json) return null
  if (json.pureMusic || json.nolyric) return { instrumental: true, data: null }
  const yrcData = json?.yrc?.lyric ? parseYrc(json.yrc.lyric, target) : null
  const data = (yrcData && yrcData.lines.length ? yrcData : null) || parseLyricsText(json?.lrc?.lyric, target)
  if (!data || data.instrumental) return data?.instrumental ? { instrumental: true, data: null } : null
  if (json?.tlyric?.lyric) mergeTranslations(data, json.tlyric.lyric)
  return { instrumental: false, data }
}
