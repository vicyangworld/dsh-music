/** 主机侧插件设置（~/.dsh/dsh-music/settings.json）：面板「设置」里要由主机记住的开关。
 *
 * autoRescan（清单 §3.11 曲库文件夹有变化时自动重扫；默认开）
 * updateCheck（清单 §3.14 隔一阵查一次 npm 上有没有新版本；默认开，关着 = 一个请求都不发）。
 *  - 只认登记过的键（SETTING_KEYS）和布尔值，别的丢掉；
 *  - 插件配置里写死的键（如 config.autoRescan === false）优先于用户设置，面板上改不动；
 *  - 落盘走 storage.writeJson（原子写 + .bak）。
 *
 * 路由：GET /dsh-music/api/settings → 全量设置；POST 同路径 → 部分更新，回全量。
 *   const settings = createSettings({ storage, config, logger })
 *   settings.onChange((s) => libraryWatcher.setEnabled(s.autoRescan))
 */
export const SETTING_KEYS = ['autoRescan', 'updateCheck']
export const SETTING_DEFAULTS = Object.freeze({ autoRescan: true, updateCheck: true })

export function createSettings({ storage, config = {}, logger } = {}) {
  const values = { ...SETTING_DEFAULTS }
  // 配置里写成布尔的键 = 写死：effective() 永远回配置值，用户设置盖不过
  const fixed = SETTING_KEYS.filter((k) => typeof config[k] === 'boolean')
  const listeners = new Set()
  let loading = null

  const warn = (msg) => logger?.warn?.(msg)

  function effective() {
    const out = {}
    for (const k of SETTING_KEYS) out[k] = fixed.includes(k) ? config[k] : values[k]
    return out
  }

  /** 磁盘上的值读回来；读不到 / 坏文件 = 用默认值。 */
  function load() {
    if (!loading) {
      loading = (async () => {
        const saved = await storage.readJson(storage.settingsFile, null)
        if (saved && typeof saved === 'object') {
          for (const k of SETTING_KEYS) if (typeof saved[k] === 'boolean') values[k] = saved[k]
        }
      })().catch((err) => warn(`dsh-music: 读设置失败: ${err.message}`))
    }
    return loading
  }

  return {
    load,
    async get() {
      await load()
      return effective()
    },
    /** 同步读当前值（监听器 / 接线用，不卡在磁盘上；load() 之前回默认值）。 */
    current: effective,
    /** §4.2：回默认值（清「偏好」用）。只动内存、不落盘——文件由调用方删；写死的键不动。
     * 有变化才喊监听器一次，回「是否变了」。 */
    async reset() {
      await load()
      let changed = false
      for (const k of SETTING_KEYS) {
        if (fixed.includes(k)) continue
        if (values[k] !== SETTING_DEFAULTS[k]) {
          values[k] = SETTING_DEFAULTS[k]
          changed = true
        }
      }
      if (changed) {
        const now = effective()
        for (const fn of [...listeners]) {
          try {
            fn(now)
          } catch (err) {
            warn(`dsh-music: 设置监听器异常: ${err.message}`)
          }
        }
      }
      return changed
    },
    /** 部分更新：只认登记过且类型对的键，值没变不落盘不喊。回全量。 */
    async set(patch) {
      await load()
      let changed = false
      if (patch && typeof patch === 'object') {
        for (const k of SETTING_KEYS) {
          if (typeof patch[k] === 'boolean' && patch[k] !== values[k]) {
            values[k] = patch[k]
            changed = true
          }
        }
      }
      if (changed) {
        const disk = {}
        for (const k of SETTING_KEYS) disk[k] = values[k]
        await storage.writeJson(storage.settingsFile, disk)
        const now = effective()
        for (const fn of [...listeners]) {
          try {
            fn(now)
          } catch (err) {
            warn(`dsh-music: 设置变更回调出错: ${err.message}`)
          }
        }
      }
      return effective()
    },
    /** 值真的变了才喊；返回退订函数。 */
    onChange(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    /** 被插件配置写死的键。 */
    fixed() {
      return [...fixed]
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

function fail(res, status, error) {
  sendJson(res, status, { error })
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) reject(new Error('请求体过大'))
      else chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/** GET / POST /dsh-music/api/settings —— 读 / 部分更新主机侧设置。 */
export function registerSettingsRoutes(webServer, { settings, logger } = {}) {
  if (!webServer || typeof webServer.register !== 'function' || !settings) return []
  const off = webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/settings',
    handler: async (req, res) => {
      const method = (req.method || 'GET').toUpperCase()
      if (method === 'GET') {
        sendJson(res, 200, await settings.get())
        return
      }
      if (method !== 'POST') {
        fail(res, 405, '设置只用 GET 读、POST 写')
        return
      }
      let patch
      try {
        patch = JSON.parse(await readBody(req))
      } catch {
        fail(res, 400, '请求体不是合法 JSON')
        return
      }
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        fail(res, 400, '请求体得是 JSON 对象')
        return
      }
      sendJson(res, 200, await settings.set(patch))
    },
  })
  return [typeof off === 'function' ? off : () => {}]
}
