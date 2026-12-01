/** Spotify 一键同步后端：只调用 spotify-sync（CLI / 技能脚本 / 插件内置脚本），凭据由脚本间接使用。
 * 本模块绝不读取/移动/删除 ~/.config/spotify-sync/refresh_token，也不触碰该目录其他文件
 * （锁由 CLI 自己管理；与推荐下载共享同一把锁，天然互斥）。
 * 取消收藏不触发本地删除（CLI 语义：只报「移除 N」）。同步成功后自动重扫入库。
 * D6 分发修复：不硬编码本机技能脚本路径——CLI 经 PATH/config 探测；缺失时同步标为
 * 可选功能并给中文安装引导，绝不让整个插件/用户流程因它不可用。
 * 0.8.12：仓库自带 spotify-sync（bundle/spotify-sync/sync.py + auth.py），没装 CLI / 技能的机器也能用；
 * 新增「授权」入口（跑内置 auth.py，PKCE 回调在本机 127.0.0.1，页面负责打开授权链接），主机依旧绝不读 refresh_token。 */
import { spawn } from 'node:child_process'
import { access, constants } from 'node:fs/promises'
import { accessSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

const SYNC_TIMEOUT_MS = 30 * 60 * 1000
const MAX_LINES = 300
const TOKEN_FILE = join(homedir(), '.config', 'spotify-sync', 'refresh_token')
/** 0.8.11：GUI 启动的 DSH 进程拿到的 PATH 往往只有 /usr/bin:/bin:/usr/sbin:/sbin（macOS 桌面应用不继承 shell 的 PATH），
 * Homebrew / 用户目录里的 spotify-sync 永远探不到 → 设置页一直显示「未安装」。PATH 之外再扫这些常见目录。 */
const EXTRA_BIN_DIRS = [
  join(homedir(), '.local', 'bin'),
  '/opt/homebrew/bin',
  '/usr/local/bin',
  join(homedir(), '.cargo', 'bin'),
  '/usr/bin',
  '/snap/bin',
]
/** spotify-sync 技能脚本的常见落点（sync.py 以 `python3 -I` 直跑）：未装 PATH 软链时的兜底。 */
const SKILL_SCRIPT_CANDIDATES = [
  join(homedir(), '.agents', 'skills', 'spotify-sync', 'scripts', 'sync.py'),
  join(homedir(), '.claude', 'skills', 'spotify-sync', 'scripts', 'sync.py'),
]
const PYTHON_CANDIDATES = ['/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/usr/bin/python3', '/usr/bin/python']
/** 插件自带的 spotify-sync（0.8.12）：最后一道兜底——没装 CLI、也没有技能脚本时用它。 */
export const BUNDLED_DIR = fileURLToPath(new URL('../spotify-sync/', import.meta.url))
export const BUNDLED_SYNC = join(BUNDLED_DIR, 'sync.py')
export const BUNDLED_AUTH = join(BUNDLED_DIR, 'auth.py')
export const OPTIONAL_HINT = '未检测到 spotify-sync CLI，也没找到 python3 来运行插件内置脚本。Spotify 同步是可选功能：装好 python3（或 spotify-sync CLI）后即可启用，不影响本地曲库、搜索、试听与推荐。'
export const PYTHON_HINT = '内置 spotify-sync 脚本需要 python3（macOS 自带；Debian/Ubuntu: sudo apt install python3），也可在本插件 config 中设置 pythonPath。'
const AUTH_TIMEOUT_MS = 11 * 60 * 1000

/** 解析 CLI 输出：云端/新增/移除 行、逐曲结果行、「完成 {...}」汇总（Python dict repr）。 */
export function parseSyncOutput(lines) {
  const result = { cloud: null, added: null, removed: null, ok: 0, mismatch: 0, skip: 0, fail: 0, ts: null, missing: null }
  const tracks = []
  for (const line of lines) {
    const head = /云端收藏\s*(\d+)\s*首\s*\|\s*新增\s*(\d+)\s*\|\s*移除\s*(\d+)/.exec(line)
    if (head) {
      result.cloud = Number(head[1])
      result.added = Number(head[2])
      result.removed = Number(head[3])
    }
    const track = /^\[(\d+)\/(\d+)\]\s+(\w+)\s+(.+)$/.exec(line)
    if (track) tracks.push({ index: Number(track[1]), total: Number(track[2]), status: track[3].toLowerCase(), detail: track[4] })
    const done = /完成\s*(\{.*\})/.exec(line)
    if (done) {
      for (const m of done[1].matchAll(/'?(\w+)'?:\s*(?:'([^']*)'|(\d+))/g)) {
        const key = m[1]
        const value = m[2] !== undefined ? m[2] : Number(m[3])
        if (key in result) result[key] = value
      }
    }
  }
  return { result, tracks }
}

async function executable(file) {
  try {
    await access(file, constants.X_OK)
    return true
  } catch {
    return false
  }
}

function readableSync(file) {
  try { accessSync(file, constants.R_OK); return true } catch { return false }
}

async function readable(file) {
  try {
    await access(file, constants.R_OK)
    return true
  } catch {
    return false
  }
}

async function firstReadable(files) {
  for (const file of files) if (await readable(file)) return file
  return null
}

async function firstExecutable(files) {
  for (const file of files) if (await executable(file)) return file
  return null
}

function pathDirs() {
  return (process.env.PATH ?? '').split(delimiter).filter(Boolean)
}

/** 跑一个进程收完整 stdout（不回显到同步输出）；非 0 退出也返回 stdout（--check 用退出码表达缺依赖）。 */
function runOnce(file, args, timeout) {
  return new Promise((resolve, reject) => {
    const proc = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    const timer = setTimeout(() => { proc.kill('SIGKILL'); reject(new Error(`timeout ${timeout}ms`)) }, timeout)
    proc.stdout.on('data', (d) => { out += d.toString('utf8') })
    proc.stderr.on('data', (d) => { err += d.toString('utf8') })
    proc.on('error', (e) => { clearTimeout(timer); reject(e) })
    proc.on('close', () => { clearTimeout(timer); resolve(out + (err ? `\n${err}` : '')) })
  })
}

/** PATH 顺序优先，再扫 EXTRA_BIN_DIRS（去重）；返回 null 表示没找到。 */
async function findOnPath(name, { extraDirs = EXTRA_BIN_DIRS } = {}) {
  const dirs = [...new Set([
    ...(process.env.PATH ?? '').split(delimiter).filter(Boolean),
    ...(extraDirs ?? []),
  ])]
  for (const dir of dirs) {
    const candidate = join(dir, name)
    if (await executable(candidate)) return candidate
  }
  return null
}

/** binDirs / skillScripts：PATH 之外额外扫描的 bin 目录、以及未配置 syncScriptPath 时回退查的技能脚本位置
 * （默认 EXTRA_BIN_DIRS / SKILL_SCRIPT_CANDIDATES；测试可注入临时目录隔离真实机器）。 */
export function createSync({ library, config = {}, logger, binDirs = EXTRA_BIN_DIRS, skillScripts = SKILL_SCRIPT_CANDIDATES, bundledScripts = [BUNDLED_SYNC], pythonCandidates = PYTHON_CANDIDATES }) {
  const warn = (msg) => logger?.warn?.(msg)
  let child = null
  let authChild = null
  let cached = null
  /** 授权流程状态（0.8.12）：idle → running（拿到授权链接 url）→ ok / error */
  let authState = { state: 'idle', url: null, message: null, startedAt: null, finishedAt: null }
  let state = {
    running: false,
    startedAt: null,
    finishedAt: null,
    exitCode: null,
    result: null,
    tracks: [],
    lines: [],
    error: null,
  }

  /** 探测 CLI 可用性（不跑同步）：config.syncCommand → PATH 的 spotify-sync →
   * config.syncScriptPath（python3 直跑技能脚本）。结果进程内缓存，probe() 可强制重探。 */
  /** spotify-sync 自己保管的登录凭据是否已就位：只做「文件存在」检查，绝不读取内容（红线）。 */
  async function authorized() {
    try {
      await access(config.spotifyTokenPath || TOKEN_FILE, constants.R_OK)
      return true
    } catch {
      return false
    }
  }

  /** 探测 CLI 可用性（不跑同步）：config.syncCommand → PATH（+常见 bin 目录）的 spotify-sync →
   * config.syncScriptPath / 技能脚本默认位置（python3 直跑 sync.py）→ 插件内置 bundle/spotify-sync/sync.py。
   * 结果进程内缓存，probe() 可强制重探。
   * 0.8.11：script 模式只要求脚本可读（sync.py 通常是 644，由 python3 解释执行，不该按 X_OK 判死）；
   * 探测失败时把「找过哪些地方」带回给前端，设置页据此给出针对性的安装指引。
   * 0.8.12：内置脚本会跑一次 `--check`（不联网，只解析工具路径 + 凭据文件是否存在），
   * 把缺的依赖（yt-dlp / ffmpeg / ffprobe）告诉前端；外部脚本没有 --check，不跑。 */
  async function availability() {
    if (cached) return cached
    const av = { available: false, mode: null, command: null, script: null, bundled: false, message: null, tools: null, authorized: await authorized() }
    const cmd = typeof config.syncCommand === 'string' && config.syncCommand ? config.syncCommand : null
    if (cmd) {
      if (await executable(cmd)) {
        cached = { ...av, available: true, mode: 'cli', command: cmd }
        return cached
      }
      warn(`dsh-music: 配置的 syncCommand 不可执行（${cmd}），继续探测 PATH`)
    }
    const found = await findOnPath('spotify-sync', { extraDirs: binDirs })
    if (found) {
      cached = { ...av, available: true, mode: 'cli', command: found }
      return cached
    }
    const configured = typeof config.syncScriptPath === 'string' && config.syncScriptPath ? config.syncScriptPath : null
    const scriptCandidates = [...new Set([configured, ...skillScripts, ...bundledScripts].filter(Boolean))]
    let script = null
    for (const candidate of scriptCandidates) {
      if (await readable(candidate)) { script = candidate; break }
      if (candidate === configured) warn(`dsh-music: 配置的 syncScriptPath 不可读（${candidate}）`)
    }
    if (script) {
      const python = config.pythonPath || (await findOnPath('python3', { extraDirs: binDirs })) || (await findOnPath('python', { extraDirs: binDirs }))
        || (await firstExecutable(pythonCandidates))
      if (!python) {
        cached = { ...av, message: PYTHON_HINT, script, searched: { pathDirs: pathDirs(), binDirs, scripts: scriptCandidates } }
        return cached
      }
      const bundled = bundledScripts.includes(script)
      cached = { ...av, available: true, mode: 'script', command: python, script, bundled, tools: bundled ? await checkTools(python, script) : null }
      return cached
    }
    cached = { ...av, message: OPTIONAL_HINT, searched: { pathDirs: pathDirs(), binDirs, scripts: scriptCandidates } }
    return cached
  }

  /** 内置脚本 `--check`：一行 JSON {tools:{yt-dlp,ffmpeg,ffprobe}, ready, token}；失败返回 null（不阻塞可用性判断）。 */
  async function checkTools(python, script) {
    try {
      const out = await runOnce(python, ['-I', script, '--check'], 15000)
      const line = out.split('\n').find((l) => l.startsWith('{')) || '{}'
      const j = JSON.parse(line)
      const t = j.tools || {}
      return { ytdlp: t['yt-dlp'] ?? null, ffmpeg: t.ffmpeg ?? null, ffprobe: t.ffprobe ?? null, ready: !!j.ready }
    } catch (err) {
      warn(`dsh-music: 内置 spotify-sync --check 失败: ${err.message}`)
      return null
    }
  }

  async function launch(args = []) {
    const av = await availability()
    if (!av.available) {
      const err = new Error(OPTIONAL_HINT)
      err.code = 'SYNC_OPTIONAL_UNAVAILABLE'
      throw err
    }
    const attempt = (file, a) => new Promise((resolve, reject) => {
      const proc = spawn(file, a, { stdio: ['ignore', 'pipe', 'pipe'] })
      proc.on('error', reject)
      proc.on('spawn', () => resolve(proc))
    })
    if (av.mode === 'script') return attempt(av.command, ['-I', av.script, ...args])
    return attempt(av.command, args)
  }

  /** 只读 --status：取「缺失」数（云端应有而本地没有的文件），补齐 F7 展示。 */
  async function readMissing() {
    try {
      const proc = await launch(['--status'])
      let out = ''
      proc.stdout.on('data', (c) => { out += c.toString('utf8') })
      const code = await new Promise((resolve) => proc.on('close', resolve))
      if (code !== 0) return null
      const m = /缺失:\s*(\d+)/.exec(out)
      return m ? Number(m[1]) : null
    } catch {
      return null
    }
  }

  async function start() {
    if (state.running) return { busy: true }
    const av = await availability()
    if (!av.available) return { available: false, started: false, message: av.message }
    state = { running: true, startedAt: Date.now(), finishedAt: null, exitCode: null, result: null, tracks: [], lines: [], error: null }
    const snapshot = state
    let proc
    try {
      proc = await launch()
    } catch (err) {
      snapshot.running = false
      snapshot.finishedAt = Date.now()
      snapshot.error = err.code === 'SYNC_OPTIONAL_UNAVAILABLE' ? err.message : `无法启动 spotify-sync CLI：${err.message}`
      return { available: av.available, started: false, error: snapshot.error }
    }
    child = proc
    const pushLine = (line) => {
      if (!line) return
      snapshot.lines.push(line)
      if (snapshot.lines.length > MAX_LINES) snapshot.lines.shift()
    }
    let buf = ''
    proc.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8')
      const parts = buf.split('\n')
      buf = parts.pop()
      for (const p of parts) pushLine(p.trimEnd())
    })
    proc.stderr.on('data', (chunk) => {
      for (const p of chunk.toString('utf8').split('\n')) pushLine(p.trimEnd())
    })
    const timer = setTimeout(() => {
      warn('dsh-music: spotify-sync 超时（30 分钟），终止进程')
      proc.kill('SIGKILL')
    }, SYNC_TIMEOUT_MS)
    proc.on('close', async (code) => {
      clearTimeout(timer)
      if (buf.trim()) pushLine(buf.trim())
      child = null
      snapshot.exitCode = code
      snapshot.finishedAt = Date.now()
      snapshot.running = false
      const parsed = parseSyncOutput(snapshot.lines)
      snapshot.result = parsed.result
      snapshot.tracks = parsed.tracks
      if (code === 3) {
        snapshot.error = '已有同步/下载管线在运行（撞锁），请等上一轮结束后再试'
      } else if (code === 4) {
        snapshot.error = 'Spotify 授权缺失或已失效：请到设置页「完成 Spotify 授权」重新授权'
      } else if (code === 2) {
        snapshot.error = 'spotify-sync 依赖缺失（yt-dlp / ffmpeg / ffprobe），安装后重试，详见输出行'
      } else if (code !== 0) {
        snapshot.error = `spotify-sync 退出码 ${code}，详见输出行`
      } else {
        // 同步成功：新下载的歌曲自动入库；再只读 --status 补缺失数
        try {
          await library.rescan()
        } catch (err) {
          warn(`dsh-music: 同步后重扫失败: ${err.message}`)
        }
        snapshot.result.missing = await readMissing()
      }
    })
    return { available: true, started: true }
  }

  /** 跑内置 auth.py（--no-browser）：进程第一行 `AUTH_URL: <url>` → 回给前端由页面打开；结束行 AUTH_OK / AUTH_ERROR。
   * 主机只做转发：refresh_token 由 auth.py 写入 ~/.config/spotify-sync/，主机不读不碰。 */
  async function authorize() {
    if (authState.state === 'running') return { started: false, busy: true, url: authState.url }
    const av = await availability()
    if (!av.available) return { started: false, error: av.message || 'spotify-sync 不可用' }
    if (av.mode !== 'script') return { started: false, error: `当前用的是外部 spotify-sync CLI（${av.command}），授权请按它的说明完成；要在这里授权，可在 config 里把 syncScriptPath 指向 sync.py（或用插件内置脚本）` }
    const python = av.command
    const script = bundledScripts.map((p) => join(p, '..', 'auth.py')).find((p) => readableSync(p)) || BUNDLED_AUTH
    authState = { state: 'running', url: null, message: null, startedAt: Date.now(), finishedAt: null }
    const snapshot = authState
    let proc
    try {
      proc = spawn(python, ['-I', script, '--no-browser'], { stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (err) {
      snapshot.state = 'error'; snapshot.message = `无法启动授权脚本：${err.message}`; snapshot.finishedAt = Date.now()
      return { started: false, error: snapshot.message }
    }
    authChild = proc
    let urlResolve = null
    const urlPromise = new Promise((r) => { urlResolve = r })
    let buf = ''
    const handleLine = (line) => {
      if (!line) return
      if (line.startsWith('AUTH_URL:')) { snapshot.url = line.slice(9).trim(); urlResolve(snapshot.url) }
      else if (line.startsWith('AUTH_OK:')) snapshot.message = line.slice(8).trim()
      else if (line.startsWith('AUTH_ERROR:')) snapshot.message = line.slice(12).trim()
    }
    proc.stdout.on('data', (c) => { buf += c.toString('utf8'); const parts = buf.split('\n'); buf = parts.pop(); for (const p of parts) handleLine(p.trimEnd()) })
    proc.stderr.on('data', () => {})
    const timer = setTimeout(() => { warn('dsh-music: Spotify 授权等待超时，终止'); proc.kill('SIGKILL') }, AUTH_TIMEOUT_MS)
    proc.on('close', (code) => {
      clearTimeout(timer)
      if (buf.trim()) handleLine(buf.trim())
      authChild = null
      snapshot.finishedAt = Date.now()
      if (code === 0 && snapshot.message) { snapshot.state = 'ok' } else {
        snapshot.state = 'error'
        snapshot.message = snapshot.message || (code == null ? '授权进程被终止' : `授权脚本退出码 ${code}`)
      }
      cached = null // 授权后凭据文件状态可能变化：下次探测重查
    })
    proc.on('error', (err) => { clearTimeout(timer); authChild = null; snapshot.state = 'error'; snapshot.message = `无法运行授权脚本：${err.message}`; snapshot.finishedAt = Date.now(); urlResolve(null) })
    const url = await Promise.race([urlPromise, new Promise((r) => setTimeout(() => r(null), 5000))])
    return { started: true, url }
  }

  function cancelAuthorize() {
    if (authChild) authChild.kill('SIGKILL')
    authChild = null
    if (authState.state === 'running') { authState.state = 'error'; authState.message = '已取消'; authState.finishedAt = Date.now() }
  }

  return {
    start,
    availability,
    authorize,
    cancelAuthorize,
    authStatus: () => ({ ...authState }),
    probe: async () => { cached = null; return availability() },
    isRunning: () => state.running,
    async status() {
      const av = await availability()
      const copy = JSON.parse(JSON.stringify(state))
      return { ...copy, available: av.available, mode: av.mode, message: av.message }
    },
    dispose() {
      if (child) child.kill('SIGKILL')
      child = null
      cancelAuthorize()
    },
  }
}

export function registerSyncRoutes(webServer, { sync, logger }) {
  const warn = (msg) => logger?.warn?.(msg)
  const sendJson = (res, status, value) => {
    const body = JSON.stringify(value)
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
    })
    res.end(body)
  }
  const disposers = []
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/sync',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '方法不允许' })
      try {
        const r = await sync.start()
        if (r.busy) return sendJson(res, 409, { error: '同步已在运行，请等当前轮结束' })
        if (r.available === false) return sendJson(res, 200, { available: false, started: false, message: r.message })
        if (r.error) return sendJson(res, 500, { available: true, started: false, error: r.error })
        return sendJson(res, 202, { available: true, started: true })
      } catch (err) {
        warn(`dsh-music: 同步服务错误: ${err.message}`)
        return sendJson(res, 500, { error: '同步服务内部错误' })
      }
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/sync/availability',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '方法不允许' })
      try {
        /* ?refresh=1：用户装好 CLI / 完成授权后点「重新检测」→ 重探（仍不执行 CLI，只查文件） */
        const av = /[?&]refresh=1/.test(String(req.url || '')) ? await sync.probe() : await sync.availability()
        /* 0.8.11：带上找到的位置/模式（设置页展示「已找到 …」）与找不到时搜过的目录（给出针对性安装指引） */
        /* 0.8.12：bundled=用的是插件内置脚本；tools=内置脚本 --check 解析出的依赖路径（缺哪个哪个为 null）；auth=授权流程状态 */
        return sendJson(res, 200, {
          available: av.available, hint: av.available ? null : av.message, authorized: av.authorized == null ? null : !!av.authorized,
          mode: av.mode ?? null, bundled: !!av.bundled, tools: av.tools ?? null,
          auth: sync.authStatus ? sync.authStatus() : null,
          found: av.available ? (av.mode === 'script' ? { python: av.command, script: av.script } : { command: av.command }) : null,
          searched: av.available ? null : (av.searched ?? null),
        })
      } catch (err) {
        warn(`dsh-music: 同步可用性探测错误: ${err.message}`)
        return sendJson(res, 500, { error: '同步可用性探测内部错误' })
      }
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/sync/authorize',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '方法不允许' })
      try {
        const r = await sync.authorize()
        if (r.busy) return sendJson(res, 409, { error: '授权已在进行，请在打开的浏览器页面里完成', url: r.url })
        if (r.error) return sendJson(res, 500, { started: false, error: r.error })
        return sendJson(res, 200, { started: true, url: r.url })
      } catch (err) {
        warn(`dsh-music: Spotify 授权启动错误: ${err.message}`)
        return sendJson(res, 500, { error: '授权脚本启动失败' })
      }
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/sync/authorize/cancel',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '方法不允许' })
      sync.cancelAuthorize?.()
      return sendJson(res, 200, { ok: true })
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/sync/status',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '方法不允许' })
      try {
        return sendJson(res, 200, await sync.status())
      } catch (err) {
        warn(`dsh-music: 同步状态错误: ${err.message}`)
        return sendJson(res, 500, { error: '同步状态内部错误' })
      }
    },
  }))
  return disposers
}