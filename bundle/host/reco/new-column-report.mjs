/** 新歌栏诊断：node bundle/host/reco/new-column-report.mjs [--verbose] [--warm] [--cursor=N]
 * 只读真实数据（history.jsonl / library-cache.json / reco-state.json / likes.json / cache/reco/sections-daily.json / onboarding.json），
 * 复现 index.js computeNewColumn 的画像 + 三级放宽 + 逐首核实，但全部调用真实的 discover / verifier（0.8.8 起带 stats 计数），
 * 逐来源统计：各标签候选池大小 → 原始曲目 → 各过滤原因 → 候选 → 核实通过/失败（按构造 vs 文本检索）。
 * 默认把 cache/reco + cache/verifications 复制到临时目录（不碰真实缓存、不改 reco-state）；
 * --warm 直接用真实数据目录（只写 MB 缓存与核实记录，都是宿主本来会写的东西，给下一批预热）。 */
import { readFile, readdir, copyFile, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { createDiscover, orderTags, NEW_RELEASE_DAYS, NEW_RELEASE_FALLBACK_DAYS, NEW_SOURCE_BUDGET_MS } from './discover.js'
import { createVerifier } from './verify.js'
import { createNetease } from '../providers/netease.js'
import { detectLanguage } from './diversity.js'
import { topArtists, normKey } from './quota.js'

const dataDir = join(homedir(), '.dsh', 'dsh-music')
const readJson = async (f, fb) => { try { return JSON.parse(await readFile(f, 'utf8')) } catch { return fb } }
const args = process.argv.slice(2)
const VERBOSE = args.includes('--verbose')
const WARM = args.includes('--warm')
const CURSOR = Number((args.find((a) => a.startsWith('--cursor=')) ?? '').split('=')[1])
const RECENT_NEW_MAX = 60
const NEW_COLUMN_MIN_CANDS = 12

const fmtObj = (o) => Object.entries(o ?? {}).map(([k, v]) => `${k}:${v}`).join(' ') || '-'

const main = async () => {
  const histText = await readFile(join(dataDir, 'history.jsonl'), 'utf8').catch(() => '')
  const events = histText.split('\n').filter((l) => l.trim()).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean).reverse()
  const libCache = await readJson(join(dataDir, 'library-cache.json'), { entries: {} })
  const tracks = Object.entries(libCache.entries ?? {}).map(([id, m]) => ({ id, artist: m.artist, title: m.title }))
  const state = await readJson(join(dataDir, 'reco-state.json'), {})
  const likes = await readJson(join(dataDir, 'likes.json'), { dislikes: [] })
  const daily = await readJson(join(dataDir, 'cache', 'reco', 'sections-daily.json'), null)
  const onboarding = await readJson(join(dataDir, 'onboarding.json'), {})

  // ---- 存储目录：默认临时复制真实缓存；--warm 用真实目录 ----
  const storage = { dataDir }
  if (!WARM) {
    const tmp = join('/tmp', `reco-newcol-${Date.now()}`)
    storage.dataDir = tmp
    for (const sub of ['cache/reco', 'cache/verifications']) {
      await mkdir(join(tmp, sub), { recursive: true })
      for (const f of await readdir(join(dataDir, sub)).catch(() => [])) {
        await copyFile(join(dataDir, sub, f), join(tmp, sub, f)).catch(() => {})
      }
    }
  }
  let requests = 0
  const origFetch = globalThis.fetch
  globalThis.fetch = (...a) => { requests++; return origFetch(...a) }
  const warn = (m) => { if (VERBOSE) console.log('  warn:', m) }
  const discover = createDiscover({ storage, logger: { warn } })
  const verifier = createVerifier({ storage, logger: { warn } })

  try {
    // ---- 画像（与 index.js buildProfile 同逻辑）----
    const flat = (r) => ({ artist: r.artist ?? r.meta?.artist, title: r.title ?? r.meta?.title })
    const artistWeight = new Map()
    for (const t of topArtists(events)) { if (t.artist !== '未知歌手') artistWeight.set(t.artist, t.score) }
    for (const r of tracks) { const { artist } = flat(r); if (!artist || artist === '未知歌手') continue; artistWeight.set(artist, (artistWeight.get(artist) ?? 0) + 0.15) }
    const seedArtists = [...artistWeight.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([a]) => a)
    const languages = new Set()
    for (const r of tracks) languages.add(detectLanguage(`${flat(r).artist} ${flat(r).title}`))
    for (const e of events.slice(0, 100)) languages.add(detectLanguage(`${e.artist} ${e.title}`))
    const genres = new Set()
    for (const name of seedArtists.slice(0, 2)) { const a = await discover.findArtist(name); for (const tag of a?.tags ?? []) genres.add(tag) }
    const profile = { genres: [...genres], languages: [...languages], eras: [] }
    const ranked = [...artistWeight.entries()].sort((a, b) => b[1] - a[1]).map(([artist]) => artist)
    // 0.8.8 华语补位：与 index.js 一致——种子之外的全部曲库歌手按权重；华语亲和（曲库中文占比 ≥30%）时中文歌手排前、非中文接前 8 位
    let libraryArtists = ranked.slice(seedArtists.length)
    const cjkRe = /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/
    const cjkShare = tracks.length ? tracks.filter((r) => cjkRe.test(String(flat(r).artist ?? ''))).length / tracks.length : 0
    if (cjkShare >= 0.3) libraryArtists = [...libraryArtists.filter((a) => cjkRe.test(String(a))), ...libraryArtists.filter((a) => !cjkRe.test(String(a))).slice(0, 8)]
    console.log(`曲库中文占比 ${(cjkShare * 100).toFixed(0)}% → 补充歌手顺序(前 16): ${libraryArtists.slice(0, 16).join(' / ')}`)
    const libraryTags = new Set()
    for (const name of libraryArtists) { const a = await discover.findArtist(name); for (const tag of a?.tags ?? []) if (!genres.has(tag)) libraryTags.add(tag) }
    const normGenre = (g) => String(g ?? '').trim().toLowerCase() // 与 index.js computeNewColumn 同算法：明确口味在前，其余 orderTags
    const tasteGenres = [...new Set([
      ...(onboarding?.taste?.genres ?? []).map(normGenre).filter(Boolean),
      ...orderTags([...profile.genres, ...libraryTags].map(normGenre).filter(Boolean)),
    ])].slice(0, 8)
    const libraryKeys = new Set(tracks.map((r) => { const { artist, title } = flat(r); return normKey(artist, title) }))
    const recentKeys = new Set(events.slice(0, 40).map((e) => normKey(e.artist, e.title)))
    const dislikes = Array.isArray(likes.dislikes) ? likes.dislikes : []
    const disliked = { keys: new Set(dislikes.map((d) => normKey(d.artist, d.title))), artists: new Set(dislikes.map((d) => String(d.artist ?? '').trim().toLowerCase())) }

    const todayItems = daily?.today?.items ?? []
    const currentItems = daily?.new?.items ?? []
    const cursor = Number.isFinite(CURSOR) && CURSOR > 0 ? CURSOR : (Number(state.cursors?.new) || 0)
    const base = new Set([...(state.recentRecommended ?? []), ...todayItems.map((i) => normKey(i.artist, i.title))])
    const recentNew = (state.recentNew ?? []).slice(-RECENT_NEW_MAX)
    const current = currentItems.map((i) => normKey(i.artist, i.title)).filter(Boolean)
    const tiers = [[...base, ...recentNew, ...current], [...base, ...current], [...base]]

    console.log(`数据: 曲库 ${tracks.length} 首 | 历史 ${events.length} 条 | 当日快照 new=${currentItems.length} | cursor=${cursor} | 偏好标签 ${tasteGenres.length} 个`)
    console.log(`种子: ${seedArtists.join(' / ')}`)
    console.log(`曲库补充歌手: ${libraryArtists.join(' / ') || '-'}`)
    console.log(`流派标签（新歌栏）: ${tasteGenres.join(' / ') || '-'}`)
    console.log(`排除基数: base=${base.size} recentNew=${recentNew.length} current=${current.length} | 不喜欢 ${dislikes.length}`)
    console.log(`存储: ${WARM ? '真实目录（--warm）' : '临时副本'} | 预算 ${NEW_SOURCE_BUDGET_MS / 1000}s | 窗口 ${NEW_RELEASE_DAYS}d → 不足放宽 ${NEW_RELEASE_FALLBACK_DAYS}d`)

    let newCands = []
    let used = new Set(tiers[0])
    let stats = null
    for (const [i, keys] of tiers.entries()) {
      const exclude = new Set(keys)
      const s = {}
      requests = 0
      const cands = (await discover.buildNewCandidates({
        tracks, seedArtists, extraSeedArtists: libraryArtists, libraryKeys, recentKeys,
        extraKeys: exclude, tasteGenres, dislikedKeys: disliked.keys, dislikedArtists: disliked.artists, limit: 20, cursor, stats: s,
      })).filter((c) => !disliked.keys.has(normKey(c.artist, c.title)))
      console.log(`\n[放宽第 ${i + 1} 级] 候选 ${cands.length} 首 | 原始曲目 ${Object.values(s.raw ?? {}).reduce((a, b) => a + b, 0)} | MB 请求 ${requests} | 耗时 ${(s.elapsedMs / 1000).toFixed(1)}s${s.overBudget ? ' (超预算截断)' : ''}`)
      console.log(`  原始曲目按来源: ${fmtObj(s.raw)}`)
      console.log(`  入选按来源:     ${fmtObj(s.admitted)}`)
      console.log(`  丢弃按原因:     ${fmtObj(s.dropped)}`)
      console.log(`  标签候选池:     ${fmtObj(s.tagPool)}`)
      if (s.freshLibrary) console.log(`  曲库歌手近一年有新发行: ${s.freshLibrary.length ? s.freshLibrary.join(' | ') : '无'}`)
      if (VERBOSE) for (const c of cands) console.log(`    · ${c.releaseDate} ${c.artist} - ${c.title} 《${c.album ?? '?'}》${c.recordingMbid ? '' : ' [无MBID→文本核实]'}`)
      if (cands.length > newCands.length) { newCands = cands; used = exclude; stats = s }
      if (cands.length >= NEW_COLUMN_MIN_CANDS) break
    }

    // ---- 核实（与 verifyToItems 同逻辑：有 MBID 走 verifyRecording）----
    console.log(`\n核实 ${newCands.length} 首候选:`)
    const t0 = Date.now()
    requests = 0
    const items = []
    const failed = []
    for (const c of newCands) {
      if (items.length >= 20) break
      const key = normKey(c.artist, c.title)
      if (!key || used.has(key)) continue
      const byMbid = Boolean(c.recordingMbid) && typeof verifier.verifyRecording === 'function'
      const v = byMbid
        ? await verifier.verifyRecording({ artist: c.artist, title: c.title, durationMs: c.durationMs, mbid: c.recordingMbid, album: c.album, releaseGroupIds: c.releaseGroupIds })
        : await verifier.verify({ artist: c.artist, title: c.title, durationMs: c.durationMs })
      if (!v) { failed.push(`${c.artist} - ${c.title}`); continue }
      used.add(key)
      items.push({ artist: c.artist, title: c.title, releaseDate: c.releaseDate, byMbid, album: c.album })
    }
    console.log(`  通过 ${items.length} / ${newCands.length} | 按构造 ${items.filter((i) => i.byMbid).length} · 文本检索 ${items.filter((i) => !i.byMbid).length} | 失败 ${failed.length} | MB 请求 ${requests} | 耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`)
    for (const f of failed) console.log(`  ✗ ${f}`)
    console.log('\n新歌栏结果（最新在前）:')
    for (const [i, it] of items.entries()) console.log(`  ${String(i + 1).padStart(2)}. ${it.releaseDate}  ${it.artist} - ${it.title}${it.album ? ` 《${it.album}》` : ''}`)
    const byDate = items.reduce((m, i) => { const k = String(i.releaseDate ?? '').slice(0, 7); m[k] = (m[k] ?? 0) + 1; return m }, {})
    console.log(`按发行月份: ${fmtObj(byDate)}`)
    if (newCands.length && items.length < 20) console.log(`\n提示: 候选 ${newCands.length} / 核实后 ${items.length}，离 20 首还差 ${20 - items.length} 首——候选池受 MB 近半年发行量限制（各标签候选池见上）。`)

    // ---- 0.8.8 华语补位：网易云新歌榜（华语来源，index.js chartItems 同口径预览）----
    if (!args.includes('--no-chart')) {
      requests = 0
      const cjk = /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/
      const netease = createNetease({})
      const t1 = Date.now()
      let chart = []
      try { chart = await netease.newReleases({ limit: 100 }) } catch (err) { console.log(`\n新歌榜获取失败: ${err.message}`) }
      const yearAgo = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10)
      const cjkSongs = chart.filter((x) => cjk.test(x.artist) || cjk.test(x.title))
      const dated = cjkSongs.filter((x) => x.releaseDate && x.releaseDate >= yearAgo)
      const excluded = new Set([...used, ...items.map((i) => normKey(i.artist, i.title))])
      const picked = []
      const albumCount = new Map()
      for (const x of dated) {
        const k = normKey(x.artist, x.title); const bk = normKey(x.artist, x.title.replace(/[（(].*?[)）]/g, ''))
        if (excluded.has(k) || excluded.has(bk) || libraryKeys.has(k) || libraryKeys.has(bk)) continue
        const ak = x.album ? normKey(x.artist, x.album) : null
        if (ak && (albumCount.get(ak) ?? 0) >= 2) continue
        if (ak) albumCount.set(ak, (albumCount.get(ak) ?? 0) + 1)
        picked.push(x)
      }
      console.log(`\n网易云新歌榜: 榜单 ${chart.length} 首 | 中文歌手/标题 ${cjkSongs.length} | 近一年有发行日 ${dated.length} | 排除已推/曲库/专辑上限后 ${picked.length} | 请求 ${requests} | 耗时 ${((Date.now() - t1) / 1000).toFixed(1)}s`)
      const hist = picked.reduce((m, x) => { const k = String(x.releaseDate).slice(0, 7); m[k] = (m[k] ?? 0) + 1; return m }, {})
      console.log(`  按发行月份: ${fmtObj(hist)}`)
      for (const [i, x] of picked.slice(0, 12).entries()) console.log(`  ${String(i + 1).padStart(2)}. ${x.releaseDate}  ${x.artist} - ${x.title}${x.album ? ` 《${x.album}》` : ''}`)
    }
  } finally {
    globalThis.fetch = origFetch
    if (!WARM) await rm(storage.dataDir, { recursive: true, force: true }).catch(() => {})
  }
}

main().catch((err) => { console.error(err); process.exit(1) })
