/** 环境自检（清单 §4.4，host/env-probe.js）：数据目录 / 剩余空间 / 曲库根 / 上次扫描 / 三个二进制 / 平台登录态 / 媒体路由 / 跨源规则，
 *  一项一行；music_diagnostics 加 probe 动作现查现记，启动后也落一次盘。
 *   node --test tests/env-probe.test.mjs */
import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createDiagnostics, createDiagnosticsTool } from '../bundle/host/diagnostics.js'
import { createEnvProbe, recordProbe } from '../bundle/host/env-probe.js'

const GB = 1024 ** 3
const NOW = new Date(2026, 11, 11, 4, 30).getTime() // 本地时间 12-11 04:30
const ID = '0123456789abcdef'
const X = 'fedcba9876543210'
const Y = 'aaaaaaaaaaaaaaaa'
const ORIGIN = 'http://127.0.0.1:53079'

async function makeRoot(t) {
  const root = await mkdtemp(join(tmpdir(), 'dshm-probe-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 30 }))
  return root
}

/** 假 fetch：script(url, init) 回 { status, headers, body } 或抛；calls 记下每次请求。 */
function fakeFetch(script) {
  const calls = []
  const fn = async (url, init = {}) => {
    calls.push([String(url), init])
    const r = script(String(url), init)
    if (r instanceof Error) throw r
    return { status: r.status, headers: { get: (k) => r.headers?.[k.toLowerCase()] ?? null }, text: async () => r.body ?? '' }
  }
  fn.calls = calls
  return fn
}

const NOT_OURS = { status: 404, headers: { 'content-type': 'text/html' }, body: '<h1>Not Found</h1>' }
const ALIVE = { status: 404, headers: { 'content-type': 'application/json; charset=utf-8' }, body: '{"error":"曲目不存在或尚未扫描，请先重新扫描"}' }

function build(over = {}) {
  const deps = {
    storage: { dataDir: '/tmp/dshm-probe-data' },
    config: {},
    library: { directories: [], snapshot: () => ({ scannedAt: 0, tracks: [] }), getRecord: () => undefined },
    accounts: { summary: async () => ({ netease: null, qq: null, qishui: null }) },
    webServer: { getOrigin: () => ORIGIN },
    fetch: fakeFetch(() => ALIVE),
    binResolver: { resolve: () => null, pathDirs: () => ['/usr/bin'] },
    statfs: async () => ({ bsize: 4096, bavail: Math.round(50 * GB / 4096), blocks: Math.round(500 * GB / 4096) }),
    now: () => NOW,
    runtime: { node: 'v22.22.3', os: 'darwin arm64', version: '0.8.28' },
    ...over,
  }
  return { probe: createEnvProbe(deps), deps }
}

/** 一个本地曲目：id → dataDir/a.mp3（文件由调用方先写好）；fetch 对它的 Range 请求回 206。 */
function withTrack(dataDir, { cors = true } = {}) {
  const filePath = join(dataDir, 'a.mp3')
  const library = {
    directories: [{ source: 'custom', path: dataDir }],
    snapshot: () => ({ scannedAt: NOW - 60_000, tracks: [{ id: ID }] }),
    getRecord: (id) => (id === ID ? { id, filePath } : undefined),
  }
  const fetch = fakeFetch((_url, init) => (init.headers?.Range
    ? { status: 206, headers: cors ? { 'access-control-allow-origin': ORIGIN } : {} }
    : ALIVE))
  return { library, fetch, filePath }
}

const shape = (items) => items.map((i) => `${i.k}:${i.s}`)
const byKey = (items, k) => items.find((i) => i.k === k)
const pick = (item) => [item.s, item.t]

test('全绿的样子：顺序固定、一项一行、文案是人话', async (t) => {
  const dataDir = await makeRoot(t)
  await writeFile(join(dataDir, 'a.mp3'), 'x')
  const { library, fetch } = withTrack(dataDir)
  const { probe } = build({
    storage: { dataDir }, library, fetch,
    accounts: { summary: async () => ({ netease: { uid: 'u1', nickname: '小杨', loginAt: NOW - 86_400_000 }, qq: null, qishui: null }) },
    binResolver: { resolve: (n) => `/opt/homebrew/bin/${n}`, pathDirs: () => ['/usr/bin'] },
  })
  const items = await probe.probe()
  assert.deepEqual(shape(items), [
    'runtime:ok', 'dataDir:ok', 'disk:ok', `root:${dataDir}:ok`, 'scan:info',
    'bin:yt-dlp:ok', 'bin:ffmpeg:ok', 'bin:ffprobe:ok',
    'login:info', 'media:ok', 'cors:info',
  ])
  const text = Object.fromEntries(items.map((i) => [i.k, i.t]))
  assert.equal(text.runtime, '运行环境：Node v22.22.3 · darwin arm64 · 插件 0.8.28')
  assert.equal(text.dataDir, `数据目录可写：${dataDir}`)
  assert.equal(text.disk, '数据目录所在盘剩余 50.0 GB / 共 500.0 GB')
  assert.equal(text.scan, '上次扫描：12-11 04:29（索引里共 1 首）')
  assert.equal(text['bin:yt-dlp'], 'yt-dlp：/opt/homebrew/bin/yt-dlp（常见目录里找到）')
  assert.equal(text.login, '网易云：已登录（小杨，12-10 登录） · QQ 音乐：未登录 · 汽水音乐：未登录')
  assert.equal(text.media, '媒体路由自测：GET /dsh-music/audio/0123456789abcdef 回 206，跨源头齐')
  assert.equal(text.cors, `媒体跨源：放行 dsh-app://app、${ORIGIN}；https://example.com 不放行`)
  assert.equal(text[`root:${dataDir}`], `曲库根存在：${dataDir}（来源 custom，磁盘上 1 首 / 索引里 1 首）`)
  // 真发出去的请求：带 Range、带 Origin（就是浏览器接进 Web Audio 时的样子）
  assert.equal(fetch.calls.length, 1)
  assert.equal(fetch.calls[0][0], `${ORIGIN}/dsh-music/audio/${ID}`)
  assert.equal(fetch.calls[0][1].headers.Range, 'bytes=0-1')
  assert.equal(fetch.calls[0][1].headers.Origin, ORIGIN)
  // 每项都是单行；自检不留临时文件
  for (const item of items) assert.ok(!/[\r\n]/.test(item.t), item.t)
  await assert.rejects(readFile(join(dataDir, '.dshm-probe')), { code: 'ENOENT' })
})

test('数据目录不可写 → 一行 fail，带原因；自检自己不抛', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'dshm-probe-'))
  t.after(async () => {
    await chmod(dataDir, 0o700).catch(() => {})
    await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 30 })
  })
  await chmod(dataDir, 0o500)
  const { probe } = build({ storage: { dataDir } })
  const item = byKey(await probe.probe(), 'dataDir')
  assert.equal(item.s, 'fail')
  assert.match(item.t, new RegExp(`^数据目录不可写：.*（EACCES.*）$`))
  // 临时文件没留下来
  await assert.rejects(readFile(join(dataDir, '.dshm-probe')), { code: 'ENOENT' })
})

test('剩余空间：够 → ok；不足 1 GB → warn；查不到 → info。都不抛', async (t) => {
  const dataDir = await makeRoot(t)
  const mk = (statfs) => build({ storage: { dataDir }, statfs })
  assert.equal(byKey(await mk(async () => ({ bsize: 4096, bavail: Math.round(1.5 * GB / 4096), blocks: Math.round(10 * GB / 4096) })).probe.probe(), 'disk').t,
    '数据目录所在盘剩余 1.5 GB / 共 10.0 GB')
  const low = byKey(await mk(async () => ({ bsize: 4096, bavail: Math.round(0.8 * GB / 4096), blocks: Math.round(10 * GB / 4096) })).probe.probe(), 'disk')
  assert.equal(low.s, 'warn')
  assert.equal(low.t, '数据目录所在盘剩余 0.8 GB / 共 10.0 GB（不足 1 GB，下载会失败）')
  const gone = byKey(await mk(async () => { throw new Error('EIO: on request') }).probe.probe(), 'disk')
  assert.equal(gone.s, 'info')
  assert.equal(gone.t, '查不到剩余空间：EIO: on request')
})

test('曲库根：不在了分三种；磁盘与索引对不上 → warn；probe({ countFiles: false }) 不数文件', async (t) => {
  const dataDir = await makeRoot(t)
  const music = join(dataDir, 'music')
  await mkdir(join(music, 'sub'), { recursive: true })
  await writeFile(join(music, 'a.mp3'), 'x')
  await writeFile(join(music, 'sub', 'b.flac'), 'x')
  await writeFile(join(music, 'notes.txt'), 'x')
  await writeFile(join(music, '.hidden.mp3'), 'x')
  const gonePath = join(dataDir, 'gone')
  const never = join(dataDir, 'never')
  const lib = (tracks, fileOf) => ({
    directories: [{ source: 'spotify-liked', path: music }, { source: 'custom', path: gonePath }, { source: 'apple-music', path: never }],
    snapshot: () => ({ scannedAt: 0, tracks: tracks.map((id) => ({ id })) }),
    getRecord: (id) => (tracks.includes(id) ? { id, filePath: fileOf ? fileOf(id) : join(music, 'a.mp3') } : undefined),
  })
  const items = await build({ library: lib([ID]) }).probe.probe()
  // 磁盘 2 首 / 索引 1 首：对不上（隐藏文件、非音频不算数，和扫描器同一条规矩）
  assert.deepEqual(pick(byKey(items, `root:${music}`)), ['warn', `曲库根存在：${music}（来源 spotify-liked，磁盘上 2 首 / 索引里 1 首，对不上——重新扫描）`])
  // 用户自己加的目录不见了 → fail
  assert.deepEqual(pick(byKey(items, `root:${gonePath}`)), ['fail', `曲库根不存在：${gonePath}（来源 custom）——在面板「设置」里重新添加，或删掉这个目录`])
  // 默认目录从没建过、索引里也没有歌指着它 → 正常
  assert.deepEqual(pick(byKey(items, `root:${never}`)), ['info', `默认曲库目录不存在：${never}（来源 apple-music）——这里没放过歌，正常`])
  assert.equal(byKey(items, 'scan').t, '还没扫描过（索引里共 1 首）')

  const rootLine = (library) => build({ library }).probe.probe().then((list) => byKey(list, `root:${music}`))
  assert.deepEqual(pick(await rootLine(lib([ID, X]))), ['ok', `曲库根存在：${music}（来源 spotify-liked，磁盘上 2 首 / 索引里 2 首）`])
  assert.deepEqual(pick(await rootLine(lib([ID, X, Y]))), ['warn', `曲库根存在：${music}（来源 spotify-liked，磁盘上 2 首 / 索引里 3 首，对不上——重新扫描）`])
  assert.deepEqual(pick(await rootLine(lib([]))), ['info', `曲库根存在：${music}（来源 spotify-liked，磁盘上 2 首 / 索引里 0 首；索引是空的，还没扫描）`])
  // 索引里还有歌指着已经不见的目录：那些歌放不出来了
  const lostRoot = byKey(await build({ library: lib([ID], () => join(never, 'a.mp3')) }).probe.probe(), `root:${never}`)
  assert.deepEqual(pick(lostRoot), ['fail', `曲库根不见了：${never}（来源 apple-music，索引里还有 1 首指到这里）——磁盘没挂上 / 文件夹被挪走了？接回来或重新扫描`])

  // 不数文件：只看目录在不在
  assert.deepEqual(pick(byKey(await build({ library: lib([ID]) }).probe.probe({ countFiles: false }), `root:${music}`)), ['ok', `曲库根存在：${music}（来源 spotify-liked）`])
})

test('二进制：配置指定优先；指定的不可用回退 PATH 并提醒；都没有 → warn 带装法', async (t) => {
  const dataDir = await makeRoot(t)
  const bin = join(dataDir, 'bin')
  await mkdir(bin)
  await writeFile(join(bin, 'ffmpeg'), '#!/bin/sh\n', { mode: 0o755 })
  const resolver = { resolve: (n) => (n === 'ffprobe' ? '/usr/local/bin/ffprobe' : null), pathDirs: () => ['/usr/local/bin'] }
  const custom = await build({ storage: { dataDir }, config: { ytdlpPath: join(bin, 'ffmpeg') }, binResolver: resolver }).probe.probe()
  assert.equal(byKey(custom, 'bin:yt-dlp').t, `yt-dlp：${join(bin, 'ffmpeg')}（插件配置指定）`)
  assert.equal(byKey(custom, 'bin:ffprobe').t, 'ffprobe：/usr/local/bin/ffprobe（PATH 里找到）')
  const miss = byKey(custom, 'bin:ffmpeg')
  assert.equal(miss.s, 'warn')
  assert.equal(miss.t, 'ffmpeg：没找到（PATH 和常见目录里都没有）——转码 / 写标签用不了；macOS: brew install ffmpeg；Debian/Ubuntu: sudo apt install ffmpeg')

  // 配置写了但那个文件不可执行：回退 PATH 找到的那个，并把这件事说出来
  const fallback = await build({ storage: { dataDir }, config: { ffmpegPath: join(bin, 'nope') }, binResolver: { resolve: (n) => (n === 'ffmpeg' ? '/opt/homebrew/bin/ffmpeg' : null), pathDirs: () => [] } }).probe.probe()
  const ff = byKey(fallback, 'bin:ffmpeg')
  assert.equal(ff.s, 'warn')
  assert.equal(ff.t, `ffmpeg：插件配置指定的 ${join(bin, 'nope')} 不存在或不可执行，已回退到 /opt/homebrew/bin/ffmpeg（常见目录里找到）`)
  // 配置指向一个目录：不算数（目录也有可执行位）
  const isDir = byKey(await build({ storage: { dataDir }, config: { ffmpegPath: bin }, binResolver: { resolve: () => null, pathDirs: () => [] } }).probe.probe(), 'bin:ffmpeg')
  assert.equal(isDir.s, 'warn')
  assert.match(isDir.t, /^ffmpeg：插件配置指定的 .* 不存在或不可执行，PATH 和常见目录里也没有——转码 \/ 写标签用不了；macOS: brew install ffmpeg/)

  const none = await build({ storage: { dataDir }, binResolver: { resolve: () => null, pathDirs: () => [] } }).probe.probe()
  assert.match(byKey(none, 'bin:yt-dlp').t, /^yt-dlp：没找到（PATH 和常见目录里都没有）——下载在线歌用不了；macOS: brew install yt-dlp/)
  assert.match(byKey(none, 'bin:ffmpeg').t, /转码 \/ 写标签用不了；macOS: brew install ffmpeg；Debian/)
  assert.match(byKey(none, 'bin:ffprobe').t, /^ffprobe：没找到.*读时长 \/ 标签用不了/)
  for (const k of ['bin:yt-dlp', 'bin:ffmpeg', 'bin:ffprobe']) assert.equal(byKey(none, k).s, 'warn', k)
})

test('平台登录态：只说有没有、不碰 cookie', async (t) => {
  const dataDir = await makeRoot(t)
  let asked = 0
  const accounts = {
    summary: async () => { asked++; return { netease: { uid: 'u1', nickname: '小杨', loginAt: NOW - 2 * 86_400_000 }, qq: { uid: 'u2', nickname: '', loginAt: NOW }, qishui: null } },
    get: async () => { throw new Error('自检不该读凭据') },
  }
  const item = byKey(await build({ storage: { dataDir }, accounts }).probe.probe(), 'login')
  assert.equal(item.k, 'login')
  assert.equal(item.s, 'info')
  assert.equal(item.t, '网易云：已登录（小杨，12-09 登录） · QQ 音乐：已登录 · 汽水音乐：未登录')
  assert.equal(asked, 1)
  // 账号文件读不了也不抛，只说一声
  const broken = byKey(await build({ storage: { dataDir }, accounts: { summary: async () => { throw new Error('EACCES: denied') } } }).probe.probe(), 'login')
  assert.deepEqual(pick(broken), ['warn', '平台登录态：查不了（EACCES: denied）'])
})

test('媒体路由：206 且带跨源头 → ok；没带 → warn；连不上 → fail；空曲库只验路由活着；404 不是插件的 JSON → fail；宿主没监听 → 不测', async (t) => {
  const dataDir = await makeRoot(t)
  const noCors = withTrack(dataDir, { cors: false })
  assert.deepEqual(pick(byKey(await build({ storage: { dataDir }, library: noCors.library, fetch: noCors.fetch }).probe.probe(), 'media')),
    ['warn', '媒体路由自测：GET /dsh-music/audio/0123456789abcdef 回 206，但没带 Access-Control-Allow-Origin（响度均衡读不到字节）'])
  const theirs = withTrack(dataDir)
  assert.deepEqual(pick(byKey(await build({ storage: { dataDir }, library: theirs.library, fetch: fakeFetch((_u, init) => (init.headers?.Range ? { status: 206, headers: { 'access-control-allow-origin': 'https://evil.example' } } : ALIVE)) }).probe.probe(), 'media')),
    ['warn', '媒体路由自测：GET /dsh-music/audio/0123456789abcdef 回 206，但跨源头是 https://evil.example，不是本页的来源'])
  // 索引里有歌、文件却读不到：路由是活的，问题在那首歌
  const lost = byKey(await build({ storage: { dataDir }, library: theirs.library, fetch: fakeFetch(() => ALIVE) }).probe.probe(), 'media')
  assert.deepEqual(pick(lost), ['warn', '媒体路由自测：GET /dsh-music/audio/0123456789abcdef 回 404——索引里这首的文件读不到（被挪走 / 删了？），重新扫描'])

  const weird = byKey(await build({ storage: { dataDir }, fetch: fakeFetch(() => ({ status: 500, headers: {} })) }).probe.probe(), 'media')
  assert.deepEqual(pick(weird), ['warn', '媒体路由自测：GET /dsh-music/audio/0000000000000000 回 500（不是 404 JSON）'])

  const down = byKey(await build({ storage: { dataDir }, fetch: fakeFetch(() => new Error('connect ECONNREFUSED 127.0.0.1:53079')) }).probe.probe(), 'media')
  assert.deepEqual(pick(down), ['fail', `媒体路由自测：连不上 ${ORIGIN}（connect ECONNREFUSED 127.0.0.1:53079）`])
  const slowErr = new Error('The operation was aborted due to timeout')
  slowErr.name = 'TimeoutError'
  assert.equal(byKey(await build({ storage: { dataDir }, fetch: fakeFetch(() => slowErr) }).probe.probe(), 'media').t, `媒体路由自测：连不上 ${ORIGIN}（4 秒内没回）`)

  assert.deepEqual(pick(byKey(await build({ storage: { dataDir }, fetch: fakeFetch(() => ALIVE) }).probe.probe(), 'media')),
    ['ok', '媒体路由自测：曲库是空的，只验了路由活着（404 JSON）'])
  assert.deepEqual(pick(byKey(await build({ storage: { dataDir }, fetch: fakeFetch(() => NOT_OURS) }).probe.probe(), 'media')),
    ['fail', '媒体路由自测：/dsh-music/audio 没挂上（404 回的不是插件的 JSON）'])

  const idle = await build({ storage: { dataDir }, webServer: { getOrigin: () => { throw new Error('webserver: not listening') } } }).probe.probe()
  assert.deepEqual(pick(byKey(idle, 'media')), ['info', '媒体路由自测：宿主还没监听端口，这次没测'])
  const none = await build({ storage: { dataDir }, webServer: {} }).probe.probe()
  assert.equal(byKey(none, 'media').s, 'info')
})

test('跨源规则：桌面版与回环放行、外域不放行，写在一行里', async (t) => {
  const dataDir = await makeRoot(t)
  const items = await build({ storage: { dataDir } }).probe.probe()
  assert.deepEqual(pick(byKey(items, 'cors')), ['info', `媒体跨源：放行 dsh-app://app、${ORIGIN}；https://example.com 不放行`])
  const noOrigin = byKey(await build({ storage: { dataDir }, webServer: {} }).probe.probe(), 'cors')
  assert.equal(noOrigin.t, '媒体跨源：放行 dsh-app://app；https://example.com 不放行')
})

test('recordProbe：一行 info 汇总 + 每个问题一行 warn；全绿时零 warn；文案过打码', async (t) => {
  const root = await makeRoot(t)
  const diagnostics = createDiagnostics({ dir: join(root, 'logs'), now: () => NOW })
  const items = [
    { k: 'dataDir', s: 'ok', t: '数据目录可写：/tmp/x' },
    { k: 'bin:ffmpeg', s: 'warn', t: 'ffmpeg：没找到（PATH 和常见目录里都没有）——转码 / 写标签用不了' },
    { k: 'root:/gone', s: 'fail', t: '曲库根不存在：/gone（来源 custom）' },
  ]
  recordProbe(diagnostics, items, { reason: 'startup' })
  recordProbe(diagnostics, [{ k: 'dataDir', s: 'ok', t: '数据目录可写' }], { reason: 'model' })
  recordProbe(diagnostics, [{ k: 'x', s: 'warn', t: 'cookie=MUSIC_U=abc123def456; 过期' }], { reason: 'model' })
  await diagnostics.flush()
  const rows = (await readFile(join(root, 'logs', 'music-2026-12-11.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l))
  assert.equal(rows.length, 6)
  assert.equal(rows[0].level, 'info')
  assert.equal(rows[0].msg, '环境自检')
  assert.deepEqual(rows[0].data, { reason: 'startup', total: 3, warn: 1, fail: 1, problems: ['ffmpeg：没找到（PATH 和常见目录里都没有）——转码 / 写标签用不了', '曲库根不存在：/gone（来源 custom）'] })
  assert.deepEqual([rows[1].msg, rows[2].msg], ['环境自检：ffmpeg：没找到（PATH 和常见目录里都没有）——转码 / 写标签用不了', '环境自检：曲库根不存在：/gone（来源 custom）'])
  assert.deepEqual([rows[1].level, rows[1].data], ['warn', { key: 'bin:ffmpeg' }])
  assert.deepEqual([rows[2].level, rows[2].data], ['warn', { key: 'root:/gone' }])
  assert.deepEqual([rows[3].level, rows[3].data], ['info', { reason: 'model', total: 1, warn: 0, fail: 0, problems: [] }])
  // 第三次：汇总一行 + 问题一行，两行里的凭据都打了码
  assert.deepEqual([rows[4].level, rows[4].data.problems], ['info', ['cookie=***; 过期']])
  assert.deepEqual([rows[5].level, rows[5].msg, rows[5].data], ['warn', '环境自检：cookie=***; 过期', { key: 'x' }])
  assert.doesNotMatch(JSON.stringify(rows), /abc123def456/)
})

test('music_diagnostics 的 probe 动作：现查现记、逐行回给模型；没接自检时说清楚；参数与提示同步', async (t) => {
  const root = await makeRoot(t)
  const dataDir = await makeRoot(t)
  const diagnostics = createDiagnostics({ dir: join(root, 'logs'), now: () => NOW })
  const { probe } = build({ storage: { dataDir }, binResolver: { resolve: () => null, pathDirs: () => [] } })
  const tool = createDiagnosticsTool(diagnostics, { dir: diagnostics.dir, probe })
  assert.deepEqual(tool.parameters.properties.action.enum, ['summary', 'query', 'probe'])
  assert.match(tool.parameters.properties.action.description, /probe＝/)
  assert.match(tool.description, /probe/)

  const out = await tool.execute({ action: 'probe' })
  const lines = out.text.split('\n')
  assert.match(lines[0], /^环境自检（10 项：正常 4 · 提示 3 · 异常 0 · 注意 3）。/)
  assert.ok(lines.some((l) => l.startsWith('✔ ') && l.includes(`数据目录可写：${dataDir}`)), out.text)
  assert.ok(lines.includes('▲ yt-dlp：没找到（PATH 和常见目录里都没有）——下载在线歌用不了；macOS: brew install yt-dlp ffmpeg；Debian/Ubuntu: sudo apt install yt-dlp ffmpeg 或 pipx install yt-dlp；yt-dlp 还需要 deno（brew install deno / apt install deno）用来过 YouTube 的 JS 校验'), out.text)
  assert.ok(lines.some((l) => l.startsWith('· 网易云：未登录')), out.text)
  assert.ok(lines.some((l) => l.startsWith('· 上次扫描') || l.startsWith('· 还没扫描过')), out.text)
  assert.ok(out.text.endsWith(`\n\n日志目录：${diagnostics.dir}（music-YYYY-MM-DD.jsonl，保留 7 天）`), out.text)

  // 现查现记：一行 info 汇总 + 三个二进制各一行 warn
  await diagnostics.flush()
  const rows = (await readFile(join(root, 'logs', 'music-2026-12-11.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l))
  assert.equal(rows[0].msg, '环境自检')
  assert.equal(rows[0].data.reason, 'model')
  assert.equal(rows.filter((r) => r.level === 'warn').length, 3)
  assert.equal((await diagnostics.summary({ sinceMinutes: 60 })).byLevel.warn, 3)

  // 自检自己炸了：回模型一句人话，不抛
  const boom = createDiagnosticsTool(diagnostics, { dir: 'x', probe: { probe: async () => { throw new Error('EIO: disk') } } })
  assert.match((await boom.execute({ action: 'probe' })).text, /^环境自检没跑成：EIO: disk\n/)
  // 没接自检的老安装
  assert.match((await createDiagnosticsTool(diagnostics, { dir: 'x' }).execute({ action: 'probe' })).text, /^这个安装没接环境自检/)
  assert.match((await tool.execute({ action: 'nope' })).text, /只用 summary（先看这个）、query 或 probe/)
})

test('main.js 接线：建自检、启动扫完跑一次（不数文件）、工具拿得到 probe', async () => {
  const main = await readFile(new URL('../bundle/host/main.js', import.meta.url), 'utf8')
  assert.match(main, /createEnvProbe\(\{ storage, config, library, accounts, webServer: ctx\.webServer \}\)/)
  assert.match(main, /envProbe\.probe\(\{ countFiles: false \}\)\)\s*\.then\(\(items\) => recordProbe\(diagnostics, items, \{ reason: 'startup' \}\)\)/)
  assert.match(main, /createDiagnosticsTool\(diagnostics, \{ dir: diagnostics\.dir, probe: envProbe \}\)/)
})
