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
import { createControlQueue, createControlTool } from '../bundle/host/control.js'
import { createDiagnosticsTool } from '../bundle/host/diagnostics.js'
import { createAmber } from '../bundle/host/amber.js'
import { createMetadataServices } from '../bundle/host/metadata/index.js'
import { attachWorkflowPulse, createAgentTools, registerAgentRoutes, registerMusicCommands } from '../bundle/host/agent-tools.js'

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

test('高阶 AI 三期：歌词库跨曲意象寻宝、两阶段故事歌单（含在线喜欢与防幻觉）、快照路由、斜杠命令与脉搏伴飞', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dshm-agent-high-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const mp3 = join(dir, 'local.mp3')
  await writeFile(mp3, 'x')

  const tracks = [
    { id: 'a1b2c3d4e5f60001', title: '山海', artist: '草东没有派对', album: '丑奴儿', duration: 251, filePath: mp3 },
  ]
  const storage = createStorage({ dataDir: dir })
  await storage.ready
  // 写入带在线可播音源的 likes.json 与两首本地缓存歌词
  await storage.writeJson(join(dir, 'likes.json'), {
    v: 2,
    items: {
      '万能青年旅店::十万嬉皮': {
        key: '万能青年旅店::十万嬉皮',
        title: '十万嬉皮',
        artist: '万能青年旅店',
        album: '万能青年旅店',
        durationMs: 285000,
        sources: { netease: { id: '386540' } },
      },
    },
    dislikes: {},
    removed: {},
  })
  await storage.writeJson(join(dir, 'cache', 'lyrics', 'a1b2c3d4e5f60001.json'), {
    version: 1,
    source: 'lrclib',
    data: {
      synced: true,
      lines: [
        { time: 18.4, text: '我看着末班车驶过海风吹拂的站台', trans: 'Watching the last train pass the windy platform' },
      ],
    },
  })

  const library = makeFakeLibrary(tracks)
  const playback = createPlayback({ validateTrack: (id) => !!library.getRecord(id) })
  const history = createHistory({ storage, library, logger: quiet })
  const playlists = createPlaylists({ storage, library, history, logger: quiet })
  const amber = createAmber({ storage, logger: quiet })
  const { lyrics } = createMetadataServices({ library, storage, logger: quiet })
  const control = createControlQueue({ resultWaitMs: 80, logger: quiet })

  const deps = { storage, playback, library, lyrics, history, playlists, control, amber, diagnostics: quiet }
  const agentTools = createAgentTools(deps)

  // 0) Tool Schema 护栏：固定 5 个工具名，总 JSON Schema <= 7680 Bytes（7.5 KB）
  const allFive = [
    createDiagnosticsTool({ read: () => [] }, { dir }),
    createControlTool({ control, library, storage }),
    ...agentTools,
  ]
  assert.deepEqual(allFive.map((x) => x.name).sort(), ['music_amber', 'music_context', 'music_control', 'music_curate', 'music_diagnostics'])
  const schemaBytes = Buffer.byteLength(JSON.stringify(allFive.map((x) => ({ name: x.name, description: x.description, parameters: x.parameters }))), 'utf8')
  assert.ok(schemaBytes <= 7680, `5 工具 Schema 体积 ${schemaBytes} B 超过 7680 B 护栏`)

  // 1) music_context 歌词意象寻宝（带提前 3 秒的高光 seekSec）
  const ctxTool = agentTools.find((x) => x.name === 'music_context')
  const lyrSearch = await ctxTool.execute({ lyricQuery: '末班车 海风' })
  assert.equal(lyrSearch.ok, true)
  assert.equal(lyrSearch.lyricMatches.hits.length, 1)
  assert.equal(lyrSearch.lyricMatches.hits[0].trackId, 'a1b2c3d4e5f60001')
  assert.equal(lyrSearch.lyricMatches.hits[0].seekSec, 15.4)
  assert.match(lyrSearch.text, /seekSec=15\.4/)

  // 2) music_curate 两阶段故事歌单：recall（含在线喜欢）→ commit（剔除幻觉 ID 并保存 source='story'）
  const curate = agentTools.find((x) => x.name === 'music_curate')
  const recallRes = await curate.execute({ mode: 'recall' })
  assert.equal(recallRes.ok, true)
  assert.equal(recallRes.poolSize, 2)
  assert.ok(recallRes.candidates.some((c) => c.trackId === 'online:netease:386540'))

  const commitRes = await curate.execute({
    mode: 'commit',
    title: '死锁破局 · 收工故事台',
    linerNotes: '献给凌晨跑绿的测试套件',
    autoplay: false,
    picks: [
      { trackId: 'online:netease:386540', reason: '第一幕：卸下紧绷的神经' },
      { trackId: 'fake_hallucinated_999', reason: '幻觉曲目应被自动剔除' },
      { trackId: 'a1b2c3d4e5f60001', reason: '终幕：向着山海收尾' },
    ],
  })
  assert.equal(commitRes.ok, true)
  assert.equal(commitRes.playlist.source, 'story')
  assert.equal(commitRes.playlist.count, 2)
  assert.deepEqual(commitRes.rejectedIds, ['fake_hallucinated_999'])
  assert.equal(commitRes.playlist.items[0].reason, '第一幕：卸下紧绷的神经')

  // 3) GET /dsh-music/api/agent-snapshot 零税芯片序列化路由
  const routes = new Map()
  registerAgentRoutes({ register: (r) => { routes.set(r.path, r.handler); return () => {} } }, { ...deps, agentTools })
  let snapStatus = 0, snapBody = ''
  await routes.get('/dsh-music/api/agent-snapshot')(
    { method: 'GET', url: '/dsh-music/api/agent-snapshot?ref=now' },
    { writeHead(s) { snapStatus = s }, end(b) { snapBody = b } },
  )
  assert.equal(snapStatus, 200)
  assert.match(JSON.parse(snapBody).serialized, /<music_context ref="now">/)

  // 4) /dj 与 /amber 斜杠命令（带 <!--dshm-card:...--> 信封）
  const cmds = new Map()
  const offCmds = registerMusicCommands({
    get: (n) => (n === 'commands' ? { register: (d) => { cmds.set(d.name, d); return () => cmds.delete(d.name) } } : undefined),
  }, { ...deps, agentTools })
  assert.deepEqual([...cmds.keys()].sort(), ['amber', 'dj'])
  const djOut = await cmds.get('dj').handler({ rawInput: '十万嬉皮' })
  assert.equal(djOut.kind, 'success')
  assert.match(djOut.text, /<!--dshm-card:\{"kind":"dj"/)
  const amberOut = await cmds.get('amber').handler({ rawInput: '' })
  assert.equal(amberOut.kind, 'success')
  assert.match(amberOut.text, /<!--dshm-card:\{"kind":"amber"/)
  offCmds()
  assert.equal(cmds.size, 0)

  // 5) attachWorkflowPulse：子代理并发启动广播 active=true，全部结束才广播 active=false
  const bus = new Map()
  const submitted = []
  const offPulse = attachWorkflowPulse({
    on: (ev, fn) => { bus.set(ev, fn); return () => bus.delete(ev) },
  }, {
    control: { submit: async (e) => { submitted.push(e); return { ok: true } } },
    diagnostics: quiet,
  })
  bus.get('subagent/start')({ childId: 'sa-1' })
  bus.get('subagent/start')({ childId: 'sa-2' })
  assert.equal(submitted.length, 1)
  assert.deepEqual([submitted[0].action, submitted[0].active], ['workflow-focus', true])
  bus.get('subagent/end')({ childId: 'sa-1' })
  assert.equal(submitted.length, 1, '还有一个子代理在跑，不应提前退出专注伴飞')
  bus.get('subagent/end')({ childId: 'sa-2' })
  assert.equal(submitted.length, 2)
  assert.deepEqual([submitted[1].action, submitted[1].active], ['workflow-focus', false])
  offPulse()
  assert.equal(bus.size, 0)
})
