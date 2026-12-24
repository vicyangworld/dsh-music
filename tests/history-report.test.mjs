/** 耳朵年鉴 P0：GET /api/history/report 背后的 history.report() → report.js buildReport（纯函数）。
 *  口径：数字全部来自 chartStats（窗口按 timestamp 切、口味事件 / smoke-test 不算）；播放不足 30 次回 thin；
 *  year = 11 卡故事线、week = 3 卡；书挡用 startedAt（旧记录没有就按 readAll 回推）；歌单只收还在曲库里的歌。 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appendFile, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHistory } from '../bundle/host/history.js'
import { buildReport, craziestDay, earSign, earSignTable, firstHeardBySong, libraryReach, listenTimeRank, EAR_SIGNS, REPORT_KINDS, REPORT_MIN_PLAYS } from '../bundle/host/report.js'

/* 固定「现在」：2026-12-23 10:00（本地时间）。 */
const at = (y, m, d, h = 10, min = 0, sec = 0) => new Date(y, m - 1, d, h, min, sec).getTime()
const NOW = at(2026, 12, 23, 10)
const D = (d, h, min = 0, sec = 0) => at(2026, 12, d, h, min, sec)
const play = (trackId, artist, title, ts, extra = {}) =>
  JSON.stringify({ trackId, artist, title, timestamp: ts, startedAt: ts, completion: 1, skipped: false, reason: 'ended', durationSeconds: 200, ...extra })

/* 曲库：a–e 五首（歌四 2000 秒，其余 200 秒；歌四、歌一有封面）；g 是不在曲库的在线曲。 */
const TRACKS = [
  ['a', '甲', '歌一', '专辑甲', 200, true], ['b', '乙', '歌二', '专辑乙', 200, false], ['c', '丙', '歌三', '专辑丙', 200, false],
  ['d', '丁', '歌四', '专辑丁', 2000, true], ['e', '戊', '歌五', '', 200, false],
]
/* 12 天 37 次播放：每天 08:00 开头（第 4 天是歌二，其余是歌一）；最疯的是第 9、12 天各 5 次；最后一条是旧记录（没有 startedAt）。
 * 按歌：歌一 13 次、歌二 9、歌三 6、歌四 5（×2000 秒 = 10000 秒，听完时长第一）、歌五 3、在线歌 1（只听了一半）。 */
const LINES = [
  play('a', '甲', '歌一', D(1, 8)), play('b', '乙', '歌二', D(1, 9)), play('c', '丙', '歌三', D(1, 23)),
  play('a', '甲', '歌一', D(2, 8)), play('a', '甲', '歌一', D(2, 23)), play('a', '甲', '歌一', D(2, 23, 30)),
  play('a', '甲', '歌一', D(3, 8)), play('b', '乙', '歌二', D(3, 23)), play('b', '乙', '歌二', D(3, 23, 15)), play('b', '乙', '歌二', D(3, 23, 45)),
  play('b', '乙', '歌二', D(4, 8)), play('g', '在线歌手', '在线歌', D(4, 9), { origin: 'online', completion: 0.5, durationSeconds: 300, coverUrl: 'https://img.example/g.jpg' }),
  play('a', '甲', '歌一', D(5, 8)), play('d', '丁', '歌四', D(5, 9), { durationSeconds: 2000 }), play('d', '丁', '歌四', D(5, 10), { durationSeconds: 2000 }),
  play('a', '甲', '歌一', D(6, 8)), play('c', '丙', '歌三', D(6, 23)),
  play('a', '甲', '歌一', D(7, 8)), play('d', '丁', '歌四', D(7, 9), { durationSeconds: 2000 }),
  play('a', '甲', '歌一', D(8, 8)), play('b', '乙', '歌二', D(8, 9)), play('c', '丙', '歌三', D(8, 10)),
  play('a', '甲', '歌一', D(9, 8)), play('b', '乙', '歌二', D(9, 9)), play('c', '丙', '歌三', D(9, 10)), play('d', '丁', '歌四', D(9, 11), { durationSeconds: 2000 }), play('e', '戊', '歌五', D(9, 12)),
  play('a', '甲', '歌一', D(10, 8)), play('c', '丙', '歌三', D(10, 23)),
  play('a', '甲', '歌一', D(11, 8)), play('b', '乙', '歌二', D(11, 23)), play('e', '戊', '歌五', D(11, 23, 30)),
  play('a', '甲', '歌一', D(12, 8)), play('b', '乙', '歌二', D(12, 9)), play('c', '丙', '歌三', D(12, 10)), play('d', '丁', '歌四', D(12, 11), { durationSeconds: 2000 }),
  /* 旧记录：没有 startedAt，上报时刻 12:01:40、听了整首 200 秒 → 回推开始于 11:58:20 */
  JSON.stringify({ trackId: 'e', artist: '戊', title: '歌五', timestamp: D(12, 12, 1, 40), completion: 1, skipped: false, reason: 'ended', durationSeconds: 200 }),
  /* 口味事件与冒烟测试写进来的：不算 */
  JSON.stringify({ type: 'dislike', artist: '己', title: '歌六', timestamp: D(5, 13), reason: 'dislike' }),
  play('a', '甲', '冒烟', D(5, 14), { reason: 'smoke-test' }),
]
const YEAR_KINDS = ['cover', 'hours', 'bookends', 'artist', 'song', 'rhythm', 'dayslice', 'craziest', 'reach', 'streak', 'sign', 'playlist']

async function setup(lines, { withSnapshot = true } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dshm-report-'))
  const records = new Map()
  for (const [id, artist, title, album, duration, hasCover] of TRACKS) records.set(id, { id, meta: { artist, title, album, duration, hasCover } })
  const library = { getRecord: (id) => records.get(id) || null }
  if (withSnapshot) library.snapshot = () => ({ tracks: [...records.values()], scannedAt: 1 })
  if (lines) await writeFile(join(dataDir, 'history.jsonl'), lines.join('\n') + '\n')
  const history = createHistory({ storage: { dataDir }, library, io: { appendFile, readFile, stat } })
  return { history, library, dataDir, cleanup: () => rm(dataDir, { recursive: true, force: true }) }
}

test('耳朵年鉴（year，默认 ytd）：meta、11 张卡按故事线排、每张卡的数都对得上 chartStats', async (t) => {
  const { history, cleanup } = await setup(LINES); t.after(cleanup)
  const r = await history.report({ now: NOW })
  assert.equal(r.thin, false)
  assert.deepEqual(r.meta, { range: 'ytd', kind: 'year', from: '2026-01-01', to: '2026-12-23', year: 2026, firstTs: D(1, 8), since: '2026-12-01', plays: 37, artists: 6, songs: 6, days: 357, activeDays: 12, scope: 'all', generatedAt: NOW })
  assert.deepEqual(r.cards.map((c) => c.kind), YEAR_KINDS)
  const card = (k) => r.cards.find((c) => c.kind === k)
  /* 封面：年份、次数、记录起点（今年的记录从 12-01 才开始——脚注要说的事）、底色取自第一首还在曲库的歌 */
  assert.deepEqual(card('cover'), { kind: 'cover', year: 2026, plays: 37, since: '2026-12-01', from: '2026-01-01', to: '2026-12-23', covers: ['a', 'd'] }, '封面：播放最多且有封面的曲库曲（歌一、歌四有封面；歌二 / 三 / 五没有）')
  assert.deepEqual(card('rhythm').grid, (await history.chartStats('ytd', { now: NOW })).hourGrid, '节律卡带 7×24 的格 = chartStats 的 hourGrid（画热力格用）')
  /* 开场大数：16350 秒 = 4.54 小时 ≈ 5 小时 = 0.2 天不眠不休 */
  assert.deepEqual(card('hours'), { kind: 'hours', seconds: 16350, hours: 5, daysEquiv: 0.2 })
  /* 书挡：第一条与最后一条；最后一条是旧记录，开始时刻按已听时长回推 */
  assert.deepEqual(card('bookends'), {
    kind: 'bookends',
    first: { title: '歌一', artist: '甲', startedAt: D(1, 8), trackId: 'a' },
    last: { title: '歌五', artist: '戊', startedAt: D(12, 11, 58, 20), trackId: 'e' },
  })
  /* 年度歌手：真第一名 + 4 个候选（去重、含真第一名、顺序确定） */
  const artist = card('artist')
  assert.equal(artist.answer, '甲'); assert.equal(artist.plays, 13); assert.equal(artist.pct, 35)
  assert.deepEqual([...artist.candidates].sort(), ['丁', '乙', '丙', '甲'].sort())
  assert.equal(new Set(artist.candidates).size, 4)
  assert.deepEqual(artist.candidates, (await history.report({ now: NOW })).cards.find((c) => c.kind === 'artist').candidates, '同一份数据每次打开顺序一样')
  /* 年度歌曲：按次数是歌一，按听完秒数是歌四——「播放最多 ≠ 最爱」 */
  assert.deepEqual(card('song'), {
    kind: 'song', same: false,
    byPlays: { title: '歌一', artist: '甲', plays: 13, trackId: 'a' },
    byTime: { key: '丁::歌四', title: '歌四', artist: '丁', trackId: 'd', seconds: 10000, plays: 5 },
  })
  /* 节律：08 点开头的 12 次最多；逐小时加起来 = 37 */
  const rhythm = card('rhythm')
  assert.equal(rhythm.peakHour, 8); assert.equal(rhythm.peakPlays, 12); assert.equal(rhythm.total, 37); assert.equal(rhythm.night, 0)
  assert.equal(rhythm.byHour.length, 24)
  assert.equal(rhythm.byHour.reduce((a, b) => a + b, 0), 37)
  assert.equal(rhythm.byHour[23], 10, '23 点：歌三 / 歌一×2 / 歌二×3 / 歌三 / 歌三 / 歌二 / 歌五')
  /* 一天切片：12 天的次数 [3,3,4,2,3,2,2,3,5,2,3,5] 中位数 3 → 最早的三次日 12-01 */
  const slice = card('dayslice')
  assert.equal(slice.date, '2026-12-01'); assert.equal(slice.plays, 3); assert.equal(slice.activeDays, 12)
  assert.deepEqual([8, 9, 23].map((h) => slice.byHour[h]), [1, 1, 1])
  assert.equal(slice.byHour.reduce((a, b) => a + b, 0), 3)
  /* 最疯的一天：第 9、12 天都是 5 次 → 取最早的 */
  assert.deepEqual(card('craziest'), { kind: 'craziest', date: '2026-12-09', plays: 5 })
  /* 曲库覆盖：五首都响了；在线歌不进分子 */
  assert.deepEqual(card('reach'), { kind: 'reach', played: 5, online: 1, total: 5, pct: 100 })
  /* 恒心：12 天天天有；11 天是歌一开的头 */
  assert.deepEqual(card('streak'), { kind: 'streak', longest: 12, activeDays: 12, days: 357, opener: { title: '歌一', artist: '甲', trackId: 'a', days: 11 } })
  /* 年度歌单：按次数排的、还在曲库里的歌（在线歌不收），带时长与封面 */
  const pl = card('playlist')
  assert.deepEqual(pl.items.map((it) => [it.trackId, it.title, it.durationMs, it.coverUrl]), [
    ['a', '歌一', 200000, '/dsh-music/cover/a'], ['b', '歌二', 200000, null], ['c', '歌三', 200000, null], ['d', '歌四', 2000000, '/dsh-music/cover/d'], ['e', '歌五', 200000, null],
  ])
  assert.equal(pl.items[0].album, '专辑甲')
})

/* ---- 十二耳相（设计稿 §3.2）---- */

test('十二耳相：fixture 上是「全」（听完率 97%），修饰词按超出量取前两个「晨」「循」；表里 12 行各带 value / of / threshold / hit；猎在记录始于窗口内时量不出', async (t) => {
  const { history, cleanup } = await setup(LINES); t.after(cleanup)
  const sign = (await history.report({ now: NOW })).cards.find((c) => c.kind === 'sign')
  assert.equal(sign.key, 'whole'); assert.equal(sign.char, '全'); assert.equal(sign.near, false)
  assert.equal(sign.value, 0.973); assert.equal(sign.threshold, 0.9)
  assert.deepEqual(sign.modifiers.map((m) => [m.key, m.char, m.value]), [['dawn', '晨', 0.622], ['loop', '循', 0.351]], '命中的还有专（0.351 ≥ 0.3）但超出量最小，挤不进前两')
  assert.deepEqual(sign.table.map((x) => x.key), EAR_SIGNS.map((x) => x.key), '表序 = 设计稿 §3.2 的表序')
  const row = (k) => sign.table.find((x) => x.key === k)
  assert.deepEqual(row('focus'), { key: 'focus', char: '专', value: 0.351, of: 37, threshold: 0.3, eligible: true, hit: true, excess: 0.073 })
  assert.deepEqual(row('hunt'), { key: 'hunt', char: '猎', value: 1, of: 37, threshold: 0.5, eligible: false, hit: false, excess: null }, '记录从 12-01 才开始（窗口内）→ 首听是采集产物，不量')
  assert.deepEqual(row('collect'), { key: 'collect', char: '集', value: 0, of: 0, threshold: 3, eligible: true, hit: false, excess: -1 }, '曲库里没有 ≥3 首的专辑')
  assert.equal(row('streak').value, 12); assert.equal(row('streak').of, 357)
  assert.equal(row('range').eligible, false, '没有标签缓存就不判「广」')
  assert.equal(row('return').value, 0)
})

test('耳相选法：并列按表序（夜在晨前）；一个都没命中 → 取离门槛最近的并标 near；播放不足 30 次 → null', () => {
  const mk = ({ plays, listened, earlySkips, songs, topSong, topArtist, hours, daily, firstTs }) => {
    const grid = Array.from({ length: 7 }, () => new Array(24).fill(0))
    for (const [h, n] of Object.entries(hours)) grid[0][h] = n
    const stats = { fromTs: at(2026, 1, 1), toTs: at(2026, 2, 1), from: '2026-01-01', to: '2026-01-31', range: 'all', days: 31, firstTs,
      totals: { plays, listened, earlySkips, songs }, hourGrid: grid, daily: daily.map((n) => ({ plays: n })),
      topSongs: [{ title: 't', artist: 'a', plays: topSong }], topArtists: [{ name: 'a', plays: topArtist }] }
    return { stats, win: [], plays: [], library: null }
  }
  /* 夜 12/40 = 晨 12/40 = 30%：都命中、超出量都是 0 → 表序取夜 */
  const tie = earSign(mk({ plays: 40, listened: 20, earlySkips: 0, songs: 10, topSong: 2, topArtist: 10, hours: { 2: 12, 8: 12, 14: 16 }, daily: new Array(10).fill(4), firstTs: at(2026, 1, 5) }))
  assert.equal(tie.key, 'night'); assert.equal(tie.near, false)
  assert.deepEqual(tie.modifiers.map((m) => m.key), ['dawn'])
  /* 都没命中：全 75%/90% = 0.83 最近 → near */
  const near = earSign(mk({ plays: 40, listened: 30, earlySkips: 5, songs: 20, topSong: 3, topArtist: 8, hours: { 2: 4, 8: 6, 14: 30 }, daily: new Array(8).fill(5), firstTs: at(2026, 1, 5) }))
  assert.equal(near.key, 'whole'); assert.equal(near.near, true); assert.deepEqual(near.modifiers, [])
  /* 修饰词最多两个：全 100%、游 100%、恒 31 天、专 100% 同时命中 → 全（excess 1，表序最前），修饰词按表序取两个 */
  const many = earSign(mk({ plays: 40, listened: 40, earlySkips: 0, songs: 40, topSong: 2, topArtist: 40, hours: { 14: 40 }, daily: new Array(31).fill(1), firstTs: at(2026, 1, 5) }))
  assert.equal(many.key, 'whole')
  assert.deepEqual(many.modifiers.map((m) => m.key), ['streak', 'roam'], '恒 / 游 / 专 都 excess 1 → 按表序：恒 游 专 → 取前两个')
  /* 不足 30 次：null */
  assert.equal(earSign(mk({ plays: 29, listened: 29, earlySkips: 0, songs: 29, topSong: 1, topArtist: 1, hours: { 14: 29 }, daily: [29], firstTs: null })), null)
  assert.equal(earSign({ stats: {} }), null)
})

test('猎 / 返：窗口前有 ≥30 天记录才量首听；隔 ≥30 天再听的歌算重逢（占去重歌曲的比例）', async (t) => {
  const lines = []
  for (let i = 0; i < 10; i++) lines.push(play('a', '甲', '歌一', at(2026, 10, 1 + i, 9))) /* 10-01 ~ 10-10：窗口之前 */
  for (let i = 0; i < 10; i++) lines.push(play('a', '甲', '歌一', at(2026, 12, 1, 8 + i), { completion: 0.5 })) /* 12-01 再听：与 10-10 隔 52 天 → 重逢，不算首听 */
  for (let i = 0; i < 20; i++) lines.push(play('bcd'[i % 3], '乙丙丁'[i % 3], '新歌' + (i % 3), at(2026, 12, 2, 14, i))) /* 3 首新歌 → 首听 20 次 */
  const { history, cleanup } = await setup(lines); t.after(cleanup)
  /* 近 30 天 = 11-24 ~ 12-23：窗口里 30 次（歌一 ×10 + 新歌 ×20） */
  const r = await history.report({ range: '30d', now: NOW })
  const sign = r.cards.find((c) => c.kind === 'sign')
  const row = (k) => sign.table.find((x) => x.key === k)
  assert.equal(r.meta.plays, 30)
  assert.equal(row('hunt').eligible, true, '10-01 起有记录，窗口 11-24 起：前置 54 天 ≥ 30')
  assert.deepEqual([row('hunt').value, row('hunt').hit], [0.667, true])
  assert.deepEqual([row('return').value, row('return').of], [0.25, 4], '窗口里 4 首歌：歌一重逢 1 / 4')
  assert.equal(sign.key, 'hunt', '猎 0.667（excess 0.33）压过循 0.333（excess 0.11）')
  assert.deepEqual(sign.modifiers.map((m) => m.key), ['loop', 'focus'])
  /* 把记录起点挪进窗口内（10 月那批删掉）→ 猎量不出 */
  const { history: h2, cleanup: c2 } = await setup(lines.slice(10)); t.after(c2)
  assert.equal((await h2.report({ range: '30d', now: NOW })).cards.find((c) => c.kind === 'sign').table.find((x) => x.key === 'hunt').eligible, false)
})

test('集 / 广：≥3 首的专辑听过 ≥60% 才算一张（2 首的不算）；广只数有缓存标签的歌手、覆盖的大类数；不足 3 位有标签就不判', () => {
  const tracks = []
  const album = (name, n) => { for (let i = 0; i < n; i++) tracks.push({ id: name + i, artist: '甲', album: name }) }
  album('大碟', 3); album('小碟', 2); album('冷门', 4)
  const library = { getRecord: () => null, snapshot: () => ({ tracks }) }
  const ev = (trackId, artist, ts) => ({ trackId, artist, title: trackId, timestamp: ts, startedAt: ts, completion: 1 })
  const win = [ev('大碟0', '甲', 1), ev('大碟1', '甲', 2), ev('小碟0', '甲', 3), ev('小碟1', '甲', 4), ev('冷门0', '甲', 5), ev('冷门1', '甲', 6)]
  const stats = { fromTs: 0, toTs: 100, firstTs: 0, totals: { plays: 6, songs: 6, listened: 6, earlySkips: 0 }, hourGrid: [], daily: [], topSongs: [], topArtists: [] }
  const tags = new Map([['甲', ['Rock', 'seen live']]])
  const table = earSignTable({ stats, win, plays: win, library, artistTags: tags })
  const row = (k) => table.find((x) => x.key === k)
  assert.deepEqual([row('collect').value, row('collect').of, row('collect').hit], [1, 2, false], '大碟 2/3 = 67% ✓、冷门 2/4 = 50% ✗；合格专辑 2 张（小碟只有 2 首不算）')
  assert.deepEqual([row('range').value, row('range').tagged ?? row('range').of, row('range').eligible], [1, 1, false], '只有 1 位歌手有标签 → 量不出；rock 算一个大类，seen live 不算')
  const five = ['甲', '乙', '丙', '丁', '戊'].map((a, i) => ev('x' + i, a, i))
  const four = earSignTable({ stats: { ...stats, totals: { ...stats.totals, plays: 5 } }, win: five, plays: five, library, artistTags: new Map([['甲', ['pop']], ['乙', ['rock']], ['丙', ['jazz']], ['丁', ['folk']], ['戊', [' Mandopop ']]]) })
  const r4 = four.find((x) => x.key === 'range')
  assert.deepEqual([r4.value, r4.of, r4.eligible, r4.hit], [4, 5, true, true], '5 位有标签、4 个大类（mandopop 不是大类）→ 命中')
})

test('firstHeardBySong：每首歌取最早的开始时刻；没有 startedAt 的退回上报时刻；一个时间都没有的跳过', () => {
  const first = firstHeardBySong([
    { artist: '甲', title: 'A', startedAt: 300, timestamp: 400 },
    { artist: '甲', title: 'A', timestamp: 100 },
    { artist: '甲', title: 'A', startedAt: 200, timestamp: 250 },
    { artist: '甲', title: 'B' },
    { artist: '乙', title: 'A', startedAt: 50 },
  ])
  assert.deepEqual([...first], [['甲::a', 100], ['乙::a', 50]], 'normalizeZh 把拉丁字母小写')
})

test('年度歌手跳过「未知歌手」：没标签的文件按未知歌手入库，不能当年度歌手，候选项里也不出现', async (t) => {
  const lines = []
  for (let i = 0; i < 15; i++) lines.push(play('a', '未知歌手', '文件' + i, at(2026, 12, 1, 8, i)))
  for (let i = 0; i < 8; i++) lines.push(play('b', '乙', '歌二', at(2026, 12, 2, 9, i)))
  for (let i = 0; i < 7; i++) lines.push(play('c', '丙', '歌三', at(2026, 12, 3, 10, i)))
  const { history, cleanup } = await setup(lines); t.after(cleanup)
  const artist = (await history.report({ range: 'all', now: NOW })).cards.find((c) => c.kind === 'artist')
  assert.equal(artist.answer, '乙'); assert.equal(artist.plays, 8)
  assert.deepEqual([...artist.candidates].sort(), ['丙', '乙'])
})

test('范围与 kind：range=all 同一份故事；week 是 3 卡子集、默认 7d；kind / range 不认得的一律 EINVAL', async (t) => {
  const { history, cleanup } = await setup(LINES); t.after(cleanup)
  const all = await history.report({ range: 'all', kind: 'week', now: NOW })
  assert.equal(all.meta.range, 'all'); assert.equal(all.meta.kind, 'week')
  assert.deepEqual(all.cards.map((c) => c.kind), ['hours', 'artist', 'rhythm'])
  assert.equal(all.cards[0].seconds, 16350, 'all 与 ytd 同一份（记录都在今年）')
  const week = await history.report({ kind: 'week', now: NOW })
  assert.equal(week.meta.range, '7d', 'week 缺省近 7 天')
  assert.equal(week.thin, true, '近 7 天（12-17 ~ 12-23）没有播放')
  await assert.rejects(() => history.report({ kind: 'month', now: NOW }), (err) => err.code === 'EINVAL' && /kind/.test(err.message))
  await assert.rejects(() => history.report({ range: 'x', now: NOW }), (err) => err.code === 'EINVAL' && /range/.test(err.message))
  assert.throws(() => buildReport({ kind: 'bogus', stats: {}, plays: [] }), /kind/)
  assert.deepEqual(REPORT_KINDS, ['year', 'week'])
  assert.equal(REPORT_MIN_PLAYS, 30)
})

test('低数据态：窗口里播放不足 30 次不出薄报告——thin: true、cards 空，meta 仍带记录起点让客户端说清楚', async (t) => {
  const { history, cleanup } = await setup(LINES.slice(0, 29)); t.after(cleanup)
  const r = await history.report({ range: 'all', now: NOW })
  assert.equal(r.thin, true)
  assert.deepEqual(r.cards, [])
  assert.equal(r.meta.plays, 29)
  assert.equal(r.meta.since, '2026-12-01')
  const empty = await setup(null); t.after(empty.cleanup)
  const e = await empty.history.report({ now: NOW })
  assert.equal(e.thin, true); assert.equal(e.meta.plays, 0); assert.equal(e.meta.since, null); assert.equal(e.meta.firstTs, null)
  /* 刚好 30 次：出报告 */
  const edge = await setup(LINES.slice(0, 30)); t.after(edge.cleanup)
  assert.equal((await edge.history.report({ range: 'all', now: NOW })).thin, false)
})

test('listenTimeRank：按听完秒数排，同秒数按次数再按歌名；没时长的回退曲库；不在曲库的 trackId 为 null', () => {
  const library = { getRecord: (id) => ({ x: { meta: { duration: 100 } }, y: { meta: { duration: 50 } } })[id] || null }
  const ev = (trackId, artist, title, completion, durationSeconds) => ({ trackId, artist, title, completion, durationSeconds })
  const rank = listenTimeRank([
    ev('x', '甲', '歌一', 0.5), // 50 秒（时长回退曲库 100）
    ev('y', '乙', '歌二', 1, null), // 50 秒（回退 50）
    ev('y', '乙', '歌二', 1), // 再 50 → 100 秒
    ev('gone', '丙', '歌三', 1, 60), // 60 秒，不在曲库
    ev('x', '甲', '歌一', 0.5, 200), // 100 秒 → 歌一 150 秒
  ], library)
  assert.deepEqual(rank, [
    { key: '甲::歌一', title: '歌一', artist: '甲', trackId: 'x', seconds: 150, plays: 2 },
    { key: '乙::歌二', title: '歌二', artist: '乙', trackId: 'y', seconds: 100, plays: 2 },
    { key: '丙::歌三', title: '歌三', artist: '丙', trackId: null, seconds: 60, plays: 1 },
  ])
  /* 同秒数同次数：按歌名排 */
  const tie = listenTimeRank([ev('x', '甲', 'B', 1, 10), ev('x', '甲', 'A', 1, 10)], library)
  assert.deepEqual(tie.map((x) => x.title), ['A', 'B'])
  assert.deepEqual(listenTimeRank([], library), [])
})

test('craziestDay / libraryReach：峰值并列取最早、全零为 null；不在曲库的单列 online，拿不到曲库总数 pct 为 null', () => {
  assert.deepEqual(craziestDay([{ date: '2026-01-01', plays: 3 }, { date: '2026-01-02', plays: 5 }, { date: '2026-01-03', plays: 5 }]), { date: '2026-01-02', plays: 5 })
  assert.equal(craziestDay([{ date: '2026-01-01', plays: 0 }]), null)
  assert.equal(craziestDay([]), null)
  assert.equal(craziestDay(null), null)
  const library = { getRecord: (id) => (id === 'a' ? {} : null), snapshot: () => ({ tracks: [{}, {}, {}, {}] }) }
  const plays = [{ trackId: 'a' }, { trackId: 'a' }, { trackId: 'online:1' }, { trackId: 'gone' }, { trackId: 'online:1' }, { trackId: null }, {}]
  assert.deepEqual(libraryReach(plays, library), { played: 1, online: 2, total: 4, pct: 25 })
  assert.deepEqual(libraryReach(plays, { getRecord: () => null }), { played: 0, online: 3, total: 0, pct: null })
})

test('先猜后揭的候选：真第一名不总在头一个（散列顺序随盐变）', async (t) => {
  const { history, cleanup } = await setup(LINES); t.after(cleanup)
  const stats = await history.chartStats('all', { now: NOW })
  const all = (await history.readAll()).filter((e) => (e.type === undefined || e.type === 'play') && e.reason !== 'smoke-test')
  const positions = new Set()
  for (const salt of ['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01', '2026-05-01', '2026-06-01']) {
    const r = buildReport({ kind: 'year', now: NOW, library: { getRecord: () => null }, stats: { ...stats, from: salt }, plays: all })
    const c = r.cards.find((x) => x.kind === 'artist')
    assert.equal(c.answer, '甲'); assert.equal(c.candidates.length, 4)
    positions.add(c.candidates.indexOf('甲'))
  }
  assert.ok(positions.size > 1, `真第一名在候选里的位置该随盐变：${[...positions].join(',')}`)
  assert.ok(!positions.has(0) || positions.size > 1)
})

test('buildReport 直喂手造输入（纯函数、不要曲库）：每天开头都不同 → 开机仪式 null；峰值小时并列取更早的；播放最多与听完最久是同一首 → same；没有曲库就没有歌单卡', () => {
  /* 30 天、每天 1 次、30 首不同的歌；8 点和 9 点各 15 次 */
  const plays = []
  for (let i = 0; i < 30; i++) {
    const ts = at(2026, 1, 1 + i, i % 2 === 0 ? 8 : 9)
    plays.push({ trackId: 't' + i, artist: '歌手' + i, title: '歌' + i, timestamp: ts, startedAt: ts, completion: 1, durationSeconds: 100 })
  }
  const grid = Array.from({ length: 7 }, () => new Array(24).fill(0))
  for (const e of plays) { const d = new Date(e.timestamp); grid[(d.getDay() + 6) % 7][d.getHours()]++ }
  const stats = {
    range: 'all', from: '2026-01-01', to: '2026-01-30', fromTs: at(2026, 1, 1, 0), toTs: at(2026, 1, 31, 0), days: 30, firstTs: plays[0].timestamp,
    totals: { plays: 30, seconds: 3000, songs: 30, artists: 30, listened: 30, earlySkips: 0 }, streak: { current: 0, longest: 30, activeDays: 30 },
    daily: plays.map((e) => { const d = new Date(e.timestamp); return { date: d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'), plays: 1 } }),
    hourGrid: grid,
    topSongs: [{ title: '歌0', artist: '歌手0', plays: 1, trackId: 't0' }],
    topArtists: [{ name: '歌手0', plays: 1 }, { name: '歌手1', plays: 1 }, { name: '歌手2', plays: 1 }, { name: '歌手3', plays: 1 }],
  }
  const r = buildReport({ kind: 'year', now: NOW, library: { getRecord: () => null }, stats, plays })
  assert.equal(r.thin, false)
  assert.deepEqual(r.cards.map((c) => c.kind), YEAR_KINDS.filter((k) => k !== 'playlist'))
  const card = (k) => r.cards.find((c) => c.kind === k)
  assert.equal(card('streak').opener, null, '没有哪首歌开过两天的头')
  assert.equal(card('rhythm').peakHour, 8, '8 点与 9 点并列 → 取更早的')
  assert.equal(card('rhythm').peakPlays, 15)
  assert.equal(card('song').same, true, '按次数与按秒数都是歌0')
  assert.equal(card('song').byTime.seconds, 100)
  assert.deepEqual(card('reach'), { kind: 'reach', played: 0, online: 30, total: 0, pct: null })
  assert.deepEqual(card('cover').covers, [])
  assert.equal(card('dayslice').date, '2026-01-01')
  assert.deepEqual([...card('artist').candidates].sort(), ['歌手0', '歌手1', '歌手2', '歌手3'], '四个候选（顺序散列）')
  assert.equal(new Set(card('artist').candidates).size, 4)
})
