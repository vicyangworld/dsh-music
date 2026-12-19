/* dsh-music · Apple Music 书签「桥接窗口」的本机监听器（原型）。
 *
 * 为什么要自己开一个端口：书签脚本在 music.apple.com 页面里跑，而
 *  ① Apple 页面的 CSP（connect-src 只放行 *.apple.com）拦掉页内发往 127.0.0.1 的 fetch；
 *  ② DSH 自己的 webServer 对一切跨站请求（sec-fetch-site: cross-site / 外站 Origin）一律 403，匿名路由也一样；
 *  只有「顶层导航」和「下载」不受限。所以书签不再下载文件，而是 window.open 一个本机桥页（顶层导航），
 *  桥页加载后向 opener 报 ready，书签把整份导出用 postMessage 交给桥页（postMessage 不是网络请求，两层拦截都管不到），
 *  桥页再同源 POST 回本监听器——走与手动「导入文件」完全相同的 appleSync.run('file')，结果回显在桥页上并回执给书签。
 *
 * 安全边界：
 *  - 只绑回环地址（默认 127.0.0.1:43178，config.appleBridgePort 可改；端口被占 → status.enabled=false，书签回退下载模式）；
 *  - GET 桥页必须带与本机导出令牌一致的 ?token=；桥页 CSP 极严（default-src 'none'，只放行内联脚本 / 样式与同源 fetch）；
 *  - 桥页只接受 event.origin ∈ allowedOrigins（默认 https://music.apple.com）且 event.source === window.opener 且 token 一致的消息；
 *  - POST /ingest 要 Host 头对得上（防 DNS 重绑定）、Origin 等于本桥自己的来源、sec-fetch-site 不是 cross-site、体内 token 一致；
 *    体上限 48 MB（超限 413 且不销毁 socket）；除此之外一律 404。
 *  - 不读 cookie、不碰 token（与书签脚本同一套静态断言）；服务器 unref，不让它拖住进程退出。 */
import { createServer } from 'node:http'

export const DEFAULT_BRIDGE_PORT = 43178
export const BRIDGE_PATH = '/dsh-music/apple-bridge'
export const BRIDGE_INGEST_PATH = '/dsh-music/apple-bridge/ingest'
const DEFAULT_ALLOWED_ORIGINS = ['https://music.apple.com']
const DEFAULT_MAX_BYTES = 48 * 1024 * 1024

const httpError = (message, status = 400, extra) => Object.assign(new Error(message), { status, ...(extra || {}) })

/** 令牌比较不走短路：长度不同直接 false，否则全串比完（时序侧信道在这里无足轻重，但便宜）。 */
export function safeEqual(a, b) {
  const x = String(a || ''), y = String(b || '')
  if (x.length !== y.length) return false
  let diff = 0
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i)
  return diff === 0
}

/** JSON 嵌进 <script> 时把 `<` `>` 转成 \u003c \u003e，杜绝 `</script>` / `<!--` 提前收尾。 */
const jsonForScript = (value) => JSON.stringify(value).replace(/[<>]/g, (c) => (c === '<' ? '\\u003c' : '\\u003e'))

/** 桥页 HTML。常量经 TOKEN / ALLOWED / INGEST 注入；脚本只做「报 ready → 收 payload → 同源 POST → 回执 → 自关」。 */
export function bridgePageHtml({ token, allowedOrigins, ingestPath }) {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>dsh-music · Apple Music</title>
<style>
html,body{margin:0;height:100%;background:#0f0f11;color:#f2f2f7;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,"PingFang SC","Microsoft YaHei",sans-serif}
body{display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box}
main{box-sizing:border-box;width:100%;max-width:460px;padding:22px 24px;border-radius:16px;background:rgba(28,28,30,.96);box-shadow:0 18px 48px rgba(0,0,0,.5)}
h1{margin:0 0 10px;font-size:16px;font-weight:600;letter-spacing:.01em}
p{margin:6px 0 0;word-break:break-word}
.dim{color:#98989f;font-size:13px}
.ok{color:#30d158}.bad{color:#ff9f0a}
button{margin-top:16px;padding:6px 14px;border-radius:8px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:#f2f2f7;font:inherit;cursor:pointer}
</style></head>
<body><main>
<h1>dsh-music · Apple Music</h1>
<p id="s" role="status">正在等待 music.apple.com 页面回传…</p>
<p id="d" class="dim"></p>
<button id="b" hidden>关闭此页</button>
</main>
<script>
(function () {
  var TOKEN = ${jsonForScript(token)};
  var ALLOWED = ${jsonForScript(allowedOrigins)};
  var INGEST = ${jsonForScript(ingestPath)};
  var s = document.getElementById('s'), d = document.getElementById('d'), b = document.getElementById('b');
  var opener = window.opener, openerOrigin = null, done = false;
  function say(text, extra, cls) { s.textContent = text; s.className = cls || ''; d.textContent = extra || '' }
  function reply(message) { if (!opener || !openerOrigin) return; try { opener.postMessage(Object.assign({ dshMusicBridge: 1 }, message), openerOrigin) } catch (e) { /* 页面已关 */ } }
  function closeSoon() { setTimeout(function () { try { window.close() } catch (e) { /* ignore */ } b.hidden = false }, 1500) }
  b.onclick = function () { window.close() }
  if (!opener) { say('请从 music.apple.com 页面上的 dsh-music 书签打开本页（直接打开没有数据可收）。', '', 'bad'); return }
  for (var i = 0; i < ALLOWED.length; i++) { try { opener.postMessage({ dshMusicBridge: 1, ready: true }, ALLOWED[i]) } catch (e) { /* ignore */ } }
  window.addEventListener('message', function (ev) {
    if (done) return
    if (ALLOWED.indexOf(ev.origin) === -1 || ev.source !== opener) return
    var m = ev.data
    if (!m || m.dshMusicBridge !== 1 || m.token !== TOKEN) return
    openerOrigin = ev.origin
    if (m.type === 'progress') { say(m.text || '正在读取…'); return }
    if (m.type === 'abort') { done = true; say('页面端取消了本次同步。', '', 'bad'); closeSoon(); return }
    if (m.type === 'payload') { run(m.payload); }
  })
  function summary(payload) {
    var fav = payload && payload.favorites, pl = (payload && payload.playlists) || []
    return (fav ? fav.count + ' 首收藏' : '') + (pl.length ? (fav ? '，' : '') + pl.length + ' 个歌单' : '')
  }
  function run(payload) {
    say('正在交给 dsh-music…', summary(payload))
    fetch(INGEST, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j } }, function () { return { ok: r.ok, j: null } }) })
      .then(function (r) {
        done = true
        var j = r.j || {}
        if (r.ok && j.ok) {
          var res = j.result || {}, pl = res.playlists || null
          say('已同步到 dsh-music：' + (res.total != null ? res.total + ' 首收藏' : '') + (pl ? (res.total != null ? '，' : '') + pl.synced + ' 个歌单' : ''), res.added ? '新增 ' + res.added + ' 首' : '没有新歌', 'ok')
          reply({ type: 'result', ok: true, result: res })
          closeSoon()
        } else {
          say('dsh-music 没能导入：' + (j.error || ('HTTP ' + (r.status || ''))), (j.errors && j.errors.length) ? j.errors.map(function (e) { return e.message || e }).join('；') : '', 'bad')
          reply({ type: 'result', ok: false, error: j.error || 'HTTP error', code: j.code || null, errors: j.errors || null, rejected: j.rejected || null })
          b.hidden = false
        }
      })
      .catch(function (err) { done = true; say('连不上 dsh-music：' + (err && err.message || err), '', 'bad'); reply({ type: 'result', ok: false, error: String(err && err.message || err) }); b.hidden = false })
  }
})();
</script></body></html>`
}

/** 读请求体到上限为止：超限立刻 reject（路由回 413），剩余字节读走丢掉、连接正常收尾——不 destroy socket（客户端会只看到 EPIPE）。 */
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0, overflowed = false
    const chunks = []
    req.on('data', (c) => {
      if (overflowed) return
      size += c.length
      if (size > limit) { overflowed = true; chunks.length = 0; reject(httpError('请求体过大', 413)); return }
      chunks.push(c)
    })
    req.on('end', () => { if (!overflowed) resolve(Buffer.concat(chunks).toString('utf8')) })
    req.on('error', (err) => { if (!overflowed) reject(err) })
  })
}

/**
 * @param {{ appleSync: { exportToken: Function, run: Function }, logger?: { warn?: Function, info?: Function },
 *           port?: number, host?: string, allowedOrigins?: string[], maxBytes?: number }} params
 *   port 0 = 系统分配（测试用）；appleSync 需要 exportToken() 与 run('file', { files })。
 */
export function createAppleBridge(params) {
  const { appleSync, logger } = params
  if (!appleSync) throw new Error('createAppleBridge 需要 appleSync')
  const port = Number.isInteger(params.port) ? params.port : DEFAULT_BRIDGE_PORT
  const host = params.host || '127.0.0.1'
  const allowedOrigins = [...new Set(Array.isArray(params.allowedOrigins) && params.allowedOrigins.length ? params.allowedOrigins : DEFAULT_ALLOWED_ORIGINS)]
  const maxBytes = Number.isFinite(params.maxBytes) ? params.maxBytes : DEFAULT_MAX_BYTES
  const warn = (msg) => logger?.warn?.(msg)
  const info = (msg) => logger?.info?.(msg)
  let server = null
  let starting = null
  let state = 'stopped' // stopped | listening | error
  let lastError = null
  let actualPort = port

  const token = () => (typeof appleSync.exportToken === 'function' ? String(appleSync.exportToken() || '') : '')
  const ownOrigin = () => 'http://' + host + ':' + actualPort

  function status() {
    const enabled = state === 'listening'
    return { enabled, port: enabled ? actualPort : null, host, url: enabled ? ownOrigin() + BRIDGE_PATH : null, error: state === 'error' ? lastError : null }
  }
  /** 书签里要嵌的桥页地址（带令牌）；没在听就是 null。 */
  function pageUrl() {
    const st = status()
    const t = token()
    return st.enabled && t ? st.url + '?token=' + encodeURIComponent(t) : null
  }

  const send = (res, status, headers, body) => {
    if (res.headersSent) { res.end(); return }
    res.writeHead(status, { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', ...headers })
    res.end(body)
  }
  const text = (res, status, body) => send(res, status, { 'content-type': 'text/plain; charset=utf-8', 'content-length': Buffer.byteLength(body) }, body)
  const json = (res, status, value) => { const body = JSON.stringify(value); send(res, status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) }, body) }

  async function ingest(req, res) {
    try {
      const body = await readBody(req, maxBytes)
      let msg = null
      try { msg = JSON.parse(body) } catch { throw httpError('JSON 解析失败', 400) }
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) throw httpError('JSON 解析失败', 400)
      if (!token() || !safeEqual(msg.token, token())) throw httpError('令牌不符', 403, { code: 'ETOKEN' })
      const name = 'apple-music-bridge-' + new Date().toISOString().slice(0, 10) + '.dsh-music.json'
      const result = await appleSync.run('file', { files: [{ name, content: body }] })
      json(res, 200, { ok: true, result })
    } catch (err) {
      const st = err && err.status ? err.status : 500
      if (st >= 500) warn(`dsh-music: apple-bridge ingest error: ${(err && err.stack) || err}`)
      const extra = err && (err.errors || err.rejected) ? { errors: err.errors || [], rejected: err.rejected || [] } : {}
      json(res, st, { ok: false, error: (err && err.message) || '内部错误', code: (err && err.code) || null, ...extra })
    }
  }

  /** 路由：GET 桥页（要令牌）· POST ingest（同源）· 其余 404。Host 头必须是自己（防 DNS 重绑定）。 */
  function handler(req, res) {
    let url
    try { url = new URL(req.url || '/', ownOrigin()) } catch { return text(res, 400, 'bad request') }
    const hostHeader = String(req.headers.host || '').toLowerCase()
    if (hostHeader !== (host + ':' + actualPort).toLowerCase()) return text(res, 403, 'forbidden')
    if (req.method === 'GET' && url.pathname === BRIDGE_PATH) {
      if (!token() || !safeEqual(url.searchParams.get('token') || '', token())) return text(res, 403, 'forbidden')
      const html = bridgePageHtml({ token: token(), allowedOrigins, ingestPath: BRIDGE_INGEST_PATH })
      return send(res, 200, {
        'content-type': 'text/html; charset=utf-8', 'content-length': Buffer.byteLength(html),
        'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      }, html)
    }
    if (req.method === 'POST' && url.pathname === BRIDGE_INGEST_PATH) {
      const origin = req.headers.origin ? String(req.headers.origin).replace(/\/+$/, '') : ''
      if (origin !== ownOrigin()) return json(res, 403, { ok: false, error: '来源不被允许：' + (origin || '(无 Origin)'), code: 'EORIGIN' })
      const site = String(req.headers['sec-fetch-site'] || '')
      if (site && site !== 'same-origin' && site !== 'none') return json(res, 403, { ok: false, error: '跨站请求被拒绝', code: 'EORIGIN' })
      return ingest(req, res)
    }
    if (req.method === 'OPTIONS') return send(res, 204, { allow: 'GET, POST' }, undefined)
    return text(res, 404, 'not found')
  }

  function start() {
    if (server) return Promise.resolve(status())
    if (starting) return starting
    starting = new Promise((resolve) => {
      const srv = createServer(handler)
      srv.unref?.()
      const onListenError = (err) => {
        if (server) return
        state = 'error'
        lastError = (err && (err.code || err.message)) || 'error'
        warn(`dsh-music: Apple Music 桥接端口 ${host}:${port} 监听失败（${lastError}）：书签将回退下载模式（config.appleBridgePort 可改端口）`)
        resolve(status())
      }
      srv.once('error', onListenError)
      srv.listen(port, host, () => {
        server = srv
        actualPort = srv.address().port
        state = 'listening'
        lastError = null
        srv.removeListener('error', onListenError)
        srv.on('error', (err) => warn(`dsh-music: Apple Music 桥接监听出错: ${(err && err.message) || err}`))
        info(`dsh-music: Apple Music 桥接已监听 ${ownOrigin()}${BRIDGE_PATH}`)
        resolve(status())
      })
    })
    return starting
  }

  async function stop() {
    const srv = server
    server = null
    starting = null
    if (state === 'listening') state = 'stopped'
    if (!srv) return
    await new Promise((resolve) => {
      let timer = null
      const done = () => { clearTimeout(timer); resolve() }
      srv.close(done)
      if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections()
      timer = setTimeout(done, 1500) /* 兜底：有连接赖着不走也不卡住停用 */
      timer.unref?.()
    })
  }

  return { start, stop, status, pageUrl, get listening() { return state === 'listening' }, get port() { return actualPort }, allowedOrigins }
}
