/**
 * dsh-music 取流测试（0.8.29，照面板 online/stream）：node scripts/stream-test.mjs
 *
 * 不触网（假上游 http server + 假 provider）：
 *   - createStreamUrlCache：命中 / 过期删 / 空 url 不记 / drop
 *   - createStreamService：成功（写缓存）/ 缓存命中不打平台 / 无流 NO_STREAM / 未启用平台 /
 *     缺参数 BAD_REQUEST / 平台抛错也归 NO_STREAM / cookie 取自 accounts
 *   - registerStreamRoutes：stream-info 200/404/400；stream 代理的
 *     200 透传+嗅探 / bytes=0-→206 改写 / 上游 206 透传 / 上游 200 宿主切片 206 /
 *     上游 416 透传 / HEAD 无 body / NO_STREAM 404 / 参数缺失 400
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import { createStreamUrlCache, createStreamService, registerStreamRoutes } from '../bundle/host/stream.js'

let failures = 0
const assertOk = (cond, msg) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${msg}`)
  if (!cond) failures++
}

/* ---------- 假上游 ---------- */
const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(97, 0x41)]) // 100 字节
function makeUpstream(port) {
  return http.createServer((req, res) => {
    const range = req.headers.range
    if (range === 'bytes=10-29') {
      res.writeHead(206, { 'content-type': 'audio/mpeg', 'content-range': 'bytes 10-29/100', 'content-length': '20' })
      res.end(MP3.subarray(10, 30))
      return
    }
    if (range === 'bytes=200-') {
      res.writeHead(416, { 'content-range': 'bytes */100' })
      res.end()
      return
    }
    if (range === 'bytes=5-9') {
      // 上游忽略 Range 返回 200 全量 → 宿主应自己切片成 206
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': String(MP3.length) })
      res.end(MP3)
      return
    }
    res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': String(MP3.length) })
    res.end(MP3)
  })
}

function fakeRes() {
  const calls = []
  const res = {
    writeHead: (s, h) => calls.push(['head', s, h && h['content-type'], h && h['content-range'], h && h['x-music-preview']]),
    write: (b) => { calls.push(['write', b && b.length]); return true },
    end: () => calls.push(['end']),
    once: () => {}, removeListener: () => {},
    writableEnded: false, destroyed: false,
  }
  return { res, calls }
}

function makeEnv(streamProvider) {
  const providers = { netease: streamProvider }
  const accounts = { get: (p) => (p === 'netease' ? { cookie: 'CK' } : null) }
  const stream = createStreamService({ providers, accounts })
  const routes = []
  const webServer = { register: (r) => { routes.push(r); return () => {} } }
  const disposers = registerStreamRoutes(webServer, { stream })
  const exact = routes.find((r) => r.path === '/dsh-music/stream-info')
  const prefix = routes.find((r) => r.path === '/dsh-music/stream')
  return { stream, routes, disposers, exact, prefix }
}

async function main() {
  /* ---------- 地址缓存 ---------- */
  {
    let t = 1000
    const cache = createStreamUrlCache({ ttlMs: 10, now: () => t })
    cache.remember('p', '1', 'high', { url: 'u' })
    assertOk(cache.get('p', '1', 'high') !== null, 'cache 命中')
    t += 50
    assertOk(cache.get('p', '1', 'high') === null, 'cache 过期删')
    cache.remember('p', '2', 'high', null) // 空值不记
    assertOk(cache.get('p', '2', 'high') === null, '空 url 不记')
    cache.remember('p', '3', 'high', { url: 'u' })
    cache.drop('p', '3', 'high')
    assertOk(cache.get('p', '3', 'high') === null, 'drop 生效')
  }

  /* ---------- 服务层 ---------- */
  {
    let calls = 0
    const streamProvider = {
      stream: async (cookie, id, q) => {
        calls++
        assertOk(cookie === 'CK', 'stream 拿到 accounts 的 cookie')
        return { url: 'http://x/a.mp3', quality: q, preview: false }
      },
    }
    const { stream } = makeEnv(streamProvider)

    let info = await stream.resolveStreamInfo('netease', '1', 'high')
    assertOk(info.ok === true && info.url === 'http://x/a.mp3' && info.quality === 'high', 'resolveStreamInfo 成功')
    assertOk(calls === 1, '首次打平台接口')

    info = await stream.resolveStreamInfo('netease', '1', 'high')
    assertOk(calls === 1, '缓存命中不打平台')

    info = await stream.resolveStreamInfo('netease', '2', 'high')
    assertOk(info.ok === true && calls === 2, '不同 id 重新取')

    info = await stream.resolveStreamInfo('qq', '1')
    assertOk(info.ok === false && info.code === 'NO_STREAM' && info.case === 'no-audio', '未启用平台 → NO_STREAM')

    info = await stream.resolveStreamInfo('netease', '1', 'zzz') // 非法音质 → 默认 high
    assertOk(info.ok === true && info.quality === 'high', '非法音质回落默认档')

    info = await stream.resolveStreamInfo('', '1')
    assertOk(info.ok === false && info.code === 'BAD_REQUEST', '缺 provider → BAD_REQUEST')
  }

  {
    // 平台抛错 → 也归 NO_STREAM（客户端回退本地）
    const streamProvider = { stream: async () => { throw new Error('风控') } }
    const { stream } = makeEnv(streamProvider)
    const info = await stream.resolveStreamInfo('netease', '1', 'high')
    assertOk(info.ok === false && info.code === 'NO_STREAM', '平台抛错 → NO_STREAM')
  }

  {
    // 无流（返回 null）→ NO_STREAM
    const streamProvider = { stream: async () => null }
    const { stream } = makeEnv(streamProvider)
    const info = await stream.resolveStreamInfo('netease', '1', 'high')
    assertOk(info.ok === false && info.code === 'NO_STREAM' && info.case === 'no-audio', 'null → NO_STREAM no-audio')
  }

  /* ---------- 路由层（假上游） ---------- */
  const upstream = makeUpstream()
  await new Promise((r) => upstream.listen(0, r))
  const port = upstream.address().port
  const streamProvider = { stream: async (cookie, id, q) => (id === 'dead' ? null : { url: 'http://127.0.0.1:' + port + '/a.mp3', quality: q || 'high' }) }
  const { exact, prefix } = makeEnv(streamProvider)

  /* stream-info */
  {
    const { res, calls } = fakeRes()
    await exact.handler({ url: '/dsh-music/stream-info?provider=netease&id=1&quality=high' }, res)
    assertOk(calls[0][1] === 200, 'stream-info 200')
    assertOk(calls.some((c) => c[0] === 'end'), 'stream-info end')
  }
  {
    const { res, calls } = fakeRes()
    await exact.handler({ url: '/dsh-music/stream-info?provider=netease&id=dead' }, res)
    assertOk(calls[0][1] === 404, 'stream-info 无流 → 404')
  }
  {
    const { res, calls } = fakeRes()
    await exact.handler({ url: '/dsh-music/stream-info?provider=netease' }, res)
    assertOk(calls[0][1] === 400, 'stream-info 缺 id → 400')
  }

  /* stream 代理 */
  {
    const { res, calls } = fakeRes()
    await prefix.handler({ method: 'GET', url: '/dsh-music/stream?provider=netease&id=1' }, res)
    assertOk(calls[0][1] === 200 && calls[0][2] === 'audio/mpeg', 'stream 200 + 嗅探 audio/mpeg')
    assertOk(calls[1][0] === 'write' && calls[1][1] === 100, 'stream body 100 字节')
    assertOk(calls[2][0] === 'end', 'stream end')
  }
  {
    // bytes=0- + 200 + content-length → 改写 206
    const { res, calls } = fakeRes()
    await prefix.handler({ method: 'GET', url: '/dsh-music/stream?provider=netease&id=1', headers: { range: 'bytes=0-' } }, res)
    assertOk(calls[0][1] === 206 && calls[0][3] === 'bytes 0-99/100', 'bytes=0- 改写 206 content-range')
  }
  {
    // 上游 206 透传
    const { res, calls } = fakeRes()
    await prefix.handler({ method: 'GET', url: '/dsh-music/stream?provider=netease&id=1', headers: { range: 'bytes=10-29' } }, res)
    assertOk(calls[0][1] === 206 && calls[0][3] === 'bytes 10-29/100', '上游 206 透传')
    assertOk(calls[1][1] === 20, '206 body 20 字节')
  }
  {
    // 上游 200 忽略 Range → 宿主切片 206
    const { res, calls } = fakeRes()
    await prefix.handler({ method: 'GET', url: '/dsh-music/stream?provider=netease&id=1', headers: { range: 'bytes=5-9' } }, res)
    assertOk(calls[0][1] === 206 && calls[0][3] === 'bytes 5-99/100', '宿主切片 206 content-range')
    assertOk(calls.some((c) => c[0] === 'end'), '切片后 end')
  }
  {
    // 上游 416 → 透传
    const { res, calls } = fakeRes()
    await prefix.handler({ method: 'GET', url: '/dsh-music/stream?provider=netease&id=1', headers: { range: 'bytes=200-' } }, res)
    assertOk(calls[0][1] === 416, '上游 416 透传')
  }
  {
    // HEAD 无 body
    const { res, calls } = fakeRes()
    await prefix.handler({ method: 'HEAD', url: '/dsh-music/stream?provider=netease&id=1' }, res)
    assertOk(calls[0][1] === 200 && !calls.some((c) => c[0] === 'write'), 'HEAD 无 body')
  }
  {
    // NO_STREAM → 404（客户端回退本地）
    const { res, calls } = fakeRes()
    await prefix.handler({ method: 'GET', url: '/dsh-music/stream?provider=netease&id=dead' }, res)
    assertOk(calls[0][1] === 404 && calls[0][2] === 'application/json; charset=utf-8', 'NO_STREAM → 404 JSON')
  }
  {
    // 参数缺失 → 400
    const { res, calls } = fakeRes()
    await prefix.handler({ method: 'GET', url: '/dsh-music/stream?provider=netease' }, res)
    assertOk(calls[0][1] === 400, '缺 id → 400')
  }

  upstream.close()
  console.log(failures === 0 ? `\nALL PASS (failures: 0)` : `\nFAILURES: ${failures}`)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((err) => { console.error(err); process.exit(1) })