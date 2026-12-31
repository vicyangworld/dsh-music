/** dsh-music Host 组装：存储 + 曲库 + 播放状态 + 路由。
 * 导出形式：apply(ctx, config) + inject（host-plugin.md 单一形式，不混用）。
 * 零外部依赖：仅 node: 内置模块；config 字段防御式读取，缺省即用。 */
import { join } from 'node:path'
import { createStorage } from './storage.js'
import { createLibrary } from './library.js'
import { createPlayback } from './playback.js'
import { registerRoutes } from './routes.js'
import { createMetadataServices, registerMetadataRoutes } from './metadata/index.js'
import { createHistory, registerHistoryRoutes } from './history.js'
import { createAmber, registerAmberRoutes } from './amber.js'
import { createDownload, readResumeKeys, clearResume, registerDownloadRoutes } from './download.js'
import { createSync, registerSyncRoutes } from './sync.js'
import { createManage, registerManageRoutes } from './manage.js'
import { createTrash } from './trash.js'
import { createSearch, registerSearchRoutes } from './search.js'
import { createLikes, registerLikesRoutes } from './likes.js'
import { createSourceScan } from './source-scan.js'
import { createIngest, registerIngestRoutes } from './ingest.js'
import { createMatch, registerMatchRoutes } from './match.js'
import { createPlatformVerifier } from './platform-verify.js'
import { createPreview, registerPreviewRoutes } from './preview.js'
import { createReco, registerRecoRoutes } from './reco/index.js'
import { createDiscover } from './reco/discover.js'
import { createPlaylists, registerPlaylistRoutes } from './playlists.js'
import { createStarter } from './starter.js'
import { createOnboarding, registerOnboardingRoutes } from './onboarding.js'
import { createAccounts } from './accounts.js'
import { createLikedSync, registerLikedSyncRoutes } from './liked-sync.js'
import { createOnlinePlaylists, registerOnlinePlaylistRoutes } from './online-playlists.js'
import { createPlatformReco, registerPlatformRecoRoutes } from './platform-reco.js'
import { createControlQueue, createControlTool, registerControlRoutes } from './control.js'
import { createAudioFocus, registerAudioFocusRoutes } from './audio-focus.js'
import { createAppleSync, registerAppleSyncRoutes } from './apple-sync.js'
import { createAppleImportWatcher } from './providers/apple-import-watcher.js'
import { createAppleBridge } from './providers/apple-bridge.js'
import { createProviders } from './providers/index.js'
import { createQishuiSigner, DEVICE_FILE as QISHUI_DEVICE_FILE } from './providers/qishui-signer.js'
import { createStreamService, registerStreamRoutes } from './stream.js'
import { createStreamFinder } from './stream-find.js'
import { createMediaCore } from './media-core.js'
import { createDiagnostics, createDiagnosticsTool, playbackChange } from './diagnostics.js'
import { attachWorkflowPulse, createAgentTools, registerAgentRoutes, registerMusicCommands } from './agent-tools.js'
import { createEvents, registerEventRoutes } from './events.js'
import { createSettings, registerSettingsRoutes } from './settings.js'
import { createUpdateCheck, registerUpdateCheckRoutes } from './update-check.js'
import { createLibraryWatcher } from './library-watch.js'
import { createEnvProbe, recordProbe } from './env-probe.js'
import { createDataMap, registerDataMapRoutes } from './data-map.js'
import { authorizeMediaRequest } from './media-cors.js'

export const inject = ['webServer']

/** 宿主的回环源（http://127.0.0.1:<端口>）；还没监听 / 拿不到就是 undefined。 */
function hostOrigin(ctx) {
  try {
    const origin = ctx.webServer?.getOrigin?.()
    return typeof origin === 'string' && origin ? origin : undefined
  } catch {
    return undefined
  }
}

export function apply(ctx, config = {}) {
  const storage = createStorage(config)
  /* 诊断日志：Host 各模块的 warn、面板上报的 error、播放状态变化都落到 <dataDir>/logs/（JSONL，保留 7 天，凭据打码），
   * 模型经 music_diagnostics 工具读；DSH 控制台照旧收到一份。 */
  const diagnostics = createDiagnostics({ dir: join(storage.dataDir, 'logs') })
  const logger = {
    warn: (msg) => { diagnostics.warn(String(msg)); ctx.logger?.warn?.(new Error(msg)) },
    error: (msg, data) => { diagnostics.error(String(msg), data); ctx.logger?.error?.(new Error(msg)) },
  }
  /* §3.11 自动重扫：主机 → 面板的事件流（SSE，GET /dsh-music/api/events）。每次扫完推一条「曲库变了」，
   * 并把文件夹监听对齐到最新的曲库根（首扫之前 roots() 是空的，所以监听是在首扫之后才真正盯上）。 */
  const events = createEvents({ logger })
  let libraryWatcher = null
  const library = createLibrary({
    storage, config, logger,
    onScanned: (snap) => {
      events.push('library', { scannedAt: snap.scannedAt, count: snap.tracks.length })
      libraryWatcher?.sync().catch((err) => logger.warn(`dsh-music: 曲库文件夹监听对齐失败: ${err?.message ?? err}`))
    },
  })
  // 主机侧设置（「曲库文件夹有变化时自动重扫」「自动检查新版本」，都默认开；插件配置里写成的布尔 = 写死）存 <dataDir>/settings.json。
  // 等磁盘上的值读回来再决定开不开监听：免得用户明明关了，启动那一瞬还是先盯上。
  const settings = createSettings({ storage, config, logger })
  libraryWatcher = createLibraryWatcher({ library, logger, enabled: false })
  ctx.effect(() => settings.onChange((s) => {
    libraryWatcher.setEnabled(s.autoRescan)
    return libraryWatcher.sync()
  }))
  settings.get()
    .then((s) => { libraryWatcher.setEnabled(s.autoRescan); return libraryWatcher.sync() })
    .catch((err) => logger.warn(`dsh-music: 读设置失败，自动重扫暂时不盯文件夹: ${err?.message ?? err}`))
  /* §3.14 有新版本了：主机隔 24 小时查一次 npm 上本包的最新版本，结果存 <dataDir>/update-check.json；
   * 设置里关掉（updateCheck: false）= 一个请求都不发。 */
  const updateCheck = createUpdateCheck({ storage, config, logger, diagnostics, settings })
  // 等设置读回来再起步：用户明明关了，启动那一瞬也不能先排上检查
  settings.get()
    .catch(() => {})
    .then(() => updateCheck.start())
    .catch((err) => logger.warn(`dsh-music: 查新版本的服务没起来: ${err?.message ?? err}`))
  // S1-003：trackId/queue 存在性校验；首扫未完成时暂放行（历史落盘仍严格校验）。
  const playbackFile = join(storage.dataDir, 'playback.json')
  const playback = createPlayback({
    validateTrack: (id) => library.snapshot().scannedAt === 0 || library.getRecord(id) !== undefined,
    /* §3.2 重启续播：播放状态落 <dataDir>/playback.json（原子写 + .bak），上报后防抖 1.5 秒写一次；停用时把欠着的那次冲掉 */
    persist: {
      load: () => storage.readJson(playbackFile, null),
      save: (state) => storage.writeJson(playbackFile, state, { pretty: true }),
    },
  })
  ctx.effect(() => () => { playback.flush() })
  // 播放时间线：开始 / 暂停 / 停止 / 切歌各记一行 info（带音量）——「放歌没反应」时能看出面板到底有没有播起来
  let lastPlayback = playback.get()
  ctx.effect(() => playback.onChange((state) => {
    const change = playbackChange(lastPlayback, state)
    lastPlayback = state
    if (change) diagnostics.info('播放状态', change)
  }))
  // 歌手发现（MusicBrainz 标签 / 发行）：历史（耳朵年鉴「广」相只读它的缓存）与下面的智能歌单共用同一个实例
  const discover = createDiscover({ storage, logger })
  const history = createHistory({ storage, library, logger, discover })
  const amber = createAmber({ storage, logger })
  const metaServices = createMetadataServices({ library, storage, logger, config })
  const download = createDownload({ storage, library, config, logger })
  const sync = createSync({ library, config, logger })
  /* 回收站：「删除本地文件」先进 ~/.dsh/dsh-music/trash/，设置页可还原 / 彻底删除；不自动清理 */
  const trash = createTrash({ dir: join(storage.dataDir, 'trash'), roots: () => library.roots() })
  const manage = createManage({ library, logger, trash })
  const search = createSearch({ library, storage, logger })
  // 汽水 passport 签名器：本机 Chrome + 官方 bdms.js；设备身份落盘到 ~/.dsh/dsh-music/qishui-device.json（不是账号凭据）
  const qishuiSigner = createQishuiSigner({ logger, stateFile: join(storage.dataDir, QISHUI_DEVICE_FILE) })
  // 平台实例只在这里建一次（注册表 providers/index.js）：平台核实 / 喜欢导入 / 新歌榜共用
  const { instances: providerInstances, qqlogin } = createProviders({ signer: qishuiSigner, logger })
  const preview = createPreview({ storage, config, logger })
  // 十三期：导入曲目后台找音源（只搜不下载；命中写回 likes.json 的 source，前端据此换成实心入库图标）
  // §3.16 同时喂给 likes（playSource）：没有平台 id 的喜欢条目靠它到平台搜出播放 id 再直接播。
  const platformVerify = createPlatformVerifier({ providers: providerInstances, logger })
  const likes = createLikes({ storage, library, download, logger, history, platform: platformVerify })
  // 十七期：导入曲目的「正宗音源」匹配器（结构化 MB 查询链 + 偏好原版评分 + 核实留档）；后台扫描与「入库 / 下载」按钮/候选弹窗共用
  const matcher = createMatch({ storage, likes, platform: platformVerify, logger })
  const sourceScan = createSourceScan({ likes, matcher, logger, storage, platform: platformVerify })
  // 十八期：喜欢列表「一键入库」任务（逐首核实音源 → 成批交给下载管线；一键入库 N 首 / 空态主按钮 / 点歌置顶共用）
  // 0.8.12 平台核实层：MB 没收录、但来自网易云 / QQ 导入的喜欢曲目，到自己平台的歌曲页核实（公开接口，不用登录态）；后台扫描与一键入库共用
  const ingest = createIngest({ likes, matcher, download, logger, platform: platformVerify })
  // 0.8.12：上次插件重载 / 停用时被打断的入库队列 → 启动后自动续跑（key 由 download 在 dispose 时落盘；过期或为空就不动）
  readResumeKeys(storage)
    .then((keys) => (keys.length ? ingest.accept({ keys }).then((n) => { if (n) logger.warn(`dsh-music: 续跑上次未完成的入库 ${n} 首`); return clearResume(storage) }) : null))
    .catch((err) => logger.warn(`dsh-music: 续跑入库队列失败: ${err?.message ?? err}`))
  // 十三期：推荐新歌栏的华语来源 = 网易云公开「新歌榜」（无需登录；config.recoCharts=false 可关）
  const reco = createReco({ history, library, storage, config, logger, platforms: config.recoCharts === false ? {} : { netease: providerInstances.netease } })
  // 二十七期：曲库内智能歌单（方案 A）。候选 100% 来自本地曲库（零幻觉、立即可播），排序走 reco/sequence.js；
  // discover 只用来取歌手 MB 标签做流派匹配（与推荐共用 ~/.dsh/dsh-music/cache 缓存；整体限时，失败退回字串匹配）。
  const playlists = createPlaylists({ storage, library, history, logger, discover })
  const starter = createStarter({ storage, library, config, logger })
  const onboarding = createOnboarding({ storage, library, starter, config, logger })
  // QQ 音乐 / 网易云 / 汽水音乐喜欢列表只读导入：默认开启但完全被动（不登录、不同步就不发任何请求）；config.likedSync=false 关闭。
  const accounts = createAccounts({ storage, logger })
  /* 三十五期：YouTube 整首兜底——平台只给 30 秒试听 / 都要会员时，到 YouTube 搜同一个录音要音频直链
   * （media-core 的 ytsearch 打分择优 + resolveAudioUrl；不下载、不绕限制，浏览器直接拉流）。
   * 注册成 stream-find 的 finder：平台循环搜不到同名录音、或都只给试听时才会问到它。 */
  const ytCore = createMediaCore({ storage, config, logger })
  /** 在线直链兜底的最低匹配分（挡掉全为翻唱 / 歌词 / 现场退回 -50 分的误播）与交互式超时上限 */
  const YT_STREAM_MIN_SCORE = 6
  const YT_STREAM_TIMEOUT_MS = 20000
  const ytFinder = async ({ title, artist, durationMs, skip = [] }) => {
    const targetS = Number(durationMs) > 0 ? Number(durationMs) / 1000 : null
    const skipSet = new Set(Array.isArray(skip) ? skip : [])
    const { ranked } = await ytCore.searchCandidates({ artist, title, targetS, timeoutMs: YT_STREAM_TIMEOUT_MS, maxQueries: 2 })
    const topScore = ranked[0] ? ranked[0].score : -Infinity
    if (topScore < YT_STREAM_MIN_SCORE) return null
    const picks = ranked
      .filter((r) => r && r.entry && r.entry.id && !skipSet.has(`youtube:${r.entry.id}`) && r.score >= YT_STREAM_MIN_SCORE && r.score >= topScore - 6)
      .slice(0, 2)
    for (const pick of picks) {
      const url = await ytCore.resolveAudioUrl(pick.entry.id, { timeoutMs: YT_STREAM_TIMEOUT_MS })
      if (!url) continue
      /* url 一起带回去：stream-find 把它交给取流服务记下，客户端紧接着播 /dsh-music/stream 时不必再解一次 */
      return { provider: 'youtube', id: pick.entry.id, url, title: title || '', artist: artist || '', durationMs: Math.round((Number(pick.entry.duration) || 0) * 1000), quality: 'high' }
    }
    return null
  }
  /* YouTube 直链平台：注册进 stream-find 的平台表（跨平台找整首时问它），同时进 stream 的 extraProviders——
   * 客户端换成 provider=youtube 的地址后，/dsh-music/stream 也认（三十五期 bugfix：stream-find 找到了、
   * stream 路由却回「未启用取流」）。search 留空：finder 已经用 media-core 搜过了，这里不再重复搜索。 */
  const youtubeStream = {
    stream: async (cookie, id) => {
      const url = await ytCore.resolveAudioUrl(id, { timeoutMs: YT_STREAM_TIMEOUT_MS })
      return url ? { url, quality: 'high' } : { url: '', case: 'no-audio' }
    },
    search: async () => [],
  }
  // 0.8.29 取流：客户端向平台要临时播放地址（面板同款；4 分钟地址缓存），拿不到回退本地音频
  const stream = createStreamService({ providers: providerInstances, extraProviders: { youtube: youtubeStream }, accounts, logger })
  // 跨平台找整首：原平台只给 30 秒试听 / 放不了时，到别的平台搜同一个录音再问它要整首（不绕过限制）
  const streamFind = createStreamFinder({ stream, providers: { ...providerInstances, youtube: youtubeStream }, accounts, logger, finder: ytFinder })
  const likedSync = config.likedSync === false ? null : createLikedSync({
    likes, accounts, storage, logger,
    providers: providerInstances,
    qqlogin,
    // 导入完成后立刻把新 ♥ 排进后台扫描（found 的会跳过，只扫还没结果的）
    onImported: () => { sourceScan.scheduleMissing().catch((err) => logger.warn?.(`dsh-music: 音源扫描排队失败: ${err.message}`)) },
  })
  // 清单 §3.17：各平台「我的歌单」只读列表（和喜欢导入同一套登录态；不登录就只是 401，不发任何请求）
  const onlinePlaylists = createOnlinePlaylists({ accounts, providers: providerInstances, logger })
  // 平台推荐聚合：网易云 / QQ / 汽水每日推荐歌曲与推荐歌单（按 provider + uid 落盘 cache/reco/platforms.json）
  const platformReco = createPlatformReco({ accounts, providers: providerInstances, storage, logger })
  // 清单 §3.5 模型点歌：主机只排队、等回执；出声在浏览器（客户端常驻执行者长轮询取动作）
  const control = createControlQueue({ logger })
  // 清单 §3.6 说话 / 朗读时压低音量：登记簿在主机（每个理由一份、到期自动作废），压音量在客户端；状态一变就经点歌队列广播给所有窗口
  const audioFocus = createAudioFocus({ onChange: (duck) => control.submit({ action: 'duck', fanout: true, duck }) })
  // 十九期：Apple Music 收藏 / 歌单同步（macOS Music.app 原生 + 网页书签脚本 + 文件导入三条路径汇到同一快照）；
  // 同样默认开启但完全被动：不连接、不触发就不发任何请求；config.appleMusic=false 关闭，config.appleAutoSyncHours=0 关掉自动同步。
  // 自动同步（macOS）：启动后 15 s 内若从未同步 / 已到期就先同步一次，Music.app 没开则每 10 分钟补试，成功后每 N 小时一次。
  const appleSync = config.appleMusic === false ? null : createAppleSync({
    likes, storage, logger,
    autoSyncHours: config.appleAutoSyncHours,
    onImported: () => { sourceScan.scheduleMissing().catch((err) => logger.warn?.(`dsh-music: 音源扫描排队失败: ${err.message}`)) },
  })
  // 网页脚本的回传：apple 页面 CSP 拦页内 fetch，脚本改为下载带令牌的 JSON；这里监视下载目录自动导入。
  // config.appleWatchDownloads=false 关掉，config.appleDownloadsDir 指定目录（默认自己找系统的「下载」文件夹：
  // Windows 注册表已知文件夹 / Linux xdg / macOS ~/Downloads，见 apple-import-watcher.js 的 resolveDownloadsDir）。
  const appleWatcher = appleSync ? createAppleImportWatcher({ appleSync, storage, logger, dir: config.appleDownloadsDir, enabled: config.appleWatchDownloads !== false }) : null
  // 桥接窗口（原型）：书签先 window.open 本机桥页、postMessage 回传，不再依赖下载目录；弹窗被拦 / 桥没响应时书签自己回退下载模式。
  // 必须自己监听一个固定回环端口——DSH 的 webServer 对跨站请求一律 403。config.appleBridge=false 关掉，
  // config.appleBridgePort 改端口（默认 43178；端口被占 → 面板显示、书签走下载）。见 providers/apple-bridge.js。
  const appleBridge = appleSync && config.appleBridge !== false ? createAppleBridge({ appleSync, port: config.appleBridgePort, logger }) : null
  if (appleSync) appleSync.setBridge(appleBridge)
  if (appleBridge) appleBridge.start()

  /* 清单 §4.4 环境自检：数据目录 / 剩余空间 / 曲库根 / 上次扫描 / 三个二进制 / 平台登录态 / 媒体路由 / 跨源规则，一项一行。
   * 启动后首扫完记一次；模型经 music_diagnostics 的 probe 动作随时现查（现查才数磁盘上的文件）。 */
  const envProbe = createEnvProbe({ storage, config, library, accounts, webServer: ctx.webServer })

  /* 清单 §4.2 清空插件数据一张地图：数据目录里每样东西 + 浏览器里每个存储键都归一类；清哪一类就把「磁盘上的文件」
   * 和「各模块内存里的副本」一起清。在用的不动：下载 / 试听 / 首启曲 / 同步在跑 → 409，说明谁在忙。
   * 表本身在 data-map.js（HOST_PATHS / CLIENT_STORAGE），tests/data-map.test.mjs 盯着主机和客户端源码——新增落盘点没登记就红。 */
  const dataMap = createDataMap({
    storage, library, likes, playlists, history, amber, settings, accounts, playback, diagnostics, starter, download, preview,
    onboarding, trash, updateCheck, likedSync, platformReco, appleSync, appleWatcher, logger,
  })

  const agentDeps = {
    storage, playback, library, lyrics: metaServices.lyrics, history, likes, playlists, control, amber, diagnostics,
  }
  const agentTools = createAgentTools(agentDeps)

  ctx.effect(() => {
    /* 媒体路由的栅栏放行（media-cors.js authorizeMediaRequest）：排在宿主自带的 webserver/authorize 之前（prepend），
     * 只接三条匿名媒体路由、只放自己人，其余交回宿主裁决。
     * DSH 0.4 的 Cordis 不再认第三个参数传布尔值（true）当 prepend，必须传 { prepend: true }；
     * 否则听者被排到 client-connection 的栅栏之后，dsh-app://app 来的 <audio> 直接 403 → 播放报网络错误。 */
    const authorize = ctx.on('webserver/authorize', (request, policy) => authorizeMediaRequest(request, policy, { origin: hostOrigin(ctx) }), { prepend: true })
    const disposers = [
      authorize,
      ...registerRoutes(ctx.webServer, { library, playback, storage, logger }),
      ...registerMetadataRoutes(ctx.webServer, { library, storage, logger, config, ...metaServices }),
      ...registerHistoryRoutes(ctx.webServer, { history, likes, logger }),
      ...registerAmberRoutes(ctx.webServer, { amber, logger }),
      ...registerAgentRoutes(ctx.webServer, { ...agentDeps, agentTools }),
      ...registerDownloadRoutes(ctx.webServer, { download, logger }),
      ...registerSyncRoutes(ctx.webServer, { sync, logger }),
      ...registerManageRoutes(ctx.webServer, { manage, logger }),
      ...registerSearchRoutes(ctx.webServer, { search, logger }),
      ...registerMatchRoutes(ctx.webServer, { match: matcher, logger }),
      ...registerLikesRoutes(ctx.webServer, { likes, logger, scan: sourceScan }),
      ...registerIngestRoutes(ctx.webServer, { ingest, logger }),
      ...registerPreviewRoutes(ctx.webServer, { preview, logger }),
      ...registerRecoRoutes(ctx.webServer, { reco, logger }),
      ...registerPlatformRecoRoutes(ctx.webServer, { platformReco, logger }),
      ...registerPlaylistRoutes(ctx.webServer, { playlists, logger }),
      ...registerOnboardingRoutes(ctx.webServer, { onboarding, logger }),
      ...registerLikedSyncRoutes(ctx.webServer, { likedSync, logger }),
      ...registerOnlinePlaylistRoutes(ctx.webServer, { onlinePlaylists, logger }),
      ...registerControlRoutes(ctx.webServer, { control, logger }),
      ...registerAudioFocusRoutes(ctx.webServer, { audioFocus, diagnostics }),
      ...registerStreamRoutes(ctx.webServer, { stream, finder: streamFind, logger }),
      ...registerEventRoutes(ctx.webServer, { events, logger }),
      ...registerSettingsRoutes(ctx.webServer, { settings, logger }),
      ...registerUpdateCheckRoutes(ctx.webServer, { updateCheck }),
      ...registerDataMapRoutes(ctx.webServer, { dataMap, logger }),
      ...registerAppleSyncRoutes(ctx.webServer, { appleSync, logger }),
    ]
    return () => {
      for (const dispose of disposers) dispose()
      if (likedSync) likedSync.dispose()
      onlinePlaylists.dispose()
      platformReco.dispose()
      audioFocus.dispose()
      control.dispose()
      qishuiSigner.dispose()
      if (appleWatcher) appleWatcher.dispose()
      if (appleBridge) appleBridge.stop().catch((err) => logger.warn?.(`dsh-music: 关闭 Apple Music 桥接失败: ${err.message}`))
      if (appleSync) appleSync.dispose()
      sourceScan.dispose()
      ingest.dispose()
      reco.dispose()
      if (libraryWatcher) libraryWatcher.dispose()
      events.dispose()
      updateCheck.dispose()
      starter.dispose()
      preview.dispose()
      ytCore.killAll()
      download.dispose()
      sync.dispose()
      library.dispose()
    }
  })

  // 模型可读的诊断口与 AI-Native 感官/策展/琥珀工具：tools 服务在才注册（输出必须声明 schema + render，缺了 tools.register 会拒绝）
  const tools = typeof ctx.get === 'function' ? ctx.get('tools') : undefined
  if (tools?.register) {
    ctx.effect(() => {
      const disposers = [
        tools.register(createDiagnosticsTool(diagnostics, { dir: diagnostics.dir, probe: envProbe }), {}),
        tools.register(createControlTool({ control, library, likes, storage, diagnostics }), {}),
        ...agentTools.map((tool) => tools.register(tool, {})),
      ]
      return () => { for (const d of disposers) if (typeof d === 'function') d() }
    })
  }
  ctx.effect(() => registerMusicCommands(ctx, { ...agentDeps, agentTools }))
  ctx.effect(() => attachWorkflowPulse(ctx, { control, diagnostics }))

  // 初次扫描异步进行，不阻塞激活；首个 library 请求会等待扫描完成。
  library.scan()
    .catch((err) => logger.warn(`dsh-music: 初次扫描失败: ${err?.message ?? err}`))
    // 启动后给还没入库的导入曲目排一次后台音源扫描（found / 近 7 天 none 的会跳过，几乎零成本）
    .then(() => sourceScan.scheduleMissing())
    .catch((err) => logger.warn(`dsh-music: 音源后台扫描排队失败: ${err?.message ?? err}`))
    // §4.4：首扫完做一次环境自检并记进诊断日志（不数磁盘上的文件——刚扫完，索引就是准的）
    .then(() => envProbe.probe({ countFiles: false }))
    .then((items) => recordProbe(diagnostics, items, { reason: 'startup' }))
    .catch((err) => logger.warn(`dsh-music: 启动环境自检没跑成: ${err?.message ?? err}`))
}