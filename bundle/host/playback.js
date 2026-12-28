/** 播放状态服务：由 Client 播放器上报；S3 收听历史据此落盘。
 * 不驱动播放（播放由 Client HTMLAudioElement 单例负责），只持有/校验状态。
 * S1-003：注入 validateTrack 后，trackId 与 queue 元素必须存在于曲库索引；
 * 例外只有 queueFull 里带行内条目的在线 / 试听 id（没入库但知道怎么放），这样「下一首」才点得准（§3.9）。
 * 二期批1：mode 三态（single/sequential/shuffle）+ nextTrack 下一曲决策。
 * §3.2 重启续播：注入 persist 后状态落 <dataDir>/playback.json（原子写 + .bak），启动时读回来
 * （ready() 等恢复做完）；另收一份「队列整份」queueFull——库里的记 id，没入库的在线 / 试听条目记行内对象，
 * 重开之后播放器据此把队列和位置摆回去（不自动出声）。 */
const STATUSES = new Set(['playing', 'paused', 'stopped'])
const REPEATS = new Set(['off', 'all', 'one'])
const MODES = new Set(['single', 'sequential', 'shuffle'])
const MAX_ID = 512
const MAX_TEXT = 500
const MAX_URL = 2048
export const MAX_QUEUE = 500

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

/** 行内条目里的一段文本：字符串就截到上限，别的类型当没有。 */
function text(v, max = MAX_TEXT) {
  return typeof v === 'string' ? v.slice(0, max) : undefined
}

/** 行内条目的地址：音频只认本站 /dsh-music/ 开头的相对路径（//example 这种协议相对地址不算）；封面另收 http(s)。 */
function mediaUrl(v, localOnly) {
  if (typeof v !== 'string' || v.length === 0) return undefined
  if (v.startsWith('/dsh-music/')) return v.slice(0, MAX_URL)
  if (!localOnly && (v.startsWith('https://') || v.startsWith('http://'))) return v.slice(0, MAX_URL)
  return undefined
}

/** 队列整份里的一条：曲目 id 字符串，或带 id 的行内对象（只留白名单字段）。不合法 → null。 */
function cleanEntry(entry) {
  if (typeof entry === 'string') return entry && entry.length <= MAX_ID ? entry : null
  if (!isPlainObject(entry) || typeof entry.id !== 'string' || !entry.id || entry.id.length > MAX_ID) return null
  const out = { id: entry.id }
  for (const key of ['title', 'artist', 'album']) {
    const v = text(entry[key])
    if (v !== undefined) out[key] = v
  }
  for (const key of ['audioUrl', 'coverUrl']) {
    const v = mediaUrl(entry[key], key === 'audioUrl')
    if (v !== undefined) out[key] = v
  }
  for (const [key, max] of [['duration', 24 * 3600 * 7], ['clipStartMs', 24 * 3600 * 1000]]) {
    const n = Number(entry[key])
    if (entry[key] !== null && entry[key] !== undefined && entry[key] !== '' && Number.isFinite(n) && n >= 0 && n <= max) out[key] = n
  }
  if (typeof entry.preview === 'boolean') out.preview = entry.preview
  return out
}

function cleanQueueFull(value, strict) {
  if (!Array.isArray(value)) {
    if (strict) throw new Error('queueFull 必须是数组')
    return undefined
  }
  if (value.length > MAX_QUEUE) {
    if (strict) throw new Error(`队列最多 ${MAX_QUEUE} 条`)
    return undefined
  }
  const out = []
  for (const item of value) {
    /* 行内条目的字段类型不对 = 上报写错了，当场报错；地址前缀不对只是不收这一项 */
    if (strict && isPlainObject(item)) {
      if (item.audioUrl !== undefined && typeof item.audioUrl !== 'string') throw new Error('audioUrl 必须是字符串')
      if (item.coverUrl !== undefined && typeof item.coverUrl !== 'string') throw new Error('coverUrl 必须是字符串')
    }
    const entry = cleanEntry(item)
    if (entry === null) {
      if (strict) throw new Error('queueFull 的条目必须是曲目 id 字符串或带 id 的对象')
      continue
    }
    out.push(entry)
  }
  return out
}

function cleanIndex(value, strict) {
  if (!Number.isInteger(value) || value < -1) {
    if (strict) throw new Error('queueIndex 必须是不小于 -1 的整数')
    return undefined
  }
  return value
}

/** 存档 → 恢复用的 patch：逐项过一遍，非法的字段直接不要（存档是磁盘上的东西，不保证还是自己写的样子）。 */
function restorePatch(saved) {
  if (!isPlainObject(saved)) return null
  const patch = {}
  if (typeof saved.trackId === 'string' && saved.trackId) patch.trackId = saved.trackId.slice(0, MAX_ID)
  for (const key of ['position', 'duration']) {
    const n = Number(saved[key])
    if (saved[key] !== null && saved[key] !== undefined && saved[key] !== '' && Number.isFinite(n) && n >= 0) patch[key] = n
  }
  {
    const v = Number(saved.volume)
    if (Number.isFinite(v) && v >= 0 && v <= 1) patch.volume = v
  }
  if (Array.isArray(saved.queue)) patch.queue = saved.queue.filter((id) => typeof id === 'string' && id)
  if (typeof saved.shuffle === 'boolean') patch.shuffle = saved.shuffle
  if (REPEATS.has(saved.repeat)) patch.repeat = saved.repeat
  if (MODES.has(saved.mode)) patch.mode = saved.mode
  const full = cleanQueueFull(saved.queueFull, false)
  if (full) patch.queueFull = full
  const index = cleanIndex(saved.queueIndex, false)
  if (index !== undefined) patch.queueIndex = index
  return patch
}

export function createPlayback({ validateTrack, persist, debounceMs = 1500 } = {}) {
  let state = {
    trackId: null,
    status: 'stopped',
    position: 0,
    duration: null,
    volume: 1,
    queue: [],
    shuffle: false,
    repeat: 'off',
    mode: 'sequential',
    queueFull: [],
    queueIndex: -1,
    updatedAt: 0,
  }
  const listeners = new Set()
  /* 仅内存持有的即时正在播放元信息（含未入库在线曲目、当前专注态与声场）：供 music_context 即时感知，不写 playback.json */
  let liveMeta = null
  function cleanLiveMeta(v) {
    if (!isPlainObject(v)) return null
    const id = text(v.id, MAX_ID)
    const title = text(v.title, 240)
    const artist = text(v.artist, 240)
    if (!id && !title) return null
    const dur = Number(v.duration)
    return {
      id: id || null,
      title: title || '',
      artist: artist || '',
      album: text(v.album, 240) || '',
      duration: Number.isFinite(dur) && dur >= 0 ? dur : null,
      coverUrl: mediaUrl(v.coverUrl, false) || null,
      onlineSource: text(v.onlineSource, 64) || null,
      focusMode: typeof v.focusMode === 'boolean' ? v.focusMode : undefined,
      ambience: text(v.ambience, 32) || undefined,
    }
  }
  /* §3.2：落盘防抖 + 启动恢复。dirty 管「有没有一次写还欠着」；readyPromise 在恢复做完后落定。 */
  let saveTimer = null
  let dirty = false
  let writing = null
  const readyPromise = persist ? applySaved() : Promise.resolve()
  async function applySaved() {
    let saved = null
    try { saved = await persist.load() } catch { /* 读不到 = 没有存档 */ }
    /* 等存档的时候窗口已经报上来了：以窗口为准，存档作废 */
    if (state.updatedAt !== 0) return
    const patch = restorePatch(saved)
    if (!patch) return
    /* 重启后没有声音：有歌就记成 paused；位置已经贴到片尾的（存的是「放完了」那一拍）从头听 */
    const hasTrack = !!patch.trackId || (patch.queueFull && patch.queueFull.length > 0)
    /* 下标对不上整份（存档缺了 / 被改过）→ 用 trackId 在整份里找回来；再找不到就指第一首 */
    if (patch.queueFull && patch.queueFull.length > 0) {
      const idOf = (e) => (typeof e === 'string' ? e : e.id)
      let idx = patch.queueIndex
      if (!(Number.isInteger(idx) && idx >= 0 && idx < patch.queueFull.length)) {
        idx = patch.trackId ? patch.queueFull.findIndex((e) => idOf(e) === patch.trackId) : -1
        if (idx < 0) idx = 0
      }
      patch.queueIndex = idx
    }
    patch.status = hasTrack ? 'paused' : 'stopped'
    if (patch.duration > 0 && patch.position >= patch.duration - 1) patch.position = 0
    const next = { ...state }
    for (const key of ['trackId', 'status', 'position', 'duration', 'volume', 'queue', 'shuffle', 'repeat', 'mode', 'queueFull', 'queueIndex']) {
      if (key in patch) next[key] = patch[key]
    }
    /* 恢复不校验曲库里还有没有这首歌（首扫多半还没完）：不在了的由播放器恢复时跳过 */
    next.updatedAt = Number(saved.updatedAt) > 0 ? Number(saved.updatedAt) : 0
    state = next
  }
  function save() {
    saveTimer = null
    if (!dirty || !persist) return Promise.resolve()
    dirty = false
    const snapshot = get()
    writing = Promise.resolve()
      .then(() => persist.save(snapshot))
      .catch(() => { /* 落盘失败不影响播放；下一拍上报会再试 */ })
    return writing
  }
  function scheduleSave() {
    if (!persist) return
    dirty = true
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(save, debounceMs)
    if (saveTimer.unref) saveTimer.unref()
  }
  /** 把欠着的那一次落盘立刻写掉（停用时调）。返回写完的 promise。 */
  function flush() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null }
    if (dirty) return save()
    return writing || Promise.resolve()
  }
  /** §4.2：回到「什么都没播过」（清「缓存」用——存档跟着缓存一起走）。
   * 只动内存、不落盘：欠着的那次写直接作废，免得把刚删掉的文件写回来。之后窗口的下一拍上报照常生效。 */
  function reset() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null }
    dirty = false
    state = {
      trackId: null,
      status: 'stopped',
      position: 0,
      duration: null,
      volume: 1,
      queue: [],
      shuffle: false,
      repeat: 'off',
      mode: 'sequential',
      queueFull: [],
      queueIndex: -1,
      updatedAt: 0,
    }
    shufflePlayed = new Set()
    shuffleQueueKey = null
    shuffleLast = null
    liveMeta = null
    for (const fn of listeners) {
      try {
        fn(get())
      } catch {
        /* 监听者异常不影响状态服务 */
      }
    }
    return get()
  }
  let shufflePlayed = new Set()
  let shuffleQueueKey = null
  let shuffleLast = null

  function get() {
    return { ...state, queue: [...state.queue], queueFull: state.queueFull.map((x) => (typeof x === 'string' ? x : { ...x })) }
  }

  /** 合并一次上报；字段非法时抛中文错误，路由转为 400。 */
  function report(patch = {}) {
    const next = { ...state }
    if ('trackId' in patch) {
      next.trackId = typeof patch.trackId === 'string' && patch.trackId ? patch.trackId : null
      if (next.trackId !== null && validateTrack && !validateTrack(next.trackId)) {
        throw new Error('trackId 不存在于曲库')
      }
    }
    if ('status' in patch) {
      if (!STATUSES.has(patch.status)) throw new Error('status 必须是 playing/paused/stopped')
      next.status = patch.status
    }
    if ('position' in patch) {
      const p = Number(patch.position)
      if (!Number.isFinite(p) || p < 0) throw new Error('position 必须是非负数字（秒）')
      next.position = p
    }
    if ('duration' in patch) {
      const d = patch.duration === null ? null : Number(patch.duration)
      if (d !== null && (!Number.isFinite(d) || d < 0)) throw new Error('duration 必须是 null 或非负数字（秒）')
      next.duration = d
    }
    if ('volume' in patch) {
      const v = Number(patch.volume)
      if (!Number.isFinite(v) || v < 0 || v > 1) throw new Error('volume 必须在 0~1 之间')
      next.volume = v
    }
    if ('queue' in patch) {
      if (!Array.isArray(patch.queue) || patch.queue.some((x) => typeof x !== 'string')) {
        throw new Error('queue 必须是曲目 id 字符串数组')
      }
      /* 库里的 id 必须在曲库（S1-003）；没入库的在线 / 试听条目只要整份队列里有它的行内条目（带怎么放）就收——
       * 队列混着在线歌时，「下一首」才点得准（§3.9）。这次没带整份就按状态里已有的那份来认。 */
      const full = 'queueFull' in patch ? patch.queueFull : state.queueFull
      const described = new Set((Array.isArray(full) ? full : []).filter((x) => x && typeof x === 'object' && typeof x.id === 'string').map((x) => x.id))
      if (validateTrack && patch.queue.some((id) => !described.has(id) && !validateTrack(id))) {
        throw new Error('queue 含不存在于曲库的 trackId')
      }
      next.queue = [...patch.queue]
    }
    if ('queueFull' in patch) next.queueFull = cleanQueueFull(patch.queueFull, true)
    if ('queueIndex' in patch) next.queueIndex = cleanIndex(patch.queueIndex, true)
    if ('mode' in patch) {
      if (!MODES.has(patch.mode)) throw new Error('mode 必须是 single/sequential/shuffle')
      next.mode = patch.mode
      // 与旧字段保持同步，老上报路径不破坏
      next.shuffle = patch.mode === 'shuffle'
      next.repeat = patch.mode === 'single' ? 'one' : 'off'
    }
    if ('shuffle' in patch) next.shuffle = Boolean(patch.shuffle)
    if ('repeat' in patch) {
      if (!REPEATS.has(patch.repeat)) throw new Error('repeat 必须是 off/all/one')
      next.repeat = patch.repeat
    }
    // 仅上报旧字段（无 mode）时推导 mode，向后兼容
    if (!('mode' in patch) && ('shuffle' in patch || 'repeat' in patch)) {
      next.mode = next.shuffle ? 'shuffle' : (next.repeat === 'one' ? 'single' : 'sequential')
    }
    if ('nowMeta' in patch) liveMeta = cleanLiveMeta(patch.nowMeta)
    next.updatedAt = Date.now()
    state = next
    scheduleSave()
    for (const fn of listeners) {
      try {
        fn(get())
      } catch {
        /* 监听者异常不影响状态服务 */
      }
    }
    return get()
  }

  /** 下一曲决策：single=重播当前；sequential=队列下一（末尾回绕）；
   * shuffle=随机不重复（队列一轮内不重样，轮尽重置；队列变化自动重置）。 */
  function nextTrack(currentId) {
    const queue = state.queue
    const mode = state.mode
    if (!Array.isArray(queue) || queue.length === 0) return { trackId: null, mode, reason: 'empty' }
    const current = typeof currentId === 'string' && currentId ? currentId : state.trackId
    if (mode === 'single') return { trackId: current ?? queue[0], mode, reason: 'replay' }
    if (mode === 'shuffle') {
      const key = queue.join(',')
      if (key !== shuffleQueueKey) {
        shuffleQueueKey = key
        shufflePlayed = new Set()
        shuffleLast = null
      }
      let pool = queue.filter((id) => id !== current && id !== shuffleLast && !shufflePlayed.has(id))
      if (pool.length === 0) {
        // 一轮播尽：重置已播集合，但仍避开当前曲与刚播的一首
        shufflePlayed = new Set()
        pool = queue.filter((id) => id !== current && id !== shuffleLast)
        if (pool.length === 0) pool = queue.filter((id) => id !== current)
        if (pool.length === 0) pool = [...queue]
      }
      const pick = pool[Math.floor(Math.random() * pool.length)]
      shufflePlayed.add(pick)
      shuffleLast = pick
      return { trackId: pick, mode, reason: 'shuffle' }
    }
    const idx = current ? queue.indexOf(current) : -1
    return { trackId: queue[(idx + 1) % queue.length], mode, reason: 'next' }
  }

  return {
    get,
    getLiveMeta: () => (liveMeta ? { ...liveMeta } : null),
    report,
    nextTrack,
    /* §3.2：恢复做完后给回当前状态（GET 路由等它）；flush 把防抖里欠的落盘写掉 */
    ready: () => readyPromise.then(() => get()),
    flush,
    reset,
    onChange(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
}