/** 清单 §3.5：模型点歌——`music_control` 工具（play / pause / next / previous）。
 *
 * 工具跑在主机，出声在浏览器：主机只做「找歌 + 排队 + 等回执」，动作由客户端的常驻执行者取走、执行、回写结果
 * （执行者挂在插件 apply() 上，不随面板卸载——面板从没打开过也能播）。
 *  - 客户端长轮询 GET /dsh-music/api/control/pending?wait=25000：没动作就挂着（最多 MAX_WAIT_MS），有动作立刻回。
 *  - play 只交给一扇窗口（先到先得）；pause / next / previous 广播给所有在等的窗口，各自判断「是不是我在放」再执行，
 *    主机拿到第一份成功回执就算数（多窗口时只有正在出声的那扇会真的动）。
 *  - 回执最多等 RESULT_WAIT_MS：没人来取 / 没人回 → 如实告诉模型，不让它干等。
 *  - 只读曲库：不下载、不删文件、不改歌单。写入类动作一律不加。
 *    工具名和 dsh-music-panel 的 music_control 对齐（模型换插件不用换说法），实现自写。
 */

import { collectPlayablePool, packPlayableTrack } from './playable-pool.js'

export const ACTIONS = Object.freeze(['play', 'pause', 'next', 'previous'])
export const MAX_QUEUE = 50 // 一次 play 最多排多少首（「放周杰伦的歌」会把匹配到的排成一队）
export const MAX_WAIT_MS = 25000 // 长轮询最多挂多久
export const RESULT_WAIT_MS = 6000 // 工具等回执的上限
export const ANNOUNCE_MS = 1500 // 广播类动作在收件箱里留多久（刚才正忙的窗口下一次轮询还赶得上）
export const GRACE_MS = 300 // 广播类：第一份回执不是成功时，再给别人这么久
export const SCAN_WAIT_MS = 8000 // 曲库从没扫过时最多等扫描这么久
export const QUERY_MAX = 200

const DIAG_HINT = '播放异常先用 music_diagnostics 看日志，不要凭现象猜。'

/** 找歌用的归一：小写，标点 / 空白都当分隔符。 */
export function normalizeText(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\s\-_—–·・,，。!！?？'"`´“”‘’()（）[\]【】{}<>《》/\\|~～+*=]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

export function tokenize(query) {
  return normalizeText(query).split(' ').filter(Boolean).slice(0, 6)
}

/** 曲库里找歌：空格分开的每个词都要出现在 歌名 / 歌手 / 专辑 里；歌名全中 > 歌名 + 歌手 > 只沾到专辑。artist 给了就先按歌手筛。
 *  同分保持曲库原顺序（sort 是稳定的）。只按歌手筛（不给 query）时全部 1 分。 */
export function matchTracks(tracks, { query, artist } = {}) {
  const tokens = tokenize(query)
  const needle = normalizeText(artist)
  const out = []
  for (const track of tracks) {
    if (!track || !track.id) continue
    const title = normalizeText(track.title)
    const who = normalizeText(track.artist)
    if (needle && !`${who} ${normalizeText(track.album)}`.includes(needle)) continue
    if (!tokens.length) {
      out.push({ track, score: 1 })
      continue
    }
    const hay = `${title} ${who} ${normalizeText(track.album)}`
    if (!tokens.every((tok) => hay.includes(tok))) continue
    const titleArtist = `${title} ${who}`
    let score = title.includes(tokens.join(' ')) ? 100 : tokens.every((tok) => title.includes(tok)) ? 90 : tokens.every((tok) => titleArtist.includes(tok)) ? 70 : 40
    if (title === tokens.join(' ')) score += 20
    if (needle) score += 10
    out.push({ track, score })
  }
  return out.sort((a, b) => b.score - a.score)
}

/** 两个字符串最长的公共子串有多长（找歌没找到时，拿它挑「名字最接近的」）。 */
function commonLength(a, b) {
  let best = 0
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      let k = 0
      while (i + k < a.length && j + k < b.length && a[i + k] === b[j + k]) k++
      if (k > best) best = k
    }
  }
  return best
}

/** 没找到时的提示：歌名和关键字有 ≥ 2 个字（关键字只有 1 个字时要 1 个字）重合的，重合多的在前，同名同歌手只留一条。 */
export function nearTracks(tracks, query, limit = 3) {
  const tokens = tokenize(query)
  if (!tokens.length) return []
  const min = Math.min(2, Math.max(...tokens.map((tok) => tok.length)))
  const scored = []
  for (const track of tracks) {
    if (!track || !track.id) continue
    const title = normalizeText(track.title)
    let overlap = 0
    for (const tok of tokens) {
      const n = commonLength(title, tok)
      if (n > overlap) overlap = n
    }
    if (overlap >= min) scored.push({ track, overlap })
  }
  scored.sort((a, b) => b.overlap - a.overlap)
  const seen = new Set()
  const out = []
  for (const { track } of scored) {
    const key = `${normalizeText(track.title)}|${normalizeText(track.artist)}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(track)
    if (out.length >= limit) break
  }
  return out
}

/** 动作队列：客户端长轮询来取，执行完回写；工具 submit() 拿到回执（或超时）才返回。 */
export function createControlQueue({ resultWaitMs = RESULT_WAIT_MS, announceMs = ANNOUNCE_MS, graceMs = GRACE_MS, maxWaitMs = MAX_WAIT_MS, now = Date.now } = {}) {
  let seq = 0
  const waiters = new Set() // 正在长轮询的窗口
  const inbox = [] // 排进来了、还没执行完的动作：play 被第一扇窗口取走就出队；广播类回执齐了或超时才出队
  const open = new Map() // id → 这一单的状态

  function finish(state, how) {
    if (!open.has(state.entry.id)) return
    open.delete(state.entry.id)
    clearTimeout(state.timer)
    clearTimeout(state.grace)
    const at = inbox.indexOf(state.entry)
    if (at >= 0) inbox.splice(at, 1)
    const good = state.replies.find((r) => r && r.ok)
    state.resolve({ entry: state.entry, result: good || state.replies[0] || null, replies: state.replies.slice(), how, taken: state.taken, expect: state.expect })
  }

  function handTo(waiter, actions) {
    waiters.delete(waiter)
    clearTimeout(waiter.timer)
    waiter.resolve({ actions })
  }

  /** 排一个动作进去，等回执。entry: { action, fanout, ...载荷 }。 */
  function submit(entry) {
    const full = { ...entry, id: `c${++seq}`, created: now() }
    let resolve
    const done = new Promise((res) => { resolve = res })
    const state = { entry: full, resolve, replies: [], expect: 0, taken: false, timer: null, grace: null, served: new Set() }
    state.timer = setTimeout(() => finish(state, 'timeout'), resultWaitMs)
    open.set(full.id, state)
    const live = [...waiters]
    if (full.fanout) {
      inbox.push(full)
      // 广播给所有在等的窗口；同一扇（同一个 cid）不重复给
      for (const waiter of live) {
        if (waiter.cid && state.served.has(waiter.cid)) continue
        if (waiter.cid) state.served.add(waiter.cid)
        state.expect += 1
        handTo(waiter, [full])
      }
    } else if (live.length) {
      state.taken = true
      handTo(live[0], [full]) // play 只给一扇
    } else {
      inbox.push(full)
    }
    return done
  }

  /** 客户端来取：收件箱里有就立刻给；没有就挂到 wait 毫秒（≤ MAX_WAIT_MS）。
   *  onClose(cancel)：连接断了就别再挂着。cid：这一扇窗口的固定标识（广播类动作同一扇只给一次）。 */
  async function pending(waitMs = 0, { onClose, cid } = {}) {
    const who = typeof cid === "string" && cid ? cid.slice(0, 64) : ""
    const wait = Math.max(0, Math.min(Number(waitMs) || 0, maxWaitMs))
    const actions = []
    const at = now()
    for (const entry of inbox.slice()) {
      const state = open.get(entry.id)
      if (!state) continue
      if (entry.fanout) {
        if (at - entry.created > announceMs) continue
        if (who && state.served.has(who)) continue
        if (who) state.served.add(who)
        state.expect += 1
        actions.push(entry)
      } else if (!state.taken) {
        state.taken = true
        actions.push(entry)
        inbox.splice(inbox.indexOf(entry), 1)
      }
    }
    if (actions.length || !wait) return { actions }
    return new Promise((resolve) => {
      const waiter = { resolve, timer: null, cid: who }
      waiter.timer = setTimeout(() => handTo(waiter, []), wait)
      waiters.add(waiter)
      if (typeof onClose === 'function') {
        onClose(() => {
          if (waiters.delete(waiter)) handTo(waiter, [])
        })
      }
    })
  }

  /** 客户端回执。单播：第一份就定；广播：第一份成功的定，都不成功就等齐（差一拍也没来 → GRACE_MS 后按已有的算）。 */
  function report(id, result) {
    const state = open.get(String(id ?? ''))
    if (!state) return false
    state.replies.push(result || {})
    if (!state.entry.fanout || (result && result.ok) || state.replies.length >= Math.max(1, state.expect)) {
      finish(state, 'reported')
    } else if (!state.grace) {
      state.grace = setTimeout(() => finish(state, 'grace'), graceMs)
    }
    return true
  }

  function dispose() {
    for (const state of [...open.values()]) finish(state, 'dispose')
    for (const waiter of [...waiters]) handTo(waiter, [])
  }

  function stats() {
    return { waiting: waiters.size, open: open.size, queued: inbox.length }
  }

  return { submit, pending, report, dispose, stats }
}

const pack = (t) => (t ? { id: t.id, title: t.title, artist: t.artist || '', album: t.album || '' } : null)
const label = (t) => (t && t.title ? `《${t.title}》${t.artist ? ` — ${t.artist}` : ''}` : '')

/** 回执 → 给模型看的话。ok=false 时一定说清是哪一种、下一步怎么办。 */
export function describe(entry, outcome) {
  const { result, how, taken, expect } = outcome
  const r = result || {}
  const base = { ok: !!r.ok, action: entry.action, reason: r.ok ? 'ok' : r.reason || (how === 'timeout' ? (entry.fanout ? (expect ? 'no-reply' : 'no-client') : taken ? 'no-reply' : 'no-client') : how), track: pack(r.track) || null, count: entry.count || 0, suggestions: entry.suggestions || [] }
  const who = label(r.track)
  let text = ''
  if (entry.action === 'play') {
    const seekNote = r.ok && Number.isFinite(entry.seekSec) && entry.seekSec > 0
      ? `（已跳至 ${Math.floor(entry.seekSec / 60)}:${String(Math.floor(entry.seekSec % 60)).padStart(2, '0')} 切入）`
      : ''
    if (r.ok) {
      if (r.resumed) text = `已继续播放：${who}${seekNote}。`
      else if (r.shuffle) text = `曲库里随机放：${who}${seekNote}。`
      else if (entry.mystery) {
        text = `已开启盲盒试听${seekNote}（曲名已对界面遮面，可引导用户听前奏/副歌猜歌）。`
      } else {
        text = `已开始播放：${who}${r.track && r.track.album ? `（专辑：${r.track.album}）` : ''}${seekNote}。`
        if (entry.count > 1) text += `同一批匹配到的另外 ${entry.count - 1} 首排在它后面，播完自动接着放。`
      }
    } else if (base.reason === 'not-found') {
      const names = (entry.suggestions || []).map(label)
      text = `曲库里没有匹配「${entry.query}」的歌。${names.length ? `名字最接近的是：${names.join('；')}。可以改报这些名字再试。` : '也没有名字相近的歌。'}`
    } else if (base.reason === 'needs-gesture') text = `歌已经选好（${who}），但浏览器拦住了自动播放：需要用户在应用窗口里点一下播放键才会出声。`
    else if (base.reason === 'empty-library') text = '曲库里还没有歌（没扫到任何文件），先在面板里添加音乐文件夹。'
    else if (base.reason === 'missing') text = `刚匹配到的歌（${entry.query}）这会儿又不在曲库里了，可能刚被移走。`
    else if (base.reason === 'play-failed') text = `${who} 放不出来${r.hint ? `：${r.hint}` : ''}。${DIAG_HINT}`
    else if (base.reason === 'no-sound') text = `歌已经选好（${who}），但一直没出声（可能还在加载，或这个文件放不了）。${DIAG_HINT}`
    else if (base.reason === 'no-client') text = '播放指令排好了，但没有打开着的应用窗口来执行（插件界面从没加载过，或窗口都关了）。打开 DeepSeek Harness 的窗口后再试。'
    else if (base.reason === 'no-reply') text = `播放指令已经交给应用窗口，但没等到结果。${DIAG_HINT}`
    else text = `没能播放：${base.reason}。${DIAG_HINT}`
  } else if (entry.action === 'pause') {
    if (r.ok) text = `已暂停：${who}。`
    else if (base.reason === 'not-playing') text = '现在没有在放歌，不用暂停。'
    else if (base.reason === 'no-client') text = '没有打开着的应用窗口，暂停指令没人执行。'
    else text = `没能暂停：${base.reason}。${DIAG_HINT}`
  } else {
    const verb = entry.action === 'next' ? '下一首' : '上一首'
    if (r.ok) text = r.restarted ? `已从头播放：${who}。` : entry.action === 'next' ? `已切到下一首：${who}。` : `已回到上一首：${who}。`
    else if (base.reason === 'not-playing') text = '现在没有在放歌。要放歌用 play，写歌名或歌手。'
    else if (base.reason === 'no-client') text = `没有打开着的应用窗口，${verb}的指令没人执行。`
    else text = `没能切到${verb}：${base.reason}。${DIAG_HINT}`
  }
  return { ...base, text }
}

/** music_control 工具定义。注册见 main.js：tools 服务在才注册。 */
export function createControlTool({ control, library, likes, storage, diagnostics, scanWaitMs = SCAN_WAIT_MS }) {
  const log = (msg, data) => { try { diagnostics?.log?.('info', msg, data) } catch { /* 诊断日志写不进去不影响工具 */ } }
  /** 曲库从没扫过就先扫（最多等 scanWaitMs），同时合并 likes.json 已核实可播的在线喜欢曲目。 */
  async function tracks() {
    const { tracks: pool } = await collectPlayablePool({ library, likes, storage, scanWaitMs })
    return pool
  }

  return {
    name: 'music_control',
    description:
      '控制 dsh-music 音乐插件的播放（本地曲库 + 已同步在线可播的「我喜欢」歌曲）。动作：play＝放歌（query 写歌名 / 歌手 / 精确 trackId，' +
      '如「晴天」「周杰伦 晴天」；可选 artist 只在这位歌手的歌里找；可选 seekSec 直接从副歌/歌词金句秒数切入；可选 mystery 盲盒试听；不写 query＝接着放 / 随机放）；' +
      'pause＝暂停；next＝下一首；previous＝上一首。' +
      '正常两秒内生效，音乐面板不需要是打开的。play 会回「已开始播放 / 曲库里没有，最接近的是 ×× / 需要用户点一下页面才能出声」，' +
      '照着回话。播放失败先用 music_diagnostics 看日志，不要凭现象猜。只读曲库：不下载、不删文件、不改歌单。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: [...ACTIONS], description: 'play / pause / next / previous' },
        query: { type: 'string', description: 'play 用：歌名、歌手或精确 trackId；不写＝接着放 / 随机放' },
        artist: { type: 'string', description: 'play 可选：只在这位歌手的歌里找' },
        seekSec: { type: 'number', minimum: 0, maximum: 7200, description: 'play 可选：起播后立即跳到的秒数（如副歌或金句前 3 秒）' },
        mystery: { type: 'boolean', description: 'play 可选：盲盒猜歌试听模式（回执与轻提示不直接剧透歌名）' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      // 和 music_diagnostics 一样只声明 text：回执里的 track / suggestions 可能是 null 或空，不想让 schema 校验挑刺
      schema: { type: 'object', properties: { text: { type: 'string' } }, additionalProperties: true },
      render: (args) => [{ type: 'text', text: String(args?.text ?? '') }],
    },
    async execute(args = {}) {
      const action = ACTIONS.includes(args.action) ? args.action : null
      if (!action) return { ok: false, action: String(args.action ?? ''), reason: 'bad-action', text: `未知 action：${String(args.action ?? '')}。只会这四个：play（放歌）/ pause（暂停）/ next（下一首）/ previous（上一首）。` }
      const started = Date.now()
      const finish = (entry, outcome) => {
        const out = describe(entry, outcome)
        log(`music_control ${entry.action}${entry.query ? `「${entry.query}」` : ''} → ${out.ok ? '成功' : out.reason}${out.track ? ` ${out.track.title} — ${out.track.artist}` : ''}`, { action: entry.action, query: entry.query || undefined, ok: out.ok, reason: out.reason, trackId: out.track?.id, ms: Date.now() - started })
        return out
      }
      let entry
      if (action !== 'play') {
        entry = { fanout: true, action }
      } else {
        const query = typeof args.query === 'string' ? args.query.trim().slice(0, QUERY_MAX) : ''
        const artist = typeof args.artist === 'string' ? args.artist.trim().slice(0, 80) : ''
        const seekSec = Number.isFinite(Number(args.seekSec)) && Number(args.seekSec) >= 0 ? Math.round(Number(args.seekSec) * 10) / 10 : undefined
        const mystery = args.mystery === true ? true : undefined
        if (!query && !artist) {
          const list = (likes || storage) ? await tracks() : []
          const fallbackTracks = list.length ? [packPlayableTrack(list[Math.floor(Math.random() * list.length)])].filter(Boolean) : undefined
          entry = { fanout: false, action, query: '', ...(seekSec !== undefined ? { seekSec } : {}), ...(mystery ? { mystery } : {}), ...(fallbackTracks?.length ? { fallbackTracks } : {}) }
        } else {
          const list = await tracks()
          const exactById = query ? list.find((t) => t.id === query) : null
          const found = exactById ? [exactById] : matchTracks(list, { query, artist }).slice(0, MAX_QUEUE).map((x) => x.track)
          if (!found.length) {
            entry = { fanout: false, action, query: query || artist, suggestions: nearTracks(list, `${query} ${artist}`.trim(), 3).map(pack) }
            return finish(entry, { result: null, how: 'not-found', taken: false, expect: 0 })
          }
          entry = {
            fanout: false,
            action,
            query: query || artist,
            trackId: found[0].id,
            queue: found.map((t) => t.id),
            tracks: found.map(packPlayableTrack).filter(Boolean),
            count: found.length,
            ...(seekSec !== undefined ? { seekSec } : {}),
            ...(mystery ? { mystery } : {}),
          }
        }
      }
      return finish(entry, await control.submit(entry))
    },
  }
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('请求体过大'))
        req.destroy()
      } else chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/** 两条路由：GET pending（长轮询取动作）、POST result（回执）。 */
export function registerControlRoutes(webServer, { control, logger }) {
  const warn = (msg) => logger?.warn?.(msg)
  const sendJson = (res, status, value) => {
    const body = JSON.stringify(value)
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' })
    res.end(body)
  }
  const disposers = []
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/control/pending',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '方法不允许' })
      try {
        const params = new URL(req.url ?? '/', 'http://dsh-music.local').searchParams
        const wait = Number(params.get('wait')) || 0
        return sendJson(res, 200, await control.pending(wait, { cid: params.get('cid') || '', onClose: (cancel) => { if (typeof res.on === 'function') res.on('close', cancel) } }))
      } catch (err) {
        warn(`dsh-music: 点歌队列错误: ${err.message}`)
        return sendJson(res, 500, { error: '点歌队列内部错误' })
      }
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/control/result',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '方法不允许' })
      try {
        const body = JSON.parse((await readBody(req)) || '{}')
        const accepted = control.report(body.id, { ok: !!body.ok, reason: typeof body.reason === 'string' ? body.reason.slice(0, 40) : undefined, track: body.track && typeof body.track === 'object' ? pack(body.track) : null, hint: typeof body.hint === 'string' ? body.hint.slice(0, 200) : undefined, resumed: !!body.resumed, shuffle: !!body.shuffle, restarted: !!body.restarted })
        return sendJson(res, accepted ? 200 : 404, accepted ? { accepted: true } : { error: '这一单已经结束或不存在' })
      } catch (err) {
        return sendJson(res, 400, { error: '回执格式不对' })
      }
    },
  }))
  return disposers
}
