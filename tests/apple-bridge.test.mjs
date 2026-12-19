#!/usr/bin/env node
/** Apple Music 书签「桥接窗口」的本机监听器（bundle/host/providers/apple-bridge.js）：真实 HTTP 走一遍。
 *  覆盖：GET 桥页要令牌 + CSP 头；Host 不对 403（防 DNS 重绑定）；POST /ingest 的 Origin / sec-fetch-site / 令牌 / 坏 JSON / 体上限 413；
 *  成功时走 appleSync.run('file')（真 createAppleSync + 真临时目录：♥ 真的落盘）；端口被占 → enabled:false；stop 后端口释放；页面 HTML 转义。
 *  运行：node --test tests/apple-bridge.test.mjs */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { createAppleBridge, bridgePageHtml, safeEqual, BRIDGE_INGEST_PATH, DEFAULT_BRIDGE_PORT } from '../bundle/host/providers/apple-bridge.js'
import { createStorage } from '../bundle/host/storage.js'
import { createLikes } from '../bundle/host/likes.js'
import { createAppleSync } from '../bundle/host/apple-sync.js'

const fakeLibrary = { snapshot: () => ({ tracks: [], scannedAt: 0 }), ensureScanned: async () => {}, getRecord: () => undefined }
const quiet = { warn: () => {}, info: () => {} }
const payload = (token, extra = {}) => JSON.stringify({ format: 'dsh-music-apple-music', version: 1, storefront: 'cn', exportedAt: '2026-12-19T12:00:00.000Z', token,
  favorites: { playlist: { id: 'pl.fav', name: '喜爱的歌曲' }, complete: true, count: 2, tracks: [
    { platformId: 'i.b1', title: 'Bridge One', artist: 'BA', album: 'AL', durationMs: 1000, likedAt: '2026-12-01T10:00:00.000Z' },
    { platformId: 'i.b2', title: 'Bridge Two', artist: 'BB', album: 'AL', durationMs: 1000, likedAt: '2026-12-02T10:00:00.000Z' } ] },
  playlists: [{ id: 'pl.run', name: '夜跑', tracks: [{ platformId: 'i.r1', title: 'Run Bridge', artist: 'RB' }] }], ...extra })

/** 用原始 http.request 发请求，才能自由控制 Host 这类 fetch 不让改的头 */
function raw(port, { method = 'GET', path: p = '/', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, agent: false, headers: { host: '127.0.0.1:' + port, ...headers } }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); let json = null; try { json = JSON.parse(text) } catch { /* 非 JSON */ } resolve({ status: res.statusCode, headers: res.headers, text, json }) })
    })
    req.on('error', reject)
    if (body != null) req.write(body)
    req.end()
  })
}

test('safeEqual：等长全串比较、长度不同直接 false', () => {
  assert.equal(safeEqual('abc', 'abc'), true)
  assert.equal(safeEqual('abc', 'abd'), false)
  assert.equal(safeEqual('abc', 'abcd'), false)
  assert.equal(safeEqual('', ''), true)
  assert.equal(safeEqual(null, ''), true)
})

test('bridgePageHtml：令牌 / 允许来源 / 路径注入页面，`<` 转义防 </script> 提前收尾，脚本只做 ready→payload→POST→回执', () => {
  const html = bridgePageHtml({ token: 'a</script><b>', allowedOrigins: ['https://music.apple.com'], ingestPath: BRIDGE_INGEST_PATH })
  assert.ok(html.startsWith('<!doctype html>'))
  assert.ok(!html.includes('</script><b>'), '令牌里的 </script> 必须被转义')
  assert.ok(html.includes('\\u003c/script\\u003e\\u003cb\\u003e'), '转义成 \\u003c')
  assert.ok(html.includes('var ALLOWED = ["https://music.apple.com"]'))
  assert.ok(html.includes('var INGEST = "' + BRIDGE_INGEST_PATH + '"'))
  assert.ok(html.includes("ev.source !== opener") && html.includes("ALLOWED.indexOf(ev.origin) === -1"), '桥页只认白名单来源 + 自己的 opener')
  assert.ok(html.includes("m.token !== TOKEN"), '消息令牌也要对')
  assert.ok(!/cookie|media-user-token|developerToken/i.test(html), '桥页不读 cookie / 不碰令牌')
})

test('监听器：真 HTTP 走一遍——GET 桥页要令牌 + CSP；POST 要同源 Origin + 非 cross-site + 令牌；成功走 run(file) 落盘', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dshm-bridge-'))
  const storage = createStorage({ dataDir })
  const likes = createLikes({ storage, library: fakeLibrary, download: { core: {}, enqueue: null, start: null }, logger: null, history: null })
  const native = { supported: false, status: async () => ({ supported: false, running: false, automation: null }) }
  const sync = createAppleSync({ likes, storage, native, autoSyncHours: 0 })
  const bridge = createAppleBridge({ appleSync: sync, port: 0, logger: quiet })
  sync.setBridge(bridge) /* main.js 就这么接 */
  t.after(async () => { await bridge.stop(); sync.dispose(); fs.rmSync(dataDir, { recursive: true, force: true }) })
  const st = await bridge.start()
  assert.equal(st.enabled, true, 'port 0 → 系统分配端口')
  assert.ok(st.port > 0)
  assert.equal(st.host, '127.0.0.1')
  assert.equal(st.url, 'http://127.0.0.1:' + st.port + '/dsh-music/apple-bridge')
  const token = sync.exportToken()
  assert.equal(bridge.pageUrl(), st.url + '?token=' + encodeURIComponent(token), '书签里嵌的桥页地址带令牌')
  assert.equal(bridge.port, st.port)

  /* GET 桥页 */
  const page = await raw(st.port, { path: '/dsh-music/apple-bridge?token=' + encodeURIComponent(token) })
  assert.equal(page.status, 200)
  assert.match(page.headers['content-security-policy'], /default-src 'none'/)
  assert.match(page.headers['content-security-policy'], /connect-src 'self'/)
  assert.equal(page.headers['cache-control'], 'no-store')
  assert.ok(page.text.includes('var TOKEN = "' + token + '"'))
  assert.ok(page.text.includes('dshMusicBridge'))
  assert.equal((await raw(st.port, { path: '/dsh-music/apple-bridge' })).status, 403, '没令牌 403')
  assert.equal((await raw(st.port, { path: '/dsh-music/apple-bridge?token=nope' })).status, 403, '令牌不对 403')
  assert.equal((await raw(st.port, { path: '/dsh-music/apple-bridge?token=' + encodeURIComponent(token), headers: { host: 'evil.example:' + st.port } })).status, 403, 'Host 不是自己 403（防 DNS 重绑定）')
  assert.equal((await raw(st.port, { path: '/dsh-music/api/apple-music/status' })).status, 404, '本监听器只有两条路由，别的 404')
  assert.equal((await raw(st.port, { method: 'OPTIONS', path: BRIDGE_INGEST_PATH })).status, 204)

  /* POST /ingest 的门禁 */
  const own = 'http://127.0.0.1:' + st.port
  const post = (headers, body) => raw(st.port, { method: 'POST', path: BRIDGE_INGEST_PATH, headers: { origin: own, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', ...headers }, body })
  let r = await post({ origin: '' }, payload(token))
  assert.equal(r.status, 403); assert.equal(r.json.code, 'EORIGIN', '没有 Origin → 403')
  r = await post({ origin: 'https://music.apple.com' }, payload(token))
  assert.equal(r.status, 403); assert.equal(r.json.code, 'EORIGIN', 'Apple 页面直接 POST（跨站）→ 403：桥页才允许，页内脚本不允许')
  r = await post({ 'sec-fetch-site': 'cross-site' }, payload(token))
  assert.equal(r.status, 403); assert.equal(r.json.code, 'EORIGIN', 'sec-fetch-site: cross-site → 403')
  r = await post({}, payload('wrong'))
  assert.equal(r.status, 403); assert.equal(r.json.code, 'ETOKEN', '令牌不对 403')
  r = await post({}, '{not json')
  assert.equal(r.status, 400)
  r = await post({}, JSON.stringify({ token, hello: 1 }))
  assert.equal(r.status, 400); assert.equal(r.json.code, 'ENOFAVORITES', '没有收藏数据 → 与手动导入同一个 400')
  assert.equal(r.json.ok, false)

  /* 成功：走 run('file')，♥ 真的落盘 */
  const before = (await likes.list()).items.filter((e) => e.sources.apple).length
  r = await post({}, payload(token))
  assert.equal(r.status, 200)
  assert.equal(r.json.ok, true)
  assert.equal(r.json.result.total, 2)
  assert.equal(r.json.result.added, 2)
  assert.equal(r.json.result.playlists.synced, 1)
  const items = (await likes.list()).items
  assert.equal(items.filter((e) => e.sources.apple).length, before + 2)
  assert.ok(items.some((e) => e.title === 'Bridge One'))
  const st2 = await sync.status()
  assert.equal(st2.favorites.source, 'file')
  assert.equal(st2.bridge.enabled, true)
  assert.equal(st2.bridge.port, st.port)
  assert.ok(!('token' in st2.bridge) && !JSON.stringify(st2.bridge).includes(token), 'status 里的 bridge 不带令牌')
  assert.equal(st2.autoImport, null, '监视器没登记时 autoImport 为空（与本测试无关，只确认字段互不干扰）')

  /* 再 POST 同一份：幂等 */
  r = await post({}, payload(token))
  assert.equal(r.json.result.added, 0); assert.equal(r.json.result.existed, 2)

  /* 同步在跑（EBUSY）→ 409，回包带 ok:false */
  const orig = sync.run
  sync.run = async () => { throw Object.assign(new Error('Apple Music 同步已在进行中，请稍候'), { status: 409, code: 'EBUSY' }) }
  r = await post({}, payload(token))
  assert.equal(r.status, 409); assert.equal(r.json.ok, false); assert.equal(r.json.code, 'EBUSY')
  sync.run = orig

  /* 路由错误（500）也只回 JSON，不炸进程 */
  sync.run = async () => { throw new Error('boom') }
  r = await post({}, payload(token))
  assert.equal(r.status, 500); assert.equal(r.json.error, 'boom')
  sync.run = orig
})

test('体上限：超过 maxBytes → 413 且连接正常收尾（客户端能读到状态码），不销毁 socket', async (t) => {
  const fake = { exportToken: () => 'tok', run: async () => ({ total: 0 }) }
  const bridge = createAppleBridge({ appleSync: fake, port: 0, maxBytes: 1024, logger: quiet })
  t.after(() => bridge.stop())
  const st = await bridge.start()
  const own = 'http://127.0.0.1:' + st.port
  const big = payload('tok', { pad: 'x'.repeat(5000) })
  const r = await raw(st.port, { method: 'POST', path: BRIDGE_INGEST_PATH, headers: { origin: own, 'sec-fetch-site': 'same-origin' }, body: big })
  assert.equal(r.status, 413)
  assert.equal(r.json.error, '请求体过大')
  /* 之后服务器还活着 */
  assert.equal((await raw(st.port, { path: '/dsh-music/apple-bridge?token=tok' })).status, 200)
})

test('端口被占：start() 不抛，status.enabled=false、error=EADDRINUSE，面板 / 书签据此回退下载；warn 一条', async (t) => {
  const blocker = http.createServer(() => {})
  await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve))
  const port = blocker.address().port
  const warnings = []
  const bridge = createAppleBridge({ appleSync: { exportToken: () => 't', run: async () => ({}) }, port, logger: { warn: (m) => warnings.push(m), info: () => {} } })
  t.after(async () => { await bridge.stop(); await new Promise((resolve) => blocker.close(resolve)) })
  const st = await bridge.start()
  assert.equal(st.enabled, false)
  assert.equal(st.error, 'EADDRINUSE')
  assert.equal(st.port, null)
  assert.equal(bridge.pageUrl(), null)
  assert.equal(bridge.listening, false)
  assert.ok(warnings.some((m) => m.includes('EADDRINUSE') && m.includes('appleBridgePort')), warnings.join('|'))
  assert.equal((await bridge.start()).enabled, false, '再 start 还是失败状态，不重复抛')
})

test('stop() 释放端口（之后连不上），status 回到 stopped；再 start 能回来', async (t) => {
  const bridge = createAppleBridge({ appleSync: { exportToken: () => 't', run: async () => ({}) }, port: 0, logger: quiet })
  let st = await bridge.start()
  assert.equal(st.enabled, true)
  const port = st.port
  assert.equal((await raw(port, { path: '/dsh-music/apple-bridge?token=t' })).status, 200)
  await bridge.stop()
  assert.equal(bridge.status().enabled, false)
  assert.equal(bridge.pageUrl(), null)
  await assert.rejects(raw(port, { path: '/' }), /ECONNREFUSED/)
  st = await bridge.start()
  assert.equal(st.enabled, true)
  assert.ok(st.port > 0)
  await bridge.stop()
})

test('默认端口 43178（避开 Windows 动态端口段与常见服务）；allowedOrigins 去重并可覆盖', () => {
  assert.equal(DEFAULT_BRIDGE_PORT, 43178)
  assert.ok(DEFAULT_BRIDGE_PORT > 1024 && DEFAULT_BRIDGE_PORT < 49152)
  const a = createAppleBridge({ appleSync: { exportToken: () => 't', run: async () => ({}) } })
  assert.deepEqual(a.allowedOrigins, ['https://music.apple.com'])
  const b = createAppleBridge({ appleSync: { exportToken: () => 't', run: async () => ({}) }, allowedOrigins: ['https://a.test', 'https://b.test', 'https://a.test'] })
  assert.deepEqual(b.allowedOrigins, ['https://a.test', 'https://b.test'])
  assert.throws(() => createAppleBridge({}), /appleSync/)
})
