/** §4.2 清空插件数据：一张地图（借鉴面板「按类别清空数据」的做法，代码自写）。
 *
 * 规矩只有一条——数据目录（~/.dsh/dsh-music/）里的每一样东西、浏览器里的每个存储键，都在这张表上
 * 归到一个类别。清哪一类，就把「磁盘上的文件」和「各模块内存里的副本」一起清掉：只删文件不丢内存，
 * 面板会拿旧数据把文件写回来；只丢内存不删文件，下次启动又读回来。
 *
 * 在用的不动：下载 / 试听 / 首启曲 / 同步正在跑 → 整类拒绝（409，说明谁在忙）；
 * 正在用的工作目录（tmp/ 下）另外跳过并写进回执。
 *
 * 这张表是「清空插件数据」的唯一真源：tests/data-map.test.mjs 盯着主机和客户端源码——
 * 新增了落盘点或浏览器存储键却没登记，测试就红（AGENTS.md：只加存储不更新清理视为未完成）。 */
import { lstat, readdir, rm, rmdir, statfs } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'

/** 类别顺序固定：界面照这个顺序列。 */
export const CATEGORIES = Object.freeze([
  'likes', 'playlists', 'history', 'reco', 'settings', 'cache', 'lyrics', 'trash', 'logs', 'accounts', 'onboarding',
])

const META = {
  likes: { label: '我喜欢', hint: '点过 ♥ 的歌、不喜欢的记录和「取消喜欢」名单。歌单和播放记录不受影响。' },
  playlists: { label: '歌单', hint: '自己建的和生成的歌单（含生成条件）。歌还在原处，只是列表没了。' },
  history: { label: '播放与下载记录', hint: '播放时间线、播放次数、声音琥珀和下载批次记录。已入库的歌不受影响。' },
  reco: { label: '推荐页', hint: '推荐页看过的记录、状态和抓下来的榜单。下次打开重新拉。' },
  settings: { label: '偏好', hint: '主机设置回默认（自动重扫、新版本提示），播放器的界面和播放偏好回默认，上次查版本的结果清掉。' },
  cache: { label: '缓存', hint: '曲库索引（会自动重扫重建）、封面、歌手资料、试听缓存、上次播到哪、入库续跑清单和陈旧的临时文件。正在用的临时目录不动。' },
  lyrics: { label: '歌词', hint: '逐首的歌词缓存（含线上来源）和「歌词不对」的反馈记录。下次播放重新取。' },
  trash: { label: '回收站', hint: '从曲库删掉、还没彻底删除的歌——清了就找不回来。' },
  logs: { label: '诊断日志', hint: '主机的诊断日志和面板上报的异常记录。' },
  accounts: { label: '登录与账号', hint: '网易云 / QQ / 汽水的登录凭据和设备状态、「我喜欢」同步差分、Apple Music 导入快照。点过 ♥ 的歌不动。' },
  onboarding: { label: '首启设置', hint: '欢迎页的设置和首套示例曲的进度；欢迎页挂上去的自选音乐目录从曲库摘掉（目录和歌都不动）。' },
}

export const CATEGORY_META = Object.freeze(Object.fromEntries(
  CATEGORIES.map((id) => [id, Object.freeze({ id, label: META[id].label, hint: META[id].hint })]),
))

const entry = (path, category, what) => Object.freeze({ path, category, what })

/** 主机往数据目录写的每一样东西（数据目录下的相对路径；目录以「路径前缀」算）。
 * * 加新的落盘点 → 先在这里登记，再写代码。
 * * 改了文件名 → 这里同步改（测试会比对源码）。 */
export const HOST_PATHS = Object.freeze([
  entry('likes.json', 'likes', '点过 ♥ 的歌、不喜欢的记录、取消喜欢名单'),
  entry('playlists.json', 'playlists', '歌单'),
  entry('history.jsonl', 'history', '播放时间线'),
  entry('amber.json', 'history', '声音琥珀（收藏的歌词时刻卡片）'),
  entry('downloads.json', 'history', '下载批次记录'),
  entry('reco-history.json', 'reco', '推荐页看过的记录'),
  entry('reco-state.json', 'reco', '推荐页状态'),
  entry('cache/reco', 'reco', '抓下来的榜单、每日快照'),
  entry('settings.json', 'settings', '主机设置'),
  entry('update-check.json', 'settings', '上次查版本的结果'),
  entry('cache', 'cache', '缓存目录（底下没细登记的都算缓存）'),
  entry('library-cache.json', 'cache', '曲库索引（重扫重建）'),
  entry('playback.json', 'cache', '上次播到哪'),
  entry('ingest-resume.json', 'cache', '入库续跑清单'),
  entry('SELF_CHECK_NOW', 'cache', '让面板跑一次回归自检的一次性开关'),
  entry('.dshm-probe', 'cache', '环境自检的写盘探针（用完即删）'),
  entry('cache/artists', 'cache', '歌手资料'),
  entry('cache/covers', 'cache', '封面'),
  entry('cache/preview', 'cache', '试听缓存'),
  entry('cache/verifications', 'cache', '核实档案'),
  entry('verifications', 'cache', '核实档案（旧版本的位置）'),
  entry('tmp', 'cache', '下载 / 试听 / 首启曲的工作目录'),
  entry('cache/lyrics', 'lyrics', '歌词缓存：逐首 + 线上歌词 + 歌词反馈'),
  entry('trash', 'trash', '回收站'),
  entry('mismatch', 'trash', '下载下来但时长对不上的文件（可能是另一个版本，没有入库）'),
  entry('logs', 'logs', '主机诊断日志'),
  entry('client-report.log', 'logs', '面板上报的异常'),
  entry('accounts.json', 'accounts', '网易云 / QQ / 汽水的登录凭据'),
  entry('qishui-device.json', 'accounts', '汽水的设备状态'),
  entry('liked-sync.json', 'accounts', '「我喜欢」同步差分'),
  entry('apple-music', 'accounts', 'Apple Music 导入快照、歌单和导入过的文件'),
  entry('onboarding.json', 'onboarding', '欢迎页的设置'),
  entry('starter.json', 'onboarding', '首套示例曲的进度'),
])

/** 浏览器里插件写的每个存储键（localStorage）。 */
export const CLIENT_STORAGE = Object.freeze([
  Object.freeze({ key: 'dsh-music.prefs', category: 'settings', what: '播放器的界面与播放偏好' }),
  Object.freeze({ key: 'dsh-music.loudness', category: 'cache', what: '量过的响度（每首一处）' }),
].map(Object.freeze))

/** 只放「这一扇窗口是谁」这类重启就该换的值，不算用户数据；登记在这里是为了让源码扫描有据可查。 */
export const CLIENT_SESSION_KEYS = Object.freeze(['dshm-control-cid'])

/** 刻意不动的（按文件名后缀认）。 */
export const NEVER_TOUCH = Object.freeze([
  Object.freeze({ path: '*.bak', why: '原子写留的旧版本备份：主文件在就留着兜底，清它所属的类别时跟着一起走' }),
  Object.freeze({ path: '*.lock', why: '锁文件：可能是别的程序正在用，不动' }),
  Object.freeze({ path: '.tmp-*', why: '写到一半的临时文件：多半有进程正在写，不动' }),
])

/** 清完也要留着的空壳目录：各模块启动时就指望它们在。 */
const SHELLS = new Set(['cache', 'logs', 'trash', 'tmp'])

const under = (rel, prefix) => rel === prefix || rel.startsWith(`${prefix}/`)
const baseName = (rel) => rel.slice(rel.lastIndexOf('/') + 1)

/** 某条路径归哪一类（最长前缀为准）；不是数据目录里的登记项 → null。
 *  `.bak` 和写到一半的 `.tmp-*` 跟主文件走：清那一类时一起处理。 */
export function categoryOf(rel) {
  if (typeof rel !== 'string' || !rel) return null
  if (rel.startsWith('/') || rel.includes('\\')) return null
  for (const part of rel.split('/')) if (!part || part === '.' || part === '..') return null
  let hit = null
  for (const p of HOST_PATHS) if (under(rel, p.path) && (!hit || p.path.length > hit.path.length)) hit = p
  if (hit) return hit.category
  const base = baseName(rel).replace(/\.(bak|lock)$/i, '').replace(/\.tmp-\d+-\d+$/, '')
  if (base === baseName(rel) || !base) return null
  return categoryOf(rel.slice(0, rel.length - baseName(rel).length) + base)
}

const TMP_NAME = /^(.*)\.tmp-\d+-\d+$/

function classify(rel) {
  const base = baseName(rel)
  if (/\.lock$/i.test(base)) return { kind: 'keep', category: categoryOf(rel), why: NEVER_TOUCH[1].why }
  const tmp = TMP_NAME.exec(base)
  if (tmp && tmp[1]) {
    // 自己写到一半的临时文件：主文件名记在 main 上——在途的不算残留（describe 里问 storage）
    return { kind: 'keep', category: categoryOf(rel), why: NEVER_TOUCH[2].why, main: rel.slice(0, rel.length - base.length) + tmp[1] }
  }
  if (/\.bak$/i.test(base)) return { kind: 'bak', category: categoryOf(rel), why: NEVER_TOUCH[0].why }
  const category = categoryOf(rel)
  return category ? { kind: 'file', category } : { kind: 'other' }
}

function httpError(status, message, extra) {
  return Object.assign(new Error(message), { status, ...extra })
}

/** 谁在忙：各模块自己报（管线、同步任务），不靠猜。 */
const BUSY_SOURCES = [
  { key: 'download', label: '下载' },
  { key: 'preview', label: '试听' },
  { key: 'starter', label: '首启曲' },
  { key: 'likedSync', label: '「我喜欢」同步' },
  { key: 'appleSync', label: 'Apple Music 同步' },
  { key: 'appleWatcher', label: 'Apple Music 导入' },
]
const isOn = (s) => Boolean(s && (typeof s.isRunning === 'function' ? s.isRunning() : typeof s.isBusy === 'function' ? s.isBusy() : false))

export function createDataMap(stores = {}) {
  const { storage } = stores
  const dataDir = storage?.dataDir
  if (!dataDir) throw new Error('createDataMap 需要 storage（数据目录）')
  const warn = (msg) => stores.logger?.warn?.(msg)

  /** 数据目录里现有的全部：文件（带大小）、目录。不跟随符号链接（只把它当一条记录，删也只删链接）。 */
  async function scan() {
    const files = []
    const dirs = []
    const stack = ['']
    while (stack.length) {
      const rel = stack.pop()
      let names
      try {
        names = await readdir(rel ? join(dataDir, rel) : dataDir)
      } catch (err) {
        if (err.code === 'ENOENT') continue
        throw err
      }
      for (const name of names) {
        const child = rel ? `${rel}/${name}` : name
        const st = await lstat(join(dataDir, child)).catch(() => null)
        if (!st) continue
        if (st.isDirectory()) {
          dirs.push(child)
          stack.push(child)
        } else {
          files.push({ rel: child, bytes: st.size })
        }
      }
    }
    files.sort((a, b) => (a.rel < b.rel ? -1 : 1))
    return { files, dirs }
  }

  async function busyList() {
    return BUSY_SOURCES.filter((b) => isOn(stores[b.key])).map((b) => ({ id: b.key, label: b.label }))
  }

  /** 数据目录里的绝对路径 / 相对路径 → 相对路径；在数据目录之外的不算（它本来就不在地图上）。 */
  function toRel(p) {
    const rel = relative(resolve(dataDir), resolve(p)).split('\\').join('/')
    return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : null
  }

  /** 正在用的工作目录（tmp/ 下），相对路径 → 是谁在用。 */
  function inUseDirs() {
    const out = new Map()
    for (const key of ['download', 'preview', 'starter']) {
      const list = stores[key]?.tmpInUse?.()
      if (!Array.isArray(list)) continue
      for (const item of list) {
        if (!item || typeof item.path !== 'string') continue
        const rel = toRel(item.path)
        if (rel) out.set(rel, item.what || BUSY_SOURCES.find((b) => b.key === key)?.label || key)
      }
    }
    return out
  }

  /** 有写在途的临时文件这一拍就没了，不当成残留列出来（重扫曲库时要写好一会儿，别让面板闪一下「不动的文件」）。 */
  const isWriting = (rel) => Boolean(storage?.writing?.(join(dataDir, rel)))

  function describe(view, busy) {
    const categories = CATEGORIES.map((id) => ({ id, label: META[id].label, bytes: 0, files: 0 }))
    const by = Object.fromEntries(categories.map((c) => [c.id, c]))
    const other = []
    const kept = []
    for (const f of view.files) {
      const c = classify(f.rel)
      if (c.main && isWriting(c.main)) continue
      const bucket = c.category ? by[c.category] : null
      if (c.kind === 'file') {
        bucket.bytes += f.bytes
        bucket.files++
      } else if ((c.kind === 'bak' || c.kind === 'keep') && bucket) {
        bucket.bytes += f.bytes
        bucket.files++
        kept.push({ path: f.rel, bytes: f.bytes, why: c.why })
      } else if (c.kind === 'keep') {
        kept.push({ path: f.rel, bytes: f.bytes, why: c.why })
      } else {
        other.push({ path: f.rel, bytes: f.bytes })
      }
    }
    return { categories, other, kept, busy }
  }

  async function freeBytes() {
    try {
      const s = await statfs(dataDir)
      return Number(s.bavail) * Number(s.bsize)
    } catch {
      return 0
    }
  }

  /** 看一眼：每类多大几个文件、不认识的和刻意不动的单列、谁在忙、浏览器那头要跟着清的键。只读。 */
  async function inspect() {
    const [view, busy, free] = await Promise.all([scan(), busyList(), freeBytes()])
    const out = describe(view, busy)
    return {
      dataDir,
      freeBytes: free,
      busy: busy.length > 0,
      busyDetail: busy,
      categories: out.categories,
      other: out.other,
      kept: out.kept,
      client: CLIENT_STORAGE.map((c) => c.key),
    }
  }

  /** 清一类（或 all）。顺序：先问忙不忙 → 等排队的写落定 → 删文件 → 丢内存副本。 */
  async function clear(category) {
    const all = category === 'all'
    const target = all ? [...CATEGORIES] : CATEGORIES.includes(category) ? [category] : null
    if (!target) throw httpError(400, '不认识这个类别', { code: 'EINVAL' })
    const busy = await busyList()
    if (busy.length) {
      throw httpError(409, `正在忙（${busy.map((b) => `${b.label}进行中`).join('、')}），等它结束再清`, { code: 'BUSY', busy })
    }

    // 等排队的写落定：日志先落完再删（不然删完又被排队的行写回来）；播放存档欠着的那次写由 reset() 作废
    await stores.diagnostics?.flush?.()
    const view = await scan()
    const inUse = inUseDirs()
    const want = new Set(target)
    const removed = []
    const skipped = new Map()

    const removeFile = async (f) => {
      const abs = join(dataDir, f.rel)
      await storage.settled?.(abs) // 在途的原子写落定，免得删完又被写回来
      await rm(abs, { force: true })
      removed.push({ path: f.rel, bytes: f.bytes })
    }
    const workdirOf = (rel) => (rel.startsWith('tmp/') ? rel.split('/').slice(0, 2).join('/') : null)

    for (const f of view.files) {
      const c = classify(f.rel)
      if (c.kind === 'keep') continue
      const work = workdirOf(f.rel)
      if (work && inUse.has(work)) {
        if (!skipped.has(work)) skipped.set(work, `${inUse.get(work)}进行中`)
        continue
      }
      if (c.kind === 'other') {
        if (all) await removeFile(f)
        continue
      }
      if (want.has(c.category)) await removeFile(f)
    }

    // 目录：只摘「空了的」（从深到浅）。壳目录留着；里有不归这一类的东西（歌词、推荐页、锁文件）自然摘不掉
    const dirs = view.dirs.slice().sort((a, b) => b.split('/').length - a.split('/').length || (a < b ? 1 : -1))
    for (const rel of dirs) {
      if (SHELLS.has(rel)) continue
      const work = workdirOf(rel)
      if (work && inUse.has(work)) continue
      const category = categoryOf(rel)
      if (category ? want.has(category) : all) await rmdir(join(dataDir, rel)).catch(() => {})
    }

    // 丢内存副本
    let rescanning = false
    let removedDirectory = null
    const drop = async (fn) => {
      try {
        return await fn()
      } catch (err) {
        warn(`dsh-music: 清数据后丢内存副本失败: ${err.message}`)
        return undefined
      }
    }
    for (const id of target) {
      if (id === 'likes') await drop(() => stores.likes?.forget?.())
      if (id === 'playlists') await drop(() => stores.playlists?.forget?.())
      if (id === 'history') await drop(() => stores.amber?.forget?.())
      if (id === 'settings') {
        await drop(() => stores.settings?.reset?.())
        await drop(() => stores.updateCheck?.reset?.())
      }
      if (id === 'cache') {
        await drop(() => stores.playback?.reset?.())
        await drop(() => stores.library?.forget?.())
        rescanning = true
      }
      if (id === 'logs') await drop(() => stores.diagnostics?.reset?.())
      if (id === 'reco') await drop(() => stores.platformReco?.forget?.())
      if (id === 'accounts') {
        await drop(() => stores.accounts?.forget?.())
        await drop(() => stores.likedSync?.forget?.())
        await drop(() => stores.platformReco?.forget?.())
        await drop(() => stores.appleSync?.forget?.())
      }
      if (id === 'onboarding') {
        await drop(() => stores.starter?.forget?.())
        removedDirectory = (await drop(async () => (await stores.onboarding?.forget?.())?.removedDirectory ?? null)) ?? null
      }
    }
    // 曲库索引没了 → 后台重扫一次把它长回来（不等它：大曲库要一会儿）
    if (rescanning && typeof stores.library?.scan === 'function') {
      setImmediate(() => {
        stores.library.scan().catch((err) => warn(`dsh-music: 清缓存后重扫失败: ${err.message}`))
      })
    }

    return {
      cleared: all ? 'all' : category,
      categories: target,
      client: CLIENT_STORAGE.filter((c) => want.has(c.category)).map((c) => c.key),
      removed,
      skipped: [...skipped].map(([path, reason]) => ({ path, reason })),
      rescanning,
      removedDirectory,
    }
  }

  return { dataDir, inspect, clear, CLIENT_STORAGE }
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

function readBody(req, limit = 4096) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('请求体过大'))
        req.destroy()
      } else {
        chunks.push(chunk)
      }
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/** 清数据是「一按就没」的操作，比别的写路由多两道门：
 *  - 必须是 JSON 体（别的站的表单能直接提交，挡掉）；
 *  - 来源得是本机界面：没有 Origin（桌面版 / 同源 curl）、file:// / 应用自己的协议，或与本机服务同 host 的 http(s)。
 *  http(s) 但 host 对不上 = 别的网页在调用 → 403。 */
function sameOrigin(req) {
  const origin = req.headers?.origin
  if (origin === undefined || origin === 'null' || origin === 'file://') return true
  let url
  try {
    url = new URL(origin)
  } catch {
    return false
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true
  return url.host === String(req.headers?.host ?? '').toLowerCase()
}

/** GET  /dsh-music/api/data        → 看地图（每类多大、谁在忙、浏览器要清哪些键）
 *  POST /dsh-music/api/data/clear  → { category } 清一类（或 all），回回执。忙 → 409 { error, busy }。 */
export function registerDataMapRoutes(webServer, { dataMap, logger } = {}) {
  if (!webServer || typeof webServer.register !== 'function' || !dataMap) return []
  const warn = (msg) => logger?.warn?.(msg)
  const disposers = []
  const off1 = webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/data',
    handler: async (req, res) => {
      if ((req.method || 'GET').toUpperCase() !== 'GET') {
        sendJson(res, 405, { error: '地图只用 GET 看' })
        return
      }
      try {
        sendJson(res, 200, await dataMap.inspect())
      } catch (err) {
        warn(`dsh-music: 读数据地图失败: ${err.message}`)
        sendJson(res, 500, { error: '读数据地图失败' })
      }
    },
  })
  disposers.push(typeof off1 === 'function' ? off1 : () => {})
  const off2 = webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/data/clear',
    handler: async (req, res) => {
      if ((req.method || 'GET').toUpperCase() !== 'POST') {
        sendJson(res, 405, { error: '清数据只用 POST' })
        return
      }
      if (!sameOrigin(req)) {
        sendJson(res, 403, { error: '只接受本机界面的请求' })
        return
      }
      const type = String(req.headers?.['content-type'] ?? '')
      if (!/^application\/json\b/i.test(type.trim())) {
        sendJson(res, 415, { error: '清数据只接受 JSON 请求体' })
        return
      }
      let body
      try {
        body = JSON.parse(await readBody(req))
      } catch {
        sendJson(res, 400, { error: '请求体不是合法 JSON' })
        return
      }
      const category = body && typeof body === 'object' && !Array.isArray(body) ? body.category : undefined
      if (typeof category !== 'string' || !(category === 'all' || CATEGORIES.includes(category))) {
        sendJson(res, 400, { error: '得指明清哪一类（category）' })
        return
      }
      try {
        sendJson(res, 200, await dataMap.clear(category))
      } catch (err) {
        if (err && err.status === 409) {
          sendJson(res, 409, { error: err.message, code: 'BUSY', busy: err.busy })
          return
        }
        warn(`dsh-music: 清数据失败（${category}）: ${err.message}`)
        sendJson(res, 500, { error: `清数据失败：${err.message}` })
      }
    },
  })
  disposers.push(typeof off2 === 'function' ? off2 : () => {})
  return disposers
}
