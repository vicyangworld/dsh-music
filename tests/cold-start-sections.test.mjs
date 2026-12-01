/* 0.8.11 冷启动修复：首装（无播放历史、无本地曲库、无口味）时歌手栏/新歌栏不再 0 位/0 首。
 *  ① 歌手栏：无种子歌手 → buildArtistList 收到 fallbackTags（= COLD_START_TAGS；口味里选了的流派排最前）
 *  ② 新歌栏：无任何流派 → buildNewCandidates 收到 COLD_START_TAGS + perTag:2（一批覆盖多个流派）；
 *     没有曲库也没有口味语言时默认华语补位（新歌榜被拉取）
 *  ③ 空栏目的当日快照：生成 <10 分钟 → 复用（防抖）；≥10 分钟 → 重算；today 永远复用
 *  ④ 老用户（有种子歌手）：fallbackTags 为 []、无 perTag、payload.coldStart=false —— 行为不变
 * 运行：node --test tests/cold-start-sections.test.mjs（不打真网：discover/verifier/platforms 全部打桩） */
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { COLD_START_TAGS } from '../bundle/host/reco/discover.js'

const bundle = process.env.DSH_MUSIC_TEST_BUNDLE
  ? pathToFileURL(join(process.env.DSH_MUSIC_TEST_BUNDLE, 'host/reco/index.js'))
  : new URL('../bundle/host/reco/index.js', import.meta.url)
const { createReco } = await import(bundle.href)

const now = new Date(2026, 11, 1, 12).getTime()
const verification = { source: 'musicbrainz', url: 'https://musicbrainz.org/recording/test', verifiedAt: now }
const todayItems = Array.from({ length: 6 }, (_, i) => ({ title: `Explore ${i}`, artist: 'Explore Artist', category: 'explore', verification }))
const artistObj = (name) => ({ id: `mbid-${name}`, name, genreHint: 'pop', similar: [], reason: 'r', verification })
const cand = (i) => ({ artist: 'Cold Artist', title: `New ${i}`, durationMs: 200000, recordingMbid: `r${i}`, album: 'A', releaseDate: '2026-11-20', releaseType: 'Album' })

async function harness(t, { recent = [], library = [], taste, daily = null, netease = null } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-cold-start-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  await mkdir(join(dataDir, 'cache/reco'), { recursive: true })
  if (daily) await writeFile(join(dataDir, 'cache/reco/sections-daily.json'), JSON.stringify(daily))
  // today 栏：预置一批当日 bootstrap 批次 → computeTodayColumn 直接复用，不碰 pools/MB
  await writeFile(join(dataDir, 'reco-history.json'), JSON.stringify([{ items: todayItems, generatedAt: now, bootstrap: true }]))
  const calls = { artistList: [], newCandidates: [], chart: 0, findArtist: [] }
  const reco = createReco({
    history: { read: async () => ({ events: recent }) },
    library: { snapshot: () => ({ tracks: library }), getRecord: () => null, ensureScanned: async () => {} },
    storage: { dataDir },
    discover: {
      findArtist: async (name) => { calls.findArtist.push(name); return { mbid: `m-${name}`, name, tags: ['jazz'] } },
      buildArtistList: async (args) => { calls.artistList.push(args); return { artists: args.fallbackTags.length ? [artistObj('Pop One'), artistObj('Rock Two')] : [], cursor: (args.cursor ?? 0) + 1, coldStart: !args.seedArtists.length } },
      buildNewCandidates: async (args) => { calls.newCandidates.push(args); return args.tasteGenres.length ? Array.from({ length: 6 }, (_, i) => cand(i)) : [] },
    },
    verifier: {
      verify: async () => ({ verification }),
      verifyRecording: async () => ({ verification }),
      verifyPlatform: async ({ artist, title }) => ({ verification: { ...verification, source: 'netease', url: 'https://music.163.com/song?id=1' }, artist, title }),
    },
    images: { coverUrl: async () => null, artistImages: async (names) => new Map(names.map((n) => [n, { thumbnail: `img:${n}` }])) },
    platforms: { netease: netease ?? { newReleases: async () => [] } },
    now: () => now,
  })
  return { reco, calls }
}

test('fresh install: artist column gets COLD_START_TAGS fallback and new column gets cold-start genres with perTag 2 + Chinese chart fill', async (t) => {
  let chartCalls = 0
  const { reco, calls } = await harness(t, {
    netease: { newReleases: async ({ limit }) => { chartCalls++; assert.equal(limit, 100); return [] } },
  })
  const res = await reco.sections()
  assert.equal(res.coldStart, true, 'payload marks cold start')
  assert.equal(res.artist.length, 2, 'artist column filled from fallback tags')
  assert.deepEqual(calls.artistList[0].fallbackTags, COLD_START_TAGS, 'artist fallback = full cold-start tag table')
  assert.deepEqual(calls.artistList[0].seedArtists, [])
  assert.deepEqual(calls.newCandidates[0].tasteGenres, COLD_START_TAGS, 'new column falls back to the cold-start tag table')
  assert.equal(calls.newCandidates[0].perTag, 2, 'cold start spreads the batch over several genres')
  assert.equal(chartCalls, 1, 'no library + no taste language → Chinese new-release chart is consulted (cnTarget=6)')
  assert.deepEqual(res.today, todayItems, 'today column reused from bootstrap batch')
  assert.equal(res.fromCache.artist, false)
  assert.equal(res.fromCache.new, false)
})

test('fresh install with explicit taste genres: user genres come first; new column uses only the explicit genres (no perTag override)', async (t) => {
  const taste = { genres: ['Jazz ', 'Bossa'], languages: ['English'] }
  const { reco, calls } = await harness(t, { taste })
  const res = await reco.sections({ taste })
  assert.equal(res.coldStart, true)
  assert.deepEqual(calls.artistList[0].fallbackTags.slice(0, 2), ['jazz', 'bossa'], 'taste genres normalized and placed before the fallback table')
  assert.ok(calls.artistList[0].fallbackTags.length >= COLD_START_TAGS.length)
  assert.deepEqual(calls.newCandidates[0].tasteGenres, ['jazz', 'bossa'])
  assert.equal(calls.newCandidates[0].perTag, undefined, 'explicit genres → normal per-tag sampling')
})

test('empty-column daily snapshot is reused within 10 minutes (fromCache=false) and recomputed afterwards', async (t) => {
  const freshDaily = {
    date: '2026-12-01', generatedAt: now - 2 * 60_000, coldStart: true,
    today: { items: todayItems, generatedAt: now - 2 * 60_000 }, artist: { items: [], generatedAt: now - 2 * 60_000 }, new: { items: [], generatedAt: now - 2 * 60_000 },
  }
  {
    const { reco, calls } = await harness(t, { daily: freshDaily })
    const res = await reco.sections()
    assert.equal(calls.artistList.length, 0, 'just-generated empty columns are not hammered')
    assert.equal(calls.newCandidates.length, 0)
    assert.equal(res.artist.length, 0)
    assert.equal(res.fromCache.artist, false, 'an empty column is never reported as a cache hit')
    assert.equal(res.coldStart, true, 'coldStart carried over from the snapshot')
  }
  {
    const staleDaily = { ...freshDaily, generatedAt: now - 11 * 60_000, artist: { items: [], generatedAt: now - 11 * 60_000 }, new: { items: [], generatedAt: now - 11 * 60_000 } }
    const { reco, calls } = await harness(t, { daily: staleDaily })
    const res = await reco.sections()
    assert.equal(calls.artistList.length, 1, 'stale empty artist column → recomputed')
    assert.ok(calls.newCandidates.length >= 1, 'stale empty new column → recomputed (tier loop may call discover more than once)')
    assert.equal(calls.newCandidates.at(-1).perTag, 2)
    assert.equal(res.artist.length, 2, 'and now filled')
    assert.equal(res.fromCache.today, true, 'today column still reused')
  }
})

test('a snapshot with filled columns is reused regardless of age (no recompute)', async (t) => {
  const filled = { items: [artistObj('X')], generatedAt: now - 5 * 3600_000 }
  const { reco, calls } = await harness(t, {
    daily: { date: '2026-12-01', generatedAt: now - 5 * 3600_000, today: { items: todayItems, generatedAt: now - 5 * 3600_000 }, artist: filled, new: { items: [cand(1)], generatedAt: now - 5 * 3600_000 } },
  })
  const res = await reco.sections()
  assert.equal(calls.artistList.length + calls.newCandidates.length, 0)
  assert.deepEqual(res.fromCache, { today: true, artist: true, new: true })
})

test('returning user with seed artists: no fallback tags, no perTag, coldStart=false (behaviour unchanged)', async (t) => {
  const library = Array.from({ length: 8 }, (_, i) => ({ id: `t${i}`, artist: 'Seed A', title: `Song ${i}` }))
  const { reco, calls } = await harness(t, { library })
  const res = await reco.sections()
  assert.equal(res.coldStart, false)
  assert.deepEqual(calls.artistList[0].seedArtists, ['Seed A'])
  assert.deepEqual(calls.artistList[0].fallbackTags, [])
  assert.equal(calls.newCandidates[0].perTag, undefined)
  assert.ok(calls.newCandidates[0].tasteGenres.length > 0, 'profile genres from seed artist tags still feed the new column')
})

test('refresh axis on cold start keeps using the fallback (换一批 gets new faces each time)', async (t) => {
  const { reco, calls } = await harness(t, {})
  await reco.sections()
  const res = await reco.refreshSections('artist')
  assert.equal(res.coldStart, true)
  assert.equal(calls.artistList.length, 2)
  assert.deepEqual(calls.artistList[1].fallbackTags, COLD_START_TAGS)
  assert.equal(calls.artistList[1].cursor, calls.artistList[0].cursor + 1, 'cursor advanced by the previous call')
})
