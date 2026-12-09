/**
 * 歌单编排（纯函数、无 IO，便于测试）。
 *
 * 把一组候选曲目（已在本地曲库、立即可播）排成一条「有起承转合」的播放序列：
 *  - 开头 leadCount 首放最稳的主打（喜爱分最高的 core 曲目）——参考专辑开头能量更高的观察（Neto 2024）；
 *  - 探索位（affinity='explore'）按 exploreEvery 交错插入，不扎堆在尾部（对应推荐页「探索位扎堆后半段」的问题）；
 *  - 同一歌手不连排、每位歌手上限 maxPerArtist、同一专辑不连排（避免整张专辑连播把歌单变成听专辑）；
 *  - 按目标时长截断（最后一首允许超出），截断时仍优先保证喜爱分高的曲目在前。
 *
 * 候选字段：{ id, artist, title, album?, durationMs?, affinity?: 'core'|'explore', score?: 0..1, reason? }
 * 这是方案 A（曲库内智能歌单）与方案 B（推荐流水线 + 编排层）共用的编排层。
 */

const DAY = 24 * 60 * 60 * 1000

/** 候选喜爱分（0..1）：完播率 + 播放次数（对数饱和）− 跳过率；没听过给中性偏低的起点。 */
export function loveScore({ plays = 0, avgCompletion = 0, skippedRate = 0, liked = false } = {}) {
  const n = Math.max(0, Number(plays) || 0)
  if (n === 0) return liked ? 0.55 : 0.35
  const completion = Math.min(1, Math.max(0, Number(avgCompletion) || 0))
  const skip = Math.min(1, Math.max(0, Number(skippedRate) || 0))
  const playWeight = Math.min(1, Math.log2(1 + n) / Math.log2(1 + 20)) // 20 次饱和
  const score = completion * 0.6 + playWeight * 0.4 - skip * 0.5 + (liked ? 0.15 : 0)
  return Math.min(1, Math.max(0, score))
}

/** 新鲜度（0..1）：越久没听越新鲜；从没听过 = 1；30 天内听过线性衰减。 */
export function freshness(lastPlayedAt, now = Date.now()) {
  const ts = Number(lastPlayedAt)
  if (!ts || !Number.isFinite(ts)) return 1
  const age = Math.max(0, now - ts)
  return Math.min(1, age / (30 * DAY))
}

/** 综合分（0..1）：喜爱为主、新鲜度与喜欢标记为辅。 */
export function scoreCandidate(stats, opts = {}) {
  const love = loveScore(stats)
  const fresh = freshness(stats.lastPlayedAt, opts.now)
  const liked = !!stats.liked
  return Math.min(1, Math.max(0, love * 0.65 + fresh * 0.2 + (liked ? 0.15 : 0)))
}

/** 单曲入选理由（中文、≤ 30 字），用于结果页逐行展示。 */
export function describeCandidate(stats, { matched = [], exploreTag = null, liked = false, now = Date.now() } = {}) {
  const parts = []
  if (matched.length) parts.push('匹配「' + matched.slice(0, 2).join('·') + '」')
  if (liked) parts.push('♥ 你喜欢')
  if (stats.plays > 0) {
    if (stats.skippedRate >= 0.5) parts.push('常跳过')
    else if (stats.avgCompletion >= 0.8) parts.push('常听 · 完播 ' + Math.round(stats.avgCompletion * 100) + '%')
    else parts.push('听过 ' + stats.plays + ' 次')
  } else if (!liked) parts.push('还没听过')
  if (!stats.lastPlayedAt && stats.plays > 0) parts.push('很久没听')
  else if (stats.lastPlayedAt) {
    const days = Math.round((now - stats.lastPlayedAt) / DAY)
    if (days >= 60) parts.push(Math.round(days / 30) + ' 个月没听')
    else if (days >= 7) parts.push(days + ' 天没听')
  }
  if (exploreTag) parts.push('探索 · ' + exploreTag)
  return (parts.length ? parts : ['曲库常备']).slice(0, 3).join(' · ')
}

const norm = (s) => String(s ?? '').trim().toLowerCase()
const same = (a, b) => norm(a) && norm(a) === norm(b)

/**
 * 排序：candidates → { items, totalMs, counts:{core,explore}, dropped, truncated }
 * 规则见文件头。被规则挡下的候选先进 deferred，主循环结束后若时长仍有余量再放宽「同歌手/同专辑连排」补位
 * （每歌手上限不放宽）。
 */
export function orderTracks(candidates, { targetMs = 60 * 60 * 1000, maxPerArtist = 3, leadCount = 2, exploreEvery = 3 } = {}) {
  const byScore = (a, b) => (b.score ?? 0) - (a.score ?? 0)
  const seen = new Set()
  const pool = []
  for (const c of candidates ?? []) {
    if (!c || !c.title) continue
    // 同一首歌（歌手+标题）只保留一条——曲库里同一首歌的两个文件也算重复
    const key = normKeyOf(c) || c.id
    if (seen.has(key)) continue
    seen.add(key)
    pool.push({ ...c, durationMs: Math.max(0, Number(c.durationMs) || 0) })
  }
  const core = pool.filter((c) => c.affinity !== 'explore').sort(byScore)
  // exploreEvery=Infinity（探索比例 0）：探索位整体丢弃
  const explore = (Number.isFinite(exploreEvery) ? pool.filter((c) => c.affinity === 'explore') : []).sort(byScore)
  const out = []
  const perArtist = new Map()
  let totalMs = 0
  let truncated = false

  const artistCount = (c) => perArtist.get(norm(c.artist)) ?? 0
  const blocks = (c, strict) => {
    const last = out[out.length - 1]
    if (artistCount(c) >= maxPerArtist) return true
    if (!strict || !last) return false
    if (same(last.artist, c.artist)) return true
    if (last.album && same(last.album, c.album)) return true
    return false
  }
  const take = (c) => {
    out.push({ ...c, position: out.length })
    perArtist.set(norm(c.artist), artistCount(c) + 1)
    totalMs += c.durationMs
  }
  const firstTakable = (list, strict) => {
    for (let i = 0; i < list.length; i++) if (!blocks(list[i], strict)) return i
    return -1
  }
  const shiftFrom = (list, i) => list.splice(i, 1)[0]

  // 1. 开头主打：core 里分数最高、且互相不同歌手的几首
  while (out.length < leadCount) {
    const i = firstTakable(core, true)
    if (i < 0) break
    take(shiftFrom(core, i))
  }
  // 2. 交错主循环：每 exploreEvery 个位置留一个给探索位（开头主打也计入间隔）
  let sinceExplore = out.length
  const deferred = []
  const limit = Number.isFinite(targetMs) && targetMs > 0 ? targetMs : Infinity
  while (totalMs < limit && (core.length || explore.length)) {
    const wantExplore = explore.length > 0 && sinceExplore >= exploreEvery - 1
    let i = firstTakable(wantExplore ? explore : core, true)
    let picked = null
    if (i >= 0) picked = shiftFrom(wantExplore ? explore : core, i)
    else {
      i = firstTakable(wantExplore ? core : explore, true)
      if (i >= 0) picked = shiftFrom(wantExplore ? core : explore, i)
      else {
        // 两条队列都被「同歌手/同专辑连排」挡住：先攒起来，下一轮再看
        const from = wantExplore && explore.length ? explore : core.length ? core : explore
        if (!from.length) break
        deferred.push(shiftFrom(from, 0))
        // 防止死循环：deferred 也放不进时结束
        if (!core.length && !explore.length) break
        continue
      }
    }
    take(picked)
    sinceExplore = picked.affinity === 'explore' ? 0 : sinceExplore + 1
  }
  truncated = totalMs >= limit && (core.length + explore.length + deferred.length) > 0
  // 3. 时长还有余量：把被挡下的候选放宽连排规则补进来
  if (totalMs < limit && deferred.length) {
    const rest = [...deferred, ...core, ...explore].sort(byScore)
    while (totalMs < limit) {
      const i = firstTakable(rest, false)
      if (i < 0) break
      take(shiftFrom(rest, i))
    }
    truncated = totalMs >= limit && rest.length > 0
  }
  return {
    items: out,
    totalMs,
    counts: { core: out.filter((c) => c.affinity !== 'explore').length, explore: out.filter((c) => c.affinity === 'explore').length },
    dropped: pool.length - out.length,
    truncated,
  }
}

function normKeyOf(c) {
  return `${norm(c.artist)}::${norm(c.title)}`
}

/** 目标时长对应的探索位间隔：exploreRatio=0 → 不插；0.25 → 每 4 位一个；最小 2。 */
export function exploreEveryOf(ratio) {
  const r = Math.min(0.6, Math.max(0, Number(ratio) || 0))
  if (r <= 0) return Infinity
  return Math.max(2, Math.round(1 / r))
}
