/** 诊断日志（host/diagnostics.js）+ music_diagnostics 工具 + 取流 / 面板上报接入点。
 *   node --test tests/diagnostics.test.mjs */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createDiagnostics, createDiagnosticsTool, maskSecrets, playbackChange } from '../bundle/host/diagnostics.js'
import { createPlayback } from '../bundle/host/playback.js'
import { createStreamService, registerStreamRoutes } from '../bundle/host/stream.js'
import { registerRoutes } from '../bundle/host/routes.js'

const MIN = 60_000
const HOUR = 60 * MIN
const BASE = Date.parse('2026-12-09T12:00:00') // 本地时间正午，任何时区都落在 12-09

/** 固定时钟的诊断环境：时钟从 2026-12-09 12:00（本地）起步，tick 往前拨。 */
async function makeEnv(t, opts = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dshm-diag-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  let clock = BASE
  const diagnostics = createDiagnostics({ dir: join(root, 'logs'), now: () => clock, ...opts })
  return { dir: join(root, 'logs'), tick: (ms) => { clock += ms }, diagnostics }
}

const jsonl = async (file) => (await readFile(file, 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l))
const filesOf = async (dir) => (await readdir(dir)).filter((f) => f.endsWith('.jsonl')).sort()

function fakeRes() {
  const calls = []
  const res = {
    writeHead: (s, h) => calls.push(['head', s, h && h['content-type']]),
    write: (b) => { calls.push(['write', b && b.length]); return true },
    end: () => calls.push(['end']),
    once: () => {}, removeListener: () => {},
    writableEnded: false, destroyed: false,
  }
  return { res, calls }
}

test('maskSecrets：cookie / token / Bearer / 平台 cookie 键 / 手机号都打码，普通文字与 JSON 结构不动', () => {
  assert.equal(maskSecrets('cookie: abc123 其余保留'), 'cookie: *** 其余保留')
  assert.equal(maskSecrets('{"cookie":"abc123","n":1}'), '{"cookie":"***","n":1}')
  assert.equal(maskSecrets('refresh_token=xyz; access_token: qqq'), 'refresh_token=***; access_token: ***')
  assert.equal(maskSecrets('psrf_qqaccess_token=abc 留着'), 'psrf_qqaccess_token=*** 留着')
  assert.equal(maskSecrets('Authorization: Bearer eyJhbGciOi.abc-DEF_1'), 'Authorization: ***')
  assert.equal(maskSecrets('请求头 Bearer xyz 失败'), '请求头 Bearer *** 失败')
  assert.equal(maskSecrets('MUSIC_U=00C8A3; __csrf=abc; qm_keyst=QQ; msToken=xyz; device_id=1; install_id=2'), 'MUSIC_U=***; __csrf=***; qm_keyst=***; msToken=***; device_id=***; install_id=***')
  assert.equal(maskSecrets('账号 13812345677 登录失败'), '账号 1********** 登录失败')
  assert.equal(maskSecrets('取流上游失败 netease 1974443814 standard: 上游 403'), '取流上游失败 netease 1974443814 standard: 上游 403')
  assert.equal(maskSecrets('token 计数 3，session 正常'), 'token 计数 3，session 正常')
})

test('写入：JSONL 按本地日期分文件，data 压紧并打码，单行过长省略明细', async (t) => {
  const { dir, diagnostics } = await makeEnv(t)
  diagnostics.warn('写歌词缓存失败 abc: EACCES', { id: 'abc', cookie: 'secret-cookie-value', nested: { deep: { deeper: { x: 1 } } } })
  diagnostics.error('客户端 error @正在播放: obj is not valid', { kind: 'error', view: '正在播放' })
  diagnostics.info('播放状态', { status: 'playing', trackId: 't1', volume: 0 })
  diagnostics.warn('y'.repeat(9000), { list: Array.from({ length: 20 }, () => Array.from({ length: 20 }, () => 'x'.repeat(200))) })
  await diagnostics.flush()
  assert.deepEqual(await filesOf(dir), ['music-2026-12-09.jsonl'])
  const rows = await jsonl(join(dir, 'music-2026-12-09.jsonl'))
  assert.equal(rows.length, 4)
  assert.deepEqual([rows[0].t, rows[0].level, rows[0].msg], [new Date(BASE).toISOString(), 'warn', '写歌词缓存失败 abc: EACCES'])
  assert.deepEqual(rows[0].data, { id: 'abc', cookie: '***', nested: { deep: { deeper: '[…]' } } })
  assert.deepEqual([rows[1].level, rows[2].msg, rows[3].level], ['error', '播放状态', 'warn'])
  assert.equal(rows[3].msg.length, 200)
  assert.equal(rows[3].note, '日志行过长，已省略明细')
  assert.equal(rows[3].data, undefined)
})

test('读：时间窗、级别、关键字过滤，limit 取最近的行；目录不存在时为空', async (t) => {
  const { dir, diagnostics, tick } = await makeEnv(t)
  assert.deepEqual(await diagnostics.read(), [], '还没写过 → 空数组不抛')
  diagnostics.warn('取流上游失败 netease 1 standard: 上游 403')
  tick(HOUR)
  diagnostics.info('播放状态', { status: 'playing', trackId: 'a' })
  diagnostics.error('客户端 error @正在播放: 崩了')
  tick(HOUR)
  diagnostics.warn('取流上游失败 qq 2 standard: 上游 503')
  diagnostics.warn('下载失败 ECONNRESET')
  tick(2 * HOUR)
  await diagnostics.flush()

  const all = ['取流上游失败 netease 1 standard: 上游 403', '播放状态', '客户端 error @正在播放: 崩了', '取流上游失败 qq 2 standard: 上游 503', '下载失败 ECONNRESET']
  assert.deepEqual((await diagnostics.read({ sinceMinutes: 1000 })).map((r) => r.msg), all)
  assert.deepEqual((await diagnostics.read({ sinceMinutes: 121 })).map((r) => r.msg), all.slice(-2), '窗口外的行不读（读的时候是 16:00，只留 14:00 之后的两行）')
  assert.deepEqual((await diagnostics.read({ sinceMinutes: 1000, level: 'error' })).map((r) => r.msg), [all[2]])
  assert.deepEqual((await diagnostics.read({ sinceMinutes: 1000, q: '取流' })).map((r) => r.msg), [all[0], all[3]])
  assert.deepEqual((await diagnostics.read({ sinceMinutes: 1000, q: '  403 ' })).length, 1, '关键字去首尾空白、不区分大小写')
  assert.deepEqual((await diagnostics.read({ sinceMinutes: 1000, q: 'PLAYING' })).map((r) => r.msg), ['播放状态'], '关键字也匹配 data')
  assert.deepEqual((await diagnostics.read({ sinceMinutes: 1000, limit: 2 })).map((r) => r.msg), all.slice(-2))
  assert.deepEqual((await diagnostics.read({ sinceMinutes: 1000, limit: 999 })).length, 5, 'limit 超上限按 200 封顶')
  assert.equal((await filesOf(dir)).length, 1, '同一本地日期只写一个文件')
})

test('跨天：按日期分文件，窗口跨午夜时前后两天的文件一起读；过期文件在下次写入时清理，别的文件不动', async (t) => {
  const { diagnostics, tick } = await makeEnv(t)
  diagnostics.warn('第一天') // 12-09 12:00
  tick(24 * HOUR)
  diagnostics.warn('第二天') // 12-10 12:00
  tick(11 * HOUR + 50 * MIN)
  diagnostics.warn('睡前') // 12-10 23:50
  tick(20 * MIN)
  diagnostics.warn('过午夜') // 12-11 00:10
  await diagnostics.flush()
  assert.deepEqual((await diagnostics.read({ sinceMinutes: 30 })).map((r) => r.msg), ['睡前', '过午夜'], '最近 30 分钟跨了 12-10 / 12-11 两个文件')
  assert.deepEqual((await diagnostics.read({ sinceMinutes: 10080 })).map((r) => r.msg), ['第一天', '第二天', '睡前', '过午夜'])

  const { dir, diagnostics: d2, tick: tick2 } = await makeEnv(t, { keepDays: 2 })
  await mkdir(dir)
  await writeFile(join(dir, 'music-2026-12-05.jsonl'), '{"t":"2026-12-05T00:00:00.000Z","level":"warn","msg":"老"}\n')
  await writeFile(join(dir, 'music-2026-12-08.jsonl'), '{"t":"2026-12-08T00:00:00.000Z","level":"warn","msg":"前天"}\n')
  await writeFile(join(dir, 'music-2026-12-09.jsonl'), '{"t":"2026-12-09T00:00:00.000Z","level":"warn","msg":"今天"}\n')
  await writeFile(join(dir, '别的文件.txt'), '不是日志')
  d2.warn('新写入') // 12-09：首次写入触发清理，只留 12-08、12-09
  await d2.flush()
  assert.deepEqual((await readdir(dir)).sort(), ['music-2026-12-08.jsonl', 'music-2026-12-09.jsonl', '别的文件.txt'])
  tick2(48 * HOUR)
  d2.warn('两天后') // 12-11：12-08 / 12-09 都过期
  await d2.flush()
  assert.deepEqual((await readdir(dir)).sort(), ['music-2026-12-11.jsonl', '别的文件.txt'])
})

test('单文件超限：写一行提示后当天停写，跨天恢复', async (t) => {
  const { dir, diagnostics, tick } = await makeEnv(t, { maxBytes: 400 })
  for (let i = 0; i < 20; i++) diagnostics.warn(`第 ${i} 条 `.padEnd(30, '.'))
  await diagnostics.flush()
  const rows = await jsonl(join(dir, 'music-2026-12-09.jsonl'))
  assert.ok(rows.length < 20, `超限后不再追加（实际 ${rows.length} 行）`)
  assert.equal(rows.at(-1).msg, '诊断日志超过当日上限，后续停写')
  assert.ok(rows.slice(0, -1).every((r) => r.msg.startsWith('第 ')))
  // 同一天内重启（新实例接着写同一个文件）：按文件现有大小接续计数，不会绕过上限
  const restarted = createDiagnostics({ dir, maxBytes: 400, now: () => BASE })
  restarted.warn('重启后的第一行')
  restarted.warn('重启后的第二行')
  await restarted.flush()
  assert.equal((await jsonl(join(dir, 'music-2026-12-09.jsonl'))).length, rows.length + 1, '只多出一条「超限」提示，两行正文都没写进去')
  tick(24 * HOUR)
  diagnostics.warn('第二天又能写了')
  diagnostics.warn('第二天第二行')
  await diagnostics.flush()
  assert.deepEqual(await filesOf(dir), ['music-2026-12-09.jsonl', 'music-2026-12-10.jsonl'])
  assert.deepEqual((await jsonl(join(dir, 'music-2026-12-10.jsonl'))).map((r) => r.msg), ['第二天又能写了', '第二天第二行'])
})

test('summary：级别计数 + 归一分组（数字 / 长十六进制串算同一类）+ 最近 8 行', async (t) => {
  const { diagnostics, tick } = await makeEnv(t)
  diagnostics.warn('取流上游失败 netease 1974443814 standard: 上游 403')
  tick(MIN)
  diagnostics.warn('取流上游失败 netease 201372401 standard: 上游 403')
  tick(MIN)
  diagnostics.warn('取流上游失败 netease 201372401 standard: 上游 503')
  tick(MIN)
  diagnostics.error('客户端 error @正在播放: 3f2a9c11-4b4e-4d7a-9c21-8e6f0d1a2b3c TypeError')
  diagnostics.error('客户端 error @正在播放: 99999999-0000-0000-0000-000000000000 TypeError')
  for (let i = 0; i < 10; i++) diagnostics.info('播放状态', { status: 'playing', trackId: `t${i}` })
  await diagnostics.flush()
  const s = await diagnostics.summary({ sinceMinutes: 60 })
  assert.equal(s.total, 15)
  assert.deepEqual(s.byLevel, { warn: 3, error: 2, info: 10 })
  assert.deepEqual(s.top.map((g) => [g.msg, g.count, g.level]), [
    ['播放状态', 10, 'info'],
    ['取流上游失败 netease # standard: 上游 403', 2, 'warn'],
    ['客户端 error @正在播放: #-#-#-#-# TypeError', 2, 'error'],
    ['取流上游失败 netease # standard: 上游 503', 1, 'warn'],
  ])
  assert.equal(s.top[1].first < s.top[1].last, true, '组内记首末时间')
  assert.equal(s.last.length, 8)
  assert.deepEqual(s.last.map((r) => r.data.trackId), ['t2', 't3', 't4', 't5', 't6', 't7', 't8', 't9'])
  assert.equal((await diagnostics.summary({ sinceMinutes: 1 })).total, 13, '只留最近 1 分钟')
})

test('playbackChange：曲目或状态变了才记，只动进度 / 音量的不记；接到真实 playback 上', async (t) => {
  const playing = { trackId: 'a', status: 'playing', volume: 0.8 }
  assert.deepEqual(playbackChange({ trackId: 'a', status: 'paused' }, playing), { status: 'playing', trackId: 'a', volume: 0.8 })
  assert.deepEqual(playbackChange({ trackId: 'b', status: 'playing' }, playing), { status: 'playing', trackId: 'a', volume: 0.8 })
  assert.equal(playbackChange({ ...playing, position: 3 }, { ...playing, position: 9 }), null)
  assert.equal(playbackChange({ ...playing, volume: 0.2 }, playing), null)
  assert.deepEqual(playbackChange(undefined, { trackId: null, status: 'stopped', volume: 1 }), { trackId: null, status: 'stopped', volume: 1 })

  const { diagnostics } = await makeEnv(t)
  const playback = createPlayback()
  let last = playback.get()
  playback.onChange((state) => {
    const change = playbackChange(last, state)
    last = state
    if (change) diagnostics.info('播放状态', change)
  })
  playback.report({ trackId: 'a', status: 'playing', queue: ['a', 'b'], volume: 1 })
  playback.report({ position: 1 })
  playback.report({ position: 2 })
  playback.report({ volume: 0 })
  playback.report({ status: 'paused' })
  playback.report({ trackId: 'b', status: 'playing', position: 0 })
  await diagnostics.flush()
  assert.deepEqual((await diagnostics.read()).map((r) => [r.msg, r.data.status, r.data.trackId, r.data.volume]), [
    ['播放状态', 'playing', 'a', 1],
    ['播放状态', 'paused', 'a', 0],
    ['播放状态', 'playing', 'b', 0],
  ])
})

test('工具：定义形状合规，summary / query 文本有界，参数越界收敛，未知 action 给提示', async (t) => {
  const { dir, diagnostics, tick } = await makeEnv(t)
  const tool = createDiagnosticsTool(diagnostics, { dir })
  assert.equal(tool.name, 'music_diagnostics')
  assert.deepEqual(tool.parameters.required, ['action'])
  assert.equal(tool.parameters.additionalProperties, false)
  assert.equal(tool.parameters.properties.action.enum.join(), 'summary,query,probe')
  assert.equal(tool.parameters.properties.level.enum.join(), 'warn,error,info')
  assert.equal(tool.output.schema.additionalProperties, true)
  assert.deepEqual(tool.output.render({ text: 'abc' }), [{ type: 'text', text: 'abc' }])
  assert.deepEqual(tool.output.render(undefined), [{ type: 'text', text: '' }])
  assert.match(tool.description, /只读/)

  let out = await tool.execute({ action: 'summary' })
  assert.match(out.text, /^最近 60 分钟没有诊断记录。/)
  assert.ok(out.text.includes(dir), '文本里带日志目录')

  diagnostics.warn('取流上游失败 netease 1 standard: 上游 403')
  diagnostics.error('客户端 error @正在播放: 崩了', { kind: 'error' })
  tick(MIN)
  diagnostics.warn('下载失败')
  out = await tool.execute({ action: 'summary', sinceMinutes: 99999999 })
  assert.match(out.text, /^最近 10080 分钟共 3 行：warn 2 · error 1\n出现最多的消息：\n/)
  assert.match(out.text, /\n  1× \[warn\] 取流上游失败 netease 1 standard: 上游 403（首 \d+-\d+ \d\d:\d\d:\d\d，末 \d+-\d+ \d\d:\d\d:\d\d）\n/, '短数字（这里的曲目 id 是 1）不归一，原样显示')
  assert.match(out.text, /最近 3 行：\n  [\d-]+ [\d:]+ warn 取流上游失败 netease 1 standard: 上游 403\n  [\d-]+ [\d:]+ error 客户端 error @正在播放: 崩了 · \{"kind":"error"\}\n  [\d-]+ [\d:]+ warn 下载失败\n日志目录：/)
  out = await tool.execute({ action: 'summary', sinceMinutes: 0.5 })
  assert.match(out.text, /^最近 60 分钟共 3 行/, 'sinceMinutes 不合法 → 默认 60')

  out = await tool.execute({ action: 'query', query: '取流', limit: 1e9, sinceMinutes: 0 })
  assert.match(out.text, /^[\d-]+ [\d:]+ warn 取流上游失败 netease 1 standard: 上游 403\n日志目录：/)
  out = await tool.execute({ action: 'query', level: 'error' })
  assert.match(out.text, /^[\d-]+ [\d:]+ error 客户端 error @正在播放: 崩了 · \{"kind":"error"\}\n日志目录：/)
  out = await tool.execute({ action: 'query', query: '不存在的关键字' })
  assert.match(out.text, /^最近 60 分钟没有符合条件的记录/)
  out = await tool.execute({ action: 'query', level: 'bogus' })
  assert.equal(out.text.split('\n').length, 4, '级别不合法 → 当作不过滤，3 行 + 目录')

  // 输出有界：行数封顶 200，字数超预算时只留最新的行并说明
  for (let i = 0; i < 250; i++) diagnostics.info(`第 ${i} 行 `.padEnd(290, 'x'))
  await diagnostics.flush()
  out = await tool.execute({ action: 'query' })
  assert.equal(out.text.split('\n').length - 1, 30, '不加 limit 默认最近 30 行')
  out = await tool.execute({ action: 'query', limit: 1000, sinceMinutes: 10080 })
  assert.ok(out.text.length < 13000, `query 文本 ${out.text.length} 字，应有界`)
  assert.match(out.text, /\n…共 200 行，只显示最近的 \d+ 行；缩小时间窗或加关键字可看其余\n日志目录：/)
  out = await tool.execute({ action: 'summary', sinceMinutes: 10080 })
  assert.ok(out.text.length < 6000, `summary 文本 ${out.text.length} 字，应有界`)
  assert.match(out.text, /^最近 10080 分钟共 253 行：warn 2 · error 1 · info 250\n/)
})

test('工具：未知或缺 action 给提示而不是抛错', async (t) => {
  const { diagnostics } = await makeEnv(t)
  const tool = createDiagnosticsTool(diagnostics, { dir: diagnostics.dir })
  assert.match((await tool.execute({ action: 'nope' })).text, /^未知 action：nope。只用 summary/)
  assert.match((await tool.execute({})).text, /^未知 action：undefined。/)
})

test('取流：logger 与其他模块同形 { warn(msg) }——失败路径不再抛 TypeError，警告带平台 / 曲目 / 音质', async (t) => {
  const calls = []
  const logger = { warn: (msg) => calls.push(msg) }
  const stream = createStreamService({ providers: { qq: { stream: async () => { throw new Error('平台接口 500') } } }, logger })
  assert.deepEqual(await stream.resolveStreamInfo('qq', 'song-1', 'standard'), { ok: false, code: 'NO_STREAM', case: 'no-audio', message: '取流失败' })
  assert.deepEqual(calls, ['dsh-music: 取流失败 qq song-1 standard: 平台接口 500'])

  const routes = new Map()
  const disposers = registerStreamRoutes({ register(route) { routes.set(route.path, route.handler); return () => {} } }, { stream, logger })
  t.after(() => disposers.forEach((d) => d()))
  calls.length = 0
  const res = fakeRes()
  await routes.get('/dsh-music/stream')({ url: '/dsh-music/stream?provider=qq&id=song-1&quality=standard', method: 'GET', headers: {} }, res.res)
  assert.equal(res.calls[0][1], 404, '无播放地址 → 404 JSON（客户端据此回退本地），不再因 logger 抛错卡死')
  assert.deepEqual(calls, [
    'dsh-music: 取流失败 qq song-1 standard: 平台接口 500',
    'dsh-music: 无播放地址 qq song-1 standard（no-audio）→ 客户端回退本地',
  ], '原因一行 + 后果（回退本地）一行')
})

test('面板上报：出错类走 logger.error（带 kind / view），响度均衡走 logger.warn（带 event），事件类不记；没有 logger 也不抛', async (t) => {
  const calls = []
  const logger = { warn: (m, d) => calls.push(['warn', m, d]), error: (m, d) => calls.push(['error', m, d]) }
  for (const withLogger of [logger, undefined]) {
    const dataDir = await mkdtemp(join(tmpdir(), 'dshm-diag-report-'))
    t.after(() => rm(dataDir, { recursive: true, force: true }))
    const routes = new Map()
    const disposers = registerRoutes({ register(route) { routes.set(route.path, route.handler); return () => {} } }, { library: {}, playback: {}, storage: { dataDir }, logger: withLogger })
    t.after(() => disposers.forEach((d) => d()))
    const post = async (body) => {
      const req = { method: 'POST', headers: {}, on(ev, fn) { if (ev === 'data') setImmediate(() => fn(Buffer.from(body))); if (ev === 'end') setImmediate(fn) }, destroy() {} }
      const res = fakeRes()
      await routes.get('/dsh-music/api/client-report')(req, res.res)
      assert.equal(res.calls[0][1], 200)
    }
    await post(JSON.stringify({ kind: 'error', view: '正在播放', message: 'obj is not valid' }))
    await post(JSON.stringify({ kind: 'event', view: 'settings', section: 'appearance', client: 'fix-hooks-310' }))
    await post(JSON.stringify({ kind: 'loudness', event: 'loudness.escape', view: '正在播放', detail: { reason: 'silent', route: 'http://127.0.0.1:3080/dsh-music/audio' } }))
    const logged = (await readFile(join(dataDir, 'client-report.log'), 'utf8')).split('\n').filter(Boolean)
    assert.equal(logged.length, 3, 'client-report.log 照旧全量落盘')
    const viewRow = JSON.parse(logged[1])
    assert.equal(viewRow.section, 'appearance', '设置页签要落盘，否则外观页崩溃只能看到 view=settings')
    assert.equal(viewRow.client, 'fix-hooks-310', '客户端标记要落盘，用来区分旧包和新包')
  }
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0], ['error', 'dsh-music: 客户端 error @正在播放: obj is not valid', { kind: 'error', view: '正在播放' }])
  assert.deepEqual(calls[1], ['warn', 'dsh-music: 客户端 loudness @正在播放: loudness.escape {"reason":"silent","route":"http://127.0.0.1:3080/dsh-music/audio"}', { kind: 'loudness', view: '正在播放', event: 'loudness.escape' }])
})
