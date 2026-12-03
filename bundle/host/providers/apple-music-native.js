/** Apple Music 原生适配器（方案 D · macOS Music.app AppleScript）。
 * 思路：macOS 上 Music.app 登录同一 Apple ID 并开启「同步资料库」后，iCloud 音乐资料库里的
 * 「喜爱的歌曲」会以 track.favorited = true 落到本地资料库；用户歌单也会同步成本地 user playlist。
 * 我们只读这些属性（不写、不改、不碰凭证），用 osascript 子进程取回一份制表符分隔的文本再解析。
 * 已实测（macOS 27.2.1 / Music 1.x）：
 *  - 对已求值的列表取属性会 -1728，必须用 `a reference to (every track of … whose …)` 再取属性；
 *  - 变量名不能叫 names/ids 等术语（会被解析成 «constant»）；
 *  - `whose special kind is not folder and special kind is not Genius` 有解析歧义（Genius 被当属性）；
 *  - `date as «class isot»` 在 tell 块内得到 data 无法转 text，改为本地拼 year/month/day/time。 */

import { spawn } from 'node:child_process'

const US = '\x1f'
const RS = '\x1e'

const FAVORITES_SCRIPT = `on pad(n)
	if n < 10 then return "0" & (n as text)
	return n as text
end pad
on iso(x)
	set secs to time of x
	return (year of x as text) & "-" & my pad(month of x as integer) & "-" & my pad(day of x) & "T" & my pad(secs div 3600) & ":" & my pad((secs mod 3600) div 60) & ":" & my pad(secs mod 60)
end iso
on run
	set us to (character id 31)
	if application "Music" is not running then return "NOT_RUNNING" & linefeed
	set out to {}
	tell application "Music"
		set lib to library playlist 1
		set q to (a reference to (every track of lib whose favorited is true))
		set lids to persistent ID of q
		set lnames to name of q
		set lartists to artist of q
		set lalbums to album of q
		set ldurs to duration of q
		set ldiscs to disc number of q
		set lnums to track number of q
		set lyrs to year of q
		set ldates to date added of q
	end tell
	set n to count of lids
	repeat with i from 1 to n
		if item i of lartists is missing value then set item i of lartists to ""
		if item i of lalbums is missing value then set item i of lalbums to ""
		if item i of ldurs is missing value then set item i of ldurs to 0
		if item i of ldiscs is missing value then set item i of ldiscs to 0
		if item i of lnums is missing value then set item i of lnums to 0
		if item i of lyrs is missing value then set item i of lyrs to 0
		if item i of ldates is missing value then set item i of ldates to (current date)
		set end of out to "T" & us & ((item i of lids) as text) & us & ((item i of lnames) as text) & us & (item i of lartists) & us & (item i of lalbums) & us & ((item i of ldurs) as text) & us & ((item i of ldiscs) as text) & us & ((item i of lnums) as text) & us & ((item i of lyrs) as text) & us & my iso(item i of ldates)
	end repeat
	set AppleScript's text item delimiters to linefeed
	set res to out as text
	set AppleScript's text item delimiters to ""
	return "OK" & linefeed & res
end run`

const PLAYLISTS_SCRIPT = `on pad(n)
	if n < 10 then return "0" & (n as text)
	return n as text
end pad
on iso(x)
	set secs to time of x
	return (year of x as text) & "-" & my pad(month of x as integer) & "-" & my pad(day of x) & "T" & my pad(secs div 3600) & ":" & my pad((secs mod 3600) div 60) & ":" & my pad(secs mod 60)
end iso
on run
	set us to (character id 31)
	set rs to (character id 30)
	if application "Music" is not running then return "NOT_RUNNING" & linefeed
	set out to {}
	tell application "Music"
		set pls to (every user playlist)
		repeat with pl in pls
			set psk to ((special kind of pl) as text)
			if psk is not "folder" and psk is not "Genius" then
				set tq to (a reference to (every track of pl))
				set lids to persistent ID of tq
				set lnames to name of tq
				set lartists to artist of tq
				set lalbums to album of tq
				set ldurs to duration of tq
				set ldiscs to disc number of tq
				set lnums to track number of tq
				set lyrs to year of tq
				set ldates to date added of tq
				set n to count of lids
				set pdesc to description of pl
				if pdesc is missing value then set pdesc to ""
				set psmart to smart of pl
				set pshared to shared of pl
				set end of out to "P" & us & ((persistent ID of pl) as text) & us & ((name of pl) as text) & us & pdesc & us & psk & us & (psmart as text) & us & (pshared as text) & us & (n as text)
				repeat with i from 1 to n
					if item i of lartists is missing value then set item i of lartists to ""
					if item i of lalbums is missing value then set item i of lalbums to ""
					if item i of ldurs is missing value then set item i of ldurs to 0
					if item i of ldiscs is missing value then set item i of ldiscs to 0
					if item i of lnums is missing value then set item i of lnums to 0
					if item i of lyrs is missing value then set item i of lyrs to 0
					if item i of ldates is missing value then set item i of ldates to (current date)
					set end of out to "T" & us & ((item i of lids) as text) & us & ((item i of lnames) as text) & us & (item i of lartists) & us & (item i of lalbums) & us & ((item i of ldurs) as text) & us & ((item i of ldiscs) as text) & us & ((item i of lnums) as text) & us & ((item i of lyrs) as text) & us & my iso(item i of ldates) & us & (i as text) & rs
				end repeat
			end if
		end repeat
	end tell
	set AppleScript's text item delimiters to linefeed
	set res to out as text
	set AppleScript's text item delimiters to ""
	return "OK" & linefeed & res
end run`

function text(value) {
  return value == null ? '' : String(value)
}

/** AppleScript 的 `missing value` 占位 → 空串（脚本端已尽量替换，这里兜底）。 */
function val(value) {
  if (value == null) return ''
  const s = String(value).trim()
  return s === 'missing value' || s === '«class msng»' ? '' : s
}

function durationToMs(value) {
  const n = Number.parseFloat(value)
  if (!Number.isFinite(n) || n <= 0) return null
  return Math.round(n * 1000)
}

/** 「YYYY-MM-DDTHH:mm:ss」（Music 所在机器的本地时间）→ ISO（带本机时区偏移）；解析不了返回 null。 */
export function parseAppleDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(text(value))
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]))
  const ts = d.getTime()
  return Number.isFinite(ts) ? new Date(ts).toISOString() : null
}

function trackFromFields(f, position) {
  const out = {
    platformId: val(f[0]),
    title: val(f[1]),
    artist: val(f[2]),
    album: val(f[3]) || null,
    durationMs: durationToMs(val(f[4])),
    discNumber: Number.parseInt(val(f[5]), 10) > 0 ? Number.parseInt(val(f[5]), 10) : null,
    trackNumber: Number.parseInt(val(f[6]), 10) > 0 ? Number.parseInt(val(f[6]), 10) : null,
    year: Number.parseInt(val(f[7]), 10) > 0 ? Number.parseInt(val(f[7]), 10) : null,
    likedAt: parseAppleDate(val(f[8])),
  }
  if (position != null) out.position = position
  return out
}

/** 解析 favorites 脚本输出。 */
/** 首行判定：脚本自己打印 OK / NOT_RUNNING；若拿到的是 osascript 原始报错（-600 / isn't running）也归为未运行。 */
function headState(stdout) {
  const lines = text(stdout).split(/\r?\n/).filter(Boolean)
  if (lines[0] === 'NOT_RUNNING') return { lines, state: 'not-running' }
  if (lines[0] === 'OK') return { lines, state: 'ok' }
  if (/isn.?t running|-600\b|Application isn’t running/i.test(text(stdout))) return { lines, state: 'not-running' }
  return { lines, state: 'unexpected-output' }
}

/** 解析 favorites 脚本输出：首行 OK，随后每行一条曲目 `T<US>...`。 */
export function parseFavoritesScriptOutput(stdout) {
  const { lines, state } = headState(stdout)
  if (state !== 'ok') return { ok: false, reason: state, tracks: [] }
  const tracks = []
  for (const line of lines.slice(1)) {
    if (!line.startsWith('T')) continue
    const f = line.slice(2).split(US)
    if (f.length < 9) continue
    const t = trackFromFields(f, null)
    if (t.title || t.platformId) tracks.push(t)
  }
  return { ok: true, tracks }
}

/** 解析 playlists 脚本输出：P 行后跟若干 T 行（T 行末尾用 RS 带顺序号）。 */
export function parsePlaylistsScriptOutput(stdout) {
  const { lines, state } = headState(stdout)
  if (state !== 'ok') return { ok: false, reason: state, playlists: [] }
  const playlists = []
  let current = null
  for (const line of lines.slice(1)) {
    if (line.startsWith('P')) {
      const f = line.slice(2).split(US)
      current = {
        id: text(f[0]),
        name: text(f[1]),
        description: text(f[2]) || null,
        specialKind: text(f[3]) || 'none',
        smart: f[4] === 'true',
        shared: f[5] === 'true',
        complete: true,
        count: Number.parseInt(f[6], 10) || 0,
        tracks: [],
      }
      playlists.push(current)
    } else if (line.startsWith('T') && current) {
      const body = line.slice(2)
      const rsAt = body.lastIndexOf(RS)
      const fields = (rsAt === -1 ? body : body.slice(0, rsAt)).split(US)
      const position = rsAt === -1 ? null : Number.parseInt(body.slice(rsAt + 1), 10)
      if (fields.length < 9) continue
      current.tracks.push(trackFromFields(fields, Number.isFinite(position) ? position : current.tracks.length + 1))
    }
  }
  return { ok: true, playlists }
}

/** 用 osascript 执行脚本（脚本走 stdin，避免临时文件与引号转义问题）。 */
export function runAppleScript(script, { spawnImpl = spawn, timeoutMs = 120000, env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawnImpl('osascript', [], { stdio: ['pipe', 'pipe', 'pipe'], env })
    let stdout = ''
    let stderr = ''
    let done = false
    const finish = (fn, value) => { if (!done) { done = true; clearTimeout(timer); fn(value) } }
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      finish(reject, Object.assign(new Error('osascript timeout after ' + timeoutMs + 'ms'), { code: 'ETIMEOUT' }))
    }, timeoutMs)
    child.on('error', (err) => finish(reject, err))
    child.on('close', (code) => {
      if (code === 0) finish(resolve, stdout)
      else {
        const detail = (stderr || '').trim().split(/\r?\n/)[0] || ('exit ' + code)
        const err = Object.assign(new Error('osascript failed: ' + detail), { code: 'EAPPLESCRIPT', status: code })
        finish(reject, err)
      }
    })
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.stdin.on('error', () => {})
    child.stdin.end(script)
  })
}

export const FAVORITE_PLAYLIST_NAMES = [
  'favorite songs', 'favourite songs', 'favorites', 'favourites',
  '喜爱的歌曲', '最爱的歌曲', '喜愛的歌曲', '最愛的歌曲',
  'お気に入りの曲', 'お気に入り', '좋아하는 곡', '즐겨찾는 곡',
  'titres favoris', 'morceaux favoris', 'morceaux préférés', 'lieblingssongs', 'favoriete nummers',
  'canciones favoritas', 'canções favoritas', 'brani preferiti', 'избранные треки', 'избранное',
  'ulubione utwory', 'favoritter', 'favoriter', 'suosikit', 'favoris', 'oblíbené skladby', 'beğenilen şarkılar',
]

const normName = (value) => text(value).toLowerCase().replace(/\s+/g, ' ').replace(/[「」『』“”"']/g, '').trim()
const FAV_NAME_SET = new Set(FAVORITE_PLAYLIST_NAMES.map(normName))
export const isFavoritePlaylistName = (name) => FAV_NAME_SET.has(normName(name))

/**
 * 创建 macOS 原生适配器。所有方法都返回 Promise；非 macOS 平台 `supported` 为 false，调用会 reject(code EUNSUPPORTED)。
 * @param {{ platform?: string, spawnImpl?: Function, timeoutMs?: number, logger?: {warn: Function}, now?: Function }} options
 */
export function createAppleMusicNative(options = {}) {
  const platform = options.platform || process.platform
  const spawnImpl = options.spawnImpl || spawn
  const timeoutMs = options.timeoutMs || 120000
  const logger = options.logger
  const warn = (message) => logger?.warn?.(message)

  async function runScript(script) {
    if (platform !== 'darwin') throw Object.assign(new Error('Apple Music native adapter requires macOS'), { code: 'EUNSUPPORTED' })
    try {
      return await runAppleScript(script, { spawnImpl, timeoutMs })
    } catch (err) {
      warn('apple-music native: ' + (err && err.message))
      throw err
    }
  }

  return {
    platform: 'darwin',
    get supported() { return platform === 'darwin' },

    /** 读取「喜爱的歌曲」= 本地资料库里 favorited 为 true 的曲目。 */
    async favorites() {
      const out = await runScript(FAVORITES_SCRIPT)
      const parsed = parseFavoritesScriptOutput(out)
      if (!parsed.ok) throw Object.assign(new Error(parsed.reason === 'not-running' ? 'Music.app is not running' : 'unexpected osascript output'), { code: parsed.reason === 'not-running' ? 'EMUSICNOTRUNNING' : 'EAPPLESCRIPT' })
      return { tracks: parsed.tracks, count: parsed.tracks.length }
    },

    /** 读取全部用户歌单（含从 iCloud 同步下来的歌单），保留曲目顺序。 */
    async playlists() {
      const out = await runScript(PLAYLISTS_SCRIPT)
      const parsed = parsePlaylistsScriptOutput(out)
      if (!parsed.ok) throw Object.assign(new Error(parsed.reason === 'not-running' ? 'Music.app is not running' : 'unexpected osascript output'), { code: parsed.reason === 'not-running' ? 'EMUSICNOTRUNNING' : 'EAPPLESCRIPT' })
      for (const pl of parsed.playlists) pl.favorite = isFavoritePlaylistName(pl.name)
      return { playlists: parsed.playlists }
    },

    /** 探测：平台是否支持、Music 是否在运行（用于 UI 状态与是否可自动同步的判断）。 */
    async status() {
      if (platform !== 'darwin') return { supported: false, platform, running: false, automation: null }
      try {
        const out = await runAppleScript('tell application "System Events" to return (application process "Music" exists) as text', { spawnImpl, timeoutMs: 8000 })
        return { supported: true, platform, running: text(out).trim() === 'true', automation: true }
      } catch (err) {
        // System Events 也需要自动化权限；被拒时记为 automation:false，同步时再给用户明确提示
        return { supported: true, platform, running: false, automation: false, error: err?.message || String(err) }
      }
    },
  }
}
