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
 *  - 目录默认 ~/Downloads（Chrome / Safari / Edge 的默认下载位置）；config.appleDownloadsDir 可改，config.appleWatchDownloads=false 关掉。
 *  - 导入走 appleSync.run('file')，与手动导入同一条路、同一套语义（完整快照会清理已取消的喜爱）。
 *  - 成功与否都把文件挪进 <dataDir>/apple-music/imports/，下载目录不留垃圾；启动时扫一遍目录补漏（DSH 没开时点的书签）。
 *  - 导入正在进行（EBUSY）时不挪文件，稍后重试，最多 10 次。 */
import { mkdir, stat, readFile, rename, copyFile, unlink, readdir } from 'node:fs/promises'
import { watch } from 'node:fs'
import { basename, join } from 'node:path'
import os from 'node:os'

const SUFFIX = /\.dsh-music\.json$/i
const MAX_BYTES = 64 * 1024 * 1024
const BUSY_RETRY_MS = 4000
const BUSY_RETRY_MAX = 10

/** 默认下载目录：Windows 看 USERPROFILE，其它平台看家目录（Chromium / Safari 默认都是 ~/Downloads）。 */
export function defaultDownloadsDir() {
  if (process.platform === 'win32' && process.env.USERPROFILE) return join(process.env.USERPROFILE, 'Downloads')
  return join(os.homedir(), 'Downloads')
}

/**
 * @param {{ appleSync: object, storage: { dataDir: string }, logger?: { warn?: Function, info?: Function },
 *           dir?: string, enabled?: boolean, settleMs?: number }} params
 */
export function createAppleImportWatcher(params) {
  const { appleSync, storage, logger } = params
  if (!appleSync || !storage) throw new Error('createAppleImportWatcher 需要 appleSync 与 storage')
  const enabled = params.enabled !== false
  const settleMs = Number.isFinite(params.settleMs) ? params.settleMs : 1200
  const target = enabled ? (params.dir || defaultDownloadsDir()) : null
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

  appleSync.setAutoImport(target ? { enabled: true, dir: target } : { enabled: false, dir: null })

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

  function start() {
    if (!target) return
    try {
      watcher = watch(target, { persistent: false }, (_event, filename) => { if (filename) consider(join(target, String(filename))) })
      watcher.on('error', (err) => warn(`dsh-music: 下载目录监视出错（${target}）: ${err.message}`))
      if (stopped) { watcher.close(); watcher = null; return }
      sweep()
    } catch (err) {
      warn(`dsh-music: 监视下载目录失败（${target}）: ${err.message}`)
    }
  }
  start()

  return {
    dir: target,
    /** §4.2：有导出文件在去抖 / 重试 / 处理中 = 在用（清数据前问）。 */
    isBusy: () => pending.size > 0 || retries.size > 0 || taking > 0,
    dispose() {
      stopped = true
      for (const timer of pending.values()) clearTimeout(timer)
      pending.clear()
      retries.clear()
      try { watcher?.close() } catch { /* ignore */ }
    },
  }
}
