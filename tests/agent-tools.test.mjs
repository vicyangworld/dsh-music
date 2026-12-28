/** AI-Native 工具（music_context / music_curate / music_amber）单测（不出网、零幻觉）。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStorage } from '../bundle/host/storage.js'
import { createPlayback } from '../bundle/host/playback.js'
import { createHistory } from '../bundle/host/history.js'
import { createPlaylists } from '../bundle/host/playlists.js'
import { createControlQueue } from '../bundle/host/control.js'
import { createAmber } from '../bundle/host/amber.js'
import { createMetadataServices } from '../bundle/host/metadata/index.js'
import { createAgentTools } from '../bundle/host/agent-tools.js'

const quiet = { warn() {}, error() {}, info() {}, log() {} }

function makeFakeLibrary(tracks) {
  const byId = new Map(tracks.map((t) => [t.id, { id: t.id, filePath: t.filePath, meta: { title: t.title, artist: t.artist, album: t.album, duration: t.duration } }]))
  return {
    snapshot: () => ({ scannedAt: 1, tracks }),
    ensureScanned: async () => ({ scannedAt: 1, tracks }),
    getRecord: (id) => byId.get(id),
  }
}

test('music_context：读取当前在播曲目、本地歌词窗口、30 天画像与最近声音琥珀', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dshm-agent-ctx-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const mp3 = join(dir, '晴天.mp3')
  const lrc = join(dir, '晴天.lrc')
  await writeFile(mp3, 'x')
  await writeFile(lrc, '[00:00.00]故事的小黄花\n[00:05.00]从出生那年就飘着\n[00:10.00]童年的荡秋千\n')

  const tracks = [{ id: 'a1b2c3d4e5f60001', title: '晴天', artist: '周杰伦', album: '叶惠美', duration: 269, filePath: mp3 }]
  const storage = createStorage({ dataDir: dir })
  await storage.ready
  const library = makeFakeLibrary(tracks)
  const playback = createPlayback({ validateTrack: (id) => !!library.getRecord(id) })
  const history = createHistory({ storage, library, logger: quiet })
  const amber = createAmber({ storage, logger: quiet })
  const { lyrics } = createMetadataServices({ library, storage, logger: quiet })

  await history.append({ trackId: tracks[0].id, completion: 0.96 })
  await amber.add({ title: '晴天', artist: '周杰伦', lyric: '故事的小黄花', note: '开篇回忆' })
  playback.report({
    trackId: tracks[0].id,
    status: 'playing',
    position: 6.2,
    duration: 269,
    nowMeta: { id: tracks[0].id, title: '晴天', artist: '周杰伦', album: '叶惠美', duration: 269, focusMode: true },
  })

  const tools = createAgentTools({ playback, library, lyrics, history, amber, diagnostics: quiet })
  const ctxTool = tools.find((x) => x.name === 'music_context')
  const res = await ctxTool.execute({})

  assert.equal(res.ok, true)
  assert.equal(res.nowPlaying.status, 'playing')
  assert.equal(res.nowPlaying.track.title, '晴天')
  assert.equal(res.nowPlaying.focusMode, true)
  assert.equal(res.lyrics.currentLine, '从出生那年就飘着')
  assert.equal(res.lyrics.window.length, 3)
  assert.equal(res.profile.plays, 1)
  assert.equal(res.recentAmber.length, 1)
  assert.match(res.text, /从出生那年就飘着/)
  assert.match(res.text, /专注声场/)
})

test('music_curate & music_amber：零幻觉本地策展并立即起播 + 自动抓取当前词句封存琥珀', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dshm-agent-curate-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const mp3a = join(dir, 'a.mp3')
  const lrca = join(dir, 'a.lrc')
  const mp3b = join(dir, 'b.mp3')
  await writeFile(mp3a, 'a')
  await writeFile(lrca, '[00:02.00]他明白 他明白 我给不起\n')
  await writeFile(mp3b, 'b')

  const tracks = [
    { id: 'a1b2c3d4e5f60001', title: '山海', artist: '草东没有派对', album: '丑奴儿', duration: 251, filePath: mp3a },
    { id: 'a1b2c3d4e5f60002', title: '夜晚的爵士', artist: 'Miles Demo', album: 'Jazz Night', duration: 240, filePath: mp3b },
  ]
  const storage = createStorage({ dataDir: dir })
  await storage.ready
  const library = makeFakeLibrary(tracks)
  const playback = createPlayback({ validateTrack: (id) => !!library.getRecord(id) })
  const history = createHistory({ storage, library, logger: quiet })
  const playlists = createPlaylists({ storage, library, history, logger: quiet })
  const amber = createAmber({ storage, logger: quiet })
  const { lyrics } = createMetadataServices({ library, storage, logger: quiet })
  const control = createControlQueue({ resultWaitMs: 300, logger: quiet })

  // 模拟一个已连接的客户端执行者
  const poller = (async () => {
    const { actions } = await control.pending(2000, { cid: 'test-win' })
    for (const a of actions) {
      assert.equal(a.action, 'play')
      assert.equal(a.source.kind, 'playlist')
      control.report(a.id, { ok: true, track: tracks[0] })
    }
  })()

  const tools = createAgentTools({ playback, library, lyrics, history, playlists, control, amber, diagnostics: quiet })
  const curate = tools.find((x) => x.name === 'music_curate')
  const curRes = await curate.execute({
    title: '深夜编码心流',
    linerNotes: '留一盏暖灯，让思绪安稳落地',
    durationMin: 30,
    autoplay: true,
  })
  await poller

  assert.equal(curRes.ok, true)
  assert.equal(curRes.played, true)
  assert.equal(curRes.playlist.title, '深夜编码心流')
  assert.match(curRes.playlist.desc, /留一盏暖灯/)
  assert.ok(curRes.playlist.count >= 1)

  // 验证 music_amber 自动抓当前唱到的歌词并封存
  playback.report({ trackId: tracks[0].id, status: 'playing', position: 3.5, duration: 251 })
  const amberTool = tools.find((x) => x.name === 'music_amber')
  const saved = await amberTool.execute({ action: 'save', note: '刚好写完策展工具' })
  assert.equal(saved.ok, true)
  assert.equal(saved.item.lyric, '他明白 他明白 我给不起')
  assert.equal(saved.item.note, '刚好写完策展工具')

  const list = await amberTool.execute({ action: 'list' })
  assert.equal(list.ok, true)
  assert.equal(list.total, 1)
})
