/* 十八期：喜欢列表「一键入库」任务 —— 缓存命中不联网 / 近期 none 不重查 / 未知走浅层链 / 成批 ≤20 交给下载管线 /
 * front 置顶单独一批 / 运行中追加同一任务 / cancel / 新任务重置计数与 runId / status 形状。全部用内存 mock，不碰磁盘与网络。 */
import assert from 'node:assert/strict'
import { createIngest, registerIngestRoutes } from '../bundle/host/ingest.js'
import { SCAN_VERSION } from '../bundle/host/match.js'

let pass = 0
const test = async (name, fn) => { await fn(); pass++; console.log('PASS:', name) }
const tick = () => new Promise((r) => setTimeout(r, 5))
const ver = { source: 'MusicBrainz', url: 'https://musicbrainz.org/recording/x', verifiedAt: 1, note: 'search score=99' }
const hitOf = (artist, title, id) => ({ kind: 'song', id, artist, title, album: null, durationMs: 1000, source: 'musicbrainz', verification: ver })

/** 内存版 likes：entries 为 key → 条目；inLib 为已在曲库的 key 集合 */
function mockLikes(entries, inLib = new Set()) {
  const calls = { missing: 0, inLibrary: 0 }
  return {
    calls,
    async missingKeys() { calls.missing++; return Object.keys(entries).filter((k) => !inLib.has(k)) },
    async get(key) { return entries[key] ? { ...entries[key] } : null },
    async inLibrary(key) { calls.inLibrary++; return inLib.has(key) },
  }
}
/** 可控的 matcher：默认按 map 返回 { hit, candidates }，或抛错 */
function mockMatcher(map = {}, hook = null) {
  const calls = []
  return {
    calls,
    async match(item, opts) {
      calls.push({ artist: item.artist, title: item.title, ...opts })
      if (hook) await hook(item, opts)
      const r = map[item.key]
      if (r instanceof Error) throw r
      return r || { hit: null, candidates: [] }
    },
  }
}
function mockDownload() {
  const enqueued = []
  let running = false
  return {
    enqueued,
    isRunning: () => running,
    async archiveVerification() {},
    enqueue(items, { front = false } = {}) {
      running = true
      enqueued.push({ items, front })
      return { snapshot: { runId: 'dl-' + enqueued.length }, queued: 0 }
    },
    stop() { running = false },
  }
}
const now0 = Date.now()
const recent = now0 - 1000
const stale = now0 - 8 * 24 * 3600 * 1000

await test('cached found hits go straight to the download queue (no matcher call); recent none is not re-queried; unknown keys use the shallow chain', async () => {
  const entries = {
    'a::1': { key: 'a::1', artist: '甲', title: '一', source: { status: 'found', checkedAt: recent, hit: hitOf('甲', '一', 'r1'), v: SCAN_VERSION } },
    'b::2': { key: 'b::2', artist: '乙', title: '二', source: { status: 'none', checkedAt: recent, candidates: [{ id: 'c1' }, { id: 'c2' }] } },
    'c::3': { key: 'c::3', artist: '丙', title: '三', source: { status: 'found', checkedAt: recent, hit: hitOf('丙', '三', 'old'), v: SCAN_VERSION - 1 } },
    'd::4': { key: 'd::4', artist: '丁', title: '四' },
  }
  const likes = mockLikes(entries)
  const matcher = mockMatcher({
    'c::3': { hit: hitOf('丙', '三', 'r3'), candidates: [] },
    'd::4': { hit: null, candidates: [{ id: 'x1' }] },
  })
  const dl = mockDownload()
  const ingest = createIngest({ likes, matcher, download: dl, now: () => now0, gapMs: 0 })
  const accepted = await ingest.accept({ all: true })
  assert.equal(accepted, 4)
  for (let i = 0; i < 20 && ingest.status().running; i++) await tick()
  const st = ingest.status()
  assert.equal(st.running, false)
  assert.equal(st.total, 4); assert.equal(st.done, 4)
  assert.equal(st.found, 2); assert.equal(st.none, 2); assert.equal(st.failed, 0); assert.equal(st.queued, 2)
  assert.equal(st.pending, 0)
  // a::1 用缓存（不联网）；b::2 近期 none 不重查；c::3 版本过期 + d::4 未扫 → 走浅层链（deep:false，带 key 写回）
  assert.deepEqual(matcher.calls.map((c) => c.key), ['c::3', 'd::4'])
  assert.ok(matcher.calls.every((c) => c.deep === false))
  // 交给下载管线：一批 2 首（a 的缓存 hit + c 的新 hit），front=false
  assert.equal(dl.enqueued.length, 1)
  assert.equal(dl.enqueued[0].items.length, 2)
  assert.equal(dl.enqueued[0].front, false)
  assert.deepEqual(dl.enqueued[0].items.map((h) => h.id).sort(), ['r1', 'r3'])
  const byKey = Object.fromEntries(st.items.map((it) => [it.key, it]))
  assert.equal(byKey['a::1'].status, 'queued'); assert.equal(byKey['c::3'].status, 'queued')
  assert.equal(byKey['b::2'].status, 'none'); assert.equal(byKey['b::2'].candidates, 2)
  assert.equal(byKey['d::4'].status, 'none'); assert.equal(byKey['d::4'].candidates, 1)
  assert.ok(st.items.every((it) => it.runId === 'dl-1' || it.status === 'none'))
})

await test('verified hits are handed over in chunks of ≤20; front keys become their own front batch', async () => {
  const entries = {}
  for (let i = 0; i < 45; i++) entries[`s::${i}`] = { key: `s::${i}`, artist: 'S', title: 't' + i, source: { status: 'found', checkedAt: recent, hit: hitOf('S', 't' + i, 'h' + i), v: SCAN_VERSION } }
  const likes = mockLikes(entries)
  const matcher = mockMatcher()
  const dl = mockDownload()
  const ingest = createIngest({ likes, matcher, download: dl, now: () => now0, gapMs: 0 })
  await ingest.accept({ all: true })
  await ingest.accept({ keys: ['s::44'], front: true }) // 已在队列里（去重），但 front 不会插队
  for (let i = 0; i < 20 && ingest.status().running; i++) await tick()
  assert.equal(matcher.calls.length, 0)
  const sizes = dl.enqueued.map((e) => e.items.length)
  assert.deepEqual(sizes, [20, 20, 5])
  assert.ok(dl.enqueued.every((e) => e.front === false))
  assert.equal(ingest.status().queued, 45)
  // 单独一次 front 请求（空闲后）→ 自己一批置顶
  entries['f::9'] = { key: 'f::9', artist: 'F', title: 'nine', source: { status: 'found', checkedAt: recent, hit: hitOf('F', 'nine', 'f9'), v: SCAN_VERSION } }
  await ingest.accept({ keys: ['f::9'], front: true })
  for (let i = 0; i < 10 && ingest.status().running; i++) await tick()
  const last = dl.enqueued[dl.enqueued.length - 1]
  assert.equal(last.front, true); assert.equal(last.items.length, 1); assert.equal(last.items[0].id, 'f9')
  const st = ingest.status()
  assert.equal(st.runId !== null, true); assert.equal(st.total, 1); assert.equal(st.done, 1); assert.equal(st.found, 1)
  assert.equal(st.items.length, 1); assert.equal(st.items[0].front, true); assert.equal(st.items[0].status, 'queued')
})

await test('already-in-library keys are skipped; a matcher error is reported per item and does not stop the job', async () => {
  const entries = {
    'p::1': { key: 'p::1', artist: 'P', title: 'one' },
    'q::2': { key: 'q::2', artist: 'Q', title: 'two' },
    'r::3': { key: 'r::3', artist: 'R', title: 'three' },
  }
  const likes = mockLikes(entries, new Set(['p::1']))
  const matcher = mockMatcher({
    'q::2': new Error('MusicBrainz 匹配失败：timeout'),
    'r::3': { hit: hitOf('R', 'three', 'r-three'), candidates: [] },
  })
  const dl = mockDownload()
  const ingest = createIngest({ likes, matcher, download: dl, now: () => now0, gapMs: 0 })
  await ingest.accept({ keys: ['p::1', 'q::2', 'r::3', 'missing::x'] })
  for (let i = 0; i < 20 && ingest.status().running; i++) await tick()
  const st = ingest.status()
  assert.equal(st.skipped, 2, 'p::1 已在曲库 + missing::x 条目不存在'); assert.equal(st.failed, 1); assert.equal(st.found, 1); assert.equal(st.error, 'MusicBrainz 匹配失败：timeout')
  const byKey = Object.fromEntries(st.items.map((it) => [it.key, it]))
  assert.equal(byKey['p::1'].status, 'skip')
  assert.equal(byKey['q::2'].status, 'error'); assert.match(byKey['q::2'].note, /timeout/)
  assert.equal(byKey['r::3'].status, 'queued')
  assert.equal(byKey['missing::x'].status, 'skip'); assert.equal(byKey['missing::x'].note, 'removed')
  assert.equal(dl.enqueued.length, 1); assert.equal(dl.enqueued[0].items[0].id, 'r-three')
})

await test('keys accepted while the job runs join the same run (same runId, total grows); a later job resets counters and mints a new runId', async () => {
  const entries = { 'a::1': { key: 'a::1', artist: 'A', title: '1' }, 'b::2': { key: 'b::2', artist: 'B', title: '2' }, 'c::3': { key: 'c::3', artist: 'C', title: '3' } }
  let release = null
  const gate = new Promise((r) => { release = r })
  const matcher = mockMatcher({
    'a::1': { hit: hitOf('A', '1', 'a1'), candidates: [] },
    'b::2': { hit: null, candidates: [] },
    'c::3': { hit: hitOf('C', '3', 'c3'), candidates: [] },
  }, async (item) => { if (item.key === 'a::1') await gate })
  const dl = mockDownload()
  const ingest = createIngest({ likes: mockLikes(entries), matcher, download: dl, now: () => now0, gapMs: 0 })
  await ingest.accept({ keys: ['a::1'] })
  const run1 = ingest.status().runId
  assert.equal(ingest.status().running, true)
  assert.equal(ingest.status().total, 1)
  await ingest.accept({ keys: ['b::2', 'c::3'] })
  const mid = ingest.status()
  assert.equal(mid.runId, run1); assert.equal(mid.total, 3); assert.equal(mid.pending, 2)
  release()
  for (let i = 0; i < 30 && ingest.status().running; i++) await tick()
  const done = ingest.status()
  assert.equal(done.runId, run1); assert.equal(done.done, 3); assert.equal(done.found, 2); assert.equal(done.none, 1)
  assert.equal(done.finishedAt !== null, true); assert.equal(done.downloadRunning, true)
  // 新任务：计数与明细重置、runId 更换
  await ingest.accept({ keys: ['b::2'] })
  for (let i = 0; i < 20 && ingest.status().running; i++) await tick()
  const next = ingest.status()
  assert.notEqual(next.runId, run1)
  assert.equal(next.total, 1); assert.equal(next.done, 1); assert.equal(next.items.length, 1)
})

await test('cancel drops what has not started; the item being verified finishes and is still handed over', async () => {
  const entries = {}
  for (let i = 0; i < 6; i++) entries[`k::${i}`] = { key: `k::${i}`, artist: 'K', title: 'k' + i }
  let release = null
  const gate = new Promise((r) => { release = r })
  const matcher = mockMatcher({}, async (item) => { if (item.key === 'k::0') await gate })
  const dl = mockDownload()
  const ingest = createIngest({ likes: mockLikes(entries), matcher, download: dl, now: () => now0, gapMs: 0 })
  await ingest.accept({ all: true })
  await tick()
  assert.equal(ingest.status().pending, 5)
  const dropped = ingest.cancel()
  assert.equal(dropped, 5)
  assert.equal(ingest.status().cancelled, true)
  assert.equal(ingest.status().pending, 0)
  release()
  for (let i = 0; i < 20 && ingest.status().running; i++) await tick()
  const st = ingest.status()
  assert.equal(st.running, false); assert.equal(st.done, 1); assert.equal(st.total, 6); assert.equal(st.none, 1)
  assert.equal(matcher.calls.length, 1)
  /* 已结束（或从未运行）的任务：cancel 是空操作，不能把一次正常完成误标成「已停止」 */
  assert.equal(ingest.cancel(), 0)
  const done = createIngest({ likes: mockLikes({ 'k::a': { key: 'k::a', artist: 'A', title: 'a' } }), matcher: mockMatcher({}), download: mockDownload(), now: () => now0, gapMs: 0 })
  await done.accept({ all: true })
  for (let i = 0; i < 20 && done.status().running; i++) await tick()
  assert.equal(done.status().running, false); assert.equal(done.status().cancelled, false)
  assert.equal(done.cancel(), 0)
  assert.equal(done.status().cancelled, false)
  const idle = createIngest({ likes: mockLikes({}), matcher: mockMatcher({}), download: mockDownload(), now: () => now0, gapMs: 0 })
  assert.equal(idle.cancel(), 0)
  assert.equal(idle.status().cancelled, false)
  await ingest.dispose(); await done.dispose(); await idle.dispose()
})

await test('routes: POST accepts {keys|all|front|limit}, GET status, POST cancel; bad bodies → 400', async () => {
  const registered = []
  const webServer = { register: (def) => { registered.push(def); return () => {} } }
  const entries = { 'z::1': { key: 'z::1', artist: 'Z', title: 'one' }, 'z::2': { key: 'z::2', artist: 'Z', title: 'two' } }
  const dl = mockDownload()
  const ingest = createIngest({ likes: mockLikes(entries), matcher: mockMatcher(), download: dl, now: () => now0, gapMs: 0 })
  const disposers = registerIngestRoutes(webServer, { ingest })
  assert.equal(disposers.length, 3)
  const route = (p) => registered.find((r) => r.path === p)
  const res = () => ({ code: 0, body: null, writeHead(c, h) { this.code = c; this.headers = h }, end(b) { this.body = b ? JSON.parse(b) : null } })
  const req = (method, body) => ({ method, on(ev, fn) { if (ev === 'data' && body) fn(Buffer.from(body)); if (ev === 'end') fn() }, destroy() {} })
  const r1 = res()
  await route('/dsh-music/api/liked/ingest').handler(req('POST', JSON.stringify({ all: true, limit: 1 })), r1)
  assert.equal(r1.code, 202); assert.equal(r1.body.accepted, 1); assert.equal(r1.body.total, 1)
  for (let i = 0; i < 10 && ingest.status().running; i++) await tick()
  const r2 = res()
  await route('/dsh-music/api/liked/ingest/status').handler(req('GET'), r2)
  assert.equal(r2.code, 200); assert.equal(r2.body.total, 1); assert.equal(r2.body.running, false)
  const r3 = res()
  await route('/dsh-music/api/liked/ingest').handler(req('POST', 'not json'), r3)
  assert.equal(r3.code, 400)
  const r4 = res()
  await route('/dsh-music/api/liked/ingest').handler(req('POST', '[1]'), r4)
  assert.equal(r4.code, 400)
  const r5 = res()
  await route('/dsh-music/api/liked/ingest/cancel').handler(req('POST'), r5)
  assert.equal(r5.code, 200); assert.equal(r5.body.cancelled, false) /* 任务已正常结束：cancel 是空操作，不误标「已停止」 */
  const r6 = res()
  await route('/dsh-music/api/liked/ingest/status').handler(req('POST'), r6)
  assert.equal(r6.code, 405)
})

console.log(`\ningest-test: ${pass} groups passed`)
