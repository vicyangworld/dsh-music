/** §3.11 曲库文件夹有变化时自动重扫。
 *
 * 只借 dsh-music-panel（AGPL）media/watch.js 的思路：盯着曲库根、去抖、再去扫。代码自己写。
 *
 *   const watcher = createLibraryWatcher({ library, logger })
 *   watcher.setEnabled(settings.current().autoRescan)
 *   await watcher.sync()                       // 对齐 library.roots()（每次扫完调一次）
 *
 * 三层：
 *   pickWatchFile(name)        —— 事件里的文件名像不像歌：只认五格式，半截文件 / 封面缓存 / 日志一概不理
 *   createRescanGate({...})    —— 防抖 2 秒 + 最小间隔 10 秒：连拷 50 首只扫一次；扫描自身出错不炸定时器链
 *   createLibraryWatcher({...}) —— 每个曲库根一个递归 fs.watch；根变了 / 开关关了就自己对齐一次
 *
 * 「关掉零开销」：setEnabled(false) 关掉全部句柄、清掉定时器，之后不再碰 fs.watch；
 * 这台机器的 fs.watch 不支持递归监听（Linux 要 Node 20 以上）只提醒一次，手动重扫不受影响。
 */
import { watch } from 'node:fs'
import { basename, extname } from 'node:path'
import { FORMATS } from './library.js'

export const WATCH_DEBOUNCE_MS = 2000
export const WATCH_MIN_GAP_MS = 10000

/** 事件里的文件名像不像一首歌：返回文件名（只是用来打日志 / 判断），不像 = null。
 *  相对路径、反斜杠、null（个别平台不给文件名 → 当作「变了」，由调用方决定）都考虑到了。 */
export function pickWatchFile(name) {
  if (typeof name !== 'string') return null
  const file = name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1)
  if (!file || file.startsWith('.')) return null
  return FORMATS[extname(file).toLowerCase()] ? file : null
}

/** 防抖 + 限速的门。run() 可以是异步的；抛错 / 拒绝只提醒一句，门继续能用。
 *  snapshot() → { armed: 是否有定时器在等, requests: 来过几次, runs: 真扫了几次, lastRunAt } */
export function createRescanGate({
  debounceMs = WATCH_DEBOUNCE_MS,
  minGapMs = WATCH_MIN_GAP_MS,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  run,
  logger,
} = {}) {
  let timer = null
  let requests = 0
  let runs = 0
  let lastRunAt = -Infinity
  let disposed = false

  const warn = (msg) => logger?.warn?.(`dsh-music: ${msg}`)

  function fire() {
    timer = null
    if (disposed) return
    // 离上一次开扫还不够久：顺延到够（这期间再来的事件只会重置到同一个点，不会多扫）
    const since = now() - lastRunAt
    if (since < minGapMs) {
      timer = setTimer(fire, minGapMs - since)
      return
    }
    lastRunAt = now()
    runs += 1
    try {
      const out = run()
      if (out && typeof out.catch === 'function') out.catch((err) => warn(`自动重扫失败: ${err?.message || err}`))
    } catch (err) {
      warn(`自动重扫失败: ${err?.message || err}`)
    }
  }

  /** 清掉等待中的扫描（开关关了），门本身还能用 */
  function cancel() {
    if (timer !== null) clearTimer(timer)
    timer = null
  }

  return {
    request() {
      if (disposed) return
      requests += 1
      if (timer !== null) clearTimer(timer)
      timer = setTimer(fire, debounceMs)
    },
    cancel,
    snapshot() {
      return { armed: timer !== null, requests, runs, lastRunAt }
    },
    dispose() {
      disposed = true
      cancel()
    },
  }
}

/** 盯着曲库根：每个（realpath 过的）根一个递归 watch；来了像歌的事件就请门扫一次。 */
export function createLibraryWatcher({
  library,
  logger,
  enabled = true,
  watch: watchFn = watch,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  const gate = createRescanGate({ now, setTimer, clearTimer, run: () => library.scan(), logger })
  const handles = new Map() // root → { raw, cb }
  let on = !!enabled
  let disposed = false
  let unsupportedWarned = false
  let chain = Promise.resolve()

  const warn = (msg) => logger?.warn?.(`dsh-music: ${msg}`)

  function closeOne(root) {
    const h = handles.get(root)
    if (!h) return
    handles.delete(root)
    try {
      h.raw.close()
    } catch {
      /* 已经关了 */
    }
  }

  function openOne(root) {
    if (disposed || !on || handles.has(root)) return
    let handle
    const cb = (eventType, name) => {
      if (disposed || !on) return
      const h = handles.get(root)
      if (!h || h.cb !== cb) return // 旧句柄的事件：这个根已经关了或者换了新的
      const file = Buffer.isBuffer(name) ? name.toString('utf8') : name
      // name 为 null（个别平台不给）：分不清是哪首，当作「有歌变了」
      if (file === null || pickWatchFile(file)) gate.request()
    }
    try {
      // persistent: false —— 不替进程续命：DSH 主进程本来就一直在，关掉时也不留句柄
      handle = watchFn(root, { recursive: true, persistent: false }, cb)
    } catch (err) {
      if (!unsupportedWarned) {
        unsupportedWarned = true
        warn(`这台机器的 fs.watch 不支持递归监听（${err?.code || err?.message}）：「曲库文件夹有变化时自动重扫」不生效，手动重扫不受影响`)
      }
      return
    }
    handles.set(root, { raw: handle, cb })
    handle.on?.('error', (err) => {
      warn(`曲库 ${root} 的监听出错（${err?.message || err}），等下一次扫描后重连`)
      closeOne(root)
    })
  }

  /** 对齐 library.roots()：多的关、少的开。串行排队，多次调用不会同时开关。 */
  function sync() {
    chain = chain.then(step, step)
    return chain
  }

  async function step() {
    const want = new Set(disposed || !on ? [] : library.roots())
    for (const root of [...handles.keys()]) if (!want.has(root)) closeOne(root)
    for (const root of want) openOne(root)
  }

  return {
    gate,
    sync,
    /** 开 / 关自动重扫。关 = 立刻关掉全部句柄、清掉等待中的扫描；开 = 等下一次 sync() 再盯上。 */
    setEnabled(value) {
      on = !!value && !disposed
      if (!on) {
        for (const root of [...handles.keys()]) closeOne(root)
        gate.cancel()
      }
    },
    enabled() {
      return on
    },
    /** 正在盯着的曲库根（排序过） */
    roots() {
      return [...handles.keys()].sort()
    },
    dispose() {
      disposed = true
      on = false
      for (const root of [...handles.keys()]) closeOne(root)
      gate.dispose()
    },
  }
}
