    function Slider({ value, onChange, label, disabled, className }) {
      const ref = useRef(null);
      const [drag, setDrag] = useState(null);
      const v = Math.min(1, Math.max(0, drag == null ? (value || 0) : drag));
      const fromEvent = (e) => {
        const el = ref.current;
        if (!el) return 0;
        const r = el.getBoundingClientRect();
        return r.width > 0 ? Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) : 0;
      };
      return h('div', {
        ref,
        className: cx('dshm-slider', drag != null && 'dshm-slider-drag', disabled && 'dshm-slider-disabled', className),
        role: 'slider', tabIndex: disabled ? -1 : 0,
        'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100,
        'aria-valuenow': Math.round(v * 100), 'aria-disabled': disabled || undefined,
        onPointerDown: (e) => {
          if (disabled) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const f = fromEvent(e); setDrag(f); onChange(f);
        },
        onPointerMove: (e) => {
          if (disabled || drag == null) return;
          const f = fromEvent(e); setDrag(f); onChange(f);
        },
        onPointerUp: () => { if (drag != null) setDrag(null); },
        onPointerCancel: () => { if (drag != null) setDrag(null); },
        onKeyDown: (e) => {
          if (disabled) return;
          const step = 0.05;
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { onChange(Math.min(1, (value || 0) + step)); e.preventDefault(); }
          else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { onChange(Math.max(0, (value || 0) - step)); e.preventDefault(); }
          else if (e.key === 'Home') { onChange(0); e.preventDefault(); }
          else if (e.key === 'End') { onChange(1); e.preventDefault(); }
        },
      }, h('div', { className: 'dshm-slider-track' },
        h('div', { className: 'dshm-slider-fill', style: { width: (v * 100) + '%' } }),
        h('div', { className: 'dshm-slider-thumb', style: { left: (v * 100) + '%' } })));
    }

    function EmptyState({ icon, title, body, tone, children }) {
      return h('div', { className: 'dshm-state' },
        h('div', { className: cx('dshm-state-icon', tone === 'error' && 'dshm-state-error') }, icon),
        h('div', { className: cx('dshm-state-title', tone === 'error' && 'dshm-state-error') }, title),
        body ? h('div', { className: 'dshm-state-body' }, body) : null,
        children);
    }

    function SkeletonRows() {
      const rows = [];
      for (let i = 0; i < 9; i++) {
        rows.push(h('div', { key: i, className: 'dshm-skel-row' },
          h('div', { className: 'dshm-skel-box', style: { width: 40, height: 40 } }),
          h('div', { style: { flex: 1, display: 'flex', flexDirection: 'column', gap: 6 } },
            h('div', { className: 'dshm-skel-box', style: { height: 12, width: (38 + ((i * 17) % 40)) + '%' } }),
            h('div', { className: 'dshm-skel-box', style: { height: 9, width: (22 + ((i * 11) % 26)) + '%' } }))));
      }
      return h('div', { className: 'dshm-skel', 'aria-hidden': true }, rows);
    }

    /* 来源小标文案。注意：收藏列表（likes）里的曲目 `source` 不是字符串，而是后台音源
     * 扫描记录对象 { status, checkedAt, query, level, hit, candidates, v }——以前这里原样
     * `return source || ''`，把对象直接塞进 <span> 当文本渲染，React 抛 #31
     * "Objects are not valid as a React child"，整个 main 面板被壳层 SlotErrorBoundary
     * 兜成空白并永久 abdicate（0.8.13 首页「播放」把收藏曲目送进播放器后，一点「正在播放」
     * 就触发）。这里必须是全函数：任何输入都只返回字符串。 */
    function sourceLabel(source, t) {
      if (source && typeof source === 'object') return t('sourceSpotify');
      if (source === 'spotify-liked') return t('sourceSpotify');
      if (source === 'dsh-music') return t('sourceDsh');
      if (source === 'apple-music') return t('sourceApple');
      return typeof source === 'string' ? source : '';
    }

    /* 「正在播放」来源小标：来源文案 + 导入来源（网易云 / QQ 音乐）用「 · » 串起来，永远返回字符串 */
    function nowSourceLabel(track, t) {
      const names = [];
      if (track) {
        const own = sourceLabel(track.source, t);
        if (own) names.push(own);
        const sources = track.sources && typeof track.sources === 'object' ? track.sources : null;
        if (sources) {
          for (const p of Object.keys(sources)) {
            const label = p === 'netease' ? t('srcNetease') : p === 'qq' ? t('srcQq') : p === 'qishui' ? t('srcQishui') : String(p);
            if (label && !names.includes(label)) names.push(label);
          }
        }
      }
      return names.join(' · ');
    }

    function LikeButton({ t, item, likes, useLikes, size = 15, className }) {
      const liked = useLikes((st) => !!st.keys[likeKey(item)]);
      return h('button', {
        type: 'button',
        className: cx('dshm-like-btn', liked && 'dshm-like-btn-on', className),
        'aria-label': liked ? t('unlikeBtn') : t('likeBtn'),
        'aria-pressed': !!liked,
        title: liked ? t('likedBtn') : t('likeBtn'),
        onClick: (e) => { e.stopPropagation(); likes.toggle(item, !liked); },
      }, h(IconHeart, { size, style: liked ? { fill: 'currentColor' } : undefined }));
    }

    function DislikeButton({ t, item, likes, useLikes, size = 15, className }) {
      const disliked = useLikes((st) => !!((st.dislikes || {})[likeKey(item)]));
      return h('button', {
        type: 'button',
        className: cx('dshm-like-btn', 'dshm-dislike-btn', disliked && 'dshm-dislike-btn-on', className),
        'aria-label': disliked ? t('undislikeBtn') : t('dislikeBtn'),
        'aria-pressed': !!disliked,
        title: disliked ? t('undislikedBtn') : t('dislikeBtn'),
        onClick: (e) => { e.stopPropagation(); likes.setDislike(item, !disliked); },
      }, h(IconThumbDown, { size, style: disliked ? { fill: 'currentColor' } : undefined }));
    }

    /* 「这首歌是否已在本地下载」：优先查曲库（精确 + 宽松 key，哪怕没点 ♥ 也能认出来），再兜底喜欢表 inLibrary。 */
    function localStateOf(likesStore, item, tracks) {
      const keys = likesStore && likesStore.keys && typeof likesStore.keys === 'object' ? likesStore.keys : {};
      const rec = item ? keys[likeKey(item)] : null;
      const inLibrary = isDownloadedTrack(tracks, keys, item);
      return { known: !!rec, liked: !!rec, inLibrary };
    }
    /* 全站统一的「本地已下载 / 一键下载到本地」状态钮：
     * - 已下载到本地：柔和绿 ✓（showText 时带「已下载」）；
     * - 未下载：可点击 ⬇（showText 时带「下载到本地」），点一下即走核实 → 下载管线，
     *   实时联动核实转圈 / 排队位次 / 下载进度环 / 失败重试 / 完成后翻绿 ✓。 */
    function LocalBadge({ t, item, likes, useLikes, useLibrary, download, useDownload, useIngest, showText, size = 12, className }) {
      const tracks = useLibrary ? useLibrary((st) => st.tracks || []) : null;
      const likesKeys = useLikes ? useLikes((st) => st.keys || {}) : null;
      const dlSt = useDownload ? useDownload((st) => st) : null;
      const ingSt = useIngest ? useIngest((st) => st) : null;
      if (!item) return null;
      const inLibrary = isDownloadedTrack(tracks, likesKeys, item);
      if (inLibrary) {
        return h('span', {
          className: cx('dshm-localbadge', 'dshm-localbadge-in', showText && 'dshm-localbadge-pill', className),
          title: t('localBadgeInTitle'),
          role: 'img', 'aria-label': t('localBadgeIn'),
        }, h(IconCheck, { size }), showText ? h('span', null, t('localBadgeIn')) : null);
      }
      const key = item.key || likeKey(item);
      const live = dlSt ? buildAddStates({ dl: dlSt, ing: ingSt, matching: dlSt.matching }).get(key) : null;
      const st = live && live.state ? live.state : 'idle';
      const busy = st === 'checking' || st === 'queued' || st === 'downloading' || st === 'done';
      const label = st === 'checking' ? t('addChecking')
        : st === 'queued' ? fmt(t('addQueued'), { n: live.position || 1 })
          : st === 'downloading'
            ? (live.stage === 'searching' ? t('addSearching')
              : live.stage === 'muxing' ? t('addMuxing')
                : fmt(t('addDownloading'), { pct: Number.isFinite(live.progress) ? live.progress : 0 }))
            : st === 'failed' ? fmt(t('addFailed'), { note: live.note || t('downloadFail') })
              : st === 'mismatch' ? t('addMismatch')
                : st === 'done' ? t('localBadgeIn')
                  : t('localBadgeOut');
      const title = st === 'idle' ? t('localBadgeOutTitle') : label;
      const icon = st === 'checking' ? h(IconRefresh, { size, className: 'dshm-spin' })
        : st === 'downloading' ? h(ProgressRing, { pct: live.progress, size: Math.max(12, size) })
          : st === 'done' ? h(IconCheck, { size })
            : [
              h(IconDownload, { key: 'dl', size }),
              st === 'queued' && live.position ? h('span', { key: 'pos', className: 'dshm-row-add-pos', 'aria-hidden': true }, String(live.position)) : null,
            ];
      const clsName = cx('dshm-localbadge',
        showText && 'dshm-localbadge-pill',
        st === 'done' && 'dshm-localbadge-in',
        busy && st !== 'done' && 'dshm-localbadge-busy',
        st === 'failed' && 'dshm-localbadge-fail',
        st === 'mismatch' && 'dshm-localbadge-warn',
        className);
      const canClick = !!(download && typeof download.downloadTrack === 'function');
      if (!canClick) {
        return h('span', { className: clsName, title, role: 'img', 'aria-label': label },
          icon, showText ? h('span', null, label) : null);
      }
      return h('button', {
        type: 'button',
        className: cx(clsName, 'dshm-localbadge-btn'),
        disabled: busy,
        'aria-busy': busy || undefined,
        'aria-label': label,
        title,
        onClick: (e) => { e.stopPropagation(); download.downloadTrack(item, { front: true }); },
      }, icon, showText ? h('span', null, label) : null);
    }

    /* 十九期：行级动态状态——把四个状态源按喜欢条目 key 连起来，推出每行「入库」按钮此刻该长什么样：
     *   ingest.items（一键入库任务逐首核实）→ matching（客户端当场核实行）→ download.items（下载队列，条目带 key）。
     *   同一 key 多处出现时取最靠后的阶段（下载 > 当场核实 > 任务核实）。position = 在待下载里的位次（正在下载的那首算第 1 位）。
     * 返回 Map<key, { state, position?, progress?, stage?, note?, count? }>；state 取值见 TrackRow。 */
    function buildAddStates({ dl, ing, matching } = {}) {
      const map = new Map();
      const put = (key, st) => { if (!key) return; map.set(key, { ...(map.get(key) || {}), ...st }); };
      const dlRun = (dl && dl.runId) || null;
      for (const it of (Array.isArray(ing && ing.items) ? ing.items : [])) {
        if (!it || !it.key) continue;
        if (it.status === 'checking' || it.status === 'verifying') put(it.key, { state: 'checking' });
        /* 「已交给下载」只在那一批下载还在跑时算数：下载批次结束 / 被停止后，行态交还给下载结果或回到基本态 */
        else if (it.status === 'queued' && dlRun && it.runId === dlRun) put(it.key, { state: 'queued' });
        else if (it.status === 'error') put(it.key, { state: 'failed', note: it.note || null });
        else if (it.status === 'none' && (it.candidates || 0) > 0) put(it.key, { state: 'candidates', count: it.candidates || 0, note: null });
      }
      for (const r of (Array.isArray(matching) ? matching : [])) {
        if (!r || !r.key || r.status !== 'checking') continue;
        put(r.key, { state: 'checking' });
      }
      const items = Array.isArray(dl && dl.items) ? dl.items : [];
      const active = items.some((it) => it && it.status === 'downloading');
      let pendingSeen = 0;
      for (const it of items) {
        if (!it || !it.key) continue;
        if (it.status === 'pending') { pendingSeen += 1; put(it.key, { state: 'queued', position: pendingSeen + (active ? 1 : 0), note: null }); continue; }
        if (it.status === 'downloading') {
          put(it.key, { state: 'downloading', progress: Number.isFinite(it.progress) ? it.progress : null, stage: it.stage || 'downloading', note: it.note || null });
          continue;
        }
        if (it.status === 'cancelled') { map.delete(it.key); continue; } /* 用户停止的：行回到基本态，可以再点 */
        if (it.status === 'fail') { put(it.key, { state: 'failed', note: it.note || null }); continue; }
        if (it.status === 'mismatch') { put(it.key, { state: 'mismatch', note: it.note || null }); continue; }
        if (it.status === 'ok' || it.status === 'skip') put(it.key, { state: 'done', note: it.note || null });
      }
      return map;
    }

    /* 十九期：行尾「入库」的下载进度环（与图标同占 32px 槽位里的 16px；pct 为 null 时整体转圈） */
    function ProgressRing({ pct, size = 16 }) {
      const r = 6;
      const c = 2 * Math.PI * r;
      const p = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : null;
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': true, className: p === null ? 'dshm-spin' : undefined, style: { display: 'block' } },
        h('circle', { cx: 8, cy: 8, r, fill: 'none', stroke: 'currentColor', strokeOpacity: 0.25, strokeWidth: 2 }),
        p === null ? null : h('circle', { cx: 8, cy: 8, r, fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeDasharray: `${(c * p) / 100} ${c}`, transform: 'rotate(-90 8 8)' }));
    }

    /* 行的点击规则（与推荐页 SongRow 一致）：当前行 = 暂停 / 继续（onToggle 由父组件传入 player.toggle），
     * 其它行 = 从这首开始播。行尾 ▶ 对当前行常显并换成 ⏸ / ▶，这样不用 hover 整行也能一眼找到「正在播放的是哪首」。 */
    /* §3.17「在线歌单」：「歌单」页里按平台分组的一块（只读），放在本地歌单后面。哪个平台有这个能力、登没登录都按主机的声明出来；
     * 某个平台失败只坏它自己那一组（一句人话 + 重试），别的照常。一张歌单一张卡（封面墙形态 = tile），与本地歌单同一套外形；
     * 点一张 → 整页换成这张歌单的曲目（OnlinePlaylistView）。 */
    function OnlinePlaylistItem({ t, pl, provider, kindLabel, wall, onOpen }) {
      const openLabel = t('playlistOpen') + ' · ' + pl.name;
      const sub = [provider, kindLabel, fmt(t('onlinePlCount'), { n: pl.trackCount || 0 })].filter(Boolean).join(' · ');
      const coverStyle = { width: '100%', height: '100%', borderRadius: 0, border: 0, background: 'transparent' };
      const cover = pl.coverUrl
        ? h(Thumb, { src: pl.coverUrl, size: wall ? 120 : 88, glyph: IconQueue, style: coverStyle })
        : (wall ? h('span', { className: 'dshm-pltile-cover', 'aria-hidden': true }, h(IconQueue, { size: 28 })) : h(IconQueue, { size: 20 }));
      if (wall) {
        const open = (e) => { flashRow(e); onOpen(); };
        return h('div', { className: cx('dshm-song', 'dshm-pltile', 'dshm-onpl-card'), role: 'listitem' },
          /* 四十期：在线歌单与本地歌单同一套「一摞封面」外形；中心键是「打开」（不能直接播全部），
           * 与专辑 / 本地歌单的播放键同一个位置、同一套悬停显隐 */
          h('div', { className: 'dshm-pltile-art' },
            h('span', { className: 'dshm-pltile-stack', 'aria-hidden': true }),
            h('div', {
              className: 'dshm-song-cover', role: 'button', tabIndex: 0, 'aria-label': openLabel, title: openLabel + ' · ' + sub,
              onClick: open, onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(e); } },
            },
              cover,
              h('button', {
                type: 'button', className: 'dshm-song-ico dshm-pltile-play', 'aria-label': openLabel, title: openLabel,
                onClick: (e) => { e.stopPropagation(); open(e); },
              }, h(IconChevronRight, { size: 18 }))),
            pl.trackCount > 0 ? h('span', { className: 'dshm-pltile-count', 'aria-hidden': true }, pl.trackCount) : null),
          h('div', { className: 'dshm-song-text', role: 'group', 'aria-label': pl.name, onClick: open },
            h('span', { className: 'dshm-srow-title dshm-ellipsis' }, pl.name),
            h('span', { className: 'dshm-srow-sub dshm-ellipsis' }, sub)));
      }
      return h('div', { className: cx('dshm-plcard', 'dshm-onpl-card'), role: 'listitem' },
        h('button', { type: 'button', className: 'dshm-plcard-main', onClick: onOpen, title: openLabel },
          h('span', { className: 'dshm-plcard-art', 'aria-hidden': true },
            h('span', { className: 'dshm-plcard-cover' }, cover)),
          h('span', { className: 'dshm-plcard-text' },
            h('span', { className: 'dshm-plcard-title dshm-ellipsis' }, pl.name),
            h('span', { className: 'dshm-plcard-meta dshm-ellipsis' }, sub))),
        h('div', { className: 'dshm-plcard-acts' },
          h(IconButton, { label: openLabel, title: openLabel, onClick: onOpen }, h(IconChevronRight, { size: 15 }))));
    }
    function OnlinePlaylistsSection({ t, online, useOnline, wall, onOpen }) {
      const providers = (useOnline((s) => s.providers)) || {};
      const on = Object.keys(providers).sort();
      if (!on.length) return null;
      const body = on.map((p) => {
        const st = providers[p] || {};
        const name = platformName(t, p);
        if (st.state === 'idle' || st.state === 'loading') {
          return h('div', { key: p, className: 'dshm-onpl-line' }, h('span', { className: 'dshm-onpl-src' }, name), t('onlinePlLoading'));
        }
        if (st.state === 'error') {
          return h('div', { key: p, className: 'dshm-onpl-line dshm-onpl-bad', role: 'alert' },
            h('span', { className: 'dshm-onpl-src' }, name),
            h('span', { className: 'dshm-ellipsis' }, fmt(t('onlinePlFail'), { platform: name }) + (st.error ? '：' + st.error : '')),
            h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => online.load(p) }, t('retry')));
        }
        const groups = Array.isArray(st.groups) ? st.groups : [];
        if (!groups.reduce((a, g) => a + (g.items ? g.items.length : 0), 0)) {
          return h('div', { key: p, className: 'dshm-onpl-line' }, h('span', { className: 'dshm-onpl-src' }, name), fmt(t('onlinePlNone'), { platform: name }));
        }
        return groups.map((g) => h('div', { key: p + ':' + g.kind, className: 'dshm-onpl-group' },
          h('div', { className: 'dshm-onpl-row' },
            h('span', { className: 'dshm-onpl-src' }, name, groups.length > 1 ? ' · ' + t(g.kind === 'collect' ? 'onlinePlCollect' : 'onlinePlOwn') : '')),
          h('div', { className: wall ? 'dshm-wall dshm-plwall dshm-onpl-wall' : 'dshm-onpl-grid', role: 'list' },
            (g.items || []).map((pl) => h(OnlinePlaylistItem, {
              key: pl.id, t, pl, provider: name, wall,
              kindLabel: groups.length > 1 ? t(g.kind === 'collect' ? 'onlinePlCollect' : 'onlinePlOwn') : '',
              onOpen: () => onOpen(Object.assign({}, pl, { provider: p })),
            })))));
      });
      return h('div', { className: 'dshm-onpl', role: 'region', 'aria-label': t('onlinePlTitle') },
        h('div', { className: 'dshm-onpl-head' }, h(IconQueue, { size: 13 }), h('span', null, t('onlinePlTitle'))),
        body);
    }
    /* §3.17 在线歌单详情：封面 + 名字 + 播放全部（正在播这张歌单 → 暂停 / 继续）；下面是曲目行，点一行从这行起播、
     * 取流直接播（不在曲库里、不入库、不进主机队列）。一页 100 首，滚到底再取下一页。
     * 三十七期：曲目形态跟随 ListBar 的形态键（listMode）——曲目单 = 行，封面墙 = tile（与本地歌单详情同一面墙：
     * 三十九期：四页的卡片统一成收听历史那一种——同一密度、同一条四钮操作条「下一首播放 | 加入末尾 | ♥ | 👎」；
     * 在线曲目都有取流地址，永远可排队）。 */
    function OnlinePlaylistView({ t, online, useOnline, player, usePlayer, likes, useLikes, useLibrary, download, useDownload, useIngest, listMode, openArtistPage }) {
      const o = useOnline((s) => s.open);
      const currentId = usePlayer((s) => (s.track ? s.track.id : null));
      const playing = usePlayer((s) => s.playing);
      const loading = usePlayer((s) => !!s.loading);
      const libTracks = useLibrary ? useLibrary((st) => st.tracks || []) : [];
      const likesKeys = useLikes ? useLikes((st) => st.keys || {}) : {};
      if (!o) return null;
      const rawList = online.tracksOf(o);
      /* 已下载到本地的歌直接用本地音频起播（零延迟、整首、离线可播），同时保留平台标与封面兜底 */
      const list = rawList.map((tr) => {
        const lc = findLocalTrack(libTracks, tr);
        return lc && lc.audioUrl
          ? { ...lc, coverUrl: lc.coverUrl || tr.coverUrl, platformId: tr.platformId, provider: tr.provider, sources: tr.sources || lc.sources }
          : tr;
      });
      const curIn = list.some((tr) => tr.id === currentId);
      const playFrom = (i) => player.playTracks(list, i, { source: { kind: 'online', provider: o.provider, id: o.id, title: o.name } });
      /* 「这首歌在不在本地」：封面墙 tile 的 tooltip 说一句（同时每张卡和每行都有可点的 LocalBadge） */
      const localHint = (tr) => (isDownloadedTrack(libTracks, likesKeys, tr) ? t('localBadgeIn') : t('localBadgeOut'));
      const sub = platformName(t, o.provider)
        + (o.kind === 'collect' ? ' · ' + t('onlinePlCollect') : '')
        + ' · ' + fmt(t('onlinePlCount'), { n: o.trackCount || o.tracks.length });
      return h('div', { className: 'dshm-onpl-view' },
        h('div', { className: 'dshm-onpl-view-head' },
          h(IconButton, { label: t('onlinePlBack'), title: t('onlinePlBack'), onClick: () => online.close() }, h(IconChevronLeft, { size: 16 })),
          o.coverUrl ? h('img', { className: 'dshm-onpl-view-cover', src: imgUrl(o.coverUrl), alt: '' }) : h('span', { className: 'dshm-onpl-view-cover' }),
          h('div', { className: 'dshm-onpl-view-meta' },
            h('h3', { className: 'dshm-onpl-view-title dshm-ellipsis' }, o.name || t('untitled')),
            h('p', { className: 'dshm-onpl-view-sub dshm-ellipsis' }, sub)),
          o.tracks.length
            ? h('button', { type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary',
                onClick: () => (curIn ? player.toggle() : playFrom(0)) },
                h(curIn && playing ? IconPause : IconPlay, { size: 14 }), curIn ? (playing ? t('pause') : t('play')) : t('playAll'))
            : null),
        o.state === 'loading' ? h(SkeletonRows)
          : o.state === 'error'
            ? h(EmptyState, { icon: h(IconAlert, { size: 28 }), tone: 'error', title: t('onlinePlFailTracks'), body: o.error },
                h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => online.loadMore() }, t('retry')))
            : o.state === 'empty'
              ? h(EmptyState, { icon: h(IconQueue, { size: 28 }), title: t('onlinePlEmpty') })
              : listMode === 'wall'
                ? /* 封面墙形态：与曲库同一面 SongWall（同 tile / 同操作条）；在线曲目都有取流地址 → 每张卡永远可排队。 */
                  h(SongWall, {
                    className: 'dshm-wall-compact', items: list,
                    isCurrent: (tr) => currentId === tr.id, playing, t, likes, useLikes, useLibrary, download, useDownload, useIngest,
                    localBadge: true,
                    onOpenArtist: openArtistPage,
                    onPlay: (tr) => playFrom(list.findIndex((x) => x.platformId === tr.platformId)), onToggle: player.toggle,
                    onQueue: (tr2, where) => (where === 'end' ? player.queueEnd(tr2) : player.playNext(tr2)),
                    hintOf: localHint,
                  })
                : h('div', { role: 'list' },
                    o.tracks.map((tr, i) => h(TrackRow, {
                      key: String(tr.platformId), track: list[i], index: i,
                      isCurrent: currentId === list[i].id, playing, pending: currentId === list[i].id && loading && !playing,
                      onPlay: () => playFrom(i), onToggle: player.toggle, likes, useLikes, useLibrary, download, useDownload, useIngest, t,
                      onPlayNext: (tr) => player.playNext(tr),
                      onQueueEnd: (tr) => player.queueEnd(tr),
                      localBadge: true,
                    }))),
        o.busy ? h('div', { className: 'dshm-onpl-foot' }, t(o.tracks.length ? 'onlinePlLoadingMore' : 'onlinePlLoading'))
          : o.more ? h('div', { className: 'dshm-onpl-foot' },
              h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => online.loadMore() }, t('onlinePlLoadMore'))) : null);
    }

    /* 用户侧三态收口：local（本地已存）/ online（在线可播）/ unavailable（暂时放不了） */
    function trackPlayability(track) {
      if (!track || typeof track !== 'object') return 'unavailable';
      const hasAudio = !!track.audioUrl && !/^preview:/.test(String(track.id || ''));
      if (hasAudio && track.inLibrary !== false) return 'local';
      const hasSources = !!(track.sources && typeof track.sources === 'object' && Object.keys(track.sources).length > 0);
      const srcFound = !!(track.source && track.source.status === 'found' && track.source.hit);
      if (track.audioUrl || track.online || track.provider || hasSources || srcFound) return 'online';
      return 'unavailable';
    }

    function TrackRow({ track, index, isCurrent, playing, onPlay, onToggle, onReveal, onOpenArtist, likes, useLikes, useLibrary, download, useDownload, useIngest, t, muted, pending, onAdd, addSlot, add, onRemove, onPlayNext, onQueueEnd, queueCtl, localBadge, coverSize = 40 }) {
      const curCtl = isCurrent && onToggle && !pending;
      const playCur = () => { if (curCtl) onToggle(); else onPlay(track, index); };
      const playState = trackPlayability(track);
      return h('div', {
        className: cx('dshm-row', isCurrent && 'dshm-row-current', muted && 'dshm-row-off'),
        'data-dshm-track-state': playState,
        role: 'listitem',
        onClick: playCur,
      },
        h(Cover, { track, size: coverSize }),
        h('div', { className: 'dshm-row-info' },
          h('div', { className: 'dshm-row-title' },
            isCurrent ? h(EqBars, { playing }) : null,
            h('span', { className: 'dshm-ellipsis' }, track.title || t('untitled'))),
          h('div', { className: 'dshm-row-sub dshm-ellipsis' },
            onOpenArtist && track.artist
              ? h('button', {
                  type: 'button', className: 'dshm-row-sub-btn',
                  title: t('artistOpen'), 'aria-label': t('artistOpen'),
                  onClick: (e) => { e.stopPropagation(); onOpenArtist(track.artist); },
                }, track.artist)
              : (track.artist || t('unknownArtist')),
            track.album ? ' · ' + track.album : '',
            /* 三十三期：歌单详情行带一句「为什么是它」（主机 sequence.js describeCandidate 生成，≤60 字） */
            track.reason ? h('span', { className: 'dshm-row-why', title: track.reason }, ' · ' + track.reason) : null,
            track.sources
              ? h('span', { className: 'dshm-src-chips' }, Object.keys(track.sources).map((p) => {
                const label = p === 'netease' ? t('srcNetease') : p === 'qq' ? t('srcQq') : p === 'qishui' ? t('srcQishui') : p;
                return h('span', { key: p, className: 'dshm-src-chip dshm-src-' + p, title: label }, label);
              }))
              : null)),
        h('span', { className: 'dshm-row-dur' }, formatTime(track.duration)),
        h('span', { className: 'dshm-row-tail' },
        likes ? h(LikeButton, { t, item: track, likes, useLikes }) : null,
        /* 二十五期：曲库行也常驻 👎，它取代了行尾的 🗑——曲库里一键删文件太容易误触；删文件挪到设置页
         * 「已取消喜欢的歌」名单里（主动点 + 二次确认）。👎 一首已 ♥ 的歌 = 同时取消 ♥（主机记进那份名单），
         * 所以曲库里"想删的歌"先 👎，再去名单里删。👎 的开态实底 + 实心图标，点了立刻看得见。 */
        likes ? h(DislikeButton, { t, item: track, likes, useLikes }) : null,
        /* 十三期：后台扫描结果决定样式——found → 实心圆图标钮；none → 虚线淡色（点了会再找一次）；未扫描 → 普通图标。
         * 只留图标、不带文字：三态都与行尾其它图标同占 32px，♥ / 👎 / 时长各列逐行垂直对齐；
         * 已在曲库的行由 addSlot 留一个同宽空位，入库完成后列也不跳动。
         * 十九期：点了之后同一枚按钮实时变化（add 由 LibraryView 按 key 连到 matching / ingest / download 推出）——
         *   核实中（转圈）→ 排队（角标显示位次）→ 下载中（进度环 + 百分比 / 搜索中 / 封装中）→ 已入库（✓，随后整行变为曲库行）
         *   或 失败 / 时长不符（红 / 黄，悬停看原因，点了重试）；进行中禁点，连点不会重复入库。 */
        onAdd && track.inLibrary === false
          ? (() => {
            const src = track.source && typeof track.source === 'object' ? track.source : null;
            const base = src
              ? (src.status === 'found' && src.hit ? 'ready' : (Array.isArray(src.candidates) && src.candidates.length ? 'candidates' : 'none'))
              : 'unknown';
            const live = add && add.state ? add : null;
            const st = live ? live.state : base;
            const candN = (src && Array.isArray(src.candidates) ? src.candidates.length : 0) || (live && live.count) || 0;
            const busy = st === 'checking' || st === 'queued' || st === 'downloading' || st === 'done';
            const label = st === 'checking' ? t('addChecking')
              : st === 'queued' ? fmt(t('addQueued'), { n: (live.position) || 1 })
                : st === 'downloading'
                  ? (live.stage === 'searching' ? t('addSearching')
                    : live.stage === 'muxing' ? t('addMuxing')
                      : fmt(t('addDownloading'), { pct: Number.isFinite(live.progress) ? live.progress : 0 }))
                  : st === 'failed' ? fmt(t('addFailed'), { note: live.note || t('downloadFail') })
                    : st === 'mismatch' ? t('addMismatch')
                      : st === 'done' ? t('addDone')
                        : st === 'candidates' ? fmt(t('addCandidates'), { n: candN })
                          : st === 'ready' ? t('addReady')
                            : st === 'none' ? t('addNone') : t('addMissing');
            const icon = st === 'checking' ? h(IconRefresh, { size: 14, className: 'dshm-spin' })
              : st === 'downloading' ? h(ProgressRing, { pct: live.progress })
                : st === 'done' ? h(IconCheck, { size: 14 })
                  : [
                    h(IconDownload, { key: 'dl', size: 14 }),
                    st === 'queued' && live.position ? h('span', { key: 'pos', className: 'dshm-row-add-pos', 'aria-hidden': true }, String(live.position)) : null,
                  ];
            return h(IconButton, {
              key: 'add', label, disabled: busy, 'aria-busy': busy || undefined,
              className: cx('dshm-row-add',
                (st === 'ready' || st === 'done') && 'dshm-row-add-ready',
                st === 'none' && 'dshm-row-add-none',
                st === 'candidates' && 'dshm-row-add-cands',
                busy && 'dshm-row-add-busy',
                st === 'failed' && 'dshm-row-add-fail',
                st === 'mismatch' && 'dshm-row-add-warn'),
              onClick: (e) => { e.stopPropagation(); onAdd(track); },
            }, icon);
          })()
          : (addSlot
            ? h('span', { key: 'add', className: 'dshm-row-add-slot', title: t('localBadgeInTitle'), role: 'img', 'aria-label': t('localBadgeIn') }, h(IconCheck, { size: 13 }))
            : null),
        /* 在线歌单 / 平台推荐 / 队列的行：「已下载 ✓ / 下载到本地 ⬇」状态与一键下载钮 */
        localBadge ? h(LocalBadge, { key: 'local', t, item: track, likes, useLikes, useLibrary, download, useDownload, useIngest }) : null,
        /* §3.4：队列行悬停三颗（下一首播放 / 移到末尾 / 从队列移除），哪一颗不给就不出；
         * 别的列表里有可播地址的行给一颗「下一首播放」——插到正在放的那首后面 */
        queueCtl
          ? h('span', { className: 'dshm-row-actions dshm-row-queuectl', onClick: (e) => e.stopPropagation() },
              queueCtl.onNext ? h(IconButton, { key: 'next', label: t('queuePlayNext'), title: t('queuePlayNext'), onClick: (e) => { e.stopPropagation(); queueCtl.onNext(track, index); } }, h(IconPlayNext, { size: 15 })) : null,
              queueCtl.onEnd ? h(IconButton, { key: 'end', label: t('queueMoveEnd'), title: t('queueMoveEnd'), onClick: (e) => { e.stopPropagation(); queueCtl.onEnd(track, index); } }, h(IconMoveEnd, { size: 15 })) : null,
              queueCtl.onRemove ? h(IconButton, { key: 'rm', label: t('queueRemove'), title: t('queueRemove'), onClick: (e) => { e.stopPropagation(); queueCtl.onRemove(track, index); } }, h(IconClose, { size: 14 })) : null)
          : (onPlayNext || onQueueEnd) && track.audioUrl
            ? h('span', { className: 'dshm-row-actions dshm-row-queuectl', onClick: (e) => e.stopPropagation() },
                onPlayNext ? h(IconButton, { key: 'next', label: t('queuePlayNext'), title: t('queuePlayNext'), onClick: (e) => { e.stopPropagation(); onPlayNext(track); } }, h(IconPlayNext, { size: 15 })) : null,
                onQueueEnd ? h(IconButton, { key: 'end', label: t('queueAddEnd'), title: t('queueAddEnd'), onClick: (e) => { e.stopPropagation(); onQueueEnd(track); } }, h(IconMoveEnd, { size: 15 })) : null)
            : null,
        onReveal ? h('span', { className: 'dshm-row-actions', onClick: (e) => e.stopPropagation() },
          h(IconButton, { label: t('revealTrack'), onClick: (e) => { e.stopPropagation(); onReveal(track); } }, h(IconFolder, { size: 15 }))) : null,
        /* 三十四期：歌单详情行（未封卷）的「从歌单移除」——和「定位文件」一样悬停才显，不占常驻宽度 */
        onRemove ? h('span', { className: 'dshm-row-actions', onClick: (e) => e.stopPropagation() },
          h(IconButton, { label: t('playlistRemoveTrack'), title: t('playlistRemoveTrack'), onClick: (e) => { e.stopPropagation(); onRemove(track); } }, h(IconClose, { size: 14 }))) : null,
        h('button', {
          type: 'button', className: cx('dshm-row-play', pending && 'dshm-playround-busy', curCtl && 'dshm-row-play-cur'),
          'aria-label': (curCtl ? (playing ? t('pause') : t('resume')) : t('playTrack')) + ': ' + (track.title || t('untitled')),
          title: curCtl ? (playing ? t('pause') : t('resume')) : t('playTrack'),
          onClick: (e) => { e.stopPropagation(); playCur(); },
        },
          pending ? h('span', { className: 'dshm-spin' })
            : curCtl ? (playing ? h(IconPause, { size: 15 }) : h(IconPlay, { size: 15 }))
              : h(IconPlay, { size: 15 }))),
      );
    }

