    /* ================================================================
     * 6d. V3 services: likes (♥才入库) + preview (试听不入库)
     * ================================================================ */
    /* 与主机 bundle/host/likes.js likeKey 同口径：繁→简 + 小写 + 去首尾空白。
     * 少了 trim 时，歌手/歌名带首尾空格的条目（搜索结果、平台导入）在本地算出的 key 会和主机回包的 key 对不上，♥/👎 开态就查不到。 */
    function likeKey(o) {
      return normalizeZh(o && o.artist).trim() + '::' + normalizeZh(o && o.title).trim();
    }
    /* 与主机 bundle/host/likes.js looseKey 同口径：歌手分隔符 / feat. / 空白差异宽松对齐，供全站「是否已在本地下载」判定共用 */
    function looseLikeKey(o) {
      const norm = (s) => normalizeZh(String(s || ''))
        .replace(/\s*(\/|、|，|,|;|；|&|\+|feat\.?|ft\.?)\s*/gi, '/')
        .replace(/\s+/g, '')
        .trim();
      return norm(o && o.artist) + '::' + norm(o && o.title);
    }
    const libLookupCache = new WeakMap();
    function libraryLookup(tracks) {
      if (!Array.isArray(tracks) || !tracks.length) return null;
      let cached = libLookupCache.get(tracks);
      if (cached) return cached;
      const byId = new Map();
      const byKey = new Map();
      const byLoose = new Map();
      for (const tr of tracks) {
        if (!tr) continue;
        if (tr.id) byId.set(tr.id, tr);
        const k = likeKey(tr);
        if (k && k !== '::' && !byKey.has(k)) byKey.set(k, tr);
        const lk = looseLikeKey(tr);
        if (lk && lk !== '::' && !byLoose.has(lk)) byLoose.set(lk, tr);
      }
      cached = { byId, byKey, byLoose };
      libLookupCache.set(tracks, cached);
      return cached;
    }
    function findLocalTrack(tracks, item) {
      if (!item) return null;
      const idx = libraryLookup(tracks);
      if (!idx) return null;
      if (item.id && idx.byId.has(item.id)) return idx.byId.get(item.id);
      if (item.trackId && idx.byId.has(item.trackId)) return idx.byId.get(item.trackId);
      const k = likeKey(item);
      if (k && k !== '::' && idx.byKey.has(k)) return idx.byKey.get(k);
      const lk = looseLikeKey(item);
      if (lk && lk !== '::' && idx.byLoose.has(lk)) return idx.byLoose.get(lk);
      return null;
    }
    function isLocalTrackId(id) {
      return typeof id === 'string' && /^[0-9a-f]{8,}$/i.test(id);
    }
    function isDownloadedTrack(tracks, likesKeys, item) {
      if (!item) return false;
      if (typeof item.audioUrl === 'string' && item.audioUrl.indexOf('/dsh-music/audio/') === 0) return true;
      if (isLocalTrackId(item.id)) return true;
      if (findLocalTrack(tracks, item)) return true;
      if (likesKeys && typeof likesKeys === 'object') {
        const rec = likesKeys[likeKey(item)];
        if (rec && rec.inLibrary) return true;
      }
      return false;
    }

    function createLikesService(api, onAutoDownload, onTasteChange) {
      /* keys/dislikes are mutually exclusive on the host: a dislike clears the
       * like and vice versa, so both maps are refreshed after every action. */
      /* removedCount / dislikeCount：设置页两个名单入口的计数（不拉整份名单，名单在弹窗打开时才取）
       * notice：二十五期——♥/👎 动作的一条结果（{kind:'dislike'|'undislike'|'error', …, at}），MusicPanel 订阅它弹轻提示。
       * 以前 👎 失败（主机 404 / 曲目未扫描）或迷你条 ··· 里点「不喜欢」后菜单一关什么都不显示，用户以为没反应。 */
      const store = createStore({ keys: {}, dislikes: {}, items: [], dislikeItems: [], removedCount: 0, dislikeCount: 0, loaded: false, error: null, scan: null, notice: null });
      const notify = (notice) => { try { store.set({ notice: { ...notice, at: Date.now() } }); } catch { /* 提示是尽力而为 */ } };
      const errMsg = (err) => (err && err.message) || String(err);
      /* 刷新序号：每次 ♥/👎 之后都会再 load 一次；若前一次 load 的回包更晚到，不许它覆盖后一次结果或刚做的乐观更新
       * （否则会出现同一首歌 ♥ 与 👎 同时亮着的瞬时错态）。序号落后的回包直接丢弃。 */
      let loadSeq = 0;
      async function load() {
        const seq = ++loadSeq;
        try {
          const data = await api.likes();
          if (seq !== loadSeq) return;
          const keys = {};
          for (const it of (data && data.items) || []) if (it.liked !== false) keys[likeKey(it)] = it;
          store.set({ keys, items: (data && data.items) || [], loaded: true, error: null, scan: (data && data.scan) || null, removedCount: (data && data.removedCount) || 0 });
        } catch (err) {
          if (seq !== loadSeq) return;
          store.set({ loaded: true, error: (err && err.message) || String(err) });
        }
        try {
          const d = await api.dislikes();
          if (seq !== loadSeq) return;
          const dislikes = {};
          for (const it of (d && d.items) || []) dislikes[likeKey(it)] = it;
          store.set({ dislikes, dislikeItems: (d && d.items) || [], dislikeCount: (d && d.total) || 0 });
        } catch { /* dislikes are optional: an older host just has no such route */ }
      }
      /* 九期：取消喜欢名单——设置页弹窗用；移出后只刷新计数（喜欢/不喜欢标记不变） */
      async function listRemoved() {
        const d = await api.removed();
        return { items: (d && d.items) || [], total: (d && d.total) || 0 };
      }
      async function forgetRemoved(item) {
        /* 名单条目的字段是 trackId（不是曲库行的 id）：统一成 libId 认的形状 */
        const trackId = libId({ ...item, id: item && item.id != null ? item.id : (item && item.trackId) || null });
        const res = await api.forgetRemoved(trackId ? { trackId } : { artist: item.artist, title: item.title });
        store.set({ removedCount: Math.max(0, (store.getSnapshot().removedCount || 0) - 1) });
        return res || {};
      }
      /* 只有曲库 id 才能走 trackId：喜欢条目的合成 id（liked::…，尚未入库时）、推荐试听（preview:…）和在线歌单里的歌（online:…，清单 §3.17）
       * 主机一律回 404「无效的曲目 id」，这类条目必须按「歌手 + 歌名」走——否则迷你条 / 喜欢页 / 在线歌单行上点 ♥ 会静默失败。 */
      const libId = (item) => (typeof item.id === 'string' && !/^(liked::|preview:|online:)/.test(item.id) ? item.id : null);
      async function toggle(item, liked) {
        const trackId = libId(item);
        const body = trackId
          ? { trackId, liked }
          : { artist: item.artist, title: item.title, album: item.album, durationMs: item.durationMs, coverUrl: item.coverUrl, verification: item.verification, ...(item.sources ? { sources: item.sources } : {}), liked };
        let res = null;
        try { res = await api.like(body); } catch (err) { notify({ kind: 'error', message: errMsg(err) }); return { error: errMsg(err) }; }
        const key = likeKey(res && res.key ? { artist: res.key.split('::')[0], title: res.key.split('::')[1] } : item);
        const keys = { ...store.getSnapshot().keys };
        const dislikes = { ...store.getSnapshot().dislikes };
        if (liked) keys[key] = { artist: item.artist, title: item.title, trackId: res && res.trackId, inLibrary: res && res.inLibrary };
        else delete keys[key];
        /* Host keeps taste binary: liking clears a dislike. */
        if (liked && res && res.disliked === false) delete dislikes[key];
        store.set({ keys, dislikes });
        if (res && res.downloading && onAutoDownload) onAutoDownload();
        /* Refresh the cached lists so the library card rail reflects the new
         * heart immediately (host is the source of truth, call is local). */
        load();
        /* 口味事件也进历史统计（不喜欢卡）→ 通知历史服务刷新 */
        if (typeof onTasteChange === 'function') { try { onTasteChange(); } catch { /* best-effort */ } }
        return res || {};
      }
      async function setDislike(item, disliked) {
        const trackId = libId(item);
        const body = trackId
          ? { trackId, disliked }
          : { artist: item.artist, title: item.title, album: item.album, durationMs: item.durationMs, disliked };
        let res = null;
        try { res = await api.dislike(body); } catch (err) { notify({ kind: 'error', message: errMsg(err) }); return { error: errMsg(err) }; }
        /* 和 toggle 同口径：主机回的 key 拆回歌手/歌名再过一遍本地 likeKey（小写 + 繁转简 + trim），两边的 key 永远同形 */
        const key = res && res.key ? likeKey({ artist: res.key.split('::')[0], title: res.key.split('::')[1] }) : likeKey(item);
        const keys = { ...store.getSnapshot().keys };
        const dislikes = { ...store.getSnapshot().dislikes };
        if (res && res.clearedLike) delete keys[key];
        if (res && res.disliked) dislikes[key] = { artist: item.artist, title: item.title, trackId: res.trackId, inLibrary: res.inLibrary, dislikedAt: Date.now() };
        else delete dislikes[key];
        /* 👎 掉一首已 ♥ 的歌 = 同时取消 ♥ → 主机也把它记进「已取消喜欢的歌」名单（删文件的入口在那里），计数顺手 +1 */
        store.set({ keys, dislikes, removedCount: Math.max(0, (store.getSnapshot().removedCount || 0) + (res && res.clearedLike ? 1 : 0)) });
        notify({ kind: res && res.disliked ? 'dislike' : 'undislike', title: (item && item.title) || '', artist: (item && item.artist) || '', clearedLike: !!(res && res.clearedLike) });
        load();
        /* 口味事件也进历史统计（不喜欢卡）→ 通知历史服务刷新 */
        if (typeof onTasteChange === 'function') { try { onTasteChange(); } catch { /* best-effort */ } }
        return res || {};
      }
      function isLiked(item) {
        return !!store.getSnapshot().keys[likeKey(item)];
      }
      function isDisliked(item) {
        return !!store.getSnapshot().dislikes[likeKey(item)];
      }
      load();
      return { source: store, toggle, setDislike, isLiked, isDisliked, load, listRemoved, forgetRemoved };
    }

    /* ================================================================
     * 6d-2. 喜欢列表导入服务：网易云扫码 / QQ 音乐扫码或 Cookie → 本地「我喜欢」
     *       只读契约（host/liked-sync.js）：不改云端、不下载，只标记 ♥。
     *       store 字段：open/tab/enabled/providers/loaded/error/errorProvider（错误归属的平台，设置页分卡展示）·
     *       qr{provider,key,url,matrix,png}/qrPhase(idle|loading|waiting|confirmed|done|expired|error)/qrMessage ·
     *       qqMode(qr|cookie)/qqCookie/connecting · syncing/provider · result · notice
     * ================================================================ */
    /* 十九期：Apple Music 收藏 / 歌单同步服务。
     * 客户端只做三件事：拿脚本 / 轮询会话进度 / 触发同步与清理；所有数据都在主机侧落地（apple-music/sync.json、playlists.json）。 */
    function createAppleSyncService(api, onChange, opts) {
      const pollMs = (opts && opts.pollMs) || 1500
      const store = createStore({ open: false, tab: null, loaded: false, enabled: true, error: null, status: null, session: null,
        method: null, bookmark: null, copying: false, copied: false, syncing: false, importing: false, result: null,
        notice: null, playlistsOpen: false, playlists: null, playlistsError: null })
      let pollTimer = null, idleTimer = null, idleUntil = 0, disposed = false, noticeTimer = null
      const set = (patch) => { if (!disposed) store.set(patch) }
      const fail = (err) => set({ error: err && err.message ? err.message : String(err), copying: false, syncing: false, importing: false })
      const flash = (key) => {
        set({ notice: key })
        clearTimeout(noticeTimer)
        noticeTimer = setTimeout(() => set({ notice: null }), 7000)
      }
      const stopPoll = () => { if (pollTimer) { clearTimeout(pollTimer); pollTimer = null } }
      /* 慢轮询：面板打开后 3 分钟内每 4 s 看一眼主机状态——书签脚本是「下载文件 → 主机自动导入」，
       * 没有会话可跟，只能靠这里把导入结果 / 自动同步结果及时摆出来；页面切到后台就停，不再占主机 */
      const ensureIdlePoll = () => {
        idleUntil = Date.now() + IDLE_POLL_WINDOW_MS
        if (idleTimer || disposed) return
        const tick = async () => {
          idleTimer = null
          if (disposed || Date.now() > idleUntil || (typeof document !== 'undefined' && document.hidden)) return
          try { applyStatus(await api.appleStatus()) } catch { /* 下次再试 */ }
          /* 主机关了这项功能就不再轮询 */
          if (disposed || Date.now() > idleUntil || store.getSnapshot().enabled === false || (typeof document !== 'undefined' && document.hidden)) return
          idleTimer = setTimeout(tick, IDLE_POLL_MS)
        }
        idleTimer = setTimeout(tick, IDLE_POLL_MS)
      }
      /* 轮询用 setTimeout 链（不用 interval）：会话结束就停，页面休眠恢复后不会积压 */
      const ensurePoll = () => {
        if (pollTimer || disposed) return
        const tick = async () => {
          try { applyStatus(await api.appleStatus()) } catch { /* 下次再试 */ }
          if (!disposed && pollTimer && store.getSnapshot().session) pollTimer = setTimeout(tick, pollMs)
          else pollTimer = null
        }
        pollTimer = setTimeout(tick, pollMs)
      }
      /* 主机状态 → store；会话从有到无 = 一次回传结束（done / error / 过期），此时把结果或错误摆出来并刷新 ♥ 列表 */
      const applyStatus = (status) => {
        const prev = store.getSnapshot()
        const session = status && status.session ? status.session : null
        const patch = { status, loaded: true, enabled: !status || status.enabled !== false }
        /* 主机侧自己完成了一次同步（启动自动同步 / 下载目录自动导入）：lastSyncAt 往前走了就把结果摆出来、刷新 ♥ 列表 */
        /* 桥接开 / 关切换了：手里的长期书签嵌的是旧状态（有桥 / 无桥），重新预热一份；老书签照常能用，只是走下载 */
        const prevBridge = prev.status && prev.status.bridge ? prev.status.bridge.enabled : false
        const bridgeFlipped = !!prev.status && prevBridge !== !!(status && status.bridge && status.bridge.enabled)
        if (bridgeFlipped) patch.bookmark = null
        const prevSyncAt = prev.status && prev.status.favorites ? prev.status.favorites.lastSyncAt || 0 : 0
        const nextSyncAt = status && status.favorites ? status.favorites.lastSyncAt || 0 : 0
        if (prev.status && nextSyncAt > prevSyncAt) {
          patch.result = (status.favorites && status.favorites.lastResult) || null
          patch.error = null
          onChange && onChange()
          if (status.favorites && status.favorites.source === 'file') flash('autoImported')
        }
        if (session) {
          patch.session = Object.assign({}, prev.session || {}, session, { done: false })
          ensurePoll()
        } else {
          if (prev.session && !prev.session.done) {
            const fav = (status && status.favorites) || {}
            const startedAt = prev.session.createdAt || 0
            if (fav.lastError && !(fav.lastSyncAt >= startedAt)) { patch.error = (fav.lastError && fav.lastError.message) || String(fav.lastError); patch.result = null }
            else if (fav.lastSyncAt >= startedAt) { patch.result = fav.lastResult || null; onChange && onChange() }
          }
          patch.session = null
          stopPoll()
        }
        set(patch)
        if (bridgeFlipped) ensureBookmark()
      }
      const load = async () => {
        try { applyStatus(await api.appleStatus()) } catch (err) { set({ loaded: true, error: err.message }) }
        /* 主机关着这项功能：不预热书签、不轮询（一个多余请求都不发） */
        if (store.getSnapshot().enabled === false) return
        ensureBookmark()
        ensureIdlePoll()
      }
      /* 面板一打开就把长期书签备好（只拼脚本、不建会话）：行第一次展开看到的直接是「拖书签」，不是「生成脚本」 */
      const ensureBookmark = async () => {
        const st = store.getSnapshot()
        if (st.bookmark || st.copying) return st.bookmark
        set({ copying: true })
        try { const res = await api.appleSession('all', { bookmarkOnly: true }); set({ bookmark: (res && res.bookmark) || null, copying: false }); return res && res.bookmark }
        catch (err) { set({ copying: false }); return null } /* 预热失败不打扰：行里仍有「生成脚本」按钮 */
      }
      return {
        source: store,
        load,
        ensureBookmark,
        selectMethod: (method) => set({ method }),
        dismissError: () => set({ error: null }),
        /* §4.2 清空插件数据：主机把 Apple Music 的会话 / 书签 / 快照忘掉了，手里这份也跟着丢，再按主机的状态重来 */
        forget: () => { stopPoll(); set({ session: null, bookmark: null, result: null, status: null, playlists: null, playlistsError: null, error: null, syncing: false, importing: false }) },
        togglePlaylists: async () => {
          const st = store.getSnapshot()
          if (st.playlistsOpen) { set({ playlistsOpen: false }); return }
          set({ playlistsOpen: true, playlistsError: null })
          if (!st.playlists) { try { set({ playlists: await api.applePlaylists() }) } catch (err) { set({ playlistsError: err.message }) } }
        },
        /* 网页脚本：书签长期可用（不带端口 / 会话，DSH 重启也不用重拖）。apple 页面 CSP 拦页内 fetch，
         * 脚本现在是「下载带令牌的 JSON → 主机监视下载目录自动导入」，所以不再建会话、不跟进度，靠慢轮询看结果 */
        prepareWeb: async (kind) => {
          set({ copying: true, copied: false, error: null, result: null })
          try {
            const res = await api.appleSession(kind || 'all', { bookmarkOnly: true })
            set({ bookmark: (res && res.bookmark) || null, copying: false })
            ensureIdlePoll()
            return res
          } catch (err) { fail(err); return null }
        },
        copyScript: async () => {
          const st = store.getSnapshot()
          if (!st.bookmark) return false
          set({ copying: true, copied: false, error: null })
          try {
            if (typeof navigator === 'undefined' || !navigator.clipboard) throw new Error('no clipboard')
            await navigator.clipboard.writeText(st.bookmark)
            set({ copying: false, copied: true })
            setTimeout(() => set({ copied: false }), 2500)
            return true
          } catch { set({ copying: false, error: 'clipboard' }); return false }
        },
        syncNative: async () => {
          set({ syncing: true, error: null, result: null })
          try { const result = await api.appleSync('native'); set({ syncing: false, result }); onChange && onChange(); return result }
          catch (err) { fail(err); return null }
        },
        importFiles: async (files) => {
          const list = []
          for (const file of files || []) {
            try { list.push({ name: file.name, content: await file.text() }) } catch (err) { fail(new Error(file.name + ': ' + err.message)); return null }
          }
          if (!list.length) return null
          set({ importing: true, error: null, result: null })
          try { const result = await api.appleSync('file', { files: list }); set({ importing: false, result }); onChange && onChange(); return result }
          catch (err) { fail(err); return null }
        },
        clearCache: async () => {
          try { await api.appleAction('clear-cache'); set({ playlists: null, result: null }); flash('cleared'); await load(); return true }
          catch (err) { fail(err); return false }
        },
        disconnect: async () => {
          try { await api.appleAction('disconnect'); set({ playlists: null, result: null, session: null, bookmark: null }); flash('disconnected'); onChange && onChange(); await load(); return true }
          catch (err) { fail(err); return false }
        },
        openSite: () => { try { window.open('https://music.apple.com', '_blank', 'noopener') } catch { /* ignore */ } },
        dispose: () => { disposed = true; stopPoll(); clearTimeout(idleTimer); clearTimeout(noticeTimer) },
      }
    }
    const IDLE_POLL_MS = 4000, IDLE_POLL_WINDOW_MS = 3 * 60 * 1000

    /* 苹果标志（Simple Icons 路径，CC0）：只用来标示来源，不做品牌延伸 */
    function IconApple({ size = 16, className }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'currentColor', className, 'aria-hidden': 'true' },
        h('path', { d: 'M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701' }))
    }

    /* 「喜欢列表同步」的平台 logo：都是 24×24 的单色填充路径，用 currentColor 上色——卡片点亮时给品牌色
     * （.dshm-prv-lit 下的 --dshm-prv-brand），没点亮就跟卡片一起变灰。
     * 网易云 / Spotify 来自 Simple Icons（CC0），Apple 复用上面的 IconApple；
     * QQ 音乐、汽水音乐不在 Simple Icons：按官方 App 图标的公开外形自绘（圆角方块挖空音符 / 气泡音符），
     * 不做像素级复刻，只用来标示平台，不做品牌延伸 */
    function makeBrandIcon(d) {
      return function BrandIcon({ size = 30, className } = {}) {
        return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'currentColor', fillRule: 'evenodd', className, 'aria-hidden': 'true', focusable: false },
          h('path', { d }));
      };
    }
    const IconNetease = makeBrandIcon('M13.046 9.388a3.919 3.919 0 0 0-.66.19c-.809.312-1.447.991-1.666 1.775a2.269 2.269 0 0 0-.074.81c.048.546.333 1.05.764 1.35a1.483 1.483 0 0 0 2.01-.286c.406-.531.355-1.183.24-1.636-.098-.387-.22-.816-.345-1.249a64.76 64.76 0 0 1-.269-.954zm-.82 10.07c-3.984 0-7.224-3.24-7.224-7.223 0-.98.226-3.02 1.884-4.822A7.188 7.188 0 0 1 9.502 5.6a.792.792 0 1 1 .587 1.472 5.619 5.619 0 0 0-2.795 2.462 5.538 5.538 0 0 0-.707 2.7 5.645 5.645 0 0 0 5.638 5.638c1.844 0 3.627-.953 4.542-2.428 1.042-1.68.772-3.931-.627-5.238a3.299 3.299 0 0 0-1.437-.777c.172.589.334 1.18.494 1.772.284 1.12.1 2.181-.519 2.989-.39.51-.956.888-1.592 1.064a3.038 3.038 0 0 1-2.58-.44 3.45 3.45 0 0 1-1.44-2.514c-.04-.467.002-.93.128-1.376.35-1.256 1.356-2.339 2.622-2.826a5.5 5.5 0 0 1 .823-.246l-.134-.505c-.37-1.371.25-2.579 1.547-3.007.329-.109.68-.145 1.025-.105.792.09 1.476.592 1.709 1.023.258.507-.096 1.153-.706 1.153a.788.788 0 0 1-.54-.213c-.088-.08-.163-.174-.259-.247a.825.825 0 0 0-.632-.166.807.807 0 0 0-.634.551c-.056.191-.031.406.02.595.07.256.159.597.217.82 1.11.098 2.162.54 2.97 1.296 1.974 1.844 2.35 4.886.892 7.233-1.197 1.93-3.509 3.177-5.889 3.177zM0 12c0 6.627 5.373 12 12 12s12-5.373 12-12S18.627 0 12 0 0 5.373 0 12Z');
    const IconQQMusic = makeBrandIcon('M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5zM11.3 6.5v6.6a2.6 2.6 0 1 0 1.3 1.4V10.4c.9-.3 1.8-.4 2.7-.2 1.6.4 3 1.4 3.2 3.2.3-1.2.1-2.6-.6-3.8-1.4-1.7-3.6-2-5.3-3.1z');
    const IconQishui = makeBrandIcon('M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5zM13.4 6.8v5.8a3.4 3.4 0 1 0 1.2 2.6V6.8zM17.6 6.6a2 2 0 1 0 0 4 2 2 0 1 0 0-4zM17.2 11.9a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 1 0 0-2.2z');
    const IconSpotifyLogo = makeBrandIcon('M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z');

    /* Apple Music 行的展开体：方法切换（网页脚本 / Music.app / 导入文件）→ 分步 → 结果 → 歌单与管理按钮 */
    function AppleProviderBody({ t, appleSync, useAppleSync, onViewLikes }) {
      const s = (useAppleSync ? useAppleSync((st) => st) : (appleSync && appleSync.source ? appleSync.source.getSnapshot() : {})) || {}
      /* 主机关了这项功能（config.appleMusic = false）：一句提示，不出任何按钮 */
      if (s.loaded && s.enabled === false) return h('p', { className: 'dshm-imp-hint' }, t('appleEnabledOff'))
      const st = s.status || {}
      const fav = st.favorites || {}
      const pl = st.playlists || {}
      const native = st.native || {}
      const busy = !!st.busy || s.syncing || s.importing
      /* 方法页签：macOS（有 Music.app）默认落在 Music.app——零操作、数据也最全；其它平台默认网页脚本。用户点过就记住 */
      const method = s.method || (native.supported === true ? 'native' : 'web')
      const progress = s.session && s.session.progress ? s.session.progress : null
      const favTot = (progress && progress.favorites && progress.favorites.total) || 0
      const plTot = (progress && progress.playlists && progress.playlists.total) || 0
      const loaded = ((progress && progress.favorites && progress.favorites.loaded) || 0) + ((progress && progress.playlists && progress.playlists.loaded) || 0)
      const total = favTot + plTot
      const lastSync = fav.lastSyncAt ? fmt(t('appleLastSync'), { time: formatSyncTime(fav.lastSyncAt) }) : null
      const sourceLabel = fav.source ? t(fav.source === 'native' ? 'appleSourceNative' : fav.source === 'file' ? 'appleSourceFile' : 'appleSourceWeb') : null
      const errLine = s.error
        ? h('p', { className: 'dshm-errorline', role: 'alert' }, h(IconAlert, { size: 13 }),
            fmt(t('appleError'), { msg: s.error === 'clipboard' ? t('appleCopyFailed') : s.error }))
        : null
      const chip = (label, onClick, opts) => h('button', {
        type: 'button', title: opts && opts.title, disabled: !!(opts && opts.disabled),
        className: cx('dshm-chipbtn', opts && opts.primary && 'dshm-chipbtn-primary', opts && opts.disabled && 'dshm-chipbtn-off'),
        onClick,
      }, opts && opts.icon, label)
      let fileInput = null
      const methodOrder = native.supported === true ? ['native', 'web', 'file'] : ['web', 'file', 'native']
      const methods = h('div', { className: 'dshm-apple-methods', role: 'tablist' }, methodOrder.map((m) => h('button', {
        key: m, type: 'button', role: 'tab', 'aria-selected': method === m,
        className: cx('dshm-apple-method', method === m && 'dshm-apple-method-on'),
        onClick: () => appleSync.selectMethod(m),
      }, t(m === 'web' ? 'appleMethodWeb' : m === 'native' ? 'appleMethodNative' : 'appleMethodFile'))))

      /* ── 网页脚本 ── */
      let webBody = null
      if (method === 'web') {
        const autoImport = st.autoImport || null
        const bridgeOn = !!(st.bridge && st.bridge.enabled)
        const st1 = s.bookmark ? 'done' : 'active'
        const receiving = !!s.session && (total > 0 || (s.session.batches || 0) > 0)
        const st2 = receiving ? 'active' : fav.lastSyncAt ? 'done' : s.bookmark ? 'active' : 'todo'
        const pct = total ? Math.min(100, Math.round((100 * loaded) / total)) : 0
        const progLine = s.session
          ? h('div', null,
              h('div', { className: 'dshm-apple-progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': total || 100, 'aria-valuenow': loaded || 0 },
                h('div', { className: 'dshm-apple-progress-bar' + (receiving ? '' : ' dshm-apple-progress-indet'), style: receiving ? { width: pct + '%' } : undefined })),
              h('p', { className: 'dshm-imp-hint' }, receiving && total ? fmt(t('appleProgress'), { n: loaded, total }) : t('appleProgressIdle')))
          : null
        webBody = h(Steps, null,
          h(Step, { n: 1, state: st1, title: fmt(t('appleWebStep1Title'), { label: t('appleWebBookmarkLabel') }) },
            h('p', { className: 'dshm-imp-hint' }, t('appleWebStep1Hint')),
            h('div', { className: 'dshm-imp-actions' },
              s.bookmark ? h('a', {
                className: 'dshm-chipbtn dshm-chipbtn-primary dshm-apple-bookmark', href: s.bookmark, draggable: 'true',
                title: t('appleWebDragTitle'), onClick: (e) => e.preventDefault(),
              }, h(IconApple, { size: 13 }), t('appleWebBookmarkLabel')) : null,
              s.bookmark
                ? chip(t('appleCopyScript'), () => appleSync.copyScript(), { icon: s.copied ? h(IconCheck, { size: 13 }) : undefined, disabled: s.copying })
                : chip(t('appleGenScript'), () => appleSync.prepareWeb('all'), { primary: true, disabled: s.copying }))),
          h(Step, { n: 2, state: st2, title: t('appleWebStep2Title') },
            h('p', { className: 'dshm-imp-hint' }, fmt(t(bridgeOn ? (autoImport && autoImport.enabled ? 'appleWebStep2HintBridge' : 'appleWebStep2HintBridgeOnly') : autoImport && autoImport.enabled ? 'appleWebStep2HintAuto' : 'appleWebStep2Hint'), { dir: autoImport && autoImport.dir ? autoImport.dir : '' })),
            st.bridge && !bridgeOn && st.bridge.error ? h('p', { className: 'dshm-imp-hint dshm-imp-hint-warn', role: 'status' }, fmt(t('appleBridgeError'), { error: st.bridge.error, dir: autoImport && autoImport.dir ? autoImport.dir : '' })) : null,
            h('div', { className: 'dshm-imp-actions' }, chip(t('appleOpenSite'), () => appleSync.openSite(), { icon: h(IconExternal, { size: 12 }) })),
            s.notice === 'autoImported' ? h('p', { className: 'dshm-imp-hint dshm-imp-ok', role: 'status' }, t('appleAutoImported')) : null,
            progLine))
      }

      /* ── Music.app（macOS）── */
      let nativeBody = null
      if (method === 'native') {
        const supported = native.supported === true
        nativeBody = supported
          ? h('div', null,
              h('p', { className: 'dshm-imp-hint' }, fmt(t(st.autoSyncHours ? 'appleNativeHintAuto' : 'appleNativeHint'), { h: st.autoSyncHours || 0 })),
              h('p', { className: 'dshm-imp-hint' },
                fmt(t('appleNativeStatus'), { state: t(native.running ? 'appleNativeRunning' : 'appleNativeNotRunning') }),
                native.automation === false ? ' · ' + t('appleNativeNoAutomation') : '',
                sourceLabel && fav.source === 'native' ? ' · ' + sourceLabel : ''),
              fav.lastSyncAt ? h('p', { className: 'dshm-imp-hint' }, lastSync) : null,
              h('div', { className: 'dshm-imp-actions' },
                chip(s.syncing ? t('appleStateBusy') : t('appleNativeSync'), () => appleSync.syncNative(), { primary: true, disabled: busy,
                  icon: h(IconRefresh, { size: 13, className: s.syncing ? 'dshm-spin' : undefined }) })))
          : h('p', { className: 'dshm-imp-hint' }, t('appleNativeUnsupported'))
      }

      /* ── 导入文件 ── */
      let fileBody = null
      if (method === 'file') {
        fileBody = h('div', null,
          h('p', { className: 'dshm-imp-hint' }, t('appleFileHint')),
          h('input', {
            type: 'file', multiple: true, accept: '.json,.csv,application/json,text/csv', className: 'dshm-apple-file', 'aria-hidden': 'true', tabIndex: -1,
            ref: (el) => { fileInput = el },
            onChange: (e) => {
              const files = Array.from((e.target && e.target.files) || [])
              if (e.target) e.target.value = ''
              if (files.length) appleSync.importFiles(files)
            },
          }),
          h('div', { className: 'dshm-imp-actions' },
            chip(s.importing ? t('appleFileParsing') : t('appleFilePick'), () => { if (fileInput) fileInput.click() }, { primary: true, disabled: busy }),
            fav.source === 'file' && lastSync ? h('span', { className: 'dshm-imp-time' }, lastSync) : null),
          fav.lastSyncAt && fav.source !== 'file' ? h('p', { className: 'dshm-imp-hint' }, lastSync) : null)
      }

      const result = s.result || fav.lastResult || null
      const open = !!s.playlistsOpen
      const hasData = !!fav.lastSyncAt || (pl.count || 0) > 0
      const pls = s.playlists && Array.isArray(s.playlists.playlists) ? s.playlists.playlists : []
      return h('div', { className: 'dshm-apple' },
        h('p', { className: 'dshm-imp-hint' }, t('appleIntro')),
        methods,
        method === 'web' ? webBody : method === 'native' ? nativeBody : fileBody,
        method === 'web' && (lastSync || sourceLabel) ? h('p', { className: 'dshm-imp-hint' }, [sourceLabel, lastSync].filter(Boolean).join(' · ')) : null,
        errLine,
        result ? h(ImportResult, { t, result, onViewLikes }) : null,
        h('div', { className: 'dshm-imp-actions' },
          chip(t('applePlaylists') + (pl.count ? ' ' + pl.count : ''), () => appleSync.togglePlaylists(),
            { icon: h(open ? IconChevronUp : IconChevronDown, { size: 12 }) }),
          h('span', { className: 'dshm-apple-spacer' }),
          chip(t('appleClearCache'), () => appleSync.clearCache(), { disabled: busy }),
          chip(t('appleDisconnect'), () => appleSync.disconnect(), { disabled: busy || !hasData })),
        open
          ? (s.playlistsError
            ? h('p', { className: 'dshm-imp-hint dshm-imp-hint-warn' }, s.playlistsError)
            : pls.length
              ? h('ul', { className: 'dshm-apple-pls' }, pls.map((p) => h('li', { key: p.id, className: 'dshm-apple-pl' },
                  h('span', { className: 'dshm-apple-pl-name', title: p.name }, p.name),
                  p.favorite ? h('span', { className: 'dshm-sync-chip dshm-sync-chip-ok' }, t('applePlaylistFavorite')) : null,
                  p.complete === false ? h('span', { className: 'dshm-sync-chip dshm-sync-chip-warn' }, t('applePlaylistIncomplete')) : null,
                  h('span', { className: 'dshm-apple-pl-count' }, fmt(t('applePlaylistTracks'), { n: p.count || 0 })))))
              : h('p', { className: 'dshm-imp-hint' }, t('applePlaylistsEmpty')))
          : null,
        s.notice ? h('p', { className: 'dshm-imp-hint', role: 'status' }, t(s.notice === 'cleared' ? 'appleNoticeCleared' : 'appleNoticeDisconnected')) : null)
    }

    function createLikedSyncService(api, onChange) {
      /* enabled 以主机为准：load() 回来之前不算开着——关着的功能连取码请求都不发 */
      const store = createStore({
        open: false, tab: null, enabled: false, providers: {}, loaded: false, error: null, errorProvider: null,
        qr: null, qrPhase: 'idle', qrMessage: '', qqMode: 'qr', qqCookie: '', connecting: false, syncing: null, result: null, notice: null, copied: false,
      });
      let pollTimer = null;
      let copiedTimer = null;
      /* 二维码到期能自动换一张：每次打开设置只自动续一次（风控 804 不自动续，要用户亲自点） */
      const qrAutoRetries = { netease: 0, qq: 0, qishui: 0 };
      let pollSeq = 0;
      function stopPolling() {
        if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
        pollSeq++;
        return pollSeq;
      }
      function isConnected(provider) {
        const p = store.getSnapshot().providers[provider];
        return !!(p && p.connected);
      }
      async function load() {
        try {
          const s = await api.likedSyncStatus();
          /* 不碰 error：同步/连接失败后紧跟的 load() 不能把主机文案冲掉 */
          store.set({ enabled: !s || s.enabled !== false, providers: (s && s.providers) || {}, loaded: true });
        } catch (err) {
          /* 拿不到状态不替主机关功能：按开着处理，让后面的请求自己报错 */
          store.set({ loaded: true, enabled: true, error: (err && err.message) || String(err), errorProvider: null });
        }
      }
      function open(tab) {
        const next = tab || store.getSnapshot().tab || 'netease';
        stopPolling();
        qrAutoRetries.netease = 0;
        qrAutoRetries.qq = 0;
        qrAutoRetries.qishui = 0;
        store.set({ open: true, tab: next, qr: null, qrPhase: 'idle', qrMessage: '', result: null, notice: null, error: null, errorProvider: null, copied: false });
        /* 先问主机功能开没开，再按最新登录态决定取不取码 */
        load().then(() => autoStartQr(next));
      }
      function close() {
        stopPolling();
        store.set({ open: false });
      }
      function selectTab(tab) {
        stopPolling();
        const fresh = qrProviderFor(tab);
        if (fresh) qrAutoRetries[fresh] = 0; /* 用户亲自切到这家 = 新会话，重新给一次自动续码机会 */
        store.set({ tab, qr: null, qrPhase: 'idle', qrMessage: '', result: null, notice: null, error: null, errorProvider: null });
        autoStartQr(tab);
      }
      /* 当前展开的平台若处于扫码模式且未登录，就自动取一张二维码（同一时刻只有一个二维码会话） */
      function qrProviderFor(tab) {
        if (tab === 'netease') return 'netease';
        if (tab === 'qq' && (store.getSnapshot().qqMode || 'qr') === 'qr') return 'qq';
        if (tab === 'qishui') return 'qishui';
        return null;
      }
      /* 自动取码的前提都在这里判：主机开着功能、这家没登录、当前没有进行中的二维码（open / 切页签 / 面板重渲染都走这里） */
      function autoStartQr(tab) {
        const s = store.getSnapshot();
        const provider = qrProviderFor(tab);
        if (provider && s.enabled && !isConnected(provider) && s.qrPhase === 'idle') startQr(provider);
      }
      async function startQr(provider = 'netease') {
        const seq = stopPolling();
        store.set({ qr: null, qrPhase: 'loading', qrMessage: '', error: null, errorProvider: null });
        try {
          let qr;
          if (provider === 'qq') {
            /* QQ 的二维码是 ptlogin 下发的图片：主机已解成模块矩阵（解不出就退回 PNG data URL） */
            const res = await api.likedSyncQqQr();
            const matrix = res && res.matrix && Array.isArray(res.matrix.modules) && res.matrix.size > 0
              ? { size: res.matrix.size, modules: Uint8Array.from(res.matrix.modules) } : null;
            if (!res || !res.key || (!matrix && !res.png)) throw new Error('QR unavailable');
            qr = { provider, key: res.key, matrix, png: res.png || null };
          } else if (provider === 'qishui') {
            /* 汽水（抖音 passport）：二维码内容用主机拼的官方 PC 扫码路由 url（服务端 PNG 里编的 sdk-next 页面已 404），
               本地画成 SVG（比服务端那张 512px RGBA PNG 稀疏、自带静区、能按需要放大）；主机没给 url 才退回 PNG */
            const res = await api.likedSyncQishuiQr();
            const matrix = res && res.url ? qrEncode(res.url) : null;
            if (!res || !res.key || (!matrix && !res.png)) throw new Error('QR unavailable');
            qr = { provider, key: res.key, url: res.url || null, matrix, png: res.png || null, expiresIn: res.expiresIn || null, unsigned: res.signed === false };
          } else {
            const res = await api.likedSyncNeteaseQr();
            const matrix = qrEncode(res && res.url);
            if (!matrix) throw new Error('QR too long');
            qr = { provider, key: res.key, url: res.url, matrix };
          }
          if (seq !== pollSeq) return;
          store.set({ qr, qrPhase: 'waiting', qrMessage: '' });
          pollQr(provider, qr.key, seq);
        } catch (err) {
          if (seq !== pollSeq) return;
          store.set({ qrPhase: 'error', qrMessage: (err && err.message) || String(err) });
        }
      }
      async function pollQr(provider, key, seq) {
        try {
          const r = provider === 'qq' ? await api.likedSyncQqQrPoll(key)
            : provider === 'qishui' ? await api.likedSyncQishuiQrPoll(key) : await api.likedSyncNeteaseQrPoll(key);
          if (seq !== pollSeq) return;
          const code = r && r.code;
          if (code === 803) {
            store.set({ qrPhase: 'done', qrMessage: (r && r.message) || '', notice: r && r.account ? { provider, nickname: r.account.nickname || '' } : null });
            await load();
            /* 新用户路径：扫码成功 = 登录完成 → 不用再点一次，直接导入 */
            await sync(provider);
            return;
          }
          if (code === 800 && qrAutoRetries[provider] < 1 && isConnected(provider) === false) {
            /* 二维码 2 分钟到期是常态（新用户 often 来不及）：不打扰用户，自动换一张；每家只自动续一次 */
            qrAutoRetries[provider]++;
            store.set({ qrPhase: 'loading', qrMessage: '', qr: null });
            startQr(provider);
            return;
          }
          if (code === 800 || code === 804) {
            /* 800 = 服务端说过期（文案通用即可）；804 = 风控等，把服务端原话带给用户 */
            store.set({ qrPhase: 'expired', qrMessage: code === 804 ? ((r && r.message) || '') : '' });
            return;
          }
          store.set({ qrPhase: code === 802 ? 'confirmed' : 'waiting', qrMessage: (r && r.message) || '' });
          pollTimer = setTimeout(() => { pollTimer = null; pollQr(provider, key, seq); }, 2000);
        } catch (err) {
          if (seq !== pollSeq) return;
          /* 主机只对未知/过期 key 返回 404；其余按过期处理，让用户重新生成。 */
          store.set({ qrPhase: 'expired', qrMessage: (err && err.message) || String(err) });
        }
      }
      /* QQ 登录方式切换：手机 QQ 扫码（默认）/ 粘贴 Cookie（微信登录的账号） */
      function setQqMode(mode) {
        const next = mode === 'cookie' ? 'cookie' : 'qr';
        const s = store.getSnapshot();
        if (s.qqMode === next) return;
        stopPolling();
        qrAutoRetries.qq = 0;
        store.set({ qqMode: next, qr: null, qrPhase: 'idle', qrMessage: '', result: null, notice: null, error: null, errorProvider: null });
        if (s.open && s.tab === 'qq' && next === 'qr') startQr('qq');
      }
      function setQqCookie(value) {
        store.set({ qqCookie: String(value || ''), error: null, errorProvider: null });
      }
      async function connectQq() {
        const cookie = (store.getSnapshot().qqCookie || '').trim();
        if (!cookie) { store.set({ error: 'importCookieEmpty', errorProvider: 'qq' }); return; }
        /* connecting 一直保持到自动导入结束：粘贴即连接期间不能再触发一次 */
        store.set({ connecting: true, error: null, errorProvider: null, result: null });
        try {
          const res = await api.likedSyncQqConnect(cookie);
          store.set({ qqCookie: '', notice: { provider: 'qq', nickname: (res && res.account && res.account.nickname) || '' } });
          await load();
          await sync('qq');
        } catch (err) {
          store.set({ error: (err && err.message) || String(err), errorProvider: 'qq' });
        } finally {
          store.set({ connecting: false });
        }
      }
      async function sync(provider) {
        if (store.getSnapshot().syncing) return;
        store.set({ syncing: provider, error: null, errorProvider: null, result: null, notice: null });
        try {
          const res = await api.likedSyncAction(provider, 'sync');
          store.set({ syncing: null, result: Object.assign({ provider }, res || {}) });
          if (onChange) onChange(provider, res);
        } catch (err) {
          store.set({ syncing: null, error: (err && err.message) || String(err), errorProvider: provider });
        }
        await load();
      }
      async function disconnect(provider) {
        store.set({ error: null, errorProvider: null, result: null });
        try { await api.likedSyncAction(provider, 'disconnect'); } catch (err) { store.set({ error: (err && err.message) || String(err), errorProvider: provider }); }
        await load();
        if (store.getSnapshot().open && qrProviderFor(provider) === provider) startQr(provider);
      }
      /* QQ：「复制命令」把 copy(document.cookie) 写进剪贴板，用户到 y.qq.com 的 Console 里粘贴执行 */
      async function copyCookieCommand() {
        const cmd = 'copy(document.cookie)';
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(cmd);
          } else {
            const ta = typeof document !== 'undefined' && document.createElement ? document.createElement('textarea') : null;
            if (!ta) return false;
            ta.value = cmd;
            ta.setAttribute('readonly', '');
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
            document.body.removeChild(ta);
            if (!ok) return false;
          }
        } catch {
          return false;
        }
        store.set({ copied: true });
        if (copiedTimer) clearTimeout(copiedTimer);
        copiedTimer = setTimeout(() => store.set({ copied: false }), 2000);
        return true;
      }
      /* 在新标签页打开外部网址（QQ 音乐网页版登录） */
      function openUrl(url) {
        try {
          if (typeof window !== 'undefined' && typeof window.open === 'function') window.open(url, '_blank', 'noopener,noreferrer');
        } catch { /* 宿主禁止弹窗时静默：用户可手动打开 */ }
      }
      function dispose() { stopPolling(); if (copiedTimer) { clearTimeout(copiedTimer); copiedTimer = null; } }
      return { source: store, load, open, close, selectTab, autoStartQr, startQr, setQqMode, setQqCookie, connectQq, sync, disconnect, copyCookieCommand, openUrl, dispose };
    }

    function createPreviewService(api) {
      const store = createStore({ status: 'idle', item: null, error: null });
      let timer = null;
      function stopTimer() { if (timer) { clearTimeout(timer); timer = null; } }
      function poll(ready) {
        stopTimer();
        timer = setTimeout(async () => {
          try {
            const s = await api.previewStatus();
            if (s && s.status === 'ready' && s.audioUrl) { store.set({ status: 'idle', item: null }); ready({ audioUrl: s.audioUrl }); return; }
            if (s && s.status === 'fail') { store.set({ status: 'idle', item: null, error: s.error || null }); ready({ error: s.error || '试听失败' }); return; }
            if (s && (s.status === 'downloading' || s.running)) { poll(ready); return; }
          } catch { /* transient — keep polling a bit */ }
          poll(ready);
        }, 2000);
      }
      async function start(item, ready) {
        const snap = store.getSnapshot();
        if (snap.item && snap.item.artist === item.artist && snap.item.title === item.title) return;
        store.set({ status: 'downloading', item, error: null });
        try {
          const res = await api.preview({
            artist: item.artist, title: item.title, album: item.album,
            durationMs: item.durationMs, coverUrl: item.coverUrl, verification: item.verification,
          });
          if (res && res.status === 'ready' && res.audioUrl) {
            store.set({ status: 'idle', item: null });
            ready({ audioUrl: res.audioUrl });
          } else {
            poll(ready);
          }
        } catch (err) {
          store.set({ status: 'idle', item: null, error: (err && err.message) || String(err) });
          ready({ error: (err && err.message) || String(err) });
        }
      }
      function dispose() { stopTimer(); }
      return { source: store, start, dispose };
    }

    /* ================================================================
     * 6a-b. Online playlists service — 各平台「我的歌单」（清单 §3.17，只读）
     *   哪些平台有这个能力、登没登录：以 liked-sync 的 status 为准（providers[平台].playlists.kinds + connected），
     *   界面按声明出来，不写死哪几家。每个平台各自加载：QQ 挂了只坏 QQ 那一组，网易云照常；
     *   退出登录 → 那一组消失、开着的歌单跟着关掉。歌单里的歌都带平台 id，取流直接能播（和 §3.16 配套）。
     * ================================================================ */
    const ONLINE_PAGE = 100;
    function createOnlinePlaylistsService(api) {
      /* providers[平台] = { state: 'idle'|'loading'|'ready'|'error', groups: [{ kind, items }], error }
       * open = { provider, id, name, coverUrl, trackCount, kind, tracks, state: 'loading'|'ready'|'empty'|'error', error, offset, more, busy } */
      const store = createStore({ loaded: false, providers: {}, open: null });
      const loadSeq = {};
      let openSeq = 0;
      const hasCap = (p) => !!(p && p.connected && p.playlists && Array.isArray(p.playlists.kinds) && p.playlists.kinds.length);
      function setProvider(provider, patch) {
        const cur = store.getSnapshot().providers;
        store.set({ providers: Object.assign({}, cur, { [provider]: Object.assign({}, cur[provider] || { state: 'idle', groups: [], error: '' }, patch) }) });
      }
      /* 哪些平台有歌单能力且登录着（status 回不来 = 主机一时够不着 → 原样不动，不清入口；主机没这条路由 → 一组都不出）；已经拿过的平台不重拉 */
      async function sync() {
        let status = null;
        try { status = await api.likedSyncStatus(); } catch { return Object.keys(store.getSnapshot().providers); }
        const all = (status && status.providers) || {};
        const on = Object.keys(all).filter((p) => hasCap(all[p])).sort();
        const cur = store.getSnapshot().providers;
        const providers = {};
        for (const p of on) providers[p] = cur[p] || { state: 'idle', groups: [], error: '' };
        const open = store.getSnapshot().open;
        store.set({ loaded: true, providers, open: open && on.indexOf(open.provider) >= 0 ? open : null });
        for (const p of on) if (providers[p].state === 'idle') load(p);
        return on;
      }
      /* 一个平台的歌单列表；失败只坏这一组（一句人话 + 重试）。同平台晚到的旧回包不认 */
      async function load(provider) {
        if (!api || typeof api.onlinePlaylists !== 'function') return;
        const mine = (loadSeq[provider] || 0) + 1;
        loadSeq[provider] = mine;
        setProvider(provider, { state: 'loading', error: '' });
        let list = null;
        try {
          list = await api.onlinePlaylists(provider);
        } catch (err) {
          if (loadSeq[provider] === mine) setProvider(provider, { state: 'error', error: (err && err.message) || String(err) });
          return;
        }
        if (loadSeq[provider] !== mine || !store.getSnapshot().providers[provider]) return;
        const items = (Array.isArray(list) ? list : []).filter((p) => p && p.id != null && p.name);
        const kinds = items.map((p) => p.kind || 'own').filter((v, i, a) => a.indexOf(v) === i);
        setProvider(provider, { state: 'ready', error: '', groups: kinds.map((kind) => ({ kind, items: items.filter((p) => (p.kind || 'own') === kind) })) });
      }
      function openPlaylist(pl) {
        if (!pl || !pl.provider || pl.id == null) return;
        openSeq++;
        store.set({ open: { provider: pl.provider, id: String(pl.id), name: pl.name || '', coverUrl: pl.coverUrl || null, trackCount: pl.trackCount || 0,
          kind: pl.kind || 'own', tracks: [], state: 'loading', error: '', offset: 0, more: false, busy: false } });
        fetchPage();
      }
      function close() { openSeq++; store.set({ open: null }); }
      /* 一页 100 首；同一首（平台 id 相同）只在第一次出现时留下；关掉 / 换歌单之后晚到的回包丢弃 */
      async function fetchPage() {
        const cur = store.getSnapshot().open;
        if (!cur || cur.busy || (cur.state !== 'loading' && !cur.more) || !api || typeof api.onlinePlaylistTracks !== 'function') return;
        const mine = openSeq;
        store.set({ open: Object.assign({}, cur, { busy: true }) });
        let page = null;
        try {
          page = await api.onlinePlaylistTracks(cur.provider, cur.id, cur.offset, ONLINE_PAGE);
        } catch (err) {
          const now = store.getSnapshot().open;
          if (mine === openSeq && now) store.set({ open: Object.assign({}, now, { busy: false, state: now.tracks.length ? 'ready' : 'error', error: (err && err.message) || String(err) }) });
          return;
        }
        const now = store.getSnapshot().open;
        if (mine !== openSeq || !now) return;
        const seen = new Set(now.tracks.map((tr) => String(tr.platformId)));
        const add = [];
        const raw = (page && Array.isArray(page.tracks) ? page.tracks : []);
        for (const tr of raw) {
          if (!tr || tr.platformId == null || seen.has(String(tr.platformId))) continue;
          seen.add(String(tr.platformId));
          add.push(tr);
        }
        const meta = (page && page.playlist) || {};
        const total = now.tracks.length + add.length;
        store.set({ open: Object.assign({}, now, {
          tracks: now.tracks.concat(add), offset: now.offset + raw.length, more: !!(page && page.more),
          state: total ? 'ready' : 'empty', error: '', busy: false,
          name: meta.name || now.name, coverUrl: meta.coverUrl || now.coverUrl, trackCount: meta.trackCount || now.trackCount || total }) });
      }
      /* 下一页；第一页没拿到（或翻页失败）也能再试 */
      function loadMore() {
        const cur = store.getSnapshot().open;
        if (!cur || cur.busy) return;
        if (cur.state === 'error' && !cur.tracks.length) store.set({ open: Object.assign({}, cur, { state: 'loading', error: '' }) });
        fetchPage();
      }
      /* 歌单里的歌 → 播放器认的曲目：id 带 online: 前缀（主机只认曲库 id，这类不上报）、带平台 id 取流直接播、sources 给行尾平台小标用 */
      function trackOf(provider, tr) {
        const pid = String(tr.platformId);
        const sources = {};
        sources[provider] = { id: pid };
        return {
          id: 'online:' + provider + ':' + pid, platformId: pid, provider,
          title: tr.title || '', artist: tr.artist || '', album: tr.album || '',
          coverUrl: tr.coverUrl || null, duration: tr.durationMs ? Math.round(tr.durationMs / 1000) : null,
          durationMs: tr.durationMs || null,
          audioUrl: '/dsh-music/stream?provider=' + encodeURIComponent(provider) + '&id=' + encodeURIComponent(pid),
          sources,
          /* 三十四期：播放器装它之前先问主机「原平台给不给整首」，只给试听就换源（见 createFullTrackResolver） */
          onlineSource: { provider, id: pid },
        };
      }
      function tracksOf(open) { return ((open && open.tracks) || []).map((tr) => trackOf(open.provider, tr)); }
      return { source: store, sync, load, openPlaylist, close, loadMore, tracksOf, trackOf };
    }

    /* ================================================================
     * 6a-c. Platform reco service — 平台推荐聚合（网易云 / QQ / 汽水，只读）
     *   按平台独立切换与缓存，保留各平台辨识度；未登录 / 401 仅在该平台分区内引导，
     *   不影响本地推荐与其他平台。选中平台记忆到已有 dsh-music.prefs（不增存储键）。
     * ================================================================ */
    function createPlatformRecoService(api) {
      const store = createStore({
        loaded: false,
        loading: false,
        error: null,
        platforms: [],
        selected: null,
        byProvider: {},
      });
      const seqByProvider = {};
      let listSeq = 0;

      function trackOf(provider, tr) {
        const pid = String(tr.platformId);
        const sources = {};
        sources[provider] = { id: pid };
        return {
          id: 'online:' + provider + ':' + pid,
          platformId: pid,
          provider,
          title: tr.title || '',
          artist: tr.artist || '',
          album: tr.album || '',
          coverUrl: tr.coverUrl || null,
          duration: tr.durationMs ? Math.round(tr.durationMs / 1000) : null,
          durationMs: tr.durationMs || null,
          reason: tr.reason || null,
          audioUrl: '/dsh-music/stream?provider=' + encodeURIComponent(provider) + '&id=' + encodeURIComponent(pid),
          sources,
          onlineSource: { provider, id: pid },
        };
      }

      function pickDefault(platforms, currentSelected) {
        if (!platforms.length) return null;
        const byId = Object.fromEntries(platforms.map((p) => [p.id, p]));
        const firstSigned = platforms.find((p) => p.signedIn);
        const saved = readPrefs().recoPlatform;
        const prefer = currentSelected && byId[currentSelected] ? currentSelected
          : (saved && byId[saved] ? saved : null);
        if (prefer) {
          if (byId[prefer].signedIn || !firstSigned) return prefer;
          if (currentSelected && byId[currentSelected]) return currentSelected;
        }
        return firstSigned ? firstSigned.id : platforms[0].id;
      }

      function patchProvider(provider, patch) {
        const cur = store.getSnapshot().byProvider;
        const prev = cur[provider] || { status: 'idle', refreshing: false, data: null, error: null };
        store.set({ byProvider: Object.assign({}, cur, { [provider]: Object.assign({}, prev, patch) }) });
      }

      async function load(provider, { force = false } = {}) {
        if (!provider || !api || typeof api.recoPlatform !== 'function') return null;
        const mine = (seqByProvider[provider] = (seqByProvider[provider] || 0) + 1);
        const prev = store.getSnapshot().byProvider[provider];
        if (force && prev && prev.data) {
          patchProvider(provider, { refreshing: true, error: null });
        } else {
          patchProvider(provider, { status: 'loading', refreshing: !!force, error: null });
        }
        try {
          const data = force && typeof api.recoPlatformRefresh === 'function'
            ? await api.recoPlatformRefresh(provider)
            : await api.recoPlatform(provider);
          if (mine !== seqByProvider[provider]) return null;
          const snap = store.getSnapshot();
          const nextPlatforms = data && data.authExpired
            ? snap.platforms.map((p) => (p.id === provider ? Object.assign({}, p, { signedIn: false }) : p))
            : snap.platforms;
          const nextBy = Object.assign({}, snap.byProvider, {
            [provider]: { status: 'ready', refreshing: false, data, error: null },
          });
          store.set({ platforms: nextPlatforms, byProvider: nextBy });
          return data;
        } catch (err) {
          if (mine !== seqByProvider[provider]) return null;
          const msg = (err && err.message) || String(err);
          const curPrev = store.getSnapshot().byProvider[provider];
          if (curPrev && curPrev.data) {
            patchProvider(provider, { refreshing: false, error: msg });
          } else {
            patchProvider(provider, { status: 'error', refreshing: false, error: msg });
          }
          return null;
        }
      }

      async function loadPlatforms({ force = false } = {}) {
        if (!api || typeof api.recoPlatforms !== 'function') return [];
        const mine = ++listSeq;
        store.set({ loading: true, error: null });
        try {
          const res = await api.recoPlatforms();
          if (mine !== listSeq) return store.getSnapshot().platforms;
          const list = Array.isArray(res && res.platforms) ? res.platforms : [];
          const snap = store.getSnapshot();
          const prevMap = Object.fromEntries(snap.platforms.map((p) => [p.id, p]));
          const nextBy = Object.assign({}, snap.byProvider);
          for (const p of list) {
            const old = prevMap[p.id];
            const changed = old && (old.signedIn !== p.signedIn || (old.uid || '') !== (p.uid || ''));
            if (changed || (!p.signedIn && nextBy[p.id] && nextBy[p.id].data && nextBy[p.id].data.signedIn)) {
              delete nextBy[p.id];
            }
          }
          const selected = pickDefault(list, snap.selected);
          store.set({ loaded: true, loading: false, error: null, platforms: list, selected, byProvider: nextBy });
          const selMeta = list.find((p) => p.id === selected);
          const selEntry = selected ? nextBy[selected] : null;
          if (selMeta && selMeta.signedIn && (force || !selEntry || selEntry.status === 'idle')) {
            load(selected, { force: false });
          }
          return list;
        } catch (err) {
          if (mine !== listSeq) return store.getSnapshot().platforms;
          store.set({ loaded: true, loading: false, error: (err && err.message) || String(err) });
          return store.getSnapshot().platforms;
        }
      }

      function select(provider) {
        const snap = store.getSnapshot();
        const meta = snap.platforms.find((p) => p.id === provider);
        if (!meta) return;
        writePrefs({ recoPlatform: provider });
        store.set({ selected: provider });
        const entry = snap.byProvider[provider];
        if (meta.signedIn && (!entry || entry.status === 'idle' || entry.status === 'error')) {
          load(provider, { force: false });
        }
      }

      function refresh(provider) {
        const id = provider || store.getSnapshot().selected;
        if (!id) return Promise.resolve(null);
        return load(id, { force: true });
      }

      function forget() {
        listSeq++;
        for (const k of Object.keys(seqByProvider)) seqByProvider[k] = (seqByProvider[k] || 0) + 1;
        store.set({ loaded: false, loading: false, error: null, byProvider: {} });
      }

      return { source: store, loadPlatforms, select, load, refresh, forget, trackOf };
    }

    /* ================================================================
     * 6b. Warm service —「缓存转圈」反馈（十期②）
     * pending 里为正在缓存的行；试听缓存同一时刻只能跑一首（Host 单 job +
     * 共享管线锁），所以这里串行预热：整栏播放时整栏行同时转圈，每首就绪
     * 立即解除该行转圈并追加到队列（首首就绪即开播）。同一时间只跑一轮，
     * 转圈期间再点任何一首都被忽略，避免连点重复下载。
     * ================================================================ */
    function createWarmService(preview, player, api, t) { /* t：取流失败原因要说人话（§3.16 第 4 步） */
      const store = createStore({ pending: {}, running: false, rows: [] });
      /* 0.8.29 取流对齐：有平台导入 id 的条目（喜欢列表）→ 先问平台要临时播放地址
       * （主机 stream.js，4 分钟缓存）；平台给得出地址就直接走宿主代理开播，
       * 不下载、不占试听管线；平台给不出（NO_STREAM）→ null，回到既有下载 / 试听流程。
       * 平台顺序与主机 platformIds 同序：netease → qq → qishui（第一个可用者胜出）。
       * §3.16 在线歌直接播：连平台 id 都没有 → api.playSource（主机按歌手 + 歌名搜，
       * 命中写回 sources）再取流；主机也搜不到 → 接着问 stream-find（别的平台 / YouTube 找同一个录音），
       * 也没有 → null，回试听 / 入库。下载是最后一步，不在这儿提前。
       * 整首优先：这里只把「整首」当取流结果。平台只给 30s 试听的不算——记进 clips，等整首下载也不成时才轮到它
       * （见 fullThenDownload）。给出过整首取流的条目记进 streamable：开播后放不出来时，播放器才知道拿哪个条目去自动下载。 */
      const STREAM_PROVIDERS = ['netease', 'qq', 'qishui'];
      const clips = new Map(); // likeKey(item) → 平台的 30s 试听候选（最后的退路）
      const streamable = new Map(); // 'preview:<key>' → 给出过整首取流的条目（开播失败时自动下载用）
      /* 记下「这条整首取流是这个条目给的」，原样返回 */
      function gaveStream(item, stream) {
        streamable.set('preview:' + likeKey(item), item);
        return stream;
      }
      /* onNoStream（可选）：每个平台都给不出整首时，把最后一个平台的原因 { platform, case, message } 告诉它（§3.16 第 4 步） */
      async function streamFirst(item, onNoStream) {
        if (!item || !item.title || !api || typeof api.streamInfo !== 'function') return null;
        clips.delete(likeKey(item)); // 每次查取流都以这一次的结论为准：上一次留下的试听候选先作废
        const ids = [];
        const sources = item.sources && typeof item.sources === 'object' ? item.sources : {};
        for (const p of STREAM_PROVIDERS) {
          const src = sources[p];
          if (src && src.id != null && String(src.id).trim()) ids.push({ platform: p, id: String(src.id).trim() });
        }
        /* 条目自带的平台 id（新歌栏：platform: { source, id }）：和 sources 一样直接拿来取流，不必按歌手 + 歌名重搜 */
        const own = item.platform;
        if (own && STREAM_PROVIDERS.indexOf(own.source) >= 0 && own.id != null && String(own.id).trim()
          && !ids.some((x) => x.platform === own.source)) ids.push({ platform: own.source, id: String(own.id).trim() });
        if (!ids.length && typeof api.playSource === 'function') {
          const hit = await api.playSource(likeKey(item)).catch(() => null);
          if (hit && hit.platform && hit.id != null) ids.push({ platform: hit.platform, id: String(hit.id) });
        }
        let last = null; // 最后一个平台为什么给不出整首
        let fallback = null; // 只给 30 秒试听的候选：别的平台也没有整首时用它（总比不能播强）
        for (const { platform, id } of ids) {
          let info = null;
          try {
            info = await api.streamInfo(platform, id);
          } catch (err) {
            last = { platform, case: 'upstream', message: (err && err.message) || '' }; // 主机没应答 / 网络断了
            continue;
          }
          if (info && info.ok && info.url) {
            const cand = {
              provider: platform, id,
              audioUrl: '/dsh-music/stream?provider=' + encodeURIComponent(platform) + '&id=' + encodeURIComponent(id),
              /* §3.16 平台只给 30s 试听（freeTrialInfo）：到点自动切下一首 */
              preview: !!info.preview,
              clipStartMs: info.clipStartMs == null ? null : info.clipStartMs,
              resolved: true, // 已经问过平台：播放器别再为它多查一次整首
            };
            /* 三十四期：整首优先——试听不当命中，继续问别的平台 / 下面再找别的上传 */
            if (!cand.preview) return gaveStream(item, cand);
            fallback = fallback || cand;
            last = { platform, case: 'preview', message: '' };
            continue;
          }
          last = { platform, case: (info && info.case) || 'no-audio', message: (info && info.message) || '' };
        }
        /* 原平台都没有整首（或连平台 id 都没搜到）：主机到别的平台按歌名 + 时长找同名录音（stream-find，整首才收） */
        if (typeof api.streamFind === 'function' && item.title) {
          const hit = await api.streamFind({
            title: item.title || '', artist: item.artist || '',
            durationMs: Number(item.durationMs) || 0,
            skip: ids.map((x) => x.platform + ':' + String(x.id)),
          }).catch(() => null);
          if (hit && hit.ok && hit.provider && hit.id != null) {
            return gaveStream(item, {
              provider: hit.provider, id: String(hit.id),
              audioUrl: '/dsh-music/stream?provider=' + encodeURIComponent(hit.provider) + '&id=' + encodeURIComponent(hit.id),
              preview: false, clipStartMs: null, resolved: true, fullFrom: hit,
            });
          }
        }
        /* 只剩 30s 试听：不当取流结果（整首优先——调用方先去下载整首），记下来留给最后；原因照旧告诉调用方 */
        if (fallback) clips.set(likeKey(item), fallback);
        if (last && typeof onNoStream === 'function') {
          try { onNoStream(last); } catch { /* 只是提示：调用方出错不影响回退 */ }
        }
        return null;
      }
      /* streamFirst 记下的 30s 试听候选（没有 = null） */
      function previewClip(item) {
        return (item && clips.get(likeKey(item))) || null;
      }
      function isPending(item) {
        return !!store.getSnapshot().pending[likeKey(item)];
      }
      /* 二十七期：浮层里的试听行（与下载的 matching 行同形）：loading / queued → ready / error；
       * 就绪 / 失败的行留 12s 让人看见结果再收走；同一首在留档期内再点 → 原行翻回 loading（旧计时器作废） */
      let rowSeq = 0;
      const rowTimers = new Map();
      function rowStatus(item, status, extra) {
        const key = likeKey(item);
        const cur = store.getSnapshot().rows || [];
        const idx = cur.findIndex((r) => r.key === key);
        const base = idx >= 0 ? cur[idx] : {
          id: 'p' + (++rowSeq), key, artist: item.artist || '', title: item.title || '',
          album: item.album || '', coverUrl: item.coverUrl || null, durationMs: item.durationMs || null,
        };
        const row = Object.assign({}, base, extra || {}, { status });
        const rows = idx >= 0 ? cur.map((r, i) => (i === idx ? row : r)) : cur.concat([row]);
        if (status === 'loading' || status === 'queued') {
          const oldT = rowTimers.get(row.id);
          if (oldT) { clearTimeout(oldT); rowTimers.delete(row.id); }
        }
        store.set({ rows });
        return row.id;
      }
      function rowDone(item, status, extra) {
        const id = rowStatus(item, status, extra);
        const oldT = rowTimers.get(id);
        if (oldT) clearTimeout(oldT);
        rowTimers.set(id, setTimeout(() => {
          rowTimers.delete(id);
          const rows = (store.getSnapshot().rows || []).filter((r) => r.id !== id);
          store.set({ rows });
        }, 12000));
      }
      /* 纯在线取流就绪时撤掉寻源中的占位行，避免右下角弹出或残留「试听缓存」 */
      function rowRemove(item) {
        const key = likeKey(item);
        const cur = store.getSnapshot().rows || [];
        const hit = cur.find((r) => r.key === key);
        if (!hit) return;
        const oldT = rowTimers.get(hit.id);
        if (oldT) { clearTimeout(oldT); rowTimers.delete(hit.id); }
        store.set({ rows: cur.filter((r) => r.key !== key) });
      }
      function mark(items, on) {
        const next = Object.assign({}, store.getSnapshot().pending);
        for (const it of items || []) {
          const key = likeKey(it);
          if (on) next[key] = true;
          else delete next[key];
        }
        store.set({ pending: next });
      }
      /* §3.16 stream → track：带上 preview / clipStartMs（平台只给 30s 试听时到点自动切歌） */
      function trackOf(item, audioUrl, stream) {
        return {
          id: 'preview:' + likeKey(item),
          title: item.title, artist: item.artist, album: item.album,
          coverUrl: item.coverUrl || null, audioUrl, duration: null,
          durationMs: item.durationMs || null,
          sources: item.sources || null,
          verification: item.verification || null,
          preview: !!(stream && stream.preview),
          clipStartMs: stream && stream.clipStartMs != null ? stream.clipStartMs : null,
          /* 三十四期：这个地址已经由 streamFirst 问过平台（含换源），播放器不用再查一遍 */
          fullChecked: !!(stream && stream.resolved),
          fullFrom: (stream && stream.fullFrom) || null,
        };
      }
      function warmOne(item) {
        return new Promise((resolve) => { preview.start(item, (res) => resolve(res || {})); });
      }
      /* 整首优先的收尾：没有可播的整首取流 → 先把整首下载下来（试听缓存，不入库）；
       * 进入此处才真正开始本地试听缓存，切为 mode:'cache' 让右下角「试听缓存」浮层呈现进度。
       * 下载也不成 → 才轮到平台给的 30s 试听（streamFirst 记在 clips 里的）。
       * 回 { tr, err }：tr = 能播的那条（下载的文件 / 试听流），都没有 = null；err = 下载没成的原因（行上 / 提示要说）。 */
      async function fullThenDownload(item) {
        rowStatus(item, 'loading', { mode: 'cache' });
        const res = await warmOne(item);
        if (res && res.audioUrl) return { tr: trackOf(item, res.audioUrl), err: null };
        const clip = clips.get(likeKey(item));
        return { tr: clip ? trackOf(item, clip.audioUrl, clip) : null, err: (res && res.error) || '' };
      }
      /* 把就绪的一条交给播放器：replace（或现在没在放）= 从它起播，否则追加到队列。 */
      function handleTrack(item, tr, replace) {
        if (!tr || !tr.audioUrl) return false;
        if (replace || !player.source.getSnapshot().track) player.playTracks([tr], 0);
        else player.appendTrack(tr);
        return true;
      }
      /* Whole column: local hits start instantly, the rest warm serially. */
      async function playList(items, findLocal) {
        if (store.getSnapshot().running) return { busy: true };
        const list = items || [];
        const localTracks = [];
        const remote = [];
        for (const it of list) {
          if (!it) continue;
          const lc = findLocal ? findLocal(it) : null;
          if (lc) {
            if (!localTracks.some((tr) => tr.id === lc.id)) localTracks.push(lc);
          } else {
            const hasSources = it.sources && typeof it.sources === 'object' && Object.keys(it.sources).length > 0;
            /* 0.8.29 取流对齐：有平台导入 id 的条目（未核实也能取流）或有核实的 → 可远程播 */
            if (hasSources || it.verification) remote.push(it);
          }
        }
        let started = false;
        if (localTracks.length) {
          player.playTracks(localTracks, 0);
          started = true;
        }
        if (!remote.length) return;
        mark(remote, true);
        /* 先按 mode:'stream' 标出排队 / 寻源中（驱动行级转圈但不误弹「试听缓存」）；真正落盘下载才切 mode:'cache' */
        for (const it of remote) rowStatus(it, 'queued', { mode: 'stream' });
        store.set({ running: true });
        let firstError = null;
        try {
          for (const it of remote) {
            rowStatus(it, 'loading', { mode: 'stream' });
            /* 0.8.29 取流对齐：远程条目先问平台要临时地址（不下载、不占试听管线）；
             * 平台无流（或只有 30s 试听）→ 先下载整首，下载不成才播试听（fullThenDownload）。 */
            let why = ''; // 平台为什么给不出整首（§3.16 第 4 步）：回退预热也没成时，行上先说这一句
            const stream = await streamFirst(it, (r) => { why = t ? streamWhyText(t, r) : ''; }).catch(() => null);
            if (stream) {
              const tr = trackOf(it, stream.audioUrl, stream);
              if (!started) { player.playTracks([tr], 0, { source: { kind: 'likes' } }); started = true; }
              else player.appendTrack(tr);
              mark([it], false);
              rowRemove(it);
              continue;
            }
            const got = await fullThenDownload(it);
            mark([it], false);
            const note = joinNotes(why, got.err); // 平台的原因在前、下载没成的原因在后
            if (!got.tr && note && !firstError) firstError = note;
            const ok = handleTrack(it, got.tr, !started);
            rowDone(it, ok ? 'ready' : 'error', ok
              ? { mode: 'cache', audioUrl: got.tr.audioUrl, preview: !!got.tr.preview, clipStartMs: got.tr.clipStartMs ?? null }
              : { mode: 'cache', note: note || '试听失败' });
            if (ok) started = true;
          }
        } finally {
          mark(remote, false);
          store.set({ running: false });
        }
        return { error: firstError };
      }
      /* Single row: only that row spins, and replaces current track on ready. */
      async function playOne(item) {
        if (store.getSnapshot().running) {
          return isPending(item) ? null : { busy: true };
        }
        /* 点了新的歌立刻停掉上一首，别让上一首在取流 / 预热期间继续唱几秒 */
        if (player && typeof player.pause === 'function') player.pause();
        mark([item], true);
        rowStatus(item, 'loading', { mode: 'stream' });
        store.set({ running: true });
        let err = null;
        try {
          /* 0.8.29 取流对齐：单行点播也先问平台要临时地址；无流（或只有 30s 试听）→ 先下载整首，下载不成才播试听。 */
          let why = ''; // 平台为什么给不出整首（§3.16 第 4 步）：回退预热也没成时，行上和提示里先说这一句
          const stream = await streamFirst(item, (r) => { why = t ? streamWhyText(t, r) : ''; }).catch(() => null);
          if (stream) {
            const tr = trackOf(item, stream.audioUrl, stream);
            player.playTracks([tr], 0);
            mark([item], false);
            rowRemove(item);
            return null;
          }
          const got = await fullThenDownload(item);
          const ok = handleTrack(item, got.tr, true);
          if (!ok && got.err) err = got.err;
          if (!ok && why && !err) err = why; // 下载没说出为什么 → 提示里说平台的原因
          /* 行上两句都说：平台为什么给不出整首在前、下载没成的原因在后 */
          const note = joinNotes(why, got.err);
          rowDone(item, ok ? 'ready' : 'error', ok
            ? { mode: 'cache', audioUrl: got.tr.audioUrl, preview: !!got.tr.preview, clipStartMs: got.tr.clipStartMs ?? null }
            : { mode: 'cache', note: note || '试听失败' });
        } finally {
          mark([item], false);
          store.set({ running: false });
        }
        return err ? { error: err } : null;
      }
      /* 「下一首播放 / 加入播放列表末尾」（未入库的歌）：同 playOne 一样先取流，就绪后不抢播——
       * next = 插到正在放的那首后面（没在放 = 直接播它），end = 排到队尾。取流期间当前歌播完了，
       * 就落在新的当前歌后面 / 队尾，不另外抢位。 */
      async function queueOne(item, where) {
        if (store.getSnapshot().running) {
          return isPending(item) ? null : { busy: true };
        }
        mark([item], true);
        rowStatus(item, 'loading', { mode: 'stream' });
        store.set({ running: true });
        let err = null;
        try {
          let why = '';
          const stream = await streamFirst(item, (r) => { why = t ? streamWhyText(t, r) : ''; }).catch(() => null);
          let tr = stream ? trackOf(item, stream.audioUrl, stream) : null;
          if (!tr) {
            const got = await fullThenDownload(item);
            tr = got.tr;
            if (!tr) { if (got.err) err = got.err; else if (why) err = why; }
          }
          if (tr) {
            if (where === 'end') player.queueEnd(tr);
            else player.playNext(tr);
            mark([item], false);
            if (stream) rowRemove(item);
            else rowDone(item, 'ready', { mode: 'cache', audioUrl: tr.audioUrl, preview: !!tr.preview, clipStartMs: tr.clipStartMs ?? null });
            return null;
          }
          mark([item], false);
          const note = joinNotes(why, (err || ''));
          rowDone(item, 'error', { mode: 'cache', note: note || '试听失败' });
        } finally {
          mark([item], false);
          store.set({ running: false });
        }
        return err ? { error: err } : null;
      }
      /* 取流开播后放不出来（播放器的失败收口问过来）：这条取流是这里给的、条目带核实记录（下得了）、现在没有别的预热在跑 → 能自动下载。
       * 同步问、同步答：答不了时播放器照旧当场报失败，不多等。 */
      function canRecoverStream(track) {
        const item = track ? streamable.get(track.id) : null;
        return !!item && !!item.verification && !store.getSnapshot().running;
      }
      /* 真去下载：下好了回能播的那条（下载的文件），没下成回 null（播放器按失败处理）。
       * 行上的转圈 / 结果和点播那一轮同一个样子。 */
      async function recoverStream(track) {
        const item = track ? streamable.get(track.id) : null;
        if (!item || store.getSnapshot().running) return null;
        mark([item], true);
        rowStatus(item, 'loading', { mode: 'cache' });
        store.set({ running: true });
        try {
          const res = await warmOne(item);
          const tr = res && res.audioUrl ? trackOf(item, res.audioUrl) : null;
          rowDone(item, tr ? 'ready' : 'error', tr ? { mode: 'cache', audioUrl: tr.audioUrl } : { mode: 'cache', note: (res && res.error) || '试听失败' });
          return tr;
        } finally {
          mark([item], false);
          store.set({ running: false });
        }
      }
      return { source: store, isPending, playList, playOne, queueOne, streamFirst, previewClip, canRecoverStream, recoverStream };
    }

    /* ================================================================
     * 6b-bis. 在线歌整首替换（三十四期 / host stream-find）
     * 在线歌单里的歌是「平台 id 直接取流」：平台的 VIP 条目会悄悄只给 30 秒试听，
     * 以前照样播、播到 30 秒就没了。现在开播前先问主机 stream-info：
     *   ① 原平台就是整首 → 照常播（不打扰）；
     *   ② 只给试听 / 要会员 / 地区没有 → 主机按歌名 + 时长到别的平台找同名整首；
     *   ③ 找到 → 换成那个平台的取流地址播，播放条挂「整首 · QQ 音乐」，toast 说清从哪儿换的；
     *   ④ 没找到 → 照旧播（试听仍按 30 秒标出来），toast 说明为什么没有整首（会员 / 买专辑）。
     * 每个「平台:id」只查一次（按会话缓存），来回切歌不重复等；主机没装这个接口时原样播。
     * ================================================================ */
    function createFullTrackResolver({ api, t, toast }) {
      const cache = new Map(); // 平台:id → { found, preview, why, told }
      const keyOf = (src) => src.provider + ':' + String(src.id);
      function onlineSourceOf(track) {
        if (track && track.onlineSource && track.onlineSource.provider && track.onlineSource.id != null) return track.onlineSource;
        const m = track && typeof track.audioUrl === 'string' ? /^\/dsh-music\/stream\?provider=([^&]+)&id=([^&]+)/.exec(track.audioUrl) : null;
        if (!m) return null;
        try { return { provider: decodeURIComponent(m[1]), id: decodeURIComponent(m[2]) }; } catch { return null; }
      }
      function streamUrl(provider, id) {
        return '/dsh-music/stream?provider=' + encodeURIComponent(provider) + '&id=' + encodeURIComponent(id);
      }
      async function resolve(track) {
        if (!track || typeof track !== 'object') return track;
        track.fullChecked = true; // 只查一次：resolve 回来的那份也带着它
        const src = onlineSourceOf(track);
        if (!src || !api) return track;
        const key = keyOf(src);
        let hit = cache.get(key);
        if (!hit) {
          hit = { found: null, preview: false, why: '', told: false };
          let info = null;
          try { info = await api.streamInfo(src.provider, String(src.id)); } catch { info = null; }
          if (info && info.ok && info.url && !info.preview) {
            cache.set(key, hit);
            return track; // 原平台就是整首：原样播，不多说
          }
          hit.preview = !!(info && info.preview);
          hit.why = (info && info.case) || (info && info.message) || '';
          if (typeof api.streamFind === 'function' && track.title) {
            const found = await api.streamFind({
              title: track.title || '', artist: track.artist || '',
              durationMs: Number(track.durationMs) || (Number(track.duration) ? Math.round(Number(track.duration) * 1000) : 0),
              skip: [key],
            }).catch(() => null);
            if (found && found.ok && found.provider && found.id != null) hit.found = found;
          }
          cache.set(key, hit);
        }
        const from = platformName(t, src.provider);
        if (hit.found) {
          const to = platformName(t, hit.found.provider);
          const tr = Object.assign({}, track, {
            audioUrl: streamUrl(hit.found.provider, hit.found.id),
            durationMs: hit.found.durationMs || track.durationMs || null,
            duration: hit.found.durationMs ? Math.round(hit.found.durationMs / 1000) : track.duration,
            preview: false, clipStartMs: null, fullChecked: true,
            fullFrom: { provider: hit.found.provider, id: String(hit.found.id), title: hit.found.title || track.title || '' },
          });
          if (toast) toast(fmt(t('fullSwapToast'), { title: track.title || '', from, to }));
          return tr;
        }
        /* 没换成：照旧播。是试听就把试听标出来；原因只说一次（切来切去不刷屏） */
        if (hit.preview) { track.preview = true; track.clipStartMs = null; }
        if (toast && !hit.told && (hit.preview || hit.why)) {
          hit.told = true;
          const why = hit.preview ? '' : streamWhyText(t, { platform: src.provider, case: hit.why });
          toast(fmt(t(why ? 'fullNoneToast' : 'fullNonePreviewToast'), { title: track.title || '', from, why }));
        }
        return track;
      }
      return { resolve, onlineSourceOf };
    }

