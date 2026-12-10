/** 结构化诊断日志 + 模型可读口（music_diagnostics 工具）。
 * Host 各模块的 logger.warn、浏览器面板上报的 error、播放状态变化都汇到
 * <dataDir>/logs/music-YYYY-MM-DD.jsonl（按本地日期分文件，保留 7 天，单文件超 4 MB 当天停写）。
 * 每行 { t, level, msg, data? }，写入前打码凭据。
 * 写盘失败一律吞掉：诊断日志不能反过来影响播放主流程。 */
import { appendFile, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { errorText, probeReport, recordProbe } from './env-probe.js'

const DAY = 86_400_000
const FILE_RE = /^music-(\d{4}-\d{2}-\d{2})\.jsonl$/
const CAPPED_MESSAGE = '诊断日志超过当日上限，后续停写'
const TOOL_LEVELS = ['warn', 'error', 'info']
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi
/** 凭据打码：cookie / token / 密码这类键值、Bearer、各平台的 cookie 键、手机号。 */
const SECRET_RULES = [
  // 值带引号时连引号一起换掉再补回，JSON 结构（data 字段）不被破坏
  [/([\w-]*(?:cookie|token|password|passwd|secret|authorization|api_?key)[\w-]*["']?\s*[:=]\s*)("[^"]*"|'[^']*'|Bearer\s+[\w.-]+|[^\s,;&"']+)/gi,
    (m, head, value) => head + (value[0] === '"' || value[0] === "'" ? value[0] + '***' + value[0] : '***')],
  [/\bBearer\s+[\w.-]+/gi, 'Bearer ***'],
  [/\b(MUSIC_U|__csrf|__remember_mid|qm_keyst|qqmusic_key|pgv|p_skey|skey|msToken|device_id|install_id|iid|X-Feree-Session)\s*=\s*[^;\s&]+/gi, '$1=***'],
  [/\b1[3-9]\d{9}\b/g, '1**********'],
]

export function maskSecrets(text) {
  let out = String(text)
  for (const [rule, to] of SECRET_RULES) out = out.replace(rule, to)
  return out
}

/** 两次播放上报之间值得记一笔的变化：曲目或状态变了才返回；只动进度 / 音量的不记。 */
export function playbackChange(prev, next) {
  const trackChanged = (prev?.trackId ?? null) !== (next?.trackId ?? null)
  const statusChanged = (prev?.status ?? null) !== (next?.status ?? null)
  if (!trackChanged && !statusChanged) return null
  return { status: next.status, trackId: next.trackId, volume: next.volume }
}

/** data 压紧：字符串截 200 字、数组只留前 20 个、最多 3 层、对象最多 30 个键，防止把整份响应写进日志。 */
function compact(value, depth = 0) {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'string') return value.slice(0, 200)
    return typeof value === 'bigint' ? value.toString() : value
  }
  if (depth >= 3) return '[…]'
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => compact(v, depth + 1))
  const out = {}
  for (const [key, v] of Object.entries(value).slice(0, 30)) out[key.slice(0, 60)] = compact(v, depth + 1)
  return out
}

export function createDiagnostics({ dir, keepDays = 7, maxBytes = 4 * 1024 * 1024, now = Date.now } = {}) {
  let queue = Promise.resolve()
  let currentDate = ''
  let written = 0
  let capped = false

  const localDate = (ts) => {
    const d = new Date(ts)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }

  async function prune() {
    let names
    try {
      names = await readdir(dir)
    } catch {
      return
    }
    const oldest = localDate(now() - (keepDays - 1) * DAY)
    for (const name of names) {
      const m = FILE_RE.exec(name)
      if (m && m[1] < oldest) await rm(join(dir, name), { force: true })
    }
  }

  async function write(line) {
    const date = localDate(now())
    const file = join(dir, `music-${date}.jsonl`)
    if (date !== currentDate) {
      // 新的一天（含启动后首次写入）：建目录、清过期文件、按文件现有大小接续当日计数（重启不会绕过上限）
      await mkdir(dir, { recursive: true })
      await prune()
      currentDate = date
      written = await stat(file).then((s) => s.size, () => 0)
      capped = false
    }
    if (capped) return
    if (written + line.length + 1 > maxBytes) {
      capped = true
      await appendFile(file, JSON.stringify({ t: new Date(now()).toISOString(), level: 'warn', msg: CAPPED_MESSAGE }) + '\n')
      return
    }
    await appendFile(file, line + '\n')
    written += line.length + 1
  }

  function log(level, msg, data) {
    const record = { t: new Date(now()).toISOString(), level, msg: maskSecrets(msg).slice(0, 2000) }
    if (data !== undefined) {
      try {
        record.data = JSON.parse(maskSecrets(JSON.stringify(compact(data))))
      } catch {
        record.data = maskSecrets(String(data))
      }
    }
    let line = JSON.stringify(record)
    if (line.length > 8000) {
      record.msg = record.msg.slice(0, 200)
      delete record.data
      record.note = '日志行过长，已省略明细'
      line = JSON.stringify(record)
    }
    queue = queue.then(() => write(line)).catch(() => { /* 诊断日志写不进去不影响主流程 */ })
  }

  /** 等排队的写入落盘（读之前调）。 */
  function flush() {
    return queue
  }

  /** §4.2：日志被清空了——当日计数归零，下一条从头记（不然超过过上限的那天会一直「停写」到隔夜）。
   * 调用方先 flush() 再删文件。 */
  function reset() {
    currentDate = ''
    written = 0
    capped = false
  }

  /** 时间窗内的行（升序，最多 limit 行；limit 不传 = 最近 30 行，上限 200）。 */
  async function read({ sinceMinutes = 60, level, q, limit } = {}) {
    const rows = await load({ sinceMinutes, level, q })
    const n = Math.floor(Number(limit))
    return rows.slice(-(Number.isFinite(n) && n >= 1 ? Math.min(n, 200) : 30))
  }

  /** 时间窗内的全部行（升序）；文件按名字里的日期粗筛，再多读一天覆盖跨午夜。 */
  async function load({ sinceMinutes = 60, level, q } = {}) {
    const minutes = Math.min(Math.max(Number(sinceMinutes) || 60, 1), 10080)
    const since = now() - minutes * 60_000
    const oldest = localDate(since - DAY)
    let names
    try {
      names = await readdir(dir)
    } catch {
      return []
    }
    const needle = typeof q === 'string' ? q.trim().toLowerCase() : ''
    const rows = []
    for (const name of names.filter((n) => FILE_RE.test(n)).sort()) {
      if (name.slice(6, 16) < oldest) continue
      const text = await readFile(join(dir, name), 'utf8').catch(() => '')
      for (const raw of text.split('\n')) {
        if (!raw) continue
        let row
        try {
          row = JSON.parse(raw)
        } catch {
          continue
        }
        if (!Date.parse(row.t) || Date.parse(row.t) < since) continue
        if (level && row.level !== level) continue
        if (needle && !`${row.msg ?? ''} ${JSON.stringify(row.data ?? '')}`.toLowerCase().includes(needle)) continue
        rows.push(row)
      }
    }
    return rows
  }

  /** 聚合：各级别行数 + 出现最多的消息（数字 / 长十六进制串归一后分组）+ 最近 8 行。 */
  async function summary({ sinceMinutes = 60 } = {}) {
    const rows = await load({ sinceMinutes })
    const byLevel = {}
    const groups = new Map()
    for (const row of rows) {
      byLevel[row.level] = (byLevel[row.level] ?? 0) + 1
      // 归一的只是 id（UUID / 长十六进制 / 4 位以上的数字）；HTTP 状态码、错误码这类短数字是排查线索，留着
      const key = String(row.msg ?? '').replace(UUID_RE, '#-#-#-#-#').replace(/\b[0-9a-f]{8,}\b/gi, '#').replace(/\d{4,}/g, '#').slice(0, 80)
      const group = groups.get(key) ?? { level: row.level, msg: key, count: 0, first: row.t, last: row.t }
      group.count++
      group.last = row.t
      groups.set(key, group)
    }
    return {
      sinceMinutes,
      total: rows.length,
      byLevel,
      top: [...groups.values()].sort((a, b) => b.count - a.count).slice(0, 15),
      last: rows.slice(-8),
    }
  }

  return { dir, warn: (msg, data) => log('warn', msg, data), error: (msg, data) => log('error', msg, data), info: (msg, data) => log('info', msg, data), flush, reset, read, summary }
}

const fmtTime = (iso) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? String(iso) : `${d.getMonth() + 1}-${d.getDate()} ${d.toTimeString().slice(0, 8)}`
}
const fmtRow = (row) => `${fmtTime(row.t)} ${row.level} ${row.msg ?? ''}${row.data ? ' · ' + JSON.stringify(row.data) : ''}`.slice(0, 300)
const within = (value, fallback, max) => {
  const n = Math.floor(Number(value))
  return Number.isFinite(n) && n >= 1 ? Math.min(n, max) : fallback
}
/** 从最新的行往前取，直到用完字数预算。 */
function fit(lines, budget) {
  let used = 0
  let n = 0
  for (let i = lines.length - 1; i >= 0 && used + lines[i].length + 1 <= budget; i--) {
    used += lines[i].length + 1
    n++
  }
  return n
}

/** music_diagnostics 工具定义（只读）。注册见 main.js：tools 服务在才注册。
 *  probe＝清单 §4.4 环境自检：现场探一遍（不读日志），结果记进日志再逐行回给模型。 */
export function createDiagnosticsTool(diagnostics, { dir = '', probe = null } = {}) {
  const footer = `日志目录：${dir}（music-YYYY-MM-DD.jsonl，保留 7 天）`
  return {
    name: 'music_diagnostics',
    description:
      '读取 dsh-music 音乐插件最近的诊断日志，用来排查「放歌没反应 / 没声音 / 没歌词 / 在线歌曲失败 / 面板报错」。' +
      '日志三种行：warn＝主机侧失败（取流、歌词、下载、入库等，带平台与曲目 id）；' +
      'error＝浏览器面板上报的异常（错误边界、全局错误、slot 崩溃）；' +
      'info＝播放状态变化（开始 / 暂停 / 停止 / 切歌，带音量）。' +
      '先看 summary 判断有没有报错，再用 query 按关键字看明细。' +
      '怀疑是环境问题（歌放不出来 / 扫不到歌 / 下载失败 / 文件夹被挪走 / 工具没装）时用 probe 现场自检一遍。只读，不改任何状态。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['summary', 'query', 'probe'],
          description: 'summary＝按级别计数 + 出现最多的消息 + 最近几行（先看这个判断有没有报错）；query＝按关键字 / 级别逐行列出，不加条件就是最近的行；probe＝现场做一遍环境自检（数据目录可不可写、剩余空间、各曲库根、上次扫描、yt-dlp / ffmpeg / ffprobe、平台登录态、媒体路由、跨源规则），一项一行，并记进诊断日志',
        },
        sinceMinutes: { type: 'integer', description: '看最近多少分钟，默认 60，最大 10080（7 天）' },
        level: { type: 'string', enum: TOOL_LEVELS, description: '只看某一级；不传则全部' },
        query: { type: 'string', description: '关键字，子串匹配、不区分大小写，如「取流」「歌词」「403」' },
        limit: { type: 'integer', description: 'query 最多返回多少行，默认 30，最大 200（取最近的）' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', properties: { text: { type: 'string' } }, additionalProperties: true },
      render: (args) => [{ type: 'text', text: String(args?.text ?? '') }],
    },
    async execute(args = {}) {
      await diagnostics.flush()
      const sinceMinutes = within(args.sinceMinutes, 60, 10080)
      const level = TOOL_LEVELS.includes(args.level) ? args.level : undefined
      if (args.action === 'query') {
        const q = typeof args.query === 'string' ? args.query.trim().slice(0, 100) : undefined
        const rows = await diagnostics.read({ sinceMinutes, level, q, limit: within(args.limit, 30, 200) })
        const lines = rows.map(fmtRow)
        const shown = fit(lines, 12000)
        const body = lines.length === 0
          ? `最近 ${sinceMinutes} 分钟没有符合条件的记录（可去掉关键字 / 级别，或把 sinceMinutes 调大）。`
          : lines.slice(lines.length - shown).join('\n') +
            (shown < lines.length ? `\n…共 ${lines.length} 行，只显示最近的 ${shown} 行；缩小时间窗或加关键字可看其余` : '')
        return { text: `${body}\n${footer}` }
      }
      if (args.action === 'summary') {
        const s = await diagnostics.summary({ sinceMinutes })
        const head = s.total === 0
          ? `最近 ${sinceMinutes} 分钟没有诊断记录。可能面板没打开、还没播过歌，或确实没出错；可把 sinceMinutes 调大（最长 10080 = 7 天）。`
          : [
            `最近 ${sinceMinutes} 分钟共 ${s.total} 行：${Object.entries(s.byLevel).map(([k, v]) => `${k} ${v}`).join(' · ')}`,
            '出现最多的消息：',
            ...s.top.map((g) => `  ${g.count}× [${g.level}] ${g.msg}（首 ${fmtTime(g.first)}，末 ${fmtTime(g.last)}）`),
            `最近 ${s.last.length} 行：`,
            ...s.last.map((row) => '  ' + fmtRow(row)),
          ].join('\n')
        return { text: `${head}\n${footer}` }
      }
      if (args.action === 'probe') {
        if (!probe?.probe) return { text: `这个安装没接环境自检（插件版本太旧或没装全）。\n${footer}` }
        let items
        try {
          items = await probe.probe()
        } catch (err) {
          return { text: `环境自检没跑成：${errorText(err)}\n${footer}` }
        }
        recordProbe(diagnostics, items, { reason: 'model' })
        return { text: `${probeReport(items)}\n\n${footer}` }
      }
      return { text: `未知 action：${String(args.action)}。只用 summary（先看这个）、query 或 probe。` }
    },
  }
}
