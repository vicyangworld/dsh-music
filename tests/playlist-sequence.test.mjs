import assert from 'node:assert/strict'
import { test } from 'node:test'
import { orderTracks, loveScore, freshness, scoreCandidate, describeCandidate, exploreEveryOf } from '../bundle/host/reco/sequence.js'

const track = (id, artist, extra = {}) => ({ id, artist, title: '歌 ' + id, album: '专辑 ' + artist, durationMs: 240000, affinity: 'core', score: 0.5, ...extra })

test('开头 leadCount 首放 core 里分数最高的曲目，且互相不同歌手', () => {
  const r = orderTracks([
    track('a', 'A', { score: 0.6 }), track('a2', 'A', { score: 0.9 }),
    track('b', 'B', { score: 0.8 }), track('c', 'C', { score: 0.4 }),
  ], { targetMs: 60 * 60000, leadCount: 2 })
  assert.deepEqual(r.items.slice(0, 2).map((x) => x.id), ['a2', 'b'])
  assert.equal(r.items[0].position, 0)
  assert.equal(r.items[1].position, 1)
})

test('同歌手不连排、每歌手上限 maxPerArtist、同专辑不连排', () => {
  const c = []
  for (let i = 0; i < 6; i++) c.push(track('a' + i, 'A', { score: 0.9 - i * 0.01 }))
  for (let i = 0; i < 3; i++) c.push(track('b' + i, 'B' + i, { album: '合集', score: 0.5 }))
  for (let i = 0; i < 4; i++) c.push(track('d' + i, 'D' + i, { score: 0.7 }))
  const r = orderTracks(c, { targetMs: 24 * 60000, maxPerArtist: 2, leadCount: 2 })
  assert.equal(r.items.length, 6)
  const artists = r.items.map((x) => x.artist)
  for (let i = 1; i < artists.length; i++) {
    assert.notEqual(artists[i], artists[i - 1], '不能同歌手连排: ' + artists.join(','))
    assert.ok(!(r.items[i].album === '合集' && r.items[i - 1].album === '合集'), '同专辑不连排: ' + r.items.map((x) => x.album).join(','))
  }
  assert.equal(artists.filter((a) => a === 'A').length, 2)
  assert.equal(r.dropped, 13 - 6)
  assert.equal(r.truncated, true)
  // 上限：A 的 6 首全在同一池里也只出 2 首
  const only = orderTracks(c.filter((x) => x.artist === 'A'), { targetMs: 60 * 60000, maxPerArtist: 2 })
  assert.equal(only.items.length, 2)
  assert.equal(only.dropped, 4)
})

test('探索位按 exploreEvery 交错插入，不扎堆', () => {
  const c = []
  for (let i = 0; i < 9; i++) c.push(track('c' + i, 'C' + i, { score: 0.8 }))
  for (let i = 0; i < 3; i++) c.push(track('e' + i, 'E' + i, { affinity: 'explore', score: 0.3 }))
  const r = orderTracks(c, { targetMs: 60 * 60000, leadCount: 2, exploreEvery: 3 })
  const pos = r.items.map((x, i) => (x.affinity === 'explore' ? i : -1)).filter((i) => i >= 0)
  assert.equal(pos.length, 3)
  assert.ok(pos[0] >= 2 && pos[0] <= 3, '第一个探索位在第 3-4 位: ' + pos)
  for (let i = 1; i < pos.length; i++) assert.ok(pos[i] - pos[i - 1] >= 2, '探索位之间至少隔 1 首 core: ' + pos)
  assert.deepEqual(r.counts, { core: 9, explore: 3 })
})

test('按时长截断：最后一首允许超出；候选不够时 truncated=false', () => {
  const c = []
  for (let i = 0; i < 10; i++) c.push(track('t' + i, 'T' + i, { durationMs: 5 * 60000 }))
  const r = orderTracks(c, { targetMs: 32 * 60000, leadCount: 1 })
  assert.equal(r.items.length, 7) // 6 首 = 30 分 < 32，第 7 首超出后停
  assert.equal(r.totalMs, 35 * 60000)
  assert.equal(r.truncated, true)
  const r2 = orderTracks(c.slice(0, 3), { targetMs: 60 * 60000 })
  assert.equal(r2.items.length, 3)
  assert.equal(r2.truncated, false)
})

test('被连排规则挡下的候选在时长有余量时放宽补回（歌手上限不放宽）', () => {
  // 只有两位歌手各 4 首、maxPerArtist=4：交错排完后若时长还有余量不会再凭空补，但 dropped 应为 0
  const c = []
  for (let i = 0; i < 4; i++) c.push(track('a' + i, 'A'), track('b' + i, 'B'))
  const r = orderTracks(c, { targetMs: 10 * 60000, maxPerArtist: 4, leadCount: 1 }) // 只放得下 ~3 首
  assert.ok(r.items.length >= 3 && r.items.length <= 4)
  const full = orderTracks(c, { targetMs: 60 * 60000, maxPerArtist: 4, leadCount: 1 })
  assert.equal(full.items.length, 8)
  assert.equal(full.dropped, 0)
  const artists = full.items.map((x) => x.artist)
  for (let i = 1; i < artists.length; i++) assert.notEqual(artists[i], artists[i - 1])
})

test('去重：同 id 或同歌手+标题只保留一条；没有标题的丢弃', () => {
  const r = orderTracks([track('x', 'A'), track('x', 'A'), { id: 'y', artist: 'B' }, track('z', 'C', { title: 'same' }), { id: 'z2', artist: 'C', title: 'same' }])
  assert.deepEqual(r.items.map((x) => x.id), ['x', 'z'])
})

test('喜爱分 / 新鲜度 / 综合分 / 理由', () => {
  assert.equal(loveScore({}), 0.35)
  assert.equal(loveScore({ liked: true }), 0.55)
  const hot = loveScore({ plays: 30, avgCompletion: 1, skippedRate: 0 })
  assert.ok(hot > 0.99 && hot <= 1)
  const skipped = loveScore({ plays: 5, avgCompletion: 0.2, skippedRate: 1 })
  assert.ok(skipped < 0.2)
  assert.equal(freshness(null), 1)
  assert.equal(freshness(Date.now()), 0)
  assert.ok(Math.abs(freshness(Date.now() - 15 * 86400000) - 0.5) < 0.02)
  const s = scoreCandidate({ plays: 10, avgCompletion: 0.9, lastPlayedAt: Date.now(), liked: true })
  assert.ok(s > 0.7 && s <= 1)
  const reason = describeCandidate({ plays: 5, avgCompletion: 0.92, skippedRate: 0, lastPlayedAt: Date.now() - 100 * 86400000 }, { liked: true, matched: ['爵士'] })
  assert.ok(reason.includes('匹配「爵士」') && reason.includes('♥ 你喜欢') && reason.includes('完播 92%'))
  assert.ok(describeCandidate({ plays: 0 }, { exploreTag: 'rock' }).includes('探索 · rock'))
  assert.ok(describeCandidate({ plays: 3, avgCompletion: 1, skippedRate: 0, lastPlayedAt: Date.now() - 10 * 86400000 }).includes('10 天没听'))
  assert.equal(describeCandidate({ plays: 0 }), '还没听过')
})

test('exploreEveryOf：比例 → 间隔', () => {
  assert.equal(exploreEveryOf(0), Infinity)
  assert.equal(exploreEveryOf(0.25), 4)
  assert.equal(exploreEveryOf(0.5), 2)
  assert.equal(exploreEveryOf(0.9), 2)
})
