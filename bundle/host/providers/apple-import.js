/** Apple Music 文件导入解析（方案 C）：把本地文件解析成与网页书签脚本一致的收藏/歌单结构。
 * 支持两类输入：
 *  1. dsh-music 自己的导出（format = dsh-music-apple-music）：网页脚本连不上本地服务时下载的 JSON；
 *  2. Apple 官方「隐私数据导出」(privacy.apple.com) 里的 CSV / JSON：
 *     - "Apple Music Likes and Dislikes.csv"（点赞记录：最接近当前收藏，但导出时点与账号状态未知 → 标记 complete:false）
 *     - "Apple Music Library Activity.json" / "Apple Music Play Activity.csv" / "Apple Music - Track Play History.csv"（历史活动，不能代表当前收藏 → 解析但拒绝当作收藏）
 * Apple 的列名没有公开规范且随地区变化，这里按「模糊表头匹配」识别角色，识别不到就给出明确错误而不是静默导入。 */

const US = '\x1f'

function text(value) {
  return value == null ? '' : String(value).trim()
}

function num(value) {
  if (value == null || value === '') return null
  const n = typeof value === 'number' ? value : Number.parseFloat(String(value).replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

function parseDate(value) {
  if (value == null || value === '') return null
  if (value instanceof Date) return isNaN(value.getTime()) ? null : value.toISOString()
  if (typeof value === 'number') {
    // 苹果导出里偶见毫秒 / 秒级时间戳
    const ms = value > 1e12 ? value : value * 1000
    const d = new Date(ms)
    return isNaN(d.getTime()) ? null : d.toISOString()
  }
  const s = text(value)
  let d = new Date(s)
  if (!isNaN(d.getTime())) return d.toISOString()
  // "2024-11-21 13:03:22 +0800" / "21/11/2024 13:03:22" 之类：交给 Date 试几种常见写法
  for (const candidate of [s.replace(' ', 'T'), s.replace(/\//g, '-'), s.split(' ')[0]]) {
    d = new Date(candidate)
    if (!isNaN(d.getTime())) return d.toISOString()
  }
  return null
}

/** RFC 4180 风格 CSV 解析（支持引号、转义引号、换行、BOM）。 */
export function parseCsv(input) {
  const src = String(input || '').replace(/^\uFEFF/, '')
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++ } else quoted = false
      } else field += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { row.push(field); field = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(field); field = ''
      if (row.length > 1 || row[0] !== '') rows.push(row)
      row = []
    } else field += ch
  }
  if (quoted) throw Object.assign(new Error('CSV 引号未闭合'), { code: 'EBADCSV' })
  if (field !== '' || row.length) { row.push(field); if (row.length > 1 || row[0] !== '') rows.push(row) }
  return rows
}

const normKey = (k) => text(k).toLowerCase().replace(/[_\-/()[\]]+/g, ' ').replace(/\s+/g, ' ').trim()

const ROLE_PATTERNS = [
  ['title', [/^(song|track|item|media item) ?(name|title)$/, /^title$/, /^name$/, /^song$/, /^track$/]],
  ['artist', [/^artist( name)?$/, /^song artist$/, /^track artist$/, /^album artist$/]],
  ['album', [/^album( name)?$/, /^release( title)?$/]],
  ['durationMs', [/^duration( in)? ?(ms|milliseconds)$/, /^duration$/, /^track duration/, /^play duration milliseconds$/, /^duration ms$/]],
  ['isrc', [/^isrc$/]],
  ['platformId', [/^(apple ?music|catalog|item|track|song|media) ?(id|identifier)$/, /^persistent id$/, /^adam id$/]],
  ['liked', [/^(liked|like|loved|favorite|favourite|is favorite|is favourite|favorited)( y\/n)?$/, /^like(d)? status$/, /^rating( value)?$/, /^preference$/]],
  ['likedAt', [/^(date|time)( liked| loved| favorited| added)?$/, /^liked date$/, /^event date( time)?$/, /^transaction date$/, /^created( at| date)?$/, /^timestamp$/, /^date$/]],
  ['playlist', [/^playlist( name)?$/]],
  ['url', [/^url$/, /^link$/, /^apple music url$/]],
]

function roleOf(header) {
  const k = normKey(header)
  if (!k) return null
  for (const [role, patterns] of ROLE_PATTERNS) {
    for (const p of patterns) if (p.test(k)) return role
  }
  return null
}

/** 从一行里判断「是点赞」：没有 like 列 → null（未知）；有列 → true/false。 */
function isLiked(value) {
  if (value == null) return false
  const v = typeof value === 'number' ? value : text(value).toLowerCase()
  if (typeof v === 'number') return v > 0
  if (['1', 'y', 'yes', 'true', 'liked', 'love', 'loved', 'favorite', 'favourited', 'favorited', 'like', 'add', 'added', '是'].includes(v)) return true
  if (['0', 'n', 'no', 'false', 'disliked', 'removed', 'deleted', 'unliked', '否', ''].includes(v)) return false
  return null
}

const KEY_ROLES = {
  title: ['name', 'title', 'songName', 'trackName', 'song', 'track', 'itemName', 'mediaItemName', 'itemTitle', 'item title', 'song title', 'track name', 'track title', 'media item title'],
  artist: ['artist', 'artistName', 'songArtist', 'trackArtist', 'albumArtist', 'artist name'],
  album: ['album', 'albumName', 'releaseTitle', 'album name'],
  durationMs: ['duration', 'durationMs', 'durationInMillis', 'durationInMillis', 'playDurationMilliseconds', 'duration (ms)', 'duration in ms'],
  isrc: ['isrc'],
  platformId: ['platformId', 'id', 'itemId', 'trackId', 'songId', 'catalogId', 'persistentId', 'adamId', 'appleMusicId'],
  liked: ['liked', 'like', 'loved', 'favorite', 'favourite', 'favorited', 'rating', 'liked(Y/N)', 'likeStatus', 'isFavorite'],
  likedAt: ['likedAt', 'date', 'likedDate', 'dateLiked', 'dateAdded', 'eventDate', 'transactionDate', 'createdAt', 'timestamp', 'time', 'dateAndTime', 'date added'],
  playlist: ['playlist', 'playlistName'],
  url: ['url', 'link'],
}

function pick(obj, role) {
  const keys = Object.keys(obj || {})
  for (const k of KEY_ROLES[role] || []) {
    if (Object.prototype.hasOwnProperty.call(obj, k) && obj[k] != null && obj[k] !== '') return obj[k]
  }
  // 大小写 / 空格不敏感的兜底
  const want = new Set((KEY_ROLES[role] || []).map(normKey))
  for (const k of keys) {
    if (want.has(normKey(k)) && obj[k] != null && obj[k] !== '') return obj[k]
  }
  return undefined
}

function trackFromObject(obj, position) {
  const title = text(pick(obj, 'title'))
  if (!title) return null
  const durRaw = pick(obj, 'durationMs')
  const dur = num(durRaw)
  const durationMs = dur == null ? null : dur > 1e7 ? Math.round(dur / 1000) : Math.round(dur)
  const out = {
    platformId: text(pick(obj, 'platformId')) || null,
    title,
    artist: text(pick(obj, 'artist')),
    album: text(pick(obj, 'album')) || null,
    durationMs: durationMs && durationMs > 0 ? durationMs : null,
    isrc: text(pick(obj, 'isrc')) || undefined,
    url: text(pick(obj, 'url')) || null,
    likedAt: parseDate(pick(obj, 'likedAt')),
  }
  const likedRaw = pick(obj, 'liked')
  if (likedRaw !== undefined) out.liked = isLiked(likedRaw)
  const pl = text(pick(obj, 'playlist'))
  if (pl) out.playlist = pl
  if (position != null) out.position = position
  return out
}

/** 递归收集 JSON 里所有「像歌曲记录」的对象（数组元素或 data[].attributes）。 */
function walkJson(node, out, depth = 0) {
  if (!node || depth > 12 || out.length > 200000) return
  if (Array.isArray(node)) { for (const item of node) walkJson(item, out, depth + 1); return }
  if (typeof node !== 'object') return
  const direct = trackFromObject(node, null)
  if (direct) out.push(direct)
  else if (node.attributes && typeof node.attributes === 'object') {
    const merged = Object.assign({}, node.attributes, { platformId: node.id, url: node.attributes.url })
    const t = trackFromObject(merged, null)
    if (t) out.push(t)
  }
  for (const key of Object.keys(node)) {
    if (key === 'attributes') continue
    const v = node[key]
    if (v && typeof v === 'object') walkJson(v, out, depth + 1)
  }
}

/** 识别文件类型（按文件名 + 内容），返回 { kind, label }。 */
export function detectFileKind(name, content) {
  const n = text(name).toLowerCase()
  const head = text(content).slice(0, 400).toLowerCase()
  if (/\.json$/i.test(n) || /^\s*[{[]/.test(text(content))) {
    if (/"format"\s*:\s*"dsh-music-apple-music"/i.test(content)) return { kind: 'dsh-music-json', label: 'dsh-music 导出' }
    if (/like|liked|favorit|loved/i.test(n)) return { kind: 'apple-json-likes', label: 'Apple Music 点赞记录' }
    return { kind: 'apple-json-activity', label: 'Apple Music 资料库活动' }
  }
  if (/like|dislike|favorit|loved/i.test(n) || (head.includes('like') && head.includes('artist'))) return { kind: 'apple-csv-likes', label: 'Apple Music Likes and Dislikes' }
  if (/play|history|activity|listening/i.test(n)) return { kind: 'apple-csv-history', label: 'Apple Music 播放历史' }
  if (/track|library|song/i.test(n) && head.includes('title') || head.includes('song')) return { kind: 'apple-csv-library', label: 'Apple Music 资料库曲目' }
  return { kind: 'unknown', label: n || '未知文件' }
}

/**
 * 解析一份 Apple Music 相关文件，统一返回：
 * { format, source, accepted: boolean, reason?, favorites: {playlist, complete, count, tracks, note}, playlists: [], warnings: string[] }
 * accepted=false 表示内容可解析但不能作为收藏来源（例如播放历史）。
 * @param {string} name 文件名
 * @param {string} content 文本内容
 */
export function parseAppleExportFile(name, content) {
  const kind = detectFileKind(name, content)
  const warnings = []
  const src = String(content || '')
  if (kind.kind === 'dsh-music-json') {
    let json
    try { json = JSON.parse(src) } catch (err) { throw Object.assign(new Error('JSON 解析失败：' + err.message), { code: 'EBADJSON' }) }
    return normalizeOwnExport(json, name)
  }
  if (kind.kind === 'apple-json-likes' || kind.kind === 'apple-json-activity') {
    let json
    try { json = JSON.parse(src) } catch (err) { throw Object.assign(new Error('JSON 解析失败：' + err.message), { code: 'EBADJSON' }) }
    const items = []
    walkJson(json, items)
    const hasLikedCol = items.some((t) => t.liked !== undefined)
    const liked = items.filter((t) => (t.liked === undefined ? true : t.liked === true))
    const accepted = kind.kind === 'apple-json-likes' || hasLikedCol
    if (!accepted) warnings.push('文件里没有点赞/不喜欢标记，无法判断哪些是当前收藏')
    const grouped = groupByPlaylist(liked)
    return {
      format: 'dsh-music-apple-music', version: 1, source: 'apple-export', file: name, accepted,
      reason: accepted ? null : 'history-only',
      favorites: { playlist: null, complete: false, count: liked.length, tracks: liked, note: 'export-snapshot' },
      playlists: grouped,
      warnings,
    }
  }
  if (kind.kind.startsWith('apple-csv')) {
    const rows = parseCsv(src)
    if (rows.length < 2) throw Object.assign(new Error('CSV 没有数据行'), { code: 'EBADCSV' })
    const roles = rows[0].map(roleOf)
    const titleIdx = roles.indexOf('title')
    if (titleIdx === -1) throw Object.assign(new Error('CSV 表头里找不到歌曲名列：' + rows[0].slice(0, 8).join(' | ')), { code: 'EBADCSV' })
    const idx = (role) => roles.indexOf(role)
    const likedIdx = idx('liked')
    const tracks = []
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i]
      const title = text(r[titleIdx])
      if (!title) continue
      const raw = {}
      raw.title = title
      const artistI = idx('artist'); if (artistI !== -1) raw.artist = r[artistI]
      const albumI = idx('album'); if (albumI !== -1) raw.album = r[albumI]
      const durI = idx('durationMs'); if (durI !== -1) raw.durationMs = r[durI]
      const isrcI = idx('isrc'); if (isrcI !== -1) raw.isrc = r[isrcI]
      const idI = idx('platformId'); if (idI !== -1) raw.platformId = r[idI]
      const urlI = idx('url'); if (urlI !== -1) raw.url = r[urlI]
      const dateI = idx('likedAt'); if (dateI !== -1) raw.likedAt = r[dateI]
      const plI = idx('playlist'); if (plI !== -1) raw.playlist = r[plI]
      const t = trackFromObject(raw, null)
      if (!t) continue
      if (likedIdx !== -1) t.liked = isLiked(r[likedIdx])
      tracks.push(t)
    }
    const hasLikedCol = likedIdx !== -1
    let liked = tracks
    if (hasLikedCol) liked = tracks.filter((t) => t.liked === true)
    const historyOnly = kind.kind === 'apple-csv-history' && !hasLikedCol
    if (!hasLikedCol) warnings.push('CSV 没有「点赞」列：' + (historyOnly ? '播放历史不代表当前收藏，已拒绝导入' : '将把全部行视为收藏，请自行确认'))
    if (!tracks.length) warnings.push('没有解析到任何歌曲行')
    return {
      format: 'dsh-music-apple-music', version: 1, source: 'apple-export', file: name,
      accepted: !historyOnly && tracks.length > 0,
      reason: historyOnly ? 'history-only' : (tracks.length ? null : 'empty'),
      favorites: { playlist: null, complete: false, count: liked.length, tracks: liked, note: 'export-snapshot' },
      playlists: groupByPlaylist(liked),
      warnings,
    }
  }
  throw Object.assign(new Error('无法识别的文件类型：' + kind.label + '（支持 dsh-music 导出的 JSON、Apple Music Likes and Dislikes.csv、Library Activity.json）'), { code: 'EUNKNOWNFILE' })
}

function groupByPlaylist(tracks) {
  const map = new Map()
  for (const t of tracks) {
    if (!t.playlist) continue
    if (!map.has(t.playlist)) map.set(t.playlist, { id: 'export:' + t.playlist, name: t.playlist, description: null, favorite: false, kind: 'user', complete: false, count: 0, tracks: [] })
    const pl = map.get(t.playlist)
    pl.tracks.push(Object.assign({}, t, { position: pl.tracks.length + 1 }))
  }
  return [...map.values()]
}

function normalizeOwnExport(json, name) {
  if (!json || typeof json !== 'object' || !json.favorites && !Array.isArray(json.playlists)) {
    throw Object.assign(new Error('不是 dsh-music 导出的 Apple Music 文件'), { code: 'EBADJSON' })
  }
  const clean = (t, i) => {
    const title = text(t.title)
    if (!title) return null
    return {
      platformId: t.platformId ? text(t.platformId) : null,
      catalogId: t.catalogId ? text(t.catalogId) : null,
      title, artist: text(t.artist), album: t.album ? text(t.album) : null,
      durationMs: num(t.durationMs) > 0 ? Math.round(num(t.durationMs)) : null,
      artwork: t.artwork ? text(t.artwork) : null, url: t.url ? text(t.url) : null,
      isrc: t.isrc ? text(t.isrc) : undefined, likedAt: parseDate(t.likedAt) || parseDate(json.exportedAt),
      trackNumber: num(t.trackNumber) || null, discNumber: num(t.discNumber) || null, position: t.position != null ? num(t.position) : i + 1,
    }
  }
  const fav = json.favorites && typeof json.favorites === 'object' ? json.favorites : null
  const favTracks = fav && Array.isArray(fav.tracks) ? fav.tracks.map(clean).filter(Boolean) : []
  const playlists = (Array.isArray(json.playlists) ? json.playlists : []).filter((p) => p && typeof p === 'object').map((p) => ({
    id: p.id ? text(p.id) : 'export:' + text(p.name),
    name: text(p.name) || '未命名歌单', description: p.description ? text(p.description) : null,
    favorite: !!p.favorite, kind: p.kind || (p.favorite ? 'favorites' : 'user'), complete: p.complete !== false,
    count: Array.isArray(p.tracks) ? p.tracks.length : 0,
    tracks: (Array.isArray(p.tracks) ? p.tracks : []).map(clean).filter(Boolean),
  }))
  const warnings = []
  if (fav && fav.complete === false) warnings.push(fav.note === 'no-favorites-playlist' ? '导出时没有找到「喜爱的歌曲」歌单' : '导出的收藏列表不完整')
  return {
    format: 'dsh-music-apple-music', version: 1, source: 'dsh-music-file', file: name, accepted: favTracks.length > 0 || playlists.length > 0,
    reason: favTracks.length || playlists.length ? null : 'empty',
    favorites: fav ? { playlist: fav.playlist || null, complete: fav.complete !== false, count: favTracks.length, tracks: favTracks, note: fav.note || null } : { playlist: null, complete: false, count: 0, tracks: [], note: 'missing' },
    playlists, warnings,
  }
}

/** 从一批 CSV/JSON 文件里选出收藏来源（优先 Likes and Dislikes / dsh-music 导出）。 */
export function selectFavoritesSource(parsed) {
  const accepted = parsed.filter((p) => p && p.accepted && p.favorites && p.favorites.tracks.length)
  if (!accepted.length) return { favorites: null, playlists: [], rejected: parsed.filter((p) => p && !p.accepted) }
  const rank = (p) => (p.source === 'dsh-music-file' ? 0 : p.favorites.complete ? 1 : 2)
  accepted.sort((a, b) => rank(a) - rank(b))
  const primary = accepted[0]
  const playlists = []
  const seen = new Set()
  for (const p of parsed) for (const pl of p.playlists || []) {
    if (!pl.tracks.length || seen.has(pl.name)) continue
    seen.add(pl.name)
    playlists.push(pl)
  }
  if (primary.playlists) for (const pl of primary.playlists) if (pl.tracks.length && !seen.has(pl.name)) { seen.add(pl.name); playlists.push(pl) }
  return { favorites: primary.favorites, playlists, rejected: parsed.filter((p) => p && !p.accepted) }
}

export { US as _US }
