    /* ================================================================
     * 6. Library store
     * ================================================================ */
    /* ── §3.11 自动重扫：曲库事件流 ─────────────────────────────────────
     * 曲库文件夹里放进新歌、改名、删除 → 主机（library-watch.js）扫完往 /dsh-music/api/events 推一条
     * `event: library`。这里不用 EventSource：桌面版页面在 dsh-app:// 下，那条路给不给 EventSource 用
     * 没有保证；统一走 fetch 流式读，和其它接口同一条转发路径。三道保险：
     *   ① 连上后 SSE_HELLO_TIMEOUT_MS 内一个字节都没收到 → 判定这条路把流攒着不放，退回定时问
     *      /dsh-music/api/library/version（只回两个数，不拖整份曲库）；
     *   ② 断了（主机重启 / 睡醒）按退避重连：1 秒起步、翻倍、封顶 SSE_RETRY_MAX_MS；连着 SSE_GIVE_UP 次连都连不上
     *      一个字节（或主机明确回「没有这条路由」）才死心，退回轮询；
     *   ③ SSE_STALE_MS 没收到任何字节（主机每 25 秒心跳一次）→ 这条连接多半已经死了，掐掉重连。
     * 事件只带「扫到第几版」：和手里的一样就不动，不一样才重拉列表。 */
    const SSE_HELLO_TIMEOUT_MS = 8000;
    const SSE_POLL_MS = 20000;
    const SSE_RETRY_MAX_MS = 30000;
    const SSE_GIVE_UP = 3;
    const SSE_STALE_MS = 70000;
    /* SSE 的一帧（空行之前的那几行）：只认 event / data 两栏；`:` 开头是注释（主机的心跳），没有 data 的帧等于没说 */
    function parseSseFrame(frame) {
      const lines = String(frame).split('\n');
      let event = 'message';
      const data = [];
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        if (line === '' || line.charAt(0) === ':') continue;
        const colon = line.indexOf(':');
        const field = colon < 0 ? line : line.slice(0, colon);
        let value = colon < 0 ? '' : line.slice(colon + 1);
        if (value.charAt(0) === ' ') value = value.slice(1);
        if (field === 'event') event = value;
        else if (field === 'data') data.push(value);
      }
      return data.length ? { event, data: data.join('\n') } : null;
    }

    function createLibrary(api) {
      const store = createStore({ status: 'idle', tracks: [], error: null, scannedAt: 0 });
      let inflight = false;
      let rescanning = false; /* 正在拉的那一份是「重扫」的回包：它比任何事件都新，事件来了不用再排一次 */
      let again = false; /* 事件到了但正好有一份在拉：记一笔，拉完再拉一次（不然拉回来的还是旧名单，事件却白白过去） */
      async function load(rescan) {
        if (inflight) return;
        inflight = true;
        rescanning = !!rescan;
        store.set({ status: 'loading', error: null });
        try {
          const data = rescan ? await api.rescan() : await api.library();
          const tracks = Array.isArray(data && data.tracks) ? data.tracks : [];
          store.set({ status: 'ready', tracks, error: null, scannedAt: (data && data.scannedAt) || Date.now() });
        } catch (err) {
          store.set({ status: 'error', error: (err && err.message) || String(err) });
        } finally {
          inflight = false;
          rescanning = false;
          if (again) { again = false; load(false); }
        }
      }
      /* 事件 / 轮询说「曲库有新版本了」：手里这份就是这一版 → 不动。正在拉的那一份是重扫的回包 → 比事件新，不动；
       * 正在拉的是普通的一份 → 可能比事件旧，拉完再拉一次。没有版本号（老主机 / 回包不对）→ 当没说。
       * 返回「算不算一次变化」，听的人据此决定要不要跟着刷新 */
      function noteVersion(data) {
        const at = data ? Number(data.scannedAt) : 0;
        if (!(at > 0)) return false;
        const cur = store.getSnapshot();
        if (cur.status === 'ready' && Number(cur.scannedAt) === at) return false;
        if (inflight) { if (!rescanning) again = true; } else load(false);
        return true;
      }
      /* 盯着主机的曲库事件流（见上面的说明）；stop 之后还能再 start。
       * onEvent(data, changed)：每来一条 library 事件调一次（changed = 曲库列表要不要重拉） */
      function watch({ onEvent, helloTimeoutMs = SSE_HELLO_TIMEOUT_MS, pollMs = SSE_POLL_MS, retryMaxMs = SSE_RETRY_MAX_MS, staleMs = SSE_STALE_MS } = {}) {
        let running = false;
        let mode = 'stream'; /* stream：事件流；poll：这条转发不放流，改定时问版本 */
        let ctrl = null; /* 当前这条连接的 AbortController */
        let gen = 0; /* 每掐断一次 +1：旧连接异步回来的人靠它认清自己已经过期 */
        let fails = 0; /* 连着几次连不上：决定退避多久 */
        let polls = 0; /* 轮询模式下问了几次：隔几次回头探一下事件流回来没有 */
        let retryId = 0; /* 退避等待的那只定时器 */
        const timers = new Set();
        const later = (fn, ms) => {
          const id = setTimeout(() => { timers.delete(id); if (retryId === id) retryId = 0; fn(); }, ms);
          timers.add(id);
          return id;
        };
        const clearTimers = () => { for (const id of timers) clearTimeout(id); timers.clear(); retryId = 0; };
        const heard = (data) => {
          const changed = noteVersion(data);
          if (onEvent) { try { onEvent(data, changed); } catch { /* 听的人出错不该弄断事件流 */ } }
        };
        /* 退避：头一次等 1 秒（不超过 retryMaxMs），连着失败一次翻一倍，到 retryMaxMs 封顶；连上收到字节 / 网络回来了就归零 */
        const backoff = () => Math.min(retryMaxMs, 1000 * Math.pow(2, Math.max(0, fails - 1)));
        const retry = () => {
          if (!running) return;
          retryId = later(() => { if (mode === 'poll') poll(); else connect(); }, backoff());
        };
        const toPoll = () => {
          if (mode === 'poll' || !running) return;
          mode = 'poll';
          gen += 1;
          if (ctrl) ctrl.abort();
          clearTimers();
          fails = 0;
          poll();
        };
        const poll = async () => {
          if (!running || mode !== 'poll') return;
          const my = gen;
          polls += 1;
          try {
            const data = await api.libraryVersion();
            if (my !== gen) return;
            fails = 0;
            heard(data);
          } catch { /* 主机没起来 / 断网：下一轮再问 */ }
          if (my !== gen || !running) return;
          if (polls % 3 === 0) { mode = 'stream'; connect(); return; } /* 隔两次问一次，回头探一下事件流 */
          later(poll, pollMs);
        };
        const connect = async () => {
          if (!running || mode !== 'stream') return;
          const my = gen;
          const Ctl = globalThis.AbortController;
          ctrl = Ctl ? new Ctl() : null;
          let gotByte = false;
          let staleId = 0;
          const watchdogId = later(() => { if (my === gen && !gotByte) toPoll(); }, helloTimeoutMs);
          const armStale = () => {
            clearTimeout(staleId); timers.delete(staleId);
            staleId = later(() => { if (my === gen) { gen += 1; if (ctrl) ctrl.abort(); retry(); } }, staleMs);
          };
          armStale();
          let reader = null;
          try {
            const res = await fetch(resolveUrl('/dsh-music/api/events'), { signal: ctrl ? ctrl.signal : undefined, cache: 'no-store', headers: { Accept: 'text/event-stream' } });
            if (my !== gen) return;
            if (!res || !res.ok || !res.body || typeof res.body.getReader !== 'function') throw new Error('events: no stream');
            reader = res.body.getReader();
            const Decoder = globalThis.TextDecoder;
            const decoder = Decoder ? new Decoder() : null;
            let buf = '';
            for (;;) {
              const step = await reader.read();
              if (my !== gen) return;
              if (step.done) break;
              if (step.value == null) continue;
              buf += (typeof step.value === 'string' ? step.value : decoder ? decoder.decode(step.value, { stream: true }) : String(step.value)).replace(/\r\n/g, '\n');
              if (!gotByte) { gotByte = true; fails = 0; clearTimeout(watchdogId); timers.delete(watchdogId); }
              armStale();
              let at = buf.indexOf('\n\n');
              while (at >= 0) {
                const frame = parseSseFrame(buf.slice(0, at));
                buf = buf.slice(at + 2);
                if (frame && frame.event === 'library') {
                  let data = null;
                  try { data = JSON.parse(frame.data); } catch { data = null; }
                  heard(data);
                }
                at = buf.indexOf('\n\n');
              }
            }
            throw new Error('events: closed');
          } catch (err) {
            if (my !== gen) return; /* 自己掐的（stop / 退回轮询 / 过期）：各走各的路 */
            gen += 1;
            clearTimers();
            if (ctrl) ctrl.abort();
            if (reader && reader.cancel) reader.cancel().catch(() => {});
            if (mode !== 'stream') return;
            /* 连上过、流又断了（主机重启 / 转发断了）：隔一小会儿重连，越连不上等得越久 */
            if (gotByte) { fails += 1; retry(); return; }
            fails += 1;
            /* 明确说「没有事件流」（老版本主机 404 / 集线器停了 503 / 回包根本不是流），或连着三次连都连不上一个字节 → 退回轮询 */
            if ((err && err.message) === 'events: no stream' || fails >= SSE_GIVE_UP) toPoll();
            else retry();
          }
        };
        /* 页面从后台回来 / 网络回来了：别干等退避，立刻试 */
        const kick = () => {
          if (!running || !retryId) return;
          clearTimeout(retryId); timers.delete(retryId); retryId = 0;
          fails = 0;
          if (mode === 'poll') poll(); else connect();
        };
        const hasWindow = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
        const hasDoc = typeof document !== 'undefined' && typeof document.addEventListener === 'function';
        return {
          start() {
            if (running) return;
            running = true;
            if (hasDoc) document.addEventListener('visibilitychange', kick);
            if (hasWindow) window.addEventListener('online', kick);
            connect();
          },
          stop() {
            running = false;
            gen += 1;
            if (ctrl) ctrl.abort();
            clearTimers();
            if (hasDoc) document.removeEventListener('visibilitychange', kick);
            if (hasWindow) window.removeEventListener('online', kick);
          },
          stats() { return { mode, fails }; },
        };
      }
      async function remove(trackId, confirm) {
        await api.deleteTrack(trackId, confirm);
        await load(false);
      }
      /* 回收站：删掉的本地文件先挪到这里；还原后曲库重读一遍 */
      async function trashList() {
        const d = await api.trashList();
        return Array.isArray(d && d.items) ? d.items : [];
      }
      async function trashRestore(id) {
        await api.trashRestore(id);
        await load(false);
      }
      /* 外面刚拿到一份现成的曲库数据（播放器「重新扫描」的回包）：直接采用，不再多打一次接口 */
      function adopt(data) {
        const tracks = Array.isArray(data && data.tracks) ? data.tracks : null;
        if (!tracks) return false;
        store.set({ status: 'ready', tracks, error: null, scannedAt: (data && data.scannedAt) || Date.now() });
        return true;
      }
      return {
        source: store,
        load: () => load(false),
        rescan: () => load(true),
        /* §3.11：盯主机的曲库事件流，返回 { start, stop, stats } */
        watch,
        adopt,
        remove,
        reveal: (trackId) => api.revealTrack(trackId),
        trashList,
        trashRestore,
        trashPurge: (id) => api.trashPurge(id),
        /* 十七期：音源匹配（规则在主机 match.js）——返回 { hit, candidates, level, query } */
        matchTrack: (body) => (api.matchTrack ? api.matchTrack(body) : Promise.reject(new Error('match unavailable'))),
        /* 统一搜索：song+artist 两个口径并行，合并去重并打类型标签。 */
        searchRemote: async (q) => {
          const [song, artist] = await Promise.all([
            api.librarySearch(q, 'song').catch(() => ({ local: [], remote: [] })),
            api.librarySearch(q, 'artist').catch(() => ({ local: [], remote: [] })),
          ]);
          const localMap = new Map();
          for (const tr of [...((song && song.local) || []), ...((artist && artist.local) || [])]) {
            if (tr && tr.id && !localMap.has(tr.id)) localMap.set(tr.id, tr);
          }
          const remoteMap = new Map();
          for (const r of (song && song.remote) || []) {
            const k = 'song::' + normalizeZh(r && r.artist) + '::' + normalizeZh(r && r.title);
            if (!remoteMap.has(k)) remoteMap.set(k, { ...r, kind: 'song' });
          }
          for (const r of (artist && artist.remote) || []) {
            const k = 'artist::' + normalizeZh(r && (r.name || r.artist));
            if (!remoteMap.has(k)) remoteMap.set(k, { ...r, kind: 'artist' });
          }
          return { local: [...localMap.values()], remote: [...remoteMap.values()] };
        },
      };
    }

    /* §3.11 / §3.14：主机那边的开关（「曲库文件夹有变化时自动重扫」「自动检查新版本」），落在 <数据目录>/settings.json。
     * 面板启动读一次；点开关先改手里的一份再去存，存失败退回去（界面上看得见没存上）。 */
    function createSettingsService(api) {
      const store = createStore({ loaded: false, autoRescan: true, updateCheck: true, error: null });
      async function load() {
        try {
          const data = await api.settings();
          store.set({
            autoRescan: typeof (data && data.autoRescan) === 'boolean' ? data.autoRescan : true,
            updateCheck: typeof (data && data.updateCheck) === 'boolean' ? data.updateCheck : true,
            loaded: true, error: null,
          });
        } catch (err) {
          store.set({ loaded: true, error: (err && err.message) || String(err) });
        }
      }
      async function set(patch) {
        const next = {};
        for (const key of Object.keys(patch || {})) if (typeof patch[key] === 'boolean') next[key] = patch[key];
        if (!Object.keys(next).length) return;
        const prev = store.getSnapshot();
        store.set({ ...next, error: null });
        try {
          const saved = await api.setSettings(next);
          if (saved && typeof saved === 'object') store.set(saved);
        } catch (err) {
          store.set({ ...prev, error: (err && err.message) || String(err) });
        }
      }
      return { source: store, load, set };
    }

    /* §3.14 有新版本了：主机查新版本的结果（<数据目录>/update-check.json）。设置页打开时读一次——重启先给上次的结果，
     * 「现在检查」才真的发请求（POST）。查败了安静不显示：离线的机器不打扰。 */
    function createUpdateService(api) {
      const store = createStore({ loaded: false, current: null, latest: null, at: 0, ok: false, source: null, error: null, hasUpdate: false, enabled: true, checking: false });
      let flying = null;
      const take = (data) => store.set({
        loaded: true,
        current: (data && data.current) || null,
        latest: (data && data.latest) || null,
        at: (data && data.at) || 0,
        ok: !!(data && data.ok),
        source: (data && data.source) || null,
        error: (data && data.error) || null,
        hasUpdate: !!(data && data.hasUpdate),
        enabled: !data || data.enabled !== false,
      });
      async function load() {
        try {
          take(await api.updateCheck());
        } catch (err) {
          store.set({ loaded: true, error: (err && err.message) || String(err) });
        }
      }
      async function check() {
        if (flying) return flying;
        store.set({ checking: true });
        /* 查完把手里的结论交给调用方：面板据「成了 / 没成、有没有更新」说一声（合并进来的调用方拿到同一份） */
        flying = (async () => {
          try {
            take(await api.updateCheckRun());
          } catch (err) {
            store.set({ ok: false, error: (err && err.message) || String(err) });
          }
        })().finally(() => {
          flying = null;
          store.set({ checking: false });
        }).then(() => store.getSnapshot());
        return flying;
      }
      return { source: store, load, check };
    }

    /* §4.2：一个数占多大——给人看的字节数（不满 10 带一位小数；0 就是 0 B） */
    function fmtBytes(n) {
      const v = Number(n);
      if (!Number.isFinite(v) || v <= 0) return '0 B';
      const units = ['B', 'KB', 'MB', 'GB', 'TB'];
      let i = 0;
      let x = v;
      while (x >= 1024 && i < units.length - 1) { x /= 1024; i += 1; }
      const rounded = x >= 10 || i === 0 ? Math.round(x) : Math.round(x * 10) / 10;
      return rounded + ' ' + units[i];
    }

    /* §4.2 清空插件数据：主机那张地图（<数据目录>里每一类多大、清了丢什么，外加浏览器这边的两个键）。设置页打开时读一次；
     * clear(category) 让主机按地图删，回执里写了「删掉哪些客户端键、清到哪些类」——这边逐个对齐：键从 localStorage 删掉、
     * 对应的服务重读主机。对齐的某一步砸了不影响清空的结果（记一行日志，下一次读会补上）。主机没有这条路由（老版本）→ unsupported，界面整节不摆。 */
    function createDataService(api, opts = {}) {
      const store = createStore({ loaded: false, unsupported: false, loading: false, error: null, map: null, clearing: null, last: null });
      const refresh = (opts && opts.refresh) || {};
      const onClientKey = (opts && opts.onClientKey) || (() => {});
      const safe = (label, fn) => {
        try {
          const r = fn();
          if (r && typeof r.catch === 'function') r.catch((err) => console.warn('[dsh-music] 清空数据之后对齐失败：' + label, err));
        } catch (err) { console.warn('[dsh-music] 清空数据之后对齐失败：' + label, err); }
      };
      const note = (ok, category, extra) => store.set({ last: { category, ok, at: Date.now(), ...extra } });
      async function load() {
        store.set({ loading: true });
        try {
          const map = await api.dataMap();
          store.set({ loaded: true, unsupported: false, loading: false, error: null, map });
        } catch (err) {
          const status = err && err.status;
          /* 没读到先留着手里那份地图（列表还在），只记原因——界面据此给「重新读取」 */
          const unsupported = status === 404 || status === 405;
          store.set({ loaded: true, unsupported, loading: false, error: unsupported ? null : (err && err.message) || String(err) });
        }
      }
      async function clear(category) {
        store.set({ clearing: category });
        try {
          const receipt = await api.dataClear(category);
          for (const key of (receipt && receipt.client) || []) safe('删 ' + key, () => { localStorage.removeItem(key); onClientKey(key); });
          for (const id of (receipt && receipt.categories) || []) safe('刷新 ' + id, () => { if (typeof refresh[id] === 'function') return refresh[id](); return undefined; });
          note(true, category, { receipt });
          await load();
          return receipt;
        } catch (err) {
          note(false, category, { error: err });
          throw err;
        } finally {
          store.set({ clearing: null });
        }
      }
      return { source: store, load, clear };
    }

    /* ================================================================
     * 6b. Lyrics + artist services (S2: 歌词与歌手资料服务)
     * ================================================================ */
    /* 合成 id 前缀（与主机同口径）：喜欢未入库 / 试听 / 在线歌单 / 歌单条目——这些不是曲库 id，
     * 主机要按歌手 + 歌名到曲库里找回那条曲目，请求得把它俩带上（真实 16 位 id 不用带）。 */
    function isSyntheticId(trackId) {
      return /^(liked::|preview:|online:|pl::)/.test(String(trackId ?? ''));
    }

    function createLyricsService(api) {
      const store = createStore({ trackId: null, status: 'idle', data: null, error: null });
      let inflightFor = null;
      async function load(trackId, opts) {
        const force = !!(opts && opts.force);
        if (!trackId || inflightFor === trackId) return;
        /* 合成 id 必须带上当前播放条目的歌手 / 歌名，否则主机认不出是哪首（「无效的曲目 id」就是这么来的）。
         * 调用方没传 track 时退回 store 里上一次 load 记下的那份。 */
        const trk = opts && opts.track ? opts.track : (loadTrackMeta.get(trackId) || null);
        const withTrk = isSyntheticId(trackId) && trk && (trk.artist || trk.title);
        /* Mini player + now-playing panel both mount for the same track: keep
         * the ready/loading result instead of firing a second request.
         * force=true（「重新查找」）跳过这条短路，带 refresh=1 重走所有渠道。 */
        const cur = store.getSnapshot();
        if (!force && cur.trackId === trackId && (cur.status === 'ready' || cur.status === 'loading')) return;
        inflightFor = trackId;
        if (withTrk) loadTrackMeta.set(trackId, trk);
        store.set({ trackId, status: 'loading', data: null, error: null });
        try {
          const data = await api.lyrics(trackId, force, withTrk ? trk : null);
          if (store.getSnapshot().trackId !== trackId) return; // user moved on
          store.set({ status: 'ready', data });
        } catch (err) {
          if (store.getSnapshot().trackId !== trackId) return;
          store.set({ status: 'error', error: (err && err.message) || String(err) });
        } finally {
          if (inflightFor === trackId) inflightFor = null;
        }
      }
      /* 合成 id 的歌手 / 歌名登记（load 时记下）：同轨的第二个组件（Mini player 与正在播放面板同挂）
       * 晚到也能拿到同一份——不然它发的请求没带名字，主机又不认识这个 id 了。 */
      const loadTrackMeta = new Map();
      /* 0.8.23 修正：pick / edit / reset 成功后把新载荷直接塞进 store——播放栏和正在播放面板
       * 同时立刻刷新，不用再发一次 GET。trackId 已切走（用户换了歌）就只落盘不刷新。 */
      function apply(trackId, data) {
        /* 只有歌词载荷（带 trackId）才进 store；「只反馈」的 {ok:true} 不是歌词，不能把面板刷成空 */
        if (!data || data.error || !data.trackId) return;
        const cur = store.getSnapshot();
        if (cur.trackId !== trackId) return;
        store.set({ status: 'ready', data });
      }
      async function fix(trackId, kind, body, trk) {
        const meta = trk || loadTrackMeta.get(trackId) || null;
        const withTrk = isSyntheticId(trackId) && meta && (meta.artist || meta.title);
        const data = kind === 'pick' ? await api.lyricsPick(trackId, body && body.candidate, body, withTrk ? meta : null)
          : kind === 'edit' ? await api.lyricsEdit(trackId, body, withTrk ? meta : null)
            : kind === 'reset' ? await api.lyricsReset(trackId, body, withTrk ? meta : null)
              : await api.lyricsFeedback(trackId, body, withTrk ? meta : null);
        /* 主机拒收（400：这一版没取到歌词 / 文本解析不出歌词…）→ 统一抛 message，弹窗原样显示 */
        if (data && data.error) throw new Error(data.message || data.error);
        apply(trackId, data);
        return data;
      }
      return { source: store, load, candidates: (trackId, trk) => {
        const meta = trk || loadTrackMeta.get(trackId) || null;
        return api.lyricsCandidates(trackId, isSyntheticId(trackId) && meta && (meta.artist || meta.title) ? meta : null);
      }, fix };
    }

    function createArtistService(api) {
      const store = createStore({ name: null, status: 'idle', data: null, error: null });
      let inflightFor = null;
      async function load(name) {
        if (!name || inflightFor === name) return;
        inflightFor = name;
        store.set({ name, status: 'loading', data: null, error: null });
        try {
          const data = await api.artist(name);
          if (store.getSnapshot().name !== name) return;
          store.set({ status: 'ready', data });
        } catch (err) {
          if (store.getSnapshot().name !== name) return;
          store.set({ status: 'error', error: (err && err.message) || String(err) });
        } finally {
          if (inflightFor === name) inflightFor = null;
        }
      }
      return { source: store, load };
    }

    /* Artist page loader (v9): loads run to completion even when the user
     * navigates away, results are cached for the whole session (reopening is
     * instant) and every finished load is announced through lastReady so the
     * panel can toast "artist page ready" with a one-click shortcut. */
    function createArtistPageService(api) {
      const store = createStore({ pages: {}, loading: {}, lastReady: null, error: null });
      const pending = new Map();
      const keyOf = (name) => normalizeZh(name || '').trim();
      function load(name) {
        if (!name) return Promise.resolve(null);
        const key = keyOf(name);
        const snap = store.getSnapshot();
        if (snap.pages[key]) return Promise.resolve(snap.pages[key]);
        if (pending.has(key)) return pending.get(key);
        store.set({ loading: { ...store.getSnapshot().loading, [key]: true } });
        const p = api.recoArtist(name)
          .then((data) => {
            const cur = store.getSnapshot();
            store.set({
              pages: { ...cur.pages, [key]: data },
              loading: { ...cur.loading, [key]: false },
              error: null,
              lastReady: { name, key, at: Date.now() },
            });
            return data;
          })
          .catch((err) => {
            const cur = store.getSnapshot();
            store.set({ loading: { ...cur.loading, [key]: false }, error: (err && err.message) || String(err) });
            throw err;
          })
          .finally(() => { pending.delete(key); });
        pending.set(key, p);
        return p;
      }
      return { source: store, load, keyOf };
    }

    /* Artist portraits (batch 2, v6): one lightweight image lookup per name.
     * Requests are coalesced in a 150ms window and limited to 3 in flight, so a
     * page that renders 20 artist rows does not fire 20 parallel lookups.
     * Results live in an in-memory map (null = looked up, no image). */
    function createArtistImageService(api) {
      const store = createStore({ images: {} });
      const inflight = new Set();
      const queue = [];
      let timer = null;
      let active = 0;

      function keyOf(name) { return normalizeZh(name).trim(); }

      function pump() {
        while (active < 3 && queue.length) {
          const name = queue.shift();
          const key = keyOf(name);
          if (!key || inflight.has(key) || Object.prototype.hasOwnProperty.call(store.getSnapshot().images, key)) continue;
          inflight.add(key);
          active += 1;
          api.artistImage(name)
            .then((data) => {
              const url = (data && (data.thumbnailUrl || data.imageUrl)) || null;
              store.set({ images: { ...store.getSnapshot().images, [key]: url } });
            })
            .catch(() => { store.set({ images: { ...store.getSnapshot().images, [key]: null } }); })
            .finally(() => {
              inflight.delete(key);
              active -= 1;
              pump();
            });
        }
      }

      function request(name) {
        const key = keyOf(name);
        if (!key || inflight.has(key) || Object.prototype.hasOwnProperty.call(store.getSnapshot().images, key)) return;
        queue.push(name);
        if (!timer) timer = setTimeout(() => { timer = null; pump(); }, 150);
      }

      function reset() { queue.length = 0; if (timer) { clearTimeout(timer); timer = null; } }

      return { source: store, request, reset };
    }

    /* First-run onboarding state (v7): whether the welcome flow was completed,
     * the starter-library provisioning progress, and the taste profile. */
    function createOnboardingService(api) {
      const store = createStore({ status: 'idle', completed: null, mode: null, libraryConfigured: false, libraryPath: null, starter: null, taste: null, error: null });
      let timer = null;
      async function load() {
        try {
          const data = await api.onboardingState();
          const starter = (data && (data.starter || data.starterLibrary)) || null;
          store.set({
            status: 'ready', completed: !!(data && data.completed),
            mode: (data && data.mode) || null,
            libraryConfigured: !!(data && data.libraryConfigured),
            libraryPath: (data && data.libraryPath) || null,
            starter, taste: (data && (data.taste || data.prefs)) || null, error: null,
          });
          return data;
        } catch (err) {
          store.set({ status: 'error', error: (err && err.message) || String(err) });
          return null;
        }
      }
      async function complete(payload) {
        await api.onboardingComplete(payload);
        writePrefs({
          taste: (payload && payload.taste) || null,
          libraryMode: (payload && payload.libraryMode) || null,
        });
        store.set({ completed: true, taste: (payload && payload.taste) || null });
        pollStarter();
      }
      function pollStarter() {
        if (timer) return;
        const tick = async () => {
          const data = await load();
          const st = data && ((data.starter || data.starterLibrary) || null);
          if (!st || st.status !== 'downloading') { timer = null; return; }
          timer = setTimeout(tick, 1500);
        };
        timer = setTimeout(tick, 800);
      }
      function dispose() { if (timer) { clearTimeout(timer); timer = null; } }
      return { source: store, load, complete, pollStarter, dispose };
    }

    /* ================================================================
     * 6c. S3 services: recommendations / downloads / sync / history
     * ================================================================ */
    function createRecoService(api) {
      const store = createStore({
        status: 'idle', items: [], sections: null, generatedAt: 0, stats: null, error: null, bootstrapNote: null,
        fromCache: { today: false, artist: false, new: false },
        refreshing: { today: false, artist: false, new: false },
        refreshError: null, refreshBusy: false,
      });
      let inflight = false;
      async function pollUntilIdle() {
        for (;;) {
          try {
            const s = await api.recoStatus();
            if (!s || !s.running) return s || null;
          } catch { return null; }
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
      }
      async function generate() {
        if (inflight) return;
        inflight = true;
        store.set({ status: 'generating', error: null });
        try {
          const data = await api.reco(readPrefs().taste || null);
          const nextItems = (data && data.items) || [];
          const prev = store.getSnapshot();
          const nextSections = prev.sections
            ? { ...prev.sections, today: nextItems }
            : null;
          store.set({
            status: 'ready', items: nextItems, sections: nextSections,
            generatedAt: (data && data.generatedAt) || Date.now(),
            stats: (data && data.stats) || null,
            bootstrapNote: data && data.bootstrap ? (data.note || null) : null,
            fromCache: { ...(prev.fromCache || { today: false, artist: false, new: false }), today: false },
          });
        } catch (err) {
          const msg = (err && err.message) || String(err);
          // BUSY (409): someone else is generating — follow the status endpoint.
          if (msg.indexOf('409') >= 0 || msg.indexOf('生成中') >= 0 || msg.indexOf('正在生成') >= 0) {
            const s = await pollUntilIdle();
            if (s && s.items && s.items.length) {
              const prev = store.getSnapshot();
              const nextSections = prev.sections ? { ...prev.sections, today: s.items } : null;
              store.set({ status: 'ready', items: s.items, sections: nextSections, generatedAt: s.generatedAt || Date.now(), stats: s.stats || null });
            } else {
              store.set({ status: 'error', error: msg });
            }
          } else {
            store.set({ status: 'error', error: msg });
          }
        } finally {
          inflight = false;
        }
      }
      async function loadSections() {
        if (!api.recoSections) return false;
        try {
          const data = await api.recoSections(readPrefs().taste || null);
          if (!data) return false;
          const sections = {
            today: data.today || [],
            artist: data.artist || [],
            new: data.new || data['new'] || [],
          };
          if (!sections.today.length && !sections.artist.length && !sections.new.length) return false;
          store.set({
            status: 'ready', sections, items: sections.today, generatedAt: data.generatedAt || Date.now(),
            error: null, bootstrapNote: data.exploreOnly ? (data.note || null) : null,
            fromCache: (data && data.fromCache) || { today: false, artist: false, new: false },
            refreshError: null, refreshBusy: false,
          });
          return true;
        } catch { return false; }
      }
      async function load() {
        if (inflight || store.getSnapshot().status === 'generating') return;
        if (await loadSections()) return;
        try {
          const s = await api.recoStatus();
          if (s && s.running) { generate(); return; }
          if (s && s.items && s.items.length) {
            store.set({ status: 'ready', items: s.items, generatedAt: s.generatedAt || Date.now(), stats: s.stats || null });
          }
        } catch { /* keep empty CTA; user can still generate */ }
      }
      /* Per-column "recompute this column only" (十期). The Host keeps the
       * three-column daily snapshot and only regenerates the requested axis,
       * reusing the rest, so the other two columns never flicker. */
      const AXES = ['today', 'artist', 'new'];
      async function refresh(axis) {
        if (AXES.indexOf(axis) < 0 || !api.recoSectionsRefresh) return;
        const cur = store.getSnapshot();
        if (cur.refreshing[axis]) return;
        store.set({ refreshing: Object.assign({}, cur.refreshing, { [axis]: true }), refreshError: null, refreshBusy: false });
        try {
          const data = await api.recoSectionsRefresh(axis, readPrefs().taste || null);
          const prev = store.getSnapshot();
          const base = prev.sections || { today: [], artist: [], new: [] };
          const sections = {
            today: (data && data.today) || base.today || [],
            artist: (data && data.artist) || base.artist || [],
            new: (data && (data['new'] || data.newColumn)) || base['new'] || [],
          };
          store.set({
            status: 'ready', sections, items: sections.today, error: null,
            generatedAt: (data && data.generatedAt) || prev.generatedAt,
            fromCache: (data && data.fromCache) || prev.fromCache,
            refreshing: Object.assign({}, prev.refreshing, { [axis]: false }),
            refreshError: null, refreshBusy: false,
          });
        } catch (err) {
          const msg = (err && err.message) || String(err);
          const busy = /409|正在|生成中/.test(msg);
          const prev = store.getSnapshot();
          store.set({
            refreshing: Object.assign({}, prev.refreshing, { [axis]: false }),
            refreshError: busy ? 'busy' : msg, refreshBusy: busy,
          });
        }
      }
      return { source: store, generate, load, refresh, searchStyle: (q) => api.recoStyle(q), artistPage: (name) => api.recoArtist(name) };
    }

    function createDownloadService(api, onSynced, opts) {
      /* matching：客户端当场核实音源的行（点歌 / 行尾「入库」/ 一键下载到本地），让"点了之后正在发生什么"在浮层里立刻可见；
       * 只保留 checking / none / error 三种（queued 的会出现在下载列表里，不重复）。
       * picker / picking：任一视图（在线歌单 / 播放栏 / 正在播放 / 平台推荐…）点击下载，若需要手动挑候选录音，挂在全局弹窗里确认。 */
      const store = createStore({ running: false, total: 0, done: 0, items: [], error: null, finishedAt: 0, matching: [], picker: null, picking: false });
      const toast = opts && typeof opts.toast === 'function' ? opts.toast : null;
      const trFn = opts && typeof opts.t === 'function' ? opts.t : (k) => k;
      let timer = null;
      let idleTimer = null;
      let lastSig = '';
      let onVisible = null;
      let lastSyncedSig = '';
      let matchSeq = 0;
      function matchBegin(item, { front = false } = {}) {
        matchSeq += 1
        const id = 'm' + matchSeq
        const row = { id, key: (item && item.key) || null, artist: (item && item.artist) || '', title: (item && item.title) || '', status: 'checking', note: null, front: !!front }
        store.set({ matching: [...store.getSnapshot().matching.filter((r) => r.status === 'checking'), row] })
        return id
      }
      function matchEnd(id, status, note) {
        const cur = store.getSnapshot().matching
        const row = cur.find((r) => r.id === id)
        if (!row) return
        const next = status === 'queued' ? cur.filter((r) => r.id !== id) : cur.map((r) => (r.id === id ? { ...r, status, note: note || null } : r))
        store.set({ matching: next })
        if (status !== 'queued' && typeof setTimeout === 'function') {
          setTimeout(() => {
            const still = store.getSnapshot().matching.find((r) => r.id === id)
            if (still && still.status === status) store.set({ matching: store.getSnapshot().matching.filter((r) => r.id !== id) })
          }, 12000)
        }
      }
      function notifySynced(s, force) {
        if (typeof onSynced !== 'function' || !s) return;
        const items = Array.isArray(s.items) ? s.items : [];
        const okSig = (s.runId || '') + '|' + items
          .filter((it) => it && (it.status === 'ok' || it.status === 'skip'))
          .map((it) => (it.trackId || (it.artist + '::' + it.title)))
          .join(',');
        if (force || (okSig !== lastSyncedSig && items.some((it) => it && (it.status === 'ok' || it.status === 'skip')))) {
          lastSyncedSig = okSig;
          onSynced(s);
        }
      }
      async function refresh(silentIfSame) {
        try {
          const s = await api.downloadStatus();
          const items = Array.isArray(s.items) ? s.items : [];
          /* 空闲复查（silentIfSame）：快照没变就不动 store，免得每 30 s 白重渲染一次浮层 */
          const sig = [s.runId || '', s.running ? 1 : 0, s.total || 0, s.done || 0, s.error || '', s.finishedAt || 0, items.length,
            items.filter((it) => it && (it.status === 'downloading' || it.status === 'pending')).length].join('|');
          if (silentIfSame && sig === lastSig) return s;
          lastSig = sig;
          /* 0.8.12：主机快照的 error（如"下载管线无法启动：取得管线锁失败"）要进 UI，不然队列"已结束"却全是待下载、没有任何解释 */
          store.set({ running: !!s.running, total: s.total || 0, done: s.done || 0, items, error: s.error || null });
          notifySynced(s, false);
          return s;
        } catch { return null; }
      }
      function poll() {
        if (timer) return;
        if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
        const tick = async () => {
          const s = await refresh();
          if (s && !s.running) {
            timer = null;
            if (s.total > 0) {
              store.set({ finishedAt: Date.now() });
              notifySynced(s, true);
            }
            scheduleIdle(30000);
            return;
          }
          /* 取不到状态（主机重启 / 插件重载中）：3 s 后再试，不放弃——重载后主机会自动续跑，这边要接上 */
          timer = setTimeout(tick, s ? 1500 : 3000);
        };
        tick();
      }
      /* 0.8.12：空闲时低频复查主机队列。以前只在"本页面发起过下载"时轮询，主机重启 / 插件重载后由主机自动续跑的队列
       * （或别的入口发起的批次）在页面上永远看不见——浮层写「已结束 · 全部 0 首已入库」，其实主机正一首首往下下。
       * 空闲每 30 s 查一次；取不到状态 3 s 后再试；页面不可见时不查，切回来立刻查。 */
      function scheduleIdle(ms) {
        if (idleTimer || timer) return;
        idleTimer = setTimeout(async () => {
          idleTimer = null;
          if (timer) return;
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') { scheduleIdle(30000); return; }
          const s = await refresh(true);
          if (s && s.running) { poll(); return; }
          scheduleIdle(s ? 30000 : 3000);
        }, ms);
      }
      async function start(items, opts) {
        try {
          await api.download(items, opts);
          store.set({ error: null, finishedAt: 0 });
        } catch (err) {
          store.set({ error: (err && err.message) || String(err) });
          return false;
        }
        poll();
        return true;
      }
      async function warm() {
        if (!onVisible && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          onVisible = () => { if (document.visibilityState === 'visible') scheduleIdle(0); };
          document.addEventListener('visibilitychange', onVisible);
        }
        const s = await refresh();
        if (s && s.running) { poll(); return; }
        scheduleIdle(s ? 30000 : 3000);
      }
      /* 十九期·停止：取消还没下载完的（{ keys } 只取消这些喜欢条目 / { all: true } 全部）；主机回整份状态，顺手刷新 */
      async function cancel(body) {
        try {
          const s = await api.downloadCancel(body);
          if (s && typeof s === 'object' && Array.isArray(s.items)) {
            store.set({ running: !!s.running, total: s.total || 0, done: s.done || 0, items: s.items, error: s.error || null });
            if (s.running) poll();
          } else await refresh();
          return s;
        } catch (err) { return null; }
      }
      /* 任意视图一键下载单首到本地（在线歌单 / 平台推荐 / 播放栏 / 正在播放 / 迷你条 / 推荐 / 歌手页 / 队列共用）：
       * 已有核实直接入队；否则走 /api/library/match（主机有平台 id 时优先平台歌曲页核实，未命中回退 MusicBrainz）→ 入队下载。 */
      function sourcesOf(item) {
        if (!item || typeof item !== 'object') return null;
        if (item.sources && typeof item.sources === 'object' && Object.keys(item.sources).length) return item.sources;
        if (item.onlineSource && item.onlineSource.provider && item.onlineSource.id != null) {
          return { [item.onlineSource.provider]: { id: String(item.onlineSource.id) } };
        }
        return null;
      }
      function durationMsOf(item) {
        if (Number.isFinite(item && item.durationMs) && item.durationMs > 0) return Math.round(item.durationMs);
        if (Number.isFinite(item && item.duration) && item.duration > 0) return Math.round(item.duration * 1000);
        return null;
      }
      function isKeyBusy(key) {
        if (!key) return false;
        const st = store.getSnapshot();
        if ((st.matching || []).some((r) => r && r.key === key && r.status === 'checking')) return true;
        return (st.items || []).some((it) => it && it.key === key && (it.status === 'pending' || it.status === 'downloading'));
      }
      async function enqueueOne(item, hit, dlOpts) {
        const key = (item && item.key) || likeKey(item);
        const payload = { ...hit, ...(item && item.coverUrl && !hit.coverUrl ? { coverUrl: item.coverUrl } : {}), ...(key ? { key } : {}) };
        const ok = await start([payload], dlOpts);
        if (toast) {
          if (ok) toast(dlOpts && dlOpts.front ? fmt(trFn('addMissingQueuedFront'), { title: (item && item.title) || '' }) : trFn('addMissingQueued'));
          else toast(store.getSnapshot().error || trFn('downloadError'), 'error');
        }
        return ok ? hit : null;
      }
      async function downloadTrack(item, dlOpts) {
        if (!item || !item.title || !item.artist) return null;
        const o = { front: true, ...(dlOpts || {}) };
        const key = item.key || likeKey(item);
        if (isKeyBusy(key)) return { busy: true };
        const mid = matchBegin({ ...item, key }, o);
        const done = (st, note) => matchEnd(mid, st, note);
        try {
          if (item.verification) {
            done('queued');
            return enqueueOne(item, {
              artist: item.artist, title: item.title,
              album: item.album || undefined, durationMs: durationMsOf(item) || undefined,
              coverUrl: item.coverUrl || undefined, verification: item.verification,
            }, o);
          }
          const known = item.source && item.source.status === 'found' && item.source.hit && item.source.hit.verification ? item.source.hit : null;
          if (known) { done('queued'); return enqueueOne(item, known, o); }
          if (!api || typeof api.matchTrack !== 'function') {
            done('none');
            if (toast) toast(fmt(trFn('addMissingNone'), { title: item.title }), 'error');
            return null;
          }
          const sources = sourcesOf(item);
          const r = await api.matchTrack({
            artist: item.artist, title: item.title,
            album: item.album || null, durationMs: durationMsOf(item),
            isrc: item.isrc || null, key: item.key || null,
            ...(sources ? { sources } : {}),
          });
          const found = r && r.hit && r.hit.verification ? r.hit : null;
          if (found) { done('queued'); return enqueueOne(item, found, o); }
          const candidates = (r && Array.isArray(r.candidates) ? r.candidates : []).filter((c) => c && c.id && c.verification);
          if (candidates.length) {
            done('candidates');
            store.set({ picker: { item: { ...item, key }, candidates, opts: o } });
            return null;
          }
          done('none');
          if (toast) toast(fmt(trFn('addMissingNone'), { title: item.title }), 'error');
          return null;
        } catch (err) {
          const msg = (err && err.message) || trFn('downloadError');
          done('error', msg);
          if (toast) toast(msg, 'error');
          return null;
        }
      }
      async function pickCandidate(cand) {
        const st = store.getSnapshot();
        const cur = st.picker;
        if (!cur || !cand || st.picking) return null;
        store.set({ picker: null, picking: true });
        try {
          const r = await api.matchTrack({
            artist: cur.item.artist, title: cur.item.title,
            album: cur.item.album || null, durationMs: durationMsOf(cur.item),
            isrc: cur.item.isrc || null, key: cur.item.key || null, pick: cand.id,
          });
          if (!r || !r.hit) throw new Error(trFn('downloadError'));
          return await enqueueOne(cur.item, r.hit, cur.opts);
        } catch (err) {
          if (toast) toast((err && err.message) || trFn('downloadError'), 'error');
          return null;
        } finally {
          store.set({ picking: false });
        }
      }
      function closePicker() { store.set({ picker: null }); }
      function dispose() {
        if (timer) { clearTimeout(timer); timer = null; }
        if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
        if (onVisible && typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
        onVisible = null;
      }
      return { source: store, start, warm, cancel, refresh, dispose, matchBegin, matchEnd, downloadTrack, pickCandidate, closePicker };
    }

    /* ================================================================
     * 6d-3. 一键入库任务服务：主机 ingest.js 的镜像——start 后轮询状态（1.5s），done 有变化就刷「我喜欢」/曲库
     *       （找到的行亮起、下载完的直接能播）。store 字段与主机 status() 同名：running/runId/total/done/found/none/
     *       failed/skipped/queued/pending/items/error/startedAt/finishedAt/cancelled
     * ================================================================ */
    function createIngestService(api, onChange) {
      const idle = { running: false, runId: null, total: 0, done: 0, found: 0, none: 0, failed: 0, skipped: 0, queued: 0, pending: 0, items: [], error: null, startedAt: null, finishedAt: null, cancelled: false };
      const store = createStore({ ...idle });
      let timer = null;
      let lastDone = -1;
      function apply(s) {
        if (!s || typeof s !== 'object') return
        store.set({
          running: !!s.running, runId: s.runId || null, total: s.total || 0, done: s.done || 0, found: s.found || 0, none: s.none || 0,
          failed: s.failed || 0, skipped: s.skipped || 0, queued: s.queued || 0, pending: s.pending || 0,
          items: Array.isArray(s.items) ? s.items : [], error: s.error || null, startedAt: s.startedAt || null, finishedAt: s.finishedAt || null,
          cancelled: !!s.cancelled,
        })
      }
      async function refresh() {
        try { const s = await api.ingestStatus(); apply(s); return s } catch { return null }
      }
      function poll() {
        if (timer) return
        const tick = async () => {
          const s = await refresh()
          const done = s ? (s.done || 0) : lastDone
          if (s && (done !== lastDone || !s.running)) { lastDone = done; if (typeof onChange === 'function') onChange(s) }
          if (!s || !s.running) { timer = null; return }
          timer = setTimeout(tick, 1500)
        }
        tick()
      }
      async function start(body) {
        try {
          apply(await api.ingestStart(body))
        } catch (err) {
          store.set({ error: (err && err.message) || String(err) })
          return false
        }
        lastDone = store.getSnapshot().done
        poll()
        return true
      }
      async function warm() { const s = await refresh(); if (s && s.running) { lastDone = s.done || 0; poll() } }
      async function cancel() {
        try { apply(await api.ingestCancel()) } catch { /* 主机不支持就忽略 */ }
        if (typeof onChange === 'function') onChange(store.getSnapshot())
      }
      function dispose() { if (timer) { clearTimeout(timer); timer = null } }
      return { source: store, start, warm, cancel, refresh, dispose };
    }

    function createSyncService(api) {
      /* authorized：null 未知 / true 已找到 spotify-sync 的授权凭据文件 / false 还没授权（主机只查文件存在）
       * found / searched（0.8.11）：主机探测到的命令或脚本位置；找不到时搜过的目录——设置页据此给针对性指引
       * bundled / tools / auth（0.8.12）：是否用的插件内置脚本、内置脚本的工具探测（--check）、授权流程状态 */
      const store = createStore({ phase: 'idle', result: null, error: null, available: null, hint: null, authorized: null, found: null, searched: null, mode: null, bundled: false, tools: null, auth: { state: 'idle', url: null, message: null } });
      let timer = null;
      let authTimer = null;
      /* Host probe endpoint: sync is optional, so a failed probe means "unavailable". */
      async function probe(force) {
        try {
          const a = await api.syncAvailability(!!force);
          store.set({
            available: !!(a && a.available), hint: (a && a.hint) || null, authorized: a && a.authorized != null ? !!a.authorized : null,
            mode: (a && a.mode) || null, found: (a && a.found) || null, searched: (a && a.searched) || null,
            bundled: !!(a && a.bundled), tools: (a && a.tools) || null, auth: (a && a.auth) || { state: 'idle', url: null, message: null },
          });
        } catch {
          store.set({ available: false, hint: null, mode: null, found: null, searched: null, bundled: false, tools: null });
        }
      }
      /* 用户装好 CLI / 完成授权后点「重新检测」：让主机重探（不执行 CLI） */
      async function recheck() { await probe(true); return store.getSnapshot(); }
      /* 0.8.12 内置授权：主机启动 auth.py（PKCE），返回授权链接 → 浏览器打开；之后低频重探直到授权结束 */
      async function authorize() {
        store.set({ auth: { state: 'running', url: null, message: null } });
        let r;
        try {
          r = await api.syncAuthorize();
        } catch (err) {
          store.set({ auth: { state: 'error', url: null, message: (err && err.message) || String(err) } });
          return { started: false };
        }
        if (!r || !r.started) {
          if (r && r.busy && r.url) store.set({ auth: { state: 'running', url: r.url, message: null } });
          else store.set({ auth: { state: 'error', url: (r && r.url) || null, message: (r && r.error) || 'authorize failed' } });
          return r || { started: false };
        }
        store.set({ auth: { state: 'running', url: r.url || null, message: null } });
        if (r.url && typeof window !== 'undefined') { try { window.open(r.url, '_blank', 'noopener'); } catch { /* 弹窗被拦：设置页留有「打开授权页」按钮 */ } }
        pollAuth();
        return r;
      }
      function pollAuth() {
        if (authTimer) return;
        const tick = async () => {
          await probe(true);
          const st = store.getSnapshot().auth;
          if (st.state === 'running') { authTimer = setTimeout(tick, 2000); return; }
          authTimer = null;
        };
        authTimer = setTimeout(tick, 1500);
      }
      async function cancelAuthorize() {
        if (authTimer) { clearTimeout(authTimer); authTimer = null; }
        try { await api.syncAuthorizeCancel(); } catch { /* 主机不支持就忽略 */ }
        await probe(true);
      }
      function noteAvailable(s) {
        if (s && typeof s.available === 'boolean') store.set({ available: s.available, hint: s.hint || null });
      }
      async function refresh() {
        try {
          const s = await api.syncStatus();
          noteAvailable(s);
          if (s.running) { store.set({ phase: 'running' }); return true; }
          if (s.result || s.error) {
            store.set({ phase: 'done', result: s.result || null, error: s.error || null });
            return false;
          }
          return false;
        } catch { return false; }
      }
      function poll() {
        if (timer) return;
        const tick = async () => {
          const running = await refresh();
          if (!running) { timer = null; return; }
          timer = setTimeout(tick, 1500);
        };
        tick();
      }
      async function start() {
        if (store.getSnapshot().phase === 'running') return;
        store.set({ phase: 'running', error: null, result: null });
        try {
          await api.sync();
        } catch (err) {
          store.set({ phase: 'error', error: (err && err.message) || String(err) });
          timer = null;
          return;
        }
        poll();
      }
      async function warm() { await probe(); const r = await refresh(); if (r) poll(); }
      function dispose() {
        if (timer) { clearTimeout(timer); timer = null; }
        if (authTimer) { clearTimeout(authTimer); authTimer = null; }
      }
      return { source: store, start, warm, dispose, probe, recheck, authorize, cancelAuthorize };
    }

    function createHistoryService(api) {
      const store = createStore({ status: 'idle', events: [], total: 0, stats: null, memories: null, error: null, chart: { status: 'idle', range: null, data: null, error: null, loading: false }, report: { status: 'idle', range: null, kind: null, data: null, error: null } });
      /* 实时刷新：播放事件落库后 player 调 refreshSoon（300ms 防抖合并连跳），
       * 历史页驻留时另有低频轮询兜底（覆盖其它窗口写入的事件）。
       * 载荷未变化时不通知 store，避免无意义的整页重渲染。 */
      let lastLimit = 50;
      let lastSig = '';
      let refreshTimer = null;
      /* 历史时间线：时间线要「今天一首都不少」。最新 50 条在一天听 50 首以上时会把当日更早的截掉，
       * 所以再按本地零点取一次当日全量（since 按 startedAt 过滤），和最近 50 条去重合并。
       * 当日列表在前、更早的在后（两条都已是新→旧）；载荷不变仍不通知订阅者。 */
      const historyStartOfDay = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
      const historyAt = (ev) => (Number.isFinite(ev && ev.startedAt) ? ev.startedAt : (Number.isFinite(ev && ev.timestamp) ? ev.timestamp : 0));
      const historyKey = (ev) => (ev && ev.playId) || [ev && ev.timestamp, ev && ev.trackId, ev && ev.completion, ev && ev.skipped].join('|');
      async function load(limit) {
        lastLimit = limit || lastLimit;
        const cur = store.getSnapshot();
        const wantStatus = cur.events.length ? 'ready' : 'loading';
        if (cur.status !== wantStatus || cur.error != null) store.set({ status: wantStatus, error: null });
        const statsPromise = api.historyStats
          ? api.historyStats().catch(() => null)
          : Promise.resolve(null);
        /* 四十二期：那年今日跟着同一次 load 取（失败就当没有：这一块只是情感彩蛋，不能拖垮历史页） */
        const memoriesPromise = api.historyMemories
          ? api.historyMemories().then((m) => (m && Array.isArray(m.groups) ? m : null)).catch(() => null)
          : Promise.resolve(null);
        try {
          const dayStart = historyStartOfDay();
          const [data, todayData] = await Promise.all([
            api.history(lastLimit),
            api.history(10000, dayStart).catch(() => null),
          ]);
          const stats = await statsPromise;
          const recent = (data && data.events) || [];
          const events = [];
          const seen = new Set();
          for (const ev of ((todayData && todayData.events) || [])) {
            if (historyAt(ev) < dayStart) continue; // 主机没认 since 时也不把旧记录混进当日
            const k = historyKey(ev);
            if (seen.has(k)) continue;
            seen.add(k); events.push(ev);
          }
          for (const ev of recent) {
            if (historyAt(ev) >= dayStart) continue;
            const k = historyKey(ev);
            if (seen.has(k)) continue;
            seen.add(k); events.push(ev);
          }
          const payload = {
            events,
            total: (data && data.total) || 0,
            stats,
            memories: await memoriesPromise,
          };
          const sig = JSON.stringify(payload);
          if (sig !== lastSig || store.getSnapshot().status !== 'ready') {
            lastSig = sig;
            store.set({ status: 'ready', ...payload });
          }
        } catch (err) {
          lastSig = '';
          store.set({ status: 'error', error: (err && err.message) || String(err) });
        }
        if (chartRange) await loadChart(chartRange);
      }
      function refreshSoon() {
        if (refreshTimer) return;
        refreshTimer = setTimeout(() => { refreshTimer = null; load(lastLimit); }, 300);
      }
      /* 收听统计图表。历史页驻留期间 useChart(range) 记下当前范围，之后每次 load() 顺带刷新它——
       * 15 秒轮询和播放事件触发的 refreshSoon 都走 load，不另起定时器；离开历史页时 useChart(null) 就不再取。
       * 切范围期间旧数据留在 store 里（loading = true，界面压暗继续显示），新数据到了再换；
       * 请求带序号，慢的旧请求后到时不覆盖新范围的数据；载荷没变不通知（和 events / stats 同一条规矩）。 */
      let chartRange = null;
      let chartSeq = 0;
      let chartSig = null;
      async function loadChart(range) {
        const seq = ++chartSeq;
        const cur = store.getSnapshot().chart;
        if (!cur.data || cur.data.range !== range || cur.status !== 'ready') {
          store.set({ chart: { ...cur, status: cur.status === 'ready' ? 'ready' : 'loading', range, loading: true, error: null } });
        }
        let data;
        try {
          data = await api.historyChart(range);
        } catch (err) {
          if (seq !== chartSeq) return; // 已经切到别的范围：这次的结果作废
          chartSig = null;
          store.set({ chart: { status: 'error', range, data: null, error: (err && err.message) || String(err), loading: false } });
          return;
        }
        if (seq !== chartSeq) return;
        const sig = JSON.stringify(data);
        const same = !!chartSig && chartSig.range === range && chartSig.sig === sig;
        chartSig = { range, sig };
        if (same && !cur.loading) return;
        store.set({ chart: { status: 'ready', range, data, error: null, loading: false } });
      }
      function useChart(range) {
        chartRange = range || null;
        return chartRange ? loadChart(chartRange) : Promise.resolve();
      }
      /* 耳朵年鉴：loadReport({ range, kind }) 打开报告时取一次（不轮询：故事线不该在翻页中间变）。失败进 error、整体能失败（彩蛋不拖垮面板）；
       * 请求带序号，慢的旧请求后到不覆盖。 */
      let reportSeq = 0
      async function loadReport({ range, kind }) {
        const seq = ++reportSeq
        const cur = store.getSnapshot().report
        if (!cur.data || cur.range !== range || cur.kind !== kind || cur.status !== 'ready') store.set({ report: { ...cur, status: cur.status === 'ready' ? 'ready' : 'loading', range, kind, loading: true, error: null } })
        let data
        try {
          data = await api.historyReport(range, kind)
        } catch (err) {
          if (seq !== reportSeq) return
          store.set({ report: { status: 'error', range, kind, data: null, error: (err && err.message) || String(err), loading: false } })
          return
        }
        if (seq !== reportSeq) return
        store.set({ report: { status: 'ready', range, kind, data, error: null, loading: false } })
      }
      function dispose() { if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null; } }
      return { source: store, load, refreshSoon, dispose, useChart, loadReport };
    }

    /* ================================================================
     * 6c-bis. 三十三期：歌单服务（曲库内智能歌单 + 手动歌单）
     * ================================================================ */
    /* state: { status:'idle'|'loading'|'ready'|'error', playlists:[摘要], error, generating:false, lastId }
     * 歌单摘要由主机给出（不含 items）；详情在打开某张歌单时按 id 取。 */
    function createPlaylistsService(api) {
      const store = createStore({ status: 'idle', playlists: [], error: null, generating: false, lastId: null });
      async function load() {
        const cur = store.getSnapshot();
        if (cur.status !== 'ready') store.set({ status: cur.playlists.length ? 'ready' : 'loading', error: null });
        try {
          const data = await api.playlists();
          store.set({ status: 'ready', playlists: (data && data.playlists) || [], error: null });
        } catch (err) {
          store.set({ status: cur.playlists.length ? 'ready' : 'error', error: (err && err.message) || String(err) });
        }
      }
      /* 生成：主机做选歌 + 编排，这里只收集表单；返回完整歌单并刷新列表 */
      async function generate(body) {
        store.set({ generating: true, error: null });
        try {
          const p = await api.playlistGenerate(body);
          store.set({ generating: false, lastId: p.id });
          await load();
          return p;
        } catch (err) {
          store.set({ generating: false, error: (err && err.message) || String(err) });
          throw err;
        }
      }
      async function get(id) { return api.playlist(id); }
      async function rename(id, title) {
        const p = await api.playlistRename(id, title);
        await load();
        return p;
      }
      async function remove(id) {
        await api.playlistRemove(id);
        await load();
      }
      /* 三十四期：手动建单——先建一张空的（source:'manual'），再从详情页往里加歌；返回完整歌单并刷新列表 */
      async function create(title, desc = '') {
        const p = await api.playlistCreate({ title, desc, source: 'manual', items: [] });
        await load();
        return p;
      }
      /* 耳朵年鉴的年度 / 本周歌单：主机 create({ source: 'story', frozen: true })——封卷、不可改不可删；同一份报告重复点按 params.key 找回已有的，不重复建 */
      async function createStory(body) {
        if (store.getSnapshot().status !== 'ready') await load();
        const key = body.params && body.params.key;
        const existing = store.getSnapshot().playlists.find((p) => p.source === 'story' && p.params && p.params.key === key);
        if (existing) return existing;
        const p = await api.playlistCreate(body);
        await load();
        return p;
      }
      /* 往歌单里加曲库曲目 / 移除一首：元数据由主机按 trackId 从曲库取；返回更新后的完整歌单并刷新列表 */
      async function addTracks(id, trackIds) {
        const p = await api.playlistAdd(id, trackIds);
        await load();
        return p;
      }
      async function removeTrack(id, trackId) {
        const p = await api.playlistRemoveTrack(id, trackId);
        await load();
        return p;
      }
      return { source: store, load, generate, get, rename, remove, create, createStory, addTracks, removeTrack };
    }

    /* v0.9.0：声音琥珀服务（收藏此刻歌词 + 天气 + 注脚） */
    function createAmberService(api) {
      const store = createStore({ status: 'idle', items: [], total: 0, error: null });
      async function load() {
        const cur = store.getSnapshot();
        if (cur.status !== 'ready') store.set({ status: cur.items.length ? 'ready' : 'loading', error: null });
        try {
          const data = await api.amberList();
          const items = (data && Array.isArray(data.items)) ? data.items : [];
          store.set({ status: 'ready', items, total: Number(data && data.total) || items.length, error: null });
        } catch (err) {
          store.set({ status: cur.items.length ? 'ready' : 'error', error: (err && err.message) || String(err) });
        }
      }
      async function add(body) {
        const res = await api.amberAdd(body);
        const item = res && res.item ? res.item : res;
        await load();
        return item;
      }
      async function remove(id) {
        await api.amberRemove(id);
        await load();
      }
      return { source: store, load, add, remove };
    }

