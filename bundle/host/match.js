/** 导入曲目的「正宗音源」匹配（十七期）：替代旧的自由文本搜索 + 客户端打分。
 *
 * 目标：找到歌手本人的原版录音（MB recording），而不是前 8 条翻唱。做法：
 *  1. 结构化 MusicBrainz 查询链（buildQueryChain）：isrc → artist+recording(+时长) → 去括号的歌名 → 专辑内找 → 全库歌名 → dismax 自由文本兜底；
 *     逐级尝试，某一级拿到「歌手对得上」的候选就停（后台扫描只走前四级，deep=true 才走最后两级）。
 *  2. 评分偏好原版（rankCandidates）：歌名一致 ≫ 去括号后一致 ≫ 包含；歌手覆盖必须 >0（未知歌手除外）；
 *     中日韩歌名允许 3 字以内的前后缀差（「序幕：天地孤影任我行」=「天地孤影任我行」）；
 *     时长接近（Spotify/QQ/网易云给的 durationMs）、专辑同名、官方发行加分；标题带 live/remix/karaoke… 且目标标题没带 → 扣分；
 *     只有 bootleg/现场发行 → 扣分；同分取首次发行更早、发行版本更多的。
 *  3. 命中即核实留档（archiveVerificationFile：MB 查询即联网核实，下载管线的 validate 会交叉比对留档）。
 *  4. 结果写回 likes.json 的 source（有 key 时）：后台扫描、行尾入库按钮、候选选择弹窗共用同一份；
 *     自动没对上时把最接近的候选（歌手/专辑/时长/首次发行）一并带回，前端弹窗让用户确认（pick 模式写回 found）。
 *     deepOnMiss（一键入库用）：浅层四级连歌名对得上的候选都没有时，再走 deep 级 —— 平台上写成合署「A / B」、
 *     MB 只署其中一人的录音，浅层 artist:"A" / artist:"A / B" 永远是 0，自由文本才带得出来。
 * 约束：串行、跟随 reco/mb.js 的全局限速（≤1 req/s）；只读 MusicBrainz，不碰任何平台账号。 */
import { mbJson, mbUrl } from './reco/mb.js'
import { archiveVerificationFile } from './media-core.js'
import { normText, cleanTitle, artistsOf, artistVariants, isUnknownArtist, normalizeIsrc, versionMarkers } from './match-text.js'

/** 匹配规则版本：改了查询链或评分就 +1；旧的 found/none 结果会在下一轮扫描里自动重扫（避免错配/漏配一直留着）。 */
export const SCAN_VERSION = 4

const DUR_WINDOW_MS = 12000
const MAX_CANDIDATES = 8

export const phrase = (s) => `"${String(s ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
const yearOf = (date) => {
  const y = Number(String(date ?? '').slice(0, 4))
  return Number.isFinite(y) && y > 1000 ? y : null
}
const near = (a, b) => a && b && a.length >= b.length * 0.8 && b.length >= a.length * 0.8
const CJK_TEXT = /[\u3400-\u9fff\uf900-\ufaff]/
/** 中日韩歌名的「包含」判定：一个字≈一个词，长度比门槛（0.8）对 7 字 vs 9 字太严。
 *  两边都是 CJK 且一方包含另一方、只差 ≤3 字 → 同一首（「序幕：天地孤影任我行」vs「天地孤影任我行」差「序幕」2 字）。
 *  拉丁歌名维持 0.8 门槛：否则 "Love" 会匹配 "Love Story"。 */
const nearTitle = (a, b) => near(a, b)
  || (CJK_TEXT.test(a) && CJK_TEXT.test(b) && Math.abs(a.length - b.length) <= 3 && (a.includes(b) || b.includes(a)))

/** 查询链：每级 { level, query, limit, params?, deep? }。deep 级只在用户当场点「入库」时走（后台扫描省请求）。 */
export function buildQueryChain(item = {}) {
  const artist = String(item.artist ?? '').trim()
  const title = String(item.title ?? '').trim()
  const album = String(item.album ?? '').trim()
  const dur = Number.isFinite(item.durationMs) && item.durationMs > 0 ? Math.round(item.durationMs) : null
  const isrc = normalizeIsrc(item.isrc)
  const cleanT = cleanTitle(title)
  const variants = [...new Set(artistVariants(artist))].filter((a) => a && a.length >= 1 && !isUnknownArtist(a))
  const titleClause = `recording:${phrase(title)}`
  const cleanClause = cleanT && cleanT !== title && cleanT.length >= 2 ? `recording:${phrase(cleanT)}` : null
  const chain = []
  if (isrc) chain.push({ level: 'isrc', query: `isrc:${isrc}`, limit: 25 })
  for (const a of variants) {
    const ac = `artist:${phrase(a)}`
    if (dur) chain.push({ level: 'fields+dur', query: `${ac} AND ${titleClause} AND dur:[${dur - DUR_WINDOW_MS} TO ${dur + DUR_WINDOW_MS}]`, limit: 25 })
    chain.push({ level: 'fields', query: `${ac} AND ${titleClause}`, limit: 25 })
    if (cleanClause) chain.push({ level: 'fields-clean', query: `${ac} AND ${cleanClause}`, limit: 25 })
  }
  if (!variants.length) {
    chain.push({ level: 'fields', query: titleClause, limit: 25 })
    if (cleanClause) chain.push({ level: 'fields-clean', query: cleanClause, limit: 25 })
  }
  if (album && variants.length) chain.push({ level: 'album', query: `artist:${phrase(variants[0])} AND release:${phrase(album)}`, limit: 50 })
  chain.push({ level: 'recording', query: titleClause, limit: 50, deep: true })
  if (cleanClause) chain.push({ level: 'recording-clean', query: cleanClause, limit: 50, deep: true })
  chain.push({ level: 'freetext', query: `${artist} ${title}`.trim(), params: { dismax: 'true' }, limit: 25, deep: true })
  return chain
}

/** MB recording → 统一候选对象（kind:'song'，带 verification；额外字段只给打分与弹窗展示用）。 */
export function toCandidate(r, level, query) {
  const artist = (r['artist-credit'] ?? []).map((a) => a.name).join(', ') || '未知歌手'
  const rels = Array.isArray(r.releases) ? r.releases : []
  const isLive = (rel) => Array.isArray(rel && rel['release-group'] && rel['release-group']['secondary-types']) && rel['release-group']['secondary-types'].includes('Live')
  const official = rels.filter((rel) => rel && rel.status === 'Official')
  const studio = rels.filter((rel) => rel && rel.status === 'Official' && !isLive(rel))
  const pick = studio[0] || official[0] || rels[0] || null
  return {
    kind: 'song',
    id: r.id,
    artist,
    title: r.title,
    album: pick && pick.title ? pick.title : null,
    durationMs: Number.isFinite(r.length) && r.length > 0 ? r.length : null,
    source: 'musicbrainz',
    firstReleaseDate: r['first-release-date'] || null,
    releases: rels.length,
    official: official.length,
    live: rels.some(isLive),
    tags: Array.isArray(r.tags) ? r.tags.map((tg) => tg && tg.name).filter(Boolean) : [],
    mbScore: Number.isFinite(r.score) ? r.score : null,
    verification: {
      source: 'MusicBrainz',
      url: `https://musicbrainz.org/recording/${r.id}`,
      verifiedAt: Date.now(),
      note: `match ${level}: ${String(query || '').slice(0, 160)}`,
    },
  }
}

/** 候选打分。返回 { hit, eligible, ranked, details }：
 *  - hit：歌手对得上的最高分（没有就 null）；
 *  - eligible：歌手对得上的全部（按分排序）；ranked：全部（歌手对得上的排前面）；
 *  - details：[{ hit, score, artistOk, reasons }] 供测试/调试。 */
export function rankCandidates(item, remote = []) {
  const wantT = normText(item.title)
  const wantC = normText(cleanTitle(item.title))
  const wantA = artistsOf(item.artist)
  const unknownArtist = wantA.length === 0 || isUnknownArtist(item.artist)
  const wantDur = Number.isFinite(item.durationMs) && item.durationMs > 0 ? item.durationMs : null
  const wantAlbum = normText(item.album || '')
  const wantMarks = versionMarkers(item.title)
  const wantHas = (m) => wantMarks.strong.includes(m) || wantMarks.weak.includes(m)
  const details = []
  for (const x of remote) {
    if (!x || x.kind === 'artist' || !x.verification || !x.title || x.video) continue
    const xt = normText(x.title)
    let score = 0
    const reasons = []
    /* 1. 歌名：完全一致 ≫ 去括号/feat 后一致 ≫ 包含；对不上直接不要 */
    if (xt === wantT) score += 30
    else if (wantC && normText(cleanTitle(x.title)) === wantC) { score += 24; reasons.push('clean-title') }
    else if (nearTitle(xt, wantT) && (xt.includes(wantT) || wantT.includes(xt))) { score += 10; reasons.push('near-title') }
    else continue
    /* 2. 歌手覆盖：至少对上一个（未知歌手除外）；全覆盖再加分 */
    const xa = normText(x.artist)
    let cover = 0
    for (const a of wantA) if (a && xa.includes(a)) cover++
    const artistOk = unknownArtist || cover > 0
    score += unknownArtist ? 1 : cover * 6 + (cover === wantA.length ? 2 : 0)
    if (!artistOk) reasons.push('artist-mismatch')
    /* 3. 版本标记：候选标题带 live/remix/karaoke… 而目标标题没带 → 不是原版 */
    const marks = versionMarkers(x.title)
    const extraStrong = marks.strong.filter((m) => !wantHas(m))
    const extraWeak = marks.weak.filter((m) => !wantHas(m))
    if (extraStrong.length) { score -= 15; reasons.push('version:' + extraStrong.join('|')) }
    if (extraWeak.length) { score -= 6; reasons.push('variant:' + extraWeak.join('|')) }
    /* 4. 发行：只有 bootleg / 只有现场发行 → 扣分；有官方录音室发行 → 加分 */
    if (!extraStrong.length && !wantMarks.strong.length && x.live) { score -= 6; reasons.push('live-release') }
    if (x.releases > 0 && !x.official) { score -= 8; reasons.push('no-official-release') }
    else if (x.official > 0) score += 3
    /* 5. 时长：平台给的 durationMs 是原版最硬的佐证（±2s 满分，>20s 多半是别的版本） */
    if (wantDur && Number.isFinite(x.durationMs) && x.durationMs > 0) {
      const diff = Math.abs(x.durationMs - wantDur)
      if (diff <= 2000) score += 12
      else if (diff <= 5000) score += 8
      else if (diff <= 10000) score += 4
      else if (diff > 20000) { score -= 10; reasons.push('duration-off') }
    }
    /* 6. 专辑同名（导入条目常带专辑名） */
    if (wantAlbum) {
      const alb = normText(x.album || '')
      if (alb === wantAlbum) score += 6
      else if (alb && (alb.includes(wantAlbum) || wantAlbum.includes(alb))) score += 3
    }
    /* 7. 社区标签里的 live / cover */
    if (Array.isArray(x.tags) && !wantHas('live') && (x.tags.includes('live') || x.tags.includes('concert'))) { score -= 3; reasons.push('tag:live') }
    /* 8. MB 自己的 score：字段查询时全是 100 不可靠，只做微调 */
    if (Number.isFinite(x.mbScore)) score += Math.min(3, Math.floor(x.mbScore / 30))
    details.push({ hit: x, score, artistOk, cover, coverTotal: wantA.length, firstRelease: yearOf(x.firstReleaseDate), reasons })
  }
  /* 排序：歌手对得上的永远在前；同分 → 首次发行更早（原版）→ 发行版本更多（常见录音）→ id 稳定 */
  const order = (a, b) => (Number(b.artistOk) - Number(a.artistOk))
    || (b.score - a.score)
    || ((a.firstRelease ?? 9999) - (b.firstRelease ?? 9999))
    || ((b.hit.releases || 0) - (a.hit.releases || 0))
    || String(a.hit.id).localeCompare(String(b.hit.id))
  details.sort(order)
  const eligible = details.filter((d) => d.artistOk).map((d) => d.hit)
  return { hit: eligible[0] || null, eligible, ranked: details.map((d) => d.hit), details }
}

/** 只保留入库需要的字段（hit 原样交给下载管线的 validate：artist/title + verification）。 */
export function sanitizeHit(hit) {
  if (!hit) return null
  return {
    kind: 'song',
    id: hit.id || null,
    artist: hit.artist,
    title: hit.title,
    album: hit.album || null,
    durationMs: Number.isFinite(hit.durationMs) ? hit.durationMs : null,
    source: hit.source || 'musicbrainz',
    verification: hit.verification,
  }
}

/** 弹窗候选：hit 字段 + 判断依据（歌手是否对上、分数、首次发行、发行数、官方/现场）。 */
export function sanitizeCandidate(hit, detail) {
  return {
    ...sanitizeHit(hit),
    score: detail ? detail.score : null,
    artistOk: detail ? detail.artistOk : null,
    reasons: detail ? detail.reasons : [],
    firstReleaseDate: hit.firstReleaseDate || null,
    releases: hit.releases || 0,
    official: hit.official || 0,
    live: !!hit.live,
  }
}

const PLATFORM_KEYS = ['netease', 'qq', 'qishui']
function sanitizeSources(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const out = {}
  for (const p of PLATFORM_KEYS) {
    const entry = raw[p]
    const id = entry && typeof entry === 'object' ? entry.id : null
    if (id != null && String(id).trim()) out[p] = { id: String(id).trim().slice(0, 64) }
  }
  return Object.keys(out).length ? out : null
}

export function createMatch({ storage, likes, platform = null, logger, now = () => Date.now(), fetchJson = mbJson } = {}) {
  const warn = (msg) => logger?.warn?.(msg)
  /** 最近返回给弹窗的候选（在线歌单 / 平台推荐等未进 likes.json 的曲目也能走 pick 确认入库） */
  const recentCandidates = new Map()
  function rememberCandidates(list) {
    for (const c of list || []) {
      if (!c || !c.id || !c.verification) continue
      recentCandidates.delete(c.id)
      recentCandidates.set(c.id, c)
    }
    while (recentCandidates.size > 100) recentCandidates.delete(recentCandidates.keys().next().value)
  }

  async function archive(items) {
    if (!storage) return
    for (const it of items) {
      if (!it) continue
      await archiveVerificationFile(storage.dataDir, it).catch((err) => warn(`dsh-music: 匹配核实留档失败: ${err.message}`))
    }
  }

  /** 当场匹配一首。opts: { deep, deepOnMiss, key, pick, tryPlatform }。返回 { hit, candidates, level, query, searched }。
   *  - tryPlatform=true（交互式下载 / 入库路由）：若条目带平台来源 id（网易云 / QQ / 汽水），优先走平台公开歌曲页核实并留档，
   *    没命中再回退 MusicBrainz 查询链——在线歌单 / 平台推荐里的华语新歌 / OST 也能直接核实入库。
   *  - deep=false 只走浅链；deepOnMiss=true 时浅链连「歌名对得上」的候选都没有（fallback 为空）才继续走 deep 级 ——
   *    浅链已有候选只是歌手对不上时不再多花 3 个请求（deep 级会带回同一批）。一键入库用它：不漏掉「MB 署名和平台不同」的歌。
   *  - 有 key：结果写回 likes.json 的 source（found 带 hit；none 带最接近的 candidates，供弹窗/下次直接用）。
   *  - pick：用户在弹窗里选了某个候选 id → 从上次写回的候选或近期缓存里取，核实留档后写回 found。 */
  async function match(item, { deep = true, deepOnMiss = false, key = null, pick = null, tryPlatform = false } = {}) {
    const prev = key && likes ? await likes.get(key) : null
    const prevSource = prev && prev.source && typeof prev.source === 'object' ? prev.source : null
    if (pick) {
      const pool = [prevSource && prevSource.hit, ...(prevSource && Array.isArray(prevSource.candidates) ? prevSource.candidates : []), recentCandidates.get(pick)]
      const chosen = pool.find((c) => c && c.id === pick && c.verification && c.artist && c.title)
      if (!chosen) { const e = new Error('候选不存在或已过期，请重新搜索'); e.status = 404; throw e }
      await archive([chosen])
      const hit = sanitizeHit(chosen)
      if (key && likes) await likes.setSource(key, { status: 'found', checkedAt: now(), query: prevSource ? prevSource.query : null, level: 'pick', hit, v: SCAN_VERSION })
      return { hit, candidates: [], level: 'pick', query: prevSource ? prevSource.query : null, searched: [] }
    }
    if (tryPlatform && platform && typeof platform.verify === 'function') {
      const sources = sanitizeSources(item && item.sources) || sanitizeSources(prev && prev.sources)
      const candItem = sources ? { ...item, sources } : item
      if (typeof platform.canVerify !== 'function' || platform.canVerify(candItem)) {
        let pr = null
        try { pr = await platform.verify(candItem) } catch (err) { warn(`dsh-music: 平台核实失败，回退 MusicBrainz: ${err.message}`) }
        if (pr && pr.hit && pr.hit.verification) {
          const hit = sanitizeHit(pr.hit)
          await archive([hit])
          if (key && likes) {
            await likes.setSource(key, { status: 'found', checkedAt: now(), query: null, level: 'platform', hit, candidates: [], v: SCAN_VERSION })
          }
          return { hit, candidates: [], level: 'platform', query: null, searched: ['platform'] }
        }
      }
    }
    const chain = buildQueryChain(item)
    const searched = []
    let fallback = null
    let fallbackDetails = null
    let level = null
    let query = null
    let chosen = null
    let deepAllowed = null
    for (const step of chain) {
      /* deep 级都在链尾：deep=false 时到达第一个 deep 级判一次 —— deepOnMiss 且浅层一个候选都没捞到（fallback 为空）才放行整段 deep，
       * 之后不再按单个 deep 级的结果重判（recording 级带回一个歌手对不上的候选，不代表 freetext 级也带不出原版） */
      if (step.deep && !deep) {
        if (deepAllowed === null) deepAllowed = !!deepOnMiss && !fallback
        if (!deepAllowed) continue
      }
      let data
      try {
        data = await fetchJson(mbUrl('recording', { query: step.query, limit: step.limit || 25, ...(step.params || {}) }), { logger })
      } catch (err) {
        /* 不改原错误的 message（undici 的 ConnectTimeoutError 等只给 getter，直接赋值会抛 TypeError） */
        const wrapped = new Error(`MusicBrainz 匹配失败：${(err && err.message) || String(err)}`)
        wrapped.cause = err
        throw wrapped
      }
      searched.push(step.level)
      const remote = (data && Array.isArray(data.recordings) ? data.recordings : [])
        .filter((r) => r && r.id && !r.video)
        .map((r) => toCandidate(r, step.level, step.query))
      const ranked = rankCandidates(item, remote)
      if (ranked.eligible.length) { level = step.level; query = step.query; chosen = ranked; break }
      if (!fallback && ranked.ranked.length) { fallback = ranked; fallbackDetails = { level: step.level, query: step.query } }
    }
    const result = chosen || fallback
    const hit = chosen ? chosen.eligible[0] : null
    const candidates = (result ? result.ranked : []).filter((x) => x !== hit).slice(0, MAX_CANDIDATES)
    await archive([hit, ...candidates].filter(Boolean))
    const out = {
      hit: sanitizeHit(hit),
      candidates: candidates.map((x) => sanitizeCandidate(x, result.details.find((d) => d.hit === x))),
      level: chosen ? level : (fallbackDetails ? fallbackDetails.level : null),
      query: chosen ? query : (fallbackDetails ? fallbackDetails.query : null),
      searched,
    }
    rememberCandidates(out.candidates)
    if (key && likes) {
      await likes.setSource(key, {
        status: hit ? 'found' : 'none',
        checkedAt: now(),
        query: out.query,
        level: out.level,
        hit: out.hit,
        candidates: out.candidates.slice(0, 5),
        v: SCAN_VERSION,
      })
    }
    return out
  }

  return { match }
}

export function registerMatchRoutes(webServer, { match, logger }) {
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
  const readJsonBody = (req, limit = 64 * 1024) => new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > limit) { reject(new Error('请求体过大')); req.destroy(); return }
      chunks.push(c)
    })
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}) }
      catch { reject(new Error('请求体不是合法 JSON')) }
    })
    req.on('error', reject)
  })
  const disposers = []
  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/library/match',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '方法不允许' })
      try {
        const body = await readJsonBody(req)
        const artist = typeof body.artist === 'string' ? body.artist.trim() : ''
        const title = typeof body.title === 'string' ? body.title.trim() : ''
        if (!artist || !title) return sendJson(res, 400, { error: '缺少歌手名 artist 或歌名 title' })
        return sendJson(res, 200, await match.match({
          artist, title,
          album: typeof body.album === 'string' ? body.album : null,
          durationMs: Number.isFinite(body.durationMs) ? body.durationMs : null,
          isrc: typeof body.isrc === 'string' ? body.isrc : null,
          sources: sanitizeSources(body.sources),
        }, {
          deep: body.deep !== false,
          key: typeof body.key === 'string' && body.key ? body.key : null,
          pick: typeof body.pick === 'string' && body.pick ? body.pick : null,
          tryPlatform: true,
        }))
      } catch (err) {
        if (err.status) return sendJson(res, err.status, { error: err.message })
        warn(`dsh-music: 音源匹配服务错误: ${err.message}`)
        return sendJson(res, 500, { error: '音源匹配服务内部错误' })
      }
    },
  }))
  return disposers
}
