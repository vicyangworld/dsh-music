/** Apple Music 网页端书签脚本（方案 A）。
 * 用户在 music.apple.com 自己登录的页面里点一下书签，脚本用页面已加载的 MusicKit（globalThis.MusicKit）
 * 读取「喜爱的歌曲」与个人歌单，分批 POST 回本地 dsh-music（同机 loopback，一次性会话码）。
 * 约束：
 *  - 不读 cookie / 不碰 developerToken / media-user-token：请求由页面自己的 MusicKit 实例签名发出，脚本只拿 JSON；
 *  - 只 GET，不做任何写操作，不绕过登录（未登录就提示去登录）；
 *  - 连不上本地服务（端口变了 / 权限被拒）→ 退化为下载 JSON 文件，由用户在 dsh-music 里「导入文件」。
 * 这段代码会被 toString() 序列化进书签，所以只能引用页面全局（document / fetch / MusicKit / window.open / postMessage …），配置经 cfg 注入。
 * 回传方式（带令牌的长期书签 cfg.token）：
 *  ① cfg.bridge 存在（本机桥接监听器在跑）→ 第一时间 window.open 本机桥页（顶层导航，不受 CSP connect-src 约束），
 *     桥页回 ready 后把整份导出 postMessage 给它（postMessage 不是网络请求），由桥页同源交给 dsh-music 并回执——用户不用下载目录；
 *  ② 弹窗被拦 / 桥页 5 秒没就绪 / 没回执 → 退回下载带令牌的 JSON（本机监视下载目录自动导入）；
 *  ③ 旧书签（无令牌）→ 先试页内 fetch 分批回传，连不上再下载（需手动导入）。 */

/* eslint-disable no-unused-expressions */
function pageMain(cfg) {
  const LIMIT = 100
  const MAX_PAGES = 2000
  const CATALOG_BATCH = 25
  const BATCH = 200
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  /* ── 页面右下角的进度浮层（给用户看得见的反馈；不依赖页面结构） ── */
  const box = document.createElement('div')
  box.id = 'dshm-apple-sync'
  box.style.cssText = 'position:fixed;z-index:2147483647;right:20px;bottom:20px;box-sizing:border-box;min-width:280px;max-width:380px;padding:14px 16px;border-radius:14px;background:rgba(18,18,20,.93);color:#f2f2f7;font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;box-shadow:0 10px 36px rgba(0,0,0,.45)'
  const title = document.createElement('div')
  title.textContent = 'dsh-music · Apple Music'
  title.style.cssText = 'font-weight:600;margin-bottom:6px;letter-spacing:.01em'
  const line = document.createElement('div')
  line.style.cssText = 'min-height:20px;word-break:break-word'
  const bar = document.createElement('div')
  bar.style.cssText = 'margin-top:10px;height:4px;border-radius:2px;background:rgba(255,255,255,.16);overflow:hidden'
  const fill = document.createElement('div')
  fill.style.cssText = 'height:100%;width:0;background:#fa586a;transition:width .25s'
  bar.appendChild(fill)
  box.appendChild(title)
  box.appendChild(line)
  box.appendChild(bar)
  document.body.appendChild(box)
  /* ── 桥接窗口（cfg.bridge，带令牌的长期书签才有）：点书签的第一时间就把本机桥页开出来（要赶在用户手势有效期内），
   *    桥页加载后回 ready，读完再 postMessage 整份导出给它；弹窗被拦 / 桥页没响应 → 退回「下载文件」模式。
   *    postMessage 不是网络请求：Apple 页面 CSP 的 connect-src 与 DSH 的跨站 403 都管不到它。 ── */
  let bridgeWin = null, bridgeOrigin = '', bridgeReady = false, bridgeDone = null, bridgeTimer = null, bridgeWaiter = null, bridgeReadyWaiter = null
  const BRIDGE_READY_MS = 5000, BRIDGE_RESULT_MS = 120000
  const bridgeTell = (type, extra) => {
    if (!bridgeWin || !bridgeReady) return
    try { bridgeWin.postMessage(Object.assign({ dshMusicBridge: 1, token: cfg.token, type: type }, extra || {}), bridgeOrigin) } catch (e) { /* 页面已关 */ }
  }
  const onBridgeMessage = (ev) => {
    if (!bridgeWin || ev.source !== bridgeWin || ev.origin !== bridgeOrigin) return
    const m = ev.data
    if (!m || m.dshMusicBridge !== 1) return
    if (m.ready && !bridgeReady) { bridgeReady = true; clearTimeout(bridgeTimer); bridgeTimer = null; bridgeTell('progress', { text: '正在连接 Apple Music…' }); if (bridgeReadyWaiter) { const w = bridgeReadyWaiter; bridgeReadyWaiter = null; w() } return }
    if (m.type === 'result' && !bridgeDone) { bridgeDone = m; if (bridgeWaiter) { const w = bridgeWaiter; bridgeWaiter = null; w(m) } }
  }
  const bridgeOpen = () => {
    if (!cfg.bridge || !cfg.token) return
    try { bridgeOrigin = new URL(cfg.bridge).origin } catch (e) { return }
    try { bridgeWin = window.open(cfg.bridge, '_blank') } catch (e) { bridgeWin = null }
    if (!bridgeWin) { cfg.bridge = null; return }
    window.addEventListener('message', onBridgeMessage)
    /* 桥页 5 秒内没报 ready（DSH 没开 / 端口变了 / 导航被拦）：把它关掉，本次走下载 */
    bridgeTimer = setTimeout(() => { if (!bridgeReady) { try { bridgeWin && bridgeWin.close() } catch (e) { /* ignore */ } bridgeWin = null } }, BRIDGE_READY_MS)
  }
  /* 读得比桥页加载还快（库很小 / 机器很快）时最多再等这么久，别为了一点延迟白白退回下载 */
  const bridgeWaitReady = (ms) => new Promise((resolve) => {
    if (bridgeReady || !bridgeWin) return resolve(bridgeReady)
    bridgeReadyWaiter = () => resolve(true)
    setTimeout(() => { bridgeReadyWaiter = null; resolve(bridgeReady) }, ms)
  })
  const bridgeClose = () => {
    clearTimeout(bridgeTimer); bridgeTimer = null
    window.removeEventListener('message', onBridgeMessage)
    if (bridgeWin && !bridgeDone) bridgeTell('abort')
    if (bridgeWin && !bridgeDone) { try { bridgeWin.close() } catch (e) { /* ignore */ } }
    bridgeWin = null
  }
  /* 把整份导出交给桥页并等回执；桥不可用 / 超时 → null（调用方退回下载） */
  const bridgeSend = (payload) => new Promise((resolve) => {
    if (!bridgeWin || !bridgeReady) return resolve(null)
    if (bridgeDone) return resolve(bridgeDone)
    const timer = setTimeout(() => { bridgeWaiter = null; resolve(null) }, BRIDGE_RESULT_MS)
    bridgeWaiter = (m) => { clearTimeout(timer); resolve(m) }
    try { bridgeWin.postMessage({ dshMusicBridge: 1, token: cfg.token, type: 'payload', payload: payload }, bridgeOrigin) } catch (e) { clearTimeout(timer); bridgeWaiter = null; resolve(null) }
  })
  let lastText = ''
  const say = (text, pct) => {
    if (text !== lastText) { line.textContent = text; lastText = text }
    fill.style.width = pct == null ? '4%' : Math.round(Math.max(0, Math.min(1, pct)) * 100) + '%'
    if (bridgeReady) bridgeTell('progress', { text: text })
  }
  const finish = (text, ok) => {
    say(text)
    fill.style.width = '100%'
    fill.style.background = ok ? '#30d158' : '#ff9f0a'
    if (bridgeWin && !bridgeDone) bridgeClose()
    setTimeout(() => box.remove(), ok ? 8000 : 30000)
  }
  /* ── 本地回传：失败一次就切到「下载文件」模式 ── */
  let local = true
  const post = async (msg) => {
    const res = await fetch(cfg.origin + '/dsh-music/api/apple-music/ingest', {
      method: 'POST', mode: 'cors', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(Object.assign({ session: cfg.session }, msg)),
    })
    if (!res.ok) {
      let detail = ''
      try { const j = await res.json(); detail = (j && j.error) ? ' ' + j.error : '' } catch (e) { /* ignore */ }
      throw new Error('HTTP ' + res.status + detail)
    }
    return res.json()
  }
  const send = async (msg) => {
    if (!local) return
    try { await post(msg) } catch (err) { local = false; cfg.collect = true }
  }
  const download = (payload) => {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'apple-music-' + new Date().toISOString().slice(0, 10) + '.dsh-music.json'
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }

  const norm = (s) => String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim()
  const favNames = new Set((cfg.favoritesNames || []).map(norm))
  const isFav = (pl) => {
    const a = (pl && pl.attributes) || {}
    return (Array.isArray(a.tags) && a.tags.indexOf('favorited') !== -1) || favNames.has(norm(a.name))
  }
  const trackOf = (t, position) => {
    const a = (t && t.attributes) || {}
    const pp = a.playParams || {}
    let catalogId = pp.catalogId ? String(pp.catalogId) : ''
    if (!catalogId && pp.kind === 'song' && pp.id && !/^i\./.test(String(pp.id))) catalogId = String(pp.id)
    if (catalogId === '0') catalogId = ''
    return {
      platformId: String(t.id),
      catalogId: catalogId || null,
      title: a.name || '',
      artist: a.artistName || '',
      album: a.albumName || null,
      durationMs: a.durationInMillis > 0 ? Math.round(a.durationInMillis) : null,
      artwork: a.artwork && a.artwork.url ? String(a.artwork.url) : null,
      url: a.url ? String(a.url) : null,
      trackNumber: a.trackNumber > 0 ? a.trackNumber : null,
      discNumber: a.discNumber > 0 ? a.discNumber : null,
      position: position,
    }
  }
  const withOffset = (path, offset) => path.replace(/([?&])offset=\d+/, '$1offset=' + offset).concat(/[?&]offset=/.test(path) ? '' : (path.indexOf('?') === -1 ? '?' : '&') + 'offset=' + offset)
  const stripOrigin = (url) => String(url).replace(/^https?:\/\/[^/]+/i, '')
  /* 分页：优先 next；没有 next 但本页满页 → 按 offset 续（库接口支持 offset）；重复页 / 空页 / 超限即停 */
  async function* paged(api, path) {
    let url = path
    let pages = 0
    let firstId = null
    while (url && pages < MAX_PAGES) {
      const res = await api.get(url)
      const d = res && res.data && !Array.isArray(res.data) && typeof res.data === 'object' ? res.data : res
      const items = Array.isArray(d.data) ? d.data : []
      yield { items, meta: d.meta || null, included: Array.isArray(d.included) ? d.included : [] }
      pages++
      if (items.length === 0) return
      if (d.next) { url = stripOrigin(d.next); firstId = null; continue }
      if (items.length < LIMIT) return
      const f = items[0] && items[0].id
      if (f != null && f === firstId) return
      firstId = f
      url = withOffset(path, pages * LIMIT)
    }
  }

  return (async () => {
    try {
      /* 带导出令牌（0.8.16 起的默认）：music.apple.com 的 CSP（connect-src 只放行 *.apple.com）会拦掉页内 fetch，
       * 所以不再尝试连本机，直接走「下载文件 → dsh-music 监视下载目录自动导入」；令牌写进文件让本机敢自动导入 */
      if (cfg.token) { local = false; cfg.collect = true }
      /* 桥接窗口要在用户点击书签的手势有效期内开出来（Chrome 的瞬时激活只有几秒，读完资料库早就过了）——所以最先做 */
      bridgeOpen()
      /* 旧书签（无令牌）：先向 dsh-music 申请本次会话；连不上就退化为下载文件（需手动导入） */
      if (local && !cfg.session) {
        say('正在连接 dsh-music…')
        try {
          const res = await fetch(cfg.origin + '/dsh-music/api/apple-music/session', {
            method: 'POST', mode: 'cors', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ kind: cfg.kind || 'all' }),
          })
          if (!res.ok) throw new Error('HTTP ' + res.status)
          const j = await res.json()
          cfg.session = j && j.session ? String(j.session) : ''
          if (!cfg.session) throw new Error('no session')
        } catch (err) {
          local = false
          cfg.collect = true
          say('连不上 dsh-music（' + ((err && err.message) || err) + '）：本次改为下载文件，稍后在 dsh-music「导入文件」里放回来')
          await sleep(2500)
        }
      }
      say('正在连接 Apple Music…')
      const MK = globalThis.MusicKit
      const mk = MK && typeof MK.getInstance === 'function' ? MK.getInstance() : null
      if (!mk || !mk.api || typeof mk.api.get !== 'function') { finish('未检测到 Apple Music 播放器环境，请在 music.apple.com 的页面里运行', false); return }
      const api = mk.api
      const storefront = mk.storefrontId || (mk.storefront && mk.storefront.id) || 'us'
      let authed = null
      try {
        const me = await api.get('/v1/me')
        authed = !!(me && me.data && me.data.id)
      } catch (err) {
        const msg = String((err && (err.message || err.name)) || err)
        if (/401|403|unauthori|forbidden/i.test(msg)) { finish('Apple Music 未登录或登录已过期：请先在页面上登录后重试', false); await send({ type: 'error', message: 'unauthorized' }); return }
        throw err
      }
      /* 收集 catalog 信息（isrc / 规范 URL / 封面）：include=catalog 命中就直接用，缺的再按 25 首一批查 catalog songs */
      const catalog = new Map()
      const learn = (list) => {
        for (const r of list || []) {
          if (r && r.type === 'songs' && r.id && r.attributes) catalog.set(String(r.id), r.attributes)
        }
      }
      const collectCatalog = async (tracks) => {
        const missing = []
        const seen = new Set()
        for (const t of tracks) {
          if (!t.catalogId || catalog.has(t.catalogId) || seen.has(t.catalogId)) continue
          seen.add(t.catalogId)
          missing.push(t.catalogId)
        }
        for (let i = 0; i < missing.length; i += CATALOG_BATCH) {
          const ids = missing.slice(i, i + CATALOG_BATCH)
          try {
            const res = await api.get('/v1/catalog/' + encodeURIComponent(storefront) + '/songs?ids=' + ids.join(','))
            const d = res && res.data && !Array.isArray(res.data) ? res.data : res
            learn(d && d.data)
          } catch (err) { /* 目录查询失败不影响收藏本身（只是少 isrc / 链接） */ }
          say('正在补全歌曲信息 ' + Math.min(i + CATALOG_BATCH, missing.length) + ' / ' + missing.length, 0.6 + 0.4 * Math.min(1, (i + CATALOG_BATCH) / Math.max(1, missing.length)))
          await sleep(80)
        }
        for (const t of tracks) {
          const a = t.catalogId ? catalog.get(t.catalogId) : null
          if (!a) continue
          if (a.isrc) t.isrc = String(Array.isArray(a.isrc) ? a.isrc[0] : a.isrc)
          if (a.url) t.url = String(a.url)
          if (!t.artwork && a.artwork && a.artwork.url) t.artwork = String(a.artwork.url)
          if (!t.title && a.name) t.title = a.name
          if (!t.artist && a.artistName) t.artist = a.artistName
          if (!t.album && a.albumName) t.album = a.albumName
        }
      }
      const flush = async (kind, items, from) => {
        if (!local) return
        for (let i = 0; i < items.length; i += BATCH) {
          await send({ type: 'batch', kind, from: from + i, items: items.slice(i, i + BATCH) })
          if (!local) return
        }
      }
      const readPlaylist = async (pl, base, kind) => {
        const out = []
        const path = '/v1/me/library/playlists/' + encodeURIComponent(pl.id) + '/tracks?limit=' + LIMIT + '&include=catalog'
        for await (const page of paged(api, path)) {
          learn(page.included)
          for (const it of page.items) out.push(trackOf(it, base + out.length))
          if (kind) await send({ type: 'progress', kind, loaded: out.length, total: (page.meta && page.meta.total) || null })
          if (!local && !cfg.collect) return out
        }
        return out
      }
      const wantFav = cfg.kind !== 'playlists'
      const wantPl = cfg.kind !== 'favorites'
      const result = { format: 'dsh-music-apple-music', version: 1, exportedAt: new Date().toISOString(), storefront, favorites: null, playlists: [] }

      /* ── 1. 歌单清单 ── */
      say('正在读取资料库…')
      const playlists = []
      for await (const page of paged(api, '/v1/me/library/playlists?limit=' + LIMIT)) {
        for (const pl of page.items) if (pl && pl.id) playlists.push(pl)
      }
      const fav = playlists.find(isFav) || null
      /* ── 2. 喜爱的歌曲 ── */
      if (wantFav) {
        if (!fav) {
          result.favorites = { playlist: null, complete: false, count: 0, tracks: [], note: 'no-favorites-playlist' }
        } else {
          say('正在读取「' + ((fav.attributes && fav.attributes.name) || '喜爱的歌曲') + '」…', 0.1)
          const tracks = await readPlaylist(fav, 0, 'favorites')
          say('正在补全歌曲信息…', 0.5)
          await collectCatalog(tracks)
          result.favorites = { playlist: { id: String(fav.id), name: (fav.attributes && fav.attributes.name) || '' }, complete: true, count: tracks.length, tracks }
          await flush('favorites', tracks, 0)
        }
      }
      /* ── 3. 个人歌单（含收藏歌单本身，按资料库顺序） ── */
      if (wantPl) {
        const list = playlists.filter((pl) => pl && pl.id)
        let done = 0
        for (const pl of list) {
          const name = (pl.attributes && pl.attributes.name) || ''
          say('正在读取歌单 ' + (done + 1) + ' / ' + list.length + '：' + name, done / Math.max(1, list.length))
          const isFavorite = fav && pl.id === fav.id
          const tracks = isFavorite && result.favorites ? result.favorites.tracks : await readPlaylist(pl, 0, null)
          const a = pl.attributes || {}
          result.playlists.push({
            id: String(pl.id), name, description: a.description || null,
            favorite: !!isFavorite, kind: a.playlistType || (isFavorite ? 'favorites' : 'user'),
            complete: true, count: tracks.length, tracks,
          })
          done++
          await send({ type: 'progress', kind: 'playlists', loaded: done, total: list.length })
        }
        await flush('playlists', result.playlists, 0)
      }

      /* ── 4. 收尾 ── */
      if (!local) {
        if (cfg.token) result.token = cfg.token
        const summary = (result.favorites ? result.favorites.count + ' 首收藏' : '') + (wantPl ? (result.favorites ? '，' : '') + result.playlists.length + ' 个歌单' : '')
        /* 桥页已就绪：整份导出 postMessage 过去，等 dsh-music 的回执（新页签里同步显示结果）；失败 / 没回执才退回下载 */
        if (bridgeWin && !bridgeReady) await bridgeWaitReady(1500)
        if (bridgeWin && bridgeReady) {
          say('正在交给 dsh-music…')
          const r = await bridgeSend(result)
          if (r && r.ok) { bridgeWin = null; finish('已同步到 dsh-music：' + summary + '（新页签里可以看结果）', true); return }
          if (r) { download(result); finish('dsh-music 没能导入（' + (r.error || '未知错误') + '）：已改为下载文件，可到「导入文件」里选择', false); return }
          download(result); finish('已导出 ' + summary + '：dsh-music 没有及时回执，文件已下载、会自动导入', true); return
        }
        download(result)
        finish(cfg.token
          ? '已导出 ' + (result.favorites ? result.favorites.count + ' 首收藏' : '') + (wantPl ? (result.favorites ? '，' : '') + result.playlists.length + ' 个歌单' : '') + '：dsh-music 会自动导入，不用再操作（没反应就到「导入文件」里选 Downloads 里的 apple-music-…json）'
          : '已导出文件 apple-music-…json：请在 dsh-music › 设置 › Apple Music ›「导入文件」里选择它', true)
        return
      }
      await send({ type: 'done', kind: cfg.kind, meta: { storefront, favorites: result.favorites ? { id: result.favorites.playlist && result.favorites.playlist.id, name: result.favorites.playlist && result.favorites.playlist.name, count: result.favorites.count, complete: result.favorites.complete, note: result.favorites.note || null } : null, playlists: result.playlists.length, tracks: result.playlists.reduce((n, p) => n + p.count, 0) } })
      finish('已同步到 dsh-music：' + (result.favorites ? result.favorites.count + ' 首收藏' : '') + (wantPl ? (result.favorites ? '，' : '') + result.playlists.length + ' 个歌单' : ''), true)
    } catch (err) {
      const msg = String((err && (err.message || err.name)) || err)
      await send({ type: 'error', message: msg })
      finish('同步失败：' + msg, false)
    }
  })()
}

/** 生成可直接放进书签的 javascript: URL（整体 encodeURIComponent，浏览器执行前会解码）。
 *  bridge：本机桥页地址（含令牌，`http://127.0.0.1:<固定端口>/dsh-music/apple-bridge?token=…`）；传了就先走桥接窗口，没传只能下载文件。 */
export function buildBookmarklet({ origin, session, kind = 'all', favoritesNames = [], token = '', bridge = '' }) {
  const cfg = { origin: String(origin || '').replace(/\/+$/, ''), session: String(session || ''), kind, favoritesNames, token: String(token || ''), bridge: String(bridge || ''), collect: false }
  const code = '(' + pageMain.toString() + ')(' + JSON.stringify(cfg) + ')'
  return 'javascript:' + encodeURIComponent(code)
}

/** 给测试 / 文档用：页面脚本源码（含配置）。 */
export function pageScriptSource(cfg) {
  return '(' + pageMain.toString() + ')(' + JSON.stringify(cfg) + ')'
}
