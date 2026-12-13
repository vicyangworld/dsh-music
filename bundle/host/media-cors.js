/** 媒体路由的跨源读数（响度均衡要用）：
 * 桌面版的面板页跑在 dsh-app://app，音频却由宿主的 127.0.0.1 回环源供给——是跨源。
 * `<audio>` 不带 crossorigin 时照样能放；但要把它接进 Web Audio（响度均衡）就得带
 * `crossorigin="anonymous"`，这时浏览器按 CORS 办：响应没有 Access-Control-Allow-Origin 就判失败，
 * 带 Range 的请求还会先发一个 OPTIONS 预检。
 *
 * 所以三条媒体路由（/dsh-music/audio、/dsh-music/preview、/dsh-music/stream）在入口调一次 mediaCors(req, res)：
 *   - 请求没带 Origin（同源页面、curl、不带 crossorigin 的 `<audio>`）→ 返回 false，一个头都不加，响应与从前逐字节相同；
 *   - 带了 Origin 的 OPTIONS（预检）→ 直接答 204，返回 true，路由不要再往下走（不碰磁盘、不碰上游）；
 *   - 带了 Origin 的其它方法 → 返回 false，路由照常处理；
 *   - 来源是自己人（见 allowedMediaOrigin）时，预检与普通响应补上：
 *       Access-Control-Allow-Origin: <那个来源，原样回>
 *       Access-Control-Expose-Headers: …          （让页面读得到 Content-Range / Accept-Ranges / Content-Length）
 *       Vary: Origin                              （按来源不同给不同的头，别让缓存混用）
 *     别的来源一个跨源头都不给：浏览器自己会拦下读取。这三条路由不查登录，用户电脑上随便哪个网页
 *     都能向 127.0.0.1 发请求——要是写成 `*`，人家就能借用户的账号把在线流的字节读走；
 *     本机曲库的歌也一样。所以只认 DSH 自己的页面，不对外人开放读数。
 *     头是包在 writeHead 上补的：路由里 200 / 206 / 416 / 404 都写成 `res.writeHead(status, headers)`，
 *     透传上游时头也在 writeHead 的参数里——包一层才能每条出口都覆盖到，也免得与上游自带的同名头重复。 */

const EXPOSE_HEADERS = 'Content-Range, Accept-Ranges, Content-Length'
const ALLOW_METHODS = 'GET, HEAD, OPTIONS'
/** 预检放行的请求头：Chromium 的媒体与探测会带的就这些 */
const ALLOW_HEADERS = 'Range, If-Range, Content-Type, Accept, Accept-Language, Cache-Control, Pragma'
/** 桌面版自己的协议：页面跑在 dsh-app://app */
export const APP_SCHEME = 'dsh-app'

export function isMediaCorsRequest(req) {
  return !!(req && req.headers && req.headers.origin)
}

/**
 * 这个 Origin 是不是 DSH 自己的页面？是就原样返回它（回 Access-Control-Allow-Origin 用），不是返回 null。
 *   - dsh-app://…   桌面版的面板页（Electron 里注册成标准、安全、支持 CORS 的协议，来源是 dsh-app://app）
 *   - http(s)://回环地址   浏览器里打开的网页版：页面和音频都在本机（127.0.0.1 / localhost / [::1] / *.localhost，
 *                    端口可以不同——比如开发服务器另开一个口）
 *   别的一律不放行（包括 `null` 这种来历不明的来源）。只看来源字面的主机名，不看它解析到哪——
 *   一个解析到 127.0.0.1 的外网域名不算自己人。
 * @param {string} origin 请求头 Origin 的值
 * @returns {string | null}
 */
export function allowedMediaOrigin(origin) {
  if (typeof origin !== 'string') return null
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)$/i.exec(origin)
  if (!m) return null /* 不是「协议://主机[:端口]」这么干净的一个来源（带了路径、或者根本不是来源） */
  if (m[1].toLowerCase() === APP_SCHEME) return origin
  if (!/^https?$/i.test(m[1])) return null
  let url
  try { url = new URL(origin) } catch { return null }
  if (url.host !== m[2]) return null /* 默认端口、大小写这类写法浏览器不会发；不是它自己序列化出来的来源就不认 */
  return isLoopbackHostname(url.hostname) ? origin : null
}

/** 主机名是不是回环地址（localhost / *.localhost / 127.x.x.x / [::1]）。 */
export function isLoopbackHostname(hostname) {
  const host = String(hostname || '').toLowerCase()
  return host === 'localhost' || host === '[::1]' || host.endsWith('.localhost') || /^127(\.\d{1,3}){3}$/.test(host)
}

/** 三条匿名媒体路由（与 routes.js / preview.js / stream.js 注册的一致）。 */
export const MEDIA_PATHS = ['/dsh-music/audio', '/dsh-music/preview', '/dsh-music/stream']
const MEDIA_METHODS = ['GET', 'HEAD', 'OPTIONS']

function authHeader(request, name) {
  const headers = request.headers
  if (headers instanceof Headers) return headers.get(name) ?? undefined
  const value = headers?.[name] ?? headers?.[Object.keys(headers || {}).find((k) => k.toLowerCase() === name)]
  return typeof value === 'string' ? value : undefined
}

/** Host 头的主机是不是本机回环，或者正是宿主自己监听的那个地址（host:port，不分大小写）。 */
function hostIsOurs(hostHeader, origin) {
  let url
  try { url = new URL(`http://${hostHeader}`) } catch { return false }
  if (url.host.toLowerCase() !== hostHeader.toLowerCase() && url.hostname.toLowerCase() !== hostHeader.toLowerCase()) return false /* 带了路径、用户名这类不是纯主机的东西 */
  if (isLoopbackHostname(url.hostname)) return true
  try { return typeof origin === 'string' && origin ? new URL(origin).host.toLowerCase() === hostHeader.toLowerCase() : false } catch { return false }
}

/**
 * 宿主的「浏览器信任栅栏」（webserver/authorize）对匿名媒体路由的放行规则。
 *
 * 背景：DSH 0.3 的 webserver 给每条路由套一道栅栏——Host 必须是本机、Sec-Fetch-Site 不能是 cross-site、
 * 带了 Origin 就必须等于本监听的 http(s) 地址。桌面版的面板页跑在 dsh-app://app，<audio> 却直连
 * 127.0.0.1 的回环源（为了拖进度条）：这个请求在浏览器看来就是 cross-site，响度均衡带 crossorigin 时
 * 还会带 Origin: dsh-app://app——两条都撞栅栏，回 403，播放器报「网络或平台那边出了问题」。
 * 所以插件自己先接一手，只对三条匿名媒体路由、只放「自己人」：
 *   - Host 仍是本机回环或宿主自己的监听地址（DNS 重绑定的防线照旧）；
 *   - 带 Origin 的必须是 DSH 自己的页面（allowedMediaOrigin：dsh-app://… 或回环 http(s)）；
 *   - 不带 Origin 但被标成 cross-site 的，只认 <audio> / <video> 这类媒体目标——别的（图片、框架、no-cors fetch）仍交回宿主栅栏去拒；
 *   - 方法只认 GET / HEAD / OPTIONS。
 * 其余一律返回 undefined，宿主自己的监听器照常裁决。读数权限不变：Access-Control-Allow-Origin 还是只给 allowedMediaOrigin 的来源。
 * @param {{ headers: Headers | Record<string, string>, method?: string, url: URL }} request 宿主交给 webserver/authorize 的请求事实
 * @param {'anonymous' | 'required' | 'deny'} policy 这条路由的认证策略
 * @param {{ origin?: string | null }} deps origin = 宿主的回环源（webServer.getOrigin()），还没监听就不传
 * @returns {{ kind: 'allow' } | undefined}
 */
export function authorizeMediaRequest(request, policy, { origin } = {}) {
  if (policy !== 'anonymous' || !request?.url || !request.headers) return undefined
  const path = request.url.pathname
  if (!MEDIA_PATHS.some((p) => path === p || path.startsWith(`${p}/`))) return undefined
  const method = String(request.method || 'GET').toUpperCase()
  if (!MEDIA_METHODS.includes(method)) return undefined
  const hostHeader = authHeader(request, 'host')
  if (!hostHeader || !hostIsOurs(hostHeader, origin)) return undefined
  const originHeader = authHeader(request, 'origin')
  if (originHeader !== undefined) return allowedMediaOrigin(originHeader) ? { kind: 'allow' } : undefined
  if (authHeader(request, 'sec-fetch-site') === 'cross-site') {
    const dest = String(authHeader(request, 'sec-fetch-dest') || '').toLowerCase()
    if (dest !== 'audio' && dest !== 'video') return undefined
  }
  return { kind: 'allow' }
}

/** 把响应头对象里某个头（不分大小写）摘出来；返回 [值, 实际用的键名]，没有就是 [undefined, undefined]。 */
function pickHeader(headers, lowerName) {
  if (!headers) return [undefined, undefined]
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lowerName) return [headers[key], key]
  }
  return [undefined, undefined]
}

/** 给一组「将要写出去的响应头」补上跨源三件套；res 只用来读事先 setHeader 过的 Vary。 */
function withCorsHeaders(headers, res, origin) {
  const out = { ...(headers || {}) }
  let priorVary = pickHeader(out, 'vary')[0]
  if (priorVary === undefined && typeof res.getHeader === 'function') priorVary = res.getHeader('Vary')
  for (const name of ['access-control-allow-origin', 'access-control-expose-headers', 'vary']) {
    const key = pickHeader(out, name)[1]
    if (key !== undefined) delete out[key]
  }
  out['Access-Control-Allow-Origin'] = origin
  out['Access-Control-Expose-Headers'] = EXPOSE_HEADERS
  const vary = priorVary === undefined || priorVary === null ? '' : String(priorVary)
  out.Vary = vary === '' ? 'Origin' : vary.toLowerCase().includes('origin') ? vary : `${vary}, Origin`
  return out
}

/**
 * 媒体路由入口调用一次。返回 true = 预检已答完（204），调用方直接 return；返回 false = 照常处理。
 * @param {IncomingMessage} req
 * @param {ServerResponse} res
 * @returns {boolean}
 */
export function mediaCors(req, res) {
  if (!isMediaCorsRequest(req)) return false
  const origin = allowedMediaOrigin(req.headers.origin)
  if (req.method === 'OPTIONS') {
    const headers = origin
      ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': ALLOW_METHODS, 'Access-Control-Allow-Headers': ALLOW_HEADERS, 'Access-Control-Max-Age': '3600', Vary: 'Origin' }
      : { Vary: 'Origin' } /* 外人来的预检：不碰磁盘、不碰上游，也不放行（没有 Allow-Origin，浏览器自己会拦下） */
    /* 浏览器要是问了「能不能再往本机里发」（Private Network Access 预检），自己人可以 */
    if (origin && req.headers['access-control-request-private-network'] === 'true') headers['Access-Control-Allow-Private-Network'] = 'true'
    res.writeHead(204, headers)
    res.end()
    return true
  }
  if (!origin) return false
  const writeHead = res.writeHead.bind(res)
  res.writeHead = (status, a, b) => {
    if (typeof a === 'string') writeHead(status, a, withCorsHeaders(b, res, origin))
    else writeHead(status, withCorsHeaders(a, res, origin))
  }
  return false
}
