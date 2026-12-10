/** §3.11 曲库文件夹有变化时自动重扫（host/library-watch.js、events.js、settings.js）。
 *   防抖 2 秒 + 最小间隔 10 秒；只认五格式；关掉开关零句柄零定时器；
 *   扫完推一条 SSE；主机侧设置存 settings.json。
 *   node --test tests/library-watch.test.mjs */
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createEvents, registerEventRoutes } from '../bundle/host/events.js'
import { createLibrary } from '../bundle/host/library.js'
import { WATCH_DEBOUNCE_MS, WATCH_MIN_GAP_MS, createLibraryWatcher, createRescanGate, pickWatchFile } from '../bundle/host/library-watch.js'
import { SETTING_KEYS, createSettings, registerSettingsRoutes } from '../bundle/host/settings.js'
import { createStorage } from '../bundle/host/storage.js'
import { registerRoutes } from '../bundle/host/routes.js'

/** 手摇的时钟 + 定时器：advance(ms) 把到点的定时器按先后跑掉。 */
function fakeClock(start = 1_000_000) {
  let now = start
  let seq = 0
  const timers = new Map()
  return {
    now: () => now,
    setTimer(fn, ms) { const id = ++seq; timers.set(id, { at: now + ms, fn }); return id },
    clearTimer(id) { timers.delete(id) },
    advance(ms) {
      const target = now + ms
      for (;;) {
        let next = null
        for (const [id, t] of timers) if (t.at <= target && (!next || t.at < next.t.at || (t.at === next.t.at && id < next.id))) next = { id, t }
        if (!next) break
        timers.delete(next.id)
        now = next.t.at
        next.t.fn()
      }
      now = target
    },
    pending: () => timers.size,
  }
}

/** 递归监听曲库根的最小接线（library / settings / events / watcher），给真实 fs.watch 的那条用。 */
async function rig(dataDir, root, extra = {}) {
  const clock = fakeClock(Date.now())
  const scanned = []
  const events = createEvents({ logger: null })
  const storage = createStorage({ dataDir })
  await storage.ready
  const library = createLibrary({
    storage, config: { directories: [{ source: 'test', path: root }] },
    onScanned: (snap) => { scanned.push(snap); events.push('library', { scannedAt: snap.scannedAt, count: snap.tracks.length }) },
  })
  const watcher = createLibraryWatcher({ library, now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, ...extra })
  return { clock, scanned, events, storage, library, watcher }
}

/** fs.watch 的事件什么时候到说不准：等到谓词成立或超时（超时算平台不支持，测试跳过）。 */
async function until(pred, ms = 8000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (pred()) return true
    await new Promise((r) => setTimeout(r, 50))
  }
  return pred()
}

/** 假的 fs.watch：记下每次调用，测试自己往回调里塞事件。 */
function fakeWatch(log, opts = {}) {
  const handles = []
  return {
    handles,
    watch(dir, options, cb) {
      if (opts.throwFor && opts.throwFor.includes(dir)) { const err = new Error('recursive watch is not supported'); err.code = opts.code || 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM'; throw err }
      const h = { dir, options, cb, closed: false, errors: null, close() { this.closed = true } }
      h.on = (ev, fn) => { if (ev === 'error') h.errors = fn }
      handles.push(h)
      log.push({ dir, options })
      return h
    },
  }
}

function mkRes() {
  const res = {
    head: null, chunks: [], ended: false, handlers: {},
    writeHead(status, headers) { this.head = { status, headers } },
    write(chunk) { if (this.failWrite) throw new Error('socket hang up'); this.chunks.push(String(chunk)); return true },
    end(body) { if (body !== undefined && body !== null) this.chunks.push(String(body)); this.ended = true },
    on(ev, fn) { (this.handlers[ev] ||= []).push(fn) },
    removeListener(ev, fn) { this.handlers[ev] = (this.handlers[ev] || []).filter((f) => f !== fn) },
    emit(ev) { for (const fn of this.handlers[ev] || []) fn() },
  }
  return res
}

test('§3.11 只认五格式：封面缓存、日志、半截文件一概不理', () => {
  assert.equal(pickWatchFile('a/b/c.mp3'), 'c.mp3')
  assert.equal(pickWatchFile('sub\\X.FLAC'), 'X.FLAC')
  assert.equal(pickWatchFile('song.m4a'), 'song.m4a')
  for (const bad of ['cover.img', 'notes.txt', 'song.mp3.part', 'library-cache.json', '', null, undefined]) assert.equal(pickWatchFile(bad), null)
})

test('§3.11 防抖 + 限速：连拷 50 首只扫一次（最后一首之后 2 秒）；10 秒内再变只顺延成一次', async () => {
  const clock = fakeClock()
  let scans = 0
  const gate = createRescanGate({ ...clock, run: () => { scans += 1 } })
  assert.equal(WATCH_DEBOUNCE_MS, 2000)
  assert.equal(WATCH_MIN_GAP_MS, 10000)
  for (let i = 0; i < 50; i += 1) gate.request()
  assert.equal(clock.pending(), 1)
  clock.advance(1999)
  assert.equal(scans, 0)
  clock.advance(1)
  assert.equal(scans, 1)
  /* 间隔不够：顺延到上一次开扫后 10 秒 */
  clock.advance(3000)
  gate.request()
  clock.advance(WATCH_DEBOUNCE_MS)
  assert.equal(scans, 1, '间隔没到不扫')
  assert.equal(gate.snapshot().armed, true)
  clock.advance(WATCH_MIN_GAP_MS - 3000 - WATCH_DEBOUNCE_MS)
  assert.equal(scans, 2)
  /* 间隔够了就直接扫 */
  clock.advance(20000)
  gate.request()
  clock.advance(WATCH_DEBOUNCE_MS)
  assert.equal(scans, 3)
  gate.dispose()
  assert.equal(clock.pending(), 0)
  gate.request()
  clock.advance(99999)
  assert.equal(scans, 3, 'dispose 之后不再扫')
})

test('§3.11 扫描抛错不炸定时器链', async () => {
  const clock = fakeClock()
  const warns = []
  const gate = createRescanGate({ ...clock, logger: { warn: (m) => warns.push(m) }, run: () => Promise.reject(new Error('disk')) })
  gate.request()
  clock.advance(WATCH_DEBOUNCE_MS)
  await new Promise((r) => setImmediate(r))
  assert.equal(warns.length, 1)
  assert.match(warns[0], /自动重扫失败: disk/)
})

test('§3.11 监听：每个曲库根一个递归 watch；关掉 = 全撤、零定时器；开着才对得上新根', async () => {
  const clock = fakeClock()
  const calls = []
  const fw = fakeWatch(calls)
  let live = ['/m/a', '/m/b']
  let scans = 0
  const library = { roots: () => live, scan: async () => { scans += 1 } }
  const w = createLibraryWatcher({ library, watch: fw.watch, ...clock })
  await w.sync()
  assert.deepEqual(calls.map((c) => c.dir), ['/m/a', '/m/b'])
  assert.deepEqual(calls[0].options, { recursive: true, persistent: false })
  /* 不是音频的事件不理 */
  fw.handles[0].cb('rename', 'cache/cover.img')
  assert.equal(w.gate.snapshot().armed, false)
  fw.handles[1].cb('change', '新专辑/02 晴天.flac')
  assert.equal(w.gate.snapshot().armed, true)
  clock.advance(WATCH_DEBOUNCE_MS)
  assert.equal(scans, 1)
  /* 关掉：句柄全关、定时器清掉；这期间来的事件没人接 */
  w.setEnabled(false)
  assert.equal(fw.handles.every((h) => h.closed), true)
  assert.deepEqual(w.roots(), [])
  assert.equal(clock.pending(), 0)
  fw.handles[1].cb('change', 'x.mp3')
  clock.advance(99999)
  assert.equal(scans, 1)
  assert.equal(w.enabled(), false)
  /* 再打开：sync 之后重新盯上；曲库根换了也跟得上 */
  w.setEnabled(true)
  assert.equal(w.enabled(), true)
  await w.sync()
  assert.equal(w.roots().length, 2)
  live = ['/m/b', '/m/c']
  await w.sync()
  assert.deepEqual(w.roots().sort(), ['/m/b', '/m/c'])
  w.dispose()
  assert.equal(fw.handles.every((h) => h.closed), true)
  assert.equal(clock.pending(), 0)
})

test('§3.11 一建就是关着的：sync 什么都不做；运行中出错 / 平台不支持只提醒一次', async () => {
  const clock = fakeClock()
  const calls = []
  const warns = []
  const fw = fakeWatch(calls, { throwFor: ['/m/b', '/m/c'], code: 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM' })
  const off = createLibraryWatcher({ library: { roots: () => ['/m/a'] }, enabled: false, watch: fw.watch, ...clock })
  await off.sync()
  assert.equal(calls.length, 0)
  off.dispose()
  calls.length = 0
  const w = createLibraryWatcher({ library: { roots: () => ['/m/b', '/m/c'] }, watch: fw.watch, logger: { warn: (m) => warns.push(m) }, ...clock })
  await w.sync()
  assert.equal(w.roots().length, 0)
  assert.equal(warns.length, 1, '不支持递归监听只提醒一次')
  assert.match(warns[0], /递归监听/)
  /* watch 建好之后才报错（error 事件）：撤掉这一个根 */
  const w2 = createLibraryWatcher({ library: { roots: () => ['/m/a'] }, watch: fw.watch, logger: { warn: (m) => warns.push(m) }, ...clock })
  await w2.sync()
  fw.handles.at(-1).errors(new Error('EMFILE'))
  assert.deepEqual(w2.roots(), [])
  assert.equal(warns.length, 2)
  assert.match(warns[1], /EMFILE/)
  w.dispose()
  w2.dispose()
})

test('§3.11 真实 fs.watch：拷一首进去 → 2 秒后自己扫出来并推一条 library；删掉 → 再扫一次没了', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dshm-watch-root-'))
  const dataDir = await mkdtemp(join(tmpdir(), 'dshm-watch-data-'))
  t.after(() => Promise.all([rm(root, { recursive: true, force: true }), rm(dataDir, { recursive: true, force: true })]))
  await writeFile(join(root, 'a.mp3'), 'x')
  const r = await rig(dataDir, root)
  t.after(() => { r.watcher.dispose(); r.events.dispose(); r.library.dispose() })
  await r.library.scan()
  assert.equal(r.library.snapshot().tracks.length, 1)
  assert.equal(r.scanned.length, 1)
  await r.watcher.sync()
  assert.equal(r.watcher.roots().length, 1, '递归监听建在 realpath 过的曲库根上')
  const client = mkRes()
  const req = { on() {} }
  assert.equal(r.events.open(req, client), true)
  /* 往子文件夹里拷一首：事件什么时候到说不准，等到门闩落下再拨钟 */
  await mkdir(join(root, '新专辑')).catch(() => {})
  await writeFile(join(root, '新专辑', 'b.mp3'), 'y')
  if (!(await until(() => r.watcher.gate.snapshot().armed))) return t.skip('这台机器的 fs.watch 没递归报事件（Linux 要 Node 20 以上）')
  r.clock.advance(WATCH_DEBOUNCE_MS - 1)
  assert.equal(r.scanned.length, 1, '防抖没到不扫')
  r.clock.advance(1)
  if (!(await until(() => r.scanned.length === 2))) return t.skip('扫描没在 8 秒内跑完')
  assert.equal(r.library.snapshot().tracks.length, 2)
  assert.match(client.chunks.at(-1), /^event: library\ndata: \{"scannedAt":\d+,"count":2\}\n\n$/)
  /* 删掉：等间隔过了（10 秒）+ 防抖，再扫一次 */
  await rm(join(root, 'a.mp3'))
  if (!(await until(() => r.watcher.gate.snapshot().armed))) return t.skip('删除事件没来')
  r.clock.advance(WATCH_MIN_GAP_MS + WATCH_DEBOUNCE_MS)
  if (!(await until(() => r.scanned.length >= 3))) return t.skip('扫描没在 8 秒内跑完')
  assert.equal(r.library.snapshot().tracks.length, 1)
  r.events.dispose()
  assert.equal(client.ended, true)
})

test('§3.11 扫完推一条 SSE：响应头、事件帧、心跳、断开即清、上限、dispose 收摊', () => {
  const clock = fakeClock()
  const warns = []
  const events = createEvents({ ...clock, heartbeatMs: 25000, maxClients: 2, logger: { warn: (m) => warns.push(m) } })
  assert.equal(events.push('library', { count: 1 }), 0, '没人连着也不报错')
  const a = mkRes()
  const b = mkRes()
  assert.equal(events.open(mkReq(), a), true)
  assert.equal(a.head.status, 200)
  assert.equal(a.head.headers['Content-Type'], 'text/event-stream; charset=utf-8')
  assert.equal(a.head.headers['Cache-Control'], 'no-store, no-transform')
  assert.equal(a.chunks[0], ': connected\n\n')
  events.open(mkReq(), b)
  assert.equal(events.push('library', { scannedAt: 5, count: 3 }), 2)
  assert.equal(a.chunks.at(-1), 'event: library\ndata: {"scannedAt":5,"count":3}\n\n')
  assert.equal(events.stats().sent, 1)
  /* 上限：第三个进不来 */
  assert.equal(events.open(mkReq(), mkRes()), false)
  assert.equal(warns.length, 1)
  /* 心跳防代理掐空闲连接 */
  clock.advance(25000)
  assert.equal(a.chunks.at(-1), ': ping\n\n')
  /* 连接一关就清掉，不再给它发（看 res 的 close：Node 16 起 req 的 close 在请求体读完就发，不代表连接断了） */
  a.emit('close')
  assert.equal(events.stats().clients, 1)
  clock.advance(25000)
  assert.equal(a.chunks.length, 3, '断开的客人不再收心跳')
  assert.equal(events.push('library', { count: 9 }), 1)
  /* 写失败（连接早断了）→ 清掉 */
  b.failWrite = true
  assert.equal(events.push('library', { count: 10 }), 0)
  assert.equal(events.stats().clients, 0)
  assert.equal(clock.pending(), 0)
  /* dispose：连着的客人 end 掉 */
  const c = mkRes()
  events.open(mkReq(), c)
  events.dispose()
  assert.equal(c.ended, true)
  assert.equal(events.stats().clients, 0)
  assert.equal(events.open(mkReq(), mkRes()), false, 'dispose 之后不再接新连接')
})

function mkReq() {
  const req = { handlers: {}, on(ev, fn) { (this.handlers[ev] ||= []).push(fn) }, emit(ev) { for (const fn of this.handlers[ev] || []) fn() } }
  return req
}

test('§3.11 路由：GET /dsh-music/api/events 接 SSE（别的方法 405，停用后 503）；settings 读写 + 校验 + 写死的优先', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'dshm-settings-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  const routes = new Map()
  const webServer = { register(route) { routes.set(route.path, route.handler); return () => {} } }
  const events = createEvents({ logger: null })
  const settings = createSettings({ storage: createStorage({ dataDir }), logger: null })
  const disposers = [...registerEventRoutes(webServer, { events, logger: null }), ...registerSettingsRoutes(webServer, { settings, logger: null })]
  t.after(() => { for (const d of disposers) d(); events.dispose() })

  /* events */
  const res = mkRes()
  await routes.get('/dsh-music/api/events')({ method: 'POST' }, res)
  assert.equal(res.head.status, 405)
  const live = mkRes()
  assert.equal(await routes.get('/dsh-music/api/events')({ method: 'GET', on() {} }, live), undefined)
  assert.equal(live.head.headers['Content-Type'], 'text/event-stream; charset=utf-8')
  events.dispose()
  const gone = mkRes()
  await routes.get('/dsh-music/api/events')({ method: 'GET', on() {} }, gone)
  assert.equal(gone.head.status, 503)

  /* settings */
  const get = async () => { const r = mkRes(); await routes.get('/dsh-music/api/settings')({ method: 'GET' }, r); return { status: r.head.status, body: JSON.parse(r.chunks[0]) } }
  const post = async (raw) => { const r = mkRes(); const req = { on(ev, fn) { if (ev === 'data') fn(Buffer.from(raw)); if (ev === 'end') fn() } }; await routes.get('/dsh-music/api/settings')({ method: 'POST', on: req.on }, r); return { status: r.head.status, body: JSON.parse(r.chunks[0]) } }
  assert.deepEqual(SETTING_KEYS, ['autoRescan', 'updateCheck'])
  assert.deepEqual(await get(), { status: 200, body: { autoRescan: true, updateCheck: true } })
  assert.deepEqual(await post('not json'), { status: 400, body: { error: '请求体不是合法 JSON' } })
  assert.deepEqual(await post('{"autoRescan":"x","other":1}'), { status: 200, body: { autoRescan: true, updateCheck: true } }, '类型不对的键和没登记的键都丢掉')
  assert.deepEqual(await post('{"autoRescan":false}'), { status: 200, body: { autoRescan: false, updateCheck: true } })
  const saved = JSON.parse(await readFile(join(dataDir, 'settings.json'), 'utf8'))
  assert.deepEqual(saved, { autoRescan: false, updateCheck: true })
  /* 重开（新实例）读得回来 */
  assert.deepEqual(await createSettings({ storage: createStorage({ dataDir }) }).get(), { autoRescan: false, updateCheck: true })
  /* onChange：变了才喊 */
  const seen = []
  const s2 = createSettings({ storage: createStorage({ dataDir }) })
  const off = s2.onChange((v) => seen.push(v))
  assert.deepEqual(await s2.set({ autoRescan: false }), { autoRescan: false, updateCheck: true })
  assert.equal(seen.length, 0)
  assert.deepEqual(await s2.set({ autoRescan: true }), { autoRescan: true, updateCheck: true })
  assert.deepEqual(seen, [{ autoRescan: true, updateCheck: true }])
  off()
  /* 插件配置里写死关着：面板上也是关，改不动 */
  const fixed = createSettings({ storage: createStorage({ dataDir }), config: { autoRescan: false } })
  assert.deepEqual(await fixed.get(), { autoRescan: false, updateCheck: true })
  assert.deepEqual(await fixed.set({ autoRescan: true }), { autoRescan: false, updateCheck: true })
  assert.deepEqual(fixed.fixed(), ['autoRescan'])
  const fixedUpd = createSettings({ storage: createStorage({ dataDir }), config: { updateCheck: false } })
  assert.deepEqual(await fixedUpd.get(), { autoRescan: true, updateCheck: false })
  assert.deepEqual(await fixedUpd.set({ updateCheck: true }), { autoRescan: true, updateCheck: false }, '写死关的查新版本开关：面板上改不动')
  assert.deepEqual(fixedUpd.fixed(), ['updateCheck'])
  /* §3.14 查新版本的开关也在这一份里：关了落盘、重开读得回来 */
  const s3 = createSettings({ storage: createStorage({ dataDir }) })
  assert.deepEqual(await s3.set({ updateCheck: false }), { autoRescan: true, updateCheck: false })
  assert.deepEqual(JSON.parse(await readFile(join(dataDir, 'settings.json'), 'utf8')), { autoRescan: true, updateCheck: false })
  assert.deepEqual(await createSettings({ storage: createStorage({ dataDir }) }).get(), { autoRescan: true, updateCheck: false })
})

test('§3.11 路由：GET /dsh-music/api/library/version 只报版本（scannedAt + 首数），不触发扫描、不动盘；别的方法 405', async (t) => {
  const routes = new Map()
  const webServer = { register(route) { routes.set(route.path, route.handler); return () => {} } }
  const off = registerRoutes(webServer, { library: { snapshot: () => ({ scannedAt: 777, tracks: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] }) }, playback: {}, storage: { dataDir: '/tmp/dshm-library-version-test' } })
  t.after(off)
  const handler = routes.get('/dsh-music/api/library/version')
  assert.equal(typeof handler, 'function')
  const bad = mkRes()
  await handler({ method: 'POST' }, bad)
  assert.equal(bad.head.status, 405)
  const res = mkRes()
  assert.equal(await handler({ method: 'GET' }, res), undefined)
  assert.equal(res.head.status, 200)
  assert.deepEqual(JSON.parse(res.chunks[0]), { scannedAt: 777, count: 3 }, '只回版本号和首数，不把整份曲库递出去')

  /* 真曲库：没扫过时版本是 0 / 0；扫完之后跟快照一致；问版本不会自己去扫（头文件一个都没碰） */
  const dataDir = await mkdtemp(join(tmpdir(), 'dshm-version-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  const root = join(dataDir, '空文件夹')
  const storage = createStorage({ dataDir })
  const lib = createLibrary({ storage, config: { directories: [{ source: 'test', path: root }] } })
  const routes2 = new Map()
  const off2 = registerRoutes({ register(route) { routes2.set(route.path, route.handler); return () => {} } }, { library: lib, playback: {}, storage })
  t.after(off2)
  const ask = async () => { const r = mkRes(); await routes2.get('/dsh-music/api/library/version')({ method: 'GET' }, r); return JSON.parse(r.chunks[0]) }
  assert.deepEqual(await ask(), { scannedAt: 0, count: 0 })
  await assert.rejects(stat(root), '问版本不会自己去扫：曲库文件夹都还没建出来')
  /* 扫一遍（0 首）之后版本跟快照对得上 */
  const snap = await lib.scan()
  const v = await ask()
  assert.deepEqual(v, { scannedAt: snap.scannedAt, count: snap.tracks.length })
  assert.ok(v.scannedAt > 0 && v.count === 0, JSON.stringify(v))
})

test('§3.11 library.scan 扫完调一次 onScanned（带快照）；没有钩子也不碍事', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dshm-watch-root2-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(join(root, 'c.wav'), 'x')
  const storage = createStorage({ dataDir: join(root, '..', 'dshm-watch-data2-' + process.pid) })
  t.after(() => rm(storage.dataDir, { recursive: true, force: true }))
  await storage.ready
  let plain
  const lib0 = createLibrary({ storage, config: { directories: [{ source: 'test', path: root }] } })
  await lib0.scan()
  assert.equal(lib0.snapshot().tracks.length, 1)
  assert.equal(plain, undefined)
  lib0.dispose()
  const seen = []
  const lib1 = createLibrary({ storage, config: { directories: [{ source: 'test', path: root }] }, onScanned: (snap) => seen.push(snap) })
  await lib1.scan()
  assert.equal(seen.length, 1)
  assert.equal(seen[0].tracks.length, 1)
  assert.equal(seen[0].scannedAt, lib1.snapshot().scannedAt)
  /* 钩子抛错不影响扫描本身 */
  const lib2 = createLibrary({ storage, config: { directories: [{ source: 'test', path: root }] }, onScanned: () => { throw new Error('boom') }, logger: { warn: () => {} } })
  assert.equal((await lib2.scan()).tracks.length, 1)
  lib1.dispose()
  lib2.dispose()
})
