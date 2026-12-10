/** 有新版本了（清单 §3.14）：主机隔一阵查一次 npm 上本包的最新版本，结果落在 <数据目录>/update-check.json；
 * 面板打开设置页时读——重启先给上次的结果，离线的机器安静工作。
 *
 *  - 只往 npm 发一个包名，不带任何本机信息；不下载、不安装，更新照旧走 plugin_manager；
 *  - 查成了隔 24 小时再查；查败了下一次 2 小时后再试（连败翻倍、封顶 8 小时）——一次网络抖动不会把更新藏很久；
 *  - 开关关着（settings.updateCheck === false，或插件配置里写死）= 一个请求都不发；
 *  - 同一轮（同一个 latest）记一条诊断 info 就够了；查败了首次记一条 warn，之后每 12 次连败记一条，不刷屏。
 *
 * 路由：GET  /dsh-music/api/update-check        → 上次的检查结果（不发请求）
 *       POST /dsh-music/api/update-check/check  → 现在查一次（面板上的「现在检查」）
 *   const updateCheck = createUpdateCheck({ storage, config, logger, diagnostics, settings })
 *   updateCheck.start()
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const UPDATE_SOURCES = Object.freeze([
  Object.freeze({ id: 'npm', url: 'https://registry.npmjs.org/@vicyangorg%2Fdsh-music/latest' }),
  Object.freeze({ id: 'npmmirror', url: 'https://registry.npmmirror.com/@vicyangorg/dsh-music/latest' }),
])
/** 查成了隔多久再查。 */
export const UPDATE_INTERVAL_MS = 24 * 60 * 60 * 1000
/** 查败了下一次多久再试（连败一次翻一倍，封顶 UPDATE_RETRY_MAX_MS）。 */
export const UPDATE_RETRY_MS = 2 * 60 * 60 * 1000
export const UPDATE_RETRY_MAX_MS = 8 * 60 * 60 * 1000
/** 启动后先等一会儿再查：不跟首扫、歌词这些抢网。 */
export const UPDATE_START_DELAY_MS = 30 * 1000
export const UPDATE_TIMEOUT_MS = 8000
/** 连败多少次记一条 warn。 */
export const UPDATE_WARN_EVERY = 12

const VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/
const EMPTY = Object.freeze({ at: 0, latest: null, ok: false, source: null, error: null, streak: 0 })

/** '1.2.3' / '1.2.3-beta.1' / '1.2.3+build' → { major, minor, patch, pre: [...] }；不是合法版本号回 null。 */
export function parseVersion(value) {
  if (typeof value !== 'string') return null
  const m = VERSION_RE.exec(value.trim())
  if (!m) return null
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ? m[4].split('.') : [] }
}

function comparePre(a, b) {
  if (!a.length || !b.length) return a.length === b.length ? 0 : a.length ? -1 : 1
  const n = Math.max(a.length, b.length)
  for (let i = 0; i < n; i++) {
    const x = a[i]
    const y = b[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    if (x === y) continue
    const xn = /^\d+$/.test(x)
    const yn = /^\d+$/.test(y)
    if (xn && yn) return Number(x) < Number(y) ? -1 : 1
    if (xn) return -1
    if (yn) return 1
    return x < y ? -1 : 1
  }
  return 0
}

/** 语义化版本的先后：a < b 回 -1、相等 0、a > b 回 1；哪个不合法回 null。预发布版 < 正式版。 */
export function compareVersions(a, b) {
  const va = parseVersion(a)
  const vb = parseVersion(b)
  if (!va || !vb) return null
  for (const k of ['major', 'minor', 'patch']) {
    if (va[k] !== vb[k]) return va[k] < vb[k] ? -1 : 1
  }
  return comparePre(va.pre, vb.pre)
}

/** latest 比当前新才算「有更新」；同一个版本号、预发布版比正式版小、版本号不合法都不算。 */
export function isNewer(current, latest) {
  const c = compareVersions(current, latest)
  return c !== null && c < 0
}

/** registry 的回包里取版本号：/latest 回 { version }，包首页回 { 'dist-tags': { latest } }；都没有回 null。 */
export function pickLatest(body) {
  if (!body || typeof body !== 'object') return null
  const tags = body['dist-tags']
  const raw = tags && typeof tags === 'object' && tags.latest != null ? tags.latest : body.version
  return parseVersion(raw) ? String(raw).trim() : null
}

/** 这次查完之后隔多久再查：成了 24 小时；败了 2 小时起翻倍、封顶 8 小时。 */
export function nextDelayMs({ ok, streak } = {}) {
  if (ok) return UPDATE_INTERVAL_MS
  const n = Math.max(1, Number(streak) || 1)
  return Math.min(UPDATE_RETRY_MS * 2 ** (n - 1), UPDATE_RETRY_MAX_MS)
}

/** 磁盘上那份结果读回来：坏文件、旧格式一律当「还没查过」。 */
export function readUpdateCheck(raw) {
  if (!raw || typeof raw !== 'object' || raw.v !== 1) return { ...EMPTY }
  return {
    at: Number.isFinite(raw.at) && raw.at > 0 ? raw.at : 0,
    latest: parseVersion(raw.latest) ? String(raw.latest).trim() : null,
    ok: raw.ok === true,
    source: typeof raw.source === 'string' ? raw.source : null,
    error: typeof raw.error === 'string' ? raw.error.slice(0, 200) : null,
    streak: Number.isInteger(raw.streak) && raw.streak > 0 ? raw.streak : 0,
  }
}

/** 本包自己的版本号（../package.json 的 version）；读不到按 0.0.0 算。环境自检也报这个数。 */
export function ownVersion() {
  try {
    const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'))
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0'
  } catch {
    return '0.0.0'
  }
}

/**
 * 建一个「查新版本」的服务。
 *  storage      主机的 storage（dataDir / readJson / writeJson）
 *  config       插件配置：config.updateCheck === false = 写死关
 *  settings     主机侧设置：settings.current().updateCheck === false = 用户关了
 *  version      当前版本（不传就读 ../package.json）
 *  fetch / setTimeout / clearTimeout / now  测试里换假的
 */
export function createUpdateCheck(deps = {}) {
  const { storage, config = {}, logger, diagnostics, settings } = deps
  const fetch = deps.fetch || globalThis.fetch
  const setTimer = deps.setTimeout || globalThis.setTimeout
  const clearTimer = deps.clearTimeout || globalThis.clearTimeout
  const now = deps.now || Date.now
  const file = deps.file || (storage ? join(storage.dataDir, 'update-check.json') : null)
  const version = deps.version || ownVersion()
  const warn = (msg) => logger?.warn?.(msg)

  let st = { ...EMPTY }
  let timer = null
  let flying = null
  let controller = null
  let offChange = null
  let disposed = false
  let loading = null // 启动时读上次结果的那一下；它没落定之前来了检查 → 先等它
  let seq = 0 // 状态换过几回（查完一次 / 清空一次）：等读档的时候换过，读回来的就是旧的，不要

  const enabled = () => config.updateCheck !== false && (!settings || settings.current().updateCheck !== false)

  function status() {
    const nextAt = st.at ? st.at + nextDelayMs(st) : 0
    return {
      loaded: st.at > 0,
      enabled: enabled(),
      current: version,
      at: st.at,
      latest: st.latest,
      ok: st.ok,
      source: st.source,
      error: st.error,
      streak: st.streak,
      hasUpdate: isNewer(version, st.latest),
      due: !st.at || nextAt <= now(),
      nextAt,
    }
  }

  /** 把磁盘上那份读回来；读不到 = 还没查过。 */
  async function load() {
    if (!file || !storage) return
    const mine = seq
    try {
      const saved = readUpdateCheck(await storage.readJson(file, null))
      /* 读档要一会儿（冷盘 / 网络盘）：这段时间里查完过一次（start() 还没被调就有人点了「现在查」）
       * 或者清空过，读回来的是那之前的那份——盖上去就把新结果弄丢了，不要 */
      if (mine !== seq) return
      st = saved
    } catch (err) {
      warn(`dsh-music: 读新版本检查结果失败: ${err?.message ?? err}`)
    }
  }

  async function fetchOne(source, signal) {
    const res = await fetch(source.url, {
      headers: { Accept: 'application/vnd.npm.install-v1+json, application/json;q=0.9, */*;q=0.8' },
      signal,
    })
    if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : '?'}`)
    return pickLatest(await res.json())
  }

  /** 查一次：两个源挨个试，一个成了就停。进行中的检查合并成一个；关着 = 不发请求。 */
  function check({ force = false } = {}) {
    if (flying) return flying
    /* 读档没落定就查：查完的结果会被读回来的旧档盖掉（内存里那份），所以先等读档 */
    if (loading) return loading.then(() => check({ force }))
    if (!enabled()) return Promise.resolve(status())
    if (!force && !status().due) return Promise.resolve(status())
    flying = (async () => {
      const errors = []
      let done = null
      let cut = false
      for (const source of UPDATE_SOURCES) {
        /* 每个源各一个 8 秒的闹钟：这个源超时了就掐掉它、换下一个 */
        const ctl = new AbortController()
        controller = ctl
        const timeout = setTimer(() => ctl.abort(), UPDATE_TIMEOUT_MS)
        try {
          const latest = await fetchOne(source, ctl.signal)
          if (latest) {
            done = { latest, source: source.id }
            break
          }
          errors.push(`${source.id}: 回包里没有版本号`)
        } catch (err) {
          if (disposed) {
            cut = true
            break
          }
          errors.push(`${source.id}: ${err?.name === 'AbortError' ? '超时' : (err?.message || String(err))}`)
        } finally {
          clearTimer(timeout)
        }
      }
      controller = null
      /* 停用时被掐断的：不算一次失败，也不动磁盘上那份 */
      if (cut) return status()
      const at = now()
      let next
      if (done) {
        next = { v: 1, at, latest: done.latest, ok: true, source: done.source, error: null, streak: 0 }
        diagnostics?.info?.('新版本检查', { current: version, latest: done.latest, source: done.source, hasUpdate: isNewer(version, done.latest) })
      } else {
        const streak = st.ok ? 1 : st.streak + 1
        next = { v: 1, at, latest: st.latest, ok: false, source: st.source, error: errors.join('；').slice(0, 200), streak }
        if (streak === 1 || streak % UPDATE_WARN_EVERY === 0) warn(`dsh-music: 查新版本失败（npm / npmmirror 都没回）: ${next.error}`)
      }
      if (file && storage) {
        try {
          await storage.writeJson(file, next)
        } catch (err) {
          warn(`dsh-music: 写新版本检查结果失败: ${err?.message ?? err}`)
        }
      }
      /* 先落盘、再换内存、最后才算「换过一回」：读档要是开读在写盘之前，读回来的是旧的——
       * 它回来时 seq 已经变了，会被 load() 丢掉；写在半道上时内存里也还是旧状态，不会被它占回去 */
      st = next
      seq += 1
      return status()
    })().finally(() => {
      flying = null
    })
    return flying
  }

  function cancel() {
    if (timer) clearTimer(timer)
    timer = null
  }

  function schedule(delay) {
    cancel()
    if (disposed || !enabled()) return
    timer = setTimer(() => {
      timer = null
      tick()
    }, delay)
    if (timer && typeof timer.unref === 'function') timer.unref()
  }

  async function tick() {
    if (!enabled()) return
    await check()
    poke()
  }

  /** 重新排下一次检查：还没查过 / 到期了 → 一小会儿之后；否则排到 nextAt。给了 delay 就用它。 */
  function poke(delay) {
    if (disposed || !enabled()) {
      cancel()
      return
    }
    if (delay != null) {
      schedule(delay)
      return
    }
    const wait = status().nextAt - now()
    schedule(status().loaded && wait > 1000 ? wait : UPDATE_START_DELAY_MS)
  }

  /** 启动：读上次的结果、排第一次检查、跟着设置开关走。 */
  function start() {
    if (!loading) loading = load() // load() 自己兜错，不会 reject
    const mine = loading
    return mine.then(() => {
      /* 读档落定就撒手：之后的 check() 直接查（留着它 check() 会一直在「等读档」里打转） */
      if (loading === mine) loading = null
      if (disposed) return
      poke()
      if (settings && typeof settings.onChange === 'function' && !offChange) {
        offChange = settings.onChange(() => poke(enabled() && status().due ? 5000 : undefined))
      }
    })
  }

  function dispose() {
    disposed = true
    cancel()
    controller?.abort()
    if (typeof offChange === 'function') offChange()
    offChange = null
  }

  /** §4.2：丢掉「上次查到的结果」（清「偏好」用）。文件由调用方删；正在查的那一次让它查完——结果只进内存状态。 */
  function reset() {
    seq += 1
    st = { ...EMPTY }
  }

  return {
    load,
    status,
    check,
    start,
    poke,
    dispose,
    reset,
    get busy() {
      return flying !== null
    },
  }
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

/** GET /dsh-music/api/update-check（上次的结果，不发请求）；POST /dsh-music/api/update-check/check（现在查一次）。 */
export function registerUpdateCheckRoutes(webServer, { updateCheck } = {}) {
  if (!webServer || typeof webServer.register !== 'function' || !updateCheck) return []
  const disposers = []
  for (const [path, method, run] of [
    ['/dsh-music/api/update-check', 'GET', () => Promise.resolve(updateCheck.status())],
    ['/dsh-music/api/update-check/check', 'POST', () => updateCheck.check({ force: true })],
  ]) {
    const off = webServer.register({
      kind: 'exact',
      path,
      handler: async (req, res) => {
        if ((req.method || 'GET').toUpperCase() !== method) {
          sendJson(res, 405, { error: path.endsWith('/check') ? '现在检查只用 POST' : '检查结果只用 GET 读' })
          return
        }
        sendJson(res, 200, await run())
      },
    })
    disposers.push(typeof off === 'function' ? off : () => {})
  }
  return disposers
}
