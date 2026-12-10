/** §3.2 重启续播（host/playback.js）：播放状态落 playback.json、启动恢复、队列整份（含没入库的在线 / 试听条目）的校验。
 *   node --test tests/playback-session.test.mjs */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createPlayback, MAX_QUEUE } from '../bundle/host/playback.js'
import { createStorage } from '../bundle/host/storage.js'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 内存里的 persist：load 读 saved，save 写 saved（顺手记次数）。 */
function memPersist(initial = null) {
  const p = { saved: initial, saves: 0, fail: false }
  return {
    p,
    persist: {
      load: async () => p.saved,
      save: async (state) => { if (p.fail) throw new Error('disk full'); p.saved = JSON.parse(JSON.stringify(state)); p.saves += 1 },
    },
  }
}

const ONLINE = { id: 'like:netease:1', title: '在线一首', artist: '甲', audioUrl: '/dsh-music/stream?provider=netease&id=1', preview: true, duration: 30 }

test('队列整份 queueFull：库里的是 id 字符串，没入库的在线条目是行内对象；不认识的字段丢掉、外站地址不收', () => {
  const playback = createPlayback({ validateTrack: (id) => id === 'aaaaaaaa' })
  playback.report({
    trackId: 'aaaaaaaa',
    queue: ['aaaaaaaa'],
    queueFull: ['aaaaaaaa', { ...ONLINE, evil: 'x'.repeat(10), audioUrl: ONLINE.audioUrl, coverUrl: 'https://p1.example/cover.jpg', secret: 'tok' }],
    queueIndex: 1,
  })
  const st = playback.get()
  assert.deepEqual(st.queueFull, ['aaaaaaaa', { id: ONLINE.id, title: ONLINE.title, artist: ONLINE.artist, audioUrl: ONLINE.audioUrl, coverUrl: 'https://p1.example/cover.jpg', duration: 30, preview: true }])
  assert.equal(st.queueIndex, 1)
  /* 队列只认「库里的」或「整份里有行内条目的」id，与整份互不影响 */
  assert.deepEqual(st.queue, ['aaaaaaaa'])
})

test('队列 id：库里的必须在曲库（S1-003）；没入库的在线 / 试听条目在 queueFull 里有行内条目才收——下一首照队列原顺序点（本地歌放完先播紧挨着的在线那首，不再跳过 / 原地重播）', () => {
  const playback = createPlayback({ validateTrack: (id) => id === 'aaaaaaaa' || id === 'bbbbbbbb' })
  playback.report({ trackId: 'aaaaaaaa', queue: ['aaaaaaaa', ONLINE.id, 'bbbbbbbb'], queueFull: ['aaaaaaaa', ONLINE, 'bbbbbbbb'], queueIndex: 0 })
  assert.deepEqual(playback.get().queue, ['aaaaaaaa', ONLINE.id, 'bbbbbbbb'])
  assert.equal(playback.nextTrack('aaaaaaaa').trackId, ONLINE.id, '本地歌放完 → 先播紧挨着的在线那首')
  assert.equal(playback.nextTrack(ONLINE.id).trackId, 'bbbbbbbb')
  assert.equal(playback.nextTrack('bbbbbbbb').trackId, 'aaaaaaaa', '到队尾回头')
  /* 整份里没有它的行内条目 → 既不在曲库也没法放，整份不收、状态不动 */
  const before = JSON.stringify(playback.get())
  assert.throws(() => playback.report({ queue: ['aaaaaaaa', 'like:netease:1'], queueFull: ['aaaaaaaa'] }), (err) => err.message === 'queue 含不存在于曲库的 trackId')
  assert.equal(JSON.stringify(playback.get()), before)
  /* 没带队列的上报不动它；没带 queueFull 的队列上报按状态里已有的整份来认 */
  playback.report({ status: 'paused' })
  playback.report({ queue: ['aaaaaaaa', ONLINE.id] })
  assert.deepEqual(playback.get().queue, ['aaaaaaaa', ONLINE.id])
})

test('queueFull 校验：不是数组 / 超长 / 条目既不是 id 也不是带 id 的对象 / 下标为负，都报中文错误且不改状态', () => {
  const playback = createPlayback()
  const bad = [
    [{ queueFull: 'x' }, 'queueFull 必须是数组'],
    [{ queueFull: new Array(MAX_QUEUE + 1).fill('a') }, `队列最多 ${MAX_QUEUE} 条`],
    [{ queueFull: [42] }, 'queueFull 的条目必须是曲目 id 字符串或带 id 的对象'],
    [{ queueFull: [{ title: '没有 id' }] }, 'queueFull 的条目必须是曲目 id 字符串或带 id 的对象'],
    [{ queueFull: [{ id: '' }] }, 'queueFull 的条目必须是曲目 id 字符串或带 id 的对象'],
    [{ queueFull: ['ok'], queueIndex: -2 }, 'queueIndex 必须是不小于 -1 的整数'],
    [{ queueFull: ['ok'], queueIndex: 1.5 }, 'queueIndex 必须是不小于 -1 的整数'],
    [{ queueFull: [{ id: 'x', audioUrl: 12 }] }, 'audioUrl 必须是字符串'],
  ]
  for (const [patch, msg] of bad) {
    assert.throws(() => playback.report(patch), (err) => err.message === msg, JSON.stringify(patch))
  }
  assert.equal(playback.get().updatedAt, 0)
})

test('行内条目的 audioUrl 只认 /dsh-music/ 开头的本站地址；别的前缀（含 //example）整段不存', () => {
  const playback = createPlayback()
  playback.report({ queueFull: [
    { id: 'a', audioUrl: 'https://evil.example/a.mp3' },
    { id: 'b', audioUrl: '//evil.example/a.mp3' },
    { id: 'c', audioUrl: '/dsh-music/audio/c' },
    { id: 'd' },
    { id: 'e', title: 7, duration: -1, coverUrl: 'javascript:alert(1)', preview: 'yes', clipStartMs: 12 },
  ] })
  assert.deepEqual(playback.get().queueFull, [
    { id: 'a' }, { id: 'b' }, { id: 'c', audioUrl: '/dsh-music/audio/c' }, { id: 'd' },
    { id: 'e', clipStartMs: 12 },
  ])
})

test('上报后防抖落盘：连续上报只写最后一次；flush 立刻写；写失败不抛', async () => {
  const { p, persist } = memPersist()
  const playback = createPlayback({ persist, debounceMs: 8 })
  playback.report({ trackId: null, position: 1 })
  playback.report({ position: 2 })
  playback.report({ position: 3 })
  assert.equal(p.saves, 0, '防抖窗口内还没写')
  await playback.flush()
  assert.equal(p.saves, 1)
  assert.equal(p.saved.position, 3)
  assert.equal(p.saved.status, 'stopped')
  /* 没有新上报 → flush 不再写 */
  await playback.flush()
  assert.equal(p.saves, 1)
  /* 防抖到点自己写 */
  playback.report({ position: 4 })
  await sleep(30)
  assert.equal(p.saves, 2)
  assert.equal(p.saved.position, 4)
  /* 写失败：吞掉，状态照常留在内存 */
  p.fail = true
  playback.report({ position: 5 })
  await playback.flush()
  assert.equal(playback.get().position, 5)
})

test('启动恢复：playback.json 里有上次的状态 → ready() 给回恢复后的状态；状态记成 paused（重启后没有声音）；到头的位置从头算', async () => {
  const { p, persist } = memPersist({
    trackId: 'aaaaaaaa', status: 'playing', position: 199.5, duration: 200, volume: 0.5,
    queue: ['aaaaaaaa', 'bbbbbbbb'], shuffle: true, repeat: 'all', mode: 'shuffle',
    queueFull: ['aaaaaaaa', ONLINE, 'bbbbbbbb'], queueIndex: 1, updatedAt: 123,
  })
  const playback = createPlayback({ validateTrack: (id) => id === 'aaaaaaaa' || id === 'bbbbbbbb', persist })
  assert.equal((await playback.ready()).trackId, 'aaaaaaaa', 'ready 等恢复做完')
  const st = playback.get()
  assert.equal(st.status, 'paused')
  assert.equal(st.position, 0, '位置已经到片尾（duration - 1 以内）→ 从头听')
  assert.equal(st.duration, 200)
  assert.equal(st.volume, 0.5)
  assert.deepEqual(st.queue, ['aaaaaaaa', 'bbbbbbbb'])
  assert.deepEqual(st.queueFull, ['aaaaaaaa', ONLINE, 'bbbbbbbb'])
  assert.equal(st.queueIndex, 1)
  assert.equal(st.shuffle, true)
  assert.equal(st.repeat, 'all')
  /* 恢复不算新上报：不触发落盘 */
  await playback.flush()
  assert.equal(p.saves, 0)
})

test('启动恢复：没到头的位置原样保留；半截 / 字段非法的存档逐项丢弃，坏字段不会进状态', async () => {
  const { persist } = memPersist({
    trackId: 'aaaaaaaa', status: 'playing', position: 42.25, duration: 200,
    queue: ['aaaaaaaa', 7], repeat: 'loop', volume: 9, queueFull: [{ id: 'x', audioUrl: 'https://evil.example/' }, 'aaaaaaaa'], queueIndex: 1.2,
  })
  const playback = createPlayback({ validateTrack: () => true, persist })
  const st = await playback.ready()
  assert.equal(st.position, 42.25)
  assert.equal(st.status, 'paused')
  assert.deepEqual(st.queue, ['aaaaaaaa'], '队列里的非字符串丢掉')
  assert.equal(st.repeat, 'off', '不认识的 repeat 回默认')
  assert.equal(st.volume, 1, '音量越界回默认')
  assert.deepEqual(st.queueFull, [{ id: 'x' }, 'aaaaaaaa'])
  assert.equal(st.queueIndex, 1, 'queueIndex 非法 → 用 trackId 在整份里对回那一首')
})

test('启动恢复：没有存档 / 存档是 null / 读盘抛错 → ready() 给回初始状态；恢复完成前先来的上报优先，存档不覆盖它', async () => {
  const empty = createPlayback({ persist: { load: async () => null, save: async () => {} } })
  assert.equal((await empty.ready()).trackId, null)
  const broken = createPlayback({ persist: { load: async () => { throw new Error('ENOENT') }, save: async () => {} } })
  assert.equal((await broken.ready()).status, 'stopped')
  const notJson = createPlayback({ persist: { load: async () => 'garbage', save: async () => {} } })
  assert.equal((await notJson.ready()).trackId, null)

  let release
  const slow = createPlayback({ persist: {
    load: () => new Promise((r) => { release = () => r({ trackId: 'old', position: 5, queueFull: ['old'], queueIndex: 0 }) }),
    save: async () => {},
  } })
  slow.report({ trackId: 'new', position: 9, queueFull: ['new'], queueIndex: 0 })
  release()
  assert.equal((await slow.ready()).trackId, 'new', '等存档的时候窗口已经播上了 → 以窗口为准')
})

test('停用的那一拍：真的落到磁盘上是 playback.json（原子写，带 .bak），重开读得回来', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dshm-pb-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const storage = createStorage({ dataDir: root })
  const file = join(storage.dataDir, 'playback.json')
  const make = () => createPlayback({ persist: { load: () => storage.readJson(file, null), save: (state) => storage.writeJson(file, state, { pretty: true }) }, debounceMs: 60_000 })
  const first = make()
  first.report({ trackId: 'aaaaaaaa', status: 'playing', position: 77, duration: 200, queue: ['aaaaaaaa'], queueFull: ['aaaaaaaa'], queueIndex: 0 })
  await first.flush()
  const onDisk = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(onDisk.position, 77)
  assert.equal(onDisk.queueFull[0], 'aaaaaaaa')
  first.report({ position: 78 })
  await first.flush()
  assert.ok(JSON.parse(await readFile(file + '.bak', 'utf8')).position === 77, '上一版留在 .bak')
  /* 重开 */
  const second = make()
  const st = await second.ready()
  assert.equal(st.trackId, 'aaaaaaaa')
  assert.equal(st.position, 78)
  assert.equal(st.status, 'paused')
})
