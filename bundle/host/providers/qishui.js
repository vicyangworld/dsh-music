/**
 * 0.8.25 汽水音乐（抖音旗下）只读客户端：抖音 passport 扫码登录 + 账号 + 「我收藏的」全部歌曲 + 公开歌曲页详情。
 *
 * 只读边界（与网易云 / QQ 音乐客户端同一口径）：
 *   只调用 passport 扫码（get_qrcode / check_qrconnect）、/luna/pc/me、我的歌单 / 我喜欢的音乐 / 收藏列表（只读）、/luna/h5/seo_track。
 *   绝不调用收藏 / 取消收藏 / 删除歌单等写接口；绝不读取 seo_track 响应里 track_player 的音频地址——音源仍只走 YouTube Music。
 * 登录态：只在服务端确认（status confirmed / 3 / success、logged_in、响应带 session_cookie）之后，cookie 里出现
 *   sessionid / sessionid_ss / uid_tt / uid_tt_ss 任一才算拿到登录态（按名字精确匹配；sid_tt / sid_guard 扫码前就可能存在，不算数）；
 *   接口 status_code 1000016（「登录状态已失效，请重新登录」）→ 401。
 * 二维码：passport 服务端下发的 PNG 里编的是 qrcode_index_url（bff-pc.qishui.com/ucenter_web/app/sdk-next?…&uc_sdk=scan-auth），
 *   这个页面已 HTTP 404（2026-10 起，Coda / MeloX 都记过）：抖音 App 扫它只会打开「无法访问页面」。
 *   所以二维码内容自己拼官方 PC 扫码路由 /light/invoke/scan_login?token=<passport token>&os=Windows&computer_name=…，
 *   由汽水音乐 App 的「扫一扫」识别成一次 PC 登录并弹确认；轮询仍用原始 passport token（两者不能混）。
 *   服务端 PNG 仍随响应带回，只作兜底。passport 请求逐字对齐桌面客户端（SDK 公共参数 + 设备身份 + x-ss-stub），
 *   设备身份进程内固定（passport 按设备做风控，每次换随机设备容易被限流 / 要求二次验证）。
 * 「我喜欢」列表：汽水里点 ♥ 收藏的歌进的是自动歌单「我喜欢的音乐」（/luna/pc/me/playlist 里 title 恰为「我喜欢的音乐」，
 *   type 1），曲目走 /luna/pc/playlist/detail（media_resources[].entity.track_wrapper.track，cursor 分页）；
 *   2026-12-07 真机实测：collection/mixed 三条路径对一个只点过 ♥ 的账号都只回空信封，所以它们退为兜底。
 *   空列表时服务端只回 {"status_info":{...}}（没有 mixed_collections 字段）→ 当空列表，不算失败。
 *   条目 item_types=playable 的歌曲载荷在不同接口里裹的层数不同（playable / track / media.track / entity.track_wrapper.track），统一拆开。
 * 签名：passport 对不带 a_bogus 的请求，扫码之后一律 error_code 7（到不了 confirmed）。有签名器（qishui-signer.js，本机 Chrome +
 *   官方 bdms.js）时出码 / 轮询都走它；没有或启动失败退回直连（能出码，但扫后可能被限流），对外用 signed 标记区分。
 * duration：毫秒（>1000 时按毫秒；更小当秒，对齐 libresoda track_duration_seconds）。
 */

import crypto from 'node:crypto'
import { fetchJson, httpError, readSetCookies, cleanText } from './common.js'

export const QISHUI_AID = '386088'
const PC_HOST = 'https://api.qishui.com'
const WEB_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
const PC_UA = 'LunaPC/3.3.0(359450208)'
const PASSPORT_NEXT = 'https://api.qishui.com'
/** passport 认客户端版本（版本不对时 get_qrcode 回 error_code 4031「当前版本过低」）：逐字对齐桌面客户端的 UA */
const PASSPORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) SodaMusic/3.2.1 Chrome/136.0.7103.59 Electron/36.4.0-rs.22.release.main.1 TTElectron/36.4.0-rs.22.release.main.1 Safari/537.36'
/** passport JS SDK 公共参数（与桌面端 / 网页端 SDK 发的一致；device_id / install_id 等运行时补） */
const PASSPORT_SDK = Object.freeze({
  passport_jssdk_version: '2.4.13', passport_jssdk_type: 'normal', is_from_ttaccountsdk: '1', aid: QISHUI_AID,
  language: 'zh', account_sdk_source: 'web', p_js_v: '2.4.13', p_js_t: 'pro', p_zt: '3.3.5', p_ver: '1.0.29',
  request_host: 'app%3A%2F%2Fresources', p_bd: '1.0.0.41', is_new_login: '1', is_from_iesaccountsaas: '1',
  device_platform: 'PC', version_code: '3.5.2',
})
/** 官方 PC 扫码路由：汽水音乐 App 认这个地址（普通浏览器打开会 302 到「请使用汽水音乐手机客户端扫码」） */
export const SCAN_LOGIN_URL = 'https://bff-pc.qishui.com/light/invoke/scan_login'
/** 手机确认框里显示的电脑名 */
export const COMPUTER_NAME = 'dsh-music'
/** 真正代表会话的 cookie（sid_tt / sid_guard 在扫码前就可能下发，不能当登录成功的依据） */
const LOGIN_COOKIE_NAMES = ['sessionid', 'sessionid_ss', 'uid_tt', 'uid_tt_ss']
const QR_TTL_MS = 6 * 60 * 1000
/** 客户端每 2 秒轮询一次；超过这个时间没人来问，就当作用户已经离开，顺手把签名用的 Chrome 关掉 */
const QR_IDLE_MS = 90 * 1000
const QR_MAX = 8
const PAGE_SIZE = 100
const MAX_PAGES = 60
/** 歌单详情最多翻 20 页（libresoda 同值） */
const PLAYLIST_MAX_PAGES = 20
/** 翻完的歌单缓存多久（清单 §3.17：往下翻页不重复请求） */
const PLAYLIST_CACHE_MS = 5 * 60 * 1000
/** 「我喜欢的音乐」自动歌单（title 恰为此，或 type 1 且标题含「喜欢」） */
const LIKED_PLAYLIST_TITLE = '我喜欢的音乐'

/** 收藏列表的三条路径：按顺序试，第一条拿到曲目的为准 */
const COLLECTION_ROUTES = Object.freeze([
  { path: '/luna/pc/me/collection/mixed', extra: {} },
  { path: '/luna/pc/user/collection/mixed', extra: { user_id: null } },
  { path: '/luna/me/collection/mixed', extra: {} },
])

function isObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v)
}

/** 播放地址允许的媒体域（照面板 seo-playback.js：字节系 CDN）。 */
const MEDIA_HOST_SUFFIXES = ['douyinvod.com', 'douyinpic.com', 'douyin.com', 'zjcdn.com', 'byteimg.com']

function mediaUrlAllowed(raw) {
  try {
    const parsed = new URL(String(raw || ''))
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
    const host = parsed.hostname.toLowerCase()
    return MEDIA_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith('.' + suffix))
  } catch {
    return false
  }
}

/**
 * seo_track 响应 → 播放源（照面板 parseQishuiSeoPlayback）：track_player.video_model → video_list[] →
 * main_url（媒体域白名单）→ 跳过加密项 → 按 wanted 档过滤 → bitrate 降序取首。
 * 返回 { url, quality, preview?, clipStartMs? } 或 null。
 */
export function parseSeoPlayback(body, requestedQuality = 'high', nowTs = Date.now()) {
  const player = body && typeof body === 'object' ? body.track_player || null : null
  if (player === null) return null
  let model = player.video_model
  if (typeof model === 'string') {
    try { model = JSON.parse(model) } catch { return null }
  }
  const list = model && Array.isArray(model.video_list) ? model.video_list : []
  const candidates = []
  for (const item of list) {
    if (item === null || typeof item !== 'object') continue
    const url = typeof item.main_url === 'string' ? item.main_url : ''
    if (url === '' || !mediaUrlAllowed(url)) continue
    const crypt = item.encrypt_info || {}
    if (crypt.encrypt || crypt.spade_a || item.PlayAuth || Number(item.Encrypt || 0) > 0) continue
    const sourceQuality = item.video_meta && item.video_meta.quality
    const quality = sourceQuality === 'medium' ? 'standard' : 'high'
    candidates.push({ url, quality, bitrate: Number(item.video_meta && item.video_meta.bitrate) || 0 })
  }
  if (candidates.length === 0) return null
  const wanted = requestedQuality === 'standard' ? 'standard' : 'high'
  const tier = candidates.filter((candidate) => candidate.quality === wanted)
  const pool = tier.length > 0 ? tier : candidates
  pool.sort((a, b) => b.bitrate - a.bitrate)
  const best = pool[0]
  const track = body.seo_track && body.seo_track.track ? body.seo_track.track : null
  const audition = track && track.audition_info ? track.audition_info : null
  const auditionMs = audition ? Number(audition.duration_ms) || 0 : 0
  const preview = auditionMs > 0
  const clipStartMs = audition ? Number(audition.start_ms) || 0 : 0
  const expireAtSec = Number(player.expire_at) || 0
  const expiresAt = expireAtSec > 0 ? expireAtSec * 1000 : 0
  return {
    url: best.url,
    quality: best.quality,
    fetchedAt: nowTs,
    ...(expiresAt > nowTs ? { expiresAt } : {}),
    ...(preview ? { preview: true } : {}),
    ...(preview && clipStartMs > 0 ? { clipStartMs } : {}),
  }
}

/** 对象 → query 串；数组值用重复 key（item_types=a&item_types=b）；null/undefined 跳过，空串保留（首页 cursor="") */
export function toQuery(params) {
  const sp = new URLSearchParams()
  for (const [key, value] of Object.entries(params || {})) {
    if (value == null) continue
    for (const one of Array.isArray(value) ? value : [value]) {
      if (one != null) sp.append(key, String(one))
    }
  }
  return sp.toString()
}

function toForm(params) {
  return toQuery(params)
}

/** cookie 里是否有会话（sessionid / sessionid_ss / uid_tt / uid_tt_ss 任一非空，名字精确匹配） */
export function hasLoginState(cookie) {
  return cookiePairs(cookie).some(([name, value]) => LOGIN_COOKIE_NAMES.includes(name) && value !== '')
}

/**
 * 二维码里编的地址：从 qrcode_index_url 里取扫码 token，拼官方 PC 扫码路由。
 * 取不到 token → ''（调用方退回服务端 PNG）。token 里的 + 要转成 %2B（表单式解析会把它吃成空格）。
 */
export function buildScanUrl(indexUrl, fallbackToken = '', computerName = COMPUTER_NAME) {
  let token = ''
  try {
    token = new URL(String(indexUrl || '')).searchParams.get('token') || ''
  } catch {
    token = ''
  }
  token = String(token || fallbackToken || '').trim()
  if (!token) return ''
  const sp = new URLSearchParams()
  sp.set('token', token)
  sp.set('os', 'Windows')
  if (computerName) sp.set('computer_name', computerName)
  return `${SCAN_LOGIN_URL}?${sp.toString().replace(/\+/g, '%20')}`
}

/** 十几位十进制随机数字：passport 的 device_id(19) / install_id(15) 就长这样 */
export function randomDigits(length, rng = Math.random) {
  let value = String(Math.floor(rng() * 10))
  while (value.length < length) value += String(Math.floor(rng() * 10))
  return value
}

/** passport 设备身份：一个进程一套（不落盘——它不是账号凭据，只是让每次出码别都像一台新电脑） */
export function createPassportIdentity(rng = Math.random) {
  return Object.freeze({
    deviceId: randomDigits(19, rng), installId: randomDigits(15, rng),
    verifyPortraitId: `${crypto.randomUUID()}.login`,
  })
}

/** passport 每次请求都带的公共参数（设备身份补齐） */
export function passportParams(identity, extra = {}) {
  const traceId = crypto.randomBytes(2).toString('hex')
  return {
    ...PASSPORT_SDK,
    biz_trace_id: traceId,
    device_id: identity.deviceId, install_id: identity.installId, did: identity.deviceId, iid: identity.installId,
    ...extra,
  }
}

/** passport 请求头；POST 另带 x-ss-stub = 请求体 MD5 大写（挡空体 / 重放，不是签名） */
export function passportHeaders(identity, traceId, cookie = '', formBody = null) {
  const hex16 = crypto.randomBytes(8).toString('hex')
  const headers = {
    Accept: 'application/json, text/javascript', 'User-Agent': PASSPORT_UA,
    'x-tt-passport-verify-portrait': identity.verifyPortraitId, 'x-tt-passport-trace-id': String(traceId || ''),
    'x-tt-trace-id': `00-${crypto.randomBytes(16).toString('hex')}-${hex16}-01`,
  }
  if (cookie) headers.Cookie = cookie
  if (formBody != null) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded'
    headers['x-ss-stub'] = crypto.createHash('md5').update(String(formBody)).digest('hex').toUpperCase()
  }
  return headers
}

/** "a=1; b=2" → [[name, value]]，值里允许带 = */
function cookiePairs(cookie) {
  const out = []
  for (const pair of String(cookie || '').split(';')) {
    const p = pair.trim()
    const i = p.indexOf('=')
    if (i <= 0) continue
    out.push([p.slice(0, i).trim(), p.slice(i + 1).trim()])
  }
  return out
}

/** 合并 cookie：后者覆盖同名前者，保持出现顺序 */
export function mergeCookies(cookie, pairs) {
  const jar = new Map()
  for (const [k, v] of cookiePairs(cookie)) jar.set(k, v)
  for (const pair of Array.isArray(pairs) ? pairs : []) {
    for (const [k, v] of cookiePairs(pair)) jar.set(k, v)
  }
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
}

/** 从响应的 Set-Cookie 里取 name=value 对（丢掉 Path / Domain / Expires 等属性） */
function setCookiePairs(res) {
  const out = []
  for (const line of readSetCookies(res)) {
    const pair = String(line).split(';')[0].trim()
    if (pair.includes('=')) out.push(pair)
  }
  return out
}

/** 毫秒 → 毫秒；秒（≤1000）→ 毫秒；无效 → null */
export function toDurationMs(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return null
  return n > 1000 ? Math.round(n) : Math.round(n * 1000)
}

/** 收藏条目 → 歌曲载荷：playable / track / media.track / entity.track_wrapper.track 各种包裹统一拆到最里层带 name 的歌曲对象 */
export function unwrapTrack(node, depth = 0) {
  if (!isObj(node) || depth > 6) return null
  if (node.name && (Array.isArray(node.artists) || isObj(node.album) || node.duration != null)) return node
  for (const key of ['playable', 'track', 'media', 'entity', 'track_wrapper']) {
    if (isObj(node[key])) {
      const found = unwrapTrack(node[key], depth + 1)
      if (found) return found
    }
  }
  return null
}

/** 歌曲载荷 → 统一形如 { platformId, title, artist, album, durationMs, likedAt }（收藏接口没有可信的收藏时间，likedAt 为 null） */
export function normalizeTrack(payload) {
  const artistList = Array.isArray(payload.artists) ? payload.artists : []
  const artists = artistList
    .map((a) => cleanText(isObj(a) ? (a.name || (isObj(a.user_info) && a.user_info.nickname) || '') : String(a || ''), 120))
    .filter(Boolean)
  return {
    platformId: String(payload.id),
    title: cleanText(payload.name || payload.title, 300),
    artist: artists.join(' / '),
    album: isObj(payload.album) ? cleanText(payload.album.name, 200) : '',
    durationMs: toDurationMs(payload.duration != null ? payload.duration : payload.duration_ms),
    likedAt: null,
  }
}

/** status 字段可能是 "new"/"scanned"/"confirmed" 也可能是数字 1/2/3，统一成小写字符串 */
function statusText(value) {
  if (typeof value === 'string') return value.trim().toLowerCase()
  if (typeof value === 'number') return String(value)
  return ''
}

/** 一页收藏响应 → { list, total, next, more }；没有 mixed_collections 字段时当空列表 */
export function parseCollectionPage(json) {
  const list = Array.isArray(json && json.mixed_collections) ? json.mixed_collections
    : Array.isArray(json && json.playables) ? json.playables
      : Array.isArray(json && json.tracks) ? json.tracks : []
  const total = Number(json && json.total_num)
  const next = json ? (json.next_cursor != null ? json.next_cursor : json.cursor) : null
  const hasMore = json && json.has_more
  const more = hasMore === true || hasMore === 1
    || (hasMore == null && next != null && String(next) !== '' && list.length >= PAGE_SIZE)
  return { list, total: Number.isFinite(total) ? total : null, next: next != null && String(next) !== '' ? String(next) : null, more: !!more }
}

/** 我的歌单里挑「我喜欢的音乐」：title 恰为该名，否则 type 1 且标题含「喜欢」，否则 null */
export function pickLikedPlaylist(playlists) {
  const list = Array.isArray(playlists) ? playlists.filter(isObj) : []
  const titleOf = (p) => String(p.title || p.public_title || p.name || '').trim()
  return list.find((p) => titleOf(p) === LIKED_PLAYLIST_TITLE && p.id != null)
    || list.find((p) => Number(p.type) === 1 && /喜欢/.test(titleOf(p)) && p.id != null)
    || null
}

/** 封面字段 → 第一个 http(s) 地址或 null：{ urls:[…], uri? } 或字符串（协议相对 // 补 https:，域名前缀 + uri 自动拼 ~c5_300x300.jpg） */
export function coverOf(cover) {
  let s = ''
  let uri = ''
  if (isObj(cover)) {
    s = Array.isArray(cover.urls) && typeof cover.urls[0] === 'string' ? cover.urls[0] : ''
    uri = typeof cover.uri === 'string' ? cover.uri.trim() : ''
  } else if (typeof cover === 'string') {
    s = cover
  }
  s = s.trim()
  if (!s) return null
  if (s.startsWith('//')) s = 'https:' + s
  if (!/^https?:\/\//.test(s)) return null
  if (uri && s.endsWith('/') && !s.includes(uri)) {
    return `${s}${uri.replace(/^\/+/, '')}~c5_300x300.jpg`
  }
  return s
}

/** passport 响应的 data：{ error_code, data:{…} } 或直接平铺 */
function passportData(json) {
  return isObj(json && json.data) ? json.data : (json || {})
}

/** 一次不带 JSON 解析的请求（给 redirect 跳转用：要读 3xx 中间响应的 Set-Cookie，fetch 跟随跳转会丢掉） */
async function rawFetch(fetchImpl, url, init, timeoutMs) {
  const F = fetchImpl || globalThis.fetch
  if (typeof F !== 'function') throw httpError('当前运行环境没有 fetch', 500)
  try {
    return await F(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) })
  } catch (err) {
    if (err && err.name === 'TimeoutError') throw httpError('连接超时', 504)
    throw httpError(`网络请求失败：${err && err.message ? err.message : err}`, 502)
  }
}

/**
 * @param {{ fetchImpl?: Function, timeoutMs?: number, now?: () => number, identity?: { deviceId: string, installId: string, verifyPortraitId: string },
 *   signer?: { available: boolean, reason?: string, open: () => Promise<object> } | null, logger?: { warn?: Function, info?: Function } }} opts
 */
export function createQishui(opts = {}) {
  const fetchImpl = opts.fetchImpl
  const timeoutMs = opts.timeoutMs || 15000
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now()
  const logger = opts.logger || null
  const signer = opts.signer && typeof opts.signer.open === 'function' ? opts.signer : null
  /** passport 设备身份：调用方可注入（测试），否则本进程固定一套 */
  const identity = opts.identity || createPassportIdentity()
  /** 二维码会话：token → { createdAt, cookie(get_qrcode 下发的 passport_csrf_token 等), isFrontier, lastPollAt, channel } */
  const sessions = new Map()
  /** 翻完的歌单：playlistId → { at, meta, tracks } */
  const playlistCache = new Map()
  /** PC 端公共参数：设备身份在进程内固定（passport 按设备做风控，每次换随机设备容易被限流） */
  const deviceSeed = now()
  const pcParams = {
    aid: QISHUI_AID, app_name: 'luna_pc', region: 'cn', geo_region: 'cn', os_region: 'cn', sim_region: '',
    device_id: String(deviceSeed), cdid: '', iid: String(deviceSeed + 1),
    version_name: '3.3.0', version_code: '30030000', channel: 'official', build_mode: 'master', network_carrier: '',
    ac: 'wifi', tz_name: 'Asia/Shanghai', resolution: '', device_platform: 'windows', device_type: 'Windows',
    os_version: 'Windows 11', fp: String(deviceSeed),
  }
  const pcHeaders = {
    'User-Agent': PC_UA, 'Content-Type': 'application/json; charset=utf-8',
    'x-luna-background-type': 'foreground', 'x-luna-is-background-req': '0', 'x-luna-is-local-user': '1',
  }

  /** PC 端 GET（带登录态）；status_code 1000016 → 401 */
  async function pcGet(path, extra, cookie) {
    const url = `${PC_HOST}${path}?${toQuery({ ...pcParams, ...extra })}`
    let json
    try {
      json = (await fetchJson(url, { method: 'GET', headers: { ...pcHeaders, Cookie: cookie } }, fetchImpl, timeoutMs)).json
    } catch (err) {
      throw httpError(`汽水音乐请求失败：${err && err.message ? err.message : err}`, err && err.status === 504 ? 504 : 502)
    }
    if (!isObj(json)) throw httpError('汽水音乐接口返回了非 JSON 内容（可能被风控或网络劫持）', 502)
    assertLoggedIn(json)
    return json
  }

  /** PC 端 POST（带登录态）；status_code 1000016 → 401 */
  async function pcPost(path, body, extra, cookie) {
    const url = `${PC_HOST}${path}?${toQuery({ ...pcParams, ...extra })}`
    let json
    try {
      json = (await fetchJson(url, {
        method: 'POST',
        headers: { ...pcHeaders, Cookie: cookie },
        body: JSON.stringify(body || {}),
      }, fetchImpl, timeoutMs)).json
    } catch (err) {
      throw httpError(`汽水音乐请求失败：${err && err.message ? err.message : err}`, err && err.status === 504 ? 504 : 502)
    }
    if (!isObj(json)) throw httpError('汽水音乐接口返回了非 JSON 内容（可能被风控或网络劫持）', 502)
    assertLoggedIn(json)
    return json
  }

  /** status_code 1000016 → 401；其他非 0 且没有任何数据字段 → 502（空收藏的信封没有 status_code，不算错） */
  function assertLoggedIn(json) {
    const code = Number(json.status_code)
    const msg = String((json.status_info && json.status_info.status_msg) || '')
    if (code === 1000016 || /登录状态已失效|未登录|not\s*login/i.test(msg)) {
      throw httpError('汽水音乐登录已失效，请重新扫码登录', 401, { code })
    }
    const failed = Number.isFinite(code) && code !== 0
    if (failed && json.mixed_collections === undefined && json.my_info === undefined && json.playlists === undefined && json.items === undefined && json.status_code !== 0) {
      throw httpError(`汽水音乐接口返回错误（${msg || `status_code ${code}`}）`, 502, { code })
    }
  }

  function pruneSessions() {
    for (const [token, s] of sessions) {
      if (now() - s.createdAt > QR_TTL_MS) closeSession(s), sessions.delete(token)
    }
    while (sessions.size >= QR_MAX) {
      const oldest = sessions.keys().next().value
      closeSession(sessions.get(oldest))
      sessions.delete(oldest)
    }
  }

  /** 关掉会话背后的一次性资源（签名用的 Chrome）；直连会话没有 */
  function closeSession(session) {
    try {
      session.channel.signer?.close?.()
    } catch {
      // 关闭失败不影响
    }
    session.channel.signer = null
  }

  /**
   * 生成二维码 → { key(passport token), url(二维码里编的官方 PC 扫码路由), png(服务端原图，兜底), expiresIn(秒), hint, signed }
   * 轮询用 key；二维码内容用 url（服务端 PNG 里编的 sdk-next 页面已 404，不能用）。
   * 有签名器时走签名通道（扫码后才能到 confirmed）；签名器打不开 → 退回直连并记一行日志。
   */
  async function qrCreate() {
    pruneSessions()
    let created
    let channel = { kind: 'direct', signer: null }
    let signed = false
    if (signer && signer.available) {
      try {
        const opened = await signer.open()
        try {
          const resp = await opened.request({ method: 'GET', path: '/passport/web/get_qrcode/', params: { next: PASSPORT_NEXT, need_logo: 'false', need_short_url: 'false' } })
          created = passportFromResponse(resp.json)
        } catch (err) {
          opened.close()
          throw err
        }
        channel = { kind: 'signed', signer: opened }
        signed = true
      } catch (err) {
        logger?.warn?.(`dsh-music: 汽水签名通道不可用，退回直连：${err && err.message ? err.message : err}`)
      }
    }
    if (!created) {
      const params = passportParams(identity, { next: PASSPORT_NEXT, need_logo: 'false', need_short_url: 'false' })
      const url = `${PC_HOST}/passport/web/get_qrcode/?${toQuery(params)}`
      let json, res
      try {
        ({ json, res } = await fetchJson(url, { method: 'GET', headers: passportHeaders(identity, params.biz_trace_id) }, fetchImpl, timeoutMs))
      } catch (err) {
        throw httpError(`汽水二维码获取失败：${err && err.message ? err.message : err}`, err && err.status === 504 ? 504 : 502)
      }
      created = passportFromResponse(json, res)
      // 这次响应下发的 passport_csrf_token 等：查扫码状态时必须带回，才算同一台设备上的同一次登录
      channel.cookie = mergeCookies('', setCookiePairs(res))
    }
    const data = created.data
    const token = typeof data.token === 'string' ? data.token.trim() : ''
    const png = typeof data.qrcode === 'string' && data.qrcode.startsWith('data:image/') ? data.qrcode : ''
    if (!token) throw httpError(`汽水二维码获取失败（${cleanText(data.description || data.message || (created.json && created.json.message), 120) || '响应里没有 token'}）`, 502)
    const scanUrl = buildScanUrl(data.qrcode_index_url, token, channel.signer ? channel.signer.device.computerName : COMPUTER_NAME)
    if (!scanUrl && !png) {
      closeSession({ channel })
      throw httpError('汽水二维码获取失败（响应里没有扫码地址）', 502)
    }
    const expireMs = Number(data.expire_time) * 1000
    sessions.set(token, { createdAt: now(), lastPollAt: now(), isFrontier: data.is_frontier === true || data.is_frontier === 'true', channel })
    return {
      key: token, url: scanUrl, png, signed,
      expiresIn: Number.isFinite(expireMs) && expireMs > now() ? Math.round((expireMs - now()) / 1000) : 300,
      hint: parseCopywriting(data.copywriting),
    }
  }

  /** 服务端文案 copywriting 是一段 JSON 字串：{"desc":"…请使用[color=red]「抖音 APP」[/]扫码验证…"} → 去掉标记 */
  function parseCopywriting(raw) {
    let desc = ''
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
      desc = isObj(parsed) ? String(parsed.desc || parsed.text || '') : String(raw || '')
    } catch {
      desc = String(raw || '')
    }
    return cleanText(desc.replace(/\[\/?(?:\w+(?:=[^\]]*)?)?\]/g, ''), 200)
  }

  /** passport 响应归一：{ json, res? } → { json, data, cookie(本次 Set-Cookie 合并到 session cookie 上) } */
  function passportFromResponse(json, res, cookie = '') {
    const data = passportData(json)
    return { json, data, cookie: res ? mergeCookies(cookie, setCookiePairs(res)) : cookie }
  }

  /** 查一次扫码状态（签名通道走页面里签名后的 XHR；直连走 fetch）→ { json, res, cookie } */
  async function checkQrConnect(session, key) {
    const body = toForm({
      need_logo: 'false', need_short_url: 'false', is_frontier: session.isFrontier ? 'true' : 'false',
      token: String(key), is_new_login: '1', next: PASSPORT_NEXT,
    })
    if (session.channel.signer) {
      const r = await session.channel.signer.request({ method: 'POST', path: '/passport/web/check_qrconnect/', params: {}, body: {
        need_logo: 'false', need_short_url: 'false', is_frontier: session.isFrontier ? 'true' : 'false',
        token: String(key), is_new_login: '1', next: PASSPORT_NEXT,
      } })
      return { json: r.json, res: null, cookie: await session.channel.signer.cookies() }
    }
    const params = passportParams(identity)
    let json, res
    try {
      ({ json, res } = await fetchJson(`${PC_HOST}/passport/web/check_qrconnect/?${toQuery(params)}`, {
        method: 'POST',
        headers: passportHeaders(identity, params.biz_trace_id, session.channel.cookie, body),
        body,
      }, fetchImpl, timeoutMs))
    } catch (err) {
      throw httpError(`汽水扫码状态查询失败：${err && err.message ? err.message : err}`, err && err.status === 504 ? 504 : 502)
    }
    session.channel.cookie = mergeCookies(session.channel.cookie, setCookiePairs(res))
    return { json, res, cookie: session.channel.cookie }
  }

  /** 查扫码状态 → { code:803, cookie } | { code:800|801|802|804, message }（code 语义与网易云一致） */
  async function qrPoll(key) {
    const session = sessions.get(String(key || ''))
    if (!session) return { code: 800, message: '二维码会话已失效，请重新生成' }
    if (now() - session.createdAt > QR_TTL_MS) {
      sessions.delete(String(key))
      closeSession(session)
      return { code: 800, message: '汽水二维码已过期，请重新生成' }
    }
    // 太久没人来问（用户收起了面板 / 关了页面）：把签名用的 Chrome 关掉，下次再来按过期处理
    if (now() - session.lastPollAt > QR_IDLE_MS) {
      sessions.delete(String(key))
      closeSession(session)
      return { code: 800, message: '汽水二维码已过期，请重新生成' }
    }
    session.lastPollAt = now()
    let checked
    try {
      checked = await checkQrConnect(session, key)
    } catch (err) {
      // 签名通道临时坏了（Chrome 被关 / 超时）：不直接失败，把会话收掉让客户端重新生成
      if (session.channel.signer && err && err.status === 503) {
        sessions.delete(String(key))
        closeSession(session)
        return { code: 804, message: '签名通道中断，请重新生成二维码' }
      }
      throw err
    }
    const { json, res } = checked
    const payload = passportData(json)
    const raw = statusText(payload.status)
    const errorCode = Number(payload.error_code || 0)
    const description = cleanText(payload.description || payload.message || payload.status_msg || json.message, 200)
    // 只认服务端状态判断是否已确认；本地会话里有旧 cookie 不算（libresoda 踩过）
    const confirmed = ['3', 'confirmed', 'success'].includes(raw) || payload.logged_in === true || payload.session_cookie != null
    if (!confirmed) {
      if (errorCode === 2046) return { code: 802, message: '需要二次验证，请在手机上完成' }
      if (errorCode === 2 || ['expired', 'expire', 'timeout'].includes(raw)) {
        sessions.delete(String(key))
        closeSession(session)
        return { code: 800, message: description || '汽水二维码已过期，请重新生成' }
      }
      if (errorCode === 7) return { code: 801, message: session.channel.signer ? '汽水正在确认登录，请稍候' : '汽水服务端限流（未签名通道），请重新生成二维码' }
      if (errorCode !== 0 && !/访问太频繁|操作频繁/.test(description)) {
        sessions.delete(String(key))
        closeSession(session)
        return { code: 804, message: description || `汽水扫码失败（${errorCode}）` }
      }
      if (raw === 'scanned' || raw === '2') return { code: 802, message: '已扫码，请在手机上确认登录' }
      return { code: 801, message: '等待扫码' }
    }
    // 已确认：登录态在签名通道里是浏览器上下文的 cookie；直连通道可能在响应体、本次响应的 Set-Cookie，或要跟 redirect_url 再走一跳才下发
    const parts = []
    for (const k of ['session_cookie', 'cookie']) {
      for (const v of [payload[k], json[k]]) if (typeof v === 'string' && v.trim()) parts.push(v)
    }
    for (const k of ['sessionid', 'session_id']) {
      if (typeof payload[k] === 'string' && payload[k].trim()) parts.push(`sessionid=${payload[k].trim()}`)
      if (isObj(payload.auth) && typeof payload.auth[k] === 'string' && payload.auth[k].trim()) parts.push(`sessionid=${payload.auth[k].trim()}`)
    }
    let cookie = mergeCookies(checked.cookie, [...parts, ...(res ? setCookiePairs(res) : [])])
    const redirect = typeof payload.redirect_url === 'string' ? payload.redirect_url.trim() : ''
    if (!hasLoginState(cookie) && /^https:\/\/([\w-]+\.)*(qishui|douyin)\.com\//i.test(redirect)) {
      try {
        const hop = await rawFetch(fetchImpl, redirect, { headers: passportHeaders(identity, '', cookie) }, timeoutMs)
        cookie = mergeCookies(cookie, setCookiePairs(hop))
      } catch {
        // 这一跳拿不到就按没拿到登录态处理
      }
    }
    sessions.delete(String(key))
    closeSession(session)
    if (!hasLoginState(cookie)) return { code: 804, message: '扫码成功但没拿到登录凭据，请重新扫码' }
    return { code: 803, message: '登录成功', cookie }
  }

  /** 当前账号 → { uid, nickname, avatarUrl }（头像取 larger_avatar_url.urls[0]） */
  async function account(cookie) {
    const json = await pcGet('/luna/pc/me', {}, cookie)
    const root = isObj(json.data) ? json.data : json
    const info = isObj(root.my_info) ? root.my_info : isObj(root.user) ? root.user : root
    const uid = info && (info.id != null ? info.id : info.user_id != null ? info.user_id : info.uid)
    if (uid == null || String(uid).trim() === '') throw httpError('汽水音乐登录已失效，请重新扫码登录', 401)
    const avatar = isObj(info.larger_avatar_url) ? info.larger_avatar_url : isObj(info.avatar_url) ? info.avatar_url : null
    const avatarUrl = avatar && Array.isArray(avatar.urls) && typeof avatar.urls[0] === 'string' ? avatar.urls[0] : ''
    return {
      uid: cleanText(String(uid), 64),
      nickname: cleanText(info.nickname || info.public_name || info.name || info.douyin_id || '', 80) || '汽水音乐用户',
      avatarUrl,
    }
  }

  /** 顺着一条路径翻完所有页 → [{ platformId, title, artist, album, durationMs, likedAt }] */
  async function collectRoute(route, cookie) {
    const tracks = []
    const seen = new Set()
    let cursor = ''
    let total = null
    for (let page = 0; page < MAX_PAGES; page++) {
      const json = await pcGet(route.path, { ...route.extra, cursor, count: PAGE_SIZE, item_types: 'playable' }, cookie)
      const parsed = parseCollectionPage(json)
      if (total == null) total = parsed.total
      for (const item of parsed.list) {
        const payload = unwrapTrack(item)
        if (!payload || payload.id == null || String(payload.id).trim() === '') continue
        const id = String(payload.id)
        if (seen.has(id)) continue
        seen.add(id)
        tracks.push(normalizeTrack(payload))
      }
      if (!parsed.more || !parsed.next || parsed.next === cursor) break
      cursor = parsed.next
    }
    return { tracks, total }
  }

  /**
   * 一张歌单翻完 → { meta:{ id, name, coverUrl, trackCount }, tracks: [统一曲目…] }
   * /luna/pc/playlist/detail 按游标翻页（PLAYLIST_MAX_PAGES 页 × PAGE_SIZE 首封顶）。
   * 条目 type==='track'，歌曲在 entity.track_wrapper.track（也兼容 entity.track）；按 id 去重。
   */
  async function walkPlaylist(playlistId, cookie) {
    const tracks = []
    const seen = new Set()
    const seenCursors = new Set()
    let cursor = ''
    let meta = null
    for (let page = 0; page < PLAYLIST_MAX_PAGES; page++) {
      const json = await pcGet('/luna/pc/playlist/detail', { playlist_id: String(playlistId), cursor, count: PAGE_SIZE }, cookie)
      if (!meta) {
        const p = isObj(json.playlist) ? json.playlist : {}
        meta = {
          id: String(playlistId),
          name: cleanText(p.title || p.name, 100) || '歌单',
          coverUrl: coverOf(p.url_cover || p.cover),
          trackCount: Number(p.count_tracks ?? p.track_cnt) || null,
        }
      }
      const items = Array.isArray(json.media_resources) ? json.media_resources : []
      for (const item of items) {
        if (!isObj(item) || (item.type != null && item.type !== 'track')) continue
        const payload = unwrapTrack(item.entity && isObj(item.entity.track_wrapper) && isObj(item.entity.track_wrapper.track) ? item.entity.track_wrapper.track : item.entity || item)
        if (!payload || payload.id == null || String(payload.id).trim() === '') continue
        const id = String(payload.id)
        if (seen.has(id)) continue
        seen.add(id)
        tracks.push({ ...normalizeTrack(payload), coverUrl: coverOf(isObj(payload.album) ? payload.album.url_cover : null) })
      }
      const next = json.next_cursor != null && String(json.next_cursor).trim() !== '' ? String(json.next_cursor).trim() : ''
      if (!next || next === cursor || seenCursors.has(next)) break
      if (json.has_more !== true && json.has_more !== 1 && items.length < PAGE_SIZE) break
      seenCursors.add(next)
      cursor = next
    }
    return { meta: meta || { id: String(playlistId), name: '歌单', coverUrl: null, trackCount: null }, tracks }
  }

  /**
   * 「我喜欢的音乐」歌单的全部曲目（/luna/pc/playlist/detail，cursor 分页）→ [{ platformId, title, artist, album, durationMs, likedAt }]
   * 条目 type==='track'，歌曲在 entity.track_wrapper.track（也兼容 entity.track）；按 id 去重。
   */
  async function collectPlaylist(playlistId, cookie) {
    return (await walkPlaylist(playlistId, cookie)).tracks
  }

  /** 我的歌单（清单 §3.17）→ [{ id, name, coverUrl, trackCount, kind, creator, specialType }]
   * /luna/pc/me/playlist 一页 100 张（2026-12 实测：playlists + total_num，没有下一页游标）。
   * 汽水 PC 端只列自建的（含「抖音收藏的音乐」这类自动歌单），没有「收藏别人的歌单」这一组；
   * 「我喜欢的音乐」不进来，它有自己的页面。 */
  async function userPlaylists(cookie) {
    const json = await pcGet('/luna/pc/me/playlist', { cursor: '', count: PAGE_SIZE }, cookie)
    const list = (Array.isArray(json.playlists) ? json.playlists : []).filter(isObj)
    const liked = pickLikedPlaylist(list)
    return list
      .filter((p) => p.id != null && !(liked && String(p.id) === String(liked.id)))
      .map((p) => ({
        id: String(p.id),
        name: cleanText(p.title, 100) || '未命名歌单',
        coverUrl: coverOf(p.url_cover),
        trackCount: Number(p.count_tracks) || 0,
        kind: 'own',
        creator: cleanText(p.owner && p.owner.nickname, 64) || null,
        specialType: Number(p.type) || 0,
      }))
  }

  /**
   * 歌单一页曲目（清单 §3.17）→ { playlist:{ id, name, coverUrl, trackCount }, tracks, offset, more }
   * 详情接口是游标翻页、没有「从第几首开始」的参数：整张翻完再按 offset / limit 切一页；
   * 翻完的结果按歌单缓存 PLAYLIST_CACHE_MS，往下翻不重复请求。
   */
  async function playlistTracks(cookie, playlistId, { offset = 0, limit = 100 } = {}) {
    const pid = String(playlistId == null ? '' : playlistId).trim()
    if (!/^\d{1,30}$/.test(pid)) throw httpError('汽水音乐歌单 id 不合法', 400)
    const from = Math.max(0, Number(offset) || 0)
    const size = Math.max(1, Math.min(Number(limit) || 100, 100))
    const hit = playlistCache.get(pid)
    const full = hit && now() - hit.at < PLAYLIST_CACHE_MS ? hit : { ...await walkPlaylist(pid, cookie), at: now() }
    playlistCache.set(pid, full)
    const slice = full.tracks.slice(from, from + size)
    return {
      playlist: { ...full.meta, trackCount: full.meta.trackCount || full.tracks.length },
      tracks: slice,
      offset: from,
      more: from + slice.length < full.tracks.length,
    }
  }

  /**
   * 「我喜欢」全部歌曲 → { playlist:{ id, name, trackCount }, tracks, unavailable, path, source }
   * 汽水里点 ♥ 的歌进自动歌单「我喜欢的音乐」：先在我的歌单里找它并翻完 /luna/pc/playlist/detail（source:'playlist'）；
   * 找不到这个歌单再退回收藏列表三条路径（source:'collection'，拿不到数据时的老路径）；都拿不到时——有报错就抛，否则按空返回。
   */
  async function likedTracks(cookie, uid) {
    let playlistsError = null
    try {
      const mine = await pcGet('/luna/pc/me/playlist', { cursor: '', count: PAGE_SIZE }, cookie)
      const liked = pickLikedPlaylist(mine.playlists)
      if (liked) {
        const tracks = await collectPlaylist(liked.id, cookie)
        const count = Number(liked.count_tracks)
        return {
          playlist: { id: String(liked.id), name: cleanText(liked.title, 100) || LIKED_PLAYLIST_TITLE, trackCount: Number.isFinite(count) ? count : tracks.length },
          tracks, unavailable: 0, path: '/luna/pc/playlist/detail', source: 'playlist',
        }
      }
    } catch (err) {
      if (err && err.status === 401) throw err
      playlistsError = err
    }
    let firstError = playlistsError
    for (const route of COLLECTION_ROUTES) {
      const extra = { ...route.extra }
      if ('user_id' in extra) extra.user_id = uid == null ? '' : String(uid)
      if ('user_id' in extra && !extra.user_id) continue
      try {
        const out = await collectRoute({ path: route.path, extra }, cookie)
        if (out.tracks.length || out.total === 0) {
          return { playlist: { id: 'qishui-collected', name: '我收藏的音乐', trackCount: out.total != null ? out.total : out.tracks.length }, tracks: out.tracks, unavailable: 0, path: route.path, source: 'collection' }
        }
      } catch (err) {
        if (err && err.status === 401) throw err
        firstError = firstError || err
      }
    }
    if (firstError && playlistsError) throw firstError
    return { playlist: { id: 'qishui-collected', name: '我收藏的音乐', trackCount: 0 }, tracks: [], unavailable: 0, path: null, source: 'collection' }
  }

  /**
   * 公开歌曲页详情（不带登录态）：Map(id → { name, artists:[…], album, durationMs })；查不到的 id 不在 Map 里。
   * 只用 seo_track.track 的 歌名 / 歌手 / 专辑 / 时长 做核实，不碰 track_player 里的任何音频地址。
   */
  async function songDetails(ids) {
    const out = new Map()
    const list = [...new Set((Array.isArray(ids) ? ids : [ids]).map((v) => String(v == null ? '' : v).trim()).filter(Boolean))]
    await Promise.all(list.map(async (id) => {
      const url = `${PC_HOST}/luna/h5/seo_track?${toQuery({ aid: QISHUI_AID, track_id: id, device_platform: 'web' })}`
      try {
        const { json } = await fetchJson(url, { method: 'GET', headers: { 'User-Agent': WEB_UA } }, fetchImpl, timeoutMs)
        const t = isObj(json) && isObj(json.seo_track) && isObj(json.seo_track.track) ? json.seo_track.track : null
        if (!t || t.id == null) return
        out.set(id, {
          name: cleanText(t.name, 300),
          artists: (Array.isArray(t.artists) ? t.artists : []).map((a) => cleanText(isObj(a) ? a.name : String(a || ''), 120)).filter(Boolean),
          album: isObj(t.album) ? cleanText(t.album.name, 200) : '',
          durationMs: toDurationMs(t.duration),
        })
      } catch {
        // 单首查不到不影响其余
      }
    }))
    return out
  }

  /**
   * 歌曲播放地址（0.8.29 取流对齐）：同一 seo_track 接口的 track_player → { url, quality, preview, clipStartMs } 或 null。
   * 与面板 seo-playback.js 同口径：track_player.video_model（字符串则 JSON.parse）→ video_list[] →
   * main_url（媒体域白名单）→ 跳过 encrypt_info.encrypt / spade_a / PlayAuth / Encrypt>0 的加密项 →
   * quality = video_meta.quality==='medium' ? 'standard' : 'high' → 按 wanted 档过滤（无则全部）→ bitrate 降序取首；
   * audition_info.duration_ms>0 → preview:true + clipStartMs=start_ms。VIP 歌只给 30 秒试听（preview:true）。
   * 解析失败 / 无可用地址 → null（上层回退本地）。
   */
  async function stream(cookie, id, quality = 'high') {
    const rawId = String(id == null ? '' : id).trim()
    if (!/^\d{1,30}$/.test(rawId)) return null
    const url = `${PC_HOST}/luna/h5/seo_track?${toQuery({ aid: QISHUI_AID, track_id: rawId, device_platform: 'web' })}`
    let json
    try {
      json = (await fetchJson(url, { method: 'GET', headers: { 'User-Agent': WEB_UA } }, fetchImpl, timeoutMs)).json
    } catch {
      return null
    }
    return parseSeoPlayback(json, quality)
  }

  /** 没人再轮询的会话（用户收起面板 / 关掉页面）也要回收：每 30 秒扫一遍，空闲超过 QR_IDLE_MS 或已过期的直接关掉签名会话 */
  const sweeper = opts.sweepMs === 0 ? null : setInterval(() => {
    for (const [token, session] of sessions) {
      const idle = now() - session.lastPollAt
      if (idle > QR_IDLE_MS || now() - session.createdAt > QR_TTL_MS) {
        closeSession(session)
        sessions.delete(token)
      }
    }
  }, opts.sweepMs || 30000)
  if (sweeper && typeof sweeper.unref === 'function') sweeper.unref()

  /** 每日推荐歌曲（登录态）：POST /luna/pc/feed/song-tab → [{ platformId, title, artist, album, durationMs, coverUrl, reason }]。 */
  async function dailySongs(cookie, { count = 20 } = {}) {
    if (!cookie) throw httpError('汽水音乐未登录，请先扫码登录', 401)
    const limit = Math.max(1, Math.min(Number(count) || 20, 40))
    const json = await pcPost('/luna/pc/feed/song-tab', { is_first_request: true, count: limit }, {}, cookie)
    const items = Array.isArray(json.items) ? json.items : []
    const seen = new Set()
    const out = []
    for (const item of items) {
      if (!isObj(item)) continue
      const wrap = isObj(item.entity) && isObj(item.entity.track_wrapper) ? item.entity.track_wrapper : null
      const payload = unwrapTrack(wrap ? wrap.track : item)
      if (!payload || payload.id == null || String(payload.id).trim() === '') continue
      const id = String(payload.id)
      if (seen.has(id)) continue
      seen.add(id)
      const tr = normalizeTrack(payload)
      const coverUrl = coverOf(isObj(payload.album) ? (payload.album.url_cover || payload.album.cover) : null)
      const rawReason = (wrap && (wrap.reason || wrap.feed_reason || (isObj(wrap.reason_info) && wrap.reason_info.text)))
        || item.reason
        || ''
      out.push({
        platformId: tr.platformId,
        title: tr.title,
        artist: tr.artist,
        album: tr.album,
        durationMs: tr.durationMs,
        coverUrl,
        reason: cleanText(rawReason, 48) || null,
      })
      if (out.length >= limit) break
    }
    return out
  }

  function dispose() {
    if (sweeper) clearInterval(sweeper)
    for (const session of sessions.values()) closeSession(session)
    sessions.clear()
    playlistCache.clear()
  }

  return { qrCreate, qrPoll, account, likedTracks, songDetails, stream, userPlaylists, playlistTracks, dailySongs, dispose }
}
