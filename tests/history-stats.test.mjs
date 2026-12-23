import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appendFile, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHistory, isChartRange } from '../bundle/host/history.js'

/* ---- 假件 ---- */
/* 固定「现在」：2026-12-12 10:00（本地时间，星期六）。
 * 近 7 天 = 12-06 ~ 12-12；上一期 = 11-29 ~ 12-05（去掉最后一天 → 11-29 ~ 12-04）。 */
const at = (y, m, d, h = 10, min = 0) => new Date(y, m - 1, d, h, min).getTime()
const NOW = at(2026, 12, 12, 10)
const play = (trackId, artist, title, ts, extra = {}) =>
  JSON.stringify({ trackId, artist, title, timestamp: ts, completion: 1, skipped: false, reason: 'ended', durationSeconds: 200, ...extra })
const LINES = [
  play('a', '甲', '歌一', at(2026, 5, 20)), play('a', '甲', '歌一', at(2026, 5, 21)), play('a', '甲', '歌一', at(2026, 5, 22)), // 记录起点（5-20），连听三天
  play('c', '丙', '歌三', at(2026, 12, 1, 9)), play('b', '乙', '歌二', at(2026, 12, 1, 10)), play('a', '甲', '歌一', at(2026, 12, 1, 11)),
  play('b', '乙', '歌二', at(2026, 12, 2, 9)), // 上一期去掉最后一天：乙 2 次、甲 1 次、丙 1 次 → 名次 0 / 1 / 2
  play('a', '甲', '歌一', at(2026, 12, 5)), // 上一期的最后一天：只进 prevDaily
  play('a', '甲', '歌一', at(2026, 12, 9, 22), { completion: 0.97 }),
  play('a', '甲', '歌一', at(2026, 12, 10, 8), { completion: 0.1, skipped: true, reason: 'skipped', durationSeconds: null }), // 前段就切；时长回退曲库
  play('b', '乙', '歌二', at(2026, 12, 11, 10)), play('c', '丙', '歌三', at(2026, 12, 11, 14)), play('d', '丁', '歌四', at(2026, 12, 11, 15)),
  play('a', '甲', '歌一', at(2026, 12, 12, 9)), play('a', '甲', '歌一', at(2026, 12, 12, 9, 30)),
  JSON.stringify({ type: 'dislike', artist: '戊', title: '歌五', timestamp: at(2026, 12, 11), reason: 'dislike' }), // 口味事件：图表不算
  play('e', '戊', '歌五', at(2026, 12, 11), { reason: 'smoke-test' }), // 冒烟测试写进来的：图表不算
]
const ZERO = { plays: 0, seconds: 0, songs: 0, artists: 0, listened: 0, earlySkips: 0 }

async function setup({ count = false } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dshm-history-'))
  const records = new Map()
  const track = (id, artist, title, album) => records.set(id, { id, meta: { artist, title, album, duration: 200 } })
  track('a', '甲', '歌一', '专辑甲'); track('b', '乙', '歌二', '专辑乙'); track('c', '丙', '歌三', '专辑丙'); track('d', '丁', '歌四', '') // 丁没有专辑标签
  const calls = { read: 0, stat: 0 }
  const io = count
    ? { appendFile, readFile: async (...args) => { calls.read++; return readFile(...args) }, stat: async (...args) => { calls.stat++; return stat(...args) } }
    : { appendFile, readFile, stat }
  await writeFile(join(dataDir, 'history.jsonl'), LINES.join('\n') + '\n')
  const history = createHistory({ storage: { dataDir }, library: { getRecord: (id) => records.get(id) || null }, io })
  return { history, calls, cleanup: () => rm(dataDir, { recursive: true, force: true }) }
}

test('isChartRange：只认五个范围', () => {
  for (const r of ['7d', '30d', '90d', 'ytd', 'all']) assert.ok(isChartRange(r), r)
  for (const r of ['', 'bogus', undefined, null, 7]) assert.ok(!isChartRange(r), String(r))
})

test('范围窗口：首末日、天数、上一期与记录起点', async (t) => {
  const { history, cleanup } = await setup(); t.after(cleanup)
  const win = async (range) => { const r = await history.chartStats(range, { now: NOW }); return { from: r.from, to: r.to, days: r.days, prev: r.prev, daily: r.daily.length } }
  assert.deepEqual(await win('7d'), { from: '2026-12-06', to: '2026-12-12', days: 7, prev: { from: '2026-11-29', to: '2026-12-05' }, daily: 7 })
  assert.deepEqual(await win('30d'), { from: '2026-11-13', to: '2026-12-12', days: 30, prev: { from: '2026-10-14', to: '2026-11-12' }, daily: 30 })
  assert.deepEqual(await win('90d'), { from: '2026-09-14', to: '2026-12-12', days: 90, prev: { from: '2026-06-16', to: '2026-09-13' }, daily: 90 })
  // 今年的上一期从 2025-01-20 起，记录 2026-05-20 才开始 → 不可比；all 没有上一期
  assert.deepEqual(await win('ytd'), { from: '2026-01-01', to: '2026-12-12', days: 346, prev: null, daily: 346 })
  assert.deepEqual(await win('all'), { from: '2026-05-20', to: '2026-12-12', days: 207, prev: null, daily: 207 })
  const r = await history.chartStats('all', { now: NOW })
  assert.equal(r.firstTs, at(2026, 5, 20))
  assert.equal(r.fromTs, at(2026, 5, 20, 0))
  assert.equal(r.toTs, at(2026, 12, 13, 0))
  await assert.rejects(() => history.chartStats('bogus', { now: NOW }), /range/)
})

test('近 7 天：总量、去掉今天的 baseTotals、上一期、逐日、节律格、完整度分桶、连续天数', async (t) => {
  const { history, cleanup } = await setup(); t.after(cleanup)
  const r = await history.chartStats('7d', { now: NOW })
  // 7 次播放：0.97 + 0.1 + 5 个整首 → 时长 194 + 20 + 1000
  assert.deepEqual(r.totals, { plays: 7, seconds: 1214, songs: 4, artists: 4, listened: 6, earlySkips: 1 })
  // 本期去掉今天（12-12 的两次）
  assert.deepEqual(r.baseTotals, { plays: 5, seconds: 814, songs: 4, artists: 4, listened: 4, earlySkips: 1 })
  // 上一期去掉它的最后一天（12-05 的那次）
  assert.deepEqual(r.prevTotals, { plays: 4, seconds: 800, songs: 3, artists: 3, listened: 4, earlySkips: 0 })
  assert.deepEqual(r.daily.map((d) => d.plays), [0, 0, 0, 1, 1, 3, 2])
  assert.equal(r.daily[0].date, '2026-12-06')
  assert.equal(r.daily[6].date, '2026-12-12')
  assert.deepEqual(r.prevDaily.map((d) => d.plays), [0, 0, 3, 1, 0, 0, 1])
  assert.equal(r.prevDaily[6].date, '2026-12-05')
  const grid = Array.from({ length: 7 }, () => new Array(24).fill(0))
  grid[2][22] = 1; grid[3][8] = 1; grid[4][10] = 1; grid[4][14] = 1; grid[4][15] = 1; grid[5][9] = 2 // 周三 22 点 / 周四 8 点 / 周五 10、14、15 点各一次 / 周六 9 点两次
  assert.deepEqual(r.hourGrid, grid)
  const bins = new Array(20).fill(0); bins[19] = 6; bins[2] = 1
  assert.deepEqual(r.completionBins, bins)
  assert.deepEqual(r.streak, { current: 4, longest: 4, activeDays: 4 })
})

test('榜单：名次、上一期次数与变动（new / up / down / flat）、spark；没有专辑的不进专辑榜', async (t) => {
  const { history, cleanup } = await setup(); t.after(cleanup)
  const r = await history.chartStats('7d', { now: NOW })
  const pick = (list, keys) => list.map((it) => keys.map((k) => it[k]).join('|'))
  // 本期：歌一 4 次；歌三、歌四、歌二各 1 次，同分按最近一次播放排（周五 15 / 14 / 10 点）
  assert.deepEqual(pick(r.topSongs, ['title', 'plays', 'prevPlays', 'move']), ['歌一|4|1|up', '歌四|1|0|new', '歌三|1|1|flat', '歌二|1|2|down'])
  assert.deepEqual(pick(r.topArtists, ['name', 'plays', 'prevPlays', 'move']), ['甲|4|1|up', '丁|1|0|new', '丙|1|1|flat', '乙|1|2|down'])
  assert.deepEqual(pick(r.topAlbums, ['album', 'artist', 'trackId', 'plays', 'move']), ['专辑甲|甲|a|4|up', '专辑丙|丙|c|1|up', '专辑乙|乙|b|1|down'])
  assert.deepEqual(r.topSongs[0].spark, [0, 0, 0, 1, 1, 0, 2])
  const ytd = await history.chartStats('ytd', { now: NOW })
  assert.equal(ytd.topSongs[0].plays, 9)
  assert.ok(ytd.topSongs[0].spark.length <= 30, `spark ${ytd.topSongs[0].spark.length} 点`)
  assert.equal(ytd.topSongs[0].spark.reduce((a, b) => a + b, 0), 9, '并桶不丢次数')
  // 上一期是全零（10-14 ~ 11-12 没有播放）：可比，但每个都是「新进」；今年的上一期起点（2025-01-20）早于记录 → 不可比；all 没有上一期
  const zero = await history.chartStats('30d', { now: NOW })
  assert.deepEqual(zero.prevTotals, ZERO)
  assert.deepEqual(zero.prevDaily.map((d) => d.plays), new Array(30).fill(0))
  assert.equal(zero.prevDaily[0].date, '2026-10-14')
  assert.ok(zero.topSongs.length > 0 && zero.topSongs.every((it) => it.move === 'new' && it.prevPlays === 0))
  for (const range of ['ytd', 'all']) {
    const x = await history.chartStats(range, { now: NOW })
    assert.equal(x.prev, null); assert.equal(x.prevTotals, null); assert.equal(x.prevDaily, null)
    assert.ok(x.topSongs.length > 0 && x.topSongs.every((it) => it.move === null && it.prevPlays === 0), range)
  }
})

test('今天没播放：连续天数数到昨天，昨天也没有就是 0；记录为空时各字段是空的', async (t) => {
  const { history, cleanup } = await setup(); t.after(cleanup)
  // 把「现在」挪到 12-13（周日，没有播放）：连续天数停在 12-12，仍是 4
  assert.deepEqual((await history.chartStats('7d', { now: at(2026, 12, 13) })).streak, { current: 4, longest: 4, activeDays: 4 })
  assert.equal((await history.chartStats('7d', { now: at(2026, 12, 14) })).streak.current, 0)
  const dir = await mkdtemp(join(tmpdir(), 'dshm-history-empty-')); t.after(() => rm(dir, { recursive: true, force: true }))
  const empty = createHistory({ storage: { dataDir: dir }, library: { getRecord: () => null }, io: { appendFile, readFile, stat } })
  const e = await empty.chartStats('30d', { now: NOW })
  assert.equal(e.firstTs, null)
  assert.equal(e.prev, null)
  assert.deepEqual(e.totals, ZERO)
  assert.deepEqual(e.daily.map((d) => d.plays), new Array(30).fill(0))
  assert.deepEqual(e.streak, { current: 0, longest: 0, activeDays: 0 })
  assert.deepEqual(e.topSongs, [])
  assert.deepEqual(e.topArtists, [])
  assert.deepEqual(e.topAlbums, [])
})

test('不带范围的 stats() / read() 不变：口味事件不计、smoke-test 照旧算播放；解析缓存命中与失效', async (t) => {
  const { history, calls, cleanup } = await setup({ count: true }); t.after(cleanup)
  const stats = await history.stats()
  assert.equal(stats.totalPlays, 16) // 图表口径是 15：这里把 smoke-test 那条也算进去（原来的行为）
  assert.equal(stats.topSongs[0].plays, 9)
  assert.equal(stats.dislikeEvents, 1)
  assert.equal((await history.read()).total, 16)
  assert.equal(calls.read, 1, '两次读共用一份解析结果')
  assert.equal(calls.stat, 2)
  await history.append({ trackId: 'a', completion: 1, timestamp: at(2026, 12, 12, 8) })
  const after = await history.chartStats('all', { now: NOW })
  assert.equal(after.totals.plays, 16, '15 条 + 刚追加的 1 条')
  assert.equal(calls.read, 2, '文件变了就重新解析')
  await history.chartStats('7d', { now: NOW })
  assert.equal(calls.read, 2, '没再变就不重复解析')
})

/* ---- 历史时间线：按开始时刻记、按 playId 合并、当天取全、在线曲也能进历史 ---- */

async function scratch() {
  const dataDir = await mkdtemp(join(tmpdir(), 'dshm-history2-'))
  const records = new Map()
  records.set('a', { id: 'a', meta: { artist: '甲', title: '歌一', album: '专辑甲', duration: 200 } })
  const history = createHistory({ storage: { dataDir }, library: { getRecord: (id) => records.get(id) || null }, io: { appendFile, readFile, stat } })
  return { history, cleanup: () => rm(dataDir, { recursive: true, force: true }) }
}

test('playId：同一次播放的多次上报合并成一条（开始时刻保留最早的，完成度取最新）', async (t) => {
  const { history, cleanup } = await scratch(); t.after(cleanup)
  const start = at(2026, 12, 15, 10, 8)
  /* 带上报时刻（timestamp）：append 不传会落到真实 Date.now()，chartStats 的「现在」是固定 12-15，过了 12-16 就红 */
  await history.append({ trackId: 'a', completion: 0, skipped: false, timestamp: start, startedAt: start, endedAt: start, playId: 'p1' })
  await history.append({ trackId: 'a', completion: 0.6, skipped: false, timestamp: start + 120000, startedAt: start, endedAt: start + 120000, playId: 'p1' })
  const one = await history.read()
  assert.equal(one.total, 1, '两次上报只算一次播放')
  assert.equal(one.events[0].completion, 0.6)
  assert.equal(one.events[0].startedAt, start)
  assert.equal(one.events[0].endedAt, start + 120000)
  assert.equal((await history.stats()).totalPlays, 1)
  assert.equal((await history.chartStats('7d', { now: at(2026, 12, 15, 12) })).totals.plays, 1)
  await history.append({ trackId: 'a', completion: 1, skipped: false, startedAt: start + 3600000, endedAt: start + 3760000, playId: 'p2' })
  assert.equal((await history.read()).total, 2, '换一个 playId 就是下一次播放')
})

test('旧记录没有 startedAt：按上报时刻减已听时长回推（只影响读出来的值，不改文件）', async (t) => {
  const { history, cleanup } = await scratch(); t.after(cleanup)
  const ts = at(2026, 12, 15, 10, 12)
  await history.append({ trackId: 'a', completion: 0.5, skipped: false, timestamp: ts, durationSeconds: 200 })
  const ev = (await history.read()).events[0]
  assert.equal(ev.startedAt, ts - 100000)
  assert.equal(ev.timestamp, ts)
  const raw = await readFile(join(history.file), 'utf8')
  assert.ok(raw.includes('"timestamp":' + ts) && !raw.includes('"startedAt"'), '回推值不写回文件')
})

test('read 的 since / until 按 startedAt 过滤：当天全量不受 limit 截断', async (t) => {
  const { history, cleanup } = await scratch(); t.after(cleanup)
  const dayStart = at(2026, 12, 15, 0)
  let ts = at(2026, 12, 14, 23, 50)
  for (let i = 0; i < 3; i++) await history.append({ trackId: 'a', completion: 1, startedAt: ts + i * 60000, timestamp: ts + i * 60000, playId: 'old' + i })
  for (let i = 0; i < 5; i++) await history.append({ trackId: 'a', completion: 1, startedAt: dayStart + 3600000 + i * 60000, timestamp: dayStart + 3540000 + i * 60000, playId: 'new' + i })
  const day = await history.read({ limit: 10000, since: dayStart })
  assert.equal(day.total, 5)
  assert.ok(day.events.every((e) => e.startedAt >= dayStart))
  const before = await history.read({ limit: 2, until: dayStart })
  assert.equal(before.total, 3)
  assert.equal(before.events.length, 2)
  assert.ok(before.events.every((e) => e.startedAt < dayStart))
})

test('在线曲：带 snapshot 与 origin:online 可落库（不用在曲库）；没有 snapshot 的未知 id 依然拒绝', async (t) => {
  const { history, cleanup } = await scratch(); t.after(cleanup)
  const ts = at(2026, 12, 15, 11, 0)
  const entry = await history.append({
    trackId: 'online:netease:123', origin: 'online', completion: 1, skipped: false,
    startedAt: ts, endedAt: ts + 200000, playId: 'p-online',
    snapshot: { title: '在线歌', artist: '在线歌手', album: '在线专辑', coverUrl: 'https://img.example/x.jpg', duration: 200 },
  })
  assert.equal(entry.origin, 'online')
  assert.equal(entry.title, '在线歌')
  assert.equal(entry.durationSeconds, 200)
  const ev = (await history.read()).events[0]
  assert.equal(ev.coverUrl, 'https://img.example/x.jpg')
  assert.equal((await history.stats()).totalPlays, 1, '在线播放也进统计')
  await assert.rejects(
    () => history.append({ trackId: 'not-in-library', completion: 1 }),
    (err) => err.code === 'UNKNOWN_TRACK',
  )
  await assert.rejects(
    () => history.append({ trackId: 'online:evil', origin: 'online', completion: 1 }),
    (err) => err.code === 'UNKNOWN_TRACK', '没有 snapshot 不算合法在线曲',
  )
  const badCover = await history.append({
    trackId: 'online:bad', origin: 'online', completion: 1, snapshot: { title: 'x', coverUrl: 'javascript:alert(1)' },
  })
  assert.equal(badCover.coverUrl, null, '非 http(s) / 本站的封面地址一律丢掉')
})

/* ---- 四十二期（高粘玩法一期）：听歌头衔 chartStats.titles ---- */

test('听歌头衔：按窗口里的真实数据判，每条带算它的那个数；听完率 / 夜猫 / 漫游 / 连听同时成立就一起给', async (t) => {
  const { history, cleanup } = await scratch(); t.after(cleanup)
  /* 12 次播放、11 首不同的歌（最后一条重复歌10）、11 次听完（第一条只听了一半）、其中 4 次在凌晨 1 点、12 天天天有播放 */
  const lines = []
  for (let i = 0; i < 11; i++) lines.push(play('a', '甲', '歌' + i, at(2026, 12, 1 + i, i < 4 ? 1 : 10), { completion: i === 0 ? 0.5 : 1 }))
  lines.push(play('a', '甲', '歌10', at(2026, 12, 12, 10)))
  await writeFile(history.file, lines.join('\n') + '\n')
  const r = await history.chartStats('30d', { now: NOW })
  assert.deepEqual(r.titles, [
    { key: 'completist', pct: 92 }, { key: 'owl', pct: 33 }, { key: 'wanderer', pct: 92 }, { key: 'marathon', days: 12 },
  ])
  assert.deepEqual((await history.chartStats('all', { now: NOW })).titles, r.titles, '全部：同一份数据同样的头衔')
  assert.deepEqual((await history.chartStats('7d', { now: NOW })).titles, [], '近 7 天窗口里没有播放')
})

test('听歌头衔：跳歌船长 + 单曲循环党互不打架；播放不足 10 次不判', async (t) => {
  const { history, cleanup } = await scratch(); t.after(cleanup)
  /* 同一首 12 次，其中 4 次前段就切；全在同一天（不构成连听） */
  const lines = []
  for (let i = 0; i < 12; i++) lines.push(play('a', '甲', '歌一', at(2026, 12, 10, 8 + (i % 3)), i % 3 === 0 ? { completion: 0.1, skipped: true, reason: 'skipped' } : {}))
  await writeFile(history.file, lines.slice(0, 9).join('\n') + '\n')
  assert.deepEqual((await history.chartStats('30d', { now: NOW })).titles, [], '9 次：不到门槛')
  await writeFile(history.file, lines.join('\n') + '\n')
  assert.deepEqual((await history.chartStats('30d', { now: NOW })).titles, [{ key: 'skipper', pct: 33 }, { key: 'loyalist', pct: 100 }])
})
