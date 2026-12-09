/** 媒体路由的跨源读数（bundle/host/media-cors.js）：响度均衡把 `<audio>` 接进 Web Audio 之前，
 * 面板（dsh-app://app）要能以 CORS 方式读宿主回环源上的音频。
 * 跨源头只给自己人：dsh-app://…（桌面版面板页）与 http(s) 回环地址（网页版）；别的来源一个跨源头都不给。
 * 覆盖：没带 Origin 一个头都不加；带 Origin 的 OPTIONS 直接 204；自己人的普通请求补三件套
 * （原有头保留、上游同名头替换、大小写不同的键不重复、Vary 合并）；来源认不认；三条媒体路由真实接线。
 * 运行：node --test tests/media-cors.test.mjs */
import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer, request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { allowedMediaOrigin, isMediaCorsRequest, mediaCors } from '../bundle/host/media-cors.js'
import { registerRoutes } from '../bundle/host/routes.js'
import { registerPreviewRoutes } from '../bundle/host/preview.js'
import { registerStreamRoutes } from '../bundle/host/stream.js'

/** 测试假响应：默认只有 writeHead / end（与别的路由测试一致）；
 *  live=true 再补 setHeader / getHeader，模拟真实 ServerResponse 上事先设好的头。 */
function mockRes({ live = false } = {}) {
  const res = { status: null, reason: null, headers: null, body: null, ended: false }
  res.writeHead = (status, a, b) => {
    res.status = status
    if (typeof a === 'string') { res.reason = a; res.headers = b } else { res.headers = a }
    return res
  }
  res.end = (body) => { res.body = body ?? null; res.ended = true }
  if (live) {
    const preset = new Map()
    res.setHeader = (name, value) => { preset.set(String(name).toLowerCase(), value) }
    res.getHeader = (name) => preset.get(String(name).toLowerCase())
  }
  return res
}

/** 不分大小写地取响应头里某个头的全部键名与值。 */
function headerEntries(headers, lowerName) {
  return Object.keys(headers || {}).filter((k) => k.toLowerCase() === lowerName).map((k) => [k, headers[k]])
}

const ORIGIN = 'dsh-app://app'

test('没带 Origin 的请求：不加头、writeHead 原样、返回 false', () => {
  for (const req of [{ method: 'GET', headers: {} }, { method: 'GET' }, { method: 'OPTIONS', headers: {} }, undefined]) {
    const res = mockRes()
    const writeHead = res.writeHead
    assert.equal(isMediaCorsRequest(req), false)
    assert.equal(mediaCors(req, res), false)
    assert.equal(res.writeHead, writeHead, 'writeHead 不该被包')
    assert.equal(res.ended, false)
  }
})

test('自己人的 OPTIONS：204 预检，原样回它的来源，放行 GET/HEAD/OPTIONS 与 Range，返回 true', () => {
  const res = mockRes()
  const done = mediaCors({ method: 'OPTIONS', url: '/dsh-music/audio/0123456789abcdef', headers: { origin: ORIGIN, 'access-control-request-method': 'GET', 'access-control-request-headers': 'range' } }, res)
  assert.equal(done, true)
  assert.equal(res.status, 204)
  assert.equal(res.ended, true)
  assert.equal(res.body, null)
  const h = res.headers
  assert.equal(h['Access-Control-Allow-Origin'], ORIGIN)
  assert.equal(h['Access-Control-Allow-Methods'], 'GET, HEAD, OPTIONS')
  for (const name of ['Range', 'If-Range', 'Content-Type', 'Accept']) assert.ok(h['Access-Control-Allow-Headers'].includes(name), `放行 ${name}`)
  assert.equal(h['Access-Control-Max-Age'], '3600')
  assert.equal(h['Access-Control-Allow-Private-Network'], undefined, '没问就不答')
  assert.equal(h.Vary, 'Origin')

  const pna = mockRes()
  mediaCors({ method: 'OPTIONS', url: '/dsh-music/audio/0123456789abcdef', headers: { origin: ORIGIN, 'access-control-request-method': 'GET', 'access-control-request-private-network': 'true' } }, pna)
  assert.equal(pna.status, 204)
  assert.equal(pna.headers['Access-Control-Allow-Private-Network'], 'true')
  assert.equal(pna.headers['Access-Control-Allow-Origin'], ORIGIN)
})

test('带 Origin 的普通请求：响应头补三件套，原有头一个不少', () => {
  const res = mockRes()
  assert.equal(mediaCors({ method: 'GET', headers: { origin: ORIGIN, range: 'bytes=0-1' } }, res), false)
  assert.equal(res.ended, false, '普通请求不在这里答')
  res.writeHead(206, { 'Content-Type': 'audio/mpeg', 'Content-Range': 'bytes 0-1/10', 'Content-Length': 2 })
  const h = res.headers
  assert.equal(res.status, 206)
  assert.equal(h['Content-Type'], 'audio/mpeg')
  assert.equal(h['Content-Range'], 'bytes 0-1/10')
  assert.equal(h['Content-Length'], 2)
  assert.equal(h['Access-Control-Allow-Origin'], ORIGIN)
  for (const name of ['Content-Range', 'Accept-Ranges', 'Content-Length']) assert.ok(h['Access-Control-Expose-Headers'].includes(name), `暴露 ${name}`)
  assert.equal(h.Vary, 'Origin')
})

test('writeHead(status, 原因短语, headers) 三参形式也补头，原因短语保留', () => {
  const res = mockRes()
  mediaCors({ method: 'GET', headers: { origin: ORIGIN } }, res)
  res.writeHead(416, 'Range Not Satisfiable', { 'Content-Range': 'bytes */10' })
  assert.equal(res.status, 416)
  assert.equal(res.reason, 'Range Not Satisfiable')
  assert.equal(res.headers['Content-Range'], 'bytes */10')
  assert.equal(res.headers['Access-Control-Allow-Origin'], ORIGIN)
})

test('上游自带的跨源头替换成页面自己的来源，大小写不同的同名键不重复，Vary 合并', () => {
  const res = mockRes()
  mediaCors({ method: 'GET', headers: { origin: ORIGIN } }, res)
  res.writeHead(200, { 'content-type': 'audio/mpeg', 'access-control-allow-origin': 'https://cdn.example', vary: '*', 'Access-Control-Expose-Headers': 'X-Upstream' })
  const h = res.headers
  assert.deepEqual(headerEntries(h, 'access-control-allow-origin'), [['Access-Control-Allow-Origin', ORIGIN]])
  assert.deepEqual(headerEntries(h, 'access-control-expose-headers'), [['Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length']])
  assert.deepEqual(headerEntries(h, 'vary'), [['Vary', '*, Origin']])
  assert.equal(h['content-type'], 'audio/mpeg')
})

test('事先 setHeader 的 Vary 也算数；里面已有 Origin 就不重复追加', () => {
  const a = mockRes({ live: true })
  a.setHeader('Vary', 'Accept-Encoding')
  a.setHeader('Content-Type', 'audio/mpeg')
  mediaCors({ method: 'GET', headers: { origin: ORIGIN } }, a)
  a.writeHead(200, { 'Content-Length': 10 })
  assert.equal(a.headers.Vary, 'Accept-Encoding, Origin')
  assert.equal(a.getHeader('content-type'), 'audio/mpeg')

  const b = mockRes({ live: true })
  b.setHeader('vary', 'origin, accept-encoding')
  mediaCors({ method: 'HEAD', headers: { origin: ORIGIN } }, b)
  b.writeHead(200, { 'Content-Length': 10 })
  assert.deepEqual(headerEntries(b.headers, 'vary'), [['Vary', 'origin, accept-encoding']])
  assert.equal(b.headers['Access-Control-Allow-Origin'], ORIGIN)
})

test('来源认不认：桌面版的 dsh-app:// 与 http(s) 回环地址认，别的（外网域名、解析到本机的外网域名、null、带路径的、别的协议）一律不认', () => {
  for (const ok of ['dsh-app://app', 'Dsh-App://app', 'dsh-app://shell', 'http://127.0.0.1:3080', 'http://localhost:3080', 'http://[::1]:3080', 'http://127.0.0.1', 'https://localhost', 'http://dev.localhost:5173', 'http://127.56.78.9:1']) {
    assert.equal(allowedMediaOrigin(ok), ok, `要认：${ok}`)
  }
  for (const no of ['https://evil.example', 'http://127.0.0.1.evil.example:3080', 'http://ev.localhost.evil.example', 'null', '', 'dsh-app://app/', 'dsh-app://app/x?y=1', 'dsh-app:', 'http://127.0.0.1:3080/', 'http://127.0.0.1:3080/api', 'http://LOCALHOST:3080', 'http://127.0.0.1:80', 'file:///', 'blob:null', 'ws://127.0.0.1:3080', 'http://192.168.1.5:3080', 'https://dsh.example.com', 'http://localhost.evil.example', 'http://[::ffff:127.0.0.1]:3080', 'http://127.0.0.1:3080#', 'http://user@127.0.0.1:3080', undefined, null, 42]) {
    assert.equal(allowedMediaOrigin(no), null, `不该认：${String(no)}`)
  }
})

test('外人的 OPTIONS：照样直接 204（不碰路由），但不放行', () => {
  for (const origin of ['https://evil.example', 'null', 'http://127.0.0.1.evil.example:3080']) {
    const res = mockRes()
    assert.equal(mediaCors({ method: 'OPTIONS', url: '/dsh-music/audio/x', headers: { origin, 'access-control-request-method': 'GET' } }, res), true)
    assert.equal(res.status, 204)
    assert.equal(res.ended, true)
    assert.deepEqual(res.headers, { Vary: 'Origin' }, `不该有放行头：${origin}`)
    const pna = mockRes()
    mediaCors({ method: 'OPTIONS', url: '/dsh-music/audio/x', headers: { origin, 'access-control-request-method': 'GET', 'access-control-request-private-network': 'true' } }, pna)
    assert.deepEqual(pna.headers, { Vary: 'Origin' }, `外问了也不答：${origin}`)
  }
})

test('外人的普通请求：路由照常处理，writeHead 不包、一个跨源头都没有', () => {
  for (const origin of ['https://evil.example', 'null', 'http://127.0.0.1.evil.example:3080']) {
    for (const method of ['GET', 'HEAD', 'POST']) {
      const res = mockRes()
      const writeHead = res.writeHead
      assert.equal(mediaCors({ method, headers: { origin } }, res), false)
      assert.equal(res.writeHead, writeHead)
      res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Access-Control-Allow-Origin': 'https://cdn.example' })
      assert.deepEqual(res.headers, { 'Content-Type': 'audio/mpeg', 'Access-Control-Allow-Origin': 'https://cdn.example' }, `上游自带的不动、自己不加：${origin}`)
    }
  }
})

test('回环地址的来源原样回：网页版页面和音频都在本机、端口不同时也能读', () => {
  for (const origin of ['http://127.0.0.1:5173', 'http://localhost:5173', 'https://localhost']) {
    const res = mockRes()
    assert.equal(mediaCors({ method: 'GET', headers: { origin } }, res), false)
    res.writeHead(206, { 'Content-Range': 'bytes 0-1/10' })
    assert.equal(res.headers['Access-Control-Allow-Origin'], origin)
    assert.equal(res.headers.Vary, 'Origin')
  }
})

function collectRoutes(register) {
  const routes = new Map()
  register({ register(route) { routes.set(route.path, route.handler) } })
  return routes
}

test('音频路由：预检直接 204，不查曲库；带 Origin 的错误响应也带跨源头；不带 Origin 的与从前一样', async () => {
  const touched = []
  const library = {
    getRecord(id) { touched.push(`getRecord:${id}`); return undefined },
    roots() { touched.push('roots'); return [] },
  }
  const routes = collectRoutes((ws) => registerRoutes(ws, { library, playback: {}, storage: { dataDir: '/tmp/dshm-media-cors-test' } }))
  const handler = routes.get('/dsh-music/audio')
  assert.equal(typeof handler, 'function')

  const pre = mockRes()
  await handler({ method: 'OPTIONS', url: '/dsh-music/audio/0123456789abcdef', headers: { origin: ORIGIN, 'access-control-request-method': 'GET', 'access-control-request-headers': 'range' } }, pre)
  assert.equal(pre.status, 204)
  assert.equal(pre.ended, true)
  assert.equal(pre.headers['Access-Control-Allow-Origin'], ORIGIN)
  assert.deepEqual(touched, [], '预检不该碰曲库')

  const miss = mockRes()
  await handler({ method: 'GET', url: '/dsh-music/audio/0123456789abcdef', headers: { origin: ORIGIN, range: 'bytes=0-1' } }, miss)
  assert.equal(miss.status, 404)
  assert.equal(JSON.parse(miss.body).error, '曲目不存在或尚未扫描，请先重新扫描')
  assert.equal(miss.headers['Access-Control-Allow-Origin'], ORIGIN, '页面要读得到这个 404，而不是 CORS 失败')
  assert.equal(miss.headers['Content-Type'], 'application/json; charset=utf-8')

  const plain = mockRes()
  await handler({ method: 'GET', url: '/dsh-music/audio/0123456789abcdef', headers: {} }, plain)
  assert.equal(plain.status, 404)
  assert.equal(headerEntries(plain.headers, 'access-control-allow-origin').length, 0)
  assert.equal(headerEntries(plain.headers, 'vary').length, 0, '不带 Origin 不加 Vary')
})

test('试听与在线流路由：预检直接 204，不碰试听缓存、不打平台；带 Origin 的 400 也带跨源头', async () => {
  const preview = collectRoutes((ws) => registerPreviewRoutes(ws, {
    preview: { serve() { throw new Error('预检不该读试听文件') }, status() { throw new Error('不该被调用') } },
    logger: null,
  }))
  const previewHandler = preview.get('/dsh-music/preview')
  const a = mockRes()
  await previewHandler({ method: 'OPTIONS', url: '/dsh-music/preview/0123456789abcdef.m4a', headers: { origin: ORIGIN, 'access-control-request-method': 'GET', 'access-control-request-headers': 'range' } }, a)
  assert.equal(a.status, 204)
  assert.equal(a.ended, true)
  assert.equal(a.headers['Access-Control-Allow-Methods'], 'GET, HEAD, OPTIONS')
  const b = mockRes()
  await previewHandler({ method: 'POST', url: '/dsh-music/preview/0123456789abcdef.m4a', headers: { origin: ORIGIN } }, b)
  assert.equal(b.status, 405)
  assert.equal(b.headers['Access-Control-Allow-Origin'], ORIGIN)

  const stream = collectRoutes((ws) => registerStreamRoutes(ws, {
    stream: { resolveStreamInfo() { throw new Error('预检不该查平台') } },
    logger: null,
  }))
  const streamHandler = stream.get('/dsh-music/stream')
  const c = mockRes()
  await streamHandler({ method: 'OPTIONS', url: '/dsh-music/stream?provider=x&id=1', headers: { origin: ORIGIN, 'access-control-request-method': 'GET', 'access-control-request-headers': 'range' } }, c)
  assert.equal(c.status, 204)
  assert.equal(c.ended, true)
  assert.equal(c.headers['Access-Control-Allow-Origin'], ORIGIN)
  const d = mockRes()
  await streamHandler({ method: 'GET', url: '/dsh-music/stream', headers: { origin: ORIGIN } }, d)
  assert.equal(d.status, 400)
  assert.equal(JSON.parse(d.body).code, 'BAD_REQUEST')
  assert.equal(d.headers['Access-Control-Allow-Origin'], ORIGIN)

  const outsider = mockRes()
  await streamHandler({ method: 'GET', url: '/dsh-music/stream', headers: { origin: 'https://evil.example' } }, outsider)
  assert.equal(outsider.status, 400)
  for (const name of Object.keys(outsider.headers)) assert.ok(!/^access-control-/i.test(name), `外人不该有 ${name}`)
})

/** 真 socket 一次：Node 真实 ServerResponse 上走一遍「预检 → 带 Range 的 CORS GET → 不带 Origin 的 GET」。 */
function send(port, { method, path, headers }) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
    })
    req.on('error', reject)
    req.end()
  })
}

test('真实 ServerResponse：预检 204、带 Origin 的 Range 请求 206 且跨源头齐全、外人的预检不放行、不带 Origin 的响应头与从前相同', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dshm-media-cors-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const audio = Buffer.alloc(64, 1)
  await writeFile(join(dir, 'a.mp3'), audio)
  // macOS 的临时目录在 /var → /private/var 的符号链接后面；曲库根与文件路径都按 realpath 给（真实曲库也如此）
  const root = await realpath(dir)
  const library = { getRecord: (id) => (id === '0123456789abcdef' ? { filePath: join(root, 'a.mp3'), mime: 'audio/mpeg' } : undefined), roots: () => [root] }
  const routes = collectRoutes((ws) => registerRoutes(ws, { library, playback: {}, storage: { dataDir: dir } }))
  const handler = routes.get('/dsh-music/audio')
  const server = createServer((req, res) => { void handler(req, res) })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const { port } = server.address()
  const path = '/dsh-music/audio/0123456789abcdef'

  const pre = await send(port, { method: 'OPTIONS', path, headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'range' } })
  assert.equal(pre.status, 204)
  assert.equal(pre.headers['access-control-allow-origin'], ORIGIN)
  assert.equal(pre.headers['access-control-allow-methods'], 'GET, HEAD, OPTIONS')
  assert.equal(pre.body.length, 0)

  const cors = await send(port, { method: 'GET', path, headers: { Origin: ORIGIN, Range: 'bytes=4-11' } })
  assert.equal(cors.status, 206)
  assert.equal(cors.body.length, 8)
  assert.deepEqual([...cors.body], [1, 1, 1, 1, 1, 1, 1, 1])
  assert.equal(cors.headers['content-range'], 'bytes 4-11/64')
  assert.equal(cors.headers['content-length'], '8')
  assert.equal(cors.headers['accept-ranges'], 'bytes')
  assert.equal(cors.headers['content-type'], 'audio/mpeg')
  assert.equal(cors.headers['access-control-allow-origin'], ORIGIN)
  assert.equal(cors.headers['access-control-expose-headers'], 'Content-Range, Accept-Ranges, Content-Length')
  assert.equal(cors.headers.vary, 'Origin')

  const stranger = await send(port, { method: 'OPTIONS', path, headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'range' } })
  assert.equal(stranger.status, 204)
  assert.equal(stranger.headers['access-control-allow-origin'], undefined)
  assert.equal(stranger.headers['access-control-allow-methods'], undefined)
  assert.equal(stranger.body.length, 0)

  const plain = await send(port, { method: 'GET', path, headers: { Range: 'bytes=4-11' } })
  assert.equal(plain.status, 206)
  assert.equal(plain.headers['content-range'], 'bytes 4-11/64')
  assert.equal(plain.headers['cache-control'], 'private, max-age=600')
  for (const name of Object.keys(plain.headers)) assert.ok(!name.startsWith('access-control-'), `不带 Origin 不该有 ${name}`)
  assert.equal(plain.headers.vary, undefined)
})
