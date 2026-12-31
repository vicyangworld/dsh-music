    /* ================================================================
     * 10. Now-playing view — hero + transport + queue
     * ================================================================ */
    const STAGE_LABEL_KEY = { direct: 'stageDirect', vinyl: 'stageVinyl', hall: 'stageHall', car: 'stageCar' };
    const HARMONIC_WEIGHTS = [0.42, 0.72, 0.96, 1.0, 0.84, 0.68, 0.92, 0.78, 0.62, 0.88, 0.74, 0.56, 0.66, 0.48, 0.36, 0.28];

    function NowPlayingView({ t, player, lyrics, amber, weatherNow, usePlayer, useLyrics, useLibrary, download, useDownload, useIngest, openView, openArtistPage, artistImages, useArtistImages, likes, useLikes, fixWish, onFixWishDone, openSource, coverAccent, noTint }) {
      const track = usePlayer((s) => s.track);
      const playing = usePlayer((s) => s.playing);
      const loading = usePlayer((s) => !!s.loading);
      const resumable = usePlayer((s) => s.resumable); /* §3.2：摆回来的那一首，播放键叫「继续播放」 */
      const focusMode = usePlayer((s) => !!s.focusMode);
      const stageMode = usePlayer((s) => s.stage || 'direct');
      const loudDb = usePlayer((s) => (s.loudness && Number.isFinite(s.loudness.measuredDb) ? s.loudness.measuredDb : null));
      const position = usePlayer((s) => s.position);
      const duration = usePlayer((s) => s.duration);
      const volume = usePlayer((s) => s.volume);
      const muted = usePlayer((s) => s.muted);
      const shuffle = usePlayer((s) => s.shuffle);
      const repeat = usePlayer((s) => s.repeat);
      const mode = modeMeta(t, shuffle, repeat);
      const error = usePlayer((s) => s.error);
      const queue = usePlayer((s) => s.queue);
      const queueIndex = usePlayer((s) => s.queueIndex);
      const [listMode, setListMode] = useListMode(); /* 三十八期：队列也跟随全局形态键 */
      const src = usePlayer((s) => s.source || null); // 队列来自哪张列表：playlist | likes | null（曲库行 / 专辑 / 歌手页…）
      const trackId = track ? track.id : null;
      const lyrSnap = useLyrics((s) => (trackId && s.trackId === trackId ? s : null));
      /* §3.13 + 方向 A：封面三锚点光学取色（主光色 / 对比辅光色 / 影底色），驱动活体三球光雾与胶片暗角 */
      const rawCoverAccentColor = useCoverAccent(coverAccent, track ? track.coverUrl : null);
      const coverAccentColor = noTint ? null : rawCoverAccentColor;
      const coverPal = !noTint && track && track.coverUrl && coverAccent && typeof coverAccent.peekPalette === 'function'
        ? coverAccent.peekPalette(track.coverUrl) : null;
      const coverTrim = track && track.coverUrl && coverAccent && typeof coverAccent.trim === 'function' ? coverAccent.trim(track.coverUrl) : 1;
      const [rightTab, setRightTab] = useState(null);
      const [fixOpen, setFixOpen] = useState(false);
      const [cinema, setCinema] = useState(false);
      const nowRef = useRef(null);
      useEffect(() => { setRightTab(null); setFixOpen(false); }, [trackId]);
      /* 方向 A：低功耗声学呼吸 rAF 桥（仅在正在播放、页面可见且未开启减动效时运行，直接写 CSS 变量零 React 重绘） */
      useEffect(() => {
        const el = nowRef.current;
        if (!el || !playing || typeof requestAnimationFrame !== 'function' || !player || typeof player.sampleEnergy !== 'function') {
          if (el) { el.style.setProperty('--dshm-pulse', '0'); el.style.setProperty('--dshm-mid', '0'); el.style.setProperty('--dshm-air', '0'); }
          return undefined;
        }
        const reduced = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
          && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (reduced) return undefined;
        let raf = 0, last = 0, sBass = 0, sMid = 0, sAir = 0;
        const step = (ts) => {
          raf = requestAnimationFrame(step);
          if (ts - last < 36) return;
          if (typeof document !== 'undefined' && document.hidden) return;
          last = ts;
          const e = player.sampleEnergy();
          sBass = sBass * 0.72 + e.bass * 0.28;
          sMid = sMid * 0.74 + e.mid * 0.26;
          sAir = sAir * 0.76 + e.air * 0.24;
          el.style.setProperty('--dshm-pulse', sBass.toFixed(3));
          el.style.setProperty('--dshm-mid', sMid.toFixed(3));
          el.style.setProperty('--dshm-air', sAir.toFixed(3));
        };
        raf = requestAnimationFrame(step);
        return () => { cancelAnimationFrame(raf); };
      }, [playing, player, trackId]);
      /* 剧场模式按 Esc 优雅退出，不穿透到面板返回逻辑 */
      useEffect(() => {
        if (!cinema || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined;
        const onKey = (e) => {
          if (!e || e.key !== 'Escape') return;
          if (typeof document !== 'undefined' && document.querySelector && document.querySelector('.dshm-modal-mask')) return;
          e.preventDefault();
          e.stopPropagation();
          setCinema(false);
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, [cinema]);
      /* 0.8.23：播放栏 / 迷你条 ··· 的「歌词不对」入口把人带到这里——愿望只消费一次，弹窗直接打开 */
      useEffect(() => {
        if (!fixWish || !trackId) return;
        setFixOpen(true);
        if (onFixWishDone) onFixWishDone();
      }, [fixWish, trackId]);
      useEffect(() => { if (trackId) lyrics.load(trackId, { track }); }, [trackId, lyrics]);

      if (!track) {
        return h(EmptyState, {
          icon: h(PluginLogo, { size: 44, alt: '' }),
          title: t('noTrackTitle'), body: t('noTrackBody'),
        }, h('button', { type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary', onClick: () => openView('library') }, h(IconNote, { size: 14 }), t('goLibrary')));
      }

      const frac = duration > 0 ? position / duration : 0;
      const RepeatIcon = repeat === 'one' ? IconRepeatOne : IconRepeat;
      const repeatLabel = repeat === 'one' ? t('repeatOne') : repeat === 'all' ? t('repeatAll') : t('repeatOff');
      const lyricsEmpty = !!(lyrSnap && lyrSnap.status === 'ready'
        && (!lyrSnap.data || lyrSnap.data.source === 'none' || lyrSnap.data.source === 'instrumental'
          || lyrSnap.data.instrumental || (!lyrSnap.data.synced && !lyrSnap.data.plain)));
      const lyricsInstrumental = !!(lyrSnap && lyrSnap.data && (lyrSnap.data.instrumental || lyrSnap.data.source === 'instrumental'));
      const activeRightTab = rightTab || (lyricsEmpty ? 'queue' : 'lyrics');

      const sourceName = nowSourceLabel(track, t);
      const fmtBadge = track.format ? String(track.format).toUpperCase() : (track.audioUrl && String(track.audioUrl).includes('/dsh-music/stream') ? 'STREAM' : '');
      const stageLabel = t(STAGE_LABEL_KEY[stageMode] || 'stageDirect');
      const meshStyle = coverAccentColor && coverPal
        ? { '--dshm-ac2': coverPal.secondary, '--dshm-ac3': coverPal.deep }
        : undefined;
      return h('div', {
        ref: nowRef,
        className: 'dshm-now',
        'data-dshm-playing': playing ? 'on' : undefined,
        'data-dshm-ac': coverAccentColor ? 'on' : undefined,
        'data-dshm-cinema': cinema ? 'on' : undefined,
        'data-dshm-rtab': activeRightTab,
        'data-dshm-stage': stageMode !== 'direct' ? stageMode : undefined,
        style: coverAccentColor ? { '--dshm-ac': coverAccentColor } : undefined,
      },
        h('div', { className: 'dshm-now-tint', 'aria-hidden': true }),
        !noTint ? h('div', { className: 'dshm-now-mesh', style: meshStyle, 'aria-hidden': true },
          h('span', { className: 'dshm-now-orb dshm-now-orb-a' }),
          h('span', { className: 'dshm-now-orb dshm-now-orb-b' }),
          h('span', { className: 'dshm-now-orb dshm-now-orb-c' })) : null,
        track.coverUrl && !noTint ? h('div', {
          className: 'dshm-now-glow', 'aria-hidden': true,
          style: { backgroundImage: 'url("' + imgUrl(track.coverUrl) + '")' },
        }) : null,
        h('div', { className: 'dshm-now-grain', 'aria-hidden': true }),
        cinema ? h('div', { className: 'dshm-cinema-hud', role: 'toolbar', 'aria-label': t('cinemaMode') },
          h('div', { className: 'dshm-cinema-seg' },
            h('button', { type: 'button', className: cx('dshm-cinema-tab', activeRightTab === 'lyrics' && 'dshm-cinema-tab-on'), onClick: () => setRightTab('lyrics') }, h(IconNote, { size: 12 }), t('lyricsTitle')),
            h('button', { type: 'button', className: cx('dshm-cinema-tab', activeRightTab === 'stage' && 'dshm-cinema-tab-on'), onClick: () => setRightTab('stage') }, h(IconDisc, { size: 12 }), t('tabNowStage'))),
          player && player.cycleStage
            ? h('button', { type: 'button', className: cx('dshm-cinema-pill', stageMode !== 'direct' && 'dshm-cinema-pill-on'), onClick: () => player.cycleStage(), title: t('stageCycleHint') }, h(IconStage, { size: 12 }), stageLabel)
            : null,
          h('button', { type: 'button', className: 'dshm-cinema-pill dshm-cinema-exit', onClick: () => setCinema(false) }, h(IconClose, { size: 12 }), t('cinemaModeExit'), h('kbd', { className: 'dshm-cinema-kbd' }, 'ESC'))) : null,
        h('div', { className: 'dshm-now-stage' },
          /* 左栏：光学黑胶封套 + 出版物大标题 + 精密声学铭牌 + 控台。 */
          h('div', { className: 'dshm-now-side' },
            h('div', { className: 'dshm-now-hero' },
              h('div', { className: 'dshm-now-sleeve' },
                h('div', { className: 'dshm-now-vinyl', 'aria-hidden': true },
                  h('span', { className: 'dshm-now-vinyl-grooves' }),
                  h('span', { className: 'dshm-now-vinyl-sheen' }),
                  h('span', { className: 'dshm-now-vinyl-core' })),
                h(Cover, { track, className: 'dshm-now-cover', trim: coverTrim })),
              h('div', { className: 'dshm-now-meta' },
                /* 三十三期④：「正在播的是哪张列表」说在这里（标准位置），点一下回到那张列表；并列显示「已下载 / 下载到本地」状态钮 */
                h('div', { className: 'dshm-now-chips' },
                  sourceName ? h('span', { className: 'dshm-source-chip' }, h(IconDisc, { size: 12 }), sourceName) : null,
                  /* 三十五期：从专辑墙 / 专辑页起的队列——专辑没有「从这里打开」的通路（专辑页由曲库内部状态打开），所以只说不跳 */
                  src && src.kind === 'album'
                    ? h('span', { className: 'dshm-source-chip' }, h(IconDisc, { size: 12 }), fmt(t('nowFromAlbum'), { title: src.name || t('albumNone') }))
                    : null,
                  src && (src.kind === 'playlist' || src.kind === 'online')
                    ? h('button', { type: 'button', className: 'dshm-source-chip dshm-source-chip-from', title: t('playlistOpen'), 'aria-label': t('playlistOpen') + ' · ' + (src.title || ''), onClick: () => openSource(src) },
                      h(IconQueue, { size: 12 }), fmt(t('nowFromPlaylist'), { title: src.title || t('untitled') }))
                    : src && src.kind === 'likes'
                      ? h('button', { type: 'button', className: 'dshm-source-chip dshm-source-chip-from', title: t('favsTitle'), 'aria-label': t('favsTitle'), onClick: () => openSource(src) },
                        h(IconHeart, { size: 12 }), t('nowFromLikes'))
                      : null,
                  h(LocalBadge, { t, item: track, likes, useLikes, useLibrary, download, useDownload, useIngest, showText: true }),
                  player && player.setFocusMode
                    ? h('button', {
                        type: 'button',
                        className: cx('dshm-chipbtn dshm-focus-pill', focusMode && 'dshm-chipbtn-on'),
                        'aria-pressed': focusMode,
                        title: t('focusModeHint'),
                        onClick: () => player.setFocusMode(!focusMode),
                      }, h(IconFocus, { size: 12 }), t(focusMode ? 'focusModeOn' : 'focusMode'))
                    : null),
                h('h2', { className: 'dshm-now-title' }, track.title || t('untitled')),
                h('p', { className: 'dshm-now-sub dshm-ellipsis' },
                  h('button', {
                    type: 'button', className: 'dshm-artist-btn',
                    title: t('artistOpen'), 'aria-label': t('artistOpen'),
                    onClick: () => openArtistPage(track.artist || ''),
                  },
                    h(ArtistAvatar, { name: track.artist || '', size: 18, service: artistImages, useArtistImages }),
                    h('span', null, track.artist || t('unknownArtist'))),
                  track.album ? ' · ' + track.album : ''),
                /* 方向 A 精密等宽声学铭牌（格式 · 响度 · 一键切换零素材声学空间舱 · 剧场态） */
                h('div', { className: 'dshm-now-spec' },
                  fmtBadge ? h('span', { className: 'dshm-spec-tag' }, fmtBadge) : null,
                  loudDb !== null ? h('span', { className: 'dshm-spec-tag' }, loudDb.toFixed(1) + ' LUFS') : null,
                  player && player.cycleStage
                    ? h('button', {
                        type: 'button',
                        className: cx('dshm-spec-btn', stageMode !== 'direct' && 'dshm-spec-btn-on'),
                        'aria-pressed': stageMode !== 'direct',
                        title: t('stageTitle') + ' · ' + stageLabel + '（' + t('stageCycleHint') + '）',
                        onClick: () => player.cycleStage(),
                      }, h(IconStage, { size: 11 }), stageLabel)
                    : null,
                  h('button', {
                    type: 'button',
                    className: cx('dshm-spec-btn dshm-cinema-btn', cinema && 'dshm-spec-btn-on'),
                    'aria-pressed': cinema,
                    title: t('cinemaModeHint'),
                    onClick: () => setCinema((v) => {
                      const next = !v;
                      if (next && activeRightTab === 'queue') setRightTab('stage');
                      return next;
                    }),
                  }, h(IconCinema, { size: 11 }), t(cinema ? 'cinemaModeExit' : 'cinemaMode'))),
                error ? h(PlayError, { t, player, usePlayer, icon: h(IconAlert, { size: 15 }) }) : null,
                h('div', { className: 'dshm-seekrow' },
                  h('span', { className: 'dshm-time' }, formatTime(position)),
                  h(Slider, {
                    value: frac, label: t('seekLabel'), disabled: !(duration > 0),
                    onChange: (f) => player.seek(f * duration),
                  }),
                  h('span', { className: 'dshm-time dshm-time-end' }, formatTime(duration))),
                /* ♥ / 👎 收进控制条右端：与播放键同属「对这首歌的态度」，不再单独悬一枚白药丸 */
                h('div', { className: 'dshm-transport' },
                  h(IconButton, {
                    label: mode.label, title: mode.hint + ' · ' + t('modeCycleHint'),
                    className: cx((shuffle || repeat === 'one') && 'dshm-iconbtn-active'),
                    onClick: () => player.cycleMode(),
                  }, h(mode.icon, { size: 17 })),
                  h(IconButton, { label: t('prev'), onClick: () => player.prev() }, h(IconPrev, { size: 20 })),
                  h('button', {
                    type: 'button', className: 'dshm-playbtn',
                    'aria-label': playing ? t('pause') : resumable ? t('resumePlay') : t('play'),
                    onClick: () => player.toggle(),
                  }, loading && !playing ? h(IconRefresh, { size: 20, className: 'dshm-spin' }) : h(playing ? IconPause : IconPlay, { size: 22 })),
                  h(IconButton, { label: t('next'), onClick: () => player.next() }, h(IconNext, { size: 20 })),
                  likes ? h('div', { className: 'dshm-now-actions', role: 'group', 'aria-label': t('nowLikesLabel') },
                    h(LikeButton, { t, item: track, likes, useLikes, size: 17, className: 'dshm-now-like' }),
                    h(DislikeButton, { t, item: track, likes, useLikes, size: 17, className: 'dshm-now-like' })) : null),
                h('div', { className: 'dshm-volumerow' },
                  h(IconButton, { label: muted ? t('unmute') : t('mute'), onClick: () => player.toggleMute() },
                    h(muted || volume === 0 ? IconMute : IconVolume, { size: 17 })),
                  h(Slider, { value: muted ? 0 : volume, label: t('volume'), onChange: (f) => player.setVolume(f) }),
                  h('span', { className: 'dshm-volume-pct' }, Math.round((muted ? 0 : volume) * 100) + '%'))))),
          /* 右栏：轻量切换「歌词 / 接下来播放 / 光学唱片」；无歌词时仍自动切到队列并保留修正栏 */
          h('div', { className: 'dshm-now-main' },
            h('div', { className: 'dshm-now-tabs', role: 'tablist', 'aria-label': t('tabNow') },
              h('button', {
                type: 'button', role: 'tab', className: 'dshm-now-tab',
                'aria-selected': activeRightTab === 'lyrics',
                onClick: () => setRightTab('lyrics'),
              }, h(IconNote, { size: 13 }), t('lyricsTitle')),
              h('button', {
                type: 'button', role: 'tab', className: 'dshm-now-tab',
                'aria-selected': activeRightTab === 'queue',
                onClick: () => setRightTab('queue'),
              }, h(IconQueue, { size: 13 }), t('tabNowQueue'), h('span', { className: 'dshm-count' }, String(queue.length))),
              h('button', {
                type: 'button', role: 'tab', className: 'dshm-now-tab',
                'aria-selected': activeRightTab === 'stage',
                onClick: () => setRightTab('stage'),
              }, h(IconDisc, { size: 13 }), t('tabNowStage'))),
            /* 三十八期：队列的形态键紧挨页签（与曲库同一枚 ListModeToggle） */
            activeRightTab === 'queue' ? h(ListModeToggle, { key: 'lm', t, listMode, onToggle: setListMode, compact: true }) : null,
            activeRightTab === 'stage'
              ? h('div', { className: 'dshm-vinyl-stage', role: 'region', 'aria-label': t('tabNowStage') },
                  h('div', { className: 'dshm-turntable' },
                    h('div', { className: 'dshm-turntable-ring', 'aria-hidden': true }),
                    h('div', { className: 'dshm-turntable-disc' },
                      h('div', { className: 'dshm-turntable-grooves', 'aria-hidden': true }),
                      h('div', { className: 'dshm-turntable-sheen', 'aria-hidden': true }),
                      h('div', { className: 'dshm-turntable-label' },
                        h(Cover, { track, size: 112, trim: coverTrim }),
                        h('span', { className: 'dshm-turntable-spindle', 'aria-hidden': true }))),
                    h('div', { className: 'dshm-turntable-arm', 'aria-hidden': true },
                      h('span', { className: 'dshm-turntable-pivot' }),
                      h('span', { className: 'dshm-turntable-wand' }),
                      h('span', { className: 'dshm-turntable-head' }))),
                  h('div', { className: 'dshm-harmonic', 'aria-hidden': true },
                    HARMONIC_WEIGHTS.map((w, idx) => h('i', { key: idx, style: { '--dshm-hw': String(w), '--dshm-hi': String(idx) } }))),
                  h('div', { className: 'dshm-vinyl-caption' },
                    cinema ? h('div', { className: 'dshm-vinyl-song' }, track.title || t('untitled')) : null,
                    cinema ? h('div', { className: 'dshm-vinyl-artist' }, (track.artist || t('unknownArtist')) + (track.album ? ' · ' + track.album : '')) : null,
                    h('span', { className: 'dshm-vinyl-note' }, t('stageVinylNote')),
                    h('span', { className: 'dshm-vinyl-meta' }, [stageLabel, fmtBadge, loudDb !== null ? loudDb.toFixed(1) + ' LUFS' : ''].filter(Boolean).join(' · '))))
              : activeRightTab === 'lyrics'
              ? h(LyricsPanel, { t, lyrics, player, amber, weatherNow, coverAccent, useLyrics, usePlayer, bare: true })
              : h('div', { className: 'dshm-queue' },
                  /* 0.8.23：无歌词自动切到队列时，修正入口不能跟着藏起来——队列顶上留一条「没找到歌词 · 重新查找 / 手动贴歌词」 */
                  lyricsEmpty && lyrSnap.data
                    ? h('div', { className: 'dshm-lyrics-emptybar', role: 'note' },
                        h('span', { className: 'dshm-ellipsis' }, lyricsInstrumental ? t('lyricsInstrumental') : (lyrSnap.data.message || t('lyricsNotFound'))),
                        h('div', { className: 'dshm-lyricsfix-row' },
                          lyricsInstrumental ? null : h('button', {
                            type: 'button', className: 'dshm-chipbtn', onClick: () => lyrics.load(trackId, { force: true }),
                          }, t('lyricsSearchAgain')),
                          h('button', {
                            type: 'button', className: 'dshm-chipbtn', onClick: () => setFixOpen(true),
                          }, lyricsInstrumental ? t('lyricsFixNotInstrumental') : t('lyricsFixManualEntry'))))
                    : null,
                  queue.length === 0
                    ? h('div', { className: 'dshm-state-body', style: { padding: '12px 8px' } }, t('queueEmpty'))
                    : listMode === 'wall'
                      /* 三十八期：封面墙形态的队列 = 一面 SongWall（同曲库 / 歌单的 tile 与操作条）；队列内重排仍在曲目单形态做 */
                      ? h('div', { className: 'dshm-queue-list dshm-queue-wall' },
                          h(SongWall, { className: 'dshm-wall-compact', items: queue, isCurrent: (tr, i) => i === queueIndex, playing,
                            t, likes, useLikes, useLibrary, download, useDownload, useIngest, localBadge: true,
                            onPlay: (_tr, idx) => player.jumpTo(idx), onToggle: player.toggle, onOpenArtist: openArtistPage,
                            onQueue: (tr, where) => { const i = queue.indexOf(tr); if (i < 0) return; if (where === 'end') player.moveInQueue(i, queue.length - 1); else player.playQueueNext(i); } }))
                    : h('div', { className: 'dshm-queue-list' },
                        queue.map((tr, i) => h(TrackRow, {
                          key: (tr.id || '') + ':' + i, track: tr, index: i,
                          isCurrent: i === queueIndex, playing: playing && i === queueIndex,
                          pending: i === queueIndex && loading && !playing,
                          onPlay: (_tr, idx) => player.jumpTo(idx), onToggle: player.toggle, onOpenArtist: openArtistPage, t,
                          likes, useLikes, useLibrary, download, useDownload, useIngest, localBadge: true,
                          /* §3.4：正在放的那行没有「下一首播放」，已经是末行的不出「移到末尾」 */
                          queueCtl: {
                            onNext: i !== queueIndex ? () => player.playQueueNext(i) : null,
                            onEnd: i !== queue.length - 1 ? () => player.moveInQueue(i, queue.length - 1) : null,
                            onRemove: () => player.removeFromQueue(i),
                          },
                        }))))),
          /* 同一首歌的歌词修正弹窗（队列顶上的入口也能打开） */
          fixOpen && track ? portalToBody(h(LyricsFixDialog, { t, track, lyrics, current: lyrSnap ? lyrSnap.data : null, onClose: () => setFixOpen(false) })) : null));
    }

    /* ================================================================
     * 11. Recommendations view (S3 live): batch cards + download queue
     * ================================================================ */
    /* 「下一首播放 / 加入播放列表末尾」的未入库版（where = 'next' | 'end'）：曲库里有的直接插队；
     * 没有的走 warm.queueOne（先取流，就绪后入队，行上转圈）。忙 / 失败的提示同 playSong。 */
    function queueSong(item, where, player, tracks, warm, setNotice, t) {
      const local = (item.trackId && tracks.find((tr) => tr.id === item.trackId))
        || tracks.find((tr) =>
          normalizeZh(tr.artist) === normalizeZh(item.artist) &&
          normalizeZh(tr.title) === normalizeZh(item.title));
      if (local) {
        setNotice('');
        if (where === 'end') player.queueEnd(local);
        else player.playNext(local);
        return;
      }
      if (!warm) { setNotice(t('previewNoVerify')); return; }
      warm.queueOne(item, where).then((res) => {
        if (res && res.busy) setNotice(t('previewBusy'));
        else if (res && res.error) setNotice(previewNotice(t, res.error));
      });
    }

    /* V3 helpers: shared play-or-preview flow (preview never enters the
     * library; only ♥-like downloads it — the Host handles that on like). */
    function playSong(item, player, tracks, preview, setNotice, t, warm) {
      const local = (item.trackId && tracks.find((tr) => tr.id === item.trackId))
        || tracks.find((tr) =>
          normalizeZh(tr.artist) === normalizeZh(item.artist) &&
          normalizeZh(tr.title) === normalizeZh(item.title));
      if (local) {
        setNotice('');
        player.playTracks([local], 0);
        return;
      }
      /* 0.8.29 取流对齐：有平台导入 id 的条目 → warm.playOne 内部先问平台要临时地址
       * 直接开播（mark 同步、浮层立即可见）；平台无流 → 继续既有的核实 / 预热 / 试听流程。 */
      const hasSources = item && item.sources && typeof item.sources === 'object' && Object.keys(item.sources).length > 0;
      if (!item.verification && !hasSources) { setNotice(t('previewNoVerify')); return; }
      if (warm) {
        /* 十期②：该行 ▶ 变转圈直到缓存就绪；其他预热运行中则提示稍候。 */
        warm.playOne(item).then((res) => {
          if (res && res.busy) setNotice(t('previewBusy'));
          else if (res && res.error) setNotice(previewNotice(t, res.error));
        });
        return;
      }
      setNotice(t('previewLoading'));
      preview.start(item, (res) => {
        if (res.error) { setNotice(previewNotice(t, res.error)); return; }
        setNotice('');
        player.playTracks([{
          id: 'preview:' + likeKey(item),
          title: item.title, artist: item.artist, album: item.album,
          coverUrl: item.coverUrl || null, audioUrl: res.audioUrl, duration: null,
        }], 0);
      });
    }

    /* Image URL: external absolute URLs pass through; root-absolute Host paths
     * resolve against the document base. */
    function imgUrl(url) {
      return /^https?:\/\//i.test(String(url || '')) ? url : resolveUrl(url);
    }

    /* Square/round image with a graceful glyph fallback (no broken icons). */
    function Thumb({ src, size, round, glyph, style, className }) {
      const [failed, setFailed] = useState(false);
      const s = size || 38;
      const box = {
        width: s, height: s,
        borderRadius: round ? '50%' : 8,
        flex: 'none',
        ...style,
      };
      if (src && !failed) {
        return h('div', { className: cx('dshm-tile', className), style: box },
          h('img', {
            src: imgUrl(src), alt: '', loading: 'lazy', draggable: false,
            onError: () => setFailed(true),
          }));
      }
      /* 三十三期②：glyph 可以是图标组件，也可以是已建好的元素（专辑页传的是 h(IconDisc, …)）；
         元素不能再当 type 传给 h()——真 React 会报 #130（Element type invalid: got object）。 */
      const g = glyph || IconNote;
      return h('div', { className: cx('dshm-tile', className), style: box },
        typeof g === 'function' ? h(g, { size: Math.max(12, Math.round(s * 0.4)) }) : g);
    }

    /* Small round artist portrait: one shared batch lookup with a glyph fallback. */
    function ArtistAvatar({ name, size, service, useArtistImages }) {
      const key = normalizeZh(name).trim();
      const url = useArtistImages((s) => (key ? s.images[key] : null));
      useEffect(() => { if (name) service.request(name); }, [name]);
      return h(Thumb, { src: url || null, size: size || 20, round: true, glyph: IconNote });
    }

    /* 十期②：一行的缓存转圈态由 warm store 驱动（整栏播放时整栏一起转）。
     * 三十期：行自己也要把 warm 的状态说出来（不能只靠右下角浮层）——和浮层同一份数据：
     *   pending 里的行 → queued（整栏播放还没轮到）或 loading；rows 里留 12 秒的 error 行 → 这一行保持失败态。
     * 两个选择器都只返回字符串（原始值相等就不重渲染）；hooks 不做条件调用。
     * 三十二期：抽成 hook，推荐的行（SongRow）和封面墙的 tile（SongTile）共用。 */
    function useWarmState(item, warm, useWarm, t) {
      const key = item ? likeKey(item) : '';
      const warmState = warm && useWarm ? useWarm((st) => {
        const row = (st.rows || []).find((r) => r && r.key === key);
        if (st.pending && st.pending[key]) return row && row.status === 'queued' ? 'queued' : 'loading';
        return row ? row.status : null;
      }) : null;
      const failNote = warm && useWarm ? useWarm((st) => {
        const row = (st.rows || []).find((r) => r && r.key === key);
        return row && row.status === 'error' && row.note ? String(row.note) : '';
      }) : '';
      const pending = warmState === 'loading' || warmState === 'queued';
      const failed = warmState === 'error';
      const pendingLabel = warmState === 'queued' ? t('previewQueued') : t('previewLoading');
      const failLabel = previewNotice(t, failNote);
      /* 行里只有 ~100px 宽：准备中用短句（previewRowLoading），完整的「请稍候」留给按钮 title / 无障碍名。 */
      const statusText = pending ? (warmState === 'queued' ? t('previewQueued') : t('previewRowLoading')) : (failed ? failLabel : '');
      return { key, pending, failed, pendingLabel, failLabel, statusText };
    }

    function SongRow({ t, item, likes, useLikes, useLibrary, download, useDownload, useIngest, localBadge, onPlay, onToggle, onOpenArtist, isCurrent, playing, showReason, warm, useWarm, onQueue, mystery }) {
      const liked = useLikes((st) => !!st.keys[likeKey(item)]);
      /* 十期② / 三十期：这一行的缓存状态（转圈、排队、失败提示）来自 warm store，见 useWarmState。 */
      const { pending, failed, pendingLabel, failLabel, statusText } = useWarmState(item, warm, useWarm, t);
      /* 「下一首播放 / 加入播放列表末尾」：行尾 ♥ 前两颗，悬停才显；缓存中禁用（四十二期：盲盒遮面时行尾整个不渲染） */
      const queueBtns = onQueue && !mystery ? queueButtons(t, onQueue, item, !!pending) : null;
      const playLabel = pending ? pendingLabel : failed ? failLabel : (isCurrent && playing ? t('pause') : t('previewLabel'));
      /* 四十二期：盲盒遮面——歌名 / 歌手 / 推荐理由一概不露（理由里带歌名），封面模糊只剩色块 */
      const rowTitle = mystery ? t('blindBoxTitle') : (item.title || t('untitled'));
      const rowLabel = mystery ? t('blindBoxHint') : playLabel;
      /* 二十八期：点歌除了原来的提示，被点的这一行也要闪一下（见 flashRow）；连点同一行会重播。 */
      const handleRowPlay = (e) => {
        flashRow(e);
        if (isCurrent && onToggle) onToggle();
        else onPlay(item);
      };
      /* 播放键隐入封面：整行不再以实心黑圆结尾，封面 hover / 当前播放时才浮出播放标。 */
      return h('div', { className: cx('dshm-srow', isCurrent && 'dshm-row-current', pending && 'dshm-srow-busy', failed && 'dshm-srow-fail', mystery && 'dshm-srow-mystery') },
        h('button', {
          type: 'button', className: cx('dshm-playcover', pending && 'dshm-playround-busy'),
          'data-on': isCurrent && playing ? 'true' : undefined,
          'data-state': pending ? 'busy' : failed ? 'error' : undefined,
          'aria-label': rowLabel,
          'aria-busy': pending ? 'true' : undefined,
          disabled: !!pending,
          title: rowLabel,
          onClick: handleRowPlay,
        },
          h(Thumb, { src: item.coverUrl, size: 40, glyph: mystery ? h('span', { className: 'dshm-mystery-q', 'aria-hidden': true }, '?') : undefined }),
          pending
            ? h('span', { className: 'dshm-spin', 'aria-hidden': true })
            : mystery && !failed
              ? h('span', { className: 'dshm-mystery-mark', 'aria-hidden': true }, '?')
              : h('span', { className: 'dshm-playcover-ico', 'aria-hidden': true }, h(failed ? IconAlert : isCurrent && playing ? IconPause : IconPlay, { size: 16 }))),
        h('div', {
          className: 'dshm-srow-main', role: 'group',
          'aria-label': mystery ? rowTitle : (item.title || t('untitled')) + (item.artist ? ' · ' + item.artist : ''),
          onClick: handleRowPlay,
        },
          h('span', { className: 'dshm-srow-title dshm-ellipsis' }, rowTitle),
          mystery
            ? h('span', { className: 'dshm-srow-sub dshm-ellipsis' }, t('blindBoxClue'))
            : h('span', { className: 'dshm-srow-sub dshm-ellipsis' },
              onOpenArtist && item.artist
                ? h('button', {
                    type: 'button', className: 'dshm-srow-artist',
                    title: t('artistOpen'), 'aria-label': t('artistOpen'),
                    onClick: (e) => { e.stopPropagation(); onOpenArtist(item.artist); },
                  }, item.artist)
                : (item.artist || t('unknownArtist')),
              item.album ? ' · ' + item.album : ''),
          !mystery && (showReason && item.reason || statusText)
            ? h('span', { className: 'dshm-srow-slot' },
                showReason && item.reason
                  ? h('span', { className: 'dshm-srow-reason', style: statusText ? { visibility: 'hidden' } : undefined }, item.reason)
                  : null,
                statusText ? h('span', { className: 'dshm-srow-status', title: statusText }, statusText) : null)
            : null),
        mystery ? null : h('span', { className: 'dshm-srow-tail' },
          localBadge ? h(LocalBadge, { t, item, likes, useLikes, useLibrary, download, useDownload, useIngest }) : null,
          queueBtns,
          h('button', {
            type: 'button',
            className: cx('dshm-like-btn', liked && 'dshm-like-btn-on'),
            'aria-label': liked ? t('unlikeBtn') : t('likeBtn'),
            'aria-pressed': !!liked,
            title: liked ? t('likedBtn') : t('likeBtn'),
            onClick: (e) => { e.stopPropagation(); likes.toggle(item, !liked); },
          }, h(IconHeart, { size: 15, style: liked ? { fill: 'currentColor' } : undefined })),
          likes ? h(DislikeButton, { t, item, likes, useLikes }) : null));
    }

    /* 「下一首播放 / 加入播放列表末尾」两颗（未入库的歌：推荐页行 / 封面墙 / 在线搜索结果共用）：
     * 调用方给 onQueue(item, 'next' | 'end')；缓存中（pending）禁用，免得同一首重复取流 */
    function queueButtons(t, onQueue, item, disabled, size = 15, className) {
      return [
        h(IconButton, {
          key: 'qnext', className, label: t('queuePlayNext'), title: t('queuePlayNext'), disabled,
          onClick: (e) => { e.stopPropagation(); onQueue(item, 'next'); },
        }, h(IconPlayNext, { size })),
        h(IconButton, {
          key: 'qend', className, label: t('queueAddEnd'), title: t('queueAddEnd'), disabled,
          onClick: (e) => { e.stopPropagation(); onQueue(item, 'end'); },
        }, h(IconMoveEnd, { size })),
      ];
    }

    /* 三十八期：卡片形态的统一悬浮操作条——每张卡一律「队列两颗 | 喜欢两颗」四钮，同一套深底白字胶囊，悬停 / 键盘聚焦时浮出
     * （三十九期：显隐与播放键同步，见样式表 .dshm-song-acts）。
     * likes 不存在（没有喜欢服务的墙）只给队列两颗。 */
    function SongCardActions({ t, item, likes, useLikes, onQueue, pending }) {
      const liked = useLikes ? useLikes((st) => !!st.keys[likeKey(item)]) : false;
      const canLike = !!likes;
      return h('span', { className: 'dshm-song-acts' },
        onQueue ? queueButtons(t, onQueue, item, !!pending, 14, 'dshm-song-queue') : null,
        canLike ? h('button', {
          type: 'button',
          className: cx('dshm-like-btn', liked && 'dshm-like-btn-on'),
          'aria-label': liked ? t('unlikeBtn') : t('likeBtn'),
          'aria-pressed': !!liked,
          title: liked ? t('likedBtn') : t('likeBtn'),
          onClick: (e) => { e.stopPropagation(); likes.toggle(item, !liked); },
        }, h(IconHeart, { size: 14, style: liked ? { fill: 'currentColor' } : undefined })) : null,
        canLike ? h(DislikeButton, { t, item, likes, useLikes, size: 14 }) : null);
    }
    /* 三十八期：封面墙的 tile——推荐页 / 搜索结果 / 歌手页歌曲 / 曲库 / 我喜欢 / 歌单 / 在线歌单 / 历史 / 队列共用。
     * 封面即按钮（点 = 从这首起播整列；缓存中转圈、失败 ⚠ 可重试），下面一行歌名 + 歌手；
     * 悬停浮出统一操作条（队列 | 喜欢四钮，见 SongCardActions）；正在播放 = 品牌色环 + 左下角均衡器；
     * 探索类推荐在左上角挂场景标签。 */
    function SongTile({ t, item, likes, useLikes, useLibrary, download, useDownload, useIngest, localBadge, onPlay, onToggle, onOpenArtist, isCurrent, playing, warm, useWarm, tag, onQueue, hintOf, mystery }) {
      const { pending, failed, pendingLabel, failLabel, statusText } = useWarmState(item, warm, useWarm, t);
      const playLabel = pending ? pendingLabel : failed ? failLabel : (isCurrent && playing ? t('pause') : t('previewLabel'));
      const hint = hintOf ? hintOf(item) : '';
      /* 四十二期：盲盒遮面——歌名 / 歌手 / 专辑一概不露，封面模糊只剩色块；aria 与 title 也只说「神秘歌曲」 */
      const fullName = mystery ? t('blindBoxTitle') : (item.title || t('untitled')) + (item.artist ? ' · ' + item.artist : '') + (item.album ? ' · ' + item.album : '');
      const handlePlay = (e) => {
        flashRow(e);
        if (isCurrent && onToggle) onToggle();
        else onPlay(item);
      };
      return h('div', {
        className: cx('dshm-song', isCurrent && 'dshm-song-current', pending && 'dshm-song-busy', failed && 'dshm-song-fail', mystery && 'dshm-song-mystery'),
        role: 'listitem', 'aria-current': isCurrent ? 'true' : undefined,
      },
        h('button', {
          type: 'button', className: cx('dshm-song-cover', pending && 'dshm-playround-busy'),
          'data-on': isCurrent && playing ? 'true' : undefined,
          'data-state': pending ? 'busy' : failed ? 'error' : undefined,
          'aria-label': mystery ? t('blindBoxHint') : playLabel, 'aria-busy': pending ? 'true' : undefined,
          disabled: !!pending, title: mystery ? t('blindBoxHint') : (hint ? hint + ' · ' : '') + playLabel + ' · ' + fullName,
          onClick: handlePlay,
        },
          h(Thumb, { src: item.coverUrl, size: 120, glyph: mystery ? h('span', { className: 'dshm-mystery-q', 'aria-hidden': true }, '?') : IconNote, style: { width: '100%', height: '100%', borderRadius: 0, border: 0, background: 'transparent' } }),
          mystery ? h('span', { className: 'dshm-song-tag' }, tag || t('blindBoxTag')) : tag && !pending && !failed ? h('span', { className: 'dshm-song-tag' }, tag) : null,
          pending
            ? h('span', { className: 'dshm-spin', 'aria-hidden': true })
            : mystery && !failed
              ? h('span', { className: 'dshm-mystery-mark', 'aria-hidden': true }, '?')
              : h('span', { className: 'dshm-song-ico', 'aria-hidden': true }, h(failed ? IconAlert : isCurrent && playing ? IconPause : IconPlay, { size: 18 })),
          isCurrent && playing ? h('span', { className: 'dshm-song-eq', 'aria-hidden': true }, h('span', { className: 'dshm-eq dshm-eq-on' }, h('i'), h('i'), h('i'))) : null),
        mystery
          ? h('div', { className: 'dshm-song-text', role: 'group', 'aria-label': fullName, onClick: handlePlay },
              h('span', { className: 'dshm-srow-title dshm-ellipsis' }, fullName),
              h('span', { className: 'dshm-srow-sub dshm-ellipsis' }, t('blindBoxClue')))
          : h('div', { className: 'dshm-song-text', role: 'group', 'aria-label': fullName, onClick: handlePlay },
            localBadge
              ? h('span', { className: 'dshm-song-titlerow' },
                  h('span', { className: 'dshm-srow-title dshm-ellipsis' }, item.title || t('untitled')),
                  h(LocalBadge, { t, item, likes, useLikes, useLibrary, download, useDownload, useIngest, size: 11 }))
              : h('span', { className: 'dshm-srow-title dshm-ellipsis' }, item.title || t('untitled')),
            h('span', { className: 'dshm-srow-sub dshm-ellipsis' },
              onOpenArtist && item.artist
                ? h('button', {
                    type: 'button', className: 'dshm-srow-artist',
                    title: t('artistOpen'), 'aria-label': t('artistOpen'),
                    onClick: (e) => { e.stopPropagation(); onOpenArtist(item.artist); },
                  }, item.artist)
                : (item.artist || t('unknownArtist'))),
            statusText ? h('span', { className: 'dshm-song-status', title: statusText }, statusText) : null),
        mystery ? null : h(SongCardActions, { t, item, likes, useLikes, onQueue, pending }));
    }

    /* 一面墙：role=list 的网格，tagOf 给探索类推荐挂场景标签；mysteryOf 给意外之喜位遮面（四十二期盲盒）；
     * isCurrent 可传函数（按 item / 下标判断当前播放）。 */
    function SongWall({ items, tagOf, mysteryOf, isCurrent, className, ...rest }) {
      return h('div', { className: cx('dshm-wall', className), role: 'list' },
        (items || []).map((it, i) => h(SongTile, {
          key: (it.platform && it.platform.id) || likeKey(it) + ':' + i,
          item: it, tag: tagOf ? tagOf(it) : null, mystery: mysteryOf ? mysteryOf(it) : undefined, isCurrent: typeof isCurrent === 'function' ? isCurrent(it, i) : isCurrent, ...rest,
        })));
    }

    /* 歌手头像卡：圆头像 + 名字（+ 流派提示），点开进歌手页。 */
    function ArtistCard({ a, onOpen, t }) {
      const name = (a && a.name) || '';
      return h('div', { className: 'dshm-ava', role: 'listitem' },
        h('button', { type: 'button', className: 'dshm-ava-btn', title: t('artistOpen'), 'aria-label': t('artistOpen') + ' ' + name, onClick: () => onOpen(name) },
          h(Thumb, { src: a.imageUrl, size: 76, round: true, glyph: IconNote }),
          h('span', { className: 'dshm-ava-name dshm-ellipsis' }, name || t('unknownArtist')),
          a.genreHint ? h('span', { className: 'dshm-ava-hint dshm-ellipsis' }, a.genreHint) : null));
    }

    /* 区头 / 组头：沿用栏目头（dshm-col-title / -count / -actions）的字号与间距，分组头带一条细线和图标播放键。 */
    function SecHead({ icon, title, count, actions }) {
      return h('div', { className: 'dshm-sec-head' },
        h('div', { className: 'dshm-col-title' }, icon ? h(icon, { size: 14 }) : null, title),
        count != null ? h('span', { className: 'dshm-col-count' }, count) : null,
        actions && actions.length ? h('div', { className: 'dshm-col-actions' }, ...actions) : null);
    }

    function GroupHead({ name, count, onPlay, playLabel }) {
      return h('div', { className: 'dshm-ghead' },
        h('span', { className: 'dshm-ghead-name' }, name),
        h('span', { className: 'dshm-gcount' }, count),
        h('span', { className: 'dshm-grule', 'aria-hidden': true }),
        onPlay ? h('button', { type: 'button', className: 'dshm-chipbtn dshm-col-play dshm-ghead-play', title: playLabel, 'aria-label': playLabel + ' · ' + name, onClick: onPlay }, h(IconPlay, { size: 13 })) : null);
    }

    /* 推荐理由解析：挑主打曲（优先意外之喜），以及给探索类推荐挂场景角标。
     * 意外之喜认槽位本身（axis=wildcard / sceneHint=意外之喜），不只认理由里那四个字：
     * 核实失败后用别的轴替补时，槽位已改成 wildcard，理由却仍写着「探索·语言/场景」。
     * 只认理由会让今天这批明明有意外之喜位，顶栏「盲盒」和遮面却整页消失。 */
    function whyOf(it) {
      if (it && (it.axis === 'wildcard' || it.sceneHint === '意外之喜')) return { kind: 'surprise' };
      const reason = String((it && it.reason) || '');
      let m = reason.match(/常听\s*(.+?)，/) || reason.match(/与您常听的\s*(.+?)\s*曲风相近/);
      if (m && m[1]) return { kind: 'seed', seed: m[1].trim() };
      m = reason.match(/探索·[^：:]*[：:]\s*试试\s*(.+?)\s*——/);
      if (m && m[1]) return { kind: 'explore', tag: m[1].trim() };
      if (/意外之喜/.test(reason)) return { kind: 'surprise' };
      return { kind: 'more' };
    }

    /* 紧凑主打横幅：与曲库 TabHero 同款比例（.dshm-hero-compact），封面本身就是播放键（.dshm-alb-hero-play），
     * 预热中转圈禁用、失败变红 ⚠ 可重试；歌单太少（< 3 首）时不做横幅，直接上墙。 */
    function RecoHero({ t, item, dateLabel, onPlay, onToggle, isCurrent, playing, busy, mystery }) {
      const kickerText = (mystery ? t('blindBoxTag') + ' · ' : '') + t('colToday') + (dateLabel ? ' · ' + dateLabel : '');
      const pending = !!(busy && busy.pending);
      const failed = !!(busy && busy.failed);
      const on = !!(isCurrent && playing);
      const playLabel = pending ? busy.pendingLabel : failed ? busy.failLabel : (on ? t('pause') : t('heroPlay'));
      /* 四十二期：盲盒遮面——不露歌名 / 歌手 / 专辑，封面模糊只剩色块；背景本来就糊成一片，不用动 */
      const sub = mystery ? t('blindBoxClue') : [item.artist, item.album].filter(Boolean).join(' · ');
      const coverLabel = mystery ? t('blindBoxHint') : playLabel;
      return h('section', { className: cx('dshm-hero dshm-hero-compact dshm-reco-hero', mystery && 'dshm-hero-mystery'), 'aria-label': mystery ? t('blindBoxHint') : kickerText },
        h('div', { className: 'dshm-hero-bg', style: item.coverUrl ? { backgroundImage: 'url("' + imgUrl(item.coverUrl) + '")' } : undefined, 'aria-hidden': true }),
        h('div', { className: 'dshm-hero-in' },
          h('button', {
            type: 'button',
            className: cx('dshm-hero-cover dshm-alb-hero-play dshm-reco-hero-play', isCurrent && 'dshm-song-current', pending && 'dshm-chipbtn-busy', failed && 'dshm-hero-play-fail'),
            'data-on': on ? 'true' : undefined,
            'data-state': pending ? 'busy' : failed ? 'error' : undefined,
            disabled: pending,
            'aria-busy': pending ? 'true' : undefined,
            'aria-label': coverLabel,
            title: coverLabel,
            onClick: () => { if (isCurrent && onToggle) onToggle(); else onPlay(item); },
          },
            h(Thumb, { src: item.coverUrl, glyph: mystery ? h('span', { className: 'dshm-mystery-q', 'aria-hidden': true }, '?') : IconNote, style: { width: '100%', height: '100%', borderRadius: 0, border: 0, background: 'transparent' } }),
            pending
              ? h('span', { className: 'dshm-spin', 'aria-hidden': true })
              : mystery && !failed
                ? h('span', { className: 'dshm-mystery-mark', 'aria-hidden': true }, '?')
                : h('span', { className: 'dshm-song-ico', 'aria-hidden': true }, h(failed ? IconAlert : on ? IconPause : IconPlay, { size: 22 })),
            on ? h('span', { className: 'dshm-song-eq', 'aria-hidden': true }, h('span', { className: 'dshm-eq dshm-eq-on' }, h('i'), h('i'), h('i'))) : null),
          h('div', { className: 'dshm-hero-text' },
            h('span', { className: 'dshm-hero-kicker' }, kickerText),
            h('h2', { className: 'dshm-hero-title' }, mystery ? t('blindBoxTitle') : (item.title || t('untitled'))),
            sub ? h('span', { className: 'dshm-hero-sub' }, sub) : null)));
    }

    /* Artist column row: real artist/band image + name + genre hint + chevron. */
    function ArtistTile({ t, a, onOpen }) {
      return h('button', {
        type: 'button', className: 'dshm-arow',
        onClick: () => onOpen(a.name),
        title: a.reason || (t('artistOpen') + ': ' + (a.name || '')),
      },
        h(Thumb, { src: a.imageUrl, size: 44, round: true, glyph: IconNote }),
        h('span', { className: 'dshm-arow-text' },
          h('span', { className: 'dshm-srow-title dshm-ellipsis' }, a.name || ''),
          a.genreHint ? h('span', { className: 'dshm-srow-sub dshm-ellipsis' }, a.genreHint) : null),
        h('span', { className: 'dshm-arow-arrow', 'aria-hidden': true }, '›'));
    }

    function platformBrandIcon(provider) {
      if (provider === 'netease') return IconNetease;
      if (provider === 'qq') return IconQQMusic;
      if (provider === 'qishui') return IconQishui;
      return IconSparkles;
    }

    function PlatformRecoSection({ t, platformReco, usePlatformReco, player, usePlayer, likes, useLikes, useLibrary, download, useDownload, useIngest, openArtistPage, openSettings, openOnlinePlaylist }) {
      const ps = usePlatformReco
        ? usePlatformReco((st) => st)
        : (platformReco && platformReco.source ? platformReco.source.getSnapshot() : null);
      const currentId = usePlayer((st) => (st.track ? st.track.id : null));
      const playing = usePlayer((st) => st.playing);
      /* 「这首歌在不在本地」：每日推荐优先查本地曲库，再兜底喜欢表（与在线歌单 / LocalBadge 同口径） */
      const libTracks = useLibrary ? useLibrary((st) => st.tracks || []) : [];
      const likesKeys = useLikes ? useLikes((st) => st.keys || {}) : {};
      if (!platformReco || !ps || !Array.isArray(ps.platforms) || !ps.platforms.length) return null;

      const selectedId = ps.selected && ps.platforms.some((p) => p.id === ps.selected)
        ? ps.selected
        : ps.platforms[0].id;
      const meta = ps.platforms.find((p) => p.id === selectedId) || ps.platforms[0];
      const entry = (ps.byProvider && ps.byProvider[selectedId]) || { status: 'idle', refreshing: false, data: null, error: null };
      const data = entry.data || null;
      const label = platformName(t, selectedId);
      const BrandIcon = platformBrandIcon(selectedId);
      const caps = (data && data.caps) || meta.caps || {};
      const authExpired = !!(data && data.authExpired);
      const signedIn = authExpired ? false : (data ? !!data.signedIn : !!meta.signedIn);
      const rawSongs = signedIn && data && Array.isArray(data.songs) ? data.songs : [];
      const songs = rawSongs.map((tr) => {
        const mapped = platformReco.trackOf(selectedId, tr);
        const lc = findLocalTrack(libTracks, mapped);
        return lc && lc.audioUrl
          ? { ...lc, coverUrl: lc.coverUrl || mapped.coverUrl, platformId: mapped.platformId, provider: mapped.provider, sources: mapped.sources || lc.sources }
          : mapped;
      });
      const playlists = signedIn && data && Array.isArray(data.playlists) ? data.playlists : [];
      const busy = entry.status === 'loading' || !!entry.refreshing;

      const playPlatformFrom = (idx) => {
        if (!songs.length || !player) return;
        player.playTracks(songs, idx, {
          source: { kind: 'platform-reco', provider: selectedId, title: label + ' · ' + t('platformRecoDaily') },
        });
      };
      const curInSongs = songs.some((tr) => tr.id === currentId);
      const nickname = signedIn ? ((data && data.nickname) || meta.nickname || '') : '';
      const countParts = [];
      if (nickname) countParts.push(nickname);
      if (songs.length) countParts.push(songs.length + ' ' + t('tracksUnit'));
      if (playlists.length) countParts.push(playlists.length + ' ' + t('platformRecoPlaylistsUnit'));
      const metaText = countParts.join(' · ');

      const bar = h('div', { className: 'dshm-preco-bar' },
        h('div', { className: 'dshm-preco-tabs', role: 'tablist', 'aria-label': t('platformRecoTablist') },
          ps.platforms.map((p) => {
            const active = p.id === selectedId;
            const PIcon = platformBrandIcon(p.id);
            const pName = platformName(t, p.id);
            const pSigned = p.id === selectedId ? signedIn : !!p.signedIn;
            return h('button', {
              key: p.id, type: 'button', role: 'tab',
              'aria-selected': active ? 'true' : 'false',
              'data-provider': p.id,
              className: cx('dshm-preco-tab', 'dshm-prv-' + p.id, active && 'dshm-preco-tab-active'),
              title: pName + ' · ' + t(pSigned ? 'platformRecoSignedIn' : 'platformRecoNotSignedIn'),
              onClick: () => platformReco.select(p.id),
            },
              h('span', { className: 'dshm-preco-tab-ico', 'aria-hidden': true }, h(PIcon, { size: 14 })),
              h('span', null, pName),
              h('span', {
                className: cx('dshm-preco-dot', pSigned && 'dshm-preco-dot-on'),
                'aria-hidden': true,
              }));
          })),
        h('div', { className: 'dshm-preco-actions' },
          metaText ? h('span', { className: 'dshm-preco-meta' }, metaText) : null,
          signedIn && songs.length
            ? h('button', {
                key: 'play', type: 'button', className: 'dshm-chipbtn dshm-col-play',
                title: t('playColumn'), 'aria-label': t('playColumn'),
                onClick: () => (curInSongs ? player.toggle() : playPlatformFrom(0)),
              }, h(curInSongs && playing ? IconPause : IconPlay, { size: 13 }))
            : null,
          signedIn || authExpired
            ? h('button', {
                key: 'refresh', type: 'button',
                className: cx('dshm-chipbtn dshm-preco-refresh', busy && 'dshm-chipbtn-busy'),
                disabled: busy,
                title: t('platformRecoRefresh'), 'aria-label': t('platformRecoRefresh'),
                'aria-busy': busy ? 'true' : undefined,
                onClick: () => platformReco.refresh(selectedId),
              }, busy ? h('span', { className: 'dshm-spin', 'aria-hidden': true }) : h(IconRefresh, { size: 12 }))
            : null));

      let body = null;
      if (!signedIn) {
        body = h('div', { className: 'dshm-preco-auth', role: 'region', 'aria-label': label },
          h(EmptyState, {
            icon: h(BrandIcon, { size: 30 }),
            title: fmt(t(authExpired ? 'platformRecoAuthExpired' : 'platformRecoNeedLogin'), { platform: label }),
            body: fmt(t(authExpired ? 'platformRecoAuthExpiredBody' : 'platformRecoNeedLoginBody'), { platform: label }),
          },
          openSettings
            ? h('button', {
                type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary dshm-preco-login-btn',
                onClick: () => openSettings('liked'),
              }, t('platformRecoGoLogin'))
            : null));
      } else if (entry.status === 'loading' && !data) {
        body = h('div', { className: 'dshm-preco-body', role: 'status', 'aria-live': 'polite' },
          h('div', { className: 'dshm-gen-head' },
            h('span', { className: 'dshm-spin', 'aria-hidden': true }),
            h('span', null, fmt(t('platformRecoLoading'), { platform: label }))),
          h('div', { className: 'dshm-wall dshm-preco-wall dshm-skel', 'aria-hidden': true },
            Array.from({ length: 6 }, (_, i) => h('div', { key: i, className: 'dshm-skel-tile' },
              h('div', { className: 'dshm-skel-box', style: { width: '100%', aspectRatio: '1' } }),
              h('div', { className: 'dshm-skel-box', style: { height: 12, width: (52 + ((i * 19) % 36)) + '%' } }),
              h('div', { className: 'dshm-skel-box', style: { height: 9, width: (32 + ((i * 13) % 28)) + '%' } })))));
      } else if (entry.status === 'error' && !data) {
        body = h(EmptyState, {
          icon: h(IconAlert, { size: 28 }), tone: 'error',
          title: fmt(t('platformRecoError'), { platform: label }),
          body: entry.error || '',
        }, h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => platformReco.refresh(selectedId) }, t('retry')));
      } else {
        const warnText = entry.error
          ? fmt(t('platformRecoStaleWarn'), { reason: entry.error })
          : (data && data.stale && data.partialError)
            ? fmt(t('platformRecoStaleWarn'), { reason: data.partialError })
            : (data && data.partialError)
              ? fmt(t('platformRecoPartialWarn'), { reason: data.partialError })
              : null;
        const hasAny = songs.length > 0 || playlists.length > 0;

        body = h('div', { className: 'dshm-preco-body', role: 'tabpanel', 'data-provider': selectedId },
          entry.refreshing
            ? h('div', { className: 'dshm-col-loading', role: 'status' },
                h('span', { className: 'dshm-spin', 'aria-hidden': true }),
                fmt(t('platformRecoRefreshing'), { platform: label }))
            : null,
          warnText ? h('div', { className: 'dshm-preco-warn', role: 'note' }, h(IconAlert, { size: 13 }), h('span', null, warnText)) : null,
          caps.dailySongs && songs.length
            ? h('div', { className: 'dshm-preco-sub', 'data-sub': 'daily' },
                GroupHead({ name: t('platformRecoDaily'), count: String(songs.length), onPlay: () => playPlatformFrom(0), playLabel: t('groupPlay') }),
                h(SongWall, {
                  className: 'dshm-preco-wall',
                  items: songs,
                  t, likes, useLikes, useLibrary, download, useDownload, useIngest, localBadge: true,
                  onPlay: (tr) => {
                    const idx = songs.findIndex((x) => x.id === tr.id);
                    playPlatformFrom(idx >= 0 ? idx : 0);
                  },
                  onToggle: () => player.toggle(),
                  onOpenArtist: openArtistPage,
                  isCurrent: (tr) => currentId === tr.id,
                  playing,
                  onQueue: (tr, where) => (where === 'end' ? player.queueEnd(tr) : player.playNext(tr)),
                  /* 每日推荐里的歌：tooltip 说一句在不在本地（与在线歌单同一口径） */
                  hintOf: (tr) => (isDownloadedTrack(libTracks, likesKeys, tr) ? t('localBadgeIn') : t('localBadgeOut')),
                }))
            : null,
          caps.recommendedPlaylists && playlists.length
            ? h('div', { className: 'dshm-preco-sub', 'data-sub': 'playlists' },
                GroupHead({ name: t('platformRecoPlaylists'), count: String(playlists.length) }),
                h('div', { className: 'dshm-wall dshm-plwall', role: 'list' },
                  playlists.map((pl) => h(OnlinePlaylistItem, {
                    key: pl.id, t, pl,
                    provider: pl.reason || label,
                    kindLabel: '',
                    wall: true,
                    onOpen: () => openOnlinePlaylist && openOnlinePlaylist(Object.assign({}, pl, { provider: selectedId })),
                  }))))
            : null,
          !hasAny
            ? h(EmptyState, {
                icon: h(BrandIcon, { size: 28 }),
                title: fmt(t('platformRecoEmpty'), { platform: label }),
              }, h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => platformReco.refresh(selectedId) },
                h(IconRefresh, { size: 12 }), t('platformRecoRefresh')))
            : null);
      }

      return h('section', {
        className: cx('dshm-sec', 'dshm-preco-sec', 'dshm-prv-' + selectedId),
        key: 'platform-reco',
        'data-axis': 'platform',
        'data-provider': selectedId,
        'aria-label': t('platformRecoTitle'),
      }, bar, body);
    }

    function RecoView({ t, reco, download, player, library, likes, preview, history, openArtistPage, warm, platformReco, usePlatformReco, openSettings, openOnlinePlaylist, useReco, useDownload, useIngest, useLibrary, useLikes, usePlayer, useHistory, useWarm }) {
      const s = useReco((st) => st);
      const ps = usePlatformReco
        ? usePlatformReco((st) => st)
        : (platformReco && platformReco.source ? platformReco.source.getSnapshot() : null);
      const histStats = useHistory ? useHistory((st) => st.stats) : null;
      const coldStart = !(histStats && histStats.totalPlays > 0);
      const finishedAt = useDownload((st) => st.finishedAt);
      const tracks = useLibrary((st) => st.tracks);
      const currentId = usePlayer((st) => (st.track ? st.track.id : null));
      const playing = usePlayer((st) => st.playing);
      const [notice, setNotice] = useState('');
      const [axis, setAxis] = useState('today');
      const [styleQ, setStyleQ] = useState('');
      const IDLE_STYLE = { status: 'idle', q: '', items: [], interpretedTags: [], fallback: false, message: null, error: null };
      const [styleState, setStyleState] = useState(IDLE_STYLE);
      /* 四十二期：音乐盲盒——「意外之喜」位遮面，点了（起播）才揭晓；揭晓过的按天记在偏好里，跨天批次一换自然重置 */
      const [blind, setBlind] = useBlindBox();
      const mysteryOf = (it) => isMysteryOf(blind, it);
      /* 揭晓记录每次从偏好里现读再追加：「播放本栏」会在同一个 tick 里连揭两只（配额里意外之喜有 2 位），用闭包里的旧列表会把前一只丢掉 */
      const reveal = (it) => { if (isMysteryOf(blind, it)) setBlind({ revealed: [...readBlindBox().revealed, likeKey(it)] }); };
      function runStyle() {
        const q = styleQ.trim();
        if (!q || styleState.status === 'loading') return;
        setStyleState({ status: 'loading', q, items: [], interpretedTags: [], fallback: false, message: null, error: null });
        reco.searchStyle(q)
          .then((data) => setStyleState({
            status: 'ready', q,
            items: (data && data.items) || [],
            interpretedTags: (data && data.interpretedTags) || [],
            matchedTerms: (data && data.matchedTerms) || [],
            fallback: !!(data && data.fallback),
            message: (data && data.message) || null,
            error: null,
          }))
          .catch((err) => setStyleState({ status: 'error', q, items: [], interpretedTags: [], fallback: false, message: null, error: (err && err.message) || String(err) }));
      }
      // Finished downloads trigger a client-side library refresh as well; the
      // Host rescans on its side, this only picks the new rows up sooner.
      useEffect(() => { if (finishedAt) library.load(); }, [finishedAt]);
      useEffect(() => { reco.load(); }, []);
      useEffect(() => {
        if (platformReco && typeof platformReco.loadPlatforms === 'function') platformReco.loadPlatforms();
      }, [platformReco]);
      function findLocal(item) {
        return (item.trackId && tracks.find((tr) => tr.id === item.trackId))
          || tracks.find((tr) =>
            normalizeZh(tr.artist) === normalizeZh(item.artist) &&
            normalizeZh(tr.title) === normalizeZh(item.title));
      }
      function onPlay(item) {
        playSong(item, player, tracks, preview, setNotice, t, warm);
      }
      function onQueueSong(item, where) {
        queueSong(item, where, player, tracks, warm, setNotice, t);
      }
      /* Clicking a row queues the whole visible list (deduped local matches)
       * and jumps straight to the clicked song; preview-only items fall back
       * to the single-song preview flow. */
      function playListFrom(list, item) {
        if (item) reveal(item);
        if (item && !findLocal(item)) {
          onPlay(item);
          return;
        }
        const localTracks = [];
        let at = 0;
        for (const it of list) {
          const lc = findLocal(it);
          if (!lc || localTracks.some((tr) => tr.id === lc.id)) continue;
          if (it === item) at = localTracks.length;
          localTracks.push(lc);
        }
        if (localTracks.length) player.playTracks(localTracks, at);
        else if (list.length) onPlay(item || list[0]);
      }
      /* 「播放本栏」：本地命中的立即入队，未入库的整栏一起转圈、串行预热，
       * 就绪一首追加一首（首首就绪即开播）。整栏都会响，盲盒也就一并揭晓。 */
      function playColumn(list) {
        for (const it of list) reveal(it);
        if (!warm) { playListFrom(list, null); return; }
        warm.playList(list, findLocal).then((res) => {
          if (res && res.busy) setNotice(t('previewBusy'));
          else if (res && res.error) setNotice(previewNotice(t, res.error));
        });
      }

      const sections = s.sections || { today: s.items, artist: [], new: [] };
      /* 主打曲的挑选放在所有分支之前——它要读自己的 warm 状态，hooks 不能写在分支里；< 3 首不做横幅。 */
      const today = sections.today || [];
      const fresh = sections.new || [];
      const artists = sections.artist || [];
      const useHero = today.length >= 3;
      const heroPick = useHero
        ? (today.find((it) => whyOf(it).kind === 'surprise' && it.coverUrl)
          || today.find((it) => it.coverUrl) || today[0])
        : null;
      const heroWarm = useWarmState(heroPick, warm, useWarm, t);
      const styleActive = styleState.status !== 'idle';
      const hasPlatforms = !!(platformReco && ps && Array.isArray(ps.platforms) && ps.platforms.length);
      const activeAxis = axis === 'platform' && !hasPlatforms ? 'today' : axis;
      const localReady = s.status === 'ready' || !!s.sections;

      function isCur(item) {
        const lc = findLocal(item);
        return lc ? currentId === lc.id : currentId === ('preview:' + likeKey(item));
      }
      function songRows(list, showReason, queue = list) {
        if (!list.length) return h('div', { className: 'dshm-lyrics-hint' }, t('recoSectionEmpty'));
        return list.map((item, i) => h(SongRow, {
          key: i, t, item, likes, useLikes, useLibrary, download, useDownload, useIngest, localBadge: true,
          onPlay: (it) => playListFrom(queue, it),
          onToggle: () => player.toggle(),
          onOpenArtist: openArtistPage, showReason,
          isCurrent: isCur(item), playing, warm, useWarm, onQueue: onQueueSong, mystery: mysteryOf(item),
        }));
      }
      function colRefresh(targetAxis) {
        const refreshing = s.refreshing || {};
        const busy = !!refreshing[targetAxis];
        return h('button', {
          type: 'button', className: cx('dshm-chipbtn dshm-col-refresh', busy && 'dshm-chipbtn-busy'),
          disabled: busy, title: t('recoRefreshHint'), 'aria-label': t('recoRefresh'),
          'aria-busy': busy ? 'true' : undefined,
          onClick: () => reco.refresh(targetAxis),
        }, busy
          ? h('span', { className: 'dshm-spin', 'aria-hidden': true })
          : h(IconRefresh, { size: 13 }));
      }
      function colRefreshBanner(targetAxis) {
        const refreshing = s.refreshing || {};
        if (!refreshing[targetAxis]) return null;
        return h('div', { className: 'dshm-col-loading', role: 'status' },
          h('span', { className: 'dshm-spin', 'aria-hidden': true }), t('recoRefreshing'));
      }
      function wallOf(list, queue = list, tagOf) {
        return h(SongWall, {
          items: list, tagOf, mysteryOf, t, likes, useLikes, useLibrary, download, useDownload, useIngest, localBadge: true,
          onPlay: (it) => playListFrom(queue, it),
          onToggle: () => player.toggle(),
          onOpenArtist: openArtistPage,
          isCurrent: (it) => isCur(it), playing, warm, useWarm, onQueue: onQueueSong,
        });
      }
      function playAllBtn(list, extra) {
        return h('button', {
          type: 'button', className: cx('dshm-chipbtn dshm-col-play', extra && extra.className),
          disabled: !list.length, title: t('playColumn'), 'aria-label': t('playColumn'),
          onClick: () => playColumn(list),
        }, h(IconPlay, { size: 13 }));
      }
      function refreshCta(targetAxis, labelKey) {
        const busy = !!(s.refreshing || {})[targetAxis];
        return h('button', { type: 'button', className: 'dshm-chipbtn dshm-reco-cta', disabled: busy, onClick: () => reco.refresh(targetAxis) },
          h(IconRefresh, { size: 12 }), t(labelKey));
      }

      /* 顶栏：与曲库同款 .dshm-listbar（分段 tab + 幽灵风格搜索 + 当前分栏计数与轻图标动作） */
      const selectTab = (id) => {
        setAxis(id);
        if (styleActive) setStyleState(IDLE_STYLE);
      };
      const segTab = (id, labelKey, tipKey) => h('button', {
        key: id, type: 'button', role: 'tab',
        className: cx('dshm-seg-btn', !styleActive && activeAxis === id && 'dshm-seg-btn-on'),
        'aria-selected': !styleActive && activeAxis === id,
        'data-reco-tab': id,
        title: t(tipKey),
        onClick: () => selectTab(id),
      }, t(labelKey));

      const barCount = styleActive && styleState.status === 'ready'
        ? (styleState.items.length + ' ' + t('tracksUnit'))
        : !styleActive && localReady && activeAxis === 'today' && today.length
          ? (today.length + ' ' + t('tracksUnit'))
          : !styleActive && localReady && activeAxis === 'new' && fresh.length
            ? (fresh.length + ' ' + t('tracksUnit'))
            : !styleActive && localReady && activeAxis === 'artist' && artists.length
              ? (artists.length + ' ' + t('artistsUnit'))
              : null;

      const showLocalTools = !styleActive && activeAxis !== 'platform';
      const recoBar = h('div', { className: 'dshm-listbar' },
        h('div', { className: 'dshm-seg', role: 'tablist', 'aria-label': t('tabReco') },
          segTab('today', 'recoTabToday', 'colToday'),
          segTab('new', 'recoTabNew', 'colNew'),
          segTab('artist', 'recoTabArtist', 'colArtist'),
          hasPlatforms ? segTab('platform', 'recoTabPlatform', 'colPlatform') : null),
        h('label', { className: 'dshm-search' },
          h(IconSearch, { size: 15 }),
          h('input', {
            type: 'search', value: styleQ, placeholder: t('stylePlaceholder'),
            'aria-label': t('styleBtn'),
            onChange: (e) => setStyleQ(e.target.value),
            onKeyDown: (e) => {
              if (e.key === 'Enter') runStyle();
              else if (e.key === 'Escape') {
                if (styleQ) { e.preventDefault(); setStyleQ(''); }
                else if (styleActive) { e.preventDefault(); setStyleState(IDLE_STYLE); }
              }
            },
          })),
        styleQ.trim()
          ? h('button', {
              type: 'button', className: 'dshm-chipbtn dshm-listbar-quiet',
              disabled: styleState.status === 'loading', onClick: runStyle,
            }, t('styleBtn'))
          : null,
        barCount ? h('span', { className: 'dshm-count dshm-listbar-count' }, barCount) : null,
        styleActive && styleState.status === 'ready' && styleState.items.length
          ? playAllBtn(styleState.items)
          : null,
        showLocalTools && localReady && activeAxis === 'today' ? playAllBtn(today) : null,
        showLocalTools && localReady && activeAxis === 'new' ? playAllBtn(fresh) : null,
        /* 四十二期：盲盒开关——今天这批里有「意外之喜」位才出现；关掉就原样显示歌名 */
        showLocalTools && localReady && today.some((it) => whyOf(it).kind === 'surprise')
          ? h('button', {
              type: 'button', className: cx('dshm-chipbtn dshm-blind-toggle', blind.enabled && 'dshm-blind-on'),
              'aria-pressed': blind.enabled ? 'true' : 'false', 'aria-label': t('blindToggleHint'), title: t('blindToggleHint'),
              'data-blind-box': blind.enabled ? 'on' : 'off',
              onClick: () => setBlind({ enabled: !blind.enabled }),
            }, t('blindBoxTag'))
          : null,
        showLocalTools && localReady ? colRefresh(activeAxis) : null,
        showLocalTools
          ? h('button', {
              type: 'button', className: 'dshm-chipbtn dshm-chipbtn-icon dshm-reco-regen',
              disabled: s.status === 'generating',
              title: t('recoRegenerate'), 'aria-label': t('recoRegenerate'),
              onClick: () => reco.generate(),
            }, h(IconSparkles, { size: 15 }))
          : null);

      let pageBody = null;
      if (styleActive) {
        pageBody = styleState.status === 'loading'
          ? h('div', { className: 'dshm-state' },
              h('div', { className: 'dshm-state-icon' }, h(IconSparkles, { size: 30, className: 'dshm-state-spin' })),
              h('div', { className: 'dshm-state-title' }, t('styleLoading')))
          : styleState.status === 'error'
            ? h(EmptyState, { icon: h(IconAlert, { size: 30 }), tone: 'error', title: t('styleError'), body: styleState.error || '' },
                h('button', { type: 'button', className: 'dshm-chipbtn', onClick: runStyle }, t('lyricsRetry')))
            : h('div', { className: 'dshm-flow' },
                h('div', { className: 'dshm-acard-meta' },
                  h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => setStyleState(IDLE_STYLE) }, t('backToReco')),
                  styleState.interpretedTags.length
                    ? h('span', null, t('interpretedAs') + '：'
                      + (styleState.matchedTerms && styleState.matchedTerms.length
                        ? styleState.matchedTerms.join('、') + ' → '
                        : '')
                      + styleState.interpretedTags.join(' / '))
                    : null,
                  styleState.message
                    ? h('span', { className: 'dshm-sim-chip-reason' }, styleState.message)
                    : null),
                h('section', { className: 'dshm-sec', key: 'style' },
                  SecHead({ icon: IconSparkles, title: styleState.q || t('styleBtn'), count: styleState.items.length + ' ' + t('tracksUnit') }),
                  styleState.items.length
                    ? wallOf(styleState.items)
                    : h('div', { className: 'dshm-lyrics-hint' }, t('styleEmpty'))));
      } else if (activeAxis === 'platform' && hasPlatforms) {
        /* 平台推荐独立于本地推荐状态：即使本地处于冷启动 / 生成中 / 失败，切到「平台」也能直接收听。 */
        pageBody = h('div', { className: 'dshm-flow' },
          h(PlatformRecoSection, {
            key: 'platform-reco', t, platformReco, usePlatformReco, player, usePlayer, likes, useLikes, useLibrary, download, useDownload, useIngest,
            openArtistPage, openSettings, openOnlinePlaylist,
          }));
      } else if (s.status === 'generating') {
        pageBody = h('div', { className: 'dshm-flow', role: 'status', 'aria-live': 'polite' },
          h('div', { className: 'dshm-gen-head' }, h('span', { className: 'dshm-spin', 'aria-hidden': true }), h('span', null, t('recoGenerating'))),
          activeAxis === 'today' ? h('div', { className: 'dshm-skel-hero', 'aria-hidden': true }) : null,
          h('div', { className: 'dshm-wall dshm-skel', 'aria-hidden': true },
            Array.from({ length: 10 }, (_, i) => h('div', { key: i, className: 'dshm-skel-tile' },
              h('div', { className: 'dshm-skel-box', style: { width: '100%', aspectRatio: '1' } }),
              h('div', { className: 'dshm-skel-box', style: { height: 12, width: (50 + ((i * 17) % 40)) + '%' } }),
              h('div', { className: 'dshm-skel-box', style: { height: 9, width: (30 + ((i * 11) % 30)) + '%' } })))));
      } else if (s.status === 'error') {
        pageBody = h(EmptyState, {
          icon: h(IconAlert, { size: 30 }), tone: 'error',
          title: t('recoError'), body: s.error || '',
        }, h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => reco.generate() }, t('lyricsRetry')));
      } else if (!localReady) {
        pageBody = h(EmptyState, {
          icon: h(PluginLogo, { size: 44, alt: '' }),
          title: coldStart ? t('recoColdTitle') : t('recoEmptyTitle'),
          body: coldStart ? t('recoColdBody') : t('recoEmptyBody'),
        }, h('button', { type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary', onClick: () => reco.generate() },
          h(IconSparkles, { size: 14 }), t('recoGenerate')));
      } else {
        const dateLabel = s.generatedAt ? new Date(s.generatedAt).toLocaleDateString(undefined, { month: 'long', day: 'numeric' }) : '';
        const exploreTag = (it) => { const w = whyOf(it); return w.kind === 'explore' ? w.tag : null; };
        const wallItems = useHero ? today.filter((it) => it !== heroPick) : today;

        let tabContent = null;
        if (activeAxis === 'today') {
          tabContent = today.length
            ? h('section', { className: 'dshm-sec', key: 'today', 'data-axis': 'today' },
                h('div', { className: 'dshm-flow' },
                  useHero
                    ? h(RecoHero, {
                        key: 'hero', t, item: heroPick, dateLabel,
                        onPlay: (it) => playListFrom(today, it),
                        onToggle: () => player.toggle(),
                        isCurrent: isCur(heroPick), playing, busy: heroWarm, mystery: mysteryOf(heroPick),
                      })
                    : null,
                  wallItems.length ? wallOf(wallItems, today, exploreTag) : null))
            : h(EmptyState, { icon: h(IconSparkles, { size: 28 }), title: t('recoSectionEmpty') }, refreshCta('today', 'recoRefresh'));
        } else if (activeAxis === 'new') {
          tabContent = fresh.length
            ? h('section', { className: 'dshm-sec', key: 'new', 'data-axis': 'new' },
                h('div', { className: 'dshm-flow' }, wallOf(fresh)))
            : h(EmptyState, { icon: h(IconDisc, { size: 28 }), title: t('recoSectionEmpty') }, refreshCta('new', 'recoRefresh'));
        } else {
          tabContent = artists.length
            ? h('section', { className: 'dshm-sec', key: 'artist', 'data-axis': 'artist' },
                h('div', { className: 'dshm-flow' },
                  h('div', { className: 'dshm-ava-grid', role: 'list' }, artists.map((a, i) => h(ArtistCard, { key: a.name || i, a, onOpen: openArtistPage, t })))))
            : h(EmptyState, { icon: h(IconNote, { size: 28 }), title: t('recoSectionEmpty') }, refreshCta('artist', 'recoRefresh'));
        }

        pageBody = h(React.Fragment, null,
          s.bootstrapNote
            ? h('div', { className: 'dshm-explore-note', role: 'note', style: { margin: '0 0 12px' } },
                h(IconSparkles, { size: 13 }),
                h('span', { className: 'dshm-explore-chip' }, t('exploreChip')),
                h('span', null, s.bootstrapNote))
            : null,
          s.refreshError
            ? h('div', { className: 'dshm-explore-note dshm-refresh-note', role: 'alert', style: { margin: '0 0 12px' } },
                h(IconAlert, { size: 13 }),
                h('span', null, s.refreshBusy ? t('recoRefreshBusy') : s.refreshError))
            : null,
          colRefreshBanner(activeAxis),
          tabContent);
      }

      return h(React.Fragment, null,
        recoBar,
        notice ? h('div', { className: 'dshm-mode-hint', style: { margin: '0 20px 6px', textAlign: 'right' }, role: 'status' }, notice) : null,
        h('div', { className: 'dshm-reco-page' }, pageBody));
    }

    /* Shared artist profile block (intro / news / trivia / similar), reused by
     * the S2 drawer and the V3 full artist page. */
    function ArtistProfileSections({ t, data, onOpenArtist, artistImages, useArtistImages }) {
      if (!data) return null;
      const items = (list) => (list && list.length ? list : null);
      return h(React.Fragment, null,
        data.intro && data.intro.text
          ? h('section', { className: 'dshm-asec' },
              h('div', { className: 'dshm-asec-title' }, h(IconNote, { size: 13 }), t('artistIntro')),
              h('div', { className: 'dshm-acard' },
                h('div', { className: 'dshm-acard-text' }, data.intro.text),
                h(CiteMeta, { item: data.intro, t })))
          : null,
        h('section', { className: 'dshm-asec' },
          h('div', { className: 'dshm-asec-title' }, h(IconSparkles, { size: 13 }), t('artistNews')),
          items(data.news)
            ? data.news.map((n, i) => h('div', { className: 'dshm-acard', key: i },
                h('div', { className: 'dshm-acard-text' }, n.text),
                h(CiteMeta, { item: n, t })))
            : h('div', { className: 'dshm-lyrics-hint' }, (data && data.message) || t('noSection'))),
        h('section', { className: 'dshm-asec' },
          h('div', { className: 'dshm-asec-title' }, h(IconQueue, { size: 13 }), t('artistTrivia')),
          items(data.trivia)
            ? data.trivia.map((n, i) => h('div', { className: 'dshm-acard', key: i },
                h('div', { className: 'dshm-acard-text' }, n.text),
                h('div', { className: 'dshm-acard-meta' },
                  n.kind ? h('span', { className: 'dshm-kind-chip' }, n.kind === 'rumor' ? t('kindRumor') : t('kindFact')) : null,
                  h('span', null, (n.source || '') + (n.date ? ' · ' + n.date : '')),
                  n.url ? h('a', { href: n.url, target: '_blank', rel: 'noreferrer noopener' }, t('citeLink')) : null)))
            : h('div', { className: 'dshm-lyrics-hint' }, t('noSection'))),
        h('section', { className: 'dshm-asec' },
          h('div', { className: 'dshm-asec-title' }, h(IconDisc, { size: 13 }), t('artistSimilarArtists')),
          items(data.similarArtists)
            ? data.similarArtists.map((s, i) => h('button', {
                key: i, type: 'button', className: 'dshm-sim-chip',
                title: s.reason || '', onClick: () => onOpenArtist(s.name),
              },
                h(ArtistAvatar, { name: s.name, size: 18, service: artistImages, useArtistImages }),
                h('span', null, s.name),
                s.reason ? h('span', { className: 'dshm-sim-chip-reason' }, s.reason) : null))
            : h('div', { className: 'dshm-lyrics-hint' }, t('noSection'))),
        items(data.similarSongs)
          ? h('section', { className: 'dshm-asec' },
              h('div', { className: 'dshm-asec-title' }, h(IconPlay, { size: 13 }), t('artistSimilarSongs')),
              data.similarSongs.map((s, i) => h('div', { className: 'dshm-acard', key: i },
                h('div', { className: 'dshm-acard-text' }, (s.title || '') + (s.artist ? ' · ' + s.artist : '')),
                s.reason ? h('div', { className: 'dshm-sim-chip-reason' }, s.reason) : null,
                h(CiteMeta, { item: s, t }))))
          : null);
    }

    /* ================================================================
     * 11a2. Artist page (V3): profile + songs, play/preview + like
     * ================================================================ */
    function ArtistPageView({ t, reco, player, likes, preview, library, download, openView, openArtistPage, goBack, backLabel, artistImages, artistPage, warm, useUi, useLikes, useLibrary, usePlayer, useWarm, useArtistImages, useArtistPage, useDownload, useIngest }) {
      const name = useUi((s) => s.artistName);
      const tracks = useLibrary((st) => st.tracks);
      const currentId = usePlayer((st) => (st.track ? st.track.id : null));
      const playing = usePlayer((st) => st.playing);
      /* Loading lives in the shared session-cache service, not in this view:
       * navigating away does not abort it, reopening the same artist is instant,
       * and the panel toasts when a background load finishes. */
      const pageKey = name ? normalizeZh(name).trim() : '';
      const cachedPage = useArtistPage ? useArtistPage((snap) => snap.pages[pageKey] || null) : null;
      const pageBusy = useArtistPage ? useArtistPage((snap) => !!snap.loading[pageKey]) : false;
      const [pageError, setPageError] = useState('');
      const [notice, setNotice] = useState('');
      useEffect(() => {
        if (!name || cachedPage || !artistPage) return undefined;
        let dead = false;
        setPageError('');
        artistPage.load(name).catch((err) => { if (!dead) setPageError((err && err.message) || String(err)); });
        return () => { dead = true; };
      }, [name, cachedPage]);
      const st = { status: cachedPage ? 'ready' : (pageError ? 'error' : 'loading'), data: cachedPage, error: pageError };
      function onPlaySong(item) {
        /* 二十七期：走 warm → 右下角浮层里有「试听缓存」行（与推荐页同一套反馈） */
        playSong(item, player, tracks, preview, setNotice, t, warm);
      }
      function onQueueSong(item, where) {
        queueSong(item, where, player, tracks, warm, setNotice, t);
      }
      function isCur(item) {
        const lc = (item.trackId && tracks.find((tr) => tr.id === item.trackId))
          || tracks.find((tr) => normalizeZh(tr.artist) === normalizeZh(item.artist) && normalizeZh(tr.title) === normalizeZh(item.title));
        return lc ? currentId === lc.id : currentId === ('preview:' + likeKey(item));
      }
      const data = st.data || {};
      const profile = data.profile || null;
      /* 横幅用专用 bannerUrl（适中尺寸，避免 10MB 原图白屏），头像用缩略图；
       * 兼容顶层字段与 profile 内嵌两种形态。 */
      const heroImg = data.bannerUrl || data.imageUrl || (profile && profile.imageUrl) || null;
      const thumbImg = data.thumbnailUrl || (profile && (profile.imageUrl || profile.thumbnailUrl)) || heroImg;
      const songs = data.songs || [];
      const ready = st.status === 'ready';
      /* Row click queues the whole artist song list and jumps to that song. */
      function findLocalSong(it) {
        return (it.trackId && tracks.find((tr) => tr.id === it.trackId))
          || tracks.find((tr) => normalizeZh(tr.artist) === normalizeZh(it.artist) && normalizeZh(tr.title) === normalizeZh(it.title));
      }
      function playListFrom(list, item) {
        if (item && !findLocalSong(item)) {
          onPlaySong(item);
          return;
        }
        const localTracks = [];
        let at = 0;
        for (const it of list) {
          const lc = findLocalSong(it);
          if (!lc || localTracks.some((tr) => tr.id === lc.id)) continue;
          if (it === item) at = localTracks.length;
          localTracks.push(lc);
        }
        if (localTracks.length) player.playTracks(localTracks, at);
        else if (list.length) onPlaySong(item || list[0]);
      }
      return h('div', { className: 'dshm-apage' },
        h('div', { className: 'dshm-toolbar dshm-toolbar-flat' },
          h('button', { type: 'button', className: 'dshm-chipbtn dshm-apage-back', onClick: () => (goBack ? goBack() : openView('reco')) }, h(IconChevronUp, { size: 14, style: { transform: 'rotate(-90deg)' } }), backLabel ? backLabel(t) : t('artistPageBack')),
          notice ? h('span', { className: 'dshm-mode-hint', style: { marginLeft: '8px' } }, notice) : null,
          library && ready ? h('button', {
            type: 'button', className: 'dshm-chipbtn', disabled: !songs.length,
            style: { marginLeft: 'auto' },
            title: t('playList'),
            onClick: () => playListFrom(songs, null),
          }, h(IconPlay, { size: 12 }), t('playList')) : null),
        st.status === 'loading'
          ? h('div', { className: 'dshm-state' },
              h('div', { className: 'dshm-state-icon' }, h(IconNote, { size: 30 })),
              h('div', { className: 'dshm-state-title' }, t('artistLoading')))
          : st.status === 'error'
            ? h(EmptyState, { icon: h(IconAlert, { size: 30 }), tone: 'error', title: t('artistError'), body: st.error || '' })
            : h(React.Fragment, null,
                h('div', { className: 'dshm-apage-banner', 'aria-hidden': true },
                  heroImg
                    ? h('img', {
                        src: imgUrl(heroImg), alt: '', loading: 'lazy', draggable: false,
                        onError: (e) => { e.currentTarget.style.display = 'none'; },
                      })
                    : null,
                  h('div', { className: 'dshm-apage-banner-mask' }),
                  h(IconNote, { size: 28 })),
                h('div', { className: 'dshm-apage-hero' },
                  h('div', { className: 'dshm-apage-ava-wrap', 'aria-hidden': true },
                    h(Thumb, { src: thumbImg, size: 96, round: true, glyph: IconNote })),
                  h('div', { style: { minWidth: 0 } },
                    h('h2', { className: 'dshm-apage-name dshm-ellipsis' }, name || ''),
                    h('div', { className: 'dshm-count' }, songs.length + ' ' + t('artistSongs')))),
                profile
                  ? h(ArtistProfileSections, { t, data: profile, onOpenArtist: openArtistPage, artistImages, useArtistImages })
                  : null,
                h('section', { className: 'dshm-asec', style: { marginTop: '18px' } },
                  h('div', { className: 'dshm-asec-title' }, h(IconPlay, { size: 13 }), t('artistSongs')),
                  songs.length === 0
                    ? h('div', { className: 'dshm-lyrics-hint' }, t('artistNoSongs'))
                    /* 三十二期：歌曲从文字行改成封面墙（与推荐页同一套 tile：点一下从这首起播、缓存中转圈、失败 ⚠） */
                    : h(SongWall, {
                      items: songs, t, likes, useLikes, useLibrary, download, useDownload, useIngest, localBadge: true, warm, useWarm, playing,
                      isCurrent: (item) => isCur(item),
                      onPlay: (it) => playListFrom(songs, it),
                      onToggle: () => player.toggle(),
                      onOpenArtist: openArtistPage,
                      onQueue: onQueueSong,
                    }))));
    }

    /* ================================================================
     * 11b. Spotify sync panel (S3): trigger + result chips
     * ================================================================ */
    /* bare：设置页卡片里已有平台标题，不再重复一行“同步 Spotify” */
    function SyncPanel({ t, sync, useSync, bare }) {
      const s = useSync((st) => st);
      if (s.phase === 'idle' && !s.result && !s.error) return null;
      const r = s.result || {};
      const chips = [
        ['syncCloud', r.cloud], ['syncAdded', r.added], ['syncRemoved', r.removed],
        ['syncOk', r.ok], ['syncFail', r.fail], ['syncMissing', r.missing],
      ];
      const problems = (s.tracks || []).filter((tr) => tr && (tr.status === 'fail' || tr.status === 'missing'));
      return h('div', { className: cx('dshm-sync', bare && 'dshm-sync-bare'), role: 'status' },
        bare
          ? (s.phase === 'running' ? h('div', { className: 'dshm-imp-hint' }, t('syncing')) : null)
          : h('div', { className: 'dshm-asec-title' }, h(IconRefresh, { size: 13, className: s.phase === 'running' ? 'dshm-spin' : undefined }),
            s.phase === 'running' ? t('syncing') : s.phase === 'error' ? t('syncError') : t('syncBtn')),
        s.error ? h('div', { className: 'dshm-errorline', role: 'alert' }, h(IconAlert, { size: 14 }), s.error) : null,
        s.phase !== 'running' && s.result
          ? h('div', { className: 'dshm-sync-chips' },
              chips.map(([key, value]) => h('span', { className: 'dshm-sync-chip', key },
                t(key) + ' ' + (value == null ? '—' : value))))
          : null,
        problems.length
          ? h('div', { className: 'dshm-sync-detail' },
              problems.slice(0, 8).map((tr, i) => h('div', { key: i },
                (tr.status === 'fail' ? '✕ ' : '⚠ ') + (tr.artist || '') + ' - ' + (tr.title || '') + (tr.note ? '（' + tr.note + '）' : ''))),
              problems.length > 8 ? h('div', null, '… +' + (problems.length - 8)) : null)
          : null);
    }

    /* ================================================================
     * 11b-2. 喜欢列表同步卡片（设置页）：网易云扫码 / QQ 音乐 Cookie → 只读导入「我喜欢」
     *      二维码由本地 qrEncode 生成，以 SVG 渲染（静区 4 模块，crispEdges）。
     * ================================================================ */
    /* 上次同步时间：本地区域短格式，跨年才带年份（zh → 2025/12/31 23:59） */
    function formatSyncTime(ts) {
      const d = new Date(ts);
      if (!(d instanceof Date) || Number.isNaN(d.getTime())) return '';
      const sameYear = d.getFullYear() === new Date().getFullYear();
      return d.toLocaleString(undefined, Object.assign(
        sameYear ? {} : { year: 'numeric' },
        { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' },
      ));
    }

    function QrSvg({ matrix, size = 196, label }) {
      if (!matrix) return null;
      const n = matrix.size;
      /* 静区：viewBox 从 -quiet 起、宽 n + 2·quiet，模块放在 0..n，四周各留 quiet 格，二维码在白底框里居中。
         （之前模块又加了 quiet 偏移 → 左/上留 8 格、右/下 0 格，二维码偏到右下角） */
      const quiet = 4;
      const cells = [];
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          if (matrix.modules[y * n + x]) cells.push(h('rect', { key: y + ':' + x, x, y, width: 1, height: 1 }));
        }
      }
      return h('svg', {
        className: 'dshm-qr', viewBox: '-' + quiet + ' -' + quiet + ' ' + (n + 2 * quiet) + ' ' + (n + 2 * quiet),
        width: size, height: size, shapeRendering: 'crispEdges', role: 'img', 'aria-label': label,
      },
        h('rect', { x: -quiet, y: -quiet, width: n + 2 * quiet, height: n + 2 * quiet, fill: '#fff' }),
        h('g', { fill: '#000' }, cells));
    }
    /* 二维码区（网易云 / QQ / 汽水共用）：图（矩阵 → SVG；主机没解出矩阵或下发的是 PNG 就走 .dshm-qr-img-wrap 白底静区）+ 状态与「重新生成」。
       默认图在左、说明在右；stacked（汽水）改成图在上、说明在下，并把图放大到 size——passport 的码密，手机要每格 ≥4px 才扫得动 */
    function QrBox({ t, s, provider, likedSync, hint, size = 196, stacked = false }) {
      const qr = s.qr && s.qr.provider === provider ? s.qr : null;
      const alive = !!qr && (s.qrPhase === 'waiting' || s.qrPhase === 'confirmed');
      const loading = s.qrPhase === 'loading' || (s.qrPhase === 'idle' && !s.loaded);
      const text = {
        loading: t('importQrLoading'), waiting: t('importQrWaiting'), confirmed: t('importQrConfirmed'),
        done: t('importQrDone'), expired: s.qrMessage ? `${t('importQrExpired')}（${s.qrMessage}）` : t('importQrExpired'),
        error: s.qrMessage || t('importQrExpired'),
      }[s.qrPhase] || '';
      const boxStyle = size === 196 ? undefined : { width: size + 'px', height: size + 'px' };
      return h('div', { className: 'dshm-imp-qr' + (stacked ? ' dshm-imp-qr-stacked' : '') },
        h('div', { className: 'dshm-imp-qr-box', style: boxStyle },
          loading
            ? h(IconRefresh, { size: 24, className: 'dshm-spin' })
            : alive
              ? (qr.matrix
                ? h(QrSvg, { matrix: qr.matrix, size, label: t('importQrWaiting') })
                : h('div', { className: 'dshm-qr-img-wrap' },
                  h('img', { className: 'dshm-qr dshm-qr-img', src: qr.png, alt: t('importQrWaiting') })))
              : h('div', { className: 'dshm-imp-qr-fallback' }, h(IconAlert, { size: 22 }), h('div', null, text),
                (s.qrPhase === 'expired' || s.qrPhase === 'error') && s.qrMessage
                  ? h('p', { className: 'dshm-imp-hint dshm-imp-hint-more' }, t('importQrReportHint'))
                  : null)),
        h('div', { className: 'dshm-imp-qr-side' },
          h('p', { className: 'dshm-imp-hint' }, hint),
          h('div', { className: 'dshm-imp-step', role: 'status' }, text),
          h('div', null, h('button', {
            type: 'button', className: 'dshm-chipbtn', disabled: s.qrPhase === 'loading', onClick: () => likedSync.startQr(provider),
          }, h(IconRefresh, { size: 13 }), t('importQrRegenerate')))));
    }

