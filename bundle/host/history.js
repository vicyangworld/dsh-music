/** 收听历史：append-only JSONL，仅存 ~/.dsh/dsh-music/history.jsonl，不上传。
 * 每条含 trackId/artist/title/timestamp/completion(0-1)/skipped/reason/durationSeconds；
 * 新记录另有 startedAt（开始出声的时刻）、endedAt、playId（同一次播放的多次上报按它合并）。
 * 曲库曲的 trackId 必须存在于索引（S1-003）；在线曲（origin:'online'）没进曲库，
 * 由客户端带一份 snapshot（title/artist/album/coverUrl/duration）落库。
 * 五期：GET /api/history/stats 只读聚合（totalSeconds 按 时长×完整度 估算）。
 * 图表模式：同一接口带 range 时走 chartStats（按范围切窗 + 和上一周期对比），不带 range 的那份聚合原样不动；
 * 口径见 docs/收听统计图表模式-设计方案.md。
 * 四十二期（高粘玩法一期）：chartStats 多带 titles（听歌头衔：完整主义者 / 跳歌船长 / 夜猫听众……按窗口里的真实数据判，
 * 每条带算它的那个数，客户端只负责翻译）；GET /api/history/memories 给「那年今日」（N 年前 / 1 个、6 个月前的今天听过的歌）。
 *  两者都只读本地、不落盘，数据地图不用改。
 * 耳朵年鉴 P0：GET /api/history/report?range=ytd&kind=year 把 chartStats 的数字编成故事卡（report.js buildReport，纯函数）；
 * 数字与图表页同一份，这里只做 I/O（readAll / chartStats / 等首扫），同样不落盘。 */
import { appendFile, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { normalizeZh } from './t2s.js'
import { buildReport, REPORT_KINDS } from './report.js'

/* ---- 图表模式（收听统计「图表」形态）----
 * 范围：天数固定的三个是「含今天的 N 个自然日」；ytd = 今年 1 月 1 日至今；all = 记录起点至今（没有上一期）。
 * 自然日按主机本地时区切；日与日之间一律用 Date 构造器加减，不用毫秒数加减（夏令时那天不是 24 小时）。 */
export const CHART_RANGES = Object.freeze(['7d', '30d', '90d', 'ytd', 'all'])
const CHART_DAYS = { '7d': 7, '30d': 30, '90d': 90 }
const CHART_TOP = 20
const CHART_SPARK = 30
const DAY_MS = 86400000
/* 那年今日：往回找几个「N 年前的今天」（最近 3 个）、哪几个「N 个月前的今天」（1 个、6 个）；每组最多给几首 */
const MEMORY_YEARS = 3
const MEMORY_MONTHS = [1, 6]
const MEMORY_ITEMS = 3
/* 听歌头衔的门槛：窗口里播放不足这么多次不判（新用户第一天不该收获一堆头衔） */
const TITLE_MIN_PLAYS = 10
const pad2 = (n) => String(n).padStart(2, '0')
export const isChartRange = (range) => typeof range === 'string' && CHART_RANGES.includes(range)
const dayStartOf = (ts) => { const d = new Date(ts); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() }
const addDays = (ts, n) => { const d = new Date(ts); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime() }
const dateKeyOf = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` }
/* 这一天的序号（本地日历上相邻两天差 1）：拿「本地正午」换算，夏令时把零点挪走也不受影响 */
const dayNumOf = (ts) => { const d = new Date(ts); return Math.round(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).getTime() / DAY_MS - 0.5) }
/* 图表只算真实的播放：口味事件不算，冒烟测试写进来的事件（reason = smoke-test）也不算 */
const isChartPlay = (e) => (e.type === undefined || e.type === 'play') && e.reason !== 'smoke-test'
const tsOf = (e, fallback) => (Number.isFinite(e.timestamp) ? e.timestamp : fallback)
const emptyTotals = () => ({ plays: 0, seconds: 0, songs: 0, artists: 0, listened: 0, earlySkips: 0 })
/** 序列点数超过 maxPoints 时，从开头起每 ceil(N / maxPoints) 个并成一点求和。 */
function bucketSeries(values, maxPoints) {
  if (values.length <= maxPoints) return values.slice()
  const size = Math.ceil(values.length / maxPoints)
  const out = []
  for (let i = 0; i < values.length; i += size) {
    let sum = 0
    for (let j = i; j < Math.min(i + size, values.length); j++) sum += values[j]
    out.push(sum)
  }
  return out
}
/** 听歌头衔（纯函数，chartStats 用）：按窗口里的聚合判，每条带算它的那个数（pct / days），文案由客户端按 key 翻译。
 *  规则两两互斥（听完率 ≥ 90% 和前段就切 ≥ 30% 不可能同时成立；很少重复和单曲循环也不），所以一次给出的头衔不打架。
 *  marathon（连听不断）按窗口里的逐日序列数最长连续有播放的天数，不是全部记录的纪录。 */
function titlesOf(cur) {
  const t = cur.totals
  const out = []
  if (t.plays < TITLE_MIN_PLAYS) return out
  const pct = (n) => Math.round((n / t.plays) * 100)
  if (t.listened / t.plays >= 0.9) out.push({ key: 'completist', pct: pct(t.listened) }) // 听完率九成以上
  if (t.earlySkips / t.plays >= 0.3) out.push({ key: 'skipper', pct: pct(t.earlySkips) }) // 三成以上前段就切
  let night = 0 // 夜猫：0–5 点的播放占三成以上（hourGrid 行 = 周一..周日，列 = 0..23 时）
  for (const row of cur.hourGrid) for (let h = 0; h < 6; h++) night += row[h]
  if (night / t.plays >= 0.3) out.push({ key: 'owl', pct: pct(night) })
  if (cur.songs.size / t.plays >= 0.7) out.push({ key: 'wanderer', pct: pct(cur.songs.size) }) // 七成播放是不同的歌：很少重复
  let top = 0
  for (const s of cur.songs.values()) if (s.plays > top) top = s.plays
  if (top >= 5 && top / t.plays >= 0.25) out.push({ key: 'loyalist', pct: pct(top) }) // 同一首占四分之一以上
  let run = 0, longest = 0
  for (const n of cur.daily) { run = n > 0 ? run + 1 : 0; if (run > longest) longest = run }
  if (longest >= 7) out.push({ key: 'marathon', days: longest })
  return out
}

export function createHistory({ storage, library, logger, io = { appendFile, readFile, stat }, discover = null }) {
  const file = join(storage.dataDir, 'history.jsonl')
  let chain = Promise.resolve() // 串行化追加，避免并发写交错

  /* 一条记录上的时间有了两种含义：startedAt 是真正开始出声的时刻（时间线按它分日/排序），
   * timestamp 仍是最后一次上报的时刻（旧统计按天分桶沿用）。旧记录没有 startedAt，读的时候按
   * 「上报时刻 − 已听时长」回推，不重写文件。
   * 在线曲（不在曲库）没有可回查的元数据，由客户端带一份 snapshot 落库（origin: 'online'）。 */
  const clip = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
  const coverUrlOf = (v) => {
    const s = typeof v === 'string' ? v.trim() : ''
    return s.length <= 1000 && /^(https?:\/\/|\/dsh-music\/)/.test(s) ? s : null
  }
  const snapshotOf = (v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null
    const title = clip(v.title, 300)
    if (!title) return null
    const duration = Number(v.duration)
    return {
      title,
      artist: clip(v.artist, 300) || '未知歌手',
      album: clip(v.album, 300),
      coverUrl: coverUrlOf(v.coverUrl),
      duration: Number.isFinite(duration) && duration > 0 ? Math.round(duration * 1000) / 1000 : null,
    }
  }

  /** 追加一条播放事件；校验失败抛中文错误（路由转 400/404）。 */
  async function append(event = {}) {
    const rec = library.getRecord(event.trackId)
    const snapshot = snapshotOf(event.snapshot)
    if (!rec && !(event.origin === 'online' && snapshot)) {
      const err = new Error('trackId 不存在于曲库，请先重新扫描')
      err.code = 'UNKNOWN_TRACK'
      throw err
    }
    const completion = Number(event.completion)
    if (!Number.isFinite(completion) || completion < 0 || completion > 1) {
      throw new Error('completion 必须是 0~1 之间的数字（播放完整度）')
    }
    const base = rec
      ? {
          trackId: rec.id || clip(event.trackId, 512),
          artist: rec.meta.artist,
          title: rec.meta.title,
          // 五期统计：记录时长（秒），旧条目无此字段时回退曲库查询
          durationSeconds: Number.isFinite(rec.meta.duration) ? Math.round(rec.meta.duration * 1000) / 1000 : null,
        }
      : {
          trackId: clip(event.trackId, 512),
          artist: snapshot.artist,
          title: snapshot.title,
          album: snapshot.album || null,
          coverUrl: snapshot.coverUrl || null,
          durationSeconds: snapshot.duration,
          origin: 'online',
        }
    const entry = {
      ...base,
      timestamp: Number.isFinite(event.timestamp) ? event.timestamp : Date.now(),
      completion: Math.round(completion * 1000) / 1000,
      skipped: Boolean(event.skipped),
      reason: typeof event.reason === 'string' && event.reason
        ? event.reason.slice(0, 40)
        : (event.skipped ? 'skipped' : 'ended'),
    }
    if (Number.isFinite(event.startedAt)) entry.startedAt = event.startedAt
    if (Number.isFinite(event.endedAt)) entry.endedAt = event.endedAt
    const playId = clip(event.playId, 64)
    if (playId) entry.playId = playId
    const line = JSON.stringify(entry) + '\n'
    const write = chain.then(() => io.appendFile(file, line, 'utf8'))
    chain = write.catch((err) => logger?.warn?.(`dsh-music: 写历史失败: ${err.message}`))
    await write
    return entry
  }

  /** 追加一条口味事件（不喜欢/取消不喜欢）。只进历史与统计，不算播放；
   * reco 等播放画像默认读不到（read 默认过滤），因此不会污染推荐。 */
  async function appendTaste(event = {}) {
    const kind = event.kind === 'undislike' ? 'undislike' : event.kind === 'dislike' ? 'dislike' : null
    if (!kind) throw new Error('kind 必须是 dislike 或 undislike')
    const artist = typeof event.artist === 'string' ? event.artist.trim() : ''
    const title = typeof event.title === 'string' ? event.title.trim() : ''
    if (!artist || !title) throw new Error('缺少歌手名 artist 或歌名 title')
    let trackId = null
    if (event.trackId !== undefined && event.trackId !== null) {
      const rec = library.getRecord(event.trackId)
      if (!rec) {
        const err = new Error('trackId 不存在于曲库，请先重新扫描')
        err.code = 'UNKNOWN_TRACK'
        throw err
      }
      trackId = rec.id
    }
    const entry = {
      type: kind,
      trackId,
      artist,
      title,
      timestamp: Number.isFinite(event.timestamp) ? event.timestamp : Date.now(),
      reason: kind,
    }
    const line = JSON.stringify(entry) + '\n'
    const write = chain.then(() => io.appendFile(file, line, 'utf8'))
    chain = write.catch((err) => logger?.warn?.(`dsh-music: 写口味事件失败: ${err.message}`))
    await write
    return entry
  }

  /** 老记录没有 startedAt 时按「上报时刻 − 已听时长」回推开始时刻；没时长/完整度就退回上报时刻。 */
  const startedAtOf = (e) => {
    if (Number.isFinite(e.startedAt)) return e.startedAt
    const ts = Number.isFinite(e.timestamp) ? e.timestamp : null
    if (ts === null) return null
    const completion = Number.isFinite(e.completion) ? Math.min(Math.max(e.completion, 0), 1) : 0
    const duration = Number(e.durationSeconds) || Number(library.getRecord(e.trackId)?.meta?.duration) || 0
    return completion > 0 && duration > 0 ? ts - Math.round(duration * completion * 1000) : ts
  }
  /** 同 playId 的多次上报合并成一条（后来的覆盖先来的，startedAt 保留最早的）。
   * 旧记录没有 playId，原样保留——升级前后的历史能混在一条时间线里。 */
  const foldByPlayId = (list) => {
    const out = []
    const slot = new Map()
    for (const e of list) {
      if (!e || typeof e !== 'object') continue
      const playId = typeof e.playId === 'string' ? e.playId : ''
      if (playId && slot.has(playId)) {
        const i = slot.get(playId)
        out[i] = { ...out[i], ...e, startedAt: out[i].startedAt ?? e.startedAt }
        continue
      }
      if (playId) slot.set(playId, out.length)
      out.push({ ...e })
    }
    for (const e of out) {
      const at = startedAtOf(e)
      if (at !== null) e.startedAt = at
    }
    return out
  }

  /** 读取历史（ newest first ）。limit 上限 10000，供推荐引擎一次取全量。
   * 默认只返回播放事件；includeTaste=true 时口味事件也返回（归一 type='play'）。
   * since / until（毫秒，since 含、until 不含）按 startedAt 过滤——历史页用它把「今天」取全。 */
  async function read({ limit = 200, offset = 0, includeTaste = false, since, until } = {}) {
    let events = await readAll()
    if (!includeTaste) events = events.filter((e) => e.type === undefined || e.type === 'play')
    const at = (e) => (Number.isFinite(e.startedAt) ? e.startedAt : (Number.isFinite(e.timestamp) ? e.timestamp : 0))
    if (Number.isFinite(since)) events = events.filter((e) => at(e) >= since)
    if (Number.isFinite(until)) events = events.filter((e) => at(e) < until)
    const total = events.length
    const lim = Math.min(Math.max(Number(limit) || 200, 1), 10000)
    const off = Math.max(Number(offset) || 0, 0)
    const slice = events.slice().reverse().slice(off, off + lim)
    return {
      events: includeTaste ? slice.map((e) => ({ ...e, type: e.type ?? 'play' })) : slice,
      total,
    }
  }

  /** 读取全部事件（坏行跳过，不排序不截断）。解析结果按「文件大小 + 修改时间」缓存在内存里：
   * 历史页每 15 秒轮询一次，不该每次都整文件重新解析。调用方只读，不要改返回的数组。 */
  let parsed = { key: '', events: [] }
  async function readAll() {
    let key = ''
    let text
    try {
      const st = await io.stat(file)
      key = `${st.size}:${st.mtimeMs}`
      if (parsed.key === key) return parsed.events
      text = await io.readFile(file, 'utf8')
    } catch {
      return []
    }
    const out = []
    for (const line of text.split('\n')) {
      if (!line.trim()) continue
      try {
        out.push(JSON.parse(line))
      } catch {
        /* 坏行跳过 */
      }
    }
    parsed = { key, events: foldByPlayId(out) }
    return parsed.events
  }

  /** 聚合统计（只读本地）：总播放/总时长(估算)/去重歌曲歌手/TOP/近7天/跳过/平均完整度。
   * 只统计播放事件；口味事件单独计数（dislikeEvents/undislikeEvents）。 */
  async function stats() {
    const all = await readAll()
    const events = all.filter((e) => e.type === undefined || e.type === 'play')
    let dislikeEvents = 0
    let undislikeEvents = 0
    for (const e of all) {
      if (e.type === 'dislike') dislikeEvents++
      else if (e.type === 'undislike') undislikeEvents++
    }
    const pad = (n) => String(n).padStart(2, '0')
    const localDate = (ts) => {
      const d = new Date(ts)
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    }
    let totalSeconds = 0
    let skippedCount = 0
    let completionSum = 0
    const songs = new Map()
    const artists = new Map()
    const byDay = new Map()
    for (const e of events) {
      const completion = Number.isFinite(e.completion) ? Math.min(Math.max(e.completion, 0), 1) : 0
      completionSum += completion
      if (e.skipped === true) skippedCount++
      const dur = Number(e.durationSeconds) || library.getRecord(e.trackId)?.meta?.duration || 0
      totalSeconds += dur * completion
      const artist = String(e.artist ?? '未知歌手')
      const title = String(e.title ?? '未知标题')
      const ts = Number.isFinite(e.timestamp) ? e.timestamp : Date.now()
      const sk = `${normalizeZh(artist)}::${normalizeZh(title)}`
      const song = songs.get(sk) ?? { title, artist, plays: 0, trackId: null, lastTs: -Infinity }
      song.plays++
      song.title = title
      song.artist = artist
      // 记录该歌曲键最近一条事件的 trackId（文件按时间追加，时间戳兜底取新）
      if (ts >= song.lastTs) {
        song.lastTs = ts
        song.trackId = typeof e.trackId === 'string' && e.trackId ? e.trackId : null
      }
      songs.set(sk, song)
      const ak = normalizeZh(artist)
      const item = artists.get(ak) ?? { name: artist, plays: 0 }
      item.plays++
      item.name = artist
      artists.set(ak, item)
      const day = localDate(ts)
      byDay.set(day, (byDay.get(day) ?? 0) + 1)
    }
    const today = new Date()
    const daily = []
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i)
      const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
      daily.push({ date: key, plays: byDay.get(key) ?? 0 })
    }
    const byPlays = (x, y) => y.plays - x.plays
    return {
      totalPlays: events.length,
      totalSeconds: Math.round(totalSeconds),
      uniqueSongs: songs.size,
      uniqueArtists: artists.size,
      topSongs: [...songs.values()].sort(byPlays).slice(0, 10).map(({ lastTs, ...song }) => ({
        ...song,
        // trackId 仍在本机曲库才可点播，否则置空（客户端按不可播处理）
        trackId: song.trackId && library.getRecord(song.trackId) ? song.trackId : null,
      })),
      topArtists: [...artists.values()].sort(byPlays).slice(0, 10),
      daily,
      skippedCount,
      avgCompletion: events.length === 0 ? 0 : Math.round((completionSum / events.length) * 1000) / 1000,
      // 口味信号（八期④）：不喜欢事件计数，与播放统计分离
      dislikeEvents,
      undislikeEvents,
    }
  }

  /** 一个窗口 [from, to) 的聚合。trimTo 之后的事件只进本窗，不进 base：
   * 环比时两边都去掉最后一天（本期给 baseTotals，上一期给 prevTotals 和名次），免得「今天还没过完」把环比拉低。 */
  function aggregate(events, from, to, trimTo) {
    const days = Math.max(1, Math.round((to - from) / DAY_MS))
    const make = () => ({ totals: emptyTotals(), songs: new Map(), artists: new Map(), albums: new Map() })
    const cur = make(), base = make()
    const daily = new Array(days).fill(0)
    const hourGrid = Array.from({ length: 7 }, () => new Array(24).fill(0))
    const bins = new Array(20).fill(0)
    const metaCache = new Map() // trackId → { duration, album }：同一首在一个窗口里可能出现很多次
    const hit = (map, key, init, ts, dayIdx, keepId) => {
      let it = map.get(key)
      if (!it) { it = init(); it.key = key; map.set(key, it) } // key 留在条目上：和上一期对账时靠它在上一期的表里找到同一条
      it.plays++
      it.days.push(dayIdx)
      if (ts >= it.lastTs) { it.lastTs = ts; if (keepId) it.trackId = keepId }
      return it
    }
    for (const e of events) {
      const ts = tsOf(e, 0)
      if (ts < from || ts >= to) continue
      const completion = Number.isFinite(e.completion) ? Math.min(Math.max(e.completion, 0), 1) : 0
      const d = new Date(ts)
      const dayIdx = Math.min(days - 1, Math.max(0, Math.round((dayStartOf(ts) - from) / DAY_MS)))
      if (!metaCache.has(e.trackId)) {
        const rec = library.getRecord(e.trackId)
        metaCache.set(e.trackId, { duration: Number(rec?.meta?.duration) || 0, album: typeof rec?.meta?.album === 'string' ? rec.meta.album.trim() : '', id: rec ? e.trackId : null })
      }
      const meta = metaCache.get(e.trackId)
      const duration = Number(e.durationSeconds) > 0 ? Number(e.durationSeconds) : meta.duration
      const artist = String(e.artist ?? '').trim()
      const title = String(e.title ?? '').trim()
      const artistKey = normalizeZh(artist)
      daily[dayIdx]++
      hourGrid[(d.getDay() + 6) % 7][d.getHours()]++
      bins[Math.min(19, Math.floor(completion * 20))]++
      for (const box of ts < trimTo ? [cur, base] : [cur]) {
        box.totals.plays++
        box.totals.seconds += duration * completion
        if (completion >= 0.95) box.totals.listened++
        if (completion < 0.2) box.totals.earlySkips++
        hit(box.songs, artistKey + '::' + normalizeZh(title), () => ({ title, artist, trackId: null, plays: 0, lastTs: -Infinity, days: [] }), ts, dayIdx, meta.id)
        hit(box.artists, artistKey, () => ({ name: artist, plays: 0, lastTs: -Infinity, days: [] }), ts, dayIdx)
        // 专辑靠曲库反查；没有专辑标签的（或曲目已不在曲库的）不进专辑榜
        if (meta.album) hit(box.albums, artistKey + '::' + normalizeZh(meta.album), () => ({ album: meta.album, artist, trackId: null, plays: 0, lastTs: -Infinity, days: [] }), ts, dayIdx, meta.id)
      }
    }
    for (const box of [cur, base]) {
      box.totals.seconds = Math.round(box.totals.seconds)
      box.totals.songs = box.songs.size
      box.totals.artists = box.artists.size
    }
    return { totals: cur.totals, daily, hourGrid, bins, songs: cur.songs, artists: cur.artists, albums: cur.albums, base }
  }

  /** 图表模式的聚合（只读本地）。口径（docs/收听统计图表模式-设计方案.md §5）：
   *  - 本期 = [fromTs, toTs)，toTs 是明天零点；
   *  - 上一期 = 本期之前紧邻的等长窗口；记录起点晚于它的起点就不算可比（prev = null）；all 没有上一期；
   *  - prevDaily 是上一期整窗（给虚线对齐用）；
   *  - 听歌时长 = 完整度 × 曲长逐条累加（估算）；听完 = 完整度 ≥ 0.95，前段就切 = < 0.20；
   *  - 连续天数按全部记录算，今天没播放就数到昨天。 */
  async function chartStats(range, { now = Date.now() } = {}) {
    if (!isChartRange(range)) throw new Error('range 只支持 7d / 30d / 90d / ytd / all')
    const plays = (await readAll()).filter(isChartPlay)
    const today = new Date(now)
    const todayStart = dayStartOf(now)
    const toTs = addDays(todayStart, 1)
    let firstTs = null
    for (const e of plays) { const ts = tsOf(e, now); if (firstTs === null || ts < firstTs) firstTs = ts }
    let fromTs
    if (range === 'ytd') fromTs = new Date(today.getFullYear(), 0, 1).getTime()
    else if (range === 'all') fromTs = firstTs === null ? todayStart : dayStartOf(firstTs)
    else fromTs = addDays(toTs, -CHART_DAYS[range])
    fromTs = Math.min(fromTs, todayStart)
    const days = Math.round((toTs - fromTs) / DAY_MS)
    const prevFromTs = addDays(fromTs, -days)
    const comparable = range !== 'all' && firstTs !== null && firstTs < prevFromTs
    const cur = aggregate(plays, fromTs, toTs, addDays(toTs, -1))
    const prev = comparable ? aggregate(plays, prevFromTs, fromTs, addDays(fromTs, -1)) : null
    const byPlays = (x, y) => y.plays - x.plays || y.lastTs - x.lastTs
    const prevRank = (map) => new Map([...map.values()].sort(byPlays).slice(0, CHART_TOP).map((it, i) => [it.key, i]))
    const topOf = (map, prevMap, shape) => {
      const ranks = prevMap ? prevRank(prevMap) : null
      return [...map.values()].sort(byPlays).slice(0, CHART_TOP).map((it, rank) => {
        const before = prevMap ? prevMap.get(it.key) : null
        const prevPlays = before ? before.plays : 0
        const was = ranks ? ranks.get(it.key) : undefined
        const spark = new Array(days).fill(0)
        for (const i of it.days) spark[i]++
        return {
          ...shape(it), plays: it.plays, prevPlays,
          move: !prevMap ? null : prevPlays === 0 ? 'new' : was === undefined || was > rank ? 'up' : was < rank ? 'down' : 'flat',
          spark: bucketSeries(spark, CHART_SPARK),
        }
      })
    }
    /* 连续天数：按本地日历的「天序号」数 */
    const active = new Set(plays.map((e) => dayNumOf(tsOf(e, now))))
    const nums = [...active].sort((a, b) => a - b)
    let longest = 0
    for (let i = 0, run = 0; i < nums.length; i++) { run = i > 0 && nums[i] - nums[i - 1] === 1 ? run + 1 : 1; if (run > longest) longest = run }
    const todayNum = dayNumOf(now)
    let current = 0
    for (let n = active.has(todayNum) ? todayNum : todayNum - 1; active.has(n); n--) current++
    let activeDays = 0
    for (let i = 0; i < days; i++) if (active.has(dayNumOf(addDays(fromTs, i)))) activeDays++
    const series = (values, from) => values.map((plays, i) => ({ date: dateKeyOf(addDays(from, i)), plays })) // 逐日序列：日期从各自窗口的起点数
    return {
      range,
      from: dateKeyOf(fromTs), to: dateKeyOf(toTs - 1),
      fromTs, toTs, days,
      prev: prev ? { from: dateKeyOf(prevFromTs), to: dateKeyOf(addDays(fromTs, -1)) } : null,
      firstTs,
      totals: cur.totals,
      baseTotals: cur.base.totals,
      prevTotals: prev ? prev.base.totals : null,
      daily: series(cur.daily, fromTs),
      prevDaily: prev ? series(prev.daily, prevFromTs) : null,
      hourGrid: cur.hourGrid,
      streak: { current, longest, activeDays },
      completionBins: cur.bins,
      titles: titlesOf(cur),
      topSongs: topOf(cur.songs, prev && prev.base.songs, (it) => ({ title: it.title, artist: it.artist, trackId: it.trackId })),
      topArtists: topOf(cur.artists, prev && prev.base.artists, (it) => ({ name: it.name })),
      topAlbums: topOf(cur.albums, prev && prev.base.albums, (it) => ({ album: it.album, artist: it.artist, trackId: it.trackId })),
    }
  }

  /** 那年今日（记忆回响，只读本地、不落盘）：按本地日历找「N 年前的今天」（最近 MEMORY_YEARS 个）和
   *  「1 / 6 个月前的今天」听过的歌。口径：只算真实播放（口味事件与 smoke-test 不算，同图表）；日子按 startedAt 的本地日历
   *  （2 月 29 日只在闰年对得上）；同一天同一首歌播几次合成一条（plays 计数、completion 取最高、startedAt 取最近一次）；
   *  每组最多给 perGroup 首（先按听完程度、再按次数），songs 给当天去重总数；今年今天的不算。
   *  trackId 和 stats 同一规矩：不在曲库的置 null，客户端按不可播处理。 */
  async function memories({ now = Date.now(), perGroup = MEMORY_ITEMS } = {}) {
    const plays = (await readAll()).filter(isChartPlay)
    const today = new Date(now)
    const groups = new Map() // `${kind}:${ago}` → { kind, ago, date, songs: Map }
    for (const e of plays) {
      const at = startedAtOf(e)
      if (at === null) continue
      const d = new Date(at)
      if (d.getDate() !== today.getDate()) continue
      const months = (today.getFullYear() - d.getFullYear()) * 12 + (today.getMonth() - d.getMonth())
      const kind = months > 0 && months % 12 === 0 && months / 12 <= MEMORY_YEARS ? 'year' : MEMORY_MONTHS.includes(months) ? 'month' : null
      if (!kind) continue
      const ago = kind === 'year' ? months / 12 : months
      const key = `${kind}:${ago}`
      const g = groups.get(key) || { kind, ago, date: dateKeyOf(at), songs: new Map() }
      const songKey = normalizeZh(String(e.artist ?? '未知歌手')) + '::' + normalizeZh(String(e.title ?? '未知标题'))
      const completion = Number.isFinite(e.completion) ? Math.min(Math.max(e.completion, 0), 1) : 0
      const it = g.songs.get(songKey)
      if (it) {
        it.plays++
        if (completion > it.completion) it.completion = completion
        if (at > it.startedAt) it.startedAt = at
      } else {
        g.songs.set(songKey, {
          trackId: typeof e.trackId === 'string' && e.trackId ? e.trackId : null,
          title: String(e.title ?? ''), artist: String(e.artist ?? ''),
          coverUrl: coverUrlOf(e.coverUrl), completion, plays: 1, startedAt: at,
          durationSeconds: Number.isFinite(Number(e.durationSeconds)) && Number(e.durationSeconds) > 0 ? Number(e.durationSeconds) : null,
        })
      }
      groups.set(key, g)
    }
    const rank = { year: 0, month: 1 }
    return {
      today: dateKeyOf(now),
      groups: [...groups.values()]
        .sort((a, b) => rank[a.kind] - rank[b.kind] || a.ago - b.ago)
        .map((g) => {
          const list = [...g.songs.values()].sort((a, b) => b.completion - a.completion || b.plays - a.plays || b.startedAt - a.startedAt)
          return {
            kind: g.kind, ago: g.ago, date: g.date,
            plays: list.reduce((n, it) => n + it.plays, 0), songs: list.length,
            items: list.slice(0, Math.max(1, perGroup)).map((it) => ({ ...it, trackId: it.trackId && library.getRecord(it.trackId) ? it.trackId : null })),
          }
        }),
    }
  }

  /* 「广」相的歌手标签：只读本地缓存（discover.findArtistCached 不出网、过期也算有），窗口里播过的歌手按次数排、最多查 REPORT_TAG_ARTISTS 位 */
  const REPORT_TAG_ARTISTS = 80
  async function artistTagsOf(win) {
    if (typeof discover?.findArtistCached !== 'function') return null
    const counts = new Map() // 小写 + 简繁归一的键 → { raw: 原名, n: 次数 }
    for (const e of win) {
      const raw = String(e.artist ?? '').trim()
      if (!raw) continue
      const k = normalizeZh(raw.toLowerCase())
      const it = counts.get(k) ?? { raw, n: 0 }
      it.n++
      counts.set(k, it)
    }
    const out = new Map()
    for (const [k, { raw }] of [...counts].sort((a, b) => b[1].n - a[1].n).slice(0, REPORT_TAG_ARTISTS)) {
      const a = await discover.findArtistCached(raw).catch(() => null)
      if (a && Array.isArray(a.tags) && a.tags.length) out.set(k, a.tags)
    }
    return out
  }
  /** 耳朵年鉴 P0（report.js）：kind = year（年鉴）| week（本周回声）；range 缺省按 kind 取 ytd / 7d，给了不认得的一律 400。
   *  数字全部来自 chartStats(range)（与图表页同一份）；等曲库首扫完成再算（专辑归并、曲库覆盖、歌单封面都要它）。 */
  async function report({ range, kind = 'year', now = Date.now() } = {}) {
    if (!REPORT_KINDS.includes(kind)) throw Object.assign(new Error('kind 只支持 year / week'), { code: 'EINVAL' })
    const r = range == null ? (kind === 'week' ? '7d' : 'ytd') : range
    if (!isChartRange(r)) throw Object.assign(new Error('range 只支持 7d / 30d / 90d / ytd / all'), { code: 'EINVAL' })
    await library?.ensureScanned?.()
    const stats = await chartStats(r, { now }) // 内部已 readAll()；紧接着再读命中解析缓存，不重复读文件
    const plays = (await readAll()).filter(isChartPlay)
    const win = plays.filter((e) => tsOf(e, 0) >= stats.fromTs && tsOf(e, 0) < stats.toTs)
    return buildReport({ kind, now, library, stats, plays, artistTags: await artistTagsOf(win) })
  }

  return { file, append, appendTaste, read, readAll, stats, chartStats, memories, report }
}

export function registerHistoryRoutes(webServer, { history, likes, logger }) {
  const warn = (msg) => logger?.warn?.(msg)
  const sendJson = (res, status, value) => {
    const body = JSON.stringify(value)
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
    })
    res.end(body)
  }
  const readBody = (req, limit = 256 * 1024) => new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size > limit) { reject(new Error('请求体过大')); req.destroy() } else chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })

  const disposers = []
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/history',
    handler: async (req, res) => {
      try {
        if (req.method === 'GET') {
          const url = new URL(req.url ?? '/', 'http://dsh-music.local')
          const limit = url.searchParams.get('limit') ?? 200
          const offset = url.searchParams.get('offset') ?? 0
          const includeTaste = url.searchParams.get('includeTaste') === '1' || url.searchParams.get('includeTaste') === 'true'
          const num = (name) => {
            const raw = url.searchParams.get(name)
            if (raw == null || raw === '') return undefined
            const n = Number(raw)
            return Number.isFinite(n) ? n : undefined
          }
          return sendJson(res, 200, await history.read({ limit, offset, includeTaste, since: num('since'), until: num('until') }))
        }
        if (req.method === 'POST') {
          let event
          try {
            event = JSON.parse((await readBody(req)) || '{}')
          } catch {
            return sendJson(res, 400, { error: '请求体不是合法 JSON' })
          }
          if (event === null || typeof event !== 'object' || Array.isArray(event)) {
            return sendJson(res, 400, { error: '请求体必须是 JSON 对象' })
          }
          try {
            return sendJson(res, 200, await history.append(event))
          } catch (err) {
            const status = err.code === 'UNKNOWN_TRACK' ? 404 : 400
            return sendJson(res, status, { error: err.message })
          }
        }
        return sendJson(res, 405, { error: '方法不允许' })
      } catch (err) {
        warn(`dsh-music: 历史服务错误: ${err.message}`)
        return sendJson(res, 500, { error: '收听历史服务内部错误' })
      }
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/history/memories',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '方法不允许' })
      try {
        return sendJson(res, 200, await history.memories())
      } catch (err) {
        warn(`dsh-music: 那年今日错误: ${err.message}`)
        return sendJson(res, 500, { error: '那年今日服务内部错误' })
      }
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/history/report',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '方法不允许' })
      const q = new URL(req.url ?? '/', 'http://dsh-music.local').searchParams
      try {
        return sendJson(res, 200, await history.report({ range: q.get('range'), kind: q.get('kind') ?? 'year' }))
      } catch (err) {
        if (err.code === 'EINVAL') return sendJson(res, 400, { error: err.message })
        warn(`dsh-music: 听歌报告错误: ${err.message}`)
        return sendJson(res, 500, { error: '听歌报告服务内部错误' })
      }
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/history/stats',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '方法不允许' })
      /* 带 range = 图表模式的载荷（chartStats）；不带 = 原来那份聚合，原样不动 */
      const range = new URL(req.url ?? '/', 'http://dsh-music.local').searchParams.get('range')
      if (range != null && !isChartRange(range)) return sendJson(res, 400, { error: 'range 只支持 7d / 30d / 90d / ytd / all' })
      try {
        if (range != null) return sendJson(res, 200, await history.chartStats(range))
        const value = await history.stats()
        // 合并当前不喜欢清单摘要（八期④：不喜欢也进统计卡）
        if (likes && typeof likes.summary === 'function') {
          const summary = await likes.summary(10)
          value.dislikes = { count: summary.count, events: value.dislikeEvents ?? 0, songs: summary.songs }
        }
        return sendJson(res, 200, value)
      } catch (err) {
        warn(`dsh-music: 历史统计错误: ${err.message}`)
        return sendJson(res, 500, { error: '历史统计内部错误' })
      }
    },
  }))
  return disposers
}