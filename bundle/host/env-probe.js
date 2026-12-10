/** 环境自检（清单 §4.4）：把「是不是环境问题」要问的事实一次探清，一项一行。
 *  数据目录可不可写、剩余空间、各曲库根还在不在、磁盘上与索引里各有几首、上次扫描时间、
 *  yt-dlp / ffmpeg / ffprobe 在不在、三个平台登没登录、媒体路由自己请求一次通不通、跨源放行了哪些来源。
 *  模型读诊断日志就能分清「是环境坏了」还是「插件坏了」，不用让用户一条条试命令。
 *
 *  每项 { k, s, t }：k 是键（root:<路径> / bin:<名字> 这类带冒号），s 是 ok / info / warn / fail，t 是一句人话（单行）。
 *  只读：不修任何东西、不读凭据（平台只看 accounts.summary()，那份摘要本来就不含 cookie）。
 *  每项自带兜底：一项查崩了只坏那一行，自检整体不抛。
 *
 *  谁用：启动后首扫完记一次（main.js，不数文件——刚扫完，索引就是准的）；
 *  模型经 music_diagnostics 的 probe 动作随时现查（现查才数磁盘上的文件）。 */
import { access, constants as FS, readdir, realpath, rm, stat, statfs, writeFile } from 'node:fs/promises'
import { dirname, extname, join, sep } from 'node:path'
import { INSTALL_HINTS, createBinaryResolver } from './binaries.js'
import { ownVersion } from './update-check.js'
import { FORMATS } from './library.js'
import { APP_SCHEME, allowedMediaOrigin } from './media-cors.js'

const GB = 1024 ** 3
const LOW_DISK_BYTES = 1 * GB
const EMPTY_INDEX_ID = '0000000000000000'
const OUTSIDER = 'https://example.com'
const SITES = [['netease', '网易云'], ['qq', 'QQ 音乐'], ['qishui', '汽水音乐']]
const BINS = [
  { name: 'yt-dlp', key: 'ytdlpPath', use: '下载在线歌用不了' },
  { name: 'ffmpeg', key: 'ffmpegPath', use: '转码 / 写标签用不了' },
  { name: 'ffprobe', key: 'ffprobePath', use: '读时长 / 标签用不了' },
]

/** 错误压成一句人话「代码 信息」，并压成一行（写进日志的一项只能占一行）。 */
export function errorText(err) {
  const code = err && typeof err.code === 'string' ? err.code : ''
  const msg = String((err && err.message) || err || '未知错误').replace(/\s+/g, ' ').trim()
  return code ? `${code}: ${msg}` : msg
}

const pad = (n) => String(n).padStart(2, '0')
const fmtBytes = (n) => (Number.isFinite(n) && n >= 1024 ** 4 ? `${(n / 1024 ** 4).toFixed(2)} TB` : `${(n / GB).toFixed(1)} GB`)

/** 本地时间「月-日 时:分」；不是今年就带上年份。 */
function clock(ts, now) {
  if (!Number.isFinite(ts) || ts <= 0) return ''
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ''
  const year = d.getFullYear() === new Date(now).getFullYear() ? '' : `${d.getFullYear()}-`
  return `${year}${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 只要「月-日」（登录是哪天就够了）。 */
function monthDay(ts, now) {
  return clock(ts, now).slice(0, -6)
}

/** 与扫描器同一条规矩：跳过隐藏项与符号链接，只认 FORMATS 里的扩展名；读不了的子目录跳过。 */
async function countAudio(dir) {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  let n = 0
  for (const ent of entries) {
    if (ent.name.startsWith('.')) continue
    if (ent.isDirectory()) n += await countAudio(join(dir, ent.name))
    else if (ent.isFile() && FORMATS[extname(ent.name).toLowerCase()]) n++
  }
  return n
}

const under = (file, root) => file === root || file.startsWith(root.endsWith(sep) ? root : root + sep)

/** 配置里指定的路径得是「文件 + 可执行」才算数——目录也有可执行位，光 access 会误判。 */
async function isExecutableFile(p) {
  try {
    if (!(await stat(p)).isFile()) return false
    await access(p, FS.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * @param {{ storage, config, library, accounts, webServer, fetch, binResolver, statfs, now, runtime }} deps
 *  storage.dataDir / config.*Path / library / accounts 与主机里的是同一份；fetch、binResolver、statfs、now、runtime 只为测试替身。
 * @returns {{ probe: (opts?: { countFiles?: boolean }) => Promise<Array<{ k: string, s: string, t: string }>> }}
 */
export function createEnvProbe(deps = {}) {
  const storage = deps.storage || {}
  const config = deps.config || {}
  const library = deps.library || {}
  const accounts = deps.accounts || null
  const resolver = deps.binResolver || createBinaryResolver()
  const statfsNow = deps.statfs || statfs
  const fetchNow = deps.fetch || ((...a) => globalThis.fetch(...a))
  const now = deps.now || Date.now
  const runtime = deps.runtime || { node: process.version, os: `${process.platform} ${process.arch}`, version: ownVersion() }

  function snapshot() {
    try {
      return library.snapshot() || { tracks: [], scannedAt: 0 }
    } catch {
      return { tracks: [], scannedAt: 0 }
    }
  }

  function filePaths(snap) {
    const out = []
    if (typeof library.getRecord !== 'function') return out
    for (const t of snap.tracks || []) {
      const rec = t ? library.getRecord(t.id) : null
      if (rec?.filePath) out.push(String(rec.filePath))
    }
    return out
  }

  /** 宿主的回环源（http://127.0.0.1:<端口>）；还没监听就是 null。 */
  function pageOrigin() {
    try {
      const origin = deps.webServer?.getOrigin?.()
      return typeof origin === 'string' && origin ? origin : null
    } catch {
      return null
    }
  }

  async function checkDataDir() {
    const dir = storage.dataDir
    if (typeof dir !== 'string' || !dir) return { k: 'dataDir', s: 'warn', t: '数据目录：没配置（storage.dataDir 是空的）' }
    const probeFile = join(dir, '.dshm-probe')
    try {
      await writeFile(probeFile, '')
      await rm(probeFile, { force: true })
      return { k: 'dataDir', s: 'ok', t: `数据目录可写：${dir}` }
    } catch (err) {
      return { k: 'dataDir', s: 'fail', t: `数据目录不可写：${dir}（${errorText(err)}）` }
    }
  }

  async function checkDisk() {
    try {
      const st = await statfsNow(storage.dataDir)
      const free = Number(st.bsize) * Number(st.bavail)
      const total = Number(st.bsize) * Number(st.blocks)
      const text = `数据目录所在盘剩余 ${fmtBytes(free)} / 共 ${fmtBytes(total)}`
      return free < LOW_DISK_BYTES
        ? { k: 'disk', s: 'warn', t: `${text}（不足 1 GB，下载会失败）` }
        : { k: 'disk', s: 'ok', t: text }
    } catch (err) {
      return { k: 'disk', s: 'info', t: `查不到剩余空间：${errorText(err)}` }
    }
  }

  async function checkRoots(countFiles) {
    const dirs = Array.isArray(library.directories) ? library.directories : []
    const snap = snapshot()
    const files = filePaths(snap)
    const items = []
    for (const dir of dirs) {
      const path = String(dir?.path ?? '')
      const source = dir?.source ?? 'custom'
      const k = `root:${path}`
      let real = path
      try {
        real = await realpath(path)
      } catch {
        /* realpath 不了就按原路径比 */
      }
      const inIndex = files.filter((f) => under(f, path) || (real !== path && under(f, real))).length
      let st
      try {
        st = await stat(path)
      } catch (err) {
        items.push(rootMissing(k, path, source, inIndex, err))
        continue
      }
      if (!st.isDirectory()) {
        items.push({ k, s: 'fail', t: `曲库根不是文件夹：${path}（来源 ${source}）——在面板「设置」里重新添加，或删掉这个目录` })
        continue
      }
      if (!countFiles) {
        items.push({ k, s: 'ok', t: `曲库根存在：${path}（来源 ${source}）` })
        continue
      }
      const onDisk = await countAudio(path)
      const base = `曲库根存在：${path}（来源 ${source}，磁盘上 ${onDisk} 首 / 索引里 ${inIndex} 首`
      if (onDisk === inIndex) items.push({ k, s: 'ok', t: `${base}）` })
      else if (snap.scannedAt === 0 && inIndex === 0) items.push({ k, s: 'info', t: `${base}；索引是空的，还没扫描）` })
      else items.push({ k, s: 'warn', t: `${base}，对不上——重新扫描）` })
    }
    return items
  }

  /** 根不在了分三种：索引里还有歌指着它 = 歌放不出来了；用户自己加的 = 真丢了；默认目录从没建过 = 正常。 */
  function rootMissing(k, path, source, inIndex, err) {
    if (inIndex > 0) {
      return { k, s: 'fail', t: `曲库根不见了：${path}（来源 ${source}，索引里还有 ${inIndex} 首指到这里）——磁盘没挂上 / 文件夹被挪走了？接回来或重新扫描` }
    }
    if (source === 'custom' || (err?.code !== undefined && err.code !== 'ENOENT')) {
      return { k, s: 'fail', t: `曲库根不存在：${path}（来源 ${source}）——在面板「设置」里重新添加，或删掉这个目录` }
    }
    return { k, s: 'info', t: `默认曲库目录不存在：${path}（来源 ${source}）——这里没放过歌，正常` }
  }

  function checkScan() {
    const snap = snapshot()
    const n = (snap.tracks || []).length
    const at = Number(snap.scannedAt) > 0 ? clock(Number(snap.scannedAt), now()) : ''
    return { k: 'scan', s: 'info', t: at ? `上次扫描：${at}（索引里共 ${n} 首）` : `还没扫描过（索引里共 ${n} 首）` }
  }

  async function checkBin({ name, key, use }) {
    const hint = INSTALL_HINTS[name] || ''
    const found = () => {
      const p = resolver.resolve(name)
      if (!p) return null
      return { p, where: (resolver.pathDirs?.() || []).includes(dirname(p)) ? 'PATH 里找到' : '常见目录里找到' }
    }
    const override = typeof config[key] === 'string' ? config[key].trim() : ''
    if (override) {
      if (await isExecutableFile(override)) return { k: `bin:${name}`, s: 'ok', t: `${name}：${override}（插件配置指定）` }
      const hit = found()
      if (hit) return { k: `bin:${name}`, s: 'warn', t: `${name}：插件配置指定的 ${override} 不存在或不可执行，已回退到 ${hit.p}（${hit.where}）` }
      return { k: `bin:${name}`, s: 'warn', t: `${name}：插件配置指定的 ${override} 不存在或不可执行，PATH 和常见目录里也没有——${use}；${hint}` }
    }
    const hit = found()
    return hit
      ? { k: `bin:${name}`, s: 'ok', t: `${name}：${hit.p}（${hit.where}）` }
      : { k: `bin:${name}`, s: 'warn', t: `${name}：没找到（PATH 和常见目录里都没有）——${use}；${hint}` }
  }

  async function checkLogin() {
    let summary
    try {
      summary = accounts ? await accounts.summary() : {}
    } catch (err) {
      return { k: 'login', s: 'warn', t: `平台登录态：查不了（${errorText(err)}）` }
    }
    const parts = SITES.map(([key, label]) => {
      const acc = summary?.[key]
      if (!acc) return `${label}：未登录`
      const nick = String(acc.nickname ?? '').replace(/\s+/g, ' ').trim().slice(0, 30)
      const day = monthDay(Number(acc.loginAt), now())
      return nick ? `${label}：已登录（${nick}${day ? `，${day} 登录` : ''}）` : `${label}：已登录`
    })
    return { k: 'login', s: 'info', t: parts.join(' · ') }
  }

  /** 自己当一回浏览器：带 Range、带 Origin 请求一首本地歌，看是不是 206、有没有跨源头。 */
  async function checkMedia(origin) {
    if (!origin) return { k: 'media', s: 'info', t: '媒体路由自测：宿主还没监听端口，这次没测' }
    if (typeof fetchNow !== 'function') return { k: 'media', s: 'info', t: '媒体路由自测：这个运行环境没有 fetch，这次没测' }
    const snap = snapshot()
    const first = (snap.tracks || []).map((t) => (t ? library.getRecord?.(t.id) : null)).find((rec) => rec?.filePath)
    const id = first ? String(first.id) : EMPTY_INDEX_ID
    const path = `/dsh-music/audio/${id}`
    const head = `媒体路由自测：GET ${path}`
    let res
    try {
      res = await fetchNow(`${origin}${path}`, { headers: { Range: 'bytes=0-1', Origin: origin }, signal: AbortSignal.timeout(4000) })
    } catch (err) {
      const slow = err?.name === 'TimeoutError' || err?.name === 'AbortError'
      return { k: 'media', s: 'fail', t: `媒体路由自测：连不上 ${origin}（${slow ? '4 秒内没回' : errorText(err)}）` }
    }
    try {
      await res.body?.cancel?.() /* 只看头；正文不要（万一对方不理 Range，别把整首歌拉下来） */
    } catch {
      /* 正文已经收走 */
    }
    const status = Number(res.status)
    const header = (name) => String(res.headers?.get?.(name) ?? '')
    const isJson = /json/i.test(header('content-type'))
    if (!first) {
      if (status === 404 && isJson) return { k: 'media', s: 'ok', t: '媒体路由自测：曲库是空的，只验了路由活着（404 JSON）' }
      if (status === 404) return { k: 'media', s: 'fail', t: '媒体路由自测：/dsh-music/audio 没挂上（404 回的不是插件的 JSON）' }
      return { k: 'media', s: 'warn', t: `${head} 回 ${status}（不是 404 JSON）` }
    }
    if (status === 206) {
      const aco = header('access-control-allow-origin')
      if (!aco) return { k: 'media', s: 'warn', t: `${head} 回 206，但没带 Access-Control-Allow-Origin（响度均衡读不到字节）` }
      if (aco !== '*' && aco !== origin) return { k: 'media', s: 'warn', t: `${head} 回 206，但跨源头是 ${aco}，不是本页的来源` }
      return { k: 'media', s: 'ok', t: `${head} 回 206，跨源头齐` }
    }
    if (status === 404 && isJson) return { k: 'media', s: 'warn', t: `${head} 回 404——索引里这首的文件读不到（被挪走 / 删了？），重新扫描` }
    if (status === 200) return { k: 'media', s: 'info', t: `${head} 回 200（不支持 Range，拖进度条会整首重下）` }
    return { k: 'media', s: 'warn', t: `${head} 回 ${status}（不是 206）` }
  }

  function checkCors(origin) {
    const candidates = [`${APP_SCHEME}://app`, ...(origin ? [origin] : []), OUTSIDER]
    const allow = candidates.filter((o) => allowedMediaOrigin(o))
    const deny = candidates.filter((o) => !allowedMediaOrigin(o))
    if (allow.length === 0) {
      return { k: 'cors', s: 'fail', t: `媒体跨源：一个来源都没放行（试了 ${candidates.join('、')}）——跨源规则坏了，响度均衡会读不到字节` }
    }
    const t = `媒体跨源：放行 ${allow.join('、')}${deny.length ? `；${deny.join('、')} 不放行` : ''}`
    return { k: 'cors', s: deny.length ? 'info' : 'warn', t }
  }

  /** 一项查崩了只坏那一行。 */
  async function guarded(k, label, fn) {
    try {
      return await fn()
    } catch (err) {
      return { k, s: 'fail', t: `${label}没查成：${errorText(err)}` }
    }
  }

  async function probe({ countFiles = true } = {}) {
    const items = [{ k: 'runtime', s: 'ok', t: `运行环境：Node ${runtime.node} · ${runtime.os} · 插件 ${runtime.version}` }]
    items.push(await guarded('dataDir', '数据目录', checkDataDir), await guarded('disk', '剩余空间', checkDisk))
    const roots = await guarded('roots', '曲库根', () => checkRoots(countFiles))
    items.push(...(Array.isArray(roots) ? roots : [roots]))
    items.push(await guarded('scan', '上次扫描', async () => checkScan()))
    for (const bin of BINS) items.push(await guarded(`bin:${bin.name}`, bin.name, () => checkBin(bin)))
    items.push(await guarded('login', '平台登录态', checkLogin))
    const origin = pageOrigin()
    items.push(await guarded('media', '媒体路由', () => checkMedia(origin)))
    items.push(await guarded('cors', '跨源规则', async () => checkCors(origin)))
    return items
  }

  return { probe }
}

/** 自检结果 → 给模型看的文本：首行计数，之后一项一行（✔ 正常 · 提示 ▲ 注意 ✖ 异常）。 */
export function probeReport(items) {
  const n = { ok: 0, info: 0, warn: 0, fail: 0 }
  for (const item of items) n[item.s] = (n[item.s] ?? 0) + 1
  const mark = { ok: '✔ ', info: '· ', warn: '▲ ', fail: '✖ ' }
  return [
    `环境自检（${items.length} 项：正常 ${n.ok} · 提示 ${n.info} · 异常 ${n.fail} · 注意 ${n.warn}）。✖ 会直接影响播放 / 下载，▲ 是该处理的：`,
    ...items.map((item) => `${mark[item.s] ?? ''}${item.t}`),
  ].join('\n')
}

/** 记进诊断日志：一行 info 汇总（problems 列出每条问题），每个问题再各记一行 warn——模型按级别筛就只看到问题。 */
export function recordProbe(diagnostics, items, { reason = 'manual' } = {}) {
  if (!diagnostics || !Array.isArray(items) || items.length === 0) return
  const problems = items.filter((item) => item.s === 'warn' || item.s === 'fail')
  diagnostics.info('环境自检', {
    reason,
    total: items.length,
    warn: problems.filter((item) => item.s === 'warn').length,
    fail: problems.filter((item) => item.s === 'fail').length,
    problems: problems.map((item) => item.t),
  })
  for (const item of problems) diagnostics.warn(`环境自检：${item.t}`, { key: item.k })
}
