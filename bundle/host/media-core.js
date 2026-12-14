/** 媒体管线共享核心：下载产物原语 + Range 流式。
 * 被 download.js（入库下载）与 preview.js（试听缓存）共用，保证同一套管线语义：
 * ytsearch10 原版择优（见 scoreYtEntries）→ itag 140 优先（YT Music ~128k AAC 上限）→ ffmpeg 原流拷贝+封面+标签。
 * 锁不在此模块（由调用方持同一把管线锁，见 lock.js）；本模块自身绝不并发执行两个下载。 */
import { readdir, stat, readFile } from 'node:fs/promises'
import { readJsonWithBackup, writeFileAtomic, writeJsonAtomic } from './storage.js'
import { createReadStream, stat as statCb } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { createToolRunner } from './binaries.js'
import { normText, cleanTitle, artistsOf, versionMarkers } from './match-text.js'

const VERIFICATION_MAX_AGE_MS = 30 * 24 * 3600 * 1000
// D1 修复（QA 三期批3）：核实来源白名单 + 来源官网 https 域名 + 留档交叉比对。
// 可信联网来源：MusicBrainz（reco/verify.js、search.js、候选核实管线）、
// 网易云（reco 新歌栏的华语来源，歌曲页即凭证），以及 0.8.12 起的平台核实层（platform-verify.js：MB 没收录的导入曲目，
// 到网易云 / QQ 音乐自己的歌曲页联网核实，verification.level === 'platform'）。spotify-sync 收藏曲不经下载管线，不需要 source。留档两处：
//   cache/verifications/<norm-key>.json（verify.js 写；0.8.8 起同一首歌可有 MB + 平台两条记录 → 数组 [{verification}]）
//   verifications/<raw-key>.json（archiveVerification 写，数组 [{verification}]）
const TRUSTED_HOSTS = Object.freeze({
  musicbrainz: Object.freeze(['musicbrainz.org', 'www.musicbrainz.org']),
  netease: Object.freeze(['music.163.com']),
  // 0.8.12 平台核实层（用户同意）：导入自 QQ 音乐的喜欢曲目，歌曲页 y.qq.com 即凭证
  qq: Object.freeze(['y.qq.com']),
  // 0.8.25：导入自汽水音乐「我收藏的」的曲目，歌曲页 www.qishui.com/track/{id} 即凭证（同一口径）
  qishui: Object.freeze(['www.qishui.com', 'qishui.com']),
})

/** MB 缓存 key 规范（与 reco/verify.js norm 一致：小写+去常见标点空白）。 */
function mbNorm(s) {
  return String(s ?? '').toLowerCase().replace(/[\s'"’·・\-—–,，.。!！?？:：;；()（）\[\]【】]/g, '')
}
function archiveKey(artist, title, raw) {
  const src = raw ? `${artist}::${title}` : mbNorm(`${artist}::${title}`)
  return createHash('sha1').update(src).digest('hex').slice(0, 16)
}

/** 与 sync.py sanitize 一致：去文件系统非法字符，截断 180。 */
export function sanitize(name) {
  return String(name).replace(/[/\\:*?"<>|]/g, '_').trim().slice(0, 180)
}

/** 核实记录留档（红线 12）：verifications/<sha16 raw key>.json（数组）。
 * 独立导出供 search.js 等非 core 持有者使用；archiveHasMatch 会读这里。 */
export async function archiveVerificationFile(dataDir, item) {
  const key = createHash('sha1').update(`${item.artist}::${item.title}`).digest('hex').slice(0, 16)
  const file = join(dataDir, 'verifications', `${key}.json`)
  const saved = await readJsonWithBackup(file, [])
  const records = Array.isArray(saved) ? saved : []
  records.push({ artist: item.artist, title: item.title, verification: item.verification, receivedAt: Date.now() })
  await writeJsonAtomic(file, records.slice(-20), { pretty: true })
}

/* YouTube 候选打分（纯函数，便于测试）。yt-dlp --flat-playlist 的条目：{ id, title, duration, channel, uploader, track, view_count }。
 * 规则：
 *  - 排除：标题含 cover / karaoke / remix / lyrics / instrumental / parody / mashup / reaction / sped up / slowed / nightcore / 翻唱 / 伴奏 / 歌词 …
 *    （目标标题自己带这个版本词时不排除——歌名本来就叫 "El Dorado (Dubstep Remix)"：命中词 remix 目标也有 → 不排除；
 *     目标没有的版本词，比如同一行的 Instrumental / Cover → 照旧排除）；目标不带 live 时也排除 live / 现场 / 演唱会；
 *  - 加分：标题含歌名（归一比较）+10；频道是歌手本人或歌手的官方 "- Topic" 频道 +6/+4；带 track 元数据（官方音乐上传）+2；播放量 ≥10 万 +1；
 *  - 时长：以平台给的时长为准（±2s +8，±5s +5，±10s +2，>20s −8）；全被排除时退回按时长最接近（旧行为）。
 * 返回 { best, ranked: [{ entry, score, reasons }] } 或 null（没有条目）。 */
const YT_BAD = /\b(covers?|covered|covering|karaoke|remix|re-?mixed|lyrics?|lyric video|instrumental|inst\b|parody|mashup|reaction|reacts?|sped up|slowed|slow ed|nightcore|8d audio|8d|tribute|in the style of|evolution of music|best of|top tracks|full album|playlist|megamix|medley|chipmunk)\b|翻唱|伴奏|纯音乐|歌词|卡拉ok|ktv|中文字幕/gi
/* YT_BAD 里的版本词 → 版本标记名（versionMarkers 的口径）：目标标题带同一个标记时，这个命中词不算排除理由 */
const YT_BAD_MARK = Object.freeze({ cover: 'cover', covers: 'cover', covered: 'cover', covering: 'cover', karaoke: 'karaoke', remix: 'remix', 're-mixed': 'remix', remixed: 'remix',
  instrumental: 'instrumental', inst: 'instrumental', parody: 'parody', tribute: 'tribute', 'sped up': 'sped up', slowed: 'slowed', 'slow ed': 'slowed',
  nightcore: 'nightcore', '8d': '8d', '8d audio': '8d', 翻唱: '翻唱', 伴奏: '伴奏', 纯音乐: '纯音乐' })
const YT_LIVE = /\blive\b|现场|演唱会|\(live\)|- live/i
const YT_TOPIC = /\s[-–—]\s*topic\s*$/i
export function scoreYtEntries(entries, { title, artist, targetS } = {}) {
  const list = (Array.isArray(entries) ? entries : []).filter((e) => e && e.id)
  if (list.length === 0) return null
  const wantT = normText(title || '')
  const wantA = artistsOf(artist || '')
  const wantMarks = versionMarkers(title || '')
  const wantHas = (m) => wantMarks.strong.includes(m) || wantMarks.weak.includes(m)
  const wantLive = wantHas('live') || wantHas('concert') || wantHas('tour')
  const score = (e) => {
    const name = String(e.title || '')
    const channel = String(e.channel || e.uploader || '')
    const reasons = []
    let s = 0
    /* 命中词说的是目标自己带的版本（歌名本来就叫 "El Dorado (Dubstep Remix)"）→ 不排除；
     * 只要有一个命中词是目标没有的（标题 remix、候选 "Instrumental Remix"）→ 照旧排除 */
    const bad = [...name.matchAll(YT_BAD)].map((m) => m[0]).find((w) => !wantHas(YT_BAD_MARK[w.toLowerCase()] || ''))
    if (bad) { reasons.push('bad:' + bad.toLowerCase()); return { entry: e, score: -100, reasons } }
    if (!wantLive && YT_LIVE.test(name)) { reasons.push('bad:live'); return { entry: e, score: -100, reasons } }
    const nt = normText(name)
    if (wantT && nt.includes(wantT)) s += 10
    else if (wantT && (nt.includes(normText(cleanTitle(title || ''))) )) s += 6
    const nc = normText(channel)
    if (wantA.some((a) => a && nc.includes(a))) { s += 6; reasons.push('artist-channel') }
    if (YT_TOPIC.test(channel.trim())) { s += 4; reasons.push('topic-channel') }
    if (e.track) { s += 2; reasons.push('track-meta') }
    if (Number(e.view_count) >= 100000) s += 1
    if (Number.isFinite(targetS) && targetS > 0) {
      const d = Math.abs(Number(e.duration || 0) - targetS)
      if (d <= 2) s += 8
      else if (d <= 5) s += 5
      else if (d <= 10) s += 2
      else if (d > 20) { s -= 8; reasons.push('duration-off') }
    }
    return { entry: e, score: s, reasons }
  }
  let ranked = list.map(score)
  if (ranked.every((r) => r.score <= -100)) {
    /* 全被排除：退回旧的「按时长最接近」行为，别让用户拿不到音源 */
    ranked = list.map((e) => ({ entry: e, score: -50 - (Number.isFinite(targetS) ? Math.abs(Number(e.duration || 0) - targetS) : 0), reasons: ['fallback-duration'] }))
  }
  ranked.sort((a, b) => b.score - a.score || Number(b.entry.view_count || 0) - Number(a.entry.view_count || 0))
  return { best: ranked[0].entry, ranked }
}

export function createMediaCore({ storage, config = {}, logger } = {}) {
  const warn = (msg) => logger?.warn?.(msg)
  // D1 分发修复：二进制全部经 PATH 探测（config 可覆盖），缺失给中文引导，不硬编码本机路径
  const tools = createToolRunner({ config, logger })
  const run = (name, args, opts) => tools.run(name, args, opts)

  /** 0.8.12：查询变体。YouTube 搜索对「歌手 - 歌名」失手的多是：歌名带版本后缀 / 歌手有多种写法（ヨルシカ vs Yorushika、久石让 vs Joe Hisaishi）/
   *  原查询前 10 条全是翻唱、歌词版。变体按「歌名 歌手 topic」（YouTube 自动生成的发行版频道，带专辑元数据）→「歌名 歌手 audio」的顺序补搜，
   *  结果按 id 去重后一起打分，第一名够好就不再多花请求。 */
  /* 查询词：第一轮原样（歌手全名 + 完整标题）；补搜几轮用「第一位歌手 + 去掉括号补充的歌名」——
   * 多人合写的歌手串（"A / B / C"）和括号里的版本说明（"珊瑚颂(笛子独奏)"）会让 YouTube 搜索跑偏甚至零结果 */
  function buildQueries(artist, title) {
    const a = String(artist || '').trim()
    const t = String(title || '').trim()
    const a1 = (String(a).split(/\s*[\/、，,;；&+]\s*|\s+(?:feat|ft)\.?\s+/i)[0] || a).trim()
    const t1 = cleanTitle(t) || t
    const list = [`${a} - ${t}`]
    if (a && t) {
      list.push(`${t1} ${a1} topic`)
      list.push(`${t1} ${a1} audio`)
      list.push(`${t1} ${a1} official`)
    }
    return list.filter((q) => q.replace(/[\s-]/g, '').length > 0)
  }
  /** 第一名达到这个分数就算"有把握"（歌名对上 10 + 时长 ±5s 5 / 歌手频道 6 …），不再试后面的查询变体 */
  const GOOD_ENOUGH = 15

  /** 多查询 + 打分择优：返回 { ranked, error }。全部查询都失败时 ranked=[]，error=最后一个错误。
   *  timeoutMs / maxQueries 可按调用场景覆盖（在线即时取流用短超时 + 少变体，避免阻塞交互；入库下载沿用默认）。 */
  async function searchCandidates({ artist, title, targetS, hooks = {}, timeoutMs = 90000, maxQueries } = {}) {
    const seen = new Map()
    let error = null
    let ranked = []
    const allQueries = buildQueries(artist, title)
    const queries = Number.isInteger(maxQueries) && maxQueries > 0 ? allQueries.slice(0, maxQueries) : allQueries
    for (const q of queries) {
      if (hooks.aborted?.()) break
      let entries = []
      try {
        const stdout = await run('yt-dlp', ['-J', '--flat-playlist', '--no-warnings', `ytsearch10:${q}`], { timeout: timeoutMs })
        entries = (JSON.parse(stdout).entries ?? []).filter((e) => e && e.id)
      } catch (err) {
        error = err
        continue
      }
      for (const e of entries) if (!seen.has(e.id)) seen.set(e.id, e)
      ranked = scoreYtEntries([...seen.values()], { artist, title, targetS })?.ranked ?? []
      if (ranked[0] && ranked[0].score >= GOOD_ENOUGH) break
    }
    return { ranked, error }
  }

  /** 三十五期：按 YouTube 视频 id 要「音频直链」——试听 30 秒到点时兜底用的整首来源。
   *  格式选择与下载管线一致（140 m4a → 251 opus → best）；只出链接不下载，浏览器 / 代理直接拉流。
   *  失败（没装 yt-dlp / 地区限制 / 会员专享 / 没音频轨）返回 null，调用方自己退回试听。 */
  async function resolveAudioUrl(id, { timeoutMs = 60000 } = {}) {
    const key = String(id || '').trim()
    if (!/^[A-Za-z0-9_-]{1,24}$/.test(key)) return null
    try {
      const stdout = await run('yt-dlp', ['-g', '--no-playlist', '--no-warnings',
        '-f', '140/bestaudio[ext=m4a]/251/bestaudio/best',
        `https://www.youtube.com/watch?v=${key}`], { timeout: timeoutMs })
      const lines = String(stdout).split('\n').map((s) => s.trim()).filter(Boolean)
      const url = lines[lines.length - 1]
      return url && /^https?:\/\//.test(url) ? url : null
    } catch {
      return null
    }
  }

  /** 泛化 pick_candidate（保留旧签名）：ytsearch + scoreYtEntries 打分择优（时长接近 + 歌名/频道对得上 + 排除翻唱/歌词/卡拉OK/加速版）。 */
  async function pickCandidate(query, targetS, meta = {}) {
    const { ranked, error } = await searchCandidates({ artist: meta.artist ?? query, title: meta.title ?? query, targetS })
    if (!ranked.length) throw error ?? new Error('搜索无结果')
    return ranked[0].entry
  }

  async function probeDuration(path) {
    try {
      const stdout = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1', path], { timeout: 30000 })
      const d = Number.parseFloat(stdout.trim())
      return Number.isFinite(d) ? d : null
    } catch {
      return null
    }
  }

  /** 封面下载（node22 全局 fetch，20s 超时）；失败返回 null，不阻塞管线。 */
  async function fetchCover(url, dest) {
    if (!url) return null
    try {
      const resp = await fetch(url, { signal: AbortSignal.timeout(20000) })
      if (!resp.ok) return null
      const buf = Buffer.from(await resp.arrayBuffer())
      if (buf.length <= 1000) return null
      await writeFileAtomic(dest, buf)
      return dest
    } catch {
      return null
    }
  }

  /** 留档交叉比对（D1 修复）：提交的核实 url 必须出现在本机联网核实留档中。
   * 合法路径的留档由核实生产者写入：reco/verify.js（cache/verifications，单对象）、
   * search.js 补全（verifications，数组，经 archiveVerification）。伪造 url 没进过
   * 本机 MB 检索流程 → 无留档 → 拒绝。比对 pathname（recording/xxx 尾段），容忍尾斜杠。 */
  async function archiveHasMatch(item) {
    const v = item.verification
    let want
    try {
      const u = new URL(String(v?.url ?? ''))
      // 比对 pathname（容忍尾斜杠）；带查询串的（网易云 /song?id=x）连查询串一起比，避免同站不同曲互认
      want = u.pathname.replace(/\/+$/, '') + (u.search || '')
    } catch {
      return false
    }
    if (!want) return false
    const candidates = [
      join(storage.dataDir, 'cache', 'verifications', `${archiveKey(item.artist, item.title, false)}.json`),
      join(storage.dataDir, 'verifications', `${archiveKey(item.artist, item.title, true)}.json`),
    ]
    for (const file of candidates) {
      let data
      try {
        data = JSON.parse(await readFile(file, 'utf8'))
      } catch {
        continue
      }
      const records = Array.isArray(data) ? data : [data]
      for (const rec of records) {
        const u = rec?.verification?.url
        if (!u) continue
        try {
          const ru = new URL(u)
          if (ru.pathname.replace(/\/+$/, '') + (ru.search || '') === want) return true
        } catch { /* 坏记录跳过 */ }
      }
    }
    return false
  }

  /** 核实前置校验（async，D1 后含联网留档比对）：source 白名单 + MB https 域名 +
   * 30 天时效 + 留档交叉。返回错误消息或 null。 */
  async function checkVerification(item) {
    const v = item.verification
    if (!v || typeof v !== 'object') return '缺少联网核实记录 verification，禁止下载未经核实的歌曲'
    const source = typeof v.source === 'string' ? v.source.trim().toLowerCase() : ''
    const hosts = TRUSTED_HOSTS[source]
    if (!hosts) {
      return `核实来源 source 不受信任（当前支持 MusicBrainz、网易云音乐、QQ 音乐），禁止下载`
    }
    let url
    try {
      url = new URL(String(v.url ?? ''))
    } catch {
      return '核实记录缺少有效来源链接 url'
    }
    if (url.protocol !== 'https:' || !hosts.includes(url.hostname)) {
      return `核实链接域名必须为该来源官网（${hosts.join(' / ')}，https），禁止下载`
    }
    const ts = typeof v.verifiedAt === 'number' ? v.verifiedAt : Date.parse(v.verifiedAt)
    if (!Number.isFinite(ts)) return '核实记录缺少有效时间 verifiedAt'
    const age = Date.now() - ts
    if (age > VERIFICATION_MAX_AGE_MS) return '核实记录已过期（超过 30 天），请重新核实'
    if (age < -300000) return '核实记录时间在未来，无效'
    if (!(await archiveHasMatch(item))) {
      return '核实记录在本机留档中不存在（未经过本机联网核实），禁止下载'
    }
    return null
  }

  /** 核实记录留档（红线 12）：~/.dsh/dsh-music/verifications/。 */
  async function archiveVerification(item) {
    return archiveVerificationFile(storage.dataDir, item)
  }

  /** 泛化 process：单曲下载到 outDir + 封面标签封装。outDir 参数化供入库/试听共用。
   *  hooks（十九期）：onStage('searching' | 'downloading' | 'muxing') 与 onProgress(0–100) 让行尾图标 / 右下角浮层
   *  实时显示「搜索音源中 / 下载中 42% / 封装中」——进度来自 yt-dlp 的 `[download] 42.3% of …` 行（--progress --newline，安静模式下照常打印）。
   *  hooks.aborted()（十九期·停止）：返回 true 表示用户已停止——搜到源也不下载、被 kill 的那次不重试、不封装，返回 { status:'cancelled' }。 */
  async function processItem(item, outDir, workdir, hooks = {}) {
    const stage = (s) => { try { hooks.onStage?.(s) } catch { /* 回调出错不影响管线 */ } }
    const progress = (p) => { try { hooks.onProgress?.(p) } catch { /* 同上 */ } }
    const aborted = () => { try { return hooks.aborted?.() === true } catch { return false } }
    const CANCELLED = { status: 'cancelled', note: '已停止' }
    const q = `${item.artist} - ${item.title}`
    const stem = sanitize(q)
    const targetS = Number.isFinite(item.durationMs) && item.durationMs > 0 ? item.durationMs / 1000 : null
    for (const ext of ['.m4a', '.opus']) {
      try {
        const st = await stat(join(outDir, stem + ext))
        if (st.size > 10000) return { status: 'skip', note: '文件已存在', file: join(outDir, stem + ext) }
      } catch { /* 不存在 */ }
    }
    stage('searching')
    const { ranked, error: searchError } = await searchCandidates({ artist: item.artist, title: item.title, targetS, hooks: { aborted } })
    if (aborted()) return CANCELLED
    if (!ranked.length) return { status: 'fail', note: searchError ? `搜索失败: ${searchError.message.slice(0, 100)}` : '搜索无结果' }
    const best = ranked[0].entry
    /* 0.8.12：候选顺位。第一名的视频下不动（地区限制 / 会员专享 / 首播）→ 换下一名"够格"的候选（分数 ≥ 0 且与第一名相差 ≤ 6），
     * 最后再回头重试一次第一名（网络抖动）。以前只是把同一个 id 重试两次，命中率低。 */
    const tryList = [best]
    const alt = ranked.find((r, i) => i > 0 && r.entry.id !== best.id && r.score >= 0 && r.score >= ranked[0].score - 6)
    if (alt) tryList.push(alt.entry)
    tryList.push(best)
    let got = null
    let used = best
    let lastPct = -1
    let lastErr = null
    stage('downloading')
    for (let attempt = 0; attempt < tryList.length && !got; attempt++) {
      if (aborted()) return CANCELLED
      const cand = tryList[attempt]
      const base = join(workdir, cand.id)
      try {
        await run('yt-dlp', ['-f', '140/bestaudio[ext=m4a]/251/bestaudio/best',
          '--no-playlist', '--no-warnings', '--quiet', '--progress', '--newline',
          '-o', `${base}.%(ext)s`, `https://www.youtube.com/watch?v=${cand.id}`], { timeout: 240000, onLine: (line) => {
            const m = /^\[download\]\s+([\d.]+)%/.exec(line)
            if (!m) return
            const pct = Math.max(0, Math.min(100, Math.round(Number(m[1]))))
            if (pct !== lastPct) { lastPct = pct; progress(pct) }
          } })
      } catch (err) {
        lastErr = err
        if (aborted()) return CANCELLED
        continue
      }
      const files = await readdir(workdir)
      got = files.find((f) => f.startsWith(`${cand.id}.`) && !f.endsWith('.part')) ?? null
      if (got) used = cand
      lastPct = -1
    }
    if (!got) return aborted() ? CANCELLED : { status: 'fail', note: `下载失败: ${(lastErr ? lastErr.message : '无产物').slice(0, 120)}` }
    if (aborted()) return CANCELLED
    progress(100)
    const src = join(workdir, got)
    const d = await probeDuration(src)
    if (!d) return { status: 'fail', note: '下载文件不可读' }
    stage('muxing')
    const coverUrl = item.coverUrl || used.thumbnails?.[0]?.url || `https://i.ytimg.com/vi/${used.id}/hqdefault.jpg`
    const cover = await fetchCover(coverUrl, join(workdir, `${used.id}.cover.jpg`))
    const isOpus = /\.(opus|webm)$/.test(got)
    const final = join(outDir, stem + (isOpus ? '.opus' : '.m4a'))
    const cmd = ['-y', '-v', 'error', '-i', src]
    if (cover) cmd.push('-i', cover, '-map', '1:v', '-c:v', 'mjpeg', '-disposition:v', 'attached_pic')
    cmd.push('-map', '0:a', '-c:a', 'copy',
      '-metadata', `title=${item.title}`,
      '-metadata', `artist=${item.artist}`,
      '-metadata', `album=${item.album || ''}`,
      final)
    await run('ffmpeg', cmd, { timeout: 60000 })
    const mismatch = targetS !== null && Math.abs(d - targetS) > 20
    return {
      status: mismatch ? 'mismatch' : 'ok',
      note: `dur=${d.toFixed(0)}s${targetS !== null ? ` target=${targetS.toFixed(0)}s` : ''}${used.id !== best.id ? `（候选 ${ranked.findIndex((r) => r.entry.id === used.id) + 1}）` : ''}${cover ? '' : '（无封面）'}`,
      file: final,
    }
  }

  function killAll() {
    tools.killAll()
  }

  return { run, buildQueries, searchCandidates, pickCandidate, resolveAudioUrl, probeDuration, fetchCover, checkVerification, archiveHasMatch, archiveVerification, processItem, killAll }
}

/** Range 流式服务（曲库音频与试听共用）：200/206/416 + HEAD，Accept-Ranges。
 * 调用方已完成路径安全校验；本函数只负责 stat 与传输。 */
export function serveRangeFile(req, res, { filePath, mime, warn, sendError }) {
  const statP = new Promise((resolve, reject) => {
    statCb(filePath, (err, st) => (err ? reject(err) : resolve(st)))
  })
  return statP.then((st) => {
    if (!st.isFile()) throw new Error('not-file')
    const size = st.size
    const range = parseRange(req.headers.range, size)
    const baseHeaders = {
      'Accept-Ranges': 'bytes',
      'Content-Type': mime,
      'Cache-Control': 'private, max-age=600',
    }
    if (range === 'unsatisfiable') {
      res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${size}`, 'Content-Length': 0 })
      return res.end()
    }
    const head = req.method === 'HEAD'
    if (range === null) {
      res.writeHead(200, { ...baseHeaders, 'Content-Length': size })
      if (head) return res.end()
      return streamFile(filePath, 0, size - 1, res, warn)
    }
    const { start, end } = range
    res.writeHead(206, {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Content-Length': end - start + 1,
    })
    if (head) return res.end()
    return streamFile(filePath, start, end, res, warn)
  }).catch(() => sendError(404, '音频文件不存在'))
}

/** 解析单段 Range；无法解析时忽略（按 RFC 返回 200 全量），不可满足返回标记。 */
function parseRange(header, size) {
  if (!header || size === 0) return header && size === 0 ? 'unsatisfiable' : null
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim())
  if (!m) return null
  const [, a, b] = m
  if (a === '' && b === '') return null
  let start
  let end
  if (a === '') {
    const n = Number(b)
    if (n === 0) return 'unsatisfiable'
    start = Math.max(0, size - n)
    end = size - 1
  } else {
    start = Number(a)
    end = b === '' ? size - 1 : Math.min(Number(b), size - 1)
  }
  if (!Number.isFinite(start) || start >= size || start > end) return 'unsatisfiable'
  return { start, end }
}

function streamFile(path, start, end, res, warn) {
  const stream = createReadStream(path, { start, end })
  let closed = false
  const cleanup = () => {
    if (!closed) {
      closed = true
      stream.destroy()
    }
  }
  res.on('close', cleanup)
  stream.on('error', (err) => {
    warn(`dsh-music: 音频流错误 ${path}: ${err.message}`)
    cleanup()
    if (!res.headersSent) {
      res.writeHead(500)
      res.end()
    } else res.destroy()
  })
  stream.on('end', () => {
    closed = true
  })
  stream.pipe(res)
}