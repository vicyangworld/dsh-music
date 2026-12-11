/* 0.8.12 下载 / 入库健壮性（用户反馈：「排队·第 1 位」「全部 0 首已入库」「已结束」三件事同时出现）。
 *  1) 取锁抛错（~/.config/spotify-sync 不存在 → ENOENT）→ 整批标 fail 并写明原因，不再无声悬成 pending
 *  2) 运行中并入按 key 去重：重复点「一键入库」不再把同一首塞进去几十次；fail 的允许重试
 *  3) 插件重载打断（dispose）→ 没开始的标「已暂停」+ key 落盘 ingest-resume.json；readResumeKeys / clearResume；过期作废
 *  4) ingest.accept 不收下载管线里在途 / 已处理的 key，也不重复收本轮已核实过的 key；flush 对被管线去重的条目标 dup
 * 全部用临时目录 + 假 processItem，不联网。运行：node --test tests/download-resilience.test.mjs */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createStorage } from '../bundle/host/storage.js'
import { createDownload, readResumeKeys, clearResume } from '../bundle/host/download.js'
import { createIngest } from '../bundle/host/ingest.js'
import { SCAN_VERSION } from '../bundle/host/match.js'

const V = { source: 'MusicBrainz', url: 'https://musicbrainz.org/recording/q', verifiedAt: Date.now() }
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms))
const item = (title, key) => ({ artist: '甲', title, verification: V, key })
const titles = (snap) => snap.items.map((it) => `${it.title}:${it.status}`).join(' ')
const waitDone = async (dl) => { for (let i = 0; i < 100 && dl.isRunning(); i++) await tick(10) }

async function harness(t) {
  const tmp = await mkdtemp(join(tmpdir(), 'dshm-dlr-'))
  const storage = createStorage({ dataDir: join(tmp, 'data') })
  const logger = { warn: () => {} }
  const download = createDownload({ storage, library: { rescan: async () => {}, findByFile: () => null }, config: { pipelineLockPath: join(tmp, 'q.lock') }, logger })
  // 收尾先停掉下载任务再删临时目录：断言跑完时闸门后的任务可能还在写，直接 rm 会撞上 ENOTEMPTY（时快时慢的假红）；rm 再带重试兜底
  t.after(async () => {
    download.dispose()
    await tick(30)
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 30 })
  })
  const gates = new Map()
  const order = []
  const outcomes = new Map() // title → result
  download.core.processItem = async (it) => {
    order.push(it.title)
    const g = gates.get(it.title)
    if (g && !g.open) await g.promise
    return outcomes.get(it.title) || { status: 'ok', note: null, file: null }
  }
  const gate = (title) => { const g = { open: false }; g.promise = new Promise((r) => { g.resolve = r }); gates.set(title, g); return g }
  return { tmp, storage, download, gates, gate, order, outcomes, logger }
}

test('lock.acquire() throwing (ENOENT) → every item fails with the reason, snapshot.error set, run persisted, nothing stays pending', async (t) => {
  const { tmp, storage, download } = await harness(t)
  download.lock.acquire = async () => { const e = new Error("ENOENT: no such file or directory, open '/home/x/.config/spotify-sync/sync.lock'"); e.code = 'ENOENT'; throw e }
  for (const n of ['A', 'B']) await download.archiveVerification(item(n, `k${n}`))
  const snap = download.enqueue([item('A', 'kA'), item('B', 'kB')]).snapshot
  await waitDone(download)
  assert.equal(snap.running, false)
  assert.match(snap.error, /下载管线无法启动/)
  assert.match(snap.error, /ENOENT/)
  assert.equal(titles(snap), 'A:fail B:fail', 'no pending leftovers')
  for (const it of snap.items) assert.match(it.note, /无法取得管线锁：.*ENOENT/)
  assert.equal(download.status().pending, 0)
  // 等落盘也落地：persistRun 是 detach 的（fire-and-forget），快照收尾时文件可能还没写完
  const runsFile = join(storage.dataDir, 'downloads.json')
  for (let i = 0; i < 50 && !existsSync(runsFile); i++) await tick(10)
  const runs = JSON.parse(await readFile(runsFile, 'utf8'))
  assert.equal(runs.length, 1, 'the failed run is still recorded')
  assert.ok(runs[0].error && /无法启动/.test(runs[0].error))
})

test('enqueue while running dedupes by key (pending / downloading / ok / skip / mismatch); failed keys may retry; keyless items never deduped', async (t) => {
  const { download, gates, gate, order, outcomes } = await harness(t)
  for (const n of ['A', 'B', 'C', 'D']) await download.archiveVerification(item(n, `k${n}`))
  gate('A'); order.length = 0
  const first = download.enqueue([item('A', 'kA'), item('B', 'kB')])
  assert.deepEqual(first.dropped, [])
  await tick(); await tick()
  assert.deepEqual(order, ['A'])
  const dup = download.enqueue([item('A', 'kA'), item('B', 'kB'), item('C', 'kC')], { front: true })
  assert.equal(dup.queued, 1, 'only C is new')
  assert.deepEqual(dup.dropped, ['kA', 'kB'])
  assert.equal(dup.snapshot.total, 3, 'queue does not balloon')
  const keyless = download.enqueue([{ artist: '甲', title: 'A', verification: V }, { artist: '甲', title: 'A', verification: V }])
  assert.equal(keyless.queued, 2, 'manual POST /api/download items without key are left alone')
  assert.deepEqual([...download.busyKeys()].sort(), ['kA', 'kB', 'kC'])
  outcomes.set('A', { status: 'fail', note: '搜索无结果', file: null })
  gates.get('A').open = true; gates.get('A').resolve()
  await waitDone(download)
  const st = download.status()
  assert.equal(titles(st), 'A:fail C:ok B:ok A:fail A:fail', 'keyless copies keep the same (failed) outcome')
  assert.deepEqual([...download.busyKeys()].sort(), ['kB', 'kC'], 'failed key is free to retry')
  const retry = download.enqueue([item('A', 'kA'), item('B', 'kB')])
  assert.deepEqual(retry.dropped, [], 'the previous run has ended → nothing counts as busy; re-downloading B ends as 文件已存在 skip')
  assert.equal(retry.snapshot.total, 2, 'new batch (queued only counts items merged into a running batch, as before)')
  await waitDone(download)
})

test('mismatch（时长差 20 秒以上，多半是另一个版本）：不悄悄入库——文件挪到 数据目录/mismatch/，行上说明原因和去处；同名不覆盖', async (t) => {
  const h = await harness(t)
  const rescanFiles = []
  const { createDownload } = await import('../bundle/host/download.js')
  const dl = createDownload({ storage: h.storage, library: { rescan: async () => {}, findByFile: (f) => { rescanFiles.push(f); return null } },
    config: { pipelineLockPath: join(h.tmp, 'q.lock'), outDirOverride: join(h.tmp, 'out') }, logger: h.logger })
  t.after(() => dl.dispose())
  dl.core.processItem = async (it) => {
    const file = join(h.tmp, `${it.title}.mp3`)
    await writeFile(file, 'audio')
    return { status: 'mismatch', note: 'dur=261s target=186s（候选 1）', file }
  }
  /* 两首同名（key 不同）：第二份文件落到 mismatch/「名字 (2).mp3」，不覆盖第一份 */
  dl.enqueue([item('时长不符', 'km1'), item('时长不符', 'km2')])
  for (let i = 0; i < 100 && !dl.status().items.every((it) => it.status === 'mismatch' || it.status === 'fail'); i++) await tick(10)
  const items = dl.status().items
  for (const it of items) {
    assert.equal(it.status, 'mismatch', JSON.stringify(items))
    assert.equal(it.file, undefined, '没有 file → 不会被重扫认领、不会出现在曲库里')
    assert.ok(it.note.startsWith('dur=261s target=186s（候选 1）；时长和平台记录差 20 秒以上，可能是另一个版本：没有入库，文件留在 ~/.dsh/dsh-music/mismatch/'), it.note)
  }
  assert.equal(rescanFiles.length, 0, 'mismatch 不触发入库重扫')
  const dir = join(h.storage.dataDir, 'mismatch')
  assert.equal(await readFile(join(dir, '时长不符.mp3'), 'utf8'), 'audio', '文件留着，没删')
  assert.equal(await readFile(join(dir, '时长不符 (2).mp3'), 'utf8'), 'audio', '同名不覆盖，第二份加 (2)')
})

test('dispose with pending items → they become cancelled "插件重载，重启后自动继续", keys land in ingest-resume.json; readResumeKeys dedupes, expires, clearResume removes', async (t) => {
  const { storage, download, gates, gate, outcomes } = await harness(t)
  for (const n of ['A', 'B', 'C']) await download.archiveVerification(item(n, `k${n}`))
  gate('A')
  const snap = download.enqueue([item('A', 'kA'), item('B', 'kB'), item('C', 'kC'), { artist: '甲', title: 'X', verification: V }]).snapshot
  await tick(); await tick()
  outcomes.set('A', { status: 'fail', note: 'exit null: 被 kill', file: null })
  download.dispose()
  gates.get('A').resolve() // 真实管线里 killAll 会让 yt-dlp 退出 → processItem 返回失败；这里放行假的 processItem
  for (let i = 0; i < 50 && snap.running; i++) await tick(10)
  assert.equal(snap.running, false)
  assert.equal(titles(snap), 'A:fail B:cancelled C:cancelled X:cancelled')
  assert.match(snap.items[1].note, /自动继续/)
  const keys = await readResumeKeys(storage)
  assert.deepEqual(keys.sort(), ['kA', 'kB', 'kC'], 'pending ones + the one killed by the reload are resumable; the keyless item is not')
  // 再来一次（新一轮又被打断）→ 合并去重，不重复
  await writeFile(join(storage.dataDir, 'ingest-resume.json'), JSON.stringify({ keys: [...keys, 'kB'], savedAt: Date.now() }), 'utf8')
  assert.deepEqual((await readResumeKeys(storage)).sort(), ['kA', 'kB', 'kC'])
  await writeFile(join(storage.dataDir, 'ingest-resume.json'), JSON.stringify({ keys, savedAt: Date.now() - 8 * 24 * 3600 * 1000 }), 'utf8')
  assert.deepEqual(await readResumeKeys(storage), [], 'older than 7 days → dropped')
  await writeFile(join(storage.dataDir, 'ingest-resume.json'), '{broken', 'utf8')
  assert.deepEqual(await readResumeKeys(storage), [], 'corrupt file → empty')
  await writeFile(join(storage.dataDir, 'ingest-resume.json'), JSON.stringify({ keys: ['kA'], savedAt: Date.now() }), 'utf8')
  await clearResume(storage)
  assert.deepEqual(await readResumeKeys(storage), [])
})

test('ingest.accept skips keys that are in flight / done in the download pipeline and keys already verified this run; flush marks pipeline-dropped entries as dup', async () => {
  const hitOf = (artist, title, id) => ({ kind: 'song', id, artist, title, album: null, durationMs: 1000, source: 'musicbrainz', verification: { ...V, verifiedAt: 1 } })
  const entries = {
    'a::1': { key: 'a::1', artist: '甲', title: '一', source: { status: 'found', checkedAt: Date.now(), hit: hitOf('甲', '一', 'r1'), v: SCAN_VERSION } },
    'b::2': { key: 'b::2', artist: '乙', title: '二', source: { status: 'found', checkedAt: Date.now(), hit: hitOf('乙', '二', 'r2'), v: SCAN_VERSION } },
    'c::3': { key: 'c::3', artist: '丙', title: '三', source: { status: 'found', checkedAt: Date.now(), hit: hitOf('丙', '三', 'r3'), v: SCAN_VERSION } },
    'd::4': { key: 'd::4', artist: '丁', title: '四', source: { status: 'found', checkedAt: Date.now(), hit: hitOf('丁', '四', 'r4'), v: SCAN_VERSION } },
  }
  let releaseA, releaseC
  const holdA = new Promise((r) => { releaseA = r })
  const holdC = new Promise((r) => { releaseC = r })
  const likes = { async get(k) { const e = entries[k] || null; if (k === 'a::1') await holdA; if (k === 'c::3') await holdC; return e }, async inLibrary() { return false }, async missingKeys() { return Object.keys(entries) } }
  const matcher = { async match() { return { hit: null, candidates: [] } } }
  const calls = []
  const busy = new Set(['b::2']) // b 已在下载管线里（在途或已处理）
  const download = {
    isRunning: () => true,
    busyKeys: () => busy,
    enqueue(items) { calls.push(items.map((i) => i.key)); return { snapshot: { runId: 'dl-1' }, queued: items.length, dropped: items.filter((i) => i.key === 'c::3').map((i) => i.key) } },
    cancelKeys: () => ({ count: 0, keys: [] }),
  }
  const ingest = createIngest({ likes, matcher, download, logger: null, gapMs: 0 })
  const n1 = await ingest.accept({ keys: ['a::1', 'b::2', 'a::1'] })
  assert.equal(n1, 1, 'b is busy in the pipeline; duplicate a counted once')
  await tick()
  assert.equal(ingest.status().running, true)
  // a 正在核实（本轮已出队）→ 再收 a 不重复；b 仍在管线 → 仍不收
  const n2 = await ingest.accept({ keys: ['a::1', 'b::2'] })
  assert.equal(n2, 0, 'already dequeued this run / busy in pipeline')
  releaseA()
  const n3 = await ingest.accept({ keys: ['c::3'] })
  assert.equal(n3, 1)
  // c 正在核实（likes.get 慢）时再点一次 c：已出队（seenKeys）→ 不重复
  await tick()
  assert.equal(ingest.status().items.find((e) => e.key === 'c::3').status, 'checking')
  const n4 = await ingest.accept({ keys: ['c::3'] })
  assert.equal(n4, 0)
  releaseC()
  for (let i = 0; i < 40 && ingest.status().running; i++) await tick(5)
  const st = ingest.status()
  assert.deepEqual(calls.flat(), ['a::1', 'c::3'])
  const cEntry = st.items.find((e) => e.key === 'c::3')
  assert.equal(cEntry.status, 'skip', 'pipeline dropped it as dup → entry marked dup, not counted as queued')
  assert.equal(cEntry.note, 'dup')
  // 任务结束后新一轮：seenKeys 清空，a 可以再收（比如用户手动重试）
  const n5 = await ingest.accept({ keys: ['a::1'] })
  assert.equal(n5, 1, 'new run forgets seenKeys')
  for (let i = 0; i < 40 && ingest.status().running; i++) await tick(5)
  // 管线没在跑：上一轮残留的"待下载"（比如插件重载时被打断）要能重新点起来
  busy.add('d::4')
  download.isRunning = () => false
  const n6 = await ingest.accept({ keys: ['d::4'] })
  assert.equal(n6, 1, 'pipeline idle → stale pending key is accepted again')
  for (let i = 0; i < 40 && ingest.status().running; i++) await tick(5)
  assert.deepEqual(calls.flat(), ['a::1', 'c::3', 'a::1', 'd::4'])
})
