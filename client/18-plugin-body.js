    /* ================================================================
     * 15. Plugin body
     * ================================================================ */
    /* §3.5 模型点歌的执行者：music_control 工具跑在主机（找歌 + 排队 + 等回执），出声在这里。
     *  - 长轮询 GET /control/pending?wait=25000&cid=…：没动作就挂着，有动作立刻回；两把之间至少隔 MIN_GAP_MS（被立刻放回来也不空转）；
     *  - play：按主机给的曲库 id 挑歌、排成队列、开播，再等一小会儿看结果——被浏览器拦了（NotAllowedError）如实回
     *    「需要点一下页面」，别让工具报成功却没声音；不带 id = 在放就照放 / 暂停着就接着放 / 什么都没有就曲库里随机；
     *  - pause / next / previous：主机广播给所有窗口，手里有歌的那扇才真动，别的回「没在放」；
     *  - 回执 POST /control/result。只读曲库：不下载、不删文件、不改歌单。
     *  执行者挂在插件本身上（apply 的 effect），面板从没打开过也能播；插件停用就停。 */
    function createControlRunner({ api, player, library, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = Date.now, settleMs = 800 }) {
      const WAIT_MS = 25000;
      const MIN_GAP_MS = 1000;
      let stopped = false;
      let running = null;
      let workflowAutoFocus = false;
      /* 这一扇窗口的固定标识：广播类动作（暂停 / 切歌）同一扇只给一次，刷新页面也算同一扇 */
      let cid = '';
      try { cid = String(sessionStorage.getItem('dshm-control-cid') || ''); } catch { cid = ''; }
      if (!/^[\w-]{4,64}$/.test(cid)) {
        cid = Math.random().toString(36).slice(2, 10);
        try { sessionStorage.setItem('dshm-control-cid', cid); } catch { /* 隐私模式之类存不住：这一页用完就换 */ }
      }
      const snap = () => player.source.getSnapshot();
      const pack = (track) => (track ? { id: track.id, title: track.title, artist: track.artist || '', album: track.album || '' } : null);
      const until = async (pred, ms) => {
        const end = now() + ms;
        while (now() < end) { if (pred()) return true; await sleep(Math.min(50, Math.max(1, end - now()))); }
        return pred();
      };
      async function readyTracks() {
        const st = library.source.getSnapshot();
        if (st.status === 'ready' && Array.isArray(st.tracks)) return st.tracks;
        try { await library.load(); } catch { /* 曲库拉不下来就按手里有的算 */ }
        return library.source.getSnapshot().tracks || [];
      }
      /* 结论如实带回：被浏览器拦了 → needs-gesture；别的错 → play-failed；选好了却一直没出声 → no-sound（不能报成功） */
      const verdict = (sound, extra) => {
        const s = snap();
        if (s.errorCase === 'blocked') return { ok: false, reason: 'needs-gesture', track: pack(s.track) };
        if (s.errorCase) return { ok: false, reason: 'play-failed', hint: String(s.error || s.errorCase), track: pack(s.track) };
        if (!sound || !s.playing) return { ok: false, reason: 'no-sound', track: pack(s.track) };
        return { ok: true, track: pack(s.track), ...extra };
      };
      /* 点下播放，等它出声或出错（settleMs 内）。上一首还在放时 playing 本来就是 true：只认「这一次之后」新出的声
       * （播放器每收到一次 playing 事件给 soundSeq +1），不拿旧状态交差 */
      async function playSettled(start, extra, seekSec) {
        const before = snap().soundSeq || 0;
        await Promise.resolve().then(start).catch(() => { /* 装载自己出的错会落在 errorCase 里 */ });
        await until(() => (snap().soundSeq || 0) > before || snap().errorCase, settleMs);
        const res = verdict((snap().soundSeq || 0) > before, extra);
        if (res.ok && Number.isFinite(seekSec) && seekSec > 0 && typeof player.seek === 'function') {
          try { player.seek(seekSec); } catch { /* ignore */ }
        }
        return res;
      }
      function hydrateActionTrack(id, byId, extraById) {
        if (!id) return null;
        if (byId && byId.has(id)) return byId.get(id);
        const raw = extraById && extraById.get(id);
        const online = parseOnlineTrackIdClient(id);
        if (!raw && !online) return null;
        const audioUrl = (raw && raw.audioUrl) || (online && online.audioUrl) || null;
        if (!audioUrl) return null;
        return {
          id,
          title: (raw && raw.title) || '',
          artist: (raw && raw.artist) || '',
          album: (raw && raw.album) || '',
          duration: (raw && Number(raw.duration) > 0) ? Number(raw.duration) : 0,
          coverUrl: (raw && raw.coverUrl) || null,
          audioUrl,
          ...(online ? { onlineSource: online.onlineSource, provider: online.provider, platformId: online.id } : {}),
        };
      }
      async function execute(action) {
        const kind = action && action.action;
        if (kind === 'play') {
          const seekSec = Number.isFinite(Number(action.seekSec)) && Number(action.seekSec) > 0 ? Number(action.seekSec) : 0;
          if (!action.trackId) {
            const s = snap();
            if (s.playing) {
              if (seekSec > 0 && typeof player.seek === 'function') player.seek(seekSec);
              return { ok: true, track: pack(s.track) }; /* 已经在放：照放，不反过来暂停 */
            }
            if (s.track) return playSettled(() => player.toggle(), { resumed: true }, seekSec); /* 暂停着的 / 摆回来的那一首：接着放 */
            const list = await readyTracks();
            if (list.length) return playSettled(() => player.playAll(list), undefined, seekSec).then((r) => (r.ok ? { ...r, shuffle: true } : r));
            const fbRaw = Array.isArray(action.fallbackTracks) ? action.fallbackTracks : [];
            const fbMap = new Map(fbRaw.filter((x) => x && x.id).map((x) => [x.id, x]));
            const fbTracks = fbRaw.map((x) => hydrateActionTrack(x && x.id, null, fbMap)).filter(Boolean);
            if (!fbTracks.length) return { ok: false, reason: 'empty-library' };
            return playSettled(() => player.playTracks(fbTracks, 0), { shuffle: true }, seekSec);
          }
          const byId = new Map((await readyTracks()).map((t) => [t.id, t]));
          const extraById = new Map((Array.isArray(action.tracks) ? action.tracks : []).filter((x) => x && x.id).map((x) => [x.id, x]));
          const first = hydrateActionTrack(action.trackId, byId, extraById);
          if (!first) return { ok: false, reason: 'missing' };
          const queue = (Array.isArray(action.queue) ? action.queue : [action.trackId]).map((id) => hydrateActionTrack(id, byId, extraById)).filter(Boolean);
          if (!queue.some((t) => t.id === first.id)) queue.unshift(first);
          return playSettled(() => player.playTracks(queue, queue.findIndex((t) => t.id === first.id), action.source ? { source: action.source } : undefined), undefined, seekSec);
        }
        if (kind === 'pause') {
          if (!snap().playing) return { ok: false, reason: 'not-playing' };
          player.toggle();
          return { ok: true, track: pack(snap().track) };
        }
        if (kind === 'next' || kind === 'previous') {
          const before = snap();
          if (!before.track) return { ok: false, reason: 'not-playing' };
          if (kind === 'next') player.next(); else player.prev();
          await sleep(60); /* 切歌后等状态落定 */
          const after = snap();
          /* 上一首：放了 3 秒以上只是回到开头（和面板一致）*/
          const same = !!after.track && !!before.track && after.track.id === before.track.id && after.queueIndex === before.queueIndex;
          return { ok: true, track: pack(after.track), playing: !!after.playing, restarted: kind === 'previous' && same };
        }
        return { ok: false, reason: 'bad-action' };
      }
      async function loop() {
        while (!stopped) {
          const started = now();
          let actions = [];
          try {
            const data = await api.controlPending(WAIT_MS, cid);
            if (data && Array.isArray(data.actions)) actions = data.actions;
          } catch { actions = []; } /* 主机没起来 / 断网：下一把再试 */
          if (stopped) return;
          for (const action of actions) {
            if (stopped) return;
            if (action && action.action === 'duck') { /* §3.6：主机登记簿的状态变了，不用回执 */
              player.setHostDuck(action.duck);
              continue;
            }
            if (action && action.action === 'workflow-focus') { /* Phase 3：子代理并发脉搏伴飞，仅调节专注视觉态，绝不自动切歌 */
              const pulseOn = readPrefs().workflowPulse !== false;
              if (pulseOn && player.setFocusMode) {
                const ps = snap();
                if (action.active && ps.playing && !ps.focusMode) {
                  workflowAutoFocus = true;
                  player.setFocusMode(true);
                } else if (!action.active && workflowAutoFocus) {
                  workflowAutoFocus = false;
                  if (ps.focusMode) player.setFocusMode(false);
                }
              }
              continue;
            }
            let result;
            try { result = await execute(action); } catch (err) { result = { ok: false, reason: 'error', hint: String((err && err.message) || err) }; }
            try { await api.controlResult(action.id, result); } catch { /* 主机已经不等这一单了：回执丢就丢 */ }
          }
          const gap = MIN_GAP_MS - (now() - started);
          if (gap > 0) await sleep(gap);
        }
      }
      return {
        execute,
        cid: () => cid,
        start() {
          if (!running) {
            running = loop();
            /* 窗口刚起来：主机那头可能正压着（别的插件在说话），对齐一次；拉不到就按没压算 */
            Promise.resolve().then(() => api.audioFocusStatus()).then((s) => { if (!stopped) player.setHostDuck(s); }).catch(() => {});
          }
          return running;
        },
        stop() { stopped = true; },
      };
    }

    const inject = ['slots', 'locale', 'layout'];

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-music: dictionaries');
      const t = ctx.locale.bind(NS);

      const api = createHostApi(t);
      const library = createLibrary(api);
      /* §3.11：主机那边的开关（自动重扫）；设置页「音乐库」区用 */
      const settingsService = createSettingsService(api);
      const updateService = createUpdateService(api);
      /* 封面取色：一个插件一份（按封面地址缓存）——歌词条、正在播放页、迷你条共用（§3.7 歌词条带进来的，§3.13 接到后两处） */
      const coverAccent = createCoverAccent();
      const lyricsService = createLyricsService(api);
      const artistService = createArtistService(api);
      const artistPageService = createArtistPageService(api);
      const artistImageService = createArtistImageService(api);
      const onboardingService = createOnboardingService(api);
      const recoService = createRecoService(api);
      /* 三十三期：歌单服务（曲库内智能歌单；列表懒加载，进歌单子页才取） */
      const playlistsService = createPlaylistsService(api);
      let syncAfterDownload = null;
      const downloadService = createDownloadService(api, () => {
        if (syncAfterDownload) syncAfterDownload();
      }, {
        t,
        toast: (text, kind) => { try { ui.set({ toast: { kind: kind || 'queue', text, at: Date.now() } }); } catch { /* ignore */ } },
      });
      const syncService = createSyncService(api);
      const historyService = createHistoryService(api);
      const amberService = createAmberService(api);
      /* ---- 自诊断：客户端错误落盘 ----------------------------------------------
       * DSH 的 SlotErrorBoundary 会把 slot 入口的渲染异常吞掉并 abdicate 该入口（之后点侧栏永远空白），
       * 且不会把异常文本持久化。所以：① 面板内部包一层自己的错误边界（更近的边界先接住 → 不会 abdicate）；
       * ② window error / unhandledrejection / console.error 里的 slot crash 一律 POST 到主机落盘；
       * ③ 响度均衡的关键节点（跨源探测 / 接管失败 / 逃生 / 退回重载）也走这里，kind 为 loudness，
       *    主机按警告记进诊断日志——事后能知道「这台机器上均衡到底有没有生效、为什么没生效」。
       * report 只在事件发生时才读 ui（ui 在下面才建；这些事件都晚于面板启动）。 */
      const report = (payload) => {
        try {
          const body = { view: ui.getSnapshot().view, ...payload };
          fetch(resolveUrl('/dsh-music/api/client-report'), {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: true,
          }).catch(() => {});
        } catch { /* 诊断绝不能反过来弄坏面板 */ }
      };
      /* 响度均衡的诊断出口：同一个事件（同一条路由）一次会话只报一次，不然每首歌都刷一行 */
      const loudSeen = new Set();
      const loudDiag = ({ event, detail }) => {
        const key = `${event}@${(detail && detail.route) || (detail && detail.track) || (detail && detail.case) || ''}`;
        if (loudSeen.has(key)) return;
        loudSeen.add(key);
        report({ kind: 'loudness', event, detail });
      };

      /* 三十四期：在线歌整首替换（平台只给试听 → 别的平台同名整首）。提示统一走面板那条 toast */
      const fullTrackResolver = createFullTrackResolver({
        api, t, toast: (text) => ui.set({ toast: { kind: 'queue', text, at: Date.now() } }),
      });
      /* 播放事件落库 → 即时刷新历史统计/排行（无需切页）；响度均衡的关键节点经 loudDiag 落盘；
       * 播放器「重新扫描」扫完 → 曲库列表直接采用回包 */
      const player = createPlayer(t, api, () => historyService.refreshSoon(), loudDiag, {
        /* 三十四期：loadTrack 装入带平台地址的歌之前，先确认 / 换成整首 */
        resolveFullTrack: (tr) => fullTrackResolver.resolve(tr),
        /* 整首优先：取流开播后放不出来 → 预热服务把同一首自动下载（试听缓存），下好了原地换地址接着放 */
        canRecoverStream: (tr) => !!(warmService && warmService.canRecoverStream && warmService.canRecoverStream(tr)),
        recoverStream: (tr) => (warmService && warmService.recoverStream ? warmService.recoverStream(tr) : null),
        onRescanned: (data) => { if (!library.adopt(data)) library.load(); },
        /* §3.2：等曲库列表到了（首扫没完就等它完；出错 / 等太久给 null）再恢复队列 */
        libraryTracks: () => new Promise((resolve) => {
          let done = false;
          let off = null;
          const finish = (tracks) => { if (done) return; done = true; if (off) off(); resolve(tracks); };
          const cur = library.source.getSnapshot();
          if (cur.status === 'ready') return finish(cur.tracks);
          if (cur.status === 'error') return finish(null);
          /* store 的 subscribe 不带参数（只通知「变了」），状态自己去取 */
          off = library.source.subscribe(() => { const st = library.source.getSnapshot(); if (st.status === 'ready') finish(st.tracks); else if (st.status === 'error') finish(null); });
          setTimeout(() => finish(null), 15000);
        }),
        /* §3.4 队列改动的轻提示（「下一首播放：××」）走面板那条 toast */
        toast: (text) => ui.set({ toast: { kind: 'queue', text, at: Date.now() } }),
        /* §3.8：面板开着（没被收起）后台才去量歌 */
        panelActive: () => !!ui.getSnapshot().panelActive,
      });
      const previewService = createPreviewService(api);
      const warmService = createWarmService(previewService, player, api, t);
      const likesService = createLikesService(api, () => downloadService.warm(), () => historyService.refreshSoon());
      /* 曲目入库完成（单曲落盘或整批结束）→ 同步刷新曲库与「我喜欢」，无需切页即可直接播放 */
      syncAfterDownload = () => {
        library.load();
        likesService.load();
      };
      /* 喜欢列表导入（网易云 / QQ 音乐）：导入完成后刷新 ♥ 列表 */
      const likedSyncService = createLikedSyncService(api, () => likesService.load());
      /* 清单 §3.17：在线歌单（只读）——哪些平台有这个能力、登没登录，跟着 liked-sync 的登录态走 */
      const onlineService = createOnlinePlaylistsService(api);
      /* 平台推荐（只读）：网易云 / QQ / 汽水每日推荐歌曲与推荐歌单 */
      const platformRecoService = createPlatformRecoService(api);
      /* 十九期：Apple Music 收藏 / 歌单同步——回传或同步完成后刷新 ♥ 列表 */
      const appleSyncService = createAppleSyncService(api, () => likesService.load());
      /* 十八期：一键入库任务——每核实一首就刷新 ♥ 列表（找到的行亮起）与曲库（下好的能播）；面板重开时接上还在跑的任务 */
      /* 核实任务把歌交给下载管线时（downloadRunning），顺手让下载浮层接上队列——续跑 / 别处发起的批次也能看见 */
      const ingestService = createIngestService(api, (s) => { library.load(); likesService.load(); if (s && s.downloadRunning) downloadService.warm(); });
      ctx.effect(() => () => {
        downloadService.dispose();
        syncService.dispose();
        previewService.dispose();
        likedSyncService.dispose();
        appleSyncService.dispose();
        historyService.dispose();
        ingestService.dispose();
      }, 'dsh-music: s3 poll timers');
      likedSyncService.load();
      appleSyncService.load();
      downloadService.warm();
      syncService.warm();
      /* First run: open the settings page only when the host explicitly says the
       * flow is not completed (a missing endpoint must never interrupt users). */
      onboardingService.load().then((data) => {
        if (data && data.completed === false) ui.set({ view: 'settings', settingsSection: null, firstRun: true });
      });
      ctx.effect(() => () => onboardingService.dispose(), 'dsh-music: onboarding timer');
      /* v6 mini-window semantics changed: close now means "hidden until shown".
       * One-time prefs migration makes the mini player visible by default for
       * users whose stored prefs come from the old floating-ball behaviour. */
      const savedPrefs = readPrefs();
      const miniPrefsOk = savedPrefs.miniVersion === 2;
      if (!miniPrefsOk) writePrefs({ miniVersion: 2, miniHidden: false, miniCollapsed: false });
      const ui = createStore({
        view: 'library',
        miniHidden: miniPrefsOk ? !!savedPrefs.miniHidden : false,
        miniCollapsed: miniPrefsOk ? !!savedPrefs.miniCollapsed : false,
        artistName: null,
        settingsSection: null,
        libTabWish: null,
        playlistGenWish: false,
        playlistOpenId: null,
        /* 三十六期：曲库位置的一次性愿望（返回时原样恢复打开的专辑 / 搜索词），与 libTabWish / playlistOpenId 一起由 LibraryView 挂载时消费 */
        libAlbumWish: null,
        libQueryWish: null,
        /* 三十六期：曲库「现在在哪」（tab / 打开的专辑 / 打开的歌单 / 搜索词），LibraryView 每次变化后上报；离开曲库时压进栈，返回时恢复 */
        libLoc: null,
        /* 面板/迷你条共用背景预设（prefs 持久化，默认海蓝渐变） */
        bg: BG_IDS.includes(savedPrefs.bg) ? savedPrefs.bg : 'logo',
        /* 独立小蓝鱼风格与动态方式（prefs 持久化，向后兼容旧 nowMotion='pixel'） */
        fishStyle: resolveFishPrefs(savedPrefs).fishStyle,
        nowMotion: resolveFishPrefs(savedPrefs).fishMotion,
        /* 氛围场景细节：安静天气（保留色温，暂停降水粒子）与关闭封面染色 */
        quietWeather: savedPrefs.quietWeather === true,
        noTint: savedPrefs.noTint === true,
        weatherCity: weatherCity(savedPrefs.weatherCity), weatherNow: null, snowUntil: 0, weatherCover: null,
        downloadFloat: null,
        miniRect: null,
        /* 0.8.23：播放栏 / 迷你条 ··· 里的「歌词不对」是面板外的入口——记一个愿望，切到「正在播放」后把修正弹窗直接打开（一次性） */
        lyricsFix: false,
        /* 耳朵年鉴：报告是年鉴（year）还是本周回声（week）；打开报告时由 openView 带进来 */
        reportKind: null,
        /* 二十六期：音乐面板是否正挂载（用户正开着它）。true 时悬浮迷你条让位、走带由面板底部播放栏接管；
         * 面板卸载（切到别的面板）自动还回来。由 MusicPanel 的挂载 effect 维护，不持久化。 */
        panelActive: false,
        /* 借鉴清单 §3.7：聊天输入框旁的三颗播放控制钮（设置里可开，默认关）。开且有歌时迷你条让位。 */
        composerControls: savedPrefs.composerControls === true,
        /* 借鉴清单 §3.7 第 5 步：聊天输入框上方的歌词条（设置里可开，默认关） */
        composerLyrics: savedPrefs.composerLyrics === true,
        /* AI-Native 工作流心流伴飞（默认开，可在设置页关闭） */
        workflowPulse: savedPrefs.workflowPulse !== false,
        /* 导航历史栈：返回 = 回到刚才的地方（不再写死「返回推荐」/「返回曲库」） */
        navStack: [],
        /* 三十六期：首启流程未完成——完成 / 跳过之前，任何导航（页签、迷你条、播放栏、唱片抽屉的遮罩与 X、Esc）都不能把人带离设置页；
         * 只有设置页自己的出口（onRoute / onViewLikes）和错误边界的重置会解除。由首启 boot 置位，不持久化。 */
        firstRun: false,
      });
      /* §4.2 清空插件数据：清完之后客户端跟着对齐——清到哪些类就重读哪些服务；浏览器那边的两个键被清时：偏好键 → 界面回默认
       * （不再写回去，之后改什么才存什么；音量、循环这些正在用的值不动），响度键 → 播放器丢掉内存里的表 */
      const dataService = createDataService(api, {
        refresh: {
          likes: () => likesService.load(),
          playlists: () => playlistsService.load(),
          history: () => { historyService.refreshSoon(); amberService.load(); },
          reco: () => { platformRecoService.forget(); platformRecoService.loadPlatforms(); },
          settings: () => { settingsService.load(); updateService.load(); },
          cache: () => library.load(),
          accounts: () => { syncService.refresh(); likedSyncService.load(); platformRecoService.forget(); platformRecoService.loadPlatforms(); appleSyncService.forget(); appleSyncService.load(); },
          onboarding: () => onboardingService.load(),
        },
        onClientKey: (key) => {
          if (key === 'dsh-music.prefs') {
            ui.set({ bg: 'logo', miniHidden: false, miniCollapsed: false, fishStyle: 'classic', nowMotion: 'dock', quietWeather: false, noTint: false, workflowPulse: true, weatherCity: null, weatherNow: null, snowUntil: 0, weatherCover: null });
            if (player.setFocusMode) player.setFocusMode(false);
            if (player.setAmbience) player.setAmbience('off');
            if (player.setStage) player.setStage('direct');
            notifyLyricPrefs();
          }
          if (key === 'dsh-music.loudness') player.forgetLoudness();
        },
      });
      /* 主视图切换：栈里压「能原样回到的位置」（视图 + 歌手名 + 曲库位置 + 设置分区），上限 20。
       * 三十六期：进曲库且没点名去哪（页签、空态「去曲库」、悬浮条「打开曲库」、返回）→ 回到上次离开时的位置；去别处时清掉没用上的曲库愿望 */
      const openView = (view, extra) => {
        const cur = ui.getSnapshot();
        if (cur.firstRun) return;
        const prev = NAV_VIEWS.includes(cur.view) ? cur.view : null;
        const stack = prev && prev !== view ? [...(cur.navStack || []), navEntry(cur)].slice(-20) : (cur.navStack || []);
        /* 进曲库：点名了去哪（libTabWish / playlistOpenId）就只按点名的来，其余愿望清掉；没点名 → 回到上次离开时的位置（libLoc）；
         * 已经在曲库里（首页页头「正在播放 · 歌单名」）不动别的愿望；去别处一律清 */
        const explicit = !!(extra && (extra.libTabWish || extra.playlistOpenId));
        const restore = view !== 'library' ? NO_WISH : prev === 'library' ? {} : explicit ? NO_WISH : libWishOf(cur.libLoc);
        ui.set({ view, navStack: stack, lyricsFix: false, ...restore, ...(extra || {}) });
      };
      const openArtistPage = (name) => {
        const cur = ui.getSnapshot();
        if (cur.firstRun) return;
        /* 已经在这位歌手的页上（相关歌手里再点自己）：不重复压栈，否则「返回」看起来像没反应 */
        if (cur.view === 'artist' && (cur.artistName || '') === (name || '')) return;
        const stack = [...(cur.navStack || []), navEntry(cur)].slice(-20);
        ui.set({ view: 'artist', artistName: name, navStack: stack });
      };
      /* 回退一步：回到栈顶那一格（曲库带上离开时的位置）；没有历史就回曲库首页 */
      const goBack = () => {
        const cur = ui.getSnapshot();
        if (cur.firstRun) return;
        const stack = cur.navStack || [];
        const top = stack[stack.length - 1];
        ui.set(top
          ? { ...restoreEntry(top), navStack: stack.slice(0, -1) }
          : { view: 'library', settingsSection: null, navStack: [] });
      };
      const backLabel = (t) => {
        const cur = ui.getSnapshot();
        const top = (cur.navStack || [])[(cur.navStack || []).length - 1];
        const names = { library: t('tabLibrary'), reco: t('tabReco'), now: t('tabNow'), history: t('tabHistory'), artist: (top && top.artistName) || t('artistPageTitle'), settings: t('settingsTitle') };
        return fmt(t('backTo'), { target: top ? (names[top.view] || names.library) : names.library });
      };
      const setMiniHidden = (hidden) => {
        /* Showing the mini player always restores the full bar (fab -> bar).
         * 面板内悬浮条本来就让位：切一下开关眼前什么都不会变，所以每次切换都弹一条轻提示说清「发生了什么、去哪儿看」。 */
        const toast = { kind: 'mini', on: !hidden, text: t(hidden ? 'miniHiddenToast' : 'miniShownToast'), at: Date.now() };
        ui.set(hidden ? { miniHidden: true, toast } : { miniHidden: false, miniCollapsed: false, toast });
        writePrefs(hidden ? { miniHidden: true } : { miniHidden: false, miniCollapsed: false });
      };
      const setMiniCollapsed = (collapsed) => {
        ui.set({ miniCollapsed: collapsed });
        writePrefs({ miniCollapsed: collapsed });
      };
      const setComposerControls = (on) => {
        ui.set({ composerControls: on });
        writePrefs({ composerControls: on });
      };
      const setComposerLyrics = (on) => {
        ui.set({ composerLyrics: on });
        writePrefs({ composerLyrics: on });
      };

      ctx.effect(() => () => player.dispose(), 'dsh-music: player engine');
      /* §3.8 ReplayGain：曲库列表到了 → 播放器登记每首歌的标签 / 大小，面板开着又没在放歌时后台把没标签的量一遍；
       * 面板开关、页面可见性变了也踢一脚（插件停用就退订） */
      ctx.effect(() => {
        const note = () => { const st = library.source.getSnapshot(); player.noteTracks(st.status === 'ready' ? st.tracks : []); };
        const offLib = library.source.subscribe(note);
        note();
        const kick = () => player.kickLoudnessJob(300);
        const offUi = ui.subscribe(kick);
        const hasDoc = typeof document !== 'undefined' && typeof document.addEventListener === 'function';
        if (hasDoc) document.addEventListener('visibilitychange', kick);
        return () => { offLib(); offUi(); if (hasDoc) document.removeEventListener('visibilitychange', kick); };
      }, 'dsh-music: 响度事实与后台预量');
      /* §3.6：同窗口 API——别的插件（朗读、语音助手）在自己要出声的前后调 window.__dshMusicAudioFocus.begin('tts') / .end('tts')，
       * 音乐压下去、再回来。接口形状和 dsh-music-panel 一致；插件停用就收走 */
      ctx.effect(() => {
        if (typeof window === 'undefined') return;
        window.__dshMusicAudioFocus = player.audioFocus;
        return () => { if (window.__dshMusicAudioFocus === player.audioFocus) delete window.__dshMusicAudioFocus; };
      }, 'dsh-music: 压低音量的同窗口 API');
      /* §3.5 模型点歌的执行者：挂在插件本身上（不挂在面板上），面板从没打开过也能播；插件停用就停 */
      const controlRunner = createControlRunner({ api, player, library });
      ctx.effect(() => {
        controlRunner.start();
        return () => controlRunner.stop();
      }, 'dsh-music: 模型点歌执行者');
      /* §3.11 自动重扫：盯着主机的曲库事件流——曲库变了，列表自己重拉（事件里带版本号，一样的不重拉）；
       * 「我喜欢」里在库 / 不在库的标记取决于曲库，一并重拉。多开的面板靠这条保持同步，开关关着时也一样 */
      ctx.effect(() => {
        const feed = library.watch({ onEvent: () => { likesService.load(); } });
        /* 等手里第一份曲库落定再开始盯：免得兜底轮询头一问和正在拉的那份撞上、白白多拉一遍 */
        let cancelled = false;
        library.load().then(() => { if (!cancelled) feed.start(); });
        return () => { cancelled = true; feed.stop(); };
      }, 'dsh-music: library events');
      settingsService.load();

      ctx.effect(() => {
        if (typeof document === 'undefined') return () => {};
        const el = document.createElement('style');
        el.setAttribute('data-dsh-music', '');
        el.textContent = CSS;
        document.head.appendChild(el);
        return () => { el.remove(); };
      }, 'dsh-music: styles');

      /* ② 的接线：window error / unhandledrejection / console.error 里的 slot crash 一律 POST 到主机落盘（report 见上） */
      ctx.effect(() => {
        if (typeof window === 'undefined' || !window.addEventListener) return () => {};
        const onWindowError = (e) => report({ kind: 'window.error', message: String((e && e.message) || ''), stack: e && e.error && e.error.stack, detail: { file: e && e.filename, line: e && e.lineno, col: e && e.colno } });
        const onRejection = (e) => { const r = e && e.reason; report({ kind: 'unhandledrejection', message: String((r && r.message) || r), stack: r && r.stack }); };
        window.addEventListener('error', onWindowError);
        window.addEventListener('unhandledrejection', onRejection);
        const origError = console.error;
        const patchedError = function (...args) {
          try {
            const text = typeof args[0] === 'string' ? args[0] : '';
            const errIdx = args.findIndex((a) => a && typeof a.stack === 'string');
            const err = errIdx >= 0 ? args[errIdx] : null;
            if (!text.startsWith('[dsh-music]') && (/slot entry crashed/.test(text) || (err && /dsh-music|dshm-|plugins\/\?\?/.test(String(err.stack))))) {
              report({
                kind: 'console.error',
                message: [text, err && err.message].filter(Boolean).join(' | ').slice(0, 4000),
                stack: err && String(err.stack),
                componentStack: args.slice(errIdx + 1).filter((a) => typeof a === 'string').join('\n').slice(0, 8000) || undefined,
              });
            }
          } catch { /* ignore */ }
          return origError.apply(this, args);
        };
        console.error = patchedError;
        return () => {
          window.removeEventListener('error', onWindowError);
          window.removeEventListener('unhandledrejection', onRejection);
          if (console.error === patchedError) console.error = origError;
        };
      }, 'dsh-music: diagnostics');

      /* 面板级错误边界：任何一页渲染抛错都在这里兜住（错误卡 + 回到曲库），不冒泡到 DSH 的 SlotErrorBoundary。
         需要 React.Component（真 React 才有）；极简 React 垫片（如 scripts/client-render-smoke.mjs 的 mock）下退化为直通组件。 */
      const hasReactComponent = typeof React.Component === 'function';
      const PanelErrorBoundary = hasReactComponent ? class PanelErrorBoundary extends React.Component {
        state = { failed: false, error: null };
        static getDerivedStateFromError(error) { return { failed: true, error }; }
        componentDidCatch(error, info) {
          try { report({ kind: 'boundary', message: String((error && error.message) || error), stack: error && error.stack, componentStack: info && info.componentStack }); } catch { /* ignore */ }
        }
        reset = () => { try { ui.set({ view: 'library', navStack: [], firstRun: false }); } catch { /* ignore */ } this.setState({ failed: false, error: null }); };
        render() {
          if (!this.state.failed) return this.props.children;
          const { t } = this.props;
          const err = this.state.error;
          return h('div', { className: 'dshm-crash', role: 'alert' },
            h(IconAlert, { size: 22 }),
            h('h2', null, t('panelCrashedTitle')),
            h('p', null, t('panelCrashedBody')),
            h('pre', null, String((err && err.message) || err || '') + (err && err.stack ? '\n\n' + err.stack : '')),
            h('div', { className: 'dshm-crash-actions' },
              h('button', { type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary', onClick: this.reset }, h(IconNote, { size: 14 }), t('panelCrashedReset'))));
        }
      } : function PanelErrorBoundary(props) { return props.children; };
      /* slot 入口：先包边界，再把壳层传来的全部 props（含 useXxx hooks）原样交给 MusicPanel。 */
      function ViewReporter({ useUi }) {
        const view = useUi((s) => s.view);
        const section = useUi((s) => s.settingsSection);
        /* client 标记跟着每次页签上报：外观页 #310 修在「选择器必须每次渲染都调」之后，
           日志里出现 fix-hooks-310 才说明这份会话加载的是修好的客户端，而不是崩溃前的旧包。 */
        useEffect(() => { report({ kind: 'event', event: 'view', view, section: view === 'settings' ? (section || 'sync') : undefined, client: 'fix-hooks-310' }); }, [view, section]);
        return null;
      }
      const PanelRoot = hasReactComponent ? class PanelRoot extends React.Component {
        render() {
          return h(PanelErrorBoundary, { t: this.props.t },
            h(ViewReporter, { useUi: this.props.useUi }),
            h(MusicPanel, this.props));
        }
      } : function PanelRoot(props) {
        /* 无 React.Component 的垫片下不能建边界：保持旧契约，直接返回 MusicPanel 的元素（scripts/client-render-smoke.mjs 依赖这一点）。 */
        return h(MusicPanel, props);
      };

      /* 借鉴清单 §3.7（2026-12-11 改版）：对话输入框里的播放控制（conversation.input.right，模型选择器左边）。
       * 输入框这一格只放一枚小图标（三根 EQ 柱，28px 高、与模型选择器同尺寸），点开一张迷你播放页：portal 到 body、固定定位贴着图标上方——
       * 页头（封面 / 歌名 / 歌手 + 右端的 ··· 菜单：打开正在播放 / 歌词不对 / 定时停止一组）、「歌词 / 播放列表」两个页签 + 内容、
       * 贴底的页底控制区（当天五次调整：工具行与走带行并成一行，钮一律 26、图标一律 15）：
       * 进度 → 喜欢 / 不喜欢 / 在播放列表中定位 / 定时停止 | 上一首 / 播放暂停 / 下一首 | 播放模式 · 静音 + 音量：
       * 迷你播放条有的它都有，输入框里不再挤三颗钮。
       * 开关与浮层的做法同面板参照 composer/cluster.js + queue.js：图标是带 aria-expanded 的开关、Esc 关闭、浮层 position:fixed；
       * 这里再 portal 到 body——脱离输入框卡片的层叠上下文，免得被它的 overflow / transform 裁掉。
       * 外面那层边界同面板参照 plugin.js:260（SilentBoundary 包住 composer 组件）；状态按壳层规矩从 usePlayer / useUi 取；
       * 出错只吞掉自己（返回 null），聊天壳层不受牵连——图标坏了不该让输入框消失。
       * 两道保险：渲染抛错由 ComposerBoundary（真错误边界）兜；点击处理里的错用 safeCall 就地咽掉
       * （React 的错误边界接不到事件处理里的异常，不包会冒到 window.onerror）。 */
      const safeCall = (fn, slot) => (ev) => {
        try { return fn(ev); } catch (error) {
          try { report({ kind: 'boundary', slot: slot || 'conversation.input.right', message: String((error && error.message) || error), stack: error && error.stack }); } catch { /* ignore */ }
          return undefined;
        }
      };
      let composerPopSeq = 0;
      let composerPopTab = 'lyrics'; /* 记住上次停在哪个页签，下次点开还停在那儿 */
      /* 迷你页贴着图标摆：默认开在图标上方、右缘对齐图标右缘（往左铺，不出视口）；上面不足 220px 且下面更宽裕才翻到下面。
       * 宽 min(320, 视口 - 16)；maxHeight = 那一侧的剩余空间（最高 360：五次调整把控制区并成两行，页高回到 360，内容区不缩水）——页内「歌词 / 播放列表」区自己滚。 */
      function composerPopStyle(rect, vw, vh) {
        const width = Math.min(320, Math.max(180, vw - 16));
        const margin = 8;
        const gap = 8;
        const left = Math.min(Math.max(margin, rect.right - width), Math.max(margin, vw - width - margin));
        const roomAbove = rect.top - gap - margin;
        const roomBelow = vh - rect.bottom - gap - margin;
        const up = roomAbove >= 220 || roomAbove >= roomBelow;
        return Object.assign({
          position: 'fixed', left, width, zIndex: 1200,
          maxHeight: Math.max(160, Math.min(360, up ? roomAbove : roomBelow)),
        }, up ? { bottom: vh - rect.top + gap } : { top: rect.bottom + gap });
      }
      /* 「在播放列表中定位」：把正在放的那一行滚到列表中间——复用曲库定位的那套滚动（只动列表自己的 scrollTop，不碰外层页面）。
       * 列表 = 页里的 .dshm-queue-list，行 = TrackRow 的 .dshm-row-current；不在浏览器里（smoke 沙箱没有这些 DOM API）就什么都不做。 */
      function scrollQueueCurrent(popRef) {
        const box = popRef && popRef.current;
        if (!box || typeof box.querySelector !== 'function') return false;
        return scrollRowIntoView(box.querySelector('.dshm-queue-list'), box.querySelector('.dshm-row-current'), true);
      }
      function ComposerPopover({ t, player, usePlayer, useUi, id, style, anchor, track, playing, btnRef, popRef, onClose, lyrics, likes, library, download, amber, coverAccent, ui, useLyrics, useLikes, useLibrary, useDownload, useIngest, openNow, openLyricsFix, openArtistPage }) {
        const resumable = usePlayer((s) => s.resumable); /* §3.2：摆回来的那一首，播放键叫「继续播放」 */
        const loading = usePlayer((s) => !!s.loading);
        const focusMode = usePlayer((s) => !!s.focusMode);
        const weatherNow = useUi ? useUi((s) => s.weatherNow) : null;
        const duration = usePlayer((s) => s.duration) || 0;
        const position = usePlayer((s) => s.position) || 0;
        const volume = usePlayer((s) => s.volume);
        const muted = usePlayer((s) => s.muted);
        const shuffle = usePlayer((s) => s.shuffle);
        const repeat = usePlayer((s) => s.repeat);
        const queue = usePlayer((s) => s.queue) || [];
        const queueIndex = usePlayer((s) => s.queueIndex);
        const libTracks = useLibrary ? useLibrary((st) => st.tracks || []) : null;
        const lyrSnap = useLyrics ? useLyrics((s) => (s && s.trackId === track.id ? s : null)) : null;
        const [tab, setTab] = useState(composerPopTab);
        const [menuOpen, setMenuOpen] = useState(false);
        const [deletingId, setDeletingId] = useState(null);
        const [delErr, setDelErr] = useState('');
        const [askConfirm, confirmDialog] = useConfirm(t);
        const menuRef = useRef(null);
        const menuOpenRef = useRef(false);
        menuOpenRef.current = menuOpen;
        const closeRef = useRef(onClose);
        closeRef.current = onClose;
        const mode = modeMeta(t, shuffle, repeat);
        const title = track.title || t('untitled');
        const frac = duration > 0 ? Math.max(0, Math.min(1, position / duration)) : 0;
        const localTrack = findLocalTrack(libTracks, track);
        const localId = (localTrack && isLocalTrackId(localTrack.id)) ? localTrack.id : (isLocalTrackId(track.id) ? track.id : null);
        const appleManaged = (localTrack && localTrack.source === 'apple-music') || track.source === 'apple-music';
        const canDelete = Boolean(localId && !appleManaged && library && typeof library.remove === 'function');
        const deleting = deletingId === localId && !!localId;
        const deleteTitle = appleManaged ? t('deleteAppleDisabled') : localId ? t('deleteLocalTitle') : t('deleteNotDownloaded');
        const handleDelete = safeCall(async () => {
          if (!canDelete || deleting) return;
          const isSpotify = (localTrack && localTrack.source === 'spotify-liked') || track.source === 'spotify-liked';
          const ok = await askConfirm({
            title: t('confirmDeleteTitle'),
            body: fmt(t(isSpotify ? 'deleteLikedConfirm' : 'deleteConfirm'), { title }),
            confirmLabel: t('confirmDeleteBtn'),
            danger: true,
          });
          if (!ok) return;
          setDelErr('');
          setDeletingId(localId);
          try {
            await library.remove(localId, true);
            if (likes && typeof likes.load === 'function') likes.load();
            if (ui && typeof ui.set === 'function') ui.set({ toast: { kind: 'queue', text: fmt(t('deletedToTrash'), { title }), at: Date.now() } });
            /* 正在放的就是刚删掉的本地音频文件 → 从队列移除并顺延下一首（单曲队列则自动停播） */
            const playingLocal = track.id === localId || (typeof track.audioUrl === 'string' && track.audioUrl.indexOf('/dsh-music/audio/') === 0);
            if (playingLocal && player && typeof player.removeFromQueue === 'function' && queueIndex >= 0) player.removeFromQueue(queueIndex);
          } catch (err) {
            setDelErr((err && err.message) || t('deleteFailed'));
          } finally {
            setDeletingId(null);
          }
        });
        useEffect(() => { setDelErr(''); }, [track && track.id]);
        const pickTab = (next) => { composerPopTab = next; setTab(next); };
        /* 去面板里的整页（正在播放 / 歌词修正 / 歌手页）：先收起迷你页再过去 */
        const go = (fn) => () => { onClose(); safeCall(fn)(); };
        const tabBtn = (key, Icon, label, count) => h('button', {
          type: 'button', role: 'tab', className: 'dshm-now-tab', id: id + '-tab-' + key,
          'aria-selected': tab === key, 'aria-controls': id + '-panel', tabIndex: tab === key ? 0 : -1,
          onClick: () => pickTab(key),
        }, h(Icon, { size: 11 }), label, count == null ? null : h('span', { className: 'dshm-count' }, String(count)));
        /* 打开即聚焦到页本身（tabIndex -1）：键盘用户落在页里，Esc 回到图标 */
        useEffect(() => {
          const el = popRef.current;
          if (el && typeof el.focus === 'function') el.focus();
        }, []);
        /* 切到「播放列表」页签（或开着页时点「定位」）→ 正在放的那行滚到列表中间（同曲库的「定位」） */
        useEffect(() => { if (tab === 'queue') scrollQueueCurrent(popRef); }, [tab]);
        /* 关：点外面（图标自己除外——它的 click 负责切换）/ Esc / 视口尺寸变了（贴边位置会失效）。
         * 挂在 window 的捕获阶段：Esc 先于壳层输入框的快捷键拿到（同 ··· 菜单 / 弹窗的做法）。
         * Esc 分层：面板里有模态弹窗（删除确认 / 歌词修正等）开着 → 这一枪归弹窗；··· 菜单开着 → 先收菜单。 */
        useEffect(() => {
          if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {};
          const inside = (ref, target) => !!(ref.current && typeof ref.current.contains === 'function' && target && ref.current.contains(target));
          const onDown = (e) => {
            const target = e ? e.target : null;
            if (target && typeof target.closest === 'function' && target.closest('.dshm-modal-mask')) return;
            if (typeof document !== 'undefined' && typeof document.querySelector === 'function' && document.querySelector('.dshm-modal-mask')) return;
            if (inside(popRef, target)) {
              if (menuOpenRef.current && !inside(menuRef, target)) setMenuOpen(false); /* 点在页里、菜单外：只收菜单 */
              return;
            }
            if (inside(btnRef, target)) return;
            closeRef.current();
          };
          const onKey = (e) => {
            if (!e || e.key !== 'Escape') return;
            if (typeof document !== 'undefined' && typeof document.querySelector === 'function' && document.querySelector('.dshm-modal-mask')) return;
            if (e.stopPropagation) e.stopPropagation();
            if (e.preventDefault) e.preventDefault();
            if (menuOpenRef.current) { setMenuOpen(false); return; }
            closeRef.current();
            const el = btnRef.current;
            if (el && typeof el.focus === 'function') el.focus();
          };
          window.addEventListener('pointerdown', onDown, true);
          window.addEventListener('keydown', onKey, true);
          const onResize = () => closeRef.current();
          window.addEventListener('resize', onResize);
          return () => {
            window.removeEventListener('pointerdown', onDown, true);
            window.removeEventListener('keydown', onKey, true);
            window.removeEventListener('resize', onResize);
          };
        }, []);
        /* 图标挪了 / 藏了（活动面板展开时这一行整行 display:none、面板拖宽）→ 页跟着收，不留一张悬空的页 */
        useEffect(() => {
          if (typeof setInterval !== 'function') return () => {};
          const timer = setInterval(() => {
            const el = btnRef.current;
            if (!el || typeof el.getBoundingClientRect !== 'function' || !anchor) return;
            const r = el.getBoundingClientRect();
            if (!r.width || Math.abs(r.left - anchor.left) > 1 || Math.abs(r.top - anchor.top) > 1) closeRef.current();
          }, 400);
          return () => clearInterval(timer);
        }, []);
        /* 页签内容：播放列表 = 与「正在播放」右栏同一套可点的行（点歌跳播 · 行尾「下一首播放 / 移到末尾 / 移除」）；歌词 = 同一个 LyricsPanel */
        const queueBody = queue.length === 0
          ? h('div', { className: 'dshm-state-body', style: { padding: '12px 8px' } }, t('queueEmpty'))
          : h('div', { className: 'dshm-queue-list' }, queue.map((tr, i) => h(TrackRow, {
            key: (tr.id || '') + ':' + i, track: tr, index: i,
            isCurrent: i === queueIndex, playing: playing && i === queueIndex,
            onPlay: (_tr, idx) => player.jumpTo(idx), onToggle: player.toggle, onOpenArtist: openArtistPage, t,
            useLikes, useLibrary, download, useDownload, useIngest, localBadge: true,
            coverSize: 32, /* 迷你页里封面跟页头一样 32，行高从 56 降到 40 */
            /* §3.4：正在放的那行没有「下一首播放」，已经是末行的不出「移到末尾」 */
            queueCtl: {
              onNext: i !== queueIndex ? () => player.playQueueNext(i) : null,
              onEnd: i !== queue.length - 1 ? () => player.moveInQueue(i, queue.length - 1) : null,
              onRemove: () => player.removeFromQueue(i),
            },
          })));
        const lyricsBody = lyrics && useLyrics && lyrSnap
          ? h(LyricsPanel, { t, lyrics, player, amber, weatherNow, coverAccent, useLyrics, usePlayer, bare: true })
          : h('div', { className: 'dshm-pop-hint' }, t('lyricsLoading'));
        return h(React.Fragment, null,
          portalToBody(h('div', {
            id, className: 'dshm-pop', role: 'dialog', 'aria-label': t('composerOpenAria', { title }), tabIndex: -1, ref: popRef, style,
          },
            /* 页头 = 封面 + 歌名 / 歌手 + 右端操作簇（下载到本地 / 删除本地文件 / ··· 更多） */
            h('div', { className: 'dshm-pop-main' },
              h('div', { className: 'dshm-pop-head' },
                h('button', { type: 'button', className: 'dshm-pop-cover', title: t('openNow'), 'aria-label': t('openNow'), onClick: go(openNow) },
                  h(Cover, { track, size: 32 })),
                h('div', { className: 'dshm-pop-meta' },
                  h('button', { type: 'button', className: 'dshm-pop-title', title, onClick: go(openNow) }, title),
                  track.artist
                    ? h('button', { type: 'button', className: 'dshm-mini-artist', title: track.artist, onClick: go(() => openArtistPage(track.artist)) }, track.artist)
                    : null),
                h('div', { className: 'dshm-pop-head-acts' },
                  h(LocalBadge, { t, item: track, likes, useLikes, useLibrary, download, useDownload, useIngest, size: 15, className: 'dshm-pop-dl' }),
                  h(IconButton, {
                    label: t('deleteLocalBtn'), title: deleteTitle,
                    disabled: !canDelete || deleting,
                    className: 'dshm-pop-del dshm-iconbtn-danger',
                    onClick: handleDelete,
                  }, deleting ? h(IconRefresh, { size: 15, className: 'dshm-spin' }) : h(IconTrash, { size: 15 })),
                  h('div', { className: 'dshm-mini-more', ref: menuRef },
                    h(IconButton, {
                      label: t('miniMore'), 'aria-haspopup': 'menu', 'aria-expanded': menuOpen,
                      onClick: () => setMenuOpen((v) => !v),
                    }, h(IconMore, { size: 15 })),
                    menuOpen
                      ? h('div', { className: 'dshm-mini-menu dshm-mini-menu-down', role: 'menu', 'aria-label': t('miniMore') },
                        h('button', {
                          type: 'button', role: 'menuitem', className: 'dshm-mini-menuitem', onClick: go(openNow),
                        }, h(IconQueue, { size: 14 }), h('span', null, t('openNow'))),
                        track && openLyricsFix
                          ? h('button', {
                            type: 'button', role: 'menuitem', className: 'dshm-mini-menuitem dshm-mini-menuitem-fix', title: t('lyricsFixOpen'),
                            onClick: go(openLyricsFix),
                          }, h(IconLyricFix, { size: 14 }), h('span', null, t('lyricsFixOpen')))
                          : null,
                        h(SleepMenuItems, { t, player, usePlayer, onPick: () => setMenuOpen(false) }))
                      : null))),
              delErr ? h('span', { className: 'dshm-errorline dshm-pop-error', role: 'alert' }, delErr) : null,
              h(PlayError, { t, player, usePlayer, className: 'dshm-pop-error' })),
            h('div', { className: 'dshm-pop-tabs dshm-now-tabs', role: 'tablist', 'aria-label': t('composerOpen') },
              tabBtn('lyrics', IconNote, t('lyricsTitle')),
              tabBtn('queue', IconQueue, t('tabNowQueue'), queue.length)),
            h('div', {
              className: 'dshm-pop-body', role: 'tabpanel', id: id + '-panel', 'aria-labelledby': id + '-tab-' + tab, tabIndex: -1,
            }, tab === 'queue' ? queueBody : lyricsBody),
            /* 页底控制区（五次调整：工具行与走带行并成一行），两行——
             * 进度（两端时刻）→ 一行摆满：左 喜欢 · 不喜欢 · 在播放列表中定位 · 定时停止 | 中 上一首 / 播放暂停 / 下一首 | 右 播放模式 · 静音 + 音量。
             * 钮一律 26、图标一律 15（左右两组各 104px，走带正好居中） */
            h('div', { className: 'dshm-pop-bar' },
              h('div', { className: 'dshm-pop-seek' },
                h('span', { className: 'dshm-time' }, formatTime(position)),
                h(Slider, { value: frac, label: t('seekLabel'), disabled: !(duration > 0), onChange: (f) => player.seek(f * duration) }),
                h('span', { className: 'dshm-time dshm-time-end' }, formatTime(duration))),
              h('div', { className: 'dshm-pop-row' },
                h('div', { className: 'dshm-pop-group' },
                  likes && useLikes ? h(LikeButton, { t, item: track, likes, useLikes, size: 15 }) : null,
                  likes && useLikes ? h(DislikeButton, { t, item: track, likes, useLikes, size: 15 }) : null,
                  h(IconButton, {
                    label: t('composerLocate'),
                    onClick: () => { if (tab === 'queue') scrollQueueCurrent(popRef); else pickTab('queue'); },
                  }, h(IconLocate, { size: 15 })),
                  player && player.setFocusMode
                    ? h(IconButton, {
                        label: t(focusMode ? 'focusModeOn' : 'focusMode'),
                        title: t('focusModeHint'),
                        active: focusMode,
                        onClick: safeCall(() => player.setFocusMode(!focusMode)),
                      }, h(IconFocus, { size: 15 }))
                    : null,
                  h(SleepButton, { t, player, usePlayer, size: 15 })),
                h('div', { className: 'dshm-pop-ctl' },
                  h(IconButton, { label: t('prev'), onClick: safeCall(() => player.prev()) }, h(IconPrev, { size: 15 })),
                  h('button', {
                    type: 'button', className: 'dshm-playbtn dshm-pop-play',
                    'aria-label': playing ? t('pause') : resumable ? t('resumePlay') : t('play'),
                    onClick: safeCall(() => player.toggle()),
                  }, loading && !playing ? h(IconRefresh, { size: 15, className: 'dshm-spin' }) : h(playing ? IconPause : IconPlay, { size: 15 })),
                  h(IconButton, { label: t('next'), onClick: safeCall(() => player.next()) }, h(IconNext, { size: 15 }))),
                h('div', { className: 'dshm-pop-group dshm-pop-group-end' },
                  h(IconButton, {
                    label: mode.label, title: mode.hint + ' · ' + t('modeCycleHint'), active: shuffle || repeat === 'one',
                    onClick: safeCall(() => player.cycleMode()),
                  }, h(mode.icon, { size: 15 })),
                  h(IconButton, { label: muted ? t('unmute') : t('mute'), onClick: safeCall(() => player.toggleMute()) },
                    h(muted || !volume ? IconMute : IconVolume, { size: 15 })),
                  h(Slider, { value: muted ? 0 : volume, label: t('volume'), className: 'dshm-pop-vol', onChange: (v) => player.setVolume(v) })))))),
          confirmDialog ? portalToBody(confirmDialog) : null);
      }
      /* 方案 A：定位居中输入框外层卡片的真实坐标，解决宿主把 conversation.input.dock 放在左侧边栏导致歌词条偏左的问题 */
      const composerBox = createStore({ rect: null });
      function findComposerCard(el) {
        let p = el && el.parentElement;
        while (p && p !== document.body) {
          if (typeof p.querySelector === 'function' && p.querySelector('textarea, [contenteditable="true"], [role="textbox"], .shell-composer-input')) {
            const r = typeof p.getBoundingClientRect === 'function' ? p.getBoundingClientRect() : null;
            if (r && r.width >= 200 && r.height >= 44 && r.height <= 420) return p;
          }
          p = p.parentElement;
        }
        return null;
      }
      function ComposerControls({ t, player, ui, usePlayer, useUi, lyrics, likes, library, download, amber, coverAccent, useLyrics, useLikes, useLibrary, useDownload, useIngest, openNow, openLyricsFix, openArtistPage }) {
        const on = useUi((s) => s.composerControls);
        const lyricsOn = useUi((s) => s.composerLyrics) === true;
        const track = usePlayer((s) => s.track);
        const playing = usePlayer((s) => s.playing);
        const [open, setOpen] = useState(false);
        const [popId] = useState(() => 'dshm-pop-' + (++composerPopSeq));
        const [pop, setPop] = useState(null); /* { style, anchor }：打开那一刻量图标位置定下来 */
        const btnRef = useRef(null);
        const anchorRef = useRef(null);
        const popRef = useRef(null);
        useEffect(() => {
          if (!lyricsOn || !track || !player || typeof window === 'undefined' || typeof document === 'undefined') {
            composerBox.set({ rect: null });
            return undefined;
          }
          const measure = () => {
            const card = findComposerCard(btnRef.current || anchorRef.current);
            if (!card) { composerBox.set({ rect: null }); return; }
            const cr = card.getBoundingClientRect();
            const dock = document.querySelector('.dshm-cl:not(.dshm-cl-docked)');
            if (dock && typeof dock.getBoundingClientRect === 'function') {
              const dr = dock.getBoundingClientRect();
              if (dr.width > 0 && Math.abs(dr.left - cr.left) <= 24 && dr.width >= cr.width - 48 && dr.bottom <= cr.top + 10 && dr.bottom >= cr.top - 52) {
                if (composerBox.getSnapshot().rect !== null) composerBox.set({ rect: null });
                return;
              }
            }
            const next = { left: Math.round(cr.left), top: Math.round(cr.top), width: Math.round(cr.width) };
            const cur = composerBox.getSnapshot().rect;
            if (!cur || cur.left !== next.left || cur.top !== next.top || cur.width !== next.width) composerBox.set({ rect: next });
          };
          const card = findComposerCard(btnRef.current || anchorRef.current);
          const dock = document.querySelector('.dshm-cl:not(.dshm-cl-docked)');
          const rafId = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(measure) : 0;
          measure();
          let ro = null;
          if (typeof ResizeObserver === 'function') {
            ro = new ResizeObserver(measure);
            if (card) ro.observe(card);
            if (dock) ro.observe(dock);
          }
          window.addEventListener('resize', measure);
          return () => {
            if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
            if (ro) ro.disconnect();
            window.removeEventListener('resize', measure);
            composerBox.set({ rect: null });
          };
        }, [on, lyricsOn, !!track, !!player]);
        if ((!on && !lyricsOn) || !track || !player) return null; /* 没接上播放器服务或两项都关 → 这一格什么都不放，别抛 */
        if (!on) return h('span', { ref: anchorRef, className: 'dshm-composer-anchor', 'aria-hidden': 'true' });
        const title = track.title || t('untitled');
        const toggle = safeCall(() => {
          if (open) { setOpen(false); return; }
          const el = btnRef.current;
          const anchor = el && typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
          if (anchor && typeof window !== 'undefined') setPop({ style: composerPopStyle(anchor, window.innerWidth || 0, window.innerHeight || 0), anchor });
          setOpen(true);
        });
        return h('div', { className: 'dshm-composer' },
          h('button', {
            type: 'button', className: cx('dshm-ci', open && 'dshm-ci-open'), ref: btnRef,
            title: t('composerOpen'), 'aria-label': t('composerOpenAria', { title }),
            'aria-haspopup': 'dialog', 'aria-expanded': open, 'aria-controls': open ? popId : undefined,
            'data-playing': playing ? 'on' : 'off',
            onClick: toggle,
          },
            /* 只放三根柱：播放中跳（dshm-eq-on、品牌色）、暂停是静止的高矮柱（尺寸见 .dshm-ci .dshm-eq） */
            h(EqBars, { playing })),
          open
            ? h(ComposerPopover, {
              t, player, usePlayer, useUi, id: popId, style: pop ? pop.style : null, anchor: pop ? pop.anchor : null,
              track, playing, btnRef, popRef, onClose: () => setOpen(false),
              lyrics, likes, library, download, amber, coverAccent, ui, useLyrics, useLikes, useLibrary, useDownload, useIngest, openNow, openLyricsFix, openArtistPage,
            })
            : null);
      }
      /* 真错误边界：图标 / 迷你页渲染时抛错 → 只咽掉自己（这一格返回 null，座位空着），记一条诊断；不冒泡到聊天输入框的槽位。
       * 需要 React.Component（真 React 才有）；极简 React 垫片（如 scripts/client-render-smoke.mjs 的 mock）下退化为直通组件。 */
      const ComposerBoundary = hasReactComponent ? class ComposerBoundary extends React.Component {
        state = { failed: false };
        static getDerivedStateFromError() { return { failed: true }; }
        componentDidCatch(error, info) {
          try { report({ kind: 'boundary', slot: this.props.slot || 'conversation.input.right', message: String((error && error.message) || error), stack: error && error.stack, componentStack: info && info.componentStack }); } catch { /* ignore */ }
        }
        render() { return this.state.failed ? null : this.props.children; }
      } : function ComposerBoundary(props) { return props.children; };
      function ComposerRoot(props) {
        /* 壳层把 inject() 的结果原样当 props 传进来：player 是服务（prev / toggle / next 在它身上，不在 store 上）；
         * hooks.X 经壳层（ui-slots 的 PropsHooks：use + 首字母大写）变成 useX selector hook。
         * 曾经写错过两处——从 props.hooks 上取 player（那是 store，按钮点了没反应）、inject 里给了 ui.source（store 没有 .source，
         * useUi 恒 undefined）→ 真机上永远不出现；冒烟脚本自己造 hooks prop 把它盖住了（同 docs/verification-v12.md 的遮蔽教训）。 */
        const player = props.player;
        const ui = props.ui;
        const usePlayer = props.usePlayer || (typeof player === 'function' ? player : null);
        const useUi = props.useUi || (typeof ui === 'function' ? ui : null);
        if (!usePlayer || !useUi) return null;
        try {
          return h(ComposerBoundary, null, h(ComposerControls, {
            t: props.t, player, ui, usePlayer, useUi,
            lyrics: props.lyrics, likes: props.likes, library: props.library, download: props.download, amber: props.amber, coverAccent: props.coverAccent,
            useLyrics: props.useLyrics || (typeof props.lyrics === 'function' ? props.lyrics : null),
            useLikes: props.useLikes || (typeof props.likes === 'function' ? props.likes : null),
            useLibrary: props.useLibrary || (typeof props.library === 'function' ? props.library : null),
            useDownload: props.useDownload || (typeof props.download === 'function' ? props.download : null),
            useIngest: props.useIngest || (typeof props.ingest === 'function' ? props.ingest : null),
            openNow: props.openNow, openLyricsFix: props.openLyricsFix, openArtistPage: props.openArtistPage,
          }));
        } catch { return null; }
      }

      /* 借鉴清单 §3.7 第 5 步：输入框上方的歌词条（conversation.input.dock）。
       * 一行 = 音符 + EQ（播放时动、暂停落平）+ 当前句；前奏显示首句（淡），没词 / 纯音乐 / 还在找 / 出错都兜底「歌名 · 歌手」——
       * 这一条只要开着且有歌就永远不为空。整行是一颗按钮，点进「正在播放」。强调色跟封面走，取不到就用主题品牌色。
       * 与播放栏 / 迷你条 / 正在播放同一套当前行算法（position + 0.2s 容差，取最后一条已到时间的行）。 */
      function ComposerLyrics({ t, player, usePlayer, useUi, lyrics, useLyrics, onClose, coverAccent }) {
        const on = useUi((s) => s.composerLyrics) === true;
        const noTint = useUi((s) => s.noTint) === true;
        const track = usePlayer((s) => s.track);
        const playing = usePlayer((s) => s.playing);
        const position = usePlayer((s) => s.position);
        const trackId = track ? track.id : null;
        const snap = useLyrics((s) => (trackId && s && s.trackId === trackId ? s : null));
        const [box, setBox] = useState(() => composerBox.getSnapshot().rect);
        useEffect(() => {
          setBox(composerBox.getSnapshot().rect);
          return composerBox.subscribe(() => setBox(composerBox.getSnapshot().rect));
        }, []);
        const coverUrl = on && track && track.coverUrl ? resolveUrl(track.coverUrl) : '';
        const rawAccent = useCoverAccent(coverAccent, coverUrl);
        const accent = noTint ? null : rawAccent;
        /* 歌词谁用谁取：歌词条常驻在聊天页，面板没开过也要有词 */
        useEffect(() => { if (on && trackId && lyrics) lyrics.load(trackId, { track }); }, [on, trackId, lyrics]);
        if (!on || !track || !player) return null; /* 关着 / 没歌 / 壳层没接上播放器服务 → 这一格什么都不放 */
        const lines = (snap && snap.data && snap.data.synced && Array.isArray(snap.data.lines)) ? snap.data.lines : [];
        const [lyricOffset] = useLyricOffset(trackId);
        const effPos = position - lyricOffset;
        let activeIdx = -1;
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].time == null) continue;
          if (effPos + 0.2 >= lines[i].time) activeIdx = i;
          else break;
        }
        const intro = !!(snap && snap.status === 'ready' && lines.length > 0 && activeIdx < 0);
        const activeLine = activeIdx >= 0 ? (lines[activeIdx].text || '♪') : '';
        const nextLine = intro ? (lines[0].text || '♪') : '';
        const title = track.title || t('untitled');
        const artist = track.artist || '';
        const label = activeLine ? t('miniLyrics') + '：' + activeLine
          : nextLine ? fmt(t('barIntroAria'), { time: formatTime(Math.max(0, lines[0].time - effPos)), line: nextLine })
            : title + (artist ? ' · ' + artist : '');
        const docked = !!(box && box.width > 0);
        const dockStyle = docked
          ? { ...(accent ? { '--dshm-cl-accent': accent } : {}), left: box.left + 'px', top: Math.max(8, box.top - 34) + 'px', width: box.width + 'px' }
          : (accent ? { '--dshm-cl-accent': accent } : undefined);
        const btn = h('div', {
          role: 'region', className: cx('dshm-cl', docked && 'dshm-cl-docked'), 'aria-label': label,
          'data-line': activeLine ? 'line' : nextLine ? 'next' : 'title',
          style: dockStyle,
        },
          h('span', { className: 'dshm-cl-note', 'aria-hidden': true }, h(IconNote, { size: 12 })),
          h(EqBars, { playing }),
          h('span', { className: 'dshm-cl-text' },
            (activeLine || nextLine)
              ? h('span', { key: String(trackId) + ':' + activeIdx, className: cx('dshm-cl-line', nextLine && 'dshm-cl-line-dim') }, activeLine || nextLine)
              : h('span', { className: 'dshm-cl-title' }, title,
                artist ? h('span', { className: 'dshm-cl-title-sep', 'aria-hidden': true }, ' · ') : null, artist)),
          h('button', {
            type: 'button', className: 'dshm-cl-close', title: t('closeBtn'), 'aria-label': t('closeBtn'),
            onClick: safeCall(() => { if (onClose) onClose(); }, 'conversation.input.dock'),
          }, h(IconClose, { size: 12 })));
        return docked ? portalToBody(btn) : btn;
      }
      function ComposerLyricsRoot(props) {
        /* 同 ComposerRoot：inject() 的结果原样当 props；hooks.player / ui / lyrics 经壳层（PropsHooks）变成 usePlayer / useUi / useLyrics */
        const player = props.player;
        const lyrics = props.lyrics;
        const usePlayer = props.usePlayer || (typeof player === 'function' ? player : null);
        const useUi = props.useUi || (typeof props.ui === 'function' ? props.ui : null);
        const useLyrics = props.useLyrics || (typeof lyrics === 'function' ? lyrics : null);
        if (!usePlayer || !useUi || !useLyrics) return null;
        const closeBar = props.setComposerLyrics
          ? () => props.setComposerLyrics(false)
          : (props.ui && typeof props.ui.set === 'function' ? () => { props.ui.set({ composerLyrics: false }); writePrefs({ composerLyrics: false }); } : null);
        try { return h(ComposerBoundary, { slot: 'conversation.input.dock' }, h(ComposerLyrics, { t: props.t, player, usePlayer, useUi, lyrics, useLyrics, onClose: closeBar, coverAccent: props.coverAccent })); }
        catch { return null; }
      }

      // Sidebar entry: global "音乐" panel icon.
      ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 30,
        label: () => t('panel'),
        locale: NS,
      }, PanelIcon)), 'dsh-music: sidebar entry');

      // Main panel keyed by the same id.
      ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: PANEL_ID,
        locale: NS,
        inject: () => ({
          player, library, lyrics: lyricsService, artist: artistService, artistImages: artistImageService, onboarding: onboardingService,
          reco: recoService, platformReco: platformRecoService, playlists: playlistsService, download: downloadService, sync: syncService, history: historyService, amber: amberService,
          likes: likesService, preview: previewService, warm: warmService, likedSync: likedSyncService, appleSync: appleSyncService, ingest: ingestService, online: onlineService,
          hostSettings: settingsService, hostUpdate: updateService, coverAccent, dataMap: dataService, pixelScene, weatherApi: api.weather,
          openView, openArtistPage, goBack, backLabel, setMiniHidden, setComposerControls, setComposerLyrics, ui, artistPage: artistPageService,
          hooks: {
            player: player.source, library: library.source, ui,
            lyrics: lyricsService.source, artist: artistService.source, artistPage: artistPageService.source, artistImages: artistImageService.source, onboarding: onboardingService.source,
            reco: recoService.source, platformReco: platformRecoService.source, playlists: playlistsService.source, download: downloadService.source,
            sync: syncService.source, history: historyService.source, amber: amberService.source,
            likes: likesService.source, preview: previewService.source,
            warm: warmService.source, likedSync: likedSyncService.source, appleSync: appleSyncService.source, ingest: ingestService.source, online: onlineService.source,
            settings: settingsService.source,
            update: updateService.source,
            data: dataService.source,
          },
        }),
      }, PanelRoot)), 'dsh-music: main panel');

      // Persistent mini player above every column.
      ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'dsh-music.mini-player',
        locale: NS,
        inject: () => ({
          player, lyrics: lyricsService, artistImages: artistImageService, likes: likesService, download: downloadService, setMiniHidden, setMiniCollapsed, goBack, openView,
          openNow: () => { openView('now'); ctx.layout.selectPanel(PANEL_ID); },
          /* 迷你条 ··· 里的「歌词不对」：迷你条在面板外，要先把音乐面板选中，再让「正在播放」把修正弹窗打开 */
          openLyricsFix: () => { openView('now', { lyricsFix: true }); ctx.layout.selectPanel(PANEL_ID); },
          openArtistPage: (name) => { if (!name) return; openArtistPage(name); ctx.layout.selectPanel(PANEL_ID); },
          publishRect: (rect) => ui.set({ miniRect: rect }),
          coverAccent, /* §3.13：迷你条的强调色跟封面走 */
          hooks: { player: player.source, ui, lyrics: lyricsService.source, artistImages: artistImageService.source, likes: likesService.source, library: library.source, download: downloadService.source, ingest: ingestService.source },
        }),
      }, MiniPlayer)), 'dsh-music: mini player');

      // Persistent download/add-to-library status float (bottom-right, stacked above the mini bar), above every column.
      ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'dsh-music.download-float',
        locale: NS,
        inject: () => ({
          download: downloadService, library, player, ui, ingest: ingestService, warm: warmService,
          openLibrary: () => openView('library'),
          hooks: { download: downloadService.source, library: library.source, ui, ingest: ingestService.source, warm: warmService.source },
        }),
      }, DownloadFloat)), 'dsh-music: download float');

      /* 借鉴清单 §3.7：聊天输入框（模型选择器左边）的一枚播放图标 + 点开的迷你播放页；开关在设置→播放，默认关。 */
      ctx.effect(() => ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
        name: 'conversation.input.right',
        id: 'dsh-music.composer-controls',
        locale: NS,
        inject: () => ({
          player, lyrics: lyricsService, likes: likesService, library, download: downloadService, amber: amberService, coverAccent, ui,
          /* 迷你页在面板外：去整页（正在播放 / 歌词修正 / 歌手页）要先把音乐面板选中，同迷你条的 inject */
          openNow: () => { openView('now'); ctx.layout.selectPanel(PANEL_ID); },
          openLyricsFix: () => { openView('now', { lyricsFix: true }); ctx.layout.selectPanel(PANEL_ID); },
          openArtistPage: (name) => { if (!name) return; openArtistPage(name); ctx.layout.selectPanel(PANEL_ID); },
          hooks: { player: player.source, ui, lyrics: lyricsService.source, likes: likesService.source, library: library.source, download: downloadService.source, ingest: ingestService.source, amber: amberService.source }, /* ui 本身就是 store（同 main / 迷你条的 inject） */
        }),
      }, ComposerRoot)), 'dsh-music: composer controls');

      /* 借鉴清单 §3.7 第 5 步：聊天输入框正上方的歌词条（conversation.input.dock 是 list 槽位、整行宽；
       * order 30 排在待发队列（20）之下、紧贴输入框卡片）。开关在设置→播放，默认关；没在放歌时这一格返回 null，座位不占。 */
      ctx.effect(() => ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock',
        id: 'dsh-music.composer-lyrics',
        order: 30,
        locale: NS,
        inject: () => ({
          player, lyrics: lyricsService, ui, coverAccent, setComposerLyrics,
          openNow: () => { openView('now'); ctx.layout.selectPanel(PANEL_ID); },
          hooks: { player: player.source, ui, lyrics: lyricsService.source },
        }),
      }, ComposerLyricsRoot)), 'dsh-music: composer lyrics');

      /* Phase 2a：输入框 `@music` 零税引用芯片（仅用户点名发送时按需拉取最新歌词/画像快照，日常零 Token 税） */
      const triggerSource = {
        trigger: '@',
        name: 'dsh-music',
        order: 20,
        async candidates(_session, req) {
          if (req && req.quoted === true) return [];
          const q = String((req && req.query) || '').trim().toLowerCase();
          const defs = [
            { name: 'music:now', value: 'now', label: t('trigNowLabel'), description: t('trigNowDesc'), section: t('trigSection'), kw: 'music now playing song lyric 音乐 正在播放 歌曲 歌词' },
            { name: 'music:taste', value: 'taste', label: t('trigTasteLabel'), description: t('trigTasteDesc'), section: t('trigSection'), kw: 'music taste profile history 音乐 口味 画像 听歌 历史' },
            { name: 'music:amber', value: 'amber', label: t('trigAmberLabel'), description: t('trigAmberDesc'), section: t('trigSection'), kw: 'music amber quote bookmark 音乐 声音琥珀 书签 金句' },
          ];
          return defs
            .filter((d) => !q || d.name.includes(q) || (d.label || '').toLowerCase().includes(q) || (d.description || '').toLowerCase().includes(q) || d.kw.includes(q))
            .map(({ kw, ...item }) => item);
        },
        onPick({ candidate }) {
          const ref = (candidate && candidate.value) || 'now';
          return {
            insert: {
              source: 'dsh-music',
              ref,
              label: '♪ ' + ((candidate && candidate.label) || ('music:' + ref)),
              clipboardText: '@' + ((candidate && candidate.name) || ('music:' + ref)),
            },
          };
        },
        lexicon() { return ['music:now', 'music:taste', 'music:amber']; },
        codec: {
          clipboardText(ref) { return '@music:' + (ref || 'now'); },
          async serialize(ref, signal) {
            const key = ref || 'now';
            try {
              const res = await api.agentSnapshot(key, signal);
              if (res && typeof res.serialized === 'string' && res.serialized) return res.serialized;
            } catch { /* 离线或主机尚未就绪时回退客户端热快照 */ }
            const ps = player.source.getSnapshot();
            const tr = ps && ps.track;
            const line = tr ? ('正在聆听：《' + (tr.title || '') + '》— ' + (tr.artist || '')) : '当前没有正在播放的曲目。';
            return '<music_context ref="' + key + '">\n' + line + '\n</music_context>';
          },
        },
      };
      ctx.effect(() => {
        let off = null;
        let offInj = null;
        const mount = (svc) => {
          if (off || !svc || typeof svc.registerSource !== 'function') return;
          try { off = svc.registerSource(triggerSource); } catch { /* ignore duplicate */ }
        };
        const direct = (typeof ctx.get === 'function' ? ctx.get('inputTriggers') : null) || ctx.inputTriggers;
        if (direct) mount(direct);
        else if (typeof ctx.inject === 'function') {
          offInj = ctx.inject(['inputTriggers'], (c) => mount((typeof c.get === 'function' ? c.get('inputTriggers') : null) || c.inputTriggers));
        }
        return () => {
          if (typeof off === 'function') { try { off(); } catch { /* ignore */ } }
          if (typeof offInj === 'function') { try { offInj(); } catch { /* ignore */ } }
        };
      }, 'dsh-music: @music input triggers');

      /* Phase 2b：对话流内 `/dj` 与 `/amber` 斜杠命令交互卡片（conversation.chat.commandview） */
      function playableFromCardItem(it) {
        if (!it || (!it.id && !it.trackId)) return null;
        const id = it.id || it.trackId;
        const libTr = (library.source.getSnapshot().tracks || []).find((x) => x && x.id === id);
        if (libTr) return libTr;
        const online = parseOnlineTrackIdClient(id);
        const audioUrl = it.audioUrl || (online && online.audioUrl) || (!String(id).startsWith('online:') ? '/dsh-music/audio/' + encodeURIComponent(id) : null);
        if (!audioUrl) return null;
        return {
          id,
          title: it.title || '',
          artist: it.artist || '',
          album: it.album || '',
          duration: Number(it.duration) > 0 ? Number(it.duration) : (Number(it.durationMs) > 0 ? Math.round(Number(it.durationMs) / 1000) : 0),
          coverUrl: it.coverUrl || (!online ? '/dsh-music/cover/' + encodeURIComponent(id) : null),
          audioUrl,
          ...(online ? { onlineSource: online.onlineSource, provider: online.provider, platformId: online.id } : {}),
        };
      }
      function DjCommandCard(props) {
        const cmd = props && props.node;
        const outcome = cmd && cmd.outcome;
        const useP = props.usePlayer || (typeof props.player === 'function' ? props.player : null);
        const curTrack = useP ? useP((s) => s.track) : null;
        const playing = useP ? useP((s) => !!s.playing) : false;
        const parsed = parseCommandCardEnvelope(outcome && outcome.text);
        const card = parsed.card;
        const items = (card && Array.isArray(card.items)) ? card.items : [];
        const playableList = items.map(playableFromCardItem).filter(Boolean);
        return h(ComposerBoundary, { slot: 'conversation.chat.commandview' },
          h('div', { className: 'dshm-cmdcard', 'data-dshm-cmd': 'dj' },
            h('div', { className: 'dshm-cmdcard-head' },
              h('div', { className: 'dshm-cmdcard-title' },
                h(IconNote, { size: 15 }),
                h('span', null, (card && card.title) || ('/dj ' + String((cmd && cmd.args) || '').trim()).trim())),
              card && card.playlistId
                ? h('button', {
                  type: 'button', className: 'dshm-chipbtn',
                  onClick: safeCall(() => {
                    playlistsService.load();
                    openView('library', { libTabWish: 'playlists', playlistOpenId: card.playlistId });
                    if (ctx.layout && ctx.layout.selectPanel) ctx.layout.selectPanel(PANEL_ID);
                  }, 'conversation.chat.commandview'),
                }, t('cmdOpenPlaylist'))
                : null),
            parsed.cleanText ? h('p', { className: 'dshm-cmdcard-desc' }, parsed.cleanText) : null,
            playableList.length ? h('div', { className: 'dshm-cmdcard-list' }, playableList.map((tr, idx) => {
              const isCur = !!(curTrack && curTrack.id === tr.id);
              const rawIt = items[idx] || {};
              return h('button', {
                key: tr.id + ':' + idx, type: 'button', className: 'dshm-cmdcard-row',
                onClick: safeCall(() => {
                  player.playTracks(playableList, idx, card && card.playlistId ? { source: { kind: 'playlist', id: card.playlistId, title: card.title } } : undefined);
                }, 'conversation.chat.commandview'),
              },
                h('span', { className: 'dshm-cmdcard-row-main' },
                  isCur && playing ? h(EqBars, { playing: true }) : h(IconPlay, { size: 12 }),
                  h('span', { className: 'dshm-cmdcard-row-name' }, (tr.title || t('untitled')) + (tr.artist ? ' — ' + tr.artist : ''))),
                rawIt.reason ? h('span', { className: 'dshm-cmdcard-row-sub' }, rawIt.reason) : null);
            })) : null));
      }
      function AmberCommandCard(props) {
        const cmd = props && props.node;
        const outcome = cmd && cmd.outcome;
        const parsed = parseCommandCardEnvelope(outcome && outcome.text);
        const card = parsed.card;
        const item = card && card.item;
        const replayTr = item && item.trackId ? playableFromCardItem({ id: item.trackId, title: item.title, artist: item.artist, album: item.album, coverUrl: item.coverUrl }) : null;
        return h(ComposerBoundary, { slot: 'conversation.chat.commandview' },
          h('div', { className: 'dshm-cmdcard dshm-cmdcard-amber', 'data-dshm-cmd': 'amber' },
            h('div', { className: 'dshm-cmdcard-head' },
              h('div', { className: 'dshm-cmdcard-title' },
                h(IconAmber, { size: 15 }),
                h('span', null, item ? ((item.title || '') + (item.artist ? ' · ' + item.artist : '')) : t('amberTitle'))),
              h('div', { style: { display: 'flex', gap: '6px' } },
                replayTr ? h('button', {
                  type: 'button', className: 'dshm-chipbtn',
                  onClick: safeCall(() => {
                    player.playTracks([replayTr], 0);
                    if (Number.isFinite(item.timeSec) && item.timeSec > 0 && player.seek) {
                      setTimeout(() => { try { player.seek(item.timeSec); } catch {} }, 240);
                    }
                  }, 'conversation.chat.commandview'),
                }, h(IconPlay, { size: 11 }), t('cmdReplayMoment')) : null,
                h('button', {
                  type: 'button', className: 'dshm-chipbtn',
                  onClick: safeCall(() => {
                    amberService.load();
                    openView('history');
                    if (ctx.layout && ctx.layout.selectPanel) ctx.layout.selectPanel(PANEL_ID);
                  }, 'conversation.chat.commandview'),
                }, t('cmdOpenAmber')))),
            item && item.lyric ? h('blockquote', { className: 'dshm-cmdcard-quote' }, '「' + item.lyric + '」') : null,
            item && item.note ? h('p', { className: 'dshm-cmdcard-desc' }, item.note) : (parsed.cleanText ? h('p', { className: 'dshm-cmdcard-desc' }, parsed.cleanText) : null)));
      }
      ctx.effect(() => ctx.slots.inject('conversation.chat.commandview', () => {
        const offDj = ctx.slots.register({
          name: 'conversation.chat.commandview', key: 'dj', locale: NS,
          inject: () => ({ player, hooks: { player: player.source } }),
        }, DjCommandCard);
        const offAmber = ctx.slots.register({
          name: 'conversation.chat.commandview', key: 'amber', locale: NS,
          inject: () => ({ player, hooks: { player: player.source } }),
        }, AmberCommandCard);
        return () => { if (typeof offDj === 'function') offDj(); if (typeof offAmber === 'function') offAmber(); };
      }), 'dsh-music: command cards');

      /* Phase 3：长回合收官微胶囊（conversation.chat.turnTail，单轮 >= 5 分钟正常结束时温和呈现，绝不自动切歌） */
      const dismissedTailTurns = new Set();
      function MusicTurnTailCapsule(props) {
        const useU = props.useUi || (typeof props.ui === 'function' ? props.ui : null);
        const useP = props.usePlayer || (typeof props.player === 'function' ? props.player : null);
        const pulseOn = useU ? useU((s) => s.workflowPulse !== false) : true;
        const track = useP ? useP((s) => s.track) : null;
        const playing = useP ? useP((s) => !!s.playing) : false;
        const [closed, setClosed] = useState(false);
        const turn = props && props.turn;
        if (!pulseOn || closed || !turn || turn.status !== 'closed') return null;
        const reason = turn.end && turn.end.data && turn.end.data.reason && turn.end.data.reason.kind;
        if (reason === 'aborted' || reason === 'interrupted' || reason === 'error') return null;
        const elapsedMs = (turn.start && turn.end && Number.isFinite(turn.end.time - turn.start.time)) ? (turn.end.time - turn.start.time) : 0;
        if (elapsedMs < 5 * 60 * 1000) return null;
        const turnKey = String(props.seq != null ? props.seq : (turn.end && turn.end.time) || '');
        if (turnKey && dismissedTailTurns.has(turnKey)) return null;
        const mins = Math.max(5, Math.round(elapsedMs / 60000));
        return h(ComposerBoundary, { slot: 'conversation.chat.turnTail' },
          h('div', { className: 'dshm-turntail', role: 'region', 'data-dshm-turntail': mins },
            h(IconNote, { size: 13 }),
            h('span', null, fmt(t('tailRitualText'), { mins })),
            h('button', {
              type: 'button', className: 'dshm-turntail-act',
              onClick: safeCall(async () => {
                if (playing) {
                  if (player.setFocusMode) player.setFocusMode(false);
                  return;
                }
                if (track) { player.toggle(); return; }
                const libList = library.source.getSnapshot().tracks || [];
                if (libList.length) { player.playAll(libList); return; }
                const likeItems = (likesService.source.getSnapshot().items || []);
                for (const it of likeItems) {
                  const srcs = it && it.sources;
                  const prov = srcs && ['netease', 'qq', 'qishui'].find((k) => srcs[k] && srcs[k].id != null);
                  if (prov) {
                    const pid = String(srcs[prov].id);
                    player.playTracks([{
                      id: 'online:' + prov + ':' + pid, title: it.title || '', artist: it.artist || '', album: it.album || '',
                      duration: it.durationMs ? Math.round(it.durationMs / 1000) : 0, coverUrl: it.coverUrl || null,
                      audioUrl: '/dsh-music/stream?provider=' + encodeURIComponent(prov) + '&id=' + encodeURIComponent(pid),
                      onlineSource: { provider: prov, id: pid }, provider: prov, platformId: pid,
                    }], 0);
                    return;
                  }
                }
              }, 'conversation.chat.turnTail'),
            }, h(IconPlay, { size: 11 }), t('tailPlayCheers')),
            track ? h('button', {
              type: 'button', className: 'dshm-turntail-act',
              onClick: safeCall(async () => {
                const ps = player.source.getSnapshot();
                await amberService.add({
                  trackId: track.id || null, title: track.title || '', artist: track.artist || '', album: track.album || '',
                  coverUrl: track.coverUrl || null, lyric: '正在聆听《' + (track.title || '') + '》',
                  timeSec: Math.round((Number(ps.position) || 0) * 10) / 10, note: fmt(t('tailRitualText'), { mins }), source: 'turn-tail',
                });
                ui.set({ toast: { kind: 'queue', text: t('amberSaved'), at: Date.now() } });
              }, 'conversation.chat.turnTail'),
            }, h(IconAmber, { size: 11 }), t('tailSaveAmber')) : null,
            h('button', {
              type: 'button', className: 'dshm-turntail-close', title: t('closeBtn'), 'aria-label': t('closeBtn'),
              onClick: safeCall(() => { if (turnKey) dismissedTailTurns.add(turnKey); setClosed(true); }, 'conversation.chat.turnTail'),
            }, h(IconClose, { size: 11 }))));
      }
      ctx.effect(() => ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
        name: 'conversation.chat.turnTail',
        id: 'dsh-music.turn-tail',
        locale: NS,
        inject: () => ({ player, ui, hooks: { player: player.source, ui } }),
      }, MusicTurnTailCapsule)), 'dsh-music: turn-tail ritual');

      /* 启动心跳：记录壳层实际看到的 main 入口（排查「点侧栏空白」时区分：入口没注册 / 入口被 abdicate / 渲染抛错）。 */
      try {
        const entriesMain = typeof ctx.slots.entries === 'function' ? ctx.slots.entries('main').map((e) => (e.options && e.options.key) || '?') : null;
        report({ kind: 'event', event: 'boot', client: 'fix-hooks-310', detail: { entriesMain, react: React.version, hasLayout: !!(ctx.layout && ctx.layout.selectPanel), client: 'fix-hooks-310' } });
      } catch { /* ignore */ }
      /* 自检（一次性）：主机数据目录存在 SELF_CHECK_NOW 标志时，等收藏列表加载完，挑一首「来源是扫描记录对象」
       * 的收藏曲目静默加载到播放器，再切到「正在播放」页并选中面板。
       * 这是 0.8.13「首页播放 → 正在播放空白」（React #31：对象当文本渲染）的回归路径；结果写 client-report.log。 */
      fetch(resolveUrl('/dsh-music/api/debug/self-check')).then((r) => r.json()).then(async (j) => {
        if (!j || !j.run) return;
        try {
          if (likesService && likesService.load) await likesService.load();
          await new Promise((r2) => setTimeout(r2, 1200));
          const items = (likesService.source.getSnapshot().items || []);
          const libTracks = library.source.getSnapshot().tracks || [];
          const it = items.find((x) => x && x.source && typeof x.source === 'object' && (x.audioUrl || (x.trackId && libTracks.some((l) => l.id === x.trackId && l.audioUrl))));
          let picked = null;
          if (it) {
            const local = (!it.audioUrl && it.trackId && libTracks.find((l) => l.id === it.trackId)) || null;
            picked = {
              id: it.trackId || ('liked::' + it.key), key: it.key, title: it.title, artist: it.artist,
              album: it.album || (local ? local.album : ''), duration: (local && local.duration) || Math.round((it.durationMs || 0) / 1000),
              audioUrl: it.audioUrl || (local ? local.audioUrl : null), coverUrl: it.coverUrl || (local ? local.coverUrl : null),
              muted: false, inLibrary: true, durationMs: it.durationMs || null, isrc: it.isrc || null,
              sources: it.sources || null, source: it.source,
            };
            player.playTracks([picked], 0, { autoplay: false });
          }
          openView('now');
          if (ctx.layout && ctx.layout.selectPanel) ctx.layout.selectPanel(PANEL_ID);
          const ps = player.source.getSnapshot();
          report({ kind: 'event', event: 'selfcheck', view: 'now', detail: { picked: picked ? picked.id : null, sourceType: picked ? typeof picked.source : null, playing: !!ps.playing, track: ps.track ? (ps.track.artist + ' - ' + ps.track.title) : null } });
        } catch (err) { report({ kind: 'selfcheck.error', message: String((err && err.message) || err), stack: err && err.stack }); }
      }).catch(() => {});

      // Warm the library so the panel opens populated; errors surface in-view.
      library.load();
      player.restoreSession(); /* §3.2 重启续播：读回上次的队列 + 位置（曲库到了再对 id），不出声 */
      ingestService.warm();
    }

    return { inject, apply };
  },
});
