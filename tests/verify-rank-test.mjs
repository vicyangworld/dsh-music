#!/usr/bin/env node
/* 十九期：推荐线核实（reco/verify.js）改用与「入库」同一套评分（match.js rankCandidates）——
 * 之前是「任一歌手名互相包含 + 时长最接近」，首条常是现场版或同名翻唱；现在要选原版录音室发行、歌手对得上的那条。
 * 同时验证查询词按 Lucene 短语转义、limit 25；负缓存 / 缓存文件形状不变。
 * 运行：node tests/verify-rank-test.mjs（不打真网：stub 全局 fetch；mb.js 有 1050ms 全局限速，用例之间会等） */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createVerifier } from '../bundle/host/reco/verify.js'

const tmp = await mkdtemp(join(tmpdir(), 'dshm-verify-'))
const storage = { dataDir: join(tmp, 'data') }
const logger = { warn: () => {} }
const verifier = createVerifier({ storage, logger })
const warnings = []
const verbose = createVerifier({ storage, logger: { warn: (m) => warnings.push(m) } })

const rec = (id, title, artists, extra = {}) => ({
  id,
  title,
  'artist-credit': artists.map((name) => ({ name })),
  'first-release-date': extra.first || undefined,
  length: extra.length,
  score: extra.score ?? 50,
  releases: extra.releases || [],
  tags: extra.tags || [],
  video: extra.video || false,
})
const officialStudio = (title, rg = 'rg-' + Math.random().toString(36).slice(2, 8)) => ({ id: 'r-' + rg, title, status: 'Official', 'release-group': { id: rg, 'primary-type': 'Album', 'secondary-types': [] } })
const officialLive = (rg) => ({ id: 'r-' + rg, title: 'Live 1979', status: 'Official', 'release-group': { id: rg, 'primary-type': 'Album', 'secondary-types': ['Live'] } })

const calls = []
let next = { status: 200, body: { recordings: [] } }
globalThis.fetch = async (url) => {
  calls.push(String(url))
  return { ok: next.status === 200, status: next.status, json: async () => next.body }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const pause = async () => { await sleep(1100) } // 跟随 mb.js 的全局限速

try {
  // ---- 1. 偏原版：现场版排在前面（MB score 100）也要选 1973 录音室原版；专辑取官方录音室发行 ----
  next.body = { recordings: [
    rec('11111111-1111-1111-1111-111111111111', 'Knockin’ on Heaven’s Door (Live at Budokan)', ['Bob Dylan'], { first: '1979-02-01', length: 296253, score: 100, releases: [officialLive('rg-live')] }),
    rec('22222222-2222-2222-2222-222222222222', 'Knockin’ on Heaven’s Door', ['Billy Corgan'], { first: '1997', length: 310000, score: 100, releases: [officialStudio('The Aeroplane Flies High')] }),
    rec('33333333-3333-3333-3333-333333333333', 'Knockin’ on Heaven’s Door', ['Bob Dylan'], { first: '1973-07-13', length: 150933, score: 43, releases: [officialStudio('Pat Garrett & Billy The Kid', 'rg-orig')] }),
  ] }
  const hit = await verifier.verify({ artist: 'Bob Dylan', title: "Knockin' on Heaven's Door", durationMs: 150933 })
  assert.ok(hit, '命中')
  assert.equal(hit.verification.url, 'https://musicbrainz.org/recording/33333333-3333-3333-3333-333333333333', '选的是 1973 原版而非排在最前的现场版 / 翻唱')
  assert.equal(hit.matched.title, 'Knockin’ on Heaven’s Door')
  assert.equal(hit.matched.durationMs, 150933)
  assert.equal(hit.matched.album, 'Pat Garrett & Billy The Kid', '专辑取官方录音室发行')
  assert.deepEqual(hit.releaseGroupIds, ['rg-orig'])
  assert.equal(hit.verification.source, 'musicbrainz')
  const u = new URL(calls.at(-1))
  assert.equal(u.searchParams.get('query'), 'artist:"Bob Dylan" AND recording:"Knockin\' on Heaven\'s Door"', '查询词按短语转义')
  assert.equal(u.searchParams.get('limit'), '25', 'limit 25')
  assert.ok(u.pathname.endsWith('/ws/2/recording'), '仍是 recording 检索')

  // ---- 2. 缓存复用：同一首第二次不打网 ----
  const before = calls.length
  const again = await verifier.verify({ artist: 'Bob Dylan', title: "Knockin' on Heaven's Door" })
  assert.equal(calls.length, before, '命中缓存不再联网')
  assert.equal(again.verification.url, hit.verification.url)
  const cacheFiles = await (await import('node:fs/promises')).readdir(join(storage.dataDir, 'cache', 'verifications'))
  assert.equal(cacheFiles.length, 1, '一首歌一个缓存文件（形状不变）')
  const cached = JSON.parse(await readFile(join(storage.dataDir, 'cache', 'verifications', cacheFiles[0]), 'utf8'))
  assert.equal(cached.verification.source, 'musicbrainz')
  assert.equal(cached.matched.album, 'Pat Garrett & Billy The Kid')

  // ---- 3. 歌手全对不上（同名翻唱）→ 未命中 + 负缓存；不构成「核实通过」 ----
  await pause()
  // 同名翻唱（歌手全对不上）→ 未命中 + 负缓存
  await pause()
  next.body = { recordings: [
    rec('44444444-4444-4444-4444-444444444444', 'Sweet Child o’ Mine', ['Guns N’ Roses'], { first: '1987', length: 356000, score: 100, releases: [officialStudio('Appetite for Destruction', 'rg-gnr')] }),
  ] }
  assert.equal(await verbose.verify({ artist: 'Bob Dylan', title: 'Sweet Child o’ Mine' }), null, '翻唱不算核实通过')
  next.body = { recordings: [] }
  assert.equal(await verbose.verify({ artist: '查无此人', title: '查无此歌' }), null)
  const negFile = join(storage.dataDir, 'cache', 'verifications')
  const { readdir } = await import('node:fs/promises')
  const files = await readdir(negFile)
  const negs = await Promise.all(files.map((f) => readFile(join(negFile, f), 'utf8').then((s) => JSON.parse(s)).catch(() => null)))
  assert.ok(negs.some((n) => n && n.miss === true && n.artist === '查无此人'), '未命中写负缓存（形状不变）')
  const before2 = calls.length
  assert.equal(await verbose.verify({ artist: '查无此人', title: '查无此歌' }), null)
  assert.equal(calls.length, before2, '负缓存期内不重复打网')

  // ---- 4. 标题对不上（只是包含关系太远）→ 未命中；video 条目忽略 ----
  await pause()
  next.body = { recordings: [
    rec('55555555-5555-5555-5555-555555555555', 'Completely Different Song', ['Bob Dylan'], { length: 150000, releases: [officialStudio('X', 'rg-x')] }),
    rec('66666666-6666-6666-6666-666666666666', 'Knockin’ on Heaven’s Door', ['Bob Dylan'], { length: 150933, video: true }),
  ] }
  assert.equal(await verbose.verify({ artist: 'Bob Dylan', title: 'Blowin\' in the Wind' }), null, '歌名对不上不算')

  // ---- 5. 时长佐证：两条都是本人录音室版，选时长接近的那条 ----
  await pause()
  next.body = { recordings: [
    rec('77777777-7777-7777-7777-777777777777', 'Thunder Road', ['Bruce Springsteen'], { first: '1975', length: 290000, releases: [officialStudio('Born to Run', 'rg-a')] }),
    rec('88888888-8888-8888-8888-888888888888', 'Thunder Road', ['Bruce Springsteen'], { first: '1975', length: 254000, releases: [officialStudio('Born to Run', 'rg-a')] }),
  ] }
  const bruce = await verbose.verify({ artist: 'Bruce Springsteen', title: 'Thunder Road', durationMs: 254000 })
  assert.equal(bruce.verification.url, 'https://musicbrainz.org/recording/88888888-8888-8888-8888-888888888888', '时长更接近的优先')

  // ---- 6. 网络失败 → null 且不落负缓存 ----
  await pause()
  next.status = 500
  assert.equal(await verbose.verify({ artist: '丙', title: '网络错误' }), null)
  assert.ok(warnings.some((w) => w.includes('MusicBrainz 核实请求失败')), '记录 warn')
  const all = await Promise.all((await readdir(negFile)).map((f) => readFile(join(negFile, f), 'utf8').then((s) => JSON.parse(s)).catch(() => null)))
  assert.ok(!all.some((n) => n && n.miss === true && n.artist === '丙'), '网络失败不写负缓存')

  // ---- 7. §4.1：缓存文件半截 / 损坏 → 回落上一版 .bak，不当成「没缓存」重新打网 ----
  const { writeFile } = await import('node:fs/promises')
  const { writeJsonAtomic } = await import('../bundle/host/storage.js')
  let bruceFile = null
  for (const f of await readdir(negFile)) {
    const parsed = await readFile(join(negFile, f), 'utf8').then((s) => JSON.parse(s)).catch(() => null)
    if (parsed && parsed.matched && parsed.matched.album === 'Born to Run') bruceFile = join(negFile, f)
  }
  assert.ok(bruceFile, '找到 Bruce 那首的缓存文件')
  await writeJsonAtomic(bruceFile, JSON.parse(await readFile(bruceFile, 'utf8'))) /* 同一份再写一遍 → 留下 .bak */
  await writeFile(bruceFile, '{"verification":{"sour', 'utf8') /* 主文件半截 */
  const before3 = calls.length
  const bruceAgain = await verifier.verify({ artist: 'Bruce Springsteen', title: 'Thunder Road' })
  assert.equal(calls.length, before3, '半截文件不算「没缓存」')
  assert.equal(bruceAgain && bruceAgain.verification.url, 'https://musicbrainz.org/recording/88888888-8888-8888-8888-888888888888', '回落到 .bak 里的那版')
  assert.ok((await readdir(negFile)).every((f) => !f.includes('.tmp-')), '不留临时文件')

  console.log('全部通过（推荐线核实评分统一：偏原版 / 短语转义+limit25 / 缓存 / 翻唱不算 / 负缓存 / 时长佐证 / 网络失败）')
} finally {
  await rm(tmp, { recursive: true, force: true })
}
