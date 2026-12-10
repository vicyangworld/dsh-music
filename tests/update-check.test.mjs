/** 清单 §3.14 有新版本了：主机隔一阵查一次 npm 上的最新版本，结果落盘、重启先给上次结果；关着 = 一个请求都不发。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  UPDATE_SOURCES, UPDATE_INTERVAL_MS, UPDATE_RETRY_MS, UPDATE_RETRY_MAX_MS, UPDATE_START_DELAY_MS, UPDATE_TIMEOUT_MS,
  parseVersion, compareVersions, isNewer, pickLatest, nextDelayMs, readUpdateCheck,
  createUpdateCheck, registerUpdateCheckRoutes,
} from '../bundle/host/update-check.js'
import { createStorage } from '../bundle/host/storage.js'

/* ── 假时钟：定时器排进表里，advance() 按到期先后跑 ── */
function clock(start = 1_700_000_000_000) {
  let t = start
  let seq = 0
  const timers = new Map()
  return {
    setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { at: t + ms, fn }); return id },
    clearTimeout: (id) => { timers.delete(id) },
    now: () => t,
    pending: () => timers.size,
    async advance(ms) {
      const end = t + ms
      for (;;) {
        const due = [...timers].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0]
        if (!due) break
        timers.delete(due[0])
        t = due[1].at
        due[1].fn()
        await flush()
      }
      t = end
    },
  }
}
const flush = () => new Promise((r) => setImmediate(r))
/* 定时器触发的那次检查里有真实落盘 I/O：等它彻底收摊（busy 落下之后再放一轮微任务） */
const idle = async (svc) => {
  for (let i = 0; i < 200 && svc.busy; i++) await new Promise((r) => setTimeout(r, 5))
  await flush()
  await flush()
}

/* ── 假 registry：按地址配回包，记下每次请求 ── */
function registry() {
  const calls = []
  const plan = new Map(UPDATE_SOURCES.map((s) => [s.url, { version: '9.9.9' }]))
  const pending = []
  const state = { aborted: 0 }
  const fetch = async (url, opts = {}) => {
    calls.push({ url, opts })
    const hit = plan.get(url)
    if (!hit) throw new Error('没有这个源: ' + url)
    if (hit.hang) {
      return new Promise((resolve, reject) => {
        const bail = () => { state.aborted += 1; const err = new Error('aborted'); err.name = 'AbortError'; reject(err) }
        if (opts.signal?.aborted) bail()
        else { pending.push({ resolve, reject }); opts.signal?.addEventListener('abort', bail) }
      })
    }
    if (hit.status) { const err = new Error('HTTP ' + hit.status); throw err }
    return { ok: true, status: 200, json: async () => hit.body || { version: hit.version } }
  }
  return { fetch, calls, plan, pending, state }
}

function harness(t, { version = '1.2.3', settings = null, config = {}, withFetch = registry(), diagnostics = null, start, storage: ownStorage } = {}) {
  const dataDir = withFetch.dataDir || null
  const ck = clock(start)
  const warns = []
  const infos = []
  const storage = ownStorage || createStorage({ dataDir })
  const svc = createUpdateCheck({
    storage, config, settings, version,
    logger: { warn: (m) => warns.push(m) },
    diagnostics: diagnostics === null ? { info: (topic, data) => infos.push({ topic, data }) } : diagnostics,
    fetch: withFetch.fetch, setTimeout: ck.setTimeout, clearTimeout: ck.clearTimeout, now: ck.now,
  })
  return { svc, ck, warns, infos, storage, reg: withFetch, dataDir }
}

async function tmp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dshm-update-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 30 }))
  return dir
}

test('§3.14 版本号先后按语义化版本算：预发布版比正式版小、位数多不一定大、不合法的不参与比较', () => {
  assert.deepEqual(parseVersion('1.2.3'), { major: 1, minor: 2, patch: 3, pre: [] })
  assert.deepEqual(parseVersion(' 0.8.30-beta.1+build.5 '), { major: 0, minor: 8, patch: 30, pre: ['beta', '1'] })
  for (const bad of ['', '1', '1.2', 'v1.2.3', '01.2.3', '1.2.3-', 'x.y.z', null, 3, {}]) assert.equal(parseVersion(bad), null, String(bad))
  assert.equal(compareVersions('1.2.3', '1.2.3'), 0)
  assert.equal(compareVersions('1.2.3', '1.2.4'), -1)
  assert.equal(compareVersions('1.10.0', '1.9.9'), 1)
  assert.equal(compareVersions('0.8.30', '0.8.28'), 1)
  assert.equal(compareVersions('1.2.3-beta.1', '1.2.3'), -1)
  assert.equal(compareVersions('1.2.3-beta.1', '1.2.3-beta.2'), -1)
  assert.equal(compareVersions('1.2.3-beta.11', '1.2.3-beta.2'), 1)
  assert.equal(compareVersions('1.2.3-beta', '1.2.3-1'), 1, '数字段比字母段小')
  assert.equal(compareVersions('1.2.3+build.1', '1.2.3+build.2'), 0, '构建信息不参与先后')
  assert.equal(compareVersions('1.2.3', 'x'), null)
  assert.equal(isNewer('0.8.28', '0.8.29'), true)
  assert.equal(isNewer('0.8.28', '0.8.28'), false, '同一个版本号不算有更新')
  assert.equal(isNewer('0.8.28', '0.8.28-beta.1'), false, '装着正式版，latest 是预发布版：不算')
  assert.equal(isNewer('0.8.28-beta.1', '0.8.28'), true)
  assert.equal(isNewer('0.8.28', 'nope'), false)
})

test('§3.14 registry 回包两种形状都认：/latest 的 { version }、包首页的 dist-tags.latest；没有版本号回 null', () => {
  assert.equal(pickLatest({ version: '0.8.30' }), '0.8.30')
  assert.equal(pickLatest({ 'dist-tags': { latest: '0.8.31', beta: '0.9.0-beta.1' }, versions: {} }), '0.8.31')
  assert.equal(pickLatest({ version: 'not-a-version' }), null)
  assert.equal(pickLatest({}), null)
  assert.equal(pickLatest(null), null)
  assert.equal(pickLatest('0.8.30'), null)
})

test('§3.14 查成了 24 小时后再查；败了 2 小时起翻倍、封顶 8 小时', () => {
  assert.equal(nextDelayMs({ ok: true, streak: 0 }), UPDATE_INTERVAL_MS)
  assert.equal(nextDelayMs({ ok: false, streak: 1 }), UPDATE_RETRY_MS)
  assert.equal(nextDelayMs({ ok: false, streak: 2 }), UPDATE_RETRY_MS * 2)
  assert.equal(nextDelayMs({ ok: false, streak: 3 }), UPDATE_RETRY_MS * 4)
  assert.equal(nextDelayMs({ ok: false, streak: 9 }), UPDATE_RETRY_MAX_MS)
  assert.equal(nextDelayMs({ ok: false }), UPDATE_RETRY_MS, '没给连败次数当 1')
  assert.equal(nextDelayMs({}), UPDATE_RETRY_MS)
})

test('§3.14 磁盘上那份结果读回来：坏文件、旧格式、字段类型不对都退回「还没查过」或安全值', () => {
  assert.deepEqual(readUpdateCheck(null), { at: 0, latest: null, ok: false, source: null, error: null, streak: 0 })
  assert.deepEqual(readUpdateCheck({ version: 'x' }), { at: 0, latest: null, ok: false, source: null, error: null, streak: 0 }, '没有 v: 1 的旧格式')
  assert.deepEqual(readUpdateCheck({ v: 1 }), { at: 0, latest: null, ok: false, source: null, error: null, streak: 0 })
  assert.deepEqual(
    readUpdateCheck({ v: 1, at: '5', latest: 'bad', ok: 'yes', source: 7, error: 'x'.repeat(500), streak: -2 }),
    { at: 0, latest: null, ok: false, source: null, error: 'x'.repeat(200), streak: 0 },
  )
  assert.deepEqual(
    readUpdateCheck({ v: 1, at: 1700, latest: '0.8.30', ok: true, source: 'npm', error: null, streak: 0 }),
    { at: 1700, latest: '0.8.30', ok: true, source: 'npm', error: null, streak: 0 },
  )
})

test('§3.14 第一次查：先问 npm，成了落盘、记一条诊断 info；hasUpdate 要 latest 比当前新才算', async (t) => {
  const dir = await tmp(t)
  const { svc, ck, warns, infos, reg } = harness(t, { version: '0.8.28', withFetch: Object.assign(registry(), { dataDir: dir }) })
  t.after(() => svc.dispose())
  const before = svc.status()
  assert.equal(before.loaded, false)
  assert.equal(before.due, true)
  assert.equal(before.hasUpdate, false)
  assert.equal(before.current, '0.8.28')
  assert.equal(before.enabled, true)
  reg.plan.get(UPDATE_SOURCES[0].url).version = '0.8.30'

  const out = await svc.check()
  assert.deepEqual(reg.calls.map((c) => c.url), [UPDATE_SOURCES[0].url], '第一个源成了就不再问第二个')
  assert.match(reg.calls[0].opts.headers.Accept, /application\/json/)
  assert.equal(out.loaded, true)
  assert.equal(out.ok, true)
  assert.equal(out.latest, '0.8.30')
  assert.equal(out.source, 'npm')
  assert.equal(out.hasUpdate, true)
  assert.equal(out.at, ck.now())
  assert.equal(out.nextAt, out.at + UPDATE_INTERVAL_MS)
  assert.equal(out.due, false)
  assert.equal(svc.busy, false)
  assert.deepEqual(infos, [{ topic: '新版本检查', data: { current: '0.8.28', latest: '0.8.30', source: 'npm', hasUpdate: true } }])
  assert.equal(warns.length, 0)
  const saved = JSON.parse(await readFile(join(dir, 'update-check.json'), 'utf8'))
  assert.deepEqual(saved, { v: 1, at: ck.now(), latest: '0.8.30', ok: true, source: 'npm', error: null, streak: 0 })

  /* 成了之后 24 小时内不再查（不强制）；强制才查 */
  const out2 = await svc.check()
  assert.equal(reg.calls.length, 1)
  assert.equal(out2.latest, '0.8.30')
  await svc.check({ force: true })
  assert.equal(reg.calls.length, 2)

  /* latest 不比当前新：不算有更新 */
  reg.plan.get(UPDATE_SOURCES[0].url).version = '0.8.28'
  const out3 = await svc.check({ force: true })
  assert.equal(out3.hasUpdate, false)
  assert.equal(out3.ok, true)
  assert.equal(reg.calls.length, 3)
})

test('§3.14 重启先给上次的结果：新实例 load() 读得回来，没到期就不查；到期了才再查', async (t) => {
  const dir = await tmp(t)
  const first = harness(t, { version: '0.8.28', withFetch: Object.assign(registry(), { dataDir: dir }) })
  t.after(() => first.svc.dispose())
  first.reg.plan.get(UPDATE_SOURCES[0].url).version = '0.8.30'
  await first.svc.check()

  /* 一小时后重开：结果还在、没到期、不发请求 */
  const second = harness(t, { version: '0.8.28', withFetch: Object.assign(registry(), { dataDir: dir }) })
  t.after(() => second.svc.dispose())
  await second.svc.start()
  assert.equal(second.reg.calls.length, 0, '启动先给上次的结果，不发请求')
  const st = second.svc.status()
  assert.equal(st.loaded, true)
  assert.equal(st.latest, '0.8.30')
  assert.equal(st.hasUpdate, true)
  assert.equal(st.at, first.ck.now(), 'at 还是上次查的时间')
  assert.equal(second.ck.pending(), 1, '排了下一次检查')
  await second.svc.check()
  assert.equal(second.reg.calls.length, 0, '没到期：check() 也不查')
  /* 排在 nextAt 上：差 1 毫秒不查，到点就查 */
  const left = second.svc.status().nextAt - second.ck.now()
  assert.equal(left, UPDATE_INTERVAL_MS, '重启之后还是排到 24 小时到期的那一刻')
  await second.ck.advance(left - 1)
  assert.equal(second.reg.calls.length, 0)
  await second.ck.advance(2000)
  await idle(second.svc)
  assert.equal(second.reg.calls.length, 1)
  assert.equal(second.svc.status().at, first.ck.now() + UPDATE_INTERVAL_MS, '到点那一刻查的')

  /* 存的结果已经过了 24 小时：启动后一小会儿就查 */
  const third = harness(t, { version: '0.8.28', withFetch: Object.assign(registry(), { dataDir: dir }), start: 1_700_000_000_000 + 54 * 3600 * 1000 })
  t.after(() => third.svc.dispose())
  await third.svc.start()
  assert.equal(third.svc.status().due, true, '存的结果已经过了 24 小时')
  await third.ck.advance(UPDATE_START_DELAY_MS + 1)
  await idle(third.svc)
  assert.equal(third.reg.calls.length, 1, '过期了：启动后 30 秒就查')
})

test('§3.14 从没查过：启动后 30 秒查第一次，成了排到 24 小时后；进行中的检查合并成一个', async (t) => {
  const dir = await tmp(t)
  const { svc, ck, reg } = harness(t, { withFetch: Object.assign(registry(), { dataDir: dir }) })
  t.after(() => svc.dispose())
  await svc.start()
  assert.equal(reg.calls.length, 0)
  assert.equal(ck.pending(), 1)
  await ck.advance(UPDATE_START_DELAY_MS - 1)
  assert.equal(reg.calls.length, 0)
  await ck.advance(2)
  await idle(svc)
  assert.equal(reg.calls.length, 1)
  assert.equal(svc.status().ok, true)
  assert.equal(ck.pending(), 1, '排了下一次')
  await ck.advance(svc.status().nextAt - ck.now() - 1)
  assert.equal(reg.calls.length, 1)
  await ck.advance(2000)
  await idle(svc)
  assert.equal(reg.calls.length, 2, '24 小时后再查一次')

  /* 两个 check() 同时发：只打一次 */
  const slow = harness(t, { withFetch: Object.assign(registry(), { dataDir: dir }) })
  t.after(() => slow.svc.dispose())
  for (const s of UPDATE_SOURCES) slow.reg.plan.get(s.url).hang = true
  const p1 = slow.svc.check({ force: true })
  const p2 = slow.svc.check({ force: true })
  assert.equal(slow.svc.busy, true)
  await flush()
  assert.equal(slow.reg.calls.length, 1)
  slow.reg.pending[0].resolve({ ok: true, status: 200, json: async () => ({ version: '2.0.0' }) })
  const [a, b] = await Promise.all([p1, p2])
  assert.equal(a.latest, '2.0.0')
  assert.equal(b.latest, '2.0.0')
  assert.equal(slow.svc.busy, false)
})

test('§3.14 npm 不通退 npmmirror；两个都不通：记下原因、连败窗口 2h → 4h，warn 首次记一条、之后每 12 次一条', async (t) => {
  const dir = await tmp(t)
  const { svc, ck, warns, infos, reg } = harness(t, { version: '0.8.28', withFetch: Object.assign(registry(), { dataDir: dir }) })
  t.after(() => svc.dispose())
  reg.plan.get(UPDATE_SOURCES[0].url).status = 500
  const out = await svc.check()
  assert.equal(reg.calls.length, 2, 'npm 挂了接着问 npmmirror')
  assert.equal(out.ok, true)
  assert.equal(out.source, 'npmmirror')
  assert.equal(out.hasUpdate, true)
  assert.equal(infos[0].data.source, 'npmmirror')

  /* 两个都不通 */
  reg.plan.get(UPDATE_SOURCES[1].url).status = 404
  const f1 = await svc.check({ force: true })
  assert.equal(f1.ok, false)
  assert.equal(f1.latest, '9.9.9', '上次查到的版本号留着')
  assert.equal(f1.hasUpdate, true)
  assert.equal(f1.streak, 1)
  assert.equal(f1.nextAt - f1.at, UPDATE_RETRY_MS, '败了：2 小时后再试')
  assert.match(f1.error, /^npm: HTTP 500；npmmirror: HTTP 404$/)
  assert.equal(warns.length, 1)
  assert.match(warns[0], /查新版本失败/)
  assert.equal(f1.due, false)
  /* 2 小时内不再查；到点了自动重试（走 start 排的那条） */
  await svc.check()
  assert.equal(reg.calls.length, 4, '没到期不查')
  const f2 = await svc.check({ force: true })
  assert.equal(f2.error, f1.error)
  assert.equal(f2.nextAt - f2.at, UPDATE_RETRY_MS * 2, '连败两次：4 小时')
  assert.equal(warns.length, 1, '第二次连败不重复记 warn')
  for (let i = 3; i <= 12; i++) await svc.check({ force: true })
  assert.equal(warns.length, 2, '第 12 次连败再记一条')
  const f12 = await svc.check({ force: true })
  assert.equal(f12.nextAt - f12.at, UPDATE_RETRY_MAX_MS, '封顶 8 小时')
  /* 落盘的是败的那份（带连败次数），重启接着算 */
  const saved = JSON.parse(await readFile(join(dir, 'update-check.json'), 'utf8'))
  assert.equal(saved.ok, false)
  assert.equal(saved.streak, 13)
  /* 一旦成了：连败清零、回到 24 小时 */
  reg.plan.get(UPDATE_SOURCES[0].url).status = 0
  reg.plan.get(UPDATE_SOURCES[0].url).version = '0.8.30'
  const ok = await svc.check({ force: true })
  assert.equal(ok.ok, true)
  assert.equal(ok.error, null)
  assert.equal(ok.nextAt - ok.at, UPDATE_INTERVAL_MS)
})

test('§3.14 超时 8 秒就掐掉换下一个源；回包里没有版本号也算这个源不通', async (t) => {
  const dir = await tmp(t)
  const { svc, ck, reg } = harness(t, { withFetch: Object.assign(registry(), { dataDir: dir }) })
  t.after(() => svc.dispose())
  reg.plan.get(UPDATE_SOURCES[0].url).hang = true
  const p = svc.check()
  await flush()
  assert.equal(reg.calls.length, 1)
  await ck.advance(UPDATE_TIMEOUT_MS + 1)
  await idle(svc)
  const out = await p
  assert.equal(out.ok, true)
  assert.equal(out.source, 'npmmirror')
  assert.equal(reg.calls.length, 2)

  reg.plan.get(UPDATE_SOURCES[0].url).hang = false
  reg.plan.get(UPDATE_SOURCES[0].url).body = { foo: 1 }
  reg.plan.get(UPDATE_SOURCES[1].url).body = { 'dist-tags': { next: '9.0.0' } }
  const out2 = await svc.check({ force: true })
  assert.equal(out2.ok, false)
  assert.equal(out2.error, 'npm: 回包里没有版本号；npmmirror: 回包里没有版本号')
})

test('§3.14 关着 = 一个请求都不发：设置里关了、插件配置写死关；重开之后 5 秒内补查', async (t) => {
  const dir = await tmp(t)
  const box = { on: true, listeners: new Set() }
  const settings = { current: () => ({ updateCheck: box.on }), onChange(fn) { box.listeners.add(fn); return () => box.listeners.delete(fn) } }
  const { svc, ck, reg } = harness(t, { settings, withFetch: Object.assign(registry(), { dataDir: dir }) })
  t.after(() => svc.dispose())
  box.on = false
  assert.equal(svc.status().enabled, false)
  await svc.start()
  await ck.advance(365 * 24 * 3600 * 1000)
  assert.equal(reg.calls.length, 0, '关着：一年也不发一个请求')
  await svc.check({ force: true })
  assert.equal(reg.calls.length, 0, '「现在检查」也尊重开关')
  assert.equal(ck.pending(), 0)

  box.on = true
  for (const fn of box.listeners) fn({ updateCheck: true })
  assert.equal(svc.status().enabled, true)
  assert.equal(ck.pending(), 1, '开了：排了一次检查')
  await ck.advance(5001)
  await idle(svc)
  assert.equal(reg.calls.length, 1, '5 秒后补查')

  /* 查成了之后把开关拨一下：关 → 撤定时器；开 → 排到 nextAt */
  box.on = false
  for (const fn of box.listeners) fn({ updateCheck: false })
  assert.equal(ck.pending(), 0)
  box.on = true
  for (const fn of box.listeners) fn({ updateCheck: true })
  assert.equal(ck.pending(), 1)
  await ck.advance(1000)
  await idle(svc)
  assert.equal(reg.calls.length, 1, '还没到 24 小时，不查')

  const fixed = harness(t, { config: { updateCheck: false }, withFetch: Object.assign(registry(), { dataDir: dir }) })
  t.after(() => fixed.svc.dispose())
  assert.equal(fixed.svc.status().enabled, false)
  await fixed.svc.start()
  await fixed.ck.advance(UPDATE_START_DELAY_MS + 1)
  assert.equal(fixed.reg.calls.length, 0, '插件配置写死关：同样是零请求')
})

test('§3.14 dispose：撤定时器、掐掉在途请求、退订设置；之后 poke / check 都不再发请求', async (t) => {
  const dir = await tmp(t)
  const box = { listeners: new Set() }
  const settings = { current: () => ({ updateCheck: true }), onChange(fn) { box.listeners.add(fn); return () => box.listeners.delete(fn) } }
  const { svc, ck, reg } = harness(t, { settings, withFetch: Object.assign(registry(), { dataDir: dir }) })
  await svc.start()
  assert.equal(box.listeners.size, 1)
  assert.equal(ck.pending(), 1)
  svc.dispose()
  assert.equal(box.listeners.size, 0)
  assert.equal(ck.pending(), 0)
  await ck.advance(UPDATE_START_DELAY_MS + 1)
  assert.equal(reg.calls.length, 0)
  svc.poke()
  assert.equal(ck.pending(), 0)

  const hang = harness(t, { withFetch: Object.assign(registry(), { dataDir: dir }) })
  for (const s of UPDATE_SOURCES) hang.reg.plan.get(s.url).hang = true
  const p = hang.svc.check()
  await flush()
  assert.equal(hang.svc.busy, true)
  hang.svc.dispose()
  const cut = await p
  assert.equal(cut.loaded, false, '被掐断的那次不算结果')
  assert.equal(hang.reg.state.aborted, 1, '在途请求收到 abort')
  assert.equal(hang.reg.calls.length, 1, '掐断后不再问下一个源')
  assert.equal(hang.svc.busy, false)
})

test('§3.14 路由：GET 给上次的结果（不发请求）、POST 现在查一次；别的方法 405；没有服务就不注册', async (t) => {
  const dir = await tmp(t)
  const reg = Object.assign(registry(), { dataDir: dir })
  const svc = createUpdateCheck({ storage: createStorage({ dataDir: dir }), version: '0.8.28', fetch: reg.fetch, logger: null })
  t.after(() => svc.dispose())
  const routes = new Map()
  const webServer = { register(route) { routes.set(route.path, route.handler); return () => {} } }
  const disposers = [...registerUpdateCheckRoutes(webServer, { updateCheck: svc })]
  t.after(() => { for (const d of disposers) d() })
  assert.equal(routes.size, 2)
  assert.deepEqual(registerUpdateCheckRoutes(webServer, {}), [])
  assert.deepEqual(registerUpdateCheckRoutes(null, { updateCheck: svc }), [])

  const call = async (path, method, body = '') => {
    const res = { head: null, chunks: [], writeHead(status, headers) { this.head = { status, headers } }, end(b) { if (b != null) this.chunks.push(String(b)) } }
    const req = { method, on(ev, fn) { if (ev === 'data' && body) fn(Buffer.from(body)); if (ev === 'end') fn() } }
    await routes.get(path)(req, res)
    return { status: res.head.status, headers: res.head.headers, body: JSON.parse(res.chunks[0]) }
  }
  reg.plan.get(UPDATE_SOURCES[0].url).version = '0.8.30'
  const got = await call('/dsh-music/api/update-check', 'GET')
  assert.equal(got.status, 200)
  assert.equal(got.headers['Cache-Control'], 'no-store')
  assert.equal(got.body.loaded, false)
  assert.equal(got.body.current, '0.8.28')
  assert.equal(reg.calls.length, 0, '读结果不发请求')
  const bad = await call('/dsh-music/api/update-check', 'POST', '{}')
  assert.equal(bad.status, 405)
  assert.equal(bad.body.error, '检查结果只用 GET 读')
  const ran = await call('/dsh-music/api/update-check/check', 'POST')
  assert.equal(ran.status, 200)
  assert.equal(ran.body.latest, '0.8.30')
  assert.equal(ran.body.hasUpdate, true)
  assert.equal(reg.calls.length, 1)
  const bad2 = await call('/dsh-music/api/update-check/check', 'GET')
  assert.equal(bad2.status, 405)
  assert.equal(bad2.body.error, '现在检查只用 POST')
  const again = await call('/dsh-music/api/update-check', 'GET')
  assert.equal(again.body.latest, '0.8.30', '查完之后 GET 给的就是新结果')
})

/* ── §4.5 起真插件时带出来的两处：启动时读上次结果（load）还没落定，中间插进来一件事 ── */
async function slowDisk(t) {
  const dir = await tmp(t)
  const real = createStorage({ dataDir: dir })
  let release = () => {}
  const gate = new Promise((r) => { release = r })
  const storage = {
    dataDir: dir,
    readJson: async (...a) => { await gate; return real.readJson(...a) },
    writeJson: (...a) => real.writeJson(...a),
  }
  return { dir, gate, release: () => release(), storage }
}

test('§4.5 带出来的：启动读档还没落定就点「现在查」——等读档完再查，查完的结果不被读回来的旧档盖掉', async (t) => {
  const disk = await slowDisk(t)
  await writeFile(join(disk.dir, 'update-check.json'), JSON.stringify({ v: 1, at: 1_700_000_000_000, latest: null, ok: false, source: null, error: 'HTTP 503', streak: 1 }))
  const { svc, reg } = harness(t, { version: '0.8.28', withFetch: Object.assign(registry(), { dataDir: disk.dir }), storage: disk.storage })
  t.after(() => svc.dispose())
  const starting = svc.start() // 卡在读档上
  const checking = svc.check({ force: true })
  await flush()
  assert.equal(reg.calls.length, 0, '读档没落定：先不查')
  disk.release()
  const out = await checking
  await starting
  assert.equal(out.ok, true)
  assert.equal(out.latest, '9.9.9')
  await flush()
  assert.equal(svc.status().latest, '9.9.9', '查完的结果还在，没被读回来的旧档盖掉')
  assert.equal(svc.status().ok, true)
  assert.equal(JSON.parse(await readFile(join(disk.dir, 'update-check.json'), 'utf8')).latest, '9.9.9', '磁盘上也是新结果')
  assert.equal(reg.calls.length, 1)
})

test('§4.5 带出来的：读档读到一半清空了「偏好」——读回来的那份不算数', async (t) => {
  const disk = await slowDisk(t)
  await writeFile(join(disk.dir, 'update-check.json'), JSON.stringify({ v: 1, at: 1_700_000_000_000, latest: null, ok: false, source: null, error: 'HTTP 503', streak: 1 }))
  const { svc } = harness(t, { version: '0.8.28', withFetch: Object.assign(registry(), { dataDir: disk.dir }), storage: disk.storage })
  t.after(() => svc.dispose())
  const starting = svc.start() // 卡在读档上
  svc.reset() // §4.2：清空插件数据
  disk.release()
  await starting
  assert.equal(svc.status().loaded, false, '清过了：读回来的旧结果不作数')
  assert.equal(svc.status().at, 0)
})

test('§4.5 带出来的：start() 还没被调（设置还没读完）就有人点「现在查」——结果照样留得住', async (t) => {
  const disk = await slowDisk(t)
  await writeFile(join(disk.dir, 'update-check.json'), JSON.stringify({ v: 1, at: 1_700_000_000_000, latest: null, ok: false, source: null, error: 'HTTP 503', streak: 1 }))
  const { svc, reg } = harness(t, { version: '0.8.28', withFetch: Object.assign(registry(), { dataDir: disk.dir }), storage: disk.storage })
  t.after(() => svc.dispose())
  const out = await svc.check({ force: true }) // 没等 start()：直接查
  assert.equal(out.latest, '9.9.9')
  const starting = svc.start() // 这才起步：读档读到的是刚才那次检查之前开读的旧档
  await flush()
  disk.release()
  await starting
  assert.equal(svc.status().latest, '9.9.9', '没被旧档盖掉')
  assert.equal(svc.status().error, null)
  assert.equal(reg.calls.length, 1)
})

test('§4.5 带出来的：检查写到一半读档回来了——旧档不作数，这次检查的结果留得住', async (t) => {
  const dir = await tmp(t)
  const real = createStorage({ dataDir: dir })
  await writeFile(join(dir, 'update-check.json'), JSON.stringify({ v: 1, at: 1_700_000_000_000, latest: null, ok: false, source: null, error: 'HTTP 503', streak: 1 }))
  let release = () => {}
  const gate = new Promise((r) => { release = r })
  let writing = null
  const storage = {
    dataDir: dir,
    readJson: (...a) => real.readJson(...a),
    writeJson: (...a) => (writing ??= (async () => { await gate; return real.writeJson(...a) })()),
  }
  const { svc } = harness(t, { version: '0.8.28', withFetch: Object.assign(registry(), { dataDir: dir }), storage })
  t.after(() => svc.dispose())
  const checking = svc.check({ force: true }) // 没等 start()：查完卡在写盘上
  await flush()
  const starting = svc.start() // 这时读档：开读在写盘之前，拿到的是上次那份失败的旧档
  await flush()
  release()
  const out = await checking
  await starting
  assert.equal(out.latest, '9.9.9')
  assert.equal(svc.status().ok, true)
  assert.equal(svc.status().error, null, '旧档里的失败原因没盖回来')
  assert.equal(JSON.parse(await readFile(join(dir, 'update-check.json'), 'utf8')).latest, '9.9.9', '磁盘上也是新结果')
})
