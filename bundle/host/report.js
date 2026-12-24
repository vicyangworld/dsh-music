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
  year: ['cover', 'hours', 'bookends', 'artist', 'song', 'rhythm', 'dayslice', 'craziest', 'reach', 'streak', 'sign', 'playlist'],
  week: ['hours', 'artist', 'rhythm'],
})
const PLAYLIST_MAX = 20
/* ---- 十二耳相（设计稿 §3.2）：头衔是可叠加的徽章，耳相是十二选一的身份 ----
 * 每个相量一个数（value）对一个门槛（threshold），全部算出来，取「相对超出量」最大的那个：比例类 (v − t) / (1 − t)、
 * 计数类 (v − t) / t 封顶 1；并列按表序。其余命中的降为修饰词（最多两个）；一个都没命中 → 取离门槛最近的并标 near
 * （客户端说「偏向」不说「是」）。门槛是初稿，在本机真实历史上校准过一轮（见 docs/耳朵年鉴-听歌报告设计方案.md §3.2）。
 * 播放不足 EAR_SIGN_MIN_PLAYS 次不判——和 titles 的 TITLE_MIN_PLAYS 是两个常数，别合并（头衔测试盯的是 10）。 */
export const EAR_SIGN_MIN_PLAYS = 30
/* 返：两次播放之间隔了这么多天才算「老友重逢」 */
const RETURN_GAP_DAYS = 30
/* 猎：窗口之前至少要有这么多天记录才量首听——记录太短，「首听」只是采集的产物 */
const HUNT_BASE_DAYS = 30
/* 广：窗口里至少这么多位歌手有缓存标签才判（两位歌手凑不出「杂食」） */
const RANGE_MIN_TAGGED = 3
/* 集：专辑至少这么多首才算一张专辑（两首的 EP 听穿不算集邮） */
const COLLECT_MIN_TRACKS = 3
const DAY_MS = 86400000
/* 流派大类：MB 标签里宽泛的那批（与 reco/discover.js 的 GENERIC_TAGS 同口径；不引它是为了不让报告模块背上发现服务的依赖图） */
const TAG_CATEGORIES = new Set(['rock', 'pop', 'hip hop', 'electronic', 'edm', 'folk', 'country', 'jazz', 'metal', 'dance', 'punk', 'indie', 'alternative', 'soul', 'blues', 'reggae', 'latin', 'rnb', 'rap', 'classical', 'soundtrack'])
export const EAR_SIGNS = Object.freeze([
  { key: 'loop', char: '循', threshold: 0.25 }, { key: 'skip', char: '跳', threshold: 0.3 }, { key: 'whole', char: '全', threshold: 0.9 },
  { key: 'night', char: '夜', threshold: 0.3 }, { key: 'dawn', char: '晨', threshold: 0.3 }, { key: 'streak', char: '恒', threshold: 14 },
  { key: 'roam', char: '游', threshold: 0.7 }, { key: 'hunt', char: '猎', threshold: 0.5 }, { key: 'focus', char: '专', threshold: 0.3 },
  { key: 'return', char: '返', threshold: 0.3 }, { key: 'range', char: '广', threshold: 4 }, { key: 'collect', char: '集', threshold: 3 },
].map(Object.freeze))
const COUNT_SIGNS = new Set(['streak', 'range', 'collect'])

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
/* 没标签的文件按「未知歌手」入库（parseFileName 的兜底）——它不能当年度歌手 */
const UNKNOWN_ARTISTS = new Set(['', '未知歌手', '未知', 'unknown', 'unknown artist', 'various artists', 'va'])
const isKnownArtist = (name) => typeof name === 'string' && !UNKNOWN_ARTISTS.has(normalizeZh(name.trim().toLowerCase()))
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

/** 每首歌第一次出声的时刻（按全部记录算、不限窗口）。旧记录没有 startedAt 时 readAll 已回推；直接喂原始事件就退回 timestamp。 */
export function firstHeardBySong(plays) {
  const out = new Map()
  for (const e of plays) {
    const at = startedOf(e)
    if (at === null) continue
    const key = songKeyOf(e)
    const cur = out.get(key)
    if (cur === undefined || at < cur) out.set(key, at)
  }
  return out
}

/** 窗口里最长的逐日连续（和 titles 的 marathon 同一数法，只是按窗口的 daily 数）。 */
function longestRun(daily) {
  let run = 0, longest = 0
  for (const d of daily || []) { run = d.plays > 0 ? run + 1 : 0; if (run > longest) longest = run }
  return longest
}

/** 返：窗口里的每首歌，任意相邻两次播放隔了 ≥ RETURN_GAP_DAYS 天、且后一次落在窗口里 → 重逢；占窗口里去重歌曲的比例。 */
function returningShare(win, plays) {
  const inWin = new Set(win)
  const bySong = new Map()
  for (const e of plays) {
    const k = songKeyOf(e)
    if (bySong.has(k)) bySong.get(k).push(e); else bySong.set(k, [e])
  }
  let songs = 0, returned = 0
  for (const list of bySong.values()) {
    if (!list.some((e) => inWin.has(e))) continue
    songs++
    if (list.length < 2) continue
    list.sort((a, b) => startedOf(a) - startedOf(b))
    for (let i = 1; i < list.length; i++) {
      if (inWin.has(list[i]) && dayStartOf(startedOf(list[i])) - dayStartOf(startedOf(list[i - 1])) >= RETURN_GAP_DAYS * DAY_MS) { returned++; break }
    }
  }
  return { share: songs ? returned / songs : 0, returned, songs }
}

/** 集：曲库里的专辑（≥ COLLECT_MIN_TRACKS 首，归并键同 chartStats 的专辑榜）里，窗口内听过 ≥ 60% 曲目的有几张。 */
function collectedAlbums(win, library) {
  const groups = new Map()
  for (const tr of library?.snapshot?.()?.tracks ?? []) {
    const album = String(tr.album ?? library?.getRecord?.(tr.id)?.meta?.album ?? '').trim()
    if (!album) continue
    const k = normalizeZh(String(tr.artist ?? '')) + '::' + normalizeZh(album)
    if (groups.has(k)) groups.get(k).add(tr.id); else groups.set(k, new Set([tr.id]))
  }
  const played = new Set(win.map((e) => e.trackId))
  let count = 0, albums = 0
  for (const ids of groups.values()) {
    if (ids.size < COLLECT_MIN_TRACKS) continue
    albums++
    let n = 0
    for (const id of ids) if (played.has(id)) n++
    if (n / ids.size >= 0.6) count++
  }
  return { count, albums }
}

/** 广：窗口里播过的歌手（键 = 小写 + 简繁归一），有缓存标签的覆盖了几个流派大类；有标签的不足 RANGE_MIN_TAGGED 位就量不出。 */
function tagCoverage(win, artistTags) {
  const artists = new Set(win.map((e) => normalizeZh(String(e.artist ?? '').trim().toLowerCase())))
  const categories = new Set()
  let tagged = 0
  for (const a of artists) {
    const tags = typeof artistTags?.get === 'function' ? artistTags.get(a) : null
    if (!Array.isArray(tags) || !tags.length) continue
    tagged++
    const cat = tags.map((x) => String(x ?? '').trim().toLowerCase()).find((x) => TAG_CATEGORIES.has(x))
    if (cat) categories.add(cat)
  }
  return { categories: categories.size, tagged, eligible: tagged >= RANGE_MIN_TAGGED, names: [...categories].sort() }
}

const round3 = (v) => Math.round(v * 1000) / 1000
/** 十二个相各量一个数（探针 / 测试 / 卡片脚注都看这张表）：value 原始值、threshold 门槛、hit 命中、eligible 量不量得出、excess 相对超出量。
 *  猎（首听）只在窗口之前就有记录时才量：记录本身从窗口里才开始的话，每首歌都是「首听」——那是采集的产物，不是听歌的行为。 */
export function earSignTable({ stats, win, plays, library, artistTags }) {
  const t = stats.totals || {}
  const P = t.plays || 0
  const ratio = (n) => (P ? n / P : 0)
  const first = firstHeardBySong(plays)
  let firstHeard = 0
  for (const e of win) if ((first.get(songKeyOf(e)) ?? -Infinity) >= stats.fromTs) firstHeard++
  const hours = (lo, hi) => (stats.hourGrid || []).reduce((n, row) => n + row.slice(lo, hi).reduce((a, b) => a + (b || 0), 0), 0)
  const topSong = (stats.topSongs || [])[0]?.plays || 0
  const returned = returningShare(win, plays)
  const range = tagCoverage(win, artistTags)
  const collect = collectedAlbums(win, library)
  const measures = {
    loop: { value: ratio(topSong), eligible: true },
    skip: { value: ratio(t.earlySkips), eligible: true },
    whole: { value: ratio(t.listened), eligible: true },
    night: { value: ratio(hours(0, 6)), eligible: true },
    dawn: { value: ratio(hours(6, 11)), eligible: true },
    streak: { value: longestRun(stats.daily), eligible: true },
    roam: { value: ratio(t.songs), eligible: true },
    hunt: { value: ratio(firstHeard), eligible: stats.firstTs != null && stats.firstTs <= stats.fromTs - HUNT_BASE_DAYS * DAY_MS },
    focus: { value: ratio((stats.topArtists || [])[0]?.plays || 0), eligible: true },
    return: { value: returned.share, eligible: (t.songs || 0) > 0 },
    range: { value: range.categories, eligible: range.eligible },
    collect: { value: collect.count, eligible: true },
  }
  return EAR_SIGNS.map((s) => {
    const m = measures[s.key]
    const hit = m.eligible && m.value >= s.threshold
    const count = COUNT_SIGNS.has(s.key)
    const excess = m.eligible ? Math.min(1, count ? (m.value - s.threshold) / s.threshold : (m.value - s.threshold) / (1 - s.threshold)) : null
    const of = { streak: stats.days, range: range.tagged, collect: collect.albums, return: t.songs || 0 }[s.key] ?? P
    return { key: s.key, char: s.char, value: round3(m.value), of, threshold: s.threshold, eligible: m.eligible, hit, excess: excess === null ? null : round3(excess) }
  })
}

const byTableOrder = (a, b) => EAR_SIGNS.findIndex((s) => s.key === a.key) - EAR_SIGNS.findIndex((s) => s.key === b.key)
const bestOf = (list, score) => list.slice().sort((a, b) => score(b) - score(a) || byTableOrder(a, b))[0] || null

/** 十二选一：播放不足 EAR_SIGN_MIN_PLAYS 次 → null；命中的里取 excess 最大的（并列按表序），其余命中的降为修饰词（最多两个）；
 *  一个都没命中 → 取离门槛最近的（value / threshold 最大）并标 near。table 整张带回，客户端的脚注 / 仪表读数用。 */
export function earSign(ctx) {
  const t = ctx.stats?.totals
  if (!t || (t.plays || 0) < EAR_SIGN_MIN_PLAYS) return null
  const table = earSignTable(ctx)
  const eligible = table.filter((r) => r.eligible)
  const hits = eligible.filter((r) => r.hit)
  const best = hits.length
    ? { ...bestOf(hits, (r) => r.excess), near: false }
    : eligible.length ? { ...bestOf(eligible, (r) => r.value / r.threshold), near: true } : null
  if (!best) return null
  const modifiers = hits.filter((r) => r.key !== best.key).sort((a, b) => b.excess - a.excess || byTableOrder(a, b)).slice(0, 2)
    .map(({ key, char, value, threshold }) => ({ key, char, value, threshold }))
  return { key: best.key, char: best.char, value: best.value, threshold: best.threshold, near: best.near, modifiers, table }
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
  const top = (stats.topArtists || []).filter((a) => a && isKnownArtist(a.name))
  if (!top.length) return null
  const names = []
  for (const a of top) if (names.length < 4 && !names.includes(a.name)) names.push(a.name)
  for (const it of byTime) if (names.length < 4 && isKnownArtist(it.artist) && !names.includes(it.artist)) names.push(it.artist)
  const score = (s) => fnv1a(s + '|' + salt)
  const candidates = names.slice().sort((a, b) => score(a) - score(b) || (a < b ? -1 : 1))
  const total = stats.totals?.plays || 0
  return { answer: top[0].name, plays: top[0].plays, pct: total ? Math.round((top[0].plays / total) * 100) : null, candidates }
}

/** 把 chartStats 的载荷编成故事卡。plays = readAll() 过滤 isChartPlay 后的全部播放（不限窗口），stats = chartStats(range)。
 *  每张卡 { kind, ...数字 }，文案由客户端按 kind 翻译——Host 只出数字，文案不可能和数字对不上（设计稿 §8.3）。 */
export function buildReport({ kind, now = Date.now(), library, stats, plays, artistTags = null }) {
  if (!STORY[kind]) throw Object.assign(new Error('kind 只支持 year / week'), { code: 'EINVAL' })
  const t = stats.totals || {}
  const meta = {
    range: stats.range, kind, from: stats.from, to: stats.to,
    year: new Date(stats.fromTs).getFullYear(),
    firstTs: stats.firstTs ?? null, since: stats.firstTs != null ? dateKeyOf(stats.firstTs) : null,
    plays: t.plays || 0, artists: t.artists || 0, songs: t.songs || 0, days: stats.days, activeDays: stats.streak?.activeDays || 0,
    scope: 'all', generatedAt: now,
  }
  if ((t.plays || 0) < REPORT_MIN_PLAYS) return { meta, thin: true, cards: [] }
  const win = plays.filter((e) => tsOf(e) >= stats.fromTs && tsOf(e) < stats.toTs)
  const rank = listenTimeRank(win, library)
  const cards = []
  for (const k of STORY[kind]) {
    if (k === 'cover') {
      /* 封面拼贴 / 取色用：窗口内播放最多、仍在曲库且有封面的前 4 首（客户端取图 + coverAccent 取色，每人一套） */
      const covers = []
      for (const s of stats.topSongs || []) {
        const rec = s.trackId ? library?.getRecord?.(s.trackId) : null
        if (rec && rec.meta?.hasCover && !covers.includes(s.trackId)) covers.push(s.trackId)
        if (covers.length >= 4) break
      }
      cards.push({ kind: k, year: meta.year, plays: t.plays, since: meta.since, from: stats.from, to: stats.to, covers })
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
      cards.push({ kind: k, ...rhythmOf(stats.hourGrid), grid: stats.hourGrid || [] })
    } else if (k === 'dayslice') {
      cards.push({ kind: k, ...daySliceOf(win) })
    } else if (k === 'craziest') {
      cards.push({ kind: k, ...(craziestDay(stats.daily) || {}) })
    } else if (k === 'reach') {
      cards.push({ kind: k, ...libraryReach(win, library) })
    } else if (k === 'streak') {
      const opener = openerOf(win, library)
      cards.push({ kind: k, longest: stats.streak?.longest || 0, activeDays: stats.streak?.activeDays || 0, days: stats.days, opener: opener ? { title: opener.title, artist: opener.artist, trackId: opener.trackId, days: opener.days } : null })
    } else if (k === 'sign') {
      const sign = earSign({ stats, win, plays, library, artistTags })
      if (sign) cards.push({ kind: k, ...sign })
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
