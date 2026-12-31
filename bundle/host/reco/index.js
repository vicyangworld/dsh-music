/** 推荐引擎（传统算法版，用户 2026-11-12 拍板：彻底去掉 LLM，绕开配额/内容过滤）：
 * 收听历史+曲库画像 → MusicBrainz 候选发现（browse recordings / artist-rels / tag 检索 / 代表曲目池）
 * → 70/30 配额装配（7 相近 + 3 探索，探索轴轮换 + 意外之喜位）→ 逐首联网核实 → 自动补位 → 本地留档。
 * 不依赖任何 LLM 服务（彻底无大模型逻辑）。
 * 推荐记录只存本地 ~/.dsh/dsh-music/reco-history.json；核实缓存 cache/verifications/；发现缓存 cache/reco/。
 * 导出：createReco({history, library, storage, config, logger, platforms}) + registerRecoRoutes()。
 * 磐石接线（bundle/host/main.js，属其写范围）：
 *   inject 只需 ['webServer']（不再需要 'llm'，已有也兼容）
 *   import { createReco, registerRecoRoutes } from './reco/index.js'
 *   const reco = createReco({ history, library, storage, config, logger })
 *   ctx.effect 内：...registerRecoRoutes(ctx.webServer, { reco, logger })；清理 reco.dispose()
 *   打包：package.json files 需含 host/reco 下全部 js（host 双星 glob 已覆盖）。 */
import { join } from 'node:path'
import { readJsonWithBackup, writeJsonAtomic } from '../storage.js'
import { createVerifier } from './verify.js'
import { createDiscover, normalizeTaste, orderTags, COLD_START_TAGS } from './discover.js'
import { detectLanguage } from './diversity.js'
import { topArtists, planExploreSlots, normKey, assembleBatch, exploreCandidateOk } from './quota.js'
import { interpretStyle, styleQueryPlan, fallbackPlan, FALLBACK_GENRES } from './style.js'
import { createImages } from './images.js'

const SIMILAR_SLOTS = 14
const EXPLORE_SLOTS = 6
const HISTORY_LIMIT = 500
const RECENT_RECOMMENDED_MAX = 40 // 防重复：最近 2 批（20 首/批）推荐过的歌不再进候选
const RECENT_NEW_MAX = 60 // 新歌栏防回跳：最近 3 批（20 首/批）展示过的新歌不再进候选
const NEW_COLUMN_MIN_CANDS = 12 // 新歌栏候选少于此数就逐级放宽排除（宁重不空）
const STYLE_LIMIT = 8 // 风格搜索结果上限
const BOOTSTRAP_HISTORY_EVENTS = 3 // 播放事件少于此值视为历史不足（D3 冷启动探索批次）
const CHART_TTL_MS = 6 * 3600 * 1000 // 0.8.8 华语补位：新歌榜缓存 6 小时（榜单每天更新，没必要每次刷新都拉）
const EMPTY_COLUMN_RETRY_MS = 10 * 60 * 1000 // 0.8.11 冷启动：歌手栏/新歌栏为空的日快照最多复用 10 分钟，之后允许重算（上限防抖）
const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/ // 中日韩文字（用于判断「中文歌手」）

export function createReco({ history, library, storage, config = {}, logger, verifier: verifierOverride, discover: discoverOverride, images: imagesOverride, now: nowOverride, platforms: platformsOverride } = {}) {
  const warn = (msg) => logger?.warn?.(msg)
  // 十期：可注入时钟（单测模拟跨天/当日复用）；默认真实时间
  const now = typeof nowOverride === 'function' ? nowOverride : () => Date.now()
  // verifier/discover/images 可注入（单测用假实现离线跑全流程）；生产缺省即真实模块
  const verifier = verifierOverride ?? createVerifier({ storage, logger })
  const discover = discoverOverride ?? createDiscover({ storage, logger })
  const images = imagesOverride ?? createImages({ storage, logger, config })
  // 0.8.8 华语补位：平台来源（网易云 { newReleases }）——新歌栏的华语补位；未注入或无该方法时该来源静默跳过
  const platforms = platformsOverride ?? {}
  const stateFile = join(storage.dataDir, 'reco-state.json')
  const historyFile = join(storage.dataDir, 'reco-history.json')
  let generating = false
  let sectionsBusy = false
  // 十期：三栏当日快照（只落本地 cache/，不进 history 数据）
  const dailyFile = join(storage.dataDir, 'cache', 'reco', 'sections-daily.json')

  function localDateKey(ts) {
    const d = new Date(ts)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }

  async function readDailySections() {
    const saved = await readJson(dailyFile, null)
    return saved && saved.date === localDateKey(now()) ? saved : null
  }

  async function writeDailySections(value) {
    await writeJson(dailyFile, value)
  }

  /* 落盘统一走 storage（§4.1）：原子写 + .bak；主文件半截 / 损坏时读回落 .bak。 */
  function readJson(file, fallback) {
    return readJsonWithBackup(file, fallback)
  }

  function writeJson(file, value) {
    return writeJsonAtomic(file, value)
  }

  /** 不喜欢标记（八期④）：只读 likes.json v2 的 dislikes，不进播放画像（口味事件不参与历史统计）。
   * 返回归一后的「歌手::歌名」集合。文件不存在视为零。
   * 九期：不喜欢只针对这一首歌——不再汇总歌手集合，同歌手的其他歌照常推荐（用户决定：屏蔽整位歌手太狠）。
   * artists 恒为空集，只为保持 discover.js 的参数形状。 */
  async function readDislikes() {
    const saved = await readJson(join(storage.dataDir, 'likes.json'), null)
    const dislikes = saved && typeof saved.dislikes === 'object' && saved.dislikes !== null ? saved.dislikes : {}
    const keys = new Set()
    const artists = new Set()
    for (const d of Object.values(dislikes)) {
      if (!d || typeof d !== 'object') continue
      const artist = typeof d.artist === 'string' ? d.artist : ''
      const title = typeof d.title === 'string' ? d.title : ''
      if (!artist || !title) continue
      keys.add(normKey(artist, title))
    }
    return { keys, artists }
  }

  /** 生成一批推荐（10 首 = 7 相近 + 3 探索，逐首已核实）。纯算法 + MusicBrainz，无 LLM。
   * 可选 options.taste（v7 批2：客户端首启偏好 {genres[],languages[]}）仅软偏置探索轴，不传时行为不变。 */
  async function generate(options = {}) {
    if (generating) {
      const err = new Error('推荐正在生成中，请稍候')
      err.code = 'BUSY'
      throw err
    }
    generating = true
    try {
      return await generateInner(options)
    } finally {
      generating = false
    }
  }

  /** 画像构建（generate 与 sections 共用）：历史加权歌手 + 曲库歌手分布 + 语言启发式 + MB 标签流派。 */
  async function buildProfile(events, tracks) {
    // snapshot() 为扁平格式 {id,title,artist,...}；防御式兼容内部 .meta 形状
    const flat = (r) => ({ artist: r.artist ?? r.meta?.artist, title: r.title ?? r.meta?.title })
    const histTop = topArtists(events)
    const artistWeight = new Map()
    for (const t of histTop) {
      if (t.artist === '未知歌手') continue
      artistWeight.set(t.artist, t.score)
    }
    for (const r of tracks) {
      const { artist } = flat(r)
      if (!artist || artist === '未知歌手') continue
      artistWeight.set(artist, (artistWeight.get(artist) ?? 0) + 0.15)
    }
    const seedArtists = [...artistWeight.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([artist]) => artist)
    const topArtistSet = new Set(seedArtists.slice(0, 3))

    const languages = new Set()
    for (const r of tracks) {
      const { artist, title } = flat(r)
      languages.add(detectLanguage(`${artist} ${title}`))
    }
    for (const e of events.slice(0, 100)) languages.add(detectLanguage(`${e.artist} ${e.title}`))

    // 流派画像：种子歌手的 MB 标签（discover 内有缓存）
    const genres = new Set()
    for (const name of seedArtists.slice(0, 2)) {
      const a = await discover.findArtist(name)
      for (const tag of a?.tags ?? []) genres.add(tag)
    }
    // 0.8.8 新歌栏加满：曲库里种子之外的高频歌手（第 5–12 位）的 MB 标签作新歌栏的补充流派（libraryTags），
    // 这些歌手本身作补充种子（libraryArtists）。profile.genres 语义不变（仍是种子标签），不波及今日栏打分。
    // 0.8.8 华语补位：扩到 8 位，discover 侧先筛「近一年有新发行」再取（老歌手不再占名额）。
    const ranked = [...artistWeight.entries()].sort((a, b) => b[1] - a[1]).map(([artist]) => artist)
    const libraryArtists = ranked.slice(seedArtists.length, seedArtists.length + 8)
    // 0.8.8 华语补位：种子之外的全部曲库歌手（按权重），供 computeNewColumn 做「中文优先」排序后交给 discover 逐批查新发行
    const libraryRanked = ranked.slice(seedArtists.length)
    const libraryTags = new Set()
    for (const name of libraryArtists) {
      const a = await discover.findArtist(name)
      for (const tag of a?.tags ?? []) if (!genres.has(tag)) libraryTags.add(tag)
    }
    const profileValues = new Set([...genres, ...languages].map((v) => String(v).toLowerCase()))
    const profile = { genres: [...genres], languages: [...languages], eras: [] }
    const libraryKeys = new Set(tracks.map((r) => { const { artist, title } = flat(r); return normKey(artist, title) }))
    const recentKeys = new Set(events.slice(0, 40).map((e) => normKey(e.artist, e.title)))
    return { seedArtists, topArtistSet, profileValues, profile, libraryKeys, recentKeys, libraryArtists, libraryRanked, libraryTags: [...libraryTags] }
  }

  function sameLocalDay(a, b) {
    const da = new Date(a), db = new Date(b)
    return da.getFullYear() === db.getFullYear() && da.getMonth() === db.getMonth() && da.getDate() === db.getDate()
  }

  /** 风格描述搜索推荐（批3）：中文/英文风格词 → MB 标签映射 → 检索 → 逐首核实。
   * 不引 LLM、不读用户历史（用户主动搜索）；降级链由 style.js 规划，全部查询落空则热门流派回退并明示。
   * 结果 item 结构与 sections 一致（category='style'，可直接传 POST /api/download）。 */
  async function styleSearch(q) {
    const raw = typeof q === 'string' ? q.trim().slice(0, 100) : ''
    if (!raw) {
      return { q: '', interpretedTags: [], items: [], fallback: false, message: '请输入风格描述，如：深夜爵士 / 粤语经典 / 80s rock', generatedAt: Date.now() }
    }
    const { terms, byKind } = interpretStyle(raw)
    const matched = terms.length > 0
    const plan = matched ? styleQueryPlan(byKind) : fallbackPlan()
    const interpretedTags = [...new Set(terms.flatMap((t) => t.tags))]

    const getRecord = typeof library.getRecord === 'function' ? library.getRecord : undefined
    let snap = library.snapshot()
    if (!snap?.scannedAt && typeof library.ensureScanned === 'function') await library.ensureScanned()
    snap = library.snapshot()
    const tracks = snap?.tracks ?? []
    const libraryKeys = new Set(tracks.map((r) => normKey(r.artist ?? r.meta?.artist, r.title ?? r.meta?.title)))

    const items = []
    const usedKeys = new Set()
    let lastNote = null
    let mbDegraded = false
    for (const step of plan) {
      lastNote = step.note
      let found
      try {
        found = await discover.searchRecordings(step.query, { limit: 20 })
      } catch (err) {
        warn?.(`dsh-music: 风格检索异常 ${step.query}: ${err.message}`)
        mbDegraded = true
        continue
      }
      if (found.length === 0) continue
      for (const c of found) {
        if (items.length >= STYLE_LIMIT) break
        const key = normKey(c.artist, c.title)
        if (!key || usedKeys.has(key) || libraryKeys.has(key)) continue
        usedKeys.add(key)
        const v = await verifier.verify({ artist: c.artist, title: c.title, durationMs: c.durationMs })
        if (!v) continue // MB 自有录音理论上必可核实；个别异常直接跳过
        items.push({
          artist: c.artist,
          title: c.title,
          durationMs: c.durationMs || v.matched?.durationMs || undefined,
          album: v.matched?.album || undefined,
          category: 'style',
          axis: null,
          reason: `风格搜索：${matched ? terms.map((t) => t.term).join('+') : '热门流派'} → ${step.note}`,
          genreHint: byKind.genre?.[0] || (matched ? undefined : step.note),
          verification: { source: v.verification.source, url: v.verification.url, verifiedAt: v.verification.verifiedAt },
        })
      }
      if (items.length >= STYLE_LIMIT) break
    }

    const result = {
      q: raw,
      interpretedTags: matched ? interpretedTags : [...interpretedTags, ...FALLBACK_GENRES],
      items,
      fallback: !matched,
      matchedTerms: terms.map((t) => t.term),
      generatedAt: Date.now(),
    }
    if (!matched) {
      result.message = '未能从描述中识别出风格词，已按热门流派为您推荐'
    } else if (items.length === 0) {
      result.message = mbDegraded ? 'MusicBrainz 暂时限速，结果不完整，请稍后重试' : `没有匹配「${lastNote ?? raw}」的已核实歌曲，试试更常见的风格词`
    }
    return result
  }

  /** 逐首核实候选直到 limit 首；未核实绝不输出。
   * 0.8.8 新歌栏加满：候选带 recordingMbid（MB 自家 release-group 浏览所得）且 verifier 支持 verifyRecording 时
   * 按构造落核实记录（0 次 MB 请求、不受特殊字符文本检索误判影响）；否则退回逐首文本核实。 */
  async function verifyToItems(candidates, { limit, category, usedKeys }) {
    const items = []
    const used = new Set(usedKeys ?? [])
    for (const c of candidates ?? []) {
      if (items.length >= limit) break
      const key = normKey(c.artist, c.title)
      if (!key || used.has(key)) continue
      const byMbid = Boolean(c.recordingMbid) && typeof verifier.verifyRecording === 'function'
      const v = byMbid
        ? await verifier.verifyRecording({
          artist: c.artist, title: c.title, durationMs: c.durationMs,
          mbid: c.recordingMbid, album: c.album, releaseGroupIds: c.releaseGroupIds,
        })
        : await verifier.verify({ artist: c.artist, title: c.title, durationMs: c.durationMs })
      if (!v) continue
      used.add(key)
      // 封面：本地曲用曲库封面路由；其余走图片模块（CAA/iTunes），失败 null 由前端兜底
      const coverUrl = c.coverUrl ?? await images.coverUrl({ artist: c.artist, title: c.title, releaseGroupIds: v.releaseGroupIds ?? c.releaseGroupIds })
      items.push({
        artist: c.artist,
        title: c.title,
        album: c.album || v.matched?.album || undefined,
        durationMs: c.durationMs || v.matched?.durationMs || undefined,
        category,
        axis: null,
        releaseDate: c.releaseDate || undefined,
        reason: c.reason || (category === 'artist' ? '歌手推荐：与您常听风格相近' : '新歌推荐：近期值得一听'),
        trackId: c.trackId,
        coverUrl: coverUrl || undefined,
        source: c.source || undefined, // 候选来源（新歌栏用；今日/歌手栏没有）
        verification: { source: v.verification.source, url: v.verification.url, verifiedAt: v.verification.verifiedAt },
      })
    }
    return items
  }

  /** 歌手名 slug（与 metadata CONTRACT 一致：小写、保留中日韩、其余非字母数字转-、去首尾-）。 */
  function artistSlug(name) {
    const s = String(name ?? '').toLowerCase().trim()
      .replace(/[^\p{L}\p{N}\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/gu, '-')
    return s.replace(/^-+|-+$/g, '') || 'artist'
  }

  /** 维基百科 live 兜底：action=query 取简介（REST summary 在本机网络下超时，已实测改用 action API）。
   * zh.wikipedia 对无 UA 请求回 HTML 拦截页（json() 会抛错 → 资料恒空，D4），必须带 UA；10s 超时，失败返回 null。 */
  async function liveWikiProfile(name) {
    try {
      const api = 'https://zh.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&format=json&redirects=1&titles='
      const resp = await fetch(api + encodeURIComponent(name), {
        headers: { 'User-Agent': 'dsh-music-plugin/0.1.0 ( local music plugin )', Accept: 'application/json' },
        signal: AbortSignal.timeout(10000),
      })
      if (!resp.ok) return null
      const j = await resp.json()
      const pages = j?.query?.pages ?? {}
      const page = Object.values(pages).find((p) => p?.extract)
      if (!page?.extract) return null
      return {
        intro: {
          text: page.extract,
          source: '维基百科',
          url: `https://zh.wikipedia.org/wiki/${encodeURIComponent(name)}`,
          date: new Date().toISOString().slice(0, 10),
        },
        news: [], trivia: [], similarArtists: [], similarSongs: [],
      }
    } catch {
      return null
    }
  }

  /** 轻量歌手头像（六期批2）：{imageUrl: 原图, thumbnailUrl: 缩略图}，失败两项 null。不拉简介/歌曲。 */
  async function artistAvatar(name) {
    const raw = typeof name === 'string' ? name.trim().slice(0, 100) : ''
    if (!raw) {
      const err = new Error('缺少歌手名 name')
      err.code = 'BAD_REQUEST'
      throw err
    }
    const img = await images.artistAvatar(raw)
    return {
      imageUrl: img?.original ?? img?.thumbnail ?? null,
      thumbnailUrl: img?.thumbnail ?? null,
    }
  }

  /** 歌手页（三期）：资料（拾词歌手卡片缓存优先，缺失时维基 live 兜底）+ 该歌手真实歌曲（≤20，逐首核实）。
   * songs 中曲库已有歌曲带 trackId/inLibrary（客户端可直接播）；其余带 verification（试听/喜欢用）。 */
  async function artistPage(name) {
    const raw = typeof name === 'string' ? name.trim().slice(0, 100) : ''
    if (!raw) {
      const err = new Error('缺少歌手名 name')
      err.code = 'BAD_REQUEST'
      throw err
    }
    const a = await discover.findArtist(raw)
    if (!a) {
      const err = new Error(`未找到歌手「${raw}」`)
      err.code = 'NOT_FOUND'
      throw err
    }
    const cacheFile = join(storage.dataDir, 'cache', 'artists', `${artistSlug(a.name)}.json`)
    const cached = await readJson(cacheFile, null)
    let profile = cached?.data ?? null
    let message = null
    if (!profile) {
      const live = await liveWikiProfile(a.name)
      if (live) {
        // 九期点4：live 维基兜底成功即持久化（与 metadata/artist.js 同一缓存格式/路径，两条路径共享，
        // TTL 内重开零网络拉取）；写失败只告警，不影响本次返回。
        const data = { name: a.name, ...live }
        try {
          await writeJson(cacheFile, { version: 1, data, fetchedAt: Date.now() })
        } catch (err) {
          warn?.(`dsh-music: 回写歌手缓存失败 ${a.name}: ${err.message}`)
        }
        profile = data
      } else {
        message = '暂无该歌手资料'
      }
    }
    if (typeof library.ensureScanned === 'function') await library.ensureScanned()
    const tracks = library.snapshot()?.tracks ?? []
    const libMap = new Map()
    for (const t of tracks) libMap.set(normKey(t.artist ?? t.meta?.artist, t.title ?? t.meta?.title), t)
    const img = await images.artistImage(a.name)
    const imageUrl = img?.original ?? img?.thumbnail ?? null
    const thumbnailUrl = img?.thumbnail ?? null
    // 横幅专用：1200px 派生（维基原图派生失败回落缩略图/原图；非维基源用缩略图）
    const bannerUrl = img?.banner ?? thumbnailUrl ?? imageUrl
    if (profile) profile = { ...profile, imageUrl }
    const recs = await discover.browseRecordings(a.mbid, a.name)
    const songs = []
    const seen = new Set()
    const { keys: dislikedKeys } = await readDislikes()
    // 去括号版本后缀去重（Live/Remix 版不重复占位）
    const baseKey = (artist, title) => normKey(artist, String(title).replace(/[（(].*?[)）]/g, ''))
    for (const r of recs) {
      if (songs.length >= 20) break
      const key = baseKey(r.artist, r.title)
      if (!key || seen.has(key)) continue
      if (dislikedKeys.has(normKey(r.artist, r.title))) continue
      seen.add(key)
      const v = await verifier.verify({ artist: r.artist, title: r.title, durationMs: r.durationMs })
      if (!v) continue
      const lib = libMap.get(normKey(r.artist, r.title))
      const coverUrl = lib?.coverUrl ?? await images.coverUrl({ artist: r.artist, title: r.title, releaseGroupIds: v.releaseGroupIds })
      songs.push({
        artist: r.artist,
        title: r.title,
        album: v.matched?.album || undefined,
        durationMs: r.durationMs || v.matched?.durationMs || undefined,
        inLibrary: Boolean(lib),
        trackId: lib?.id,
        coverUrl: coverUrl || undefined,
        verification: { source: v.verification.source, url: v.verification.url, verifiedAt: v.verification.verifiedAt },
      })
    }
    if (songs.length === 0) message = message ?? '该歌手暂无可核实的歌曲'
    return { name: a.name, mbid: a.mbid, profile, imageUrl, thumbnailUrl, bannerUrl, songs, generatedAt: Date.now(), message }
  }

  async function generateInner({ taste } = {}) {
    const { events } = await history.read({ limit: HISTORY_LIMIT })
    // D3 冷启动：历史不足（<3 条播放事件）时放宽为「探索批次」——只需探索轴合格候选 ≥6 即出批，
    // 相近位为 0；批次明示 bootstrap，随收听增长自动回到 14+6 常规装配。核实前置不变。
    const bootstrap = events.length < BOOTSTRAP_HISTORY_EVENTS
    let snap = library.snapshot()
    if (!snap?.scannedAt) {
      await library.scan()
      snap = library.snapshot()
    }
    const tracks = snap?.tracks ?? []
    const { seedArtists, topArtistSet, profileValues, profile, libraryKeys, recentKeys } = await buildProfile(events, tracks)
    const { keys: dislikedKeys, artists: dislikedArtists } = await readDislikes()

    // ---- 探索轴轮换（quota.js，批间轮转 + 固定意外之喜位）----
    const state = await readJson(stateFile, {})
    const plan = planExploreSlots(state)

    // ---- 候选发现（MusicBrainz，无 LLM）；近 2 批推荐过的歌不再重复推荐 ----
    const recentRecommended = new Set(Array.isArray(state.recentRecommended) ? state.recentRecommended : [])
    const similar = await discover.buildSimilarCandidates({
      seedArtists, libraryKeys, recentKeys, extraKeys: recentRecommended, cursor: Number(state.cursors?.similar) || 0,
    })
    const exploreResult = await discover.buildExploreCandidates({
      slots: plan.slots, profileValues, cursors: state.cursors ?? {}, taste,
    })
    const deduped = [
      ...similar,
      ...exploreResult.candidates.filter((c) => !recentRecommended.has(normKey(c.artist, c.title))),
    ].filter((c) => !dislikedKeys.has(normKey(c.artist, c.title)))
    // ④ 避开不喜欢：标记过的歌直接排除；只排这一首，同歌手的其他歌照常推荐（九期：不再按歌手降权）
    const candidates = deduped
    const needSimilar = bootstrap ? 0 : SIMILAR_SLOTS
    if (candidates.length < needSimilar + EXPLORE_SLOTS) {
      throw new Error(`候选发现不足（${candidates.length}/${needSimilar + EXPLORE_SLOTS}），MusicBrainz 可能限速，请稍后重试`)
    }

    // ---- 70/30 装配（曲库去重、避开高频歌手、探索轴值须与画像不同）----
    const picked = assembleBatch(candidates, {
      libraryKeys, topArtistSet, profileValues, exploreSlots: plan.slots, similarCount: needSimilar,
    })
    if (picked.length < needSimilar + EXPLORE_SLOTS) {
      throw new Error(`合格候选不足（装配 ${picked.length}/${needSimilar + EXPLORE_SLOTS}），请稍后重试生成`)
    }

    // ---- 逐首联网核实；失败用同类替补（保证输出全部核实过）----
    const finalItems = []
    const need = { similar: needSimilar, explore: EXPLORE_SLOTS }
    const got = { similar: 0, explore: 0 }
    const extraPool = candidates.filter((c) => {
      const key = normKey(c.artist, c.title)
      return key && !libraryKeys.has(key) && !picked.some((p) => normKey(p.artist, p.title) === key)
    })
    const tryFill = async (cand, category, axis) => {
      const v = await verifier.verify({ artist: cand.artist, title: cand.title, durationMs: cand.durationMs })
      if (!v) return false
      const coverUrl = cand.coverUrl ?? await images.coverUrl({ artist: cand.artist, title: cand.title, releaseGroupIds: v.releaseGroupIds })
      const placedAxis = axis ?? null
      finalItems.push({
        artist: cand.artist,
        title: cand.title,
        album: cand.album || v.matched.album || undefined,
        durationMs: cand.durationMs || v.matched.durationMs || undefined,
        category,
        axis: placedAxis,
        /* 替补可能被塞进还空着的意外之喜位：槽位已是 wildcard，理由仍写着原来的轴。
         * 按落位改写，盲盒才认得出（界面也认 axis，这里让理由和槽位不再打架）。 */
        reason: placedAxis === 'wildcard' && cand.axis !== 'wildcard'
          ? `意外之喜：${cand.artist}《${cand.title}》，风格不设限，也许正合你意`
          : (cand.reason || '根据你的收听历史挑选'),
        coverUrl: coverUrl || undefined,
        genreHint: cand.genreHint || undefined,
        languageHint: cand.languageHint || undefined,
        eraHint: cand.eraHint || undefined,
        sceneHint: cand.sceneHint || undefined,
        verification: {
          source: v.verification.source,
          url: v.verification.url,
          verifiedAt: v.verification.verifiedAt,
        },
      })
      got[category]++
      return true
    }
    for (const item of picked) {
      if (got[item.category] >= need[item.category]) continue
      await tryFill(item, item.category, item.axis)
    }
    if (got.similar < need.similar || got.explore < need.explore) {
      const filledAxes = new Set(finalItems.filter((i) => i.category === 'explore').map((i) => i.axis))
      for (const c of extraPool) {
        if (got.similar >= need.similar && got.explore >= need.explore) break
        if (c.category === 'similar' && got.similar < need.similar) await tryFill(c, 'similar', null)
        else if (c.category === 'explore' && got.explore < need.explore
          && exploreCandidateOk(c, { topArtistSet, profileValues })) {
          /* 替补优先补「尚未覆盖的轴」；两个意外之喜位同轴，第一只补上后 filledAxes 已有 wildcard，
           * 第二只空位不能因此被跳过——否则今天这批会少一只盲盒。 */
          const open = plan.slots.filter((s) => !filledAxes.has(s.axis))
          const slot = open.find((s) => s.axis === c.axis) ?? open[0]
            ?? plan.slots.find((s) => s.axis === 'wildcard')
          if (!slot) continue
          if (await tryFill(c, 'explore', slot.axis)) filledAxes.add(slot.axis)
        }
      }
    }
    if (finalItems.length < needSimilar + EXPLORE_SLOTS) {
      warn?.(`dsh-music: 核实后仅 ${finalItems.length}/${needSimilar + EXPLORE_SLOTS} 首有效`)
    }

    const batch = {
      generatedAt: now(),
      engine: 'traditional-musicbrainz',
      bootstrap,
      note: bootstrap ? '探索批次：基于公众热门流派与场景生成，收听增长后会逐步个性化' : null,
      profile,
      explorePlan: plan.slots.map((s) => ({ axis: s.axis, label: s.label })),
      stats: {
        historyEvents: events.length,
        librarySize: tracks.length,
        topArtists: seedArtists.slice(0, 3),
        similar: finalItems.filter((i) => i.category === 'similar').length,
        explore: finalItems.filter((i) => i.category === 'explore').length,
        verified: finalItems.length,
      },
      items: finalItems,
    }
    // 状态与批次记录（仅本地）
    await writeJson(stateFile, {
      nextAxis: plan.nextAxis,
      cursors: { ...(state.cursors ?? {}), ...exploreResult.cursors, similar: (Number(state.cursors?.similar) || 0) + 5 },
      recentRecommended: [
        ...(Array.isArray(state.recentRecommended) ? state.recentRecommended : []),
        ...finalItems.map((i) => normKey(i.artist, i.title)),
      ].slice(-RECENT_RECOMMENDED_MAX),
      updatedAt: now(),
    })
    const batches = await readJson(historyFile, [])
    batches.push(batch)
    await writeJson(historyFile, batches.slice(-50))
    return batch
  }

  /** 三栏目入口：today(7+3 当日批次) + artist(高频歌手扩相似) + new(新增/近期发行)。
   * 当日已有批次则复用（todayFromCache=true），否则生成新批次（推进轮换）。
   * 全部候选逐首 MB 核实；item 结构同 /api/reco，可直接传 POST /api/download。 */
  /** today 栏：同自然日且数量达标（>=14+6，冷启动探索批次>=6）复用最近批次；否则生成新批次。 */
  async function computeTodayColumn({ taste, force = false }) {
    const batches = await readJson(historyFile, [])
    const lastBatch = Array.isArray(batches) && batches.length > 0 ? batches[batches.length - 1] : null
    // D3：探索批次只有 ≥6 首，但同日内仍应复用（否则每次进推荐页都重新生成）
    const sizeOk = (lastBatch?.items ?? []).length >= SIMILAR_SLOTS + EXPLORE_SLOTS || lastBatch?.bootstrap === true
    if (!force && lastBatch && sameLocalDay(lastBatch.generatedAt, now()) && sizeOk) {
      const today = lastBatch.items ?? []
      // 旧批次（三期生成，无 coverUrl）：复用时就地回填并写回批次
      if (today.some((i) => !i.coverUrl)) {
        let changed = false
        for (const it of today) {
          if (it.coverUrl) continue
          let coverUrl = null
          if (it.trackId) {
            const rec = library.getRecord?.(it.trackId)
            if (rec?.meta?.hasCover) coverUrl = `/dsh-music/cover/${it.trackId}`
          }
          if (!coverUrl) coverUrl = await images.coverUrl({ artist: it.artist, title: it.title })
          if (coverUrl) {
            it.coverUrl = coverUrl
            changed = true
          }
        }
        if (changed) {
          lastBatch.items = today
          await writeJson(historyFile, batches)
        }
      }
      return { items: today, generatedAt: lastBatch.generatedAt, bootstrap: Boolean(lastBatch.bootstrap), note: lastBatch.note ?? null, reused: true }
    }
    const batch = await generate(taste ? { taste } : {})
    return { items: batch.items, generatedAt: batch.generatedAt, bootstrap: Boolean(batch.bootstrap), note: batch.note ?? null, reused: false }
  }

  /** artist 栏：20 位歌手对象 + 真实图；推进歌手轮换游标。
   * 0.8.11 冷启动：没有种子歌手时传 fallbackTags，discover 按热门流派标签取 MB 热门歌手（否则首装就是 0 位）。 */
  async function computeArtistColumn({ seedArtists, state, fallbackTags = [] }) {
    const artistResult = await discover.buildArtistList({
      seedArtists, exclude: new Set(seedArtists), cursor: Number(state.cursors?.artist) || 0, limit: 20,
      fallbackTags: seedArtists.length ? [] : fallbackTags,
    })
    const imgMap = await images.artistImages(artistResult.artists.map((a) => a.name))
    const items = artistResult.artists.map((a) => ({ ...a, imageUrl: imgMap.get(a.name)?.thumbnail ?? null }))
    await writeJson(stateFile, {
      ...state,
      cursors: { ...(state.cursors ?? {}), artist: artistResult.cursor },
      updatedAt: now(),
    })
    return { items, generatedAt: now() }
  }

  /** new 栏：近 180 天真新发行，逐首核实；排除防重复名单、今日栏、近期新歌批次与不喜欢。
   * 十一期①：候选发现是确定性的（MB 结果 7 天缓存），重推时若不排除当前展示的一批，
   * 返回的就是原列表（已实测 11ms 内字节级相同）。现在：
   *  - 游标 state.cursors.new 传给 discover，错开种子/关系歌手/流派专辑的取样窗口；
   *  - 排除 = 防重复名单 ∪ 今日栏 ∪ 当前展示批（currentItems）∪ 最近几批（state.recentNew）；
   *  - 候选不足 NEW_COLUMN_MIN_CANDS 时逐级放宽：先忘掉更早批次，再允许与当前批重合（宁重不空）。 */
  /** 0.8.8 华语补位：华语亲和判定——口味语言含中文/粤语，或曲库里 ≥30% 的曲目是中文歌手（未设口味时按曲库推断）。 */
  const cjkShareOf = (tracks) => {
    const list = Array.isArray(tracks) ? tracks : []
    if (list.length === 0) return 0
    return list.filter((r) => CJK_RE.test(String(r?.artist ?? r?.meta?.artist ?? ''))).length / list.length
  }
  const wantsChinese = (taste, tracks) => {
    const langs = (Array.isArray(taste?.languages) ? taste.languages : []).map((l) => String(l).toLowerCase())
    if (langs.some((l) => /中文|华语|mandarin|chinese|粤|cantonese/.test(l))) return true
    return cjkShareOf(tracks) >= 0.3
  }

  /** 0.8.8 华语补位：华语新歌榜（网易云「新歌榜」公开歌单，无需登录）——MB 对华语新发行几乎没有收录
   *  （tag chinese/mandopop/cantonese 近 180 天各 0 张），新歌栏因此清一色英文；这里用平台榜单补位。
   *  只取中文歌手的曲目、近一年内发行、每张专辑最多 2 首，排除曲库/今日/近期已推/当前批/不喜欢的；
   *  核实走 verifier.verifyPlatform（歌曲页即凭证，source=netease）。榜单 6 小时缓存。 */
  async function chartItems({ want, excludeKeys, libraryKeys, disliked }) {
    const netease = platforms?.netease
    if (!(want > 0) || typeof netease?.newReleases !== 'function') return []
    const cacheFile = join(storage.dataDir, 'cache', 'reco', 'chart-netease.json')
    let list = null
    const saved = await readJson(cacheFile, null)
    if (saved && Number.isFinite(saved.fetchedAt) && now() - saved.fetchedAt < CHART_TTL_MS && Array.isArray(saved.data)) list = saved.data
    if (!list) {
      try {
        list = await netease.newReleases({ limit: 100 })
      } catch (err) {
        warn(`dsh-music: 新歌榜获取失败: ${err.message}`)
        return []
      }
      await writeJson(cacheFile, { version: 1, data: list, fetchedAt: now() })
    }
    const yearAgo = new Date(now() - 365 * 24 * 3600 * 1000).toISOString().slice(0, 10)
    const items = []
    const albumCount = new Map()
    for (const s of list) {
      if (items.length >= want) break
      if (!CJK_RE.test(String(s?.artist ?? '')) && !CJK_RE.test(String(s?.title ?? ''))) continue
      if (!s.releaseDate || s.releaseDate < yearAgo) continue
      const key = normKey(s.artist, s.title)
      const baseKey = normKey(s.artist, String(s.title).replace(/[（(].*?[)）]/g, ''))
      if (!key || excludeKeys.has(key) || excludeKeys.has(baseKey) || libraryKeys.has(key) || libraryKeys.has(baseKey)) continue
      if (disliked.keys.has(key) || disliked.artists.has(String(s.artist).trim().toLowerCase())) continue
      const ak = s.album ? normKey(s.artist, s.album) : null
      if (ak && (albumCount.get(ak) ?? 0) >= 2) continue
      const v = await verifier.verifyPlatform({ source: 'netease', url: s.url, artist: s.artist, title: s.title, durationMs: s.durationMs, album: s.album })
      if (!v) continue
      if (ak) albumCount.set(ak, (albumCount.get(ak) ?? 0) + 1)
      items.push({
        artist: s.artist,
        title: s.title,
        album: s.album || undefined,
        durationMs: s.durationMs || undefined,
        category: 'new',
        axis: null,
        releaseDate: s.releaseDate,
        reason: `新歌推荐：${s.chart?.name ?? '新歌榜'} · ${s.releaseDate} 发行${s.album ? `《${s.album}》` : ''}`,
        coverUrl: s.coverUrl || undefined,
        platform: { source: 'netease', id: s.id, url: s.url },
        verification: { source: v.verification.source, url: v.verification.url, verifiedAt: v.verification.verifiedAt },
      })
    }
    return items
  }

  async function computeNewColumn({ taste, profile, seedArtists, libraryArtists = [], libraryRanked = [], libraryTags = [], libraryKeys, recentKeys, tracks, todayItems, state, currentItems = [], sameDayColumn = null, coldStart = false }) {
    const base = new Set([
      ...(Array.isArray(state.recentRecommended) ? state.recentRecommended : []),
      ...todayItems.map((i) => normKey(i.artist, i.title)),
    ])
    const recentNew = (Array.isArray(state.recentNew) ? state.recentNew : []).slice(-RECENT_NEW_MAX)
    const current = currentItems.map((i) => normKey(i.artist, i.title)).filter(Boolean)
    const cursor = Number(state.cursors?.new) || 0
    const disliked = await readDislikes()
    // 0.8.8 新歌栏加满：流派 = 口味选择 ∪ 种子标签 ∪ 曲库高频歌手标签（去重，最多 8 个）；口味选择（用户明确选的）排最前，
    // 其余经 orderTags 整形：丢 actor/seen live 这类噪音标签、rock/pop 这类宽泛标签排后，免得它们占掉 8 个名额
    const normGenre = (g) => String(g ?? '').trim().toLowerCase()
    const explicit = (taste?.genres ?? []).map(normGenre).filter(Boolean)
    // 0.8.11 冷启动：没有任何口味/种子/曲库时 discover 没有流派可查 → 整栏 0 首。此时退到热门流派兜底表（口味里明确选的流派仍排最前），
    // 并把每标签取样数压到 2 张专辑（discover 同专辑最多 2 首）→ 一批 20 首覆盖 ~6 个流派，而不是全来自同一个流派。
    const coldStartTaste = coldStart && explicit.length === 0 && !(profile.genres ?? []).length && !(Array.isArray(libraryTags) ? libraryTags : []).length
    const tasteGenres = coldStartTaste
      ? [...COLD_START_TAGS]
      : [...new Set([
        ...explicit,
        ...orderTags([...(profile.genres ?? []), ...(Array.isArray(libraryTags) ? libraryTags : [])].map(normGenre).filter(Boolean)),
      ])].slice(0, 8)
    const tiers = [
      [...base, ...recentNew, ...current],
      [...base, ...current],
      [...base],
    ]
    // 0.8.8 华语补位：有华语亲和时全部中文曲库歌手（按权重）排前，再接非中文的前 8 位；
    // discover 每批最多查 16 位歌手是否有近一年新发行（结果缓存，分批查完）
    // 0.8.11 冷启动：没有曲库也没有口味语言可推断时，默认给华语新歌榜补位（中文界面用户的合理默认；设了口味语言后以口味为准）
    const chinese = wantsChinese(taste, tracks) || (coldStart && tracks.length === 0 && (taste?.languages ?? []).length === 0)
    const orderedLibrary = chinese && libraryRanked.length
      ? [...libraryRanked.filter((a) => CJK_RE.test(String(a))), ...libraryRanked.filter((a) => !CJK_RE.test(String(a))).slice(0, 8)]
      : libraryArtists
    let newCands = []
    let used = new Set(tiers[0])
    for (const keys of tiers) {
      const exclude = new Set(keys)
      const cands = (await discover.buildNewCandidates({
        tracks, getRecord: (id) => library.getRecord(id), seedArtists, extraSeedArtists: orderedLibrary, libraryKeys, recentKeys,
        extraKeys: exclude, tasteGenres, dislikedKeys: disliked.keys, dislikedArtists: disliked.artists, limit: 20, cursor,
        ...(coldStartTaste ? { perTag: 2 } : {}),
      })).filter((c) => !disliked.keys.has(normKey(c.artist, c.title)))
      if (cands.length > newCands.length) { newCands = cands; used = exclude }
      if (cands.length >= NEW_COLUMN_MIN_CANDS) break
    }
    // 0.8.8 华语补位：华语新歌榜补位。目标数量按曲库中文占比（口味明确要中文时至少 6 首，封顶一半）
    const cnTarget = chinese ? Math.min(10, Math.max(6, Math.round(20 * cjkShareOf(tracks)))) : 0
    // 多核实 cnTarget 首给合并留余量；合并时曲库歌手（library/library365 来源）的曲目优先保留——
    // 它们的发行日往往比流派池的「本周新发行」旧，纯按日期排会被挤掉（实测时曲库歌手 9 月的新专辑就被流派池 11 月的发行挤掉了）
    const mbItems = await verifyToItems(newCands, { limit: 20 + cnTarget, category: 'new', usedKeys: used })
    const taken = new Set([...used, ...mbItems.map((i) => normKey(i.artist, i.title))])
    const chart = await chartItems({ want: cnTarget, excludeKeys: taken, libraryKeys, disliked })
    const fromLibrary = (i) => i.source === 'library' || i.source === 'library365'
    const mbKeep = [
      ...mbItems.filter(fromLibrary).slice(0, 10),
      ...mbItems.filter((i) => !fromLibrary(i)), // newCands 已按发行日降序，这里保持
    ].slice(0, 20 - chart.length)
    const items = [...mbKeep, ...chart]
      .sort((a, b) => String(b.releaseDate ?? '').localeCompare(String(a.releaseDate ?? '')))
      .slice(0, 20)
    await writeJson(stateFile, {
      ...state,
      cursors: { ...(state.cursors ?? {}), new: cursor + 1 },
      recentNew: [...recentNew, ...items.map((i) => normKey(i.artist, i.title))].slice(-RECENT_NEW_MAX),
      updatedAt: now(),
    })
    // 原始候选够多不代表核实后有结果；只复用当日仍符合硬性条件的已核实曲目。
    if (items.length === 0 && sameDayColumn?.items?.length) {
      const latestDislikes = await readDislikes()
      const kept = new Set()
      const eligible = sameDayColumn.items.filter((item) => {
        if (!item?.artist || !item.title || !item.verification?.source || !item.verification?.url) return false
        const key = normKey(item.artist, item.title)
        const baseKey = normKey(item.artist, item.title.replace(/[（(].*?[)）]/g, ''))
        if (!key || kept.has(baseKey) || latestDislikes.keys.has(key)
          || latestDislikes.artists.has(item.artist.trim().toLowerCase())
          || [key, baseKey].some((k) => base.has(k) || libraryKeys.has(k) || recentKeys.has(k))) return false
        kept.add(baseKey)
        return true
      })
      if (eligible.length) return { items: eligible, generatedAt: sameDayColumn.generatedAt }
    }
    return { items, generatedAt: now() }
  }

  function sectionsPayload({ today, artist, newColumn, fromCache, generatedAt, refreshed, coldStart = false }) {
    return {
      today: today.items,
      artist: artist.items,
      new: newColumn.items,
      generatedAt: generatedAt ?? now(),
      todayGeneratedAt: today.generatedAt,
      todayFromCache: Boolean(fromCache.today),
      // 十期：每栏是否来自当日缓存（前端据此判断是否需要请求新数据）
      fromCache: { today: Boolean(fromCache.today), artist: Boolean(fromCache.artist), new: Boolean(fromCache.new) },
      exploreOnly: Boolean(today.bootstrap),
      // 0.8.11：首装冷启动（无种子歌手）——歌手栏/新歌栏来自热门流派兜底，前端可据此把空态文案改成"先听几首"
      coldStart: Boolean(coldStart),
      note: today.note ?? null,
      ...(refreshed ? { refreshed } : {}),
    }
  }

  /** 计算三栏（sections 首调与 refresh 共用）；force=指定栏强制重算，其余取当日快照。
   * previous=非当日的上一份快照（跨天首调时用来排除昨日新歌批，避免第二天打开看到的还是昨晚那一批）。
   * 任一步抛错都不会写当日快照——失败当日可重试。 */
  async function computeSections({ taste, daily = null, force = null, previous = null } = {}) {
    const { events } = await history.read({ limit: HISTORY_LIMIT })
    if (typeof library.ensureScanned === 'function') await library.ensureScanned()
    const snap = library.snapshot()
    const tracks = snap?.tracks ?? []
    const { seedArtists, libraryArtists, libraryRanked, libraryTags, libraryKeys, recentKeys, profile } = await buildProfile(events, tracks)
    // 0.8.11 冷启动：没有种子歌手（首装：无播放历史、无曲库）→ 歌手栏/新歌栏按热门流派兜底，而不是 0 位/0 首。
    // 口味里明确选了的流派排在兜底表前面（用户偏好优先）。
    const coldStart = seedArtists.length === 0
    const fallbackTags = coldStart
      ? [...new Set([...(taste?.genres ?? []).map((g) => String(g ?? '').trim().toLowerCase()).filter(Boolean), ...COLD_START_TAGS])]
      : []
    // 空栏目只在刚生成（< EMPTY_COLUMN_RETRY_MS）时算"缓存命中"，否则重算——首装首屏若两栏为空，下次刷新就有机会补上。
    const usable = (col) => Array.isArray(col?.items) && (col.items.length > 0 || now() - Number(col.generatedAt ?? 0) < EMPTY_COLUMN_RETRY_MS)

    const fromCache = {
      today: Array.isArray(daily?.today?.items),
      artist: usable(daily?.artist),
      new: usable(daily?.new),
    }

    let today = daily?.today
    if (force === 'today' || !fromCache.today) {
      fromCache.today = false
      today = await computeTodayColumn({ taste, force: force === 'today' })
      fromCache.today = Boolean(today.reused)
    }

    // generate() 会写轮换游标/防重复名单，必须在其后重读 state
    let state = await readJson(stateFile, {})
    let artist = daily?.artist
    if (force === 'artist' || !fromCache.artist) {
      fromCache.artist = false
      artist = await computeArtistColumn({ seedArtists, state, fallbackTags })
      state = await readJson(stateFile, {})
    }

    let newColumn = daily?.new
    if (force === 'new' || !fromCache.new) {
      fromCache.new = false
      // 把快照里的新歌批（重推时=当前展示批；跨天首调=昨日批）一并排除，否则确定性候选池会原样返回
      const snapshot = daily ?? previous
      newColumn = await computeNewColumn({
        taste, profile, seedArtists, libraryArtists, libraryRanked, libraryTags, libraryKeys, recentKeys, tracks, todayItems: today.items, state,
        currentItems: Array.isArray(snapshot?.new?.items) ? snapshot.new.items : [],
        sameDayColumn: Array.isArray(daily?.new?.items) ? daily.new : null,
        coldStart,
      })
    }

    const saved = { date: localDateKey(now()), generatedAt: now(), today, artist, new: newColumn, coldStart }
    await writeDailySections(saved)
    return sectionsPayload({ today, artist, newColumn, fromCache, generatedAt: saved.generatedAt, refreshed: force ?? undefined, coldStart })
  }

  async function sections(options = {}) {
    const taste = options?.taste ?? undefined
    if (sectionsBusy) {
      const err = new Error('推荐栏目正在生成中，请稍候')
      err.code = 'BUSY'
      throw err
    }
    sectionsBusy = true
    try {
      const daily = await readDailySections()
      // 当日快照完整 → 零重算直接返回（不读历史、不调 discover/verify）。
      // 0.8.11：歌手栏/新歌栏为空的快照不算完整（生成后 10 分钟内除外，防抖）——否则首装首屏的 0 位/0 首会原样卡一整天。
      const usable = (col) => Array.isArray(col?.items) && (col.items.length > 0 || now() - Number(col.generatedAt ?? 0) < EMPTY_COLUMN_RETRY_MS)
      if (daily && Array.isArray(daily.today?.items) && usable(daily.artist) && usable(daily.new)) {
        return sectionsPayload({
          today: daily.today, artist: daily.artist, newColumn: daily.new,
          fromCache: { today: true, artist: Boolean(daily.artist?.items?.length), new: Boolean(daily.new?.items?.length) }, generatedAt: daily.generatedAt,
          coldStart: Boolean(daily.coldStart),
        })
      }
      return await computeSections({ taste, daily, previous: daily ? null : await readJson(dailyFile, null) })
    } finally {
      sectionsBusy = false
    }
  }

  /** 十期 stage1：单栏主动重推（只重算指定栏，其余取当日快照；跨天/首调时缺失栏补齐）。 */
  async function refreshSections(axis, options = {}) {
    if (!['today', 'artist', 'new'].includes(axis)) {
      const err = new Error('axis 必须是 today/artist/new 之一')
      err.code = 'BAD_REQUEST'
      throw err
    }
    if (sectionsBusy) {
      const err = new Error('推荐栏目正在生成中，请稍候')
      err.code = 'BUSY'
      throw err
    }
    sectionsBusy = true
    try {
      const daily = await readDailySections()
      return await computeSections({ taste: options?.taste, daily, force: axis, previous: daily ? null : await readJson(dailyFile, null) })
    } finally {
      sectionsBusy = false
    }
  }

  return {
    generate,
    sections,
    refreshSections,
    styleSearch,
    artistPage,
    artistAvatar,
    isGenerating: () => generating,
    /** 最近一批（不触发生成）；无则 null。 */
    async last() {
      const batches = await readJson(historyFile, [])
      return Array.isArray(batches) && batches.length > 0 ? batches[batches.length - 1] : null
    },
    dispose() { /* 无常驻资源：MB 请求均为一次性 */ },
  }
}

export function registerRecoRoutes(webServer, { reco, logger }) {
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

  const parseTaste = (req) => {
    const url = new URL(req.url ?? '/', 'http://dsh-music.local')
    const parseList = (key) => (url.searchParams.get(key) ?? '')
      .split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20)
    const genres = parseList('genres')
    const languages = parseList('languages')
    return genres.length || languages.length ? { genres, languages } : undefined
  }

  /** 十期：refresh 的 axis 走 JSON body {axis}（也兼容 ?axis=），便于客户端 POST。 */
  const readJsonBody = (req) => new Promise((resolve, reject) => {
    if (typeof req.on !== 'function') return resolve({})
    let raw = ''
    let done = false
    req.on('data', (chunk) => {
      if (done) return
      raw += chunk
      if (raw.length > 4096) {
        done = true
        reject(Object.assign(new Error('请求体过大'), { code: 'BAD_REQUEST' }))
      }
    })
    req.on('end', () => {
      if (done) return
      done = true
      if (!raw.trim()) return resolve({})
      try {
        const parsed = JSON.parse(raw)
        resolve(parsed && typeof parsed === 'object' ? parsed : {})
      } catch {
        reject(Object.assign(new Error('请求体不是合法 JSON'), { code: 'BAD_REQUEST' }))
      }
    })
    req.on('error', (err) => {
      if (!done) { done = true; reject(err) }
    })
  })

  const disposers = []
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/reco',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '方法不允许' })
      try {
        const taste = parseTaste(req)
        const batch = await reco.generate(taste ? { taste } : {})
        return sendJson(res, 200, batch)
      } catch (err) {
        if (err.code === 'BUSY') return sendJson(res, 409, { error: err.message })
        warn(`dsh-music: 推荐服务错误: ${err.message}`)
        return sendJson(res, 502, { error: `推荐生成失败：${err.message}` })
      }
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/reco/status',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '方法不允许' })
      const last = await reco.last()
      return sendJson(res, 200, {
        running: reco.isGenerating(),
        generatedAt: last?.generatedAt ?? null,
        stats: last?.stats ?? null,
        items: last?.items ?? [],
      })
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/reco/sections',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '方法不允许' })
      try {
        const taste = parseTaste(req)
        return sendJson(res, 200, await reco.sections(taste ? { taste } : {}))
      } catch (err) {
        if (err.code === 'BUSY') return sendJson(res, 409, { error: err.message })
        warn(`dsh-music: 推荐栏目服务错误: ${err.message}`)
        return sendJson(res, 502, { error: `推荐栏目生成失败：${err.message}` })
      }
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/reco/sections/refresh',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '方法不允许' })
      try {
        const body = await readJsonBody(req)
        const url = new URL(req.url ?? '/', 'http://dsh-music.local')
        const axis = String(body?.axis ?? url.searchParams.get('axis') ?? '').trim()
        const taste = body?.taste ? normalizeTaste(body.taste) : parseTaste(req)
        const cleaned = taste && (taste.genres.length || taste.languages.length) ? taste : undefined
        if (!axis) return sendJson(res, 400, { error: '缺少 axis（today/artist/new）' })
        return sendJson(res, 200, await reco.refreshSections(axis, cleaned ? { taste: cleaned } : {}))
      } catch (err) {
        if (err.code === 'BUSY') return sendJson(res, 409, { error: err.message })
        if (err.code === 'BAD_REQUEST') return sendJson(res, 400, { error: err.message })
        warn(`dsh-music: 单栏重推服务错误: ${err.message}`)
        return sendJson(res, 502, { error: `单栏重推失败：${err.message}` })
      }
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/reco/artist-image',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '方法不允许' })
      try {
        const url = new URL(req.url ?? '/', 'http://dsh-music.local')
        const name = url.searchParams.get('name') ?? ''
        return sendJson(res, 200, await reco.artistAvatar(name))
      } catch (err) {
        if (err.code === 'BAD_REQUEST') return sendJson(res, 400, { error: err.message })
        warn(`dsh-music: 歌手头像服务错误: ${err.message}`)
        return sendJson(res, 502, { error: `歌手头像获取失败：${err.message}` })
      }
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/reco/artist',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '方法不允许' })
      try {
        const url = new URL(req.url ?? '/', 'http://dsh-music.local')
        const name = url.searchParams.get('name') ?? ''
        return sendJson(res, 200, await reco.artistPage(name))
      } catch (err) {
        if (err.code === 'BAD_REQUEST') return sendJson(res, 400, { error: err.message })
        if (err.code === 'NOT_FOUND') return sendJson(res, 404, { error: err.message })
        warn(`dsh-music: 歌手页服务错误: ${err.message}`)
        return sendJson(res, 502, { error: `歌手页加载失败：${err.message}` })
      }
    },
  }))
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/reco/style',
    handler: async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '方法不允许' })
      try {
        const url = new URL(req.url ?? '/', 'http://dsh-music.local')
        const q = url.searchParams.get('q') ?? ''
        return sendJson(res, 200, await reco.styleSearch(q))
      } catch (err) {
        warn(`dsh-music: 风格搜索服务错误: ${err.message}`)
        return sendJson(res, 502, { error: `风格搜索失败：${err.message}` })
      }
    },
  }))
  return disposers
}
