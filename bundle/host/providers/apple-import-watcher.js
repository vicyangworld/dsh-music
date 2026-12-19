/* dsh-music · Apple Music 导出文件自动导入（下载目录监视）
 *
 * 背景：music.apple.com 的 CSP（connect-src 只放行 *.apple.com）会把书签脚本在页内发出的 fetch 整个拦掉
 * （Chrome / Safari / Firefox 一视同仁），所以「网页脚本」这条路的默认回传方式改成下载一个
 * apple-music-YYYY-MM-DD.dsh-music.json；本模块盯着下载目录，文件一落盘、令牌对得上就自动导入，
 * 用户点一下书签就完事，不用再回 dsh-music「导入文件」里手动选。
 *
 * 规则：
 *  - 只认文件名以 .dsh-music.json 结尾、JSON 里 format = dsh-music-apple-music 且 token 与本机导出令牌一致的文件；
 *    其它文件连内容都不读，令牌不符的只记一条日志。令牌不是秘密，只用来证明「这个文件是本机书签导出的」，
 *    防止任意网页诱导浏览器下载一个同名文件就把 ♥ 列表改掉。手动「导入文件」不验令牌——那是用户亲手选的。
 *  - 目录默认是「系统下载目录」而不是写死的 ~/Downloads：Windows 的「下载」是已知文件夹、常被用户移到 D 盘，
 *    读注册表 User Shell Folders 里的真实位置；Linux 桌面按 xdg 把它本地化成 ~/下载、~/Téléchargements，
 *    读 ~/.config/user-dirs.dirs 的 XDG_DOWNLOAD_DIR；macOS 就是 ~/Downloads。config.appleDownloadsDir 可改，
 *    config.appleWatchDownloads=false 关掉。
 *  - 导入走 appleSync.run('file')，与手动导入同一条路、同一套语义（完整快照会清理已取消的喜爱）。
 *  - 成功与否都把文件挪进 <dataDir>/apple-music/imports/，下载目录不留垃圾；启动时扫一遍目录补漏（DSH 没开时点的书签）。
 *  - 导入正在进行（EBUSY）时不挪文件，稍后重试，最多 10 次。 */
import { mkdir, stat, readFile, rename, copyFile, unlink, readdir } from 'node:fs/promises'
import { watch } from 'node:fs'
import { execFile } from 'node:child_process'
import { basename, join, posix, win32, resolve as resolvePath } from 'node:path'
import os from 'node:os'

const SUFFIX = /\.dsh-music\.json$/i
const MAX_BYTES = 64 * 1024 * 1024
const BUSY_RETRY_MS = 4000
const BUSY_RETRY_MAX = 10

/** Windows 已知文件夹 FOLDERID_Downloads（注册表 User Shell Folders 里的值名）。 */
export const WINDOWS_DOWNLOADS_KEY = '{374DE290-123F-4565-9164-39C4925E467B}'
const REG_QUERY_TIMEOUT_MS = 4000

/** 最后的回退：Windows 看 USERPROFILE，其它平台看家目录（Chromium / Safari 的出厂默认都是 ~/Downloads）。 */
export function defaultDownloadsDir() {
  if (process.platform === 'win32' && process.env.USERPROFILE) return join(process.env.USERPROFILE, 'Downloads')
  return join(os.homedir(), 'Downloads')
}

/* ───────────────────────── 系统下载目录解析（纯函数，便于测试） ───────────────────────── */

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 注册表 REG_EXPAND_SZ 里的 %USERPROFILE% 这类引用按 env 展开；env 里没有的变量原样保留。 */
export function expandWindowsEnv(text, env) {
  return String(text).replace(/%([^%]+)%/g, (m, name) => (name in env ? env[name] : m))
}

/**
 * `reg query "HKCU\…\User Shell Folders" /v {374DE290-…}` 的输出 → 下载目录；找不到或解不出来返回 null。
 * 输出形如：
 *   HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders
 *       {374DE290-123F-4565-9164-39C4925E467B}    REG_EXPAND_SZ    %USERPROFILE%\Downloads
 * 值可能是 REG_EXPAND_SZ（带 %VAR%）或 REG_SZ（用户移到别处后是字面路径）。
 * 路径里出现 ? 或 U+FFFD 说明是代码页对不上的乱码（问号是 Windows 路径里的非法字符），当作没解析到。
 */
export function parseWindowsDownloadsQuery(text, env) {
  const re = new RegExp(escapeRe(WINDOWS_DOWNLOADS_KEY) + '\\s+REG_(?:EXPAND_)?SZ\\s+(.+?)\\s*$')
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.includes(WINDOWS_DOWNLOADS_KEY)) continue
    const m = re.exec(line)
    if (!m) continue
    const dir = expandWindowsEnv(m[1], env).trim()
    return dir && !/[?\uFFFD]/.test(dir) ? dir : null
  }
  return null
}

/**
 * ~/.config/user-dirs.dirs 的内容 → XDG_DOWNLOAD_DIR 指向的目录；没写 / 写成 disabled / 不是绝对路径返回 null。
 * 文件是 shell 语法：`XIG_DOWNLOAD_DIR="$HOME/下载"`，xdg-user-dirs 只写 $HOME，这里顺手展开 ${VAR} / $VAR。
 */
export function parseXdgDownloads(text, env, home) {
  const m = /^[ \t]*XDG_DOWNLOAD_DIR[ \t]*=(.+)$/m.exec(String(text))
  if (!m) return null
  let v = m[1].trim()
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
  v = v.replace(/\\"/g, '"')
  if (!v || v === 'disabled') return null
  const e = { HOME: home, ...env }
  const expanded = v.replace(/\$\{([^}]+)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (s, a, b) => { const name = a || b; return name in e ? e[name] : s })
  /* xdg-user-dirs 把目录「禁用」时写的是 "$HOME/"——家目录本身不是下载目录，当作没写 */
  if (!expanded.startsWith('/') || expanded.replace(/\/+$/, '') === home.replace(/\/+$/, '')) return null
  return expanded
}

/** OEM / ANSI 代码页 → WHATWG TextDecoder 标签（chcp 报的是控制台代码页；中日韩系统上它和 ANSI 一致）。 */
const CP_LABELS = { 874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 1250: 'windows-1250', 1251: 'windows-1251', 1252: 'windows-1252', 1253: 'windows-1253', 1254: 'windows-1254', 1255: 'windows-1255', 1256: 'windows-1256', 1257: 'windows-1257', 1258: 'windows-1258', 65001: 'utf-8' }

/** `chcp` 的输出（"Active code page: 936"，各语言本地化）→ 代码页数字；解不出返回 null。 */
export function parseCodePage(text) {
  const m = /(\d{2,5})\s*$/m.exec(String(text).trim())
  return m ? Number(m[1]) : null
}

/** reg.exe 走管道时按系统代码页输出字节：纯 ASCII 一律按 UTF-8；带中文 / 日文 / 韩文时按 chcp 的代码页解，再退到 windows-1252。 */
export function decodeWindowsOutput(buffer, codePage) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer ?? '')
  const byLabel = (label) => { try { return new TextDecoder(label).decode(bytes) } catch { return null } }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { /* 不是 UTF-8，继续 */ }
  const label = codePage != null ? CP_LABELS[codePage] : null
  return (label ? byLabel(label) : null) ?? byLabel('windows-1252') ?? bytes.toString('utf8')
}

/** 默认的子进程执行：带超时、隐藏窗口、原始字节（编码在 decodeWindowsOutput 里决定）。 */
function defaultRun(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, encoding: 'buffer', timeout: options.timeoutMs ?? REG_QUERY_TIMEOUT_MS }, (err, stdout) => (err ? reject(err) : resolve(stdout)))
  })
}

/**
 * 解析「浏览器默认下载目录」：
 *  - win32：注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders` 的「下载」值（用户把它移到 D 盘后就是字面路径），
 *           Chrome / Edge / Firefox 都跟着这个已知文件夹走；查询失败回退 %USERPROFILE%\Downloads；
 *  - linux：`$XDG_CONFIG_HOME/user-dirs.dirs`（默认 ~/.config/user-dirs.dirs）的 XDG_DOWNLOAD_DIR——Chromium / Firefox 在 Linux 上都用 glib 的这个值；
 *           没写 / 读不到回退 ~/Downloads；
 *  - 其它（macOS）：~/Downloads。
 * 所有输入都可注入（platform / env / home / readFile / run），测试不用碰真实注册表。
 */
export async function resolveDownloadsDir(options = {}) {
  const platform = options.platform || process.platform
  const env = options.env || process.env
  const home = options.home || os.homedir()
  if (platform === 'win32') {
    const run = options.run || defaultRun
    const statImpl = options.stat || stat
    const sys32 = win32.join(env.SystemRoot || 'C:\\Windows', 'System32')
    const fallback = win32.join(env.USERPROFILE || home, 'Downloads')
    try {
      let codePage = null
      try { codePage = parseCodePage(decodeWindowsOutput(await run(win32.join(sys32, 'chcp.com'), []), null)) } catch { /* 没有 chcp 就按 UTF-8 / 1252 解 */ }
      const out = await run(win32.join(sys32, 'reg.exe'), ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders', '/v', WINDOWS_DOWNLOADS_KEY])
      const dir = parseWindowsDownloadsQuery(decodeWindowsOutput(out, codePage), env)
      /* 注册表里的路径必须真实存在：代码页解错会得到一串乱码路径（Windows 路径里不许有 ?，但 1252 乱码没有 ?），
       * 用户把「下载」移到一块已拔掉的盘上时注册表也还留着旧路径——这两种情况都回退到 %USERPROFILE%\Downloads */
      if (dir && (await statImpl(dir).catch(() => null))?.isDirectory?.()) return dir
      return fallback
    } catch {
      return fallback
    }
  }
  if (platform === 'linux') {
    const readFileImpl = options.readFile || readFile
    const configHome = env.XDG_CONFIG_HOME && env.XDG_CONFIG_HOME.startsWith('/') ? env.XDG_CONFIG_HOME : posix.join(home, '.config')
    try {
      return parseXdgDownloads(await readFileImpl(posix.join(configHome, 'user-dirs.dirs'), 'utf8'), env, home) || posix.join(home, 'Downloads')
    } catch {
      return posix.join(home, 'Downloads')
    }
  }
  return join(home, 'Downloads')
}

/* ───────────────────────── 监视器 ───────────────────────── */

/**
 * @param {{ appleSync: object, storage: { dataDir: string }, logger?: { warn?: Function, info?: Function },
 *           dir?: string, enabled?: boolean, settleMs?: number,
 *           resolve?: Function | false }} params  resolve：默认 = resolveDownloadsDir()；传函数可替换（测试），传 false 直接盯回退目录。
 */
export function createAppleImportWatcher(params) {
  const { appleSync, storage, logger } = params
  if (!appleSync || !storage) throw new Error('createAppleImportWatcher 需要 appleSync 与 storage')
  const enabled = params.enabled !== false
  const settleMs = Number.isFinite(params.settleMs) ? params.settleMs : 1200
  const explicitDir = enabled && params.dir ? params.dir : null
  /* 先按回退值报状态（面板立刻有东西可显示），系统下载目录解析出来不一样再切 */
  let target = enabled ? (explicitDir || defaultDownloadsDir()) : null
  const warn = (msg) => logger?.warn?.(msg)
  const info = (msg) => logger?.info?.(msg)
  const importsDir = () => `${storage.dataDir}/apple-music/imports`
  let watcher = null
  let stopped = false
  /** abs path → 去抖定时器 */
  const pending = new Map()
  /** abs path → 因 EBUSY 重试的次数 */
  const retries = new Map()
  let taking = 0 // 正在处理中的文件数（去抖定时器之外的「在用」）

  const reportAutoImport = () => appleSync.setAutoImport(target ? { enabled: true, dir: target } : { enabled: false, dir: null })
  reportAutoImport()

  async function moveAway(file) {
    const dest = join(importsDir(), Date.now() + '-' + basename(file))
    await mkdir(importsDir(), { recursive: true })
    try { await rename(file, dest) } catch (err) {
      if (err.code !== 'EXDEV') throw err
      await copyFile(file, dest)
      await unlink(file)
    }
  }

  async function take(file) {
    clearTimeout(pending.get(file))
    pending.delete(file)
    if (stopped) return
    taking++
    try {
      await takeNow(file)
    } finally {
      taking--
    }
  }

  async function takeNow(file) {
    try {
      const st = await stat(file).catch(() => null)
      if (!st || !st.isFile() || st.size < 2 || st.size > MAX_BYTES) return
      const content = await readFile(file, 'utf8')
      let json = null
      try { json = JSON.parse(content) } catch { return }
      if (!json || json.format !== 'dsh-music-apple-music' || typeof json.token !== 'string' || !json.token) return
      const expected = typeof appleSync.exportToken === 'function' ? appleSync.exportToken() : null
      if (!expected || json.token !== expected) {
        warn(`dsh-music: 忽略下载目录里令牌不符的 Apple Music 导出: ${basename(file)}`)
        return
      }
      try {
        await appleSync.run('file', { files: [{ name: basename(file), content }] })
        info(`dsh-music: 已自动导入 Apple Music 导出 ${basename(file)}`)
      } catch (err) {
        if (err && err.code === 'EBUSY') {
          const n = (retries.get(file) || 0) + 1
          if (n <= BUSY_RETRY_MAX) {
            retries.set(file, n)
            pending.set(file, setTimeout(() => take(file), BUSY_RETRY_MS))
            return
          }
        }
        warn(`dsh-music: 自动导入 Apple Music 导出失败: ${err.message}`)
      }
      retries.delete(file)
      await moveAway(file).catch((err) => warn(`dsh-music: 挪走已处理的 Apple Music 导出失败: ${err.message}`))
    } catch (err) {
      warn(`dsh-music: 处理下载的 Apple Music 导出失败: ${err.message}`)
    }
  }

  /* 浏览器先写 .crdownload / .download 再改名成最终文件名：按最终文件名去抖，等文件写完再读 */
  function consider(abs) {
    if (stopped || !SUFFIX.test(basename(abs))) return
    clearTimeout(pending.get(abs))
    pending.set(abs, setTimeout(() => take(abs), settleMs))
  }

  async function sweep() {
    try {
      for (const name of await readdir(target)) if (SUFFIX.test(name)) consider(join(target, name))
    } catch (err) {
      warn(`dsh-music: 读取下载目录失败（${target}）: ${err.message}`)
    }
  }

  function unwatch() {
    try { watcher?.close() } catch { /* ignore */ }
    watcher = null
  }

  function start() {
    if (!target) return
    unwatch()
    try {
      watcher = watch(target, { persistent: false }, (_event, filename) => { if (filename) consider(join(target, String(filename))) })
      watcher.on('error', (err) => warn(`dsh-music: 下载目录监视出错（${target}）: ${err.message}`))
      if (stopped) { unwatch(); return }
      sweep()
    } catch (err) {
      warn(`dsh-music: 监视下载目录失败（${target}）: ${err.message}`)
    }
  }

  if (!enabled) {
    /* 关着：什么都不盯 */
  } else if (explicitDir) {
    start()
  } else {
    /* 没指定目录：先问系统「下载文件夹到底在哪」（Windows 注册表 / Linux xdg，一次只读查询），再开始盯——
     * 免得先盯 ~/Downloads 报一句「监视失败」又切走。解析不出来就盯回退值。 */
    const resolve = params.resolve === false ? null : (typeof params.resolve === 'function' ? params.resolve : () => resolveDownloadsDir())
    const samePath = (a, b) => (process.platform === 'win32' ? resolvePath(a).toLowerCase() : resolvePath(a)) === (process.platform === 'win32' ? resolvePath(b).toLowerCase() : resolvePath(b))
    Promise.resolve().then(resolve).then((dir) => {
      if (stopped) return
      if (dir && !samePath(dir, target)) {
        info(`dsh-music: 系统下载目录是 ${dir}，改盯它`)
        target = dir
        reportAutoImport()
      }
      start()
    }, (err) => {
      warn(`dsh-music: 解析系统下载目录失败，继续盯 ${target}: ${(err && err.message) || err}`)
      start()
    })
  }

  return {
    /** 当前盯着的目录（系统目录解析完成后可能变）。 */
    get dir() { return target },
    /** §4.2：有导出文件在去抖 / 重试 / 处理中 = 在用（清数据前问）。 */
    isBusy: () => pending.size > 0 || retries.size > 0 || taking > 0,
    dispose() {
      stopped = true
      for (const timer of pending.values()) clearTimeout(timer)
      pending.clear()
      retries.clear()
      unwatch()
    },
  }
}
