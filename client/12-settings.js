
    function CitySearch({ t, api, onPick }) {
      const [query, setQuery] = useState('');
      const [result, setResult] = useState(null);
      const seq = useRef(0);
      useEffect(() => () => { seq.current++; }, []);
      const search = async (e) => {
        e.preventDefault();
        if (query.trim().length < 2 || result === 'weatherLoading') return;
        const id = ++seq.current;
        setResult('weatherLoading');
        try {
          const data = await api.cities(query.trim(), t('weatherLanguage'));
          const cities = data.results.map(weatherCity).filter(Boolean);
          if (id === seq.current) setResult(cities.length ? cities : 'weatherEmpty');
        } catch {
          if (id === seq.current) setResult('weatherSearchFailed');
        }
      };
      return h('div', { className: 'dshm-weather-search' },
        h('form', { onSubmit: search },
          h('input', {
            className: 'dshm-winput', 'aria-label': t('weatherCity'), placeholder: t('weatherCity'),
            value: query, maxLength: 80, autoComplete: 'off',
            onChange: (e) => { seq.current++; setQuery(e.target.value); setResult(null); },
          }),
          h('button', { className: 'dshm-chipbtn', type: 'submit', disabled: query.trim().length < 2 || result === 'weatherLoading' }, t('weatherSearch'))),
        h('div', { role: 'status' }, Array.isArray(result)
          ? result.map((c, i) => h('button', { key: i, type: 'button', className: 'dshm-chipbtn', onClick: () => onPick(c) }, c.label))
          : result ? t(result) : null));
    }

    function WeatherSettings({ t, weather }) {
      const { city, current, api, preview, scene, phase, cover, togglePreview, choose } = weather;
      const [picking, setPicking] = useState(false);
      const pick = (value) => { setPicking(false); choose(value); };
      const link = (url, text) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text);
      return h('section', { className: 'dshm-set-group dshm-set-section', 'aria-label': t('weatherTitle') },
        h('h3', { className: 'dshm-set-group-title' }, t('weatherTitle')),
        h('div', { className: 'dshm-set-card dshm-weather-card' },
          scene ? h('img', {
            key: scene + phase, className: 'dshm-weather-art', alt: '', 'aria-hidden': true, draggable: false,
            src: resolveUrl('/dsh-music/weather.svg?scene=' + scene + '&phase=' + phase),
            onError: (e) => { e.currentTarget.style.display = 'none'; },
          }) : null,
          h(SettingRow, {
            label: t('weatherFollow'), labelId: 'dshm-weather-label',
            desc: h('div', { className: 'dshm-set-row-desc' }, t('weatherHint'), ' ',
              h('button', { type: 'button', className: 'dshm-weather-link', onClick: togglePreview, 'aria-pressed': preview },
                t(preview ? 'weatherStop' : 'weatherPreview'))),
            control: h(SettingSwitch, {
              checked: !!city || picking, labelledBy: 'dshm-weather-label',
              onChange: (on) => on ? setPicking(true) : pick(null),
            }),
          }, city || picking ? h(React.Fragment, null,
            city ? h('div', { className: 'dshm-weather-place' },
              h('span', { role: 'status' }, city.label, ' · ', t(!current ? 'weatherLoading' : current.scene ? 'weather_' + current.scene : 'weatherFailed')),
              h('button', { type: 'button', className: 'dshm-weather-link', onClick: () => setPicking(!picking) }, t(picking ? 'cancelBtn' : 'weatherChange'))) : null,
            picking ? h('p', { className: 'dshm-set-row-desc' }, t('weatherPrivacy')) : null,
            picking ? h(CitySearch, { t, api, onPick: pick }) : null,
            h('div', { className: 'dshm-set-row-desc' }, t('weatherSource'),
              link('https://open-meteo.com/', 'Open-Meteo'), ' / ', link('https://www.geonames.org/', 'GeoNames'), ' · ',
              link('https://creativecommons.org/licenses/by/4.0/', 'CC BY 4.0'))) : null),
          cover ? h(SnowDrift, cover) : null));
    }

    function settingsTabFor(section) {
      if (section === 'taste' || section === 'lib' || section === 'library') return 'library';
      if (section === 'play' || section === 'playback') return 'playback';
      if (section === 'bg' || section === 'theme' || section === 'appearance') return 'appearance';
      if (section === 'data' || section === 'about' || section === 'lists') return 'data';
      return 'sync';
    }

    function SettingSwitch({ checked, onChange, labelledBy, disabled }) {
      return h('button', {
        type: 'button', role: 'switch', 'aria-checked': !!checked, 'aria-labelledby': labelledBy,
        disabled: !!disabled,
        className: cx('dshm-switch', checked && 'dshm-switch-on'),
        onClick: () => { if (!disabled && onChange) onChange(!checked); },
      }, h('span', { className: 'dshm-switch-thumb', 'aria-hidden': true }));
    }

    function SettingSegmented({ options, value, onChange, labelledBy, ariaLabel }) {
      return h('div', {
        className: 'dshm-set-seg', role: 'radiogroup',
        'aria-labelledby': labelledBy, 'aria-label': ariaLabel,
      }, options.map((opt) => h('button', {
        key: String(opt.value), type: 'button', role: 'radio', 'aria-checked': value === opt.value,
        className: cx('dshm-set-seg-btn', value === opt.value && 'dshm-set-seg-on'),
        onClick: () => onChange && onChange(opt.value),
      }, opt.label)));
    }

    function SettingRow({ label, labelId, desc, status, control, children, className }) {
      return h('div', { className: cx('dshm-set-row', className) },
        h('div', { className: 'dshm-set-row-main' },
          h('div', { className: 'dshm-set-row-copy' },
            label ? h('div', { className: 'dshm-set-row-label', id: labelId }, label) : null,
            desc ? (typeof desc === 'string' ? h('p', { className: 'dshm-set-row-desc dshm-whint' }, desc) : desc) : null,
            status || null),
          control ? h('div', { className: 'dshm-set-row-ctl' }, control) : null),
        children ? h('div', { className: 'dshm-set-row-sub' }, children) : null);
    }

    /* §4.2 清空插件数据弹窗：主面板只留一行摘要，明细列表与二次确认全部收在弹窗里。 */
    function DataManageModal({ t, dataMap, dataSnap, onClose }) {
      const [dataAsk, dataDialog] = useConfirm(t);
      const confirmingRef = useRef(false);
      useEffect(() => {
        if (!onClose) return undefined;
        const onKey = (e) => { if (e.key === 'Escape' && !confirmingRef.current) { e.stopPropagation(); onClose(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, [onClose]);

      const dataMapData = (dataSnap && dataSnap.map) || null;
      const dataRows = dataMapData && Array.isArray(dataMapData.categories) ? dataMapData.categories : [];
      const dataOther = dataMapData && Array.isArray(dataMapData.other) ? dataMapData.other : [];
      const dataKept = dataMapData && Array.isArray(dataMapData.kept) ? dataMapData.kept : [];
      const dataBusyList = dataMapData && Array.isArray(dataMapData.busyDetail) ? dataMapData.busyDetail : [];
      const dataById = {};
      for (const cat of dataRows) if (cat && cat.id != null) dataById[cat.id] = cat;
      const dataLabel = (key, fallback) => { const said = t(key); return said === key ? fallback : said; };
      const dataCatName = (id) => dataLabel('dataCat_' + id, (dataById[id] || {}).label || String(id));
      const dataBusyWho = (list) => list.map((b) => {
        const id = String((b && b.id) || '');
        return dataLabel('dataBusy' + id.charAt(0).toUpperCase() + id.slice(1), (b && b.label) || id);
      }).filter(Boolean).join('、');
      const dataAskClear = (id) => {
        const name = id === 'all' ? t('dataClearAll') : dataCatName(id);
        const req = id === 'all'
          ? { title: t('dataAllConfirmTitle'), body: t('dataAllConfirmBody'), danger: true, confirmLabel: t('dataConfirmBtn') }
          : { title: fmt(t('dataConfirmTitle'), { name }), body: t('dataConfirmBody'), danger: true, confirmLabel: t('dataConfirmBtn') };
        confirmingRef.current = true;
        dataAsk(req)
          .then((ok) => { confirmingRef.current = false; return ok ? dataMap.clear(id) : undefined; })
          .catch(() => { confirmingRef.current = false; });
      };
      const dataBusy = dataBusyList.length > 0 || !!(dataSnap && dataSnap.clearing);
      const dataLast = (dataSnap && dataSnap.last) || null;
      const dataLines = [];
      if (dataMap && dataSnap && !dataSnap.unsupported && !dataMapData && !dataSnap.error) {
        dataLines.push({ cls: 'dshm-data-note', role: 'status', text: t('dataLoading') });
      }
      if (dataMap && dataSnap && dataSnap.error && !dataSnap.unsupported) {
        dataLines.push({ cls: 'dshm-data-note', role: dataMapData ? 'status' : 'alert', text: fmt(t('dataLoadFailed'), { error: dataSnap.error }), retry: true, after: !!dataMapData });
      }
      if (dataBusyList.length) {
        dataLines.push({ cls: 'dshm-data-busy', role: 'status', text: fmt(t('dataBusyNow'), { who: dataBusyWho(dataBusyList) }) });
      }
      if (dataLast) {
        if (dataLast.ok) {
          const rc = dataLast.receipt || {};
          let text = fmt(t('dataDone'), { name: dataLast.category === 'all' ? t('dataClearAll') : dataCatName(dataLast.category) });
          if (rc.rescanning) text += ' ' + t('dataRescanning');
          if (rc.removedDirectory) text += ' ' + fmt(t('dataRemovedDir'), { path: rc.removedDirectory });
          if (Array.isArray(rc.skipped) && rc.skipped.length) text += ' ' + fmt(t('dataSkipped'), { n: rc.skipped.length });
          dataLines.push({ cls: 'dshm-data-note', role: 'status', text });
        } else {
          const err = dataLast.error;
          const clash = err && err.status === 409 && err.body && Array.isArray(err.body.busy) ? err.body.busy : null;
          dataLines.push({ cls: 'dshm-data-note', role: 'alert', text: clash ? fmt(t('dataBusy'), { who: dataBusyWho(clash) }) : fmt(t('dataFailed'), { error: (err && err.message) || String(err) }) });
        }
      }
      const dataLine = (ln, i) => h('p', { key: ln.cls + i, className: ln.cls, role: ln.role }, ln.text);
      const dataRetry = dataLines.some((ln) => ln.retry)
        ? h('button', { type: 'button', className: 'dshm-wbtn', onClick: () => dataMap.load() }, t('dataRetry'))
        : null;

      return h(React.Fragment, null,
        h('div', {
          className: 'dshm-modal-mask', role: 'presentation',
          onClick: (e) => { if (e.target === e.currentTarget && onClose) onClose(); },
        }, h('div', { className: 'dshm-modal dshm-datamodal', role: 'dialog', 'aria-modal': true, 'aria-label': t('setDataTitle') },
          h('div', { className: 'dshm-datamodal-head' },
            h('h3', { className: 'dshm-modal-title' }, t('setDataTitle')),
            h('button', { type: 'button', className: 'dshm-iconbtn', 'aria-label': t('closeBtn'), onClick: onClose }, h(IconClose, { size: 15 }))),
          h('div', { className: 'dshm-datamodal-body' },
            h('p', { className: 'dshm-whint' }, t('setDataHint')),
            dataLines.filter((ln) => !ln.after).map(dataLine),
            dataRetry,
            dataMapData ? h('div', { className: 'dshm-data-list', role: 'list' },
              dataRows.map((cat) => {
                const id = cat && cat.id != null ? cat.id : '?';
                const files = Number(cat.files) || 0;
                const what = t('dataHint_' + id);
                const mine = !!(dataSnap && dataSnap.clearing && dataSnap.clearing === id);
                return h('div', { key: String(id), className: 'dshm-data-row', role: 'listitem', 'data-dshm-clear': String(id) },
                  h('div', { className: 'dshm-data-text' },
                    h('span', { className: 'dshm-data-name' }, dataCatName(id)),
                    h('span', { className: 'dshm-data-size' }, fmt(t(files === 1 ? 'dataSizeOne' : 'dataSize'), { size: fmtBytes(cat.bytes), n: files })),
                    what === 'dataHint_' + id ? null : h('span', { className: 'dshm-data-what' }, what)),
                  h('button', {
                    type: 'button', className: 'dshm-data-clear', disabled: dataBusy, 'aria-label': t('dataClearBtn') + ' ' + dataCatName(id),
                    onClick: () => dataAskClear(id),
                  }, t(mine ? 'dataClearing' : 'dataClearBtn')));
              }),
              h('div', { key: 'all', className: 'dshm-data-row dshm-data-row-all', role: 'listitem', 'data-dshm-clear': 'all' },
                h('div', { className: 'dshm-data-text' }, h('span', { className: 'dshm-data-name' }, t('dataClearAll'))),
                h('button', {
                  type: 'button', className: 'dshm-data-clear dshm-wbtn-danger dshm-data-all', disabled: dataBusy, 'aria-label': t('dataClearBtn') + ' ' + t('dataClearAll'),
                  onClick: () => dataAskClear('all'),
                }, t('dataClearBtn'))))
              : null,
            dataOther.length ? h('p', { className: 'dshm-data-other' }, fmt(t('dataOther'), { n: dataOther.length, size: fmtBytes(dataOther.reduce((sum, f) => sum + (Number(f && f.bytes) || 0), 0)) })) : null,
            dataKept.length ? h('p', { className: 'dshm-data-kept' }, fmt(t('dataKept'), { n: dataKept.length, why: Array.from(new Set(dataKept.map((f) => (f && f.why) || '').filter(Boolean))).join('、') })) : null,
            dataLines.filter((ln) => ln.after).map(dataLine)),
          h('div', { className: 'dshm-modal-actions' },
            h('button', { type: 'button', className: 'dshm-wbtn', onClick: onClose }, t('closeBtn'))))),
        dataDialog);
    }

    /* 用户交流微信群弹窗：读 Host 静态托管的 /dsh-music/wechat-qr，未放图时优雅显示占位提示，支持重试与 Esc 关闭。 */
    function WechatGroupModal({ t, onClose }) {
      const [failed, setFailed] = useState(false);
      const [ver, setVer] = useState(0);
      useEffect(() => {
        if (!onClose || typeof window === 'undefined') return undefined;
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); onClose(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, [onClose]);
      const src = resolveUrl('/dsh-music/wechat-qr') + (ver ? '?v=' + ver : '');
      return h('div', {
        className: 'dshm-modal-mask', role: 'presentation',
        onClick: (e) => { if (e.target === e.currentTarget && onClose) onClose(); },
      }, h('div', {
        className: 'dshm-modal dshm-wechat-modal', role: 'dialog', 'aria-modal': true,
        'aria-label': t('wechatGroupTitle'), 'data-dshm-wechat-modal': '1',
      },
        h('div', { className: 'dshm-modal-title' }, h(IconChat, { size: 16 }), t('wechatGroupTitle')),
        h('p', { className: 'dshm-modal-body' }, t('wechatGroupHint')),
        failed
          ? h('div', { className: 'dshm-wechat-empty', 'data-dshm-wechat-empty': '1' },
              h(IconChat, { size: 28 }),
              h('strong', null, t('wechatGroupPlaceholderTitle')),
              h('p', null, t('wechatGroupPlaceholderHint')))
          : h(React.Fragment, null,
              h('div', { className: 'dshm-wechat-qrwrap' },
                h('img', {
                  key: ver, className: 'dshm-wechat-qrimg', src, alt: t('wechatGroupTitle'),
                  draggable: false, onError: () => setFailed(true),
                })),
              h('p', { className: 'dshm-wechat-tip' }, t('wechatGroupScanTip'))),
        h('div', { className: 'dshm-modal-actions' },
          failed ? h('button', {
            type: 'button', className: 'dshm-wbtn',
            onClick: () => { setFailed(false); setVer((n) => n + 1); },
          }, h(IconRefresh, { size: 14 }), t('wechatGroupRetry')) : null,
          h('button', { type: 'button', className: 'dshm-wbtn', onClick: onClose }, t('closeBtn')))));
    }

    function SettingsView({ t, weather, onboarding, useOnboarding, sync, useSync, likedSync, useLikedSync, appleSync, useAppleSync, section, onExit, onRoute, onViewLikes, useUi, onBg, onFishStyle, onNowMotion, onQuietWeather, onNoTint, onAmbiencePreset, onComposerControls, onComposerLyrics, onWorkflowPulse, useLikes, likes, library, useLibrary, player, usePlayer, hostSettings, useSettings, updateCheck, useUpdate, dataMap, useData, onOpenWechatGroup }) {
      const snap = useOnboarding((st) => st) || {};
      const firstRun = snap.completed !== true;
      /* 导入过的「我喜欢」里还没入库的数量：决定首启出口落到哪里（有 → 「我喜欢」列表，把「入库」摆到眼前；导入只标 ♥，新用户在这里最容易断线） */
      const likeItems = useLikes ? (useLikes((st) => st.items || []) || []) : [];
      const likedMissing = likeItems.filter((it) => !it.audioUrl && !it.inLibrary).length;
      const bg = useUi ? (useUi((s) => s.bg) || 'logo') : 'logo';
      const fishStyle = useUi ? fishStyleId(useUi((s) => s.fishStyle), 'classic') : 'classic';
      const nowMotion = useUi ? nowMotionId(useUi((s) => s.nowMotion)) : 'dock';
      const quietWeather = !!(useUi && useUi((s) => s.quietWeather));
      const noTint = !!(useUi && useUi((s) => s.noTint));
      const activeScene = matchAmbiencePreset({ bg, fishStyle, nowMotion, quietWeather, noTint });
      const taste = snap.taste || {};
      const [genres, setGenres] = useState(() => (taste.genres || []).slice());
      const [langs, setLangs] = useState(() => (taste.languages || []).slice());
      const [mode, setMode] = useState(snap.mode === 'starter' || snap.mode === 'none' ? 'starter' : (snap.completed === true ? 'local' : 'starter'));
      const [dirPath, setDirPath] = useState(snap.libraryPath || '');
      const [busy, setBusy] = useState(false);
      const [failed, setFailed] = useState(false);
      const [savedAt, setSavedAt] = useState(0);
      const [starterPhase, setStarterPhase] = useState(false);
      const [activeTab, setActiveTab] = useState(() => settingsTabFor(section));
      const [tasteExpanded, setTasteExpanded] = useState(() => (section === 'taste' ? 'open' : 'closed'));
      const [appAdvOpen, setAppAdvOpen] = useState(() => activeScene === null);
      useEffect(() => { if (activeScene === null) setAppAdvOpen(true); }, [activeScene]);
      const likedRef = useRef(null);
      const tasteRef = useRef(null);
      const libRef = useRef(null);
      /* 九期 / 方案 A：名单、回收站与数据清理共用 listModal（'removed' | 'dislikes' | 'trash' | 'data'） */
      const removedCount = useLikes ? (useLikes((st) => st.removedCount || 0) || 0) : 0;
      const dislikeCount = useLikes ? (useLikes((st) => st.dislikeCount || 0) || 0) : 0;
      const [listModal, setListModal] = useState(null);

      /* 喜欢列表区块挂载期间保持登录态：首启自动展开网易云扫码；老用户仅静默加载状态，默认收起各家卡片、按需点击才取码。 */
      useEffect(() => {
        if (!likedSync) return undefined;
        if (firstRun) {
          if (!likedSync.source.getSnapshot().open) likedSync.open('netease');
        } else if (!likedSync.source.getSnapshot().loaded) {
          likedSync.load();
        }
        return () => likedSync.close();
      }, [likedSync, firstRun]);
      /* 入口可指定区块：首启滚到对应区块；老用户切到对应左侧分类标签（taste 同时展开口味区） */
      useEffect(() => {
        if (firstRun) {
          const el = section === 'liked' ? likedRef.current : section === 'taste' ? tasteRef.current : section === 'lib' ? libRef.current : null;
          if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'start' });
        } else if (section) {
          setActiveTab(settingsTabFor(section));
          if (section === 'taste') setTasteExpanded('open');
        }
      }, [section, firstRun]);
      /* 首启选了 starter：进度由 onboarding 服务轮询，就绪后刷新曲库 */
      useEffect(() => {
        if (!starterPhase || !onboarding) return undefined;
        const st = onboarding.source.getSnapshot().starter;
        if (!st || st.status !== 'downloading') onboarding.pollStarter();
        return undefined;
      }, [starterPhase, onboarding]);

      const genreOptions = ['pop', 'rock', 'electronic', 'hip hop', 'jazz', 'classical', 'folk', 'blues', 'soul', 'funk', 'reggae', 'metal', 'punk', 'country', 'ambient'];
      const genreLabel = (g) => 'genre_' + g.replace(/[^a-z]/g, '');
      const langOptions = [
        { value: '中文', key: 'lang_zh' }, { value: '英语', key: 'lang_en' }, { value: '粤语', key: 'lang_yue' },
        { value: '日语', key: 'lang_ja' }, { value: '韩语', key: 'lang_ko' }, { value: '法语', key: 'lang_fr' },
        { value: '西班牙语', key: 'lang_es' }, { value: '葡萄牙语', key: 'lang_pt' }, { value: '意大利语', key: 'lang_it' },
      ];
      const toggle = (list, setList, value) =>
        setList(list.indexOf(value) >= 0 ? list.filter((x) => x !== value) : list.concat([value]));

      const starter = snap.starter;
      const starterTracks = (starter && starter.tracks) || [];
      const starterTotal = (starter && starter.total) || starterTracks.length;
      const starterDone = (starter && starter.done) || 0;
      const starterStatus = starter ? starter.status : 'idle';
      const starterPct = starterTotal > 0 ? Math.min(100, Math.round((starterDone / starterTotal) * 100)) : (starterStatus === 'ready' ? 100 : 0);

      function payloadFor(over) {
        const m = (over && over.mode) || mode;
        const payload = { taste: { genres, languages: langs }, libraryMode: m };
        if (m === 'starter') payload.useStarter = true;
        else if (dirPath.trim()) payload.libraryPath = dirPath.trim();
        return payload;
      }
      /* 首启「完成」：口味 + 曲库一起落盘；选 starter 则进入进度面板；导入了喜欢列表但还没入库 → 落到「我喜欢」而非通用曲库页 */
      async function finish() {
        if (busy) return;
        setBusy(true);
        setFailed(false);
        try {
          await onboarding.complete(payloadFor());
        } catch (err) {
          setFailed(true);
          setBusy(false);
          return;
        }
        setBusy(false);
        if (mode === 'starter' && starterStatus !== 'ready') setStarterPhase(true);
        else onRoute(likedMissing > 0 ? 'likes' : 'library');
      }
      /* 老用户不再有「保存」按钮：口味 / 曲库改动 400ms 防抖自动落盘（主机对已就绪的 starter 不会重复下载）。
         保存中再改动 → 记一笔 dirty，上一笔完成后立刻补上；卸载时把还没落盘的那笔冲掉。 */
      const saveTimer = useRef(null);
      const savingRef = useRef(false);
      const dirtyRef = useRef(false);
      const payloadRef = useRef(payloadFor);
      payloadRef.current = payloadFor;
      const persistRef = useRef(null);
      persistRef.current = async (over) => {
        if (!onboarding) return;
        if (savingRef.current) { dirtyRef.current = true; return; }
        savingRef.current = true;
        try {
          await onboarding.complete(payloadRef.current(over));
          setFailed(false);
          setSavedAt(Date.now());
        } catch (err) {
          setFailed(true);
        }
        savingRef.current = false;
        if (dirtyRef.current) { dirtyRef.current = false; persistRef.current(); }
      };
      const scheduleSave = () => {
        clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => { saveTimer.current = null; persistRef.current(); }, 400);
      };
      const saveNow = (over) => {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
        persistRef.current(over);
      };
      useEffect(() => () => {
        if (saveTimer.current) { clearTimeout(saveTimer.current); persistRef.current(); }
      }, []);
      useEffect(() => {
        if (!savedAt) return undefined;
        const id = setTimeout(() => setSavedAt(0), 2400);
        return () => clearTimeout(id);
      }, [savedAt]);
      function skipAll() {
        onRoute('reco');
      }

      const tasteChip = (value, label, list, setList) => h('button', {
        key: value, type: 'button',
        className: cx('dshm-wchip', list.indexOf(value) >= 0 && 'dshm-wchip-on'),
        'aria-pressed': list.indexOf(value) >= 0,
        onClick: () => { toggle(list, setList, value); if (!firstRun) scheduleSave(); },
      }, label);

      const pickCard = (value, icon, title, body) => h('button', {
        key: value, type: 'button',
        className: cx('dshm-wcard', mode === value && 'dshm-wcard-on'),
        'aria-pressed': mode === value,
        onClick: () => setMode(value),
      },
        h('span', { className: 'dshm-wcard-icon' }, h(icon, { size: 20 })),
        h('span', { className: 'dshm-wcard-text' },
          h('span', { className: 'dshm-wcard-title' }, title),
          h('span', { className: 'dshm-wcard-body' }, body)));

      const pathInput = h('div', { className: 'dshm-wpath' },
        firstRun ? h('label', { className: 'dshm-wlabel', htmlFor: 'dshm-wpath' }, t('welcomePathLabel')) : null,
        h('input', {
          id: 'dshm-wpath', type: 'text', className: 'dshm-winput', 'aria-label': t('welcomePathLabel'),
          placeholder: t('welcomePathPlaceholder'), value: dirPath,
          onChange: (e) => setDirPath(e.target.value),
          onBlur: () => { if (!firstRun) saveNow(); },
          onKeyDown: (e) => { if (e.key === 'Enter') e.currentTarget.blur(); },
        }),
        h('p', { className: 'dshm-whint' }, t(firstRun ? 'welcomePathHint' : 'setPathHint')));

      /* §3.11 自动重扫 + §3.14 自动检查更新：主机侧开关（<数据目录>/settings.json） */
      const autoRescanSnap = useSettings ? useSettings((st) => st) : null;
      const autoRescanOn = autoRescanSnap && autoRescanSnap.loaded && typeof autoRescanSnap.autoRescan === 'boolean' ? autoRescanSnap.autoRescan : undefined;
      /* 手动重新扫描曲库：统一收在设置 → 曲库与口味 → 音乐库，实时反映扫描状态、曲目数与错误 */
      const libSnap = useLibrary ? useLibrary((st) => st) : (library && library.source && typeof library.source.getSnapshot === 'function' ? library.source.getSnapshot() : null);
      const libBusy = !!(libSnap && libSnap.status === 'loading');
      const libCount = libSnap && Array.isArray(libSnap.tracks) ? libSnap.tracks.length : null;
      const libError = libSnap && libSnap.status === 'error' ? (libSnap.error || '') : '';
      const [rescanDone, setRescanDone] = useState(0);
      const rescanTimer = useRef(0);
      useEffect(() => () => { clearTimeout(rescanTimer.current); }, []);
      const runRescan = () => {
        if (!library || typeof library.rescan !== 'function' || libBusy) return;
        Promise.resolve(library.rescan()).then(() => {
          const cur = library.source && typeof library.source.getSnapshot === 'function' ? library.source.getSnapshot() : null;
          if (cur && cur.status === 'error') return;
          setRescanDone(Date.now());
          clearTimeout(rescanTimer.current);
          rescanTimer.current = setTimeout(() => setRescanDone(0), 4000);
        }, () => {});
      };
      const updateSnap = useUpdate ? useUpdate((st) => st) : null;
      const updateToggle = autoRescanSnap && autoRescanSnap.loaded && typeof autoRescanSnap.updateCheck === 'boolean' ? autoRescanSnap.updateCheck : undefined;
      const [updateNote, setUpdateNote] = useState('');
      const [updateCopied, setUpdateCopied] = useState(false);
      const updateNoteTimer = useRef(null);
      const updateCopyTimer = useRef(null);
      useEffect(() => () => { clearTimeout(updateNoteTimer.current); clearTimeout(updateCopyTimer.current); }, []);
      useEffect(() => {
        if (firstRun || !updateCheck || updateToggle === undefined) return undefined;
        updateCheck.load();
        return undefined;
      }, [updateCheck, firstRun, updateToggle]);
      const updateVersion = updateSnap && updateSnap.current ? updateSnap.current : null;
      const updateWanted = !!(updateSnap && updateSnap.hasUpdate && updateSnap.enabled !== false && updateSnap.latest);
      const updateBusy = !!(updateSnap && updateSnap.checking);
      const noteUpdate = (key) => {
        setUpdateNote(key);
        clearTimeout(updateNoteTimer.current);
        updateNoteTimer.current = setTimeout(() => setUpdateNote(''), 4000);
      };
      const runUpdateCheck = () => {
        if (!updateCheck || updateBusy) return;
        updateCheck.check().then((st) => {
          if (st && st.enabled === false) return;
          if (st && st.ok && !st.hasUpdate) noteUpdate('updateIsLatest');
          else if (!st || !st.ok) noteUpdate('updateCheckFailed');
        }, () => noteUpdate('updateCheckFailed'));
      };
      const copyUpdateLine = async (text) => {
        try {
          if (typeof navigator === 'undefined' || !navigator.clipboard || !navigator.clipboard.writeText) throw new Error('no clipboard');
          await navigator.clipboard.writeText(text);
          setUpdateCopied(true);
          clearTimeout(updateCopyTimer.current);
          updateCopyTimer.current = setTimeout(() => setUpdateCopied(false), 2000);
        } catch { noteUpdate('updateCopyFailed'); }
      };
      const updateBanner = !firstRun && (updateWanted || updateNote)
        ? h('div', { className: 'dshm-set-update', 'data-dshm-update': updateWanted ? 'new' : 'note', role: 'status' },
            updateWanted
              ? h('div', { className: 'dshm-set-update-new' },
                  h(IconSparkles, { size: 16 }),
                  h('div', { className: 'dshm-set-update-text' },
                    h('strong', null, fmt(t('updateAvailable'), { version: updateSnap.latest, current: updateVersion || '?' })),
                    h('span', null, fmt(t('updateAsk'), { version: updateSnap.latest }))),
                  h('button', {
                    type: 'button', className: 'dshm-set-update-copy',
                    onClick: () => { copyUpdateLine(fmt(t('updateAsk'), { version: updateSnap.latest })); },
                  }, updateCopied ? t('updateCopied') : t('updateCopy')))
              : null,
            updateNote ? h('div', { className: 'dshm-set-update-note' }, t(updateNote)) : null)
        : null;

      /* §4.2 清空插件数据：切到「数据与关于」页签或打开清理弹窗时按需读一次主机地图 */
      const dataSnap = dataMap ? (useData ? useData((st) => st) : dataMap.source.getSnapshot()) : null;
      const dataReady = !!(dataSnap && dataSnap.loaded);
      const dataReading = !!(dataSnap && dataSnap.loading);
      const dataNeeded = activeTab === 'data' || listModal === 'data';
      useEffect(() => {
        if (firstRun || !dataNeeded || !dataMap || !dataSnap || dataSnap.unsupported || dataSnap.loaded || dataSnap.loading) return undefined;
        dataMap.load();
        return undefined;
      }, [dataMap, firstRun, dataNeeded, dataReady, dataReading]);
      const dataMapData = (dataSnap && dataSnap.map) || null;
      const dataRows = dataMapData && Array.isArray(dataMapData.categories) ? dataMapData.categories : [];
      const dataTotalBytes = dataRows.reduce((sum, c) => sum + (Number(c && c.bytes) || 0), 0);
      const dataTotalFiles = dataRows.reduce((sum, c) => sum + (Number(c && c.files) || 0), 0);

      /* 播放与音效相关状态选择器（始终按固定顺序调用 Hooks，无论当前激活哪个页签） */
      const loudOn = usePlayer((s) => s.loudnessEnabled);
      const loudState = usePlayer((s) => s.loudness.state);
      const loudDb = usePlayer((s) => (s.loudness.measuredDb == null ? null : Math.round(s.loudness.measuredDb)));
      const loudGain = usePlayer((s) => { const g = Math.round(s.loudness.gainDb * 10) / 10; return (g > 0 ? '+' : '') + g; });
      const loudFrom = usePlayer((s) => s.loudness.from);
      const loudStatus = !loudOn ? null
        : loudState === 'active' && loudFrom === 'tag' && loudDb != null ? fmt(t('setLoudnessTag'), { db: loudDb, gain: loudGain })
        : loudState === 'active' && loudDb != null ? fmt(t('setLoudnessActive'), { db: loudDb, gain: loudGain })
          : loudState === 'active' ? t('setLoudnessMeasuring')
            : loudState === 'waiting' ? t('setLoudnessWaiting')
              : loudState === 'unavailable' ? t('setLoudnessUnavailable')
                : null;
      const eqOn = usePlayer((s) => !!(s.eq && s.eq.on));
      const eqBands = usePlayer((s) => (s.eq && Array.isArray(s.eq.bands) ? s.eq.bands : EQ_PRESETS.flat));
      const eqPreset = usePlayer((s) => (s.eq && s.eq.preset) || eqPresetFor(s.eq && Array.isArray(s.eq.bands) ? s.eq.bands : EQ_PRESETS.flat));
      const eqBypassed = usePlayer((s) => !!(s.eq && s.eq.on && s.eqBypassed));
      const eqPresetChip = (id, label) => h('button', {
        key: 'eqp' + id, type: 'button', role: 'radio', 'aria-checked': eqPreset === id,
        className: cx('dshm-wchip', eqPreset === id && 'dshm-wchip-on'),
        onClick: () => { player.setEqPreset(id); },
      }, label);
      const crossfade = usePlayer((s) => s.crossfade || 0);
      const autoSkip = usePlayer((s) => s.autoSkip);
      const focusMode = usePlayer((s) => !!s.focusMode);
      const ambience = usePlayer((s) => s.ambience || 'off');
      const stage = usePlayer((s) => s.stage || 'direct');
      const composerControls = useUi((s) => s.composerControls);
      const composerLyrics = useUi((s) => s.composerLyrics);
      /* 心流开关只在外观页画出来，但选择器必须每次渲染都调：写进外观页的 JSX 里，
         从别的页签切过来就会多一个 Hook（React #310，整页被错误边界换成崩溃卡）。 */
      const workflowPulse = useUi((s) => s.workflowPulse !== false);

      /* ── 首启选 starter 后的进度面板 ── */
      const starterPanel = h('div', { className: 'dshm-welcome-panel dshm-set-section' },
        h('h2', { className: 'dshm-wstep-title' }, t('welcomeStarterTitle')),
        h('p', { className: 'dshm-wstep-sub' },
          starterStatus === 'ready' ? t('welcomeStarterReady')
            : starterStatus === 'failed' || starterStatus === 'skipped' ? t('welcomeStarterSkipped')
              : t('welcomeStarterDownloading')),
        h('div', { className: 'dshm-wprogress' },
          h('div', { className: 'dshm-wprogress-track' },
            h('div', { className: 'dshm-wprogress-fill', style: { width: starterPct + '%' } })),
          h('span', { className: 'dshm-count' }, starterDone + ' / ' + starterTotal)),
        starterTracks.length
          ? h('div', { className: 'dshm-wtracks' },
              h('div', { className: 'dshm-wlabel' }, t('welcomeCredits')),
              starterTracks.slice(0, 6).map((tr, i) => h('div', { className: 'dshm-wtrack', key: i },
                h('span', { className: 'dshm-ellipsis' }, (tr.title || '') + (tr.artist ? ' · ' + tr.artist : '')),
                h('span', { className: 'dshm-wtrack-lic' }, tr.license || (typeof tr.source === 'string' ? tr.source : '') || ''))))
          : null,
        h('div', { className: 'dshm-welcome-actions' },
          h('button', {
            type: 'button', className: 'dshm-wbtn dshm-wbtn-primary',
            onClick: () => onRoute(likedMissing > 0 ? 'likes' : 'reco'),
          }, h(likedMissing > 0 ? IconHeart : IconSparkles, { size: 15 }), t(likedMissing > 0 ? 'importViewLikes' : 'welcomeEnter'))));

      if (firstRun && starterPhase) {
        return h('div', { className: 'dshm-settings' },
          h('div', { className: 'dshm-settings-inner dshm-settings-narrow' }, starterPanel));
      }

      /* ── 首启向导（保持独立三步流程，不受老用户分栏改造影响） ── */
      if (firstRun) {
        const firstHead = (id, title, sub) => h('div', { className: 'dshm-set-head' },
          h('h2', { className: 'dshm-wstep-title', id }, title),
          sub ? h('p', { className: 'dshm-wstep-sub' }, sub) : null);
        const hero = h('header', { className: 'dshm-welcome-hero dshm-set-hero' },
          h('div', { className: 'dshm-set-masthead' },
            h('div', { className: 'dshm-welcome-fish' }, h(PluginLogo, { size: 56 })),
            h('div', { className: 'dshm-set-masthead-text' },
              h('h1', { className: 'dshm-welcome-title' }, t('welcomeTitle')),
              h('p', { className: 'dshm-welcome-sub' }, t('welcomeSub')))),
          h('p', { className: 'dshm-welcome-points' },
            [t('welcomePoint1'), t('welcomePoint2'), t('welcomePoint3')]
              .map((text, i) => h('span', { className: 'dshm-wpoint', key: i }, h('span', { className: 'dshm-wpoint-dot', 'aria-hidden': true }), text))),
          h('p', { className: 'dshm-set-first-note' }, t('settingsFirstRunNote')));
        const likedSection = h('section', { className: 'dshm-set-section', ref: likedRef, 'aria-label': t('setLikedTitle') },
          firstHead('dshm-set-liked', t('setLikedTitle'), t('setLikedSub')),
          h('div', { className: 'dshm-set-body' }, h(LikedProviders, {
            t, sync, useSync, likedSync, useLikedSync, appleSync, useAppleSync, firstRun, onViewLikes,
            onViewRemoved: likes ? () => setListModal('removed') : null })));
        const tasteSection = h('section', { className: 'dshm-set-section', ref: tasteRef, 'aria-label': t('setTasteTitle') },
          firstHead('dshm-set-taste', t('setTasteTitle'), t('welcomeTasteSub')),
          h('div', { className: 'dshm-set-body' },
            h('div', { className: 'dshm-wgroup' },
              h('div', { className: 'dshm-wlabel' }, t('welcomeGenres')),
              h('div', { className: 'dshm-wchips' }, genreOptions.map((g) => tasteChip(g, t(genreLabel(g)), genres, setGenres)))),
            h('div', { className: 'dshm-wgroup' },
              h('div', { className: 'dshm-wlabel' }, t('welcomeLanguages')),
              h('div', { className: 'dshm-wchips' }, langOptions.map((o) => tasteChip(o.value, t(o.key), langs, setLangs)))),
            h('p', { className: 'dshm-whint' }, t('welcomeTasteNote'))));
        const libSection = h('section', { className: 'dshm-set-section', ref: libRef, 'aria-label': t('setLibTitle') },
          firstHead('dshm-set-lib', t('setLibTitle'), t('welcomeLibSub')),
          h('div', { className: 'dshm-set-body' },
            h('div', { className: 'dshm-wcards' },
              pickCard('local', IconFolder, t('welcomeLocalTitle'), t('welcomeLocalBody')),
              pickCard('starter', IconSparkles, t('welcomeStarterTitle'), t('welcomeStarterBody'))),
            mode === 'starter' ? h('p', { className: 'dshm-whint' }, t('welcomeStarterHint')) : pathInput));
        const foot = h('div', { className: 'dshm-set-foot' },
          h('button', { type: 'button', className: 'dshm-wbtn', onClick: skipAll }, t('welcomeSkip')),
          h('button', {
            type: 'button', className: 'dshm-wbtn dshm-wbtn-primary', disabled: busy,
            onClick: finish,
          }, h(IconCheck, { size: 15 }), t(likedMissing > 0 ? 'welcomeFinishLikes' : 'welcomeFinish')),
          h('span', { className: 'dshm-set-foot-hint' }, t('settingsFinishHint')));
        return h('div', { className: 'dshm-settings dshm-settings-first' },
          h('div', { className: 'dshm-settings-inner' },
            hero,
            h('div', { className: 'dshm-set-sections' }, likedSection, tasteSection, libSection),
            foot));
      }

      /* ── 老用户设置页（方案 A）：左侧五类导航 + 右侧秩序分组面板 ── */
      const statusLine = failed
        ? h('span', { className: 'dshm-whint dshm-whint-err', role: 'alert' }, t('welcomeSaveFail'))
        : savedAt
          ? h('span', { className: 'dshm-set-saved', role: 'status' }, h(IconCheck, { size: 13 }), t('settingsSaved'))
          : null;

      const top = h('header', { className: 'dshm-set-top' },
        h('button', {
          type: 'button', className: 'dshm-set-back', onClick: onExit,
          'aria-label': t('settingsBack'), title: t('settingsBack'),
        }, h(IconChevronLeft, { size: 16 })),
        h('h1', { className: 'dshm-set-title' }, t('settingsTitle')),
        statusLine);

      const navTabs = [
        { id: 'sync', label: t('setTabSync'), sub: t('setTabSyncSub'), icon: IconLink },
        { id: 'library', label: t('setTabLibrary'), sub: t('setTabLibrarySub'), icon: IconFolder },
        { id: 'playback', label: t('setTabPlayback'), sub: t('setTabPlaybackSub'), icon: IconSliders },
        { id: 'appearance', label: t('setTabAppearance'), sub: t('setTabAppearanceSub'), icon: IconLayers },
        { id: 'data', label: t('setTabData'), sub: t('setTabDataSub'), icon: IconDatabase, dot: updateWanted },
      ];
      const currentTab = navTabs.find((x) => x.id === activeTab) || navTabs[0];
      const onNavKey = (e, idx) => {
        const last = navTabs.length - 1;
        let next = -1;
        if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = idx === last ? 0 : idx + 1;
        else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = idx === 0 ? last : idx - 1;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = last;
        if (next >= 0) { e.preventDefault(); setActiveTab(navTabs[next].id); }
      };

      /* 推荐口味摘要：已选的流派和语言合并成一句轻摘要，点击「调整」就地展开 24 项胶囊 */
      const langLabelByVal = {};
      for (const o of langOptions) langLabelByVal[o.value] = t(o.key);
      const pickedTasteLabels = genres.map((g) => t(genreLabel(g))).concat(langs.map((l) => langLabelByVal[l] || l));
      const tasteSummaryText = pickedTasteLabels.length
        ? fmt(t('setTasteSummary'), {
            n: pickedTasteLabels.length,
            items: pickedTasteLabels.slice(0, 6).join(' · ') + (pickedTasteLabels.length > 6 ? ' …' : ''),
          })
        : t('setTasteSummaryEmpty');

      /* 各页签内容 */
      let stageContent = null;
      if (currentTab.id === 'sync') {
        stageContent = h('section', { className: 'dshm-set-group dshm-set-section', ref: likedRef, 'aria-label': t('setLikedTitle') },
          h(LikedProviders, {
            t, sync, useSync, likedSync, useLikedSync, appleSync, useAppleSync, firstRun: false, onViewLikes,
            onViewRemoved: likes ? () => setListModal('removed') : null }));
      } else if (currentTab.id === 'library') {
        stageContent = h(React.Fragment, null,
          h('section', { className: 'dshm-set-group dshm-set-section', ref: libRef, 'aria-label': t('setLibTitle') },
            h('h3', { className: 'dshm-set-group-title' }, t('setLibTitle')),
            h('div', { className: 'dshm-set-card' },
              h(SettingRow, {
                label: t('setLibSourceLabel'),
                desc: mode === 'starter' ? t('welcomeStarterBody') : null,
                control: h(SettingSegmented, {
                  ariaLabel: t('setLibTitle'),
                  value: mode,
                  onChange: (val) => { setMode(val); saveNow(payloadFor({ mode: val })); },
                  options: [
                    { value: 'local', label: t('setLibLocalShort') },
                    { value: 'starter', label: t('setLibStarterShort') },
                  ],
                }),
              }, mode === 'starter' ? null : pathInput),
              library && typeof library.rescan === 'function'
                ? h(SettingRow, {
                    label: t('setRescanLabel'),
                    desc: libCount != null ? fmt(t('setRescanCountHint'), { n: libCount }) : t('setRescanHint'),
                    status: libError
                      ? h('p', { className: 'dshm-set-row-status dshm-whint dshm-whint-err', role: 'alert' }, libError)
                      : rescanDone
                        ? h('p', { className: 'dshm-set-row-status dshm-whint', role: 'status' }, libCount != null ? fmt(t('setRescanDoneCount'), { n: libCount }) : t('setRescanDone'))
                        : null,
                    control: h('button', {
                      type: 'button', className: 'dshm-wbtn dshm-set-rescan-btn', disabled: libBusy,
                      onClick: runRescan,
                    }, h(IconRefresh, { size: 14, className: libBusy ? 'dshm-spin' : undefined }), t(libBusy ? 'rescanning' : 'rescan')),
                  })
                : null,
              mode !== 'starter' && hostSettings && typeof hostSettings.set === 'function' && autoRescanOn !== undefined
                ? h(SettingRow, {
                    label: t('setAutoRescanLabel'),
                    labelId: 'dshm-set-autorescan-label',
                    desc: t('setAutoRescanHint'),
                    control: h(SettingSwitch, {
                      checked: autoRescanOn,
                      labelledBy: 'dshm-set-autorescan-label',
                      onChange: (val) => { hostSettings.set({ autoRescan: val }); },
                    }),
                  })
                : null)),
          h('section', { className: 'dshm-set-group dshm-set-section', ref: tasteRef, 'aria-label': t('setTasteTitle') },
            h('h3', { className: 'dshm-set-group-title' }, t('setTasteTitle')),
            h('div', { className: 'dshm-set-card' },
              h(SettingRow, {
                label: t('setTasteRowLabel'),
                desc: tasteSummaryText,
                control: h('button', {
                  type: 'button', className: 'dshm-chipbtn dshm-set-taste-toggle',
                  'aria-expanded': tasteExpanded === 'open',
                  onClick: () => setTasteExpanded(tasteExpanded === 'open' ? 'closed' : 'open'),
                }, t(tasteExpanded === 'open' ? 'setTasteCollapse' : 'setTasteEdit'),
                  h(tasteExpanded === 'open' ? IconChevronUp : IconChevronDown, { size: 13 })),
              }, tasteExpanded === 'open'
                ? h(React.Fragment, null,
                    h('div', { className: 'dshm-wgroup' },
                      h('div', { className: 'dshm-wlabel' }, t('welcomeGenres')),
                      h('div', { className: 'dshm-wchips' }, genreOptions.map((g) => tasteChip(g, t(genreLabel(g)), genres, setGenres)))),
                    h('div', { className: 'dshm-wgroup' },
                      h('div', { className: 'dshm-wlabel' }, t('welcomeLanguages')),
                      h('div', { className: 'dshm-wchips' }, langOptions.map((o) => tasteChip(o.value, t(o.key), langs, setLangs)))))
                : null))));
      } else if (currentTab.id === 'playback') {
        stageContent = h('section', { className: 'dshm-set-group dshm-set-section', 'aria-label': t('setPlayTitle') },
          h('div', { className: 'dshm-set-card' },
            h(SettingRow, {
              label: t('setPlayAutoSkipLabel'),
              labelId: 'dshm-set-autoskip-label',
              desc: t('setPlayAutoSkipHint'),
              control: h(SettingSwitch, {
                checked: autoSkip,
                labelledBy: 'dshm-set-autoskip-label',
                onChange: (val) => { player.setAutoSkip(val); },
              }),
            }),
            h(SettingRow, {
              label: t('focusModeLabel'),
              labelId: 'dshm-set-focus-label',
              desc: t('focusModeHint'),
              control: h(SettingSwitch, {
                checked: focusMode,
                labelledBy: 'dshm-set-focus-label',
                onChange: (val) => { if (player.setFocusMode) player.setFocusMode(val); },
              }),
            }),
            h(SettingRow, {
              label: t('ambienceTitle'),
              labelId: 'dshm-set-ambience-label',
              desc: t('ambienceHint'),
              control: h(SettingSegmented, {
                labelledBy: 'dshm-set-ambience-label',
                value: ambience,
                onChange: (m) => { if (player.setAmbience) player.setAmbience(m); },
                options: [
                  { value: 'off', label: t('ambienceOff') },
                  { value: 'auto', label: t('ambienceAuto') },
                  { value: 'rain', label: t('ambienceRain') },
                  { value: 'snow', label: t('ambienceSnow') },
                  { value: 'night', label: t('ambienceNight') },
                ],
              }),
            }),
            h(SettingRow, {
              label: t('stageTitle'),
              labelId: 'dshm-set-stage-label',
              desc: t('stageHint'),
              control: h(SettingSegmented, {
                labelledBy: 'dshm-set-stage-label',
                value: stage,
                onChange: (m) => { if (player.setStage) player.setStage(m); },
                options: [
                  { value: 'direct', label: t('stageDirect') },
                  { value: 'vinyl', label: t('stageVinyl') },
                  { value: 'hall', label: t('stageHall') },
                  { value: 'car', label: t('stageCar') },
                ],
              }),
            }),
            h(SettingRow, {
              label: t('setLoudnessLabel'),
              labelId: 'dshm-set-loudness-label',
              desc: t('setLoudnessHint'),
              status: loudStatus ? h('p', { className: 'dshm-set-row-status dshm-whint', role: 'status' }, loudStatus) : null,
              control: h(SettingSwitch, {
                checked: loudOn,
                labelledBy: 'dshm-set-loudness-label',
                onChange: (val) => { player.setLoudness(val); },
              }),
            }),
            h(SettingRow, {
              label: t('setFadeLabel'),
              labelId: 'dshm-set-fade-label',
              desc: t('setFadeHint'),
              control: h(SettingSegmented, {
                labelledBy: 'dshm-set-fade-label',
                value: crossfade,
                onChange: (sec) => { player.setCrossfade(sec); },
                options: FADE_CHOICES.map((sec) => ({ value: sec, label: sec ? fmt(t('setFadeSecs'), { n: sec }) : t('setFadeOff') })),
              }),
            }),
            h(SettingRow, {
              label: t('setEqLabel'),
              labelId: 'dshm-set-eq-label',
              desc: t('setEqHint'),
              control: h(SettingSwitch, {
                checked: eqOn,
                labelledBy: 'dshm-set-eq-label',
                onChange: (val) => { player.setEqOn(val); },
              }),
            }, eqOn ? h('div', { className: 'dshm-eq-panel' },
              h('div', { className: 'dshm-wlabel', id: 'dshm-set-eqpreset-label' }, t('setEqPresetLabel')),
              h('div', { className: 'dshm-wchips', role: 'radiogroup', 'aria-labelledby': 'dshm-set-eqpreset-label' },
                Object.keys(EQ_PRESETS).map((id) => eqPresetChip(id, t(EQ_PRESET_LABEL_KEY(id)))),
                eqPreset === 'custom' ? eqPresetChip('custom', t('setEqCustom')) : null),
              h(EqEditor, { t, bands: eqBands, onChange: (bands) => { player.setEqBands(bands); } }),
              eqBypassed ? h('p', { className: 'dshm-whint', role: 'status' }, t('setEqBypassed')) : null) : null)));
      } else if (currentTab.id === 'appearance') {
        const bgGroup = useUi
          ? h('section', { className: 'dshm-set-group dshm-set-section', 'aria-label': t('bgTitle') },
              h('h3', { className: 'dshm-set-group-title' }, t('bgTitle')),
              h('div', { className: 'dshm-set-card dshm-set-card-pad' },
                h('div', { className: 'dshm-bg-tiles', role: 'radiogroup', 'aria-label': t('bgTitle') },
                  BG_PRESETS.map((p) => h('button', {
                    key: p.id, type: 'button', role: 'radio', 'aria-checked': bg === p.id,
                    className: 'dshm-bg-tilebtn', onClick: () => onBg && onBg(p.id),
                  },
                    h('span', { className: 'dshm-bg-tile' },
                      h(BgLayer, { bg: p.id, kind: 'tile' }),
                      h('span', { className: 'dshm-bg-tilecheck', 'aria-hidden': true }, h(IconCheck, { size: 10 }))),
                    t(p.nameKey))))))
          : null;
        const fishGroup = onFishStyle || onNowMotion
          ? h('section', { className: 'dshm-set-group dshm-set-section', 'aria-label': t('nowMotionTitle') },
              h('h3', { className: 'dshm-set-group-title' }, t('nowMotionTitle')),
              h('div', { className: 'dshm-set-card' },
                onFishStyle
                  ? h(SettingRow, {
                      label: t('fishStyleLabel'), labelId: 'dshm-set-fishstyle-label', desc: t('fishStyleHint'),
                      control: h(SettingSegmented, {
                        ariaLabel: t('fishStyleLabel'), value: fishStyle, labelledBy: 'dshm-set-fishstyle-label',
                        onChange: (id) => onFishStyle(id),
                        options: FISH_STYLES.map(({ id, nameKey }) => ({ value: id, label: t(nameKey) })),
                      }),
                    })
                  : null,
                onNowMotion && fishStyle !== 'off'
                  ? h(SettingRow, {
                      label: t('nowMotionLabel'), labelId: 'dshm-set-nowmotion-label', desc: t('nowMotionHint'),
                      control: h(SettingSegmented, {
                        ariaLabel: t('nowMotionTitle'), value: nowMotion, labelledBy: 'dshm-set-nowmotion-label',
                        onChange: (id) => onNowMotion(id),
                        options: NOW_MOTION.map(({ id, nameKey }) => ({ value: id, label: t(nameKey) })),
                      }),
                    })
                  : null))
          : null;
        const calmGroup = onQuietWeather || onNoTint
          ? h('section', { className: 'dshm-set-group dshm-set-section', 'aria-label': t('setQuietTitle') },
              h('h3', { className: 'dshm-set-group-title' }, t('setQuietTitle')),
              h('div', { className: 'dshm-set-card' },
                onQuietWeather
                  ? h(SettingRow, {
                      label: t('setQuietWeatherLabel'), labelId: 'dshm-set-quietweather-label', desc: t('setQuietWeatherHint'),
                      control: h(SettingSwitch, {
                        checked: quietWeather, labelledBy: 'dshm-set-quietweather-label',
                        onChange: (val) => onQuietWeather(val),
                      }),
                    })
                  : null,
                onNoTint
                  ? h(SettingRow, {
                      label: t('setNoTintLabel'), labelId: 'dshm-set-notint-label', desc: t('setNoTintHint'),
                      control: h(SettingSwitch, {
                        checked: noTint, labelledBy: 'dshm-set-notint-label',
                        onChange: (val) => onNoTint(val),
                      }),
                    })
                  : null))
          : null;

        stageContent = h(React.Fragment, null,
          useUi && onAmbiencePreset
            ? h('section', { className: 'dshm-set-group dshm-set-section', 'aria-label': t('setSceneTitle') },
                h('div', { className: 'dshm-scene-head' },
                  h('h3', { className: 'dshm-set-group-title' }, t('setSceneTitle')),
                  activeScene == null ? h('span', { className: 'dshm-scene-custom', role: 'status' }, t('setSceneCustom')) : null),
                h('div', { className: 'dshm-set-card dshm-set-card-pad' },
                  h('p', { className: 'dshm-set-row-desc dshm-scene-hint' }, t('setSceneHint')),
                  h('div', { className: 'dshm-scenes', role: 'radiogroup', 'aria-label': t('setSceneTitle') },
                    AMBIENCE_PRESETS.map((p) => h('button', {
                      key: p.id, type: 'button', role: 'radio',
                      'data-dshm-scene': p.id,
                      'aria-checked': activeScene === p.id,
                      className: 'dshm-scene-btn',
                      onClick: () => { onAmbiencePreset(p.id); setAppAdvOpen(false); },
                    },
                      h('span', { className: 'dshm-scene-swatch', 'aria-hidden': true },
                        h(BgLayer, { bg: p.bg, kind: 'tile' })),
                      h('span', { className: 'dshm-scene-copy' },
                        h('strong', { className: 'dshm-scene-name' },
                          t(p.nameKey),
                          p.id === 'spring' && festiveSeason().active ? h('span', { className: 'dshm-scene-badge' }, t('sceneSpringBadge')) : null),
                        h('span', { className: 'dshm-scene-desc' }, t(p.descKey))),
                      h('span', { className: 'dshm-scene-check', 'aria-hidden': true }, h(IconCheck, { size: 11 })))))))
            : null,
          h('details', {
            className: 'dshm-set-adv',
            open: appAdvOpen,
            onToggle: (e) => { if (e && e.currentTarget) setAppAdvOpen(!!e.currentTarget.open); },
          },
            h('summary', { className: 'dshm-set-adv-sum' },
              h('span', { className: 'dshm-set-adv-label' }, t('setSceneAdvanced')),
              h(IconChevronRight, { size: 14 })),
            h('div', { className: 'dshm-set-adv-body' },
              bgGroup,
              weather ? h(WeatherSettings, { t, weather }) : null,
              fishGroup,
              calmGroup)),
          composerControls !== undefined || composerLyrics !== undefined
            ? h('section', { className: 'dshm-set-group dshm-set-section', 'aria-label': t('setComposerTitle') },
                h('h3', { className: 'dshm-set-group-title' }, t('setComposerTitle')),
                h('div', { className: 'dshm-set-card' },
                  composerControls !== undefined
                    ? h(SettingRow, {
                        label: t('setComposerLabel'),
                        labelId: 'dshm-set-composer-label',
                        desc: t('setComposerHint'),
                        control: h(SettingSwitch, {
                          checked: composerControls,
                          labelledBy: 'dshm-set-composer-label',
                          onChange: (val) => { onComposerControls(val); },
                        }),
                      })
                    : null,
                  composerLyrics !== undefined
                    ? h(SettingRow, {
                        label: t('setComposerLyricsLabel'),
                        labelId: 'dshm-set-composerlyrics-label',
                        desc: t('setComposerLyricsHint'),
                        control: h(SettingSwitch, {
                          checked: composerLyrics,
                          labelledBy: 'dshm-set-composerlyrics-label',
                          onChange: (val) => { onComposerLyrics(val); },
                        }),
                      })
                    : null,
                  typeof onWorkflowPulse === 'function'
                    ? h(SettingRow, {
                        label: t('workflowPulseLabel'),
                        labelId: 'dshm-set-wfpulse-label',
                        desc: t('workflowPulseHint'),
                        control: h(SettingSwitch, {
                          checked: workflowPulse,
                          labelledBy: 'dshm-set-wfpulse-label',
                          onChange: (val) => { onWorkflowPulse(val); },
                        }),
                      })
                    : null))
            : null);
      } else {
        const navRow = (kind, label, sub, ariaLabel, hint, count) => h('button', {
          type: 'button', className: 'dshm-set-navrow dshm-set-listlink', 'data-dshm-list': kind,
          title: hint, 'aria-label': ariaLabel,
          onClick: () => setListModal(kind),
        },
          h('div', { className: 'dshm-set-row-copy' },
            h('div', { className: 'dshm-set-row-label' }, label),
            sub ? h('p', { className: 'dshm-set-row-desc' }, sub) : null),
          h('span', { className: 'dshm-set-navrow-meta' },
            count != null ? h('span', { className: 'dshm-set-navrow-badge' }, String(count)) : null,
            h(IconChevronRight, { size: 14 })));

        const dataSummaryNode = !dataMapData && dataSnap && dataSnap.error
          ? h('p', { className: 'dshm-data-note', role: 'alert' }, fmt(t('dataLoadFailed'), { error: dataSnap.error }))
          : !dataMapData
            ? h('p', { className: 'dshm-data-note', role: 'status' }, t('dataLoading'))
            : dataTotalBytes === 0 && dataTotalFiles === 0
              ? h('p', { className: 'dshm-set-row-desc' }, t('setDataSummaryEmpty'))
              : h('p', { className: 'dshm-set-row-desc' }, fmt(t('setDataSummary'), { size: fmtBytes(dataTotalBytes), n: dataRows.length }));

        stageContent = h(React.Fragment, null,
          likes || library
            ? h('section', { className: 'dshm-set-group dshm-set-section', 'aria-label': t('setListsTitle') },
                h('h3', { className: 'dshm-set-group-title' }, t('setListsTitle')),
                h('div', { className: 'dshm-set-card' },
                  likes ? navRow('removed', t('removedListTitle'), t('setRemovedSub'), fmt(t('removedListEntry'), { n: removedCount }), t('removedListHint'), removedCount) : null,
                  likes ? navRow('dislikes', t('dislikesTitle'), t('setDislikesSub'), fmt(t('dislikesEntry'), { n: dislikeCount }), t('dislikesEntryHint'), dislikeCount) : null,
                  library ? navRow('trash', t('trashEntry'), t('setTrashSub'), t('trashEntry'), t('trashHint'), null) : null))
            : null,
          dataMap && dataSnap && !dataSnap.unsupported
            ? h('section', { className: 'dshm-set-group dshm-set-section', 'aria-label': t('setDataTitle') },
                h('h3', { className: 'dshm-set-group-title' }, t('setDataTitle')),
                h('div', { className: 'dshm-set-card' },
                  h(SettingRow, {
                    label: t('setDataRowLabel'),
                    desc: dataSummaryNode,
                    control: !dataMapData && dataSnap.error
                      ? h('button', { type: 'button', className: 'dshm-wbtn', onClick: () => dataMap.load() }, t('dataRetry'))
                      : h('button', { type: 'button', className: 'dshm-wbtn dshm-set-data-open', onClick: () => setListModal('data') }, t('setDataManageBtn')),
                  })))
            : null,
          h('section', { className: 'dshm-set-group dshm-set-section', 'aria-label': t('setAboutTitle') },
            h('h3', { className: 'dshm-set-group-title' }, t('setAboutTitle')),
            h('div', { className: 'dshm-set-card' },
              h(SettingRow, {
                label: 'dsh-music',
                desc: updateVersion ? h('p', { className: 'dshm-set-row-desc dshm-set-about-version' }, fmt(t('setAboutVersion'), { version: updateVersion })) : null,
                control: updateCheck
                  ? h('button', {
                      type: 'button', className: 'dshm-wbtn', disabled: updateBusy || updateToggle === false || (updateSnap && updateSnap.enabled === false),
                      onClick: runUpdateCheck,
                    }, h(IconRefresh, { size: 14 }), t(updateBusy ? 'updateChecking' : 'updateCheckNow'))
                  : null,
              }),
              onOpenWechatGroup
                ? h(SettingRow, {
                    label: t('wechatGroupSetLabel'),
                    desc: t('wechatGroupSetSub'),
                    control: h('button', {
                      type: 'button', className: 'dshm-wbtn dshm-set-wechat-open',
                      onClick: () => onOpenWechatGroup(),
                    }, h(IconChat, { size: 14 }), t('wechatGroupOpen')),
                  })
                : null,
              hostSettings && typeof hostSettings.set === 'function' && updateToggle !== undefined
                ? h(SettingRow, {
                    label: t('setUpdateCheckLabel'),
                    labelId: 'dshm-set-updatecheck-label',
                    desc: t('setUpdateCheckHint'),
                    control: h(SettingSwitch, {
                      checked: updateToggle,
                      labelledBy: 'dshm-set-updatecheck-label',
                      onChange: (val) => { hostSettings.set({ updateCheck: val }); },
                    }),
                  })
                : null)));
      }

      return h('div', { className: 'dshm-settings dshm-settings-returning' },
        h('div', { className: 'dshm-settings-inner' },
          top,
          updateBanner,
          h('div', { className: 'dshm-set-layout' },
            h('nav', { className: 'dshm-set-nav', role: 'tablist', 'aria-orientation': 'vertical', 'aria-label': t('settingsTitle') },
              navTabs.map((tab, idx) => h('button', {
                key: tab.id, type: 'button', role: 'tab',
                id: 'dshm-set-tab-' + tab.id,
                'aria-selected': currentTab.id === tab.id,
                'aria-controls': 'dshm-set-panel-' + tab.id,
                'data-dshm-set-tab': tab.id,
                tabIndex: currentTab.id === tab.id ? 0 : -1,
                className: 'dshm-set-nav-btn',
                onClick: () => setActiveTab(tab.id),
                onKeyDown: (e) => onNavKey(e, idx),
              }, h(tab.icon, { size: 16 }), h('span', null, tab.label), tab.dot ? h('span', { className: 'dshm-set-nav-dot', 'aria-hidden': true }) : null))),
            h('div', {
              key: currentTab.id, className: 'dshm-set-stage', role: 'tabpanel',
              id: 'dshm-set-panel-' + currentTab.id,
              'aria-labelledby': 'dshm-set-tab-' + currentTab.id,
            },
              h('div', { className: 'dshm-set-cat-head' },
                h('h2', null, currentTab.label),
                h('p', null, currentTab.sub)),
              stageContent))),
        listModal === 'trash'
          ? (library ? h(TrashModal, { key: 'trash', t, library, onClose: () => setListModal(null) }) : null)
          : listModal === 'data'
            ? (dataMap && dataSnap && !dataSnap.unsupported ? h(DataManageModal, { key: 'data', t, dataMap, dataSnap, onClose: () => setListModal(null) }) : null)
            : listModal && likes ? h(SongListModal, { key: listModal, t, kind: listModal, likes, useLikes, library, onClose: () => setListModal(null) }) : null);
    }

    /* 九期：名单弹窗（取消喜欢名单 / 不喜欢名单）。复用 picker 行样式；每行给撤销动作，改完就地更新。
     * 二十五期：曲库行不再有 🗑——「删除本地文件」挪到这里（两份名单都给，只对还在曲库里的条目显示）：主动点 + 二次确认，
     * 红线不变：删文件只由用户亲手触发，取消喜欢 / 不喜欢本身永远不碰文件。 */
    function SongListModal({ t, kind, likes, useLikes, library, onClose }) {
      const removed = kind === 'removed';
      const [items, setItems] = useState(null);
      const [error, setError] = useState(null);
      const [askConfirm, confirmDialog] = useConfirm(t);
      const reload = () => {
        if (removed) {
          likes.listRemoved()
            .then((d) => setItems(Array.isArray(d && d.items) ? d.items : []))
            .catch((err) => setError((err && err.message) || String(err)));
        } else {
          likes.load().then(() => setItems(likes.source.getSnapshot().dislikeItems || [])).catch(() => {});
        }
      };
      useEffect(() => {
        let alive = true;
        setError(null);
        if (removed) {
          likes.listRemoved()
            .then((d) => { if (alive) setItems(Array.isArray(d && d.items) ? d.items : []); })
            .catch((err) => { if (alive) setError((err && err.message) || String(err)); });
        } else {
          const snap = likes.source.getSnapshot();
          if (Array.isArray(snap.dislikeItems) && snap.dislikeItems.length) setItems(snap.dislikeItems);
          /* 名单计数可能先于列表到达（load 先 set 计数再 set 列表）——照常重拉一次，拿到最新顺序 */
          likes.load().then(() => { if (alive) setItems(likes.source.getSnapshot().dislikeItems || []); }).catch(() => {});
        }
        return () => { alive = false; };
      }, [likes, removed]);
      const admit = (it) => {
        if (removed) {
          /* 恢复喜欢 = 重新 ♥（顺带移出名单） */
          likes.toggle({ id: it.trackId || null, artist: it.artist, title: it.title, album: it.album, durationMs: it.durationMs }, true)
            .then((res) => { if (res && res.error) throw new Error(res.error); return setItems((list) => (list || []).filter((x) => x !== it)); })
            .catch((err) => setError((err && err.message) || String(err)));
        } else {
          likes.setDislike({ id: it.trackId || null, artist: it.artist, title: it.title }, false)
            .then((res) => { if (res && res.error) throw new Error(res.error); return setItems((list) => (list || []).filter((x) => x !== it)); })
            .catch((err) => setError((err && err.message) || String(err)));
        }
      };
      const forget = (it) => {
        likes.forgetRemoved(it)
          .then(() => setItems((list) => (list || []).filter((x) => x !== it)))
          .catch((err) => setError((err && err.message) || String(err)));
      };
      /* 删除本地文件：只对还在曲库里的条目（decorate 给了 16 位 trackId）；confirm:true 由这里的二次确认兜底（Spotify 收藏曲主机也要求）。
       * 删完文件不动喜欢 / 不喜欢 / 名单标记——名单留着，同步才不会把它加回来；行就地变成「不在曲库」，删除按钮随之消失。 */
      const canDelete = (it) => Boolean(it && it.inLibrary && typeof it.trackId === 'string' && /^[0-9a-f]{16}$/i.test(it.trackId));
      async function removeFile(it) {
        const name = it.title || t('untitled');
        const ok = await askConfirm({
          title: t('confirmDeleteTitle'),
          body: fmt(t('deleteConfirm'), { title: name }),
          confirmLabel: t('confirmDeleteBtn'),
          danger: true,
        });
        if (!ok) return;
        try {
          setError('');
          if (!library) throw new Error(t('deleteFailed'));
          await library.remove(it.trackId, true);
          /* 曲库服务已重扫；名单条目按主机 decorate 的口径就地改成「不在曲库」 */
          setItems((list) => (list || []).map((x) => (x === it ? { ...x, inLibrary: false, trackId: null } : x)));
          reload();
        } catch (err) {
          setError((err && err.message) || t('deleteFailed'));
        }
      }
      const title = removed ? t('removedListTitle') : t('dislikesTitle');
      const hint = removed ? t('removedListHint') : t('dislikesEntryHint');
      const emptyKey = removed ? 'removedListEmpty' : 'dislikesEmpty';
      useEffect(() => {
        if (!onClose) return undefined;
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, [onClose]);
      const day = (ts) => (ts ? new Date(ts).toLocaleDateString() : '');
      const row = (it) => h('div', { key: (it.key || '') + '|' + (it.trackId || ''), className: 'dshm-dislike-row', role: 'listitem' },
        h('span', { className: 'dshm-ellipsis dshm-dislike-name' },
          (it.title || '') + (it.artist ? ' · ' + it.artist : '')
          + (removed && it.sources && Object.keys(it.sources).length ? ' · ' + Object.keys(it.sources).map((k) => t('provider_' + k) === 'provider_' + k ? k : t('provider_' + k)).join(' / ') : '')),
        h('span', { className: 'dshm-count dshm-dislike-date' }, removed && it.removedAt ? day(it.removedAt) : (it.dislikedAt ? day(it.dislikedAt) : '')),
        h('div', { className: 'dshm-removed-actions' },
          h('button', {
            type: 'button', className: 'dshm-chipbtn dshm-chipbtn-on', title: removed ? t('removedRestoreTitle') : t('undislikeBtn'),
            onClick: () => admit(it),
          }, removed ? t('removedRestore') : t('undislikeBtn')),
          canDelete(it)
            ? h('button', {
              type: 'button', className: 'dshm-chipbtn dshm-removed-del', title: t('deleteLocalTitle'),
              'aria-label': t('deleteLocalBtn') + ': ' + (it.title || t('untitled')),
              onClick: () => removeFile(it),
            }, h(IconTrash, { size: 12 }), t('deleteLocalBtn'))
            : null,
          removed
            ? h('button', { type: 'button', className: 'dshm-chipbtn', title: t('removedForgetTitle'), onClick: () => forget(it) }, t('removedForget'))
            : null));
      return h(React.Fragment, null,
        h('div', {
          className: 'dshm-modal-mask', role: 'presentation',
          onClick: (e) => { if (e.target === e.currentTarget && onClose) onClose(); },
        }, h('div', { className: 'dshm-modal dshm-listmodal', role: 'dialog', 'aria-modal': true, 'aria-label': title },
          h('div', { className: 'dshm-modal-title' }, title),
          h('div', { className: 'dshm-modal-body' }, h('p', { className: 'dshm-whint' }, hint)),
          error ? h('div', { className: 'dshm-errorline', role: 'alert' }, error) : null,
          h('div', { className: 'dshm-picker-list', role: 'list' },
            items == null
              ? h('div', { className: 'dshm-lyrics-hint' }, t('listLoading'))
              : items.length === 0
                ? h('div', { className: 'dshm-lyrics-hint' }, t(emptyKey))
                : items.map(row)),
          h('div', { className: 'dshm-modal-actions' },
            h('button', { type: 'button', className: 'dshm-wbtn', onClick: onClose }, t('closeBtn'))))),
        /* 二次确认弹窗后渲染 → 同 z-index 下盖在名单弹窗之上 */
        confirmDialog);
    }

    /* 回收站弹窗：删掉的本地文件先挪进主机的 trash/，这里可还原 / 彻底删除（彻底删除走二次确认）。
     * 红线不变：只有用户亲手点才动文件；列表按需拉取；不自动清理。 */
    function TrashModal({ t, library, onClose }) {
      const [items, setItems] = useState(null);
      const [error, setError] = useState(null);
      const [notice, setNotice] = useState('');
      const [busyId, setBusyId] = useState(null);
      const [askConfirm, confirmDialog] = useConfirm(t);
      useEffect(() => {
        let alive = true;
        if (!library) { setItems([]); return undefined; }
        library.trashList()
          .then((list) => { if (alive) setItems(Array.isArray(list) ? list : []); })
          .catch((err) => { if (alive) setError((err && err.message) || String(err)); });
        return () => { alive = false; };
      }, [library]);
      useEffect(() => {
        if (!onClose) return undefined;
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, [onClose]);
      async function restore(it) {
        setBusyId(it.id); setError('');
        try {
          await library.trashRestore(it.id);
          setNotice(fmt(t('trashRestored'), { title: it.name || it.id }));
          setItems((list) => (list || []).filter((x) => x.id !== it.id));
        } catch (err) {
          setError((err && err.message) || t('deleteFailed'));
        } finally { setBusyId(null); }
      }
      async function purge(it) {
        const name = it.name || it.id;
        const ok = await askConfirm({
          title: t('trashPurgeTitle'),
          body: fmt(t('trashPurgeConfirm'), { title: name }),
          confirmLabel: t('trashPurge'),
          danger: true,
        });
        if (!ok) return;
        setBusyId(it.id); setError('');
        try {
          await library.trashPurge(it.id);
          setItems((list) => (list || []).filter((x) => x.id !== it.id));
        } catch (err) {
          setError((err && err.message) || t('deleteFailed'));
        } finally { setBusyId(null); }
      }
      const title = t('trashTitle');
      const day = (ts) => (ts ? new Date(ts).toLocaleString() : '');
      const size = (n) => (typeof n === 'number' && n >= 0 ? (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB') : '');
      /* 行：文件名（悬停看原位置）· 删除时间 · 大小 · 还原 / 彻底删除；没记原位置的只能彻底删除 */
      const row = (it) => h('div', { key: it.id, className: 'dshm-dislike-row', role: 'listitem' },
        h('span', {
          className: 'dshm-ellipsis dshm-dislike-name',
          title: it.originalPath ? t('trashOriginal') + ': ' + it.originalPath : t('trashUnknownPath'),
        }, it.name),
        h('span', { className: 'dshm-count dshm-dislike-date' }, [day(it.deletedAt), size(it.size)].filter(Boolean).join(' · ')),
        h('div', { className: 'dshm-removed-actions' },
          h('button', {
            type: 'button', className: 'dshm-chipbtn dshm-chipbtn-on', title: it.originalPath ? t('trashRestoreTitle') : t('trashUnknownPath'),
            'aria-label': t('trashRestore') + ': ' + it.name, disabled: busyId === it.id || !it.originalPath,
            onClick: () => restore(it),
          }, t('trashRestore')),
          h('button', {
            type: 'button', className: 'dshm-chipbtn dshm-removed-del', title: t('trashPurgeTitle'),
            'aria-label': t('trashPurge') + ': ' + it.name, disabled: busyId === it.id,
            onClick: () => purge(it),
          }, h(IconTrash, { size: 12 }), t('trashPurge'))));
      return h(React.Fragment, null,
        h('div', {
          className: 'dshm-modal-mask', role: 'presentation',
          onClick: (e) => { if (e.target === e.currentTarget && onClose) onClose(); },
        }, h('div', { className: 'dshm-modal dshm-listmodal', role: 'dialog', 'aria-modal': true, 'aria-label': title },
          h('div', { className: 'dshm-modal-title' }, title),
          h('div', { className: 'dshm-modal-body' }, h('p', { className: 'dshm-whint' }, t('trashHint'))),
          error ? h('div', { className: 'dshm-errorline', role: 'alert' }, error) : null,
          notice && !error ? h('div', { className: 'dshm-set-saved', role: 'status' }, h(IconCheck, { size: 13 }), notice) : null,
          h('div', { className: 'dshm-picker-list', role: 'list' },
            items == null
              ? h('div', { className: 'dshm-lyrics-hint' }, t('listLoading'))
              : items.length === 0
                ? h('div', { className: 'dshm-lyrics-hint' }, t('trashEmpty'))
                : items.map(row)),
          h('div', { className: 'dshm-modal-actions' },
            h('button', { type: 'button', className: 'dshm-wbtn', onClick: onClose }, t('closeBtn'))))),
        confirmDialog);
    }

    /* ── §3.10 均衡器的三个小件 ── */
    /* 曲线：画十段合起来的频响（固定 ±12 dB 的窗口，中线上方是抬、下方是挖）——所以某一段的曲线正好过它的滑条 */
    function EqCurve({ bands }) {
      const W = 240; const H = 64; const half = (H - 4) / 2;
      const yOf = (db) => H / 2 - db * half / EQ_MAX_DB;
      const pts = EQ_CURVE_HZ.map((hz, i) => [(i / (EQ_CURVE_HZ.length - 1)) * W, yOf(eqResponseDb(bands, hz))]);
      return h('svg', { className: 'dshm-eq-curve', viewBox: '0 0 ' + W + ' ' + H, 'aria-hidden': true, focusable: false },
        [-EQ_MAX_DB, -6, 0, 6, EQ_MAX_DB].map((db) => h('line', { key: 'g' + db, className: db === 0 ? 'dshm-eq-mid' : 'dshm-eq-grid', x1: 0, x2: W, y1: yOf(db), y2: yOf(db) })),
        h('polyline', { className: 'dshm-eq-line', points: pts.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(2)).join(' ') }));
    }
    /* 一段：竖向滑条——按住拖，或键盘（上下 1 dB、PageUp / PageDown 3 dB、Home / End 到头） */
    function EqFader({ hz, value, label, onChange }) {
      const ref = useRef(null);
      const dragging = useRef(false);
      const fromEvent = (e) => {
        const el = ref.current;
        if (!el || typeof el.getBoundingClientRect !== 'function') return null;
        const r = el.getBoundingClientRect();
        const bottom = r.bottom != null ? r.bottom : r.top + r.height;
        return bottom > r.top ? Math.min(1, Math.max(0, (bottom - e.clientY) / (bottom - r.top))) : null;
      };
      const put = (f) => { if (f != null) onChange(Math.round(f * EQ_MAX_DB * 2 - EQ_MAX_DB)); };
      const step = (d) => onChange(Math.max(-EQ_MAX_DB, Math.min(EQ_MAX_DB, value + d)));
      return h('div', {
        ref, className: 'dshm-eq-fader', role: 'slider', tabIndex: 0, 'aria-label': label,
        'aria-orientation': 'vertical', 'aria-valuemin': -EQ_MAX_DB, 'aria-valuemax': EQ_MAX_DB,
        'aria-valuenow': value, 'aria-valuetext': (value > 0 ? '+' : '') + value + ' dB',
        onPointerDown: (e) => {
          if (e.button != null && e.button !== 0) return;
          e.preventDefault();
          dragging.current = true;
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch { if (typeof window !== 'undefined') window.addEventListener('pointerup', () => { dragging.current = false; }, { once: true }); }
          put(fromEvent(e));
        },
        onPointerMove: (e) => { if (dragging.current) put(fromEvent(e)); },
        onPointerUp: () => { dragging.current = false; },
        onPointerCancel: () => { dragging.current = false; },
        onKeyDown: (e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { step(1); e.preventDefault(); }
          else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { step(-1); e.preventDefault(); }
          else if (e.key === 'PageUp') { step(3); e.preventDefault(); }
          else if (e.key === 'PageDown') { step(-3); e.preventDefault(); }
          else if (e.key === 'Home') { onChange(-EQ_MAX_DB); e.preventDefault(); }
          else if (e.key === 'End') { onChange(EQ_MAX_DB); e.preventDefault(); }
        },
      },
      h('div', { className: 'dshm-eq-fader-track', 'aria-hidden': true },
        h('span', { className: 'dshm-eq-fader-zero' }),
        h('span', { className: 'dshm-eq-fader-fill', style: value >= 0 ? { bottom: '50%', height: (value / EQ_MAX_DB * 50) + '%' } : { top: '50%', height: (-value / EQ_MAX_DB * 50) + '%' } }),
        h('span', { className: 'dshm-eq-fader-thumb', style: { bottom: ((value + EQ_MAX_DB) / (EQ_MAX_DB * 2) * 100) + '%' } })),
      h('span', { className: 'dshm-eq-hz', 'aria-hidden': true }, hz >= 1000 ? (hz / 1000) + 'k' : String(hz)));
    }
    /* 编辑区：曲线 + 一句让了多少余量 + 十段 */
    function EqEditor({ t, bands, onChange }) {
      const hzText = (hz) => (hz >= 1000 ? (hz / 1000) + ' kHz' : hz + ' Hz');
      const head = eqHeadroomDb(bands);
      return h('div', { className: 'dshm-eq-editor' },
        h(EqCurve, { bands }),
        head < 0 ? h('p', { className: 'dshm-eq-headroom' }, fmt(t('setEqHeadroom'), { db: Math.round(-head * 10) / 10 })) : null,
        h('div', { className: 'dshm-eq-bands', role: 'group', 'aria-label': t('setEqBandsLabel') },
          EQ_FREQS.map((hz, i) => h(EqFader, {
            key: hz, hz, value: bands[i], label: fmt(t('setEqBandAria'), { hz: hzText(hz) }),
            onChange: (db) => { const next = bands.slice(); next[i] = db; onChange(next); },
          }))));
    }

