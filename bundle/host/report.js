/** 听歌报告「耳朵年鉴」P0（docs/耳朵年鉴-听歌报告设计方案.md §4 / §9.1）：把 chartStats 的数字编成一条故事线。
 * 口径只有一条——与图表页共用 history.chartStats(range) 那份数字：窗口按上报时刻（timestamp）切、听完 = 完整度 ≥ 0.95、
 * 时长 = 完整度 × 曲长、口味事件与 smoke-test 不算。这里不另起算法，只补图表没有的几个切面：
 *  - listenTimeRank：按听完的秒数排（「播放最多 ≠ 最爱」）；
 *  - bookends / opener / daySlice / rhythm：书挡、开机仪式、中位数日、节律；
 *  - libraryReach：窗口内响过的曲库曲 / 曲库总数（已不在曲库的算 online，不进分子）；
 *  - 先猜后揭的候选：真第一名 + 最多三个干扰项，按名字散列确定性地打乱（真第一名不总在头一个）。
 * buildReport 是纯函数（plays / stats / library 都能给假件），I/O 在 history.report()；不落盘、不新增存储点。
 * 窗口内播放不足 REPORT_MIN_PLAYS 次不出「薄报告」，回 thin: true 让客户端改出一页说明（设计稿 §7.3）。 */
import { normalizeZh } from './t2s.js'

export const REPORT_KINDS = Object.freeze(['year', 'week'])
export const REPORT_MIN_PLAYS = 30
/* 故事线（设计稿 §4）：year = 第 1–11、14 卡；week「本周回声」= 3 卡子集。客户端按 kind 翻译、按这个顺序翻页。 */
const STORY = Object.freeze({
  year: ['cover', 'hours', 'bookends', 'artist', 'song', 'rhythm', 'dayslice', 'craziest', 'reach', 'streak', 'playlist'],
  week: ['hours', 'artist', 'rhythm'],
})
const PLAYLIST_MAX = 20

const pad2 = (n) => String(n).padStart(2, '0')
const dayStartOf = (ts) => { const d = new Date(ts); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() }
const dateKeyOf = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` }
/* 与 chartStats 同一把尺子：窗口与分日按上报时刻 timestamp（aggregate 用的就是它）；只有书挡「几点几分开的年」显示 startedAt */
const tsOf = (e) => (Number.isFinite(e.timestamp) ? e.timestamp : 0)
const startedOf = (e) => (Number.isFinite(e.startedAt) ? e.startedAt : (Number.isFinite(e.timestamp) ? e.timestamp : null))
const songKeyOf = (e) => normalizeZh(String(e.artist ?? '')) + '::' + normalizeZh(String(e.title ?? ''))
const completionOf = (e) => (Number.isFinite(e.completion) ? Math.min(Math.max(e.completion, 0), 1) : 0)
const durationOf = (e, library) => (Number(e.durationSeconds) > 0 ? Number(e.durationSeconds) : Number(library?.getRecord?.(e.trackId)?.meta?.duration) || 0)
/* trackId 和 stats 同一规矩：不在曲库的置 null（客户端按不可播处理） */
const trackIdOf = (e, library) => (typeof e.trackId === 'string' && e.trackId && library?.getRecord?.(e.trackId) ? e.trackId : null)
const fnv1a = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 } return h >>> 0 }

/** 按听完的秒数排（完整度 × 曲长逐条累加，同 chartStats 的时长口径）；同秒数按次数、再按歌名。
 *  trackId 取窗口内最后一次还在曲库里的那条（同 aggregate 的 keepId 规矩）。 */
export function listenTimeRank(plays, library) {
  const acc = new Map()
  for (const e of plays) {
    const key = songKeyOf(e)
    const it = acc.get(key) ?? { key, title: String(e.title ?? ''), artist: String(e.artist ?? ''), trackId: null, seconds: 0, plays: 0 }
    it.seconds += durationOf(e, library) * completionOf(e)
    it.plays++
    const id = trackIdOf(e, library)
    if (id) it.trackId = id
    acc.set(key, it)
  }
  return [...acc.values()]
    .sort((a, b) => b.seconds - a.seconds || b.plays - a.plays || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map((it) => ({ ...it, seconds: Math.round(it.seconds) }))
}

/** 最疯的一天：daily 的峰值；并列取最早的一天；一天都没播 → null。 */
export function craziestDay(daily) {
  let best = null
  for (const d of daily || []) if (d.plays > 0 && (!best || d.plays > best.plays)) best = { date: d.date, plays: d.plays }
  return best
}

/** 曲库覆盖：窗口内响过的、还在曲库里的 trackId 数 / 曲库总数；不在曲库的（在线曲、已删的）单列 online、不进分子。
 *  曲库总数取 library.snapshot().tracks.length；拿不到（没扫描 / 假件）就是 0、pct 为 null。 */
export function libraryReach(plays, library) {
  const inLibrary = new Set()
  const online = new Set()
  for (const e of plays) {
    if (typeof e.trackId !== 'string' || !e.trackId) continue
    if (library?.getRecord?.(e.trackId)) inLibrary.add(e.trackId); else online.add(e.trackId)
  }
  const total = Array.isArray(library?.snapshot?.()?.tracks) ? library.snapshot().tracks.length : 0
  return { played: inLibrary.size, online: online.size, total, pct: total > 0 ? Math.round((inLibrary.size / total) * 1000) / 10 : null }
}

/** 节律：hourGrid（周一..周日 × 0..23 时）压成 24 格；峰值并列取更早的小时；night = 0–5 点（同 titles 的夜猫口径）。 */
function rhythmOf(hourGrid) {
  const byHour = new Array(24).fill(0)
  for (const row of hourGrid || []) for (let h = 0; h < 24; h++) byHour[h] += row[h] || 0
  let peakHour = 0
  for (let h = 1; h < 24; h++) if (byHour[h] > byHour[peakHour]) peakHour = h
  return { byHour, peakHour, peakPlays: byHour[peakHour], total: byHour.reduce((a, b) => a + b, 0), night: byHour.slice(0, 6).reduce((a, b) => a + b, 0) }
}

/** 一天切片：窗口里有播放的日子里，播放次数排中位数的那一天（并列取最早），带它逐小时的次数。 */
function daySliceOf(plays) {
  const byDay = new Map()
  for (const e of plays) {
    const ts = tsOf(e)
    const day = dayStartOf(ts)
    const it = byDay.get(day) ?? { day, plays: 0, byHour: new Array(24).fill(0) }
    it.plays++
    it.byHour[new Date(ts).getHours()]++
    byDay.set(day, it)
  }
  const list = [...byDay.values()].sort((a, b) => a.day - b.day)
  const counts = list.map((x) => x.plays).sort((a, b) => a - b)
  const median = counts[Math.floor((counts.length - 1) / 2)]
  const pick = list.find((x) => x.plays === median) ?? list[0]
  return { date: dateKeyOf(pick.day), plays: pick.plays, byHour: pick.byHour, activeDays: list.length }
}

/** 开机仪式：每个有播放的日子里的第一次播放算「那天开的头」，哪首歌开的天数最多就是它；只开过一天的不算仪式 → null。 */
function openerOf(plays, library) {
  const first = new Map()
  for (const e of plays) {
    const day = dayStartOf(tsOf(e))
    const cur = first.get(day)
    if (!cur || tsOf(e) < tsOf(cur)) first.set(day, e)
  }
  const days = new Map()
  for (const e of first.values()) {
    const key = songKeyOf(e)
    const it = days.get(key) ?? { title: String(e.title ?? ''), artist: String(e.artist ?? ''), trackId: null, days: 0 }
    it.days++
    const id = trackIdOf(e, library)
    if (id) it.trackId = id
    days.set(key, it)
  }
  let best = null
  for (const it of days.values()) if (!best || it.days > best.days) best = it
  return best && best.days >= 2 ? best : null
}

/** 先猜后揭的候选：真第一名（按次数）+ 最多三个干扰项（先按次数顺延，不够再按听完秒数补），去重；
 *  顺序按「名字 + 盐」的 FNV-1a 散列排——同一个人同一年每次打开都一样，但真第一名不总在头一个。 */
function artistGuess(stats, byTime, salt) {
  const top = (stats.topArtists || []).filter((a) => a && a.name)
  if (!top.length) return null
  const names = []
  for (const a of top) if (names.length < 4 && !names.includes(a.name)) names.push(a.name)
  for (const it of byTime) if (names.length < 4 && it.artist && !names.includes(it.artist)) names.push(it.artist)
  const score = (s) => fnv1a(s + '|' + salt)
  const candidates = names.slice().sort((a, b) => score(a) - score(b) || (a < b ? -1 : 1))
  const total = stats.totals?.plays || 0
  return { answer: top[0].name, plays: top[0].plays, pct: total ? Math.round((top[0].plays / total) * 100) : null, candidates }
}

/** 把 chartStats 的载荷编成故事卡。plays = readAll() 过滤 isChartPlay 后的全部播放（不限窗口），stats = chartStats(range)。
 *  每张卡 { kind, ...数字 }，文案由客户端按 kind 翻译——Host 只出数字，文案不可能和数字对不上（设计稿 §8.3）。 */
export function buildReport({ kind, now = Date.now(), library, stats, plays }) {
  if (!STORY[kind]) throw Object.assign(new Error('kind 只支持 year / week'), { code: 'EINVAL' })
  const t = stats.totals || {}
  const meta = {
    range: stats.range, kind, from: stats.from, to: stats.to,
    year: new Date(stats.fromTs).getFullYear(),
    firstTs: stats.firstTs ?? null, since: stats.firstTs != null ? dateKeyOf(stats.firstTs) : null,
    plays: t.plays || 0, scope: 'all', generatedAt: now,
  }
  if ((t.plays || 0) < REPORT_MIN_PLAYS) return { meta, thin: true, cards: [] }
  const win = plays.filter((e) => tsOf(e) >= stats.fromTs && tsOf(e) < stats.toTs)
  const rank = listenTimeRank(win, library)
  const cards = []
  for (const k of STORY[kind]) {
    if (k === 'cover') {
      const cover = (stats.topSongs || []).find((s) => s.trackId && library?.getRecord?.(s.trackId))
      cards.push({ kind: k, year: meta.year, plays: t.plays, since: meta.since, from: stats.from, to: stats.to, coverTrackId: cover ? cover.trackId : null })
    } else if (k === 'hours') {
      cards.push({ kind: k, seconds: t.seconds, hours: Math.round((t.seconds || 0) / 3600), daysEquiv: Math.round(((t.seconds || 0) / 86400) * 10) / 10 })
    } else if (k === 'bookends') {
      const sorted = win.slice().sort((a, b) => startedOf(a) - startedOf(b))
      const brief = (e) => ({ title: String(e.title ?? ''), artist: String(e.artist ?? ''), startedAt: startedOf(e), trackId: trackIdOf(e, library) })
      cards.push({ kind: k, first: brief(sorted[0]), last: brief(sorted[sorted.length - 1]) })
    } else if (k === 'artist') {
      const guess = artistGuess(stats, rank, stats.from)
      if (guess) cards.push({ kind: k, ...guess })
    } else if (k === 'song') {
      const byPlays = (stats.topSongs || [])[0] || null
      const byTime = rank[0] || null
      const same = !!(byPlays && byTime && byTime.key === normalizeZh(String(byPlays.artist ?? '')) + '::' + normalizeZh(String(byPlays.title ?? '')))
      cards.push({ kind: k, same, byPlays: byPlays ? { title: byPlays.title, artist: byPlays.artist, plays: byPlays.plays, trackId: byPlays.trackId ?? null } : null, byTime })
    } else if (k === 'rhythm') {
      cards.push({ kind: k, ...rhythmOf(stats.hourGrid) })
    } else if (k === 'dayslice') {
      cards.push({ kind: k, ...daySliceOf(win) })
    } else if (k === 'craziest') {
      cards.push({ kind: k, ...(craziestDay(stats.daily) || {}) })
    } else if (k === 'reach') {
      cards.push({ kind: k, ...libraryReach(win, library) })
    } else if (k === 'streak') {
      const opener = openerOf(win, library)
      cards.push({ kind: k, longest: stats.streak?.longest || 0, activeDays: stats.streak?.activeDays || 0, days: stats.days, opener: opener ? { title: opener.title, artist: opener.artist, trackId: opener.trackId, days: opener.days } : null })
    } else if (k === 'playlist') {
      const items = []
      for (const s of stats.topSongs || []) {
        const rec = s.trackId ? library?.getRecord?.(s.trackId) : null
        if (!rec) continue
        items.push({ trackId: s.trackId, artist: s.artist, title: s.title, album: rec.meta?.album || '', durationMs: Math.round((Number(rec.meta?.duration) || 0) * 1000), coverUrl: rec.meta?.hasCover ? `/dsh-music/cover/${s.trackId}` : null })
        if (items.length >= PLAYLIST_MAX) break
      }
      if (items.length) cards.push({ kind: k, items })
    }
  }
  return { meta, thin: false, cards }
}
