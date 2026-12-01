/** 十三期：导入曲目的音源后台扫描；十七期起匹配逻辑收口到 match.js（查询链 + 偏好原版的评分 + 核实留档）。
 * 导入只标 ♥（不下载）。这里在后台逐首用 MusicBrainz 匹配（复用 match.js：命中即核实 + 留档），
 * 把最佳已核实候选写进 likes.json 条目的 source 字段：
 *   source: { status: 'found' | 'none', checkedAt, query, level, hit: { artist, title, album, durationMs, verification }, candidates, v }
 * 前端据此把行尾「入库」换成实心圆入库图标（纯图标、同宽对齐）；点歌 / 点入库直接用 hit，不再当场搜索（也就不会"没找到"）。
 * 约束：串行、跟随 reco/mb.js 的全局限速（≤1 req/s）；found 不再扫；none 7 天内不重扫（可 force）。
 * 后台只走查询链前几级（deep=false），浅链一个候选都没有时才走 deep 级（deepOnMiss，与一键入库一致）；用户当场点「入库」走完整链路并弹候选让用户确认。 */
import { createMatch, rankCandidates } from './match.js'
import { archiveVerificationFile } from './media-core.js'
import { normText, cleanTitle, artistsOf } from './match-text.js'

export { normText, cleanTitle, artistsOf }
export { SCAN_VERSION } from './match.js'
import { SCAN_VERSION } from './match.js'

const NONE_TTL_MS = 7 * 24 * 3600 * 1000
const GAP_MS = 400
const MAX_QUEUE = 5000
const RETRY_MS = 2 * 60 * 1000
/** 连续这么多首联网失败才停摆（单首超时只换下一首） */
const MAX_CONSECUTIVE_FAILS = 3

/** 兼容入口：从联网候选里挑最像的一首（规则见 match.js rankCandidates）。 */
export function pickHit(item, remote = []) {
  return rankCandidates(item, remote).hit
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function createSourceScan({ likes, matcher, logger, storage, platform = null, now = () => Date.now(), gapMs = GAP_MS }) {
  const warn = (msg) => logger?.warn?.(msg)
  const match = matcher || createMatch({ storage, likes, logger, now })
  const queue = []
  const queued = new Set()
  const state = { running: false, pending: 0, done: 0, found: 0, error: null, startedAt: null, finishedAt: null }
  let disposed = false
  let retryTimer = null

  function status() {
    return { ...state, pending: queue.length }
  }

  /** 把 key 排进扫描队列（去重；超过上限的先丢弃，下一轮 scheduleMissing 会补上）。 */
  function schedule(keys) {
    if (disposed) return 0
    for (const key of Array.isArray(keys) ? keys : []) {
      if (queued.has(key) || queue.length >= MAX_QUEUE) continue
      queued.add(key)
      queue.push(key)
    }
    state.pending = queue.length
    pump()
    return queue.length
  }

  /** 所有还没入库的喜欢条目（found 的由 scanKey 跳过；none 的按 TTL 跳过）。 */
  async function scheduleMissing({ force = false } = {}) {
    const keys = await likes.missingKeys()
    if (force) state.force = true
    return schedule(keys)
  }

  async function scanKey(key) {
    const item = await likes.get(key)
    if (!item) return true
    if (await likes.inLibrary(key)) return true
    const prev = item.source
    if (prev && prev.status === 'found' && prev.hit && prev.v === SCAN_VERSION) return true
    /* none 的负缓存同样只信当前版本的：旧版本匹配器留下的 none（daa77e4 只给 found 加了版本校验）在 7 天 TTL 内一直被跳过，
     * 升级到 v3 后这些歌从未被重新核实——一键入库时成片显示"未找到"。 */
    /* 0.8.12 平台核实层（与 ingest 同口径）：MB 没收录但来自网易云 / QQ 导入的，到自己平台的歌曲页核实留档，写回 source.level='platform'，
     * 行尾「入库」随即变成实心图标。放在 MB 负缓存之前——这是另一条独立的证据链。 */
    if (platform && typeof platform.verify === 'function' && platform.canVerify(item)) {
      let r = null
      try { r = await platform.verify(item) } catch (err) { warn(`dsh-music: 平台核实出错: ${err.message}`) }
      if (r && r.hit && r.hit.verification) {
        if (storage && storage.dataDir) { try { await archiveVerificationFile(storage.dataDir, r.hit) } catch (err) { warn(`dsh-music: 平台核实留档失败: ${err.message}`) } }
        try { await likes.setSource(key, { status: 'found', checkedAt: now(), query: null, level: 'platform', hit: r.hit, candidates: [], v: SCAN_VERSION }) } catch { /* 写不回也不影响 */ }
        state.done += 1
        state.found += 1
        return true
      }
    }
    if (!state.force && prev && prev.status === 'none' && prev.v === SCAN_VERSION && now() - (Number(prev.checkedAt) || 0) < NONE_TTL_MS) return true
    let res
    try {
      // 匹配 + 写回 source 都在 match.js 里做（与当场点「入库」同一套规则、同一份留档）
      // deep=false 走浅链；deepOnMiss：浅链一个候选都没有时再走 deep 级 —— 与一键入库保持一致，否则这里写回的 none 会让入库把这首歌当「最近已核实」跳过 7 天
      res = await match.match(item, { deep: false, deepOnMiss: true, key })
    } catch (err) {
      // 联网失败：记下文案，由 pump 决定是换下一首继续还是本轮停摆（见 MAX_CONSECUTIVE_FAILS）
      state.error = err.message
      return false
    }
    state.done += 1
    if (res && res.hit) state.found += 1
    return true
  }

  let pumping = null
  function pump() {
    if (pumping || disposed) return pumping
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null }
    if (!queue.length) return null
    pumping = (async () => {
      state.running = true
      state.error = null
      state.startedAt = now()
      state.finishedAt = null
      try {
        let fails = 0
        while (queue.length && !disposed) {
          const key = queue.shift()
          queued.delete(key)
          const ok = await scanKey(key)
          if (ok) { fails = 0; state.error = null }
          else {
            // MusicBrainz 间歇抽风（超时/503）不该让整轮停摆：失败的 key 排到队尾，换下一首继续；
            // 连续几首都不通才认为是真的断了 → key 放回队首、本轮停摆、RETRY_MS 后再来
            fails += 1
            if (fails >= MAX_CONSECUTIVE_FAILS) { queue.unshift(key); queued.add(key); break }
            queue.push(key)
            queued.add(key)
          }
          await sleep(gapMs)
        }
      } catch (err) {
        warn(`dsh-music: 音源后台扫描出错: ${err.message}`)
        state.error = err.message
      } finally {
        state.running = false
        state.finishedAt = now()
        state.pending = queue.length
        state.force = false
        pumping = null
        // 联网失败停摆：队列里还有货 → 稍后自动重试（期间 schedule 也会立刻唤起）
        if (queue.length && !disposed && !retryTimer) retryTimer = setTimeout(() => { retryTimer = null; pump() }, RETRY_MS)
        if (retryTimer && retryTimer.unref) retryTimer.unref()
      }
    })()
    return pumping
  }

  function dispose() {
    disposed = true
    queue.length = 0
    queued.clear()
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null }
  }

  return { schedule, scheduleMissing, status, scanKey, dispose }
}
