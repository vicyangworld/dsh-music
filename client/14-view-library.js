    /* ================================================================
     * 9. Library view — search, grouping, play-all / shuffle
     * ================================================================ */
    /* 9a. ListBar — 曲库工具栏与「我喜欢」页头共用的那一条：
     *   [身份 leading] [搜索（占满中间，幽灵样式）] [工具 tools] [计数 count] [前置 before] [模式] [同步中…]
     *   主动作簇永远贴右缘；不折行，窄屏搜索收缩到 72px。三十五期②：工具条不再有播放键——四个 tab 的整表播放入口都在各自的页头横幅（歌曲 / 专辑 / 歌单 / 我喜欢），
     *   单首播放在封面正中的键；以前歌曲 tab 右端那枚「播放全部」其实是随机起播（player.playAll），和横幅的「随机播放」是同一件事。
     *   两页只差插槽：喜欢页给 leading（返回 + 标题 + 首数）与 before（入库 N 首）；曲库页给 tools（分组下拉）。
     *   上一首 / 下一首不在这里：迷你条常驻已有走带，列表头再放一组只是重复（Apple Music / Spotify 的列表头也都不放）。 */
    function ListModeToggle({ t, listMode, onToggle, compact }) {
      const next = listMode === 'wall' ? 'list' : 'wall';
      const label = t(listMode === 'wall' ? 'listModeList' : 'listModeWall');
      return h('button', {
        type: 'button',
        className: cx('dshm-chipbtn dshm-chipbtn-icon dshm-listmode', compact && 'dshm-listmode-compact'),
        title: label + ' · ' + t('listModeToggle'),
        'aria-label': label,
        onClick: () => onToggle(next),
      }, h(listMode === 'wall' ? IconList : IconGrid, { size: compact ? 13 : 15 }));
    }
    function ListBar({ t, query, setQuery, searchRef, leading, tools, count, before, mode, player, syncRunning, onSyncClick, listMode, onToggleListMode, now }) {
      return h('div', { className: 'dshm-listbar' },
        leading || null,
        h('label', { className: 'dshm-search' },
          h(IconSearch, { size: 15 }),
          h('input', {
            type: 'search', value: query, placeholder: t('searchPlaceholder'), ref: searchRef,
            'aria-label': t('searchPlaceholder'),
            onChange: (e) => setQuery(e.target.value),
            onKeyDown: (e) => { if (e.key === 'Escape' && query) { e.preventDefault(); setQuery(''); } },
          })),
        /* 三十二期：曲目单 / 封面墙形态切换（曲库页与「我喜欢」页都有；记住上次的选择） */
        listMode ? h(ListModeToggle, { t, listMode, onToggle: onToggleListMode }) : null,
        /* 四十一期：子区上报的工具条动作（歌单 tab 的「生成歌单 / 新建歌单」）——与模式键同一簇、同一套 32px 幽灵钮，贴在计数之前 */
        tools || null,
        /* 搜索时右侧给「匹配 X / 总数」；「我喜欢」页不搜索时页头已有「N 首」，不再重复 */
        count ? h('span', { className: 'dshm-count dshm-listbar-count' }, count) : null,
        before || null,
        h('button', {
          type: 'button', className: 'dshm-chipbtn dshm-chipbtn-icon dshm-mode-cycle',
          'aria-label': mode.label, title: mode.hint + ' · ' + t('modeCycleHint'),
          onClick: () => player.cycleMode(),
        }, h(mode.icon, { size: 15 })),
        /* Spotify 同步 / 喜欢列表导入都收在「设置」里；同步进行中给一枚回到设置页的状态钮 */
        syncRunning
          ? h('button', {
              type: 'button', className: 'dshm-chipbtn', title: t('settingsHint'), 'aria-label': t('syncing'),
              onClick: onSyncClick,
            }, h(IconRefresh, { size: 13, className: 'dshm-spin' }), t('syncing'))
          : null,
        /* 三十三期⑤：右端「正在播放」入口（曲库各子页共用这一个工具条；没有在播时为 null） */
        now || null);
    }
    /* 9b. LibraryView：曲库（含首页「我喜欢」卡片架 + 工具栏 + 列表）与「我喜欢」子页（页头 + 列表） */
    /* ================================================================
     * 9c. 三十三期：歌单——曲库内智能歌单（主机 playlists.js 选歌 + sequence.js 编排），这里只做表单、列表与播放
     * ================================================================ */
    /* 生成表单的选项与主机 normalizeParams 的取值范围对齐（时长 10-240 / 探索 0-0.6 / 每歌手 1-10） */
    /* 三十三期⑥：历史服务没就绪时的空事件表（稳定引用，useMemo 依赖不乱跳） */
    const NO_EVENTS = [];
    const PLAYLIST_DURATIONS = [30, 60, 90, 120];
    const PLAYLIST_LANGS = [['', 'playlistGenLangAny'], ['华语', 'playlistLangZh'], ['日语', 'playlistLangJa'], ['韩语', 'playlistLangKo'], ['欧美', 'playlistLangEn']];
    const PLAYLIST_EXPLORE = [[0, '0%'], [0.25, '25%'], [0.5, '50%']];
    const PLAYLIST_PER_ARTIST = [2, 3, 5];

    /* 生成弹窗：一句话 + 四组胶囊；Enter = 生成；Escape / 点遮罩 = 关闭（生成中不许关，避免结果回来时弹窗已没了） */
    function PlaylistGenDialog({ t, playlists, usePlaylists, onClose, onDone }) {
      const generating = usePlaylists((s) => s.generating);
      const [query, setQuery] = useState('');
      const [durationMin, setDurationMin] = useState(60);
      const [language, setLanguage] = useState('');
      const [exploreRatio, setExploreRatio] = useState(0.25);
      const [maxPerArtist, setMaxPerArtist] = useState(3);
      const [err, setErr] = useState('');
      const inputRef = useRef(null);
      useEffect(() => {
        if (inputRef.current && inputRef.current.focus) inputRef.current.focus();
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, [onClose]);
      const chip = (on, label, onClick) => h('button', {
        type: 'button', className: cx('dshm-chipbtn', on && 'dshm-chipbtn-on'), 'aria-pressed': on, disabled: generating, onClick,
      }, label);
      const field = (label, ...chips) => h('div', { className: 'dshm-plgen-field' },
        h('span', { className: 'dshm-plgen-label' }, label),
        h('div', { className: 'dshm-plgen-chips', role: 'group', 'aria-label': label }, ...chips));
      const go = async () => {
        if (generating) return;
        setErr('');
        try {
          const p = await playlists.generate({ query: query.trim(), durationMin, language, exploreRatio, maxPerArtist });
          onDone(p);
        } catch (e) {
          setErr((e && e.message) || String(e));
        }
      };
      return portalToBody(h('div', {
        className: 'dshm-modal-mask', role: 'presentation',
        onClick: (e) => { if (e.target === e.currentTarget && !generating) onClose(); },
      },
        h('div', { className: 'dshm-modal dshm-plgen', role: 'dialog', 'aria-modal': true, 'aria-label': t('playlistGenTitle') },
          h('div', { className: 'dshm-plgen-head' },
            h('h3', { className: 'dshm-modal-title' }, h(IconSparkles, { size: 14 }), ' ', t('playlistGenTitle')),
            h(IconButton, { label: t('closeNotice'), disabled: generating, onClick: onClose }, h(IconClose, { size: 14 }))),
          h('div', { className: 'dshm-modal-body' },
            h('label', { className: 'dshm-plgen-label', htmlFor: 'dshm-plgen-query' }, t('playlistGenQuery')),
            h('input', {
              id: 'dshm-plgen-query', ref: inputRef, className: 'dshm-lyricsfix-input', value: query,
              placeholder: t('playlistGenQueryPh'), maxLength: 200, disabled: generating,
              onChange: (e) => setQuery(e.target.value),
              onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } },
            }),
            h('p', { className: 'dshm-whint' }, t('playlistGenHint')),
            field(t('playlistGenDuration'), ...PLAYLIST_DURATIONS.map((m) => chip(durationMin === m, fmt(t('playlistGenMinutes'), { n: m }), () => setDurationMin(m)))),
            field(t('playlistGenLang'), ...PLAYLIST_LANGS.map(([v, key]) => chip(language === v, t(key), () => setLanguage(v)))),
            field(t('playlistGenExplore'), ...PLAYLIST_EXPLORE.map(([v, label]) => chip(exploreRatio === v, label, () => setExploreRatio(v)))),
            h('p', { className: 'dshm-whint dshm-plgen-hint' }, t('playlistGenExploreHint')),
            field(t('playlistGenPerArtist'), ...PLAYLIST_PER_ARTIST.map((n) => chip(maxPerArtist === n, String(n), () => setMaxPerArtist(n)))),
            err ? h('div', { className: 'dshm-errorline', role: 'alert' }, h(IconAlert, { size: 14 }), err) : null),
          h('div', { className: 'dshm-modal-actions' },
            h('button', { type: 'button', className: 'dshm-wbtn', disabled: generating, onClick: onClose }, t('cancelBtn')),
            h('button', {
              type: 'button', className: 'dshm-wbtn dshm-wbtn-primary', disabled: generating,
              'aria-busy': generating || undefined, onClick: go,
            }, h(IconSparkles, { size: 14, className: generating ? 'dshm-spin' : undefined }),
            generating ? t('playlistGenBusy') : t('playlistGenGo'))))));
    }


    /* v0.9.0：无后端 Mixtape 配方编解码（DSHM-MIX-v1:<base64url>） */
    function encodeMixtapeRecipe(pl) {
      const payload = {
        v: 1,
        title: String((pl && pl.title) || '').slice(0, 80),
        desc: String((pl && pl.desc) || '').slice(0, 200),
        items: ((pl && pl.items) || []).slice(0, 100).map((it) => ({
          title: it.title || '', artist: it.artist || '', album: it.album || '', durationMs: it.durationMs || 0,
        })),
      };
      const json = JSON.stringify(payload);
      const bytes = new TextEncoder().encode(json);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
      return 'DSHM-MIX-v1:' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    function decodeMixtapeRecipe(raw) {
      const s = String(raw || '').trim();
      if (!s.startsWith('DSHM-MIX-v1:')) return null;
      try {
        const b64Raw = s.slice('DSHM-MIX-v1:'.length).replace(/-/g, '+').replace(/_/g, '/');
        const b64 = b64Raw + '='.repeat((4 - (b64Raw.length % 4)) % 4);
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
        const obj = JSON.parse(new TextDecoder().decode(bytes));
        if (!obj || obj.v !== 1 || !obj.title || !Array.isArray(obj.items)) return null;
        return obj;
      } catch {
        return null;
      }
    }

    /* 三十四期：手动建单 / 导入 Mixtape 配方：起名字建空单，或粘贴 DSHM-MIX-v1 配方从本地曲库重建。 */
    function PlaylistNewDialog({ t, playlists, tracks, onClose, onDone }) {
      const [mode, setMode] = useState('manual');
      const [title, setTitle] = useState('');
      const [desc, setDesc] = useState('');
      const [recipeText, setRecipeText] = useState('');
      const [busy, setBusy] = useState(false);
      const [err, setErr] = useState('');
      const inputRef = useRef(null);
      useEffect(() => {
        if (inputRef.current && inputRef.current.focus) inputRef.current.focus();
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, [onClose]);
      const go = async () => {
        if (busy) return;
        if (mode === 'import') {
          const parsed = decodeMixtapeRecipe(recipeText);
          if (!parsed) { setErr(t('mixtapeCodeInvalid')); return; }
          setErr(''); setBusy(true);
          try {
            const lib = Array.isArray(tracks) ? tracks : [];
            const matchedIds = [];
            for (const item of parsed.items) {
              const tKey = normalizeZh(item.title);
              const aKey = normalizeZh(item.artist);
              const hit = lib.find((tr) => normalizeZh(tr.title) === tKey && (!aKey || normalizeZh(tr.artist) === aKey))
                || lib.find((tr) => normalizeZh(tr.title) === tKey);
              if (hit && hit.id && !matchedIds.includes(hit.id)) matchedIds.push(hit.id);
            }
            if (!matchedIds.length) {
              setErr(fmt(t('mixtapeImportNoMatch'), { hit: 0, total: parsed.items.length }));
              setBusy(false);
              return;
            }
            const summary = fmt(t('mixtapeImportSummary'), { hit: matchedIds.length, total: parsed.items.length });
            const created = await playlists.create(parsed.title, parsed.desc ? parsed.desc + ' · ' + summary : summary);
            const full = await playlists.addTracks(created.id, matchedIds);
            onDone(full);
          } catch (e) { setErr((e && e.message) || String(e)); setBusy(false); }
          return;
        }
        const name = title.trim();
        if (!name) { setErr(t('playlistNamePh')); return; }
        setErr('');
        setBusy(true);
        try { onDone(await playlists.create(name, desc.trim())); }
        catch (e) { setErr((e && e.message) || String(e)); setBusy(false); }
      };
      return portalToBody(h('div', {
        className: 'dshm-modal-mask', role: 'presentation',
        onClick: (e) => { if (e.target === e.currentTarget && !busy) onClose(); },
      },
        h('div', { className: 'dshm-modal dshm-plgen', role: 'dialog', 'aria-modal': true, 'aria-label': t('playlistNew') },
          h('div', { className: 'dshm-plgen-head' },
            h('h3', { className: 'dshm-modal-title' }, h(IconPlus, { size: 14 }), ' ', t('playlistNew')),
            h(IconButton, { label: t('closeNotice'), disabled: busy, onClick: onClose }, h(IconClose, { size: 14 }))),
          h('div', { className: 'dshm-modal-body' },
            h('div', { className: 'dshm-plgen-chips', style: { marginBottom: '10px' } },
              h('button', { type: 'button', className: cx('dshm-chipbtn', mode === 'manual' && 'dshm-chipbtn-on'), onClick: () => { setMode('manual'); setErr(''); } }, t('mixtapeManualTab')),
              h('button', { type: 'button', className: cx('dshm-chipbtn', mode === 'import' && 'dshm-chipbtn-on'), onClick: () => { setMode('import'); setErr(''); } }, t('mixtapeImportTab'))),
            mode === 'import'
              ? h(React.Fragment, null,
                  h('label', { className: 'dshm-plgen-label', htmlFor: 'dshm-mix-recipe' }, t('mixtapeCodeLabel')),
                  h('textarea', {
                    id: 'dshm-mix-recipe', className: 'dshm-textarea', value: recipeText, rows: 4, disabled: busy,
                    placeholder: t('mixtapeCodePh'), onChange: (e) => setRecipeText(e.target.value),
                  }))
              : h(React.Fragment, null,
                  h('label', { className: 'dshm-plgen-label', htmlFor: 'dshm-plnew-title' }, t('playlistNameLabel')),
                  h('input', {
                    id: 'dshm-plnew-title', ref: inputRef, className: 'dshm-lyricsfix-input', value: title,
                    placeholder: t('playlistNamePh'), maxLength: 60, disabled: busy, autoComplete: 'off',
                    onChange: (e) => setTitle(e.target.value),
                    onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } },
                  }),
                  h('label', { className: 'dshm-plgen-label', htmlFor: 'dshm-plnew-desc' }, t('playlistDescLabel')),
                  h('textarea', {
                    id: 'dshm-plnew-desc', className: 'dshm-textarea', value: desc, rows: 3, maxLength: 200, disabled: busy,
                    onChange: (e) => setDesc(e.target.value),
                    onKeyDown: (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); go(); } },
                  })),
            err ? h('div', { className: 'dshm-errorline', role: 'alert' }, h(IconAlert, { size: 14 }), err) : null),
          h('div', { className: 'dshm-modal-actions' },
            h('button', { type: 'button', className: 'dshm-wbtn', disabled: busy, onClick: onClose }, t('cancelBtn')),
            h('button', {
              type: 'button', className: 'dshm-wbtn dshm-wbtn-primary', disabled: busy || (mode === 'import' ? !recipeText.trim() : !title.trim()),
              'aria-busy': busy || undefined, onClick: go,
            }, h(IconPlus, { size: 14, className: busy ? 'dshm-spin' : undefined }), mode === 'import' ? t('mixtapeImportBtn') : t('playlistCreate'))))));
    }

    /* 三十四期：往歌单里加歌——曲库曲目按歌名/歌手搜（§3.12：纯字母搜索词也走汉字首字母），多选，底部「添加 N 首」。
     * 已在歌单里的行置灰并标「已在这张歌单里」；封卷的歌单不给入口（详情页不显示「添加歌曲」）。 */
    function PlaylistAddDialog({ t, tracks, playlist, playlists, onClose, onDone }) {
      const [query, setQuery] = useState('');
      const [picked, setPicked] = useState(() => new Set());
      const [busy, setBusy] = useState(false);
      const [err, setErr] = useState('');
      const inputRef = useRef(null);
      const existing = useMemo(() => new Set(((playlist && playlist.items) || []).map((it) => it.trackId).filter(Boolean)), [playlist]);
      const m = queryMatcher(query);
      const shown = useMemo(() => {
        const all = (tracks || []).filter((tr) => tr && tr.id);
        if (!m.nq) return all;
        return all.filter((tr) => m.hit(tr.title, tr.artist));
      }, [tracks, m]);
      useEffect(() => {
        if (inputRef.current && inputRef.current.focus) inputRef.current.focus();
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, [onClose]);
      const toggle = (id) => {
        if (existing.has(id) || busy) return;
        setPicked((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
      };
      const go = async () => {
        if (busy || !picked.size) return;
        setErr('');
        setBusy(true);
        try { onDone(await playlists.addTracks(playlist.id, [...picked])); }
        catch (e) { setErr((e && e.message) || String(e)); setBusy(false); }
      };
      return portalToBody(h('div', {
        className: 'dshm-modal-mask', role: 'presentation',
        onClick: (e) => { if (e.target === e.currentTarget && !busy) onClose(); },
      },
        h('div', { className: 'dshm-modal dshm-pladd', role: 'dialog', 'aria-modal': true, 'aria-label': t('playlistAddSongs') },
          h('div', { className: 'dshm-plgen-head' },
            h('h3', { className: 'dshm-modal-title' }, h(IconPlus, { size: 14 }), ' ', fmt(t('playlistAddTitle'), { title: (playlist && playlist.title) || '' })),
            h(IconButton, { label: t('closeNotice'), disabled: busy, onClick: onClose }, h(IconClose, { size: 14 }))),
          h('div', { className: 'dshm-modal-body' },
            h('label', { className: 'dshm-search' },
              h(IconSearch, { size: 15 }),
              h('input', {
                type: 'search', ref: inputRef, value: query, placeholder: t('playlistAddSearchPh'), 'aria-label': t('playlistAddSearchPh'),
                onChange: (e) => setQuery(e.target.value),
              })),
            h('div', { className: 'dshm-pladd-list', role: 'group', 'aria-label': t('playlistAddSongs') },
              shown.length
                ? shown.map((tr) => {
                    const inPl = existing.has(tr.id);
                    return h('button', {
                      key: tr.id, type: 'button', className: 'dshm-pladd-row', role: 'checkbox',
                      'aria-checked': picked.has(tr.id), disabled: inPl || busy, onClick: () => toggle(tr.id),
                    },
                      h(Cover, { track: tr, size: 32 }),
                      h('span', { className: 'dshm-pladd-info' },
                        h('span', { className: 'dshm-pladd-title dshm-ellipsis' }, tr.title || t('untitled')),
                        h('span', { className: 'dshm-pladd-sub dshm-ellipsis' }, tr.artist || t('unknownArtist'))),
                      inPl ? h('span', { className: 'dshm-pladd-in' }, t('playlistInPlaylist')) : null,
                      h('span', { className: 'dshm-pladd-dur' }, formatTime(tr.duration)),
                      h('span', { className: 'dshm-pladd-check', 'aria-hidden': true }, h(IconCheck, { size: 12 })));
                  })
                : h('div', { className: 'dshm-pladd-none' }, t('playlistAddNone'))),
            err ? h('div', { className: 'dshm-errorline', role: 'alert' }, h(IconAlert, { size: 14 }), err) : null),
          h('div', { className: 'dshm-modal-actions dshm-pladd-foot' },
            h('span', { className: 'dshm-pladd-count' }, fmt(t('playlistAddSelected'), { n: picked.size })),
            h('span', { style: { display: 'flex', gap: '8px' } },
              h('button', { type: 'button', className: 'dshm-wbtn', disabled: busy, onClick: onClose }, t('cancelBtn')),
              h('button', {
                type: 'button', className: 'dshm-wbtn dshm-wbtn-primary', disabled: busy || !picked.size,
                'aria-busy': busy || undefined, onClick: go,
              }, busy ? h(IconRefresh, { size: 14, className: 'dshm-spin' }) : null, fmt(t('playlistAddGo'), { n: picked.size })))))));
    }

    /* 歌单卡：左侧文字（标题 / 来源 · 首数 · 时长 / 描述），右侧 播放全部 + 删除；点文字进详情。
     * 三十三期：这张歌单在播 → 封面挂品牌色环 + 均衡器、播放键变「暂停」，暂停着变「继续」（点一下接着放） */
    function PlaylistCard({ t, p, curIn, playing, onToggle, onOpen, onPlay, onDelete }) {
      const mins = p.durationMs ? Math.round(p.durationMs / 60000) : 0;
      const playLabel = curIn ? (playing ? t('pause') : t('resume')) : t('playlistPlayAll');
      return h('div', { className: cx('dshm-plcard', curIn && 'dshm-plcard-on'), role: 'listitem', 'aria-current': curIn ? 'true' : undefined },
        h('button', { type: 'button', className: 'dshm-plcard-main', onClick: onOpen, title: p.desc || p.title },
          h('span', { className: 'dshm-plcard-art', 'aria-hidden': true },
            h('span', { className: 'dshm-plcard-cover' },
              p.coverUrl ? h(Thumb, { src: p.coverUrl, size: 88, glyph: IconQueue, style: { width: '100%', height: '100%', borderRadius: 0, border: 0, background: 'transparent' } }) : h(IconQueue, { size: 20 }),
              curIn && playing ? h('span', { className: 'dshm-plcard-eq' }, h(EqBars, { playing: true })) : null)),
          h('span', { className: 'dshm-plcard-text' },
            h('span', { className: 'dshm-plcard-title dshm-ellipsis' }, p.title),
            h('span', { className: 'dshm-plcard-meta' },
              curIn ? h('span', { className: 'dshm-plcard-now' }, playing ? t('nowPlaying') : t('paused')) : null,
              curIn ? ' · ' : null,
              p.source === 'manual' ? t('playlistSourceManual') : p.source === 'story' ? t('playlistSourceStory') : t('playlistSourceGenerate'),
              ' · ', fmt(t('playlistGenSongs'), { n: p.count || 0 }),
              mins ? ' · ' + fmt(t('playlistGenMinutes'), { n: mins }) : ''),
            p.desc ? h('span', { className: 'dshm-plcard-desc dshm-ellipsis' }, p.desc) : null)),
        h('div', { className: 'dshm-plcard-acts' },
          curIn
            ? h(IconButton, { label: playLabel, title: playLabel, className: 'dshm-plcard-toggle', onClick: onToggle }, h(playing ? IconPause : IconPlay, { size: 15 }))
            : h(IconButton, { label: playLabel, title: playLabel, onClick: onPlay }, h(IconPlay, { size: 15 })),
          h(IconButton, { label: t('playlistDelete'), title: t('playlistDelete'), onClick: onDelete }, h(IconTrash, { size: 15 }))));
    }

    /* 歌单 tile（封面墙形态）：与歌曲 tile 同一套外形（方形封面 / 播放键 / 在播品牌色环 + 均衡器）。
     * 三十三期③：歌单是「容器」，点封面或文字 = 进详情（用户反馈：点了歌单进不了列表）；
     * 封面正中那枚键才是 播放全部 / 暂停 / 继续（三十七期：悬停才显，与卡片操作钮同一手感；封面可聚焦，键盘 Tab 落上去也浮出） */
    function PlaylistTile({ t, p, isCurrent, playing, onPlay, onToggle, onOpen }) {
      const mins = p.durationMs ? Math.round(p.durationMs / 60000) : 0;
      const sub = fmt(t('playlistGenSongs'), { n: p.count || 0 }) + (mins ? ' · ' + fmt(t('playlistGenMinutes'), { n: mins }) : '');
      const playLabel = isCurrent ? (playing ? t('pause') : t('resume')) : t('playlistPlayAll');
      const openLabel = t('playlistOpen') + ' · ' + p.title;
      const open = (e) => { flashRow(e); onOpen(); };
      const handlePlay = (e) => { e.stopPropagation(); if (isCurrent && onToggle) onToggle(); else onPlay(); };
      return h('div', {
        className: cx('dshm-song', 'dshm-pltile', isCurrent && 'dshm-song-current'),
        role: 'listitem', 'aria-current': isCurrent ? 'true' : undefined,
      },
        /* 四十期：歌单的「一摞封面」——背后两层错开（悬停再散开一点），右下角挂首数；与单曲的裸封面、专辑的唱片套区分 */
        h('div', { className: 'dshm-pltile-art' },
          h('span', { className: 'dshm-pltile-stack', 'aria-hidden': true }),
          h('div', {
            className: 'dshm-song-cover', role: 'button', tabIndex: 0, 'data-on': isCurrent && playing ? 'true' : undefined,
            'aria-label': openLabel, title: openLabel + ' · ' + sub,
            onClick: open, onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(e); } },
          },
            p.coverUrl
              ? h(Thumb, { src: p.coverUrl, size: 120, glyph: IconQueue, style: { width: '100%', height: '100%', borderRadius: 0, border: 0, background: 'transparent' } })
              : h('span', { className: 'dshm-pltile-cover', 'aria-hidden': true }, h(IconQueue, { size: 28 })),
            h('button', { type: 'button', className: 'dshm-song-ico dshm-pltile-play', 'aria-label': playLabel, title: playLabel, onClick: handlePlay },
              h(isCurrent && playing ? IconPause : IconPlay, { size: 18 })),
            isCurrent && playing ? h('span', { className: 'dshm-song-eq', 'aria-hidden': true }, h('span', { className: 'dshm-eq dshm-eq-on' }, h('i'), h('i'), h('i'))) : null),
          p.count > 0 ? h('span', { className: 'dshm-pltile-count', 'aria-hidden': true }, p.count) : null),
        h('div', { className: 'dshm-song-text', role: 'group', 'aria-label': p.title, onClick: open },
          h('span', { className: 'dshm-srow-title dshm-ellipsis' }, p.title),
          h('span', { className: 'dshm-srow-sub dshm-ellipsis' }, sub)));
    }

    /* 三十五期：专辑墙 tile——与歌单 tile 同一形态（三十三期③）：专辑是「容器」，点封面或文字 = 进专辑页；
     * 封面正中那枚键才是 播放专辑 / 暂停 / 继续（三十七期：悬停才显，与卡片操作钮同一手感；封面可聚焦，键盘 Tab 落上去也浮出）。
     * 在播判据 = 队列来源（player.source.kind === 'album' && key 相同），与歌单 tile 一致：从别处播到这张专辑里的歌，键不会误显示成暂停。 */
    function AlbumTile({ t, a, label, sub, isCurrent, playing, onPlay, onToggle, onOpen }) {
      const playLabel = isCurrent ? (playing ? t('pause') : t('resume')) : t('playAlbum');
      const openLabel = t('albumOpen') + ' · ' + label;
      const open = (e) => { flashRow(e); onOpen(); };
      const handlePlay = (e) => { e.stopPropagation(); if (isCurrent && onToggle) onToggle(); else onPlay(); };
      return h('div', {
        className: cx('dshm-song', 'dshm-pltile', 'dshm-albtile', isCurrent && 'dshm-song-current'),
        role: 'listitem', 'aria-current': isCurrent ? 'true' : undefined,
      },
        /* 四十期：专辑的「唱片套」——封面内缩在纸套里（左侧书脊），右侧露出一圈黑胶（悬停抽出一点）；
         * 与单曲的裸封面、歌单的一摞封面区分 */
        h('div', { className: 'dshm-alb-face' },
          h('span', { className: 'dshm-alb-disc', 'aria-hidden': true }),
          h('div', {
            className: 'dshm-song-cover', role: 'button', tabIndex: 0, 'data-on': isCurrent && playing ? 'true' : undefined,
            'aria-label': openLabel, title: openLabel + ' · ' + sub,
            onClick: open, onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(e); } },
          },
            h(Thumb, { src: a.coverUrl, size: 120, glyph: h(IconDisc, { size: 28 }), style: { width: '100%', height: '100%', borderRadius: 0, border: 0, background: 'transparent' } }),
            h('button', { type: 'button', className: 'dshm-song-ico dshm-pltile-play', 'aria-label': playLabel, title: playLabel, onClick: handlePlay },
              h(isCurrent && playing ? IconPause : IconPlay, { size: 18 })),
            isCurrent && playing ? h('span', { className: 'dshm-song-eq', 'aria-hidden': true }, h('span', { className: 'dshm-eq dshm-eq-on' }, h('i'), h('i'), h('i'))) : null)),
        h('div', { className: 'dshm-song-text', role: 'group', 'aria-label': label, onClick: open },
          h('span', { className: 'dshm-srow-title dshm-ellipsis' }, label),
          h('span', { className: 'dshm-srow-sub dshm-ellipsis' }, sub)));
    }

    /* 歌单区：列表 ⇄ 详情；详情里的行 = 曲库行（trackId 回查曲库拿 audioUrl，文件没了的行置灰）+ 每行一句「为什么是它」
     * 播放用 playTracks(…, { shuffle:false })：歌单的价值就在编排顺序，不跟随随机模式 */
    function PlaylistsSection({ t, playlists, usePlaylists, player, usePlayer, tracks, likes, useLikes, openArtistPage, genWish, onGenWishDone, listMode, openWish, onOpenWishDone, onOpenIdChange, online, useOnline, onOpenOnline, gen, creating, onGenChange, onCreatingChange, coverAccent }) {
      const status = usePlaylists((s) => s.status);
      const list = usePlaylists((s) => s.playlists);
      const loadError = usePlaylists((s) => s.error);
      const currentId = usePlayer((s) => (s.track ? s.track.id : null));
      const playing = usePlayer((s) => s.playing);
      /* 三十三期③：卡 / tile 的「在播」看队列来源（player.source），不看成员资格——两张智能歌单常有很多共同的歌，
         按「当前曲 ∈ 歌单」判会把两张同时标成在播。行高亮（isCurrent = currentId === r.id）仍是成员资格。 */
      const playSource = usePlayer((s) => (s.source && s.source.kind === 'playlist' ? s.source : null));
      const playingP = playSource ? (list.find((p) => p.id === playSource.id) || null) : null; // 在播的那张（若还在列表里）
      const playingPos = playingP && Array.isArray(playingP.trackIds) ? playingP.trackIds.indexOf(currentId) + 1 : 0; // 第几首（0 = 当前曲不在这张歌单里）
      const [open, setOpen] = useState(null); // { id, data }
      const [detailError, setDetailError] = useState('');
      const [rowError, setRowError] = useState('');
      /* 四十一期：「生成歌单 / 新建歌单」两个弹窗的开关提升到 LibraryView（工具条右端那两枚动作由父级直接算出、零额外重渲）；
       * 弹窗仍在这里挂载——onDone 要用本区的 setOpen / setRowError。老入口（genWish / 空态 CTA）照旧经 onGenChange(true) */
      const setGen = (v) => onGenChange(v);
      const setCreating = (v) => onCreatingChange(v); // 三十四期：手动建单弹窗
      const [adding, setAdding] = useState(false); // 三十四期：往当前歌单加歌的弹窗
      const [editing, setEditing] = useState(false);
      const [mixtapeOpen, setMixtapeOpen] = useState(false);
      const [draft, setDraft] = useState('');
      const [saveError, setSaveError] = useState('');
      const [askConfirm, confirmDialog] = useConfirm(t);
      useEffect(() => { playlists.load(); }, [playlists]);
      /* 外部入口（唱片主题页脚「AI 歌单」）：进来就把生成弹窗打开，用完即清 */
      useEffect(() => {
        if (!genWish) return;
        setGen(true);
        if (onGenWishDone) onGenWishDone();
      }, [genWish]);
      /* 三十六期：详情开 / 合都告诉曲库一层（导航层据此记住「正在看这张歌单」，Esc / 返回时能回到这一层） */
      useEffect(() => {
        if (onOpenIdChange) onOpenIdChange(open ? open.id : null);
      }, [open && open.id]);
      /* 三十六期：Esc 分层——全局快捷键在歌单详情上先退这一层（事件由 MusicPanel 的 Esc 处理派发，按 ui.libLoc 判断） */
      useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        const onClosePlaylist = () => { setOpen(null); setRowError(''); setSaveError(''); setAdding(false); };
        window.addEventListener('dshm:close-playlist', onClosePlaylist);
        return () => window.removeEventListener('dshm:close-playlist', onClosePlaylist);
      }, []);
      const byId = useMemo(() => {
        const m = new Map();
        for (const tr of tracks) if (tr.id) m.set(tr.id, tr);
        return m;
      }, [tracks]);
      const rowsOf = useCallback((data) => ((data && Array.isArray(data.items)) ? data.items : []).map((it, i) => {
        const tr = it.trackId ? byId.get(it.trackId) : null;
        return {
          id: it.trackId || ('pl::' + i), title: it.title || '', artist: it.artist || '', album: it.album || '',
          duration: it.durationMs ? Math.round(it.durationMs / 1000) : (tr ? tr.duration : 0),
          audioUrl: tr ? tr.audioUrl : null, coverUrl: tr ? tr.coverUrl : null,
          muted: !tr || !tr.audioUrl,
          reason: it.reason || '', affinity: it.affinity || null, position: i,
        };
      }), [byId]);
      /* 播放时给队列打上 source:{kind:'playlist'}：卡片 / 首页页头据此知道「这张歌单在播」 */
      const start = (rows, row, meta) => {
        const playable = rows.filter((r) => r.audioUrl);
        if (!playable.length) { setRowError(t('playlistNonePlayable')); return; }
        const idx = row && row.audioUrl ? playable.indexOf(row) : 0;
        const first = playable[idx];
        player.playTracks(playable, idx, { shuffle: false, source: { kind: 'playlist', id: meta ? meta.id : null, title: meta ? meta.title : (first ? first.title : '') } });
      };
      const openDetail = async (id) => {
        setDetailError('');
        setEditing(false);
        try {
          const data = await playlists.get(id);
          setOpen({ id, data });
        } catch (e) {
          setDetailError((e && e.message) || String(e));
        }
      };
      const playPlaylist = async (id) => {
        try { const d = await playlists.get(id); start(rowsOf(d), null, d); }
        catch (e) { setRowError((e && e.message) || String(e)); }
      };
      const remove = async (p) => {
        const ok = await askConfirm({ title: t('playlistDelete'), body: fmt(t('playlistDeleteConfirm'), { title: p.title }), confirmLabel: t('deleteTrack'), danger: true });
        if (!ok) return;
        try {
          await playlists.remove(p.id);
          if (open && open.id === p.id) setOpen(null);
        } catch (e) {
          setRowError((e && e.message) || String(e));
        }
      };
      const saveRename = async () => {
        const title = draft.trim();
        if (!title) { setEditing(false); return; }
        try {
          const p = await playlists.rename(open.id, title);
          setOpen({ id: p.id, data: { ...open.data, ...p } });
          setEditing(false);
        } catch (e) {
          setSaveError((e && e.message) || String(e));
        }
      };
      /* 三十四期：详情行「从歌单移除」——主机返回更新后的歌单，就地刷新（不重拉详情、不丢滚动位置） */
      const removeRow = async (r) => {
        setRowError('');
        try {
          const p = await playlists.removeTrack(open.id, r.id);
          setOpen({ id: p.id, data: p });
        } catch (e) {
          setRowError((e && e.message) || String(e));
        }
      };
      const rows = useMemo(() => rowsOf(open && open.data), [open, rowsOf]);
      /* 外部入口（首页页头「正在播放 · 歌单名」/ 返回曲库时恢复打开的详情）：进来就展开那张歌单，用完即清。
       * 放在 openDetail 之后：它引用 openDetail，而冒烟里的 useEffect 是同步执行的 */
      useEffect(() => {
        if (!openWish) return;
        openDetail(openWish);
        if (onOpenWishDone) onOpenWishDone();
      }, [openWish]);
      /* 三十四期：手动建单 / 往歌单加歌两个弹窗——列表视图和详情视图都要挂着（加歌的入口在详情页页头） */
      const dialogs = [
        creating ? h(PlaylistNewDialog, {
          t, playlists, tracks, onClose: () => setCreating(false),
          onDone: (p) => { setCreating(false); setRowError(''); setOpen({ id: p.id, data: p }); },
        }) : null,
        adding && open && open.data ? h(PlaylistAddDialog, {
          t, tracks, playlist: open.data, playlists, onClose: () => setAdding(false),
          onDone: (p) => { setAdding(false); setRowError(''); setOpen({ id: p.id, data: p }); },
        }) : null,
        mixtapeOpen && open && open.data ? portalToBody(h(CardPreviewModal, {
          t, title: fmt(t('mixtapeCardTitle'), { title: open.data.title || '' }), kind: 'mixtape', coverAccent,
          coverUrls: rows.map((r) => r.coverUrl).filter(Boolean).slice(0, 4),
          meta: { year: String(new Date().getFullYear()) },
          card: {
            kind: 'mixtape', title: open.data.title, desc: open.data.desc,
            durationLabel: open.data.durationMs ? fmt(t('playlistGenMinutes'), { n: Math.round(open.data.durationMs / 60000) }) : '',
            items: rows.map((r) => ({ title: r.title, artist: r.artist })),
          },
          extraActions: (say) => h('button', {
            type: 'button', className: 'dshm-wbtn',
            onClick: () => {
              const code = encodeMixtapeRecipe(open.data);
              if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(code).then(() => say(t('mixtapeCodeCopied')), () => say(t('rptCopyFail'), true));
              }
            },
          }, h(IconCopy, { size: 14 }), ' ', t('mixtapeCopyCode')),
          onClose: () => setMixtapeOpen(false),
        })) : null,
      ];

      if (open && open.data) {
        const d = open.data;
        const playable = rows.filter((r) => r.audioUrl);
        const curIn = !!(playSource && playSource.id === d.id); // 「正在播放 / 继续 / 播放全部」也按来源：只有正在播这张歌单时才是暂停 / 继续
        const mins = d.durationMs ? Math.round(d.durationMs / 60000) : 0;
        const coverStyle = { width: '100%', height: '100%', borderRadius: 0, border: 0, background: 'transparent' };
        const close = () => { setOpen(null); setRowError(''); setSaveError(''); setAdding(false); };
        /* 三十四期：未封卷的歌单可以往里加歌；行尾「从歌单移除」只给有 trackId 的行（原声歌单里没入库的条目没有可移的 id） */
        const canEdit = !d.frozen;
        const addSongsBtn = h('button', {
          type: 'button', className: 'dshm-chipbtn', title: t('playlistAddSongs'), 'aria-label': t('playlistAddSongs'),
          onClick: () => setAdding(true),
        }, h(IconPlus, { size: 13 }), t('playlistAddSongs'));
        /* 三十三期④：详情和专辑页同一套——工具条不动，内容区就地换成「‹ 返回 · 封面 / 来源 · N 首 · 分钟 / 标题 / 简介 · 播放全部 · 改名 · 删除 · 歌曲」，
         * 不再是换了页头的另一页。歌曲跟随形态键：曲目单 = 带「为什么选这首」的行，封面墙 = tile。 */
        const tracksNode = rows.length
          ? (listMode === 'wall'
            ? h(SongWall, {
                className: 'dshm-wall-compact', items: rows, t, likes, useLikes,
                isCurrent: (r) => currentId === r.id, playing,
                onOpenArtist: openArtistPage,
                onPlay: (r) => start(rows, r, d), onToggle: player.toggle,
                onQueue: (r, where) => (r.audioUrl && !r.muted ? (where === 'end' ? player.queueEnd(r) : player.playNext(r)) : null),
              })
            : h('div', { role: 'list' },
                rows.map((r, i) => h(TrackRow, {
                  key: r.id, track: r, index: i, t, isCurrent: currentId === r.id, playing, muted: r.muted,
                  onPlay: (tr) => start(rows, tr, d), onToggle: player.toggle, onOpenArtist: openArtistPage, likes, useLikes,
                  /* §3.4：整表都能直接播才给「下一首播放 / 加入播放列表末尾」——每行都多一格，行尾各列才对得齐 */
                  onPlayNext: rows.every((r) => !!r.audioUrl) ? (tr) => player.playNext(tr) : null,
                  onQueueEnd: rows.every((r) => !!r.audioUrl) ? (tr) => player.queueEnd(tr) : null,
                  onRemove: canEdit && !String(r.id).startsWith('pl::') ? removeRow : undefined,
                }))))
          : h(EmptyState, {
              icon: h(IconQueue, { size: 28 }), title: t('playlistEmptyTitle'),
              body: d.source === 'manual' && canEdit ? t('playlistEmptyManualBody') : t('playlistEmptyBody'),
            },
            h('div', { className: 'dshm-state-actions' },
              canEdit ? addSongsBtn : null,
              h('button', { type: 'button', className: 'dshm-chipbtn', onClick: close }, t('playlistBack'))));
        return h(React.Fragment, null,
          rowError ? h('div', { className: 'dshm-errorline', style: { margin: '8px 24px 0' }, role: 'alert' }, rowError) : null,
          h('div', { className: 'dshm-list dshm-list-albums dshm-plpage' },
            h('div', { className: 'dshm-albpage' },
              h('button', {
                type: 'button', className: 'dshm-chipbtn dshm-alb-back', title: t('playlistBack'), 'aria-label': t('playlistBack'),
                onClick: close,
              }, h(IconChevronLeft, { size: 14 }), t('playlistBack')),
              h('div', { className: 'dshm-alb-hero' },
                /* 三十五期：大封面 = 播放键（页里唯一的播放入口，中心键常显）：队列来自这张歌单 → 暂停 / 继续；否则 播放全部（可播行 ≥ 1 才可用） */
                h('button', {
                  type: 'button', className: cx('dshm-alb-cover dshm-alb-cover-lg dshm-plpage-cover dshm-alb-hero-play', curIn && 'dshm-song-current'),
                  'data-on': curIn && playing ? 'true' : undefined,
                  'aria-label': curIn ? (playing ? t('pause') : t('resume')) : t('playlistPlayAll'),
                  title: (curIn ? (playing ? t('pause') : t('resume')) : t('playlistPlayAll')) + ' · ' + (d.title || t('untitled')),
                  disabled: !curIn && playable.length === 0,
                  onClick: () => { if (curIn) player.toggle(); else start(rows, null, d); },
                },
                  d.coverUrl
                    ? h(Thumb, { src: d.coverUrl, size: 120, glyph: h(IconQueue, { size: 36 }), style: coverStyle })
                    : h(IconQueue, { size: 36 }),
                  h('span', { className: 'dshm-song-ico', 'aria-hidden': true }, h(curIn && playing ? IconPause : IconPlay, { size: 22 })),
                  curIn && playing ? h('span', { className: 'dshm-song-eq', 'aria-hidden': true }, h('span', { className: 'dshm-eq dshm-eq-on' }, h('i'), h('i'), h('i'))) : null),
                h('div', { className: 'dshm-alb-text' },
                  h('span', { className: 'dshm-alb-kicker' },
                    d.source === 'manual' ? t('playlistSourceManual') : d.source === 'story' ? t('playlistSourceStory') : t('playlistSourceGenerate'),
                    ' · ', fmt(t('playlistGenSongs'), { n: rows.length }),
                    mins ? ' · ' + fmt(t('playlistGenMinutes'), { n: mins }) : '',
                    d.frozen ? ' · ' + t('playlistFrozen') : ''),
                  editing
                    ? h('div', { className: 'dshm-pldetail-edit' },
                      h('input', {
                        className: 'dshm-lyricsfix-input', value: draft, maxLength: 60, 'aria-label': t('playlistRename'),
                        onChange: (e) => setDraft(e.target.value),
                        onKeyDown: (e) => {
                          if (e.key === 'Enter') { e.preventDefault(); saveRename(); }
                          if (e.key === 'Escape') { e.stopPropagation(); setEditing(false); }
                        },
                      }),
                      h(IconButton, { label: t('lyricsFixSave'), onClick: saveRename }, h(IconCheck, { size: 15 })),
                      h(IconButton, { label: t('cancelBtn'), onClick: () => setEditing(false) }, h(IconClose, { size: 15 })))
                    : h('h2', { className: 'dshm-alb-name dshm-ellipsis', title: d.title }, d.title),
                  d.desc && !editing ? h('span', { className: 'dshm-alb-sub dshm-plpage-desc' }, d.desc) : null,
                  saveError ? h('div', { className: 'dshm-errorline', role: 'alert' }, saveError) : null,
                  /* 播放 / 暂停 / 继续 / 播放全部 都在封面上；这里只剩次级动作：加歌 · 改名 · 删除 */
                  !editing
                    ? h('div', { className: 'dshm-alb-acts' },
                      canEdit ? addSongsBtn : null,
                      !d.frozen
                        ? h('button', {
                          type: 'button', className: 'dshm-chipbtn', title: t('playlistRename'),
                          onClick: () => { setDraft(d.title || ''); setSaveError(''); setEditing(true); },
                        }, h(IconEdit, { size: 13 }), t('playlistRename'))
                      : null,
                    rows.length > 0
                      ? h('button', { type: 'button', className: 'dshm-chipbtn', title: t('mixtapeCardBtn'), onClick: () => setMixtapeOpen(true) }, h(IconImage, { size: 13 }), t('mixtapeCardBtn'))
                      : null,
                    h('button', { type: 'button', className: 'dshm-chipbtn', title: t('playlistDelete'), onClick: () => remove(d) }, h(IconTrash, { size: 13 }), t('playlistDelete')))
                    : null),
              playable.length < rows.length
                ? h('p', { className: 'dshm-whint dshm-pldetail-hint' }, fmt(t('playlistMissingHint'), { n: rows.length - playable.length }))
                : null),
              tracksNode)),
          ...dialogs,
          confirmDialog);
      }

      /* 三十三期⑦：歌单 tab 横幅——四宫格 = 前 4 张有封面的歌单。
       * 三十六期：横幅右端的两枚键（主键「生成歌单」/ 幽灵键「随机播放一张歌单」）退场——封面即播放键（随机播放一张歌单；队列来自某张歌单 → 暂停 / 继续），
       * 「生成歌单」挪到工具条右端，和「＋ 新建歌单」并排（同一条件：列表视图且列表就绪；曲库空时禁用）。
       * 只在列表视图出（详情页有自己的页头）；空态不出（空态自带「生成歌单」）。 */
      const plHero = !open && status === 'ready' && list.length
        ? h('div', { className: 'dshm-tabhero' }, h(TabHero, {
            t, label: t('libPlaylists'), covers: list.filter((p) => p.coverUrl).slice(0, 4).map((p) => ({ coverUrl: p.coverUrl })),
            title: fmt(t('playlistHeroTitle'), { n: list.length }),
            sub: fmt(t('playlistHeroSub'), { k: list.reduce((n, p) => n + (p.count || 0), 0), dur: heroDur(t, list.reduce((n, p) => n + (p.durationMs || 0), 0) / 1000) }),
            play: {
              active: !!playSource, playing, scope: t('tabHeroScopePlaylist'), onToggle: player.toggle,
              onPlay: () => { const p = list[Math.floor(Math.random() * list.length)]; if (p) playPlaylist(p.id); },
            },
          }))
        : null;
      /* §3.17：在线歌单（各平台「我的歌单」，只读）排在本地歌单后面——一张歌单一张卡；没登录 / 没这能力时整块不出 */
      const onlineNode = online && useOnline
        ? h(OnlinePlaylistsSection, { t, online, useOnline, wall: listMode === 'wall', onOpen: (pl) => online.openPlaylist(pl) })
        : null;
      let content;
      if (status === 'loading') {
        content = h('div', { className: 'dshm-list' }, h(SkeletonRows));
      } else if (status === 'error') {
        content = h(EmptyState, {
          icon: h(IconAlert, { size: 28 }), tone: 'error', title: t('loadError'), body: (loadError || '') + ' ' + t('scanFailedHint'),
        }, h('div', { className: 'dshm-state-actions' },
            h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => playlists.load() }, t('retry')),
            /* 列表拉不到也还能生成（横幅这时不在，入口放这里） */
            h('button', { type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary', disabled: tracks.length === 0, onClick: () => setGen(true) },
              h(IconSparkles, { size: 14 }), t('playlistGen'))));
      } else if (!list.length) {
        content = h(React.Fragment, null,
          h(EmptyState, {
          icon: h(IconSparkles, { size: 28 }),
          title: t('playlistsEmptyTitle'), body: t('playlistsEmptyBody'),
        }, h('div', { className: 'dshm-state-actions' },
            h('button', {
              type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary',
              onClick: () => setGen(true),
            }, h(IconSparkles, { size: 14 }), t('playlistGen')),
            /* 三十四期：不想靠 AI 也行——手动建一张空单，再从详情页挑歌 */
            h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => setCreating(true) }, h(IconPlus, { size: 14 }), t('playlistNew')),
            tracks.length === 0 ? h('button', {
              type: 'button', className: 'dshm-chipbtn', onClick: () => playlists.load(),
            }, h(IconRefresh, { size: 14 }), t('retry')) : null)),
          /* 本地一张歌单都没有时，在线歌单照样摆出来（下面这一块不进滚动容器，跟着空态一起滚） */
          onlineNode);
      } else if (listMode === 'wall') {
        /* 封面墙：一张歌单一块 tile（封面 = 第一首有封面的歌，没有就用歌单纹样），点封面播、点文字进详情。
         * 横幅必须放在墙外面（与歌曲 / 专辑 / 我喜欢 tab 同一结构：.dshm-list-wall > .dshm-tabhero + .dshm-wall）——
         * 之前把它当第一个子元素塞进 .dshm-wall 网格，整条横幅被当成一格压成 108px 宽的窄条，四宫格挤在中间 */
        content = h('div', { className: 'dshm-list dshm-list-wall' },
          plHero,
          h('div', { className: 'dshm-wall dshm-plwall', role: 'list' },
            list.map((p) => h(PlaylistTile, {
              key: p.id, t, p, isCurrent: !!(playSource && playSource.id === p.id), playing,
              onPlay: () => playPlaylist(p.id), onToggle: player.toggle, onOpen: () => openDetail(p.id),
            }))),
          onlineNode);
      } else {
        /* 曲目单：一行一张卡；在线歌单那一块占满一整行，排在本地歌单后面（同一个滚动容器） */
        content = h('div', { className: 'dshm-list dshm-plgrid dshm-plgrid-list', role: 'list' },
          plHero,
          list.map((p) => h(PlaylistCard, {
            key: p.id, t, p, curIn: !!(playSource && playSource.id === p.id), playing, onToggle: player.toggle,
            onOpen: () => openDetail(p.id), onPlay: () => playPlaylist(p.id), onDelete: () => remove(p),
          })),
          onlineNode);
      }
      return h(React.Fragment, null,
        rowError ? h('div', { className: 'dshm-errorline', style: { margin: '8px 24px 0' }, role: 'alert' }, rowError) : null,
        detailError ? h('div', { className: 'dshm-errorline', style: { margin: '8px 24px 0' }, role: 'alert' }, detailError) : null,
        h('div', { className: 'dshm-pltoolbar' },
          /* 三十三期④：正在播的是这里某张歌单时，工具条直接说清是哪张、第几首（卡片上的色环只说「这张在播」） */
          h('span', { className: cx('dshm-pltoolbar-hint', playingP && 'dshm-pltoolbar-hint-on') },
            playingP
              ? [h('span', { key: 'eq', className: 'dshm-pltoolbar-eq' }, h(EqBars, { playing })), fmt(t('playlistPlayingHint'), { title: playingP.title, i: playingPos, n: playingP.trackIds.length })]
              : t('playlistsHint')),
          /* 三十四期 / 三十六期：「＋ 新建歌单」「✨ 生成歌单」已上收到 ListBar 右端（onToolbarActs），这里只剩提示语 */),
        content,
        gen ? h(PlaylistGenDialog, {
          t, playlists, usePlaylists, onClose: () => setGen(false),
          onDone: (p) => { setGen(false); setRowError(''); setOpen({ id: p.id, data: p }); },
        }) : null,
        ...dialogs,
        confirmDialog);
    }

    /* 三十三期④：曲库 tab 名归一——歌曲 / 专辑 / 歌单 / 我喜欢；兼容老入口传的 'library'（= 歌曲）；不认识的值 → null */
    const normalizeTab = (v) => (v === 'albums' || v === 'playlists' || v === 'likes' ? v : (v === 'library' || v === 'songs') ? 'songs' : null);

    /* 三十六期：导航栈的一格 = 一个「能原样回到的位置」。纯函数（只看 ui 快照），MusicPanel 与导航层（openView / goBack / exitSettings）共用。
     * libLoc = LibraryView 上报的曲库位置 { tab, album, playlistId, query }；愿望 = LibraryView 挂载时消费的一次性值，只有对应 tab 上才有意义的那一层才给 */
    const NAV_VIEWS = ['settings', 'artist', 'now', 'reco', 'library', 'history', 'record', 'report'];
    const navEntry = (cur) => {
      const entry = { view: cur.view, artistName: cur.artistName || null };
      if (cur.view === 'library' && cur.libLoc) entry.lib = cur.libLoc;
      if (cur.view === 'settings') entry.settingsSection = cur.settingsSection || null;
      return entry;
    };
    const NO_WISH = { libTabWish: null, playlistOpenId: null, libAlbumWish: null, libQueryWish: null };
    const libWishOf = (loc) => {
      if (!loc || !(loc.tab || loc.album || loc.playlistId || loc.query)) return {};
      const tab = normalizeTab(loc.tab) || 'songs';
      return {
        libTabWish: tab,
        playlistOpenId: tab === 'playlists' && loc.playlistId ? loc.playlistId : null,
        libAlbumWish: tab === 'albums' && loc.album ? loc.album : null,
        libQueryWish: loc.query || '',
      };
    };
    const restoreEntry = (top) => ({
      view: top.view, artistName: top.artistName,
      settingsSection: top.view === 'settings' ? (top.settingsSection || null) : null,
      ...(top.view === 'library' ? libWishOf(top.lib) : NO_WISH),
    });

    /* 三十三期⑥：歌曲 tab 顶部的曲库横幅——骨架和「我喜欢」横幅同一套（.dshm-hero-compact），但封面是 2×2 四宫格：
     * 曲库不是一张专辑，拿一首歌当封面说不通；四张专辑封面是「资料库」的通用视觉惯用语（Apple Music 资料库图标 / Spotify Your Library）。
     * 四格 = 正在播放那首 + 最常听的几位歌手（history stats 的 topArtists）的封面，凑不齐按曲库顺序兜底（LibraryView 里算好传进来）。
     * 三十六期：封面右端不再挂按钮——封面本身就是播放键（见下面的 TabHero），点一下随机起点播整个曲库。 */
    /* 三十三期⑦：四个 tab 共用的封面横幅骨架——2×2 四宫格封面 + 两行字。
     * 每个 tab 只决定：封面取什么（covers ≤ 4，有 coverUrl 才占格）、字写什么、点封面播什么。
     * 位置统一在工具条下、列表上（外层 .dshm-tabhero）；搜索时让位给结果；空态不出（让空态自己说话）。
     * 三十六期：封面右端的两枚按钮（主键 / 幽灵键）整体退场，封面本身就是播放键——与专辑页 / 歌单页的大封面同一套
     * （.dshm-alb-hero-play：中心键常显；队列来自这个 tab 的集合 → 色环 + 压暗 + 均衡器 + 暂停键，点一下 toggle；否则 ▶，点一下随机播放）。
     * 文案一套：aria/title = 「随机播放{范围}」（四个 tab 只差范围一词），在播时 = 暂停 / 继续 · tab 名。
     * play = { active, playing, scope, disabled, onPlay, onToggle }。 */
    const heroDur = (t, sec) => {
      const hours = Math.floor((sec || 0) / 3600), mins = Math.round(((sec || 0) % 3600) / 60);
      return hours > 0 ? fmt(t('libHeroHours'), { h: hours }) : fmt(t('libHeroMinutes'), { m: mins });
    };
    function TabHero({ t, label, covers, title, sub, play, strip }) {
      const cells = [0, 1, 2, 3].map((i) => (covers && covers[i]) || null);
      const p = play || {};
      const active = !!p.active;
      const on = active && !!p.playing;
      const name = active ? (on ? t('pause') : t('resume')) : fmt(t('tabHeroPlayTip'), { scope: p.scope || '' });
      return h('section', { className: cx('dshm-hero dshm-hero-compact dshm-libhero', strip && 'dshm-libhero-strip'), 'aria-label': label },
        h('div', { className: 'dshm-hero-bg', style: cells[0] && cells[0].coverUrl ? { backgroundImage: 'url("' + imgUrl(cells[0].coverUrl) + '")' } : undefined, 'aria-hidden': true }),
        h('div', { className: 'dshm-hero-in' },
          h('button', {
            type: 'button', className: cx('dshm-hero-cover dshm-libhero-cover dshm-alb-hero-play', active && 'dshm-song-current'),
            'data-on': on ? 'true' : undefined,
            'aria-label': active ? name + ' · ' + label : name, title: active ? name + ' · ' + label : name,
            disabled: !active && !!p.disabled,
            onClick: () => { if (active) { if (p.onToggle) p.onToggle(); } else if (p.onPlay) p.onPlay(); },
          },
            h('div', { className: 'dshm-libhero-grid' },
              cells.map((c, i) => h('div', { key: i, className: 'dshm-libhero-cell' },
                c && c.coverUrl
                  ? h(Thumb, { src: c.coverUrl, size: 56, glyph: IconNote, style: { width: '100%', height: '100%', borderRadius: 0, border: 0, background: 'transparent' } })
                  : h(IconNote, { size: 18 })))),
            h('span', { className: 'dshm-song-ico', 'aria-hidden': true }, h(on ? IconPause : IconPlay, { size: 22 })),
            on ? h('span', { className: 'dshm-song-eq', 'aria-hidden': true }, h('span', { className: 'dshm-eq dshm-eq-on' }, h('i'), h('i'), h('i'))) : null),
          h('div', { className: 'dshm-hero-text' },
            h('span', { className: 'dshm-hero-kicker' }, label),
            h('h2', { className: 'dshm-hero-title' }, title),
            sub ? h('span', { className: 'dshm-hero-sub' }, sub) : null)));
    }

    function LibraryView({ t, player, library, sync, download, preview, likes, openArtistPage, artistImages, likedSync, openSettings, ingest, warm, useWarm, useSync, useDownload, useLibrary, usePlayer, useLikes, useArtistImages, useIngest, tabWish, onTabWishDone, playlists, usePlaylists, genWish, onGenWishDone, openWish, onOpenWishDone, openNow, history, useHistory, albumWish, queryWish, onLocChange, online, useOnline, useUi, openView, coverAccent }) {
      const status = useLibrary((s) => s.status);
      const tracks = useLibrary((s) => s.tracks);
      const error = useLibrary((s) => s.error);
      const currentId = usePlayer((s) => (s.track ? s.track.id : null));
      const playing = usePlayer((s) => s.playing);
      /* 三十五期：队列来源是专辑时的来源标（{kind:'album', key}）——专辑墙 / 专辑页的在播态都看它：从别处播到这张专辑里的歌，专辑 tile 不会误显示成暂停 */
      const albumSource = usePlayer((s) => (s.source && s.source.kind === 'album' ? s.source : null));
      /* 三十三期⑤：曲库工具条右端的「正在播放」入口——封面缩略键 + 在播均衡器，悬停给「歌名 · 歌手 · 来自哪张列表」；队列为空时不显示。
       * 顶部页签和底部播放栏都在曲库「外面」，曲库里操作时得有个就地入口。 */
      const nowTrack = usePlayer((s) => (s.track || null));
      const nowSrc = usePlayer((s) => s.source || null);
      const nowTip = nowTrack
        ? t('openNow') + ' · ' + (nowTrack.title || t('untitled')) + ' · ' + (nowTrack.artist || t('unknownArtist'))
          + (nowSrc && (nowSrc.kind === 'playlist' || nowSrc.kind === 'online') ? ' · ' + fmt(t('nowFromPlaylist'), { title: nowSrc.title || '' })
            : nowSrc && nowSrc.kind === 'likes' ? ' · ' + t('nowFromLikes')
            : nowSrc && nowSrc.kind === 'album' ? ' · ' + fmt(t('nowFromAlbum'), { title: nowSrc.name || '' }) : '')
        : '';
      /* 三十三期⑥：曲库横幅的取材——四格封面（正在播放那首 + 最常听的歌手）。
       * 历史服务平时只有历史页在拉，这里进歌曲 tab 顺手拉一次（50 条 + stats，很轻），拿不到就只用正在播放那首，不影响别的。
       * （三十六期：「继续上次」随横幅按钮一起退场，这里只留 stats 给四宫格取材。） */
      const histStatus = useHistory ? useHistory((s) => s.status) : 'idle';
      const histStats = useHistory ? useHistory((s) => (s.status === 'ready' ? s.stats : null)) : null;
      useEffect(() => {
        if (history && typeof history.load === 'function' && histStatus === 'idle') history.load(50);
      }, [history, histStatus]);
      const libStats = useMemo(() => {
        let sec = 0;
        const artists = new Set(), albums = new Set();
        for (const tr of tracks) {
          sec += Number(tr.duration) || 0;
          if (tr.artist) artists.add(String(tr.artist).toLowerCase());
          if (tr.album) albums.add(String(tr.artist || '').toLowerCase() + '::' + String(tr.album).toLowerCase());
        }
        return { sec, artists: artists.size, albums: albums.size };
      }, [tracks]);
      const libCovers = useMemo(() => {
        const byArtist = new Map();
        for (const tr of tracks) {
          const k = String(tr.artist || '').toLowerCase();
          if (tr.coverUrl && !byArtist.has(k)) byArtist.set(k, tr);
        }
        const picked = [];
        const seen = new Set();
        const push = (tr) => {
          if (!tr || !tr.coverUrl || picked.length >= 4) return;
          const k = String(tr.artist || '').toLowerCase();
          if (seen.has(k)) return;
          seen.add(k);
          picked.push(tr);
        };
        if (nowTrack && nowTrack.coverUrl && tracks.some((tr) => tr.id === nowTrack.id)) push(nowTrack);
        const top = histStats && Array.isArray(histStats.topArtists) ? histStats.topArtists : [];
        for (const a of top) push(byArtist.get(String((a && a.name) || '').toLowerCase()));
        for (const tr of tracks) push(tr);
        return picked;
      }, [tracks, nowTrack, histStats]);
      const nowKey = nowTrack
        ? h('button', { type: 'button', className: 'dshm-chipbtn dshm-chipbtn-icon dshm-nowkey', title: nowTip, 'aria-label': t('openNow'), onClick: () => openNow() },
          h(Thumb, { src: nowTrack.coverUrl, size: 24, glyph: IconNote }),
          playing ? h('span', { className: 'dshm-nowkey-eq' }, h(EqBars, { playing: true })) : null)
        : null;
      /* 三十三期④：首页「我喜欢」页头那枚键只认「队列来自喜欢列表」——按来源，不按成员资格（曲库几乎全是喜欢的，按成员资格会把任何在播都说成喜欢列表在播）。
       * 「正在播的是哪张歌单」放到它该在的地方：正在播放页的「来自歌单」胶囊 + 歌单页工具条（见 PlaylistsSection / NowPlayingView）。 */
      const currentTrack = usePlayer((s) => s.track || null);
      const [query, setQuery] = useState(queryWish || ''); // 三十六期：返回曲库时恢复离开前的搜索词
      const [searchState, setSearchState] = useState({ status: 'idle', local: [], remote: [] });
      /* 三十八期：形态记在全局（useListMode）——曲库 / 我喜欢 / 歌单 / 在线歌单 / 历史 / 队列任一处切换，其余处同步 */
      const [listMode, setListMode] = useListMode();
      /* 三十三期④：曲库四个平级 tab —— 歌曲 / 专辑 / 歌单 / 我喜欢，一个 libTab 记到底（替代原来 libView 歌曲/专辑 + libTab 子页两套状态）。
       * 歌曲 / 专辑顺手记进 prefs.libView（老键：升级前停在专辑的用户打开还在专辑）；专辑页（某张专辑里的歌）是曲库页内的一层，不进历史、不改 libTab */
      const [libTab, setLibTabState] = useState(() => normalizeTab(tabWish) || (readPrefs().libView === 'albums' ? 'albums' : 'songs'));
      const setLibTab = (v) => {
        const next = normalizeTab(v) || 'songs';
        setLibTabState(next);
        if (next === 'songs' || next === 'albums') writePrefs({ libView: next });
        if (next !== 'albums') setAlbumSel({ album: null });
      };
      /* 三十六期：返回曲库时带着离开前打开的那张专辑（albumWish，与 tabWish 一起由导航层下发） */
      const [albumSel, setAlbumSel] = useState({ album: albumWish || null });
      const albumOpen = albumSel.album;
      const setAlbumOpen = (key) => setAlbumSel({ album: key });
      /* 入口指定 tab（设置页「查看我喜欢」、正在播放页「来自歌单 / 来自我喜欢」）：挂载后或 wish 变化时切过去，用完即清 */
      useEffect(() => {
        if (!tabWish) return;
        setLibTab(tabWish);
        if (onTabWishDone) onTabWishDone();
      }, [tabWish]);
      const [rowError, setRowError] = useState('');
      const [playNotice, setPlayNotice] = useState('');
      const searchRef = useRef(null);
      useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        const onClear = () => setQuery('');
        window.addEventListener('dshm:clear-search', onClear);
        return () => window.removeEventListener('dshm:clear-search', onClear);
      }, []);
      /* 三十六期：Esc 分层——全局快捷键在专辑页上先退这一层（事件由 MusicPanel 的 Esc 处理派发，按 ui.libLoc 判断） */
      useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        const onCloseAlbum = () => setAlbumOpen(null);
        window.addEventListener('dshm:close-album', onCloseAlbum);
        return () => window.removeEventListener('dshm:close-album', onCloseAlbum);
      }, []);
      /* 三十六期：把「曲库现在在哪」报给导航层（tab / 打开的专辑 / 打开的歌单 / 搜索词）：离开曲库时压栈，返回时原样恢复。
       * 每次渲染先记进 ref，歌单区的开合从子组件回调进来时也能拿到最新的一组；只有面板里的完整曲库上报（紧凑态不传 onLocChange） */
      const locRef = useRef(null);
      locRef.current = { tab: libTab, album: libTab === 'albums' ? albumOpen : null, query };
      const playlistIdRef = useRef(null);
      const reportLoc = () => {
        if (!onLocChange) return;
        const loc = locRef.current;
        onLocChange({ ...loc, playlistId: loc.tab === 'playlists' ? playlistIdRef.current : null });
      };
      useEffect(() => { reportLoc(); }, [libTab, albumOpen, query]);
      const shuffle = usePlayer((s) => s.shuffle);
      const repeat = usePlayer((s) => s.repeat);
      const mode = modeMeta(t, shuffle, repeat);
      const syncState = useSync ? useSync((st) => st.phase) : 'idle';
      const likeItems = useLikes((st) => st.items || []);
      /* Liked rows reuse the library row layout; host resolves trackId/audioUrl
       * for everything inside the library, and we also cross-match live library
       * tracks so freshly downloaded songs become playable immediately. */
      const likedTracks = useMemo(() => {
        const byId = new Map();
        const byKey = new Map();
        for (const tr of tracks) {
          if (tr.id) byId.set(tr.id, tr);
          const k = likeKey(tr);
          if (k && k !== '::' && !byKey.has(k)) byKey.set(k, tr);
        }
        return likeItems.map((it) => {
          const src = it.source && typeof it.source === 'object' ? it.source : null;
          let local = null;
          if (!it.audioUrl) {
            local = (it.trackId && byId.get(it.trackId))
              || byKey.get(likeKey(it))
              || (src && src.hit ? byKey.get(likeKey(src.hit)) : null)
              || null;
          }
          const audioUrl = it.audioUrl || (local ? local.audioUrl : null);
          const coverUrl = it.coverUrl || (local ? local.coverUrl : null);
          const resolvedId = it.trackId || (local ? local.id : null);
          const inLib = !!audioUrl || (it.inLibrary == null ? false : !!it.inLibrary);
          return {
            id: resolvedId || ('liked::' + it.key),
            key: it.key,
            title: it.title, artist: it.artist, album: it.album || (local ? local.album : ''),
            duration: (local && local.duration) || (it.durationMs ? Math.round(it.durationMs / 1000) : (it.duration || 0)),
            audioUrl, coverUrl,
            muted: !audioUrl,
            inLibrary: inLib,
            /* 十七期：平台的时长 / ISRC 是找「原版录音」最硬的佐证，交给主机匹配用 */
            durationMs: Number.isFinite(it.durationMs) && it.durationMs > 0 ? it.durationMs : null,
            isrc: it.isrc || null,
            /* 来自网易云 / QQ 音乐导入的条目带 sources，行内显示来源小标 */
            sources: it.sources && Object.keys(it.sources).length ? it.sources : null,
            /* 后台音源扫描结果：{ status: 'found'|'none', hit } */
            source: src,
          };
        });
      }, [likeItems, tracks]);
      const likesScan = useLikes((st) => st.scan) || null;
      /* 扫描进行中每 5 s 刷一次列表（本地读，便宜），让实心入库图标陆续亮起来 */
      const scanTimer = useRef(null);
      const scanRunning = !!(likesScan && likesScan.running);
      useEffect(() => {
        if (libTab !== 'likes' || !scanRunning || typeof setTimeout !== 'function') return undefined;
        const tickScan = () => { scanTimer.current = null; likes.load(); };
        scanTimer.current = setTimeout(tickScan, 5000);
        return () => { if (scanTimer.current) clearTimeout(scanTimer.current); scanTimer.current = null; };
      }, [libTab, scanRunning, likes]);
      const likedPlayable = useMemo(() => likedTracks.filter((tr) => !!tr.audioUrl), [likedTracks]);
      /* 导入但还没入库的数量（行尾给「入库」按钮） */
      const likedMissing = useMemo(() => likedTracks.filter((tr) => !tr.inLibrary).length, [likedTracks]);
      /* 十八期：一键入库任务（主机 ingest.js）：进行中 → 页头进度 chip、按钮转圈；任务自己轮询刷新，这里只读状态 */
      const ingestSt = useIngest ? (useIngest((st) => st) || {}) : (ingest && ingest.source ? ingest.source.getSnapshot() : {});
      const ingestRunning = !!ingestSt.running;
      /* 十九期：行级动态状态——订阅下载队列（只在有任务轮询时才变化），把 matching / ingest / download 按 key 连到「我喜欢」各行 */
      const dlSt = useDownload ? (useDownload((st) => st) || {}) : (download && download.source ? download.source.getSnapshot() : {});
      const addMap = useMemo(() => buildAddStates({ dl: dlSt, ing: ingestSt, matching: dlSt.matching }), [dlSt, ingestSt]);
      const addBusy = (item) => { const st = item && item.key ? addMap.get(item.key) : null; return !!(st && (st.state === 'checking' || st.state === 'queued' || st.state === 'downloading')); };

      /* Backend search (local filter + MusicBrainz completion), debounced.
       * Empty query keeps the pure client-side browse below. */
      useEffect(() => {
        const q = query.trim();
        if (!q) { setSearchState({ status: 'idle', local: [], remote: [] }); return; }
        setSearchState((s0) => ({ ...s0, status: 'loading' }));
        const timer = setTimeout(() => {
          let dead = false;
          library.searchRemote
            ? library.searchRemote(q)
              .then((data) => { if (!dead) setSearchState({ status: 'ready', local: (data && data.local) || [], remote: (data && data.remote) || [] }); })
              .catch((err) => { if (!dead) setSearchState({ status: 'error', local: [], remote: [], error: (err && err.message) || String(err) }); })
            : null;
          return () => { dead = true; };
        }, 350);
        return () => clearTimeout(timer);
      }, [query]);

      /* Remote match = preview (temporary cache, never added to the library);
       * only ♥ puts a song into the library. Same flow as recommendations. */
      function playRemote(item) {
        setPlayNotice('');
        /* 二十七期：走 warm → 右下角浮层里有「试听缓存」行（与推荐页同一套反馈） */
        playSong(item, player, tracks, preview, setPlayNotice, t, warm);
      }

      /* §3.12：口径和主机 localSearch 同一个 queryMatcher——归一子串，或纯字母 ≥ 2 位时汉字首字母（zjl → 周杰伦） */
      const filtered = useMemo(() => {
        const m = queryMatcher(query);
        if (!m.nq) return tracks;
        return tracks.filter((tr) => m.hit(tr.title, tr.artist, tr.album));
      }, [tracks, query]);
      /* 专辑视图：按专辑名归组（同名不同歌手算同一张——合辑 / 群星专辑不会被打散成 N 张「单曲专辑」）；
       * 没专辑名的进「未归专辑」一组；封面取组里第一张有的。排序按专辑名（中文拼音序），没名字的垫底 */
      const albums = useMemo(() => {
        const map = new Map();
        for (const tr of tracks) {
          const name = (tr.album || '').trim();
          const key = name ? name.toLowerCase() : '\u0000none';
          let a = map.get(key);
          if (!a) { a = { key, name, artists: new Map(), tracks: [], coverUrl: null }; map.set(key, a); }
          a.tracks.push(tr);
          const ar = (tr.artist || '').trim();
          if (ar && !a.artists.has(ar.toLowerCase())) a.artists.set(ar.toLowerCase(), ar);
          if (!a.coverUrl && tr.coverUrl) a.coverUrl = tr.coverUrl;
        }
        return [...map.values()]
          .map((a) => ({ key: a.key, name: a.name, none: !a.name, artists: [...a.artists.values()], tracks: a.tracks, coverUrl: a.coverUrl }))
          .sort((a, b) => (a.none !== b.none ? (a.none ? 1 : -1) : a.name.localeCompare(b.name, 'zh')));
      }, [tracks]);
      const albumLabel = (a) => a.none ? t('albumNone') : a.name;
      const albumSub = (a) => (a.artists.length === 1 ? a.artists[0] : a.artists.length > 1 ? fmt(t('albumVarious'), { n: a.artists.length }) : albumLabel(a))
        + ' · ' + fmt(t('albumTracks'), { n: a.tracks.length });
      const albumsShown = useMemo(() => {
        const m = queryMatcher(query);
        if (!m.nq) return albums;
        return albums.filter((a) => m.hit(a.name) || a.tracks.some((tr) => m.hit(tr.title, tr.artist)));
      }, [albums, query]);
      /* 专辑 tab 的四宫格：最常听的歌手的专辑封面（每张专辑一次）→ 按曲目数兜底；「随机播放一张专辑」= 真专辑（有名字）里随手点一张从头播 */
      const albumCovers = useMemo(() => {
        const real = albums.filter((a) => !a.none && a.coverUrl);
        const picked = [];
        const seen = new Set();
        const push = (a) => { if (!a || seen.has(a.key) || picked.length >= 4) return; seen.add(a.key); picked.push({ key: a.key, coverUrl: a.coverUrl }); };
        const top = histStats && Array.isArray(histStats.topArtists) ? histStats.topArtists : [];
        for (const a of top) {
          const k = String((a && a.name) || '').toLowerCase();
          push(real.find((x) => x.artists.some((ar) => ar.toLowerCase() === k)));
        }
        for (const a of [...real].sort((x, y) => y.tracks.length - x.tracks.length)) push(a);
        return picked;
      }, [albums, histStats]);
      const realAlbums = useMemo(() => albums.filter((a) => !a.none), [albums]);
      /* 三十六期：专辑横幅的播放键是否可用——至少一张专辑有音源才亮；否则禁用（点了也播不出） */
      const albumsPlayable = useMemo(() => realAlbums.some((a) => a.tracks.some((tr) => tr.audioUrl)), [realAlbums]);
      /* 三十五期：专辑的来源标——playTracks 的 opts.source；播放器原样存进 state.source，专辑墙 tile / 专辑页大封面用它判断「队列是不是从这张专辑来的」 */
      const albumSourceOf = (a) => ({ kind: 'album', key: a.key, name: a.name, artists: a.artists, count: a.tracks.length });
      const playAlbumFrom = (a, idx) => player.playTracks(a.tracks, idx, { source: albumSourceOf(a) });
      const playRandomAlbum = () => {
        const pool = realAlbums.filter((a) => a.tracks.some((tr) => tr.audioUrl));
        if (!pool.length) return;
        const a = pool[Math.floor(Math.random() * pool.length)];
        playAlbumFrom(a, 0);
      };
      const openAlbum = libTab === 'albums' && albumOpen ? albums.find((a) => a.key === albumOpen) || null : null;
      /* While the backend search is ready, its local list wins (it shares the
       * same normalization); otherwise fall back to instant client filtering. */
      const likedFiltered = useMemo(() => {
        const m = queryMatcher(query);
        if (!m.nq) return likedTracks;
        return likedTracks.filter((tr) => m.hit(tr.title, tr.artist, tr.album));
      }, [likedTracks, query]);
      /* 喜欢列表的「下一首播放 / 加入播放列表末尾」：整表都能直接播才给（行尾各列才对得齐） */
      const likesQueueable = useMemo(() => likedFiltered.length > 0 && likedFiltered.every((tr) => !!tr.audioUrl), [likedFiltered]);
      const searching = !!query.trim();
      const shownList = searching && searchState.status === 'ready' ? searchState.local : filtered;
      /* 「正在播的那首在这个列表里吗」——页头 / 工具栏 / 首页的播放按钮据此变成 暂停 / 继续，而不是从头重播。
       * 判据与行高亮完全一致（当前曲 ∈ 列表），不要求「队列 == 列表」：队列会因随机重排、追加、列表刷新而对不上，
       * 那样会出现「正在播这个列表里的歌，按钮却还是『播放』」。 */
      const curInLikes = useMemo(() => listHasCurrent(likedPlayable, currentId), [likedPlayable, currentId]);
      /* 当前曲是否在当前列表里（含搜索过滤）：决定当前行高亮、「定位」胶囊与首页卡片角标 */
      const curInList = useMemo(() => {
        if (!currentId) return false;
        const list = libTab === 'likes' ? likedFiltered : shownList;
        return list.some((tr) => tr && tr.id === currentId);
      }, [libTab, currentId, likedFiltered, shownList]);
      const curTrack = currentId ? currentTrack : null;

      // The queue is always the flat shown list, so grouped rows map back
      // to their flat index and next/prev keep walking the visible results.
      const playFromFiltered = useCallback((track) => {
        const index = shownList.indexOf(track);
        player.playTracks(shownList, index >= 0 ? index : 0);
      }, [shownList, player]);

      /* ---- 定位当前曲（列表页） ----
       * 规则一：只在「进入列表」时找一次当前行（切子页 / 首页「我喜欢」按钮 / 设置页「查看我喜欢」），
       *        滚到列表中间并闪一下；首次挂载不动（否则每次打开面板首页都被拉走）。
       * 规则二：切歌不跟随——用户正在浏览时列表自己跳走很烦。
       * 规则三：当前行滚出视野时，列表底部居中浮出「♪ 歌名 · 定位」胶囊，点一下滚回去。 */
      const listRef = useRef(null);
      const entryPending = useRef(false);
      const mountedRef = useRef(false);
      const onlineOpen = useOnline ? useOnline((s) => s.open) : null; /* §3.17：点开的在线歌单 */
      /* 四十一期：歌单 tab 的「生成歌单 / 新建歌单」收进 ListBar 右端那簇幽灵钮——两个弹窗的开关提升到这里，工具条动作由父级直接算出、零额外重渲 */
      const [plGen, setPlGen] = useState(false);
      const [plCreating, setPlCreating] = useState(false);
      const playlistsReady = usePlaylists ? usePlaylists((s) => s.status === 'ready') : false;
      /* 详情页开着时工具条那两枚不出（动作在详情页头里）：看本区上报的位置（libLoc.playlistId，与导航层同源） */
      const playlistDetailOpen = !!(useUi && useUi((s) => !!(s.libLoc && s.libLoc.tab === 'playlists' && s.libLoc.playlistId)));
      const [curRowVisible, setCurRowVisible] = useState(true);
      /* 三十二期④：定位 / 可见性观察同时认曲目单的当前行和封面墙的当前 tile（.dshm-song-current）
       * 三十六期：页头横幅的封面键也渲染在 .dshm-list 里、在播时同样带 .dshm-song-current，且排在所有行之前——
       * 必须排除，否则「定位当前曲」滚到的是横幅、可见性观察盯的也是横幅（当前行滚出视野时胶囊反而不出） */
      const CUR_SEL = '.dshm-row-current, .dshm-song-current:not(.dshm-libhero-cover)';
      const locateRow = useCallback((smooth) => {
        const listEl = listRef.current;
        if (!listEl || typeof listEl.querySelector !== 'function') return;
        const rowEl = listEl.querySelector(CUR_SEL);
        if (!rowEl) return;
        scrollRowIntoView(listEl, rowEl, smooth);
        if (!rowEl.classList || reducedMotion()) return;
        rowEl.classList.remove('dshm-row-flash');
        /* 强制回流，让同名动画能重新播放 */
        void rowEl.offsetWidth;
        rowEl.classList.add('dshm-row-flash');
        const done = () => rowEl.classList.remove('dshm-row-flash');
        if (typeof rowEl.addEventListener === 'function') rowEl.addEventListener('animationend', done, { once: true });
        if (typeof setTimeout === 'function') setTimeout(done, 1600);
      }, []);
      useEffect(() => {
        if (!mountedRef.current) { mountedRef.current = true; return; }
        entryPending.current = true;
      }, [libTab]);
      useEffect(() => {
        if (!entryPending.current) return;
        const listEl = listRef.current;
        if (!listEl || typeof listEl.querySelector !== 'function') return;
        const rowEl = listEl.querySelector(CUR_SEL);
        if (!rowEl) { entryPending.current = false; return; }
        entryPending.current = false;
        locateRow(false);
      }, [libTab, curInList, likedFiltered, shownList, locateRow]);
      /* §3.17：进了「歌单」就对一次登录态——哪些平台要出「在线歌单」那一块跟着变；已经拿过的平台不重拉 */
      useEffect(() => {
        if (libTab === 'playlists' && online && typeof online.sync === 'function') online.sync();
      }, [libTab, online]);
      /* 胶囊显隐：当前行是否完整在列表可视区内（IntersectionObserver 以列表为 root；顶部扣掉吸顶分组头的高度） */
      useEffect(() => {
        const listEl = listRef.current;
        if (!curInList || !listEl || typeof listEl.querySelector !== 'function' || typeof IntersectionObserver === 'undefined') {
          setCurRowVisible(true);
          return undefined;
        }
        const rowEl = listEl.querySelector(CUR_SEL);
        if (!rowEl) { setCurRowVisible(true); return undefined; }
        const io = new IntersectionObserver((entries) => {
          for (const en of entries) setCurRowVisible(en.isIntersecting);
        }, { root: listEl, threshold: 1, rootMargin: '-32px 0px 0px 0px' });
        io.observe(rowEl);
        return () => io.disconnect();
      }, [libTab, curInList, currentId, likedFiltered, shownList, listMode]);
      const locatePill = curInList && currentTrack && !curRowVisible
        ? h('button', {
            type: 'button', className: 'dshm-locate-pill',
            title: t('locateTitle'), 'aria-label': t('locateTitle'),
            onClick: () => locateRow(true),
          },
            h(EqBars, { playing }),
            h('span', { className: 'dshm-ellipsis dshm-locate-title' }, currentTrack.title || t('untitled')),
            h('span', { className: 'dshm-ellipsis dshm-locate-sub' }, '· ' + (currentTrack.artist || t('unknownArtist'))),
            h('span', { className: 'dshm-locate-go' }, t('locate')))
        : null;

      /* 二十五期：行上不再删文件（onDelete + 🗑 已撤）——删文件在设置页「已取消喜欢的歌 / 不喜欢的歌」名单里，见 SongListModal */
      async function onReveal(track) {
        try { setRowError(''); await library.reveal(track.id); }
        catch (err) { setRowError((err && err.message) || t('deleteFailed')); }
      }
      /* 导入的 ♥ 还没有本地音频：点一下 = 先入库（走核实下载管线），而不是只报「无法播放」 */
      const knownHit = (item) => (item && item.source && item.source.status === 'found' && item.source.hit ? item.source.hit : null);
      const likedPlaySeq = useRef(0);
      function playLiked(track) {
        if (!track.audioUrl) {
          /* §3.16 在线歌直接播（先取流后入库）：有条目 / 搜得到就开播平台流，取不到再回既有入库 / 提示流程；
           * inLibrary 为 true 的照旧直接播。整首优先：平台只给 30s 试听的不算取流结果（streamFirst 回 null）→ 先入库，
           * 入不了库才轮到试听（见 playLikedFallback）。 */
          if (warm && typeof warm.streamFirst === 'function' && track.inLibrary !== true) {
            const seq = ++likedPlaySeq.current;
            /* 点了新的歌立刻停掉上一首，不让上一首在寻源期间继续唱几秒 */
            if (player && typeof player.pause === 'function') player.pause();
            setPlayNotice('');
            let why = ''; // 平台为什么给不出整首（§3.16 第 4 步）：回退入库 / 提示时先说这一句
            warm.streamFirst(track, (r) => { why = streamWhyText(t, r); }).then((stream) => {
              if (seq !== likedPlaySeq.current) return;
              if (stream) { setPlayNotice(''); playLikedStream(track, stream); return; }
              playLikedFallback(track, why);
            }).catch(() => { if (seq === likedPlaySeq.current) playLikedFallback(track); });
            return;
          }
          if (track.inLibrary === false && download) {
            playLikedFallback(track);
            return;
          }
        }
        likedPlaySeq.current += 1;
        setPlayNotice('');
        const idx = likedPlayable.indexOf(track);
        player.playTracks(likedPlayable, idx >= 0 ? idx : 0, { source: { kind: 'likes' } });
      }
      /* 喜欢条目的平台流直接开播（id=preview:歌手::歌名；平台只给 30s 时带 preview，到点自动切） */
      function playLikedStream(track, stream) {
        player.playTracks([{
          id: 'preview:' + likeKey(track),
          title: track.title, artist: track.artist, album: track.album,
          coverUrl: track.coverUrl || null, audioUrl: stream.audioUrl, duration: null,
          durationMs: track.durationMs || null,
          sources: track.sources || null,
          preview: !!stream.preview,
          clipStartMs: stream.clipStartMs == null ? null : stream.clipStartMs,
        }], 0, { source: { kind: 'likes' } });
      }
      /* 无整首可播（或未启用取流）：走既有入库 / 提示流程；入不了库才轮到平台的 30s 试听（整首优先，试听排最后） */
      function playLikedFallback(track, why) {
        const head = !why ? '' : (/[。！？…]$/.test(why) ? why : (/[.!?]$/.test(why) ? why + ' ' : why + '。')); // 先说平台为什么给不出整首，再说接下来怎么办
        if (track.inLibrary === false && download) {
          /* 后台已找到可靠音源 → 直接置顶入库，不再当场搜（也就不会"没找到"） */
          if (!knownHit(track)) setPlayNotice(head + fmt(t('addMissingSearching'), { title: track.title }));
          else if (head) setPlayNotice(head);
          addMissing(track, { front: true });
          return;
        }
        const clip = warm && typeof warm.previewClip === 'function' ? warm.previewClip(track) : null;
        if (clip) { setPlayNotice(''); playLikedStream(track, clip); return; }
        setPlayNotice(head + t('topUnplayable'));
      }
      /* 「入库」：导入的喜欢条目还不在本地 → 主机 match 接口按「歌手 + 歌名（+ 时长/专辑/ISRC）」去 MusicBrainz 找原版录音
       * （结构化查询链 + 偏好原版评分 + 核实留档，规则只在主机端维护一份），命中交给既有下载管线
       * （每批 ≤20、串行、先核实再下载，只写 ~/Music/dsh-music）。
       * 自动没对上、但 MusicBrainz 上有接近的录音 → 弹候选让用户拍板：歌名相同的地翻唱太多，「正宗」由人确认最可靠。 */
      const [picker, setPicker] = useState(null);
      const matchBody = (item, extra) => ({
        artist: item.artist, title: item.title,
        album: item.album || null, durationMs: item.durationMs || null, isrc: item.isrc || null,
        key: item.key || null, ...(item.sources ? { sources: item.sources } : {}), ...(extra || {}),
      });
      async function addMissing(item, opts) {
        /* 十九期：这一行已在核实 / 排队 / 下载中 → 连点忽略（按钮此时已禁用，这里兜底双击 / 键盘重复触发） */
        if (addBusy(item)) return null;
        /* 十八期：当场核实的每一首都在右下角浮层里占一行（核实中… → 已交给下载 / 没找到 / 出错），点了立刻看得见 */
        const mid = download && download.matchBegin ? download.matchBegin(item, opts) : null;
        const done = (st, note) => { if (mid && download.matchEnd) download.matchEnd(mid, st, note) };
        try {
          /* 后台扫描已命中的直接用（不联网）；否则当场走完整匹配链（none/未扫描的条目） */
          const hit = knownHit(item);
          if (hit) { done('queued'); return enqueueHit(item, hit, opts); }
          if (!library.matchTrack) { done('none'); setPlayNotice(fmt(t('addMissingNone'), { title: item.title })); return null }
          const r = await library.matchTrack(matchBody(item));
          const found = r && r.hit && r.hit.verification ? r.hit : null;
          if (found) { likes.load(); done('queued'); return enqueueHit(item, found, opts) }
          const candidates = (r && Array.isArray(r.candidates) ? r.candidates : []).filter((c) => c && c.id && c.verification);
          if (candidates.length) { done('candidates'); setPicker({ item, candidates, opts: opts || {} }); return null }
          done('none');
          setPlayNotice(fmt(t('addMissingNone'), { title: item.title }));
          return null;
        } catch (err) {
          done('error', (err && err.message) || '');
          setPlayNotice((err && err.message) || t('downloadError'));
          return null;
        }
      }
      /* 弹窗里选定一个候选 → 主机从上次写回的候选里取、核实留档、写回 found → 置顶入库 */
      const [picking, setPicking] = useState(false);
      async function pickCandidate(cand) {
        const cur = picker;
        if (!cur || !cand || picking) return;
        setPicker(null);
        setPicking(true);
        try {
          const r = await library.matchTrack(matchBody(cur.item, { pick: cand.id }));
          if (!r || !r.hit) throw new Error(t('downloadError'));
          likes.load();
          await enqueueHit(cur.item, r.hit, cur.opts);
        } catch (err) {
          setPlayNotice((err && err.message) || t('downloadError'));
        } finally {
          setPicking(false);
        }
      }
      /* 单首点击 → front：置顶到待下载列表（正在下载的那首相让不了）；批量 → 排队尾 */
      async function enqueueHit(item, hit, opts) {
        /* 十九期：hit 附上喜欢条目 key → 下载状态按行回显（排队位次 / 下载百分比 / 失败原因）；主机 validate 只看 artist/title/verification */
        const payload = item && item.key ? { ...hit, key: item.key } : hit;
        const ok = await download.start([payload], opts);
        setPlayNotice(ok
          ? (opts && opts.front ? fmt(t('addMissingQueuedFront'), { title: item.title }) : t('addMissingQueued'))
          : (download.source.getSnapshot().error || t('downloadError')));
        return ok ? hit : null;
      }
      /* 「入库 N 首」（十八期）：整批交给主机入库任务（ingest.js）——逐首核实音源（已找到的直接用、近 7 天没找到的不重查），
       * 核实过的每凑 20 首交给下载管线串行下载；任务在主机端跑，面板切走也不中断，进度在右下角浮层里实时可见，可随时停止。
       * 以前是客户端当场浅层搜 30 首凑一批 20 首，用户得反复点；现在一次点完全部。 */
      /* 整条入库管线是否在跑 = 核实任务（ingest.js，几秒到几分钟）或下载队列（几小时）。
       * 0.8.12 之前只看核实任务：歌都核实过时任务几秒就结束、下载却要跑很久，按钮过早回到「一键入库 N 首」——
       * 用户以为没在跑、再点一下，第二次点击正好落在核实任务的几秒窗口里变成「停止入库」，把整批下载都取消了（2026-12-01 实际发生两次）。 */
      const dlRunning = !!dlSt.running;
      const pipelineRunning = ingestRunning || dlRunning;
      const pipelineBusy = pipelineRunning || (ingestSt.pending || 0) > 0;
      const ingestClickedAt = useRef(0);
      async function addMissingBatch() {
        if (!ingest || pipelineBusy || !likedMissing) return false;
        setPlayNotice(t('ingestStarted'));
        ingestClickedAt.current = Date.now();
        return ingest.start({ all: true });
      }
      /* 停止：核实阶段 → ingest.cancel()（停核实 + 取消本任务还没下载的）；下载阶段 → 按队列里还没下载完的 key 取消。
       * 刚点下「一键入库」的 1.5 s 内忽略点击：双击的第二下不该变成停止。 */
      function stopPipeline() {
        if (Date.now() - ingestClickedAt.current < 1500) return;
        if (ingestRunning && typeof ingest.cancel === 'function') { ingest.cancel(); return; }
        if (download && typeof download.cancel === 'function') {
          const keys = (dlSt.items || []).filter((it) => it && it.key && (it.status === 'pending' || it.status === 'downloading')).map((it) => it.key);
          download.cancel(keys.length ? { keys } : { all: true });
        }
      }
      /* 十九期·停止 → 0.8.12·合一：页头只留这一枚按钮——
       *   空闲：「⬇ 入库 N 首」，N 就是还没入库的数量（不再另挂"N 首还没入库"胶囊）；首页页头不放这枚（那里是「播放」），入口在喜欢页页头与空态；
       *   核实中：「■ 停止入库 · 已处理/总数」；下载中：「■ 停止入库 · 下载 已处理/总数」——进度都在按钮里（明细在右下角浮层），
       *               点它 = 停止核实 / 取消还没下载的歌（已下载的保留），误操作有回头路；
       *   其它在途（已交给核实、队列还没接）：转圈禁用。
       * 两处入口（我喜欢页头 / 空态主按钮）共用；0.8.13 起曲库首页头部改为「播放」直达喜欢列表。 */
      const ingestCta = ({ size = 12, primary = false, quiet = false } = {}) => {
        const idleLabel = fmt(t('addMissingBatch'), { n: likedMissing });
        const runningLabel = ingestRunning
          ? fmt(t('ingestStopProgress'), { done: ingestSt.done || 0, total: ingestSt.total || 0 })
          : fmt(t('ingestStopDownloading'), { done: dlSt.done || 0, total: dlSt.total || 0 });
        return (pipelineRunning && ingest)
          ? h('button', {
              type: 'button',
              className: quiet ? 'dshm-chipbtn dshm-chipbtn-stop dshm-listbar-quiet' : 'dshm-chipbtn dshm-chipbtn-stop',
              title: t('ingestStopHint'), 'aria-label': t('ingestStopAll'), onClick: stopPipeline,
            }, h(IconSquare, { size }), runningLabel)
          : h('button', {
              type: 'button',
              className: primary ? 'dshm-chipbtn dshm-chipbtn-primary' : quiet ? 'dshm-chipbtn dshm-listbar-quiet' : 'dshm-chipbtn',
              disabled: pipelineBusy,
              title: t('addMissingBatchHint'), 'aria-label': idleLabel,
              onClick: () => addMissingBatch(),
            }, pipelineBusy ? h(IconRefresh, { size, className: 'dshm-spin' }) : h(IconDownload, { size }),
              idleLabel);
      };

      const renderRow = (tr, i) => h(TrackRow, {
        key: tr.id || i, track: tr, index: i,
        isCurrent: currentId === tr.id, playing,
        onPlay: playFromFiltered, onToggle: player.toggle, onReveal, onOpenArtist: openArtistPage, likes, useLikes, t,
        onPlayNext: (tr) => player.playNext(tr), /* §3.4 */
        onQueueEnd: (tr) => player.queueEnd(tr),
      });
      /* 三十二期：封面墙形态——同一份 shownList / 分组，tile 点一下 = 从这首起播整个筛选结果
       * 三十九期：与收听历史同一面墙（dshm-wall-compact：同一密度、同一条四钮操作条）；专辑页的曲目墙也走这里 */
      const wallTracks = (list, onPlay) => h(SongWall, {
        className: 'dshm-wall-compact', items: list, isCurrent: (tr) => currentId === tr.id, playing, t, likes, useLikes,
        onPlay, onToggle: player.toggle, onOpenArtist: openArtistPage,
        onQueue: (tr, where) => (where === 'end' ? player.queueEnd(tr) : player.playNext(tr)),
      });

      function RemoteRow(item, i) {
        const isArtist = item.kind === 'artist';
        const name = isArtist ? (item.name || item.artist || '') : (item.title || '');
        /* 歌手结果：整行就是入口（右侧只留一枚安静的 ›），不再每行一颗「查看歌手」按钮，也不再重复「歌手 · 歌手」 */
        const sub = isArtist
          ? (item.profile || t('searchTypeArtist'))
          : (item.artist || '') + (item.album ? ' · ' + item.album : '');
        const body = h(React.Fragment, null,
          isArtist
            ? h(ArtistAvatar, { name, size: 40, service: artistImages, useArtistImages })
            : h('div', { className: 'dshm-tile', style: { width: 40, height: 40 } }, h(IconNote, { size: 15 })),
          h('div', { className: 'dshm-row-info' },
            h('div', { className: 'dshm-row-title dshm-ellipsis' }, name),
            h('div', { className: 'dshm-row-sub dshm-ellipsis' },
              isArtist || !item.artist
                ? sub
                : h(React.Fragment, null,
                    h('button', {
                      type: 'button', className: 'dshm-row-sub-btn',
                      title: t('artistOpen'), 'aria-label': t('artistOpen'),
                      onClick: (e) => { e.stopPropagation(); openArtistPage(item.artist); },
                    }, item.artist),
                    item.album ? ' · ' + item.album : ''))),
          isArtist
            ? h('span', { className: 'dshm-row-tail dshm-row-chev', 'aria-hidden': true }, h(IconChevronUp, { size: 14, style: { transform: 'rotate(90deg)' } }))
            : h('div', { className: 'dshm-row-remote-tail' },
              h(LocalBadge, { t, item, likes, useLikes, useLibrary, download, useDownload, useIngest }),
              ...queueButtons(t, (it, where) => queueSong(it, where, player, tracks, warm, setPlayNotice, t), item, warm ? warm.isPending(item) : false, 14, 'dshm-row-remote-q'),
              h('button', {
                type: 'button', className: 'dshm-chipbtn dshm-chipbtn-ghost',
                onClick: () => playRemote(item),
                title: t('previewLabel'), 'aria-label': t('previewLabel'),
              }, h(IconPlay, { size: 13 }))));
        return isArtist
          ? h('div', {
              className: 'dshm-row dshm-row-click', key: 'r' + i, role: 'button', tabIndex: 0,
              title: t('artistOpen'),
              onClick: () => openArtistPage(name),
              onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openArtistPage(name); } },
            }, body)
          : h('div', { className: 'dshm-row', key: 'r' + i, role: 'listitem' }, body);
      }

      const busy = status === 'loading';

      let content;
      const remoteList = searching && searchState.status === 'ready' ? searchState.remote : [];
      /* 三十三期⑥：歌曲 tab 顶部挂曲库横幅（和「我喜欢」tab 的横幅同一个位置、同一套骨架）；搜索时让位给结果。
       * 三十六期：封面即播放键——「随机播放整个曲库」（playAll 随机起点）；当前曲在列表里 → 暂停 / 继续 */
      /* 耳朵年鉴上架：年末年初（12 月 1 日 – 1 月 14 日）且今年记录够厚（≥ 30 次）就在曲库首页横幅上面摆一本；其余月份走历史页正门 */
      const rptHead = libTab === 'songs' && !searching && openView && histStats && (histStats.totalPlays || 0) >= 30 && rptInSeason() /* histStats = 历史页那份统计（上面已取） */
        ? h(ReportEntry, { t, year: rptYear(), covers: libCovers, fresh: !rptOpened(rptYear()), sub: fmt(t('rptEntrySub'), { n: statInt(histStats.totalPlays) }), className: 'dshm-rpt-entry-home', onOpen: () => openView('report', { reportKind: 'year' }) })
        : null;
      const libHead = libTab === 'songs' && !searching && tracks.length > 0
        ? h('div', { className: 'dshm-tabhero' }, h(TabHero, {
            t, label: t('tabLibrary'), covers: libCovers, strip: true,
            title: fmt(t('libHeroTitle'), { songs: fmt(t('playlistGenSongs'), { n: tracks.length }), dur: heroDur(t, libStats.sec) }),
            sub: fmt(t('libHeroSub'), { a: libStats.artists, b: libStats.albums }),
            play: { active: curInList, playing, scope: t('tabHeroScopeLibrary'), onPlay: () => player.playAll(shownList), onToggle: player.toggle },
          }))
        : null;
      /* 三十三期⑦：专辑 tab 横幅——四宫格 = 最常听歌手的专辑封面。
       * 三十六期：封面即播放键——「随机播放一张专辑」（没有一张专辑有音源时禁用）；队列来自某张专辑 → 暂停 / 继续 */
      const albumHead = libTab === 'albums' && !searching && realAlbums.length > 0
        ? h('div', { className: 'dshm-tabhero' }, h(TabHero, {
            t, label: t('libAlbums'), covers: albumCovers,
            title: fmt(t('albumHeroTitle'), { n: realAlbums.length }),
            sub: fmt(t('albumHeroSub'), { a: libStats.artists, k: tracks.length }),
            play: { active: !!albumSource, playing, scope: t('tabHeroScopeAlbum'), disabled: !albumsPlayable, onPlay: playRandomAlbum, onToggle: player.toggle },
          }))
        : null;
      /* 三十三期⑦：「我喜欢」tab 横幅——四宫格 = 最近添加的 4 首有封面的。
       * 三十六期：封面即播放键——「随机播放我喜欢」（队列 source 标 likes）；当前曲 ∈ 喜欢 → 暂停 / 继续 */
      const likesCovers = useMemo(() => likedTracks.filter((tr) => tr.coverUrl).slice(0, 4), [likedTracks]);
      const likesFirst = likedPlayable[0] || null;
      /* 三十三期④：曲库分段键——歌曲 / 专辑 / 歌单 / 我喜欢，四枚平级 */
      const segBtn = (key, label, icon) => h('button', {
        type: 'button', role: 'tab', className: cx('dshm-seg-btn', key !== 'songs' && key !== 'albums' && 'dshm-seg-btn-' + key, libTab === key && 'dshm-seg-btn-on'),
        'aria-selected': libTab === key, onClick: () => setLibTab(key),
      }, icon ? h(icon, { size: 12 }) : null, label);
      const coverStyle = { width: '100%', height: '100%', borderRadius: 0, border: 0, background: 'transparent' };
      if (libTab === 'playlists') {
        /* 三十三期：歌单子页（列表 ⇄ 详情都在 PlaylistsSection 内部）；三十六期：详情开合回报给曲库（导航层据此记住 / 退出这一层）
         * §3.17：点开一张在线歌单 → 整页换成它的曲目（滚到底自动取下一页），返回钮回到歌单列表 */
        content = onlineOpen
          ? h('div', { className: 'dshm-list', ref: listRef, onScroll: (e) => {
              const el = (e && e.currentTarget) || null;
              if (el && online && typeof online.loadMore === 'function' && el.scrollTop + el.clientHeight >= el.scrollHeight - 240) online.loadMore();
            } }, h(OnlinePlaylistView, { t, online, useOnline, player, usePlayer, likes, useLikes, useLibrary, download, useDownload, useIngest, listMode, openArtistPage }))
          : h(PlaylistsSection, { t, playlists, usePlaylists, player, usePlayer, tracks, likes, useLikes, openArtistPage, genWish, onGenWishDone, listMode, openWish, onOpenWishDone, coverAccent,
            online, useOnline, gen: plGen, creating: plCreating, onGenChange: setPlGen, onCreatingChange: setPlCreating,
            onOpenIdChange: (id) => { playlistIdRef.current = id || null; reportLoc(); } });
      } else if (libTab === 'likes') {
        /* 三十三期④：「我喜欢」是第四个 tab——封面横幅 + 完整喜欢列表（曲目单 / 封面墙跟随形态键）。
         * 首数放工具条计数位（含后台找音源的旋转标），「入库 N 首」在横幅副标题里；搜索时只留结果列表。
         * 三十三期⑦：横幅换成四宫格骨架（最近添加的 4 首有封面的），不再依赖「前 3 首有封面」——以前前几首没入库/没封面时整条横幅会消失。 */
        const favsHead = searching || !likesFirst ? null : h('div', { className: 'dshm-tabhero' }, h(TabHero, {
            key: 'favs-hero', t, label: t('favsTitle'), covers: likesCovers,
            title: fmt(t('playlistGenSongs'), { n: likeItems.length }),
            sub: fmt(t('likesHeroSub'), { n: likedTracks.length }),
            play: { active: curInLikes, playing, scope: t('tabHeroScopeLikes'), onPlay: () => player.playAll(likedPlayable, { source: { kind: 'likes' } }), onToggle: player.toggle },
          }));
        content = likeItems.length === 0
          ? h(EmptyState, {
              icon: h(IconHeart, { size: 28 }),
              title: t('likesEmptyTitle'), body: t('likesEmptyBody'),
            }, h('div', { className: 'dshm-state-actions' },
                likedSync ? h('button', {
                  type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary',
                  onClick: () => openSettings('liked'),
                }, h(IconImport, { size: 14 }), t('importBtn')) : null,
                h('button', {
                  type: 'button', className: cx('dshm-chipbtn', likedSync && 'dshm-chipbtn-plain'),
                  onClick: () => setLibTab('songs'),
                }, h(IconNote, { size: 14 }), t('goLibrary'))))
          : likedFiltered.length === 0
            ? h(EmptyState, {
                icon: h(IconSearch, { size: 28 }),
                title: '“' + query.trim() + '”', body: t('searchNoLocal'),
              })
            : listMode === 'wall'
              ? h('div', { className: 'dshm-list dshm-list-wall', ref: listRef },
                  favsHead,
                  h(SongWall, {
                    className: 'dshm-wall-compact', items: likedFiltered,
                    isCurrent: (tr) => currentId === tr.id, playing, t, likes, useLikes, onOpenArtist: openArtistPage,
                    onPlay: (tr) => playLiked(tr), onToggle: player.toggle, hintOf: (tr) => (tr.audioUrl ? '' : t('favsCardMuted')),
                    onQueue: (tr, where) => (tr.audioUrl ? (where === 'end' ? player.queueEnd(tr) : player.playNext(tr)) : null),
                  }),
                  locatePill)
            : h('div', { className: 'dshm-list', ref: listRef },
                favsHead,
                likedFiltered.map((tr, i) => h(TrackRow, {
                  key: tr.id || ('liked' + i), track: tr, index: i,
                  isCurrent: currentId === tr.id, playing, muted: tr.muted,
                  onPlay: playLiked, onToggle: player.toggle, onOpenArtist: openArtistPage, likes, useLikes, t,
                  /* 行尾「入库」只给「导入且不在曲库」的条目（有 audioUrl 的已在曲库）；
                     已在曲库的行留同宽空位（addSlot），♥ / 👎 / 播放各列逐行对齐 */
                  addSlot: true,
                  add: tr.key ? addMap.get(tr.key) : null,
                  onAdd: download && !tr.inLibrary && !tr.audioUrl ? (tr2) => addMissing(tr2, { front: true }) : null,
                  /* 「下一首播放 / 加入播放列表末尾」：整表都能直接播才给（行尾各列才对得齐，同歌单详情） */
                  onPlayNext: likesQueueable ? (tr2) => player.playNext(tr2) : null,
                  onQueueEnd: likesQueueable ? (tr2) => player.queueEnd(tr2) : null,
                })),
                locatePill);
      } else if (status === 'loading' && tracks.length === 0) {
        content = h('div', { className: 'dshm-list' }, h(SkeletonRows));
      } else if (status === 'error' && tracks.length === 0) {
        content = h(EmptyState, {
          icon: h(IconAlert, { size: 30 }), tone: 'error',
          title: t('loadError'),
          body: (error || '') + ' ' + t('scanFailedHint'),
        }, h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => library.load() }, t('retry')));
      } else if (status === 'ready' && tracks.length === 0 && likedMissing > 0) {
        /* 首启「点开就响」：刚导入喜欢列表且曲库为空时，不再先推着人等批量入库，点一下主按钮直接在线开听 */
        const playFirstLiked = () => {
          if (likedTracks[0]) playLiked(likedTracks[0]);
          setLibTab('likes');
        };
        content = h(EmptyState, {
          icon: h(IconHeart, { size: 30, style: { color: 'var(--dshm-love)' } }),
          title: t('emptyLikedTitle'), body: t('emptyLikedBody'),
        },
          h('div', { className: 'dshm-empty-ctas' },
            h('button', {
              type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary',
              onClick: playFirstLiked,
            }, h(IconPlay, { size: 14 }), t('emptyPlayLikedCta')),
            download ? ingestCta({ size: 14 }) : null,
            h('button', {
              type: 'button', className: 'dshm-chipbtn',
              onClick: () => setLibTab('likes'),
            }, h(IconQueue, { size: 14 }), t('libTabLikes')),
            h('button', {
              type: 'button', className: 'dshm-chipbtn',
              onClick: () => { if (searchRef.current) searchRef.current.focus(); },
            }, h(IconSearch, { size: 14 }), t('emptySearchCta'))));
      } else if (status === 'ready' && tracks.length === 0) {
        content = h(EmptyState, {
          icon: h(PluginLogo, { size: 44, alt: '' }),
          title: t('emptyLibraryTitle'), body: t('emptyLibraryBody'),
        },
          h('div', { className: 'dshm-empty-ctas' },
            h('button', {
              type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary',
              onClick: () => { if (searchRef.current) searchRef.current.focus(); },
            }, h(IconSearch, { size: 14 }), t('emptySearchCta')),
            h('button', {
              type: 'button', className: 'dshm-chipbtn',
              onClick: () => library.rescan(),
            }, h(IconRefresh, { size: 14 }), t('emptyRescanCta')),
            /* Spotify 同步 / 导入喜欢列表 都在「设置」里 */
            h('button', {
              type: 'button', className: 'dshm-chipbtn', title: t('settingsHint'),
              onClick: () => openSettings('liked'),
            }, h(IconGear, { size: 14 }), t('settingsTitle'))),
          h('div', { className: 'dshm-empty-dirs' },
            h('div', { className: 'dshm-empty-dirs-head' }, t('emptyAddDirHint')),
            ['~/Music/dsh-music', '~/Music/spotify-liked', '~/Music/Music/Media.localized']
              .map((d) => h('code', { key: d, className: 'dshm-empty-dir' }, d)),
            h('div', { className: 'dshm-count' }, t('emptyDirNote'))));
      } else if (searching && searchState.status === 'loading') {
        content = h('div', { className: 'dshm-list' }, h(SkeletonRows));
      } else if (shownList.length === 0 && remoteList.length === 0) {
        content = h(EmptyState, {
          icon: h(IconSearch, { size: 28 }),
          title: query.trim() ? '“' + query.trim() + '”' : t('searchEmpty'),
          body: query.trim() ? t('searchNoLocal') : t('searchEmpty'),
        });
      } else if (libTab === 'albums' && openAlbum) {
        /* 专辑页：返回 · 大封面（= 播放 / 暂停 / 继续键）· 歌手 / 专辑名 / N 首 ·（单一歌手时）歌手名进歌手页 · 这张专辑的封面墙 */
        const at = openAlbum.tracks;
        const albumCur = !!(albumSource && albumSource.key === openAlbum.key); // 队列是不是从这张专辑来的
        content = h('div', { className: 'dshm-list dshm-list-albums', ref: listRef },
          h('div', { className: 'dshm-albpage' },
            h('button', {
              type: 'button', className: 'dshm-chipbtn dshm-alb-back', title: t('albumBack'),
              onClick: () => setAlbumOpen(null),
            }, h(IconChevronLeft, { size: 14 }), t('albumBack')),
            h('div', { className: 'dshm-alb-hero' },
              /* 三十五期：大封面 = 播放键（页里唯一的播放入口，中心键常显）：队列来自这张专辑 → 暂停 / 继续；否则 从第一首播整张专辑，并打上专辑来源标 */
              h('button', {
                type: 'button', className: cx('dshm-alb-cover dshm-alb-cover-lg dshm-alb-hero-play', albumCur && 'dshm-song-current'),
                'data-on': albumCur && playing ? 'true' : undefined,
                'aria-label': albumCur ? (playing ? t('pause') : t('resume')) : t('playAlbum'),
                title: (albumCur ? (playing ? t('pause') : t('resume')) : t('playAlbum')) + ' · ' + albumLabel(openAlbum),
                disabled: !albumCur && at.length === 0,
                onClick: () => { if (albumCur) player.toggle(); else playAlbumFrom(openAlbum, 0); },
              },
                h(Thumb, { src: openAlbum.coverUrl, size: 120, glyph: h(IconDisc, { size: 36 }), style: coverStyle }),
                h('span', { className: 'dshm-song-ico', 'aria-hidden': true }, h(albumCur && playing ? IconPause : IconPlay, { size: 22 })),
                albumCur && playing ? h('span', { className: 'dshm-song-eq', 'aria-hidden': true }, h('span', { className: 'dshm-eq dshm-eq-on' }, h('i'), h('i'), h('i'))) : null),
              h('div', { className: 'dshm-alb-text' },
                openAlbum.artists.length
                  ? h('span', { className: 'dshm-alb-kicker' }, openAlbum.artists.length === 1 ? openAlbum.artists[0] : fmt(t('albumVarious'), { n: openAlbum.artists.length }))
                  : null,
                h('h2', { className: 'dshm-alb-name' }, albumLabel(openAlbum)),
                h('span', { className: 'dshm-alb-sub' }, fmt(t('albumTracks'), { n: at.length })),
                /* 播放 / 暂停 / 继续 / 播放专辑 都在封面上；这里只剩次级动作：去歌手页 */
                openAlbum.artists.length === 1
                  ? h('div', { className: 'dshm-alb-acts' },
                      h('button', { type: 'button', className: 'dshm-chipbtn', title: t('artistOpen'), onClick: () => openArtistPage(openAlbum.artists[0]) },
                        h(IconNote, { size: 13 }), openAlbum.artists[0]))
                  : null)),
            wallTracks(at, (tr) => playAlbumFrom(openAlbum, Math.max(0, at.indexOf(tr)))),
          ),
          locatePill);
      } else if (libTab === 'albums') {
        content = h('div', { className: 'dshm-list dshm-list-albums', ref: listRef },
          albumHead,
          albumsShown.length
            ? h('div', { className: 'dshm-albums', role: 'list' },
                /* 三十五期：专辑 tile 与歌单 tile 同形态——封面 / 文字进专辑页，封面正中常显的键 = 播放专辑 / 暂停 / 继续（在播看队列来源标） */
                albumsShown.map((a) => h(AlbumTile, {
                  key: a.key, t, a, label: albumLabel(a), sub: albumSub(a),
                  isCurrent: !!(albumSource && albumSource.key === a.key), playing,
                  onPlay: () => playAlbumFrom(a, 0), onToggle: player.toggle, onOpen: () => setAlbumOpen(a.key),
                })))
            : h(EmptyState, { icon: h(IconDisc, { size: 28 }), title: '“' + query.trim() + '”', body: t('searchNoLocal') }),
          locatePill);
      } else if (listMode === 'wall') {
        content = h('div', { className: 'dshm-list dshm-list-wall', ref: listRef },
          rptHead,
          libHead,
          wallTracks(shownList, playFromFiltered),
          remoteList.length > 0
            ? h('section', null,
                h('div', { className: 'dshm-group-head' },
                  h(IconSearch, { size: 14 }),
                  h('span', { className: 'dshm-ellipsis' }, t('searchWebTitle')),
                  h('span', { className: 'dshm-group-count' }, remoteList.length + ' ' + t('tracksUnit'))),
                /* 三十九期：同一页里的两面墙同一密度（本地结果在上、网络结果在下） */
                h(SongWall, { className: 'dshm-wall-compact dshm-wall-remote', items: remoteList.filter((it) => it.kind !== 'artist'), t, likes, useLikes,
                  onPlay: playRemote, onToggle: player.toggle, onOpenArtist: openArtistPage, warm, useWarm,
                  onQueue: (it, where) => queueSong(it, where, player, tracks, warm, setPlayNotice, t) }),
                remoteList.filter((it) => it.kind === 'artist').map((item, i) => RemoteRow(item, i)))
            : null,
          locatePill);
      } else {
        content = h('div', { className: 'dshm-list', ref: listRef },
          rptHead,
          libHead,
          shownList.map((tr, i) => renderRow(tr, i)),
          remoteList.length > 0
            ? h('section', null,
                h('div', { className: 'dshm-group-head' },
                  h(IconSearch, { size: 14 }),
                  h('span', { className: 'dshm-ellipsis' }, t('searchWebTitle')),
                  h('span', { className: 'dshm-group-count' }, remoteList.length + ' ' + t('tracksUnit'))),
                remoteList.map((item, i) => RemoteRow(item, i)))
            : null,
          shownList.length === 0 && remoteList.length > 0 && searching
            ? h('div', { className: 'dshm-lyrics-hint', style: { padding: '4px 8px' } }, t('searchNoLocal'))
            : null,
          locatePill);
      }

      return h(React.Fragment, null,
        sync ? h(SyncPanel, { t, sync, useSync }) : null,
        rowError ? h('div', { className: 'dshm-errorline', role: 'alert', style: { margin: '8px 24px 0' } }, rowError) : null,
        /* 三十三期④：「我喜欢」卡片架不再是曲库首页的架子，整体搬进第四个 tab（见上面 libTab === 'likes' 分支） */
        /* 三十三期④：四个 tab 共用一条 ListBar：分段键 · 搜索 · 计数 · 入库 N 首（只在我喜欢）· 模式键 · 封面键。
         * 主动作簇贴右缘；歌单 tab 的首数在自己的内容区里（在播的是哪张说在工具条提示里），计数位留空。
         * 三十五期②：播放键整体退场——歌曲 tab 右端那枚「播放全部」与页头横幅「随机播放」是同一个 player.playAll（随机起播），且每个 tile 的封面正中已有播放键；三态（暂停 / 继续）由当前行 / 当前 tile 的键和迷你条承担。
         * 「喜欢列表同步」齿轮不在这里（与顶栏设置重复，从设置页「喜欢列表同步」一节进）。 */
        h(ListBar, {
          t, query, setQuery, searchRef, mode, player, now: nowKey, listMode: libTab === 'albums' ? undefined : listMode, onToggleListMode: setListMode,
          syncRunning: !!(sync && syncState === 'running'),
          onSyncClick: () => openSettings('liked'),
          count: libTab === 'playlists'
            ? null
            : libTab === 'likes'
              /* 「我喜欢」：N 首 + 后台找音源的旋转小图标（进度放进 tooltip），与原页头一致 */
              ? (query
                ? fmt(t('searchMatchedCount'), { shown: likedFiltered.length, total: likeItems.length })
                : h(React.Fragment, null,
                    likeItems.length + ' ' + t('tracksUnit'),
                    scanRunning
                      ? h('span', {
                        className: 'dshm-count-spin', role: 'status', 'aria-live': 'polite',
                        title: fmt(t('scanProgress'), { done: likesScan.done || 0, total: (likesScan.done || 0) + (likesScan.pending || 0), found: likesScan.found || 0 }) + ' · ' + t('scanHint'),
                      }, h(IconRefresh, { size: 11, className: 'dshm-spin' }))
                      : null))
              : (query || (busy && tracks.length === 0)
                ? (busy && tracks.length === 0 ? t('rescanning')
                  : fmt(t('searchMatchedCount'), { shown: shownList.length, total: tracks.length }))
                : tracks.length ? tracks.length + ' ' + t('tracksUnit') : null),
          leading: h('div', { className: 'dshm-seg', role: 'tablist', 'aria-label': t('tabLibrary') },
            segBtn('songs', t('libSongs')),
            segBtn('albums', t('libAlbums')),
            segBtn('playlists', t('libPlaylists'), IconSparkles),
            segBtn('likes', t('libTabLikes'), IconHeart)),
          before: libTab === 'likes' && (likedMissing > 0 || pipelineRunning) && download && ingest ? ingestCta({ size: 12, quiet: true }) : null,
          /* 四十一期：歌单 tab 的「生成歌单 / 新建歌单」——与模式键 / 正在播放键同一簇 32px 幽灵图标钮（曲库空时「生成」禁用；详情页开着时不出，动作在详情页头里） */
          tools: libTab === 'playlists' && playlistsReady && !playlistDetailOpen
            ? h('div', { className: 'dshm-listbar-acts', role: 'group', 'aria-label': t('libPlaylists') },
                h('button', {
                  type: 'button', className: 'dshm-chipbtn dshm-chipbtn-icon dshm-listbar-act', title: t('playlistGen'), 'aria-label': t('playlistGen'),
                  disabled: tracks.length === 0, onClick: () => setPlGen(true),
                }, h(IconSparkles, { size: 15 })),
                h('button', {
                  type: 'button', className: 'dshm-chipbtn dshm-chipbtn-icon dshm-listbar-act', title: t('playlistNew'), 'aria-label': t('playlistNew'),
                  onClick: () => setPlCreating(true),
                }, h(IconPlus, { size: 15 })))
            : null,
        }),
        playNotice
          ? h('div', { className: 'dshm-mode-hint', style: { margin: '0 20px 6px', textAlign: 'right' }, role: 'status' }, playNotice)
          : null,
        content,
        picker ? h(MatchPicker, { t, picker, busy: picking, onPick: pickCandidate, onCancel: () => setPicker(null) }) : null);
    }

