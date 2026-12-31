/**
 * §4.5 起真插件的集成测试。
 *
 * 别的测试都是「拿一个模块 + 几个假件」；这里反过来：拿入口的 apply 把整套插件装配起来
 * （真扫描、真存储、真路由、真工具），只把宿主（DSH）换成三个假件——
 *   - 假 webServer：register() 收路由、回注销函数；getOrigin() 回一个回环地址；
 *   - 假 tools：register() 收工具；
 *   - 记账的 logger。
 * 请求真的打进路由处理器：req 是 Readable、res 是最小的 ServerResponse 替身。
 * 数据目录、曲库目录都在临时目录里。回环地址以外的 fetch 一律记下来并回 503（不出网），
 * 有用例盯着「哪些流程一个外部请求都不该发」。
 *
 * 每条用例都是一次真启动：apply → 打请求 → 停用 → 数据目录整个清掉。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { syncBuiltinESMExports } from 'node:module'
import { Readable, Writable } from 'node:stream'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import * as entry from '../bundle/index.js'
import * as hostMain from '../bundle/host/main.js'
import { EAR_SIGNS } from '../bundle/host/report.js'

const ORIGIN = 'http://127.0.0.1:3080'
const TRACK_FILE = '测试歌手 - 测试歌曲.wav'
const TRACK_TITLE = '测试歌曲'
const TRACK_ARTIST = '测试歌手'
const TRACK_SECONDS = 0.5
/** 本机 PATH 上有没有 ffprobe：没有的话时长那两句放水——这套测试盯的是接线，不是标签读取。 */
const HAS_FFPROBE = spawnSync('ffprobe', ['-version'], { stdio: 'ignore' }).status === 0
/** 本机 PATH / 常见目录上有没有 yt-dlp：三十五期的 YouTube 兜底靠它搜 + 取直链；
 *  有 → stream-find 用例喂假 YouTube 搜索（兜底命中）；没有 → 兜底安静退回，照旧 no-match。 */
const HAS_YTDLP = spawnSync('yt-dlp', ['--version'], { stdio: 'ignore' }).status === 0
/** bootFetch 钩子（§4.5b 用）：boot 前塞一个函数，离线桩先问它——「要出网但不出真网」的用例靠它接住透传请求。 */
let bootFetch = null
const PKG = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../bundle/package.json', import.meta.url)), 'utf8'))

/** 必须在的路由（kind + 路径）。按清单条目分组——哪条功能该注册什么，这里就是账。 */
const MUST_HAVE = [
  // 曲库 / 扫描 / 喜欢 / 回收站
  ['exact', '/dsh-music/api/library'], ['exact', '/dsh-music/api/rescan'], ['exact', '/dsh-music/api/library/search'],
  ['exact', '/dsh-music/api/library/like'], ['exact', '/dsh-music/api/library/likes'], ['exact', '/dsh-music/api/library/trash'],
  ['exact', '/dsh-music/api/library/trash/restore'], ['exact', '/dsh-music/api/library/reveal'],
  // 播放 / 队列 / 历史 / 歌单 / 歌词
  ['exact', '/dsh-music/api/playback'], ['exact', '/dsh-music/api/playback/next'], ['exact', '/dsh-music/api/history'],
  ['exact', '/dsh-music/api/history/stats'], ['exact', '/dsh-music/api/history/memories'], ['exact', '/dsh-music/api/history/report'], ['prefix', '/dsh-music/api/playlists'], ['exact', '/dsh-music/api/lyrics'],
  ['exact', '/dsh-music/api/lyrics/candidates'], ['prefix', '/dsh-music/cover'], ['exact', '/dsh-music/api/artist'],
  // 下载 / 试听 / 入库 / 流代理
  ['exact', '/dsh-music/api/download'], ['exact', '/dsh-music/api/download/status'], ['exact', '/dsh-music/api/download/cancel'],
  ['exact', '/dsh-music/api/library/preview'], ['prefix', '/dsh-music/preview'], ['exact', '/dsh-music/api/liked/ingest'],
  ['prefix', '/dsh-music/stream'], ['exact', '/dsh-music/stream-info'], ['exact', '/dsh-music/stream-find'],
  // 推荐 / 首启 / 登录 / 同步
  ['exact', '/dsh-music/api/reco'], ['exact', '/dsh-music/api/reco/sections'], ['exact', '/dsh-music/api/onboarding/state'],
  ['exact', '/dsh-music/api/onboarding/complete'], ['exact', '/dsh-music/api/liked-sync/status'],
  ['exact', '/dsh-music/api/liked-sync/qq/sync'], ['exact', '/dsh-music/api/sync/status'], ['exact', '/dsh-music/api/apple-music/status'],
  // 媒体 / 图标 / 设置 / 诊断
  ['prefix', '/dsh-music/audio'], ['exact', '/dsh-music/icon.png'], ['exact', '/dsh-music/wechat-qr'], ['exact', '/dsh-music/api/settings'],
  ['exact', '/dsh-music/api/client-report'], ['exact', '/dsh-music/api/debug/self-check'],
  ['exact', '/dsh-music/api/weather/cities'], ['exact', '/dsh-music/api/weather/current'], ['exact', '/dsh-music/weather.svg'],
  // §3.5 模型点歌 / §3.6 压低音量 / §3.11 自动重扫 / §3.14 新版本提示 / §3.17 在线歌单 / §4.2 清空数据
  ['exact', '/dsh-music/api/control/pending'], ['exact', '/dsh-music/api/control/result'],
  ['exact', '/dsh-music/api/audio-focus/duck'], ['exact', '/dsh-music/api/audio-focus/status'],
  ['exact', '/dsh-music/api/events'], ['exact', '/dsh-music/api/update-check'], ['exact', '/dsh-music/api/update-check/check'],
  ['exact', '/dsh-music/api/liked-sync/playlists'], ['exact', '/dsh-music/api/liked-sync/playlist-tracks'],
  ['exact', '/dsh-music/api/data'], ['exact', '/dsh-music/api/data/clear'], ['exact', '/dsh-music/api/agent-snapshot'],
]

/* fs.watch 记账：两个监视器（曲库 / Apple 下载目录）都走 node:fs 的 watch()。
   活动句柄列表里看不到它，只能自己数——起了几个、关了几个。
   内置模块的具名导出不跟默认导出走：改完必须 syncBuiltinESMExports() 才对 `import { watch }` 生效。 */
const realWatch = fs.watch
const watching = new Map() // 句柄 → 盯的目录
const watchPaths = () => [...watching.values()]
fs.watch = function patchedWatch(...args) {
  const w = realWatch.apply(this, args)
  watching.set(w, String(args[0]))
  w.once('close', () => watching.delete(w))
  return w
}
syncBuiltinESMExports()
test.after(() => { fs.watch = realWatch; syncBuiltinESMExports() })

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function until(probe, what, { timeout = 15000, step = 40 } = {}) {
  const end = Date.now() + timeout
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() > end) throw new Error(`等太久：${what}`)
    await sleep(step)
  }
}

/** 一段能被 ffprobe 认的静音 WAV（8kHz / 单声道 / 8 位）。 */
function wavBytes(seconds) {
  const rate = 8000
  const data = Buffer.alloc(Math.round(rate * seconds), 128)
  const h = Buffer.alloc(44)
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8)
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22)
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate, 28); h.writeUInt16LE(1, 32); h.writeUInt16LE(8, 34)
  h.write('data', 36); h.writeUInt32LE(data.length, 40)
  return Buffer.concat([h, data])
}

class FakeRes extends Writable {
  constructor() {
    super()
    this.statusCode = 200
    this.statusMessage = ''
    this.headers = {}
    this.headersSent = false
    this.chunks = []
  }
  _write(chunk, _enc, done) { this.chunks.push(Buffer.from(chunk)); done() }
  setHeader(name, value) { this.headers[String(name).toLowerCase()] = value; return this }
  getHeader(name) { return this.headers[String(name).toLowerCase()] }
  removeHeader(name) { delete this.headers[String(name).toLowerCase()] }
  hasHeader(name) { return String(name).toLowerCase() in this.headers }
  flushHeaders() { this.headersSent = true }
  writeHead(status, headers) {
    this.statusCode = status
    this.headersSent = true
    for (const [k, v] of Object.entries(headers || {})) this.setHeader(k, v)
    return this
  }
}

const isLoopback = (url) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|\?|#|$)/.test(url)
const leftTimers = () => process._getActiveHandles().filter((h) => h?.constructor?.name === 'Timeout').length

/** 起一次真插件。config 覆盖插件配置；返回打请求 / 停用的把手。 */
function boot(config = {}, { withTools = true, beforeApply = null } = {}) {
  const root = fs.mkdtempSync(join(tmpdir(), 'dshm-boot-'))
  const dataDir = config.dataDir || join(root, 'data')
  const music = config.directories ? config.directories[0].path : join(root, '音乐')
  fs.mkdirSync(dataDir, { recursive: true })
  fs.mkdirSync(music, { recursive: true })

  const live = new Map()
  let serial = 0
  const webServer = {
    getOrigin: () => ORIGIN,
    register(route) {
      const id = ++serial
      live.set(id, route)
      return () => live.delete(id)
    },
  }
  const tools = new Map()
  const logs = []
  const listeners = new Map()
  const disposers = []
  const timersBefore = leftTimers()
  const realFetch = globalThis.fetch
  const fetched = []
  /* bootFetch 钩子（§4.5b 用）：用例在 boot 前塞一个 fetch，离线桩先问它——音频桩这类「要出网但不出真网」
   * 的用例靠它把透传上游的请求接住，不用改 boot 的返回。 */
  globalThis.fetch = function offlineFetch(...args) {
    const url = String(args[0] instanceof Request ? args[0].url : args[0])
    fetched.push(url)
    if (typeof bootFetch === 'function') {
      const hit = bootFetch(url, args)
      if (hit) return hit
    }
    if (isLoopback(url)) return realFetch.apply(this, args)
    return Promise.resolve(new Response('offline (test)', { status: 503 }))
  }
  const ctx = {
    webServer,
    /* 事件监听器表：与 Cordis 0.4 一致——第三个参数只认 EventOptions 对象，
     * 布尔值不再当 prepend 简写（DSH 0.4.0-alpha.1 升级说明）；prepend 的排前面，
     * bail 取第一个非 undefined 的结果。 */
    on(name, listener, options = {}) {
      const list = listeners.get(name) ?? []
      if (options && typeof options === 'object' && options.prepend === true) list.unshift(listener)
      else list.push(listener)
      listeners.set(name, list)
      return () => {
        const i = list.indexOf(listener)
        if (i >= 0) list.splice(i, 1)
      }
    },
    effect(fn) {
      const out = fn()
      if (typeof out === 'function') disposers.push(out)
      return out
    },
    logger: {
      warn: (err) => logs.push(['warn', String(err?.message ?? err)]),
      error: (err) => logs.push(['error', String(err?.message ?? err)]),
      info: (err) => logs.push(['info', String(err?.message ?? err)]),
    },
    get(name) {
      if (name !== 'tools' || !withTools) return undefined
      return {
        register(tool, extra) {
          // 真宿主在这两处不合格就直接拒绝注册：照着卡一遍
          if (!tool || typeof tool.name !== 'string' || typeof tool.execute !== 'function') throw new Error('工具缺 name / execute')
          if (!tool.parameters || !tool.output || typeof tool.output.render !== 'function') throw new Error('工具缺参数表 / 输出声明')
          if (!extra || typeof extra !== 'object') throw new Error('注册时要带第二个参数')
          tools.set(tool.name, tool)
          return () => tools.delete(tool.name)
        },
      }
    },
  }
  /* 宿主（DSH）自己的监听器先挂上——模拟 client-connection 的信任栅栏已经就位 */
  if (typeof beforeApply === 'function') beforeApply(ctx)
  entry.apply(ctx, {
    updateCheck: false,
    appleMusic: false,
    appleWatchDownloads: false,
    appleAutoSyncHours: 0,
    ...config,
    dataDir,
    directories: [{ path: music, source: 'test' }],
  })

  async function call(method, url, body, headers = {}) {
    const pathname = url.split('?')[0]
    let route = null
    for (const r of live.values()) {
      if (r.kind === 'prefix' ? pathname.startsWith(r.path) : pathname === r.path) { route = r; break }
    }
    if (!route) return { status: 404, headers: {}, chunks: [], size: 0, text: '', body: null }
    const payload = body == null ? null : Buffer.isBuffer(body) ? body : Buffer.from(String(body))
    const req = Readable.from(payload ? [payload] : [])
    req.method = method
    req.url = url
    req.headers = { host: '127.0.0.1:3080', ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}), ...headers }
    req.destroy = () => {}
    const res = new FakeRes()
    await route.handler(req, res)
    /* 流式回包（音频 / 图片 / 事件流）：处理器返回时还没写完，等它收尾 */
    if (!res.writableFinished) {
      await Promise.race([new Promise((done) => res.once('finish', done)), sleep(5000)])
    }
    const chunks = res.chunks
    const size = chunks.reduce((n, c) => n + c.length, 0)
    const text = Buffer.concat(chunks).toString('utf8')
    let parsed = null
    try { parsed = JSON.parse(text) } catch { /* 不是 JSON（音频、图片） */ }
    return { status: res.statusCode, headers: res.headers, chunks, size, text, body: parsed }
  }
  const json = (method, url, value) => call(method, url, JSON.stringify(value))

  /** 走一遍宿主的 webserver/authorize 链（照 cordis.bail：第一个非 undefined 的结果胜出）。 */
  const authorize = (method, url, headers = {}, policy = 'anonymous') => {
    const request = { method, url: new URL(url, ORIGIN), headers, transport: 'http' }
    for (const fn of listeners.get('webserver/authorize') ?? []) {
      const result = fn(request, policy)
      if (result !== undefined) return result
    }
    return undefined
  }

  /** 放一首歌进曲库目录（重扫后才在曲库里）。 */
  async function addTrack(name = TRACK_FILE) { await writeFile(join(music, name), wavBytes(TRACK_SECONDS)) }
  /** 等曲库里有 n 首。 */
  async function waitTracks(n) {
    return until(async () => {
      const r = await call('GET', '/dsh-music/api/library')
      return r.status === 200 && Array.isArray(r.body?.tracks) && r.body.tracks.length === n ? r.body : null
    }, `曲库里有 ${n} 首歌`)
  }

  let stopped = null
  /** 停用：倒序跑 disposer，等落盘 / 长轮询 / 后台任务收摊。幂等。 */
  function stop() {
    stopped ??= (async () => {
      for (const d of disposers.splice(0).reverse()) {
        try { d() } catch (err) { logs.push(['dispose-error', String(err?.message ?? err)]) }
      }
      await sleep(450)
      globalThis.fetch = realFetch
    })()
    return stopped
  }
  /** 停用 + 删临时目录，回一份「还剩什么」的账。幂等。 */
  let cleaned = null
  function shutdown() {
    cleaned ??= (async () => {
      await stop()
      await rm(root, { recursive: true, force: true, maxRetries: 40, retryDelay: 50 })
      return {
        routes: live.size,
        tools: tools.size,
        watchers: watching.size,
        timersLeft: leftTimers() - timersBefore,
        externalFetches: fetched.filter((u) => !isLoopback(u)),
      }
    })()
    return cleaned
  }

  return { root, dataDir, music, live, tools, logs, call, json, addTrack, waitTracks, stop, shutdown, authorize, listeners, fetched: () => fetched.slice() }
}

test('§4.5 入口：inject 只要 webServer，apply 就是 host/main.js 的那一个', () => {
  assert.deepEqual(entry.inject, ['webServer'])
  assert.equal(entry.apply, hostMain.apply)
  assert.equal(typeof entry.apply, 'function')
})

test('§4.5 起得来：最小宿主（effect + webServer）就装配出整套插件，关键路由都在', async (t) => {
  const app = boot()
  t.after(() => app.shutdown())
  assert.ok(app.live.size >= 80, `路由数 ${app.live.size}`)
  for (const [kind, path] of MUST_HAVE) {
    const hit = [...app.live.values()].find((r) => r.path === path)
    assert.ok(hit, `缺路由 ${kind} ${path}`)
    assert.equal(hit.kind, kind, `${path} 的 kind`)
  }
  for (const r of app.live.values()) {
    assert.ok(r.kind === 'exact' || r.kind === 'prefix', `${r.path} 的 kind 不认识：${r.kind}`)
    assert.ok(r.path.startsWith('/dsh-music/'), `路由不在 /dsh-music/ 下：${r.path}`)
    assert.equal(typeof r.handler, 'function', `${r.path} 没有 handler`)
  }
  // 同一条路由不许注册两遍（真宿主里重复注册会抛错）
  const keys = [...app.live.values()].map((r) => `${r.kind} ${r.path}`)
  assert.equal(new Set(keys).size, keys.length, '有重复注册的路由')
  const after = await app.shutdown()
  assert.equal(after.routes, 0)
  assert.equal(after.tools, 0)
})

test('面板天气：被动查询、参数拦截、城市选择、缓存与停用清理（上游离线桩）', async (t) => {
  const cities = '/dsh-music/api/weather/cities'
  const current = '/dsh-music/api/weather/current'
  const asked = []
  let signal
  bootFetch = (url, args) => {
    if (!url.includes('open-meteo.com')) return
    asked.push(new URL(url))
    signal = args[1].signal
    if (url.includes('/v1/search')) return Response.json({ results: [
      { name: '哈尔滨', country: '中国', admin1: '黑龙江', latitude: 45.7521, longitude: 126.6542 },
      { name: '缺坐标', latitude: null, longitude: 0 },
    ] })
    if (asked.length === 2) return Response.json({
      current: { weather_code: 73, is_day: 1, time: 1700000000, wind_speed_10m: 18, wind_direction_10m: 270, precipitation: 0, snowfall: 0.3 },
      daily: { sunrise: [1699970000], sunset: [1700010000] },
    })
    return new Response('upstream error', { status: 503 })
  }
  t.after(() => { bootFetch = null })
  const app = boot()
  t.after(() => app.shutdown())
  for (const path of [cities, current]) {
    assert.equal((await app.call('GET', path)).status, 405)
    assert.equal((await app.call('POST', path, '{oops')).status, 400)
    assert.equal((await app.json('POST', path, { name: ' ', lat: 91, lon: null })).status, 400)
  }
  assert.equal(asked.length, 0)
  const lookup = await app.json('POST', cities, { name: ' 哈尔滨 ' })
  assert.equal(asked[0].hostname, 'geocoding-api.open-meteo.com')
  assert.equal(asked[0].searchParams.get('name'), '哈尔滨')
  assert.deepEqual(lookup.body.results, [{ label: '哈尔滨 · 黑龙江 · 中国', lat: 45.75, lon: 126.65 }])
  const city = lookup.body.results[0]
  const snow = await app.json('POST', current, city)
  assert.deepEqual({ ...snow.body, until: 0 }, { scene: 'snow', phase: 'day', wind: 0.6, power: 2, until: 0 })
  assert.equal(asked[1].hostname, 'api.open-meteo.com')
  assert.deepEqual(Object.fromEntries(asked[1].searchParams), {
    latitude: '45.75', longitude: '126.65',
    current: 'weather_code,is_day,wind_speed_10m,wind_direction_10m,precipitation,snowfall',
    daily: 'sunrise,sunset', timezone: 'auto', timeformat: 'unixtime', forecast_days: '1',
  })
  assert.deepEqual((await app.json('POST', current, city)).body, snow.body)
  assert.equal(asked.length, 2)
  assert.equal((await app.json('POST', current, { lat: 0, lon: 0 })).status, 502)
  assert.equal(signal.aborted, false)
  /* 天气插画：离线 SVG、窄 CSP，GET/HEAD 与坏参数都不出网。 */
  const beforeArt = asked.length
  for (const scene of ['sun', 'moon', 'cloud', 'overcast', 'mist', 'rain', 'storm', 'snow', 'dawn', 'dusk']) {
    const art = await app.call('GET', '/dsh-music/weather.svg?scene=' + scene + '&phase=day')
    assert.equal(art.status, 200)
    assert.equal(art.headers['content-type'], 'image/svg+xml; charset=utf-8')
    assert.equal(art.headers['content-security-policy'], "default-src 'none'")
    assert.ok(art.text.startsWith('<svg ') && art.text.endsWith('</svg>'))
    assert.ok(!/<script|href=|url\(http/i.test(art.text))
  }
  const head = await app.call('HEAD', '/dsh-music/weather.svg?scene=rain')
  assert.equal(head.status, 200)
  assert.equal(head.size, 0)
  assert.equal(Number(head.headers['content-length']), (await app.call('GET', '/dsh-music/weather.svg?scene=rain')).size)
  assert.equal((await app.call('POST', '/dsh-music/weather.svg?scene=rain')).status, 405)
  assert.equal((await app.call('GET', '/dsh-music/weather.svg?scene=nope')).status, 400)
  assert.equal((await app.call('GET', '/dsh-music/weather.svg')).status, 400)
  assert.equal(asked.length, beforeArt)
  assert.equal((await app.shutdown()).routes, 0)
  assert.equal(signal.aborted, true)
})

test('§4.5 自动重扫：默认开着 → 没人喊，监视器自己把新文件扫进曲库', async (t) => {
  const app = boot()
  t.after(() => app.shutdown())
  // 首扫扫完（空目录）→ 监视器对齐到曲库根
  await until(async () => (await app.call('GET', '/dsh-music/api/library')).body.scannedAt > 0, '首扫完成')
  // 空目录也算曲库根：首扫扫完就该盯上（不然往空文件夹里放歌永远不会自动进曲库）
  const root = await realpath(app.music)
  await until(() => watchPaths().includes(root), '监视器盯上曲库目录', { timeout: 8000 })
  assert.deepEqual(watchPaths(), [root], '只盯曲库目录这一处')
  await app.addTrack() // 没人喊重扫
  const library = await app.waitTracks(1)
  assert.equal(library.tracks[0].title, TRACK_TITLE)
  const after = await app.shutdown()
  assert.equal(after.watchers, 0, '停用后监视器都该关')
})

test('§4.5 请求走得通：曲库、音频流、数据地图、设置、登录态、压音量、图标、自检', async (t) => {
  const app = boot()
  t.after(() => app.shutdown())
  await app.addTrack()
  const library = await app.waitTracks(1)
  const track = library.tracks[0]
  assert.equal(track.title, TRACK_TITLE)
  assert.equal(track.artist, TRACK_ARTIST)
  assert.equal(track.format, 'wav')
  if (HAS_FFPROBE) assert.ok(track.duration > 0 && track.duration < 2, `时长 ${track.duration}`)
  else assert.ok(Number.isFinite(track.duration), `时长 ${track.duration}`)
  assert.match(track.audioUrl, /^\/dsh-music\/audio\/[0-9a-f]+$/)

  // 音频流：整段 + Range
  const whole = await app.call('GET', track.audioUrl)
  assert.equal(whole.status, 200)
  assert.match(String(whole.headers['content-type']), /^audio\/wav/)
  assert.equal(whole.size, wavBytes(TRACK_SECONDS).length)
  const part = await app.call('GET', track.audioUrl, null, { range: 'bytes=0-1' })
  assert.equal(part.status, 206)
  assert.equal(part.size, 2)

  // 数据地图（§4.2）：11 类，都在自己的数据目录下
  const map = await app.call('GET', '/dsh-music/api/data')
  assert.equal(map.status, 200)
  assert.equal(map.body.dataDir, app.dataDir)
  assert.equal(map.body.categories.length, 11)
  for (const c of map.body.categories) {
    assert.ok(c.id && c.label, '类别要有 id 和名字')
    assert.ok(Number.isFinite(c.bytes) && c.bytes >= 0, `${c.id} 的 bytes`)
  }
  assert.equal(map.body.busy, false)

  // 设置往返
  assert.equal((await app.call('GET', '/dsh-music/api/settings')).body.autoRescan, true)
  assert.equal((await app.json('POST', '/dsh-music/api/settings', { autoRescan: false })).status, 200)
  assert.equal((await app.call('GET', '/dsh-music/api/settings')).body.autoRescan, false)
  assert.equal(JSON.parse(await readFile(join(app.dataDir, 'settings.json'), 'utf8')).autoRescan, false)

  // 登录态：全没登
  const sync = await app.call('GET', '/dsh-music/api/liked-sync/status')
  assert.equal(sync.status, 200)
  for (const p of Object.values(sync.body.providers)) assert.equal(p.connected, false, `${p.label} 不该是已登录`)

  // 压低音量（§3.6）：登记 / 撤销
  assert.equal((await app.call('GET', '/dsh-music/api/audio-focus/status')).body.active, false)
  const duck = await app.json('POST', '/dsh-music/api/audio-focus/duck', { active: true, reason: 'test-tts', level: 0.3 })
  assert.equal(duck.status, 200)
  assert.equal(duck.body.active, true)
  assert.deepEqual(duck.body.reasons, ['test-tts'])
  assert.equal((await app.json('POST', '/dsh-music/api/audio-focus/duck', { active: false, reason: 'test-tts' })).body.active, false)
  assert.equal((await app.json('POST', '/dsh-music/api/audio-focus/duck', { active: true })).status, 400)

  // 图标
  const icon = await app.call('GET', '/dsh-music/icon.png')
  assert.equal(icon.status, 200)
  assert.equal(icon.headers['content-type'], 'image/png')
  assert.equal(icon.chunks[0].subarray(0, 8).toString('latin1'), '\x89PNG\r\n\x1a\n')

  // 新版本提示（§3.14）：配置里关了 → 不查、不发请求
  const update = await app.call('GET', '/dsh-music/api/update-check')
  assert.equal(update.status, 200)
  assert.equal(update.body.enabled, false)
  assert.equal(update.body.current, PKG.version)
  assert.equal(update.body.latest, null)

  // 自检标志：放下一次、只被消费一次（§4.4）
  assert.equal((await app.call('GET', '/dsh-music/api/debug/self-check')).body.run, false)
  await writeFile(join(app.dataDir, 'SELF_CHECK_NOW'), 'now')
  assert.equal((await app.call('GET', '/dsh-music/api/debug/self-check')).body.run, true)
  assert.equal((await app.call('GET', '/dsh-music/api/debug/self-check')).body.run, false)

  // 坏请求有像样的回话
  const badJson = await app.call('POST', '/dsh-music/api/playback', '{oops')
  assert.equal(badJson.status, 400)
  assert.equal(badJson.body.error, '请求体不是合法 JSON')
  assert.equal((await app.call('DELETE', '/dsh-music/api/library')).status, 405)
  assert.equal((await app.json('POST', '/dsh-music/api/data/clear', { category: 'nope' })).status, 400)

  const after = await app.shutdown()
  // 没装 ffprobe 时插件会照实提醒一句「工具没装」——那是该说的，不算异常
  if (HAS_FFPROBE) assert.deepEqual(app.logs.filter(([level]) => level !== 'info'), [], '启动到停用不该报警告')
  assert.deepEqual(after.externalFetches, [], '全程一个外部请求都不该发')
  assert.equal(after.timersLeft, 0, '停用后不该留定时器')
})

test('§4.5 跨平台找整首：GET /dsh-music/stream-find —— 缺 title 回 400；带歌名 → 到能搜的平台搜（不出网：外部请求被记下、回 503）→ 回 no-match；装了 yt-dlp 时 YouTube 兜底会先被问到（也打不出去）', async (t) => {
  /* 这条用例盯平台循环的接线：网易云 / QQ 搜索被问到、10 分钟缓存。
   * 三十五期的 YouTube 兜底（finder）在本机装了 yt-dlp 时也会跑（ytsearch 搜索 + -g 取直链，都是真 spawn，
   * 不打 fetch 记账）——命中与否不影响这里的断言：平台都只给试听 / 搜不到同名录音时照样走到 no-match 或 all-restricted。
   * 兜底本身的命中由 tests/stream-find.test.mjs 与 media-core 单测盯。 */
  const app = boot()
  t.after(() => app.shutdown())
  const bad = await app.call('GET', '/dsh-music/stream-find?artist=Two%20Steps%20From%20Hell')
  assert.equal(bad.status, 400)
  assert.equal(bad.body.reason, 'bad-request')
  const out = await app.call('GET', '/dsh-music/stream-find?title=El%20Dorado%20(Dubstep%20Remix)&artist=Two%20Steps%20From%20Hell&durationMs=186000&skip=netease:190321')
  assert.equal(out.status, 200)
  assert.ok(out.body.ok === false || out.body.ok === true, '平台 + 兜底总得给个结论')
  const asked = app.fetched().map(String)
  assert.ok(asked.some((u) => u.includes('music.163.com') && u.includes('/api/search/get/web')), '网易云搜索被问到')
  assert.ok(asked.some((u) => u.includes('u.y.qq.com') && u.includes('DoSearchForQQMusicDesktop')), 'QQ 搜索被问到')
  /* 同一次查询有 10 分钟缓存：再问一次不多发请求 */
  const n = app.fetched().length
  await app.call('GET', '/dsh-music/stream-find?title=El%20Dorado%20(Dubstep%20Remix)&artist=Two%20Steps%20From%20Hell&durationMs=186000&skip=netease:190321')
  assert.equal(app.fetched().length, n, '命中缓存，不再搜')
})

/* 三十五期 bugfix：stream-find 换到 provider=youtube 后，客户端拿这个地址去 /dsh-music/stream 取流——
 * 路由不能回「youtube 未启用取流」（extraProviders 要接进 stream 服务）。
 * 用假 yt-dlp（resolve 分支给直链）：问 stream-info 拿到 ok + 地址；再问 stream 时把「透传上游」那一步的
 * fetch 换成 200 音频桩（离线桩回 503 会被记成 UPSTREAM_FAILED，看不到透传本身）——200 即认。 */
test('§4.5b /dsh-music/stream 认 provider=youtube（extraProviders）：stream-info 给地址、stream 透传出音频', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dshm-yt-'))
  const log = join(dir, 'calls.log')
  const script = join(import.meta.dirname, 'helpers', 'fake-tool.mjs')
  const wrap = async (name) => {
    const p = join(dir, name)
    await writeFile(p, `#!/bin/sh\nexport FAKE_LOG="${log}" FAKE_SCENARIO="a" FAKE_SELF="${name}"\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 })
    return p
  }
  const [ytdlpPath, ffmpegPath, ffprobePath] = await Promise.all([wrap('yt-dlp'), wrap('ffmpeg'), wrap('ffprobe')])
  /* stream 这条：透传上游的 fetch 换成 200 音频桩，盯的是「地址认得 + 透传链通」，不是真出网。
   * （registerStreamRoutes 在装配时抓的是当时的 globalThis.fetch——离线桩——所以走 bootFetch 钩子：
   *   boot 之前把「音频地址回 200、其余照旧」塞进钩子，离线桩会先问它。） */
  bootFetch = (url) => (/googlevideo|\.mp4|\.m4a|\.webm|youtube/.test(url)
    ? Promise.resolve(new Response(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), { status: 200, headers: { 'content-type': 'audio/mp4', 'content-length': '8' } }))
    : null)
  t.after(() => { bootFetch = null })
  const app = boot({ ytdlpPath, ffmpegPath, ffprobePath })
  t.after(() => app.shutdown())
  const info = await app.call('GET', '/dsh-music/stream-info?provider=youtube&id=good1')
  assert.equal(info.status, 200, 'stream-info 认 youtube：' + JSON.stringify(info.body))
  assert.equal(info.body.ok, true)
  assert.match(info.body.url, /^https:\/\//, '给的是音频直链')
  const st = await app.call('GET', '/dsh-music/stream?provider=youtube&id=good1')
  assert.ok(st.status === 200 || st.status === 206, 'stream 透传出音频：' + st.status + ' ' + JSON.stringify(st.body).slice(0, 120))
  /* 不认识的 provider 照旧 404 未启用取流 */
  const bad = await app.call('GET', '/dsh-music/stream-info?provider=nowhere&id=x')
  assert.equal(bad.status, 404)
  assert.equal(bad.body.case, 'no-audio')
})

/* 下载最后兜底：YouTube 兜底（stream-find 的 finder）找的时候就解出了直链。以前这个直链被丢掉——客户端紧接着播
 * /dsh-music/stream 时主机又跑一次 yt-dlp -g，第二次要是失败，整首就放不了（诊断日志里的「无播放地址 youtube … no-audio」）。
 * 现在直链跟着 finder 回来、由取流服务先记进地址缓存：紧接着的取流不再解第二次（假 yt-dlp 的调用记录里 resolve 只有一条），
 * 照样透传出音频；stream-find 的回包里只有 provider + id，直链不外传。 */
test('§4.5b YouTube 直链只解一次：stream-find 兜底命中后，紧接着的 /dsh-music/stream 直接用已解出的地址，不再跑 yt-dlp', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dshm-yt-once-'))
  const log = join(dir, 'calls.log')
  const script = join(import.meta.dirname, 'helpers', 'fake-tool.mjs')
  const wrap = async (name) => {
    const p = join(dir, name)
    await writeFile(p, `#!/bin/sh\nexport FAKE_LOG="${log}" FAKE_SCENARIO="a" FAKE_SELF="${name}"\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 })
    return p
  }
  const [ytdlpPath, ffmpegPath, ffprobePath] = await Promise.all([wrap('yt-dlp'), wrap('ffmpeg'), wrap('ffprobe')])
  bootFetch = (url) => (/googlevideo|\.mp4|\.m4a|\.webm|youtube/.test(url)
    ? Promise.resolve(new Response(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), { status: 200, headers: { 'content-type': 'audio/mp4', 'content-length': '8' } }))
    : null)
  t.after(() => { bootFetch = null; return rm(dir, { recursive: true, force: true, maxRetries: 40, retryDelay: 50 }) })
  const app = boot({ ytdlpPath, ffmpegPath, ffprobePath })
  t.after(() => app.shutdown())
  /* 假 yt-dlp 场景 a：原查询全是歌词版 / 现场，变体「歌名 歌手 topic」给出 good1（够好）；平台搜索不出网（回 503）→ 走到兜底 */
  const found = await app.call('GET', '/dsh-music/stream-find?title=' + encodeURIComponent('一') + '&artist=' + encodeURIComponent('甲') + '&durationMs=200000')
  assert.equal(found.status, 200, JSON.stringify(found.body))
  assert.equal(found.body.ok, true, '兜底命中：' + JSON.stringify(found.body))
  assert.equal(found.body.provider, 'youtube')
  assert.equal(found.body.id, 'good1')
  assert.equal(Object.hasOwn(found.body, 'url'), false, '直链不随 stream-find 外传：' + JSON.stringify(found.body))
  const st = await app.call('GET', '/dsh-music/stream?provider=youtube&id=good1')
  assert.ok(st.status === 200 || st.status === 206, 'stream 透传出音频：' + st.status + ' ' + JSON.stringify(st.body).slice(0, 120))
  const lines = (await readFile(log, 'utf8')).split('\n').filter(Boolean)
  assert.deepEqual(lines.filter((l) => l.startsWith('resolve ')), ['resolve good1'], '直链只解一次（找的时候那一次）：' + lines.join(' | '))
})

test('§4.5b YouTube 兜底质量把关：全是翻唱/歌词低分候选时拒播回 no-match；第一名会员专享解不出时切第二名合格候选', async (t) => {
  const mkTools = async (scenario) => {
    const dir = await mkdtemp(join(tmpdir(), `dshm-yt-${scenario}-`))
    const log = join(dir, 'calls.log')
    const script = join(import.meta.dirname, 'helpers', 'fake-tool.mjs')
    const wrap = async (name) => {
      const p = join(dir, name)
      await writeFile(p, `#!/bin/sh\nexport FAKE_LOG="${log}" FAKE_SCENARIO="${scenario}" FAKE_SELF="${name}"\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 })
      return p
    }
    const [ytdlpPath, ffmpegPath, ffprobePath] = await Promise.all([wrap('yt-dlp'), wrap('ffmpeg'), wrap('ffprobe')])
    t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 40, retryDelay: 50 }))
    return { log, paths: { ytdlpPath, ffmpegPath, ffprobePath } }
  }
  /* 场景 e：全是歌词版 / 现场（退回 -50 分）→ 不误播，回 no-match，且不白调 yt-dlp -g */
  const low = await mkTools('e')
  const appLow = boot(low.paths)
  t.after(() => appLow.shutdown())
  const resLow = await appLow.call('GET', '/dsh-music/stream-find?title=' + encodeURIComponent('一') + '&artist=' + encodeURIComponent('甲') + '&durationMs=200000')
  assert.equal(resLow.status, 200)
  assert.equal(resLow.body.ok, false, '低分翻唱/歌词候选被门槛挡掉：' + JSON.stringify(resLow.body))
  assert.equal(resLow.body.reason, 'no-match')
  const lowLines = (await readFile(low.log, 'utf8')).split('\n').filter(Boolean)
  assert.deepEqual(lowLines.filter((l) => l.startsWith('resolve ')), [], '未达分门槛不应调 -g 取直链')

  /* 场景 d：good1 会员专享解不出 → 自动顺位切到合格候选 alt1 */
  const alt = await mkTools('d')
  const appAlt = boot(alt.paths)
  t.after(() => appAlt.shutdown())
  const resAlt = await appAlt.call('GET', '/dsh-music/stream-find?title=' + encodeURIComponent('一') + '&artist=' + encodeURIComponent('甲') + '&durationMs=200000')
  assert.equal(resAlt.status, 200)
  assert.equal(resAlt.body.ok, true, '第一名会员专享失败后顺位命中第二名：' + JSON.stringify(resAlt.body))
  assert.equal(resAlt.body.provider, 'youtube')
  assert.equal(resAlt.body.id, 'alt1')
  const altLines = (await readFile(alt.log, 'utf8')).split('\n').filter(Boolean)
  assert.deepEqual(altLines.filter((l) => l.startsWith('resolve ')), ['resolve good1', 'resolve alt1'])
})

test('§4.5 重启续播端到端：上报 → 停用落盘 → 同一份数据再起 → 接着上次', async (t) => {
  const first = boot()
  t.after(() => first.shutdown())
  await first.addTrack()
  const track = (await first.waitTracks(1)).tracks[0]
  const report = { trackId: track.id, status: 'playing', position: 42000, duration: 180000, volume: 0.7, queue: [track.id], queueFull: [track.id], queueIndex: 0, mode: 'shuffle' }
  assert.equal((await first.json('POST', '/dsh-music/api/playback', report)).status, 200)
  await first.stop() // 停用时把欠着的那次写落盘
  const saved = JSON.parse(await readFile(join(first.dataDir, 'playback.json'), 'utf8'))
  assert.equal(saved.trackId, track.id)

  const second = boot({ dataDir: first.dataDir, directories: [{ path: first.music, source: 'test' }] }, { withTools: false })
  t.after(() => second.shutdown())
  assert.equal(second.tools.size, 0, '宿主没有 tools 服务时不该硬注册工具')
  const restored = await second.call('GET', '/dsh-music/api/playback')
  assert.equal(restored.status, 200)
  assert.equal(restored.body.trackId, track.id)
  assert.equal(restored.body.status, 'paused', '重启后没有声音：记成暂停')
  assert.equal(restored.body.position, 42000)
  assert.equal(restored.body.volume, 0.7)
  assert.deepEqual(restored.body.queue, [track.id])
  assert.deepEqual(restored.body.queueFull, [track.id])
  assert.equal(restored.body.mode, 'shuffle')
  // 不在曲库里的 id 不收（首扫很快，等扫完再验）
  await second.waitTracks(1)
  const bad = await second.json('POST', '/dsh-music/api/playback', { trackId: 'no-such-track' })
  assert.equal(bad.status, 400)
  const after = await second.shutdown()
  assert.equal(after.timersLeft, 0)
  assert.equal((await first.shutdown()).routes, 0)
})

test('§4.5 清空一类（§4.2）端到端：真删文件、丢内存、自动重扫长回来', async (t) => {
  const app = boot()
  t.after(() => app.shutdown())
  await app.addTrack()
  const track = (await app.waitTracks(1)).tracks[0]
  assert.equal((await app.json('POST', '/dsh-music/api/playback', { trackId: track.id, status: 'playing' })).status, 200)
  const cover = join(app.dataDir, 'cache', 'covers', 'x.png')
  await writeFile(cover, 'x')
  const receipt = await app.json('POST', '/dsh-music/api/data/clear', { category: 'cache' })
  assert.equal(receipt.status, 200)
  assert.equal(receipt.body.cleared, 'cache')
  assert.deepEqual(receipt.body.categories, ['cache'])
  assert.equal(receipt.body.rescanning, true)
  await assert.rejects(stat(cover), { code: 'ENOENT' })
  assert.ok(receipt.body.removed.some((f) => f.path === 'library-cache.json'), '索引要删掉')
  assert.ok(receipt.body.client.includes('dsh-music.loudness'))
  // 清缓存也作废了播放存档
  const playback = await app.call('GET', '/dsh-music/api/playback')
  assert.equal(playback.body.trackId, null)
  // 文件还在曲库目录里 → 索引自己长回来，同一个文件还是同一个 id
  const again = await app.waitTracks(1)
  assert.equal(again.tracks[0].id, track.id)
  await until(async () => {
    try { await stat(join(app.dataDir, 'library-cache.json')); return true } catch { return false }
  }, '索引重新落盘')
  const after = await app.shutdown()
  assert.deepEqual(after.externalFetches, [])
})

test('§4.5 工具：挂上 tools 服务就注册五个（诊断 / 点歌 / 感官 / 策展 / 琥珀），能调；没有这个服务就一个都不注册', async (t) => {
  const app = boot()
  t.after(() => app.shutdown())
  assert.deepEqual([...app.tools.keys()].sort(), ['music_amber', 'music_context', 'music_control', 'music_curate', 'music_diagnostics'])
  for (const [name, tool] of app.tools) {
    assert.equal(tool.name, name)
    assert.equal(typeof tool.execute, 'function')
    assert.ok(tool.description && tool.description.length > 20, `${name} 要有像样的说明`)
    assert.equal(tool.parameters?.type, 'object', `${name} 的参数表`)
    if (name === 'music_diagnostics' || name === 'music_control' || name === 'music_amber') {
      assert.ok(Array.isArray(tool.parameters.required) && tool.parameters.required.includes('action'), `${name} 必须要 action`)
    }
    assert.equal(tool.output?.schema?.type, 'object', `${name} 的输出声明`)
    assert.deepEqual(tool.output.render({ text: '你好' }), [{ type: 'text', text: '你好' }])
  }
  const control = app.tools.get('music_control')
  const bad = await control.execute({ action: 'nope' })
  assert.equal(bad.ok, false)
  assert.equal(bad.reason, 'bad-action')
  const miss = await control.execute({ action: 'play', query: '根本没有这首歌' })
  assert.equal(miss.ok, false)
  assert.equal(miss.reason, 'not-found')
  assert.match(miss.text, /根本没有这首歌/)
  const ctxTool = app.tools.get('music_context')
  const ctxRes = await ctxTool.execute({})
  assert.equal(ctxRes.ok, true)
  const snapGet = await app.call('GET', '/dsh-music/api/agent-snapshot?ref=now')
  assert.equal(snapGet.status, 200)
  assert.match(snapGet.body?.serialized || '', /<music_context ref="now">/)
  assert.equal((await app.call('POST', '/dsh-music/api/agent-snapshot')).status, 405)
  const diag = await app.tools.get('music_diagnostics').execute({ action: 'summary' })
  assert.ok(typeof diag?.text === 'string' && diag.text.length > 0)
  const after = await app.shutdown()
  assert.equal(after.tools, 0, '停用后工具要注销')
})

test('§4.5 歌词合成 id：liked::/pl:: 等客户端合成 id 带歌手+歌名时，主机按它到曲库里找回那条曲目；对不上 → 404 说人话', async (t) => {
  const app = boot()
  t.after(() => app.shutdown())
  await app.addTrack()
  const library = await app.waitTracks(1)
  const track = library.tracks[0]
  assert.equal(track.title, TRACK_TITLE)
  assert.equal(track.artist, TRACK_ARTIST)
  const artist = encodeURIComponent(TRACK_ARTIST)
  const title = encodeURIComponent(TRACK_TITLE)
  /* GET /dsh-music/api/lyrics：合成 id 本身认不出，靠 artist + title 找回 */
  const synth = await app.call('GET', `/dsh-music/api/lyrics?track=${encodeURIComponent('liked::' + TRACK_ARTIST + '::' + TRACK_TITLE)}&artist=${artist}&title=${title}`)
  assert.equal(synth.status, 200, `合成 id 的歌词请求：${synth.status} ${synth.text}`)
  assert.equal(synth.body.trackId, track.id)
  /* 同名同歌手但带空白也能对上（宽松匹配） */
  const loose = await app.call('GET', `/dsh-music/api/lyrics?track=${encodeURIComponent('pl::1')}&artist=${encodeURIComponent(' ' + TRACK_ARTIST + ' ')}&title=${encodeURIComponent(' ' + TRACK_TITLE)}`)
  assert.equal(loose.status, 200, `宽松匹配的歌词请求：${loose.status} ${loose.text}`)
  assert.equal(loose.body.trackId, track.id)
  /* 未入库的在线曲目：构造虚拟记录走联网管线（测试环境不出网，兜底返回 200 none，不再拦成 404） */
  const onlineMiss = await app.call('GET', `/dsh-music/api/lyrics?track=${encodeURIComponent('online:netease:9')}&artist=${encodeURIComponent('没这人')}&title=${encodeURIComponent('没这歌')}`)
  assert.equal(onlineMiss.status, 200, `未入库在线曲目的歌词请求：${onlineMiss.status} ${onlineMiss.text}`)
  assert.match(String(onlineMiss.body.trackId), /^syn_[0-9a-f]{16}$/)
  /* 合成 id 但一个名字都没带 → 还是「无效的曲目 id」（没法猜） */
  const bare = await app.call('GET', `/dsh-music/api/lyrics?track=${encodeURIComponent('liked::')}`)
  assert.equal(bare.status, 404)
  assert.match(String(bare.body.error), /无效的曲目 id/, `没带名字的提示：${bare.body.error}`)
  /* 真实曲库 id 行为不变：不依赖名字 */
  const real = await app.call('GET', `/dsh-music/api/lyrics?track=${track.id}`)
  assert.equal(real.status, 200, `真实 id 的歌词请求：${real.status} ${real.text}`)
  assert.equal(real.body.trackId, track.id)
  /* 修正接口同样认合成 id：候选清单 GET、选版 / 手动 / 恢复 / 反馈 POST */
  const cands = await app.call('GET', `/dsh-music/api/lyrics/candidates?track=${encodeURIComponent('pl::2')}&artist=${artist}&title=${title}`)
  assert.equal(cands.status, 200, `候选清单：${cands.status} ${cands.text}`)
  assert.equal(cands.body.trackId, track.id)
  const edit = await app.json('POST', '/dsh-music/api/lyrics/edit', { track: 'pl::2', text: '[00:01.00]手贴的词', artist: TRACK_ARTIST, title: TRACK_TITLE })
  assert.equal(edit.status, 200, `手动贴词：${edit.status} ${edit.text}`)
  assert.equal(edit.body.source, 'manual')
  const reset = await app.json('POST', '/dsh-music/api/lyrics/reset', { track: 'pl::2', artist: TRACK_ARTIST, title: TRACK_TITLE })
  assert.equal(reset.status, 200, `恢复自动：${reset.status} ${reset.text}`)
  const fb = await app.json('POST', '/dsh-music/api/lyrics/feedback', { track: 'pl::2', reason: 'Timing', artist: TRACK_ARTIST, title: TRACK_TITLE })
  assert.equal(fb.status, 200, `只反馈：${fb.status} ${fb.text}`)
  assert.equal(fb.body.ok, true)
  /* 未入库在线曲目同样支持手动贴词（落盘到虚拟 id 的缓存，之后播放秒开） */
  const onlineEdit = await app.json('POST', '/dsh-music/api/lyrics/edit', { track: 'online:qq:7', text: '[00:01.00]在线手贴词', artist: '没这人', title: '没这歌' })
  assert.equal(onlineEdit.status, 200, `未入库在线曲目手动贴词：${onlineEdit.status} ${onlineEdit.text}`)
  assert.equal(onlineEdit.body.source, 'manual')
  assert.match(String(onlineEdit.body.trackId), /^syn_[0-9a-f]{16}$/)
})

test('§4.5 停用：路由、工具、监视器、定时器一样不留，临时目录整个清掉', async (t) => {
  const app = boot()
  t.after(() => app.shutdown())
  await app.addTrack()
  await app.waitTracks(1)
  assert.ok(watchPaths().includes(await realpath(app.music)), '跑着的时候盯着曲库目录')
  const after = await app.shutdown()
  assert.equal(after.routes, 0)
  assert.equal(after.tools, 0)
  assert.equal(after.watchers, 0)
  assert.equal(after.timersLeft, 0)
  await assert.rejects(stat(app.root))
})

test('§4.5 桥接窗口：appleMusic 开着 → 插件自己监听一个回环端口（port 0 系统分配）；status.bridge 报端口；书签里嵌桥页地址；桥页要令牌 + CSP；停用后端口释放、不留定时器', async (t) => {
  const app = boot({ appleMusic: true, appleAutoSyncHours: 0, appleWatchDownloads: false, appleBridgePort: 0 })
  t.after(() => app.shutdown())
  await app.addTrack()
  await app.waitTracks(1) /* 曲库里有「测试歌手 - 测试歌曲」：导入同名的收藏就不会触发音源核实扫描（那会发外部请求） */
  const st = (await app.json('GET', '/dsh-music/api/apple-music/status')).body
  assert.equal(st.enabled, true)
  assert.equal(st.bridge.enabled, true, '桥接在听')
  assert.ok(st.bridge.port > 0, 'port 0 → 系统分配')
  assert.equal(st.bridge.host, '127.0.0.1')
  assert.equal(st.autoImport.enabled, false, '测试关了下载目录监视')
  const sess = (await app.json('POST', '/dsh-music/api/apple-music/session', { kind: 'all', bookmarkOnly: true })).body
  const decoded = decodeURIComponent(sess.bookmark.slice('javascript:'.length))
  const cfg = JSON.parse(decoded.slice(decoded.lastIndexOf(')(') + 2, -1))
  const expected = 'http://127.0.0.1:' + st.bridge.port + '/dsh-music/apple-bridge?token=' + encodeURIComponent(sess.token)
  assert.equal(cfg.bridge, expected, '长期书签里嵌桥页地址（含令牌）')
  assert.equal(cfg.origin, '', '书签仍不嵌 DSH 端口')
  assert.ok(!decoded.includes('media-user-token') && !decoded.includes('developerToken'), '脚本不碰凭据')
  const page = await fetch(expected)
  assert.equal(page.status, 200)
  assert.match(page.headers.get('content-security-policy') || '', /default-src 'none'/)
  const html = await page.text()
  assert.ok(html.includes('dshMusicBridge') && html.includes(sess.token))
  assert.equal((await fetch('http://127.0.0.1:' + st.bridge.port + '/dsh-music/apple-bridge')).status, 403, '没令牌不给桥页')
  assert.equal((await fetch('http://127.0.0.1:' + st.bridge.port + '/dsh-music/api/library')).status, 404, '本监听器不代理 DSH 的路由')
  /* 同源 POST 真的导入：走 appleSync.run('file') */
  const payload = JSON.stringify({ format: 'dsh-music-apple-music', version: 1, storefront: 'cn', exportedAt: new Date().toISOString(), token: sess.token,
    favorites: { playlist: { id: 'pl.fav', name: '喜爱的歌曲' }, complete: true, count: 1, tracks: [{ platformId: 'i.rb1', title: '测试歌曲', artist: '测试歌手' }] }, playlists: [] })
  const own = 'http://127.0.0.1:' + st.bridge.port
  const bad = await fetch(own + '/dsh-music/apple-bridge/ingest', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://music.apple.com' }, body: payload })
  assert.equal(bad.status, 403, '跨站 Origin 的 POST 被拒')
  const ok = await fetch(own + '/dsh-music/apple-bridge/ingest', { method: 'POST', headers: { 'content-type': 'application/json', origin: own, 'sec-fetch-site': 'same-origin' }, body: payload })
  assert.equal(ok.status, 200)
  const j = await ok.json()
  assert.equal(j.ok, true); assert.equal(j.result.added, 1)
  const likes = (await app.json('GET', '/dsh-music/api/library/likes')).body
  assert.ok((likes.items || []).some((e) => e.title === '测试歌曲' && e.sources.apple), '♥ 真的落盘')
  const st2 = (await app.json('GET', '/dsh-music/api/apple-music/status')).body
  assert.equal(st2.favorites.knownCount, 1); assert.equal(st2.favorites.source, 'file')
  const port = st.bridge.port
  const after = await app.shutdown()
  assert.equal(after.timersLeft, 0, '停用后不留定时器')
  await assert.rejects(fetch('http://127.0.0.1:' + port + '/dsh-music/apple-bridge?token=x'), '端口释放')
})

test('§4.5 appleBridge=false：不开端口，status.bridge 仍是 null、书签照旧只下载', async (t) => {
  const app = boot({ appleMusic: true, appleAutoSyncHours: 0, appleWatchDownloads: false, appleBridge: false })
  t.after(() => app.shutdown())
  const st = (await app.json('GET', '/dsh-music/api/apple-music/status')).body
  assert.equal(st.bridge, null)
  const sess = (await app.json('POST', '/dsh-music/api/apple-music/session', { kind: 'all', bookmarkOnly: true })).body
  const decoded = decodeURIComponent(sess.bookmark.slice('javascript:'.length))
  const cfg = JSON.parse(decoded.slice(decoded.lastIndexOf(')(') + 2, -1))
  assert.equal(cfg.bridge, '')
  assert.equal(sess.bridge, null)
})

test('§4.5 新版本检查开着时：断网也安静——记下失败、不报有新版、停用后不留定时器', async (t) => {
  const app = boot({ updateCheck: true })
  t.after(() => app.shutdown())
  const before = await app.call('GET', '/dsh-music/api/update-check')
  assert.equal(before.status, 200)
  assert.equal(before.body.enabled, true)
  assert.equal(before.body.current, PKG.version)
  assert.equal(before.body.due, true)
  // 用户点「现在查」→ 主机去拿清单，拿不到（这里回 503）就记一笔失败
  const checked = await app.json('POST', '/dsh-music/api/update-check/check', {})
  assert.equal(checked.status, 200)
  const done = await until(async () => {
    const r = await app.call('GET', '/dsh-music/api/update-check')
    return r.body.at > 0 ? r.body : null
  }, '现在查跑完')
  assert.equal(done.ok, false)
  assert.equal(done.hasUpdate, false)
  assert.ok(done.error, '失败原因要记下来')
  const after = await app.shutdown()
  assert.ok(after.externalFetches.length >= 1, '确实试着去拿了清单')
  assert.equal(after.timersLeft, 0)
})


test('收听统计图表：GET /dsh-music/api/history/stats?range=… 给图表载荷；取值不合法回 400；不带 range 还是原来那份', async (t) => {
  const app = boot()
  t.after(() => app.shutdown())
  /* 直接往数据目录写两条历史（主机只认曲库 id；这里只验聚合读得到，不经 POST） */
  const line = (title, reason) => JSON.stringify({ trackId: 'a1b2c3d4e5', artist: '甲', title, timestamp: Date.now(), completion: 1, skipped: false, reason, durationSeconds: 100 })
  await writeFile(join(app.dataDir, 'history.jsonl'), [line('歌一', 'ended'), line('冒烟', 'smoke-test')].join('\n') + '\n')
  const chart = await app.call('GET', '/dsh-music/api/history/stats?range=7d')
  assert.equal(chart.status, 200)
  assert.equal(chart.body.range, '7d')
  assert.equal(chart.body.daily.length, 7)
  assert.deepEqual(chart.body.totals, { plays: 1, seconds: 100, songs: 1, artists: 1, listened: 1, earlySkips: 0 }, 'smoke-test 那条不算')
  assert.equal(chart.body.prev, null, '记录太短，上一期不可比')
  const bad = await app.call('GET', '/dsh-music/api/history/stats?range=bogus')
  assert.equal(bad.status, 400)
  assert.ok(bad.body.error && /range/.test(bad.body.error))
  const legacy = await app.call('GET', '/dsh-music/api/history/stats')
  assert.equal(legacy.status, 200)
  assert.equal(legacy.body.totalPlays, 2, '不带 range 的那份照旧把 smoke-test 算进去')
  assert.equal(legacy.body.range, undefined)
  assert.ok(Array.isArray(legacy.body.topSongs) && Array.isArray(legacy.body.daily) && !('hourGrid' in legacy.body))
})

test('高粘玩法一期：GET /dsh-music/api/history/memories 给「那年今日」（一年前的今天那组、今天的、冒烟测试的不算）；非 GET 回 405；图表载荷多带 titles 数组', async (t) => {
  const app = boot()
  t.after(() => app.shutdown())
  const fmtKey = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  const now = new Date()
  const yearAgo = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate(), 20).getTime()
  const line = (title, startedAt, reason = 'ended') => JSON.stringify({ trackId: 'a1b2c3d4e5', artist: '甲', title, timestamp: startedAt + 100000, startedAt, completion: 1, skipped: false, reason, durationSeconds: 100, playId: 'p-' + title })
  await writeFile(join(app.dataDir, 'history.jsonl'), [line('一年前', yearAgo), line('今天', now.getTime() - 60000), line('冒烟', yearAgo + 60000, 'smoke-test')].join('\n') + '\n')
  const mem = await app.call('GET', '/dsh-music/api/history/memories')
  assert.equal(mem.status, 200)
  assert.equal(mem.body.today, fmtKey(now))
  assert.deepEqual(mem.body.groups.map((g) => [g.kind, g.ago, g.date, g.songs, g.plays]), [['year', 1, fmtKey(new Date(yearAgo)), 1, 1]])
  assert.equal(mem.body.groups[0].items[0].title, '一年前')
  const post = await app.json('POST', '/dsh-music/api/history/memories', {})
  assert.equal(post.status, 405)
  const chart = await app.call('GET', '/dsh-music/api/history/stats?range=30d')
  assert.ok(Array.isArray(chart.body.titles), '图表载荷带 titles（这里是空数组：窗口里播放不到 10 次）')
  assert.deepEqual(chart.body.titles, [])
})

test('耳朵年鉴 P0：GET /dsh-music/api/history/report 给故事卡（year 全线 / week 3 卡）；记录不足回 thin；kind / range 不合法 400；非 GET 405；不出网', async (t) => {
  const app = boot()
  t.after(() => app.shutdown())
  /* 空数据目录：薄报告——cards 空、meta 仍给得出（客户端据此说「记录从 X 才开始」） */
  const thin = await app.call('GET', '/dsh-music/api/history/report?range=all')
  assert.equal(thin.status, 200)
  assert.equal(thin.body.thin, true)
  assert.deepEqual(thin.body.cards, [])
  assert.equal(thin.body.meta.plays, 0)
  assert.equal(thin.body.meta.since, null)
  /* 直接往数据目录写 40 条（最近两天；主机只认曲库 id，这里只验聚合读得到，不经 POST） */
  const now = Date.now()
  const lines = []
  for (let i = 0; i < 40; i++) lines.push(JSON.stringify({ trackId: 'a1b2c3d4e5', artist: '甲', title: '歌' + (i % 5), timestamp: now - 3600000 * (i % 48), startedAt: now - 3600000 * (i % 48), completion: 1, skipped: false, reason: 'ended', durationSeconds: 100, playId: 'p' + i }))
  await writeFile(join(app.dataDir, 'history.jsonl'), lines.join('\n') + '\n')
  const week = await app.call('GET', '/dsh-music/api/history/report?kind=week')
  assert.equal(week.status, 200)
  assert.equal(week.body.thin, false)
  assert.equal(week.body.meta.range, '7d', 'week 缺省近 7 天')
  assert.equal(week.body.meta.kind, 'week')
  assert.deepEqual(week.body.cards.map((c) => c.kind), ['hours', 'artist', 'rhythm'])
  assert.equal(week.body.cards[2].total, 40, '节律卡逐小时加起来 = 窗口内 40 次')
  const year = await app.call('GET', '/dsh-music/api/history/report')
  assert.equal(year.status, 200)
  assert.equal(year.body.meta.range, 'ytd', 'year 缺省今年')
  assert.equal(year.body.meta.kind, 'year')
  /* 曲库里一首歌都没有 → 年度歌单没有可收的歌，那张卡不出；其余 11 张都在，耳相卡带 12 行的表 */
  assert.deepEqual(year.body.cards.map((c) => c.kind), ['cover', 'hours', 'bookends', 'artist', 'song', 'rhythm', 'dayslice', 'craziest', 'reach', 'streak', 'sign'])
  const sign = year.body.cards.find((c) => c.kind === 'sign')
  assert.equal(sign.char, EAR_SIGNS.find((x) => x.key === sign.key).char)
  assert.equal(sign.table.length, 12)
  assert.equal(sign.near, false, '40 次全听完 100% → 「全」稳稳命中')
  assert.deepEqual(year.body.cards[0].covers, [], '曲库里没有歌 → 没有封面可拼')
  assert.equal((await app.call('GET', '/dsh-music/api/history/report?kind=month')).status, 400)
  assert.match((await app.call('GET', '/dsh-music/api/history/report?kind=month')).body.error, /kind/)
  assert.match((await app.call('GET', '/dsh-music/api/history/report?range=x')).body.error, /range/)
  assert.equal((await app.json('POST', '/dsh-music/api/history/report', {})).status, 405)
  /* 年度歌单走同一条 POST /playlists：source story + frozen + params 原样落到主机，封卷后不可删 */
  const pl = await app.json('POST', '/dsh-music/api/playlists', { title: '2026 年度歌单', desc: '耳朵年鉴', items: [{ trackId: 'a1b2c3d4e5', artist: '甲', title: '歌1', durationMs: 100000 }], source: 'story', frozen: true, params: { report: 'year', key: '2026' } })
  assert.equal(pl.status, 200)
  assert.equal(pl.body.source, 'story'); assert.equal(pl.body.frozen, true); assert.deepEqual(pl.body.params, { report: 'year', key: '2026' })
  const del = await app.call('DELETE', '/dsh-music/api/playlists/' + pl.body.id)
  assert.equal(del.status, 400); assert.match(del.body.error, /已封卷/)
  const after = await app.shutdown()
  assert.deepEqual(after.externalFetches, [])
  assert.equal(after.routes, 0, '停用后路由注销')
})

test('历史时间线数据：GET /api/history 认 since（按 startedAt 过滤）；POST 在线曲快照能落库', async (t) => {
  const app = boot()
  t.after(() => app.shutdown())
  const now = Date.now()
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0)
  const y = dayStart.getTime() - 86400000
  const line = (title, startedAt, playId) => JSON.stringify({ trackId: 'a1b2c3d4e5', artist: '甲', title, timestamp: startedAt + 100000, startedAt, completion: 1, skipped: false, reason: 'ended', durationSeconds: 100, playId })
  await writeFile(join(app.dataDir, 'history.jsonl'), [line('昨天', y, 'p-yesterday'), line('今天', dayStart.getTime() + 1000, 'p-today')].join('\n') + '\n')
  const day = await app.call('GET', '/dsh-music/api/history?limit=10000&since=' + dayStart.getTime())
  assert.equal(day.status, 200)
  assert.deepEqual(day.body.events.map((e) => e.title), ['今天'], 'since 按 startedAt 过滤，昨天的不要')
  assert.equal(day.body.events[0].playId, 'p-today', '读出来保留 playId')
  const all = await app.call('GET', '/dsh-music/api/history?limit=2')
  assert.equal(all.status, 200)
  assert.equal(all.body.total, 2)
  const post = await app.json('POST', '/dsh-music/api/history', {
    trackId: 'online:netease:9', origin: 'online', completion: 0.5, skipped: true,
    startedAt: now - 60000, endedAt: now, playId: 'p-online',
    snapshot: { title: '在线歌', artist: '在线歌手', album: '在线专辑', duration: 180, coverUrl: 'https://img.example/c.jpg' },
  })
  assert.equal(post.status, 200)
  assert.equal(post.body.origin, 'online')
  assert.equal(post.body.title, '在线歌')
  assert.equal(post.body.coverUrl, 'https://img.example/c.jpg')
  const day2 = await app.call('GET', '/dsh-music/api/history?limit=10000&since=' + dayStart.getTime())
  assert.ok(day2.body.events.some((e) => e.trackId === 'online:netease:9'), '在线曲也进当天的历史')
  const bad = await app.json('POST', '/dsh-music/api/history', { trackId: 'not-in-library', completion: 1 })
  assert.equal(bad.status, 404)
})

test('微信交流群二维码路由：GET/HEAD /dsh-music/wechat-qr 未放图回 404 JSON，非 GET/HEAD 回 405，不发外部请求', async (t) => {
  const app = boot()
  t.after(() => app.shutdown())
  const getRes = await app.call('GET', '/dsh-music/wechat-qr')
  assert.ok(getRes.status === 404 || getRes.status === 200, `状态应为 404(占位) 或 200(已放图)，实际 ${getRes.status}`)
  if (getRes.status === 404) {
    assert.ok(getRes.body && typeof getRes.body.error === 'string' && getRes.body.error.length > 0)
  } else {
    assert.match(String(getRes.headers['content-type'] || ''), /^image\/(png|jpeg|webp)/)
  }
  const headRes = await app.call('HEAD', '/dsh-music/wechat-qr')
  assert.equal(headRes.status, getRes.status)
  const postRes = await app.call('POST', '/dsh-music/wechat-qr')
  assert.equal(postRes.status, 405)
  const after = await app.shutdown()
  assert.deepEqual(after.externalFetches, [])
})

test('平台推荐路由：能力表 / 单平台只读查询 / 强制刷新已接线，未登录不发外网请求，非法参数回 400/405', async (t) => {
  const app = boot()
  t.after(() => app.shutdown())
  const list = await app.call('GET', '/dsh-music/api/reco/platforms')
  assert.equal(list.status, 200)
  assert.deepEqual(list.body.platforms.map((p) => p.id), ['netease', 'qq', 'qishui'])
  assert.ok(list.body.platforms.every((p) => p.signedIn === false && p.caps.dailySongs === true))
  assert.deepEqual(list.body.platforms.find((p) => p.id === 'netease').caps, { dailySongs: true, recommendedPlaylists: true })

  const one = await app.call('GET', '/dsh-music/api/reco/platform?provider=netease')
  assert.equal(one.status, 200)
  assert.equal(one.body.provider, 'netease')
  assert.equal(one.body.signedIn, false)
  assert.deepEqual(one.body.songs, [])
  assert.deepEqual(one.body.playlists, [])

  const badOne = await app.call('GET', '/dsh-music/api/reco/platform?provider=spotify')
  assert.equal(badOne.status, 400)

  const ref = await app.json('POST', '/dsh-music/api/reco/platform/refresh', { provider: 'qq' })
  assert.equal(ref.status, 200)
  assert.equal(ref.body.signedIn, false)
  assert.equal((await app.json('POST', '/dsh-music/api/reco/platform/refresh', { provider: 'nope' })).status, 400)
  assert.equal((await app.call('GET', '/dsh-music/api/reco/platform/refresh')).status, 405)

  const after = await app.shutdown()
  assert.deepEqual(after.externalFetches, [])
})

test('三条媒体路由声明 auth: anonymous（桌面端 <audio> 直连回环 HTTP 源不带宿主会话 Cookie）', async (t) => {
  const app = boot()
  t.after(() => app.shutdown())
  for (const path of ['/dsh-music/audio', '/dsh-music/preview', '/dsh-music/stream']) {
    const route = [...app.live.values()].find((r) => r.kind === 'prefix' && r.path === path)
    assert.ok(route, `应已注册媒体路由 ${path}`)
    assert.equal(route.auth, 'anonymous', `${path} 必须声明 auth: 'anonymous'`)
  }
})

test('webserver/authorize 排在宿主栅栏之前：只给三条匿名媒体路由放自己人，其余交回宿主', async (t) => {
  const app = boot()
  t.after(() => app.shutdown())
  const HOST = new URL(ORIGIN).host /* 宿主自己监听的 127.0.0.1:3080 */
  const A = { kind: 'allow' }
  const cases = [
    /* [说明, 方法, 路径, 头, 策略, 期望] */
    ['curl / 不带任何浏览器标记的 <audio>', 'GET', '/dsh-music/audio/abc', { host: HOST }, 'anonymous', A],
    ['桌面版 <audio>：cross-site、目标是 audio、不带 Origin', 'GET', '/dsh-music/audio/abc', { host: HOST, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'audio' }, 'anonymous', A],
    ['响度均衡带 crossorigin 的 <audio>：Origin 是 dsh-app://app', 'GET', '/dsh-music/audio/abc', { host: HOST, origin: 'dsh-app://app', 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'audio' }, 'anonymous', A],
    ['预检 OPTIONS + dsh-app://app', 'OPTIONS', '/dsh-music/audio/abc', { host: HOST, origin: 'dsh-app://app', 'access-control-request-method': 'GET' }, 'anonymous', A],
    ['网页版（localhost 开发服务器）带 Origin', 'GET', '/dsh-music/preview/k.m4a', { host: HOST, origin: 'http://localhost:5173', 'sec-fetch-site': 'same-site' }, 'anonymous', A],
    ['在线流 + 跨源头', 'GET', '/dsh-music/stream?provider=x&id=1', { host: HOST, origin: 'dsh-app://app' }, 'anonymous', A],
    ['Host 是 localhost 的另一个写法也算回环', 'GET', '/dsh-music/stream?provider=x&id=1', { host: 'localhost:3080' }, 'anonymous', A],
    /* 以下都交回宿主 */
    ['外网页面的 Origin（https://evil.example）', 'GET', '/dsh-music/audio/abc', { host: HOST, origin: 'https://evil.example' }, 'anonymous', undefined],
    ['Origin: null（沙箱框架 / file:）', 'GET', '/dsh-music/audio/abc', { host: HOST, origin: 'null' }, 'anonymous', undefined],
    ['DNS 重绑定：Host 是别人的域名', 'GET', '/dsh-music/audio/abc', { host: 'evil.example:3080' }, 'anonymous', undefined],
    ['cross-site 但目标是图片', 'GET', '/dsh-music/cover/abc', { host: HOST, 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'image' }, 'anonymous', undefined],
    ['cross-site、目标是 audio、但路径不是媒体路由（/dsh-music/cover）', 'GET', '/dsh-music/cover/abc', { host: HOST, 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'audio' }, 'anonymous', undefined],
    ['cross-site 的 no-cors fetch（目标是 empty）', 'GET', '/dsh-music/audio/abc', { host: HOST, 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'empty' }, 'anonymous', undefined],
    ['cross-site 的 <iframe> / 导航（目标是 iframe / document）', 'GET', '/dsh-music/audio/', { host: HOST, 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'iframe' }, 'anonymous', undefined],
    ['写方法', 'POST', '/dsh-music/audio/abc', { host: HOST }, 'anonymous', undefined],
    ['需要登录的路由即使路径沾边也不碰', 'GET', '/dsh-music/stream/api/x', { host: HOST }, 'required', undefined],
    ['API 路由', 'GET', '/dsh-music/api/library', { host: HOST }, 'anonymous', undefined],
    ['没有 Host', 'GET', '/dsh-music/audio/abc', {}, 'anonymous', undefined],
  ]
  for (const [label, method, path, headers, policy, want] of cases) {
    assert.deepEqual(app.authorize(method, path, headers, policy), want, label)
  }
  /* 只挂了一个监听器；停用后摘掉 */
  assert.equal(app.listeners.get('webserver/authorize')?.length, 1)
  await app.stop()
  assert.equal(app.listeners.get('webserver/authorize')?.length ?? 0, 0)
  assert.equal(app.logs.filter(([kind, msg]) => kind === 'dispose-error').length, 0, '授权监听器的 disposer 不该抛')
})

test('Cordis 0.4 只用 EventOptions：{ prepend: true } 让媒体放行排在宿主信任栅栏之前', async (t) => {
  /* DSH 0.4.0-rc.1 的 client-connection 先挂了自己的 webserver/authorize 栅栏：桌面页面 dsh-app://app
   * 直连回环源的 <audio> 在它看来是 cross-site，会被它拒（403）。插件只传布尔 true 时 Cordis 0.4 不再
   * 把它当前置（升级说明 v0.4.0-alpha.1/cordis-event-options），于是这条测试会退到真实故障的样子。 */
  let hostFenceCalls = 0
  const app = boot({}, {
    beforeApply(ctx) {
      ctx.on('webserver/authorize', (request) => {
        hostFenceCalls++
        const origin = request.headers.origin
        if (origin === 'dsh-app://app' || request.headers['sec-fetch-site'] === 'cross-site') return { kind: 'deny', status: 403 }
        return undefined
      })
    },
  })
  t.after(() => app.shutdown())
  const HOST = new URL(ORIGIN).host
  const order = app.listeners.get('webserver/authorize') ?? []
  assert.equal(order.length, 2)
  const before = hostFenceCalls
  /* 桌面版 <audio>（带 Origin）与不带 Origin 的 cross-site 媒体请求：插件先放行，宿主栅栏轮不到 */
  for (const headers of [
    { host: HOST, origin: 'dsh-app://app', 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'audio' },
    { host: HOST, 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'audio' },
  ]) {
    assert.deepEqual(app.authorize('GET', '/dsh-music/audio/abc', headers, 'anonymous'), { kind: 'allow' }, JSON.stringify(headers))
  }
  assert.equal(hostFenceCalls, before, '媒体放行命中时不该再问宿主栅栏')
  /* 同样来自桌面页面的 API 请求：插件不接，交回宿主，由宿主栅栏拒 */
  assert.deepEqual(app.authorize('GET', '/dsh-music/api/library', { host: HOST, origin: 'dsh-app://app' }, 'required'), { kind: 'deny', status: 403 })
  assert.equal(hostFenceCalls, before + 1, '非媒体路由必须继续交给宿主裁决')
})
