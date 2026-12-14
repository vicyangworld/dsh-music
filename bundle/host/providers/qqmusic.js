/**
 * QQ 音乐（只读）客户端：粘贴 Cookie 登录 + 「我喜欢」歌单。
 *
 * - 非官方接口，只读：不写账号、不拉音源。
 * - 登录态只需 Cookie 里的 uin（或 wxuin）+ qm_keyst / qqmusic_key；服务端不需要 sign 的旧接口即可读到「我喜欢」。
 * - 零外部依赖：仅 node: 内置模块。
 */
import { cleanText, fetchJson, httpError, parseCookie } from './common.js'

export const QQ_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
export const QQ_REFERER = 'https://y.qq.com/portal/profile.html'
const MUSICU = 'https://u.y.qq.com/cgi-bin/musicu.fcg'
const MAX_SONGS = 20000
const PAGE_SIZE = 300

/** QQ 系 g_tk：对 keyst 做的 32 位哈希 */
export function gtk(key) {
  let hash = 5381
  for (let i = 0; i < key.length; i++) hash += (hash << 5) + key.charCodeAt(i)
  return hash & 0x7fffffff
}

/**
 * 解析粘贴的 Cookie 文本 → 登录所需字段。返回 `{ error }` 或 `{ keyst, uin, wxuin, musicid, cookie, nickname }`。
 * `cookie` 只保留登录字段，丢掉 pgv / 埋点等噪音。
 */
/** 用户可能整段粘贴：cURL（-H 'cookie: …' / -b '…'）、请求头里的 cookie: 行，或纯 Cookie 串。
 *  先把真正的 Cookie 内容抽出来，再交给 parseCookie。 */
export function extractCookieText(text) {
  const s = String(text || '')
  /* 以 cookie: 开头（可能换行续写）→ 整段都是 Cookie，交给 parseCookie 按行拼接 */
  if (/^\s*cookie:/i.test(s)) return s
  const m = /-H\s+['"]cookie:\s*([^'"]+)['"]/i.exec(s)
    || /(?:^|\n)[ \t]*cookie:[ \t]*([^\n]+)/i.exec(s)
    || /(?:^|\s)-b\s+['"]([^'"]+)['"]/.exec(s)
  return m ? m[1] : s
}

export function parseQQCookie(text) {
  const pairs = parseCookie(extractCookieText(text))
  const keyst = pairs.qqmusic_key || pairs.qm_keyst || ''
  // uin 形如 o0123456789：去掉 o 前缀与前导零得到 QQ 号（QQ 号不以 0 开头）
  const rawUin = pairs.qqmusic_uin || pairs.uin || ''
  const uin = rawUin.replace(/\D/g, '').replace(/^0+(?=\d)/, '')
  const wxuin = pairs.wxuin || ''
  const musicid = uin || wxuin
  if (!keyst) return { error: 'Cookie 中缺少 qm_keyst / qqmusic_key（登录态），请先登录 y.qq.com 再复制 Cookie' }
  if (!musicid) return { error: 'Cookie 中缺少 uin / wxuin（账号标识），请先登录 y.qq.com 再复制 Cookie' }
  const parts = [`qqmusic_key=${keyst}`, `qm_keyst=${keyst}`]
  // 原样保留登录态字段（服务端给什么格式就回传什么），不夹带 pgv / 埋点等噪音
  for (const key of ['uin', 'qqmusic_uin', 'wxuin', 'wxrefresh_token', 'psrf_qqaccess_token', 'psrf_qqunionid', 'psrf_musickey_createtime', 'psrf_qqopenid']) {
    if (pairs[key]) parts.push(`${key}=${pairs[key]}`)
  }
  let nickname = ''
  try {
    nickname = cleanText(pairs.qqmusic_nick ? decodeURIComponent(pairs.qqmusic_nick) : '', 64)
  } catch {
    nickname = ''
  }
  return { keyst, uin, wxuin, musicid, cookie: parts.join('; '), nickname }
}

function describe(j) {
  if (!j) return '无响应'
  const msg = j.msg || j.message || ''
  return `code ${j.code}${j.subcode ? '/' + j.subcode : ''}${msg ? ' ' + msg : ''}`
}

function isAuthFail(j) {
  const c = Number(j && j.code)
  return c === 1000 || c === 1001 || c === -1000 || (j && /未登录|not\s*login/i.test(String(j.msg || j.message || '')))
}

export function createQQMusic({ fetchImpl, timeoutMs = 15000, retryDelayMs = 150 } = {}) {
  const MAX_MEDIA_MID_CACHE = 5000
  /** songmid → file.media_mid（很多曲目的真实 CDN 文件名用的是 media_mid 而非 songmid；未用 media_mid 会拿到 404 vkey） */
  const mediaMidCache = new Map()
  function rememberMediaMid(mid, mediaMid) {
    const k = String(mid || '').trim()
    const v = String(mediaMid || '').trim()
    if (!k || !v) return
    if (mediaMidCache.has(k)) mediaMidCache.delete(k)
    mediaMidCache.set(k, v)
    if (mediaMidCache.size > MAX_MEDIA_MID_CACHE) mediaMidCache.delete(mediaMidCache.keys().next().value)
  }

  async function get(url, cookie) {
    const { json } = await fetchJson(
      url,
      {
        method: 'GET',
        headers: {
          'User-Agent': QQ_UA,
          Accept: 'application/json, text/plain, */*',
          Referer: QQ_REFERER,
          Cookie: cookie,
        },
      },
      fetchImpl,
      timeoutMs,
    )
    return json
  }

  async function postMusicu(payload, cookie) {
    const { json } = await fetchJson(
      MUSICU,
      {
        method: 'POST',
        headers: {
          'User-Agent': QQ_UA,
          Accept: 'application/json, text/plain, */*',
          'Content-Type': 'application/json',
          Referer: QQ_REFERER,
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: JSON.stringify(payload),
      },
      fetchImpl,
      timeoutMs,
    )
    return json
  }

  function auth(authInput) {
    const a = typeof authInput === 'string' ? parseQQCookie(authInput) : authInput
    if (!a || a.error) throw httpError((a && a.error) || 'QQ 音乐 Cookie 无效', 400)
    return a
  }

  /** 自建歌单列表（fcg_user_created_diss，一页 200 张）→ { list: [...disslist], nickname }；登录态失效 → 401 */
  async function createdDiss(a) {
    const g = gtk(a.keyst)
    const uin = encodeURIComponent(a.musicid)
    const j = await get(
      `https://c.y.qq.com/rsc/fcgi-bin/fcg_user_created_diss?hostUin=0&hostuin=${uin}&sin=0&size=200&g_tk=${g}&loginUin=0&format=json&inCharset=utf8&outCharset=utf-8&notice=0&platform=yqq.json&needNewCode=0`,
      a.cookie,
    )
    if (isAuthFail(j)) throw httpError('QQ 音乐 Cookie 已失效或未登录，请重新登录 y.qq.com 后复制 Cookie', 401)
    if (!j || Number(j.code) !== 0 || !j.data) throw httpError(`获取 QQ 音乐歌单失败（${describe(j)}）`, 502)
    return { list: Array.isArray(j.data.disslist) ? j.data.disslist : [], nickname: cleanText(j.data.hostname, 64) || a.nickname }
  }

  /** 「我喜欢」歌单：优先歌单列表里 dirid===201 的项，回退个人主页 mymusic[0] */
  async function likedDir(authInput) {
    const a = auth(authInput)
    const { list, nickname } = await createdDiss(a)
    const fav = list.find((d) => d && d.dirid === 201)
    if (fav && fav.tid) {
      return { tid: String(fav.tid), name: cleanText(fav.diss_name, 100) || '我喜欢', songCount: Number(fav.song_cnt) || 0, nickname }
    }
    const g = gtk(a.keyst)
    const uin = encodeURIComponent(a.musicid)
    const home = await get(
      `https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?g_tk=${g}&loginUin=0&hostUin=0&format=json&inCharset=utf8&outCharset=utf-8&notice=0&platform=yqq.json&needNewCode=0&cid=205360838&userid=${uin}&reqfrom=1`,
      a.cookie,
    )
    if (isAuthFail(home)) throw httpError('QQ 音乐 Cookie 已失效或未登录，请重新登录 y.qq.com 后复制 Cookie', 401)
    const data = home && home.data
    const my = data && Array.isArray(data.mymusic) ? data.mymusic[0] : null
    if (my && my.id) {
      const nick = data.hostname || (data.creator && (data.creator.nick || data.creator.hostname)) || a.nickname
      return { tid: String(my.id), name: '我喜欢', songCount: Number(my.num0) || 0, nickname: cleanText(nick, 64) }
    }
    throw httpError('未找到 QQ 音乐「我喜欢」歌单（账号可能未登录或 Cookie 已失效）', 401)
  }

  /** 新接口（musicu.fcg uniform_get_Dissinfo，分页，匿名可达；带 Cookie 可读私有歌单） */
  async function songsViaMusicu(a, tid) {
    const songs = []
    let begin = 0
    let total = Infinity
    while (begin < total && songs.length < MAX_SONGS) {
      const payload = {
        comm: { g_tk: gtk(a.keyst), uin: a.uin ? Number(a.uin) : 0, format: 'json', inCharset: 'utf-8', outCharset: 'utf-8', notice: 0, platform: 'yqq.json', needNewCode: 0 },
        req_0: {
          module: 'music.srfDissInfo.aiDissInfo',
          method: 'uniform_get_Dissinfo',
          param: { disstid: Number(tid), song_begin: begin, song_num: PAGE_SIZE, userinfo: 1, tag: 1, orderlist: 1 },
        },
      }
      const j = await get(MUSICU + '?data=' + encodeURIComponent(JSON.stringify(payload)), a.cookie)
      const r0 = (j && j.req_0) || {}
      const d = r0.data || {}
      if (isAuthFail(j) || isAuthFail(r0) || isAuthFail(d)) throw httpError('QQ 音乐 Cookie 已失效或未登录，请重新登录 y.qq.com 后复制 Cookie', 401)
      if (Number(r0.code) !== 0 || Number(d.code) !== 0) throw httpError(`获取 QQ 音乐「我喜欢」歌曲失败（${describe(j)} / ${describe(r0)} / ${describe(d)}）`, 502)
      const list = Array.isArray(d.songlist) ? d.songlist : []
      songs.push(...list)
      const n = Number(d.total_song_num ?? (d.dirinfo && d.dirinfo.song_num) ?? list.length)
      total = Number.isFinite(n) ? n : list.length
      if (list.length === 0) break
      begin += list.length
    }
    return songs
  }

  /** 旧接口兜底：一次性返回整张歌单（部分账号会被判 privacy error，失败就放弃） */
  async function songsViaLegacy(a, tid) {
    const j = await get(
      `https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?type=1&json=1&utf8=1&onlysong=0&nosigned=1&disstid=${encodeURIComponent(tid)}&g_tk=${gtk(a.keyst)}&loginUin=0&hostUin=0&format=json&inCharset=utf8&outCharset=utf-8&notice=0&platform=yqq.json&needNewCode=0`,
      a.cookie,
    )
    if (isAuthFail(j)) throw httpError('QQ 音乐 Cookie 已失效或未登录，请重新登录 y.qq.com 后复制 Cookie', 401)
    const cd = j && Array.isArray(j.cdlist) ? j.cdlist[0] : null
    if (!cd || !Array.isArray(cd.songlist)) throw httpError(`获取 QQ 音乐「我喜欢」歌曲失败（${describe(j)}）`, 502)
    return cd.songlist
  }

  function normalize(raw) {
    const tracks = []
    for (const s of raw) {
      if (!s) continue
      const platformId = s.mid || (s.id != null ? String(s.id) : '')
      const title = cleanText(s.name || s.title, 200)
      if (!platformId || !title) continue
      if (s.mid && s.file && s.file.media_mid) rememberMediaMid(s.mid, s.file.media_mid)
      tracks.push({
        platformId,
        title,
        artist: (Array.isArray(s.singer) ? s.singer : [])
          .map((x) => cleanText(x && x.name, 80))
          .filter(Boolean)
          .join(' / '),
        album: cleanText((s.album && (s.album.name || s.album.title)) || s.albumname, 120) || null,
        durationMs: s.interval ? Number(s.interval) * 1000 : null,
        likedAt: null,
      })
    }
    return tracks
  }

  /** 我的歌单（清单 §3.17）→ [{ id, name, coverUrl, trackCount, kind, creator, specialType }]
   *  QQ 这边只有「自建」一组：fcg_user_created_diss 只回自建的；收藏的歌单
   *  （musicu music.musicasset.PlaylistBaseRead.GetFavoritePlaylist）2026-12 实测一律 code 40000，拿不到。
   *  「我喜欢」（dirid 201）不进来，它有自己的页面。 */
  async function userPlaylists(authInput) {
    const a = auth(authInput)
    const { list, nickname } = await createdDiss(a)
    return list
      .filter((d) => d && Number(d.tid) > 0 && Number(d.dirid) !== 201) /* tid 0 =「QZone 背景音乐」这种虚拟歌单，取不到曲目 */
      .map((d) => ({
        id: String(d.tid),
        name: cleanText(d.diss_name, 100) || '未命名歌单',
        coverUrl: coverOf(d.diss_cover),
        trackCount: Number(d.song_cnt) || 0,
        kind: 'own',
        creator: nickname || null,
        specialType: Number(d.dirid) || 0,
      }))
  }

  /** 歌单一页曲目 → { playlist:{ id, name, coverUrl, trackCount }, tracks:[…], offset, more }
   *  musicu uniform_get_Dissinfo 按 song_begin / song_num 取一页（dirinfo 带歌单名与封面）；
   *  第一页新接口失败且不是登录问题时退回旧接口（整张歌单一次回，只切出第一页）。 */
  async function playlistTracks(authInput, tid, { offset = 0, limit = 100 } = {}) {
    const a = auth(authInput)
    const id = String(tid == null ? '' : tid).trim()
    if (!/^\d{1,20}$/.test(id)) throw httpError('QQ 音乐歌单 id 不合法', 400)
    const from = Math.max(0, Number(offset) || 0)
    const size = Math.max(1, Math.min(Number(limit) || 100, 100))
    const payload = {
      comm: { g_tk: gtk(a.keyst), uin: a.uin ? Number(a.uin) : 0, format: 'json', inCharset: 'utf-8', outCharset: 'utf-8', notice: 0, platform: 'yqq.json', needNewCode: 0 },
      req_0: {
        module: 'music.srfDissInfo.aiDissInfo',
        method: 'uniform_get_Dissinfo',
        param: { disstid: Number(id), song_begin: from, song_num: size, userinfo: 1, tag: 1, orderlist: 1 },
      },
    }
    let dirinfo = {}
    let raw
    let total = null
    try {
      const j = await get(MUSICU + '?data=' + encodeURIComponent(JSON.stringify(payload)), a.cookie)
      const r0 = (j && j.req_0) || {}
      const d = r0.data || {}
      if (isAuthFail(j) || isAuthFail(r0) || isAuthFail(d)) throw httpError('QQ 音乐 Cookie 已失效或未登录，请重新登录 y.qq.com 后复制 Cookie', 401)
      if (Number(r0.code) !== 0 || (d.code != null && Number(d.code) !== 0)) throw httpError(`获取 QQ 音乐歌单曲目失败（${describe(j)} / ${describe(r0)} / ${describe(d)}）`, 502)
      raw = Array.isArray(d.songlist) ? d.songlist : []
      dirinfo = d.dirinfo && typeof d.dirinfo === 'object' ? d.dirinfo : {}
      total = Number(d.total_song_num ?? dirinfo.song_num)
    } catch (err) {
      if (err && err.status === 401) throw err
      if (from > 0) throw err
      const j = await get(
        `https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?type=1&json=1&utf8=1&onlysong=0&nosigned=1&disstid=${encodeURIComponent(id)}&g_tk=${gtk(a.keyst)}&loginUin=0&hostUin=0&format=json&inCharset=utf8&outCharset=utf-8&notice=0&platform=yqq.json&needNewCode=0`,
        a.cookie,
      )
      if (isAuthFail(j)) throw httpError('QQ 音乐 Cookie 已失效或未登录，请重新登录 y.qq.com 后复制 Cookie', 401)
      const cd = j && Array.isArray(j.cdlist) ? j.cdlist[0] : null
      if (!cd || !Array.isArray(cd.songlist)) throw httpError(`获取 QQ 音乐歌单曲目失败（${describe(j)}）`, 502)
      raw = cd.songlist.slice(from, from + size)
      dirinfo = cd
      total = cd.songnum ?? cd.total_song_num ?? cd.songlist.length
    }
    const count = Number.isFinite(Number(total)) ? Number(total) : null
    const tracks = []
    for (const s of raw) {
      const track = normalize([s])[0]
      if (!track) continue
      const albumMid = (s.album && s.album.mid) || s.albummid || ''
      if (albumMid) track.coverUrl = `https://y.qq.com/music/photo_new/T002R300x300M000${albumMid}.jpg`
      tracks.push(track)
    }
    return {
      playlist: {
        id,
        name: cleanText(dirinfo.title || dirinfo.dissname, 100) || '歌单',
        coverUrl: coverOf(dirinfo.picurl || dirinfo.logo),
        trackCount: count || raw.length,
      },
      tracks,
      offset: from,
      more: count == null ? raw.length >= size : from + raw.length < count,
    }
  }

  /** 歌单封面：接口给的是相对路径（/music/…）或空 → 绝对地址或 null */
  function coverOf(path) {
    const s = String(path || '').trim()
    if (!s) return null
    if (/^https?:\/\//.test(s)) return s
    return /^\/\//.test(s) ? 'https:' + s : 'https://y.qq.com' + (s.startsWith('/') ? s : '/' + s)
  }

  /** 校验 Cookie 并返回账号摘要（顺带探测「我喜欢」歌单） */
  async function probe(authInput) {
    const a = auth(authInput)
    const dir = await likedDir(a)
    return { uin: a.musicid, nickname: dir.nickname, likedDir: { tid: dir.tid, name: dir.name, songCount: dir.songCount }, cookie: a.cookie }
  }

  /** 归一化后的喜欢列表：[{ platformId, title, artist, album, durationMs, likedAt }] */
  async function likedTracks(authInput) {
    const a = auth(authInput)
    const dir = await likedDir(a)
    let raw
    try {
      raw = await songsViaMusicu(a, dir.tid)
    } catch (err) {
      if (err && err.status === 401) throw err
      raw = await songsViaLegacy(a, dir.tid)
    }
    return { dir, tracks: normalize(raw) }
  }

  /** 歌曲详情（公开接口 musicu.pf_song_detail_svr，匿名可达，不用账号 cookie；0.8.12 平台核实层用）。
   *  mids = ['004b1qRy1RcEYc', …] → Map(mid → 原始 track_info：{ mid, name, singer[], album, interval, … })；平台没有的 mid 不在结果里。 */
  async function songDetails(mids) {
    const out = new Map()
    for (const mid of (Array.isArray(mids) ? mids : []).map((m) => String(m || '').trim()).filter(Boolean)) {
      const payload = {
        comm: { g_tk: 5381, uin: 0, format: 'json', inCharset: 'utf-8', outCharset: 'utf-8', notice: 0, platform: 'yqq.json', needNewCode: 0 },
        req_0: { module: 'music.pf_song_detail_svr', method: 'get_song_detail', param: { song_mid: mid } },
      }
      const j = await get(MUSICU + '?data=' + encodeURIComponent(JSON.stringify(payload)))
      const r0 = (j && j.req_0) || {}
      const info = r0.data && r0.data.track_info
      if (Number(r0.code) === 0 && info && info.mid) {
        if (info.file && info.file.media_mid) rememberMediaMid(info.mid, info.file.media_mid)
        out.set(String(info.mid), info)
      }
    }
    return out
  }

  /** 音质档 → QQ 接口档序列（照面板 Folia 的 QQ_QUALITY_FALLBACKS，逐档降档重试）。 */
  const QQ_QUALITY_FALLBACKS = Object.freeze({
    standard: [{ apiQuality: '128', resolvedQuality: 'standard' }],
    high: [
      { apiQuality: '320', resolvedQuality: 'high' },
      { apiQuality: '128', resolvedQuality: 'standard' },
    ],
    lossless: [
      { apiQuality: 'flac', resolvedQuality: 'lossless' },
      { apiQuality: '320', resolvedQuality: 'high' },
      { apiQuality: '128', resolvedQuality: 'standard' },
    ],
    hires: [
      { apiQuality: 'flac', resolvedQuality: 'lossless' },
      { apiQuality: '320', resolvedQuality: 'high' },
      { apiQuality: '128', resolvedQuality: 'standard' },
    ],
  })

  /** QQ 取流的文件名前缀与详情文件大小字段（CgiGetVkey 按 filename 给 vkey，一档一个前缀；2026-12 实测） */
  const QQ_FILE_PREFIX = Object.freeze({ '128': ['M500', '.mp3', 'size_128mp3'], '320': ['M800', '.mp3', 'size_320mp3'], flac: ['F000', '.flac', 'size_flac'] })
  /** vkey 接口的固定 guid（随便一串数字；实测回包 purl 里原样带回） */
  const QQ_VKEY_GUID = '1429839143'

  /** 问一档的 vkey：musicu.fcg 的 vkey.GetVkeyServer / CgiGetVkey（不用 sign）→ 播放地址或 ''。
   *  filename 用 file.media_mid（没有则退回 songmid）；回包 req_0.data = { sip: ['http://…/'], midurlinfo: [{ purl }] }，
   *  地址 = sip[0] + purl（purl 偶尔是绝对地址）；没有 / 失败 / 该档拿不到（purl 空）都回 ''。http 升 https（实测 CDN 两个协议都认）。 */
  async function vkeyUrl(mid, apiQuality, uin, cookie, mediaMid = mid) {
    const [prefix, ext] = QQ_FILE_PREFIX[apiQuality] || QQ_FILE_PREFIX['128']
    const fileMid = String(mediaMid || mid).trim() || mid
    const payload = {
      req_0: {
        module: 'vkey.GetVkeyServer',
        method: 'CgiGetVkey',
        param: { filename: [prefix + fileMid + ext], guid: QQ_VKEY_GUID, songmid: [mid], songtype: [0], uin: String(uin || '0'), loginflag: 1, platform: '20' },
      },
      loginUin: String(uin || '0'),
      comm: { uin: String(uin || '0'), format: 'json', ct: 24, cv: 0 },
    }
    const j = await get(MUSICU + '?format=json&data=' + encodeURIComponent(JSON.stringify(payload)), cookie)
    const r0 = (j && j.req_0) || {}
    const data = r0.data && typeof r0.data === 'object' ? r0.data : null
    const info = data && Array.isArray(data.midurlinfo) ? data.midurlinfo[0] : null
    const purl = info && typeof info.purl === 'string' ? info.purl.trim() : ''
    if (Number(r0.code) !== 0 || !purl) return ''
    if (/^https?:\/\//i.test(purl)) return purl.replace(/^http:/, 'https:')
    const sips = data && Array.isArray(data.sip) ? data.sip : []
    const sip = sips.find((s) => typeof s === 'string' && /^https?:\/\/[^/]+\//i.test(s)) || ''
    if (!sip) return ''
    return (sip + purl).replace(/^http:/, 'https:')
  }

  /** 取曲目的 media_mid / 付费标记 / 各档大小（先读内存缓存；未命中查一次公开详情，失败不缓存且退回 mid）。 */
  async function resolveMediaMeta(mid) {
    const cached = mediaMidCache.get(mid)
    if (cached) return { mediaMid: cached, paid: null, file: null }
    try {
      const info = (await songDetails([mid])).get(mid)
      if (!info) return { mediaMid: mid, paid: null, file: null }
      const file = info.file && typeof info.file === 'object' ? info.file : null
      const mediaMid = (file && typeof file.media_mid === 'string' && file.media_mid.trim()) || mid
      rememberMediaMid(mid, mediaMid)
      const paid = info.pay ? Number(info.pay.pay_play) === 1 : null
      return { mediaMid, paid, file }
    } catch {
      return { mediaMid: mid, paid: null, file: null }
    }
  }

  /** 是不是要付费才能听的歌（详情 pay.pay_play === 1）；查不到 / 接口挂了 → null（说不出原因） */
  async function paidSong(mid) {
    try {
      const info = (await songDetails([mid])).get(mid)
      return !!(info && info.pay && Number(info.pay.pay_play) === 1)
    } catch {
      return null
    }
  }

  /** 歌曲播放地址：先解出真实 media_mid（避免 mid ≠ media_mid 时签出 404 的 CDN 文件名），再逐档降档取 vkey → { url, quality, preview: false }；
   *  全档都空且是付费歌 → { url: '', case }（已登录 need-vip / 匿名 need-login，实测匿名和登录的非会员都拿不到）；
   *  不付费却拿不到、或详情也查不到 → null。cookie 可选；登录时请求带 QQ 号（实测非会员拿 320 / flac 也是空）。 */
  async function stream(cookie, id, quality = 'high') {
    const mid = String(id == null ? '' : id).trim()
    if (!mid) return null
    let a = null
    try { a = auth(cookie) } catch { a = null }
    const authCookie = a && a.cookie ? a.cookie : ''
    const uin = a && a.musicid ? a.musicid : '0'
    const meta = await resolveMediaMeta(mid)
    const tiers = QQ_QUALITY_FALLBACKS[quality] || QQ_QUALITY_FALLBACKS.high
    for (let i = 0; i < tiers.length; i++) {
      const tier = tiers[i]
      const sizeKey = QQ_FILE_PREFIX[tier.apiQuality] && QQ_FILE_PREFIX[tier.apiQuality][2]
      /* 详情明确标出该档大小为 0 且还有更低档可试时直接跳过，少发一次无效 vkey 请求 */
      if (meta.file && sizeKey && meta.file[sizeKey] === 0 && i < tiers.length - 1) continue
      let url = ''
      try {
        url = await vkeyUrl(mid, tier.apiQuality, uin, authCookie, meta.mediaMid)
      } catch {
        url = '' // 网络/风控失败：继续降档
      }
      if (url) return { url, quality: tier.resolvedQuality, preview: false }
    }
    const paid = meta.paid !== null ? meta.paid : await paidSong(mid)
    if (paid === true) return { url: '', case: a ? 'need-vip' : 'need-login' }
    return null
  }

  /** 公开搜索（匿名可达，不用账号 cookie；2026-12 实测）：musicu music.search.SearchCgiService.DoSearchForQQMusicDesktop。
   *  keyword → [{ id, title, artist, album, durationMs, paid }]，按相关度；title 带版本词、paid = 要付费才能听（pay.pay_play === 1）。
   *  匿名接口偶发空包 / 非 0 错误码：校验状态码并轻度重试 1 次，仍失败则抛错让上层记日志（不再静默吞成 []）。 */
  async function search(keyword, { limit = 10 } = {}) {
    const query = String(keyword || '').trim()
    if (!query) return []
    const payload = {
      comm: { g_tk: 5381, uin: 0, format: 'json', inCharset: 'utf-8', outCharset: 'utf-8', notice: 0, platform: 'yqq.json', needNewCode: 0 },
      req_0: {
        module: 'music.search.SearchCgiService',
        method: 'DoSearchForQQMusicDesktop',
        param: { query, search_type: 0, num_per_page: limit, page_num: 1, highlight: 0, nqc_flag: 0, page_id: 1, grp: 1 },
      },
    }
    const url = MUSICU + '?format=json&data=' + encodeURIComponent(JSON.stringify(payload))
    let lastErr = null
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const j = await get(url)
        const r0 = j && j.req_0
        const body = r0 && r0.data && r0.data.body
        const okTop = j && (j.code == null || Number(j.code) === 0)
        const okSub = r0 && Number(r0.code) === 0 && body && typeof body === 'object'
        if (!okTop || !okSub) {
          throw httpError(`QQ 音乐搜索失败（${describe(j)} / ${describe(r0)}）`, 502)
        }
        const list = body.song && Array.isArray(body.song.list) ? body.song.list : []
        return list
          .filter((s) => s && s.mid)
          .map((s) => {
            if (s.file && s.file.media_mid) rememberMediaMid(s.mid, s.file.media_mid)
            return {
              id: String(s.mid),
              title: String(s.title || s.name || ''), /* title 带版本词（"El Dorado (Dubstep Remix)"），name 是去掉版本的主标题 */
              artist: (Array.isArray(s.singer) ? s.singer : []).map((x) => x && x.name).filter(Boolean).join(' / '),
              album: (s.album && s.album.name) || '',
              durationMs: Number(s.interval) * 1000 || 0,
              paid: s.pay ? Number(s.pay.pay_play) === 1 : undefined,
            }
          })
      } catch (err) {
        lastErr = err
        if (attempt === 0 && retryDelayMs > 0) await new Promise((r) => setTimeout(r, retryDelayMs))
      }
    }
    throw lastErr
  }

  /** 推荐歌单（登录态）：music.playlist.PlaylistSquare / GetRecommendFeed → [{ id, name, coverUrl, trackCount, playCount, reason, creator }]。 */
  async function recommendedPlaylists(authInput, { limit = 12 } = {}) {
    if (!authInput) throw httpError('QQ 音乐未登录，请先在设置中连接账号', 401)
    const a = auth(authInput)
    const size = Math.max(1, Math.min(Number(limit) || 12, 30))
    const payload = {
      comm: { ct: 24, cv: 0, format: 'json', uin: String(a.musicid || '0'), g_tk: gtk(a.keyst), platform: 'yqq.json' },
      req_0: {
        module: 'music.playlist.PlaylistSquare',
        method: 'GetRecommendFeed',
        param: { From: 0, Size: size },
      },
    }
    const j = await postMusicu(payload, a.cookie)
    const r0 = (j && j.req_0) || {}
    if (isAuthFail(j) || isAuthFail(r0)) throw httpError('QQ 音乐登录已失效，请重新登录', 401)
    if (Number(r0.code) !== 0 || !r0.data) throw httpError(`获取 QQ 音乐推荐歌单失败（${describe(r0)}）`, 502)
    const list = Array.isArray(r0.data.List) ? r0.data.List : []
    const seen = new Set()
    const out = []
    for (const item of list) {
      const basic = item && item.Playlist && item.Playlist.basic ? item.Playlist.basic : null
      if (!basic || basic.tid == null) continue
      const id = String(basic.tid)
      if (!id || id === '0' || seen.has(id)) continue
      seen.add(id)
      const cov = basic.cover && typeof basic.cover === 'object'
        ? (basic.cover.medium_url || basic.cover.big_url || basic.cover.small_url || basic.cover.default_url || '')
        : ''
      const rawUrl = cov ? String(cov).replace(/^http:/, 'https:') : ''
      const reason = cleanText(basic.rcmdcontent || basic.desc || '', 60) || null
      out.push({
        id,
        name: cleanText(basic.title, 100) || '歌单',
        coverUrl: coverOf(rawUrl),
        trackCount: Number(basic.song_cnt) || 0,
        playCount: Number(basic.play_cnt) || 0,
        reason,
        creator: cleanText(basic.creator && basic.creator.nick, 64) || '',
      })
      if (out.length >= size) break
    }
    return out
  }

  /** 将 QQ 单曲对象转为带封面的统一推荐曲目 */
  function toRecoTrack(s, reason = null) {
    const tr = normalize([s])[0]
    if (!tr) return null
    const albumMid = (s && s.album && s.album.mid) || (s && s.albummid) || ''
    const coverUrl = albumMid ? `https://y.qq.com/music/photo_new/T002R300x300M000${albumMid}.jpg` : null
    return {
      platformId: tr.platformId,
      title: tr.title,
      artist: tr.artist,
      album: tr.album,
      durationMs: tr.durationMs,
      coverUrl,
      reason: reason ? cleanText(reason, 48) || null : null,
    }
  }

  /** 推荐歌曲（登录态）：优先读取个人推荐 feed 中的单曲或每日30首歌单，未命中时回落至 QQ 官方新歌推荐流。 */
  async function dailySongs(authInput, { limit = 30 } = {}) {
    if (!authInput) throw httpError('QQ 音乐未登录，请先在设置中连接账号', 401)
    const a = auth(authInput)
    const max = Math.max(1, Math.min(Number(limit) || 30, 60))
    const comm = { ct: 24, cv: 0, format: 'json', uin: String(a.musicid || '0'), g_tk: gtk(a.keyst), platform: 'yqq.json' }
    const out = []
    const seen = new Set()
    const pushTrack = (tr) => {
      if (!tr || !tr.platformId || seen.has(tr.platformId)) return
      seen.add(tr.platformId)
      out.push(tr)
    }

    // 1. 个人推荐 feed：检查登录态是否过期，并提取单曲架或「每日30首」个人歌单
    let dailyTid = null
    try {
      const feed = await postMusicu({
        comm,
        req_0: { module: 'music.recommend.RecommendFeed', method: 'get_recommend_feed', param: { direction: 0, page: 1, v_cache: [], v_uniq: [] } },
      }, a.cookie)
      const r0 = (feed && feed.req_0) || {}
      if (isAuthFail(feed) || isAuthFail(r0)) throw httpError('QQ 音乐登录已失效，请重新登录', 401)
      const shelves = Array.isArray(r0.data && r0.data.v_shelf) ? r0.data.v_shelf : []
      for (const shelf of shelves) {
        const shelfTitle = cleanText(shelf && shelf.title_template, 48)
        const niches = Array.isArray(shelf && shelf.v_niche) ? shelf.v_niche : []
        for (const niche of niches) {
          for (const card of Array.isArray(niche && niche.v_card) ? niche.v_card : []) {
            if (!card) continue
            const cardReason = cleanText((card.miscellany && (card.miscellany.rcmd_reason || card.miscellany.rcmdtemplate)) || shelfTitle || '', 48)
            if (card.extra && card.extra.song_info && card.extra.song_info.mid) {
              pushTrack(toRecoTrack(card.extra.song_info, cardReason))
            } else if (!dailyTid && /每日\s*30|日推|猜你喜欢/.test(String(card.title || shelfTitle || '')) && /^\d+$/.test(String(card.id || ''))) {
              dailyTid = String(card.id)
            }
          }
        }
        if (out.length >= max) break
      }
    } catch (err) {
      if (err && err.status === 401) throw err
    }

    // 2. 若 feed 给出了个人「每日30首」歌单 id，展开其中的曲目
    if (out.length < max && dailyTid) {
      try {
        const page = await playlistTracks(a, dailyTid, { offset: 0, limit: max })
        for (const tr of page.tracks || []) {
          pushTrack({ ...tr, reason: '每日推荐' })
          if (out.length >= max) break
        }
      } catch (err) {
        if (err && err.status === 401) throw err
      }
    }

    // 3. 兜底：QQ 官方新歌推荐流（直连可用，保障登录用户总有完整可播曲目）
    if (out.length === 0) {
      const j = await postMusicu({
        comm,
        req_0: { module: 'newsong.NewSongServer', method: 'get_new_song_info', param: { type: 5 } },
      }, a.cookie)
      const r0 = (j && j.req_0) || {}
      if (isAuthFail(j) || isAuthFail(r0)) throw httpError('QQ 音乐登录已失效，请重新登录', 401)
      if (Number(r0.code) !== 0 || !r0.data) throw httpError(`获取 QQ 音乐推荐歌曲失败（${describe(r0)}）`, 502)
      const list = Array.isArray(r0.data.songlist) ? r0.data.songlist : []
      for (const s of list) {
        pushTrack(toRecoTrack(s, '新歌推荐'))
        if (out.length >= max) break
      }
    }
    return out.slice(0, max)
  }

  return { probe, likedTracks, songDetails, search, stream, userPlaylists, playlistTracks, dailySongs, recommendedPlaylists, parseCookie: parseQQCookie }
}
