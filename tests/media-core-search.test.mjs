/* 0.8.12：media-core 找音源的韧度——多查询变体（原查询失手 → "歌名 歌手 topic" → "audio"）、候选顺位（第一名下不动换第二名）、
 * 同一 id 的瞬时失败重试。全部用假的 yt-dlp / ffmpeg / ffprobe（shell 包装 → 本机 node 跑 fake 工具），不联网。
 * 运行：node --test tests/media-core-search.test.mjs */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm, stat, mkdir } from "node:fs/promises"
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createMediaCore, scoreYtEntries } from '../bundle/host/media-core.js'

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms))

/** 假工具：shell 包装把调用转给 tests/helpers/fake-tool.mjs（用当前 node 跑），行为由 FAKE_SCENARIO 决定，每次调用写 calls.log */
async function fakeTools(t, scenario) {
  const dir = await mkdtemp(join(tmpdir(), 'dshm-fake-'))
  const log = join(dir, 'calls.log')
  const script = fileURLToPath(new URL('./helpers/fake-tool.mjs', import.meta.url))
  const wrap = (name) => {
    const p = join(dir, name)
    const body = `#!/bin/sh\nexport FAKE_LOG="${log}" FAKE_SCENARIO="${scenario}" FAKE_SELF="${name}"\nexec "${process.execPath}" "${script}" "$@"\n`
    return writeFile(p, body, { mode: 0o755 }).then(() => p)
  }
  const [ytdlpPath, ffmpegPath, ffprobePath] = await Promise.all([wrap('yt-dlp'), wrap('ffmpeg'), wrap('ffprobe')])
  t.after(() => rm(dir, { recursive: true, force: true }))
  const calls = async () => (await readFile(log, 'utf8').catch(() => '')).split('\n').filter(Boolean)
  return { dir, log, calls, paths: { ytdlpPath, ffmpegPath, ffprobePath } }
}

const ITEM = { artist: '甲', title: '一', album: '专辑', durationMs: 200000, verification: { source: 'musicbrainz', url: 'https://musicbrainz.org/recording/abc', verifiedAt: Date.now() } }

test('原查询前 10 条全是歌词/现场 → 补搜「歌名 歌手 topic」拿到够好的第一名后就停；第一名视频下不动 → 换第二名候选，封装配上的那个', async (t) => {
  const f = await fakeTools(t, 'a')
  const core = createMediaCore({ config: f.paths, logger: null })
  assert.deepEqual(core.buildQueries('甲', '一'), ['甲 - 一', '一 甲 topic', '一 甲 audio', '一 甲 official'])
  /* 补搜几轮用第一位歌手 + 去掉括号补充的歌名：多人歌手串 / 括号版本说明会让搜索跑偏 */
  assert.deepEqual(core.buildQueries('黄黎 / 李贵中', '珊瑚颂(笛子独奏)'), ['黄黎 / 李贵中 - 珊瑚颂(笛子独奏)', '珊瑚颂 黄黎 topic', '珊瑚颂 黄黎 audio', '珊瑚颂 黄黎 official'])
  assert.deepEqual(core.buildQueries('珍妮& 高志坚', 'Scarborough Fair 斯卡保罗集市').slice(1), ['Scarborough Fair 斯卡保罗集市 珍妮 topic', 'Scarborough Fair 斯卡保罗集市 珍妮 audio', 'Scarborough Fair 斯卡保罗集市 珍妮 official'])
  const outDir = join(f.dir, 'out'), workdir = join(f.dir, 'work')
  const mk = mkdir
  await mk(workdir); await mk(outDir)
  const stages = []
  const res = await core.processItem(ITEM, outDir, workdir, { onStage: (s) => stages.push(s) })
  assert.equal(res.status, 'ok', res.note + '\ncalls: ' + (await f.calls()).join(' | '))
  assert.match(res.note, /（候选 2）/, 'alt1 is ranked #2 → note says so')
  assert.ok((await stat(res.file)).size > 10000, 'final file written by (fake) ffmpeg')
  const calls = await f.calls()
  assert.deepEqual(calls.filter((c) => c.startsWith('search')), ['search 甲 - 一', 'search 一 甲 topic'], 'third variant is not queried once the best is good enough')
  assert.deepEqual(calls.filter((c) => c.startsWith('download')), ['download good1', 'download alt1'], 'members-only best → fall back to #2 instead of hammering the same id')
  assert.deepEqual(stages, ['searching', 'downloading', 'muxing'])
})

test('第一次查询就够好 → 只搜一次；下载瞬时失败 → 同一个 id 再试一次成功', async (t) => {
  const f = await fakeTools(t, 'b')
  const core = createMediaCore({ config: f.paths, logger: null })
  const outDir = join(f.dir, 'out'), workdir = join(f.dir, 'work')
  const mk = mkdir
  await mk(workdir); await mk(outDir)
  const res = await core.processItem(ITEM, outDir, workdir)
  assert.equal(res.status, 'ok', res.note + '\ncalls: ' + (await f.calls()).join(' | '))
  assert.doesNotMatch(res.note, /候选/)
  const calls = await f.calls()
  assert.deepEqual(calls.filter((c) => c.startsWith('search')), ['search 甲 - 一'])
  assert.deepEqual(calls.filter((c) => c.startsWith('download')), ['download only1', 'download only1'])
})

test('所有查询都失败（yt-dlp 报错）→ fail 且 note 带原因；不再继续下载', async (t) => {
  const f = await fakeTools(t, 'c')
  const core = createMediaCore({ config: f.paths, logger: null })
  const outDir = join(f.dir, 'out'), workdir = join(f.dir, 'work')
  const mk = mkdir
  await mk(workdir); await mk(outDir)
  const res = await core.processItem(ITEM, outDir, workdir)
  assert.equal(res.status, 'fail')
  assert.match(res.note, /搜索失败: .*Unable to handle request/)
  const calls = await f.calls()
  assert.equal(calls.filter((c) => c.startsWith('download')).length, 0)
  assert.equal(calls.filter((c) => c.startsWith('search')).length, 4, 'all four variants were tried before giving up')
  await tick()
})

test('buildQueries：缺歌手或歌名时只有一条查询，不会出现 " - " 空查询', async () => {
  const core = createMediaCore({ storage: { dataDir: '/nonexistent' }, config: { ytdlpPath: '/nonexistent/yt-dlp', ffmpegPath: '/nonexistent/ffmpeg', ffprobePath: '/nonexistent/ffprobe' }, logger: null })
  assert.deepEqual(core.buildQueries('', '歌'), [' - 歌'])
  assert.deepEqual(core.buildQueries('歌手', ''), ['歌手 - '])
  assert.deepEqual(core.buildQueries(' ', '歌'), [' - 歌'])
  assert.deepEqual(core.buildQueries('', ' '), [])
})

/* 三十五期：resolveAudioUrl——按视频 id 要音频直链（yt-dlp -g，不下载）；没装 / 会员专享 / id 不像 → null。 */
test('resolveAudioUrl：-g 取直链；没装 yt-dlp 或会员专享 → null；id 校验挡掉乱七八糟的输入', async (t) => {
  const f = await fakeTools(t, 'a')
  const core = createMediaCore({ config: f.paths, logger: null })
  const url = await core.resolveAudioUrl('good1')
  assert.ok(url && /^https?:\/\//.test(url), '假 yt-dlp 给的直链')
  assert.match(url, /id=good1/)
  const calls = await f.calls()
  assert.ok(calls.some((c) => c === 'resolve good1'), '真的问了 yt-dlp（-g 分支）')
  /* 会员专享下不动 → null（不抛错） */
  const f2 = await fakeTools(t, 'd')
  const core2 = createMediaCore({ config: f2.paths, logger: null })
  assert.equal(await core2.resolveAudioUrl('good1'), null)
  /* 没装 yt-dlp（路径不存在 → ENOENT 引导错）→ null */
  const core3 = createMediaCore({ config: { ytdlpPath: '/nonexistent/yt-dlp', ffmpegPath: '/nonexistent/ffmpeg', ffprobePath: '/nonexistent/ffprobe' }, logger: null })
  const pathHas = (await import('node:child_process')).spawnSync('yt-dlp', ['--version'], { stdio: 'ignore' }).status === 0
  assert.equal(await core3.resolveAudioUrl('good1'), pathHas ? null : null, '没装也是 null（PATH 上有就当它给得出，不较真）')
  /* id 校验：空 / 带怪字符 → 不打 yt-dlp */
  assert.equal(await core.resolveAudioUrl(''), null)
  assert.equal(await core.resolveAudioUrl('has space'), null)
  assert.equal(await core.resolveAudioUrl('a/b'), null)
})

/* 「El Dorado (Dubstep Remix)」：歌名自带 remix —— 以前只要标题带 remix 就一律排除，结果选成了 261 秒的原版（时长差 75 秒 → mismatch）。
 * 现在：命中的版本词目标自己也有 → 不排除；目标没有的版本词（Instrumental）照旧排除。不联网，直接喂打分。 */
test('scoreYtEntries：歌名自带 remix → 标题带 remix 的候选不再被排除，按时长选中 remix 版而不是原版', () => {
  const out = scoreYtEntries([
    { id: 'orig', title: 'Two Steps From Hell - El Dorado', channel: 'Two Steps From Hell', duration: 261, view_count: 5000000 },
    { id: 'remix', title: 'Two Steps From Hell - El Dorado (Dubstep Remix)', channel: ' Remixes', duration: 186, view_count: 120000 },
    { id: 'inst', title: 'Two Steps From Hell - El Dorado (Instrumental Remix)', channel: ' Remixes', duration: 186 },
    { id: 'cover', title: 'Two Steps From Hell - El Dorado Dubstep Remix (Cover)', channel: ' Covers', duration: 186 },
  ], { artist: 'Two Steps From Hell', title: 'El Dorado (Dubstep Remix)', targetS: 186 })
  assert.equal(out.ranked[0].entry.id, 'remix', JSON.stringify(out.ranked.map((r) => [r.entry.id, r.score, r.reasons])))
  assert.ok(out.ranked[0].score >= 15, 'remix 版：歌名 +10、时长对上 +8，够有把握')
  assert.equal(out.ranked.find((r) => r.entry.id === 'inst').score, -100, '目标没有的 Instrumental 照旧排除')
  assert.equal(out.ranked.find((r) => r.entry.id === 'cover').score, -100, '目标没有的 Cover 照旧排除')
  /* 目标不带 remix：remix 候选还是排除（旧规则不变） */
  const plain = scoreYtEntries([
    { id: 'orig', title: 'Two Steps From Hell - El Dorado', channel: 'Two Steps From Hell', duration: 261 },
    { id: 'remix', title: 'Two Steps From Hell - El Dorado (Dubstep Remix)', channel: ' Remixes', duration: 186 },
  ], { artist: 'Two Steps From Hell', title: 'El Dorado', targetS: 261 })
  assert.equal(plain.ranked[0].entry.id, 'orig')
  assert.deepEqual(plain.ranked[1].reasons, ['bad:remix'])
})

test('searchCandidates 支持 maxQueries 与 timeoutMs 覆盖（在线即时兜底只跑前 N 轮变体，不拖满四轮）', async (t) => {
  const f = await fakeTools(t, 'c')
  const core = createMediaCore({ config: f.paths, logger: null })
  const res = await core.searchCandidates({ artist: '甲', title: '一', targetS: 200, maxQueries: 2, timeoutMs: 5000 })
  assert.equal(res.ranked.length, 0)
  const searches = (await f.calls()).filter((c) => c.startsWith('search '))
  assert.deepEqual(searches, ['search 甲 - 一', 'search 一 甲 topic'], 'maxQueries=2 时最多只搜两轮变体')
})
