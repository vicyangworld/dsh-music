/**
 * 网易云音乐（只读）客户端：扫码登录 + 「我喜欢的音乐」歌单 + 公开「新歌榜」（无需登录）。
 *
 * - 非官方接口（与开源 NeteaseCloudMusicApi 同源），只读：不写账号、不拉音源。
 * - 两种通道：plain `/api/...`（表单直传）与 weapi（AES-128-CBC ×2 + 原始 RSA）。
 *   接口层两种都试，哪个先返回 code 200 用哪个；都失败时把“未登录”优先抛成 401。
 * - 零外部依赖：仅 node: 内置模块。
 */
import { constants, createCipheriv, createPublicKey, publicEncrypt, randomBytes } from 'node:crypto'
import { cleanText, fetchJson, httpError, parseCookie, readSetCookies } from './common.js'

export const NETEASE_ORIGIN = 'https://music.163.com'
/** 网易云「新歌榜」官方歌单 id（公开，无需登录） */
export const NETEASE_NEW_SONG_CHART = '3779629'
export const NETEASE_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 Edg/124.0.0.0'

const PRESET_KEY = '0CoJUm6Qyw8W8jud'
const IV = '0102030405060708'
const BASE62 = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
const PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDgtQn2JZ34ZC28NWYpAUd98iZ37BUrX/aKzmFbt7clFSs6sXqHauqKWqdtLkF2KexO40H1YTX8z2lSgBBOAxLsvaklV8k4cBFK9snQXE9/DDaFt6Rr7iVZMldczhC0JNgTz+SHXT6CBHuX3e9SdB1Ua44oncaTWz7OBGLbCiK45wIDAQAB
-----END PUBLIC KEY-----`

// 与官方 Web 端 weapi 相同：AES-CBC(PKCS7) 两次，第二次用 16 位随机 base62 key；
// 再把 key 反序后用 1024bit 公钥做“无填充”RSA（即直接 modPow），服务端用私钥还原。
function aesCbc(text, key) {
  const cipher = createCipheriv('aes-128-cbc', Buffer.from(key, 'utf8'), Buffer.from(IV, 'utf8'))
  return Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]).toString('base64')
}

export function rsaRaw(input) {
  const key = createPublicKey(PUBLIC_KEY_PEM)
  const size = Math.ceil((key.asymmetricKeyDetails?.modulusLength || 1024) / 8)
  const buf = Buffer.alloc(size, 0)
  Buffer.from(input, 'utf8').copy(buf, size - Buffer.byteLength(input))
  return publicEncrypt({ key, padding: constants.RSA_NO_PADDING }, buf).toString('hex')
}

export function randomSecretKey() {
  const bytes = randomBytes(16)
  let secretKey = ''
  for (let i = 0; i < 16; i++) secretKey += BASE62[bytes[i] % 62]
  return secretKey
}

/** secretKey 可注入（测试解密用）；生产路径随机。 */
export function weapiEncrypt(object, secretKey = randomSecretKey()) {
  const text = JSON.stringify(object)
  return {
    params: aesCbc(aesCbc(text, PRESET_KEY), secretKey),
    encSecKey: rsaRaw(secretKey.split('').reverse().join('')),
  }
}

function describe(j) {
  if (!j) return '无响应'
  if (j.code === 'ERR') return j.message
  const msg = j.message || j.msg || ''
  return `code ${j.code}${msg ? ' ' + msg : ''}`
}

function isNotLogin(j) {
  const c = Number(j && j.code)
  return c === 301 || c === 302
}

/** 网易云频率限流码（405 / 406「操作频繁」）：撞上后不该立刻切通道再打一次，否则放大风控（-460 cheating 表示 plain 需走 weapi，不在此列）。 */
function isRateLimited(j) {
  const c = Number(j && j.code)
  return c === 405 || c === 406
}

export function createNetease({ fetchImpl, timeoutMs = 15000, logger } = {}) {
  const baseCookie = {
    __remember_me: 'true',
    os: 'pc',
    appver: '3.0.18.203152',
    osver: 'Microsoft-Windows-10-Professional-build-22631-64bit',
    channel: 'netease',
    versioncode: '140',
  }

  function cookieHeader(cookie) {
    const pairs = { ...baseCookie, ...parseCookie(typeof cookie === 'string' ? cookie : '') }
    return Object.entries(pairs)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ')
  }

  async function post(path, form, cookie) {
    const { json, res } = await fetchJson(
      NETEASE_ORIGIN + path,
      {
        method: 'POST',
        headers: {
          'User-Agent': NETEASE_UA,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: '*/*',
          Referer: NETEASE_ORIGIN + '/',
          Origin: NETEASE_ORIGIN,
          Cookie: cookieHeader(cookie),
        },
        body: new URLSearchParams(form).toString(),
      },
      fetchImpl,
      timeoutMs,
    )
    return { json, res }
  }

  /** plain 通道：表单直传 */
  async function plain(path, params, cookie) {
    const { json } = await post(path, params, cookie)
    return json
  }

  /** weapi 通道：加密表单（/api/x → /weapi/x） */
  async function weapi(path, params, cookie) {
    const csrf = parseCookie(typeof cookie === 'string' ? cookie : '').__csrf || ''
    const { json } = await post('/weapi/' + path.replace(/^\/api\//, ''), weapiEncrypt({ ...params, csrf_token: csrf }), cookie)
    return json
  }

  async function either(what, path, params, cookie) {
    let first = null
    try {
      first = await plain(path, params, cookie)
      if (first && Number(first.code) === 200) return first
    } catch (err) {
      first = { code: 'ERR', message: err.message }
    }
    if (isRateLimited(first)) {
      throw httpError(`${what}被风控限流（${describe(first)}）`, 429, { code: first.code, rateLimited: true })
    }
    let second = null
    try {
      second = await weapi(path, params, cookie)
      if (second && Number(second.code) === 200) return second
    } catch (err) {
      second = { code: 'ERR', message: err.message }
    }
    if (isRateLimited(second)) {
      throw httpError(`${what}被风控限流（${describe(second)}）`, 429, { code: second.code, rateLimited: true })
    }
    if (isNotLogin(first) || isNotLogin(second)) {
      throw httpError('网易云登录已失效，请重新扫码登录', 401, { code: isNotLogin(first) ? first.code : second.code })
    }
    throw httpError(`${what}失败（${describe(first)}；${describe(second)}）`, 502)
  }

  /** 生成扫码登录 key；二维码内容由客户端本地渲染 */
  async function qrKey() {
    const j = await plain('/api/login/qrcode/unikey', { type: '3', noToken: 'true' })
    if (!j || Number(j.code) !== 200 || !j.unikey) throw httpError(`获取网易云登录二维码失败（${describe(j)}）`, 502)
    return {
      key: String(j.unikey),
      url: `${NETEASE_ORIGIN}/login?codekey=${encodeURIComponent(j.unikey)}`,
    }
  }

  /** 轮询扫码状态：801 等待扫码 / 802 待确认 / 803 成功（附 cookie）/ 800 过期 */
  async function qrPoll(key) {
    const { json, res } = await post('/api/login/qrcode/client/login', { key, type: '3', noToken: 'true' })
    const code = Number(json && json.code)
    if (code === 803) {
      const jar = {}
      for (const line of readSetCookies(res)) {
        const m = /^([^=]+)=([^;]*)/.exec(line.trim())
        if (m) jar[m[1].trim()] = m[2]
      }
      if (!jar.MUSIC_U) throw httpError('扫码成功但未拿到登录凭据，请重新扫码', 502)
      const cookie = ['MUSIC_U', '__csrf'].filter((k) => jar[k]).map((k) => `${k}=${jar[k]}`).join('; ')
      return { code: 803, message: json.message || '授权登录成功', cookie }
    }
    if (code === 800 || code === 801 || code === 802) return { code, message: json.message || '' }
    throw httpError(`查询扫码状态失败（${describe(json)}）`, 502)
  }

  /** 读取账号信息；登录态失效 → 401 */
  async function account(cookie) {
    const j = await either('获取网易云账号信息', '/api/w/nuser/account/get', {}, cookie)
    const data = j.data && typeof j.data === 'object' ? j.data : j
    const profile = data.profile || j.profile || null
    if (!profile || !profile.userId) throw httpError('网易云登录已失效，请重新扫码登录', 401)
    return {
      uid: String(profile.userId),
      nickname: cleanText(profile.nickname, 64),
      avatarUrl: typeof profile.avatarUrl === 'string' ? profile.avatarUrl : null,
    }
  }

  /** trackIds 归一：[{ id, at }] → [{ id: String, likedAt }] */
  function toTrackIds(value) {
    return (Array.isArray(value) ? value : [])
      .map((t) => ({ id: String(t.id), likedAt: t.at ? Number(t.at) || null : null }))
  }

  /** 「我喜欢的音乐」歌单（按喜欢时间倒序，带 at 时间戳）
   *  user/playlist 的摘要线上已不带 trackIds（只有 trackCount）→ 再取 v6/playlist/detail：
   *  trackIds 全量；tracks 只带前 n 首完整信息，其余交给 songDetails 补齐。 */
  async function likedPlaylist(cookie, uid) {
    const j = await either('获取网易云「我喜欢的音乐」', '/api/user/playlist', { uid, limit: '30', offset: '0', includeVideo: 'true' }, cookie)
    const list = Array.isArray(j.playlist) ? j.playlist : []
    const mine = list.filter((p) => p && p.creator && String(p.creator.userId) === String(uid))
    const liked = mine.find((p) => /喜欢的音乐$/.test(p.name || '')) || mine[0]
    if (!liked) throw httpError('未找到网易云「我喜欢的音乐」歌单', 502)
    const out = {
      id: String(liked.id),
      name: cleanText(liked.name, 100),
      trackCount: Number(liked.trackCount) || 0,
      trackIds: toTrackIds(liked.trackIds),
      details: new Map(),
    }
    if (out.trackIds.length === 0) {
      const d = await either('获取网易云「我喜欢的音乐」详情', '/api/v6/playlist/detail', { id: out.id, n: '500', s: '0' }, cookie)
      const p = d.playlist && typeof d.playlist === 'object' ? d.playlist : {}
      out.trackIds = toTrackIds(p.trackIds)
      out.trackCount = Number(p.trackCount) || out.trackCount || out.trackIds.length
      for (const s of Array.isArray(p.tracks) ? p.tracks : []) {
        if (s && s.id != null) out.details.set(String(s.id), s)
      }
    }
    return out
  }

  /** 回退：喜欢列表（无序、无时间） */
  async function likedIds(cookie, uid) {
    const j = await either('获取网易云喜欢列表', '/api/song/like/get', { uid }, cookie)
    const ids = Array.isArray(j.ids) ? j.ids : []
    return { trackIds: ids.map((id) => ({ id: String(id), likedAt: null })), trackCount: Number(j.count) || ids.length }
  }

  /** 歌曲详情：id → { name, ar[], al, dt }（下架歌曲会缺席） */
  async function songDetails(cookie, ids) {
    const out = new Map()
    const chunkSize = 500
    for (let i = 0; i < ids.length; i += chunkSize) {
      const chunk = ids.slice(i, i + chunkSize)
      const j = await either('获取网易云歌曲详情', '/api/v3/song/detail', { c: JSON.stringify(chunk.map((id) => ({ id: Number(id) }))) }, cookie)
      for (const s of Array.isArray(j.songs) ? j.songs : []) out.set(String(s.id), s)
    }
    return out
  }

  /** 新歌榜（公开歌单，无需登录；0.8.8 华语补位：推荐页「新歌推荐」栏的华语来源——MB 对华语新发行几乎没有收录）。
   * 两步：歌单详情拿榜单曲目（按榜序），再查歌曲详情补 publishTime（榜内约 1/3 没有此字段，记 0）与封面。
   * 返回 [{ id, title, artist, album, durationMs, publishTime, releaseDate, coverUrl, url }]。 */
  async function newReleases({ listId = NETEASE_NEW_SONG_CHART, limit = 100 } = {}) {
    const n = Math.max(1, Math.min(Number(limit) || 100, 1000))
    const j = await plain('/api/v6/playlist/detail', { id: String(listId), n: String(n), s: '0' })
    if (!j || Number(j.code) !== 200 || !j.playlist) throw httpError(`获取网易云新歌榜失败（${describe(j)}）`, 502)
    const ids = (Array.isArray(j.playlist.tracks) ? j.playlist.tracks : []).map((t) => t && t.id).filter((id) => Number(id) > 0).slice(0, n)
    const details = ids.length > 0 ? await songDetails(undefined, ids) : new Map()
    const out = []
    for (const id of ids) {
      const s = details.get(String(id))
      if (!s) continue
      const publishTime = Number(s.publishTime) > 0 ? Number(s.publishTime) : 0
      const title = cleanText(s.name, 200)
      const artist = (Array.isArray(s.ar) ? s.ar : []).map((a) => cleanText(a && a.name, 80)).filter(Boolean).join(' / ')
      if (!title || !artist) continue
      out.push({
        id: String(id),
        title,
        artist,
        album: cleanText(s.al && s.al.name, 120) || null,
        durationMs: s.dt ? Number(s.dt) : null,
        publishTime,
        releaseDate: publishTime > 0 ? new Date(publishTime).toISOString().slice(0, 10) : '',
        coverUrl: typeof s.al?.picUrl === 'string' && /^https?:\/\//.test(s.al.picUrl) ? s.al.picUrl : null,
        url: `${NETEASE_ORIGIN}/song?id=${id}`,
        chart: { id: String(listId), name: cleanText(j.playlist.name, 60) || '新歌榜' },
      })
    }
    return out
  }

  /** 归一化后的喜欢列表：[{ platformId, title, artist, album, durationMs, likedAt }] */
  async function likedTracks(cookie, uid) {
    let list
    try {
      list = await likedPlaylist(cookie, uid)
    } catch (err) {
      if (err && err.status === 401) throw err
      list = await likedIds(cookie, uid)
    }
    if (list.trackIds.length === 0) return { playlist: list, tracks: [], unavailable: 0 }
    const known = list.details instanceof Map ? list.details : new Map()
    const missing = list.trackIds.map((t) => t.id).filter((id) => !known.has(id))
    const details = missing.length > 0 ? await songDetails(cookie, missing) : new Map()
    for (const [id, song] of known) if (!details.has(id)) details.set(id, song)
    const tracks = []
    for (const t of list.trackIds) {
      const s = details.get(t.id)
      if (!s) continue
      tracks.push({
        platformId: t.id,
        title: cleanText(s.name, 200),
        artist: (Array.isArray(s.ar) ? s.ar : [])
          .map((a) => cleanText(a && a.name, 80))
          .filter(Boolean)
          .join(' / '),
        album: cleanText(s.al && s.al.name, 120) || null,
        durationMs: s.dt ? Number(s.dt) : null,
        likedAt: t.likedAt,
      })
    }
    return { playlist: list, tracks, unavailable: list.trackIds.length - tracks.length }
  }

  /** 网易云歌曲对象 → 统一曲目（不带喜欢时间） */
  function songToTrack(s) {
    return {
      platformId: String(s.id),
      title: cleanText(s.name, 200),
      artist: (Array.isArray(s.ar) ? s.ar : [])
        .map((a) => cleanText(a && a.name, 80))
        .filter(Boolean)
        .join(' / '),
      album: cleanText(s.al && s.al.name, 120) || null,
      durationMs: s.dt ? Number(s.dt) : null,
      coverUrl: typeof s.al?.picUrl === 'string' && /^https?:\/\//.test(s.al.picUrl) ? s.al.picUrl : null,
    }
  }

  /** 我的歌单（自建 + 收藏；清单 §3.17）→ [{ id, name, coverUrl, trackCount, kind, creator, specialType }]
   *  kind：'own' 我建的 / 'collect' 收藏别人的。「我喜欢的音乐」不进来（它有自己的「我喜欢」页）。
   *  /api/user/playlist 一页 100 张、more 说还有没有下一页（2026-12 实测回包不带 total）。 */
  async function userPlaylists(cookie, uid) {
    const me = String(uid == null ? '' : uid)
    const out = []
    let offset = 0
    for (let page = 0; page < 10; page++) {
      const j = await either('获取网易云我的歌单', '/api/user/playlist', { uid: me, limit: '100', offset: String(offset), includeVideo: 'true' }, cookie)
      const list = Array.isArray(j.playlist) ? j.playlist : []
      for (const p of list) {
        if (!p || p.id == null) continue
        const own = !!(p.creator && String(p.creator.userId) === me)
        const specialType = Number(p.specialType) || 0
        if (specialType === 5 || (own && /喜欢的音乐$/.test(p.name || ''))) continue
        out.push({
          id: String(p.id),
          name: cleanText(p.name, 100) || '未命名歌单',
          coverUrl: typeof p.coverImgUrl === 'string' && /^https?:\/\//.test(p.coverImgUrl) ? p.coverImgUrl : null,
          trackCount: Number(p.trackCount) || 0,
          kind: own ? 'own' : 'collect',
          creator: cleanText(p.creator && p.creator.nickname, 64) || null,
          specialType,
        })
      }
      offset += list.length
      if (list.length === 0 || j.more !== true) break
    }
    return out
  }

  /** 歌单一页曲目 → { playlist:{ id, name, coverUrl, trackCount }, tracks:[…], offset, more }
   *  v6/playlist/detail 的 trackIds 是全量、tracks 带前 n 首完整信息（n 最大 1000）：
   *  这一页落在 tracks 里就直接用，落在后面的用 trackIds 切片 + songDetails 补名字。 */
  async function playlistTracks(cookie, id, { offset = 0, limit = 100 } = {}) {
    const pid = String(id == null ? '' : id).trim()
    if (!/^\d{1,20}$/.test(pid)) throw httpError('网易云歌单 id 不合法', 400)
    const from = Math.max(0, Number(offset) || 0)
    const size = Math.max(1, Math.min(Number(limit) || 100, 100))
    const d = await either('获取网易云歌单详情', '/api/v6/playlist/detail', { id: pid, n: String(Math.max(100, Math.min(from + size, 1000))), s: '0' }, cookie)
    const p = d.playlist && typeof d.playlist === 'object' ? d.playlist : {}
    const details = new Map()
    for (const s of Array.isArray(p.tracks) ? p.tracks : []) {
      if (s && s.id != null) details.set(String(s.id), s)
    }
    const ids = toTrackIds(p.trackIds).map((t) => t.id)
    for (const sid of details.keys()) if (!ids.includes(sid)) ids.push(sid)
    const total = Number(p.trackCount) || ids.length
    const slice = ids.slice(from, from + size)
    const missing = slice.filter((sid) => !details.has(sid))
    if (missing.length > 0) {
      const extra = await songDetails(cookie, missing)
      for (const [sid, song] of extra) if (!details.has(sid)) details.set(sid, song)
    }
    const tracks = []
    for (const sid of slice) {
      const s = details.get(sid)
      if (s) tracks.push(songToTrack(s))
    }
    return {
      playlist: {
        id: pid,
        name: cleanText(p.name, 100) || '歌单',
        coverUrl: typeof p.coverImgUrl === 'string' && /^https?:\/\//.test(p.coverImgUrl) ? p.coverImgUrl : null,
        trackCount: total,
      },
      tracks,
      offset: from,
      more: from + slice.length < ids.length,
    }
  }

  /** 公开搜索（cookie 可选：平台核实不传 cookie，跨平台找整首带上已登录态可明显降低 405/406 风控概率）。
   * keyword → [{ id, title, artist, album, durationMs }]，按相关度 */
  async function search(keyword, { limit = 5, cookie } = {}) {
    const j = await either('网易云搜索', '/api/search/get/web', { s: String(keyword || ''), type: 1, limit, offset: 0 }, cookie)
    // 老搜索接口返回 artists[]/album/duration，新接口返回 ar[]/al/dt：两套都认
    return (j.result && Array.isArray(j.result.songs) ? j.result.songs : []).map((s) => ({
      id: String(s.id),
      title: String(s.name || ''),
      artist: (Array.isArray(s.ar) ? s.ar : Array.isArray(s.artists) ? s.artists : []).map((a) => a && a.name).filter(Boolean).join(' / '),
      album: (s.al && s.al.name) || (s.album && s.album.name) || '',
      durationMs: s.dt || s.duration || 0,
    }))
  }

  /** 音质档位 → 网易云 level（照面板 Folia 的 mapQuality）。 */
  function mapQuality(quality) {
    if (quality === 'standard') return 'standard'
    if (quality === 'high') return 'exhigh'
    return quality // lossless / hires：网易云同词
  }

  /** 网易云回包的 level（实际给的档）→ 本插件音质档；空 / 不认识 → 回请求的那个档 */
  function tierOf(level, fallback) {
    if (level === 'standard') return 'standard'
    if (level === 'exhigh') return 'high'
    if (level === 'lossless') return 'lossless'
    if (level === 'hires' || level === 'jyeffect' || level === 'jymaster' || level === 'sky' || level === 'dolby') return 'hires'
    return fallback
  }

  /** 歌曲播放地址：POST /api/song/enhance/player/url/v1（旧的 /api/song/url/v1 2026-12 实测已拿不到地址）。
   *  → { url, quality, preview, replayGain? }；拿不到整首但原因说得出来 → { url: '', case }
   *  （case ∈ region-restricted 无版权 / need-vip 会员歌且已登录 / need-login 会员歌且未登录）；说不清 → null。
   *  cookie 可选；freeTrialInfo 是对象 = 试听片段；gain = ReplayGain；quality 是平台实际给的档。
   *  http: 前缀统一换 https:（实测 CDN 两个协议都认）。 */
  async function stream(cookie, id, quality = 'high') {
    const rawId = String(id == null ? '' : id).trim()
    if (!/^\d+$/.test(rawId)) return null
    const level = mapQuality(quality || 'high')
    let j
    try {
      j = await either('取流', '/api/song/enhance/player/url/v1', { ids: `[${rawId}]`, level, encodeType: level === 'standard' || level === 'exhigh' ? 'mp3' : 'flac' }, cookie)
    } catch (err) {
      if (logger && typeof logger.warn === 'function') {
        logger.warn(`dsh-music: 网易云取流异常 ${rawId}: ${err && err.message ? err.message : String(err)}`)
      }
      return null // 网络/风控失败：交给上层回退本地
    }
    const raw = Array.isArray(j && j.data) ? j.data[0] : null
    const url = raw && typeof raw.url === 'string' ? raw.url.trim().replace(/^http:/, 'https:') : ''
    if (!url) {
      if (raw && Number(raw.code) === 404) return { url: '', case: 'region-restricted' }
      if (raw && Number(raw.fee) > 0) return { url: '', case: cookie ? 'need-vip' : 'need-login' }
      return null
    }
    const gain = raw.gain == null || raw.gain === '' ? null : Number(raw.gain)
    const trial = typeof raw.freeTrialInfo === 'object' && raw.freeTrialInfo !== null ? raw.freeTrialInfo : null
    const startSec = trial ? Number(trial.start) : NaN
    const clipStartMs = Number.isFinite(startSec) && startSec > 0 ? Math.round(startSec * 1000) : 0
    return {
      url,
      quality: tierOf(raw.level, level),
      preview: trial !== null,
      ...(clipStartMs > 0 ? { clipStartMs } : {}),
      ...(gain !== null && Number.isFinite(gain) ? { replayGain: { trackGain: gain } } : {}),
    }
  }

  /** 每日推荐歌曲（登录态）：/api/v3/discovery/recommend/songs → [{ platformId, title, artist, album, durationMs, coverUrl, reason }]。 */
  async function dailySongs(cookie, { limit = 30 } = {}) {
    if (!cookie) throw httpError('网易云未登录，请先扫码登录', 401)
    const j = await either('获取网易云每日推荐歌曲', '/api/v3/discovery/recommend/songs', {}, cookie)
    const data = j.data && typeof j.data === 'object' ? j.data : {}
    const rawList = Array.isArray(data.dailySongs)
      ? data.dailySongs
      : (Array.isArray(j.recommend) ? j.recommend : [])
    const reasonMap = new Map()
    for (const r of Array.isArray(data.recommendReasons) ? data.recommendReasons : []) {
      if (r && r.songId != null && r.reason) reasonMap.set(String(r.songId), cleanText(r.reason, 48))
    }
    const max = Math.max(1, Math.min(Number(limit) || 30, 60))
    const seen = new Set()
    const out = []
    for (const s of rawList) {
      const tr = songToTrack(s)
      if (!tr || seen.has(tr.platformId)) continue
      seen.add(tr.platformId)
      const reason = cleanText(s.reason || reasonMap.get(tr.platformId) || '', 48) || null
      out.push({ ...tr, coverUrl: tr.coverUrl ? tr.coverUrl.replace(/^http:/, 'https:') : null, reason })
      if (out.length >= max) break
    }
    return out
  }

  /** 每日推荐歌单（登录态）：/api/v1/discovery/recommend/resource → [{ id, name, coverUrl, trackCount, playCount, reason, creator }]。 */
  async function recommendedPlaylists(cookie, { limit = 12 } = {}) {
    if (!cookie) throw httpError('网易云未登录，请先扫码登录', 401)
    const j = await either('获取网易云推荐歌单', '/api/v1/discovery/recommend/resource', {}, cookie)
    const rawList = Array.isArray(j.recommend) ? j.recommend : []
    const max = Math.max(1, Math.min(Number(limit) || 12, 30))
    const seen = new Set()
    const out = []
    for (const p of rawList) {
      if (!p || p.id == null) continue
      const id = String(p.id)
      if (seen.has(id)) continue
      seen.add(id)
      const pic = p.picUrl || p.coverImgUrl || ''
      out.push({
        id,
        name: cleanText(p.name, 100) || '歌单',
        coverUrl: typeof pic === 'string' && pic ? pic.replace(/^http:/, 'https:') : null,
        trackCount: Number(p.trackCount) || 0,
        playCount: Number(p.playcount ?? p.playCount) || 0,
        reason: cleanText(p.copywriter || p.reason || '', 60) || null,
        creator: cleanText(p.creator && p.creator.nickname, 64) || '',
      })
      if (out.length >= max) break
    }
    return out
  }

  return { qrKey, qrPoll, account, likedPlaylist, likedIds, songDetails, search, likedTracks, newReleases, stream, userPlaylists, playlistTracks, dailySongs, recommendedPlaylists }
}
