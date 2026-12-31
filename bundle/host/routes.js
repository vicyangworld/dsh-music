/** HTTP 路由（ctx.webServer.register，真实契约见安装版 dsh-host-webserver）：
 *   GET  exact  /dsh-music/api/library   曲库 JSON
 *   POST exact  /dsh-music/api/rescan    重扫并返回同结构
 *   GET  exact  /dsh-music/api/library/version  曲库版本（scannedAt + 首数）：面板的事件流不通时定时来问（events.js 末尾有说明）
 *   GET/POST exact /dsh-music/api/playback  播放状态读取/上报（S1 可选，S3 历史用；§3.2 重启续播读回上次的队列 + 位置）
 *   POST exact /dsh-music/api/weather/{cities,current}  搜索城市 / 当前天气背景
 *   GET/HEAD exact /dsh-music/weather.svg  本地天气插画
 *   GET/HEAD prefix /dsh-music/audio/<id>   Range 音频流
 *   GET/HEAD prefix /dsh-music/cover/<id>   内嵌封面
 *   GET/HEAD exact  /dsh-music/icon.png      插件图标（设置页首启 Logo，读包内 icon.png）
 *   GET/HEAD exact  /dsh-music/wechat-qr     用户交流微信群二维码（包内静态图；缺失时 404，前端显示占位提示）
 *   POST exact  /dsh-music/api/client-report 客户端自诊断上报（错误边界 / 全局错误 / slot crash），追加到 <dataDir>/client-report.log
 *   POST exact  /dsh-music/api/audio-focus/duck   说话 / 朗读时压低音量（audio-focus.js；另有 GET …/status、POST …/config）
 *   GET  exact  /dsh-music/api/debug/self-check 自检：存在 <dataDir>/SELF_CHECK_NOW 时返回 {run:true} 并消费该文件（一次性）
 *   GET  exact  /dsh-music/api/data           清空插件数据一张地图（data-map.js）：每类多大、谁在忙、浏览器要跟着清哪些键
 *   POST exact  /dsh-music/api/data/clear     {category} 清一类（或 all）：文件 + 内存副本一起清；在用的不动（409 {error,busy}）
 * 安全：id 只经内存索引解析为路径，绝不拼接用户输入； realpath 必须落在曲库根内。
 * 非 2xx 一律 JSON {error:"中文原因"}。 */
import { appendFile, readFile, writeFile, realpath, unlink } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serveRangeFile } from './media-core.js'
import { mediaCors } from './media-cors.js'
import { createWeather } from './weather.js'
import { weatherArt } from './weather-art.js'

const ID_RE = /^[a-f0-9]{16}$/
const AUDIO_PREFIX = '/dsh-music/audio/'
const COVER_PREFIX = '/dsh-music/cover/'
const ICON_PATH = '/dsh-music/icon.png'
const WECHAT_QR_PATH = '/dsh-music/wechat-qr'
/* routes.js 位于 bundle/host/，图标在 bundle/icon.png（package.json 的 ./icon 导出） */
const ICON_FILE = fileURLToPath(new URL('../icon.png', import.meta.url))
/* 微信群二维码静态素材位：放进 bundle/docs/assets/wechat-group-qr.(png|jpg|jpeg|webp) 即生效；不常驻内存缓存，放图后无需重启也能被读到。 */
const WECHAT_QR_FILES = [
  { file: fileURLToPath(new URL('../docs/assets/wechat-group-qr.png', import.meta.url)), type: 'image/png' },
  { file: fileURLToPath(new URL('../docs/assets/wechat-group-qr.webp', import.meta.url)), type: 'image/webp' },
  { file: fileURLToPath(new URL('../docs/assets/wechat-group-qr.jpg', import.meta.url)), type: 'image/jpeg' },
  { file: fileURLToPath(new URL('../docs/assets/wechat-group-qr.jpeg', import.meta.url)), type: 'image/jpeg' },
]
let iconBuffer = null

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

function readBody(req, limit = 1024 * 1024) {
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

/** 解析并校验 id → 内部记录；任何非法输入都在这里被拒绝。 */
function resolveTrack(url, prefix, library, res) {
  const id = url.pathname.slice(prefix.length)
  if (!ID_RE.test(id)) {
    fail(res, 404, '无效的曲目 id')
    return null
  }
  const record = library.getRecord(id)
  if (!record) {
    fail(res, 404, '曲目不存在或尚未扫描，请先重新扫描')
    return null
  }
  return record
}

async function serveAudio(req, res, library, warn) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, '方法不允许')
  const url = new URL(req.url ?? '/', 'http://dsh-music.local')
  const record = resolveTrack(url, AUDIO_PREFIX, library, res)
  if (!record) return
  // 双重防线：真实路径必须位于某个曲库根目录内（防符号链接/越界）。
  let real
  try {
    real = await realpath(record.filePath)
  } catch {
    return fail(res, 404, '音频文件不存在')
  }
  if (!library.roots().some((root) => real === root || real.startsWith(root + sep))) {
    return fail(res, 403, '文件不在曲库目录内')
  }
  return serveRangeFile(req, res, {
    filePath: real,
    mime: record.mime,
    warn,
    sendError: (status, msg) => fail(res, status, msg),
  })
}

async function serveCover(req, res, library, storage, warn) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, '方法不允许')
  const url = new URL(req.url ?? '/', 'http://dsh-music.local')
  const record = resolveTrack(url, COVER_PREFIX, library, res)
  if (!record) return
  if (!record.meta.hasCover) return fail(res, 404, '该曲目无内嵌封面')
  const cacheFile = storage.coverFile(record.id, record.meta.mtimeMs)
  let buf = null
  try {
    buf = await readFile(cacheFile)
  } catch {
    /* 缓存未命中 */
  }
  if (!buf) {
    buf = await library.reader.extractCover(record.filePath)
    if (buf) {
      try {
        await storage.writeFile(cacheFile, buf) /* 原子写：缓存名按 id+mtime 固定，不能留半截 */
      } catch (err) {
        warn(`dsh-music: 写封面缓存失败: ${err.message}`)
      }
    }
  }
  if (!buf || buf.length === 0) return fail(res, 404, '封面提取失败')
  const isPng = buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
  res.writeHead(200, {
    'Content-Type': isPng ? 'image/png' : 'image/jpeg',
    'Content-Length': buf.length,
    'Cache-Control': 'private, max-age=86400',
  })
  res.end(req.method === 'HEAD' ? undefined : buf)
}

/** 插件图标：包内 icon.png 读一次后常驻内存；缺失时 404（客户端会退回内嵌 Logo）。 */
async function serveIcon(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, '方法不允许')
  if (!iconBuffer) {
    try {
      iconBuffer = await readFile(ICON_FILE)
    } catch {
      iconBuffer = null
    }
  }
  if (!iconBuffer || iconBuffer.length === 0) return fail(res, 404, '插件图标不存在')
  res.writeHead(200, {
    'Content-Type': 'image/png',
    'Content-Length': iconBuffer.length,
    'Cache-Control': 'private, max-age=86400',
  })
  res.end(req.method === 'HEAD' ? undefined : iconBuffer)
}

function detectImageMime(buf, fallback) {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  return fallback
}

/** 用户交流微信群二维码：按优先级读取包内静态图；尚未放入时返回 404（客户端优雅退回占位卡片）。 */
async function serveWechatQr(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, '方法不允许')
  for (const item of WECHAT_QR_FILES) {
    try {
      const buf = await readFile(item.file)
      if (!buf || buf.length === 0) continue
      res.writeHead(200, {
        'Content-Type': detectImageMime(buf, item.type),
        'Content-Length': buf.length,
        'Cache-Control': 'private, max-age=3600',
      })
      res.end(req.method === 'HEAD' ? undefined : buf)
      return
    } catch {
      /* 尝试下一扩展名 */
    }
  }
  fail(res, 404, '微信群二维码尚未配置')
}

export function registerRoutes(webServer, { library, playback, storage, logger }) {
  const warn = (msg) => logger?.warn?.(msg)
  const disposers = []

  const weather = createWeather()
  disposers.push(weather.dispose)
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/weather.svg',
    handler: (req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, '方法不允许')
      const params = new URL(req.url, 'http://dsh-music.local').searchParams
      const svg = weatherArt(params.get('scene'), params.get('phase'))
      if (!svg) return fail(res, 400, '未知天气')
      res.writeHead(200, {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'Content-Length': Buffer.byteLength(svg),
        'Cache-Control': 'private, max-age=86400',
        'Content-Security-Policy': "default-src 'none'",
      })
      res.end(req.method === 'HEAD' ? undefined : svg)
    },
  }))
  for (const action of ['cities', 'current']) {
    disposers.push(webServer.register({
      kind: 'exact',
      path: '/dsh-music/api/weather/' + action,
      handler: async (req, res) => {
        if (req.method !== 'POST') return fail(res, 405, '方法不允许')
        let input
        try {
          input = JSON.parse(await readBody(req, 2048))
        } catch {
          return fail(res, 400, '天气查询格式无效')
        }
        try {
          const result = await weather[action](input)
          if (!result) return fail(res, 400, '城市或坐标无效')
          sendJson(res, 200, result)
        } catch {
          // 上游异常可能带城市或坐标，不写诊断日志。
          fail(res, 502, '天气服务暂不可用')
        }
      },
    }))
  }

  disposers.push(
    webServer.register({
      kind: 'exact',
      path: '/dsh-music/api/library',
      handler: async (req, res) => {
        if (req.method !== 'GET') return fail(res, 405, '方法不允许')
        try {
          sendJson(res, 200, await library.ensureScanned())
        } catch (err) {
          warn(`dsh-music: 曲库扫描失败: ${err.message}`)
          fail(res, 500, '曲库扫描失败')
        }
      },
    }),
  )

  disposers.push(
    webServer.register({
      kind: 'exact',
      path: '/dsh-music/api/rescan',
      handler: async (req, res) => {
        if (req.method !== 'POST') return fail(res, 405, '方法不允许')
        try {
          sendJson(res, 200, await library.rescan())
        } catch (err) {
          warn(`dsh-music: 重扫失败: ${err.message}`)
          fail(res, 500, '曲库重扫失败')
        }
      },
    }),
  )

  /* §3.11 自动重扫的兜底：面板那边的事件流不通时会定时来问「曲库扫到第几版了」——只回两个数，不拖整份曲库；
   * 只读内存里的快照，不触发扫描（没扫过就是 0，面板看到 0 不动） */
  disposers.push(
    webServer.register({
      kind: 'exact',
      path: '/dsh-music/api/library/version',
      handler: (req, res) => {
        if (req.method !== 'GET') return fail(res, 405, '方法不允许')
        const snap = library.snapshot()
        sendJson(res, 200, { scannedAt: snap.scannedAt, count: snap.tracks.length })
      },
    }),
  )

  disposers.push(
    webServer.register({
      kind: 'exact',
      path: '/dsh-music/api/playback',
      handler: async (req, res) => {
        try {
          /* §3.2：等启动恢复做完再给（窗口一开就来读上次的队列和位置） */
          if (req.method === 'GET') return sendJson(res, 200, await (playback.ready ? playback.ready() : playback.get()))
          if (req.method === 'POST') {
            let patch
            try {
              patch = JSON.parse((await readBody(req)) || '{}')
            } catch {
              return fail(res, 400, '请求体不是合法 JSON')
            }
            if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
              return fail(res, 400, '请求体必须是 JSON 对象')
            }
            try {
              return sendJson(res, 200, playback.report(patch))
            } catch (err) {
              return fail(res, 400, err.message)
            }
          }
          return fail(res, 405, '方法不允许')
        } catch (err) {
          warn(`dsh-music: 播放状态服务错误: ${err.message}`)
          fail(res, 500, '播放状态服务内部错误')
        }
      },
    }),
  )

  disposers.push(
    webServer.register({
      kind: 'exact',
      path: '/dsh-music/api/playback/next',
      handler: (req, res) => {
        if (req.method !== 'GET') return fail(res, 405, '方法不允许')
        const url = new URL(req.url ?? '/', 'http://dsh-music.local')
        const current = url.searchParams.get('trackId') ?? undefined
        // 首扫未完成时暂不校验（与 playback 上报同策略）
        if (current !== undefined && library.snapshot().scannedAt !== 0 && library.getRecord(current) === undefined) {
          return fail(res, 404, 'trackId 不存在于曲库')
        }
        return sendJson(res, 200, playback.nextTrack(current))
      },
    }),
  )

  disposers.push(
    webServer.register({
      kind: 'prefix',
      path: '/dsh-music/audio',
      auth: 'anonymous',
      handler: (req, res) => mediaCors(req, res) || serveAudio(req, res, library, warn),
    }),
  )

  disposers.push(
    webServer.register({
      kind: 'prefix',
      path: '/dsh-music/cover',
      handler: (req, res) => serveCover(req, res, library, storage, warn),
    }),
  )

  disposers.push(
    webServer.register({
      kind: 'exact',
      path: ICON_PATH,
      handler: (req, res) => serveIcon(req, res),
    }),
  )

  disposers.push(
    webServer.register({
      kind: 'exact',
      path: WECHAT_QR_PATH,
      handler: (req, res) => serveWechatQr(req, res),
    }),
  )

  /* 客户端自诊断上报：插件内的错误边界、window error/unhandledrejection、console.error 捕获的 slot crash
   * 都 POST 到这里，追加到 <dataDir>/client-report.log（JSONL，超过 512 KB 先清空再写），
   * 出错类同时记进诊断日志（logger.error，level=error），模型经 music_diagnostics 能读到。
   * DSH 自己不会把 slot 渲染错误落盘，这是唯一能事后读到真实异常文本的渠道。 */
  const reportFile = join(storage.dataDir, 'client-report.log')
  disposers.push(
    webServer.register({
      kind: 'exact',
      path: '/dsh-music/api/client-report',
      handler: async (req, res) => {
        if (req.method !== 'POST') return fail(res, 405, '方法不允许')
        try {
          const body = JSON.parse((await readBody(req, 64 * 1024)) || '{}')
          const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : undefined)
          const record = {
            at: new Date().toISOString(),
            kind: str(body.kind, 32) ?? 'unknown',
            event: str(body.event, 64),
            view: str(body.view, 32),
            section: str(body.section, 32),
            client: str(body.client, 64),
            message: str(body.message, 4000),
            stack: str(body.stack, 8000),
            componentStack: str(body.componentStack, 8000),
            detail: body.detail && typeof body.detail === 'object' ? JSON.stringify(body.detail).slice(0, 4000) : undefined,
          }
          try {
            if ((await readFile(reportFile)).length > 512 * 1024) await writeFile(reportFile, '')
          } catch { /* 首次写入，文件不存在 */ }
          await appendFile(reportFile, JSON.stringify(record) + '\n')
          const head = `dsh-music: 客户端 ${record.kind} @${record.view ?? '-'}: ${(record.message ?? record.event ?? '').slice(0, 300)}`
          if (record.kind === 'loudness') (logger?.warn || warn)(`${head} ${(record.detail ?? '').slice(0, 300)}`, { kind: record.kind, view: record.view, event: record.event })
          else if (record.kind !== 'event') (logger?.error || warn)(head, { kind: record.kind, view: record.view })
          sendJson(res, 200, { ok: true })
        } catch {
          fail(res, 400, '上报格式无效')
        }
      },
    }),
  )

  /* 自检开关：客户端启动时询问是否跑「正在播放」回归自检。由 <dataDir>/SELF_CHECK_NOW 标志文件控制，消费一次即删除。 */
  const selfCheckFlag = join(storage.dataDir, 'SELF_CHECK_NOW')
  let consumingSelfCheck = false
  disposers.push(
    webServer.register({
      kind: 'exact',
      path: '/dsh-music/api/debug/self-check',
      handler: async (req, res) => {
        if (req.method !== 'GET') return fail(res, 405, '方法不允许')
        if (consumingSelfCheck) return sendJson(res, 200, { run: false })
        consumingSelfCheck = true
        let run = false
        try {
          await unlink(selfCheckFlag)
          run = true
        } catch (err) {
          if (err.code !== 'ENOENT') warn(`dsh-music: 无法消费自检标志: ${err.message}`)
        } finally {
          consumingSelfCheck = false
        }
        sendJson(res, 200, { run })
      },
    }),
  )

  return disposers
}
