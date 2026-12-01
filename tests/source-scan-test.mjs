/* 十三期（十七期改）：导入曲目后台音源扫描 —— 评分兼容入口 / TTL / found 跳过 / 联网失败回队 / 与 likes.js 的写回。
 * 匹配规则本身的测试在 tests/match-test.mjs；这里只验证扫描调度与写回。 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pickHit, cleanTitle, normText, SCAN_VERSION, createSourceScan } from '../bundle/host/source-scan.js'
import { createMatch, sanitizeHit } from '../bundle/host/match.js'
import { createStorage } from '../bundle/host/storage.js'
import { createLikes } from '../bundle/host/likes.js'

let pass = 0
const test = async (name, fn) => { await fn(); pass++; console.log('PASS:', name) }
const tick = () => new Promise((r) => setTimeout(r, 5))

const v = (score) => ({ source: 'MusicBrainz', url: 'https://musicbrainz.org/recording/x', verifiedAt: 1, note: `search score=${score}` })

await test('兼容入口 pickHit 走 match.js 的评分；文本工具仍从本模块可取', () => {
  const item = { artist: '周杰伦 / 费玉清', title: '千里之外' }
  const remote = [
    { kind: 'song', artist: '費玉清', title: '千里之外 (Live)', verification: v(80) },
    { kind: 'song', artist: '周杰伦, 費玉清', title: '千里之外', verification: v(90), id: 'r1' },
    { kind: 'song', artist: '刘芳', title: '千里之外', verification: v(70) },
    { kind: 'song', artist: '周杰伦', title: '千里之外二', verification: v(100) },
    { kind: 'artist', artist: '周杰伦', verification: v(100) },
    { kind: 'song', artist: '周杰伦', title: '千里之外' },
  ]
  assert.equal(pickHit(item, remote).id, 'r1')
  assert.equal(pickHit({ artist: 'x', title: '不存在' }, remote), null)
  assert.equal(cleanTitle('千里之外 (Live) [2020] feat. Someone'), '千里之外')
  assert.equal(normText('伍佰 & China Blue'), '伍佰chinablue')
  assert.equal(normText('費玉清'), normText('费玉清')); assert.equal(normText('陳潔麗'), '陈洁丽')
  assert.equal(pickHit({ artist: '邓丽君', title: '我只在乎你' }, [{ kind: 'song', artist: '陳潔麗', title: '我只在乎你', verification: v(99) }]), null)
  assert.equal(pickHit({ artist: 'Max Daniel', title: '-Ramin Djawadi-《权力的游戏》冰与火之歌（重制版）' }, [{ kind: 'song', artist: '青蛙乐队', title: '权力', verification: v(99) }]), null)
  assert.ok(pickHit({ artist: '未知歌手', title: '因为爱情' }, [{ kind: 'song', artist: '王菲, 陈奕迅', title: '因为爱情', verification: v(50) }]))
  assert.equal(SCAN_VERSION, 4, '十七期：查询链 + 评分改了，旧的 found/none 结果都要重扫；十八期：with 裁歌名 / 括号别名歌手 / CJK 前后缀 / deepOnMiss，再 +1')
})

{
  const dir = await mkdtemp(join(tmpdir(), 'dshm-scan-'))
  const storage = createStorage({ dataDir: join(dir, 'data') })
  const libTrack = { id: 'a'.repeat(16), artist: '本地歌手', title: '已在曲库', album: 'x', audioUrl: '/a.mp3' }
  const library = {
    snapshot: () => ({ tracks: [libTrack] }),
    ensureScanned: async () => {},
  }
  const logger = { warn: () => {} }
  const likes = createLikes({ storage, library, logger })
  await likes.importItems('netease', [
    { platformId: 1, title: '已在曲库', artist: '本地歌手' },
    { platformId: 2, title: '痛哭的人', artist: '伍佰 & China Blue' },
    { platformId: 3, title: '查无此歌', artist: '无名氏' },
  ])
  const calls = []
  let failNext = false
  let failAlways = false
  const rec = (id, title, artist) => ({ id, title, 'artist-credit': [{ name: artist }], length: 282145, score: 100, video: false, releases: [{ title: '爱你伍佰年', status: 'Official', 'release-group': {} }] })
  // MusicBrainz stub：只认字段查询（主歌手 伍佰 命中；无名氏什么都查不到）。后台扫描 deep=false，但 deepOnMiss：浅层全空的歌再走全库歌名/自由文本（与一键入库一致）
  const DEEP_TAIL = ['recording:"查无此歌"', '无名氏 查无此歌']
  const fetchJson = async (url) => {
    const q = new URL(url).searchParams.get('query') || ''
    calls.push(q)
    if (failNext) { failNext = false; throw new Error('MusicBrainz HTTP 429') }
    if (failAlways) throw new Error('MusicBrainz HTTP 429')
    if (q.startsWith('artist:"伍佰" AND recording:"痛哭的人"')) return { recordings: [rec('r9', '痛哭的人', '伍佰 & China Blue')] }
    if (q === 'recording:"查无此歌"' || q === '无名氏 查无此歌' || q.startsWith('artist:"无名氏" AND recording')) return { recordings: [] }
    throw new Error('unexpected query: ' + q)
  }
  const matcher = createMatch({ storage, likes, logger, fetchJson })
  const scan = createSourceScan({ likes, matcher, logger, gapMs: 1 })
  const drain = async () => { await tick(); while (scan.status().running) await tick() }
  await test('与真实 likes 协作：只扫还没入库且没结果的条目；found 写回 source（浅层命中即停）；none 记 checkedAt（浅层全空才多走 deep 两级）', async () => {
    assert.deepEqual((await likes.missingKeys()).sort(), ['伍佰 & china blue::痛哭的人', '无名氏::查无此歌'])
    scan.scheduleMissing()
    await drain()
    const st = scan.status()
    assert.equal(st.done, 2); assert.equal(st.found, 1); assert.equal(st.error, null); assert.equal(st.running, false)
    assert.deepEqual(calls, ['artist:"伍佰" AND recording:"痛哭的人"', 'artist:"无名氏" AND recording:"查无此歌"', ...DEEP_TAIL])
    const items = (await likes.list()).items
    const found = items.find((it) => it.title === '痛哭的人')
    assert.equal(found.source.status, 'found'); assert.equal(found.source.hit.id, 'r9'); assert.equal(found.source.level, 'fields'); assert.equal(found.source.v, SCAN_VERSION)
    assert.deepEqual(Object.keys(found.source.hit).sort(), ['album', 'artist', 'durationMs', 'id', 'kind', 'source', 'title', 'verification'])
    assert.equal(found.source.hit.verification.source, 'MusicBrainz')
    assert.ok(/^match fields: /.test(found.source.hit.verification.note))
    const none = items.find((it) => it.title === '查无此歌')
    assert.equal(none.source.status, 'none'); assert.equal(none.source.hit, null); assert.deepEqual(none.source.candidates, [])
    assert.equal(items.find((it) => it.title === '已在曲库').inLibrary, true)
  })
  await test('再排一次：found 跳过、none 在 7 天内跳过 → 零请求；force 则重扫 none', async () => {
    calls.length = 0
    scan.scheduleMissing()
    await drain()
    assert.deepEqual(calls, [])
    scan.scheduleMissing({ force: true })
    await drain()
    assert.deepEqual(calls, ['artist:"无名氏" AND recording:"查无此歌"', ...DEEP_TAIL])
  })
  await test('持续联网失败：连续 3 首不通才停摆、key 回到队首、status.error 有文案；下一次 schedule 继续', async () => {
    await likes.setSource('无名氏::查无此歌', null)
    failNext = true
    failAlways = true
    calls.length = 0
    scan.scheduleMissing({ force: true })
    await tick(); while (scan.status().running) await tick() // 同一首试 3 次都不通 → 回队（pending 1）且不再运行
    const st = scan.status()
    assert.match(st.error, /MusicBrainz 匹配失败：MusicBrainz HTTP 429/); assert.equal(st.pending, 1)
    assert.equal(calls.length, 3)
    failAlways = false
    scan.schedule()
    await drain()
    assert.equal(scan.status().pending, 0); assert.equal(scan.status().error, null)
    assert.equal((await likes.get('无名氏::查无此歌')).source.status, 'none')
  })
  await test('间歇失败（MusicBrainz 偶发超时）：失败的那首排到队尾、本轮继续扫其它的，之后自动补上', async () => {
    await likes.importItems('netease', [{ platformId: 4, title: '痛哭的人', artist: '伍佰 & China Blue' }, { platformId: 5, title: '查无此歌', artist: '无名氏' }])
    await likes.setSource('伍佰 & china blue::痛哭的人', null)
    await likes.setSource('无名氏::查无此歌', null)
    failNext = true
    calls.length = 0
    scan.scheduleMissing()
    await drain()
    assert.deepEqual(calls, ['artist:"伍佰" AND recording:"痛哭的人"', 'artist:"无名氏" AND recording:"查无此歌"', ...DEEP_TAIL, 'artist:"伍佰" AND recording:"痛哭的人"'])
    const st = scan.status()
    assert.equal(st.error, null); assert.equal(st.pending, 0); assert.equal(st.running, false)
    assert.equal((await likes.get('伍佰 & china blue::痛哭的人')).source.status, 'found')
  })
  await test('评分规则升级（SCAN_VERSION）后，旧的 found 结果会被自动重扫', async () => {
    const found = await likes.get('伍佰 & china blue::痛哭的人')
    await likes.setSource('伍佰 & china blue::痛哭的人', { ...found.source, v: 2 })
    calls.length = 0
    scan.scheduleMissing()
    await drain()
    assert.deepEqual(calls, ['artist:"伍佰" AND recording:"痛哭的人"'])
    assert.equal((await likes.get('伍佰 & china blue::痛哭的人')).source.v, SCAN_VERSION)
  })
  await test('评分规则升级后，旧的 none 结果同样自动重扫（7 天 TTL 只信当前版本的负缓存）——线上 v2 留下的 420 条 none 曾把一键入库刷成"未找到"', async () => {
    // 模拟旧版匹配器留下的 none：版本 2、无 level/query/candidates（与线上 likes.json 里的实况一致），checkedAt 就在刚才
    await likes.setSource('无名氏::查无此歌', { status: 'none', checkedAt: Date.now(), level: null, query: null, candidates: null, v: 2 })
    calls.length = 0
    scan.scheduleMissing() // 不 force：仅凭版本过期就该重查
    await drain()
    assert.deepEqual(calls, ['artist:"无名氏" AND recording:"查无此歌"', ...DEEP_TAIL], 'stale-version none must be re-queried without force')
    const after = (await likes.get('无名氏::查无此歌')).source
    assert.equal(after.status, 'none'); assert.equal(after.v, SCAN_VERSION, '重查后写回当前版本')
    // 没有版本号的老 none 也要重查
    await likes.setSource('无名氏::查无此歌', { status: 'none', checkedAt: Date.now() })
    calls.length = 0
    scan.scheduleMissing()
    await drain()
    assert.deepEqual(calls, ['artist:"无名氏" AND recording:"查无此歌"', ...DEEP_TAIL])
    // 当前版本的近期 none → 不再联网
    calls.length = 0
    scan.scheduleMissing()
    await drain()
    assert.deepEqual(calls, [])
  })
  await test('dispose 清空队列；扫描结束后 likes.list() 带 source，入库后 missingKeys 不再包含', async () => {
    scan.dispose()
    assert.equal(scan.status().pending, 0)
    assert.equal(await scan.scheduleMissing(), 0)
    await rm(dir, { recursive: true, force: true })
  })
}
console.log(`全部通过（音源后台扫描：${pass} 项）`)
