/** 外部二进制探测（D1 分发修复）：config 覆盖 → PATH 自动查找 → 常见目录兜底 → 中文引导错误。
 * 发行环境（别人的机器）用 PATH 找 yt-dlp/ffmpeg/ffprobe；缺失时给可操作的安装提示，
 * 绝不把 raw ENOENT 丢给前端。tags.js 的 runTool 同语义（bare-name 回退）。
 * 0.8.12：DSH 桌面进程的 PATH 往往只有 /usr/bin:/bin（没有 brew / pipx / cargo 目录），
 * 所以 PATH 找不到时再按 EXTRA_BIN_DIRS 兜底——与 sync.js 的 spotify-sync 探测保持一致。 */
import { spawn } from 'node:child_process'
import { accessSync, constants as FS } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** 各工具没装时给用户的装法（插件配置里弹的引导、music_diagnostics 的 probe 自检都引这一份）。 */
export const INSTALL_HINTS = {
  'yt-dlp': 'macOS: brew install yt-dlp ffmpeg；Debian/Ubuntu: sudo apt install yt-dlp ffmpeg 或 pipx install yt-dlp；yt-dlp 还需要 deno（brew install deno / apt install deno）用来过 YouTube 的 JS 校验',
  ffmpeg: 'macOS: brew install ffmpeg；Debian/Ubuntu: sudo apt install ffmpeg',
  ffprobe: 'macOS: brew install ffmpeg；Debian/Ubuntu: sudo apt install ffmpeg',
}

export const EXTRA_BIN_DIRS = [
  join(homedir(), '.local', 'bin'),
  '/opt/homebrew/bin',
  '/usr/local/bin',
  join(homedir(), '.cargo', 'bin'),
  '/usr/bin',
  '/snap/bin',
]

/** PATH 之外可能装工具的目录：resolve(name) 返回绝对路径或 null（缓存；工具装好后 invalidate()） */
export function createBinaryResolver(extraDirs = EXTRA_BIN_DIRS, env = process.env) {
  const cache = new Map()
  const pathDirs = () => (env.PATH || '').split(':').filter(Boolean)
  function resolve(name) {
    if (cache.has(name)) return cache.get(name)
    let found = null
    for (const dir of [...pathDirs(), ...extraDirs]) {
      const p = join(dir, name)
      try { accessSync(p, FS.X_OK); found = p; break } catch { /* 下一个目录 */ }
    }
    cache.set(name, found)
    return found
  }
  return {
    resolve,
    pathDirs,
    extraDirs: extraDirs.filter((d) => pathDirs().indexOf(d) === -1),
    invalidate() { cache.clear() },
  }
}

/** 带超时与输出收集的工具执行器；ENOENT 统一转中文引导错误。 */
export function createToolRunner({ config = {}, logger, resolver = createBinaryResolver() } = {}) {
  const overrides = {
    'yt-dlp': config.ytdlpPath,
    ffmpeg: config.ffmpegPath,
    ffprobe: config.ffprobePath,
  }
  const warn = (msg) => logger?.warn?.(msg)
  const active = new Set()

  function guideError(name) {
    const dirs = [...new Set([...resolver.pathDirs(), ...resolver.extraDirs])].join(' · ')
    const e = new Error(`未找到 ${name}，请先安装后重试（${INSTALL_HINTS[name] ?? name}）。已查找：${dirs}；装好后在插件配置里填 ${{ 'yt-dlp': 'ytdlpPath', ffmpeg: 'ffmpegPath', ffprobe: 'ffprobePath' }[name] || name} 或重试`)
    e.code = 'BINARY_MISSING'
    e.searched = { pathDirs: resolver.pathDirs(), extraDirs: resolver.extraDirs }
    return e
  }

  /** onLine(line, stream)：按行实时回调 stdout/stderr（十九期：解析 yt-dlp 的 [download] 42.3% 进度）；
   *  不传则与原来一样只在结束时返回完整 stdout。 */
  function spawnOnce(file, args, { timeout = 90000, encoding = 'utf8', onLine } = {}) {
    return new Promise((resolve, reject) => {
      let child
      try {
        child = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'] })
      } catch (err) {
        reject(err)
        return
      }
      active.add(child)
      const out = []
      const errOut = []
      let settled = false
      const liners = { stdout: '', stderr: '' }
      const feed = (stream, c) => {
        if (typeof onLine !== 'function') return
        liners[stream] += c.toString('utf8')
        const parts = liners[stream].split('\n')
        liners[stream] = parts.pop()
        for (const line of parts) { try { onLine(line.replace(/\x1b\[[0-9;]*m/g, ''), stream) } catch { /* 回调出错不影响工具 */ } }
      }
      const timer = setTimeout(() => {
        if (!settled) { settled = true; child.kill('SIGKILL'); reject(new Error(`timeout ${timeout}ms`)) }
      }, timeout)
      child.stdout.on('data', (c) => { out.push(c); feed('stdout', c) })
      child.stderr.on('data', (c) => { errOut.push(c); feed('stderr', c) })
      child.on('error', (err) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        active.delete(child)
        reject(err)
      })
      child.on('close', (code) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        active.delete(child)
        const stdout = encoding === 'buffer' ? Buffer.concat(out) : Buffer.concat(out).toString('utf8')
        if (code === 0) resolve(stdout)
        else reject(new Error(`exit ${code}: ${Buffer.concat(errOut).toString('utf8').slice(0, 200)}`))
      })
    })
  }

  return {
    /** 运行一个工具：config 覆盖优先；覆盖路径不存在时回退 PATH 同名；都找不到抛中文引导。 */
    async run(name, args, opts) {
      const override = overrides[name]
      if (override) {
        try {
          return await spawnOnce(override, args, opts)
        } catch (err) {
          if (err.code !== 'ENOENT') throw err
          warn(`dsh-music: 配置的 ${name} 路径不存在（${override}），回退 PATH 查找`)
        }
      }
      const resolved = resolver.resolve(name)
      try {
        return await spawnOnce(resolved || name, args, opts)
      } catch (err) {
        if (err.code === 'ENOENT') { resolver.invalidate(); throw guideError(name) }
        if (err.code === 'EACCES') {
          const e = new Error(`无法执行 ${name}（无执行权限），请检查文件权限或重新安装`)
          e.code = 'BINARY_NOT_EXECUTABLE'
          throw e
        }
        throw err
      }
    },
    killAll() {
      for (const child of active) child.kill('SIGKILL')
      active.clear()
    },
  }
}