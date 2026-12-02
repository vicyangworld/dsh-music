import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { normKey } from '../bundle/host/reco/quota.js'

const bundle = process.env.DSH_MUSIC_TEST_BUNDLE
  ? pathToFileURL(join(process.env.DSH_MUSIC_TEST_BUNDLE, 'host/reco/index.js'))
  : new URL('../bundle/host/reco/index.js', import.meta.url)
const { createReco, registerRecoRoutes } = await import(bundle.href)

const now = new Date(2026, 10, 29, 12).getTime()
const previousAt = now - 60_000
const verification = { source: 'musicbrainz', url: 'https://musicbrainz.org/recording/test', verifiedAt: previousAt }
const track = (title, artist = 'Test Artist') => ({ artist, title, category: 'new', verification })
const fresh = Array.from({ length: 12 }, (_, i) => ({ artist: 'Fresh Artist', title: `Fresh ${i}` }))
const old = track('Keep me')
const endpoint = '/dsh-music/api/reco/sections'

async function run(t, {
  previous = [old], matches = [], dislikes = {}, library = [], recent = [],
  today = [{ title: 'Today only', artist: 'Today Artist' }], excluded = [], date = '2026-11-29',
  taste = undefined, findArtist = async () => null,
} = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-new-releases-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  const daily = join(dataDir, 'cache/reco/sections-daily.json')
  await mkdir(join(dataDir, 'cache/reco'), { recursive: true })
  await writeFile(daily, JSON.stringify({
    date, generatedAt: previousAt, today: { items: today, generatedAt: previousAt },
    artist: { items: [], generatedAt: previousAt },
    new: { items: previous, generatedAt: previousAt },
  }))
  await writeFile(join(dataDir, 'reco-history.json'), JSON.stringify([{
    items: today, generatedAt: previousAt, bootstrap: true,
  }]))
  await writeFile(join(dataDir, 'likes.json'), JSON.stringify({ dislikes }))
  const state = { cursors: { new: 7 }, recentRecommended: excluded, recentNew: ['prior::batch'] }
  await writeFile(join(dataDir, 'reco-state.json'), JSON.stringify(state))
  let discoveryCalls = 0
  const verified = []
  const discoveryExclusions = []
  const newArgs = []
  const routes = new Map()
  const reco = createReco({
    history: { read: async () => ({ events: recent }) },
    library: { snapshot: () => ({ tracks: library }) },
    storage: { dataDir },
    discover: {
      findArtist,
      buildArtistList: async () => ({ artists: [], cursor: 0 }),
      buildNewCandidates: async (args) => {
        discoveryCalls++
        discoveryExclusions.push(new Set(args.extraKeys))
        newArgs.push(args)
        return fresh
      },
    },
    verifier: { verify: async ({ title }) => {
      verified.push(title)
      return matches.includes(title) ? { verification } : null
    } },
    images: { coverUrl: async () => null, artistImages: async () => new Map() },
    now: () => now,
  })
  registerRecoRoutes({ register({ path, handler }) { routes.set(path, handler); return () => routes.delete(path) } }, { reco })
  const server = createServer((req, res) => routes.get(new URL(req.url, 'http://localhost').pathname)(req, res))
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve())))
  const url = `http://127.0.0.1:${server.address().port}${endpoint}`
  const refresh = await fetch(`${url}/refresh`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ axis: 'new', ...(taste ? { taste } : {}) }),
  })
  assert.equal(refresh.status, 200)
  const refreshed = await refresh.json()
  const warm = await fetch(url)
  assert.equal(warm.status, 200)
  const cached = await warm.json()
  return {
    refreshed, cached, discoveryCalls, discoveryExclusions, verified, state, today, newArgs,
    snapshot: JSON.parse(await readFile(daily, 'utf8')),
    savedState: JSON.parse(await readFile(join(dataDir, 'reco-state.json'), 'utf8')),
  }
}

test('zero verified matches keep the last eligible list through refresh, disk and the next GET', async (t) => {
  const r = await run(t)
  assert.deepEqual(r.refreshed.new, [old])
  assert.deepEqual(r.snapshot.new, { items: [old], generatedAt: previousAt })
  assert.deepEqual(r.cached.new, [old])
  assert.equal(r.cached.fromCache.new, true)
  assert.equal(r.refreshed.refreshed, 'new')
  assert.deepEqual(r.cached.today, r.today)
  assert.equal(r.discoveryCalls, 1)
  assert.deepEqual(r.verified, fresh.map(x => x.title))
  assert.equal(r.savedState.cursors.new, 8)
  assert.deepEqual(r.savedState.recentNew, r.state.recentNew)
})

test('fallback excludes disliked songs, recent plays, library and duplicates while keeping other songs by the same artist', async (t) => {
  const disliked = track('Hidden song', 'Disliked Artist')
  const sameArtist = track('Different song', 'DISLIKED artist ')
  const played = track('Recently played', 'Other Artist')
  const owned = track('Owned (Remaster)', 'Other Artist')
  const today = track('On today', 'Other Artist')
  const excluded = track('Other batch', 'Other Artist')
  const unverified = { artist: 'Other Artist', title: 'Not verified', category: 'new' }
  const r = await run(t, {
    previous: [disliked, old, sameArtist, played, owned, today, excluded, unverified],
    dislikes: { one: disliked }, recent: [{ artist: played.artist, title: played.title }],
    library: [{ artist: owned.artist, title: 'Owned' }], today: [today],
    excluded: [normKey(excluded.artist, excluded.title)],
  })
  const expected = [old, sameArtist]
  assert.deepEqual(r.refreshed.new, expected)
  assert.deepEqual(r.cached.new, expected)
  assert.deepEqual(r.snapshot.new.items, expected)
})

test('partial verification still publishes the new verified results only', async (t) => {
  const r = await run(t, { matches: ['Fresh 3', 'Fresh 9'] })
  assert.deepEqual(r.refreshed.new.map(x => x.title), ['Fresh 3', 'Fresh 9'])
  assert.deepEqual(r.cached.new, r.refreshed.new)
  assert.equal(r.snapshot.new.generatedAt, now)
})

test('all twelve verified candidates replace the previous batch', async (t) => {
  const r = await run(t, { matches: fresh.map(x => x.title) })
  assert.deepEqual(r.refreshed.new.map(x => x.title), fresh.map(x => x.title))
  assert.deepEqual(r.cached.new, r.refreshed.new)
  assert.equal(r.discoveryCalls, 1)
})

test('no previous batch or no eligible previous items means no unverified results', async (t) => {
  for (const previous of [[], [old]]) {
    const r = await run(t, { previous, dislikes: { old } })
    assert.deepEqual(r.refreshed.new, [])
    assert.deepEqual(r.cached.new, [])
  }
})


test('a prior-day batch is excluded from discovery but is not republished as a fallback', async (t) => {
  const r = await run(t, { date: '2026-11-28' })
  assert.equal(r.discoveryCalls, 1)
  assert.ok(r.discoveryExclusions[0].has(normKey(old.artist, old.title)))
  assert.deepEqual(r.refreshed.new, [])
  assert.deepEqual(r.cached.new, [])
  assert.equal(r.snapshot.date, '2026-11-29')
})

test('new-column discovery receives library artists beyond the seeds and the taste/genre union (0.8.8)', async (t) => {
  // 曲库 6 位歌手各有 2 首：前 4 位成为种子，后 2 位作为 extraSeedArtists 补充来源；其 MB 标签并入流派
  const artists = ['Lib A', 'Lib B', 'Lib C', 'Lib D', 'Lib E', 'Lib F']
  const library = artists.flatMap((artist) => [1, 2].map((n) => ({ artist, title: `${artist} song ${n}` })))
  const tags = { 'Lib E': ['Cantonese Pop', 'actor'], 'Lib F': ['Rock', 'Worship'] } // actor 是噪音标签；Rock 宽泛应排后
  const r = await run(t, {
    library, taste: { genres: ['CCM'] },
    findArtist: async (name) => (tags[name] ? { mbid: `mb-${name}`, name, tags: tags[name] } : null),
  })
  assert.equal(r.newArgs.length, 1)
  const { extraSeedArtists, tasteGenres } = r.newArgs[0]
  assert.deepEqual([...extraSeedArtists], ['Lib E', 'Lib F'])
  assert.ok(tasteGenres.includes('ccm'), tasteGenres)
  assert.ok(tasteGenres.includes('cantonese pop') && tasteGenres.includes('worship'), tasteGenres)
  assert.equal(tasteGenres[0], 'ccm', '用户明确选的口味排最前')
  assert.ok(!tasteGenres.includes('actor') && tasteGenres.indexOf('worship') < tasteGenres.indexOf('rock'), tasteGenres)
  assert.ok(tasteGenres.length <= 8 && tasteGenres.every((g) => g === g.toLowerCase().trim()), tasteGenres)
})
