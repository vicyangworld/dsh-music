    /* ================================================================
     * 12. Music panel (main slot): header + tabs + per-view body
     * ================================================================ */
    function MusicPanel({ t, weatherApi, player, library, lyrics, reco, platformReco, playlists, download, sync, history, amber, likes, preview, warm, openView, openArtistPage, goBack, backLabel, setMiniHidden, setComposerControls, setComposerLyrics, ui, artistImages, artistPage, onboarding, likedSync, appleSync, ingest, useUi, useLibrary, usePlayer, useLyrics, useReco, usePlatformReco, useDownload, useSync, useHistory, useAmber, useLikes, usePreview, useWarm, useArtistImages, useArtistPage, useOnboarding, useLikedSync, useAppleSync, useIngest, usePlaylists, hostSettings, useSettings, online, useOnline, hostUpdate, useUpdate, coverAccent, dataMap, useData }) {
      const view = useUi((s) => s.view);
      const lyricsFixWish = useUi((s) => s.lyricsFix);
      const reportKind = useUi((s) => s.reportKind);
      const settingsSection = useUi((s) => s.settingsSection);
      const libTabWish = useUi((s) => s.libTabWish);
      /* 三十六期：返回时原样恢复的专辑 / 搜索词（LibraryView 挂载时消费，与 tabWish 一起清）；firstRun = 首启流程未完成，导航全部锁住 */
      const libAlbumWish = useUi((s) => s.libAlbumWish);
      const libQueryWish = useUi((s) => s.libQueryWish);
      const firstRun = useUi((s) => !!s.firstRun);
      const wechatOpen = useUi((s) => !!s.wechatGroupOpen);
      const openWechatGroup = () => ui && ui.set && ui.set({ wechatGroupOpen: true });
      const closeWechatGroup = () => ui && ui.set && ui.set({ wechatGroupOpen: false });
      const playlistGenWish = useUi((s) => s.playlistGenWish);
      const playlistOpenWish = useUi((s) => s.playlistOpenId || null);
      const miniHidden = useUi((s) => s.miniHidden);
      const bg = useUi((s) => s.bg) || 'logo';
      const hasTrack = usePlayer((s) => !!s.track);
      const count = useLibrary((s) => s.tracks.length);
      const playing = usePlayer((s) => s.playing);
      const focusMode = usePlayer((s) => !!s.focusMode);
      const rawFishStyle = useUi((s) => s.fishStyle);
      const rawMotion = useUi((s) => s.nowMotion);
      const quietWeather = !!useUi((s) => s.quietWeather);
      const noTint = !!useUi((s) => s.noTint);
      const weather = usePanelWeather(ui, useUi, weatherApi);
      useEffect(() => {
        if (player && typeof player.setWeatherScene === 'function') player.setWeatherScene(weather.scene || null);
      }, [player, weather.scene]);
      /* 天气随歌轻调：封面冷暖 + 响度力度（见 weatherMood）。响度均衡关着或关闭封面染色时不混入色温。 */
      const coverUrl = usePlayer((s) => (s.track ? s.track.coverUrl : null));
      const loudDb = usePlayer((s) => (s.loudnessEnabled && s.loudness ? s.loudness.measuredDb : null));
      const coverColor = useCoverAccent(coverAccent, coverUrl);
      const mood = useMemo(() => (noTint ? null : weatherMood(coverColor, loudDb, playing)), [noTint, coverColor, loudDb, playing]);
      /* 独立小蓝鱼：原画风与像素风完全共用同一套逻辑。
       * 正在播放页且设为「正在播放游动」时去背景带三条小鱼自由游动，其余页面（含设置页）留在右下角陪伴；同屏绝不出现两条主角鱼。 */
      const fishStyle = fishStyleId(rawFishStyle, 'classic');
      const fishMotion = nowMotionId(rawMotion);
      const swimActive = fishStyle !== 'off' && view === 'now' && fishMotion === 'swim';
      const dockActive = fishStyle !== 'off' && view !== 'report' && !swimActive;
      const festiveFish = bg === 'spring';
      const ambienceMode = (noTint && quietWeather) ? 'pure' : (quietWeather || noTint || focusMode) ? 'quiet' : undefined;
      const weatherLayer = weather.scene ? h(WeatherLayer, { key: weather.scene, scene: weather.scene, phase: weather.phase, wind: weather.wind, power: weather.power, still: swimActive || quietWeather || focusMode, mood }) : null;
      /* 「先随便看看」时曲库是空的，主机不会写 onboarding.json；之后曲库变非空，主机要到下一次读状态才自动标记完成。
       * 曲库数从 0 变正的那一刻替它读一次，设置页才是老用户版式（不用等刷新页面）；store 没读回来（status 非 ready）时不抢跑，免得与启动那次重读撞车 */
      useEffect(() => {
        const ob = onboarding && onboarding.source.getSnapshot();
        if (count > 0 && ob && ob.status === 'ready' && ob.completed !== true) onboarding.load();
      }, [count, onboarding]);

      /* Background loads (v9): when an artist page finishes while the user is
       * looking at another view, surface a toast that jumps straight there. */
      const pageReady = useArtistPage ? useArtistPage((snap) => snap.lastReady) : null;
      const toast = useUi((s) => s.toast);
      /* 二十五期：♥/👎 的结果走同一条轻提示——迷你条 ··· 里点「不喜欢」、曲库行点 👎 之后不再悄无声息 */
      const likeNotice = useLikes ? useLikes((s) => s.notice) : null;
      const [seenReadyAt, setSeenReadyAt] = useState(0);
      useEffect(() => {
        if (!pageReady || pageReady.at === seenReadyAt) return;
        setSeenReadyAt(pageReady.at);
        const cur = ui.getSnapshot();
        if (cur.view === 'artist' && normalizeZh(cur.artistName || '').trim() === pageReady.key) return;
        ui.set({ toast: { kind: 'artist', name: pageReady.name, at: pageReady.at } });
      }, [pageReady]);
      const [seenNoticeAt, setSeenNoticeAt] = useState(0);
      useEffect(() => {
        if (!likeNotice || !likeNotice.at || likeNotice.at === seenNoticeAt) return;
        setSeenNoticeAt(likeNotice.at);
        /* 面板重挂时 store 里的旧 notice 还在：超过 10 秒的不再弹 */
        if (Date.now() - likeNotice.at > 10000) return;
        const name = likeNotice.title || '';
        let text;
        if (likeNotice.kind === 'error') text = t('dislikeFailed') + '：' + (likeNotice.message || '');
        else if (likeNotice.kind === 'undislike') text = fmt(t('undislikeToast'), { title: name });
        else text = fmt(likeNotice.clearedLike ? t('dislikeToastCleared') : t('dislikeToast'), { title: name });
        ui.set({ toast: { kind: likeNotice.kind, text, at: likeNotice.at } });
      }, [likeNotice]);
      useEffect(() => {
        if (!toast) return undefined;
        /* 面板没挂时升起的提示（如在悬浮条 ··· 里关掉迷你条）重挂后不再补弹：超过 10 秒的直接清掉 */
        if (toast.at && Date.now() - toast.at > 10000) { ui.set({ toast: null }); return undefined; }
        const timer = setTimeout(() => ui.set({ toast: null }), toast.kind === 'artist' ? 9000 : 4000);
        return () => clearTimeout(timer);
      }, [toast]);

      /* 设置页：首启（onboarding 未完成）自动进入；老用户从右上角「设置」进入。
       * section 让「我喜欢」页的入口直接滚到「喜欢列表同步」。 */
      const openSettings = (section) => {
        const cur = ui.getSnapshot();
        /* 进入设置也压栈：退出时回到进来前的那一页（曲库带上离开时的位置，便于原样恢复） */
        const stack = cur.view !== 'settings' ? [...(cur.navStack || []), navEntry(cur)].slice(-20) : (cur.navStack || []);
        ui.set({ view: 'settings', settingsSection: section || null, navStack: stack });
      };
      const exitSettings = () => {
        const cur = ui.getSnapshot();
        /* 三十六期：首启未完成——设置页自己的出口（完成 / 跳过）走 onRoute，这里的退出（返回键 / Esc / 遮罩）一律不生效 */
        if (cur.firstRun) return;
        const stack = cur.navStack || [];
        const top = stack[stack.length - 1];
        if (top) ui.set({ ...restoreEntry(top), navStack: stack.slice(0, -1) });
        else ui.set({ view: 'library', settingsSection: null, navStack: [] });
      };

      /* 全局键盘快捷键（桌面端肌肉记忆）：必须放在所有条件 return 之前，严守 React Hooks 顺序。
       * Space 播放/暂停 · ←/→ 快退/快进 5 秒 · ⌘/Ctrl+K 聚焦搜索 · Esc 退回上一页或清空搜索。 */
      useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        const onKey = (e) => {
          const el = e.target && e.target.tagName ? e.target : null;
          const typing = el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || (e.target && e.target.isContentEditable));
          const mod = e.metaKey || e.ctrlKey;
          if (mod && (e.key === 'k' || e.key === 'K')) {
            const inp = document.querySelector('.dshm-panel .dshm-search input');
            if (inp) { e.preventDefault(); inp.focus(); inp.select && inp.select(); }
            return;
          }
          if (typing) return;
          /* 耳朵年鉴：翻页键归 ReportView 自己的监听，这里只管 Esc 回退；空格 / 快进快退在报告里不抢 */
          if (view === 'report') { if (e.key === 'Escape') { e.preventDefault(); goBack(); } return; }
          if (e.code === 'Space' || e.key === ' ') {
            /* 按钮与链接上的 Space 本身就是点击：不要劫持 */
            if (el && /^(BUTTON|A)$/.test(el.tagName)) return;
            e.preventDefault();
            player.toggle();
            return;
          }
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            if (el && (/^(BUTTON|A)$/.test(el.tagName) || (el.getAttribute && el.getAttribute('role') === 'slider'))) return;
            const st = player.source && player.source.getSnapshot ? player.source.getSnapshot() : null;
            if (st && st.duration > 0) {
              e.preventDefault();
              const delta = e.key === 'ArrowRight' ? 5 : -5;
              player.seek(Math.max(0, Math.min(st.duration, (st.position || 0) + delta)));
            }
            return;
          }
          if (e.key === 'Escape') {
            if (wechatOpen) { e.preventDefault(); closeWechatGroup(); return; }
            if (view === 'settings') {
              /* 三十六期：首启未完成时 Esc 不能退出设置（锁在 ui.firstRun 上：boot 置位，完成 / 跳过解除） */
              if (!firstRun) { e.preventDefault(); exitSettings(); }
              return;
            }
            if (view === 'artist') { e.preventDefault(); goBack(); return; }
            const inp = document.querySelector('.dshm-panel .dshm-search input');
            if (inp && inp.value) {
              e.preventDefault();
              window.dispatchEvent(new CustomEvent('dshm:clear-search'));
              return;
            }
            /* 三十六期：Esc 分层——曲库里先退页内的一层（专辑页 / 歌单详情），退到底了静默保持在曲库。
             * 「现在在哪」取 ui.libLoc（LibraryView 上报）；页内层各自监听事件就地关闭 */
            const loc = view === 'library' ? (ui.getSnapshot().libLoc || null) : null;
            if (loc && !(inp && inp.value)) {
              const layer = loc.album ? 'dshm:close-album' : loc.playlistId ? 'dshm:close-playlist' : null;
              if (layer) { e.preventDefault(); window.dispatchEvent(new CustomEvent(layer)); return; }
            }
          }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [view, player, goBack, onboarding, openView, firstRun, wechatOpen]);

      /* 二十六期：面板挂载 = 用户正看着面板 → 悬浮迷你条让位（底部播放栏接管走带，不再压在列表右下角）；
       * 卸载（切到别的面板）再还回来。和快捷键一样必须放在所有条件 return 之前，严守 Hooks 顺序。 */
      useEffect(() => {
        if (!ui || typeof ui.set !== 'function') return undefined;
        ui.set({ panelActive: true });
        return () => ui.set({ panelActive: false });
      }, [ui]);

      /* 全局单曲下载的候选确认弹窗（在线歌单 / 平台推荐 / 播放栏 / 正在播放 / 迷你条等非喜欢页触发下载时使用） */
      const dlPicker = useDownload ? useDownload((s) => s.picker || null) : null;
      const dlPicking = useDownload ? useDownload((s) => !!s.picking) : false;
      const dlPickerNode = dlPicker && download && typeof download.pickCandidate === 'function'
        ? h(MatchPicker, { t, picker: dlPicker, busy: dlPicking, onPick: (c) => download.pickCandidate(c), onCancel: () => download.closePicker() })
        : null;

      /* 底部播放栏：有已加载曲目就显示（暂停也显示，不随播放状态跳动）。设置页同样铺——
       * 悬浮条在面板内一律让位，这里若没有走带，设置页就成了唯一一处控制不了播放的地方。 */
      const bar = hasTrack
        ? h(PlayBar, { t, player, lyrics, useLyrics, likes, useLikes, useLibrary, download, useDownload, useIngest, usePlayer, openNow: () => openView('now'), openLyricsFix: () => openView('now', { lyricsFix: true }), openArtistPage, miniHidden, setMiniHidden })
        : null;

      const settings = view === 'settings' ? h(SettingsView, {
        t, weather, onboarding, useOnboarding, sync, useSync, likedSync, useLikedSync, appleSync, useAppleSync,
        useUi, useLikes, likes, library, useLibrary, player, usePlayer, hostSettings, useSettings,
        updateCheck: hostUpdate, useUpdate, dataMap, useData,
        onOpenWechatGroup: openWechatGroup,
        onComposerControls: setComposerControls,
        onComposerLyrics: setComposerLyrics,
        onWorkflowPulse: (val) => { const on = !!val; ui.set({ workflowPulse: on }); writePrefs({ workflowPulse: on }); },
        onBg: (id) => { ui.set({ bg: id }); writePrefs({ bg: id }); },
        onFishStyle: (id) => { id = fishStyleId(id, 'classic'); ui.set({ fishStyle: id }); writePrefs({ fishStyle: id }); },
        onNowMotion: (id) => { id = nowMotionId(id); ui.set({ nowMotion: id }); writePrefs({ fishMotion: id, nowMotion: id }); },
        onQuietWeather: (val) => { const on = !!val; ui.set({ quietWeather: on }); writePrefs({ quietWeather: on }); },
        onNoTint: (val) => { const on = !!val; ui.set({ noTint: on }); writePrefs({ noTint: on }); },
        onAmbiencePreset: (id) => {
          const p = findAmbiencePreset(id);
          if (!p) return;
          const patch = {
            bg: p.bg,
            fishStyle: fishStyleId(p.fishStyle, 'classic'),
            nowMotion: nowMotionId(p.nowMotion),
            quietWeather: !!p.quietWeather,
            noTint: !!p.noTint,
          };
          ui.set(patch);
          writePrefs({ ...patch, fishMotion: patch.nowMotion });
        },
        section: settingsSection,
        onViewLikes: () => {
          /* 首启里点「去我喜欢入库」是一条合法的离开路径：一并解除首启锁，不然人会站在曲库里却哪儿也去不了 */
          ui.set({ view: 'library', settingsSection: null, libTabWish: 'likes', navStack: [], firstRun: false });
        },
        onExit: exitSettings,
        onRoute: (target) => {
          if (target === 'library' || target === 'likes') {
            library.load();
            setTimeout(() => library.load(), 1500);
          }
          const next = target === 'likes' ? { view: 'library', libTabWish: 'likes' }
            : target === 'library' ? { view: 'library' } : { view: 'reco' };
          ui.set({ ...next, settingsSection: null, navStack: [], firstRun: false });
        },
      }) : null;

      const wechatNode = wechatOpen ? h(WechatGroupModal, { t, onClose: closeWechatGroup }) : null;

      if (settings) {
        return h('div', { className: 'dshm-panel', 'data-dshm-view': 'settings', 'data-dshm-bg': bg, 'data-dshm-ambience': ambienceMode, 'data-dshm-fish-dock': dockActive ? 'on' : undefined },
          h(BgLayer, { bg, kind: 'panel' }), weatherLayer, settings, bar,
          dockActive ? h(FishDockLayer, { style: fishStyle, playing, snow: weather.cover, festive: festiveFish, noBar: !bar, t }) : null,
          wechatNode);
      }

      const tabs = [
        { id: 'library', label: t('tabLibrary') },
        { id: 'reco', label: t('tabReco') },
        { id: 'now', label: t('tabNow'), dot: playing },
        { id: 'history', label: t('tabHistory') },
      ];

      const openPlaylist = (id) => openView('library', { libTabWish: 'playlists', playlistOpenId: id }); // 在曲库页里调用时 navStack 不变（prev === view）
      const libraryProps = { t, player, library, sync, download, preview, likes, openArtistPage, artistImages, likedSync, openSettings, ingest, warm, useWarm,
        useLikes, useSync, useDownload, useLibrary, usePlayer, useArtistImages, useLikedSync, useIngest, useOnline, useUi,
        online,
        playlists, usePlaylists, genWish: playlistGenWish, onGenWishDone: () => ui.set({ playlistGenWish: false }),
        openNow: () => openView('now'), history, useHistory, openView,
        openWish: playlistOpenWish, onOpenWishDone: () => ui.set({ playlistOpenId: null }),
        openPlaylist };
      /* 三十三期④：正在播放页的「来自歌单 / 来自我喜欢」胶囊 → 回到那张列表；从正在播放页过去时带返回栈（返回键回到正在播放）。 */
      const openSource = (src) => {
        if (!src) return;
        if (src.kind === 'playlist' && src.id) openPlaylist(src.id);
        else if (src.kind === 'likes') openView('library', { libTabWish: 'likes' });
        /* §3.17：在线歌单——回「歌单」并直接打开那张歌单（已经退出登录的话，sync 会把开着的详情关掉） */
        else if (src.kind === 'online' && src.provider && src.id != null && online && typeof online.openPlaylist === 'function') {
          openView('library', { libTabWish: 'playlists' });
          online.openPlaylist({ provider: src.provider, id: src.id, name: src.title || '' });
        }
      };
      const openOnlinePlaylist = (pl) => {
        if (!pl || !pl.provider || pl.id == null || !online || typeof online.openPlaylist !== 'function') return;
        openView('library', { libTabWish: 'playlists' });
        online.openPlaylist(pl);
      };
      const recoProps = { t, reco, platformReco, download, player, library, likes, preview, history, openArtistPage, warm,
        openSettings, openOnlinePlaylist,
        useReco, usePlatformReco, useDownload, useIngest, useLibrary, useLikes, usePlayer, useHistory, useWarm };
      const nowProps = { t, player, lyrics, amber, weatherNow: weather, usePlayer, useLyrics, useLibrary, download, useDownload, useIngest, openView, openArtistPage, artistImages, useArtistImages, likes, useLikes, openSource, coverAccent, noTint };
      const body = view === 'library'
        /* 三十六期：tabWish 之外再带专辑 / 搜索词两个愿望（返回时原样恢复）；onLocChange 收曲库「现在在哪」——离开时压栈，返回时从这里回到原位 */
        ? h(LibraryView, { ...libraryProps, coverAccent, tabWish: libTabWish,
            albumWish: libAlbumWish, queryWish: libQueryWish, onLocChange: (loc) => ui.set({ libLoc: loc }),
            onTabWishDone: () => ui.set({ libTabWish: null, libAlbumWish: null, libQueryWish: null }) })
        : view === 'reco'
          ? h(RecoView, recoProps)
          : view === 'artist'
            ? h(ArtistPageView, { t, reco, player, likes, preview, library, download, openView, openArtistPage, goBack, backLabel, artistImages, artistPage, warm, useUi, useLikes, useLibrary, usePlayer, useWarm, useArtistImages, useArtistPage, useDownload, useIngest })
            : view === 'history'
              ? h(HistoryView, { t, history, player, openArtistPage, artistImages, likes, amber, useAmber, useHistory, useLibrary, useArtistImages, useLikes, usePlayer, warm, useWarm, openView, coverAccent })
              : view === 'now' ? h(NowPlayingView, { ...nowProps, fixWish: !!lyricsFixWish, onFixWishDone: () => ui.set({ lyricsFix: false }) }) : null;

      const toastNode = toast
        ? h('div', { className: cx('dshm-toast', toast.kind === 'error' && 'dshm-toast-error'), role: 'status' },
            h('span', { className: 'dshm-toast-icon' },
              toast.kind === 'dislike' ? h(IconThumbDown, { size: 14 })
                : toast.kind === 'error' ? h(IconClose, { size: 14 })
                  : toast.kind === 'mini' ? h(toast.on ? IconMini : IconMiniOff, { size: 14 })
                    : h(IconCheck, { size: 14 })),
            toast.kind === 'artist'
              ? h('button', {
                type: 'button', className: 'dshm-toast-main',
                onClick: () => { ui.set({ toast: null }); openArtistPage(toast.name); },
              }, t('artistReadyToast') + ' · ' + toast.name)
              : h('span', { className: 'dshm-toast-text' }, toast.text || t('pageReadyToast')),
            h('button', {
              type: 'button', className: 'dshm-toast-x', 'aria-label': t('closeNotice'),
              onClick: () => ui.set({ toast: null }),
            }, h(IconClose, { size: 12 })))
        : null;

      /* 耳朵年鉴：全屏故事层——铺满面板（页眉 / 页签 / 播放栏都不铺），Esc / 关闭键回退 */
      if (view === 'report') {
        return h('div', { className: 'dshm-panel', 'data-dshm-view': 'report' },
          h(BgLayer, { bg, kind: 'panel', plain: true }),
          h(ReportView, { t, history, useHistory, goBack, kind: reportKind === 'week' ? 'week' : 'year', playlists, openView, coverAccent }),
          wechatNode, toastNode);
      }

      return h(React.Fragment, null,
        h('div', {
          className: 'dshm-panel',
          'data-dshm-view': view,
          'data-dshm-bg': bg,
          'data-dshm-ambience': ambienceMode,
          'data-dshm-focus': focusMode ? 'on' : undefined,
          'data-dshm-fish-dock': dockActive ? 'on' : undefined,
          'data-dshm-now-motion': swimActive ? fishStyle : undefined,
        },
          h(BgLayer, { bg, kind: 'panel' }),
          weatherLayer,
          swimActive ? h(NowMotionLayer, { style: fishStyle, playing, snow: weather.cover, festive: festiveFish }) : null,
          h('header', { className: 'dshm-header' },
            h('div', { className: 'dshm-header-inner' },
              h('div', { className: 'dshm-title-row' },
                h('span', { className: 'dshm-title-logo', 'aria-hidden': true }, h(PluginLogo, { size: 22, alt: '' })),
                h('h1', { className: 'dshm-title' }, t('panel')),
                h('span', { className: 'dshm-count' }, count > 0 ? count + ' ' + t('tracksUnit') : ''),
                h('div', { className: 'dshm-header-actions' },
                  /* 全站主页面（曲库 / 推荐 / 正在播放 / 收听历史 / 歌手）右上角统一为一致的轻量幽灵操作钮；
                   * 「重新扫描」移入设置 → 曲库与口味 → 音乐库，不再单独占曲库页右上角。 */
                  h('button', {
                    type: 'button', className: 'dshm-chipbtn dshm-wechat-btn',
                    title: t('wechatGroupTitle'), 'aria-label': t('wechatGroupTitle'), onClick: () => openWechatGroup(),
                  }, h(IconChat, { size: 15 }), t('wechatGroupBtn')),
                  h('button', {
                    type: 'button', className: 'dshm-chipbtn dshm-chipbtn-icon',
                    title: t('settingsHint'), 'aria-label': t('settingsTitle'), onClick: () => openSettings(),
                  }, h(IconGear, { size: 15 })))),
              h('nav', { className: 'dshm-tabs', role: 'tablist', 'aria-label': t('panel') },
                tabs.map((tab) => h(React.Fragment, { key: tab.id },
                  h('button', {
                    type: 'button', role: 'tab',
                    className: 'dshm-tab', 'aria-selected': view === tab.id,
                    onClick: () => openView(tab.id),
                  }, tab.label, tab.dot ? h('span', { className: 'dshm-tab-dot', 'aria-hidden': true }) : null),
                  tab.id === 'history' && rptInSeason()
                    ? h('button', {
                      type: 'button', className: 'dshm-tab-pill',
                      title: fmt(t('rptTabPillTitle'), { year: rptYear() }),
                      onClick: () => openView('report', { reportKind: 'year' }),
                    }, !rptOpened(rptYear()) ? h('span', { className: 'dshm-rpt-entry-dot', 'aria-hidden': true }) : null, fmt(t('rptTabPill'), { year: rptYear() }))
                    : null)),
                weather.cover ? h(SnowDrift, weather.cover) : null))),
          h('div', { className: 'dshm-body', role: 'tabpanel' }, body),
          bar,
          dockActive ? h(FishDockLayer, { style: fishStyle, playing, snow: weather.cover, festive: festiveFish, noBar: !bar, t }) : null),
        wechatNode,
        dlPickerNode,
        toastNode);
    }

    /* ================================================================
     * 13. Sidebar panel icon (sidebar.panellist owner props)
     * ================================================================ */
    function PanelIcon({ size, active }) {
      /* 侧栏入口是跨页面常驻的唯一品牌位：用真实 logo（透明底 PNG）。
       * active 不改图色（PNG 是固定色），给外层加圆角底色；取不到图时 PluginLogo 自行退回 FishLogo。 */
      const s = size || 18;
      return h('span', {
        className: cx('dshm-panel-icon', active && 'dshm-panel-icon-on'),
        style: { width: s, height: s }, 'aria-hidden': true,
      }, h(PluginLogo, { size: s, alt: '' }));
    }

    /* ================================================================
     * 13b. Play bar (docked at the bottom of the music panel — 二十六期)
     * ================================================================ */
    function PlayBarLyricLines({ lines, activeIdx, playing, seekVersion }) {
      const [frame, setFrame] = useState(() => ({ lines, activeIdx, seekVersion, animated: false }));
      let animated = frame.animated;
      if (frame.lines !== lines || frame.activeIdx !== activeIdx || frame.seekVersion !== seekVersion) {
        // Keep the animation decision with the lyric frame so timeupdate ticks don't interrupt it.
        animated = playing && frame.lines === lines && frame.activeIdx + 1 === activeIdx
          && frame.seekVersion === seekVersion;
        setFrame({ lines, activeIdx, seekVersion, animated });
      }
      return h('span', {
        key: activeIdx,
        className: cx('dshm-playbar-lyric-lines', animated && 'dshm-playbar-lyric-step'),
        'aria-hidden': true,
      },
        ['prev', 'current', 'next'].map((slot, offset) => {
          const index = activeIdx + offset - 1;
          const instrumental = slot === 'current' ? '♪' : '';
          const text = lines[index] ? lines[index].text || instrumental : '';
          const outgoing = animated && lines[index - 1] ? lines[index - 1].text || instrumental : '';
          return h('span', { key: slot, className: 'dshm-playbar-lyric-line dshm-playbar-lyric-' + slot },
            h('span', { className: 'dshm-playbar-lyric-text dshm-ellipsis' }, text),
            outgoing ? h('span', { className: 'dshm-playbar-lyric-out dshm-ellipsis' }, outgoing) : null);
        }));
    }

    /* ================================================================
     * §3.3 睡眠定时器（思路来自 dsh-music-panel 的 sleep-timer，代码自写）
     * 状态全在 player（挂在 apply() 根上，不随面板 / 槽位卸载）：sleepAt 截止时间戳、sleepAfter 播完这首停、sleepLeftMs 倒计时。
     * 入口两处：播放栏右端一枚轮换键（条面上不放菜单）；迷你条 ··· 菜单里一组五项。
     * ================================================================ */
    function sleepBadgeText(t, sleepAfter, sleepLeftMs) {
      if (sleepAfter) return t('sleepAfterShort');
      return sleepLeftMs > 0 ? t('sleepLeft', { time: formatTime(Math.ceil(sleepLeftMs / 1000)) }) : '';
    }
    function SleepMenuItems({ t, player, usePlayer, onPick }) {
      const sleepAfter = usePlayer((s) => s.sleepAfter);
      const sleepLeftMs = usePlayer((s) => s.sleepLeftMs);
      const sleepMinutes = usePlayer((s) => s.sleepMinutes);
      const counting = !sleepAfter && sleepLeftMs > 0;
      const pick = (fn) => () => { if (typeof onPick === 'function') onPick(); fn(); };
      return h('div', { className: 'dshm-mini-menugroup', role: 'group', 'aria-label': t('sleepTitle') },
        h('div', { className: 'dshm-mini-menulabel' }, h('span', null, t('sleepTitle')),
          sleepAfter || counting ? h('span', { className: 'dshm-count' }, sleepBadgeText(t, sleepAfter, sleepLeftMs)) : null),
        player.sleepChoices.map((m) => h('button', {
          type: 'button', role: 'menuitemradio', className: cx('dshm-mini-menuitem', counting && sleepMinutes === m && 'dshm-mini-menuitem-on'),
          'aria-checked': counting && sleepMinutes === m, onClick: pick(() => player.setSleep(m)),
        }, h(IconMoon, { size: 14 }), h('span', null, t('sleepMinutes', { m })))),
        h('button', {
          type: 'button', role: 'menuitemcheckbox', className: cx('dshm-mini-menuitem', sleepAfter && 'dshm-mini-menuitem-on'),
          'aria-checked': !!sleepAfter, onClick: pick(() => player.setSleepAfter(!sleepAfter)),
        }, h(IconMoon, { size: 14 }), h('span', null, t('sleepAfterTrack'))),
        h('button', {
          type: 'button', role: 'menuitem', className: 'dshm-mini-menuitem', disabled: !sleepAfter && !counting,
          onClick: pick(() => player.clearSleep()),
        }, h(IconClose, { size: 13 }), h('span', null, t('sleepCancel'))));
    }
    function SleepButton({ t, player, usePlayer, size = 16 }) {
      const sleepAfter = usePlayer((s) => s.sleepAfter);
      const sleepLeftMs = usePlayer((s) => s.sleepLeftMs);
      const on = !!sleepAfter || sleepLeftMs > 0;
      return h(IconButton, {
        label: t('sleepTitle'),
        title: on ? t('sleepTitle') + ' · ' + sleepBadgeText(t, sleepAfter, sleepLeftMs) + ' · ' + t('sleepCycleHint') : t('sleepHint'),
        className: cx('dshm-playbar-sleep', on && 'dshm-iconbtn-active'),
        onClick: () => player.cycleSleep(),
      }, h(IconMoon, { size }));
    }
    function PlayBar({ t, player, lyrics, useLyrics, likes, useLikes, useLibrary, download, useDownload, useIngest, usePlayer, openNow, openLyricsFix, openArtistPage, miniHidden, setMiniHidden }) {
      const track = usePlayer((s) => s.track);
      const playing = usePlayer((s) => s.playing);
      const loading = usePlayer((s) => !!s.loading);
      const position = usePlayer((s) => s.position);
      const seekVersion = usePlayer((s) => s.seekVersion);
      const duration = usePlayer((s) => s.duration);
      const error = usePlayer((s) => s.error);
      const shuffle = usePlayer((s) => s.shuffle);
      const repeat = usePlayer((s) => s.repeat);
      const trackId = track ? track.id : null;
      const snap = useLyrics((s) => (trackId && s && s.trackId === trackId ? s : null));
      /* §3.3 睡眠定时器：歌名旁的小标——倒计时，或「播完这首停」 */
      const sleepAfter = usePlayer((s) => s.sleepAfter);
      const sleepLeftMs = usePlayer((s) => s.sleepLeftMs);
      const sleepText = sleepBadgeText(t, sleepAfter, sleepLeftMs);
      /* §3.2 重开之后摆回来的那一首：歌名旁标出上次听到的位置 */
      const resumable = usePlayer((s) => s.resumable);
      const resumeText = resumable ? fmt(t('resumeAt'), { time: formatTime(position) }) : '';
      const dislikedNow = useLikes ? (useLikes((st) => !!(track && (st.dislikes || {})[likeKey(track)])) || false) : false;
      const mode = modeMeta(t, shuffle, repeat);
      const rawLines = snap && snap.data && snap.data.synced ? snap.data.lines : null;
      const lines = useMemo(() => (rawLines || []).filter((line) => Number.isFinite(line?.time)), [rawLines]);
      useEffect(() => { if (trackId) lyrics.load(trackId, { track }); }, [trackId]);
      /* 冷门歌要跨好几个渠道找，超过 1.5 秒还在 loading 就先给一句「正在找歌词…」，
       * 别让人对着空白以为又没提示。1.5 秒内返回的常见情况仍然不闪。 */
      const [slowLoading, setSlowLoading] = useState(false);
      useEffect(() => {
        setSlowLoading(false);
        if (!trackId || !snap || snap.status !== 'loading') return undefined;
        const timer = setTimeout(() => setSlowLoading(true), 1500);
        return () => clearTimeout(timer);
      }, [trackId, snap && snap.status]);
      if (!track) return null;
      const frac = duration > 0 ? Math.max(0, Math.min(1, position / duration)) : 0;
      const artist = track.artist || '';
      const titleText = track.title || t('untitled');
      /* 当前歌词行：与迷你条 / 正在播放页同一算法（position - lyricOffset + 0.2s 容差，取最后一条已到时间的行） */
      const [lyricOffset] = useLyricOffset(trackId);
      const effPos = position - lyricOffset;
      let activeIdx = -1;
      for (let i = 0; i < lines.length; i++) {
        if (effPos + 0.2 < lines[i].time) break;
        activeIdx = i;
      }
      const activeLine = activeIdx >= 0 ? (lines[activeIdx].text || '♪') : '';
      /* 前奏（还没到第一句）与整首没有同步歌词是两种不同的空白：前者给倒计时 + 首句预览，
       * 后者给一枚纯音乐 / 暂无同步歌词胶囊。歌词还在加载时两者都不成立，保持空。 */
      /* source:none 的载荷 data 是 null（不是「没有 data 就是还没加载」）：
       * 以前把 data 也写进 ready 判断，导致「确实没歌词」永远进不了下面的提示分支。 */
      const lyrReady = !!(snap && snap.status === 'ready');
      const lyrFailed = !!(snap && snap.status === 'error');
      const firstLine = lines.length > 0 ? lines[0] : null;
      const intro = !!(lyrReady && firstLine && activeIdx < 0);
      const introLead = intro ? Math.max(0, Math.ceil(firstLine.time - effPos)) : 0;
      const introLine = intro ? (firstLine.text || '♪') : '';
      const noLyrics = !!(lyrReady && !firstLine);
      const instrumental = !!(snap && (snap.data?.instrumental || snap.data?.source === 'instrumental'));
      const plainOnly = !!(snap && snap.data && !snap.data.synced && snap.data.plain && !instrumental);
      const noLyricsLabel = noLyrics ? (instrumental ? t('barInstrumental') : plainOnly ? t('barNoSynced') : t('barNoLyrics')) : '';
      const lyricAria = activeLine ? t('miniLyrics') + '：' + activeLine
        : intro ? t('barIntroAria', { time: formatTime(introLead), line: introLine })
          : noLyrics ? (instrumental ? t('barInstrumentalAria') : plainOnly ? t('barNoSyncedAria') : t('barNoLyricsAria'))
            : lyrFailed ? t('barLyricsErrorAria') : slowLoading ? t('lyricsLoading') : t('openNow');
      const modeActive = !!(shuffle || repeat === 'one');
      /* 条面上没绑功能的区域——封面、间距、时间文字、未知歌手 / 报错占位、隐藏态控件让出的空白——
       * 轻点即进「正在播放」（与 Apple Music / Spotify 底部条同一惯例）。按钮 / 滑块 / 链接各自处理，不冒泡到这里；
       * 拖选文字后松手浏览器也会派发 click，那不算点击。 */
      const onBarClick = (e) => {
        const el = e.target;
        if (el && typeof el.closest === 'function' && el.closest('button, a, input, textarea, select, [role="slider"], [role="button"], [role="menuitem"]')) return;
        const sel = typeof window !== 'undefined' && typeof window.getSelection === 'function' ? window.getSelection() : null;
        if (sel && !sel.isCollapsed && sel.rangeCount > 0 && sel.anchorNode && e.currentTarget.contains(sel.anchorNode)) return;
        openNow();
      };
      return h('footer', { className: cx('dshm-playbar', activeLine && 'dshm-playbar-lyric-on'), role: 'region', 'aria-label': t('barLabel'), onClick: onBarClick },
        /* 歌词可用键盘打开「正在播放」；没有可显示的行时只留位置，不再用「歌名 · 歌手」顶上（歌名 / 歌手在封面旁常驻）。 */
        h('button', {
          type: 'button', className: 'dshm-playbar-lyric',
          title: t('openNow'), 'aria-label': lyricAria,
          onClick: openNow,
        }, activeLine
          ? h(PlayBarLyricLines, { key: trackId, lines, activeIdx, playing, seekVersion })
          : intro
            ? h('span', { className: 'dshm-playbar-intro' },
              h('span', { className: cx('dshm-playbar-intro-pill', !playing && 'dshm-playbar-intro-pill-paused') },
                h('span', { className: 'dshm-playbar-intro-eq', 'aria-hidden': true }, h('i'), h('i'), h('i')),
                h('span', null, t('barIntro')),
                h('span', null, formatTime(introLead))),
              h('span', { className: 'dshm-playbar-intro-line dshm-ellipsis' }, introLine))
            : noLyrics
              ? h('span', { className: 'dshm-playbar-intro' },
                h('span', { className: cx('dshm-playbar-intro-pill', !playing && 'dshm-playbar-intro-pill-paused') },
                  h('span', { className: 'dshm-playbar-intro-eq', 'aria-hidden': true }, h('i'), h('i'), h('i')),
                  h('span', null, noLyricsLabel)),
                h('span', { className: 'dshm-playbar-intro-hint' }, instrumental ? t('barInstrumentalHint') : plainOnly ? t('barNoSyncedHint') : t('barNoLyricsHint')))
              : lyrFailed
                ? h('span', { className: 'dshm-playbar-intro' },
                  h('span', { className: 'dshm-playbar-intro-pill' }, h(IconAlert, { size: 11 }), h('span', null, t('barLyricsError'))),
                  h('span', { className: 'dshm-playbar-intro-hint' }, t('barLyricsErrorHint')))
                : slowLoading
                  ? h('span', { className: 'dshm-playbar-intro' },
                    h('span', { className: 'dshm-playbar-intro-pill' },
                      h('span', { className: 'dshm-playbar-intro-eq', 'aria-hidden': true }, h('i'), h('i'), h('i')),
                      h('span', null, t('lyricsLoading'))))
                  : null),
        h('div', { className: 'dshm-playbar-info' },
          h(Cover, { track, size: 40 }),
          h('div', { className: 'dshm-playbar-text' },
            h('span', { className: 'dshm-playbar-titlerow' },
              h('button', {
                type: 'button', className: 'dshm-playbar-title dshm-ellipsis',
                title: t('openNow'), 'aria-label': t('openNow'), onClick: openNow,
              }, titleText),
              /* §3.16 平台 30s 试听：标出来，别让人以为整首都在放 */
              track.preview ? h('span', { className: 'dshm-playbar-badge', title: t('preview30sTitle') }, t('preview30s')) : null,
              /* 三十四期 整首换源：标出这首的整首来自哪个平台（原平台只给试听） */
              track.fullFrom ? h('span', {
                className: 'dshm-playbar-badge dshm-playbar-fullbadge',
                title: fmt(t('fullSwapBadgeTitle'), { to: platformName(t, track.fullFrom.provider) }),
              }, fmt(t('fullSwapBadge'), { to: platformName(t, track.fullFrom.provider) })) : null,
              /* 任何在播曲目都标出是否已在本地下载：已下载 = 绿 ✓；未下载 = 可直接点 ⬇ 下载到本地 */
              h(LocalBadge, { t, item: track, likes, useLikes, useLibrary, download, useDownload, useIngest }),
              /* §3.3 睡眠定时器：倒计时（或「播完这首停」）挂在歌名旁 */
              sleepText ? h('span', { className: 'dshm-playbar-badge dshm-playbar-sleepbadge', title: t('sleepTitle') }, sleepText) : null,
              resumeText ? h('span', { className: 'dshm-playbar-badge dshm-playbar-resumebadge', title: t('resumeAtTitle') }, resumeText) : null),
            error
              ? h(PlayError, { t, player, usePlayer, className: 'dshm-playbar-artist dshm-playbar-artist-static dshm-playbar-error dshm-ellipsis' })
              : artist
                ? h('button', {
                  type: 'button', className: 'dshm-playbar-artist dshm-ellipsis',
                  title: t('artistOpen'), 'aria-label': t('artistOpen'), onClick: () => openArtistPage(artist),
                }, artist)
                : h('span', { className: 'dshm-playbar-artist dshm-playbar-artist-static dshm-ellipsis' }, t('unknownArtist')))),
        duration > 0 ? h('div', { className: 'dshm-playbar-progress', 'aria-hidden': true },
          h('span', { style: { width: (frac * 100) + '%' } })) : null,
        h('div', { className: 'dshm-playbar-ui' },
          h('div', { className: 'dshm-playbar-controls' },
            h(IconButton, { label: t('prev'), onClick: () => player.prev() }, h(IconPrev, { size: 16 })),
            h('button', {
              type: 'button', className: 'dshm-playbar-play',
              'aria-label': playing ? t('pause') : resumable ? t('resumePlay') : t('play'),
              title: playing ? t('pause') : resumable ? t('resumePlay') : t('play'),
              onClick: () => player.toggle(),
            }, loading && !playing ? h(IconRefresh, { size: 15, className: 'dshm-spin' }) : h(playing ? IconPause : IconPlay, { size: 16 })),
            h(IconButton, { label: t('next'), onClick: () => player.next() }, h(IconNext, { size: 16 }))),
          h('div', { className: 'dshm-playbar-seek' },
            h('span', { className: 'dshm-time' }, formatTime(position)),
            h(Slider, {
              value: frac, label: t('seekLabel'), disabled: !(duration > 0),
              onChange: (f) => player.seek(f * duration),
            }),
            h('span', { className: 'dshm-time dshm-time-end' }, formatTime(duration))),
          /* 右端平铺（不再套 ··· 菜单）：♥ / 👎 对这首歌的态度 → 播放模式 → 迷你条开关管「面板外」的那条 */
          h('div', { className: 'dshm-playbar-side' },
            likes ? h(LikeButton, { t, item: track, likes, useLikes, size: 15, className: 'dshm-playbar-like' }) : null,
            likes
              /* 👎 与迷你条 ··· 里的同义：只针对这一首，点一下标记、再点取消 */
              ? h(IconButton, {
                label: dislikedNow ? t('undislikeBtn') : t('dislikeBtn'), title: t('miniDislikeHint'),
                className: 'dshm-playbar-dislike', active: dislikedNow,
                onClick: () => likes.setDislike(track, !dislikedNow),
              }, h(IconThumbDown, { size: 16, style: dislikedNow ? { fill: 'currentColor' } : undefined }))
              : null,
            /* 0.8.23：「歌词不对」轻量入口——有曲目就显示（没词也能进去贴一版），点一下到「正在播放」直接开修正弹窗 */
            track && lyrReady && openLyricsFix
              ? h(IconButton, {
                label: t('lyricsFixOpenAria'), title: t('lyricsFixOpen'),
                className: 'dshm-playbar-lyricsfix', onClick: openLyricsFix,
              }, h(IconLyricFix, { size: 16 }))
              : null,
            /* §3.3 睡眠定时器：到点自动暂停。条面上不放菜单，一枚键轮换：关 → 15 → 30 → 60 分钟 → 播完这首停 → 关（与迷你条 ··· 里同一套） */
            h(SleepButton, { t, player, usePlayer }),
            /* 播放模式：顺序 / 列表循环 / 单曲循环 / 随机，点一下换一种（与迷你条 ··· 里同一套 cycleMode） */
            h(IconButton, {
              label: mode.label, title: mode.hint + ' · ' + t('modeCycleHint'),
              className: cx('dshm-playbar-mode', modeActive && 'dshm-iconbtn-active'),
              onClick: () => player.cycleMode(),
            }, h(mode.icon, { size: 16 })),
            /* 迷你条开关（二十六期从报头搬来）：它管的是「面板外的悬浮条」，面板内走带就在脚下；图标 / 底色 / 标签按开关态切换（二十九期） */
            h(MiniToggle, { t, miniHidden, setMiniHidden, className: 'dshm-playbar-toggle' }))));
    }

    /* ================================================================
     * 14. Mini player (shell.overlay — mounted across navigation)
     * ================================================================ */
    function MiniPlayer({ t, player, lyrics, artistImages, likes, useLikes, useLibrary, download, useDownload, useIngest, usePlayer, useUi, useLyrics, useArtistImages, openNow, openLyricsFix, openArtistPage, setMiniHidden, setMiniCollapsed, publishRect, coverAccent }) {
      const track = usePlayer((s) => s.track);
      const noTint = !!useUi((s) => s.noTint);
      /* §3.13：迷你条的底纹和进度条跟封面主色走；取不到或关闭封面染色回主题品牌色 */
      const rawCoverAccent = useCoverAccent(coverAccent, track ? track.coverUrl : null);
      const coverAccentColor = noTint ? null : rawCoverAccent;
      const playing = usePlayer((s) => s.playing);
      const loading = usePlayer((s) => !!s.loading);
      const position = usePlayer((s) => s.position);
      const duration = usePlayer((s) => s.duration);
      const error = usePlayer((s) => s.error);
      /* §3.3 睡眠定时器：··· 的提示里带剩余时间 */
      const sleepAfter = usePlayer((s) => s.sleepAfter);
      const sleepLeftMs = usePlayer((s) => s.sleepLeftMs);
      const sleepText = sleepBadgeText(t, sleepAfter, sleepLeftMs);
      /* §3.2：摆回来的那一首——播放键叫「继续播放」，··· 的提示里带「上次听到」 */
      const resumable = usePlayer((s) => s.resumable);
      const resumeText = resumable ? fmt(t('resumeAt'), { time: formatTime(position) }) : '';
      const hidden = useUi((s) => s.miniHidden);
      const collapsed = useUi((s) => s.miniCollapsed);
      const bg = useUi((s) => s.bg) || 'logo';
      /* 二十六期：音乐面板正开着时让位——走带由面板底部播放栏接管，悬浮条不再压在列表右下角 */
      const panelActive = !!useUi((s) => s.panelActive);
      /* 借鉴清单 §3.7：聊天框播放控制开着且有歌时也整体让位（迷你条与三颗钮是两套走带，不同时出现） */
      const composerCtl = !!useUi((s) => s.composerControls);
      const shuffle = usePlayer((s) => s.shuffle);
      const repeat = usePlayer((s) => s.repeat);
      const mode = modeMeta(t, shuffle, repeat);
      const trackId = track ? track.id : null;
      /* 九期：👎 收进 ··· 菜单（不占条面、离「下一首」远）；只针对这一首，不屏蔽歌手 */
      const dislikedNow = useLikes ? (useLikes((st) => !!(track && (st.dislikes || {})[likeKey(track)])) || false) : false;
      const snap = useLyrics((s) => (s.trackId === trackId ? s : null));
      const [pos, setPos] = useState(() => readPrefs().miniPos || null);
      const [fabPos, setFabPos] = useState(() => readPrefs().miniFabPos || null);
      const [dragging, setDragging] = useState(false);
      const [menuOpen, setMenuOpen] = useState(false);
      const menuRef = useRef(null);
      const boxRef = useRef(null);
      const dragRef = useRef(null);
      /* ··· 菜单：点外面 / Esc 关闭 */
      useEffect(() => {
        if (!menuOpen) return () => {};
        const onDoc = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false); };
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setMenuOpen(false); } };
        document.addEventListener('pointerdown', onDoc, true);
        document.addEventListener('keydown', onKey, true);
        return () => { document.removeEventListener('pointerdown', onDoc, true); document.removeEventListener('keydown', onKey, true); };
      }, [menuOpen]);
      const posRef = useRef(pos);
      posRef.current = pos;
      const fabRef = useRef(null);
      const fabDragRef = useRef(null);
      const fabPosRef = useRef(fabPos);
      fabPosRef.current = fabPos;
      const fabMoved = useRef(0);
      /* 展开条的尺寸（收起时元素不在，用上次量到的值把圆标放到条的右下角） */
      const sizeRef = useRef({ w: 380, h: 72 });
      const FAB = 48;
      const inWindow = (next, w, h) => (typeof window === 'undefined'
        ? next
        : { left: Math.max(0, Math.min(next.left, window.innerWidth - w - 8)), top: Math.max(0, Math.min(next.top, window.innerHeight - h - 8)) });
      /* 收起 / 展开共用同一个锚点：圆标的右下角 = 展开条的右下角。
       * 收起时圆标落在条的右下角；再从圆标展开时，条从圆标位置向左上长出来，不会跳回默认角。 */
      function collapseToFab() {
        const el = boxRef.current;
        let base = posRef.current;
        if (el && typeof window !== 'undefined') {
          const r = el.getBoundingClientRect();
          sizeRef.current = { w: r.width, h: r.height };
          base = { left: r.left, top: r.top };
        }
        if (!base) { setFabPos(null); writePrefs({ miniFabPos: null }); return; }
        const next = inWindow({ left: base.left + sizeRef.current.w - FAB, top: base.top + sizeRef.current.h - FAB }, FAB, FAB);
        fabPosRef.current = next;
        setFabPos(next);
        writePrefs({ miniFabPos: next });
      }
      function expandFromFab() {
        const el = fabRef.current;
        let f = fabPosRef.current;
        if (el && typeof window !== 'undefined') {
          const r = el.getBoundingClientRect();
          f = { left: r.left, top: r.top };
        } else if (!f && typeof window !== 'undefined') {
          f = { left: window.innerWidth - 16 - FAB, top: window.innerHeight - 16 - FAB };
        }
        if (!f) return;
        const next = inWindow({ left: f.left + FAB - sizeRef.current.w, top: f.top + FAB - sizeRef.current.h }, sizeRef.current.w, sizeRef.current.h);
        posRef.current = next;
        setPos(next);
        writePrefs({ miniPos: next });
      }
      /* 把迷你播放条（或圆标）的位置发布到 ui store：右下角的入库悬浮窗据此叠在它上方，不互相遮挡 */
      useEffect(() => {
        if (!publishRect || typeof window === 'undefined') return;
        if (hidden || panelActive || composerCtl || !track) { publishRect(null); return; }
        const el = collapsed ? fabRef.current : boxRef.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        if (!collapsed) sizeRef.current = { w: r.width, h: r.height };
        publishRect({ left: r.left, top: r.top, w: r.width, h: r.height, collapsed: !!collapsed });
      }, [pos, fabPos, collapsed, hidden, panelActive, composerCtl, track ? 1 : 0]);

      useEffect(() => { if (trackId) lyrics.load(trackId, { track }); }, [trackId]);

      /* Keep dragged positions inside the viewport when the window resizes. */
      useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        const clampAll = () => {
          const cur = posRef.current;
          if (cur) {
            const el = boxRef.current;
            const w = el ? el.offsetWidth : 380, hh = el ? el.offsetHeight : 96;
            const next = {
              left: Math.max(0, Math.min(cur.left, window.innerWidth - w - 8)),
              top: Math.max(0, Math.min(cur.top, window.innerHeight - hh - 8)),
            };
            if (next.left !== cur.left || next.top !== cur.top) { setPos(next); writePrefs({ miniPos: next }); }
          }
          const fp = fabPosRef.current;
          if (fp) {
            const next = {
              left: Math.max(0, Math.min(fp.left, window.innerWidth - 56)),
              top: Math.max(0, Math.min(fp.top, window.innerHeight - 56)),
            };
            if (next.left !== fp.left || next.top !== fp.top) { setFabPos(next); writePrefs({ miniFabPos: next }); }
          }
        };
        clampAll();
        window.addEventListener('resize', clampAll);
        return () => window.removeEventListener('resize', clampAll);
      }, []);

      if (!track) return null;
      /* Closed = gone until the panel's 「显示迷你播放条」 brings it back. */
      if (hidden) return null;
      /* 二十六期：面板正开着 → 让位给面板底部播放栏（面板卸载时自动回来，不改 prefs）。 */
      if (panelActive) return null;
      /* §3.7：聊天框三颗钮接管走带 → 迷你条整体让位（含悬浮球与矩形发布）。 */
      if (composerCtl) return null;

      /* ---------------- collapsed: circular floating badge ---------------- */
      if (collapsed) {
        const onFabDown = (e) => {
          const el = fabRef.current;
          if (!el) return;
          e.preventDefault();
          const box = el.getBoundingClientRect();
          fabDragRef.current = { px: e.clientX, py: e.clientY, left: box.left, top: box.top };
          fabMoved.current = 0;
          try { el.setPointerCapture(e.pointerId); } catch { /* unsupported */ }
        };
        const onFabMove = (e) => {
          const d = fabDragRef.current;
          if (!d) return;
          const dx = e.clientX - d.px, dy = e.clientY - d.py;
          fabMoved.current = Math.max(fabMoved.current, Math.abs(dx) + Math.abs(dy));
          if (fabMoved.current < 3) return;
          if (!dragging) setDragging(true);
          const next = {
            left: Math.max(0, Math.min(d.left + dx, window.innerWidth - 56)),
            top: Math.max(0, Math.min(d.top + dy, window.innerHeight - 56)),
          };
          fabPosRef.current = next;
          setFabPos(next);
        };
        const onFabUp = (e) => {
          if (!fabDragRef.current) return;
          fabDragRef.current = null;
          if (fabMoved.current < 5) { expandFromFab(); setMiniCollapsed(false); return; }
          setDragging(false);
          if (fabPosRef.current) writePrefs({ miniFabPos: fabPosRef.current });
          try { if (fabRef.current) fabRef.current.releasePointerCapture(e.pointerId); } catch { /* released */ }
        };
        const fabStyle = fabPos ? { left: fabPos.left, top: fabPos.top, right: 'auto', bottom: 'auto' } : undefined;
        return portalToBody(h('div', {
          ref: fabRef, style: fabStyle,
          className: cx('dshm-mini-fab', dragging && 'dshm-mini-fab-dragging'),
          role: 'button', tabIndex: 0,
          /* 悬浮球提示直接说「现在在放什么」，一眼可扫 */
          title: fmt(t(playing ? 'miniFabPlaying' : 'miniFabPaused'), { title: track.title || t('untitled'), artist: track.artist || '' }),
          'aria-label': fmt(t(playing ? 'miniFabPlaying' : 'miniFabPaused'), { title: track.title || t('untitled'), artist: track.artist || '' }),
          onPointerDown: onFabDown, onPointerMove: onFabMove,
          onPointerUp: onFabUp, onPointerCancel: onFabUp,
          onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); expandFromFab(); setMiniCollapsed(false); } },
        },
          h(BgLayer, { bg, kind: 'fab' }),
          /* 有封面时封面是内容不是品牌，保持原样；无封面才露出小蓝鱼 */
          track.coverUrl
            ? h(Thumb, { src: track.coverUrl, size: 48, round: true, glyph: IconNote })
            : h('span', { className: 'dshm-mini-fab-logo', 'aria-hidden': true }, h(PluginLogo, { size: 34, alt: '' })),
          h('span', { className: 'dshm-mini-fab-badge', 'aria-hidden': true },
            h(playing ? IconPause : IconPlay, { size: 11 }))));
      }

      /* ---------------- expanded: the full mini bar ---------------- */
      /* 整条可拖：把手 / 标题 / 歌词 / 空白处按下并移动 ≥4px 即开始拖动；控件按钮、链接、滑块不参与，
       * 所以拖动不会吞掉播放/切歌/进度条的操作。指针捕获必须设在挂事件的元素上：
       * 旧实现把捕获设在 box、move/up 却挂在 grip 上，捕获后事件全部落到 box，
       * grip 收不到 move，整条只有在指针不离开把手的慢速拖动下才偶尔能动。
       * 这里统一挂在 box 上并按下即捕获（快速一甩时首个 move 可能已在条外，延迟捕获会丢拖动）；
       * 捕获会让 Chrome 把 click 投递给 box，所以未拖动的轻点由 barUp 直接进「正在播放」。 */
const DRAG_THRESHOLD = 4;
      /* 只有真正的控件排除在拖动区之外；标题区(.dshm-mini-main / .dshm-mini-titlebtn)既是拖动区也保留单击 */
      const interactiveTarget = (target) => Boolean(target && typeof target.closest === 'function'
        && target.closest('button:not(.dshm-mini-main):not(.dshm-mini-titlebtn), a, input, textarea, select, [role="slider"], [role="button"]:not(.dshm-mini-grip)'));
      const barDown = (e) => {
        if (e.button !== 0 || interactiveTarget(e.target)) return;
        const el = boxRef.current;
        if (!el) return;
        const box = el.getBoundingClientRect();
        dragRef.current = { target: e.target, px: e.clientX, py: e.clientY, left: box.left, top: box.top, w: box.width, h: box.height, active: false, pointerId: e.pointerId };
        /* 按下即捕获：快速一甩时第一个 move 往往已落在条外，等越过阈值再捕获就收不到它（CDP 实测会丢拖动） */
        try { el.setPointerCapture(e.pointerId); } catch { /* unsupported */ }
        /* 把手没有自己的 click，按下即阻止选中文本 */
        if (typeof e.target.closest === 'function' && e.target.closest('.dshm-mini-grip')) e.preventDefault();
      };
      const barMove = (e) => {
        const d = dragRef.current;
        if (!d || e.pointerId !== d.pointerId) return;
        const dx = e.clientX - d.px, dy = e.clientY - d.py;
        if (!d.active) {
          if (Math.abs(dx) + Math.abs(dy) < DRAG_THRESHOLD) return;
          d.active = true;
          setDragging(true);
        }
        const next = {
          left: Math.max(0, Math.min(d.left + dx, window.innerWidth - d.w - 8)),
          top: Math.max(0, Math.min(d.top + dy, window.innerHeight - d.h - 8)),
        };
        posRef.current = next;
        setPos(next);
      };
      const barUp = (e, cancelled) => {
        const d = dragRef.current;
        if (!d || e.pointerId !== d.pointerId) return;
        dragRef.current = null;
        try { if (boxRef.current) boxRef.current.releasePointerCapture(e.pointerId); } catch { /* released */ }
        if (!d.active) {
          /* 未拖动的轻点：条面上凡是没绑功能的区域——标题区、把手、歌词、空白——都进「正在播放」
           * （控件按钮 / 滑块在 barDown 就已排除，到不了这里）。指针捕获让 Chrome 把 click 投递给了 box，
           * 子元素的 click 收不到，所以这里直接调用，不再经由标题按钮转发。取消（浏览器手势等）不算点击。 */
          if (!cancelled) openNow();
          return;
        }
        setDragging(false);
        if (posRef.current) writePrefs({ miniPos: posRef.current });
      };

            const frac = duration > 0 ? Math.min(1, position / duration) : 0;
      const lines = snap && snap.data && snap.data.synced ? snap.data.lines : null;
      const noLyrics = !!(snap && snap.status === 'ready' && (!lines || lines.length === 0));
      const instrumental = !!(snap && (snap.data?.instrumental || snap.data?.source === 'instrumental'));
      const lyrFailed = !!(snap && snap.status === 'error');
      const [lyricOffset] = useLyricOffset(trackId);
      const effPos = position - lyricOffset;
      let activeIdx = -1;
      if (lines) {
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].time == null) continue;
          if (effPos + 0.2 >= lines[i].time) activeIdx = i;
          else break;
        }
      }
      const win = [];
      if (lines && lines.length) {
        const start = activeIdx < 0 ? 0 : Math.max(0, Math.min(activeIdx - 1, lines.length - 3));
        for (let i = start; i < Math.min(lines.length, start + 3); i++) win.push({ i, text: lines[i].text || '♪' });
      }
      const style = pos || coverAccentColor
        ? { ...(pos ? { left: pos.left, top: pos.top, right: 'auto', bottom: 'auto' } : null), ...(coverAccentColor ? { '--dshm-ac': coverAccentColor } : null) }
        : undefined;
      const activeLine = activeIdx >= 0 && lines && lines[activeIdx] ? (lines[activeIdx].text || '♪') : '';
      /* .dshm-mini-main 用 <div> 容器，歌名与歌手各自是独立原生 <button>，彻底消除按钮嵌套 */
      const openArtist = (e) => { e.stopPropagation(); openArtistPage(track.artist || ''); };
      const artistBtn = h('button', {
        type: 'button', className: 'dshm-mini-artist',
        title: t('artistOpen'), 'aria-label': t('artistOpen'),
        onClick: openArtist,
      },
        track.artist
          ? h(ArtistAvatar, { name: track.artist, size: 14, service: artistImages, useArtistImages })
          : null,
        error
          ? h(PlayError, { t, player, usePlayer, className: 'dshm-mini-artist dshm-playbar-error dshm-ellipsis' })
          : h('span', { className: 'dshm-ellipsis' }, track.artist || t('unknownArtist')));
      const modeHintShort = String(mode.hint || '').replace(
        new RegExp('^' + String(mode.label || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[：:]\\s*'),
        '',
      );
      const menuDown = !!(menuOpen && boxRef.current && boxRef.current.getBoundingClientRect && boxRef.current.getBoundingClientRect().top < 180);

      return portalToBody(h('div', {
        ref: boxRef, style,
        className: cx('dshm-mini', dragging && 'dshm-mini-dragging'),
        'data-dshm-bg': bg,
        'data-dshm-ac': coverAccentColor ? 'on' : undefined,
        role: 'region', 'aria-label': t('miniLabel'),
        onPointerDown: barDown, onPointerMove: barMove,
        onPointerUp: barUp, onPointerCancel: (e) => barUp(e, true),
      },
        h(BgLayer, { bg, kind: 'mini' }),
        h('div', {
          className: 'dshm-mini-grip', role: 'button', tabIndex: 0,
          title: t('miniDrag'), 'aria-label': t('miniDrag'),
          onKeyDown: (e) => {
            /* role=button 的激活键：Enter / 空格 = 轻点（进「正在播放」）；方向键微调位置 */
            if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') { e.preventDefault(); openNow(); return; }
            const step = 12;
            const cur = posRef.current || (boxRef.current ? { left: boxRef.current.getBoundingClientRect().left, top: boxRef.current.getBoundingClientRect().top } : { left: 0, top: 0 });
            const dl = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
            const dt = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
            if (!dl && !dt) return;
            e.preventDefault();
            const next = { left: Math.max(0, cur.left + dl), top: Math.max(0, cur.top + dt) };
            setPos(next);
            writePrefs({ miniPos: next });
          },
        }, h(IconGrip, { size: 14 })),
        /* 标题区不挂 onClick：指针捕获让 Chrome 把 click 投递给 box，轻点由 barUp 统一进「正在播放」；
         * 标题按钮自己保留 onClick 供键盘 Enter / 空格。 */
        h('div', { className: 'dshm-mini-inner' },
          h('div', {
            className: 'dshm-mini-main',
            title: t('openNow'),
          },
            h(Cover, { track, size: 36 }),
            h('span', { className: 'dshm-mini-text' },
              h('span', { className: 'dshm-mini-titlerow' },
                h('button', {
                  type: 'button', className: 'dshm-mini-titlebtn dshm-mini-title dshm-ellipsis',
                  onClick: (e) => { e.stopPropagation(); openNow(); },
                  title: t('openNow'), 'aria-label': t('openNow'),
                }, track.title),
                h(LocalBadge, { t, item: track, likes, useLikes, useLibrary, download, useDownload, useIngest, size: 11 })),
              artistBtn)),
          /* 只留 4 个高频核心控制：上一首 / 播放暂停 / 下一首 / ♥。
           * 播放模式、收起、隐藏这些低频「窗口与设定」动作收进 ··· 菜单，歌名区从 93px 回到 200px+。 */
          h('div', { className: 'dshm-mini-controls' },
            h(IconButton, { label: t('prev'), onClick: () => player.prev() }, h(IconPrev, { size: 15 })),
            h(IconButton, {
              label: playing ? t('pause') : resumable ? t('resumePlay') : t('play'), className: 'dshm-mini-play',
              onClick: () => player.toggle(),
            }, loading && !playing ? h(IconRefresh, { size: 15, className: 'dshm-spin' }) : h(playing ? IconPause : IconPlay, { size: 16 })),
            h(IconButton, { label: t('next'), onClick: () => player.next() }, h(IconNext, { size: 15 })),
            /* ♥：与曲库行、正在播放页同一套语义（喜欢才入库）。👎 不占条面（离「下一首」太近容易误触），收在 ··· 菜单里。 */
            likes ? h(LikeButton, { t, item: track, likes, useLikes, size: 14, className: 'dshm-mini-like' }) : null,
            h('div', { className: 'dshm-mini-more', ref: menuRef },
              h(IconButton, {
                label: t('miniMore'),
                title: t('miniMore') + (sleepText ? ' · ' + sleepText : '') + (resumeText ? ' · ' + resumeText : ''), className: 'dshm-mini-morebtn',
                'aria-haspopup': 'menu', 'aria-expanded': menuOpen,
                onClick: () => setMenuOpen((v) => !v),
              }, h(IconMore, { size: 15 })),
              menuOpen ? h('div', { className: cx('dshm-mini-menu', menuDown && 'dshm-mini-menu-down'), role: 'menu', 'aria-label': t('miniMore') },
                h('button', {
                  type: 'button', role: 'menuitem', className: 'dshm-mini-menuitem',
                  onClick: () => { setMenuOpen(false); player.cycleMode(); },
                }, h(mode.icon, { size: 14 }), h('span', null, mode.label), modeHintShort ? h('span', { className: 'dshm-count' }, modeHintShort) : null),
                /* 👎 不喜欢 / 取消不喜欢：同一按钮切换；已不喜欢时加 on 态，和 ♥ 的实心语义对称 */
                likes && track
                  ? h('button', {
                    type: 'button', role: 'menuitem', className: cx('dshm-mini-menuitem', dislikedNow && 'dshm-mini-menuitem-on'),
                    title: t('miniDislikeHint'), 'aria-pressed': dislikedNow,
                    onClick: () => { setMenuOpen(false); likes.setDislike(track, !dislikedNow); },
                  }, h(IconThumbDown, { size: 14 }), h('span', null, dislikedNow ? t('undislikeBtn') : t('dislikeBtn')))
                  : null,
                /* 0.8.23：「歌词不对」轻量入口——没词也能进去贴一版；到「正在播放」直接开修正弹窗 */
                track && openLyricsFix
                  ? h('button', {
                    type: 'button', role: 'menuitem', className: 'dshm-mini-menuitem dshm-mini-menuitem-fix', title: t('lyricsFixOpen'),
                    onClick: () => { setMenuOpen(false); openLyricsFix(); },
                  }, h(IconLyricFix, { size: 14 }), h('span', null, t('lyricsFixOpen')))
                  : null,
                /* §3.3 睡眠定时器：一组五项（15 / 30 / 60 分钟 · 播完这首停 · 取消），点一下关菜单 */
                h(SleepMenuItems, { t, player, usePlayer, onPick: () => setMenuOpen(false) }),
                h('button', {
                  type: 'button', role: 'menuitem', className: 'dshm-mini-menuitem',
                  onClick: () => { setMenuOpen(false); collapseToFab(); setMiniCollapsed(true); },
                }, h(IconChevronDown, { size: 14 }), h('span', null, t('miniCollapse'))),
                h('button', {
                  type: 'button', role: 'menuitem', className: 'dshm-mini-menuitem',
                  onClick: () => { setMenuOpen(false); setMiniHidden(true); },
                }, h(IconClose, { size: 13 }), h('span', null, t('hideMini')))) : null))),
        h('div', { className: 'dshm-mini-seek' },
          h(Slider, {
            value: frac, label: t('seekLabel'), disabled: !(duration > 0),
            onChange: (f) => player.seek(f * duration),
          })),
        win.length
          ? h('div', { className: 'dshm-mini-lyrics', 'aria-label': t('miniLyrics') },
              win.map((ln) => h('div', {
                key: ln.i,
                className: cx('dshm-mini-lyric', ln.i === activeIdx && 'dshm-mini-lyric-on'),
                title: ln.text,
              }, ln.text)))
          : noLyrics || lyrFailed
            ? h('div', { className: 'dshm-mini-lyrics dshm-mini-lyrics-empty', 'aria-label': t('miniLyrics') },
                h('div', { className: 'dshm-mini-lyric' },
                  lyrFailed ? t('barLyricsError') : instrumental ? t('barInstrumental') : t('barNoLyrics')))
            : null));
    }

    /* ================================================================
     * 14b. Download status float (shell.overlay — persistent, bottom-left)
     *     入库/下载进度悬浮面板：运行中自动弹出；结束后可收成胶囊或关闭；
     *     每行可播放已入库曲目；「打开曲库」跳回曲库。
     *     二十七期：也是「现在正在发生什么」的唯一一块地方——推荐页 / 歌手页点歌触发的
     *     试听缓存（warm service，不入库）同样在这里占一行：缓存中… → 已就绪（可点播）/ 失败原因；
     *     只有试听行时标题改成「试听缓存」，不冒充「入库队列」。
     * ================================================================ */
    function DownloadFloat({ t, download, library, player, ui, useUi, useDownload, useLibrary, openLibrary, ingest, useIngest, useWarm }) {
      const s = useDownload((st) => st) || {};
      const panel = useUi((st) => st.downloadFloat);
      /* 二十七期：试听缓存行（warm store 的 rows），仅展示真正落盘缓存（mode !== 'stream'）或失败行；纯在线取流不冒充试听缓存 */
      const warmAll = useWarm ? (useWarm((st) => st.rows) || []) : [];
      const warmRows = warmAll.filter((r) => r && (r.mode !== 'stream' || r.status === 'error'));
      /* 十八期：浮层同时呈现三个阶段——① 单首当场核实（客户端 matching 行）② 一键入库任务（主机 ingest：逐首核实 → 成批交给下载）
       * ③ 下载队列（原有逐首状态）。任何一开始就自动弹出，让"点了之后正在发生什么"立刻可见。 */
      const matching = Array.isArray(s.matching) ? s.matching : [];
      const ing = useIngest ? (useIngest((st) => st) || {}) : (ingest && ingest.source ? ingest.source.getSnapshot() : {});
      const ingestRunning = !!ing.running;
      const ingItems = Array.isArray(ing.items) ? ing.items : [];
      const showIngestRows = ingItems.filter((it) => it && (it.status === 'checking' || it.status === 'none' || it.status === 'error')).slice(-8);
      /* 任务结束后汇总行留到用户关掉浮层为止；关过一次就不再翻旧账（重开后只显示新的） */
      const closedRun = useRef(null);
      useEffect(() => { if (!panel && ing.runId) closedRun.current = ing.runId; }, [panel, ing.runId]);
      const showIngest = (ing.total || 0) > 0 && (ingestRunning || (!!ing.finishedAt && closedRun.current !== ing.runId));
      const miniRect = useUi((st) => st.miniRect);
      const tracks = useLibrary
        ? useLibrary((st) => st.tracks || [])
        : (library && library.source ? (library.source.getSnapshot().tracks || []) : []);
      /* 固定右下角；迷你播放条（或圆标）也在右侧时叠到它上方，两者互不遮挡 */
      const floatStyle = (() => {
        if (typeof window === 'undefined') return undefined;
        const width = Math.min(340, window.innerWidth - 32);
        const floatLeft = window.innerWidth - 16 - width;
        const overlapsX = !!miniRect && miniRect.left < window.innerWidth - 16 && (miniRect.left + miniRect.w) > floatLeft;
        return overlapsX ? { bottom: Math.max(16, window.innerHeight - miniRect.top + 12) + 'px' } : undefined;
      })();
      const running = !!s.running;
      const checking = matching.some((r) => r.status === 'checking');
      const warmLoading = warmRows.some((r) => r.status === 'loading' || r.status === 'queued');
      const warmReadyN = warmRows.filter((r) => r.status === 'ready').length;
      const warmFailN = warmRows.filter((r) => r.status === 'error').length;
      const busy = running || checking || ingestRunning || warmLoading;
      useEffect(() => {
        if (busy && !panel) ui.set({ downloadFloat: 'open' });
        return undefined;
      }, [busy, panel]);
      const panelActive = !!useUi((st) => st.panelActive);
      const pickerNode = !panelActive && s.picker && download && typeof download.pickCandidate === 'function'
        ? portalToBody(h(MatchPicker, { t, picker: s.picker, busy: !!s.picking, onPick: (c) => download.pickCandidate(c), onCancel: () => download.closePicker() }))
        : null;
      if (!panel) return pickerNode;
      if (!running && s.items.length === 0 && !s.error && !showIngest && matching.length === 0 && warmRows.length === 0) return pickerNode;
      const items = s.items || [];
      /* 二十七期：浮层里只有试听行 → 标题 / 计数 / 进度条 / 底注都按试听说话（它不是入库） */
      const onlyPreview = warmRows.length > 0 && !running && items.length === 0 && !s.error && !showIngest && matching.length === 0;
      const total = s.total || items.length;
      const done = s.done || items.filter((it) => it.status !== 'pending' && it.status !== 'downloading').length;
      const okN = items.filter((it) => it.status === 'ok' || it.status === 'skip').length;
      const failN = items.filter((it) => it.status === 'fail').length;
      const cancelN = items.filter((it) => it.status === 'cancelled').length;
      /* 已结束却还挂着的待下载/下载中条目（0.8.12：用于"没处理完"提示 + 就地重试） */
      const stuck = running ? [] : items.filter((it) => it && (it.status === 'pending' || it.status === 'downloading'));
      const stuckKeys = [...new Set(stuck.map((it) => it.key).filter(Boolean))];
      const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
      const ingDone = ing.done || 0, ingTotal = ing.total || 0, ingFound = ing.found || 0, ingNone = ing.none || 0, ingFailed = ing.failed || 0;
      const ingPct = ingTotal ? Math.min(100, Math.round((ingDone / ingTotal) * 100)) : 0;
      /* 进度条：任务核实中显示核实进度（下载行各自有状态），否则显示下载进度；只有试听时显示试听就绪比例 */
      const barPct = onlyPreview ? (warmRows.length ? Math.min(100, Math.round((warmReadyN / warmRows.length) * 100)) : 0)
        : ingestRunning ? ingPct : pct;
      const warmChip = warmLoading ? (warmRows.length > 1 ? warmReadyN + ' / ' + warmRows.length : t('previewLoading')) : (warmFailN ? t('previewFail') : t('previewFloatReady'));
      /* 就绪的试听行可点播：与 warm service 的 trackOf 同一 id（preview:<key>），播放器里认作同一条 */
      const playPreview = (r) => {
        if (!r || !r.audioUrl || !player) return;
        player.playTracks([{
          id: 'preview:' + r.key, title: r.title || '', artist: r.artist || '', album: r.album || '',
          coverUrl: r.coverUrl || null, audioUrl: r.audioUrl, duration: null,
          preview: !!r.preview, clipStartMs: r.clipStartMs != null ? r.clipStartMs : null,
        }], 0);
      };
      const ingStatusText = (st, it) => (st === 'checking' ? t('ingestChecking')
        : st === 'cancelled' ? t('ingestStopped')
        : st === 'error' ? t('ingestError')
          : st === 'skip' ? t('ingestSkip')
            : st === 'queued' ? t('ingestQueued')
              : (it && it.candidates > 0 ? fmt(t('ingestNoneCands'), { n: it.candidates }) : t('ingestNone')));
      const matchStatusText = (r) => (r.status === 'checking' ? t('ingestChecking')
        : r.status === 'error' ? t('ingestError')
          : r.status === 'candidates' ? t('matchCandidates') : t('ingestNone'));
      const nameOf = (it) => (it.artist || '') + ' - ' + (it.title || '');
      const resolveTrack = (it) => {
        if (!it || (it.status !== 'ok' && it.status !== 'skip')) return null;
        if (it.trackId) {
          const byId = tracks.find((x) => x.id === it.trackId);
          if (byId) return byId;
        }
        const wantKey = likeKey(it);
        if (wantKey && wantKey !== '::') {
          const byMeta = tracks.find((x) => likeKey(x) === wantKey);
          if (byMeta) return byMeta;
        }
        if (it.trackId) {
          return {
            id: it.trackId,
            title: it.title || '',
            artist: it.artist || '',
            album: it.album || '',
            duration: 0,
            audioUrl: '/dsh-music/audio/' + it.trackId,
            coverUrl: null,
          };
        }
        return null;
      };
      const playOne = (it) => {
        const tr = resolveTrack(it);
        if (tr && player) {
          player.playTracks([tr], 0);
          if (!tracks.some((x) => x.id === tr.id) && library && typeof library.load === 'function') library.load();
        }
      };
      const close = () => ui.set({ downloadFloat: null });
      /* 十九期：单文件进度——搜索音源中 / 下载中 xx% / 封装中；待下载的显示位次（正在下载的那首算第 1 位）；时长不符单独标出 */
      const rowProgressText = (it) => (it.stage === 'searching' ? t('addSearching')
        : it.stage === 'muxing' ? t('addMuxing')
          : fmt(t('addDownloading'), { pct: Number.isFinite(it.progress) ? it.progress : 0 }));
      const rowQueueText = (it) => {
        const active = items.some((x) => x && x.status === 'downloading');
        const pos = items.filter((x) => x && x.status === 'pending').indexOf(it) + 1;
        return fmt(t('downloadQueuedPos'), { n: pos + (active ? 1 : 0) });
      };
      const statusText = (st, it) => (st === 'ok' ? t('downloadDone')
        : st === 'skip' ? t('downloadSkip')
          : st === 'cancelled' ? t('downloadCancelled')
          : st === 'fail' ? t('downloadFail')
            : st === 'mismatch' ? t('downloadMismatch')
              : st === 'downloading' ? rowProgressText(it || {}) : rowQueueText(it || {}));
      const withPicker = (node) => (pickerNode ? h(React.Fragment, null, node, pickerNode) : node);
      if (panel === 'collapsed') {
        return withPicker(portalToBody(h('button', {
          type: 'button', className: 'dshm-dl-pill', style: floatStyle, title: t('downloadExpand'), 'aria-label': onlyPreview ? t('previewFloatTitle') : t('downloadTitle'),
          onClick: () => ui.set({ downloadFloat: 'open' }),
        },
          onlyPreview
            ? h(IconNote, { size: 13, className: warmLoading ? 'dshm-spin' : undefined, style: { color: 'var(--dsw-alias-brand-primary)' } })
            : running || ingestRunning ? h(IconRefresh, { size: 13, className: 'dshm-spin' }) : h(IconDownload, { size: 13 }),
          h('span', { className: 'dshm-ellipsis' }, onlyPreview
            ? (warmLoading ? t('previewLoading') : warmChip)
            : running
            ? fmt(t('downloadPillRunning'), { done, total })
            : ingestRunning
              ? fmt(t('ingestPill'), { done: ingDone, total: ingTotal })
              : (failN ? fmt(t('downloadPillDoneFail'), { ok: okN, fail: failN })
                : okN ? fmt(t('downloadPillDone'), { ok: okN })
                  : (ingNone ? fmt(t('ingestPillNone'), { none: ingNone }) : fmt(t('downloadPillDone'), { ok: okN })))),
          h('span', { className: 'dshm-dl-pill-bar', 'aria-hidden': true }, h('span', { style: { width: barPct + '%' } })))));
      }
      return withPicker(portalToBody(h('div', { className: 'dshm-dl-float', style: floatStyle, role: 'region', 'aria-label': onlyPreview ? t('previewFloatTitle') : t('downloadTitle') },
        h('div', { className: 'dshm-dl-head' },
          onlyPreview
            ? h(IconNote, { size: 14, className: warmLoading ? 'dshm-spin' : undefined, style: { color: 'var(--dsw-alias-brand-primary)' } })
            : h(IconDownload, { size: 14 }),
          h('span', { className: 'dshm-dl-title' }, onlyPreview ? t('previewFloatTitle') : t('downloadTitle')),
          h('span', { className: 'dshm-count' }, onlyPreview ? warmChip : running ? done + ' / ' + total : ingestRunning ? fmt(t('ingestPill'), { done: ingDone, total: ingTotal }) : t('downloadFinished')),
          h('span', { style: { marginLeft: 'auto' } }),
          /* 十九期·停止：下载队列还有没下完的就能停——取消全部待下载、中断正在下载的那首；已下载的保留 */
          running && items.some((it) => it && (it.status === 'pending' || it.status === 'downloading')) && download && typeof download.cancel === 'function'
            ? h('button', { type: 'button', className: 'dshm-chipbtn dshm-chipbtn-stop', style: { flex: 'none', padding: '2px 8px' }, title: t('downloadStopHint'), onClick: () => download.cancel({ all: true }) }, h(IconSquare, { size: 11 }), t('downloadStop'))
            : null,
          h(IconButton, { label: t('downloadCollapse'), onClick: () => ui.set({ downloadFloat: 'collapsed' }) }, h(IconChevronDown, { size: 14 })),
          h(IconButton, { label: t('downloadClose'), onClick: close }, h(IconClose, { size: 14 }))),
        h('div', { className: 'dshm-dl-bar', 'aria-hidden': true }, h('div', { style: { width: barPct + '%' } })),
        s.error
          ? h('div', { className: 'dshm-errorline', role: 'alert' }, h(IconAlert, { size: 14 }), t('downloadError') + '：' + s.error)
          : null,
        /* 0.8.12：队列"已结束"却还挂着待下载/下载中的 → 管线被打断过的残留（正常情况主机会标成"已停止·重启后自动继续"）；就地重试这些 key */
        !running && stuck.length
          ? h('div', { className: 'dshm-dl-ingest dshm-imp-hint dshm-imp-hint-warn', role: 'status', style: { marginTop: 6 } },
              h(IconRefresh, { size: 12 }),
              h('span', { className: 'dshm-ellipsis' }, fmt(t('downloadStuck'), { n: stuck.length })),
              ingest && typeof ingest.start === 'function'
                ? h('button', { type: 'button', className: 'dshm-chipbtn', style: { flex: 'none', marginLeft: 'auto' }, onClick: () => ingest.start({ keys: stuckKeys }) }, t('downloadRetry'))
                : null)
          : null,
        /* ⓿ 试听缓存（二十七期）：点歌 → 先缓存再播（不入库）。缓存中转圈；就绪行可点着重播；失败行带原因（tooltip 全文）。
         * 与入库同时出现时带一个小节头说明「不入库，点 ♥ 才会下载」；只有试听时标题已经是「试听缓存」，省掉节头 */
        warmRows.length
          ? h('div', { className: 'dshm-dl-ingest', role: 'status', 'aria-label': t('previewFloatTitle') },
              !onlyPreview
                ? h('div', { className: 'dshm-dl-ingest-head' },
                    h(IconNote, { size: 12, className: warmLoading ? 'dshm-spin' : undefined, style: { color: 'var(--dsw-alias-brand-primary)' } }),
                    h('span', { className: 'dshm-dl-ingest-title' }, t('previewFloatTitle')),
                    h('span', { className: 'dshm-dl-ingest-sum dshm-ellipsis' }, t('previewFloatHint')))
                : null,
              warmRows.map((r, i) => {
                const active = r.status === 'loading' || r.status === 'queued';
                const playable = r.status === 'ready' && !!r.audioUrl;
                const stText = r.status === 'loading' ? t('previewLoading')
                  : r.status === 'queued' ? t('previewQueued')
                    : r.status === 'error' ? t('previewFail') : t('previewFloatReady');
                const rowInner = [
                  h('span', { key: 'dot', className: cx('dshm-dl-dot', r.status === 'ready' && 'dshm-dl-ok', r.status === 'error' && 'dshm-dl-fail', active && 'dshm-dl-wait') }),
                  h('span', { key: 'name', className: 'dshm-ellipsis', style: { flex: 1 } }, nameOf(r)),
                  r.status === 'error' && r.note
                    ? h('span', { key: 'note', className: 'dshm-dl-note dshm-ellipsis', title: r.note }, r.note)
                    : null,
                  r.status === 'loading' ? h('span', { key: 'spin', className: 'dshm-spin', style: { flex: 'none' } }) : null,
                  h('span', { key: 'st', className: 'dshm-dl-status', style: active ? { color: 'var(--dsw-alias-brand-primary)' } : undefined }, stText),
                  playable
                    ? h('span', { key: 'play', className: 'dshm-dl-playico', 'aria-hidden': true }, h(IconPlay, { size: 12 }))
                    : null,
                ];
                return playable
                  ? h('button', {
                      type: 'button',
                      className: 'dshm-dl-row dshm-dl-row-play',
                      key: r.id || ('p' + i),
                      title: t('downloadPlayOne'),
                      'aria-label': t('downloadPlayOne'),
                      onClick: () => playPreview(r),
                    }, rowInner)
                  : h('div', { className: 'dshm-dl-row', key: r.id || ('p' + i), title: r.status === 'error' ? (r.note || '') : '' }, rowInner);
              }))
          : null,
        /* ② 一键入库任务：标题 + 一行进度（核实 done/total · 找到 · 未找到）+ 停止；下面只列"核实中 / 没找到 / 出错"的（已交给下载的在下载列表里） */
        showIngest
          ? h('div', { className: 'dshm-dl-ingest', role: 'status', 'aria-label': t('ingestTitle') },
              h('div', { className: 'dshm-dl-ingest-head' },
                ingestRunning ? h(IconHeart, { size: 12, className: 'dshm-spin', style: { color: 'var(--dshm-love)' } }) : h(IconHeart, { size: 12, style: { color: 'var(--dshm-love)' } }),
                h('span', { className: 'dshm-dl-ingest-title' }, t('ingestTitle')),
                h('span', { className: 'dshm-dl-ingest-sum dshm-ellipsis' }, ingestRunning
                  ? fmt(t('ingestProgress'), { done: ingDone, total: ingTotal, found: ingFound, none: ingNone })
                  : (ing.cancelled ? t('ingestStopped') + ' · ' : '') + fmt(t('ingestFinished'), { found: ingFound, none: ingNone })
                    + (ingFailed ? fmt(t('ingestFailedSuffix'), { failed: ingFailed }) : '')),
                /* 停止：核实阶段和下载阶段都能停（取消这一任务还没下载的歌）；已下载的保留 */
                ingestRunning && ingest && typeof ingest.cancel === 'function'
                  ? h('button', { type: 'button', className: 'dshm-chipbtn dshm-chipbtn-stop', style: { flex: 'none' }, title: t('ingestStopHint'), onClick: () => ingest.cancel() }, h(IconSquare, { size: 11 }), t('ingestStopAll'))
                  : null),
              ingest.error && !ingestRunning
                ? h('div', { className: 'dshm-errorline', role: 'alert' }, h(IconAlert, { size: 14 }), t('ingestError') + '：' + ingest.error)
                : null,
              showIngestRows.map((it, i) => h('div', { className: 'dshm-dl-row', key: 'ing' + i, title: it.note || '' },
                h('span', { className: cx('dshm-dl-dot', it.status === 'checking' && 'dshm-dl-wait', it.status === 'error' && 'dshm-dl-fail') }),
                h('span', { className: 'dshm-ellipsis', style: { flex: 1 } }, nameOf(it)),
                h('span', { className: 'dshm-dl-status', style: it.status === 'checking' ? { color: 'var(--dsw-alias-brand-primary)' } : undefined }, ingStatusText(it.status, it)))))
          : null,
        /* ① 单首当场核实（点歌 / 行尾入库）：核实中… → 没找到（可从候选里选）/ 出错；已交给下载的行会出现在下方列表 */
        matching.length
          ? h('div', { className: 'dshm-dl-list' }, matching.map((r, i) => h('div', { className: 'dshm-dl-row', key: r.id || ('m' + i), title: r.note || '' },
              h('span', { className: cx('dshm-dl-dot', r.status === 'checking' && 'dshm-dl-wait', r.status === 'error' && 'dshm-dl-fail') }),
              h('span', { className: 'dshm-ellipsis', style: { flex: 1 } }, nameOf(r)),
              r.status === 'checking' ? h('span', { className: 'dshm-spin', style: { flex: 'none' } }) : null,
              h('span', { className: 'dshm-dl-status', style: r.status === 'checking' ? { color: 'var(--dsw-alias-brand-primary)' } : undefined }, matchStatusText(r)))))
          : null,
        h('div', { className: 'dshm-dl-list' },
          items.map((it, i) => {
            const playable = !!resolveTrack(it);
            const rowInner = [
              h('span', { key: 'dot', className: cx('dshm-dl-dot', (it.status === 'ok' || it.status === 'skip') && 'dshm-dl-ok', it.status === 'fail' && 'dshm-dl-fail', (it.status === 'pending' || it.status === 'downloading') && 'dshm-dl-wait') }),
              h('span', { key: 'name', className: 'dshm-ellipsis', style: { flex: 1 } }, (it.artist || '') + ' - ' + (it.title || '')),
              it.note && it.status !== 'ok' && it.status !== 'skip'
                ? h('span', { key: 'note', className: 'dshm-dl-note dshm-ellipsis', title: it.note }, it.note)
                : null,
              h('span', { key: 'st', className: 'dshm-dl-status' }, statusText(it.status, it)),
              playable
                ? h('span', { key: 'play', className: 'dshm-dl-playico', 'aria-hidden': true }, h(IconPlay, { size: 12 }))
                : null,
            ];
            return playable
              ? h('button', {
                  type: 'button',
                  className: 'dshm-dl-row dshm-dl-row-play',
                  key: i,
                  title: t('downloadPlayOne'),
                  'aria-label': t('downloadPlayOne'),
                  onClick: () => playOne(it),
                }, rowInner)
              : h('div', { className: 'dshm-dl-row', key: i, title: it.note || '' }, rowInner);
          })),
        /* 只有试听行：底注换成一句「不入库」说明（不显示入库汇总，也没有「打开曲库」） */
        onlyPreview
          ? h('div', { className: 'dshm-dl-foot' }, h('span', { className: 'dshm-dl-sum' }, t('previewFloatHint')))
          : !running
          ? h('div', { className: 'dshm-dl-foot' },
            h('span', { className: cx('dshm-dl-sum', failN ? 'dshm-dl-sum-warn' : 'dshm-dl-sum-ok') },
              (failN ? fmt(t('downloadSummary'), { ok: okN, fail: failN }) : fmt(t('downloadSummaryAll'), { ok: okN })) + (cancelN ? ' · ' + fmt(t('downloadCancelledCount'), { n: cancelN }) : '')),
            h('button', { className: 'dshm-chipbtn', type: 'button', onClick: () => { close(); openLibrary(); } }, t('downloadOpenLibrary')))
          : null)));
    }

