/** 四十二期（高粘玩法一期）· 那年今日：GET /api/history/memories 背后的 memories()。
 *  口径：只算真实播放；按 startedAt 的本地日历找「N 年前的今天」「1 / 6 个月前的今天」；同天同歌合并；每组最多 3 首；不在曲库的 trackId 置 null。 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appendFile, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHistory } from '../bundle/host/history.js'

/* 固定「现在」：2026-12-23 10:00（本地时间）。 */
const at = (y, m, d, h = 10, min = 0) => new Date(y, m - 1, d, h, min).getTime()
const NOW = at(2026, 12, 23, 10)
const play = (trackId, artist, title, ts, extra = {}) =>
  JSON.stringify({ trackId, artist, title, timestamp: ts, startedAt: ts, completion: 1, skipped: false, reason: 'ended', durationSeconds: 200, ...extra })
const LINES = [
  /* 一年前的今天（2025-12-23）：歌一两次（第二次只听了一半）、歌二一次；歌二是没在曲库的在线曲，带封面快照 */
  play('a', '甲', '歌一', at(2025, 12, 23, 20)), play('a', '甲', '歌一', at(2025, 12, 23, 22), { completion: 0.5 }),
  play('online:x', '乙', '歌二', at(2025, 12, 23, 21), { origin: 'online', coverUrl: 'https://img.example/b.jpg' }),
  /* 旧记录没有 startedAt：按「上报时刻 − 已听时长」回推，仍是那一天 */
  JSON.stringify({ trackId: 'c', artist: '丙', title: '歌三', timestamp: at(2025, 12, 23, 23, 30), completion: 0.5, skipped: false, reason: 'ended', durationSeconds: 200 }),
  /* 两年前、四年前（四年前超出 MEMORY_YEARS=3，不该出现） */
  play('d', '丁', '歌四', at(2024, 12, 23, 9)), play('d', '丁', '歌四', at(2022, 12, 23, 9)),
  /* 一个月前、半年前的今天；三个月前不在名单里 */
  play('e', '戊', '歌五', at(2026, 11, 23, 8)), play('f', '己', '歌六', at(2026, 6, 23, 8)), play('a', '甲', '歌一', at(2026, 9, 23, 8)),
  /* 今天、差一天的、口味事件、冒烟测试写进来的：都不算 */
  play('g', '庚', '歌七', at(2026, 12, 23, 9)), play('a', '甲', '歌一', at(2025, 12, 22, 20)),
  JSON.stringify({ type: 'dislike', artist: '辛', title: '歌八', timestamp: at(2025, 12, 23), reason: 'dislike' }),
  play('h', '壬', '歌九', at(2025, 12, 23, 7), { reason: 'smoke-test' }),
]

async function setup(lines) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dshm-memories-'))
  const records = new Map()
  for (const id of ['a', 'c', 'd', 'e', 'f', 'g']) records.set(id, { id, meta: { artist: 'x', title: 'x', duration: 200 } })
  if (lines) await writeFile(join(dataDir, 'history.jsonl'), lines.join('\n') + '\n')
  const history = createHistory({ storage: { dataDir }, library: { getRecord: (id) => records.get(id) || null }, io: { appendFile, readFile, stat } })
  return { history, cleanup: () => rm(dataDir, { recursive: true, force: true }) }
}

test('那年今日：按本地日历分组（年前 → 月前，由近到远），同天同歌合并，每组最多 3 首、听完的排前面', async (t) => {
  const { history, cleanup } = await setup(LINES); t.after(cleanup)
  const r = await history.memories({ now: NOW })
  assert.equal(r.today, '2026-12-23')
  assert.deepEqual(r.groups.map((g) => [g.kind, g.ago, g.date]), [['year', 1, '2025-12-23'], ['year', 2, '2024-12-23'], ['month', 1, '2026-11-23'], ['month', 6, '2026-06-23']])
  const y1 = r.groups[0]
  assert.equal(y1.songs, 3, '歌一 / 歌二 / 歌三 去重 3 首')
  assert.equal(y1.plays, 4, '歌一两次 + 歌二 + 歌三')
  assert.deepEqual(y1.items.map((it) => [it.title, it.plays, it.completion]), [['歌一', 2, 1], ['歌二', 1, 1], ['歌三', 1, 0.5]], '听完的排前面；合并后 completion 取最高')
  assert.equal(y1.items[0].startedAt, at(2025, 12, 23, 22), '合并后 startedAt 取最近一次')
  assert.equal(y1.items[1].coverUrl, 'https://img.example/b.jpg', '在线曲的封面快照带回来')
  assert.equal(y1.items[1].trackId, null, '不在曲库的在线曲：trackId 置 null（客户端按不可播处理）')
  assert.equal(y1.items[2].startedAt, at(2025, 12, 23, 23, 30) - 100000, '旧记录按已听时长回推开始时刻')
  assert.equal(r.groups[2].items[0].title, '歌五')
  assert.equal(r.groups[3].items[0].title, '歌六')
  /* 每组上限可调：给 2 首时 items 只有 2 条，songs 仍是当天去重总数 */
  const two = await history.memories({ now: NOW, perGroup: 2 })
  assert.equal(two.groups[0].items.length, 2)
  assert.equal(two.groups[0].songs, 3)
})

test('那年今日：今天的、差一天的、口味事件、smoke-test 都不算；没有记录时 groups 为空；封面地址不合法就丢掉', async (t) => {
  const { history, cleanup } = await setup(LINES); t.after(cleanup)
  const r = await history.memories({ now: NOW })
  const titles = r.groups.flatMap((g) => g.items.map((it) => it.title))
  for (const name of ['歌七', '歌九', '歌八']) assert.ok(!titles.includes(name), name + ' 不该出现')
  assert.ok(!r.groups.some((g) => g.ago === 4), '四年前的超出回看范围')
  assert.ok(!r.groups.some((g) => g.kind === 'month' && g.ago === 3), '三个月前不在名单里')
  /* 2025-12-22 那条不该混进一年前那组 */
  assert.equal(r.groups[0].plays, 4)
  const empty = await setup(null); t.after(empty.cleanup)
  assert.deepEqual(await empty.history.memories({ now: NOW }), { today: '2026-12-23', groups: [] })
  /* 跨年：把「现在」挪到 2027-01-23，一个月前 = 2026-12-23 → 没有播放（那天只有口味事件 / smoke-test）；一年前 = 2026-01-23 也没有 */
  const next = await empty.history.memories({ now: at(2027, 1, 23) })
  assert.equal(next.today, '2027-01-23')
  assert.deepEqual(next.groups, [])
  /* 在线曲的封面地址不是 http(s) 的一律丢掉 */
  const bad = await setup([play('online:y', '乙', '坏封面', at(2025, 12, 23, 9), { origin: 'online', coverUrl: 'javascript:alert(1)' })]); t.after(bad.cleanup)
  assert.equal((await bad.history.memories({ now: NOW })).groups[0].items[0].coverUrl, null)
})
