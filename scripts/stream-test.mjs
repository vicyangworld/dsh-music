/**
 * dsh-music 取流测试（0.8.29，照面板 online/stream；§3.16 第 4 步补「断了带位置重签」）：node scripts/stream-test.mjs
 *
 * 不触网（假上游 http server + 假 provider）：
 *   - createStreamUrlCache：命中 / 过期删 / 空 url 不记 / drop
 *   - createStreamService：成功（写缓存）/ 缓存命中不打平台 / 无流 NO_STREAM / 未启用平台 /
 *     缺参数 BAD_REQUEST / 平台抛错也归 NO_STREAM / cookie 取自 accounts /
 *     拿不到整首的原因（region-restricted / need-vip / need-login）透传成 case
 *   - registerStreamRoutes：stream-info 200/404/400；stream 代理的
 *     200 透传+嗅探 / bytes=0-→206 改写 / 上游 206 透传 / 上游 200 宿主切片 206 /
 *     上游 416 透传 / HEAD 无 body / NO_STREAM 404 / 参数缺失 400 /
 *     上游 403 → 丢缓存重签再开（带 Range 不降档；整首第二次降一档；续不下去 502）/
 *     传到一半断了 / 给少了 / 卡住 → 带位置重签续传；重签回来不是同一个文件就不接
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import { createStreamUrlCache, createStreamService, registerStreamRoutes } from '../bundle/host/stream.js'

let failures = 0
const assertOk = (cond, msg, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${msg}`)
  if (!cond) {
    failures++
    if (detail !== undefined) console.log(`      实际: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
  }
}

/* ---------- 假上游 ---------- */
const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(97, 0x41)]) // 100 字节（老用例的 /a.mp3）
const SEQ = Buffer.alloc(100) // 100 字节，第 i 个字节的值就是 i（前 3 字节是 ID3，嗅探认得出来）
SEQ.write('ID3', 0, 'ascii')
for (let i = 3; i < SEQ.length; i++) SEQ[i] = i

const ctl = { refresh403: 0, lower403: 0 } // 用例自己拨的开关
const seenRanges = [] // 上游每次收到的「路径 + Range」
const stalled = new Set() // 故意不结束的响应，收尾时毁掉

const rangeStart = (range) => {
  const m = /^bytes=(\d+)-/.exec(String(range || ''))
  return m ? Number(m[1]) : 0
}
const send206 = (res, start, end, total, buf) => {
  res.writeHead(206, { 'content-type': 'audio/mpeg', 'content-range': `bytes ${start}-${end}/${total}`, 'content-length': String(end - start + 1) })
  res.end(buf.subarray(start, end + 1))
}
const forbidden = (res) => {
  res.writeHead(403, { 'content-type': 'text/plain' })
  res.end('forbidden')
}
/** 说好给到文件尾，写 n 字节就把连接毁掉（断流） */
const breakAfter = (res, start, n) => {
  res.writeHead(206, { 'content-type': 'audio/mpeg', 'content-range': `bytes ${start}-99/100`, 'content-length': String(100 - start) })
  res.write(SEQ.subarray(start, start + n))
  setTimeout(() => res.destroy(), 30)
}

function makeUpstream() {
  return http.createServer((req, res) => {
    const path = new URL(req.url, 'http://up').pathname
    const range = req.headers.range
    seenRanges.push(`${path} ${range || '-'}`)
    const start = rangeStart(range)

    /* —— 老用例：/a.mp3 —— */
    if (path === '/a.mp3') {
      if (range === 'bytes=10-29') return send206(res, 10, 29, 100, MP3)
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
      return
    }

    /* —— 地址过期 / 被限流 —— */
    if (path === '/refresh.mp3' && ctl.refresh403 > 0) {
      ctl.refresh403--
      return forbidden(res)
    }
    if (path === '/always403.mp3') return forbidden(res)
    if (path === '/lower.mp3' && ctl.lower403 > 0) {
      ctl.lower403--
      return forbidden(res)
    }

    /* —— 传到一半断了 —— */
    if (path === '/break.mp3' && start === 0) return breakAfter(res, 0, 40)
    if (path === '/alwaysbreak.mp3') {
      if (start < 80) return breakAfter(res, start, 20)
      setImmediate(() => res.destroy()) // 续传时连响应头都不给
      return
    }
    if (path === '/shortbreak.mp3' && range === 'bytes=10-29') {
      // 说好 20 字节，只给 15 字节就正常结束（给少了）
      res.writeHead(206, { 'content-type': 'audio/mpeg', 'content-range': 'bytes 10-29/100', 'content-length': '20' })
      res.end(SEQ.subarray(10, 25))
      return
    }
    if (path === '/shrink.mp3') {
      if (start === 0) return breakAfter(res, 0, 40)
      return send206(res, 40, 59, 60, Buffer.alloc(60, 0x55)) // 重签回来是另一个更短的文件
    }
    if (path === '/stall.mp3' && start === 0) {
      // 给了响应头和 30 字节，之后一直不给（卡住）
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': '100' })
      res.write(SEQ.subarray(0, 30))
      stalled.add(res)
      return
    }

    /* —— 默认：认 Range —— */
    if (range) return send206(res, start, 99, 100, SEQ)
    res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': '100' })
    res.end(SEQ)
  })
}

function fakeRes() {
  const calls = []
  const res = {
    writeHead: (s, h) => calls.push(['head', s, h && h['content-type'], h && h['content-range'], h && h['x-music-preview'], h && h['content-length']]),
    write: (b) => { calls.push(['write', b.length, b[0], b[b.length - 1]]); return true },
    end: (body) => calls.push(['end', body]),
    once: () => {}, removeListener: () => {},
    writableEnded: false, destroyed: false,
  }
  return { res, calls }
}
const writesOf = (calls) => calls.filter((c) => c[0] === 'write').map((c) => c.slice(1))
const endBody = (calls) => {
  const c = calls.find((x) => x[0] === 'end')
  return c && c[1] ? JSON.parse(c[1]) : null
}

function makeEnv(streamProvider, routeOpts = {}) {
  const providers = { netease: streamProvider }
  const accounts = { get: (p) => (p === 'netease' ? { cookie: 'CK' } : null) }
  const stream = createStreamService({ providers, accounts })
  const routes = []
  const webServer = { register: (r) => { routes.push(r); return () => {} } }
  const disposers = registerStreamRoutes(webServer, { stream, ...routeOpts })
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
    /* 平台自带的 expiresAt 比默认 TTL 短时提前过期（留 10s 余量）；已过期的直接不记 */
    const cache2 = createStreamUrlCache({ ttlMs: 240000, now: () => t })
    cache2.remember('p', '4', 'high', { url: 'u4', expiresAt: t + 30000 })
    assertOk(cache2.get('p', '4', 'high') !== null, 'expiresAt 未到前命中')
    t += 21000
    assertOk(cache2.get('p', '4', 'high') === null, '按 expiresAt - 10s 提前失效，不留将过期链接')
    cache2.remember('p', '5', 'high', { url: 'u5', expiresAt: t - 1 })
    assertOk(cache2.get('p', '5', 'high') === null, '已过期的 expiresAt 不入缓存')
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

  /* ---------- 服务层：别处解好的地址先记下（stream-find 的 YouTube 兜底） ---------- */
  {
    let calls = 0
    const streamProvider = { stream: async () => { calls++; return { url: 'http://x/again.mp3' } } }
    const { stream } = makeEnv(streamProvider)
    assertOk(stream.offer('netease', '9', { url: 'http://x/once.mp3', quality: 'high' }) === true, 'offer 收下地址')
    assertOk(stream.offer('netease', '8', null) === false && stream.offer('netease', '7', { url: '' }) === false, 'offer 空地址不收')
    let info = await stream.resolveStreamInfo('netease', '9')
    assertOk(info.ok === true && info.url === 'http://x/once.mp3' && calls === 0, '紧接着取流（不带音质 = 默认档）：用的是先记下的地址，不打平台')
    info = await stream.resolveStreamInfo('netease', '9', 'lossless')
    assertOk(info.ok === true && info.url === 'http://x/again.mp3' && calls === 1, '别的音质档不算这条：照常打平台')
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

  /* ---------- §3.16 第 4 步：拿不到整首时把原因带回来 ---------- */
  {
    let calls = 0
    const streamProvider = { stream: async () => { calls++; return { url: '', case: 'need-vip' } } }
    const { stream } = makeEnv(streamProvider)
    const info = await stream.resolveStreamInfo('netease', '254191', 'high')
    assertOk(info.ok === false && info.code === 'NO_STREAM' && info.case === 'need-vip', '会员歌拿不到 → case need-vip')
    assertOk(info.message === '这首歌是平台的会员歌曲，当前账号拿不到整首', 'case 带中文说明')
    await stream.resolveStreamInfo('netease', '254191', 'high')
    assertOk(calls === 2, '没地址的结果不进缓存（下次还问平台）')
  }
  {
    // provider 说得出原因就原样带回（四个已知 case）；说不清的一律当 no-audio
    const streamProvider = { stream: async (c, id) => ({ url: '', case: id }) }
    const { stream, exact, prefix } = makeEnv(streamProvider)
    for (const [id, expected] of [['region-restricted', 'region-restricted'], ['need-login', 'need-login'], ['186016', 'no-audio'], ['made-up', 'no-audio']]) {
      const info = await stream.resolveStreamInfo('netease', id, 'high')
      assertOk(info.ok === false && info.case === expected, `原因「${id}」→ case ${expected}`)
    }
    const a = fakeRes()
    await exact.handler({ url: '/dsh-music/stream-info?provider=netease&id=region-restricted' }, a.res)
    assertOk(a.calls[0][1] === 404 && endBody(a.calls).case === 'region-restricted', 'stream-info 404 的 JSON 里带 case')
    const b = fakeRes()
    await prefix.handler({ method: 'GET', url: '/dsh-music/stream?provider=netease&id=need-login' }, b.res)
    assertOk(b.calls[0][1] === 404 && endBody(b.calls).case === 'need-login' && endBody(b.calls).code === 'NO_STREAM', 'stream 404 的 JSON 里带 case')
  }

  /* ---------- 路由层（假上游） ---------- */
  const upstream = makeUpstream()
  await new Promise((r) => upstream.listen(0, r))
  const port = upstream.address().port
  const base = `http://127.0.0.1:${port}`
  const LEGACY = new Set(['1'])
  const resolveCalls = []
  const streamProvider = {
    stream: async (cookie, id, q) => {
      resolveCalls.push(`${id}@${q || 'high'}`)
      return id === 'dead' ? null : { url: base + (LEGACY.has(id) ? '/a.mp3' : '/' + id), quality: q || 'high' }
    },
  }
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
    // 上游 200 忽略 Range → 宿主切片 206（边收边丢，不整读进内存）
    const { res, calls } = fakeRes()
    await prefix.handler({ method: 'GET', url: '/dsh-music/stream?provider=netease&id=1', headers: { range: 'bytes=5-9' } }, res)
    assertOk(calls[0][1] === 206 && calls[0][3] === 'bytes 5-99/100' && calls[0][5] === '95', '宿主切片 206 content-range / content-length')
    assertOk(writesOf(calls).reduce((n, w) => n + w[0], 0) === 95 && calls.some((c) => c[0] === 'end'), '切片后 95 字节、end')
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

  /* ---------- §3.16 第 4 步：地址过期 / 被限流 → 重签再开 ---------- */
  const streamUrl = (id) => `/dsh-music/stream?provider=netease&id=${id}`
  const rangesOf = (id) => seenRanges.filter((r) => r.startsWith('/' + id + ' ')).map((r) => r.slice(id.length + 2))
  {
    // 第一次 403 → 丢缓存重新要地址，照原 Range 再开一次
    ctl.refresh403 = 1
    resolveCalls.length = 0
    seenRanges.length = 0
    const { res, calls } = fakeRes()
    await prefix.handler({ method: 'GET', url: streamUrl('refresh.mp3'), headers: { range: 'bytes=0-' } }, res)
    assertOk(resolveCalls.join() === 'refresh.mp3@high,refresh.mp3@high', '403 → 重新要地址（带 Range 不降档）')
    assertOk(rangesOf('refresh.mp3').join() === 'bytes=0-,bytes=0-', '重签后照原 Range 再开一次')
    assertOk(calls[0][1] === 206 && calls[0][3] === 'bytes 0-99/100', '重签成功 → 206')
    assertOk(writesOf(calls).reduce((n, w) => n + w[0], 0) === 100 && calls.filter((c) => c[0] === 'end').length === 1, '重签后整首 100 字节、只 end 一次')
  }
  {
    // 一直 403 + 带中途 Range（bytes=10-）→ 最多重签 2 次，不降档，最后 502
    resolveCalls.length = 0
    const { res, calls } = fakeRes()
    await prefix.handler({ method: 'GET', url: streamUrl('always403.mp3'), headers: { range: 'bytes=10-' } }, res)
    assertOk(resolveCalls.join() === 'always403.mp3@high,always403.mp3@high,always403.mp3@high', '一直 403：首次 + 最多 2 次重签，带中途 Range 不降档')
    const body = endBody(calls)
    assertOk(calls[0][1] === 502 && body.code === 'UPSTREAM_FAILED' && body.case === 'upstream', '续不下去 → 502 UPSTREAM_FAILED（case upstream）')
    assertOk(!calls.some((c) => c[0] === 'write'), '502 时不给音频字节')
  }
  {
    // 一直 403 + 浏览器首帧 Range: bytes=0-（尚未发出任何响应头）→ 视同整首请求，第二次重签允许降一档
    resolveCalls.length = 0
    const fresh0 = makeEnv(streamProvider)
    const { res, calls } = fakeRes()
    await fresh0.prefix.handler({ method: 'GET', url: streamUrl('always403.mp3'), headers: { range: 'bytes=0-' } }, res)
    assertOk(resolveCalls.join() === 'always403.mp3@high,always403.mp3@high,always403.mp3@standard', '浏览器首帧 bytes=0- 且未发头：第二次重签降一档', resolveCalls)
    assertOk(calls[0][1] === 502, '降档也拿不到 → 502')
  }
  {
    // 一直 403 + 整首请求 → 第一次重签换地址、第二次降一档，还不行 502
    resolveCalls.length = 0
    const fresh = makeEnv(streamProvider) // 上一条用例最后要到的地址还在缓存里：换干净的服务，首次才会去解析
    const { res, calls } = fakeRes()
    await fresh.prefix.handler({ method: 'GET', url: streamUrl('always403.mp3') }, res)
    assertOk(resolveCalls.join() === 'always403.mp3@high,always403.mp3@high,always403.mp3@standard', '整首请求：第二次重签降一档', resolveCalls)
    assertOk(calls[0][1] === 502, '整首也拿不到 → 502')
  }
  {
    // 403 两次、降档后拿到 → 整首正常给出去
    ctl.lower403 = 2
    resolveCalls.length = 0
    const { res, calls } = fakeRes()
    await prefix.handler({ method: 'GET', url: streamUrl('lower.mp3') }, res)
    assertOk(resolveCalls.join() === 'lower.mp3@high,lower.mp3@high,lower.mp3@standard', '降档重签：high → high → standard')
    assertOk(calls[0][1] === 200 && writesOf(calls).reduce((n, w) => n + w[0], 0) === 100, '降档后整首 100 字节')
  }

  /* ---------- §3.16 第 4 步：传到一半断了 → 带位置重签续传 ---------- */
  const env = makeEnv(streamProvider, { idleMs: 120 })
  {
    // 40 字节后连接被毁 → 重签，从第 40 字节接着要
    resolveCalls.length = 0
    seenRanges.length = 0
    const { res, calls } = fakeRes()
    await env.prefix.handler({ method: 'GET', url: streamUrl('break.mp3') }, res)
    assertOk(resolveCalls.join() === 'break.mp3@high,break.mp3@high', '断流 → 重新要地址（同音质）')
    assertOk(rangesOf('break.mp3').join() === '-,bytes=40-', '续传请求带位置 Range: bytes=40-')
    assertOk(calls[0][1] === 206 && calls[0][3] === 'bytes 0-99/100', '响应头只发一次')
    assertOk(JSON.stringify(writesOf(calls)) === JSON.stringify([[40, 73, 39], [60, 40, 99]]), '前 40 字节 + 续上的后 60 字节，首尾相接', writesOf(calls))
    assertOk(calls.filter((c) => c[0] === 'end').length === 1, '只 end 一次')
  }
  {
    // 带 Range 的请求说好 20 字节只给 15 → 从第 25 字节续，补足到第 29 字节为止
    resolveCalls.length = 0
    seenRanges.length = 0
    const { res, calls } = fakeRes()
    await env.prefix.handler({ method: 'GET', url: streamUrl('shortbreak.mp3'), headers: { range: 'bytes=10-29' } }, res)
    assertOk(rangesOf('shortbreak.mp3').join() === 'bytes=10-29,bytes=25-', '给少了 → Range: bytes=25-', rangesOf('shortbreak.mp3'))
    assertOk(calls[0][1] === 206 && calls[0][3] === 'bytes 10-29/100', '范围请求的响应头不变')
    assertOk(JSON.stringify(writesOf(calls)) === JSON.stringify([[15, 10, 24], [5, 25, 29]]), '15 字节 + 补上 5 字节，到第 29 字节为止', writesOf(calls))
  }
  {
    // 重签回来不是同一个文件（总长变了）→ 不接，直接结束
    resolveCalls.length = 0
    const { res, calls } = fakeRes()
    await env.prefix.handler({ method: 'GET', url: streamUrl('shrink.mp3') }, res)
    assertOk(resolveCalls.length === 2 && JSON.stringify(writesOf(calls)) === JSON.stringify([[40, 73, 39]]), '换了文件就不往后接', { n: resolveCalls.length, w: writesOf(calls) })
    assertOk(calls.filter((c) => c[0] === 'end').length === 1, '不接的时候也 end')
  }
  {
    // 一直断 → 首次 + 2 次重签后收手
    resolveCalls.length = 0
    const { res, calls } = fakeRes()
    await env.prefix.handler({ method: 'GET', url: streamUrl('alwaysbreak.mp3') }, res)
    assertOk(resolveCalls.length === 3, '一直断：最多重签 2 次')
    assertOk(JSON.stringify(writesOf(calls)) === JSON.stringify([[20, 73, 19], [20, 20, 39], [20, 40, 59]]) && calls.filter((c) => c[0] === 'end').length === 1, '每次续上都往前走、最后 end 一次', writesOf(calls))
  }
  {
    // 给了 30 字节后卡住（空闲超时）→ 视同断流，从第 30 字节续
    resolveCalls.length = 0
    seenRanges.length = 0
    const { res, calls } = fakeRes()
    await env.prefix.handler({ method: 'GET', url: streamUrl('stall.mp3') }, res)
    assertOk(rangesOf('stall.mp3').join() === '-,bytes=30-', '卡住 → Range: bytes=30-')
    assertOk(calls[0][1] === 200 && calls[0][5] === '100', '整首的响应头不变')
    assertOk(JSON.stringify(writesOf(calls)) === JSON.stringify([[30, 73, 29], [70, 30, 99]]), '30 字节 + 续上的 70 字节', writesOf(calls))
  }
  {
    // 客户端已经走了 → 不重签
    resolveCalls.length = 0
    const gone = makeEnv(streamProvider, { idleMs: 120 }) // break.mp3 的地址上面已经缓存：干净的服务才会去解析
    const { res, calls } = fakeRes()
    const rawWrite = res.write
    res.write = (b) => { rawWrite(b); res.destroyed = true; return true }
    await gone.prefix.handler({ method: 'GET', url: streamUrl('break.mp3') }, res)
    assertOk(resolveCalls.length === 1 && writesOf(calls).length === 1, '客户端走了就不重签', { n: resolveCalls.length, w: writesOf(calls).length })
  }

  for (const r of stalled) r.destroy()
  if (typeof upstream.closeAllConnections === 'function') upstream.closeAllConnections()
  upstream.close()
  console.log(failures === 0 ? `\nALL PASS (failures: 0)` : `\nFAILURES: ${failures}`)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((err) => { console.error(err); process.exit(1) })
