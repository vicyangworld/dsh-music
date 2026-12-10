/** 国内平台喜欢列表只读导入（QQ音乐 / 网易云 / 汽水音乐）：编排 + 路由（三期扩展，十一期，0.8.25 加汽水）。
 * - 账号：网易云扫码登录（拿 MUSIC_U cookie）、QQ 音乐扫码登录（qqlogin.js，走 QQ 音乐网页版同款链路）或粘贴 Cookie、
 *   汽水音乐扫码登录（qishui.js，抖音 passport：二维码内容是官方 PC 扫码路由，要用「汽水音乐 App」扫，拿 sessionid 等 cookie）；
 *   凭据由 accounts.js 以 0600 存本机，cookie 不进日志、不进任何响应。
 * - 同步：拉取平台「喜欢」（汽水是「我收藏的」全部歌曲）→ likes.importItems 只打 ♥（不下载、不写平台账号）→ 记录平台 id 做增量：
 *   云端移除只报数，本地标记与文件一律保留。状态文件 ~/.dsh/dsh-music/liked-sync.json。
 * - 红线：绝不调用任何写接口；绝不经这些平台拉取音源（音源仍只走既有验证下载管线）。
 * - 可选开关：config.likedSync === false 时整个模块关闭，仅 status 返回 enabled:false（前端据此隐藏入口）。 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { cleanText } from './providers/common.js'
import { likeKey } from './likes.js'
import { SPECS } from './providers/index.js'
import { playlistDeclarations } from './online-playlists.js'

/* 平台清单 = 注册表本身（providers/index.js 的 SPECS）：加平台只需在那里加一份 spec */
const PROVIDER_SPECS = Object.fromEntries(SPECS.map((s) => [s.id, s]))
export const PROVIDERS = Object.fromEntries(SPECS.map((s) => [s.id, { label: s.label }]))
const QR_SESSION_TTL_MS = 10 * 60 * 1000
const QR_SESSION_MAX = 8
const REMOVED_PREVIEW = 10
/* 每家平台的歌单能力声明（注册表 caps 出的），随 status 下发给面板 */
const PLAYLISTS = playlistDeclarations()

function fail(message, status) {
  const e = new Error(message)
  e.status = status
  throw e
}

function normalizeState(saved) {
  if (!saved || typeof saved !== 'object') return { ids: [], known: {}, lastSyncAt: null, lastResult: null }
  return {
    ids: Array.isArray(saved.ids) ? saved.ids.map(String) : [],
    known: saved.known && typeof saved.known === 'object' ? saved.known : {},
    lastSyncAt: Number(saved.lastSyncAt) || null,
    lastResult: saved.lastResult && typeof saved.lastResult === 'object' ? saved.lastResult : null,
  }
}

/** 平台实例从注册表注入（main.js 用 providers/index.js 的 createProviders 建）；onImported 用于同步后增量入库。 */
export function createLikedSync({ likes, accounts, storage, logger, providers, qqlogin, onImported }) {
  const warn = (msg) => logger?.warn?.(msg)
  const stateFile = () => join(storage.dataDir, 'liked-sync.json')
  const busy = Object.fromEntries(SPECS.map((s) => [s.id, false]))
  const qrSessions = new Map() // 网易云 / 汽水 key -> createdAt
  const qqSessions = new Map() // QQ 扫码 key -> { createdAt, qrsig, cookies }（只在内存）
  const qishuiSessions = new Map() // 汽水 token -> createdAt（passport cookie 由 provider 按内存持有）
  let state = null

  async function loadState() {
    if (state) return state
    const saved = await storage.readJson(stateFile(), null)
    state = { v: 1 }
    for (const key of Object.keys(PROVIDERS)) state[key] = normalizeState(saved && saved[key])
    return state
  }

  function persistState() {
    // 同路径串行与失败隔离在 storage.writeJson 内部（withLock）
    return storage.writeJson(stateFile(), state)
      .catch((err) => warn(`dsh-music: 写 liked-sync.json 失败: ${err.message}`))
  }

  /** 换账号 / 断开时清掉该平台的增量状态，避免把“另一个账号的移除”误报出来；不动 ♥ 标记。 */
  function resetProviderState(provider) {
    if (state && state[provider]) state[provider] = { ids: [], known: {}, lastSyncAt: null, lastResult: null }
  }

  function assertProvider(provider) {
    if (!provider || !PROVIDERS[provider]) fail('未知平台', 404)
  }

  async function status() {
    const [summary, st] = await Promise.all([accounts.summary(), loadState()])
    const providers = {}
    for (const key of Object.keys(PROVIDERS)) {
      const account = summary[key]
      const s = st[key]
      providers[key] = {
        label: PROVIDERS[key].label,
        connected: Boolean(account),
        account: account ? { uid: account.uid, nickname: account.nickname, loginAt: account.loginAt } : null,
        busy: busy[key],
        lastSyncAt: s.lastSyncAt,
        lastResult: s.lastResult,
        knownCount: Object.keys(s.known).length,
        /* 清单 §3.17：这家能不能看「我的歌单」、有哪几组（own 我建的 / collect 收藏的）；没有这个能力是 false */
        playlists: PLAYLISTS[key],
      }
    }
    return { enabled: true, providers }
  }

  // ---------- 网易云扫码 ----------
  async function neteaseQrCreate() {
    const created = await providers.netease.qrKey()
    const now = Date.now()
    for (const [k, at] of qrSessions) if (now - at > QR_SESSION_TTL_MS) qrSessions.delete(k)
    while (qrSessions.size >= QR_SESSION_MAX) qrSessions.delete(qrSessions.keys().next().value)
    qrSessions.set(created.key, now)
    return { key: created.key, url: created.url }
  }

  async function neteaseQrPoll(key) {
    const k = typeof key === 'string' ? key.trim() : ''
    const createdAt = qrSessions.get(k)
    if (!k || k.length > 64 || createdAt === undefined) fail('二维码会话已过期，请重新生成', 404)
    if (Date.now() - createdAt > QR_SESSION_TTL_MS) {
      qrSessions.delete(k)
      fail('二维码会话已过期，请重新生成', 404)
    }
    const polled = await providers.netease.qrPoll(k)
    if (polled.code !== 803) return { code: polled.code, message: polled.message }
    const account = await providers.netease.account(polled.cookie)
    const previous = await accounts.get('netease')
    await accounts.set('netease', { uid: account.uid, nickname: account.nickname, cookie: polled.cookie })
    await loadState()
    if (!previous || previous.uid !== account.uid) resetProviderState('netease')
    qrSessions.delete(k)
    return { code: 803, message: polled.message, account: { uid: account.uid, nickname: account.nickname } }
  }

  // ---------- QQ 音乐扫码（手机 QQ 扫；微信登录的账号仍走 Cookie） ----------
  async function qqQrCreate() {
    if (!qqlogin) fail('QQ 扫码登录未启用', 503)
    const created = await qqlogin.qrCreate()
    const key = randomUUID()
    const now = Date.now()
    for (const [k, sess] of qqSessions) if (now - sess.createdAt > QR_SESSION_TTL_MS) qqSessions.delete(k)
    while (qqSessions.size >= QR_SESSION_MAX) qqSessions.delete(qqSessions.keys().next().value)
    qqSessions.set(key, { createdAt: now, qrsig: created.qrsig, loginSig: created.loginSig || '', cookies: created.cookies, jar: created.jar || null })
    // 二维码内容（模块矩阵 / PNG data URL）随 key 一起下发；qrsig 等不出内存
    return { key, matrix: created.matrix, png: created.png }
  }

  async function qqQrPoll(key) {
    if (!qqlogin) fail('QQ 扫码登录未启用', 503)
    const k = typeof key === 'string' ? key.trim() : ''
    const session = qqSessions.get(k)
    if (!k || k.length > 64 || !session) fail('二维码会话已过期，请重新生成', 404)
    if (Date.now() - session.createdAt > QR_SESSION_TTL_MS) {
      qqSessions.delete(k)
      fail('二维码会话已过期，请重新生成', 404)
    }
    const polled = await qqlogin.qrPoll(session)
    if (polled.code === 800 || polled.code === 804) qqSessions.delete(k)
    if (polled.code !== 803) return { code: polled.code, message: polled.message }
    const probed = await providers.qq.probe(polled.cookie) // 401：换到的登录态读不到账号 → 让用户重扫
    const previous = await accounts.get('qq')
    await accounts.set('qq', { uid: probed.uin, nickname: probed.nickname, cookie: probed.cookie })
    await loadState()
    if (!previous || previous.uid !== probed.uin) resetProviderState('qq')
    qqSessions.delete(k)
    return { code: 803, message: polled.message, account: { uid: probed.uin, nickname: probed.nickname } }
  }

  // ---------- QQ 音乐 Cookie ----------
  async function qqConnect(body = {}) {
    const cookie = typeof body.cookie === 'string' ? body.cookie : ''
    if (!cookie.trim()) fail('请粘贴 y.qq.com 的 Cookie', 400)
    const probed = await providers.qq.probe(cookie) // 400 解析失败 / 401 登录态失效；likedDir 是 QQ 特有的返回，留给面板
    const previous = await accounts.get('qq')
    await accounts.set('qq', { uid: probed.uin, nickname: probed.nickname, cookie: probed.cookie })
    await loadState()
    if (!previous || previous.uid !== probed.uin) resetProviderState('qq')
    return { account: { uid: probed.uin, nickname: probed.nickname }, likedDir: probed.likedDir }
  }

  // ---------- 汽水音乐扫码（抖音 passport：二维码内容 = 官方 PC 扫码路由 /light/invoke/scan_login，由客户端本地画；服务端 PNG 里的 sdk-next 页面已 404） ----------
  // 有签名器时出码 / 轮询经本机 Chrome + 官方 bdms.js 签名（passport 对不签名的轮询在扫码后一律 error_code 7）；signed=false 表示走了未签名兜底
  async function qishuiQrCreate() {
    if (!providers.qishui) fail('汽水音乐扫码登录未启用', 503)
    const created = await providers.qishui.qrCreate()
    const now = Date.now()
    for (const [k, at] of qishuiSessions) if (now - at > QR_SESSION_TTL_MS) qishuiSessions.delete(k)
    while (qishuiSessions.size >= QR_SESSION_MAX) qishuiSessions.delete(qishuiSessions.keys().next().value)
    qishuiSessions.set(created.key, now)
    // 二维码内容（官方 PC 扫码路由 url，客户端本地画）、服务端 PNG（兜底）、有效秒数和服务端指引随 key 一起下发；passport cookie 留在 provider 内存
    return { key: created.key, url: created.url || '', png: created.png || '', expiresIn: created.expiresIn, hint: created.hint || '', signed: created.signed !== false }
  }

  /** 汽水音乐登录态直连导入（给已拿到 sessionid 的场景：签名流程在插件外完成 / 恢复备份）：校验能读到账号才保存 */
  async function qishuiConnect(body = {}) {
    if (!providers.qishui) fail('汽水音乐登录未启用', 503)
    const cookie = typeof body.cookie === 'string' ? body.cookie.trim() : ''
    if (!cookie) fail('请粘贴汽水音乐的 Cookie（含 sessionid）', 400)
    const account = await providers.qishui.account(cookie) // 401：登录态失效
    const previous = await accounts.get('qishui')
    await accounts.set('qishui', { uid: account.uid, nickname: account.nickname, cookie })
    await loadState()
    if (!previous || previous.uid !== account.uid) resetProviderState('qishui')
    return { ok: true, provider: 'qishui', account: { uid: account.uid, nickname: account.nickname } }
  }

  async function qishuiQrPoll(key) {
    if (!providers.qishui) fail('汽水音乐扫码登录未启用', 503)
    const k = typeof key === 'string' ? key.trim() : ''
    const createdAt = qishuiSessions.get(k)
    if (!k || k.length > 64 || createdAt === undefined) fail('二维码会话已过期，请重新生成', 404)
    if (Date.now() - createdAt > QR_SESSION_TTL_MS) {
      qishuiSessions.delete(k)
      fail('二维码会话已过期，请重新生成', 404)
    }
    const polled = await providers.qishui.qrPoll(k)
    if (polled.code !== 803) return { code: polled.code, message: polled.message }
    const account = await providers.qishui.account(polled.cookie) // 401：换到的登录态读不到账号 → 让用户重扫
    const previous = await accounts.get('qishui')
    await accounts.set('qishui', { uid: account.uid, nickname: account.nickname, cookie: polled.cookie })
    await loadState()
    if (!previous || previous.uid !== account.uid) resetProviderState('qishui')
    qishuiSessions.delete(k)
    return { code: 803, message: polled.message, account: { uid: account.uid, nickname: account.nickname } }
  }

  async function refresh(provider) {
    assertProvider(provider)
    const account = await accounts.get(provider)
    if (!account) fail(`请先登录${PROVIDERS[provider].label}`, 401)
    if (!providers[provider]) fail(`${PROVIDERS[provider].label}登录未启用`, 503) // 账号已落盘但平台实例不在（如汽水未接签名器）
    const info = await PROVIDER_SPECS[provider].account(providers[provider], account.cookie, account) // QQ 的 probe 映射在注册表里（fake 平台自带 account 方法，走它）
    await accounts.set(provider, { uid: info.uid, nickname: info.nickname, cookie: account.cookie, loginAt: account.loginAt })
    return { account: { uid: info.uid, nickname: info.nickname } }
  }

  async function disconnect(provider) {
    assertProvider(provider)
    await accounts.clear(provider)
    await loadState()
    resetProviderState(provider)
    await persistState()
    return { ok: true, provider }
  }

  // ---------- 同步 ----------
  async function sync(provider) {
    assertProvider(provider)
    // busy 标记必须在任何 await 之前置位：两次并发调用会在第一个 await 处交错，否则都能通过检查
    if (busy[provider]) fail('该平台的同步已在进行中，请稍候', 409)
    busy[provider] = true
    const startedAt = Date.now()
    try {
      const account = await accounts.get(provider)
      if (!account) fail(`请先登录${PROVIDERS[provider].label}`, 401)
      const spec = PROVIDER_SPECS[provider]
      if (!providers[provider]) fail(`${PROVIDERS[provider].label}登录未启用`, 503)
      const pulled = await spec.likedTracks(providers[provider], account)
      const tracks = Array.isArray(pulled.tracks) ? pulled.tracks : []
      const st = await loadState()
      const prev = st[provider]
      const known = {}
      const ids = []
      for (const tr of tracks) {
        const id = String(tr.platformId)
        known[id] = { key: likeKey(tr.artist, tr.title), title: cleanText(tr.title, 200), artist: cleanText(tr.artist, 200) }
        ids.push(id)
      }
      const removedItems = prev.ids
        .filter((id) => !(id in known))
        .map((id) => prev.known[id])
        .filter(Boolean)
      const merged = await likes.importItems(provider, tracks)
      if (merged.added > 0 && typeof onImported === 'function') {
        try { onImported({ provider, added: merged.added }) } catch (err) { warn(`dsh-music: 导入后扫描触发失败: ${err.message}`) }
      }
      const result = {
        provider,
        at: startedAt,
        durationMs: Date.now() - startedAt,
        total: tracks.length,
        unavailable: Number.isFinite(pulled.unavailable) ? pulled.unavailable : 0,
        playlistName: cleanText((pulled.playlist && pulled.playlist.name) || (pulled.dir && pulled.dir.name), 100) || null,
        added: merged.added,
        existed: merged.existed,
        skippedDisliked: merged.skippedDisliked,
        /* 九期：本地取消过、云端仍喜欢 → 按「取消喜欢名单」跳过的首数（前端给出提示与名单入口） */
        skippedRemoved: Number.isFinite(merged.skippedRemoved) ? merged.skippedRemoved : 0,
        removed: removedItems.length,
        removedItems: removedItems.slice(0, REMOVED_PREVIEW).map((r) => ({ title: r.title, artist: r.artist })),
      }
      st[provider] = { ids, known, lastSyncAt: Date.now(), lastResult: result }
      await persistState()
      return result
    } finally {
      busy[provider] = false
    }
  }

  /* §4.2：清数据前问「有没有哪一家正在同步」 */
  function isBusy() {
    return Object.values(busy).some(Boolean)
  }

  /** 清「登录与账号」用：丢掉内存里的差分状态和没走完的扫码会话。调用方先确认不忙；磁盘文件由调用方删。 */
  async function forget() {
    await storage.settled?.(stateFile())
    state = null
    qrSessions.clear()
    qqSessions.clear()
    qishuiSessions.clear()
  }

  function dispose() {
    qrSessions.clear()
    qqSessions.clear()
    qishuiSessions.clear()
    providers.qishui?.dispose?.()
  }

  return { status, neteaseQrCreate, neteaseQrPoll, qqQrCreate, qqQrPoll, qqConnect, qishuiQrCreate, qishuiQrPoll, qishuiConnect, refresh, disconnect, sync, dispose, stateFile, isBusy, forget }
}

export function registerLikedSyncRoutes(webServer, { likedSync, logger }) {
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
  const readBody = (req, limit = 64 * 1024) => new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size > limit) { reject(new Error('请求体过大')); req.destroy() } else chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
  const readJsonBody = async (req, res) => {
    let body
    try {
      body = JSON.parse((await readBody(req)) || '{}')
    } catch {
      sendJson(res, 400, { error: '请求体不是合法 JSON' })
      return null
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      sendJson(res, 400, { error: '请求体必须是 JSON 对象' })
      return null
    }
    return body
  }
  const handle = async (res, fn, label) => {
    try {
      return sendJson(res, 200, await fn())
    } catch (err) {
      if (err.status) return sendJson(res, err.status, { error: err.message })
      warn(`dsh-music: ${label}错误: ${err.message}`)
      return sendJson(res, 500, { error: `${label}内部错误` })
    }
  }
  const query = (req) => new URL(req.url ?? '/', 'http://dsh-music.local').searchParams

  const disposers = []
  const route = (method, path, fn, label) => disposers.push(webServer.register({
    kind: 'exact',
    path,
    handler: async (req, res) => {
      if (req.method !== method) return sendJson(res, 405, { error: '方法不允许' })
      return handle(res, () => fn(req, res), label)
    },
  }))

  route('GET', '/dsh-music/api/liked-sync/status', () => (likedSync ? likedSync.status() : { enabled: false, providers: {} }), '喜欢列表导入状态')
  if (!likedSync) return disposers

  route('POST', '/dsh-music/api/liked-sync/netease/qr', () => likedSync.neteaseQrCreate(), '网易云二维码')
  route('GET', '/dsh-music/api/liked-sync/netease/qr/poll', (req) => likedSync.neteaseQrPoll(query(req).get('key')), '网易云扫码状态')
  route('POST', '/dsh-music/api/liked-sync/qq/qr', () => likedSync.qqQrCreate(), 'QQ 扫码二维码')
  route('GET', '/dsh-music/api/liked-sync/qq/qr/poll', (req) => likedSync.qqQrPoll(query(req).get('key')), 'QQ 扫码状态')
  route('POST', '/dsh-music/api/liked-sync/qishui/qr', () => likedSync.qishuiQrCreate(), '汽水音乐扫码二维码')
  route('GET', '/dsh-music/api/liked-sync/qishui/qr/poll', (req) => likedSync.qishuiQrPoll(query(req).get('key')), '汽水音乐扫码状态')
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/liked-sync/qq/connect',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '方法不允许' })
      const body = await readJsonBody(req, res)
      if (!body) return
      return handle(res, () => likedSync.qqConnect(body), 'QQ 音乐登录')
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/liked-sync/qishui/connect',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '方法不允许' })
      const body = await readJsonBody(req, res)
      if (!body) return
      return handle(res, () => likedSync.qishuiConnect(body), '汽水音乐登录')
    },
  }))
  for (const provider of Object.keys(PROVIDERS)) {
    route('POST', `/dsh-music/api/liked-sync/${provider}/sync`, () => likedSync.sync(provider), '喜欢列表同步')
    route('POST', `/dsh-music/api/liked-sync/${provider}/refresh`, () => likedSync.refresh(provider), '登录态刷新')
    route('POST', `/dsh-music/api/liked-sync/${provider}/disconnect`, () => likedSync.disconnect(provider), '断开平台')
  }
  return disposers
}
