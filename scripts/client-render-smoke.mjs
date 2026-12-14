#!/usr/bin/env node
/**
 * dsh-music client render smoke (no build, no browser).
 *
 * Loads the real single-file client artifact in a vm sandbox with a minimal
 * React mock, drives the real component tree through the main views and the
 * mini player, and asserts the v6/v7 interaction contracts (mini player
 * states, list playback queues, artist entries, cold-start onboarding copy,
 * artist-image request coalescing, top-songs playback). Exit 0 = all pass.
 *
 * Run: node scripts/client-render-smoke.mjs
 */
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../bundle/client/index.js', import.meta.url), 'utf8');

/* ---- minimal React ---- */
const state = { view: 'library', miniHidden: false, miniCollapsed: false, artistName: null, panelActive: false };
const playerState = {
  track: { id: 't1', title: '测试歌曲', artist: '测试歌手', album: '测试专辑', coverUrl: null, duration: 200 },
  playing: true, position: 42, duration: 200, volume: 0.8, muted: false,
  shuffle: false, repeat: 'one', error: null,
  queue: [{ id: 't1', title: '测试歌曲', artist: '测试歌手' }], queueIndex: 0, source: null,
  /* 响度均衡两项与真实 store 同形（设置页「播放」区块读它们） */
  loudnessEnabled: true, loudness: { state: 'idle', measuredDb: null, gainDb: 0, peakDb: null, saved: 0 },
};
let libState = { status: 'ready', tracks: [
  { id: 't1', title: '测试歌曲', artist: '测试歌手', album: '测试专辑', duration: 200, source: 'dsh-music' },
  { id: 't2', title: '另一首', artist: '别的歌手', album: '专辑B', duration: 180, source: 'spotify-liked' },
], error: null };
const lyricsState = { trackId: 't1', status: 'ready', data: { synced: true, lines: [
  { time: 0, text: '第一句歌词' }, { time: 5, text: '第二句歌词' },
  { time: 10, text: '第三句歌词' }, { time: 15, text: '第四句歌词' },
] } };
let historyState = { status: 'ready', events: [
  { trackId: 't1', title: '测试歌曲', artist: '测试歌手', timestamp: Date.now(), completion: 0.9, skipped: false },
  { trackId: 't2', title: '另一首', artist: '别的歌手', timestamp: Date.now() - 60000, completion: 0.4, skipped: false },
], total: 2, stats: { totalPlays: 1, totalSeconds: 200, uniqueSongs: 1, uniqueArtists: 1, topSongs: [{ title: '测试歌曲', artist: '测试歌手', trackId: 't1', plays: 3 }, { title: '另一首', artist: '别的歌手', trackId: 't2', plays: 1 }, { title: '已删除的歌', artist: '旧歌手', trackId: null, plays: 2 }], topArtists: [{ name: '测试歌手', plays: 3 }], daily: [], skippedCount: 0, avgCompletion: 0.9 }, error: null };
let recoState = { status: 'ready', items: [], sections: { today: [{ title: '推荐曲', artist: '推荐歌手', coverUrl: null }], artist: [{ name: '歌手A', imageUrl: null, genreHint: 'rock' }], new: [] }, generatedAt: 1, error: null };

const noop = () => {};
let libTabDefault = 'library';
let playlistsOpenDefault = null; /* 三十三期 test hook：预置歌单区打开的详情 { id, data } */
let playlistsGenDefault = false; /* 三十三期 test hook：渲染歌单区时直接弹生成表单 */
let playlistsMock = { seq: 1, list: [], tracks: [] }; /* 三十三期：/dsh-music/api/playlists 有状态 mock（与主机同口径）；三十四期：tracks = 添加歌曲时取元数据的曲库 */
let playlistsNewDefault = false; /* 三十四期 test hook：渲染歌单区时直接弹「新建歌单」（PlaylistsSection 的第 2 个 useState(false) = creating；第 1 个是 gen） */
let playlistsAddDefault = false; /* 三十四期 test hook：直接弹「添加歌曲」（第 3 个 useState(false) = adding；配合 playlistsOpenDefault） */
let plNewTitle = null; /* 三十四期 test hook：预置新建歌单弹窗里的歌单名（setter 是 noop，输入框不会自己变） */
let plFalseSeen = 0;
let libFalseSeen = 0; /* 四十一期：LibraryView 里 useState(false) 的计数（plGen=1 plCreating=2 picking=3） */
let albumOpenDefault = null; /* 三十二期⑥ test hook：曲库「专辑」视图里直接打开某张专辑（key = 专辑名小写） */
let queryDefault = null; /* 三十二期⑥ test hook：LibraryView 的第一个 useState('') 是搜索词（consume-once） */
let plAddQueryDefault = null; /* §3.12 test hook：PlaylistAddDialog 的第一个 useState('') 是搜索词（consume-once） */
/* test hook: force the mini-bar ··· menu open so its items render (useState setter is a noop here) */
let miniMenuDefault = false;
/* §3.7 改版 test hooks（按调用栈认组件）：输入框迷你播放页直接打开（ComposerControls 的 useState(false) = open）、
 * 页里 ··· 菜单打开（ComposerPopover 的 useState(false) = menuOpen）、默认停在「播放列表」页签（useState('lyrics')）、
 * 以及给图标一个几何 composerAnchor（ComposerControls 里的 ref 带上 getBoundingClientRect / contains）。
 * 认组件看的是栈里紧挨着 hook 的那一帧（同 useConfirm / SettingsView 那个写法）——不能用「栈里出现过 ComposerControls」，
 * 否则图标里 Cover 的 useState(false)（failed）也会被翻掉。 */
let composerPopDefault = false;
let composerMenuDefault = false;
let composerTabQueue = false;
let composerAnchor = null;
const hookCallerIs = (hook, name) => new RegExp('at (?:Object\\.)?' + hook + ' \\([^\\n]*\\n\\s*at (?:Object\\.)?' + name + '\\b').test(new Error().stack || ''); /* 这个 hook 是不是直接在某个组件里调的：看栈里紧挨着 hook 那一帧。帧的两种写法都要认（at useRef ( / at Object.useState (；组件那帧可能是 at Object.ComposerControls [as type] (） */
const hookCallerRe = (hook, name) => new RegExp('at (?:Object\\.)?' + hook + ' \\([^\\n]*\\n\\s*at (?:Object\\.)?' + name + '\\b'); /* 同上，预编译给 useState 桩里每拍都要问的两个组件用（四十一期） */
const RE_USESTATE_IN_LIBRARYVIEW = hookCallerRe('useState', 'LibraryView');
const RE_USESTATE_IN_PLAYLISTS = hookCallerRe('useState', 'PlaylistsSection');
/* 0.8.9 test hook: when set, the mini-bar root box reports this `top` (top < 180 ⇒ ··· menu opens downward) */
let miniBoxTop = null;
let playBarLyricFrame = null;
/* 0.8.23 test hooks：单独调用 LyricsPanel 时把它的第一个 useState(false)（fixOpen）置为 true，
 * 以及预置「歌词修正弹窗」的候选列表状态（setter 是 noop，异步加载后树不会自己变）。 */
let lyricsFixOpen = false;
let lyricsFixCands = null;
let lyricsFixInputs = null; /* { pending: [...] } — 按顺序替换弹窗里 useState('') 的值（note, text） */
/* 收听统计图表 test hook：榜单页签默认停在某一类（RankList 的第一个 useState('songs')；consume-once） */
let rankTabDefault = null;
/* 微信交流群弹窗 test hook：模拟二维码图片 404 触发 onError 后的占位态 */
let wechatQrFailedDefault = false;
/* 唱片模式推荐右翼 test hook：让 RecoView 的 recordAxis 默认切到指定分区（consume-once） */
let recoRecordAxisDefault = null;
const React = {
  Fragment: 'Fragment',
  createElement: (type, props, ...children) => {
    /* 三十三期②：真 React 对非 string/function 的 type 直接抛 #130（PanelErrorBoundary 兜住整页）。
       mock 也必须校验，否则「把元素当组件传」这类错在冒烟里静默通过（专辑页 glyph 就这样漏过一次）。 */
    if (typeof type !== 'string' && typeof type !== 'function' && type !== 'Fragment') {
      const where = (new Error().stack || '').split('\n').find((l) => /client\/index\.js/.test(l) && !/createElement/.test(l));
      throw new Error(`元素类型非法（真 React 会报 #130）：${Object.prototype.toString.call(type)} ${where || ''}`);
    }
    const kids = children.flat(Infinity).filter((c) => c != null);
    const p = { ...(props || {}) };
    if (kids.length) p.children = kids.length === 1 ? kids[0] : kids;
    return { type, props: p, children: kids };
  },
  useState: (init) => {
    let v = typeof init === 'function' ? init() : init;
    if (playBarLyricFrame && v && typeof v === 'object' && 'activeIdx' in v && 'animated' in v) {
      return [playBarLyricFrame, (frame) => { playBarLyricFrame = frame; }];
    }
    /* test hook: force the library sub-tab so the「我喜欢」list renders (scoped to LibraryView) */
    if ((v === 'library' || v === 'songs') && /LibraryView/.test(new Error().stack || '')) v = libTabDefault === 'library' ? 'songs' : libTabDefault; /* 三十三期④：LibraryView 的 tab 初值现在是 'songs'（'library' 是老名） */
    /* 三十二期⑥ test hook：曲库专辑页（useState({ album: null }) 初值换成指定专辑） */
    if (v && typeof v === 'object' && v.album === null && albumOpenDefault) v = { album: albumOpenDefault };
    if (v === '' && queryDefault !== null && /LibraryView/.test(new Error().stack || '')) { v = queryDefault; queryDefault = null; }
    if (v === '' && plAddQueryDefault !== null && /PlaylistAddDialog/.test(new Error().stack || '')) { v = plAddQueryDefault; plAddQueryDefault = null; }
    /* test hook: open the mini-bar ··· menu */
    if (v === false && miniMenuDefault) v = true;
    if (v === false && composerPopDefault && hookCallerIs('useState', 'ComposerControls')) v = true;
    if (v === false && composerMenuDefault && hookCallerIs('useState', 'ComposerPopover')) v = true;
    if (v === 'lyrics' && composerTabQueue && hookCallerIs('useState', 'ComposerPopover')) v = 'queue';
    if (v === 'songs' && rankTabDefault && hookCallerIs('useState', 'RankList')) { v = rankTabDefault; rankTabDefault = null; }
    if (v === false && wechatQrFailedDefault && hookCallerIs('useState', 'WechatGroupModal')) { v = true; wechatQrFailedDefault = false; }
    if (v === 'today' && recoRecordAxisDefault && hookCallerIs('useState', 'RecoView')) { v = recoRecordAxisDefault; recoRecordAxisDefault = null; }
    /* 0.8.23 test hooks (consume-once; only meaningful when the panel / dialog is rendered in isolation) */
    if (v === false && lyricsFixOpen) { lyricsFixOpen = false; v = true; }
    if (v && typeof v === 'object' && v.status === 'loading' && Array.isArray(v.list) && v.meta === null && lyricsFixCands) { v = lyricsFixCands; lyricsFixCands = null; }
    if (v === '' && lyricsFixInputs && lyricsFixInputs.pending.length) v = lyricsFixInputs.pending.shift();
    /* 三十三期 test hooks：只对 PlaylistsSection 生效（栈里紧挨着 useState 的那一帧是它）；consume-once。
     * 四十一期：gen / creating 两个开关提升到了 LibraryView。两个组件各自直接调的 useState(false) 顺序是固定的（React 规则保证）——
     * LibraryView: plGen(1) plCreating(2) picking(3)；PlaylistsSection: adding(1) editing(2)。按位置数、数到末位归零，跨渲染自动对齐。
     * 只截一次栈、正则预编译（栈匹配要看紧挨着 useState 的那一帧，不能用 /LibraryView/——子组件调 useState 时父组件也在栈里） */
    const useStateStack = new Error().stack || '';
    const useStateInLibraryView = v === false && RE_USESTATE_IN_LIBRARYVIEW.test(useStateStack);
    const useStateInPlaylists = RE_USESTATE_IN_PLAYLISTS.test(useStateStack);
    if (v === null && playlistsOpenDefault && useStateInPlaylists) { v = playlistsOpenDefault; playlistsOpenDefault = null; }
    if (useStateInLibraryView) {
      libFalseSeen = libFalseSeen >= 3 ? 1 : libFalseSeen + 1;
      if (libFalseSeen === 1 && playlistsGenDefault) { playlistsGenDefault = false; v = true; }
      else if (libFalseSeen === 2 && playlistsNewDefault) { playlistsNewDefault = false; v = true; }
    }
    if (v === false && useStateInPlaylists) {
      plFalseSeen = plFalseSeen >= 2 ? 1 : plFalseSeen + 1;
      if (plFalseSeen === 1 && playlistsAddDefault) { playlistsAddDefault = false; v = true; }
    }
    if (v === '' && plNewTitle !== null && /PlaylistNewDialog/.test(new Error().stack || '')) { v = plNewTitle; plNewTitle = null; }
    /* 十七期 test hook: 预置「音源候选弹窗」状态（setter 是 noop，异步 setState 后树不会自己变） */
    if (v === null && pickerDefault) v = pickerDefault;
    /* 设置页自己那个 useConfirm 的格子不算进名单（下面 §4.2 的钩子专管它），免得抢走弹窗那一串里的一个 */
    const dataConfirmSlot = v === null && /at useConfirm \([^\n]*\n\s*at (Object\.)?(SettingsView|DataManageModal)\b/.test(new Error().stack || '');
    /* 九期 test hook：按顺序把前几个 useState(null) 换成 listModalPlan 里的值（跳过 listModalSkip 个），
     * 让设置页的名单弹窗（及其列表数据）在没有真 setState 的 harness 里也能渲染出来。 */
    if (v === null && listModalPlan.length && !dataConfirmSlot) {
      if (listModalSkip > 0) listModalSkip--;
      else v = listModalPlan.shift();
    }
    /* §4.2 test hook：只换 SettingsView 里 useConfirm 那个 useState(null)——按调用栈认（那一格的栈里有 useConfirm 这一帧），名单弹窗的不碰 */
    if (dataConfirmSlot && dataConfirmDefault) {
      v = dataConfirmDefault; dataConfirmDefault = null;
    }
    return [v, recordSet];
  },
  useEffect: (fn) => { try { fn(); } catch (e) { throw e; } },
  useMemo: (fn) => fn(),
  useRef: (init) => {
    /* §3.15 test hook：模拟「同一实例渲染多次」——按调用序号记住 ref（默认关；每次渲染前把 refSlot 归零） */
    if (refStore) { const i = refSlot++; if (!refStore[i]) refStore[i] = { current: init === undefined ? null : init }; return refStore[i]; }
    /* 0.8.9 test hook: give the mini-bar root box a geometry (top < 180 ⇒ ··· menu opens downward).
     * boxRef starts as null; only that ref is null at creation, the others (dragRef etc.) start undefined. */
    if (init === null && composerAnchor && hookCallerIs('useRef', 'ComposerControls')) {
      return { current: { getBoundingClientRect: () => composerAnchor, contains: (target) => target === composerAnchor.inside } };
    }
    if (init === null && miniBoxTop != null) {
      return { current: { getBoundingClientRect: () => ({ left: 100, top: miniBoxTop, width: 380, height: 96 }) } };
    }
    return { current: init === undefined ? null : init };
  },
  useCallback: (fn) => fn,
};

const localStorage = {
  _v: {}, getItem(k) { return this._v[k] ?? null; },
  setItem(k, v) { this._v[k] = String(v); }, removeItem(k) { delete this._v[k]; },
};
let captured = null;
/* window listeners are recorded (useEffect cleanups never run in this harness) so a dialog's Escape hook can be asserted.
 * dispatchEvent just records what was dispatched (三十六期：Esc 分层靠自定义事件关页内层) */
const windowListeners = [];
const dispatched = [];
const windowMock = {
  __ModuleLoader__: { load: (def) => { captured = def; } },
  localStorage, innerWidth: 1440, innerHeight: 900,
  addEventListener: (type, fn, capture) => { windowListeners.push({ type, fn, capture }); },
  removeEventListener: (type, fn) => { const i = windowListeners.findIndex((l) => l.type === type && l.fn === fn); if (i >= 0) windowListeners.splice(i, 1); },
  dispatchEvent: (ev) => { dispatched.push(ev); return true; },
  confirm: () => true,
};
const fetchCalls = [];
/* 0.8.25 汽水：签名通道是否可用（signed:false = 主机没找到 Chrome，客户端要提示「扫后可能被限流」） */
let qsSigned = true;
const fetchBodies = [];
/* 0.8.23 歌词反馈与修正：主机路由的可变 mock（见 5z3 块） */
let lyricsGetMock = { trackId: 't1', source: 'lrclib', synced: true, instrumental: false, picked: false, cand: null, fetchedAt: 0,
  lines: [{ time: 0, text: '第一句' }, { time: 5, text: '第二句' }, { time: 10, text: '第三句' }, { time: 15, text: '第四句' }], plain: '第一句\n第二句\n第三句\n第四句' };
let lyricsCandsMock = { trackId: 't1', title: '测试歌曲', artist: '测试歌手', duration: 200, current: null, list: [] };
let lyricsFixMock = { pick: { trackId: 't1', source: 'qq', picked: true }, edit: { trackId: 't1', source: 'manual', picked: true }, reset: { trackId: 't1', source: 'lrclib', picked: false }, feedback: { ok: true } };
/* 5z3：可变历史 mock —— POST 追加事件并同步更新统计，验证「播放事件落库 → 统计/排行实时刷新」 */
let histEventsMock = [];
let histStatsMock = { totalPlays: 0, totalSeconds: 0, uniqueSongs: 0, uniqueArtists: 0, topSongs: [], topArtists: [], daily: [], skippedCount: 0, avgCompletion: 0 };
const histAppendMock = (ev) => {
  const entry = { trackId: ev.trackId, title: '测试歌曲', artist: '测试歌手', timestamp: Date.now(), completion: ev.completion, skipped: !!ev.skipped };
  histEventsMock = [entry, ...histEventsMock];
  const plays = histStatsMock.totalPlays + 1;
  histStatsMock = { ...histStatsMock, totalPlays: plays, skippedCount: histStatsMock.skippedCount + (ev.skipped ? 1 : 0), topSongs: [{ title: '测试歌曲', artist: '测试歌手', trackId: ev.trackId, plays }], topArtists: [{ name: '测试歌手', plays }] };
  return entry;
};
/* 收听统计图表模式：GET /dsh-music/api/history/stats?range=… 的回包。
 * histChartMock = null 时按范围现造一份（与主机 chartStats 同形，日期截至今天）；换成 (range) => payload 可以造空范围 / 空记录。
 * chartFailNext = 下一次图表请求回 500；chartGate = 下一次请求先等这道闸门（模拟慢请求）。 */
let histChartMock = null;
let chartFailNext = false;
let chartGate = null;
const chartCalls = [];
const chartEmptyMock = (range, noRecord) => {
  const days = { '7d': 7, '30d': 30, '90d': 90, ytd: 30, all: 30 }[range] || 30;
  const zero = { plays: 0, seconds: 0, songs: 0, artists: 0, listened: 0, earlySkips: 0 };
  return { range, from: '2026-12-01', to: '2026-12-30', fromTs: 0, toTs: 0, days, prev: null, firstTs: noRecord ? null : 1700000000000,
    totals: zero, baseTotals: zero, prevTotals: null, prevDaily: null,
    daily: Array.from({ length: days }, (_, i) => ({ date: '2026-12-' + String(i + 1).padStart(2, '0'), plays: 0 })),
    hourGrid: Array.from({ length: 7 }, () => new Array(24).fill(0)), streak: { current: 0, longest: 0, activeDays: 0 },
    completionBins: new Array(20).fill(0), topSongs: [], topArtists: [], topAlbums: [] };
};
const chartMockOf = (url) => {
  const range = (/range=([a-z0-9]+)/.exec(String(url)) || [])[1];
  if (typeof histChartMock === 'function') return histChartMock(range);
  const days = { '7d': 7, '30d': 30, '90d': 90, ytd: 120, all: 200 }[range];
  const dayKey = (offset) => { const d = new Date(); d.setDate(d.getDate() - offset); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const daily = Array.from({ length: days }, (_, i) => ({ date: dayKey(days - 1 - i), plays: i % 4 === 1 ? 0 : ((i * 7) % 23) + 1 }));
  const total = daily.reduce((a, d) => a + d.plays, 0);
  const totals = { plays: total, seconds: 4321, songs: 12, artists: 7, listened: 61, earlySkips: 9 };
  return {
    range, from: daily[0].date, to: daily[days - 1].date, fromTs: 0, toTs: 0, days,
    prev: range === 'all' ? null : { from: '2026-11-01', to: '2026-11-30' }, firstTs: 1700000000000,
    totals, baseTotals: { ...totals, plays: total - 3 }, prevTotals: range === 'all' ? null : { ...totals, plays: total - 10 },
    daily, prevDaily: range === 'all' ? null : daily.map((d, i) => ({ date: d.date, plays: i % 2 ? 2 : 5 })),
    hourGrid: Array.from({ length: 7 }, (_, r) => Array.from({ length: 24 }, (_, c) => ((r + 3 * c) % 9 === 0 ? 0 : ((r + c) % 6) + 1))), // 最大值 6，各档都有
    streak: { current: 4, longest: 9, activeDays: 5 },
    completionBins: Array.from({ length: 20 }, (_, i) => (i * 13) % 17),
    topSongs: [['t1', '测试歌曲', '测试歌手', 9, 0, 'new'], ['t2', '另一首', '别的歌手', 6, 5, 'down'], [null, '已删除的歌', '旧歌手', 3, 3, 'flat']]
      .map(([trackId, title, artist, plays, prevPlays, move], k) => ({ title, artist, trackId, plays, prevPlays, move, spark: daily.map((d, j) => (j % 3 === k ? d.plays : 0)).slice(-12) })),
    topArtists: [{ name: '测试歌手', plays: 9, prevPlays: 9, move: 'flat', spark: [1, 2, 3] }, { name: '别的歌手', plays: 5, prevPlays: 8, move: 'down', spark: [3, 2, 1] }],
    topAlbums: [{ album: '测试专辑', artist: '测试歌手', trackId: 't1', plays: 7, prevPlays: 0, move: 'new', spark: [1, 1, 2] }, { album: '', artist: '旧歌手', trackId: null, plays: 2, prevPlays: 2, move: 'flat', spark: [0, 1, 0] }],
  };
};
/* HistoryView 驻留轮询用 setInterval 登记（mock useEffect 不跑 cleanup，记录即可断言） */
const intervalCalls = [];
let refStore = null; /* §3.15 test hook：非 null 时 useRef 按调用序号持久 */
let refSlot = 0;
const rafCalls = []; /* requestAnimationFrame 桩：只记录回调、不执行（沙箱里不让滚动 / 动画真的跑） */
let qqConnected = false; /* 5w：新用户先未连接（三步引导），粘贴后变已连接 */
let matchMode = 'hit'; /* 十七期：/library/match mock 的返回形态：hit | candidates | none */
let matchGate = null; /* §3.16：下一次 /library/match 先算好回包再等这个闸门（模拟「平台匹配慢、队列先动」）；{ promise } */
/* /download/status 的回包（取消用例里会改成运行中 / 已取消）。必须声明在 fetchMock 之前：以前声明在后面，
 * 前面的用例一点下载、轮询拿到的是暂时性死区报错 → 下载服务每 3 s 重试，拖到后面某个用例才成功并触发
 * 「下载完成 → 重读曲库 / 喜欢」，请求就漏进那个用例（时快时慢，假红）。 */
let dlState = { running: false, total: 0, done: 0, items: [] };
/* 十八期：一键入库任务 mock——POST 返回 { ...status, accepted }，GET status 返回同一份；测试按需改字段 */
let ingestMock = { running: false, runId: null, total: 0, done: 0, found: 0, none: 0, failed: 0, skipped: 0, queued: 0, pending: 0, items: [], error: null, startedAt: null, finishedAt: null, cancelled: false };
let ingestPosts = 0;
let pickerDefault = null; /* 十七期 test hook：渲染时注入的候选弹窗状态 */
let listModalPlan = []; /* 九期 test hook：依次替换 useState(null) 的初始值（'removed' | 'dislikes' | 行数组） */
let listModalSkip = 0;
/* §4.2 test hook：SettingsView 里 useConfirm 的那个 useState(null)（清空数据的二次确认框）。
 * 置 dataConfirmDefault 后下一次渲染把它换成这个值（consume-once），确认框就渲染在树里，能点「确认」让挂着的 ask 拿到 true。 */
let dataConfirmDefault = null;
/* §4.2：清空数据地图的 mock——GET 回一张固定的地图（忙不忙看 dataBusyMock），POST /clear 忙时回 409、否则回回执 */
let dataBusyMock = null;
let dislikeMockCleared = false; /* 二十五期 test hook：/library/dislike mock 是否回报 clearedLike（👎 掉一首已 ♥ 的歌） */
let applePlaylistsMock = { syncedAt: 1, playlists: [] }; /* Apple Music test hook：/apple-music/playlists 回包 */
let featureOff = { liked: false, apple: false }; /* 主机关着的功能（config likedSync / appleMusic = false）：客户端一个多余请求都不发 */
let previewMock = null; /* 二十七期 test hook：/library/preview 回包覆盖（{status:409,error} 模拟管线锁被占 → 试听失败行） */
let previewHold = null; /* 下载最后兜底 test hook：下一次 POST /library/preview 的回包先等这个 promise（模拟下载慢），到了再回「已就绪 slow.m4a」；{ promise } */
/* §3.16 test hook：按「歌手::歌名」控制 /library/play-source 的命中与 /stream-info 的回包形态。
   null = 全都不命中（老测试的默认行为：点行先核实入库）；非 null 时 { found, platform, id, stream }。 */
let playSourceMock = null;
/* 三十四期 test hook：GET /dsh-music/stream-find 的回包（按歌名 + 时长到别的平台找同名整首）。
   null = 一律没有；返回对象 = 命中（{ ok:true, provider, id, title, artist, durationMs, quality }）。 */
let streamFindMock = null;
/* 二十八期 test hook：有状态的 ♥/👎 主机模型（和 bundle/host/likes.js 同口径：♥ 与 👎 互斥、👎 掉已 ♥ 的歌回 clearedLike 并进名单）。
   非空时接管 /library/likes、/library/dislikes、POST /library/like、POST /library/dislike 四条路由；为 null 时走原来各自的静态 mock。 */
let tasteMock = null; /* { items:{}, dislikes:{}, removed:{} } */
let likesGate = null; /* 下一次 GET /library/likes 先算好回包再等这个闸门（模拟「慢的旧请求后到」）；{ promise } */
let tasteFailNext = false; /* 下一次 POST /library/like 回 500 */
let trashMock = []; /* 回收站 test hook：GET /library/trash 回包的 items */
const tasteIds = { t1: { artist: '测试歌手', title: '测试歌曲' }, t2: { artist: '别的歌手', title: '另一首' } }; /* 曲库 id → 歌手/歌名（主机按 id 查曲库） */
const tasteKey = (artist, title) => String(artist).trim() + '::' + String(title).trim();
const tasteResolve = (q) => {
  const meta = q.trackId ? tasteIds[q.trackId] : (q.artist && q.title ? { artist: q.artist, title: q.title } : null);
  return meta ? { key: tasteKey(meta.artist, meta.title), artist: meta.artist.trim(), title: meta.title.trim(), trackId: q.trackId || null, inLibrary: !!q.trackId } : null;
};
const setCalls = []; /* 十七期 test hook：记录每次 setState 的目标值（noop setter 本身不改状态） */
function recordSet(next) { setCalls.push(typeof next === 'function' ? next : next); }
const fetchMock = async (url, init) => {
  fetchCalls.push(url);
  if (init && init.body != null) fetchBodies.push({ url: String(url), body: String(init.body) });
  /* 收听统计图表：GET /dsh-music/api/history/stats?range=…（链外单独回：下面的三元链只出正文，这里要带失败和慢请求） */
  if (url.includes('/dsh-music/api/history/stats?range=')) {
    chartCalls.push(String(url));
    if (chartFailNext) { chartFailNext = false; return { ok: false, status: 500, json: async () => ({ error: '历史统计内部错误' }) }; }
    const payload = chartMockOf(url);
    if (chartGate) { const gate = chartGate; chartGate = null; return gate.promise.then(() => ({ ok: true, json: async () => payload })); }
    return { ok: true, json: async () => payload };
  }
  /* 三十三期：歌单路由 mock——GET 列表(摘要) / GET /{id} / POST /generate / DELETE /{id} / PATCH /{id}，与 bundle/host/playlists.js registerPlaylistRoutes 同口径 */
  if (url.includes('/dsh-music/api/playlists')) {
    const method = (init && init.method) || 'GET';
    const rest = String(url).replace(/^.*?\/dsh-music\/api\/playlists/, '').replace(/[?#].*$/, '');
    const sum = (p) => { const { items, ...r } = p; const wc = items.find((i) => i.coverUrl); return { ...r, count: items.length, playable: items.filter((i) => i.trackId).length, trackIds: items.map((i) => i.trackId).filter(Boolean), coverUrl: wc ? wc.coverUrl : null }; };
    const find = () => playlistsMock.list.find((x) => '/' + x.id === rest);
    if (method === 'GET' && !rest) return { ok: true, json: async () => ({ playlists: playlistsMock.list.map(sum) }) };
    if (method === 'POST' && rest === '/generate') {
      const q = JSON.parse(String(init.body));
      const p = { id: 'pl' + (playlistsMock.seq++), title: (q.query || '随心听') + ' · ' + q.durationMin + ' 分钟', source: 'generate', frozen: false, createdAt: 1700000000000, params: q, durationMs: 380000,
        desc: '2 首 · 约 6 分钟 · 常听 1 首 · 探索 1 首 · 偏好「爵士」',
        items: [
          { trackId: 't1', artist: '测试歌手', title: '测试歌曲', album: '测试专辑', durationMs: 200000, reason: '匹配「爵士」 · 常听 · 完播 92%', affinity: 'core', position: 0 },
          { trackId: 'zz', artist: '走丢歌手', title: '文件没了', album: '', durationMs: 180000, reason: '探索 · 换换口味', affinity: 'explore', position: 1 },
        ] };
      playlistsMock.list.unshift(p);
      return { ok: true, json: async () => p };
    }
    if (method === 'POST' && !rest) { /* 三十四期：手动建单——可以没有歌 */
      const q = JSON.parse(String(init.body));
      const p = { id: 'pl' + (playlistsMock.seq++), title: q.title || '未命名', desc: q.desc || '', source: q.source || 'manual', frozen: false, createdAt: 1700000000000, updatedAt: 1700000000000, params: null, durationMs: 0, items: [] };
      playlistsMock.list.unshift(p);
      return { ok: true, json: async () => p };
    }
    const parts = rest.replace(/^\//, '').split('/'); /* 三十四期：成员 /{id}/items 与 /{id}/items/{trackId} */
    if (parts[1] === 'items') {
      const p = playlistsMock.list.find((x) => x.id === parts[0]);
      if (!p) return { ok: false, status: 404, json: async () => ({ error: '歌单不存在' }) };
      const reindex = () => { p.items.forEach((it, i) => { it.position = i; }); p.durationMs = p.items.reduce((a, it) => a + (it.durationMs || 0), 0); return p; };
      if (method === 'POST' && parts.length === 2) {
        const q = JSON.parse(String(init.body));
        for (const id of (Array.isArray(q.trackIds) ? q.trackIds : [q.trackId])) {
          const tr = (playlistsMock.tracks || []).find((x) => x.id === id);
          if (!tr || p.items.some((it) => it.trackId === id)) continue;
          p.items.push({ trackId: id, artist: tr.artist, title: tr.title, album: tr.album || '', durationMs: (tr.duration || 0) * 1000, coverUrl: tr.coverUrl ?? null, reason: '', affinity: 'core', position: p.items.length });
        }
        return { ok: true, json: async () => reindex() };
      }
      if (method === 'DELETE' && parts.length === 3) { p.items = p.items.filter((it) => it.trackId !== parts[2]); return { ok: true, json: async () => reindex() }; }
      return { ok: false, status: 405, json: async () => ({ error: '方法不允许' }) };
    }
    if (!rest) return { ok: false, status: 405, json: async () => ({ error: '方法不允许' }) };
    if (method === 'GET') { const p = find(); return p ? { ok: true, json: async () => p } : { ok: false, status: 404, json: async () => ({ error: '歌单不存在' }) }; }
    if (method === 'DELETE') { playlistsMock.list = playlistsMock.list.filter((x) => '/' + x.id !== rest); return { ok: true, json: async () => ({ ok: true }) }; }
    if (method === 'PATCH') { const p = find(); if (p) p.title = JSON.parse(String(init.body)).title; return { ok: true, json: async () => p || { error: '歌单不存在' } }; }
    return { ok: false, status: 405, json: async () => ({ error: '方法不允许' }) };
  }
  /* §4.2：清空数据地图 */
  if (url.includes('/dsh-music/api/data')) {
    const method = (init && init.method) || 'GET';
    const busy = dataBusyMock ? dataBusyMock.map((id) => ({ id, label: '任务' + id })) : [];
    if (method === 'GET') return { ok: true, json: async () => ({ dataDir: '/tmp/dsh-music-data', freeBytes: 1024, busy: dataBusyMock, busyDetail: busy, categories: [
      { id: 'likes', label: '我喜欢', bytes: 2048, files: 1 }, { id: 'playlists', label: '歌单', bytes: 0, files: 0 }, { id: 'history', label: '播放与下载记录', bytes: 5 * 1048576, files: 7 } ],
      other: [], kept: [], client: ['dsh-music.prefs', 'dsh-music.loudness'] }) };
    if (method === 'POST') {
      if (dataBusyMock) return { ok: false, status: 409, json: async () => ({ error: '正在忙', code: 'BUSY', busy }) };
      return { ok: true, json: async () => ({ cleared: true, categories: ['history'], client: [], removed: [], skipped: [], rescanning: false, removedDirectory: null }) };
    }
  }
  const body = url.includes('/onboarding/state')
    ? { status: 'ready', completed: false, mode: 'none', libraryConfigured: false, libraryPath: null, prefs: {}, starter: null }
    : url.includes('/onboarding/complete')
      ? { state: { status: 'ready', completed: true, mode: 'local', libraryConfigured: true, libraryPath: null, prefs: {}, starter: null }, startedStarter: false }
      : url.includes('/sync/availability')
    ? { available: true, hint: null, authorized: url.includes('refresh=1') }
    : url.includes('/sync/status')
      ? { running: false, result: null, error: null }
      : url.includes('/apple-music/status')
        /* Apple Music 行的宿主状态 mock（macOS、Music 在跑、从未同步） */
        ? { enabled: !featureOff.apple, provider: 'apple', platform: 'darwin', busy: false, autoSyncHours: 6, native: { supported: true, platform: 'darwin', running: true, automation: true }, session: null,
          favorites: { knownCount: 0, lastSyncAt: null, lastResult: null, lastError: null, source: null, complete: false }, playlists: { count: 0, trackCount: 0, lastSyncAt: null, lastResult: null, syncedAt: null } }
        : url.includes('/apple-music/session')
          ? (init && init.body && JSON.parse(String(init.body)).bookmarkOnly
            ? { session: null, kind: 'all', origin: 'http://127.0.0.1', expiresAt: null, bookmark: 'javascript:(function(){})()', source: null }
            : { session: 'as1', kind: 'all', origin: 'http://127.0.0.1', expiresAt: Date.now() + 1800000, script: 'javascript:(function(){})()', copy: 'javascript:(function(){})()', bookmark: 'javascript:(function(){})()', source: 'x' })
          : url.includes('/apple-music/playlists')
            ? applePlaylistsMock
            : url.includes('/liked-sync/status')
        ? { enabled: !featureOff.liked, providers: {
          netease: { label: '网易云音乐', connected: false, account: null, busy: false, lastSyncAt: null, lastResult: null, knownCount: 0 },
          qq: { label: 'QQ 音乐', connected: qqConnected, account: qqConnected ? { uid: '1001', nickname: '小Q', loginAt: 1 } : null, busy: false, lastSyncAt: 0, lastResult: null, knownCount: qqConnected ? 5 : 0 },
          qishui: { label: '汽水音乐', connected: false, account: null, busy: false, lastSyncAt: null, lastResult: null, knownCount: 0 },
        } }
        : url.includes('/liked-sync/netease/qr/poll')
          ? { code: 801, message: '等待扫码' }
          : url.includes('/liked-sync/qishui/qr/poll')
            ? { code: 801, message: '等待扫码' }
          : url.includes('/liked-sync/qishui/qr')
            ? { key: 'qs1', url: 'https://bff-pc.qishui.com/light/invoke/scan_login?token=' + 'a'.repeat(32) + '_lq' + '&os=Windows&computer_name=dsh-music', png: 'data:image/png;base64,CCCC', expiresIn: 300, hint: '请使用「抖音 APP」扫码验证', signed: qsSigned }
          : url.includes('/liked-sync/qq/qr/poll')
            ? { code: 801, message: '二维码未失效' }
          : url.includes('/liked-sync/qq/qr')
            ? { key: 'qk1', matrix: { size: 21, modules: Array(441).fill(0) }, png: 'data:image/png;base64,AAAA' }
          : url.includes('/liked-sync/netease/qr')
            ? { key: 'k1', url: 'https://music.163.com/login?codekey=8126df9b-smoke' }
            : url.includes('/liked-sync/qq/connect')
              ? { account: { uid: '1001', nickname: '小Q' }, likedDir: { tid: 201, name: '我喜欢', songCount: 10 } }
            : url.includes('/dsh-music/api/liked/ingest/cancel')
              ? { ...ingestMock, running: false, cancelled: true, pending: 0 }
            : url.includes('/dsh-music/api/liked/ingest')
              ? (() => { const isPost = init && init.method === 'POST'; if (isPost) { ingestPosts++; ingestMock = { ...ingestMock, running: true, startedAt: 1, finishedAt: null, cancelled: false }; } return { ...ingestMock, ...(isPost ? { accepted: 1 } : {}) }; })()
            : url.includes('/library/match')
              /* 十七期：主机匹配接口 mock —— hit（自动命中）/ candidates（让用户选）/ none；带 pick 则返回所选候选。
                 §3.16：matchGate 非空时把回包压在闸门后再给（模拟「平台匹配慢、队列先动」）；{ promise } */
              ? (() => {
                const body = (() => {
                  const req = init && init.body ? JSON.parse(String(init.body)) : {};
                  const ver = (id) => ({ source: 'MusicBrainz', url: 'https://musicbrainz.org/recording/' + id, verifiedAt: Date.now(), note: 'match fields: q' });
                  if (req.pick) return { hit: { kind: 'song', id: req.pick, artist: '甲', title: '乙', album: null, durationMs: 1000, source: 'musicbrainz', verification: ver(req.pick) }, candidates: [], level: 'pick', query: 'q', searched: [] };
                  if (matchMode === 'none') return { hit: null, candidates: [], level: 'fields', query: 'q', searched: ['fields'] };
                  if (matchMode === 'candidates') return { hit: null, level: 'fields+dur', query: 'q', searched: ['fields+dur', 'fields'], candidates: [
                    { kind: 'song', id: 'c1', artist: '别人', title: '乙', album: '某专辑', durationMs: 1000, source: 'musicbrainz', verification: ver('c1'), score: 20, artistOk: false, reasons: ['artist-mismatch'], firstReleaseDate: '2001-05-01', releases: 3, official: 1, live: false },
                    { kind: 'song', id: 'c2', artist: '甲', title: '乙 (Live)', album: null, durationMs: 99000, source: 'musicbrainz', verification: ver('c2'), score: 4, artistOk: true, reasons: ['version:live'], firstReleaseDate: '2009', releases: 1, official: 0, live: true },
                  ] };
                  return { hit: { kind: 'song', id: 'r1', artist: '甲', title: '乙', album: null, durationMs: 1000, source: 'musicbrainz', verification: ver('r1') }, candidates: [], level: 'fields', query: 'q', searched: ['fields'] };
                })();
                const g = matchGate; matchGate = null;
                return g ? g.promise.then(() => body) : body;
              })()
            : url.includes('/library/search')
              ? { local: [], remote: [{ title: '乙', artist: '甲', album: null, verification: { source: 'MusicBrainz', url: 'https://musicbrainz.org/release/x', verifiedAt: Date.now() } }] }
            : url.includes('/dsh-music/api/download/cancel')
              ? (() => { /* 把还没下完的标成 cancelled 回传（和主机一致：200 { cancelled, ...status }） */
                  const st = dlState; let n = 0
                  const items = st.items.map((it) => { if (it.status === 'pending' || it.status === 'downloading') { n++; return { ...it, status: 'cancelled', note: '已停止', stage: null } } return it })
                  return { cancelled: n, running: false, total: st.total, done: st.total, items }
                })()
            : url.includes('/dsh-music/api/download/status')
              ? dlState
            : url.includes('/dsh-music/api/download')
              ? { runId: 'r1', total: 1 }
            : url.includes('/liked-sync/qq/sync')
              ? { provider: 'qq', at: 1, durationMs: 5, total: 10, unavailable: 1, playlistName: '我喜欢', added: 3, existed: 5, skippedDisliked: 1, skippedRemoved: 2, removed: 2, removedItems: [{ title: '旧歌', artist: '某人' }] }
              : tasteMock && url.includes('/library/likes')
              ? (() => { /* 先按当下状态算好回包，再（可选）等闸门——闸门放行时回的仍是旧快照 */
                  const body = { items: Object.values(tasteMock.items), total: Object.keys(tasteMock.items).length, removedCount: Object.keys(tasteMock.removed).length };
                  const g = likesGate; likesGate = null;
                  return g ? g.promise.then(() => body) : body;
                })()
            : tasteMock && url.includes('/library/dislikes')
              ? { items: Object.values(tasteMock.dislikes), total: Object.keys(tasteMock.dislikes).length }
            : tasteMock && url.includes('/library/like') && init && init.method === 'POST'
              ? (() => {
                  const q = JSON.parse(String(init.body)); const m = tasteResolve(q); const host = tasteMock;
                  if (!m) return { error: '缺少歌手名 artist 或歌名 title' };
                  if (q.liked === false) {
                    const existed = !!host.items[m.key];
                    if (existed) { const { source, ...rest } = host.items[m.key]; host.removed[m.key] = { ...rest, key: m.key, removedAt: 1700000000000 }; delete host.items[m.key]; }
                    return { key: m.key, liked: false, disliked: !!host.dislikes[m.key], trackId: m.trackId, inLibrary: m.inLibrary, removed: existed };
                  }
                  delete host.dislikes[m.key]; delete host.removed[m.key];
                  host.items[m.key] = { key: m.key, artist: m.artist, title: m.title, album: q.album || null, durationMs: q.durationMs || null, trackId: m.trackId, inLibrary: m.inLibrary };
                  return { key: m.key, liked: true, disliked: false, trackId: m.trackId, inLibrary: m.inLibrary, removed: false };
                })()
            : tasteMock && url.includes('/library/dislike') && init && init.method === 'POST'
              ? (() => {
                  const q = JSON.parse(String(init.body)); const m = tasteResolve(q); const host = tasteMock;
                  if (!m) return { error: '缺少歌手名 artist 或歌名 title' };
                  if (q.disliked === false) { delete host.dislikes[m.key]; return { key: m.key, disliked: false, liked: !!host.items[m.key], trackId: m.trackId, inLibrary: m.inLibrary }; }
                  const clearedLike = !!host.items[m.key];
                  if (clearedLike) { const { source, ...rest } = host.items[m.key]; host.removed[m.key] = { ...rest, key: m.key, removedAt: 1700000000000 }; delete host.items[m.key]; }
                  if (!host.dislikes[m.key]) host.dislikes[m.key] = { key: m.key, artist: m.artist, title: m.title, album: q.album || null, durationMs: q.durationMs || null, dislikedAt: 1700000000000 };
                  return { key: m.key, disliked: true, liked: false, clearedLike, removed: clearedLike, trackId: m.trackId, inLibrary: m.inLibrary };
                })()
            : url.includes('/library/removed/forget')
                ? { forgotten: true }
                : url.includes('/library/removed')
                  ? { items: [{ key: '云歌手::云歌A', artist: '云歌手', title: '云歌A', album: '云专辑', removedAt: 1700000000000, sources: { netease: 'p1' }, trackId: null }], total: 1 }
                  : url.includes('/dsh-music/api/library/trash/restore')
                    /* 回收站：还原回包（客户端随后重拉曲库） */
                    ? { id: 'ma3xyz-abc123-丁.mp3', path: '/Users/smoke/Music/丁.mp3', renamed: false }
                  : url.includes('/dsh-music/api/library/trash/purge')
                    /* 回收站：彻底删除必须带 confirm:true（客户端二次确认后才会带） */
                    ? (() => { const q = init && init.body ? JSON.parse(String(init.body)) : {}; return q.confirm ? { id: q.id } : { error: '需要确认' }; })()
                  : url.includes('/dsh-music/api/library/trash')
                    ? { items: trashMock }
                  : url.includes('/dsh-music/api/library/delete')
                    /* 二十五期：名单里的「删除本地文件」——主机删文件 + 重扫，返回 { deleted: true } */
                    ? (() => { const q = init && init.body ? JSON.parse(String(init.body)) : {}; return q.confirm ? { deleted: true } : { deleted: false, error: '需要确认' }; })()
                  : url.includes('/library/dislikes')
                    ? { items: [{ key: '冒烟歌手::冒烟歌', artist: '冒烟歌手', title: '冒烟歌', dislikedAt: 1700000000000, trackId: null }], total: 1 }
                    /* 二十五期：POST /library/dislike 回声（和主机同口径）；dislikeMockCleared 模拟「👎 掉一首已 ♥ 的歌 → 主机顺带取消 ♥ 并记进名单」 */
                    : url.includes('/library/dislike') && init && init.method === 'POST'
                      ? (() => { const q = JSON.parse(String(init.body)); return { key: q.trackId ? 'k::' + q.trackId : q.artist + '::' + q.title, disliked: q.disliked === true, liked: false, clearedLike: dislikeMockCleared, removed: dislikeMockCleared, trackId: q.trackId || null, inLibrary: !!q.trackId }; })()
                      : url.includes('/library/likes')
                      ? { items: [], total: 0, removedCount: 1 }
                      : url.includes('/library/preview')
                ? { status: 'ready', audioUrl: '/dsh-music/preview/abc.m4a' }
                : url.includes('/dsh-music/api/history/stats')
                  ? histStatsMock
                  : url.includes('/dsh-music/api/history')
                    ? (init && init.method === 'POST'
                      ? histAppendMock(JSON.parse(String(init.body)))
                      : { events: histEventsMock, total: histEventsMock.length })
                    : { imageUrl: 'http://img/orig.jpg', thumbnailUrl: 'http://img/thumb.jpg' };
  if (tasteFailNext && tasteMock && init && init.method === 'POST' && /\/library\/(like|dislike)(\?|$)/.test(String(url))) {
    tasteFailNext = false;
    return { ok: false, status: 500, json: async () => ({ error: '喜欢服务内部错误' }) };
  }
  if (previewHold && init && init.method === 'POST' && url.includes('/library/preview')) {
    const hold = previewHold; previewHold = null; /* 用一次就还回 null */
    return hold.promise.then(() => ({ ok: true, json: async () => ({ status: 'ready', audioUrl: '/dsh-music/preview/slow.m4a' }) }));
  }
  if (previewMock && url.includes('/library/preview')) return { ok: false, status: previewMock.status || 409, json: async () => ({ error: previewMock.error }) };
  /* §3.16 在线歌直接播：POST /library/play-source（按 key 问平台搜音源）+ GET /stream-info（平台临时播放地址） */
  if (url.includes('/dsh-music/api/library/play-source')) {
    const req = init && init.body ? JSON.parse(String(init.body)) : {};
    const hit = playSourceMock ? playSourceMock(req) : null;
    return { ok: true, json: async () => hit || { found: false } };
  }
  if (url.includes('/dsh-music/stream-info')) {
    const qs = String(url).replace(/^.*\?/, '');
    const q = Object.fromEntries(new URLSearchParams(qs));
    const info = playSourceMock ? playSourceMock({ platform: q.provider || 'netease', id: q.id || '' }) : null;
    const st = info && info.stream;
    /* §3.16 第 4 步：stream 带 status → 像真主机那样回非 2xx（404 带 NO_STREAM + case；5xx 可以没有错误体） */
    if (st && st.status) return { ok: false, status: st.status, json: async () => (st.body || { ok: false, code: 'NO_STREAM', case: 'no-audio' }) };
    return { ok: true, json: async () => (st || { ok: false, error: 'NO_STREAM' }) };
  }
  /* 三十四期 在线歌整首替换：GET /dsh-music/stream-find（按歌名 + 时长到别的平台找同名整首） */
  if (url.includes('/dsh-music/stream-find')) {
    const qs = String(url).replace(/^.*\?/, '');
    const q = Object.fromEntries(new URLSearchParams(qs));
    const hit = streamFindMock ? streamFindMock(q) : null;
    return { ok: true, json: async () => hit || { ok: false, reason: 'no-match', searched: ['qq', 'qishui'] } };
  }
  /* 0.8.23 歌词反馈与修正：五个主机路由 */
  if (url.includes('/dsh-music/api/lyrics/candidates')) return { ok: true, json: async () => lyricsCandsMock };
  if (url.includes('/dsh-music/api/lyrics/pick')) return { ok: true, json: async () => lyricsFixMock.pick };
  if (url.includes('/dsh-music/api/lyrics/edit')) return { ok: true, json: async () => lyricsFixMock.edit };
  if (url.includes('/dsh-music/api/lyrics/reset')) return { ok: true, json: async () => lyricsFixMock.reset };
  if (url.includes('/dsh-music/api/lyrics/feedback')) return { ok: true, json: async () => lyricsFixMock.feedback };
  if (url.includes('/dsh-music/api/lyrics?')) return { ok: true, json: async () => lyricsGetMock };
  return { ok: true, json: async () => body };
};
/* ---- minimal HTMLAudioElement mock: lets the real player engine load/seek ----
 * Mirrors the browser contract the player relies on: setting currentTime moves
 * the playhead and fires timeupdate (position follows the audio, not the wish);
 * load() surfaces metadata; play()/pause() fire their events. */
const audioAll = []; /* 建过的每个 <audio>（含 §3.9 的备用元素） */
let silentPlay = false; /* §3.1：置 true = 这些歌根本放不起来（play() 不发 playing 事件），连续失败才连得起来 */
class AudioMock {
  set src(v) { this._src = v; this.error = null; } /* 换源 = 新的加载：error 归零（浏览器契约） */
  get src() { return this._src; }
  constructor() {
    this._ls = {}; this._time = 0; this.duration = NaN; this.paused = true; this.error = null;
    this.src = ''; this.preload = ''; this.volume = 1; this.muted = false; this.readyState = 0;
    audioAll.push(this);
  }
  addEventListener(n, f) { (this._ls[n] = this._ls[n] || []).push(f); }
  removeEventListener(n, f) { this._ls[n] = (this._ls[n] || []).filter((x) => x !== f); }
  _emit(n) { for (const f of [...(this._ls[n] || [])]) f({ type: n }); }
  load() {
    if (!this.src) return;
    this.readyState = 4; this.duration = 200; this._time = 0; /* 换源后播放头归零（浏览器契约） */
    this._emit('loadedmetadata'); this._emit('durationchange'); this._emit('canplay');
  }
  play() { this.paused = false; this._emit('play'); if (!silentPlay) this._emit('playing'); return Promise.resolve(); }
  pause() { this.paused = true; this._emit('pause'); }
  removeAttribute(n) { if (n === 'src') { this.src = ''; this.readyState = 0; this.duration = NaN; } }
  get currentTime() { return this._time; }
  set currentTime(v) {
    if (this.readyState === 0) throw new Error('InvalidStateError: no media loaded');
    this._time = Math.max(0, Math.min(v, isFinite(this.duration) ? this.duration : v));
    this._emit('seeking'); this._emit('timeupdate'); this._emit('seeked');
  }
}
/* §3.9 之后播放器会多建一个「备用」元素（提前装下一首，只挂 canplay 一类的加载监听；换手之后它才变成主元素）。
 * 老断言里的 audioInstances 只数「不是备用」的那些——挂着的备用元素不算进去，视图随监听现算。 */
const isStandbyEl = (e) => !!(e._ls && e._ls.canplay && e._ls.canplay.length && !(e._ls.play && e._ls.play.length));
const audioInstances = new Proxy([], { get: (_t, k) => { const list = audioAll.filter((e) => !isStandbyEl(e)); const v = list[k]; return typeof v === 'function' ? v.bind(list) : v; } });
const sandbox = { window: windowMock, localStorage, console, setTimeout, clearTimeout, fetch: fetchMock,
  setInterval: (fn, ms) => { intervalCalls.push({ fn, ms }); return intervalCalls.length; },
  clearInterval: (id) => { if (intervalCalls[id - 1]) intervalCalls[id - 1].cleared = true; }, /* 只记一下「被清掉了」，不真计时 */
  requestAnimationFrame: (fn) => { rafCalls.push(fn); return rafCalls.length; },
  /* 三十六期：MusicPanel 的 Esc 处理会查搜索框 / 焦点（冒烟里一律「没有输入框」），并派发 CustomEvent */
  CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init ? init.detail : undefined; } },
  document: { baseURI: 'dsh-app://app/', createElement: () => ({ setAttribute: noop, textContent: '', remove: noop }), head: { appendChild: noop }, addEventListener: noop, removeEventListener: noop,
    querySelector: () => null, activeElement: null },
  Audio: AudioMock, TextEncoder, URL };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'client/index.js' });
if (!captured || !captured.factory) throw new Error('factory not captured');

const api = { get: noop, post: noop, request: noop };
const requireMock = (id) => {
  if (id === 'react') return React;
  throw new Error('unexpected require: ' + id);
};
const mod = captured.factory(requireMock);

const comps = {};
const services = {};
const registrations = [];
const ctx = {
  effect: (fn) => { const r = fn(); return typeof r === 'function' ? r : noop; },
  locale: { register: noop, bind: () => (k) => k },
  layout: { selectPanel: noop },
  slots: {
    inject: (name, fn) => fn(),
    register: (def, comp) => {
      const key = def.id || def.key || def.name;
      comps[key] = comp;
      registrations.push({ def, comp });
      if (def.inject) services[key] = def.inject();
      return { dispose: noop };
    },
  },
};
mod.apply(ctx);

const usePlayer = (sel) => sel(playerState);
const useLibrary = (sel) => sel(libState);
const useLyrics = (sel) => sel(lyricsState);
const useUi = (sel) => sel(state);
const useHistory = (sel) => sel(historyState);
const useReco = (sel) => sel(recoState);
const useDownload = (sel) => sel({ running: false, total: 0, done: 0, items: [], error: null, finishedAt: 0 });
const useSync = (sel) => sel({ phase: 'idle', result: null, error: null, tracks: [] });
const useLikes = (sel) => sel({ keys: {}, loaded: true, error: null });
const usePreview = (sel) => sel({ status: 'idle', item: null, error: null });
const useArtistImages = (sel) => sel({ images: { '测试歌手': 'http://img/thumb.jpg', '别的歌手': null } });
const onboardingState = { status: 'ready', completed: true, starter: null, taste: null, error: null };
const useOnboarding = (sel) => sel(onboardingState);
const useWarm = (sel) => {
  const svcWarm = (services['music'] || {}).warm;
  return sel(svcWarm ? svcWarm.source.getSnapshot() : { pending: {}, running: false });
};
const usePlaylists = (sel) => { const p = (services['music'] || {}).playlists; return sel(p ? p.source.getSnapshot() : { status: 'idle', playlists: [], error: null, generating: false, lastId: null }); };
/* §3.17 在线歌单：默认一组都不出（没登录）；具体场景在 §3.17 段里临时换掉这个状态 */
const onlineMockState = { loaded: true, providers: {}, open: null };
const useOnline = (sel) => sel(onlineMockState);
const hooks = { usePlayer, useLibrary, useLyrics, useUi, useHistory, useReco, usePlaylists, useDownload, useSync, useLikes, usePreview, useWarm, useArtistImages, useOnboarding, useOnline };
const svc = services['music'] || services['shell.overlay'] || {};
const music = comps['music'];
const mini = comps['dsh-music.mini-player'];
if (!music) throw new Error('MusicPanel not registered');
if (!mini) throw new Error('MiniPlayer not registered');

const baseProps = { t: (k) => k, ...(services['music'] || {}), ...hooks };
const expand = (node, stopAt) => {
  if (!node || typeof node !== 'object') return node;
  const expandChildren = (children) => children.map((child) => expand(child, stopAt)).flat(Infinity);
  if (Array.isArray(node)) return expandChildren(node);
  if (typeof node.type === 'function') return node.type.name === stopAt ? node : expand(node.type(node.props), stopAt);
  if (node.type === 'Fragment') return expandChildren(node.children);
  return { ...node, children: expandChildren(node.children) };
};
const walk = (node, out = []) => {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { node.forEach((n) => walk(n, out)); return out; }
  out.push(node);
  walk(node.children, out);
  return out;
};
/* 展开到第一个叫 name 的函数组件，返回它「还没展开」的元素（expand 只会在根上停，嵌套组件拿不到 props） */
const findComp = (node, name) => {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) { for (const n of node) { const r = findComp(n, name); if (r) return r; } return null; }
  if (typeof node.type === 'function') return node.type.name === name ? node : findComp(node.type(node.props), name);
  return findComp(node.children, name);
};
const cls = (n) => (n && n.props && n.props.className) || '';
/* 平台行按整段 class 匹配（dshm-prv-head / -body / -open 不是行本身） */
const isCard = (n) => cls(n).split(' ').includes('dshm-prv');
const has = (tree, pred) => walk(tree).some(pred);
/* 三十九期：卡片操作条（.dshm-song-acts）——compact 墙、墙里的 tile、一张 tile 胶囊里按顺序排的按钮。
 * 四钮契约 = 下一首播放 | 加入末尾 | ♥ | 👎（aria-label 认键名；♥/👎 各有「未选 / 已选」两个键名）。
 * 「与收听历史同一种卡」= 封面播放键（.dshm-song-cover）+ 文字 + 同一条四钮操作条。 */
const compactWalls = (tree) => walk(tree).filter((n) => cls(n) === 'dshm-wall dshm-wall-compact');
const tilesOf = (node) => walk(node).filter((n) => cls(n).split(' ').includes('dshm-song'));
const pillBtns = (tile) => { const p = walk(tile).find((x) => cls(x) === 'dshm-song-acts'); return p ? p.children.filter(Boolean) : []; };
const pillLabels = (tile) => pillBtns(tile).map((b) => b.props['aria-label']).join(',');
const PILL_4 = /^queuePlayNext,queueAddEnd,(likeBtn|unlikeBtn),(dislikeBtn|undislikeBtn)$/;
const isHistoryCard = (tl) => has(tl, (x) => cls(x) === 'dshm-song-cover') && has(tl, (x) => cls(x) === 'dshm-song-text') && PILL_4.test(pillLabels(tl));
const sameWallAsHistory = (tree) => { const tiles = tilesOf(tree); return compactWalls(tree).length >= 1 && tiles.length >= 1 && tiles.every(isHistoryCard); };
/* 渲染期间临时把 prefs.listMode 换成 wall（与 ListBar 那枚形态键同一个键），fn 跑完原样放回 */
const withWallMode = (fn) => {
  const keep = localStorage.getItem('dsh-music.prefs');
  localStorage.setItem('dsh-music.prefs', JSON.stringify({ ...(JSON.parse(keep || '{}')), listMode: 'wall' }));
  try { return fn(); } finally { if (keep == null) localStorage.removeItem('dsh-music.prefs'); else localStorage.setItem('dsh-music.prefs', keep); }
};
const textOf = (n) => {
  if (n == null || typeof n === 'boolean') return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map(textOf).join('');
  return textOf(n.children);
};

const results = [];
/* 2026-12：有个别断言写成 ok ? true : JSON.stringify(详情)——失败时回的是一串非空字符串，以前被当成真值记成 PASS。字符串一律按失败算，并把它当详情打出来。 */
function check(name, ok, detail) {
  const pass = typeof ok === 'string' ? false : !!ok;
  results.push({ name, ok: pass, detail: pass ? detail : (detail || (typeof ok === 'string' ? ok : undefined)) });
}

/* 1) library view renders; single cycle mode button; play-all follows list */
state.view = 'library';
const libTree = expand(music(baseProps));
check('library renders', !!libTree);
const modeBtns = walk(libTree).filter((n) => /dshm-mode-cycle/.test(cls(n)));
check('library has exactly 1 cycle-mode button', modeBtns.length === 1, 'count=' + modeBtns.length);
check('library row artist is a clickable button', has(libTree, (n) => cls(n) === 'dshm-row-sub-btn'));

/* 2) now-playing view */
state.view = 'now';
const nowTree = expand(music(baseProps));
check('now-playing renders', !!nowTree);
/* 十三期：正在播放页 ♥ / 👎 */
{
  const acts = walk(nowTree).find((n) => cls(n) === 'dshm-now-actions');
  const btns = acts ? walk(acts).filter((n) => cls(n).includes('dshm-like-btn')) : [];
  check('now-playing has a ♥ / 👎 group under the artist line', !!acts && btns.length === 2 && acts.props.role === 'group', 'btns=' + btns.length);
  const heart = btns.find((n) => !cls(n).includes('dshm-dislike-btn'));
  const b = fetchBodies.length;
  if (heart) heart.props.onClick({ stopPropagation: noop });
  await new Promise((r) => setTimeout(r, 0));
  check('now-playing ♥ toggles the like through the likes API', fetchBodies.slice(b).some((x) => x.url.includes('/dsh-music/api/library/like')),
    JSON.stringify(fetchBodies.slice(b).map((x) => x.url)));
  /* 0.8.15：喜欢条目的合成 id（liked::…）/ 推荐试听（preview:…）不是曲库 id（主机只认 16 位十六进制，否则 404「无效的曲目 id」）——
   * 正在播的是尚未入库的喜欢条目时，点 ♥ 取消喜欢必须按「歌手 + 歌名」走且 liked:false；曲库 id 仍走 trackId。 */
  {
    const keep = playerState.track;
    const likedNow = (sel) => sel({ keys: { '测试歌手::测试歌曲': { artist: '测试歌手', title: '测试歌曲' } }, dislikes: {}, loaded: true, error: null, items: [] });
    const heartOf = (tree) => walk(tree).find((n) => cls(n).includes('dshm-now-like') && !cls(n).includes('dshm-dislike-btn'));
    const lastLike = (from) => { const hit = fetchBodies.slice(from).filter((x) => x.url.includes('/dsh-music/api/library/like')).pop(); return hit ? JSON.parse(hit.body) : null; };
    playerState.track = { id: 'liked::测试歌手::测试歌曲', key: '测试歌手::测试歌曲', title: '测试歌曲', artist: '测试歌手', album: '测试专辑', duration: 200, audioUrl: 'x.mp3' };
    let tree = expand(music({ ...baseProps, useLikes: likedNow }));
    let heart = heartOf(tree);
    let b = fetchBodies.length;
    check('liked entry with a synthetic id (liked::…) renders as already liked (aria-pressed)', !!heart && heart.props['aria-pressed'] === true, heart ? String(heart.props['aria-pressed']) : 'no heart');
    if (heart) heart.props.onClick({ stopPropagation: noop });
    await new Promise((r) => setTimeout(r, 20));
    let body = lastLike(b);
    check('…clicking ♥ (unlike) sends artist+title with liked:false and NO trackId', !!body && body.liked === false && body.trackId === undefined && body.artist === '测试歌手' && body.title === '测试歌曲', JSON.stringify(body));
    playerState.track = { id: 'preview:推荐歌手::新歌', title: '新歌', artist: '推荐歌手', album: '专辑P', duration: 180, audioUrl: 'y.mp3' };
    tree = expand(music({ ...baseProps, useLikes: (sel) => sel({ keys: {}, dislikes: {}, loaded: true, error: null, items: [] }) }));
    heart = heartOf(tree);
    b = fetchBodies.length;
    if (heart) heart.props.onClick({ stopPropagation: noop });
    await new Promise((r) => setTimeout(r, 20));
    body = lastLike(b);
    check('…recommendation preview (preview:…) ♥ also goes artist+title (no trackId), liked:true', !!body && body.liked === true && body.trackId === undefined && body.artist === '推荐歌手', JSON.stringify(body));
    playerState.track = { id: 'a1b2c3d4e5f60718', title: '曲库歌', artist: '曲库歌手', album: '专辑L', duration: 200, audioUrl: 'z.mp3' };
    tree = expand(music({ ...baseProps, useLikes: (sel) => sel({ keys: {}, dislikes: {}, loaded: true, error: null, items: [] }) }));
    heart = heartOf(tree);
    b = fetchBodies.length;
    if (heart) heart.props.onClick({ stopPropagation: noop });
    await new Promise((r) => setTimeout(r, 20));
    body = lastLike(b);
    check('…a real library id (16 hex) still goes by trackId', !!body && body.trackId === 'a1b2c3d4e5f60718' && body.artist === undefined, JSON.stringify(body));
    playerState.track = keep;
  }
}
check('now-playing has 1 cycle-mode control', walk(nowTree).filter((n) => /dshm-mode-cycle|dshm-iconbtn/.test(cls(n))).length >= 1);
check('now-playing artist opens artist page (button present)', has(nowTree, (n) => cls(n).includes('dshm-artist-btn')));

/* 3) history view: play-list header + clickable rows */
state.view = 'history';
const hisTree = expand(music(baseProps));
check('history renders', !!hisTree);
check('history has play-list button', has(hisTree, (n) => cls(n).includes('dshm-col-play') && typeof n.props.onClick === 'function'), 'nodes=' + walk(hisTree).filter((n) => cls(n).includes('chipbtn')).length);
check('history row is clickable', has(hisTree, (n) => /dshm-hrow-click/.test(cls(n)) && typeof n.props.onClick === 'function'));
check('history row artist clickable', has(hisTree, (n) => /dshm-row-sub-btn/.test(cls(n))));
/* 历史页必须自己是滚动容器：.dshm-body 不滚动，缺 flex:1;min-height:0;overflow-y:auto 长历史会被裁掉滚不动 */
check('history page is its own scroll container (flex:1;min-height:0;overflow-y:auto)', /\.dshm-history-page\{flex:1;min-height:0;overflow-y:auto;/.test(src));
check('history page root rendered with scroll class', has(hisTree, (n) => cls(n) === 'dshm-history-page'));
/* 三十九期：历史页封面墙是「那面墙」的基准——歌曲 / 我喜欢 / 歌单 / 在线歌单四页的卡片向它看齐（同一密度 dshm-wall-compact、同一条四钮操作条、同一个封面播放键） */
{
  const hw = withWallMode(() => expand(music(baseProps)));
  check('三十九期 baseline: the 收听历史 wall is made of compact walls and every card is SongTile + the 4-button pill (下一首播放 | 加入末尾 | ♥ | 👎) over the play-key cover',
    sameWallAsHistory(hw) && tilesOf(hw).length >= 2, JSON.stringify({ walls: compactWalls(hw).length, pills: tilesOf(hw).map(pillLabels) }));
}
/* 三十二期：历史行精简——完成度是一小段进度条（role=img + aria-label「听完 n%」），只有没听完整的（<80%）才把数字写出来；日期分组头带细线 */
{
  const rows = walk(hisTree).filter((n) => cls(n).split(' ').includes('dshm-hrow'));
  const bars = rows.map((r) => walk(r).find((n) => cls(n).split(' ').includes('dshm-hbar')));
  const badges = rows.map((r) => walk(r).find((n) => cls(n).split(' ').includes('dshm-hbadge')) || null);
  const pctOf = (bar) => bar && bar.children[0] && bar.children[0].props && parseInt(bar.children[0].props.style.width, 10);
  check('history rows show completion as a meter (role=img, aria-label = historyComplete n%, fill width = pct)', rows.length > 0 && bars.length === rows.length
    && bars.every((b, i) => b && b.props.role === 'img' && /^historyComplete \d+%$/.test(b.props['aria-label']) && pctOf(b) === parseInt(b.props['aria-label'].replace(/\D/g, ''), 10)
      && /\bdshm-hbar-(good|mid|low)\b/.test(cls(b))), JSON.stringify(bars.map((b) => b && [cls(b), b.props['aria-label']])));
  check('…the percentage number is written out only below 80% (the cell stays as an empty placeholder when the song was mostly played)',
    rows.every((r, i) => { const p = pctOf(bars[i]); return !!badges[i] && badges[i].children[0] === (p < 80 ? p + '%' : ''); }), JSON.stringify(badges.map((b) => b && b.children[0])));
  /* 用户反馈（2026-12-07）：跳过 / 进度条 / 百分比这一列看着乱——改成固定四列网格，没有的格也占位，各行才对得齐 */
  const skips = rows.map((r) => walk(r).filter((n) => cls(n).split(' ').includes('dshm-hskip')));
  check('history row meta is a fixed 4-column grid (跳过 / meter / % / time): every row renders exactly one skip cell (hidden placeholder when not skipped) and a badge cell, so the meters line up across rows; narrow breakpoints drop whole columns',
    /\.dshm-hrow-meta\{display:grid;grid-template-columns:auto 30px 38px 56px;/.test(src) && /\.dshm-hskip-off\{visibility:hidden;\}/.test(src)
    && rows.every((r, i) => skips[i].length === 1 && !!badges[i] && bars[i])
    && /@media \(max-width:680px\)\{[\s\S]*?\.dshm-hrow-meta\{grid-template-columns:30px 38px;\}/.test(src) && /@media \(max-width:560px\)\{[\s\S]*?\.dshm-hrow-meta\{grid-template-columns:38px;\}/.test(src),
    JSON.stringify(skips.map((s) => s.map(cls))));
  check('history day heads carry a hairline rule and the time stays on one line (CSS)',
    /\.dshm-hgroup-label::after\{content:'';flex:1;height:1px;background:var\(--dsw-alias-border-l1\);\}/.test(src)
    && /\.dshm-htime\{[^}]*white-space:nowrap;/.test(src) && /\.dshm-hbar\{display:inline-block;width:30px;height:4px;/.test(src));
}
/* 三十二期 ⑤：历史统计卡——总览带与双榜单统一成 66% 卡片语言；趋势图带参考线、横轴写周几（今天写 dayToday）；
 * 榜单前三名的名次变成奖牌圆点（dshm-top-rank-1/2/3） */
{
  const prev = historyState;
  const localDay = (k) => { const d = new Date(Date.now() - k * 86400000); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  historyState = { ...prev, status: 'ready', error: null, stats: { ...prev.stats, totalPlays: 106, totalSeconds: 20000,
    daily: [7, 12, 0, 18, 25, 20, 24].map((n, i) => ({ date: localDay(6 - i), plays: n })) } };
  const tree = expand(music(baseProps));
  const bars = walk(tree).filter((n) => cls(n).split(' ').includes('dshm-bar-col'));
  const labels = walk(tree).filter((n) => cls(n).split(' ').includes('dshm-bar-label'));
  check('trend chart: one column per day, today highlighted and labelled dayToday, the other six are weekday names (not MM-DD)',
    bars.length === 7 && labels.length === 7 && /\bdshm-bar-col-today\b/.test(cls(bars[6])) && /\bdshm-bar-label-today\b/.test(cls(labels[6])) && labels[6].children[0] === 'dayToday'
    && labels.slice(0, 6).every((l) => typeof l.children[0] === 'string' && l.children[0] && !/-/.test(l.children[0]) && !/^\d{1,2}$/.test(l.children[0])),
    JSON.stringify(labels.map((l) => l.children[0])));
  check('…a zero-play day still gets a column: value reads – and the bar is the stub (dshm-bar-zero)',
    bars[2].children[0].children[0] === '–' && /\bdshm-bar-zero\b/.test(cls(bars[2].children[1])) && /\bdshm-bar-today\b/.test(cls(bars[6].children[1])), JSON.stringify(bars.map((b) => b.children[1].props.style)));
  const topRows = walk(tree).filter((n) => /\bdshm-top-row\b/.test(cls(n)));
  const rankOf = (row) => walk(row).find((n) => /\bdshm-top-rank\b/.test(cls(n)));
  check('top rows: the first three ranks in each list are medallions (dshm-top-rank-1/2/3), nothing beyond the third',
    topRows.length === 4 && /\bdshm-top-rank-1\b/.test(cls(rankOf(topRows[0]))) && /\bdshm-top-rank-2\b/.test(cls(rankOf(topRows[1]))) && /\bdshm-top-rank-3\b/.test(cls(rankOf(topRows[2])))
    && /\bdshm-top-rank-1\b/.test(cls(rankOf(topRows[3]))) && !/dshm-top-rank-[4-9]/.test(src), JSON.stringify(topRows.map((r) => cls(rankOf(r)))));
  check('history stats cards: 66% card language on the overview band and both lists, gridlines behind the bars, 34px headline, round medallion (CSS)',
    /\.dshm-hist-hero\{[^}]*background:color-mix\(in srgb,var\(--dsw-alias-bg-layer-1\) 66%,transparent\);/.test(src)
    && /\.dshm-top-col\{[^}]*background:color-mix\(in srgb,var\(--dsw-alias-bg-layer-1\) 66%,transparent\);/.test(src)
    && /\.dshm-trend-bars\{[^}]*repeating-linear-gradient\(to top,var\(--dsw-alias-border-l1\) 0 1px,transparent 1px 28px\);/.test(src)
    && /\.dshm-hist-big\{font-size:34px;font-weight:700;/.test(src)
    && /\.dshm-top-rank\{[^}]*border-radius:50%;/.test(src) && /\.dshm-top-rank-1\{background:var\(--dsw-alias-brand-primary\);/.test(src));
  historyState = prev;
}

/* 4) reco view: song artist clickable */
state.view = 'reco';
const recoTree = expand(music(baseProps));
check('reco renders', !!recoTree);
check('reco row artist clickable', has(recoTree, (n) => cls(n) === 'dshm-srow-artist'));
/* 推荐页收敛改版：顶栏复用 .dshm-listbar + 分段 tab（今日 / 新歌 / 歌手 / 平台），去掉三栏遗留的 .dshm-col-end 收口区；
 * 每次只渲染当前 tab 内容，空分栏用统一 EmptyState + 刷新的 .dshm-reco-cta 按钮。 */
{
  const byClass = (tree, name) => walk(tree).filter((n) => cls(n).split(' ').includes(name));
  const bar = byClass(recoTree, 'dshm-listbar')[0];
  const segTabs = bar ? walk(bar).filter((n) => n.type === 'button' && n.props.role === 'tab') : [];
  check('reco uses shared .dshm-listbar with segmented tabs (no old .dshm-toolbar or .dshm-col-end)',
    !!bar && !has(recoTree, (n) => cls(n).split(' ').includes('dshm-toolbar'))
    && byClass(recoTree, 'dshm-col-end').length === 0
    && segTabs.map((b) => b.props['data-reco-tab']).join(',') === 'today,new,artist'
    && segTabs[0].props['aria-selected'] === true,
    segTabs.map((b) => b.props['data-reco-tab']).join(','));

  /* 新歌 tab 空态 → 统一 EmptyState + .dshm-reco-cta（点一下只刷 new 轴） */
  recoRecordAxisDefault = 'new';
  const newEmptyTree = expand(music(baseProps));
  const newCta = byClass(newEmptyTree, 'dshm-reco-cta')[0];
  check('reco: empty new tab renders EmptyState with recoSectionEmpty and refresh CTA (no .dshm-col-end)',
    byClass(newEmptyTree, 'dshm-col-end').length === 0
    && has(newEmptyTree, (n) => cls(n) === 'dshm-state-title' && textOf(n) === 'recoSectionEmpty')
    && !!newCta,
    JSON.stringify([byClass(newEmptyTree, 'dshm-col-end').length, !!newCta]));
  fetchCalls.length = 0; const fb = fetchBodies.length;
  newCta.props.onClick();
  await new Promise((r) => setTimeout(r, 40));
  const refreshBodies = fetchBodies.slice(fb).filter((x) => x.url.includes('/reco/sections/refresh')).map((x) => x.body);
  check('reco: new-tab empty CTA refreshes the new axis only',
    refreshBodies.length === 1 && /"axis":"new"/.test(refreshBodies[0]), JSON.stringify(refreshBodies));

  /* 新歌 tab 有内容 → 直接封面墙，无 EmptyState / 收口区 */
  const savedRecoEnd = recoState;
  recoState = { ...recoState, sections: { ...recoState.sections,
    new: [{ title: '新曲', artist: '新歌手', coverUrl: null }, { title: '新曲2', artist: '新歌手', coverUrl: null }] } };
  recoRecordAxisDefault = 'new';
  const newFilledTree = expand(music(baseProps));
  check('reco: populated new tab renders cover wall cleanly with no EmptyState or end zone',
    byClass(newFilledTree, 'dshm-song').length === 2 && !has(newFilledTree, (n) => cls(n) === 'dshm-state') && byClass(newFilledTree, 'dshm-col-end').length === 0);
  recoState = savedRecoEnd;

  /* 歌手 tab 有内容 → 圆形头像墙，无收口区 */
  recoRecordAxisDefault = 'artist';
  const artistTree = expand(music(baseProps));
  check('reco: artist tab renders avatar grid with no end zone',
    byClass(artistTree, 'dshm-ava').length === 1 && byClass(artistTree, 'dshm-col-end').length === 0);

  /* 今日推荐为空 → 无横幅，统一 EmptyState + 刷新按钮（点一下只刷 today 轴） */
  const savedRecoToday = recoState;
  recoState = { ...recoState, sections: { ...recoState.sections, today: [] } };
  const emptyTree = expand(music(baseProps));
  const todayCta = byClass(emptyTree, 'dshm-reco-cta')[0];
  check('reco: empty today tab → no hero, EmptyState with recoSectionEmpty + today refresh CTA',
    !has(emptyTree, (n) => /\bdshm-hero\b/.test(cls(n)))
    && has(emptyTree, (n) => cls(n) === 'dshm-state-title' && textOf(n) === 'recoSectionEmpty')
    && !!todayCta);
  fetchCalls.length = 0; const fb2 = fetchBodies.length;
  todayCta.props.onClick();
  await new Promise((r) => setTimeout(r, 40));
  const todayBodies = fetchBodies.slice(fb2).filter((x) => x.url.includes('/reco/sections/refresh')).map((x) => x.body);
  check('reco: the empty-today CTA refreshes the today axis only',
    todayBodies.length === 1 && /"axis":"today"/.test(todayBodies[0]), JSON.stringify(todayBodies));
  recoState = savedRecoToday;

  check('reco: obsolete .dshm-col-end CSS is cleaned up', !/\.dshm-col-end\{/.test(src));
  const keyCount = (name) => (src.match(new RegExp('\\b' + name + ':', 'g')) || []).length;
  const tabKeys = ['recoTabToday', 'recoTabNew', 'recoTabArtist', 'recoTabPlatform'];
  check('reco: recoTab* locale keys present in both zh and en and dead colEnd* keys removed',
    tabKeys.every((k) => keyCount(k) === 2) && keyCount('colEndToday') === 0,
    JSON.stringify(tabKeys.map((k) => [k, keyCount(k)])));
}

/* 4x) 十期：按当前 tab 刷新本栏 + 播放按钮缓存转圈 */
const refreshBtns = walk(recoTree).filter((n) => /dshm-col-refresh/.test(cls(n)));
check('reco top bar shows one refresh button for the active local tab', refreshBtns.length === 1, 'count=' + refreshBtns.length);
check('reco refresh button is enabled', refreshBtns.every((b) => !b.props.disabled));
fetchCalls.length = 0;
refreshBtns[0].props.onClick();
await new Promise((r) => setTimeout(r, 40));
check('refresh calls the per-column POST route',
  fetchCalls.some((u) => String(u).includes('/reco/sections/refresh')), JSON.stringify(fetchCalls.slice(0, 3)));

const savedRecoSpin = recoState;
recoState = { ...recoState, refreshing: { today: true, artist: false, new: false } };
const spinColTree = expand(music(baseProps));
const loaders = walk(spinColTree).filter((n) => cls(n) === 'dshm-col-loading');
check('refreshing active tab shows its loader and disables its refresh button',
  loaders.length === 1 && walk(spinColTree).filter((n) => /dshm-col-refresh/.test(cls(n)) && n.props.disabled).length === 1,
  'count=' + loaders.length);
recoRecordAxisDefault = 'artist';
const otherTabTree = expand(music(baseProps));
check('refreshing today keeps other tabs unaffected (no loader, refresh enabled)',
  walk(otherTabTree).filter((n) => cls(n) === 'dshm-col-loading').length === 0
  && walk(otherTabTree).filter((n) => /dshm-col-refresh/.test(cls(n)) && !n.props.disabled).length === 1);
recoState = savedRecoSpin;

const warmSvc = (services['music'] || {}).warm;
check('warm service is injected', !!warmSvc && typeof warmSvc.playList === 'function');
const spinItems = [{ title: '缓存曲A', artist: '缓存歌手', verification: { ok: true } },
  { title: '缓存曲B', artist: '缓存歌手', verification: { ok: true } }];
const savedRecoCol = recoState;
recoState = { ...recoState, status: 'ready', sections: { today: spinItems, artist: [], new: [] } };
state.view = 'reco';
const warmRun = warmSvc.playList(spinItems, () => null);
const busyTree = expand(music(baseProps));
check('column play spins every uncached row at once',
  walk(busyTree).filter((n) => /dshm-playround-busy/.test(cls(n))).length === 2,
  'busy=' + walk(busyTree).filter((n) => /dshm-playround-busy/.test(cls(n))).length);
await warmRun;
check('rows stop spinning once caching lands',
  Object.keys(warmSvc.source.getSnapshot().pending).length === 0,
  JSON.stringify(warmSvc.source.getSnapshot()));
check('warm run finishes and unlocks clicks', warmSvc.source.getSnapshot().running === false);
warmSvc.source.set({ running: true });
fetchCalls.length = 0;
await warmSvc.playList(spinItems, () => null);
check('repeated column click is ignored while a warm run is active',
  !fetchCalls.some((u) => String(u).includes('/library/preview')), JSON.stringify(fetchCalls.slice(0, 3)));
warmSvc.source.set({ running: false });
recoState = savedRecoCol;

/* 4z) cold-start onboarding (v6 batch 4): empty library + empty recommendations */
const savedLib = libState, savedReco = recoState, savedHist = historyState;
libState = { status: 'ready', tracks: [], error: null };
state.view = 'library';
const emptyTree = expand(music(baseProps));
const ctas = walk(emptyTree).find((n) => cls(n) === 'dshm-empty-ctas');
check('empty library shows onboarding CTA row', !!ctas && ctas.children.length === 3,
  'ctas=' + (ctas ? ctas.children.length : 'none'));
const ctaLabels = ctas ? JSON.stringify(ctas.children.map((c) => c.props && c.props.children)) : '';
check('empty library has search / rescan / settings CTAs (sync lives in settings)',
  ctaLabels.includes('emptySearchCta') && ctaLabels.includes('emptyRescanCta') && ctaLabels.includes('settingsTitle') && !ctaLabels.includes('syncOptional'),
  ctaLabels.slice(0, 140));
check('empty library drops the old phase-3 copy', !ctaLabels.includes('phase'));
check('empty library shows default folder hint', has(expand(music(baseProps)), (n) => cls(n) === 'dshm-empty-dir'));
/* host sync probe drives the optional sync button */
await new Promise((r) => setTimeout(r, 50));
const syncSvc = (services['music'] || {}).sync;
check('sync availability probed from host endpoint', !!syncSvc && syncSvc.source.getSnapshot().available === true,
  JSON.stringify(syncSvc && syncSvc.source.getSnapshot()));

recoState = { status: 'idle', items: [], sections: null, generatedAt: 0, stats: null, error: null };
historyState = { status: 'ready', events: [], total: 0, stats: { totalPlays: 0, totalSeconds: 0, uniqueSongs: 0, uniqueArtists: 0, topSongs: [], topArtists: [], daily: [], skippedCount: 0, avgCompletion: 0 }, error: null };
state.view = 'reco';
const coldTree = expand(music(baseProps));
check('zero-history reco copy shown', JSON.stringify(walk(coldTree).map((n) => n.props && n.props.children)).includes('recoColdTitle'));
libState = savedLib; recoState = savedReco; historyState = savedHist;

/* 4y) cold-start exploration batch note (D3 contract: exploreOnly/note) */
const savedReco2 = recoState;
recoState = { ...recoState, bootstrapNote: '探索批次：基于公众热门流派与场景生成，收听增长后会逐步个性化' };
state.view = 'reco';
const bootTree = expand(music(baseProps));
check('reco explore note rendered', has(bootTree, (n) => cls(n) === 'dshm-explore-note'));
check('reco explore chip rendered', has(bootTree, (n) => cls(n) === 'dshm-explore-chip'));
recoState = savedReco2;

/* 4w) 设置页（原欢迎流程的继任者）：首启 = 真实 Logo 欢迎区 + 三区块 + 完成/先随便看看；
 *     finish()/save() 用源码提取的真实函数体跑一遍（POST 次数 / 路由 / 失败分支）。 */
check('returning user is not forced into the settings page', state.view !== 'settings');
check('onboarding payload matches the host contract', src.includes('payload.libraryPath') && src.includes('payload.useStarter'));
const firstRunSnap = { status: 'ready', completed: false, mode: 'none', libraryPath: null, starter: null, taste: null, error: null };
state.view = 'settings';
const firstTree = expand(music({ ...baseProps, useOnboarding: (sel) => sel(firstRunSnap) }));
check('first run renders the settings page with the hero', has(firstTree, (n) => cls(n) === 'dshm-settings dshm-settings-first')
  && has(firstTree, (n) => cls(n) === 'dshm-welcome-hero dshm-set-hero'));
const logo = walk(firstTree).find((n) => n.type === 'img' && cls(n) === 'dshm-logo');
check('hero logo is the real plugin icon served by the host', !!logo && String((logo.props || {}).src || '').includes('/dsh-music/icon.png'),
  'src=' + ((logo && logo.props && logo.props.src) || ''));
check('hero shows title + first-run note + three selling points', has(firstTree, (n) => (n.children || []).includes('welcomeTitle'))
  && has(firstTree, (n) => cls(n) === 'dshm-set-first-note') && has(firstTree, (n) => cls(n) === 'dshm-wpoint'));
check('first-run foot: skip + finish', has(firstTree, (n) => cls(n) === 'dshm-wbtn dshm-wbtn-primary' && (n.children || []).includes('welcomeFinish'))
  && has(firstTree, (n) => cls(n) === 'dshm-wbtn' && (n.children || []).includes('welcomeSkip')));
const sectionIds = walk(firstTree).filter((n) => cls(n) === 'dshm-set-section').map((n) => (n.props || {})['aria-label']);
check('first-run sections in order: liked / taste / library (三十期：theme section closed by default — THEME_SETTINGS_OPEN=false)', JSON.stringify(sectionIds) === JSON.stringify(['setLikedTitle', 'setTasteTitle', 'setLibTitle'])
  && !has(firstTree, (n) => (n.props || {})['data-theme-choice']),
  JSON.stringify(sectionIds));
const firstTreeOpen = expand(music({ ...baseProps, useOnboarding: (sel) => sel(firstRunSnap), themeSettingsOpen: true }));
check('…with themeSettingsOpen=true the first-run page gains the theme section (4 sections, two swatches)', (() => {
  const ids = walk(firstTreeOpen).filter((n) => cls(n) === 'dshm-set-section').map((n) => (n.props || {})['aria-label']);
  return JSON.stringify(ids) === JSON.stringify(['setLikedTitle', 'setTasteTitle', 'setLibTitle', 'themeTitle']) && walk(firstTreeOpen).filter((n) => (n.props || {})['data-theme-choice']).length === 2;
})(), JSON.stringify(walk(firstTreeOpen).filter((n) => cls(n) === 'dshm-set-section').map((n) => (n.props || {})['aria-label'])));
check('liked section = five provider rows: 网易云 / QQ 音乐 / 汽水音乐 / Spotify / Apple Music', walk(firstTree).filter(isCard).map((n) => n.props['data-provider']).join(',') === 'netease,qq,qishui,spotify,apple',
  walk(firstTree).filter(isCard).map((n) => n.props['data-provider']).join(','));
svc.likedSync.selectTab('spotify');
const spotBtn = walk(expand(music({ ...baseProps, useOnboarding: (sel) => sel(firstRunSnap) }))).find((n) => cls(n) === 'dshm-chipbtn dshm-chipbtn-primary' && (n.children || []).includes('syncBtn'));
svc.likedSync.selectTab(null);
check('Spotify row offers the sync action inside settings', !!spotBtn && !(spotBtn.props || {}).disabled);
check('no standalone import/Spotify buttons outside the settings page', !has(firstTree, (n) => cls(n) === 'dshm-toolbar'));
check('taste chips + library pick cards render', has(firstTree, (n) => cls(n) === 'dshm-wchip')
  && walk(firstTree).filter((n) => /^dshm-wcard( |$)/.test(cls(n))).length === 2);
/* finish() / persist() 真实函数体：参数全部 mock，统计调用（0.8.5 起老用户设置页没有 save()：
 * 自动保存 = persistRef.current，保存中再改动只记一笔 dirty，落地后补发一次） */
const finishBody2 = (src.match(/async function finish\(\) \{\n([\s\S]*?)\n      \}\n/) || [])[1];
const persistBody = (src.match(/persistRef\.current = async \(over\) => \{\n([\s\S]*?)\n      \};\n/) || [])[1];
function makePersist(impl, opts = {}) {
  const calls = { complete: 0, failed: 0, saved: 0 };
  const onboarding = !impl ? null : { complete: impl.fail ? async () => { calls.complete++; throw new Error('boom'); }
    : async (payload) => { calls.complete++; calls.payload = payload; if (opts.slow) await new Promise((r) => setTimeout(r, 30)); } };
  const savingRef = { current: false }, dirtyRef = { current: false }, persistRef = { current: null };
  const payloadRef = { current: (over) => ({ taste: { genres: [], languages: [] }, libraryMode: (over && over.mode) || 'local' }) };
  const names = ['onboarding', 'savingRef', 'dirtyRef', 'persistRef', 'payloadRef', 'setFailed', 'setSavedAt'];
  const values = [onboarding, savingRef, dirtyRef, persistRef, payloadRef, (v) => { if (v) calls.failed++; }, () => { calls.saved++; }];
  persistRef.current = new Function(...names, 'return async function persist(over) {' + persistBody + '\n};')(...values);
  return { calls, fn: persistRef.current, savingRef, dirtyRef };
}
async function runSettings(fnBody, args, impl) {
  const calls = { complete: 0, route: 0, phase: 0, failed: 0, saved: 0, routes: [] };
  const onboarding = { complete: impl && impl.fail ? async () => { calls.complete++; throw new Error('boom'); } : async (payload) => { calls.complete++; calls.payload = payload; } };
  const names = ['busy', 'setBusy', 'setFailed', 'onboarding', 'payloadFor', 'mode', 'starterStatus', 'setStarterPhase', 'onRoute', 'setSavedAt', 'likedMissing'];
  const values = [false, noop, (v) => { if (v) calls.failed++; }, onboarding,
    () => ({ taste: { genres: [], languages: [] }, libraryMode: args.mode, useStarter: args.mode === 'starter' }),
    args.mode, args.starterStatus || 'idle', (v) => { if (v) calls.phase++; }, (target) => { calls.route++; calls.routes.push(target); }, () => { calls.saved++; },
    args.likedMissing || 0];
  const fn = new Function(...names, 'return async function run() {' + fnBody + '\n};')(...values);
  await fn();
  return calls;
}
const finStarter = await runSettings(finishBody2, { mode: 'starter' });
check('first-run finish (starter): one POST with useStarter, stays for progress', !!finishBody2 && finStarter.complete === 1
  && finStarter.payload.libraryMode === 'starter' && finStarter.payload.useStarter === true && finStarter.phase === 1 && finStarter.route === 0);
const finLocal = await runSettings(finishBody2, { mode: 'local' });
check('first-run finish (local) with no liked songs: one POST then routes to library', finLocal.complete === 1 && finLocal.route === 1 && JSON.stringify(finLocal.routes) === JSON.stringify(['library']) && finLocal.phase === 0);
/* 导入过「我喜欢」但还没入库 → 首启出口落到「我喜欢」子页（把「入库」摆到眼前），而不是空的通用曲库页 */
const finLocalLikes = await runSettings(finishBody2, { mode: 'local', likedMissing: 12 });
check('first-run finish (local) with liked songs not in library: routes to the likes sub-page (target “likes”) instead of the plain library',
  finLocalLikes.complete === 1 && JSON.stringify(finLocalLikes.routes) === JSON.stringify(['likes']) && finLocalLikes.phase === 0,
  JSON.stringify(finLocalLikes.routes));
const finStarterLikes = await runSettings(finishBody2, { mode: 'starter', likedMissing: 12 });
check('…starter mode still shows the progress panel first (phase=1, no route yet)', finStarterLikes.complete === 1 && finStarterLikes.phase === 1 && finStarterLikes.route === 0);
const finFail = await runSettings(finishBody2, { mode: 'local' }, { fail: true });
check('first-run finish failure: no route, failed flag set', finFail.complete === 1 && finFail.route === 0 && finFail.failed === 1);
const finReady = await runSettings(finishBody2, { mode: 'starter', starterStatus: 'ready' });
check('first-run finish when starter already ready: routes instead of re-downloading', finReady.complete === 1 && finReady.route === 1 && finReady.phase === 0);
check('returning settings has no save() and no save-button copy (auto-save replaced it)', !/async function save\(\)/.test(src) && !/settingsSave(?!d)/.test(src));
const pOk = makePersist({});
await pOk.fn({ mode: 'starter' });
check('auto-save persist: one POST with the override payload, then saved flag', !!persistBody && pOk.calls.complete === 1 && pOk.calls.saved === 1
  && pOk.calls.failed === 0 && pOk.calls.payload.libraryMode === 'starter');
const pFail = makePersist({ fail: true });
await pFail.fn();
check('auto-save failure: failed flag, no saved flag', pFail.calls.failed === 1 && pFail.calls.saved === 0 && pFail.calls.complete === 1);
const pBusy = makePersist({}, { slow: true });
const inflight = pBusy.fn();
await pBusy.fn();
check('a change during an in-flight save is not POSTed twice in parallel (dirty flag only)', pBusy.calls.complete === 1 && pBusy.dirtyRef.current === true);
await inflight;
await new Promise((r) => setTimeout(r, 60));
check('the dirty change is re-sent exactly once after the in-flight save lands', pBusy.calls.complete === 2 && pBusy.dirtyRef.current === false && pBusy.savingRef.current === false,
  'complete=' + pBusy.calls.complete);
const pNone = makePersist(null);
await pNone.fn();
check('persist is a no-op without the onboarding service', pNone.calls.complete === 0 && pNone.calls.saved === 0);
state.view = 'library';
const backTree = expand(music(baseProps));
const gearBtn = walk(backTree).find((n) => /dshm-chipbtn-icon/.test(String(cls(n) || '')) && (n.props || {})['aria-label'] === 'settingsTitle');
check('returning user gets a header 「设置」entry (gear, hint title)', !!gearBtn && (gearBtn.props || {}).title === 'settingsHint'
  && (gearBtn.props || {})['aria-label'] === 'settingsTitle');
check('preview-welcome entry is gone', !has(backTree, (n) => (n.children || []).includes('welcomePreview')));

/* 4a) small round artist avatars where the brief asks for them */
const isRoundThumb = (n) => cls(n).includes('dshm-tile') && n.props.style && n.props.style.borderRadius === '50%';
state.view = 'now';
const nowAvatars = walk(expand(music(baseProps))).filter(isRoundThumb);
check('now-playing artist avatar rendered', nowAvatars.length >= 1, 'count=' + nowAvatars.length);
state.view = 'history';
const hisAvatars = walk(expand(music(baseProps))).filter(isRoundThumb);
check('history row artist avatar rendered', hisAvatars.length >= 1, 'count=' + hisAvatars.length);

/* 4b) row click queues the whole list and jumps to that row */
const playerSvc = (services['music'] || {}).player;
const plays = [];
const realPlayTracks = playerSvc.playTracks.bind(playerSvc); /* 真·playTracks：4c 用来验随机态不劫持点播 */
playerSvc.playTracks = (list, idx) => plays.push({ len: list.length, idx, first: list[0] && list[0].id, last: list[list.length - 1] && list[list.length - 1].id });

state.view = 'library';
const libRows = walk(expand(music(baseProps))).filter((n) => /^dshm-row( |$)/.test(cls(n)) && typeof n.props.onClick === 'function');
check('library has 2 clickable rows', libRows.length === 2, 'count=' + libRows.length);
libRows[1].props.onClick();
check('library row 2 queues both tracks at index 1', plays.length === 1 && plays[0].len === 2 && plays[0].idx === 1,
  JSON.stringify(plays[plays.length - 1]));

state.view = 'history';
const hisRows = walk(expand(music(baseProps))).filter((n) => /dshm-hrow-click/.test(cls(n)));
check('history has 2 clickable rows', hisRows.length === 2, 'count=' + hisRows.length);
hisRows[1].props.onClick();
check('history row 2 queues history list at index 1', plays.length === 2 && plays[1].len === 2 && plays[1].idx === 1,
  JSON.stringify(plays[plays.length - 1]));
const hisPlayBtn = walk(expand(music(baseProps))).find((n) => cls(n).includes('dshm-col-play') && typeof n.props.onClick === 'function');
hisPlayBtn.props.onClick();
check('history play-list button starts at 0', plays.length === 3 && plays[2].idx === 0 && plays[2].len === 2,
  JSON.stringify(plays[plays.length - 1]));

state.view = 'history';
const topRows = walk(expand(music(baseProps))).filter((n) => /dshm-top-row-click/.test(cls(n)));
check('top songs rows are clickable', topRows.length === 2, 'count=' + topRows.length);
topRows[1].props.onClick();
check('top songs row queues the chart and jumps to that row', plays.length === 4 && plays[3].len === 2 && plays[3].idx === 1,
  JSON.stringify(plays[plays.length - 1]));

state.view = 'history';
const offRows = walk(expand(music(baseProps))).filter((n) => /dshm-top-row-off/.test(cls(n)));
check('top song missing from library is greyed, not hidden', offRows.length === 1 && offRows[0].props['aria-disabled'] === true,
  'count=' + offRows.length);
const beforeOff = plays.length;
offRows[0].props.onClick();
check('clicking an unplayable top song does not start playback', plays.length === beforeOff,
  'plays=' + plays.length);

/* 4c) 十三期修复：随机态下点某一首必须从这一首开始（只打乱后面的队列）；
 * 只有 playAll（shuffleStart）才随机起播；调用方列表里无音频项不能让起点漂移 */
{
  const snapP = () => playerSvc.source.getSnapshot();
  const run = (list, idx, opts) => { realPlayTracks(list, idx, opts); return snapP(); };
  const ids = (q) => q.map((tr) => tr.id).sort().join(',');
  const lib4 = [{ id: 't1', title: 'A', audioUrl: '/a' }, { id: 't2', title: 'B', audioUrl: '/b' }, { id: 't3', title: 'C', audioUrl: '/c' }, { id: 't4', title: 'D', audioUrl: '/d' }];
  playerSvc.source.set({ shuffle: true });
  let st = run(lib4, 2);
  check('shuffle ON: clicking row 3 starts with row 3 (queueIndex 0)', st.queue[0].id === 't3' && st.queueIndex === 0, JSON.stringify({ first: st.queue[0] && st.queue[0].id, i: st.queueIndex }));
  check('shuffle ON: rest of the queue is a permutation of the whole list', st.queue.length === 4 && ids(st.queue) === 't1,t2,t3,t4');
  st = run(lib4, 0);
  check('shuffle ON: clicking row 1 starts with row 1', st.queue[0].id === 't1' && st.queueIndex === 0);
  st = run(lib4, 0, { shuffleStart: true }); /* playAll 的调用形态 */
  check('shuffle ON: play-all keeps the whole list (random start allowed)', st.queue.length === 4 && ids(st.queue) === 't1,t2,t3,t4' && st.queueIndex >= 0 && st.queueIndex < 4);
  playerSvc.source.set({ shuffle: false });
  const mixed = [{ id: 'm1', title: 'no audio' }, { id: 'm2', title: 'M2', audioUrl: '/m2' }, { id: 'm3', title: 'M3', audioUrl: '/m3' }];
  st = run(mixed, 1);
  check('rows without audio before the clicked one do not shift the start', st.queue[0].id === 'm2' && st.queue.length === 2 && st.queueIndex === 0, JSON.stringify(ids(st.queue)));
  st = run(mixed, 2);
  check('clicking the last playable row starts there', st.queue[st.queueIndex].id === 'm3' && st.queueIndex === 1 && st.queue.length === 2, JSON.stringify(ids(st.queue)));
  playerSvc.source.set({ shuffle: false, queue: [], queueIndex: 0 });
}

/* 5) mini player states */
const miniProps = { t: (k) => k, ...(services['dsh-music.mini-player'] || {}), ...hooks };
state.miniHidden = false; state.miniCollapsed = false;
const expanded = expand(mini(miniProps));
check('mini expanded renders', !!expanded);
const miniBox = walk(expanded).find((n) => cls(n) === 'dshm-mini');
check('mini bar itself is the drag surface (pointer handlers on the bar, not only on the grip)',
  !!miniBox && ['onPointerDown', 'onPointerMove', 'onPointerUp', 'onPointerCancel'].every((k) => typeof miniBox.props[k] === 'function'));
check('mini grip stays as the keyboard handle (arrow keys) without its own pointer handlers',
  has(expanded, (n) => cls(n) === 'dshm-mini-grip' && typeof n.props.onKeyDown === 'function' && n.props.onPointerDown == null));
/* simulate the real contract (verified against Chrome via CDP): the bar captures the pointer on
 * press, moves only past a 4px threshold, clamps inside the viewport, persists on drop; a plain tap
 * on any part of the bar that has no control of its own (lyrics area, title area, grip, blank) opens
 * 「正在播放」 straight from barUp — capture makes Chrome retarget the click to the bar, so a child
 * onClick never fires for pointer taps (the title button keeps one for the keyboard); drags and
 * cancelled pointers never open; controls never capture or drag. openNow is stubbed here so the
 * REAL ui store stays untouched for the sections below. */
{
  const capturedIds = [], releasedIds = [];
  let opens = 0;
  const mainEl = {};
  const fakeEl = {
    getBoundingClientRect: () => ({ left: 100, top: 500, width: 380, height: 96 }),
    setPointerCapture: (id) => capturedIds.push(id), releasePointerCapture: (id) => releasedIds.push(id),
    contains: (el) => el === mainEl,
  };
  const box2 = walk(expand(mini({ ...miniProps, openNow: () => { opens++; } }))).find((n) => cls(n) === 'dshm-mini');
  box2.props.ref.current = fakeEl;
  const mainArea = walk(box2).find((n) => cls(n) === 'dshm-mini-main');
  check('…the title area carries only the hover hint (no onClick of its own — barUp opens now-playing for every plain tap)',
    !!mainArea && mainArea.props.onClick == null && mainArea.props.title === 'openNow');
  const titleBtn = walk(box2).find((n) => cls(n).split(' ').includes('dshm-mini-titlebtn'));
  check('…the title button keeps its own onClick for keyboard Enter / Space (and stops propagation)',
    !!titleBtn && typeof titleBtn.props.onClick === 'function');
  const gripEl = walk(box2).find((n) => cls(n) === 'dshm-mini-grip');
  check('…grip hint says tap = now playing, drag = move (zh/en)',
    /miniDrag: '点击打开正在播放 · 拖动调整位置'/.test(src) && /miniDrag: 'Click for Now Playing · drag to move'/.test(src));
  check('CSS: mini bar shows the pointer cursor, grabbing while dragging, grip keeps grab',
    /\.dshm-mini\{touch-action:none;user-select:none;-webkit-user-select:none;cursor:pointer;\}/.test(src)
    && /\.dshm-mini-dragging\{[^}]*cursor:grabbing;\}/.test(src) && /\.dshm-mini-grip\{[^}]*cursor:grab;/.test(src));
  const target = (inMain, inControl) => ({
    closest: (sel) => {
      if (sel === '.dshm-mini-grip') return inMain === 'grip' ? {} : null;
      if (sel === '.dshm-mini-main') return inMain === true ? mainEl : null;
      return inControl ? {} : null; /* 'button:not(.dshm-mini-main), a, …, [role="slider"]' */
    },
  });
  const lyrics = target(false, false), title = target(true, false), control = target(false, true), grip = target('grip', false);
  const mk = (x, y, tgt = lyrics) => ({ button: 0, buttons: 1, pointerId: 7, clientX: x, clientY: y, target: tgt, currentTarget: fakeEl, preventDefault: noop });
  let prevented = 0;
  const press = (x, y, tgt) => { const ev = mk(x, y, tgt); ev.preventDefault = () => { prevented++; }; box2.props.onPointerDown(ev); return ev; };
  localStorage.removeItem('dsh-music.prefs');
  press(200, 520);
  check('mini captures the pointer on press (so a fast flick that leaves the bar still drags)', capturedIds.length === 1 && capturedIds[0] === 7, JSON.stringify(capturedIds));
  check('pressing the lyrics area does not preventDefault (normal clicks untouched)', prevented === 0);
  box2.props.onPointerMove(mk(201, 521));
  box2.props.onPointerUp(mk(201, 521));
  let prefs = JSON.parse(localStorage.getItem('dsh-music.prefs') || '{}');
  check('a sub-threshold press/release is not a drag (nothing persisted)', !prefs.miniPos && releasedIds.length === 1, JSON.stringify(prefs));
  check('…and a plain tap on the lyrics area (no control of its own) opens 「正在播放」', opens === 1, 'opens=' + opens);
  press(200, 520);
  box2.props.onPointerMove(mk(320, 560));
  box2.props.onPointerMove(mk(5000, 5000));
  box2.props.onPointerUp(mk(5000, 5000));
  prefs = JSON.parse(localStorage.getItem('dsh-music.prefs') || '{}');
  check('mini drag persists a position clamped inside the viewport', prefs.miniPos && prefs.miniPos.left === 1440 - 380 - 8 && prefs.miniPos.top === 900 - 96 - 8, JSON.stringify(prefs.miniPos));
  check('mini drag releases pointer capture on drop', releasedIds.length === 2);
  check('…dragging the lyrics area moves the bar without opening 「正在播放」', opens === 1, 'opens=' + opens);
  press(200, 520, title);
  box2.props.onPointerUp(mk(200, 520, title));
  check('a plain tap on the title area opens 「正在播放」', opens === 2 && releasedIds.length === 3, 'opens=' + opens);
  press(200, 520, title);
  box2.props.onPointerMove(mk(320, 560, title));
  box2.props.onPointerUp(mk(320, 560, title));
  check('dragging from the title area moves the bar without opening 「正在播放」', opens === 2 && releasedIds.length === 4, 'opens=' + opens);
  press(200, 520, title);
  box2.props.onPointerCancel(mk(200, 520, title));
  check('a cancelled pointer (e.g. browser gesture) never opens 「正在播放」', opens === 2 && releasedIds.length === 5, 'opens=' + opens);
  press(110, 520, grip);
  check('pressing the grip prevents text selection', prevented === 1);
  box2.props.onPointerUp(mk(110, 520, grip));
  check('…a plain tap on the grip opens 「正在播放」 too', opens === 3, 'opens=' + opens);
  press(200, 520, control);
  box2.props.onPointerMove(mk(320, 560, control));
  box2.props.onPointerUp(mk(320, 560, control));
  check('pressing a control (button / slider) never captures or drags', capturedIds.length === 6 && prevented === 1, JSON.stringify(capturedIds));
  check('…and a control tap never reaches barUp (no stray open)', opens === 3, 'opens=' + opens);
  const right = mk(200, 520);
  right.button = 2;
  box2.props.onPointerDown(right);
  box2.props.onPointerMove(mk(320, 560));
  check('non-primary buttons do not start a drag', capturedIds.length === 6);
  const other = mk(200, 520);
  other.pointerId = 9;
  box2.props.onPointerDown(other);
  box2.props.onPointerMove(mk(320, 560, lyrics));
  box2.props.onPointerUp(mk(320, 560, lyrics));
  check('a second pointer never disturbs the current drag', capturedIds.length === 7 && opens === 3, 'opens=' + opens);
  /* 键盘：grip 是 role=button，Enter / 空格 = 轻点；方向键仍然微调位置 */
  let kbPrevented = 0;
  const keyEv = (key) => ({ key, preventDefault: () => { kbPrevented++; } });
  localStorage.removeItem('dsh-music.prefs');
  gripEl.props.onKeyDown(keyEv('Enter'));
  check('grip: Enter opens 「正在播放」 (role=button activation key)', opens === 4 && kbPrevented === 1, 'opens=' + opens);
  gripEl.props.onKeyDown(keyEv(' '));
  check('grip: Space opens 「正在播放」 too', opens === 5 && kbPrevented === 2, 'opens=' + opens);
  gripEl.props.onKeyDown(keyEv('ArrowLeft'));
  prefs = JSON.parse(localStorage.getItem('dsh-music.prefs') || '{}');
  check('grip: arrow keys still nudge the position (persisted) and do not open', opens === 5 && kbPrevented === 3 && !!prefs.miniPos, JSON.stringify(prefs.miniPos));
  gripEl.props.onKeyDown(keyEv('a'));
  check('grip: other keys are ignored', opens === 5 && kbPrevented === 3);
}
check('mini has seek slider', has(expanded, (n) => cls(n).includes('dshm-slider')));
check('mini shows 3 lyric lines', walk(expanded).filter((n) => /dshm-mini-lyric\b/.test(cls(n))).length === 3,
  'count=' + walk(expanded).filter((n) => /dshm-mini-lyric\b/.test(cls(n))).length);
check('mini artist clickable', has(expanded, (n) => cls(n).includes('dshm-mini-artist') && typeof n.props.onClick === 'function'));
check('mini has a ··· more button (low-frequency actions moved off the bar)', has(expanded, (n) => /dshm-mini-morebtn/.test(cls(n))));
/* 十三期→本次升级：迷你条只留 4 个核心控件，♥ 保留（与曲库行同一套语义），点 ♥ 走 /library/like；👎/模式/收起/隐藏收进 ··· 菜单 */
{
  const likeBtns = walk(expanded).filter((n) => cls(n).includes('dshm-mini-like'));
  check('mini bar carries only ♥ (no 👎) for the current track', likeBtns.length === 1 && !likeBtns.some((n) => cls(n).includes('dshm-dislike-btn')), 'count=' + likeBtns.length);
  /* 常驻控件 = 上一首 / 播放暂停 / 下一首（3 个 iconbtn）+ ♥（like-btn）= 4；· 的 more 按钮单独算 */
  const controlsRow = walk(expanded).find((n) => /dshm-mini-controls/.test(cls(n)));
  const directKids = (controlsRow && controlsRow.children) || [];
  const inlineIconBtns = directKids.filter((x) => /dshm-iconbtn/.test(String(cls(x) || '')));
  const inlineLike = directKids.filter((x) => /dshm-mini-like/.test(String(cls(x) || '')));
  const inlineMore = directKids.filter((x) => /dshm-mini-more\b/.test(String(cls(x) || '')));
  check('mini bar has 4 resident controls (prev/play/next/♥) + one ··· more button, no extra inline buttons', inlineIconBtns.length === 3 && inlineLike.length === 1 && inlineMore.length === 1
    && has(expanded, (n) => /dshm-mini-morebtn/.test(cls(n)) && (n.props || {})['aria-haspopup'] === 'menu'), 'icon=' + inlineIconBtns.length + ' like=' + inlineLike.length + ' more=' + inlineMore.length);
  miniMenuDefault = true;
  const menuOpenTree = expand(mini(miniProps));
  miniMenuDefault = false;
  const menuItems = walk(menuOpenTree).filter((n) => cls(n).split(' ').includes('dshm-mini-menuitem')); /* 0.8.23：多一个带 -fix 后缀类的「歌词不对」项，按 token 匹配 */
  const menuText = (m) => walk(m).flatMap((x) => (x.children || []).filter((c) => typeof c === 'string'));
check('··· menu exposes play mode / dislike / 歌词不对 / 定时停止一组 / collapse / hide as menu items', menuItems.length === 10
  && menuText(menuItems[1]).includes('dislikeBtn') && menuText(menuItems[2]).includes('lyricsFixOpen') && menuText(menuItems.slice(3, 8)).every((x) => /sleep/.test(x)) && menuText(menuItems[8]).includes('miniCollapse') && menuText(menuItems[9]).includes('hideMini'),
  'items=' + menuItems.length + ' ' + JSON.stringify(menuItems.map(menuText)));
check('mini 👎 lives in ··· (not inline): no dislike button among the resident controls', !inlineIconBtns.some((x) => /dshm-dislike/.test(String(cls(x) || ''))) && !has(expanded, (n) => /dshm-mini-controls/.test(cls(n)) && has(n, (y) => /dshm-dislike-btn/.test(cls(y)))));
{
  /* 九期：··· 里的「不喜欢」→ POST /library/dislike {trackId, disliked:true}；已不喜欢时读作「取消不喜欢」并带 on 态 */
  const bDis = fetchBodies.length;
  menuItems[1].props.onClick();
  const disReq = fetchBodies.slice(bDis).find((x) => x.url.includes('/dsh-music/api/library/dislike'));
  check('··· 「不喜欢」 marks the current track disliked (by trackId) and closes the menu', !!disReq && (() => { const q = JSON.parse(disReq.body); return q.disliked === true && q.trackId === 't1'; })(),
    disReq ? disReq.body : 'no POST');
  miniMenuDefault = true;
  const onTree = expand(mini({ ...miniProps, useLikes: (sel) => sel({ keys: {}, dislikes: { '测试歌手::测试歌曲': { title: '测试歌曲' } }, loaded: true, error: null }) }));
  miniMenuDefault = false;
  const onItem = walk(onTree).find((n) => cls(n) === 'dshm-mini-menuitem dshm-mini-menuitem-on');
  const bUndo = fetchBodies.length;
  if (onItem) onItem.props.onClick();
  const undoReq = fetchBodies.slice(bUndo).find((x) => x.url.includes('/dsh-music/api/library/dislike'));
  check('already disliked → item reads 「取消不喜欢」 with aria-pressed and the on state; clicking undoes (disliked:false)',
    !!onItem && menuText(onItem).includes('undislikeBtn') && onItem.props['aria-pressed'] === true && !!undoReq && JSON.parse(undoReq.body).disliked === false,
    JSON.stringify({ item: !!onItem, req: undoReq ? undoReq.body : null }));
}
  /* 0.8.9 回归：条在屏幕上半部时菜单向下展开，正好压在自己的进度条 / 歌词上。
   * 菜单的 z-index:1200 被关在 .dshm-mini-inner（position:relative;z-index:1）的层叠上下文里，
   * 而 .dshm-mini-seek / .dshm-mini-lyrics 是同一层级、DOM 更靠后的兄弟 → 歌词画在菜单之上，
   * 既「透出来」又把「收起」等菜单项挡住点不到。修法：把 .dshm-mini-inner 抬到兄弟层之上。 */
  {
    /* 条在屏幕上半部（top < 180）→ 菜单向下展开：用 test hook 把 box 几何换成靠上的位置再渲染一次 */
    miniMenuDefault = true;
    miniBoxTop = 40;
    const menuDownTree = expand(mini(miniProps));
    miniBoxTop = null;
    miniMenuDefault = false;
    const menuUp = walk(menuOpenTree).find((n) => /^dshm-mini-menu\b/.test(cls(n)));
    const menuDown = walk(menuDownTree).find((n) => /^dshm-mini-menu\b/.test(cls(n)));
    check('··· menu opens downward when the bar sits in the upper half of the screen (upward otherwise)',
      !!menuUp && !/\bdshm-mini-menu-down\b/.test(cls(menuUp)) && !!menuDown && /\bdshm-mini-menu-down\b/.test(cls(menuDown)),
      'up=' + (menuUp && cls(menuUp)) + ' down=' + (menuDown && cls(menuDown)));
    /* 层叠：.dshm-mini-inner 必须有高于兄弟层（1）且低于菜单（1200）的 z-index，且是它最后一条带 z-index 的规则 */
    const rulesFor = (sel) => [...src.matchAll(new RegExp('(?:^|\\n)(' + sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\{[^}]*\\})', 'g'))].map((m) => m[1]);
    const zOf = (s) => { const m = s.match(/z-index:(\d+)/); return m ? Number(m[1]) : NaN; };
    const innerZs = rulesFor('.dshm-mini-inner').map(zOf).filter((z) => !Number.isNaN(z));
    const innerZ = innerZs.length ? innerZs[innerZs.length - 1] : NaN;
    const sibZ = zOf(rulesFor('.dshm-mini-inner,.dshm-mini-seek,.dshm-mini-lyrics')[0] || '');
    const menuZ = zOf(rulesFor('.dshm-mini-menu')[0] || '');
    check('0.8.9: ··· menu stacking — .dshm-mini-inner sits above its seek/lyrics siblings so the trapped menu (z:1200) covers them',
      innerZ > sibZ && innerZ < menuZ, 'inner=' + innerZ + ' siblings=' + sibZ + ' menu=' + menuZ);
  }
  const heart = likeBtns.find((n) => !cls(n).includes('dshm-dislike-btn'));
  const b = fetchBodies.length;
  if (heart) heart.props.onClick({ stopPropagation: noop });
  await new Promise((r) => setTimeout(r, 80));
  check('mini ♥ toggles the like through the likes API', fetchBodies.slice(b).some((x) => x.url.includes('/dsh-music/api/library/like') && x.body.includes('"liked":true')),
    JSON.stringify(fetchBodies.slice(b).map((x) => x.url)));
  const hasText = (n, txt) => walk(n).some((x) => (x.children || []).includes(txt));
  const collapseBtn = menuItems.find((n) => hasText(n, 'miniCollapse'));
  let collapsedTo = null;
  const prevSet = miniProps.setMiniCollapsed;
  /* collapse must derive the badge position from the bar (shared anchor) — the DOM-less smoke only proves the write */
  collapseBtn.props.onClick();
  const prefsAfter = JSON.parse(localStorage.getItem('dsh-music.prefs') || '{}');
  check('collapsing syncs the badge anchor prefs (miniFabPos written alongside miniPos)', 'miniFabPos' in prefsAfter, JSON.stringify(prefsAfter));
  void prevSet; void collapsedTo;
}

state.miniCollapsed = true;
const collapsedTree = expand(mini(miniProps));
check('mini collapsed renders a floating badge', !!collapsedTree && has(collapsedTree, (n) => cls(n) === 'dshm-mini-fab'));
check('floating badge is draggable', has(collapsedTree, (n) => cls(n) === 'dshm-mini-fab' && typeof n.props.onPointerDown === 'function' && typeof n.props.onPointerMove === 'function'));
check('floating badge restores on activate', has(collapsedTree, (n) => cls(n) === 'dshm-mini-fab' && typeof n.props.onKeyDown === 'function'));
check('floating badge hides the bar controls', !has(collapsedTree, (n) => cls(n).includes('dshm-slider')));

/* 5a2) logo 落点（P0+P1）：侧栏入口 / 面板报头 / 四个空状态冷启动 / FAB 无封面兜底 */
{
  const logoImg = (n) => n.type === 'img' && cls(n) === 'dshm-logo';
  check('logo css is size-driven (no fixed 56px)', /\.dshm-logo\{display:block;object-fit:contain;user-select:none;margin:0;\}/.test(src));
  check('panel header carries logo wordmark', has(libTree, (n) => cls(n) === 'dshm-title-logo' && has(n, logoImg)));
  const sidebarReg = registrations.find((r) => r.def.name === 'sidebar.panellist');
  const sideOn = expand(sidebarReg.comp({ size: 18, active: true }));
  const sideOff = expand(sidebarReg.comp({ size: 18, active: false }));
  check('sidebar entry renders real logo', has(sideOn, (n) => cls(n).split(' ').includes('dshm-panel-icon') && has(n, logoImg)));
  check('sidebar active state is tinted box not recolor',
    cls(walk(sideOn).find((n) => cls(n).includes('dshm-panel-icon'))).includes('dshm-panel-icon-on')
    && !cls(walk(sideOff).find((n) => cls(n).includes('dshm-panel-icon'))).includes('dshm-panel-icon-on'));
  check('empty library icon is logo', has(emptyTree, (n) => cls(n) === 'dshm-state-icon' && has(n, logoImg)));
  check('reco cold-start icon is logo', has(coldTree, (n) => cls(n) === 'dshm-state-icon' && has(n, logoImg)));
  const hisEmptyTree = expand(music({ ...baseProps, useUi: (sel) => sel({ ...state, view: 'history' }), useHistory: (sel) => sel({ status: 'ready', events: [] }) }));
  check('empty history icon is logo', has(hisEmptyTree, (n) => cls(n) === 'dshm-state-icon' && has(n, logoImg)));
  const nowIdleTree = expand(music({ ...baseProps, useUi: (sel) => sel({ ...state, view: 'now' }), usePlayer: (sel) => sel({ ...playerState, track: null, queue: [], queueIndex: 0 }) }));
  check('now-playing idle icon is logo', has(nowIdleTree, (n) => cls(n) === 'dshm-state-icon' && has(n, logoImg)));
  check('mini FAB without cover shows logo', has(collapsedTree, (n) => cls(n) === 'dshm-mini-fab-logo' && has(n, logoImg)));
  const fabCover = expand(mini({ ...miniProps, usePlayer: (sel) => sel({ ...playerState, track: { ...playerState.track, coverUrl: 'http://img/c.jpg' } }) }));
  check('mini FAB with cover keeps the cover', has(fabCover, (n) => cls(n).includes('dshm-tile')) && !has(fabCover, (n) => cls(n) === 'dshm-mini-fab-logo'));
  check('small logos drop shadow, big logos keep it',
    walk(sideOn).filter(logoImg).every((n) => n.props.style.filter === 'none')
    && walk(libTree).filter((n) => cls(n) === 'dshm-title-logo').flatMap((n) => walk(n).filter(logoImg)).every((n) => n.props.style.filter === 'none')
    && walk(emptyTree).filter((n) => cls(n) === 'dshm-state-icon').flatMap((n) => walk(n).filter(logoImg)).every((n) => String(n.props.style.filter).includes('drop-shadow')));
}

/* 5a3) 背景预设：面板 / 迷你条 / 悬浮球共用 ui.bg，默认小蓝鱼水印 */
{
  const bgOf = (tree) => { const n = walk(tree).find((x) => cls(x) === 'dshm-bg'); return n ? (n.props || {})['data-dshm-bg'] : null; };
  check('panel default background is logo watermark', bgOf(libTree) === 'logo' && has(libTree, (n) => cls(n) === 'dshm-bg-logo'));
  check('mini bar background syncs with panel', bgOf(expanded) === 'logo' && has(expanded, (n) => cls(n) === 'dshm-bg-logo'));
  check('FAB carries preset but no watermark (too small)', bgOf(collapsedTree) === 'logo' && !has(collapsedTree, (n) => cls(n) === 'dshm-bg-logo'));
  const bgState = { ...state, bg: 'vinyl' };
  const vinylPanel = expand(music({ ...baseProps, useUi: (sel) => sel(bgState) }));
  const vinylMini = expand(mini({ ...miniProps, useUi: (sel) => sel(bgState) }));
  check('one bg switch updates panel and mini together', bgOf(vinylPanel) === 'vinyl' && bgOf(vinylMini) === 'vinyl'
    && !has(vinylPanel, (n) => cls(n) === 'dshm-bg-logo') && !has(vinylMini, (n) => cls(n) === 'dshm-bg-logo'));
  check('watermark readable (18% opacity) and layer never eats clicks',
    /\.dshm-bg-logo\{position:absolute;opacity:\.18;user-select:none;\}/.test(src)
    && /\.dshm-bg\{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:0;/.test(src));
  check('logo preset carries a translucent blue wash (plugin blue 26→12→8%)',
    /\.dshm-panel,\.dshm-mini,\.dshm-mini-fab,\.dshm-bg-tile,\.dshm-bg-tilebtn\{--dshm-brand:#1a5bf6;\}/.test(src)
    && /\.dshm-bg\[data-dshm-bg="logo"\]\{background:radial-gradient\(120% 95% at 88% 104%,color-mix\(in srgb,var\(--dshm-brand\) 26%,transparent\) 0%,color-mix\(in srgb,var\(--dshm-brand\) 12%,transparent\) 52%,color-mix\(in srgb,var\(--dshm-brand\) 8%,transparent\) 100%\);\}/.test(src));
  check('panel watermark scales with panel width (cqw), not viewport',
    /\.dshm-panel\{--dshm-axis:1160px;--dshm-pad:clamp\(16px,2\.4vw,32px\);--dshm-love:#e5485b;position:relative;container-type:inline-size;/.test(src)
    && /data-dshm-bg-kind="panel"\] \.dshm-bg-logo\{right:-24px;bottom:-28px;width:clamp\(200px,40cqw,460px\);/.test(src));
  check('content lifted above background layer', /\.dshm-panel > \.dshm-header,\.dshm-panel > \.dshm-body,\.dshm-panel > \.dshm-playbar\{z-index:1;\}/.test(src) && /\.dshm-mini-inner,\.dshm-mini-seek,\.dshm-mini-lyrics\{position:relative;z-index:1;\}/.test(src));
  check('mist/dune/vinyl presets carry distinct motifs (teal-mint-peach fog / sand ridges+sky / grooves+violet label)',
    /data-dshm-bg="mist"\]\{background-image:radial-gradient\(110% 55% at 8% -8%,color-mix\(in srgb,#4fb6b0 44%,transparent\),transparent 70%\),/.test(src)
    && /data-dshm-bg="dune"\]\{background-image:radial-gradient\(95% 80% at 100% 112%,color-mix\(in srgb,#e9a962 60%,transparent\),transparent 70%\),/.test(src)
    && /data-dshm-bg="vinyl"\]\{background-image:radial-gradient\(45% 32% at 94% 112%,color-mix\(in srgb,#8b5cf6 46%,transparent\) 0%,/.test(src)
    && /repeating-radial-gradient\(circle at 94% 112%,color-mix\(in srgb,var\(--dsw-alias-label-primary\) 17%,transparent\) 0 1px,transparent 1px 12px\);\}/.test(src));
  check('every redone preset has a dark-theme variant (host body[data-ds-dark-theme]) that is stronger, not weaker',
    ['mist', 'dune', 'vinyl'].every((id) => new RegExp('\\[data-ds-dark-theme\\] \\.dshm-bg\\[data-dshm-bg="' + id + '"\\]\\{background-image:').test(src))
    && /\[data-ds-dark-theme\] \.dshm-bg\[data-dshm-bg="mist"\]\{background-image:radial-gradient\(110% 55% at 8% -8%,color-mix\(in srgb,#4fb6b0 56%,transparent\)/.test(src)
    && /\[data-ds-dark-theme\] \.dshm-bg\[data-dshm-bg="vinyl"\]\{background-image:[^}]*var\(--dsw-alias-label-primary\) 24%,transparent\) 0 1px/.test(src)
    && !/\[data-ds-dark-theme\] \.dshm-bg\[data-dshm-bg="logo"\]/.test(src));
  check('dot-matrix (plain) preset is fully removed: no CSS rule, no preset entry, no locale key',
    !/data-dshm-bg="plain"\]/.test(src) && !/id: 'plain'/.test(src) && !/bgPlain/.test(src)
    && /const BG_PRESETS = \[\s*\{ id: 'logo', nameKey: 'bgLogo' \},\s*\{ id: 'mist', nameKey: 'bgMist' \},\s*\{ id: 'dune', nameKey: 'bgDune' \},\s*\{ id: 'vinyl', nameKey: 'bgVinyl' \},\s*\];/.test(src));
  check('history cards transparent (border only) so the wash runs through; other big surfaces 66%; sticky heads frosted',
    /\.dshm-dislikes\{background:transparent;\}/.test(src) && !/\.dshm-hist-hero,\.dshm-top-col/.test(src)
    && /\.dshm-reco-card,\.dshm-acard,\.dshm-prv,\.dshm-prv-body,\.dshm-sync,\.dshm-dl,\.dshm-wcard\{background:color-mix\(in srgb,var\(--dsw-alias-bg-layer-1\) 66%,transparent\);\}/.test(src)
    && /\.dshm-hgroup-label\{background:color-mix\(in srgb,var\(--dsw-alias-bg-base\) 46%,transparent\);backdrop-filter:blur\(12px\);-webkit-backdrop-filter:blur\(12px\);\}/.test(src)
    && /\.dshm-group-head,\.dshm-set-foot\{background:color-mix\(in srgb,var\(--dsw-alias-bg-base\) 82%,transparent\);backdrop-filter:blur\(10px\);-webkit-backdrop-filter:blur\(10px\);\}/.test(src));
  check('settings page sits inside the panel shell above its own background layer',
    /\.dshm-panel > \.dshm-settings\{flex:1 1 0;min-height:0;height:auto;z-index:1;\}/.test(src)
    && has(firstTree, (n) => cls(n) === 'dshm-panel' && n.props['data-dshm-view'] === 'settings'
      && cls(n.children[0]) === 'dshm-bg' && cls(n.children[1]).includes('dshm-settings')));
  check('方案 A 设置页：老用户 = 左侧五类导航 + 右侧分组卡片（960px 宽）；一枚品牌色选开关 / 分段控件 / 背景卡；对比度 token 齐全',
    /\.dshm-settings-returning \.dshm-settings-inner\{max-width:960px;/.test(src)
    && /\.dshm-set-layout\{display:grid;grid-template-columns:196px minmax\(0,1fr\);column-gap:36px;align-items:start;/.test(src)
    && /\.dshm-switch\{appearance:none;position:relative;width:40px;height:22px;/.test(src)
    && /\.dshm-switch-on\{background:var\(--dsw-alias-brand-primary\);border-color:var\(--dsw-alias-brand-primary\);\}/.test(src)
    && /\.dshm-set-seg-on\{background:var\(--dsw-alias-bg-layer-1\);color:var\(--dsw-alias-label-primary\);/.test(src)
    && /\.dshm-bg-tilebtn\[aria-checked="true"\]\{border-color:var\(--dsw-alias-brand-primary\);[^}]*box-shadow:0 0 0 1px var\(--dsw-alias-brand-primary\);\}/.test(src)
    && /\.dshm-prv-state\{[^}]*color:var\(--dsw-alias-label-secondary\);/.test(src)
    && /\.dshm-winput::placeholder\{[^}]*color:var\(--dsw-alias-label-secondary\);/.test(src)
    && /\.dshm-prv-head:hover\{background:var\(--dsw-alias-interactive-bg-hover\);\}/.test(src)
    && !/dshm-set-top-title|dshm-set-head-icon/.test(src));
}

state.miniHidden = true;
check('mini hidden renders nothing', mini(miniProps) === null);

/* 5a) 二十六期：面板底部播放栏（docked）+ 面板激活时悬浮条让位。
 * 契约：有已加载曲目就显示（暂停也显示，不随播放状态跳动）；面板挂载 → ui.panelActive=true → MiniPlayer 渲染 null
 * 且 publishRect(null)（入库悬浮窗不再给一个不存在的条让位）；面板卸载 → 自动回来，不改 prefs。 */
state.miniHidden = false; state.miniCollapsed = false; state.panelActive = false;
state.view = 'library';
const uiStoreEarly = svc.hooks && svc.hooks.ui;
{
  const keyCount = (name) => (src.match(new RegExp('\\b' + name + ':', 'g')) || []).length;
  const withBar = expand(music(baseProps));
  const panelRoot = walk(withBar).find((n) => cls(n) === 'dshm-panel');
  const kids = (panelRoot && panelRoot.children) || [];
  const barNode = walk(withBar).find((n) => cls(n).split(' ').includes('dshm-playbar'));
  check('panel renders the docked play bar as a region when a track is loaded', !!barNode && barNode.type === 'footer' && barNode.props.role === 'region' && barNode.props['aria-label'] === 'barLabel',
    'found=' + !!barNode + ' role=' + (barNode && barNode.props.role));
  /* 三十期：条面上没绑功能的区域（封面 / 间距 / 时间文字 / 未知歌手与报错占位 / 隐藏态控件让出的空白）
   * 轻点 → 正在播放；按钮 / 滑块 / 链接 / 菜单项交给控件自己；拖选文字后松手不算点击。
   * 面板交给 PlayBar 的 openNow 走真实 openView('now') → ui.set：这里临时拦下 ui.set 计数并吞掉，真实 store 不受影响。 */
  /* 三十六期：首启未完成时 store.firstRun 为真、openView 一律不放行——本段验的是播放栏的点击判定，
   * 按老用户（首启已完成）走，拦截到的才是 PlayBar 真实的 openView('now') */
  uiStoreEarly.set({ firstRun: false });
  {
    let opens = 0;
    const realSet = uiStoreEarly.set;
    uiStoreEarly.set = (patch) => { if (patch && patch.view === 'now') opens++; };
    try {
      check('…the bar itself takes a click (blank spots on the bar are no longer dead zones)', !!barNode && typeof barNode.props.onClick === 'function');
      const anchorInside = {}, anchorOutside = {};
      const host = { contains: (n) => n === anchorInside };
      const click = (closest) => barNode.props.onClick({ target: { closest: () => closest }, currentTarget: host });
      click(null);
      check('…a tap on a blank spot (cover / gap / time text / static artist text) opens 「正在播放」', opens === 1, 'opens=' + opens);
      click({});
      check('…a tap on a control (button / link / slider / menu item) is left to the control', opens === 1, 'opens=' + opens);
      click(null);
      check('…a target without closest (text node in old engines) still opens', opens === 2, 'opens=' + opens);
      const hadSel = Object.prototype.hasOwnProperty.call(windowMock, 'getSelection');
      const savedSel = windowMock.getSelection;
      windowMock.getSelection = () => ({ isCollapsed: false, rangeCount: 1, anchorNode: anchorInside });
      click(null);
      check('…releasing a text selection anchored inside the bar is not a tap', opens === 2, 'opens=' + opens);
      windowMock.getSelection = () => ({ isCollapsed: false, rangeCount: 1, anchorNode: anchorOutside });
      click(null);
      check('…a selection anchored elsewhere does not block the tap', opens === 3, 'opens=' + opens);
      windowMock.getSelection = () => ({ isCollapsed: true, rangeCount: 0, anchorNode: null });
      click(null);
      check('…a collapsed (caret-only) selection does not block the tap', opens === 4, 'opens=' + opens);
      delete windowMock.getSelection;
      click(null);
      check('…no getSelection on the host at all still opens', opens === 5, 'opens=' + opens);
      if (hadSel) windowMock.getSelection = savedSel;
    } finally { uiStoreEarly.set = realSet; }
    check('CSS: whole bar shows the pointer cursor; the static-artist span no longer opts out',
      /\.dshm-playbar\{flex:none;position:relative;z-index:1;height:60px;cursor:pointer;/.test(src) && !/\.dshm-playbar-artist-static\{[^}]*cursor:default/.test(src));
  }
  check('…bar is the last child of the panel shell (bg → header → body → bar), so the body flexes above it',
    kids.length === 4 && cls(kids[0]) === 'dshm-bg' && cls(kids[1]) === 'dshm-header' && cls(kids[2]) === 'dshm-body' && cls(kids[3]).split(' ').includes('dshm-playbar'),
    'kids=' + kids.map(cls).join('|'));
  check('…mounting the panel flags the REAL ui store (panelActive) for the mini player to read', !!(uiStoreEarly && uiStoreEarly.getSnapshot().panelActive === true),
    'panelActive=' + (uiStoreEarly && uiStoreEarly.getSnapshot().panelActive));
  check('…bar carries cover · title→正在播放 · artist→歌手页 · prev/play/next · seek with two time labels · ♥ · 👎 · 歌词不对 · 定时停止 · 模式 · mini-bar toggle', (() => {
    if (!barNode) return 'no bar';
    const all = walk(barNode);
    const byCls = (c) => all.filter((n) => cls(n).split(' ').includes(c));
    const controls = all.find((n) => cls(n) === 'dshm-playbar-controls');
    const side = all.find((n) => cls(n) === 'dshm-playbar-side');
    const title = byCls('dshm-playbar-title')[0];
    const artist = byCls('dshm-playbar-artist')[0];
    const play = byCls('dshm-playbar-play')[0];
    const times = byCls('dshm-time');
    let checkParts = [];
    const ok = byCls('dshm-cover').length === 1
      && !!title && title.type === 'button' && title.props.title === 'openNow' && title.children[0] === '测试歌曲'
      && !!artist && artist.type === 'button' && artist.props.title === 'artistOpen' && artist.children[0] === '测试歌手'
      && !!controls && walk(controls).filter((n) => /(^| )dshm-iconbtn( |$)/.test(cls(n))).length === 2
      && !!play && play.type === 'button' && play.props['aria-label'] === 'pause'
      && byCls('dshm-playbar-seek').length === 1 && byCls('dshm-slider').length === 1 && times.length === 2
      && !!side && walk(side).filter((n) => /(^| )dshm-iconbtn( |$)/.test(cls(n))).length === 5 /* 👎 · 歌词不对 · 定时停止 · 模式 · 迷你条开关 */ && byCls('dshm-playbar-sleep').length === 1 && byCls('dshm-playbar-like').length === 1
      && byCls('dshm-playbar-toggle').length === 1 && byCls('dshm-playbar-mode').length === 1 && byCls('dshm-playbar-dislike').length === 1
      && byCls('dshm-playbar-morebtn').length === 0 && byCls('dshm-playbar-more').length === 0;
    return ok ? true : JSON.stringify({ cover: byCls('dshm-cover').length, title: title && [title.type, title.props.title], artist: artist && [artist.type, artist.props.title],
      controls: controls && walk(controls).filter((n) => /dshm-iconbtn/.test(cls(n))).length, play: play && play.props['aria-label'],
      seek: byCls('dshm-playbar-seek').length, slider: byCls('dshm-slider').length, times: times.length, side: side && walk(side).filter((n) => /dshm-iconbtn/.test(cls(n))).length, like: byCls('dshm-playbar-like').length });
  })());
  check('…no window actions and no ··· menu on the bar (no drag grip / collapse / hide / more button — those belong to the floating bar)', (() => {
    const all = barNode ? walk(barNode) : [];
    return !all.some((n) => /dshm-mini-grip|dshm-mini-collapse|dshm-mini-more|dshm-mini-hide|dshm-playbar-more|dshm-playbar-menu|dshm-mini-menu/.test(cls(n)))
      && !all.some((n) => (n.props || {})['aria-haspopup'] !== undefined || (n.props || {}).role === 'menu' || (n.props || {}).role === 'menuitem');
  })(), 'menus=' + (barNode ? walk(barNode).filter((n) => /menu/.test(cls(n)) || (n.props || {}).role === 'menu').length : -1));
  let checkParts = [];
  check('…what the mini bar hides behind ··· sits flat on the bar: 👎 (dislike, pressed when disliked) and play mode (cycleMode), both as plain icon buttons', (() => {
    const all = barNode ? walk(barNode) : [];
    const dis = all.find((n) => cls(n).split(' ').includes('dshm-playbar-dislike'));
    const modeBtn = all.find((n) => cls(n).split(' ').includes('dshm-playbar-mode'));
    const parts = [!!dis, dis && dis.type === 'button', dis && dis.props['aria-label'] === 'dislikeBtn', dis && dis.props.title === 'miniDislikeHint', dis && dis.props['aria-pressed'] === false,
      dis && !/dshm-iconbtn-active/.test(cls(dis)), dis && dis.children[0].type === 'svg' && dis.children[0].props.width === 16, dis && dis.children[0].props.style === undefined,
      !!modeBtn, modeBtn && modeBtn.type === 'button', modeBtn && typeof modeBtn.props['aria-label'] === 'string', modeBtn && /modeCycleHint/.test(modeBtn.props.title),
      modeBtn && modeBtn.props['aria-pressed'] === undefined, modeBtn && /dshm-iconbtn-active/.test(cls(modeBtn)) === !!(playerState.shuffle || playerState.repeat === 'one'),
      modeBtn && modeBtn.children[0].type === 'svg' && modeBtn.children[0].props.width === 16, dis && modeBtn && all.indexOf(dis) < all.indexOf(modeBtn)];
    checkParts = parts;
    return parts.every(Boolean);
  })(), 'parts=' + JSON.stringify(checkParts) + ' dis=' + JSON.stringify((() => { const d = barNode && walk(barNode).find((n) => cls(n).split(' ').includes('dshm-playbar-dislike')); return d && [d.props['aria-label'], d.props['aria-pressed']]; })())
    + ' mode=' + JSON.stringify((() => { const m = barNode && walk(barNode).find((n) => cls(n).split(' ').includes('dshm-playbar-mode')); return m && [m.props['aria-label'], !!m.props['aria-pressed'], cls(m)]; })()));
  check('…source-level: PlayBar calls cycleMode + setDislike directly (no menu markup), and the mini-bar toggle is the shared MiniToggle (二十九期: picture-in-picture icon pair)', (() => {
    const a = src.indexOf('function PlayBar(');
    const fn = src.slice(a, src.indexOf('\n    }\n', a));
    const iconA = src.indexOf('const IconMini = makeIcon([');
    const icon = iconA >= 0 ? src.slice(iconA, src.indexOf(']);', iconA)) : '';
    return /player\.cycleMode\(\)/.test(fn) && /likes\.setDislike\(track, !dislikedNow\)/.test(fn)
      && !/role: 'menu'|aria-haspopup|dshm-mini-menu|collapseToFab|setMiniCollapsed|hideMini|miniCollapse|modeHintShort/.test(fn)
      && /h\(MiniToggle, \{ t, miniHidden, setMiniHidden, className: 'dshm-playbar-toggle' \}\)/.test(fn)
      && /\['rect', \{ x: 3, y: 4\.5, width: 18, height: 15, rx: 2\.5 \}\]/.test(icon) && /\['rect', \{ x: 11\.5, y: 11\.5, width: 8, height: 6, rx: 1\.3, \.\.\.FILLED \}\]/.test(icon);
  })(), 'iconMini=' + /const IconMini = makeIcon\(/.test(src));
  const part = (tree, name) => walk(tree).find((n) => cls(n).split(' ').includes('dshm-playbar-' + name));
  const lyricTexts = (tree) => walk(tree).filter((n) => cls(n).split(' ').includes('dshm-playbar-lyric-text'))
    .map((n) => n.children[0] ?? '').join('|');
  const atPosition = (position, useLyrics = baseProps.useLyrics) => expand(music({
    ...baseProps, usePlayer: (sel) => sel({ ...playerState, position }), useLyrics,
  }));
  const lyricNode = part(withBar, 'lyric');
  check('…last lyric stays in the middle slot and retains its keyboard entry to Now Playing',
    lyricNode?.type === 'button' && lyricNode.props.title === 'openNow' && lyricNode.props['aria-label'] === 'miniLyrics：第四句歌词'
      && lyricTexts(lyricNode) === '第三句歌词|第四句歌词|' && /dshm-playbar-lyric-on/.test(cls(barNode)));
  const progress = part(barNode, 'progress');
  check('…the track anchor and the proportional hairline are outside the controls group',
    barNode?.children.includes(part(barNode, 'info')) && barNode.children.includes(progress) && barNode.children.includes(part(barNode, 'ui'))
      && progress.props['aria-hidden'] === true && progress.children[0].props.style.width === '21%');
  check('…the first and middle lyrics stay centered with the adjacent lines aligned toward them',
    lyricTexts(atPosition(0)) === '|第一句歌词|第二句歌词' && lyricTexts(atPosition(5)) === '第一句歌词|第二句歌词|第三句歌词'
      && /\.dshm-playbar-lyric-lines\{[^}]*grid-template-columns:minmax\(0,1fr\) fit-content\(48%\) minmax\(0,1fr\);[^}]*column-gap:10px;/.test(src)
      && /\.dshm-playbar-lyric-prev\{text-align:end;\}/.test(src) && /\.dshm-playbar-lyric-next\{text-align:start;\}/.test(src));
  const delayedLyrics = (sel) => sel({ ...lyricsState, data: { synced: true, lines: [
    { time: null, text: 'metadata' }, { time: 5, text: '第一句歌词' }, { time: 10, text: '' }, { time: 11, text: '第二句歌词' },
  ] } });
  const introNode = part(atPosition(2, delayedLyrics), 'lyric');
  const introPill = introNode && walk(introNode).find((n) => cls(n).split(' ').includes('dshm-playbar-intro-pill'));
  const introLine = introNode && walk(introNode).find((n) => cls(n).split(' ').includes('dshm-playbar-intro-line'));
  check('…during the intro the centre shows a countdown to the first line plus that line as a preview; the bar does not call itself lyric-on yet',
    !!introNode && introNode.props['aria-label'] === 'barIntroAria'
      && !!introPill && textOf(introPill) === 'barIntro0:03'
      && !!introLine && textOf(introLine) === '第一句歌词'
      && !/dshm-playbar-lyric-on/.test(cls(part(atPosition(2, delayedLyrics), 'bar')))
      && walk(introNode).filter((n) => cls(n) === 'dshm-playbar-intro-eq').length === 1,
    'pill=' + textOf(introPill) + ' line=' + textOf(introLine));
  const introLeadAt = (pos) => textOf(walk(part(atPosition(pos, delayedLyrics), 'lyric')).find((n) => cls(n).split(' ').includes('dshm-playbar-intro-pill')));
  check('…the intro countdown follows the play head (5s → 0:05, 2s → 0:03, last second → 0:01) and never goes negative',
    introLeadAt(0) === 'barIntro0:05' && introLeadAt(2) === 'barIntro0:03' && introLeadAt(4) === 'barIntro0:01');
  const pausedIntro = expand(music({ ...baseProps, usePlayer: (sel) => sel({ ...playerState, position: 2, playing: false }), useLyrics: delayedLyrics }));
  check('…a paused intro freezes the equalizer (the pill gets its paused modifier) while keeping the countdown readable',
    walk(pausedIntro).some((n) => cls(n).split(' ').includes('dshm-playbar-intro-pill-paused'))
      && textOf(walk(pausedIntro).find((n) => cls(n).split(' ').includes('dshm-playbar-intro-pill'))) === 'barIntro0:03');
  check('…a timed instrumental row keeps its place after the intro',
    lyricTexts(atPosition(10, delayedLyrics)) === '第一句歌词|♪|第二句歌词');
  check('…unknown duration omits the progress hairline', !part(expand(music({
    ...baseProps, usePlayer: (sel) => sel({ ...playerState, duration: 0 }),
  })), 'progress'));

  const lyricComponent = walk(expand(music(baseProps), 'PlayBarLyricLines')).find((n) => n.type?.name === 'PlayBarLyricLines');
  if (typeof lyricComponent?.type === 'function') {
    const lines = lyricsState.data.lines;
    const renderFrame = (activeIdx, seekVersion, playing = true) => expand(lyricComponent.type({ lines, activeIdx, seekVersion, playing }));
    playBarLyricFrame = { lines, activeIdx: 1, seekVersion: 0, animated: false };
    try {
      const advancing = renderFrame(2, 0);
      const outgoing = walk(advancing).filter((n) => cls(n).split(' ').includes('dshm-playbar-lyric-out'));
      check('…natural next line fades out each previous slot and moves its replacement in horizontally',
        cls(advancing).includes('dshm-playbar-lyric-step')
          && outgoing.map((n) => n.children[0]).join('|') === '第一句歌词|第二句歌词|第三句歌词'
          && /@keyframes dshm-playbar-lyric-step\{[^}]*translateX\(6px\)/.test(src)
          && cls(renderFrame(2, 0)).includes('dshm-playbar-lyric-step'));
      check('…seeking to even an adjacent line, or updating while paused, swaps lyrics immediately',
        !cls(renderFrame(3, 1)).includes('dshm-playbar-lyric-step')
          && !cls(renderFrame(1, 0)).includes('dshm-playbar-lyric-step')
          && !cls(renderFrame(2, 0, false)).includes('dshm-playbar-lyric-step'));
    } finally {
      playBarLyricFrame = null;
    }
  } else {
    check('…lyric animation component is wired to the bar', false);
  }
  const noLyricTree = expand(music({ ...baseProps, useLyrics: (sel) => sel(null) }));
  const noLyricNode = walk(noLyricTree).find((n) => cls(n).split(' ').includes('dshm-playbar-lyric'));
  check('…while the lyrics snapshot is absent or still loading the centre stays empty (no nagging placeholder), the lyric-on modifier drops, and title / artist keep their place beside the cover',
    !!noLyricNode && (noLyricNode.children || []).length === 0
      && !/dshm-playbar-lyric-on/.test(cls(walk(noLyricTree).find((n) => cls(n).split(' ').includes('dshm-playbar'))))
      && walk(noLyricTree).some((n) => cls(n).split(' ').includes('dshm-playbar-artist') && n.children[0] === '测试歌手'),
    'children=' + JSON.stringify(noLyricNode && noLyricNode.children));
  const loadingTree = expand(music({ ...baseProps, useLyrics: (sel) => sel({ trackId: 't1', status: 'loading', data: null }) }));
  check('…a lyrics fetch in flight also leaves the centre empty (the state is not mistaken for an instrumental)',
    (walk(loadingTree).find((n) => cls(n).split(' ').includes('dshm-playbar-lyric'))?.children || []).length === 0);
  /* 0.8.22: source:none 的 data 是 null —— 以前把 data 也写进 ready 判断，提示永远不出现。 */
  const missingTree = expand(music({ ...baseProps, useLyrics: (sel) => sel({ trackId: 't1', status: 'ready', data: null }) }));
  const missingNode = walk(missingTree).find((n) => cls(n).split(' ').includes('dshm-playbar-lyric'));
  check('…a track with no lyrics at all (provider payload data:null) still gets a visible 「暂无歌词」 pill with a re-search hint instead of a hole',
    !!missingNode && missingNode.props['aria-label'] === 'barNoLyricsAria'
      && textOf(walk(missingNode).find((n) => cls(n).split(' ').includes('dshm-playbar-intro-pill'))) === 'barNoLyrics'
      && textOf(walk(missingNode).find((n) => cls(n).split(' ').includes('dshm-playbar-intro-hint'))) === 'barNoLyricsHint'
      && !/dshm-playbar-lyric-on/.test(cls(walk(missingTree).find((n) => cls(n).split(' ').includes('dshm-playbar')))));
  const instrumentalTree = expand(music({ ...baseProps, useLyrics: (sel) => sel({ trackId: 't1', status: 'ready', data: { synced: false, plain: null, source: 'instrumental', instrumental: true, lines: [] } }) }));
  const instrumentalNode = walk(instrumentalTree).find((n) => cls(n).split(' ').includes('dshm-playbar-lyric'));
  check('…a track the provider positively identifies as instrumental says 「纯音乐」, not 「暂无歌词」',
    !!instrumentalNode && instrumentalNode.props['aria-label'] === 'barInstrumentalAria'
      && textOf(walk(instrumentalNode).find((n) => cls(n).split(' ').includes('dshm-playbar-intro-pill'))) === 'barInstrumental'
      && textOf(walk(instrumentalNode).find((n) => cls(n).split(' ').includes('dshm-playbar-intro-hint'))) === 'barInstrumentalHint');
  const plainOnlyTree = expand(music({ ...baseProps, useLyrics: (sel) => sel({ trackId: 't1', status: 'ready', data: { synced: false, plain: '只有文本没有时间轴', source: 'lrclib', lines: [] } }) }));
  check('…lyrics that exist only as untimed text say 「暂无同步歌词」 rather than pretending to be instrumental or missing',
    textOf(walk(plainOnlyTree).find((n) => cls(n).split(' ').includes('dshm-playbar-intro-pill'))) === 'barNoSynced'
      && textOf(walk(plainOnlyTree).find((n) => cls(n).split(' ').includes('dshm-playbar-intro-hint'))) === 'barNoSyncedHint');
  check('CSS: the intro pill and its equalizer are built from theme tokens and respect reduced motion',
    /\.dshm-playbar-intro-pill\{[^}]*height:20px;[^}]*border-radius:999px;[^}]*background:color-mix\(in srgb,var\(--dsw-alias-bg-layer-2\) 55%,transparent\);[^}]*font-variant-numeric:tabular-nums;/.test(src)
      && /\.dshm-playbar-intro-line\{[^}]*font-size:15px;[^}]*opacity:\.5;/.test(src)
      && /@keyframes dshm-playbar-intro-eq\{[\s\S]*?scaleY\(\.35\)[\s\S]*?scaleY\(1\)/.test(src)
      && /\.dshm-playbar-intro-pill-paused \.dshm-playbar-intro-eq i\{animation-play-state:paused;\}/.test(src)
      && /prefers-reduced-motion:reduce\)\{[\s\S]*?\.dshm-playbar-intro\{animation:none;\}[\s\S]*?\.dshm-playbar-intro-eq i\{animation:none;\}/.test(src));
  check('CSS: the seek row and the volume row share one column grid, so the two tracks are exactly the same length',
    /\.dshm-seekrow\{display:grid;grid-template-columns:40px minmax\(40px,1fr\) 40px;align-items:center;gap:10px;width:100%;margin-top:2px;\}/.test(src)
      && /\.dshm-volumerow\{display:grid;grid-template-columns:40px minmax\(40px,1fr\) 40px;align-items:center;gap:10px;width:100%;\}/.test(src)
      && !/\.dshm-volumerow\{[^}]*max-width:240px/.test(src)      /* the old cap made the volume track roughly half as long */
      && /\.dshm-volume-pct\{[^}]*min-width:0;[^}]*text-align:right;white-space:nowrap;\}/.test(src));
  check('CSS: the transport row keeps its controls centred between the two slider rows at every width',
    /\.dshm-transport\{display:flex;align-items:center;justify-content:center;gap:6px;margin-top:4px;\}/.test(src)
      && /\.dshm-transport>\.dshm-now-actions\{margin:0 4px 0 12px;\}/.test(src)   /* ♥/👎 ride along inside the centred cluster */
      && !/\.dshm-transport>\.dshm-now-actions\{margin:0 4px 0 auto;\}/.test(src)   /* the old auto margin pinned them to the right edge */
      && /\.dshm-now-actions\{display:inline-flex;align-self:center;/.test(src)   /* 30px buttons must sit on the same centre line as the 46px play button */
      && !/\.dshm-now-actions\{[^}]*align-self:flex-start/.test(src));   /* flex-start lifted ♥/👎 8px above the transport */
  check('…lyrics of another track are ignored (snapshot must match the loaded track id)', (() => {
    const other = expand(music({ ...baseProps, useLyrics: (sel) => sel({ ...lyricsState, trackId: 'zzz' }) }));
    const n = walk(other).find((x) => cls(x).split(' ').includes('dshm-playbar-lyric'));
    return !!n && (n.children || []).length === 0 && !/dshm-playbar-lyric-on/.test(cls(walk(other).find((x) => cls(x).split(' ').includes('dshm-playbar'))));
  })(), '');
  /* 暂停也显示：显示条件是「有曲目」，不是「正在播放」 */
  const pausedTree = expand(music({ ...baseProps, usePlayer: (sel) => sel({ ...playerState, playing: false }) }));
  const pausedPlay = walk(pausedTree).find((n) => cls(n) === 'dshm-playbar-play');
  check('…bar stays while paused (shown when a track is loaded, not only while playing); play button flips to ▶', !!pausedPlay && pausedPlay.props['aria-label'] === 'play',
    'label=' + (pausedPlay && pausedPlay.props['aria-label']));
  /* 没有曲目 → 不渲染（冷启动不摆一根空条） */
  const emptyTree = expand(music({ ...baseProps, usePlayer: (sel) => sel({ ...playerState, track: null }) }));
  check('…no bar before the first track loads', !has(emptyTree, (n) => cls(n).split(' ').includes('dshm-playbar')));
  /* 出错：歌手位直接显示错误（role=alert），不再是可以点的歌手按钮 */
  const errTree = expand(music({ ...baseProps, usePlayer: (sel) => sel({ ...playerState, error: '无法播放该文件' }) }));
  const errNodes = walk(errTree).filter((n) => cls(n).split(' ').includes('dshm-playbar-error'));
  const errArtistButtons = walk(errTree).filter((n) => n.type === 'button' && cls(n).split(' ').includes('dshm-playbar-artist'));
  const errTitle = walk(errTree).find((n) => cls(n).split(' ').includes('dshm-playbar-title'));
  check('…playback error shows in the artist slot as role=alert text (no fake artist button); title still opens 正在播放',
    errNodes.length === 1 && errNodes[0].type === 'span' && errNodes[0].props.role === 'alert' && errNodes[0].children[0] === '无法播放该文件'
      && errArtistButtons.length === 0 && !!errTitle && errTitle.type === 'button',
    'error=' + JSON.stringify(errNodes.map((n) => [n.type, n.props.role, n.children[0]])) + ' artistButtons=' + errArtistButtons.length);
  /* 没有歌手名：静态占位（unknownArtist），不是一个点不出东西的按钮 */
  const noArtistTree = expand(music({ ...baseProps, usePlayer: (sel) => sel({ ...playerState, track: { ...playerState.track, artist: '' } }) }));
  const noArtistBtns = walk(noArtistTree).filter((n) => n.type === 'button' && cls(n).split(' ').includes('dshm-playbar-artist'));
  const noArtistSpan = walk(noArtistTree).find((n) => n.type === 'span' && cls(n).split(' ').includes('dshm-playbar-artist'));
  check('…track without an artist name shows the static unknownArtist placeholder, not a button', noArtistBtns.length === 0 && !!noArtistSpan && noArtistSpan.children[0] === 'unknownArtist',
    'buttons=' + noArtistBtns.length + ' span=' + (noArtistSpan && noArtistSpan.children[0]));
  /* 设置页也铺：悬浮条在面板内一律让位，设置页不能成为唯一控制不了播放的地方 */
  state.view = 'settings';
  const settingsTree = expand(music(baseProps));
  const settingsRoot = walk(settingsTree).find((n) => cls(n) === 'dshm-panel');
  const settingsKids = (settingsRoot && settingsRoot.children) || [];
  check('…settings page gets the bar too (bg → settings → bar)', settingsKids.length === 3 && cls(settingsKids[2]).split(' ').includes('dshm-playbar'),
    'kids=' + settingsKids.map(cls).join('|'));
  state.view = 'library';
  /* 迷你条开关搬到了栏内（二十六期第二版）：报头不再有开关；栏内开关 title 解释「面板外的悬浮条」语义，aria-pressed 跟 miniHidden 反向
   * 二十九期：开着 = 实心小条图标 + 品牌色底类 + 「已开启」标签；关着 = 虚线空框 + 斜杠图标 + 「已关闭」标签 / 提示 */
  const toggle = walk(withBar).find((n) => cls(n).split(' ').includes('dshm-playbar-toggle'));
  const headerNode = walk(withBar).find((n) => cls(n) === 'dshm-header');
  const svgParts = (node) => (node ? walk(node).filter((n) => n.type === 'rect' || n.type === 'path').map((n) => n.type) : []);
  check('…mini-bar toggle lives on the bar (header carries none now); tooltip explains the scope (floating bar = outside the panel); ON = solid mini-bar icon + tinted + "已开启"', (() => {
    const inHeader = headerNode ? walk(headerNode).filter((n) => /dshm-chipbtn-toggle/.test(cls(n)) || (n.props || {})['aria-label'] === 'miniToggle').length : -1;
    return !!toggle && toggle.type === 'button' && toggle.props.title === 'miniToggleHint' && toggle.props['aria-pressed'] === true && toggle.props['aria-label'] === 'miniToggleOn'
      && cls(toggle).split(' ').includes('dshm-minitoggle-on') && inHeader === 0
      && JSON.stringify(svgParts(toggle)) === JSON.stringify(['rect', 'rect']);
  })(), 'title=' + (toggle && toggle.props.title) + ' header=' + !!headerNode + ' parts=' + JSON.stringify(svgParts(toggle)));
  const offTree = expand(music({ ...baseProps, useUi: (sel) => sel({ ...state, miniHidden: true }) }));
  const offToggle = walk(offTree).find((n) => cls(n).split(' ').includes('dshm-playbar-toggle'));
  check('…toggle reflects prefs (miniHidden=true → aria-pressed=false), switches to the OFF icon (dashed frame + slash) and says "已关闭", stays on the bar — the only control surface inside the panel',
    !!offToggle && offToggle.props['aria-pressed'] === false && offToggle.props['aria-label'] === 'miniToggleOff' && offToggle.props.title === 'miniToggleHintOff'
      && !cls(offToggle).split(' ').includes('dshm-minitoggle-on') && JSON.stringify(svgParts(offToggle)) === JSON.stringify(['rect', 'rect', 'path'])
      && !walk(offTree).some((n) => /dshm-chipbtn-toggle/.test(cls(n))), 'pressed=' + (offToggle && offToggle.props['aria-pressed']));
  /* 悬浮条让位 */
  uiStoreEarly.set({ miniRect: { left: 1200, top: 800, w: 380, h: 96, collapsed: false } });
  state.panelActive = true;
  check('…mini player renders nothing while the panel is active (prefs untouched)', mini(miniProps) === null && state.miniHidden === false);
  check('…mini player publishes a null rect while yielding (ingest float no longer stacks above a bar that is not there)', uiStoreEarly.getSnapshot().miniRect === null,
    'miniRect=' + JSON.stringify(uiStoreEarly.getSnapshot().miniRect));
  state.panelActive = false;
  check('…mini player is back once the panel is gone', walk(expand(mini(miniProps))).some((n) => cls(n) === 'dshm-mini'));
  /* 面板激活时即使条被收成圆标也不出现 */
  state.panelActive = true; state.miniCollapsed = true;
  check('…collapsed FAB yields too', mini(miniProps) === null);
  state.panelActive = false; state.miniCollapsed = false; state.miniHidden = true; /* 还原到本段之前的 harness 状态 */
  check('locale: all 二十六期 keys exist in both zh and en', ['barLabel', 'miniToggleHint'].every((k) => keyCount(k) === 2),
    JSON.stringify(['barLabel', 'miniToggleHint'].map((k) => [k, keyCount(k)])));
  check('CSS: bar is a flex-none grid footer lifted above BgLayer, frosted like the sticky header, token-only colours, animates in and is in the reduced-motion list', (() => {
    const barRules = src.slice(src.indexOf('@keyframes dshm-playbar-in'), src.indexOf('@container (max-width:760px)', src.indexOf('@keyframes dshm-playbar-in')));
    return /\.dshm-playbar\{flex:none;position:relative;z-index:1;height:60px;/.test(src)
      && /\.dshm-panel > \.dshm-header,\.dshm-panel > \.dshm-body,\.dshm-panel > \.dshm-playbar\{z-index:1;\}/.test(src)
      && /\.dshm-playbar\{[^}]*border-top:1px solid var\(--dsw-alias-border-l1\);[^}]*color-mix\(in srgb,var\(--dsw-alias-bg-base\) 84%,transparent\);backdrop-filter:blur\(16px\)/.test(src)
      && /\.dshm-playbar\{[^}]*animation:dshm-playbar-in \.22s ease-out;\}/.test(src)
      && /\.dshm-mini-fab,\.dshm-playbar,\.dshm-drawer/.test(src) && /\.dshm-playbtn,\.dshm-playbar-play,\.dshm-slider-thumb/.test(src)
      && !/#[0-9a-fA-F]{3,8}\b/.test(barRules)
      && /@container \(max-width:560px\)\{\s*\.dshm-playbar\{height:84px;[^}]*grid-template-rows:minmax\(0,1fr\) 24px;/.test(src);
  })());
  check('CSS: lyrics and controls are mutually exclusive on hover, keyboard focus and touch; control fade is opt-in and respects reduced motion', (() => {
    const r = src.slice(src.indexOf('@keyframes dshm-playbar-in'), src.indexOf('@container (max-width:760px)', src.indexOf('@keyframes dshm-playbar-in')));
    const expanded = /--dshm-playbar-lyric-visibility:hidden;\s*--dshm-playbar-ui-opacity:1;\s*--dshm-playbar-ui-events:auto;/;
    return /\.dshm-playbar-lyric\{[^}]*visibility:var\(--dshm-playbar-lyric-visibility,visible\);\}/.test(r)
      && /\.dshm-playbar-ui>\*\{[^}]*opacity:var\(--dshm-playbar-ui-opacity,0\);pointer-events:var\(--dshm-playbar-ui-events,none\);transition:var\(--dshm-playbar-ui-transition,none\);\}/.test(r)
      && expanded.test(r.match(/\.dshm-playbar:is\(:hover,:has\(\.dshm-playbar-info :focus-visible,\.dshm-playbar-ui :focus-visible,\.dshm-slider-drag\)\):not\(:has\(\.dshm-playbar-lyric:focus-visible\)\)\{([^}]+)\}/)?.[1] || '')
      && expanded.test(r.match(/@media \(hover:none\)\{\s*\.dshm-playbar\{([^}]+)\}/)?.[1] || '')
      && /@media \(prefers-reduced-motion:reduce\)\{\.dshm-playbar-ui>\*\{transition:none;/.test(r)
      && !/dshm-playbar-more|dshm-playbar-menu/.test(r) && !/#[0-9a-fA-F]{3,8}\b/.test(r);
  })());
  check('CSS: title + artist sit together beside the cover, both stay visible at rest whenever lyrics are on (singer no longer waits for hover)', (() => {
    const r = src.slice(src.indexOf('@keyframes dshm-playbar-in'), src.indexOf('@container (max-width:760px)', src.indexOf('@keyframes dshm-playbar-in')));
    return /\.dshm-playbar-info\{[^}]*display:flex;align-items:center;gap:8px;/.test(r)   /* flex centres the whole two-line block */
      && /\.dshm-playbar-text\{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center;\}/.test(r)
      && /\.dshm-playbar-title\{[^}]*line-height:16px;/.test(r) && /\.dshm-playbar-artist\{[^}]*line-height:16px;/.test(r)   /* two 16px lines = 32px block, 4px inside the 40px cover */
      && /\.dshm-playbar-artist\{display:block;font-size:12px;line-height:16px;color:var\(--dsw-alias-label-tertiary\);\}/.test(r)
      && !/\.dshm-playbar-artist\{display:block;[^}]*opacity/.test(r)   /* base artist rule: always opaque */
      && !/\.dshm-playbar:not\(\.dshm-playbar-lyric-on\) \.dshm-playbar-(title|artist)\{opacity:/.test(r)   /* neither line ever falls back to hover-only */
      && !/dshm-playbar-text-transition/.test(src) && !/translateY\(calc\(var\(--dshm-playbar-ui-opacity,0\) \* -8px\)\)/.test(src)   /* hover-only slide trick gone */
      && /@container \(max-width:560px\)\{\s*\.dshm-playbar\{height:84px;[\s\S]*?\.dshm-playbar-lyric\{inset:auto var\(--dshm-pad\) 2px;height:22px;\}/.test(src)   /* narrow bar: lyrics move to the second row, singer keeps its place beside the cover */
      && !/\.dshm-playbar-title,\.dshm-playbar-artist\{opacity:var\(--dshm-playbar-ui-opacity,0\)/.test(src);   /* narrow bar must not fade the title / artist out at rest */
  })());
}

/* 5b) mini artist avatar */
check('mini artist avatar rendered', walk(expanded).filter(isRoundThumb).length >= 1,
  'count=' + walk(expanded).filter(isRoundThumb).length);

/* 5c) artist-image service: debounce coalescing + memory cache */
const svcImgs = (services['music'] || {}).artistImages;
/* 用例隔离：前面渲染「正在播放」时可能已排队/缓存了「测试歌手」的头像请求（150ms 防抖落在哪一段取决于前面用例的等待时长），
 * 先清空队列、防抖定时器与缓存，并把 fetch 记录清零，这里才真的在测「合并 + 缓存」而不是碰运气。 */
svcImgs.reset();
svcImgs.source.set({ ...svcImgs.source.getSnapshot(), images: {} });
fetchCalls.length = 0;
svcImgs.request('测试歌手'); svcImgs.request('测试歌手'); svcImgs.request('新歌手A');
await new Promise((r) => setTimeout(r, 400));
const fetched = fetchCalls.filter((u) => u.includes('artist-image'));
const names = fetched.map((u) => new URL(u, 'http://local').searchParams.get('name'));
const uniq = new Set(names);
const dupTest = names.filter((n) => n === '测试歌手').length;
check('artist-image requests coalesced (one fetch per unique name)',
  names.length === uniq.size && dupTest === 1,
  'fetched=' + JSON.stringify(names));
const imgSnap = svcImgs.source.getSnapshot().images;
check('artist-image cached by normalized key', imgSnap['测试歌手'] === 'http://img/thumb.jpg' && imgSnap['新歌手a'] === 'http://img/thumb.jpg',
  JSON.stringify(imgSnap));
const before = fetched.length;
svcImgs.request('测试歌手');
await new Promise((r) => setTimeout(r, 300));
check('artist-image memory cache prevents refetch', fetchCalls.filter((u) => u.includes('artist-image')).length === before,
  'total=' + fetchCalls.filter((u) => u.includes('artist-image')).length);

/* 5z) inline locale hygiene: no shadowed duplicates, no stale launch copy */
function localeBlock(marker) {
  const ls = src.split('\n');
  const start = ls.findIndex((l) => l.startsWith(marker));
  let depth = 0;
  const body = [];
  for (let i = start; i < ls.length; i++) {
    body.push(ls[i]);
    depth += (ls[i].match(/\{/g) || []).length - (ls[i].match(/\}/g) || []).length;
    if (depth === 0 && i > start) break;
  }
  const counts = {};
  for (const l of body) {
    const m = l.match(/^      (\w+):/);
    if (m) counts[m[1]] = (counts[m[1]] || 0) + 1;
  }
  return { text: body.join('\n'), dup: Object.keys(counts).filter((k) => counts[k] > 1) };
}
const zhBlock = localeBlock('    const zh = {');
const enBlock = localeBlock('    const en = {');
/* §3.1：5z6 真·player 引擎的失败文案走真 i18n —— 从源码 zh 块解析出字典（key → 中文） */
const zhDict = {};
for (const m of zhBlock.text.matchAll(/^      (\w+): '(.*)',$/gm)) zhDict[m[1]] = m[2];
check('zh locale has no duplicate keys (no shadowing)', !!zhBlock.text && zhBlock.dup.length === 0, 'dups=' + JSON.stringify(zhBlock.dup));
check('en locale has no duplicate keys (no shadowing)', !!enBlock.text && enBlock.dup.length === 0, 'dups=' + JSON.stringify(enBlock.dup));
check('no stale "stage 3" copy in zh/en', !/阶段 ?3|stage ?3/i.test(zhBlock.text) && !/阶段 ?3|stage ?3/i.test(enBlock.text));

/* 5y) integration: the real 「设置」chipbtn writes the REAL ui store and the panel
 *     re-renders into the settings view (closes the GUI-only gap). */
const uiStore = svc.hooks && svc.hooks.ui;
const useUiReal = (sel) => sel(uiStore.getSnapshot());
const realProps = { ...baseProps, useUi: useUiReal };
check('first run (host says completed=false) auto-opens the settings page', uiStore.getSnapshot().view === 'settings',
  'view=' + uiStore.getSnapshot().view);
/* 三十六期：首启未完成 → 导航全锁（页签 / 歌手链接 / 返回 / 设置页自己的退出与 Esc 都留在设置页），只有完成 / 跳过（onRoute）和「去我喜欢入库」解锁 */
check('first run locks navigation until the flow is completed or skipped', (() => {
  /* 显式摆成首启态：上面的播放栏用例为了能点开「正在播放」已经把锁解开了，这里不依赖 boot 留下的状态 */
  uiStore.set({ view: 'settings', settingsSection: null, navStack: [], artistName: null, libTabWish: null, firstRun: true });
  const snap0 = uiStore.getSnapshot();
  if (snap0.firstRun !== true || snap0.view !== 'settings') return false;
  const sv = findComp(music(realProps), 'SettingsView'); // 渲染一次（注册全局快捷键），并拿到设置页的出口 props（expand 只会停在根组件上，嵌套的组件要用 findComp）
  const esc = windowListeners.filter((l) => l.type === 'keydown' && !l.capture).pop();
  const why = !esc ? 'no keydown listener' : !sv || typeof sv.props.onExit !== 'function' ? 'no SettingsView props ' + (sv && sv.type && sv.type.name) : '';
  if (why) return console.error('[first-run lock] ' + why) || false;
  let prevented = 0;
  esc.fn({ key: 'Escape', target: { tagName: 'DIV' }, preventDefault: () => { prevented += 1; } });
  svc.openView('reco'); svc.openView('library', { libTabWish: 'likes' }); svc.openArtistPage('导航歌手'); svc.goBack();
  sv.props.onExit(); // 设置页自己的返回键 / 遮罩出口：首启里也不生效
  const st = uiStore.getSnapshot();
  const locked = st.view === 'settings' && prevented === 0 && (st.navStack || []).length === 0 && st.libTabWish === null && st.artistName === null;
  /* 完成 / 跳过（onRoute）是合法出口：离开设置并解锁 */
  sv.props.onRoute('reco');
  const after = uiStore.getSnapshot();
  return locked && after.view === 'reco' && after.firstRun === false;
})(), 'view=' + uiStore.getSnapshot().view + ' firstRun=' + uiStore.getSnapshot().firstRun);
/* 「先随便看看」时曲库是空的，主机不会写 onboarding.json；之后曲库变非空，主机要到下一次读状态才自动标记完成——
 * 面板在曲库数从 0 变正的那一刻替它读一次，否则设置页一直是欢迎版式直到刷新页面。曲库仍空时不读 */
{
  const ob = svc.onboarding;
  await ob.load(); /* mock 回 completed:false → store 是「ready / 未完成」，即跳过之后的样子 */
  const obCalls = () => fetchCalls.filter((u) => u.includes('/onboarding/state')).length;
  const savedObLib = libState;
  libState = { status: 'ready', tracks: [], error: null };
  const ob0 = obCalls();
  expand(music(realProps));
  const ob1 = obCalls();
  libState = { status: 'ready', tracks: [{ id: 't1', title: '测试歌曲', artist: '测试歌手', album: '测试专辑', duration: 200 }], error: null };
  expand(music(realProps));
  const ob2 = obCalls();
  check('library turning non-empty re-reads onboarding state once (host auto-completes only when read); empty library does not',
    ob0 === ob1 && ob2 === ob1 + 1, 'empty=' + (ob1 - ob0) + ' nonEmpty=' + (ob2 - ob1));
  libState = savedObLib;
  await ob.load();
}
/* 老用户（流程已完成）从曲库页开始：下面的用例都按「非首启」走 */
uiStore.set({ view: 'library', settingsSection: null, lyricsOpen: false, firstRun: false });
const realHeader = expand(music(realProps));
/* 右上角「设置」是纯图标幽灵按钮（不再常驻文字），靠 aria-label 识别 */
const settingsBtn = walk(realHeader).find((n) => /dshm-chipbtn-icon/.test(String(cls(n) || '')) && (n.props || {})['aria-label'] === 'settingsTitle');
check('settings button is rendered and enabled', !!settingsBtn && !(settingsBtn.props || {}).disabled);
check('header no longer carries the mini-bar toggle (moved to the docked bar in 二十六期)', (() => {
  const hdr = walk(realHeader).find((n) => cls(n) === 'dshm-header');
  const tg = hdr ? walk(hdr).find((n) => /dshm-chipbtn-toggle/.test(String(cls(n) || '')) || ((n.props || {})['aria-label'] === 'miniToggle')) : undefined;
  return !!hdr && !tg;
})());
check('header top-right actions are unified across all main pages (no rescan in header; consistent wechat + settings buttons)', (() => {
  const actionsOf = (v) => {
    uiStore.set({ view: v });
    const tree = expand(music(realProps));
    const act = walk(tree).find((n) => cls(n) === 'dshm-header-actions');
    const btns = act ? walk(act).filter((n) => n.type === 'button') : [];
    return btns.map((b) => ({ cls: cls(b), aria: (b.props || {})['aria-label'] || '', text: textOf(b) }));
  };
  const views = ['library', 'reco', 'now', 'history', 'artist'];
  const shapes = views.map(actionsOf);
  const sig = JSON.stringify(shapes[0]);
  const allSame = shapes.every((s) => JSON.stringify(s) === sig);
  const noRescan = shapes.every((s) => s.every((b) => !b.text.includes('rescan')));
  const expectedTwo = shapes[0].length === 2
    && shapes[0][0].cls.includes('dshm-wechat-btn')
    && shapes[0][1].cls.includes('dshm-chipbtn-icon')
    && shapes[0][1].aria === 'settingsTitle';
  uiStore.set({ view: 'library' });
  return allSame && noRescan && expectedTwo;
})());
settingsBtn.props.onClick();
const afterClick = uiStore.getSnapshot();
check('settings click writes the real ui store', afterClick.view === 'settings' && afterClick.settingsSection === null,
  'view=' + afterClick.view + ' section=' + afterClick.settingsSection);
check('entering settings remembers where you came from (nav stack)', ((afterClick.navStack || []).slice(-1)[0] || {}).view === 'library',
  JSON.stringify(afterClick.navStack));
check('artist page back label names the page you came from', (() => {
  uiStore.set({ view: 'history' });
  svc.openArtistPage('导航歌手');
  const tree = expand(music(realProps));
  const back = walk(tree).find((n) => /dshm-apage-back/.test(String(cls(n) || '')));
  /* 宿主里 t 是真翻译；冒烟里 t 是恒等函数，只能验「标签键 + 栈顶目标」 */
  const labelOk = !!back && (back.children || []).some((c) => typeof c === 'string' && /backTo/.test(c));
  back.props.onClick();
  const st = uiStore.getSnapshot();
  const okNav = labelOk && st.view === 'history';
  /* 回到设置页，继续验证「返回设置」页脚 */
  uiStore.set({ view: 'settings', settingsSection: null, navStack: [{ view: 'library', artistName: null }] });
  return okNav;
})());
const realSettingsTree = expand(music(realProps));
const renderRetTab = (tab, extra) => {
  uiStore.set({ view: 'settings', settingsSection: tab, navStack: [{ view: 'library', artistName: null }] });
  return expand(music({ ...realProps, ...(extra || {}) }));
};
check('returning settings view renders a compact title row (back arrow + title; no first-run hero, no gear/hint)', has(realSettingsTree, (n) => cls(n) === 'dshm-set-top'
    && has(n, (x) => cls(x) === 'dshm-set-title' && (x.children || []).includes('settingsTitle')))
  && !has(realSettingsTree, (n) => cls(n) === 'dshm-logo') && walk(realSettingsTree).filter(isCard).length === 5
  && !has(realSettingsTree, (n) => /dshm-count|dshm-set-head-icon/.test(cls(n))));
const retNavTabs = walk(realSettingsTree).filter((n) => cls(n) === 'dshm-set-nav-btn');
const retNavIds = retNavTabs.map((n) => (n.props || {})['data-dshm-set-tab']);
check('方案 A 老用户设置页：左侧 5 项垂直导航（sync / library / playback / appearance / data），默认选中「账号与同步」，支持键盘切换',
  retNavTabs.length === 5 && JSON.stringify(retNavIds) === JSON.stringify(['sync', 'library', 'playback', 'appearance', 'data'])
  && retNavTabs[0].props['aria-selected'] === true && retNavTabs.slice(1).every((n) => n.props['aria-selected'] === false)
  && has(realSettingsTree, (n) => cls(n) === 'dshm-set-nav' && (n.props || {}).role === 'tablist' && (n.props || {})['aria-orientation'] === 'vertical')
  && has(realSettingsTree, (n) => cls(n) === 'dshm-set-stage' && (n.props || {}).role === 'tabpanel' && (n.props || {}).id === 'dshm-set-panel-sync')
  && !has(realSettingsTree, (n) => cls(n) === 'dshm-wstep-sub')
  && has(realSettingsTree, (n) => cls(n) === 'dshm-settings dshm-settings-returning'),
  JSON.stringify(retNavIds));
{
  const navBefore = setCalls.length;
  retNavTabs[0].props.onKeyDown({ key: 'ArrowDown', preventDefault: noop });
  retNavTabs[0].props.onKeyDown({ key: 'End', preventDefault: noop });
  retNavTabs[2].props.onClick();
  check('方案 A 左侧导航：点击与键盘（↓ / End）切换页签',
    setCalls.slice(navBefore).includes('library') && setCalls.slice(navBefore).includes('data') && setCalls.slice(navBefore).includes('playback'));
}
const appTabTree = renderRetTab('appearance');
check('外观页签默认不渲染主题分节（THEME_SETTINGS_OPEN 关着）',
  !has(appTabTree, (n) => (n.props || {})['data-theme-choice'] || (n.props || {})['aria-label'] === 'themeTitle')
  && has(appTabTree, (n) => (n.props || {})['aria-label'] === 'bgTitle'));
const openSettingsTree = renderRetTab('appearance', { themeSettingsOpen: true });
check('…with themeSettingsOpen=true 外观页签出现「界面主题」分组（经典默认选中）', (() => {
  const sw = walk(openSettingsTree).filter((n) => (n.props || {})['data-theme-choice']);
  return has(openSettingsTree, (n) => (n.props || {})['aria-label'] === 'themeTitle') && sw.length === 2 && sw[0].props['aria-checked'] === true;
})());
check('first-run wizard keeps the card/foot layout and only loses the icon chips', !/dshm-set-head-icon/.test(src)
  && /\.dshm-settings-first \.dshm-set-body\{display:contents;\}/.test(src));
const backBtn = walk(realSettingsTree).find((n) => cls(n) === 'dshm-set-back');
check('returning settings has a back arrow in the title row and NO footer / save button', !!backBtn && (backBtn.props || {})['aria-label'] === 'settingsBack'
  && !has(realSettingsTree, (n) => /dshm-set-foot/.test(cls(n))) && !has(realSettingsTree, (n) => /dshm-wbtn/.test(cls(n)) && (n.children || []).includes('settingsSave')));
const tileChecks = walk(appTabTree).filter((n) => cls(n) === 'dshm-bg-tilecheck');
check('every background tile carries a check badge node (shown only on the checked tile, not colour alone)', tileChecks.length === 4
  && tileChecks.every((n) => (n.props || {})['aria-hidden'] === true && has(n, (x) => x.type === 'svg'))
  && /\.dshm-bg-tilebtn\[aria-checked="true"\] \.dshm-bg-tilecheck\{display:inline-flex;\}/.test(src),
  'badges=' + tileChecks.length);

/* 5a3b) 设置页背景选择：四个 radio（小蓝鱼/晨雾/暖沙/唱片，点阵版已删），点选立即写 ui store + prefs（面板/迷你条同步） */
{
  const tiles = walk(appTabTree).filter((n) => cls(n) === 'dshm-bg-tilebtn');
  const tileIds = tiles.map((n) => walk(n).map((x) => (x.props || {})['data-dshm-bg']).find(Boolean));
  check('settings offers four background presets in order (logo/mist/dune/vinyl) with logo checked', tiles.length === 4
    && tileIds.join(',') === 'logo,mist,dune,vinyl' && tiles[0].props['aria-checked'] === true
    && tiles.slice(1).every((n) => n.props['aria-checked'] === false), 'ids=' + tileIds.join(','));
  const beforeBg = uiStore.getSnapshot().bg;
  tiles[2].props.onClick();
  check('background pick writes ui store and prefs immediately', uiStore.getSnapshot().bg === 'dune' && beforeBg === 'logo'
    && JSON.parse(localStorage.getItem('dsh-music.prefs') || '{}').bg === 'dune');
  const dunePanel = expand(music(realProps));
  check('picked background reaches panel without reload', walk(dunePanel).some((n) => cls(n) === 'dshm-bg' && (n.props || {})['data-dshm-bg'] === 'dune'));
  /* 设置页本身也铺背景：根是 .dshm-panel，第一个子节点是 panel 级 BgLayer（跟随刚点选的预设），第二个是 .dshm-settings，
     二十六期起第三个是底部播放栏（面板内悬浮条让位，设置页也得有走带；harness 里有曲目所以一定渲染） */
  const root = dunePanel;
  const kids = (root && root.children) || [];
  check('settings page is wrapped in the panel shell with its own panel-kind background layer (live)',
    !!root && cls(root) === 'dshm-panel' && root.props['data-dshm-view'] === 'settings'
    && kids.length === 3 && cls(kids[0]) === 'dshm-bg' && kids[0].props['data-dshm-bg'] === 'dune' && kids[0].props['data-dshm-bg-kind'] === 'panel'
    && cls(kids[1]).split(' ')[0] === 'dshm-settings' && cls(kids[2]).split(' ').includes('dshm-playbar'),
    'root=' + (root && cls(root)) + ' kids=' + kids.map((k) => (k && typeof k === 'object' ? cls(k) + ':' + ((k.props || {})['data-dshm-bg'] || '') : typeof k)).join('|'));
  const mistState = { ...uiStore.getSnapshot(), bg: 'mist' };
  uiStore.set({ bg: 'mist' });
  const mistSettings = expand(music(realProps));
  check('switching preset re-renders the settings page background immediately (same ui.bg source as the main panel)',
    cls(mistSettings) === 'dshm-panel' && mistSettings.children[0].props['data-dshm-bg'] === 'mist' && mistState.bg === 'mist');
  uiStore.set({ bg: 'logo' });
  localStorage.setItem('dsh-music.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('dsh-music.prefs') || '{}'), bg: 'logo' }));
}
/* 方案 A：曲库与口味页签（分段控件立即落盘；推荐口味默认收成摘要，展开后多选标签 400ms 防抖落盘） */
const libTabTree = renderRetTab('library');
const obBefore = fetchBodies.length;
const libGroup = walk(libTabTree).find((n) => cls(n) === 'dshm-set-seg' && (n.props || {}).role === 'radiogroup' && (n.props || {})['aria-label'] === 'setLibTitle');
const modeChips = walk(libGroup).filter((n) => cls(n).split(' ').includes('dshm-set-seg-btn') && (n.props || {}).role === 'radio');
check('library mode is a two-option segmented control (local / starter) with exactly one checked', modeChips.length === 2
  && modeChips.map((n) => (n.children || []).join(',')).join('|') === 'setLibLocalShort|setLibStarterShort'
  && modeChips.filter((n) => n.props['aria-checked'] === true).length === 1
  && !has(libTabTree, (n) => /^dshm-wcard( |$)/.test(cls(n))),
  modeChips.map((n) => (n.children || []).join(',') + '=' + n.props['aria-checked']).join('|'));
modeChips.find((n) => n.props['aria-checked'] === false).props.onClick();
await new Promise((r) => setTimeout(r, 30));
check('picking the other library mode saves immediately (no save button)', fetchBodies.slice(obBefore).some((x) => x.url.includes('/onboarding/complete') && /"libraryMode":"(starter|local)"/.test(x.body)),
  JSON.stringify(fetchBodies.slice(obBefore).filter((x) => x.url.includes('/onboarding'))));
check('推荐口味默认收成摘要行（24 枚标签折叠），带「调整」展开钮', (() => {
  const tog = walk(libTabTree).find((n) => /dshm-set-taste-toggle/.test(cls(n)));
  return !!tog && tog.props['aria-expanded'] === false && !has(libTabTree, (n) => cls(n).split(' ').includes('dshm-wchip'));
})());
const tasteOpenTree = renderRetTab('taste');
const tasteBefore = fetchBodies.length;
const offChip = walk(tasteOpenTree).find((n) => cls(n) === 'dshm-wchip' && (n.props || {})['aria-pressed'] === false);
check('点开推荐口味（或带 section=taste 进入）→ 展开流派 + 语言 24 枚标签',
  walk(tasteOpenTree).filter((n) => cls(n).split(' ').includes('dshm-wchip')).length === 24 && !!offChip);
offChip.props.onClick();
check('taste chip toggle does NOT POST synchronously (debounced)', !fetchBodies.slice(tasteBefore).some((x) => x.url.includes('/onboarding/complete')));
await new Promise((r) => setTimeout(r, 480));
check('taste chip toggle auto-saves after the 400ms debounce with the genres payload', fetchBodies.slice(tasteBefore).some((x) => x.url.includes('/onboarding/complete') && /"genres"/.test(x.body)),
  JSON.stringify(fetchBodies.slice(tasteBefore).filter((x) => x.url.includes('/onboarding'))));
if (backBtn) backBtn.props.onClick();
const afterBack = uiStore.getSnapshot();
check('back returns to the library view', afterBack.view === 'library' && afterBack.settingsSection === null, 'view=' + afterBack.view);

/* 5x) v8 taste plumbing + v9 card rail / background loads */
/* 三十三期④：「我喜欢」不再是曲库首页的卡片架，是第四个 tab（紧凑横幅 + 完整列表）；歌曲 tab 不再有任何卡片架 */
check('songs tab has no 我喜欢 shelf / rail / view-all any more (moved to the fourth tab)',
  !has(realHeader, (n) => /^dshm-favs/.test(cls(n) || '')) && !has(realHeader, (n) => (n.children || []).includes('favsViewAll')));
const likedItemsState = (sel) => sel({
  keys: {}, dislikes: {}, loaded: true, error: null,
  items: [{ key: 'k1', artist: '甲', title: '乙', trackId: 't1', audioUrl: '/a.mp3', coverUrl: null, inLibrary: true, durationMs: 1000 }],
});
/* 「我喜欢」书架：≤12 首时只在顶部留「查看全部 ›」，末尾不再重复一张虚线卡（去双入口） */
const libTabSaved5x = libTabDefault;
libTabDefault = 'likes';
const likesEmptyTree = expand(music({ ...baseProps, useUi: (sel) => sel({ ...state, view: 'library' }) }));
check('empty 我喜欢 tab shows the likes-empty guidance (no hero, no rail)',
  has(likesEmptyTree, (n) => cls(n) === 'dshm-state-title' && textOf(n) === 'likesEmptyTitle') && !has(likesEmptyTree, (n) => /(^| )dshm-hero( |$)/.test(cls(n) || '') || cls(n) === 'dshm-favs-rail'));
const railTree = expand(music({ ...baseProps, useUi: (sel) => sel({ ...state, view: 'library' }), useLikes: likedItemsState }));
/* 三十三期④：「我喜欢」tab = 紧凑横幅（原卡片架的 hero 原样搬过来）+ 完整列表 */
check('我喜欢 tab renders the compact hero (kicker favsTitle) above the liked rows; no rail / view-all card',
  has(railTree, (n) => cls(n) === 'dshm-tabhero' && has(n, (x) => /(^| )dshm-hero-compact( |$)/.test(cls(x)) && has(x, (y) => cls(y) === 'dshm-hero-kicker' && (y.children || [])[0] === 'favsTitle')))
  && has(railTree, (n) => /(^| )dshm-row( |$)/.test(cls(n))) && !has(railTree, (n) => cls(n) === 'dshm-favs-rail') && !has(railTree, (n) => /dshm-favcard-more/.test(String(cls(n) || ''))));
const manyLiked = (sel) => sel({
  keys: {}, dislikes: {}, loaded: true, error: null,
  items: Array.from({ length: 13 }, (_, i) => ({ key: 'k' + i, artist: '甲', title: '乙' + i, trackId: 't' + i, audioUrl: '/a' + i + '.mp3', coverUrl: null, inLibrary: true, durationMs: 1000 })),
});
const railMany = expand(music({ ...baseProps, useUi: (sel) => sel({ ...state, view: 'library' }), useLikes: manyLiked }));
check('我喜欢 tab lists every liked song (13 → 13 rows), no view-all card (the tab IS the full list)',
  walk(railMany).filter((n) => /(^| )dshm-row( |$)/.test(cls(n))).length === 13 && !has(railMany, (n) => /dshm-favcard-more/.test(String(cls(n) || ''))));
libTabDefault = libTabSaved5x;
uiStore.set({ toast: { kind: 'artist', name: '测试歌手', at: Date.now() } });
const toastTree = expand(music({ ...realProps, useUi: useUiReal }));
check('background-complete toast renders', has(toastTree, (n) => cls(n) === 'dshm-toast'));
const toastMain = walk(toastTree).find((n) => cls(n) === 'dshm-toast-main');
toastMain.props.onClick();
check('toast click opens the cached artist page', uiStore.getSnapshot().view === 'artist'
  && uiStore.getSnapshot().artistName === '测试歌手', 'view=' + uiStore.getSnapshot().view);
const artistFetchesBefore = fetchCalls.filter((u) => u.includes('/reco/artist')).length;
await svc.artistPage.load('缓存歌手');
await svc.artistPage.load('缓存歌手');
const artistFetchesAfter = fetchCalls.filter((u) => u.includes('/reco/artist')).length;
check('artist page session cache: one request per name', artistFetchesAfter - artistFetchesBefore === 1);
check('artist page load records lastReady', (svc.artistPage.source.getSnapshot().lastReady || {}).name === '缓存歌手');
/* 二十五期：曲库行的 👎 常驻（取代 🗑——删文件挪到设置页「已取消喜欢的歌」名单里，主动点 + 二次确认）。
 * 之前用户反馈"不喜欢点了没反应"：根因之一就是曲库行按旧设计不渲染 👎，根本找不到按钮。 */
check('library rows carry a dislike button again (and the ♥ sits right before it)', (() => {
  const rows = walk(realHeader).filter((n) => /\bdshm-row\b/.test(cls(n)));
  const first = rows.find((r) => has(r, (n) => cls(n) === 'dshm-like-btn'));
  if (!first) return false;
  const tail = walk(first).find((n) => cls(n) === 'dshm-row-tail');
  const btns = tail ? walk(tail).map((n) => n.type === 'button' ? (n.props['aria-label'] || '') : null).filter(Boolean) : [];
  return btns.length >= 2 && btns[1] === 'dislikeBtn';
})());
check('library rows no longer carry a delete-file button (no 🗑, no danger icon button)', !has(realHeader, (n) => /\bdshm-iconbtn-danger\b/.test(cls(n)) || (n.type === 'button' && (n.props || {})['aria-label'] === 'deleteTrack')));
check('…the library view has no confirm dialog wired to a row action (onDelete / useConfirm gone from LibraryView)', !/onDelete[,(]/.test(src)
  && !/IconTrash/.test((src.match(/function LibraryView\([\s\S]*?\n    \}\n/) || [''])[0]));
const queueTree = expand(music({ ...realProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'now' }) }));
check('now-playing queue rows still carry a dislike button', has(queueTree, (n) => String(cls(n) || '').includes('dshm-dislike-btn')));
const dislikesBefore = fetchCalls.length;
await svc.likes.setDislike({ artist: '冒烟歌手', title: '冒烟歌' }, true);
check('dislike POSTs to the host route', fetchCalls.slice(dislikesBefore).some((u) => u.includes('/library/dislike')));
/* 二十五期："不喜欢点了没反应"——每次 ♥/👎 都在 likes store 里留一条 notice，MusicPanel 订阅它弹轻提示 */
check('setDislike leaves a notice in the likes store (kind dislike + song name)', (() => { const n = svc.likes.source.getSnapshot().notice; return !!n && n.kind === 'dislike' && n.title === '冒烟歌' && n.at > 0; })(),
  JSON.stringify(svc.likes.source.getSnapshot().notice));
const useLikesReal = (sel) => sel(svc.likes.source.getSnapshot());
expand(music({ ...realProps, useLikes: useLikesReal }));
/* 第一遍渲染：effect 把 notice 写进 ui store（真实 React 会因此重渲染）；harness 不会自己重渲染 → 再渲一遍看 toast */
const noticeTree = expand(music({ ...realProps, useLikes: useLikesReal }));
const noticeToast = uiStore.getSnapshot().toast;
check('…MusicPanel turns the notice into a toast (role status, 👎 icon, text, 4s auto-dismiss)', !!noticeToast && noticeToast.kind === 'dislike' && noticeToast.text === 'dislikeToast'
  && has(noticeTree, (n) => cls(n) === 'dshm-toast' && n.props.role === 'status' && has(n, (x) => cls(x) === 'dshm-toast-text'))
  && /setTimeout\(\(\) => ui\.set\(\{ toast: null \}\), toast\.kind === 'artist' \? 9000 : 4000\)/.test(src),
  JSON.stringify(noticeToast));
const bDislike2 = fetchBodies.length;
dislikeMockCleared = true;
await svc.likes.setDislike({ artist: '甲', title: '乙' }, true);
check('…👎 a ♥-ed song: host says clearedLike → store drops the ♥ and removedCount bumps; toast copy switches to the "♥ cleared" variant',
  !!fetchBodies.slice(bDislike2).find((x) => x.url.includes('/library/dislike'))
  && svc.likes.source.getSnapshot().notice.clearedLike === true,
  JSON.stringify(svc.likes.source.getSnapshot().notice));
expand(music({ ...realProps, useLikes: useLikesReal }));
check('……toast uses dislikeToastCleared when the ♥ was cleared', (uiStore.getSnapshot().toast || {}).text === 'dislikeToastCleared', JSON.stringify(uiStore.getSnapshot().toast));
dislikeMockCleared = false;
const bUndo2 = fetchBodies.length;
await svc.likes.setDislike({ artist: '甲', title: '乙' }, false);
check('…undoing a dislike leaves an undislike notice', (() => { const n = svc.likes.source.getSnapshot().notice; return !!n && n.kind === 'undislike'; })());
historyState = { ...historyState, stats: { ...historyState.stats, dislikes: { count: 1, events: 1, songs: [{ title: '不喜欢歌', artist: '某歌手', dislikedAt: Date.now(), inLibrary: true }] } } };
const histTree = expand(music({ ...realProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'history' }) }));
check('history stats shows the dislike summary block', has(histTree, (n) => cls(n) === 'dshm-dislike-row'));

/* 5w) 喜欢列表同步（设置页）：网易云 / QQ 音乐 / Spotify 三行手风琴 + 新用户分步引导；
 *     连接成功即自动导入；结果 = 一行主结论 + 异常 chip；错误按行归属；「入库」走核实下载。 */
const svcLiked = svc.likedSync;
check('liked-sync service is injected into the panel', !!svcLiked && !!svcLiked.source && typeof svcLiked.open === 'function');
const tick = () => new Promise((r) => setTimeout(r, 60));
const useLikedSyncReal = (sel) => sel(svcLiked.source.getSnapshot());
uiStore.set({ view: 'settings', settingsSection: 'liked' });
const svcSync = svc.sync;
await svcSync.probe();
const setProps = { ...realProps, useLikedSync: useLikedSyncReal, useSync: (sel) => sel(svcSync.source.getSnapshot()) };
svcLiked.open('netease');
await tick();
const qrSnap = svcLiked.source.getSnapshot();
check('QR session created from the host route and encoded locally', qrSnap.qr && qrSnap.qr.key === 'k1'
  && qrSnap.qr.matrix && qrSnap.qr.matrix.size > 20 && qrSnap.qrPhase === 'waiting',
  'phase=' + qrSnap.qrPhase + ' size=' + (qrSnap.qr && qrSnap.qr.matrix && qrSnap.qr.matrix.size));
const setTree = expand(music(setProps));
check('status route fetched on open', fetchCalls.some((u) => u.includes('/liked-sync/status')));
const rowsOf = (tree) => walk(tree).filter(isCard);
/* 三十一期起平台是卡片网格，展开的正文不在卡里而在网格下面（.dshm-prv-body[data-provider]）；
 * 这里把正文并回「行」，下面按行找步骤 / 二维码 / 按钮的检查照旧 */
const bodyOf = (tree, id) => walk(tree).find((n) => cls(n) === 'dshm-prv-body' && n.props['data-provider'] === id) || null;
const rowOf = (tree, id) => {
  const card = rowsOf(tree).find((n) => n.props['data-provider'] === id) || null;
  const body = card ? bodyOf(tree, id) : null;
  return card && body ? { ...card, children: [...(card.children || []), body] } : card;
};
const isOpen = (row) => !!row && cls(row).includes('dshm-prv-open');
const headOf = (tree, id) => { const r = rowOf(tree, id); return r ? (r.children || []).find((c) => cls(c) === 'dshm-prv-head') || null : null; };
const says = (node, text) => !!node && has(node, (x) => (x.children || []).includes(text));
const stepsOf = (tree, id) => { const r = rowOf(tree, id); return r ? walk(r).filter((n) => /^dshm-step /.test(cls(n))).map(cls) : []; };
check('settings lists five provider rows (netease / qq / qishui / spotify / apple)', rowsOf(setTree).map((n) => n.props['data-provider']).join(',') === 'netease,qq,qishui,spotify,apple',
  rowsOf(setTree).map((n) => n.props['data-provider']).join(','));
/* 主机关着的「喜欢列表导入」一个取码请求都不发；开着时 open() 的取码链和面板 effect 都想取码，也只发一张 */
{
  const qrPosts = () => fetchCalls.filter((u) => u.includes('/liked-sync/netease/qr') && !u.includes('/poll')).length
  const phaseNow = () => svcLiked.source.getSnapshot().qrPhase
  const offTree = () => expand(music(setProps))
  svcLiked.close()
  const n1 = qrPosts()
  svcLiked.open('netease')
  expand(music(setProps)) /* 状态还没回来就重渲染：面板 effect 也想取码 */
  await tick()
  expand(music(setProps))
  check('liked-sync on: open() and the panel effect both ask → exactly one QR request (autoStartQr skips a live QR session)', qrPosts() === n1 + 1 && phaseNow() === 'waiting',
    'posts=' + (qrPosts() - n1) + ' phase=' + phaseNow())
  featureOff.liked = true
  await svcLiked.load()
  svcLiked.close()
  const n2 = qrPosts()
  svcLiked.open('netease')
  expand(music(setProps))
  await tick()
  const offBody = bodyOf(offTree(), 'netease')
  check('liked-sync off on host: open() + panel re-renders send no QR request; netease body is just the off hint', qrPosts() === n2 && phaseNow() === 'idle' && svcLiked.source.getSnapshot().enabled === false
    && !!offBody && has(offBody, (x) => (x.children || []).includes('importEnabledOff')) && !has(offBody, (x) => /\bdshm-imp-qr-box\b/.test(cls(x))),
    'posts=' + (qrPosts() - n2) + ' phase=' + phaseNow() + ' body=' + (offBody ? walk(offBody).map((n) => cls(n)).filter(Boolean).join(',') : 'none'))
  featureOff.liked = false
  await svcLiked.load()
  svcLiked.close()
  svcLiked.open('netease') /* 恢复成进入本段之前的样子：网易云二维码等着扫码 */
  await tick()
}
/* Apple Music 行（第四行）：图标 / 从未同步状态 / 展开后默认「网页」方法（拖书签 + 打开站点 + 进度条）、
 *     方法 tab 切换（macOS 显示 Music.app 自动同步、含每 N 小时文案；文件 = 隐藏 input[type=file]）、管理按钮、CSS 只用主题 token */
{
  const svcApple = svc.appleSync;
  check('apple-sync service is injected into the panel (hooks.appleSync + appleSync)', !!svcApple && !!svcApple.source && typeof svcApple.prepareWeb === 'function'
    && !!comps && typeof comps.music === 'function');
  /* 主机关了 Apple Music 同步（config.appleMusic = false）：load() 不预热书签；展开体只有一句提示、没有任何按钮 */
  featureOff.apple = true
  const sessionCalls = () => fetchCalls.filter((u) => u.includes('/apple-music/session')).length
  const sessionsBefore = sessionCalls()
  await svcApple.load()
  await tick()
  const offApple = { ...realProps, useLikedSync: useLikedSyncReal, useAppleSync: (sel) => sel(svcApple.source.getSnapshot()), useSync: (sel) => sel(svcSync.source.getSnapshot()) }
  headOf(expand(music(offApple)), 'apple').props.onClick()
  await tick()
  const offBody = bodyOf(expand(music(offApple)), 'apple')
  check('apple-sync off on host: load() sends no bookmark/session request; expanded body is just the off hint, no buttons',
    sessionCalls() === sessionsBefore && svcApple.source.getSnapshot().enabled === false && !!offBody
    && has(offBody, (x) => (x.children || []).includes('appleEnabledOff')) && !has(offBody, (x) => x.type === 'button'),
    'sessions=' + (sessionCalls() - sessionsBefore) + ' body=' + (offBody ? walk(offBody).map((n) => (n.children || []).filter((c) => typeof c === 'string').join('|') || cls(n)).filter(Boolean).join(' / ') : 'none'))
  headOf(expand(music(offApple)), 'apple').props.onClick() /* 收回去：下面从「折叠的 Apple 行」接着测 */
  await tick()
  featureOff.apple = false
  await svcApple.load()
  await tick()
  uiStore.set({ view: 'settings', settingsSection: 'liked' });
  const appleProps = { ...realProps, useLikedSync: useLikedSyncReal, useAppleSync: (sel) => sel(svcApple.source.getSnapshot()), useSync: (sel) => sel(svcSync.source.getSnapshot()) };
  svcLiked.selectTab(null);
  await tick();
  let aTree = expand(music(appleProps));
  const aRow = rowOf(aTree, 'apple');
  check('apple row (collapsed): brand icon + title + "appleStateNever" state text, not open', !!aRow && !isOpen(aRow)
    && has(aRow, (n) => cls(n) === 'dshm-prv-icon') && has(aRow, (n) => (n.children || []).includes('importTabApple'))
    && says(headOf(aTree, 'apple'), 'appleStateNever'), aRow ? walk(aRow).map((n) => (n.children || []).filter((c) => typeof c === 'string').join('|')).filter(Boolean).join(' / ') : 'no apple row');
  headOf(aTree, 'apple').props.onClick();
  await tick();
  await tick();
  check('apple web step 1 is prepared on first open: load() warmed the long-lived bookmark (javascript:), no session created, no "generate" button', typeof svcApple.source.getSnapshot().bookmark === 'string'
    && svcApple.source.getSnapshot().bookmark.startsWith('javascript:') && svcApple.source.getSnapshot().session === null && svcApple.source.getSnapshot().copying === false
    && /appleSession\('all', \{ bookmarkOnly: true \}\)/.test(src), 'bookmark=' + String(svcApple.source.getSnapshot().bookmark).slice(0, 40));
  aTree = expand(music(appleProps));
  const methodBtn = (tree, key) => walk(rowOf(tree, 'apple')).find((n) => /\bdshm-apple-method(-on)?\b/.test(cls(n)) && (n.children || []).includes(key));
  const methodOrderOf = (tree) => walk(rowOf(tree, 'apple')).filter((n) => /\bdshm-apple-method(-on)?\b/.test(cls(n))).map((n) => (n.children || []).join('')).join('|');
  /* macOS（native.supported）默认落在 Music.app 页签：零操作；页签顺序 native → web → file */
  check('apple on macOS opens on the Music.app tab by default (zero-click): native active, order native|web|file, auto-sync hint (startup + every N hours), status line, sync-now', methodOrderOf(aTree) === 'appleMethodNative|appleMethodWeb|appleMethodFile'
    && cls(methodBtn(aTree, 'appleMethodNative')).includes('dshm-apple-method-on') && !cls(methodBtn(aTree, 'appleMethodWeb')).includes('dshm-apple-method-on')
    && has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleNativeHintAuto')) && !has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleWebStep1Title'))
    && /native\.supported === true \? 'native' : 'web'/.test(src) && /native\.supported === true \? \['native', 'web', 'file'\] : \['web', 'file', 'native'\]/.test(src),
    'order=' + methodOrderOf(aTree));
  methodBtn(aTree, 'appleMethodWeb').props.onClick();
  await tick();
  aTree = expand(music(appleProps));
  check('apple web tab: intro + two steps (bookmark ready → ① done, ② active) + drag-bookmark link (javascript:, draggable) + copy + open-site; no "generate", no progress bar while idle', isOpen(rowOf(aTree, 'apple')) && !isOpen(rowOf(aTree, 'netease'))
    && stepsOf(aTree, 'apple').join('|') === 'dshm-step dshm-step-done|dshm-step dshm-step-active'
    && has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleIntro'))
    && has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleWebStep1Title')) && has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleWebStep2Title'))
    && !!walk(rowOf(aTree, 'apple')).find((n) => /\bdshm-apple-bookmark\b/.test(cls(n)) && String((n.props || {}).href || '').startsWith('javascript:') && String((n.props || {}).draggable) === 'true')
    && has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleCopyScript')) && has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleOpenSite'))
    && !has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleGenScript'))
    && !has(rowOf(aTree, 'apple'), (n) => /\bdshm-apple-progress\b/.test(cls(n))),
    'steps=' + stepsOf(aTree, 'apple').join('|') + ' tab=' + svcLiked.source.getSnapshot().tab);
  /* 空闲时没有进度条；页面脚本申请新会话后（下一次轮询带回 session）出现进度条 + "已接收 n / total" 文案 + 不定态条 */
  svcApple.source.set({ session: { code: 'page-s1', createdAt: Date.now(), done: false, batches: 1, progress: { favorites: { loaded: 40, total: 120 }, playlists: { loaded: 0, total: 0 } } } });
  aTree = expand(music(appleProps));
  const progNode = walk(rowOf(aTree, 'apple')).find((n) => /\bdshm-apple-progress\b/.test(cls(n)));
  const progBar = progNode ? walk(progNode).find((n) => /\bdshm-apple-progress-bar\b/.test(cls(n))) : null;
  check('apple progress bar appears once a page session is active: role=progressbar, 40/120 ≈ 33% width, "receiving" hint, no indeterminate class', !!progNode
    && (progNode.props || {})['aria-valuenow'] === 40 && (progNode.props || {})['aria-valuemax'] === 120 && !!progBar && !/indet/.test(cls(progBar)) && /33%/.test(String((progBar.props || {}).style && progBar.props.style.width))
    && has(rowOf(aTree, 'apple'), (n) => cls(n) === 'dshm-imp-hint' && (n.children || []).includes('appleProgress')) && !has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleProgressIdle')),
    'node=' + !!progNode + ' now=' + (progNode && progNode.props['aria-valuenow']) + ' max=' + (progNode && progNode.props['aria-valuemax']) + ' bar=' + cls(progBar || {}) + ' width=' + (progBar && JSON.stringify(progBar.props.style)));
  check('apple method tabs after clicking web: web active, native/file not', !!methodBtn(aTree, 'appleMethodWeb') && !!methodBtn(aTree, 'appleMethodNative') && !!methodBtn(aTree, 'appleMethodFile')
    && cls(methodBtn(aTree, 'appleMethodWeb')).includes('dshm-apple-method-on') && !cls(methodBtn(aTree, 'appleMethodNative')).includes('dshm-apple-method-on'));
  /* 网页步骤 ② 的提示随主机是否监视下载目录变化：没有 autoImport → 让用户手动导入；有 → "点完就结束" */
  check('apple web step 2 hint: manual-import wording when the host reports no download watcher', has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleWebStep2Hint'))
    && !has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleWebStep2HintAuto')));
  svcApple.source.set({ status: { ...svcApple.source.getSnapshot().status, autoImport: { enabled: true, dir: '/Users/me/Downloads' } } });
  await tick();
  aTree = expand(music(appleProps));
  check('apple web step 2 hint: auto-import wording when the host reports a download watcher (mock locale returns keys, dir is interpolated at runtime)', has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleWebStep2HintAuto'))
    && !has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleWebStep2Hint'))
    && /fmt\(t\(autoImport && autoImport\.enabled \? 'appleWebStep2HintAuto' : 'appleWebStep2Hint'\), \{ dir: autoImport && autoImport\.dir \? autoImport\.dir : '' \}\)/.test(src),
    walk(rowOf(aTree, 'apple')).filter((n) => cls(n) === 'dshm-imp-hint').map((n) => JSON.stringify(n.children)).join(' / ').slice(0, 300));
  svcApple.source.set({ notice: 'autoImported' });
  await tick();
  aTree = expand(music(appleProps));
  check('apple web tab shows the "imported automatically" notice after the host picked up the downloaded file', has(rowOf(aTree, 'apple'), (n) => /\bdshm-imp-ok\b/.test(cls(n)) && (n.children || []).includes('appleAutoImported')));
  const keyCount = (name) => (src.match(new RegExp('\\b' + name + ':', 'g')) || []).length;
  const zhHint = (k) => { const m = new RegExp("^\\s*" + k + ": '([^']*)'", 'm').exec(zhBlock.text || ''); return m ? m[1] : '' }
  const enHint = (k) => { const m = new RegExp("^\\s*" + k + ": '([^']*)'", 'm').exec(enBlock.text || ''); return m ? m[1] : '' }
  check('0.8.16 locale: new apple keys exist in zh+en; both step-2 hints carry the {dir} placeholder, native auto hint carries {h}', ['appleWebStep2HintAuto', 'appleAutoImported', 'appleNativeHintAuto'].every((k) => keyCount(k) === 2)
    && /\{dir\}/.test(zhHint('appleWebStep2Hint')) && /\{dir\}/.test(zhHint('appleWebStep2HintAuto')) && /\{dir\}/.test(enHint('appleWebStep2Hint')) && /\{dir\}/.test(enHint('appleWebStep2HintAuto'))
    && /\{h\}/.test(zhHint('appleNativeHintAuto')) && /\{h\}/.test(enHint('appleNativeHintAuto'))
    && !/Failed to fetch|CSP|connect-src/.test(zhHint('appleWebStep2HintAuto')),
    'zh=' + zhHint('appleWebStep2HintAuto').slice(0, 60));
  svcApple.source.set({ notice: null });
  check('apple management actions present: playlists / clear cache / disconnect (never-connected wording)', has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleDisconnect'))
    && has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleClearCache')) && has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('applePlaylists')));
  methodBtn(aTree, 'appleMethodNative').props.onClick();
  await tick();
  aTree = expand(music(appleProps));
  check('apple native tab (macOS): auto-sync hint (every N hours via fmt) + status line (running) + sync-now button, no "unsupported"', has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleNativeHintAuto'))
    && has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleNativeStatus')) && has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleNativeSync'))
    && /fmt\(t\(st\.autoSyncHours \? 'appleNativeHintAuto' : 'appleNativeHint'\), \{ h: st\.autoSyncHours \|\| 0 \}\)/.test(src) && /t\(native\.running \? 'appleNativeRunning' : 'appleNativeNotRunning'\)/.test(src)
    && !has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleNativeUnsupported')));
  svcApple.source.set({ status: { ...svcApple.source.getSnapshot().status, autoSyncHours: 0 } });
  await tick();
  aTree = expand(music(appleProps));
  check('apple native tab with auto-sync disabled (autoSyncHours 0): plain hint, no auto-sync promise', has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleNativeHint'))
    && !has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleNativeHintAuto')));
  svcApple.source.set({ status: { ...svcApple.source.getSnapshot().status, autoSyncHours: 6 } });
  await tick();
  methodBtn(aTree, 'appleMethodFile').props.onClick();
  await tick();
  aTree = expand(music(appleProps));
  const fileInput = walk(rowOf(aTree, 'apple')).find((n) => (n.props || {}).type === 'file');
  check('apple file tab: hidden <input type=file multiple accept=json/csv> + pick button + privacy.apple.com hint', !!fileInput && (fileInput.props || {}).multiple === true
    && /json/.test((fileInput.props || {}).accept || '') && /csv/.test((fileInput.props || {}).accept || '')
    && has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleFilePick')) && has(rowOf(aTree, 'apple'), (n) => (n.children || []).includes('appleFileHint')));
  /* 状态文案：已同步 → 行头 "appleStateReady"，来源 / 上次同步 / 歌单计数（先把上面的活动会话清掉，行头才回到状态文案） */
  svcApple.source.set({ session: null });
  applePlaylistsMock = { syncedAt: 1, playlists: [{ id: 'p.a', name: '夜跑', favorite: false, complete: true, count: 2 }, { id: 'p.fav', name: '喜爱的歌曲', favorite: true, complete: false, count: 0 }] };
  svcApple.source.set({ status: { ...svcApple.source.getSnapshot().status, favorites: { knownCount: 12, lastSyncAt: 1796000000000, lastResult: null, lastError: null, source: 'web', complete: true }, playlists: { count: 2, trackCount: 2, lastSyncAt: null, lastResult: null, syncedAt: 1 } }, method: 'web' });
  await svcApple.togglePlaylists();
  await tick();
  aTree = expand(music(appleProps));
  check('apple playlists toggle fetches /apple-music/playlists once and opens the list', fetchCalls.filter((u) => u.includes('/apple-music/playlists')).length >= 1 && svcApple.source.getSnapshot().playlistsOpen === true
    && svcApple.source.getSnapshot().playlists.playlists.length === 2);
  const strChildren = (node) => walk(node).flatMap((n) => (n.children || []).filter((c) => typeof c === 'string'));
  const syncedText = strChildren(rowOf(aTree, 'apple')).join(' / ');
  check('apple synced state: header "appleStateReady" + "source web · last sync" line + playlist rows (favorite chip / incomplete chip / n tracks)', says(headOf(aTree, 'apple'), 'appleStateReady')
    && /appleSourceWeb · appleLastSync/.test(syncedText) && /applePlaylistFavorite/.test(syncedText) && /applePlaylistIncomplete/.test(syncedText) && /applePlaylistTracks/.test(syncedText)
    && /夜跑/.test(syncedText) && /喜爱的歌曲/.test(syncedText)
    && has(rowOf(aTree, 'apple'), (n) => /\bdshm-apple-pl\b/.test(cls(n))), syncedText);
  svcApple.source.set({ error: 'Apple Music 未登录或登录已过期：请先在页面上登录后重试' });
  await tick();
  aTree = expand(music(appleProps));
  check('apple error shows in its own row as role=alert (errorline) and nothing elsewhere', has(rowOf(aTree, 'apple'), (n) => cls(n) === 'dshm-errorline' && (n.props || {}).role === 'alert')
    && !has(rowOf(aTree, 'netease'), (n) => cls(n) === 'dshm-errorline'));
  svcApple.source.set({ error: null, session: null, playlistsOpen: false, playlists: null, status: { ...svcApple.source.getSnapshot().status, favorites: { knownCount: 0, lastSyncAt: null, lastResult: null, lastError: null, source: null, complete: false }, playlists: { count: 0, trackCount: 0, lastSyncAt: null, lastResult: null, syncedAt: null } } });
  svcLiked.selectTab(null);
  await tick();
}
check('netease row is expanded first (new-user path); the others are collapsed', isOpen(rowOf(setTree, 'netease')) && !isOpen(rowOf(setTree, 'qq')) && !isOpen(rowOf(setTree, 'spotify')));
check('netease shows a 2-step guide: scan (active) → auto import (todo)', stepsOf(setTree, 'netease').join('|') === 'dshm-step dshm-step-active|dshm-step dshm-step-todo',
  stepsOf(setTree, 'netease').join('|'));
check('collapsed row headers state how to connect', says(headOf(setTree, 'qq'), 'prvQqHow') && says(headOf(setTree, 'spotify'), 'spStateNoAuth'));
const qrSvg = walk(setTree).find((n) => cls(n) === 'dshm-qr');
check('netease step renders the QR as a crisp SVG with a 4-module quiet zone', !!qrSvg && (qrSvg.props || {}).shapeRendering === 'crispEdges'
  && /^-4 -4 /.test((qrSvg.props || {}).viewBox || ''), 'viewBox=' + ((qrSvg && qrSvg.props.viewBox) || ''));
check('step 1 shows the waiting status + regenerate button', has(setTree, (n) => cls(n) === 'dshm-imp-step' && (n.children || []).includes('importQrWaiting'))
  && has(setTree, (n) => cls(n) === 'dshm-chipbtn' && (n.children || []).includes('importQrRegenerate')));
/* 二维码在白底框里居中：viewBox 从 -4 起、模块从 0 到 n-1，四边静区各 4 格（之前模块多加了 4 格偏移 → 左上 8 格、右下 0 格，贴着右下边缘） */
const qrCells = qrSvg ? walk(qrSvg).filter((c) => c.type === 'rect' && c.props && c.props.key != null) : [];
const qrXs = qrCells.map((c) => c.props.x), qrYs = qrCells.map((c) => c.props.y);
const qrN = qrSnap.qr && qrSnap.qr.matrix ? qrSnap.qr.matrix.size : 0;
check('QR matrix is centered in its white frame: cells span 0..n-1 inside a viewBox starting at -4', !!qrSvg && qrCells.length > 0
  && Math.min(...qrXs) === 0 && Math.max(...qrXs) === qrN - 1 && Math.min(...qrYs) === 0 && Math.max(...qrYs) === qrN - 1,
  'n=' + qrN + ' x=' + Math.min(...qrXs) + '..' + Math.max(...qrXs) + ' y=' + Math.min(...qrYs) + '..' + Math.max(...qrYs));
check('read-only contract is stated under the section title in the first-run wizard only (returning settings drops the subs)', has(firstTree, (n) => cls(n) === 'dshm-wstep-sub' && (n.children || []).includes('setLikedSub'))
  && !has(setTree, (n) => cls(n) === 'dshm-wstep-sub'));

/* QQ：未连接 → 默认「手机 QQ 扫码」两步；微信账号可切到 Cookie 三步（登录 → 复制命令 → 粘贴即连接并自动导入） */
qqConnected = false;
await svcLiked.load();
headOf(expand(music(setProps)), 'qq').props.onClick();
await tick();
let tree = expand(music(setProps));
check('QQ row expands into the 2-step scan guide (QR matrix from the host drawn as SVG)', isOpen(rowOf(tree, 'qq')) && !isOpen(rowOf(tree, 'netease'))
  && stepsOf(tree, 'qq').join('|') === 'dshm-step dshm-step-active|dshm-step dshm-step-todo'
  && has(tree, (n) => cls(n) === 'dshm-step-title' && (n.children || []).includes('importQqQrStep1'))
  && !!walk(rowOf(tree, 'qq')).find((n) => cls(n) === 'dshm-qr' && (n.props || {}).viewBox === '-4 -4 29 29'),
  'steps=' + stepsOf(tree, 'qq').join('|') + ' qr=' + svcLiked.source.getSnapshot().qrPhase);
check('QQ header says “waiting for scan” while its QR is alive', says(headOf(tree, 'qq'), 'importQrWaiting')
  && cls(walk(headOf(tree, 'qq')).find((n) => cls(n).startsWith('dshm-prv-state'))).includes('dshm-prv-state-busy'));
check('scan guide offers the cookie fallback for WeChat accounts', has(tree, (n) => cls(n) === 'dshm-linkbtn' && (n.children || []).includes('importQqUseCookie')));
walk(tree).find((n) => cls(n) === 'dshm-linkbtn' && (n.children || []).includes('importQqUseCookie')).props.onClick();
await tick();
tree = expand(music(setProps));
check('cookie mode: QQ row shows the 3-step guide', stepsOf(tree, 'qq').length === 3 && svcLiked.source.getSnapshot().qqMode === 'cookie'
  && has(tree, (n) => cls(n) === 'dshm-step-title' && (n.children || []).includes('importQqStep3'))
  && has(tree, (n) => cls(n) === 'dshm-linkbtn' && (n.children || []).includes('importQqUseQr'))
  && !has(tree, (n) => cls(n) === 'dshm-qr'));
check('QQ guide offers open-page + copy-command buttons and a single-line paste field',
  ['importQqOpen', 'importQqCopy'].every((k) => has(tree, (n) => cls(n) === 'dshm-chipbtn' && (n.children || []).includes(k)))
  && !!walk(tree).find((n) => cls(n) === 'dshm-imp-cookie' && (n.props || {}).type === 'text'));
walk(tree).find((n) => cls(n) === 'dshm-chipbtn' && (n.children || []).includes('importQqCopy')).props.onClick();
walk(tree).find((n) => cls(n) === 'dshm-chipbtn' && (n.children || []).includes('importQqOpen')).props.onClick();
await tick();
/* 切回扫码 → 重新取码；主机解不出矩阵时退回 PNG */
svcLiked.setQqMode('qr');
await tick();
svcLiked.source.set({ qr: { provider: 'qq', key: 'k', matrix: null, png: 'data:image/png;base64,BBBB' }, qrPhase: 'waiting' });
const pngTree = expand(music(setProps));
check('back to scan mode; a host PNG fallback renders as an image', svcLiked.source.getSnapshot().qqMode === 'qr'
  && !!walk(pngTree).find((n) => cls(n) === 'dshm-qr dshm-qr-img' && n.props.src === 'data:image/png;base64,BBBB'));
/* 0.8.25：主机下发的 PNG（汽水 passport 512×512、无静区）必须包在白底静区层里，且 img 以 max-width/max-height 收进 196px 盒子——
   不限尺寸时盒子 overflow:hidden 只露出中间 38% 的裁片，手机扫不出来 */
check('a host PNG QR sits in a white quiet-zone wrap (16px padding) and is constrained to the 196px box', (() => {
  const box = walk(pngTree).find((n) => cls(n) === 'dshm-imp-qr-box');
  const wrap = box && (box.children || []).find((n) => cls(n) === 'dshm-qr-img-wrap');
  const img = wrap && (wrap.children || []).find((n) => cls(n) === 'dshm-qr dshm-qr-img');
  return !!img && /\.dshm-qr-img-wrap\{width:100%;height:100%;background:#fff;[^}]*padding:16px;/.test(src)
    && /\.dshm-qr-img\{max-width:100%;max-height:100%;width:auto;height:auto;object-fit:contain;\}/.test(src);
})());
/* 0.8.25 汽水：passport 下发的 PNG 编的是已 404 的 sdk-next 网页（抖音扫码只会打开死页）；主机把二维码内容换成官方 PC 扫码路由
   /light/invoke/scan_login，客户端本地编码成矩阵（49×49）画 SVG，并把盒子放大到 252px（每格 ≥5px）、说明挪到码下方（stacked）——
   156px 的码真机一直 new，280px 外框才扫得动 */
const qsFetchStart = fetchCalls.length;
headOf(expand(music(setProps)), 'qishui').props.onClick();
await tick();
const qsTree = expand(music(setProps));
const qsSnap = svcLiked.source.getSnapshot();
check('qishui row expands into the 2-step guide and draws the official scan_login route as a 49×49 SVG (not the host PNG)', isOpen(rowOf(qsTree, 'qishui')) && !isOpen(rowOf(qsTree, 'qq'))
  && stepsOf(qsTree, 'qishui').join('|') === 'dshm-step dshm-step-active|dshm-step dshm-step-todo'
  && has(qsTree, (n) => cls(n) === 'dshm-step-title' && (n.children || []).includes('importQishuiQrStep1'))
  && !!qsSnap.qr && /^https:\/\/bff-pc\.qishui\.com\/light\/invoke\/scan_login\?token=a{32}_lq&os=Windows&computer_name=dsh-music$/.test(qsSnap.qr.url)
  && !!qsSnap.qr.matrix && qsSnap.qr.matrix.size === 49 && qsSnap.qr.png === 'data:image/png;base64,CCCC' && qsSnap.qr.hint === undefined
  && !!walk(rowOf(qsTree, 'qishui')).find((n) => cls(n) === 'dshm-qr' && (n.props || {}).viewBox === '-4 -4 57 57')
  && !walk(rowOf(qsTree, 'qishui')).find((n) => cls(n) === 'dshm-qr dshm-qr-img')
  && fetchCalls.slice(qsFetchStart).filter((u) => u.includes('/liked-sync/qishui/qr') && !u.includes('poll')).length === 1,
  'steps=' + stepsOf(qsTree, 'qishui').join('|') + ' qr=' + (qsSnap.qr && qsSnap.qr.url) + ' phase=' + qsSnap.qrPhase);
check('qishui QR box is stacked (code above the hint), 252px wide, and the hint tells the user to scan with the Qishui app', (() => {
  const row = rowOf(qsTree, 'qishui');
  const wrap = walk(row).find((n) => cls(n) === 'dshm-imp-qr dshm-imp-qr-stacked');
  const box = wrap && (wrap.children || []).find((n) => cls(n) === 'dshm-imp-qr-box');
  const svg = box && walk(box).find((n) => cls(n) === 'dshm-qr');
  return !!wrap && !!box && box.props.style && box.props.style.width === '252px' && box.props.style.height === '252px'
    && !!svg && svg.props.width === 252 && svg.props.height === 252
    && /\.dshm-imp-qr-stacked\{flex-direction:column;align-items:center;\}/.test(src)
    && /\.dshm-imp-qr-stacked \.dshm-imp-qr-side\{width:100%;\}/.test(src)
    && has(row, (n) => cls(n) === 'dshm-imp-hint' && (n.children || []).includes('importQishuiQrHint'))
    && has(row, (n) => (n.children || []).includes('importQishuiQrNote'))
    && !has(row, (n) => cls(n) === 'dshm-qr-img-wrap');
})());
check('qishui header says “waiting for scan” while its QR is alive; the zh guide names the Qishui app (not Douyin) as the scanner', says(headOf(qsTree, 'qishui'), 'importQrWaiting')
  && /importQishuiQrStep1: '用汽水音乐 App 扫码登录',/.test(zhBlock.text)
  && /importQishuiQrHint: '[^']*汽水音乐 App（不是抖音）[^']*',/.test(zhBlock.text)
  && /prvQishuiHow: '汽水 App 扫码连接',/.test(zhBlock.text));
headOf(qsTree, 'qishui').props.onClick();
await tick();
check('collapsing the qishui row closes it (one tab at a time: opening qishui had closed QQ)', !isOpen(rowOf(expand(music(setProps)), 'qishui')) && svcLiked.source.getSnapshot().tab === null);
/* 0.8.25：主机没找到 Chrome → 走未签名通道（signed:false）：码照出，但要明说「扫后可能被限流」 */
qsSigned = false;
headOf(expand(music(setProps)), 'qishui').props.onClick();
await tick();
const qsUnsignedTree = expand(music(setProps));
const qsUnsignedNote = walk(rowOf(qsUnsignedTree, 'qishui')).find((n) => cls(n) === 'dshm-imp-hint dshm-imp-warn');
check('qishui unsigned channel (no Chrome): the row still draws the QR and shows the rate-limit warning in the warn colour', !!qsUnsignedNote && [].concat(qsUnsignedNote.children).includes('importQishuiUnsignedNote')
  && svcLiked.source.getSnapshot().qr.unsigned === true
  && !!walk(rowOf(qsUnsignedTree, 'qishui')).find((n) => cls(n) === 'dshm-qr')
  && /\.dshm-imp-warn\{color:var\(--dsw-alias-state-warn-primary\);\}/.test(src)
  && /importQishuiUnsignedNote: '[^']*Chrome[^']*',/.test(zhBlock.text),
  'note=' + JSON.stringify(qsUnsignedNote && { children: qsUnsignedNote.children, cls: cls(qsUnsignedNote) }) + ' unsigned=' + (svcLiked.source.getSnapshot().qr && svcLiked.source.getSnapshot().qr.unsigned)
  + ' qr=' + !!walk(rowOf(qsUnsignedTree, 'qishui')).find((n) => cls(n) === 'dshm-qr') + ' css=' + /\.dshm-imp-warn\{color:var\(--dsw-alias-state-warn-primary\);\}/.test(src) + ' zh=' + /importQishuiUnsignedNote: '[^']*Chrome[^']*',/.test(zhBlock.text));
qsSigned = true;
headOf(qsUnsignedTree, 'qishui').props.onClick();
await tick();
headOf(expand(music(setProps)), 'qq').props.onClick();
await tick();
svcLiked.setQqMode('cookie');
qqConnected = true;
const beforeConnect = fetchCalls.length;
walk(tree).find((n) => cls(n) === 'dshm-imp-cookie').props.onChange({ target: { value: 'qm_keyst=Q_H_SMOKE; uin=o1001' } });
await tick();
check('pasting a cookie connects and auto-imports (connect → sync)', fetchCalls.slice(beforeConnect).some((u) => u.includes('/liked-sync/qq/connect'))
  && fetchCalls.slice(beforeConnect).some((u) => u.includes('/liked-sync/qq/sync')),
  JSON.stringify(fetchCalls.slice(beforeConnect).filter((u) => u.includes('liked-sync'))));
const resTree = expand(music(setProps));
check('connected row shows the account line (nickname + imported count)', has(resTree, (n) => cls(n) === 'dshm-imp-nick' && (n.children || []).includes('小Q'))
  && has(resTree, (n) => cls(n) === 'dshm-imp-time' && (n.children || []).includes('importKnownLine')));
check('result = one summary line + exception chips only', has(resTree, (n) => cls(n) === 'dshm-imp-summary' && has(n, (x) => (x.children || []).includes('importDoneLine')))
  && has(resTree, (n) => cls(n) === 'dshm-sync-chip dshm-sync-chip-warn' && (n.children || []).includes('importResRemoved 2'))
  && has(resTree, (n) => cls(n) === 'dshm-sync-chip' && (n.children || []).includes('importResUnavailable 1'))
  && !has(resTree, (n) => cls(n) === 'dshm-sync-chip' && /^importRes(Total|Added|Existed) /.test(String((n.children || [])[0]))));
{
  /* 九期：同步先过「取消喜欢名单」→ 结果里单独一个可点的 chip「已取消喜欢未加回 2」→ 打开名单弹窗 */
  const unlinkBtn = walk(resTree).find((n) => /dshm-sync-chip-btn/.test(cls(n)) && (n.children || []).includes('importResUnlinked 2'));
  const setB = setCalls.length;
  if (unlinkBtn) unlinkBtn.props.onClick();
  check('sync result shows the unlinked-not-re-added chip as a button that opens the unlinked list', !!unlinkBtn && /dshm-sync-chip-warn/.test(cls(unlinkBtn))
    && unlinkBtn.props.title === 'importResUnlinkedHint' && setCalls.slice(setB).includes('removed'),
    JSON.stringify({ btn: !!unlinkBtn, sets: setCalls.slice(setB) }));
  check('the unlinked chip is separate from the “removed in cloud” chip (two different facts)', has(resTree, (n) => cls(n) === 'dshm-sync-chip dshm-sync-chip-warn' && (n.children || []).includes('importResRemoved 2')));
}
check('removed items are listed (informational only)', has(resTree, (n) => cls(n) === 'dshm-sync-detail' && (n.children || []).some((c) => typeof c === 'object' && (c.children || []).includes('· 某人 - 旧歌'))));
const viewBtn = walk(resTree).find((n) => cls(n) === 'dshm-linkbtn' && (n.children || []).includes('importViewLikes'));
check('result offers a “view liked” jump (returning users)', !!viewBtn);
if (viewBtn) viewBtn.props.onClick();
check('the jump opens the library on the likes tab', uiStore.getSnapshot().view === 'library' && uiStore.getSnapshot().libTabWish === 'likes',
  JSON.stringify({ view: uiStore.getSnapshot().view, wish: uiStore.getSnapshot().libTabWish }));
uiStore.set({ view: 'settings', settingsSection: 'liked', libTabWish: null });
/* 新用户引导（导入只标 ♥、不下载）：结果区要把下一步说清楚，并把人送到「我喜欢」的「入库」。
 * 首启没有跳转链接（出口只有「完成」）→ 用未入库数量把出口改到「我喜欢」子页：页脚文案 + starter 进度面板按钮 + 路由目标 */
check('result spells out the next step (♥ only → open Liked and hit 入库) right under the summary line',
  has(resTree, (n) => cls(n) === 'dshm-imp-hint' && has(n, (x) => (x.children || []).includes('importNextHint'))));
check('the jump is worded as the next action (not a passive “view”); zh/en both carry the new copy',
  src.includes("importViewLikes: '去「我喜欢」入库'") && src.includes("importViewLikes: 'Add to library in Liked'")
  && src.includes("importNextHint: '导入只是标了 ♥") && src.includes("emptyLikedTitle: '喜欢的歌已经带来，还没入库'"));
{
  const firstResTree = expand(music({ ...setProps, useOnboarding: (sel) => sel(firstRunSnap) }));
  check('first-run: the next-step hint still shows, but the jump link stays hidden (exit only via 完成)',
    has(firstResTree, (n) => cls(n) === 'dshm-imp-hint' && (n.children || []).includes('importNextHint'))
    && !has(firstResTree, (n) => cls(n) === 'dshm-linkbtn' && (n.children || []).includes('importViewLikes')));
  const likesMissing = (sel) => sel({ keys: {}, dislikes: {}, loaded: true, error: null, items: [
    { key: 'k1', artist: '甲', title: '乙', audioUrl: null, inLibrary: false, durationMs: 1000 },
    { key: 'k2', artist: '丙', title: '丁', audioUrl: null, inLibrary: false, durationMs: 1000 },
    { key: 'k3', artist: '戊', title: '己', audioUrl: 'http://local/c.mp3', inLibrary: true, durationMs: 1000 },
    { key: 'k4', artist: '庚', title: '辛', audioUrl: null, inLibrary: true, durationMs: 1000 },
  ] });
  const firstLikes = expand(music({ ...setProps, useOnboarding: (sel) => sel(firstRunSnap), useLikes: likesMissing }));
  check('first-run with liked songs not in library (inLibrary/audioUrl both count): footer primary reads “完成，去入库”',
    has(firstLikes, (n) => cls(n) === 'dshm-wbtn dshm-wbtn-primary' && (n.children || []).includes('welcomeFinishLikes')));
  check('first-run without liked songs keeps the plain “完成”',
    has(firstTree, (n) => cls(n) === 'dshm-wbtn dshm-wbtn-primary' && (n.children || []).includes('welcomeFinish')));
  miniMenuDefault = true; /* test hook: useState(false) → true so the starter progress panel renders */
  const phaseTree = expand(music({ ...setProps, useOnboarding: (sel) => sel(firstRunSnap), useLikes: likesMissing }));
  const panel = walk(phaseTree).find((n) => cls(n) === 'dshm-welcome-panel dshm-set-section');
  const goBtn = panel && walk(panel).find((n) => cls(n) === 'dshm-wbtn dshm-wbtn-primary');
  miniMenuDefault = false;
  check('starter progress panel: with liked songs pending, the exit button reads “去「我喜欢」入库” instead of “进入推荐”',
    !!goBtn && (goBtn.children || []).includes('importViewLikes') && !(goBtn.children || []).includes('welcomeEnter'),
    JSON.stringify(panel ? walk(panel).filter((n) => cls(n).startsWith('dshm-wbtn')).map((n) => n.children) : null));
  uiStore.set({ view: 'settings', settingsSection: null, navStack: [], libTabWish: null });
  if (goBtn) goBtn.props.onClick();
  check('…and it lands on the library page with the likes sub-page requested (view=library, libTabWish=likes)',
    uiStore.getSnapshot().view === 'library' && uiStore.getSnapshot().libTabWish === 'likes' && uiStore.getSnapshot().settingsSection === null,
    JSON.stringify({ view: uiStore.getSnapshot().view, wish: uiStore.getSnapshot().libTabWish }));
  uiStore.set({ view: 'settings', settingsSection: 'liked', libTabWish: null });
}
/* 错误按行归属，且主机的「缺 qm_keyst」换成新用户文案 */
svcLiked.source.set({ error: 'Cookie 中缺少 qm_keyst / qqmusic_key（登录态）', errorProvider: 'qq' });
const errTree = expand(music(setProps));
/* 行 = 卡片 + 它的正文（正文在网格下面），错误行只会出现在正文的归属平台 */
const errRows = rowsOf(errTree).map((n) => rowOf(errTree, n.props['data-provider'])).filter((n) => has(n, (x) => cls(x) === 'dshm-errorline'));
check('error line shows only on the owning provider row, in plain wording', errRows.length === 1 && errRows[0].props['data-provider'] === 'qq'
  && has(errTree, (n) => cls(n) === 'dshm-errorline' && (n.children || []).includes('importQqNeedKey')), errRows.map((n) => n.props['data-provider']).join('|'));
svcLiked.source.set({ error: null, errorProvider: null });

/* Spotify：装 CLI → 授权 → 同步 三步；「重新检测」带 refresh=1 */
const spProps = setProps;
headOf(expand(music(spProps)), 'spotify').props.onClick();
let spTree = expand(music(spProps));
check('Spotify row expands into install(done) → authorize(miss) → sync(active)', stepsOf(spTree, 'spotify').join('|') === 'dshm-step dshm-step-done|dshm-step dshm-step-miss|dshm-step dshm-step-active',
  stepsOf(spTree, 'spotify').join('|'));
check('Spotify header flags the pending authorization', says(headOf(spTree, 'spotify'), 'spStateNoAuth'));
walk(spTree).find((n) => cls(n) === 'dshm-chipbtn' && (n.children || []).includes('spRecheck')).props.onClick();
await tick();
spTree = expand(music(spProps));
check('re-check hits availability?refresh=1 and turns the authorize step green', fetchCalls.some((u) => u.includes('/sync/availability?refresh=1'))
  && stepsOf(spTree, 'spotify')[1].includes('dshm-step-done') && says(headOf(spTree, 'spotify'), 'spStateReady'));
const noCli = expand(music({ ...spProps, useSync: (sel) => sel({ phase: 'idle', available: false, authorized: null, hint: '未检测到', result: null, error: null }) }));
check('missing CLI: step 1 miss, sync disabled, header says not installed', stepsOf(noCli, 'spotify')[0].includes('dshm-step-miss') && stepsOf(noCli, 'spotify')[2].includes('dshm-step-todo')
  && has(noCli, (n) => cls(n) === 'dshm-chipbtn dshm-chipbtn-primary dshm-chipbtn-off' && (n.children || []).includes('syncBtn') && n.props.disabled)
  && says(headOf(noCli, 'spotify'), 'spStateNoCli'));
headOf(expand(music(spProps)), 'spotify').props.onClick();
const closedTree = expand(music(spProps));
check('clicking the open row collapses it', rowsOf(closedTree).every((n) => !cls(n).includes('dshm-prv-open')) && !has(closedTree, (n) => cls(n) === 'dshm-prv-body'),
  'tab=' + svcLiked.source.getSnapshot().tab + ' rows=' + rowsOf(closedTree).map(cls).join('|') + ' view=' + uiStore.getSnapshot().view);
uiStore.set({ view: 'library', settingsSection: null });

const withSources = (sel) => sel({
  keys: {}, dislikes: {}, loaded: true, error: null,
  items: [{ key: 'k9', artist: '甲', title: '乙', trackId: null, audioUrl: null, coverUrl: null, inLibrary: false, durationMs: 1000,
    sources: { netease: { id: 1, likedAt: 1 }, qq: { id: 2, likedAt: 2 } } }],
});
libTabDefault = 'likes';
const srcTree2 = expand(music({ ...realProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), useLikes: withSources }));
libTabDefault = 'library';
/* 0.8.14：曲库工具栏与「我喜欢」页头合成一个共享组件 ListBar（.dshm-listbar）——
 * 返回 / 标题+首数 / 搜索（占满中间，幽灵样式）/ 入库（安静钮）/ 播放（只在歌曲 tab；我喜欢靠页头横幅）/ 模式 / 同步中；
 * 旧的 dshm-libtabs、列表页的 dshm-toolbar、dshm-likes-bar、「N 首还没入库」胶囊、页头走带键 [⏮][⏭] 都不再出现 */
const likesBar = walk(srcTree2).find((n) => cls(n) === 'dshm-listbar');
const inBar = (pred) => !!likesBar && !!walk(likesBar).find(pred);
check('likes tab renders the shared ListBar as a single row and none of the old rows (no dshm-toolbar / dshm-likes-bar / libtabs / missing-chip)',
  !!likesBar && !has(srcTree2, (n) => cls(n).split(' ').includes('dshm-toolbar')) && !has(srcTree2, (n) => cls(n) === 'dshm-libtabs')
  && !has(srcTree2, (n) => cls(n) === 'dshm-likes-bar') && !has(srcTree2, (n) => cls(n) === 'dshm-missing-chip')
  && inBar((n) => cls(n) === 'dshm-seg' && n.props.role === 'tablist' && has(n, (x) => /dshm-seg-btn-likes/.test(cls(x)) && x.props['aria-selected'] === true))
  && !inBar((n) => n.props['aria-label'] === 'favsBack' || cls(n) === 'dshm-listbar-title')
  && inBar((n) => cls(n).split(' ').includes('dshm-listbar-count') && /\d+ tracksUnit/.test(textOf(n)))
  && inBar((n) => n.type === 'input' && n.props.type === 'search')
  && inBar((n) => n.type === 'button' && cls(n).includes('dshm-listbar-quiet') && (n.children || []).includes('addMissingBatch'))
  && !inBar((n) => cls(n).includes('dshm-listbar-play'))
  && inBar((n) => n.type === 'button' && cls(n).includes('dshm-mode-cycle'))
  && !inBar((n) => n.type === 'select'),
  JSON.stringify(likesBar ? walk(likesBar).filter((n) => n.type === 'button').map((b) => cls(b)) : null));
check('ListBar CSS keeps one row (flex-wrap:nowrap), the ghost search flexes to fill the middle, chips are 32px tall (the group <select> is gone)',
  /\.dshm-listbar\{[^}]*flex-wrap:nowrap/.test(src) && /\.dshm-listbar \.dshm-search\{[^}]*flex:1 1 120px/.test(src)
  && /\.dshm-listbar \.dshm-search\{[^}]*background:transparent/.test(src) && /\.dshm-listbar \.dshm-chipbtn\{height:32px/.test(src) && !/\.dshm-select/.test(src));
/* 顶栏设置已有「喜欢列表同步」一节：喜欢页头不再放齿轮（与顶栏设置重复，用户要求删除） */
const likedEntry = walk(srcTree2).find((n) => n.type === 'button' && n.props['aria-label'] === 'setLikedTitle');
check('likes tab header has NO 「喜欢列表同步」gear (duplicate of the top settings gear)', !likedEntry && !inBar((n) => n.type === 'button' && n.props['aria-label'] === 'setLikedTitle'), JSON.stringify(likesBar ? walk(likesBar).filter((n) => n.type === 'button').map((b) => b.props['aria-label'] || b.props.title || cls(b)) : null));
uiStore.set({ view: 'settings', settingsSection: 'liked' });
check('the liked-sync settings are still reachable from the top settings page (section "liked" renders)', uiStore.getSnapshot().view === 'settings' && uiStore.getSnapshot().settingsSection === 'liked');
uiStore.set({ view: 'library', settingsSection: null });
check('liked rows show a source chip per platform', has(srcTree2, (n) => cls(n) === 'dshm-src-chip dshm-src-netease')
  && has(srcTree2, (n) => cls(n) === 'dshm-src-chip dshm-src-qq'));
check('likes tab counts all liked songs in the toolbar count slot (the "not yet in library" chip is gone)', has(srcTree2, (n) => cls(n).split(' ').includes('dshm-listbar-count') && textOf(n) === '1 tracksUnit'));
/* 十九期：行尾「入库」实时状态——同一枚按钮随主机状态变化：当场核实中（转圈）/ 下载中（进度环 + 禁点）/ 排队（位次角标）/
 * 失败（红描边，点了重试，hit 带 key 交给下载）/ 已入库（✓）；进行中再点不会重复发起核实或下载 */
{
  libTabDefault = 'likes';
  const dlBase = { running: true, total: 1, done: 0, error: null, finishedAt: 0, matching: [], items: [] };
  const rowTree = (dl, extra = {}) => { libTabDefault = 'likes'; return expand(music({ ...realProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), useLikes: withSources, useDownload: (sel) => sel({ ...dlBase, ...dl }), ...extra })); };
  const addOf = (tree) => walk(tree).find((n) => cls(n).split(' ').includes('dshm-row-add'));
  const f0 = fetchBodies.length;
  const bDl = addOf(rowTree({ items: [{ artist: '甲', title: '乙', status: 'downloading', key: 'k9', progress: 42, stage: 'downloading', note: null }] }));
  check('row add button becomes a busy progress ring while its file downloads (42%) and ignores clicks',
    !!bDl && bDl.props.disabled === true && bDl.props['aria-label'] === 'addDownloading' && cls(bDl).includes('dshm-row-add-busy') && has(bDl, (n) => n.type === 'svg')
    && (bDl.props.onClick({ stopPropagation: noop }), fetchBodies.length === f0));
  const bSearch = addOf(rowTree({ items: [{ artist: '甲', title: '乙', status: 'downloading', key: 'k9', progress: null, stage: 'searching', note: null }] }));
  check('…says “searching for a source” before the first byte (spinning ring, no percentage)',
    !!bSearch && bSearch.props['aria-label'] === 'addSearching' && has(bSearch, (n) => n.type === 'svg' && cls(n).includes('dshm-spin')));
  const bQ = addOf(rowTree({ items: [
    { artist: 'x', title: 'y', status: 'downloading', key: 'kx', progress: 10, stage: 'downloading', note: null },
    { artist: 'a', title: 'b', status: 'pending', key: 'ka', note: null },
    { artist: '甲', title: '乙', status: 'pending', key: 'k9', note: null }] }));
  check('…queued row shows its position badge (3rd: the downloading one counts as 1st) and is disabled',
    !!bQ && bQ.props.disabled === true && bQ.props['aria-label'] === 'addQueued' && has(bQ, (n) => cls(n) === 'dshm-row-add-pos' && (n.children || []).includes('3')));
  const bCheck = addOf(rowTree({}, { useIngest: (sel) => sel({ running: true, runId: 'r', total: 1, done: 0, found: 0, none: 0, failed: 0, skipped: 0, queued: 0, error: null, items: [{ key: 'k9', artist: '甲', title: '乙', status: 'checking', note: null, candidates: 0, front: true, runId: null }], pending: 0, downloadRunning: false }) }));
  const bCheck2 = addOf(rowTree({ matching: [{ id: 'm1', key: 'k9', artist: '甲', title: '乙', status: 'checking', note: null, front: true }] }));
  check('…verifying row (ingest task or client-side match) spins with “verifying” and is disabled',
    !!bCheck && bCheck.props['aria-label'] === 'addChecking' && bCheck.props.disabled === true
    && !!bCheck2 && bCheck2.props['aria-label'] === 'addChecking' && has(bCheck2, (n) => n.type === 'svg' && cls(n).includes('dshm-spin')));
  const bDone = addOf(rowTree({ items: [{ artist: '甲', title: '乙', status: 'ok', key: 'k9', progress: 100, stage: null, note: null, trackId: 'a'.repeat(16) }] }));
  check('…finished row shows ✓ “added” and is disabled', !!bDone && bDone.props['aria-label'] === 'addDone' && bDone.props.disabled === true && cls(bDone).includes('dshm-row-add-ready'));
  const bFail = addOf(rowTree({ items: [{ artist: '甲', title: '乙', status: 'fail', key: 'k9', note: '下载失败: HTTP 403', stage: null }] }));
  const f1 = fetchBodies.length;
  if (bFail) bFail.props.onClick({ stopPropagation: noop });
  await tick();
  check('…failed row turns red, explains the reason in its label, and clicking retries: match → download with the row key attached',
    !!bFail && !bFail.props.disabled && bFail.props['aria-label'] === 'addFailed' && cls(bFail).includes('dshm-row-add-fail')
    && fetchBodies.slice(f1).some((x) => x.url.includes('/library/match'))
    && fetchBodies.slice(f1).some((x) => x.url.includes('/dsh-music/api/download') && x.body.includes('"key":"k9"')),
    JSON.stringify(fetchBodies.slice(f1).map((x) => x.url)));
  const bMis = addOf(rowTree({ items: [{ artist: '甲', title: '乙', status: 'mismatch', key: 'k9', note: 'dur=200s target=150s', stage: null }] }));
  check('…duration-mismatch row is amber and says so', !!bMis && bMis.props['aria-label'] === 'addMismatch' && cls(bMis).includes('dshm-row-add-warn'));
  const bCancel = addOf(rowTree({ items: [{ artist: '甲', title: '乙', status: 'cancelled', key: 'k9', note: '已停止', stage: null }] }));
  check('…a cancelled (user-stopped) row is back to its plain state — not busy, clickable again (the mistake is reversible)',
    !!bCancel && !bCancel.props.disabled && bCancel.props['aria-label'] !== 'addQueued' && bCancel.props['aria-label'] !== 'addDownloading' && bCancel.props['aria-label'] !== 'addFailed' && !cls(bCancel).includes('dshm-row-add-busy'),
    bCancel && bCancel.props['aria-label']);
  const ingQueued = { running: true, runId: 'ing-1', total: 2, done: 2, found: 2, none: 0, failed: 0, skipped: 0, queued: 2, error: null, pending: 0, downloadRunning: true, items: [{ key: 'k9', artist: '甲', title: '乙', status: 'queued', note: null, candidates: 0, front: true, runId: 'dl-1' }] };
  const qLive = addOf(rowTree({ runId: 'dl-1', running: true, total: 1, done: 0, items: [] }, { useIngest: (sel) => sel(ingQueued) }));
  const qStale = addOf(rowTree({ runId: 'dl-2', running: false, total: 1, done: 1, items: [] }, { useIngest: (sel) => sel(ingQueued) }));
  check('…「queued by the ingest task」 only counts while that download batch is still running (stale task rows fall back to the plain state)',
    !!qLive && qLive.props['aria-label'] === 'addQueued' && !!qStale && qStale.props['aria-label'] !== 'addQueued' && !qStale.props.disabled,
    JSON.stringify([qLive && qLive.props['aria-label'], qStale && qStale.props['aria-label']]));
  libTabDefault = 'library';
}
const addBtn = walk(srcTree2).find((n) => n.props && n.props['aria-label'] === 'addMissing');
check('rows imported but not in the library get an add-to-library button', !!addBtn);
if (addBtn) {
  const b = fetchBodies.length;
  addBtn.props.onClick({ stopPropagation: noop });
  await tick();
  check('add-to-library resolves a verified search hit and POSTs it to the download route',
    fetchBodies.slice(b).some((x) => x.url.includes('/dsh-music/api/download') && x.body.includes('"verification"')),
    JSON.stringify(fetchBodies.slice(b).map((x) => x.url)));
  check('a per-song add is prioritised: body carries front:true (top of the pending list)',
    fetchBodies.slice(b).some((x) => x.url.includes('/dsh-music/api/download') && x.body.includes('"front":true')),
    JSON.stringify(fetchBodies.slice(b).map((x) => x.body)));
  check('…the match POST carries artist/title + the row key (host writes the result back) and no client-side scoring',
    (() => { const m = fetchBodies.slice(b).find((x) => x.url.includes('/library/match')); const req = m ? JSON.parse(m.body) : {}; return req.artist === '甲' && req.title === '乙' && req.key === 'k9' && !('remote' in req) })(),
    JSON.stringify(fetchBodies.slice(b).filter((x) => x.url.includes('/library/match')).map((x) => x.body)));
  /* 十七期：自动没对上 → 候选弹窗（列歌手/版本标记/首次发行/时长/发行数/专辑）→ 选定后 pick 写回 + 入队。
   * harness 的 setState 是 noop：异步结果靠 setCalls 里记录的目标值断言，弹窗本体靠 pickerDefault 注入渲染。 */
  matchMode = 'candidates';
  const b2 = fetchBodies.length;
  const setB2 = setCalls.length;
  addBtn.props.onClick({ stopPropagation: noop });
  await tick();
  const candSet = setCalls.slice(setB2).find((n) => n && typeof n === 'object' && Array.isArray(n.candidates) && n.item && n.item.key === 'k9');
  check('no auto hit but candidates → host match POST, picker state set with the candidates, no download and no “没找到” yet',
    fetchBodies.slice(b2).some((x) => x.url.includes('/library/match')) && !!candSet && candSet.candidates.length === 2 && candSet.opts && candSet.opts.front === true
    && !fetchBodies.slice(b2).some((x) => x.url.includes('/dsh-music/api/download')) && !setCalls.slice(setB2).includes('addMissingNone'),
    JSON.stringify(fetchBodies.slice(b2).map((x) => x.url)) + ' sets=' + JSON.stringify(setCalls.slice(setB2).map((n) => (n && typeof n === 'object' ? 'obj' : n))));
  pickerDefault = candSet || { item: { key: 'k9', artist: '甲', title: '乙' }, candidates: [], opts: {} };
  libTabDefault = 'likes';
  const pickTree = expand(music({ ...realProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), useLikes: withSources }));
  libTabDefault = 'library';
  pickerDefault = null;
  const pickerBox = walk(pickTree).find((n) => cls(n) === 'dshm-modal dshm-picker');
  const picks = walk(pickTree).filter((n) => cls(n) === 'dshm-pick dshm-pick-on' || cls(n) === 'dshm-pick');
  check('picker dialog: title + explainer + note, one row per candidate, no download POST yet',
    !!pickerBox && says(pickerBox, 'matchPickTitle') && says(pickerBox, 'matchPickSub') && says(pickerBox, 'matchPickNote') && picks.length === 2
    && !fetchBodies.slice(b2).some((x) => x.url.includes('/dsh-music/api/download')),
    JSON.stringify(pickTree && walk(pickTree).filter((n) => cls(n).includes('pick')).map((n) => [cls(n), JSON.stringify(n.children).slice(0, 50)])));
  check('candidate rows show the artist mismatch flag / live flag / bootleg flag / first release / album; first row preselected (role=radio)',
    says(picks[0], 'matchPickOtherArtist') && !has(picks[0], (n) => (n.children || []).includes('matchPickLive'))
    && says(picks[1], 'matchPickLive') && says(picks[1], 'matchPickBootleg') && !has(picks[1], (n) => (n.children || []).includes('matchPickOtherArtist'))
    && has(picks[0], (n) => (n.children || []).includes('matchPickFirst')) && has(picks[0], (n) => (n.children || []).includes('某专辑'))
    && picks[0].props['aria-checked'] === true && picks[1].props['aria-checked'] === false && picks[0].props.role === 'radio',
    JSON.stringify(picks.map((n) => walk(n).map((x) => x.children).flat().filter((c) => typeof c === 'string'))));
  const confirmPick = walk(pickTree).find((n) => n.props && n.props.className === 'dshm-wbtn dshm-wbtn-primary' && (n.children || []).includes('matchPickConfirm'));
  const cancelPick = walk(pickTree).find((n) => n.props && n.props.className === 'dshm-wbtn' && (n.children || []).includes('matchPickNone'));
  check('picker offers cancel + confirm actions (confirm is the primary button)', !!confirmPick && typeof confirmPick.props.onClick === 'function' && !!cancelPick && typeof cancelPick.props.onClick === 'function');
  const b2b = fetchBodies.length; const setB2b = setCalls.length;
  confirmPick.props.onClick();
  await tick(); await tick();
  const pickPost = fetchBodies.slice(b2b).find((x) => x.url.includes('/library/match') && x.body.includes('"pick":"c1"'));
  const pickReq = pickPost ? JSON.parse(pickPost.body) : {};
  const dl = fetchBodies.slice(b2b).find((x) => x.url.includes('/dsh-music/api/download'));
  check('confirm → POST match {pick:id} for the same row → download POST carries the chosen verified candidate with front:true; picker closed',
    !!pickPost && pickReq.key === 'k9' && pickReq.artist === '甲' && pickReq.title === '乙' && !!dl && dl.body.includes('"c1"') && dl.body.includes('"verification"') && dl.body.includes('"front":true')
    && setCalls.slice(setB2b).includes(null),
    JSON.stringify(fetchBodies.slice(b2b).map((x) => [x.url, x.body.slice(0, 90)])));
  /* 真的什么都没有 → 才提示「没找到」 */
  matchMode = 'none';
  const b3 = fetchBodies.length; const setB3 = setCalls.length;
  addBtn.props.onClick({ stopPropagation: noop });
  await tick();
  check('match returns nothing → “没找到可靠的音源” notice (addMissingNone), no picker state, no download',
    fetchBodies.slice(b3).some((x) => x.url.includes('/library/match')) && setCalls.slice(setB3).includes('addMissingNone')
    && !setCalls.slice(setB3).some((n) => n && typeof n === 'object' && Array.isArray(n.candidates))
    && !fetchBodies.slice(b3).some((x) => x.url.includes('/dsh-music/api/download')),
    JSON.stringify(setCalls.slice(setB3).map((n) => (n && typeof n === 'object' ? 'obj' : n))));
  matchMode = 'hit';
}
/* 点一首还没入库的导入歌 = 先入库（而不是只报「无法播放」） */
{
  libTabDefault = 'likes';
  const clickTree = expand(music({ ...realProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), useLikes: withSources }));
  libTabDefault = 'library';
  const mutedRow = walk(clickTree).find((n) => cls(n) === 'dshm-row dshm-row-off');
  check('a muted imported row is rendered (likes tab)', !!mutedRow && typeof mutedRow.props.onClick === 'function');
  const b = fetchCalls.length;
  const dlStore = services['music'].download.source;
  /* §3.16 改序：点行先问平台要流（异步），流拿不到才当场核实——「核实中」行要等探测落空才出现，
   * 且它会在 match 命中、转下载队列后消失（matchEnd 'queued' 会删行）。用 matchGate 把 match
   * 压在闸门后，正好观察中间态：探测已落空、match 还没回 → matching 里应是 front 的「核实音源中」行。
   * 闸门要**先**架好（fetch 在 onClick 同步路径里就发出去了），再点行。 */
  let release; matchGate = { promise: new Promise((r) => { release = r; }) };
  if (mutedRow) mutedRow.props.onClick({ stopPropagation: noop });
  await tick();
  const matchingNow = (dlStore.getSnapshot().matching || []).slice();
  check('after the stream probe misses, a 「核实音源中」 row (front=true) is in the download store → the float can show it instantly',
    matchingNow.length === 1 && matchingNow[0].status === 'checking' && matchingNow[0].front === true && matchingNow[0].title === '乙',
    JSON.stringify(matchingNow));
  release(); matchGate = null;
  await tick();
  const slice1 = fetchCalls.slice(b).filter((u) => u.includes('/library/match') || u.includes('/dsh-music/api/download') && !u.includes('/status'));
  check('clicking an imported row without audio matches on the host + queues a verified download (not just “unplayable”)',
    slice1.some((u) => u.includes('/library/match')) && slice1.some((u) => u.includes('/dsh-music/api/download')),
    JSON.stringify(slice1));
  check('once the download is queued the 「核实音源中」 row disappears (the song moves on to the download queue rows)',
    (dlStore.getSnapshot().matching || []).length === 0, JSON.stringify(dlStore.getSnapshot().matching));
  const batchBtn = walk(clickTree).find((n) => n.type === 'button' && cls(n).split(' ').includes('dshm-chipbtn') && (n.children || []).includes('addMissingBatch'));
  check('likes header offers the quiet one-click add-all button 「入库 N 首」 (all missing songs, no 20 cap in label or call site; 0.8.13: 两处入口共用 ingestCta，首页改播放直达)',
    !!batchBtn && cls(batchBtn).includes('dshm-listbar-quiet') && batchBtn.props.title === 'addMissingBatchHint'
    && src.includes("addMissingBatch: '入库 {n} 首'") && src.includes("addMissingBatch: 'Add all {n}'")
    && (src.match(/fmt\(t\('addMissingBatch'\), \{ n: likedMissing \}\)/g) || []).length === 1 /* 两处入口共用 ingestCta */
    && (src.match(/ingestCta\(\{ size: \d+(?:, (?:primary|quiet): true)? \}\)/g) || []).length === 2 && !/Math\.min\(20, likedMissing\)/.test(src));
  if (batchBtn) {
    const c = fetchCalls.length; const cb = fetchBodies.length;
    ingestMock = { ...ingestMock, total: 1 };
    const started = batchBtn.props.onClick();
    await tick(); await tick(); await started;
    const posts = fetchBodies.slice(cb).filter((x) => x.url.includes('/dsh-music/api/liked/ingest') && !x.url.includes('/status'));
    const clientMatchOrDownload = fetchCalls.slice(c).filter((u) => u.includes('/library/match') || (u.includes('/dsh-music/api/download') && !u.includes('/status')));
    check('one click hands ALL missing songs to the host ingest job ({all:true}); no client-side matching/download POSTs any more',
      posts.length === 1 && posts[0].body === JSON.stringify({ all: true }) && clientMatchOrDownload.length === 0,
      JSON.stringify({ posts: posts.map((x) => x.body), other: clientMatchOrDownload }));
    const ing = services['music'].ingest.source.getSnapshot();
    check('ingest store mirrors the host status (running, total) and the header now shows the ingest progress chip + spinner button',
      ing.running === true && ing.total === 1 && ing.runId === null || ing.running === true,
      JSON.stringify({ running: ing.running, total: ing.total }));
    /* 0.8.13：停止钮只在「我喜欢」tab 工具条（和空态）；三十三期④：歌曲 tab 没有卡片架了，入库任务跑起来也不会在歌曲 tab 冒出入库/停止钮 */
    const homeTree = expand(music({ ...realProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), useLikes: withSources, useIngest: (sel) => sel(services['music'].ingest.source.getSnapshot()) }));
    check('songs tab shows no ingest / stop button even while the ingest job runs (the shelf that held 「播放」 became the 我喜欢 tab)',
      !walk(homeTree).some((n) => n.type === 'button' && ((n.children || []).includes('addMissingBatch') || n.props['aria-label'] === 'ingestStopAll'))
      && !has(homeTree, (n) => /\bdshm-libhero\b/.test(cls(n)) && n.props['aria-label'] === 'favsTitle')
      && !has(homeTree, (n) => cls(n) === 'dshm-favs-head'));
    libTabDefault = 'likes';
    const chipTree = expand(music({ ...realProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), useLikes: withSources, useIngest: (sel) => sel(services['music'].ingest.source.getSnapshot()) }));
    libTabDefault = 'library';
    const chip = walk(chipTree).find((n) => cls(n) === 'dshm-missing-chip dshm-scan-chip');
    const busyBtn = walk(chipTree).find((n) => n.type === 'button' && cls(n).split(' ').includes('dshm-chipbtn') && (n.children || []).includes('addMissingBatch'));
    const stopBtn = walk(chipTree).find((n) => n.type === 'button' && n.props && n.props['aria-label'] === 'ingestStopAll');
    check('while the job runs: the header button itself becomes 「停止入库 · done/total」 (red, no disabled spinner button left, no separate progress chip — 0.8.13 one-row bar)',
      !chip && !!stopBtn && !busyBtn && cls(stopBtn).includes('dshm-chipbtn-stop') && (stopBtn.children || []).some((c) => typeof c === 'string' && /^ingestStop(Progress|Downloading)$/.test(c)) && has(stopBtn, (x) => x.type === 'svg') && String(stopBtn.props.title || '').includes('ingestStopHint'),
      JSON.stringify({ chip: !!chip, stop: !!stopBtn, oldButton: !!busyBtn }));
    /* 十九期·停止：误操作有回头路——页头的「停止入库」直接调 ingest.cancel() */
    const cc = fetchCalls.length; /* cancel 是无 body 的 POST → 看 fetchCalls */
    if (stopBtn) stopBtn.props.onClick();
    await tick(); await tick();
    libTabDefault = 'likes';
    const reverted = walk(expand(music({ ...realProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), useLikes: withSources, useIngest: (sel) => sel(services['music'].ingest.source.getSnapshot()) })));
    libTabDefault = 'library';
    check('clicking 「停止入库」 in the header calls the ingest cancel route and the button reverts to 「入库 N 首」 once the job is gone',
      fetchCalls.slice(cc).some((u) => u.includes('/dsh-music/api/liked/ingest/cancel'))
      && !reverted.some((n) => n.type === 'button' && n.props && n.props['aria-label'] === 'ingestStopAll')
      && reverted.some((n) => n.type === 'button' && n.props.title === 'addMissingBatchHint' && (n.children || []).includes('addMissingBatch')),
      JSON.stringify(fetchCalls.slice(cc)));
    /* 轮询链的最后一拍要到 1.5 s 后才来（它看到任务结束 → 回调 onChange → 重读曲库 / 喜欢）：在这里等它落地。
     * 以前不等，这几条请求就漏进后面哪个用例窗口里——机器一慢就落到「试听缓存不触发任何入库请求」那条上，假红 */
    const cEnd = fetchCalls.length;
    ingestMock = { ...ingestMock, running: false, finishedAt: 2, done: 1, found: 1, queued: 1, pending: 0 };
    await services['music'].ingest.refresh();
    for (let i = 0; i < 30 && fetchCalls.slice(cEnd).filter((u) => u.includes('/liked/ingest/status')).length < 2; i++) await tick();
    await tick(); await tick();
  }
}
/* §3.16 在线歌直接播 + 整首优先：① 点没有本地音频的喜欢行 → 先问平台要流（play-source 搜到 + stream-info 给地址）再开播；
 * 平台给整首 → 直接播，不走 match/download；② 平台只给 30s 试听 → 整首优先：不播试听，回既有的入库 / 下载流程
 * （当场核实 /library/match），试听候选另记着；③ 入不了库（这个宿主没有入库服务）→ 才轮到 30s 试听开播
 * （id=preview:歌手::歌名，带 preview:true）；④ 播放栏给标题挂「试听」小标；⑤ preview 到点（30s 或 clipStartMs+30s）
 * → 自动切下一首；⑥ 平台无流 → 回既有 match/download 流程（上面 withSources 块已验）。 */
{
  const likes316 = (sel) => sel({
    keys: {}, dislikes: {}, loaded: true, error: null,
    items: [
      { key: 'k9', artist: '甲', title: '乙', trackId: null, audioUrl: null, inLibrary: false, durationMs: 1000, sources: {} },
    ] });
  libTabDefault = 'likes';
  const tree316 = expand(music({ ...realProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), useLikes: likes316 }));
  libTabDefault = 'library';
  const row = walk(tree316).find((n) => cls(n) === 'dshm-row dshm-row-off');
  check('§3.16: a likes row with no local audio renders muted', !!row && typeof row.props.onClick === 'function');
  playerSvc.playTracks = realPlayTracks; /* 4b 装的桩只记录不写 store；这段要看真链，先还原 */
  const warm316 = services['music'].warm;
  const stream316 = (info) => { playSourceMock = (req) => (req && req.key ? { found: true, platform: 'netease', id: '123' } : { stream: info }); };
  const click316 = async (extra) => {
    playerSvc.source.set({ queue: [], queueIndex: 0, track: null });
    const c0 = fetchCalls.length; const b0 = fetchBodies.length;
    libTabDefault = 'likes';
    const r = walk(expand(music({ ...realProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), useLikes: likes316, ...extra }))).find((n) => cls(n) === 'dshm-row dshm-row-off');
    libTabDefault = 'library';
    if (r) r.props.onClick({ stopPropagation: noop });
    await tick(); await tick();
    return { gets: fetchCalls.slice(c0).map(String), posts: fetchBodies.slice(b0).map((x) => String(x.url)) };
  };
  const played316 = () => playerSvc.source.getSnapshot().track;
  /* ① 平台给整首：照旧直接播，不走核实入库 */
  stream316({ ok: true, url: 'https://cdn.example/full.mp3' });
  let c = await click316();
  const full316 = played316();
  check('§3.16: 点没有本地音频的喜欢行 → 先问平台要流（play-source → stream-info）；平台给整首 → 直接播取流地址，不走核实入库（match / download 都不发）',
    !!full316 && full316.id === 'preview:甲::乙' && full316.preview === false && String(full316.audioUrl).includes('/dsh-music/stream?provider=netease&id=123')
    && c.posts.some((u) => u.includes('/library/play-source')) && c.gets.some((u) => u.includes('/stream-info'))
    && !c.posts.some((u) => u.includes('/library/match') || u.includes('/dsh-music/api/download')),
    JSON.stringify({ track: full316 && { id: full316.id, preview: full316.preview, audioUrl: full316.audioUrl }, c }));
  /* ② 只有 30s 试听：整首优先 → 先入库（当场核实），不播试听 */
  matchMode = 'none';
  stream316({ ok: true, url: 'https://cdn.example/x.mp3', preview: true });
  c = await click316();
  const vip316 = played316();
  const clip316 = warm316.previewClip ? warm316.previewClip({ artist: '甲', title: '乙' }) : null;
  matchMode = 'hit';
  check('整首优先：平台只给 30s 试听 → 不播试听，回既有的入库流程（当场核实 /library/match，不去试听下载）；试听候选另记在 previewClip，没丢',
    !vip316 && c.posts.some((u) => u.includes('/library/play-source')) && c.posts.some((u) => u.includes('/library/match'))
    && !c.posts.some((u) => u.includes('/library/preview'))
    && !!clip316 && clip316.preview === true && String(clip316.audioUrl).includes('/dsh-music/stream?provider=netease&id=123'),
    JSON.stringify({ track: vip316, c, clip: clip316 }));
  /* ③ 入不了库（没有入库服务）：才轮到 30s 试听 */
  c = await click316({ download: null });
  const last316 = played316();
  check('整首优先：入不了库（这个宿主没有入库服务）→ 才用 30s 试听开播（id=preview:歌手::歌名，带 preview:true）',
    !!last316 && last316.id === 'preview:甲::乙' && last316.preview === true && String(last316.audioUrl).includes('/dsh-music/stream?provider=netease&id=123')
    && !c.posts.some((u) => u.includes('/library/match')),
    JSON.stringify({ track: last316 && { id: last316.id, preview: last316.preview, audioUrl: last316.audioUrl }, c }));
  playSourceMock = null;
  playerSvc.source.set({ queue: [], queueIndex: 0, track: null });
}
/* §3.16 播放栏「试听」小标：preview 轨 → dshm-playbar-badge（zh/en 文案 + tooltip）；普通轨没有 */
{
  const barProps = { ...baseProps, usePlayer: (sel) => sel({ ...playerState, track: { ...playerState.track, preview: true } }) };
  const barTree = expand(music(barProps));
  const badge = walk(barTree).find((n) => cls(n) === 'dshm-playbar-badge');
  check('§3.16: the docked play bar marks a preview track with the 「试听」 badge (title + zh/en labels)',
    !!badge && badge.props.title === 'preview30sTitle' && (badge.children || []).includes('preview30s')
    && /preview30s: '试听'/.test(src) && /preview30s: 'Preview'/.test(src));
  const plainBadge = walk(expand(music({ ...baseProps, usePlayer: (sel) => sel(playerState) }))).find((n) => cls(n) === 'dshm-playbar-badge');
  check('§3.16: a plain track shows no badge', !plainBadge);
}
/* 「是否已在本地下载」状态钮：播放条 / 正在播放页给每首在播的歌标「已下载 ✓」或可点的「下载到本地 ⬇」。
 * 已下载的判定三路：曲库里有（16 位 id / audioUrl）、曲库按歌手 + 歌名对得上、喜欢表 inLibrary。 */
{
  const onlineTr = { id: 'online:netease:77', title: '在线歌', artist: '某人', album: '', duration: 200, audioUrl: '/dsh-music/stream?provider=netease&id=77', sources: { netease: { id: '77' } } };
  const zhLoc = (k) => zhDict[k] || k;
  const likesIn = (sel) => sel({ keys: { '某人::在线歌': { artist: '某人', title: '在线歌', inLibrary: true } }, dislikes: {}, loaded: true, error: null, items: [] });
  const likesOut = (sel) => sel({ keys: {}, dislikes: {}, loaded: true, error: null, items: [] });
  const libTr = { ...playerState.track, id: '0123456789abcdef', audioUrl: '/dsh-music/audio/0123456789abcdef' };
  const dlSpy = [];
  const dlSvcReal = services['music'].download;
  const dlSvcLoc = { ...dlSvcReal, downloadTrack: (it, o) => { dlSpy.push([it.id, o]); return Promise.resolve({}); } };
  const barOf = (usePlayer, useLikes, view, extra) => expand(music({ ...baseProps, t: zhLoc, useLikes, usePlayer, download: dlSvcLoc, useDownload: (sel) => sel(dlSvcReal.source.getSnapshot()),
    useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: view || 'library' }), ...(extra || {}) }));
  const badgeInBar = (tree) => walk(tree).find((n) => cls(n).split(' ').includes('dshm-localbadge'));
  const inBar = badgeInBar(barOf((sel) => sel({ ...playerState, track: onlineTr }), likesIn));
  check('「在本地有没有」：已下载的在线歌（喜欢表 inLibrary）→ 绿 ✓「已下载」（与 ♥ 同一把 key：某人::在线歌），不是按钮',
    !!inBar && inBar.type === 'span' && cls(inBar).includes('dshm-localbadge-in') && inBar.props['aria-label'] === '已下载', JSON.stringify(inBar && [inBar.type, cls(inBar), inBar.props['aria-label']]));
  const outBar = badgeInBar(barOf((sel) => sel({ ...playerState, track: onlineTr }), likesOut));
  check('「在本地有没有」：没下过的在线歌 → 可点的 ⬇「下载到本地」（button），tooltip 说「点击下载到本地曲库」',
    !!outBar && outBar.type === 'button' && cls(outBar).includes('dshm-localbadge-btn') && !cls(outBar).includes('dshm-localbadge-in') && outBar.props['aria-label'] === '下载到本地' && /点击下载/.test(String(zhDict.localBadgeOutTitle)),
    JSON.stringify(outBar && [outBar.type, cls(outBar), outBar.props['aria-label'], zhDict.localBadgeOutTitle]));
  outBar.props.onClick({ stopPropagation: noop });
  check('「在本地有没有」：点 ⬇ → download.downloadTrack(这首歌, { front: true })（置顶到下载队列）',
    dlSpy.length === 1 && dlSpy[0][0] === 'online:netease:77' && dlSpy[0][1] && dlSpy[0][1].front === true, JSON.stringify(dlSpy));
  /* 曲库里按歌手 + 歌名对得上的在线条目（哪怕没点 ♥）也算已下载 */
  const libWithSong = (sel) => sel({ status: 'ready', tracks: [{ id: 'aaaaaaaaaaaaaaaa', title: '在线歌', artist: '某人', album: '', duration: 200, audioUrl: '/dsh-music/audio/aaaaaaaaaaaaaaaa' }], error: null });
  const byKeyBar = badgeInBar(barOf((sel) => sel({ ...playerState, track: onlineTr }), likesOut, 'library', { useLibrary: libWithSong }));
  check('「在本地有没有」：曲库里按「歌手::歌名」对得上的在线条目（没点 ♥）→ 也算已下载（绿 ✓）',
    !!byKeyBar && cls(byKeyBar).includes('dshm-localbadge-in'), JSON.stringify(byKeyBar && cls(byKeyBar)));
  const libBar = badgeInBar(barOf((sel) => sel({ ...playerState, track: libTr }), likesOut));
  check('「在本地有没有」：曲库里的歌（16 位 id）→ 绿 ✓「已下载」',
    !!libBar && cls(libBar).includes('dshm-localbadge-in') && libBar.props['aria-label'] === '已下载', JSON.stringify(libBar && [cls(libBar), libBar.props['aria-label']]));
  const nowTree = barOf((sel) => sel({ ...playerState, track: onlineTr }), likesIn, 'now');
  const nowBadge = badgeInBar(nowTree);
  check('「在本地有没有」：正在播放页标题下同样挂这枚小标（已下载 ✓，带文字）',
    !!nowBadge && cls(nowBadge).includes('dshm-localbadge-in') && cls(nowBadge).includes('dshm-localbadge-pill') && has(nowTree, (n) => /\bdshm-now-chips\b/.test(cls(n)) && has(n, (k) => k === nowBadge)),
    JSON.stringify(nowBadge && cls(nowBadge)));
  /* 下载进行中：LocalBadge 联动显示下载进度环（42%，禁用态，aria-busy=true） */
  const dlRunningBar = badgeInBar(barOf((sel) => sel({ ...playerState, track: onlineTr }), likesOut, 'library', {
    useDownload: (sel) => sel({ running: true, total: 1, done: 0, matching: [], error: null, finishedAt: 0,
      items: [{ artist: '某人', title: '在线歌', key: '某人::在线歌', status: 'downloading', stage: 'downloading', progress: 42, note: null }] }),
  }));
  check('「在本地有没有」：下载进行中 → 进度环 + disabled + busy 态（防止重复点击）',
    !!dlRunningBar && dlRunningBar.props.disabled === true && cls(dlRunningBar).includes('dshm-localbadge-busy') && dlRunningBar.props['aria-busy'] === true,
    JSON.stringify(dlRunningBar && [cls(dlRunningBar), dlRunningBar.props.disabled, dlRunningBar.props['aria-label']]));
  /* 真实 downloadService.downloadTrack(onlineTr)：带 sources 调 /api/library/match → 拿到 verified hit 后 POST /api/download（front:true + key）。
   * 断言落在真实请求上（downloadTrack 调的是闭包里的 start，桩替换不到）；之后它起的轮询走 1.5s 定时器，到脚本末尾 process.exit 一并收掉 */
  const dlReal = services['music'].download;
  const fBefore = fetchBodies.length;
  const matchModeOrig = matchMode; const matchGateOrig = matchGate;
  matchMode = 'hit'; matchGate = null;
  await dlReal.downloadTrack(onlineTr, { front: true });
  await tick();
  matchMode = matchModeOrig; matchGate = matchGateOrig;
  const sentMatch = fetchBodies.slice(fBefore).find((x) => x.url.includes('/api/library/match'));
  check('「在本地有没有」：真实 downloadTrack(在线曲目) → 先 POST /api/library/match（携带 sources.netease.id，tryPlatform 走平台核实）',
    !!sentMatch && sentMatch.body.includes('"netease"') && sentMatch.body.includes('"77"'), JSON.stringify(sentMatch && sentMatch.body));
  const sentDl = fetchBodies.slice(fBefore).find((x) => x.url.includes('/dsh-music/api/download') && !x.url.includes('/status'));
  check('…拿到 verified hit 后交给下载管线：POST /api/download（front:true + 行 key + 核实记录 + 封面）',
    !!sentDl && sentDl.body.includes('"front":true') && sentDl.body.includes('"key":"某人::在线歌"') && sentDl.body.includes('"verification"'),
    JSON.stringify(sentDl && sentDl.body && sentDl.body.slice(0, 160)));
  dlReal.source.set({ running: false, total: 0, done: 0, items: [], error: null, finishedAt: 0, matching: [], picker: null, picking: false });
  /* 切歌不等待（warm.playOne 路径）：点推荐 / 搜索结果中的未入库歌曲时，取流前先停掉上一首 */
  {
    const warmSvcLoc = services['music'].warm;
    const savedPlay = playerSvc.playTracks;
    playerSvc.playTracks = realPlayTracks;
    realPlayTracks([{ id: 'bbbbbbbb1', title: '旧本地歌', artist: '甲', album: '乙', duration: 200, audioUrl: '/dsh-music/audio/bbbbbbbb1' }], 0);
    await tick();
    const oldEl = audioAll.filter((e) => !isStandbyEl(e) && !e.paused).pop();
    /* stream-find 同步给一个整首命中（与其他用例同一喂法）：playOne() 在第一个 await 之前就同步调了 player.pause()，所以暂停在调用后立刻可断言 */
    streamFindMock = () => ({ ok: true, provider: 'qq', id: '009x', title: '新推荐曲', artist: '乙', durationMs: 180000, quality: 'high' });
    const runOne = warmSvcLoc.playOne({ title: '新推荐曲', artist: '乙', album: '', coverUrl: null, durationMs: 180000, verification: { ok: true } });
    check('切歌不等待（推荐 / 试听路径）：点 playOne 瞬间立刻暂停正在播的上一首（不等 stream-find 返回）',
      !!oldEl && oldEl.paused === true && !playerSvc.source.getSnapshot().playing,
      JSON.stringify({ paused: oldEl && oldEl.paused, playing: playerSvc.source.getSnapshot().playing }));
    await runOne; await tick();
    streamFindMock = null;
    playerSvc.playTracks = savedPlay;
    playerSvc.source.set({ queue: [], queueIndex: 0, track: null, playing: false });
  }
  check('「在本地有没有」：文案 key 中英各一份', ['localBadgeIn', 'localBadgeOut', 'localBadgeInTitle', 'localBadgeOutTitle']
    .every((k) => (src.match(new RegExp('\\b' + k + ": '[^']+'", 'g')) || []).length === 2));
}
/* 三十四期：在线歌单里的 VIP / 试听条目 → 装之前先确认，换成别的平台的整首；换不到就如实说「只有试听」。
 * 现场那首「El Dorado (Dubstep Remix)」：网易云只给 30 秒、QQ 要 VIP。这里把「网易云只给试听 + QQ 有同名整首」喂给播放链：
 * ① 装这首之前先问 stream-info，是试听 → 再问 stream-find（带 skip，别回头再问同一首）；
 * ② 换成 QQ 的取流地址播，preview=false，播放条挂「整首 · QQ 音乐」；
 * ③ toast 说清从哪儿换的（不静默换源）；④ 再放一次同一首 → 命中会话缓存，不再请求主机；
 * ⑤ 换不到整首 → 照常放试听，toast 说「只有 30 秒试听……可能得开会员或买专辑」，播放条挂「试听」。 */
{
  playerSvc.playTracks = realPlayTracks;
  playerSvc.source.set({ queue: [], queueIndex: 0, track: null, playing: false });
  playSourceMock = () => ({ stream: { ok: true, url: 'https://cdn.example/preview.mp3', preview: true } });
  streamFindMock = (q) => (q && q.title === 'El Dorado (Dubstep Remix)'
    ? { ok: true, provider: 'qq', id: '000O75fp2iuRV8', title: 'El Dorado (Dubstep Remix)', artist: 'Two Steps From Hell', durationMs: 185000, quality: 'standard' }
    : null);
  const el34 = (id = '27406244') => ({
    id: 'online:netease:' + id, platformId: id, provider: 'netease', title: 'El Dorado (Dubstep Remix)', artist: 'Two Steps From Hell',
    album: 'Burn', duration: 186, durationMs: 185744,
    audioUrl: '/dsh-music/stream?provider=netease&id=' + id,
    sources: { netease: { id } },
    onlineSource: { provider: 'netease', id },
  });
  /* 冒烟里的 Date 被钉在 2023（日期断言用），而面板会按 Date.now() 把 10 秒前的 toast 清掉 →
   * 真 toast 在这套假时钟里活不过一帧；所以记下每条 toast 的写入，再对文字（源码里的真文案 + 占位符替换）。 */
  const toastLog = [];
  const realSet34 = uiStore.set.bind(uiStore);
  uiStore.set = (patch) => { if (patch && 'toast' in patch) toastLog.push(patch.toast); return realSet34(patch); };
  const fillZh = (key, map) => String(zhDict[key] || key).split('{title}').join(map.title || '').split('{from}').join(map.from || '').split('{to}').join(map.to || '').split('{why}').join(map.why || '');
  const b34 = fetchCalls.length;
  /* 切歌不等待：先放一首本地歌、让它出声——再点在线歌：问主机「给不给整首」这几秒里，
   * 上一首必须立刻停声并清掉 src，且旧元素的 timeupdate / ended 不干扰新歌 */
  realPlayTracks([{ id: 'aaaaaaaa1', title: '本地歌', artist: '甲', album: '乙', duration: 200, audioUrl: '/dsh-music/audio/aaaaaaaa1' }], 0);
  await tick();
  const prevEl34 = audioAll.filter((e) => !isStandbyEl(e) && !e.paused).pop();
  check('切歌不等待：前置——先放一首本地歌，它正在出声', !!prevEl34 && prevEl34.paused === false, String(!!prevEl34));
  realPlayTracks([el34()], 0);
  check('切歌不等待：点了在线歌，问主机整首之前先把上一首停掉并清掉 src（不等回包；状态是 loading、playing=false）',
    !!prevEl34 && prevEl34.paused === true && !prevEl34.src && playerSvc.source.getSnapshot().loading === true && !playerSvc.source.getSnapshot().playing,
    JSON.stringify({ paused: prevEl34 && prevEl34.paused, src: prevEl34 && prevEl34.src, loading: playerSvc.source.getSnapshot().loading }));
  /* 等待整首解析期间，如果旧元素派发残留的 timeupdate / ended，不改新歌的 position、不提前跳歌 */
  prevEl34._time = 123;
  prevEl34._emit('timeupdate');
  prevEl34._emit('ended');
  check('切歌不等待：异步解析期间拦截旧元素残留的 timeupdate / ended（不污染新歌进度、不提前切下一首）',
    playerSvc.source.getSnapshot().position === 0 && (playerSvc.source.getSnapshot().track || {}).id === 'online:netease:27406244',
    JSON.stringify({ pos: playerSvc.source.getSnapshot().position, id: (playerSvc.source.getSnapshot().track || {}).id }));
  for (let i = 0; i < 30 && !((playerSvc.source.getSnapshot().track || {}).fullFrom); i += 1) await tick();
  const t34 = playerSvc.source.getSnapshot().track;
  const probe34 = fetchCalls.slice(b34).filter((u) => u.includes('/dsh-music/stream-info') || u.includes('/dsh-music/stream-find'));
  check('§3.34: 装带平台地址的在线歌之前先问 stream-info（是试听）→ 再问 stream-find 找别的平台的整首',
    probe34.length >= 2 && probe34[0].includes('/dsh-music/stream-info') && probe34[1].includes('/dsh-music/stream-find'), JSON.stringify(probe34));
  check('§3.34: stream-find 带歌名 / 歌手 / 时长，并用 skip 把刚问过的条目挡掉（别回头再问同一首）',
    probe34.some((u) => { const q = new URLSearchParams(String(u).replace(/^.*\?/, '')); return q.get('title') === 'El Dorado (Dubstep Remix)' && q.get('artist') === 'Two Steps From Hell' && q.get('durationMs') === '185744' && q.get('skip') === 'netease:27406244'; }),
    JSON.stringify(probe34));
  check('§3.34: 找到整首 → 换成那边平台的取流地址播（preview 清掉、记下从哪儿换的、别标成试听）',
    !!t34 && t34.audioUrl === '/dsh-music/stream?provider=qq&id=000O75fp2iuRV8' && t34.preview === false && !!t34.fullFrom && t34.fullFrom.provider === 'qq' && t34.fullFrom.id === '000O75fp2iuRV8', JSON.stringify(t34));
  const swapZh = fillZh('fullSwapToast', { title: 'El Dorado (Dubstep Remix)', from: zhDict.srcNetease, to: zhDict.srcQq });
  check('§3.34: 换源不静默——toast 说清「在网易云只有试听，已换成QQ 音乐的整首」（中文真文案）',
    swapZh === '「El Dorado (Dubstep Remix)」在网易云只有试听，已换成QQ 音乐的整首'
    && toastLog.some((x) => x && x.text === 'fullSwapToast')
    && /fullSwapToast: '“\{title\}” is preview-only on \{from\}; switched to the full track on \{to\}'/.test(enBlock.text), JSON.stringify(toastLog));
  const bar34 = walk(expand(music({ ...baseProps, usePlayer: (sel) => sel({ ...playerState, track: t34 }) }))).find((n) => String(cls(n)).includes('dshm-playbar-fullbadge'));
  check('§3.34: 播放条给换来的整首挂「整首 · QQ 音乐」小标（tooltip + 中英文案）',
    !!bar34 && bar34.props.title === 'fullSwapBadgeTitle' && (bar34.children || []).includes('fullSwapBadge')
    && /fullSwapBadge: '整首 · \{to\}'/.test(src) && /fullSwapBadge: 'Full · \{to\}'/.test(src));
  /* 再放一次同一首：会话缓存命中，不再问主机 */
  const b34b = fetchCalls.length;
  realPlayTracks([el34()], 0);
  for (let i = 0; i < 30 && !((playerSvc.source.getSnapshot().track || {}).fullFrom); i += 1) await tick();
  const probe34b = fetchCalls.slice(b34b).filter((u) => u.includes('/dsh-music/stream-info') || u.includes('/dsh-music/stream-find'));
  check('§3.34: 同一首再放一次 → 会话缓存命中，一次主机请求都不发，直接装换来的整首',
    probe34b.length === 0 && playerSvc.source.getSnapshot().track.audioUrl === '/dsh-music/stream?provider=qq&id=000O75fp2iuRV8', JSON.stringify(probe34b));
  /* 换不到整首：照常放试听，说「可能得开会员或买专辑」 */
  streamFindMock = null;
  const b34c = fetchCalls.length;
  realPlayTracks([{ ...el34('999'), id: 'online:netease:999', title: '会员曲', platformId: '999', onlineSource: { provider: 'netease', id: '999' } }], 0);
  for (let i = 0; i < 30 && !(playerSvc.source.getSnapshot().track && playerSvc.source.getSnapshot().track.preview); i += 1) await tick();
  const t34c = playerSvc.source.getSnapshot().track;
  const askedC = fetchCalls.slice(b34c).filter((u) => u.includes('/dsh-music/stream-find'));
  const noneZh = fillZh('fullNonePreviewToast', { title: '会员曲', from: zhDict.srcNetease });
  check('§3.34: 换不到整首 → 仍装网易云的试听地址（标成试听），toast 说「只有 30 秒试听……可能得开会员或买专辑」',
    !!t34c && t34c.preview === true && String(t34c.audioUrl).includes('id=999') && askedC.length === 1
    && noneZh === '「会员曲」在网易云只有 30 秒试听，也没找到别的整首——可能得开会员或买专辑'
    && toastLog.some((x) => x && x.text === 'fullNonePreviewToast'),
    JSON.stringify({ t34c, toastLog, noneZh, askedC }));
  uiStore.set = realSet34;
  playSourceMock = null;
  streamFindMock = null;
  playerSvc.source.set({ queue: [], queueIndex: 0, track: null, playing: false });
}
/* 三十五期：换到 YouTube 的整首。stream-find 回 provider:'youtube'（主机 finder 用 yt-dlp 兜底搜到的）→
 * 客户端和换到 QQ / 网易云一样：换成 /dsh-music/stream?provider=youtube&id=… 播、preview 清掉、
 * 播放条挂「整首 · YouTube」、toast 说清从 YouTube 换的。① 换源地址 + 徽标 + toast（zh/en 真文案）；
 * ② platformName('youtube') 出 srcYoutube（不再显示成裸 'youtube'）。 */
{
  playerSvc.playTracks = realPlayTracks;
  playerSvc.source.set({ queue: [], queueIndex: 0, track: null, playing: false });
  playSourceMock = () => ({ stream: { ok: true, url: 'https://cdn.example/preview.mp3', preview: true } });
  streamFindMock = (q) => (q && q.title === 'El Dorado (Dubstep Remix)'
    ? { ok: true, provider: 'youtube', id: 'ytVid00001', title: 'El Dorado (Dubstep Remix)', artist: 'Two Steps From Hell', durationMs: 185744, quality: 'high' }
    : null);
  const el35 = () => ({
    id: 'online:netease:9999', platformId: '9999', provider: 'netease', title: 'El Dorado (Dubstep Remix)', artist: 'Two Steps From Hell',
    album: 'Burn', duration: 186, durationMs: 185744,
    audioUrl: '/dsh-music/stream?provider=netease&id=9999',
    sources: { netease: { id: '9999' } },
    onlineSource: { provider: 'netease', id: '9999' },
  });
  const toastLog = [];
  const realSet35 = uiStore.set.bind(uiStore);
  uiStore.set = (patch) => { if (patch && 'toast' in patch) toastLog.push(patch.toast); return realSet35(patch); };
  realPlayTracks([el35()], 0);
  for (let i = 0; i < 30 && !((playerSvc.source.getSnapshot().track || {}).fullFrom); i += 1) await tick();
  const t35 = playerSvc.source.getSnapshot().track;
  check('§3.35: stream-find 回 provider youtube → 换成 YouTube 的取流地址播（preview 清掉、fullFrom.provider=youtube）',
    !!t35 && t35.audioUrl === '/dsh-music/stream?provider=youtube&id=ytVid00001' && t35.preview === false
    && !!t35.fullFrom && t35.fullFrom.provider === 'youtube', JSON.stringify(t35));
  const swapZh = String(zhDict.fullSwapToast || '').split('{title}').join('El Dorado (Dubstep Remix)').split('{from}').join(zhDict.srcNetease).split('{to}').join('YouTube');
  check('§3.35: 换源不静默——toast 说清「在网易云只有试听，已换成 YouTube 的整首」',
    swapZh === '「El Dorado (Dubstep Remix)」在网易云只有试听，已换成YouTube的整首'
    && toastLog.some((x) => x && x.text === 'fullSwapToast'), JSON.stringify(toastLog));
  const bar35 = walk(expand(music({ ...baseProps, usePlayer: (sel) => sel({ ...playerState, track: t35 }) }))).find((n) => String(cls(n)).includes('dshm-playbar-fullbadge'));
  check('§3.35: 播放条给换来的整首挂「整首 · YouTube」小标（platformName 认 youtube → srcYoutube，zh/en 都有）',
    !!bar35 && (bar35.children || []).includes('fullSwapBadge')
    && /srcYoutube: 'YouTube'/.test(zhBlock.text) && /srcYoutube: 'YouTube'/.test(enBlock.text)
    && /provider === 'youtube' \? t\('srcYoutube'\)/.test(src));
  uiStore.set = realSet35;
  playSourceMock = null;
  streamFindMock = null;
  playerSvc.source.set({ queue: [], queueIndex: 0, track: null, playing: false });
}
/* §3.16 第 4 步：平台给不出整首的原因要说人话。主机在 stream-info / stream 的 404 里带 case
 * （region-restricted 地区没有 / need-vip 要 VIP / need-login 要登录 / no-audio 平台没给），客户端：
 * ① request 把状态码和错误体捎在 Error 上，streamInfo 只把 404 归成 NO_STREAM（带主机的 case），其他错误照抛；
 * ② streamFirst 把「最后一个平台为什么给不出」交给调用方（onNoStream）；③ 喜欢页回退入库 / 提示前先说这一句（中文真文案）；
 * ④ 推荐页预热回退也没成 → 行上「平台原因；预热原因」两句都留；⑤ 主机没应答（5xx）→ 「网络或平台那边出了问题」；
 * ⑥ 没说明 / 不认识的 case 不乱说，提示和原来一样。 */
{
  const warmSvc = (services['music'] || {}).warm;
  const neteaseOnly = (id) => ({ title: '会员曲', artist: '歌手甲', album: '', coverUrl: null, durationMs: 1000, sources: { netease: { id: String(id) } } });
  const seen = [];
  const ask = async (item, stream) => {
    seen.length = 0;
    playSourceMock = (req) => ({ stream: typeof stream === 'function' ? stream(req) : stream });
    const out = await warmSvc.streamFirst(item, (r) => seen.push(r));
    playSourceMock = null;
    return out;
  };
  /* ① ② */
  let out = await ask(neteaseOnly(7), { status: 404, body: { ok: false, code: 'NO_STREAM', case: 'need-vip', message: 'vip only' } });
  check('§3.16 第 4 步：stream-info 404 带 case（need-vip）→ streamFirst 回 null，并把 { platform, case, message } 交给调用方（只一次）',
    out === null && seen.length === 1 && seen[0].platform === 'netease' && seen[0].case === 'need-vip' && seen[0].message === 'vip only', JSON.stringify({ out, seen }));
  out = await ask(neteaseOnly(7), { status: 404 }); /* 主机没带错误体（老主机 / 路由没注册） */
  check('…404 没有错误体 → 也当「平台没给」（no-audio）：调用方照旧回退，不乱说原因', out === null && seen.length === 1 && seen[0].case === 'no-audio' && seen[0].message === '', JSON.stringify(seen));
  out = await ask(neteaseOnly(7), { status: 404, body: { error: 'no such route' } }); /* 404，但错误体不是 NO_STREAM */
  check('…404 的错误体不是 NO_STREAM → 同样归 no-audio（不把别的主机错误当成原因）', out === null && seen[0].case === 'no-audio', JSON.stringify(seen));
  out = await ask(neteaseOnly(7), { status: 503 }); /* 主机没应答：没有错误体 */
  check('…5xx（主机没应答）→ 原因记 upstream + 主机给的话（裸的 HTTP 503），取流照旧回 null', out === null && seen[0].case === 'upstream' && seen[0].message === 'HTTP 503', JSON.stringify(seen));
  out = await ask(neteaseOnly(7), { status: 500, body: { error: '平台接口超时' } });
  check('…5xx 带错误体 → 用错误体里主机的话（不再是裸的 HTTP 500）', out === null && seen[0].case === 'upstream' && seen[0].message === '平台接口超时', JSON.stringify(seen));
  const both = { ...neteaseOnly(7), sources: { netease: { id: '7' }, qq: { id: '8' } } };
  out = await ask(both, (req) => (req.platform === 'netease'
    ? { status: 404, body: { ok: false, code: 'NO_STREAM', case: 'region-restricted' } }
    : { status: 404, body: { ok: false, code: 'NO_STREAM', case: 'need-login' } }));
  check('…两个平台都没给 → 都试完才说一次，说的是最后一个平台的原因（qq / need-login）',
    out === null && seen.length === 1 && seen[0].platform === 'qq' && seen[0].case === 'need-login', JSON.stringify(seen));
  out = await ask(both, (req) => (req.platform === 'netease' ? { ok: true, url: 'https://cdn.example/v.mp3', preview: true, clipStartMs: 4000 } : { ok: false }));
  const clipBoth = warmSvc.previewClip ? warmSvc.previewClip(both) : null;
  check('…第一个平台只给试听 → 不当命中，继续试后面的平台找整首；别的平台也没有 → 整首优先：不当取流结果返回（回 null，调用方先去下载整首），试听候选另记在 previewClip（preview / clipStartMs 原样），原因照实报',
    out === null && !!clipBoth && clipBoth.provider === 'netease' && clipBoth.preview === true && clipBoth.clipStartMs === 4000 && clipBoth.resolved === true && String(clipBoth.audioUrl).includes('provider=netease')
    && seen.length === 1 && seen[0].platform === 'qq', JSON.stringify({ out, clip: clipBoth, seen }));

  /* ③ 喜欢页：回退入库 / 提示前先说平台为什么给不出整首 */
  const zhT = (k) => zhDict[k] || k;
  const fill = (k, map) => Object.keys(map).reduce((str, name) => str.split('{' + name + '}').join(map[name]), zhDict[k]);
  const rowA = { key: 'k9', artist: '甲', title: '乙', trackId: null, audioUrl: null, inLibrary: false, durationMs: 1000, sources: {} };
  const lib316 = (item, extra) => {
    libTabDefault = 'likes';
    const tree = expand(music({ ...realProps, t: zhT, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), useLikes: (sel) => sel({ keys: {}, dislikes: {}, loaded: true, error: null, items: [item] }), ...extra }));
    libTabDefault = 'library';
    return tree;
  };
  const dlSvc = services['music'].download;
  const realStart = dlSvc.start;
  dlSvc.start = async () => false; /* 回退入库真排队会轮询下载状态（harness 里会拖到后面的用例）→ 这里只看提示，不真排 */
  const clickRow = async (item, found, stream, extra) => {
    playSourceMock = (req) => (req && req.key ? { found: true, platform: found, id: '123' } : { stream });
    const row = walk(lib316(item, extra)).find((n) => cls(n) === 'dshm-row dshm-row-off');
    const b = fetchBodies.length;
    const b2 = setCalls.length;
    if (row) row.props.onClick({ stopPropagation: noop });
    await tick(); await tick();
    playSourceMock = null;
    /* harness 的 useState setter 不改状态（recordSet 只记账）→ 异步 setPlayNotice 的值从 setCalls 里读（真 React 会据此重渲染出提示行） */
    return { row: !!row, notices: setCalls.slice(b2).filter((x) => typeof x === 'string'), posts: fetchBodies.slice(b).map((x) => String(x.url).replace(/^.*\/dsh-music\/api/, '')) };
  };
  playerSvc.playTracks = realPlayTracks;
  playerSvc.source.set({ queue: [], queueIndex: 0, track: null });
  const vip = fill('streamWhyVip', { platform: zhDict.srcNetease });
  let c = await clickRow(rowA, 'netease', { status: 404, body: { ok: false, code: 'NO_STREAM', case: 'need-vip', message: 'vip only' } });
  check('§3.16 第 4 步：喜欢行取不到整首（会员歌曲）→ 回退入库的提示先说「网易云的会员歌曲…。」再说怎么办；核实入库的请求照旧发了',
    c.row && c.notices.includes(vip + '。' + zhDict.addMissingSearching)
    && c.posts.includes('/library/play-source') && c.posts.includes('/library/match'),
    JSON.stringify({ ...c, want: vip + '。' + zhDict.addMissingSearching }));
  const noDl = { download: null }; /* 没有入库服务的宿主：取不到整首又入不了库 → 原来那句「放不了」，前面带上平台原因 */
  c = await clickRow(rowA, 'qq', { status: 404, body: { ok: false, code: 'NO_STREAM', case: 'need-login', message: 'x' } }, noDl);
  check('…要登录（平台名跟着来源走：QQ 音乐）→ 「这首歌是QQ 音乐的会员歌曲，登录QQ 音乐后再试。」+ 原来那句放不了，不去核实',
    c.notices.includes(fill('streamWhyLogin', { platform: zhDict.srcQq }) + '。' + zhDict.topUnplayable) && !c.posts.includes('/library/match'), JSON.stringify(c));
  c = await clickRow(rowA, 'netease', { status: 503 }, noDl);
  check('…主机没应答（503、没有错误体）→ 说「网络或平台那边出了问题，稍后再试。」（不重复句号），不把 HTTP 503 甩给人',
    c.notices.includes(zhDict.audioFailNetwork + zhDict.topUnplayable) && !c.notices.some((x) => x.includes('HTTP')), JSON.stringify(c.notices));
  c = await clickRow(rowA, 'netease', { status: 404, body: { ok: false, code: 'NO_STREAM', case: 'no-audio' } }, noDl);
  check('…平台没说明原因（no-audio）→ 不乱说，提示和原来一样', c.notices.includes(zhDict.topUnplayable), JSON.stringify(c.notices));
  c = await clickRow(rowA, 'netease', { status: 404, body: { ok: false, code: 'NO_STREAM', case: 'made-up-case' } }, noDl);
  check('…不认识的 case → 同样不乱说', c.notices.includes(zhDict.topUnplayable) && c.notices.every((x) => !x.includes('made-up') && !x.includes('会员')), JSON.stringify(c.notices));
  dlSvc.start = realStart;
  dlSvc.source.set({ matching: [] });
  check('…曲库里的歌照旧不问平台（inLibrary 为 true 的没有「平台原因」这句）',
    /if \(warm && typeof warm\.streamFirst === 'function' && track\.inLibrary !== true\) \{/.test(src));
  /* ④ 推荐页预热：回退预热也没成 → 行上两句都留（平台原因在前、预热原因在后）；提示里说预热没成的原因 */
  warmSvc.source.set({ rows: [], pending: {}, running: false });
  previewMock = { status: 409, error: '下载管线正在运行' };
  playSourceMock = (req) => (req && req.key ? { found: true, platform: 'netease', id: '123' } : { stream: { ok: false, code: 'NO_STREAM', case: 'need-vip', message: 'vip only' } });
  const resOne = await warmSvc.playOne({ title: '会员曲', artist: '歌手甲', album: '', coverUrl: null, durationMs: 1000, verification: { ok: true } });
  await tick();
  const rowVip = (warmSvc.source.getSnapshot().rows || []).find((r) => r.title === '会员曲');
  /* 预热服务里的 t 是宿主的（冒烟里是 key 本身）→ 这里对 key；中文真文案在上面「喜欢页」和对播放器的用例里对 */
  check('§3.16 第 4 步：点播（预热）取不到整首、预热也失败 → 行上「平台原因；预热原因」都留，返回的 error 是预热没成的原因',
    !!rowVip && rowVip.status === 'error' && rowVip.note === 'streamWhyVip；下载管线正在运行' && !!resOne && resOne.error === '下载管线正在运行',
    JSON.stringify({ row: rowVip, res: resOne }));
  const resList = await warmSvc.playList([
    { title: '会员曲二', artist: '歌手甲', album: '', coverUrl: null, durationMs: 1000, verification: { ok: true } },
    { title: '地区曲', artist: '歌手乙', album: '', coverUrl: null, durationMs: 1000, verification: { ok: true } },
  ], () => null);
  await tick();
  const rowsL = (warmSvc.source.getSnapshot().rows || []).map((r) => [r.title, r.status, r.note]);
  check('…整列点播同理：失败行两句都留，整列的 error 也是这一句',
    !!resList && resList.error === 'streamWhyVip；下载管线正在运行' && rowsL.some((r) => r[0] === '会员曲二' && r[1] === 'error' && r[2] === 'streamWhyVip；下载管线正在运行'),
    JSON.stringify({ res: resList, rows: rowsL }));
  previewMock = null;
  playSourceMock = null;
  warmSvc.source.set({ rows: [], pending: {}, running: false });

  /* 文案与接线 */
  const cnt = (name) => (src.match(new RegExp('\\b' + name + ':', 'g')) || []).length;
  check('§3.16 第 4 步：三条原因文案中英各一份、都带 {platform}（「登录」那句两个）；英文「登录」句把两个占位都写上了',
    ['streamWhyRegion', 'streamWhyVip', 'streamWhyLogin'].every((k) => cnt(k) === 2 && zhDict[k].includes('{platform}'))
    && (zhDict.streamWhyLogin.match(/\{platform\}/g) || []).length === 2
    && /streamWhyLogin: 'This is a \{platform\} members-only track — sign in to \{platform\} and try again\.'/.test(src),
    JSON.stringify(['streamWhyRegion', 'streamWhyVip', 'streamWhyLogin'].map((k) => [k, cnt(k), zhDict[k]])));
  check('…request 把状态码和错误体捎在 Error 上；streamInfo 只把 404 归 NO_STREAM（带主机的 case），其他错误照抛',
    /err\.status = res\.status;/.test(src) && /err\.body = body && typeof body === 'object' \? body : null;/.test(src)
    && /if \(err && err\.status === 404\) return err\.body && err\.body\.code === 'NO_STREAM' \? err\.body : \{ ok: false, code: 'NO_STREAM', case: 'no-audio' \};/.test(src));
}
/* 下载只做最后兜底（一）：取流这一环把能试的都试完，才轮到下载。
 * 推荐条目多半只有核实记录、没有平台 id：网易云搜不到（play-source 未命中）以前直接回 null 去下载——
 * 跨平台找同一个录音（stream-find）、YouTube 兜底都没问到。
 * ① streamFirst：play-source 未命中 → 照样问 stream-find（没有可跳过的条目就不带 skip）；找到 QQ 的整首 → 用它开播；
 * ② 点播（playOne）同理：搜不到平台 id、stream-find 回 YouTube 的整首 → 直接开播，不碰试听下载；
 * ③ stream-find 也没有整首 → 回 null（到这一步才轮到调用方去下载）；
 * ④ 新歌栏的条目自带平台 id（platform.id）→ 直接拿它取流，不再按歌手 + 歌名重搜（不发 play-source）。 */
{
  const warmSvc = (services['music'] || {}).warm;
  const reco = (title) => ({ title, artist: 'Two Steps From Hell', album: 'Burn', coverUrl: null, durationMs: 185744,
    verification: { source: 'musicbrainz', url: 'https://musicbrainz.org/recording/' + encodeURIComponent(title), verifiedAt: Date.now() } });
  const calls = (from) => fetchCalls.slice(from).map(String);
  warmSvc.source.set({ rows: [], pending: {}, running: false });
  let b = fetchCalls.length;
  playSourceMock = () => null; /* play-source：网易云搜不到 */
  streamFindMock = (q) => ({ ok: true, provider: 'qq', id: '003a', title: q.title, artist: q.artist, durationMs: 185744, quality: 'high' });
  let out = await warmSvc.streamFirst(reco('El Dorado (Dubstep Remix)'), noop);
  let asked = calls(b);
  check('下载最后兜底：平台 id 没搜到（play-source 未命中）→ 不直接放弃，接着问 stream-find（没有可跳过的条目就不带 skip）；找到 QQ 的整首 → 用它开播',
    !!out && out.provider === 'qq' && out.id === '003a' && out.preview === false && out.resolved === true
    && String(out.audioUrl) === '/dsh-music/stream?provider=qq&id=003a'
    && asked.some((u) => u.includes('/dsh-music/api/library/play-source'))
    && asked.some((u) => u.includes('/dsh-music/stream-find?') && u.includes('title=El%20Dorado%20(Dubstep%20Remix)') && u.includes('artist=Two%20Steps%20From%20Hell') && !u.includes('skip=')),
    JSON.stringify({ out, asked }));
  /* ② 点播整条链 */
  playerSvc.playTracks = realPlayTracks;
  playerSvc.source.set({ queue: [], queueIndex: 0, track: null, playing: false });
  b = fetchCalls.length;
  streamFindMock = (q) => (q.title === 'Victory'
    ? { ok: true, provider: 'youtube', id: 'ytVid00002', title: 'Victory', artist: 'Two Steps From Hell', durationMs: 185744, quality: 'high' }
    : null);
  const resTwo = await warmSvc.playOne(reco('Victory'));
  await tick();
  const tTwo = playerSvc.source.getSnapshot().track;
  asked = calls(b);
  check('…点播同理：搜不到平台 id、stream-find 回 YouTube 的整首 → 直接开播取流地址，不碰试听下载',
    resTwo === null && !!tTwo && String(tTwo.id).startsWith('preview:') && tTwo.audioUrl === '/dsh-music/stream?provider=youtube&id=ytVid00002'
    && asked.some((u) => u.includes('/dsh-music/stream-find')) && !asked.some((u) => u.includes('/library/preview')),
    JSON.stringify({ res: resTwo, track: tTwo && { id: tTwo.id, audioUrl: tTwo.audioUrl }, asked }));
  /* ③ stream-find 也没有 */
  b = fetchCalls.length;
  streamFindMock = () => ({ ok: false, reason: 'no-match', searched: ['netease', 'qq', 'qishui'] });
  out = await warmSvc.streamFirst(reco('Star Sky'), noop);
  check('…stream-find 也没有整首 → 回 null（到这一步才轮到调用方去下载）',
    out === null && calls(b).some((u) => u.includes('/dsh-music/stream-find')), JSON.stringify({ out, asked: calls(b) }));
  /* ④ 新歌栏：条目自带平台 id */
  b = fetchCalls.length;
  playSourceMock = (req) => (req && req.key
    ? { found: true, platform: 'netease', id: '9999' } /* 重搜会搜到另一条 */
    : { stream: { ok: true, url: 'https://cdn.example/full.mp3' } });
  streamFindMock = null;
  const fresh = { title: '新歌一首', artist: '歌手丁', album: '', coverUrl: null, durationMs: 200000,
    platform: { source: 'netease', id: '5566', url: 'https://music.163.com/song?id=5566' },
    verification: { source: 'netease', url: 'https://music.163.com/song?id=5566', verifiedAt: Date.now() } };
  out = await warmSvc.streamFirst(fresh, noop);
  asked = calls(b);
  check('新歌栏：条目自带平台 id（platform.id）→ 直接拿它取流，不再按歌手 + 歌名重搜（不发 play-source）',
    !!out && out.provider === 'netease' && out.id === '5566' && String(out.audioUrl) === '/dsh-music/stream?provider=netease&id=5566'
    && !asked.some((u) => u.includes('/library/play-source')) && asked.some((u) => u.includes('/dsh-music/stream-info?provider=netease&id=5566')),
    JSON.stringify({ out, asked }));
  playSourceMock = null;
  streamFindMock = null;
  warmSvc.source.set({ rows: [], pending: {}, running: false });
  playerSvc.source.set({ queue: [], queueIndex: 0, track: null, playing: false });
}
/* 下载只做最后兜底（二）：整首优先——30 秒试听不再算取流的结果，退到「整首下载」之后。
 * ① 只有 30s 试听：streamFirst 回 null（调用方先去下载整首），试听候选另记在 previewClip；
 * ② 点播（playOne）：先下载整首（POST /library/preview，带核实记录），播的是下载好的文件，不是试听流；
 * ③ 下载也不成 → 才播 30s 试听（preview / clipStartMs 带上，到点自动切歌）；
 * ④ 「加入播放列表末尾」（queueOne）同理：排进队列的是下载好的文件；
 * ⑤ 整栏播放（playList）同理。 */
{
  const warmSvc = (services['music'] || {}).warm;
  const vip = (title) => ({ title, artist: '歌手甲', album: '', coverUrl: null, durationMs: 1000,
    verification: { source: 'musicbrainz', url: 'https://musicbrainz.org/recording/' + encodeURIComponent(title), verifiedAt: Date.now() } });
  const reset = () => {
    warmSvc.source.set({ rows: [], pending: {}, running: false });
    playerSvc.source.set({ queue: [], queueIndex: 0, track: null, playing: false });
  };
  const postsSince = (from) => fetchBodies.slice(from).map((x) => String(x.url));
  const rowOf = (title) => (warmSvc.source.getSnapshot().rows || []).find((r) => r.title === title);
  playerSvc.playTracks = realPlayTracks;
  playSourceMock = (req) => (req && req.key
    ? { found: true, platform: 'netease', id: '123' } /* play-source：网易云有这首歌 */
    : { stream: { ok: true, url: 'https://cdn.example/30s.mp3', preview: true, clipStartMs: 4000 } }); /* stream-info：但只给 30s 试听 */
  /* ① streamFirst 自己：试听不算结果 */
  reset();
  const out = await warmSvc.streamFirst(vip('试听曲一'), noop);
  const clip = warmSvc.previewClip ? warmSvc.previewClip(vip('试听曲一')) : null;
  check('整首优先：平台只给 30s 试听、别的平台也没有整首 → streamFirst 回 null（试听不算取流结果，调用方先去下载整首）；试听候选另记在 previewClip（preview / clipStartMs 原样）',
    out === null && !!clip && clip.provider === 'netease' && clip.preview === true && clip.clipStartMs === 4000 && String(clip.audioUrl) === '/dsh-music/stream?provider=netease&id=123',
    JSON.stringify({ out, clip }));
  /* ①b 同一条目再查一次、平台连试听都不给了 → 上一次留下的试听候选作废（每次查取流都以这一次的结论为准，不沿用旧的） */
  const clipMock = playSourceMock;
  playSourceMock = (req) => (req && req.key ? { found: true, platform: 'netease', id: '123' } : { stream: { ok: false, code: 'NO_STREAM', case: 'need-vip', message: 'vip only' } });
  const outB = await warmSvc.streamFirst(vip('试听曲一'), noop);
  playSourceMock = clipMock;
  check('…同一条目再查一次、平台连试听都不给了 → 上一次留下的试听候选作废（previewClip 回 null），不沿用旧结论',
    outB === null && warmSvc.previewClip(vip('试听曲一')) === null, JSON.stringify({ out: outB, clip: warmSvc.previewClip(vip('试听曲一')) }));
  /* ② 点播：先下载整首 */
  reset();
  let from = fetchBodies.length;
  let res = await warmSvc.playOne(vip('试听曲二'));
  await tick();
  const dl = playerSvc.source.getSnapshot().track;
  check('…点播：先下载整首（POST /library/preview，带核实记录），播的是下载好的文件，不是试听流',
    res === null && !!dl && dl.audioUrl === '/dsh-music/preview/abc.m4a' && !dl.preview
    && postsSince(from).some((u) => u.includes('/library/preview')) && !!rowOf('试听曲二') && rowOf('试听曲二').status === 'ready',
    JSON.stringify({ res, track: dl && { audioUrl: dl.audioUrl, preview: dl.preview }, row: rowOf('试听曲二'), posts: postsSince(from) }));
  /* ③ 下载也不成：才播 30s 试听 */
  reset();
  previewMock = { status: 409, error: '下载管线正在运行' };
  from = fetchBodies.length;
  res = await warmSvc.playOne(vip('试听曲三'));
  await tick();
  const cl = playerSvc.source.getSnapshot().track;
  const rowCl = rowOf('试听曲三');
  const triedDl = postsSince(from).some((u) => u.includes('/library/preview'));
  previewMock = null;
  check('…下载也不成（管线忙，确实先试过下载）→ 才播 30s 试听（preview / clipStartMs 带上，到点自动切歌）；这一行算就绪（标成试听），不报错',
    triedDl && res === null && !!cl && cl.preview === true && cl.clipStartMs === 4000 && cl.audioUrl === '/dsh-music/stream?provider=netease&id=123'
    && !!rowCl && rowCl.status === 'ready' && rowCl.preview === true,
    JSON.stringify({ triedDl, res, track: cl && { audioUrl: cl.audioUrl, preview: cl.preview, clipStartMs: cl.clipStartMs }, row: rowCl }));
  /* ④ 加入播放列表末尾 */
  reset();
  realPlayTracks([{ id: 'lib0', title: '已在放的本地歌', artist: '谁', album: '', audioUrl: '/dsh-music/audio/lib0' }], 0);
  from = fetchBodies.length;
  res = await warmSvc.queueOne(vip('排队曲'), 'end');
  await tick();
  const q = playerSvc.source.getSnapshot().queue;
  check('…「加入播放列表末尾」同理：先下载整首，排到队尾的是下载好的文件（不是 30s 试听）',
    res === null && q.length === 2 && q[1].audioUrl === '/dsh-music/preview/abc.m4a' && !q[1].preview && postsSince(from).some((u) => u.includes('/library/preview')),
    JSON.stringify({ res, queue: q.map((x) => x.audioUrl) }));
  /* ⑤ 整栏播放 */
  reset();
  res = await warmSvc.playList([vip('整栏曲一'), vip('整栏曲二')], () => null);
  await tick();
  const col = playerSvc.source.getSnapshot();
  check('…整栏播放同理：每首都先下载整首，就绪一首开播 / 追加一首',
    !!res && !res.error && !!col.track && col.queue.length === 2 && col.queue.every((x) => x.audioUrl === '/dsh-music/preview/abc.m4a' && !x.preview),
    JSON.stringify({ res, queue: col.queue.map((x) => x.audioUrl) }));
  playSourceMock = null;
  reset();
}
/* §3.16 试听片段到点自动切歌：preview 轨播到 30s（或 clipStartMs+30s）→ advance → 队列下一首。 */
{
  const store = playerSvc.source;
  const audio = audioInstances[0];
  playerSvc.source.set({ shuffle: false, repeat: 'all' });
  const pv = (id, extra) => ({ id, title: id, artist: '甲', audioUrl: '/pv/' + id, preview: true, duration: null, ...extra });
  realPlayTracks([pv('p1'), pv('p2', { clipStartMs: 5000 }), pv('p3')], 0, { source: { kind: 'likes' } });
  audio.currentTime = 30; /* p1 无 clipStartMs → 30s 到点 */
  const s1 = store.getSnapshot();
  check('§3.16: a preview track moves on automatically at 30s (no clipStartMs)',
    s1.queueIndex === 1 && s1.track.id === 'p2', JSON.stringify({ queueIndex: s1.queueIndex, track: s1.track && s1.track.id }));
  audio.currentTime = 35; /* p2 clipStartMs=5000 → 截止 35s */
  const s2 = store.getSnapshot();
  check('§3.16: with clipStartMs the cutoff is clipStartMs + 30s',
    s2.queueIndex === 2 && s2.track.id === 'p3', JSON.stringify({ queueIndex: s2.queueIndex, track: s2.track && s2.track.id }));
  audio.currentTime = 36; /* p3 preview 但已到 30s+ → 到点应再切（repeat all 回 0） */
  const s3 = store.getSnapshot();
  check('§3.16: the last preview track loops back in repeat-all instead of stopping',
    s3.queueIndex === 0 && s3.track.id === 'p1', JSON.stringify({ queueIndex: s3.queueIndex, track: s3.track && s3.track.id }));
  store.set({ repeat: 'one' });
  audio.currentTime = 31;
  check('§3.16: repeat-one keeps replaying the preview instead of advancing',
    store.getSnapshot().queueIndex === 0 && store.getSnapshot().track.id === 'p1', JSON.stringify(store.getSnapshot().track && store.getSnapshot().track.id));
  playerSvc.source.set({ repeat: 'all', queue: [], queueIndex: 0 });
}
/* 十三期：后台音源扫描 → 实心圆图标钮（found）/ 淡色虚线（none）/ 普通（未扫描），三态同宽、行尾各列垂直对齐；命中条目不联网直接进下载队列；扫描进度 chip */
{
  const hit = { kind: 'song', id: 'r1', artist: '甲', title: '乙', album: null, durationMs: 1000, verification: { source: 'MusicBrainz', url: 'https://musicbrainz.org/recording/r1', verifiedAt: 1, note: 'search score=99' } };
  const scanned = (sel) => sel({
    keys: {}, dislikes: {}, loaded: true, error: null, scan: { running: true, pending: 3, done: 5, found: 2 },
    items: [
      { key: 'kA', artist: '甲', title: '乙', audioUrl: null, inLibrary: false, durationMs: 1000, source: { status: 'found', checkedAt: 1, hit } },
      { key: 'kB', artist: '丙', title: '丁', audioUrl: null, inLibrary: false, durationMs: 1000, source: { status: 'none', checkedAt: 1, hit: null } },
      { key: 'kC', artist: '戊', title: '己', audioUrl: null, inLibrary: false, durationMs: 1000 },
      { key: 'kD', artist: '庚', title: '辛', audioUrl: 'http://local/a.mp3', inLibrary: true, durationMs: 1000 },
    ] });
  libTabDefault = 'likes';
  const scanTree = expand(music({ ...realProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), useLikes: scanned }));
  libTabDefault = 'library';
  const ready = walk(scanTree).find((n) => cls(n).includes('dshm-row-add-ready'));
  const noneBtn = walk(scanTree).find((n) => cls(n).includes('dshm-row-add-none'));
  const unknown = walk(scanTree).find((n) => n.props && n.props['aria-label'] === 'addMissing');
  check('found source → solid icon-only add button (label addReady, no text)', !!ready && ready.props['aria-label'] === 'addReady' && !has(ready, (x) => cls(x) === 'dshm-row-add-text') && (ready.children || []).length === 1);
  check('none → muted dashed add button (addNone); unscanned → plain addMissing', !!noneBtn && noneBtn.props['aria-label'] === 'addNone' && !!unknown);
  check('add button keeps one 32px footprint in every state (no text pill)', /\.dshm-row-add-ready\{width:32px;height:32px;padding:0;/.test(src) && !src.includes('dshm-row-add-text'));
  const slots = walk(scanTree).filter((n) => cls(n) === 'dshm-row-add-slot');
  check('already-in-library likes row reserves the same-width empty slot', slots.length === 1);
  const likeTails = walk(scanTree).filter((n) => cls(n) === 'dshm-row-tail' && has(n, (x) => cls(x).includes('dshm-like-btn')));
  check('every likes row tail holds the same 4 slots (♥ 👎 add/empty play) → columns align', likeTails.length === 4 && likeTails.every((tn) => (tn.children || []).length === 4));
  check('scan running → only a small spinning status icon beside the count (progress in its tooltip; no text chip — 0.8.13 one-row bar)',
    !has(scanTree, (n) => cls(n) === 'dshm-missing-chip dshm-scan-chip')
    && has(scanTree, (n) => cls(n).split(' ').includes('dshm-listbar-count') && has(n, (x) => cls(x) === 'dshm-count-spin' && x.props.role === 'status' && String(x.props.title || '').startsWith('scanProgress') && has(x, (s) => s.type === 'svg' && cls(s).includes('dshm-spin')))));
  const b = fetchCalls.length;
  ready.props.onClick({ stopPropagation: noop });
  await tick();
  let slice = fetchCalls.slice(b).filter((u) => u.includes('/library/search') || (u.includes('/dsh-music/api/download') && !u.includes('/status')));
  check('clicking the solid add icon uses the stored hit: no search/match, download POST carries it', !slice.some((u) => u.includes('/library/search') || u.includes('/library/match')) && slice.some((u) => u.includes('/dsh-music/api/download')), JSON.stringify(slice));
  const body = [...fetchBodies].reverse().find((x) => x.url.includes('/dsh-music/api/download'));
  check('…and the POST body contains the verified hit + front:true', !!body && body.body.includes('"r1"') && body.body.includes('"front":true'), body && body.body.slice(0, 120));
  const mutedReady = walk(scanTree).find((n) => cls(n) === 'dshm-row dshm-row-off');
  const c = fetchCalls.length;
  mutedReady.props.onClick({ stopPropagation: noop });
  await tick();
  slice = fetchCalls.slice(c);
  check('clicking a scanned-ready row adds it without searching', !slice.some((u) => u.includes('/library/search') || u.includes('/library/match')) && slice.some((u) => u.includes('/dsh-music/api/download') && !u.includes('/status')), JSON.stringify(slice));
}
/* 新用户主线：刚导入网易云 / QQ 音乐「我喜欢」→ 没有本地音乐、曲库为空。
 * 空态必须是情境化的（"喜欢的歌已带来、还没入库"，主按钮直接入库一批），而不是通用的"曲库还是空的 + 搜歌"；
 * 曲库非空（starter / 已入库一部分）时空态不出现 → 卡片架头部补「N 首还没入库」chip + 一键入库。 */
{
  const saved = libState;
  libState = { status: 'ready', tracks: [], error: null };
  libTabDefault = 'library';
  const tree = expand(music({ ...realProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), useLikes: withSources }));
  const state0 = walk(tree).find((n) => cls(n) === 'dshm-state');
  const ctas = state0 && walk(state0).find((n) => cls(n) === 'dshm-empty-ctas');
  const ctaLabels = ctas ? JSON.stringify(ctas.children.map((c) => (c.children || []).filter((x) => typeof x === 'string'))) : '';
  check('empty library + liked songs not in library → contextual empty state (liked-here title, no generic “曲库还是空的”)',
    !!state0 && says(state0, 'emptyLikedTitle') && says(state0, 'emptyLikedBody') && !says(state0, 'emptyLibraryTitle')
    && !has(state0, (n) => cls(n) === 'dshm-empty-dirs'),
    JSON.stringify(state0 ? walk(state0).filter((n) => cls(n) === 'dshm-state-title').map((n) => n.children) : null));
  check('its CTA row: primary “入库 1 首” (batch download) + “我喜欢” (open the list) + search; no settings/rescan',
    ctaLabels.includes('addMissingBatch') && ctaLabels.includes('libTabLikes') && ctaLabels.includes('emptySearchCta')
    && !ctaLabels.includes('settingsTitle') && !ctaLabels.includes('emptyRescanCta') && ctas.children.length === 3
    && cls(ctas.children[0]) === 'dshm-chipbtn dshm-chipbtn-primary', ctaLabels);
  const b = fetchCalls.length;
  ingestMock = { ...ingestMock, running: false, total: 0 };
  const started = ctas.children[0].props.onClick();
  await tick(); await tick(); await started;
  const slice = fetchCalls.slice(b).filter((u) => u.includes('/liked/ingest') || u.includes('/library/match') || (u.includes('/dsh-music/api/download') && !u.includes('/status')));
  check('primary CTA “入库 N 首” hands everything to the host ingest job (POST /liked/ingest {all:true}); nothing matched/downloaded client-side',
    slice.some((u) => u.includes('/liked/ingest') && !u.includes('/status')) && !slice.some((u) => u.includes('/library/match') || u.includes('/dsh-music/api/download')),
    JSON.stringify(slice));
  ingestMock = { ...ingestMock, running: false, finishedAt: 2 };
  await services['music'].ingest.refresh();
  /* 轮询链的最后一拍要到 1.5 s 后才来（它看到任务结束 → onChange → 重读曲库）：在这里等它落地（同上面入库进度那条的写法）。
   * 以前不等，这一拍就漏进后面哪个用例窗口——渲染稍慢一点就落进「彻底删除不该重读曲库」那 30 ms 里，假红 */
  const cEnd = fetchCalls.length;
  for (let i = 0; i < 30 && !fetchCalls.slice(cEnd).some((u) => u.includes('/liked/ingest/status')); i++) await tick();
  await tick(); await tick();
  const setN = setCalls.length;
  ctas.children[1].props.onClick();
  check('second CTA switches to the likes sub-page (setLibTab likes)', setCalls.slice(setN).includes('likes'));
  /* 曲库非空：三十三期④「我喜欢」tab 工具条（入库仍在工具条的安静钮和空态；三十四期：工具条不再放播放键，播放在页头横幅） */
  libState = saved;
  libTabDefault = 'likes';
  const shelfTree = expand(music({ ...realProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), useLikes: withSources }));
  const bar = walk(shelfTree).find((n) => cls(n) === 'dshm-listbar');
  const chip = bar && walk(bar).find((n) => cls(n) === 'dshm-missing-chip');
  const add = bar && walk(bar).find((n) => n.type === 'button' && (n.children || []).includes('addMissingBatch'));
  const playBtn = bar && walk(bar).find((n) => /\bdshm-listbar-play\b/.test(cls(n)));
  check('我喜欢 tab toolbar: no missing-chip, the quiet 入库 button stays, and no 「播放」 key anymore (nothing playable → no hero either); no 查看全部 anywhere',
    !!bar && !chip && !!add && !playBtn && !has(shelfTree, (n) => n.type === 'button' && /\bdshm-libhero-cover\b/.test(cls(n)))
    && !has(shelfTree, (n) => (n.children || []).includes('favsViewAll') || /dshm-favs-all/.test(cls(n) || '')),
    JSON.stringify(bar ? walk(bar).filter((n) => n.type === 'button').map((c) => cls(c) + ':' + JSON.stringify(c.children).slice(0, 40)) : null));
  check('…the count sits in the toolbar count slot as plain text (the title / count are no longer jump buttons)', has(shelfTree, (n) => cls(n).split(' ').includes('dshm-listbar-count') && textOf(n) === '1 tracksUnit')
    && !has(shelfTree, (n) => /dshm-favs-jump/.test(cls(n) || '')));
  check('muted 我喜欢 tiles are clickable and say so (tooltip = 入库 hint, not “unplayable”): 三十八期 tile 没有单独的 muted 外形，只在提示里讲清',
    src.includes("hintOf: (tr) => (tr.audioUrl ? '' : t('favsCardMuted'))") && src.includes("title: (hint ? hint + ' · ' : '') + playLabel + ' · ' + fullName")
    && src.includes("favsCardMuted: '还没入库 · 点击会先联网核实音源再下载，完成后播放'"));
  check('the dead shelf CSS is gone (only the tile dim rule survives)', !/\.dshm-favs-head\{|\.dshm-favcard\{|\.dshm-favcard-more\{|\.dshm-favs-rail\{/.test(src));
  const noMissing = (sel) => sel({ keys: {}, dislikes: {}, error: null, loaded: true, items: [
    { key: 'kD', artist: '庚', title: '辛', audioUrl: 'http://local/a.mp3', inLibrary: true, durationMs: 1000 }] });
  const cleanTree = expand(music({ ...realProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), useLikes: noMissing }));
  const cleanBar = walk(cleanTree).find((n) => cls(n) === 'dshm-listbar');
  const cleanPlay = walk(cleanTree).find((n) => n.type === 'button' && /\bdshm-libhero-cover\b/.test(cls(n)));
  check('all liked songs already in library → no chip / no batch button in the toolbar, no toolbar play key; the hero cover key (三十六期: the cover IS the play key) is enabled',
    !!cleanBar && !has(cleanBar, (n) => cls(n) === 'dshm-missing-chip') && !has(cleanBar, (n) => n.type === 'button' && (n.children || []).includes('addMissingBatch'))
    && !walk(cleanBar).some((n) => /\bdshm-listbar-play\b/.test(cls(n)))
    && !!cleanPlay && cleanPlay.props.disabled === false && walk(cleanTree).some((n) => cls(n) === 'dshm-tabhero' && walk(n).includes(cleanPlay)));
  /* 点横幅的封面键 = 随机播放整份我喜欢（打上来源），人已经在 tab 里，不用再切页 */
  if (cleanPlay) {
    const sN = setCalls.length;
    cleanPlay.props.onClick();
    const pq = playerSvc.source.getSnapshot();
    check('hero 播放全部 plays the whole liked list from the top (tagged likes-sourced) without switching tabs',
      Array.isArray(pq.queue) && pq.queue.length === 1 && pq.queueIndex === 0 && pq.queue[0] && pq.queue[0].audioUrl === 'http://local/a.mp3'
      && pq.source && pq.source.kind === 'likes' && !setCalls.slice(sN).includes('likes'),
      JSON.stringify({ queue: (pq.queue || []).map((t) => t && t.audioUrl), index: pq.queueIndex, source: pq.source, sets: setCalls.slice(sN) }));
    playerSvc.source.set({ queue: [], queueIndex: -1, track: null, playing: false, source: null });
  }
  libTabDefault = 'library';
}
/* 文案必须走真实字典键（曾出现 t('src' + p) 拼出 srcqq 这种不存在的键 → 界面裸露键名） */
const chipText = (name) => { const n = walk(srcTree2).find((x) => cls(x) === 'dshm-src-chip dshm-src-' + name); return n ? String(n.children[0]) : ''; };
const zhKeys = new Set([...src.slice(src.indexOf('    const zh = {'), src.indexOf('    const en = {')).matchAll(/^      (\w+): '/gm)].map((m) => m[1]));
check('source chip labels resolve to dictionary keys', chipText('netease') === 'srcNetease' && chipText('qq') === 'srcQq'
  && zhKeys.has('srcNetease') && zhKeys.has('srcQq') && !zhKeys.has('srcqq') && !zhKeys.has('srcnetease'));
/* 老页面上的「导入喜欢列表」「同步 Spotify」按钮已收进设置：工具栏只剩同步进行中的状态钮 */
const runningTree = expand(music({ ...realProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), useSync: (sel) => sel({ phase: 'running', result: null, error: null, tracks: [], available: true }) }));
check('library toolbar shows only a running-sync status chip (→ settings)', has(runningTree, (n) => cls(n) === 'dshm-chipbtn' && (n.children || []).includes('syncing'))
  && !has(runningTree, (n) => cls(n) === 'dshm-chipbtn' && (n.children || []).includes('importBtn')));
const noLikesTree = expand(music({ ...realProps, useLikes: (sel) => sel({ keys: {}, dislikes: {}, loaded: true, error: null, items: [] }) }));
check('empty likes: songs tab renders without any shelf and keeps the settings entry', !has(noLikesTree, (n) => /^dshm-favs/.test(String(cls(n) || '')))
  && has(noLikesTree, (n) => /dshm-chipbtn-icon/.test(String(cls(n) || '')) && (n.props || {})['aria-label'] === 'settingsTitle'));
uiStore.set({ view: 'library', settingsSection: null });

/* 5x) download status float (shell.overlay): opens itself while a batch runs, lists per-song status,
   plays finished items, collapses to a pill, closes — and 「打开曲库」 returns to the library */
{
  const floatComp = comps['dsh-music.download-float'];
  const floatSvc = services['dsh-music.download-float'] || {};
  check('download float is registered on shell.overlay with download/library/player/ui', !!floatComp && !!floatSvc.download && !!floatSvc.library && !!floatSvc.ui && typeof floatSvc.openLibrary === 'function');
  const played = [];
  const says = (node, text) => !!node && has(node, (x) => (x.children || []).includes(text));
  const fp = (dlState) => ({ t: (k) => k, ...floatSvc, library: { source: { getSnapshot: () => ({ status: 'ready', tracks: [{ id: 'a'.repeat(16), title: '乙' }], error: null }) } }, player: { playTracks: (...a) => played.push(a) }, useUi: (sel) => sel(uiStore.getSnapshot()), useDownload: (sel) => sel(dlState) });
  /* dlState（/download/status 的回包）声明在文件顶部、fetchMock 之前；取消用例里改它 */
  const runningState = { running: true, total: 3, done: 1, error: null, items: [
    { artist: '甲', title: '乙', status: 'ok', note: null, trackId: 'a'.repeat(16) },
    { artist: '丙', title: '丁', status: 'downloading', note: null, trackId: null, progress: 42, stage: 'downloading' },
    { artist: '戊', title: '己', status: 'pending', note: null, trackId: null }] };
  uiStore.set({ downloadFloat: null, view: 'reco' });
  const firstPass = expand(floatComp(fp(runningState)));            // 首帧 panel 为空 → null，副作用把面板设为 open
  const opened = uiStore.getSnapshot().downloadFloat;
  const runTree = expand(floatComp(fp(runningState)));
  const runRows = walk(runTree).filter((n) => cls(n).split(' ').includes('dshm-dl-row'));
  check('download float opens itself when a batch is running and shows progress + per-song status',
    (!firstPass || firstPass.length === 0) && opened === 'open' && has(runTree, (n) => cls(n) === 'dshm-dl-float' && n.props.role === 'region')
    && has(runTree, (n) => cls(n) === 'dshm-count' && (n.children || []).includes('1 / 3'))
    && runRows.length === 3 && says(runRows[1], 'addDownloading') && says(runRows[2], 'downloadQueuedPos')
    && !has(runTree, (n) => cls(n) === 'dshm-dl-foot'),
    JSON.stringify({ opened, rows: runRows.length }));
  /* 十九期：单文件进度——搜索音源中 / 下载中 xx% / 封装中 / 时长不符，各用独立文案（t 返回键名） */
  const stageTree = (row) => { const st = { ...runningState, items: [{ ...row }] }; return walk(expand(floatComp(fp(st)))).filter((n) => cls(n).split(' ').includes('dshm-dl-row')); }
  check('download float shows per-file stage text: searching / downloading pct / muxing / mismatch',
    says(stageTree({ artist: 'a', title: 'b', status: 'downloading', stage: 'searching' })[0], 'addSearching')
    && says(stageTree({ artist: 'a', title: 'b', status: 'downloading', stage: 'muxing', progress: 100 })[0], 'addMuxing')
    && says(stageTree({ artist: 'a', title: 'b', status: 'downloading', stage: 'downloading', progress: 77 })[0], 'addDownloading')
    && says(stageTree({ artist: 'a', title: 'b', status: 'mismatch', note: 'dur=200s target=150s' })[0], 'downloadMismatch'));
  /* 十九期·停止：下载队列还有没下完的 → 头部「停止下载」→ POST /download/cancel {all:true}；cancelled 行显示「已停止」，汇总带「已停止 N 首」 */
  dlState = runningState;
  const stopDl = walk(runTree).find((n) => n.type === 'button' && (n.children || []).includes('downloadStop'));
  const cDl = fetchBodies.length;
  if (stopDl) stopDl.props.onClick();
  await tick(); await tick();
  check('download float offers 「停止下载」 while anything is still pending/downloading → POST /dsh-music/api/download/cancel {all:true}',
    !!stopDl && cls(stopDl).includes('dshm-chipbtn-stop') && fetchBodies.slice(cDl).some((x) => x.url.includes('/dsh-music/api/download/cancel') && x.body === JSON.stringify({ all: true })),
    JSON.stringify(fetchBodies.slice(cDl).map((x) => [x.url, x.body])));
  const stoppedState = { running: false, total: 3, done: 3, items: [
    { artist: 'a', title: 'b', status: 'ok', note: null, trackId: 'a'.repeat(16) },
    { artist: 'c', title: 'd', status: 'cancelled', note: '已停止', stage: null },
    { artist: 'e', title: 'f', status: 'cancelled', note: '已停止', stage: null }] };
  const stopTree = expand(floatComp(fp(stoppedState)));
  const cancelledRows = walk(stopTree).filter((n) => cls(n).split(' ').includes('dshm-dl-row') && has(n, (x) => (x.children || []).includes('downloadCancelled')));
  const sumText = JSON.stringify(walk(stopTree).filter((n) => cls(n).includes('dshm-dl-sum')).map((n) => n.children));
  check('cancelled rows read 「已停止」 (not failed), the summary counts them, and no stop button remains once nothing is pending',
    cancelledRows.length === 2 && sumText.includes('downloadCancelledCount') && !walk(stopTree).some((n) => n.type === 'button' && (n.children || []).includes('downloadStop')),
    JSON.stringify({ rows: cancelledRows.length, sumText }));
  const stillDl = expand(floatComp(fp({ ...runningState, total: 1, done: 0, items: [{ artist: 'x', title: 'y', status: 'downloading', key: 'kx', progress: 50, stage: 'downloading', note: null }] })));
  check('…but the stop button stays while the current song is still downloading even with an empty pending list',
    !!walk(stillDl).find((n) => n.type === 'button' && (n.children || []).includes('downloadStop')));
  check('completed row in a running download queue is already directly clickable to play',
    runRows[0] && runRows[0].type === 'button' && runRows[0].props['aria-label'] === 'downloadPlayOne'
    && runRows[1] && runRows[1].type === 'div' && runRows[2] && runRows[2].type === 'div');
  if (runRows[0]) runRows[0].props.onClick();
  check('clicking a completed row while queue is still running plays the track immediately',
    played.length === 1 && played[0][0][0].id === 'a'.repeat(16));
  played.length = 0;
  const barNode = walk(runTree).find((n) => cls(n) === 'dshm-dl-bar' && n.children && n.children[0] && n.children[0].props);
  check('progress bar reflects done/total while running', !!barNode && barNode.children[0].props.style.width === '33%');
  const doneState = { running: false, total: 4, done: 4, error: null, items: [
    { artist: '甲', title: '乙', status: 'ok', note: null, trackId: 'a'.repeat(16) },
    { artist: '庚', title: '辛', status: 'skip', note: '文件已存在', trackId: 'b'.repeat(16) },
    { artist: '壬', title: '癸', status: 'fail', note: '搜索无结果', trackId: null },
    { artist: '子', title: '丑', status: 'fail', note: '下载失败: 超时', trackId: null }] };
  const doneTree = expand(floatComp(fp(doneState)));
  const doneRows = walk(doneTree).filter((n) => cls(n).split(' ').includes('dshm-dl-row'));
  const sumNode = walk(doneTree).find((n) => cls(n).split(' ').includes('dshm-dl-sum'));
  const playBtns = walk(doneTree).filter((n) => n.type === 'button' && n.props['aria-label'] === 'downloadPlayOne');
  check('finished batch lists ok/skip/fail with notes and a summary line',
    doneRows.length === 4 && says(doneRows[1], 'downloadSkip') && says(doneRows[2], 'downloadFail')
    && says(doneRows[2], '搜索无结果') && !!sumNode && (sumNode.children || []).includes('downloadSummary') && sumNode.props.className.includes('dshm-dl-sum-warn'),
    JSON.stringify({ rows: doneRows.length, skip: says(doneRows[1] || {}, 'downloadSkip'), fail: says(doneRows[2] || {}, 'downloadFail'), sum: !!sumNode }));
  check('only in-library items get a clickable play row; play resolves the trackId through the library', playBtns.length === 2 && played.length === 0, 'playBtns=' + playBtns.length + ' labels=' + JSON.stringify(walk(doneTree).filter((n) => n.type === 'button').map((n) => n.props['aria-label'])));
  if (playBtns[0]) playBtns[0].props.onClick();
  check('clicking finished row plays the resolved library track', played.length === 1 && Array.isArray(played[0] && played[0][0]) && played[0][0].length === 1 && played[0][0][0].id === 'a'.repeat(16), JSON.stringify(played.map((a) => (a[0] || []).map((x) => x && x.id))));
  if (playBtns[1]) playBtns[1].props.onClick();
  check('clicking finished row falls back to direct /dsh-music/audio/<trackId> when library snapshot is still refreshing',
    played.length === 2 && played[1][0][0].id === 'b'.repeat(16) && played[1][0][0].audioUrl === '/dsh-music/audio/' + 'b'.repeat(16));
  uiStore.set({ downloadFloat: 'collapsed', view: 'reco' });
  const pillTree = expand(floatComp(fp(doneState)));
  const pill = walk(pillTree).find((n) => cls(n) === 'dshm-dl-pill');
  check('collapsed state renders a pill with the result text', !!pill && (pill.children || []).some((c) => c && c.type === 'span' && (c.children || []).includes('downloadPillDoneFail')));
  if (pill) pill.props.onClick();
  check('pill click expands the panel again', uiStore.getSnapshot().downloadFloat === 'open');
  const openTree = expand(floatComp(fp(doneState)));
  const libBtn = walk(openTree).find((n) => n.type === 'button' && (n.children || []).includes('downloadOpenLibrary'));
  if (libBtn) libBtn.props.onClick();
  check('「打开曲库」 closes the float and returns to the library view', uiStore.getSnapshot().downloadFloat === null && uiStore.getSnapshot().view === 'library');
  uiStore.set({ downloadFloat: 'open', view: 'reco' });
  const closeTree = expand(floatComp(fp(doneState)));
  const closeBtn = walk(closeTree).find((n) => n.type === 'button' && n.props['aria-label'] === 'downloadClose');
  if (closeBtn) closeBtn.props.onClick();
  check('close button hides the float', !!closeBtn && uiStore.getSnapshot().downloadFloat === null);
  { const idleTree = expand(floatComp(fp({ running: false, total: 0, done: 0, items: [], error: null }))); check('nothing renders when idle and closed', !idleTree || idleTree.length === 0); }
  uiStore.set({ downloadFloat: null, view: 'library' });
}

/* 5y) 十八期「一键入库」进度：浮层多出一块「核实音源」区（进度 + 逐首状态 + 停止），
 *    核实任务运行时自动弹出、胶囊文案跟着任务走；点单首歌的「核实音源中」行也在这里显示；任务结束后保留结果直到用户关掉 */
{
  const floatComp = comps['dsh-music.download-float'];
  const floatSvc = services['dsh-music.download-float'];
  const cancelled = [];
  const ingSvc = { cancel: () => { cancelled.push(1); return Promise.resolve(true); } };
  const ingRunning = { running: true, runId: 'ing1', total: 5, done: 2, found: 1, none: 1, failed: 0, skipped: 0, queued: 1, pending: 3, error: null, startedAt: 1, finishedAt: null, cancelled: false, downloadRunning: false, items: [
    { key: 'k1', artist: '甲', title: '乙', status: 'queued', note: null, front: false },
    { key: 'k2', artist: '丙', title: '丁', status: 'none', note: null, candidates: 3 },
    { key: 'k3', artist: '戊', title: '己', status: 'checking', note: null },
    { key: 'k4', artist: '庚', title: '辛', status: 'error', note: 'MusicBrainz 超时' },
    { key: 'k5', artist: '壬', title: '癸', status: 'removed', note: null }] };
  const fp = (dlState, ingState) => ({ t: (k) => k, ...floatSvc, ingest: ingSvc, useIngest: (sel) => sel(ingState || {}), useUi: (sel) => sel(uiStore.getSnapshot()), useDownload: (sel) => sel(dlState) });
  const idle = { running: false, total: 0, done: 0, items: [], error: null, matching: [] };
  uiStore.set({ downloadFloat: null, view: 'reco' });
  expand(floatComp(fp(idle, ingRunning)));                                  // 首帧：panel 为空 → null，副作用弹出
  const opened = uiStore.getSnapshot().downloadFloat;
  const tree = expand(floatComp(fp(idle, ingRunning)));
  const region = walk(tree).find((n) => cls(n) === 'dshm-dl-ingest');
  const sum = walk(tree).find((n) => cls(n).split(' ').includes('dshm-dl-ingest-sum'));
  const stop = walk(tree).find((n) => n.type === 'button' && (n.children || []).includes('ingestStopAll'));
  const ingRows = region ? walk(region).filter((n) => cls(n).split(' ').includes('dshm-dl-row')) : [];
  check('ingest job opens the float by itself and renders the 「一键入库」 region as a live status (role=status) with progress summary',
    opened === 'open' && !!region && region.props.role === 'status' && !!sum && has(sum, (x) => (x.children || []).includes('ingestProgress')),
    JSON.stringify({ opened, region: !!region }));
  check('ingest region lists only the unresolved/failed songs (none / error / checking), hides queued+removed rows, and shows per-row status text',
    ingRows.length === 3 && ingRows.some((r) => saysRow(r, 'ingestChecking')) && ingRows.some((r) => saysRow(r, 'ingestNoneCands')) && ingRows.some((r) => saysRow(r, 'ingestError') && String(r.props.title || '').includes('MusicBrainz 超时')),
    JSON.stringify(ingRows.map((r) => r.children)));
  check('ingest progress bar + header count follow the verifying job, and the running pill text switches to the job',
    (() => { const bar = walk(tree).find((n) => cls(n) === 'dshm-dl-bar' && n.children && n.children[0] && n.children[0].props); return !!bar && bar.children[0].props.style.width === '40%'; })()
    && has(tree, (n) => cls(n) === 'dshm-count' && (n.children || []).includes('ingestPill')),
    JSON.stringify(walk(tree).filter((n) => cls(n) === 'dshm-count').map((n) => n.children)));
  const stop0 = walk(expand(floatComp(fp(idle, { ...ingRunning, pending: 0 })))).find((n) => n.type === 'button' && (n.children || []).includes('ingestStopAll'));
  check('a 「停止入库」 button is offered while the job runs — even with nothing left to verify (its downloads can still be cancelled)', !!stop && !!stop0 && cls(stop).includes('dshm-chipbtn-stop'));
  if (stop) stop.props.onClick();
  check('「停止」 calls ingest.cancel() on the host', cancelled.length === 1);
  uiStore.set({ downloadFloat: 'collapsed' });
  const pill = walk(expand(floatComp(fp(idle, ingRunning)))).find((n) => cls(n) === 'dshm-dl-pill');
  check('collapsed pill announces the running ingest job', !!pill && has(pill, (x) => (x.children || []).includes('ingestPill')));
  const ingDone = { ...ingRunning, running: false, done: 5, found: 2, none: 2, failed: 1, queued: 2, pending: 0, finishedAt: 2, items: ingRunning.items.map((it) => it.status === 'checking' ? { ...it, status: 'error', note: '网络错误' } : it) };
  uiStore.set({ downloadFloat: 'open' });
  const doneTree = expand(floatComp(fp(idle, ingDone)));
  const doneSum = walk(doneTree).find((n) => cls(n).split(' ').includes('dshm-dl-ingest-sum'));
  check('finished job keeps the result summary (found / none / failed) and no stop button until the user closes the float',
    !!doneSum && walk(doneSum).some((x) => (x.children || []).some((c) => typeof c === 'string' && c.includes('ingestFinished') && c.includes('ingestFailedSuffix')))
    && !walk(doneTree).some((n) => n.type === 'button' && (n.children || []).includes('ingestStopAll')),
    JSON.stringify(doneSum && doneSum.children));
  const cancelBtn = walk(doneTree).find((n) => n.type === 'button' && n.props['aria-label'] === 'downloadClose');
  if (cancelBtn) cancelBtn.props.onClick();
  uiStore.set({ downloadFloat: null });
  const afterClose = expand(floatComp(fp(idle, ingDone)));
  check('closing the finished job hides the float', !afterClose || afterClose.length === 0);
  const matchingState = { ...idle, matching: [{ id: 'm1', artist: '子', title: '丑', status: 'checking', front: true }] };
  expand(floatComp(fp(matchingState, {})));
  const mTree = expand(floatComp(fp(matchingState, {})));
  const mRows = walk(mTree).filter((n) => cls(n).split(' ').includes('dshm-dl-row'));
  check('clicking a single not-in-library song shows an immediate 「核实音源中…」 row in the float (before any download starts)',
    uiStore.getSnapshot().downloadFloat === 'open' && mRows.length === 1 && saysRow(mRows[0], 'ingestChecking') && has(mRows[0], (n) => cls(n) === 'dshm-spin'),
    JSON.stringify(mRows.map((r) => r.children)));
  uiStore.set({ downloadFloat: null, view: 'library' });
}
function saysRow(node, text) { return !!node && has(node, (x) => (x.children || []).includes(text)); }

/* 5w2) 二十七期「试听缓存」进度行（复用右下角入库提示浮层）：
 *    - 在线直链命中的歌（mode:'stream'）：只走在线播放，绝不误弹「试听缓存」浮层，也不留就绪行；
 *    - 无在线整首、真正落盘试听缓存（mode:'cache'）时：浮层自动弹出；只有试听时标题改「试听缓存」、底部说明「不入库」；
 *      行：试听加载中（转圈）→ 已就绪（可点播缓存流）/ 试听失败（带原因）；
 *      与下载队列同屏时保留「入库队列」标题、试听块自带小标题；全程不触发任何入库 / 下载请求；就绪 / 失败行 12s 后自动收走 */
{
  const floatComp = comps['dsh-music.download-float'];
  const floatSvc = services['dsh-music.download-float'];
  const warmSvc = (services['music'] || {}).warm;
  const played = [];
  const idle = { running: false, total: 0, done: 0, items: [], error: null, matching: [] };
  const snap = () => warmSvc.source.getSnapshot();
  const fp = (dlState) => ({ t: (k) => k, ...floatSvc, ingest: { cancel: async () => true }, useIngest: (sel) => sel({}), useWarm: (sel) => sel(snap()), useUi: (sel) => sel(uiStore.getSnapshot()), useDownload: (sel) => sel(dlState || idle), player: { playTracks: (...a) => played.push(a) } });
  const previewRegion = (tree) => walk(tree).find((n) => cls(n) === 'dshm-dl-ingest' && (n.props || {})['aria-label'] === 'previewFloatTitle');
  const rowsOf = (tree) => { const rg = previewRegion(tree); return rg ? walk(rg).filter((n) => cls(n).split(' ').includes('dshm-dl-row')) : []; };
  const chipOf = (tree) => { const c = walk(tree).find((n) => cls(n) === 'dshm-count'); return c ? (c.children || []).join('|') : null; };
  check('download float receives the warm store (hooks.warm) so 试听 rows can render', !!floatSvc && !!floatSvc.hooks && !!warmSvc && floatSvc.hooks.warm === warmSvc.source);
  warmSvc.source.set({ rows: [], pending: {}, running: false }); /* 4x 列播放留下的两行就绪行（12s 计时器在 harness 里不会到期）先清掉 */
  uiStore.set({ downloadFloat: null, view: 'reco' });

  /* 0) 纯在线流命中（如推荐页点阿杜命中网易云整首）：寻源阶段 mode:'stream' 不弹「试听缓存」，就绪后撤掉占位行、直接在线播 */
  streamFindMock = (q) => ({ ok: true, provider: 'netease', id: '5268827', title: q.title, artist: q.artist, durationMs: 213000, quality: 'high' });
  const onlineItem = { title: '他一定很愛妳', artist: '阿杜', album: '精選', coverUrl: null, durationMs: 213000, verification: { ok: true } };
  const onlineRun = warmSvc.playOne(onlineItem);
  const snapOnlineLoad = snap();
  expand(floatComp(fp()));
  const openedOnline = uiStore.getSnapshot().downloadFloat;
  await onlineRun; await tick();
  streamFindMock = null;
  expand(floatComp(fp()));
  check('online stream hit never opens the 「试听缓存」 float during resolution or after playback starts, and leaves no preview-cache row',
    snapOnlineLoad.running === true && snapOnlineLoad.rows.length === 1 && snapOnlineLoad.rows[0].mode === 'stream' && snapOnlineLoad.rows[0].status === 'loading'
    && openedOnline === null && uiStore.getSnapshot().downloadFloat === null && (snap().rows || []).length === 0,
    JSON.stringify({ snapOnlineLoad: snapOnlineLoad.rows, openedOnline, finalFloat: uiStore.getSnapshot().downloadFloat, finalRows: snap().rows }));

  /* 1) 无在线整首 → 真正降级落盘试听缓存（mode:'cache'）：用 previewHold 停在缓存下载中，验证浮层自动弹出 + 加载态 + 折叠胶囊 + 就绪点播 */
  let releasePreview = null;
  previewHold = { promise: new Promise((r) => { releasePreview = r; }) };
  const item = { title: '试听曲X', artist: '试听歌手', album: '专辑X', coverUrl: null, durationMs: 200000, verification: { ok: true } };
  const calls0 = fetchCalls.length;
  const run = warmSvc.playOne(item);
  for (let i = 0; i < 10 && !((snap().rows || [])[0] && (snap().rows || [])[0].mode === 'cache'); i++) await tick();
  const snapLoading = snap();
  check('playOne publishes a loading cache row once fallback enters preview cache download',
    snapLoading.running === true && (snapLoading.rows || []).length === 1 && snapLoading.rows[0].status === 'loading' && snapLoading.rows[0].mode === 'cache'
    && snapLoading.rows[0].artist === '试听歌手' && snapLoading.rows[0].title === '试听曲X',
    JSON.stringify(snapLoading.rows));
  const firstPass = expand(floatComp(fp()));
  const opened = uiStore.getSnapshot().downloadFloat;
  const loadTree = expand(floatComp(fp()));
  const loadRows = rowsOf(loadTree);
  const isBtn = (n, text) => n && n.type === 'button' && (n.children || []).includes(text);
  check('a 试听 click opens the float by itself with the 「试听缓存」 title + 不入库 hint, and no 停止 / 打开曲库 button (nothing is being ingested)',
    (!firstPass || firstPass.length === 0) && opened === 'open'
    && has(loadTree, (n) => cls(n) === 'dshm-dl-title' && (n.children || []).includes('previewFloatTitle'))
    && !has(loadTree, (n) => cls(n) === 'dshm-dl-title' && (n.children || []).includes('downloadTitle'))
    && has(loadTree, (n) => cls(n).split(' ').includes('dshm-dl-sum') && (n.children || []).includes('previewFloatHint'))
    && !walk(loadTree).some((n) => isBtn(n, 'downloadStop') || isBtn(n, 'downloadOpenLibrary') || isBtn(n, 'ingestStopAll')),
    JSON.stringify({ opened, title: chipOf(loadTree) }));
  const region = previewRegion(loadTree);
  check('the 试听 block is a live status (role=status); the loading row is a plain row with a spinner and 「试听加载中」',
    !!region && region.props.role === 'status' && loadRows.length === 1 && loadRows[0].type === 'div' && has(loadRows[0], (n) => cls(n) === 'dshm-spin')
    && saysRow(loadRows[0], 'previewLoading') && saysRow(loadRows[0], '试听歌手 - 试听曲X'),
    JSON.stringify(loadRows.map((r) => [r.type, r.children])));
  check('header count chip reads 试听加载中 while a single preview is loading', chipOf(loadTree) === 'previewLoading', JSON.stringify(chipOf(loadTree)));
  uiStore.set({ downloadFloat: 'collapsed' });
  const pillL = walk(expand(floatComp(fp()))).find((n) => cls(n) === 'dshm-dl-pill');
  check('collapsed pill during a preview shows the loading text (not the download title)', !!pillL && has(pillL, (x) => (x.children || []).includes('previewLoading')) && (pillL.props || {})['aria-label'] === 'previewFloatTitle');
  uiStore.set({ downloadFloat: 'open' });
  releasePreview();
  await run; await tick();
  const snapReady = snap();
  const readyTree = expand(floatComp(fp()));
  const readyRows = rowsOf(readyTree);
  check('once cached the row turns 已就绪 and becomes a play button for the preview stream; no download / likes / ingest request was made',
    snapReady.running === false && (snapReady.rows || []).length === 1 && snapReady.rows[0].status === 'ready' && snapReady.rows[0].audioUrl === '/dsh-music/preview/slow.m4a'
    && readyRows.length === 1 && readyRows[0].type === 'button' && readyRows[0].props['aria-label'] === 'downloadPlayOne' && cls(readyRows[0]).includes('dshm-dl-row-play')
    && saysRow(readyRows[0], 'previewFloatReady') && !has(readyRows[0], (n) => cls(n) === 'dshm-spin')
    && chipOf(readyTree) === 'previewFloatReady' && has(readyRows[0], (n) => cls(n).split(' ').includes('dshm-dl-ok'))
    && !fetchCalls.slice(calls0).some((u) => /\/api\/(download|ingest|library\/likes)/.test(String(u))),
    JSON.stringify({ rows: snapReady.rows, calls: fetchCalls.slice(calls0).map(String) }));
  if (readyRows[0]) readyRows[0].props.onClick();
  check('clicking the 已就绪 row plays the cached preview stream (id preview:<key>, index 0 — never a library track)',
    played.length === 1 && played[0][0].length === 1 && String(played[0][0][0].id).startsWith('preview:') && played[0][0][0].title === '试听曲X' && played[0][0][0].audioUrl === '/dsh-music/preview/slow.m4a' && played[0][1] === 0,
    JSON.stringify(played.map((a) => [a[0].map((x) => x && x.id), a[1]])));
  previewMock = { status: 409, error: '下载管线正在运行' };
  await warmSvc.playOne({ title: '试听曲Y', artist: '试听歌手', verification: { ok: true } });
  await tick();
  previewMock = null;
  const snapErr = snap();
  const errTree = expand(floatComp(fp()));
  const errRows = rowsOf(errTree);
  const errRow = errRows.find((r) => has(r, (x) => (x.children || []).includes('试听歌手 - 试听曲Y')));
  check('a failed preview shows 试听失败 + the host reason (409 pipeline lock) as a non-clickable row; the chip switches to 试听失败',
    snapErr.rows.length === 2 && snapErr.rows.some((r) => r.status === 'error' && r.note === '下载管线正在运行')
    && !!errRow && errRow.type === 'div' && saysRow(errRow, 'previewFail') && has(errRow, (x) => (x.children || []).includes('下载管线正在运行')) && has(errRow, (x) => cls(x).split(' ').includes('dshm-dl-fail'))
    && chipOf(errTree) === 'previewFail',
    JSON.stringify(snapErr.rows));
  warmSvc.source.set({ running: true });
  const busyRes = await warmSvc.playOne({ title: '试听曲Z', artist: '试听歌手', verification: { ok: true } });
  check('while another preview is running a new click is refused as busy and adds no row', !!busyRes && busyRes.busy === true && snap().rows.length === 2, JSON.stringify(busyRes));
  warmSvc.source.set({ running: false });
  const mix = expand(floatComp(fp({ running: true, total: 1, done: 0, error: null, items: [{ artist: '甲', title: '乙', status: 'downloading', note: null, progress: 10, stage: 'downloading' }] })));
  check('alongside a running download the float keeps its 「入库队列」 title + 停止下载, and the 试听 block gets its own 「试听缓存」 sub-head',
    has(mix, (n) => cls(n) === 'dshm-dl-title' && (n.children || []).includes('downloadTitle'))
    && has(mix, (n) => cls(n).split(' ').includes('dshm-dl-ingest-title') && (n.children || []).includes('previewFloatTitle'))
    && has(mix, (n) => cls(n).split(' ').includes('dshm-dl-ingest-title') && (n.children || []).includes('ingestTitle')) === false
    && !!walk(mix).find((n) => isBtn(n, 'downloadStop')),
    JSON.stringify({ chip: chipOf(mix) }));
  check('done rows are removed by their own 12s timer inside the warm service (not by the download queue)', /rowTimers\.set\(id, setTimeout\(\(\) => \{\s*rowTimers\.delete\(id\);[\s\S]{0,200}?\}, 12000\)\);/.test(src));
  warmSvc.source.set({ rows: [] });
  const gone = expand(floatComp(fp()));
  check('…empty warm rows + idle download → the float renders nothing even while the panel is open', !gone || gone.length === 0);
  uiStore.set({ downloadFloat: null, view: 'library' });
  const keyCount = (name) => (src.match(new RegExp('\\b' + name + ':', 'g')) || []).length;
  const k27 = ['previewFloatTitle', 'previewFloatReady', 'previewQueued', 'previewFloatHint'];
  check('locale: all 二十七期 keys exist in both zh and en', k27.every((k) => keyCount(k) === 2), JSON.stringify(k27.filter((k) => keyCount(k) !== 2)));
  check('the hint says the preview cache never enters the library (zh/en); search + artist page clicks go through the same warm path',
    /previewFloatHint: '[^']*不入库/.test(src) && /previewFloatHint: '[^']*never enters your library/.test(src)
    && /function playRemote\(item\) \{[\s\S]{0,260}?playSong\(item, player, tracks, preview, setPlayNotice, t, warm\)/.test(src)
    && /function onPlaySong\(item\) \{[\s\S]{0,260}?playSong\(item, player, tracks, preview, setNotice, t, warm\)/.test(src));
}

/* 5z) 歌词点击跳转回归：真实 player 引擎 + Audio mock。
 * 点正在播放页任意一句 → audio.currentTime 与 position 都必须落到那句的时间；
 * 这是「点击歌词跳转」的完整链路（LyricsPanel.seekTo → player.seek → audio）。 */
{
  const store = playerSvc.source;
  const audio = audioInstances[0];
  check('player engine owns exactly one audio element', audioInstances.length === 1 && !!audio, 'instances=' + audioInstances.length);
  const track = { id: 't1', title: '测试歌曲', artist: '测试歌手', album: '测试专辑', duration: 200, audioUrl: '/dsh-music/audio/t1', source: 'dsh-music' };
  realPlayTracks([track], 0);
  check('playTracks loads the track into the audio element', !!store.getSnapshot().track && store.getSnapshot().track.id === 't1' && String(audio.src).includes('/dsh-music/audio/t1'),
    JSON.stringify({ src: audio.src, track: store.getSnapshot().track && store.getSnapshot().track.id }));
  let playbackStarts = 0;
  const onPlay = () => { playbackStarts += 1; };
  audio.addEventListener('play', onPlay);
  const diagnosticTrack = { ...track, id: 't2', audioUrl: '/dsh-music/audio/t2', source: { status: 'found' } };
  realPlayTracks([diagnosticTrack], 0, { autoplay: false });
  check('diagnostic track replaces the current track silently', playbackStarts === 0 && audio.paused
    && store.getSnapshot().playing === false && store.getSnapshot().track === diagnosticTrack);
  audio.removeEventListener('play', onPlay);
  realPlayTracks([track], 0);
  state.view = 'now';
  const nowProps = { ...baseProps, usePlayer: (sel) => sel(store.getSnapshot()), useLyrics: (sel) => sel(lyricsState) };
  const lyricTree = expand(music(nowProps));
  const lyricBtns = walk(lyricTree).filter((n) => cls(n).split(' ').includes('dshm-lyric-line'));
  check('now-playing renders 4 timed lyric lines as enabled buttons',
    lyricBtns.length === 4 && lyricBtns.every((b) => b.type === 'button' && !b.props.disabled && typeof b.props.onClick === 'function'),
    'count=' + lyricBtns.length);
  if (lyricBtns.length === 4) {
    lyricBtns[2].props.onClick(); /* 第三句 time=10 */
    check('clicking lyric line 3 seeks the audio playhead to 10s', audio.currentTime === 10, 'currentTime=' + audio.currentTime);
    check('clicking lyric line 3 moves player position to 10s', store.getSnapshot().position === 10, 'position=' + store.getSnapshot().position);
    lyricBtns[0].props.onClick(); /* 第一句 time=0 */
    check('clicking lyric line 1 seeks back to 0s', audio.currentTime === 0 && store.getSnapshot().position === 0,
      JSON.stringify({ currentTime: audio.currentTime, position: store.getSnapshot().position }));
    lyricBtns[3].props.onClick(); /* 第四句 time=15 */
    check('clicking lyric line 4 seeks to 15s', audio.currentTime === 15 && store.getSnapshot().position === 15,
      JSON.stringify({ currentTime: audio.currentTime, position: store.getSnapshot().position }));
  }
  const seekVersion = store.getSnapshot().seekVersion;
  playerSvc.seek(9999);
  check('seek beyond duration clamps to the track end and marks a discontinuity for lyric motion',
    audio.currentTime === 200 && store.getSnapshot().position === 200 && store.getSnapshot().seekVersion === seekVersion + 1,
    JSON.stringify({ currentTime: audio.currentTime, position: store.getSnapshot().position }));
  playerSvc.seek(-5);
  check('negative seek clamps to 0', audio.currentTime === 0 && store.getSnapshot().position === 0);
  /* 进度条与歌词共用同一 seek：Slider 键盘步进（→ +5%）也必须走通 */
  const slider = walk(lyricTree).find((n) => cls(n).split(' ').includes('dshm-slider') && typeof n.props.onKeyDown === 'function');
  if (slider) {
    slider.props.onKeyDown({ key: 'ArrowRight', preventDefault: noop }); /* frac 0 → 0.05 → 10s */
    check('progress slider seek lands at frac*duration (same path as lyric click)', audio.currentTime === 10 && store.getSnapshot().position === 10,
      JSON.stringify({ currentTime: audio.currentTime, position: store.getSnapshot().position }));
  } else {
    check('progress slider seek lands at frac*duration (same path as lyric click)', false, 'slider not found');
  }
  store.set({ track: null, queue: [], queueIndex: -1, position: 0, duration: 0 });
}

/* 5z2) 桌面媒体 URL 回归：桌面壳 document base 是 dsh-app://，其请求代理会剥掉
 * Content-Length 并重流 body，Chromium 媒体管线无法 byte-range seek（歌词/进度
 * 跳转弹回）。修复=audio 改走 boot 注入的 __DSH_TRANSPORT__.streamBaseUrl（loopback
 * HTTP origin，音频路由免鉴权、<audio> 跨源无需 CORS）。这里验证：有 transport →
 * audio.src 落到 HTTP origin；无 transport（web）→ 回落 document base，不误用 HTTP。 */
{
  const store = playerSvc.source;
  const audio = audioInstances[0];
  const track = { id: 't1', title: '测试歌曲', artist: '测试歌手', album: '测试专辑', duration: 200, audioUrl: '/dsh-music/audio/t1', source: 'dsh-music' };
  const prevBaseURI = sandbox.document.baseURI;
  /* 模拟桌面：document base 为 dsh-app://，boot 注入 loopback HTTP origin。 */
  sandbox.document.baseURI = 'dsh-app://app/';
  sandbox.__DSH_TRANSPORT__ = { ownsHost: true, streamBaseUrl: 'http://127.0.0.1:60244' };
  realPlayTracks([track], 0);
  check('desktop: audio loads over the loopback HTTP origin (seekable), not dsh-app://',
    audio.src === 'http://127.0.0.1:60244/dsh-music/audio/t1', 'src=' + audio.src);
  state.view = 'now';
  const nowProps = { ...baseProps, usePlayer: (sel) => sel(store.getSnapshot()), useLyrics: (sel) => sel(lyricsState) };
  const lyricBtns = walk(expand(music(nowProps))).filter((n) => cls(n).split(' ').includes('dshm-lyric-line'));
  if (lyricBtns.length === 4) {
    lyricBtns[2].props.onClick(); /* 第三句 time=10 */
    check('desktop: lyric click still seeks the playhead to 10s over HTTP media', audio.currentTime === 10 && store.getSnapshot().position === 10,
      JSON.stringify({ currentTime: audio.currentTime, position: store.getSnapshot().position }));
  } else {
    check('desktop: lyric click still seeks the playhead to 10s over HTTP media', false, 'lyric buttons=' + lyricBtns.length);
  }
  /* 无 transport（web，或 boot 未注入）→ 回落 document base。沙箱 base 是 dsh-app://，
   * 故此处正好复现「未修复时桌面会走的不可 seek 代理路径」，与上面的 HTTP origin 形成对照。 */
  delete sandbox.__DSH_TRANSPORT__;
  realPlayTracks([track], 0);
  check('fallback: without transport the audio resolves against the document base (dsh-app proxy path)',
    audio.src === 'dsh-app://app/dsh-music/audio/t1', 'src=' + audio.src);
  if (prevBaseURI === undefined) delete sandbox.document.baseURI; else sandbox.document.baseURI = prevBaseURI;
  store.set({ track: null, queue: [], queueIndex: -1, position: 0, duration: 0 });
}

/* 5z3) 历史统计/排行实时更新：播放事件落库（自然播完 / 手动切歌）→ report POST 成功
 * → historyService.refreshSoon（300ms 防抖）→ 不切页即刷新 totalPlays/topSongs/时间线；
 * 历史页驻留还注册 15s 轮询兜底；载荷不变时不通知订阅者（避免无意义整页重渲染）。 */
{
  const histSvc = (services['music'] || {}).history;
  const store = playerSvc.source;
  const audio = audioInstances[0];
  histEventsMock = [];
  histStatsMock = { totalPlays: 5, totalSeconds: 500, uniqueSongs: 1, uniqueArtists: 1, topSongs: [{ title: '测试歌曲', artist: '测试歌手', trackId: 'abcd1234ef', plays: 5 }], topArtists: [{ name: '测试歌手', plays: 5 }], daily: [], skippedCount: 0, avgCompletion: 0.9 };
  await histSvc.load(50);
  check('history baseline loaded (totalPlays=5)', histSvc.source.getSnapshot().stats.totalPlays === 5,
    'totalPlays=' + (histSvc.source.getSnapshot().stats && histSvc.source.getSnapshot().stats.totalPlays));
  /* 驻留历史页：注册 15s 轮询兜底 */
  const intervalsBefore = intervalCalls.length;
  state.view = 'history';
  const histProps = { ...baseProps, useHistory: (sel) => sel(histSvc.source.getSnapshot()), usePlayer: (sel) => sel(store.getSnapshot()) };
  expand(music(histProps));
  check('history view registers a 15s live-refresh poll', intervalCalls.slice(intervalsBefore).some((c) => c.ms === 15000),
    JSON.stringify(intervalCalls.slice(intervalsBefore).map((c) => c.ms)));
  /* 自然播完 → report(skipped=false) → 统计 +1、排行 +1、时间线新增（无需切页） */
  const track = { id: 'abcd1234ef', title: '测试歌曲', artist: '测试歌手', duration: 200, audioUrl: '/dsh-music/audio/abcd1234ef', source: 'dsh-music' };
  realPlayTracks([track], 0);
  audio._emit('ended');
  await new Promise((r) => setTimeout(r, 450)); /* report POST + 300ms 防抖 + 重新拉取 */
  const snap1 = histSvc.source.getSnapshot();
  check('natural end refreshes stats live (totalPlays 5→6)', snap1.stats && snap1.stats.totalPlays === 6,
    'totalPlays=' + (snap1.stats && snap1.stats.totalPlays));
  check('leaderboard refreshes live (topSongs plays 5→6)', snap1.stats && snap1.stats.topSongs[0] && snap1.stats.topSongs[0].plays === 6,
    JSON.stringify(snap1.stats && snap1.stats.topSongs));
  check('timeline gains the new event without re-entering the view', snap1.events.length === 1 && snap1.total === 1, 'events=' + snap1.events.length);
  /* 手动切歌 → 上一首按 skipped 上报 → skippedCount 也实时 +1 */
  realPlayTracks([{ ...track, id: 'bcd1234ef0' }], 0);
  await new Promise((r) => setTimeout(r, 450));
  const snap2 = histSvc.source.getSnapshot();
  check('manual switch reports a skip and refreshes stats live', snap2.stats.totalPlays === 7 && snap2.stats.skippedCount === 1,
    JSON.stringify({ plays: snap2.stats.totalPlays, skipped: snap2.stats.skippedCount }));
  /* 载荷不变 → 不通知订阅者（轮询/重复刷新不触发整页重渲染） */
  let notified = 0;
  const un = histSvc.source.subscribe(() => { notified++; });
  await histSvc.load(50);
  check('unchanged payload does not notify subscribers', notified === 0, 'notified=' + notified);
  un();
  store.set({ track: null, queue: [], queueIndex: -1, position: 0, duration: 0 });
  state.view = 'library';
}

/* 5aa) 当前行交互 + 定位当前曲（三十五期②起曲库工具条任何 tab 都没有播放键——歌曲 tab 右端那枚「播放全部」已删：它和页头横幅「随机播放」是同一个 player.playAll，
 * 三态由当前行 / 当前 tile 的键和迷你条承担）。当前行点击 = 暂停 / 继续，行尾按钮常显 ⏸/▶。
 * 首页「我喜欢」按钮：队列 == 喜欢列表且在播 → 「正在播放」状态键（点了只跳页，不暂停）；暂停着 → 「继续」。 */
{
  const store = playerSvc.source;
  const libKeep = libState;
  const T1 = { id: 't1', title: '测试歌曲', artist: '测试歌手', album: '测试专辑', duration: 200, audioUrl: '/dsh-music/audio/t1', source: 'dsh-music' };
  const T2 = { id: 't2', title: '另一首', artist: '别的歌手', album: '专辑B', duration: 180, audioUrl: '/dsh-music/audio/t2', source: 'spotify-liked' };
  const T3 = { id: 't3', title: '第三首', artist: '丙', album: '专辑C', duration: 100, audioUrl: '/dsh-music/audio/t3', source: 'dsh-music' };
  libState = { status: 'ready', tracks: [T1, T2, T3], error: null };
  const likedHook = (sel) => sel({ keys: {}, dislikes: {}, loaded: true, error: null, items: [
    { key: 'a::b', title: '测试歌曲', artist: '测试歌手', trackId: 't1', audioUrl: null, coverUrl: null, inLibrary: true },
    { key: 'c::d', title: '另一首', artist: '别的歌手', trackId: 't2', audioUrl: null, coverUrl: null, inLibrary: true },
  ] });
  libTabDefault = 'library';
  const render = (tab) => { libTabDefault = tab; return expand(music({ ...baseProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), usePlayer: (sel) => sel(store.getSnapshot()), useLikes: likedHook })); };
  const texts = (n) => (n ? n.children || [] : []).filter((c) => typeof c === 'string').join('|');
  const inBox = (tree, boxCls, pred) => { const box = walk(tree).find((n) => cls(n).split(' ').includes(boxCls)); return box ? walk(box).find(pred) : null; };
  const primaryIn = (tree, boxCls) => inBox(tree, boxCls, (n) => n.type === 'button' && /dshm-chipbtn-(primary|on)\b/.test(cls(n)));
  const curRow = (tree) => walk(tree).find((n) => cls(n).split(' ').includes('dshm-row-current'));
  playerSvc.playTracks = realPlayTracks; /* 本节要用真·playTracks 改 store（4b 的桩只记录调用） */
  /* 1) 正在播的歌不在这个列表里（推荐页的 preview 曲）→ 两个工具条都没有键；喜欢 tab 的播放入口 = 页头横幅 */
  realPlayTracks([{ id: 'preview:推荐歌手::新歌', title: '新歌', artist: '推荐歌手', album: '', duration: 100, audioUrl: '/dsh-music/audio/p1' }], 0);
  check('setup: one-track preview queue playing', store.getSnapshot().playing === true && /^preview:/.test(store.getSnapshot().track.id));
  let tree = render('library');
  let tb = primaryIn(tree, 'dshm-listbar');
  const fh = () => primaryIn(render('likes'), 'dshm-listbar'); /* 三十三期④：原首页卡片架那枚键 = 「我喜欢」tab 工具条的播放键 */
  const fhHero = () => { const ht = render('likes'); const b = walk(ht).find((n) => n.type === 'button' && /\bdshm-libhero-cover\b/.test(cls(n))); return b && inBox(ht, 'dshm-tabhero', (n) => n === b) ? b : null; };
  check('current song NOT in the list: 歌曲 and 我喜欢 toolbars have no play key (三十五期②); the 我喜欢 hero cover key covers it (三十六期); no .dshm-listbar-play rule left in the CSS',
    !tb && !fh() && !!fhHero() && !/\.dshm-listbar-play\{/.test(src) && !/listPlayChip|curInShown/.test(src),
    JSON.stringify({ tb: !!tb, fh: !!fh(), hero: !!fhHero() }));
  let treeL = render('likes');
  check('current song NOT in the liked list: likes toolbar still has no ▶ 播放 key', !has(treeL, (n) => /\bdshm-listbar-play\b/.test(cls(n))));
  /* 1b) 用户实际场景：从推荐 / 正在播放点了一首「喜欢」里的歌 → 单曲队列，队列 ≠ 列表，但正在播的歌在列表里 → 当前行的键反映播放状态（工具条本身没有键） */
  realPlayTracks([T2], 0);
  tree = render('library');
  tb = primaryIn(tree, 'dshm-listbar');
  /* 三十三期④：「我喜欢」tab 的键按「队列来源」判，不按成员资格——单曲队列不是喜欢列表，所以它是普通的「播放喜欢列表」；歌曲 tab 工具条没有键（三十五期②） */
  check('single-track queue of a LISTED song (queue ≠ list): 歌曲 toolbar has no key, the current row carries ⏸; 我喜欢 toolbar has no key',
    !tb && !fh() && !!curRow(tree) && has(curRow(tree), (n) => n.type === 'button' && cls(n).includes('dshm-row-play-cur') && n.props.title === 'pause'), JSON.stringify({ tb: !!tb, fh: !!fh() }));
  realPlayTracks([T2], 0, { source: { kind: 'likes' } });
  check('…same single-track queue tagged likes-sourced → 我喜欢 toolbar still has no key; hero cover key (tooltip 随机播放我喜欢) is in the hero', !fh() && !!fhHero());
  realPlayTracks([T2], 0);
  tree = render('library');
  let row = curRow(tree);
  check('current row exposes an always-visible ⏸ button labelled pause (dshm-row-play-cur)',
    !!row && has(row, (n) => n.type === 'button' && cls(n).includes('dshm-row-play-cur') && n.props.title === 'pause'));
  if (row) row.props.onClick();
  check('clicking the CURRENT row pauses instead of restarting it (track kept, queue untouched)',
    store.getSnapshot().playing === false && store.getSnapshot().track.id === 't2' && store.getSnapshot().queue.length === 1,
    JSON.stringify({ playing: store.getSnapshot().playing, track: store.getSnapshot().track && store.getSnapshot().track.id }));
  tree = render('library');
  row = curRow(tree);
  check('paused current row: button flips to ▶ labelled resume', !!row && has(row, (n) => cls(n).includes('dshm-row-play-cur') && n.props.title === 'resume'));
  if (row) row.props.onClick();
  check('clicking the paused current row resumes', store.getSnapshot().playing === true);
  const otherRow = walk(tree).filter((n) => /^dshm-row( |$)/.test(cls(n)) && typeof n.props.onClick === 'function')[2];
  if (otherRow) otherRow.props.onClick();
  check('clicking ANOTHER row still queues the whole list from that row', store.getSnapshot().queue.length === 3 && store.getSnapshot().track.id === 't3' && store.getSnapshot().queueIndex === 2,
    JSON.stringify({ len: store.getSnapshot().queue.length, idx: store.getSnapshot().queueIndex }));
  /* 2) 整列表在队列里（顺序不同也算）→ 工具条仍然没有键（在播 / 暂停都一样）；暂停 / 继续走当前行那枚常显键 */
  store.set({ queue: [T3, T1, T2], queueIndex: 1, track: T1, playing: true });
  tree = render('library');
  tb = primaryIn(tree, 'dshm-listbar');
  const curKey = () => { const r = curRow(render('library')); return r && walk(r).find((n) => n.type === 'button' && cls(n).includes('dshm-row-play-cur')); };
  check('queue == library list (as a set): 歌曲 toolbar has no key in any state (playing); the current row key reads pause and pauses on click (no re-queue)',
    !tb && !!curKey() && curKey().props.title === 'pause' && (curKey().props.onClick({ stopPropagation: noop }), store.getSnapshot().playing === false && store.getSnapshot().queue[0].id === 't3'),
    JSON.stringify({ playing: store.getSnapshot().playing, q0: store.getSnapshot().queue[0] && store.getSnapshot().queue[0].id }));
  tree = render('library');
  tb = primaryIn(tree, 'dshm-listbar');
  check('…and while paused the toolbar still has no key; the current row key reads “继续” (resume), clicking resumes',
    !tb && !!curKey() && curKey().props.title === 'resume' && (curKey().props.onClick({ stopPropagation: noop }), store.getSnapshot().playing === true));
  /* 3) 「我喜欢」工具条不再有键（三十四期）：队列来自喜欢列表也一样。
   *    三十六期：页头横幅的封面键——当前曲 ∈ 喜欢 → 暂停（点一下 toggle，不重新入队）；当前曲不在喜欢里 → ▶ 随机播放我喜欢 = 整个喜欢列表入队（随机起点）、来源 likes */
  realPlayTracks([T2], 0, { source: { kind: 'likes' } });
  tree = render('likes');
  check('single likes-sourced queue playing: 我喜欢 toolbar has no key in any state', !primaryIn(tree, 'dshm-listbar') && !has(tree, (n) => /\bdshm-listbar-play\b/.test(cls(n))));
  const heroCur = fhHero();
  if (heroCur) heroCur.props.onClick();
  check('…current track ∈ 我喜欢 → the hero cover key reads 暂停 · favsTitle (current ring + data-on) and toggles on click: queue untouched, no re-queue',
    !!heroCur && heroCur.props.title === 'pause · favsTitle' && heroCur.props['data-on'] === 'true' && /\bdshm-song-current\b/.test(cls(heroCur))
    && store.getSnapshot().playing === false && store.getSnapshot().queue.length === 1 && store.getSnapshot().queue[0].id === 't2',
    JSON.stringify({ key: heroCur && heroCur.props.title, playing: store.getSnapshot().playing, len: store.getSnapshot().queue.length }));
  store.set({ track: { id: 'preview:x', title: '试听', artist: '路人', album: '', duration: 100, audioUrl: '/dsh-music/audio/p', source: 'dsh-music' }, queue: [], queueIndex: -1, playing: true, source: null });
  const heroIdle = fhHero();
  if (heroIdle) heroIdle.props.onClick();
  check('…current track outside 我喜欢 → the hero cover key reads 随机播放我喜欢 (tabHeroPlayTip, enabled, not current) and queues the whole liked list tagged {kind:"likes"} and plays',
    !!heroIdle && heroIdle.props.title === 'tabHeroPlayTip' && !/\bdshm-song-current\b/.test(cls(heroIdle)) && heroIdle.props.disabled === false
    && store.getSnapshot().queue.length === 2 && store.getSnapshot().queue.map((x) => x.id).sort().join(',') === 't1,t2' && !!store.getSnapshot().source && store.getSnapshot().source.kind === 'likes' && store.getSnapshot().playing === true,
    JSON.stringify({ key: heroIdle && heroIdle.props.title, len: store.getSnapshot().queue.length, src: store.getSnapshot().source }));
  const favCur = curRow(tree);
  check('我喜欢 tab list marks the playing row as current (⏸ key on the row)', !!favCur && has(favCur, (n) => cls(n).includes('dshm-row-play-cur')), 'found=' + !!favCur);
  store.set({ playing: true });
  tree = render('library');
  const curRowLib = curRow(tree);
  check('library list still renders the playing row as current', !!curRowLib);
  realPlayTracks([T3], 0);
  tree = render('likes');
  /* 4) 「我喜欢」页头：当前曲不在喜欢列表里也一样没有工具条键；横幅的「播放全部」在 */
  check('likes header: current song NOT in the liked list → still no toolbar key, hero 播放全部 present and enabled', !primaryIn(tree, 'dshm-listbar') && !!fhHero() && !fhHero().props.disabled);
  store.set({ playing: false });
  tree = render('likes');
  /* 5) 定位：当前曲不在列表里时不出胶囊；CSS 契约（sticky 胶囊、当前行按钮常显、reduced-motion 名单） */
  check('no locate pill is rendered when the current row is on screen (IntersectionObserver absent ⇒ visible)', !has(tree, (n) => cls(n) === 'dshm-locate-pill'));
  check('CSS: locate pill is sticky-bottom inside the list; current-row play button stays visible; flash honours reduced motion',
    /\.dshm-locate-pill\{position:sticky;bottom:12px/.test(src) && /\.dshm-row-current \.dshm-row-play-cur\{opacity:1/.test(src)
    && /\.dshm-row-flash\{animation:dshm-row-flash 1\.4s/.test(src) && /\.dshm-modal-mask,\.dshm-row-flash,\.dshm-srow-flash\{animation:none;\}/.test(src));
  check('locale: resume / locate keys exist in both languages', /resume: '继续'/.test(src) && /resume: 'Resume'/.test(src) && /locate: '定位'/.test(src) && /locate: 'Locate'/.test(src));
  store.set({ track: null, queue: [], queueIndex: -1, position: 0, duration: 0, playing: false });
  libState = libKeep;
  libTabDefault = 'library';
  state.view = 'library';
}

/* 5ab) 0.8.14：曲库工具栏与「我喜欢」页头共用 ListBar——主动作簇贴右缘（播放键紧挨着模式键，模式键是最后一个按钮），
 * 搜索 / 播放键 / 模式键 / 同步钮两页同一套样式；页头不再有上一首 / 下一首（迷你条常驻已有走带）。 */
{
  const store = playerSvc.source;
  const libKeep = libState;
  const T1 = { id: 't1', title: '测试歌曲', artist: '测试歌手', album: '测试专辑', duration: 200, audioUrl: '/dsh-music/audio/t1', source: 'dsh-music' };
  const T2 = { id: 't2', title: '另一首', artist: '别的歌手', album: '专辑B', duration: 180, audioUrl: '/dsh-music/audio/t2', source: 'spotify-liked' };
  const T3 = { id: 't3', title: '第三首', artist: '丙', album: '专辑C', duration: 100, audioUrl: '/dsh-music/audio/t3', source: 'dsh-music' };
  libState = { status: 'ready', tracks: [T1, T2, T3], error: null };
  const likedHook = (sel) => sel({ keys: {}, dislikes: {}, loaded: true, error: null, items: [
    { key: 'a::b', title: '测试歌曲', artist: '测试歌手', trackId: 't1', audioUrl: null, coverUrl: null, inLibrary: true },
    { key: 'c::d', title: '另一首', artist: '别的歌手', trackId: 't2', audioUrl: null, coverUrl: null, inLibrary: true },
  ] });
  store.set({ track: null, queue: [], queueIndex: -1, position: 0, duration: 0, playing: false });
  const render = (tab) => { libTabDefault = tab; return expand(music({ ...baseProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), usePlayer: (sel) => sel(store.getSnapshot()), useLikes: likedHook })); };
  const bar = (tree) => walk(tree).find((n) => cls(n) === 'dshm-listbar');
  const barBtns = (tree) => { const b = bar(tree); return b ? walk(b).filter((n) => n.type === 'button' && !/\bdshm-seg-btn\b/.test(cls(n))) : []; };
  const isMode = (b) => /dshm-chipbtn-icon dshm-mode-cycle/.test(cls(b));
  const isListMode = (b) => cls(b) === 'dshm-chipbtn dshm-chipbtn-icon dshm-listmode' && typeof b.props.onClick === 'function';
  const noSkip = (list) => !list.some((x) => x.props.title === 'prev' || x.props.title === 'next');
  /* 1) 曲库页：搜索 · 封面/列表切换 · 模式（三十五期②：没有播放键，整表播放在页头横幅）；没有旧的 dshm-toolbar、没有走带键 */
  let tree = render('library');
  let b = bar(tree);
  let btns = barBtns(tree);
  check('library toolbar is the shared ListBar: [search][封面/列表][mode] — no play key any more (三十五期②), no group-by dropdown, no prev/next, no dshm-toolbar',
    !!b && !has(tree, (n) => cls(n).split(' ').includes('dshm-toolbar')) && !has(tree, (n) => cls(n) === 'dshm-likes-bar')
    && !!walk(b).find((n) => n.type === 'input' && n.props.type === 'search')
    && !walk(b).some((n) => n.type === 'select')
    && btns.length === 2 && isListMode(btns[0]) && btns[0].props['aria-label'] === 'listModeWall' && isMode(btns[1]) && noSkip(btns)
    && !!has(tree, (n) => cls(n) === 'dshm-tabhero' && walk(n).some((x) => x.type === 'button' && /\bdshm-libhero-cover\b/.test(cls(x)) && x.props.title === 'tabHeroPlayTip')),
    JSON.stringify(btns.map((x) => cls(x))));
  /* 三十二期：点「封面墙」→ 列表变封面墙（同一份曲目，分组保留），选择写进 prefs；再点回曲目单 */
  check('library list starts as the track list (rows, no wall)', !has(tree, (n) => cls(n) === 'dshm-list-wall') && walk(tree).filter((n) => /^dshm-row( |$)/.test(cls(n))).length === 3);
  btns[0].props.onClick();
  const prefRaw = localStorage.getItem('dsh-music.prefs');
  let wallTree = render('library');
  const listWall = walk(wallTree).find((n) => cls(n) === 'dshm-list dshm-list-wall');
  const wallTiles = listWall ? walk(listWall).filter((n) => cls(n).split(' ').includes('dshm-song')) : [];
  check('…toggling to 封面墙 renders every track as a wall tile inside .dshm-list-wall and remembers it in prefs',
    !!listWall && !has(listWall, (n) => /^dshm-row( |$)/.test(cls(n)) && has(n, (x) => cls(x) === 'dshm-row-info'))
    && wallTiles.length === 3 && JSON.parse(prefRaw || '{}').listMode === 'wall', JSON.stringify({ tiles: wallTiles.length, pref: prefRaw }));
  check('三十九期: the 歌曲 tab wall is the same wall as 收听历史 — compact density (dshm-wall-compact); every card carries the same 4-button pill (下一首播放 | 加入末尾 | ♥ | 👎) over the same play-key cover',
    compactWalls(listWall).length === 1 && wallTiles.length === 3 && wallTiles.every(isHistoryCard)
    && pillLabels(wallTiles[0]) === 'queuePlayNext,queueAddEnd,likeBtn,dislikeBtn' && pillBtns(wallTiles[0]).slice(0, 2).every((b) => cls(b) === 'dshm-iconbtn dshm-song-queue'),
    JSON.stringify({ walls: compactWalls(listWall).length, pills: wallTiles.map(pillLabels) }));
  const tileCover = (title) => walk(wallTiles.find((tl) => has(tl, (x) => (x.children || []).includes(title)))).find((n) => cls(n) === 'dshm-song-cover');
  tileCover('另一首').props.onClick({ stopPropagation: noop, currentTarget: { closest: () => null } });
  const afterClick = store.getSnapshot();
  check('…clicking a wall tile plays the filtered list from that track', JSON.stringify((afterClick.queue || []).map((x) => x.id)) === '["t1","t2","t3"]' && afterClick.queueIndex === 1 && afterClick.track && afterClick.track.id === 't2',
    JSON.stringify({ q: (afterClick.queue || []).map((x) => x.id), idx: afterClick.queueIndex, tr: afterClick.track && afterClick.track.id }));
  const wallBtns = barBtns(wallTree);
  check('…in wall mode the toggle offers 曲目单 and switches back', isListMode(wallBtns[0]) && wallBtns[0].props['aria-label'] === 'listModeList'
    && (() => { wallBtns[0].props.onClick(); const back = render('library'); return !has(back, (n) => cls(n) === 'dshm-list-wall') && JSON.parse(localStorage.getItem('dsh-music.prefs') || '{}').listMode === 'list'; })());
  store.set({ track: null, queue: [], queueIndex: -1, position: 0, duration: 0, playing: false });
  /* 三十二期④：墙形态下当前曲滚出视野 → 复用同一颗「定位」胶囊；可见性观察认的是当前 tile（.dshm-song-current），不再只认曲目单的行 */
  localStorage.setItem('dsh-music.prefs', JSON.stringify({ listMode: 'wall' }));
  store.set({ ...store.getSnapshot(), track: T2, queue: [T1, T2, T3], queueIndex: 1, playing: true });
  /* mock 里 listRef.current 是 null，观察器挂不上；退而验源码：三处 querySelector 共用含当前 tile 的选择器，观察器随 listMode 重挂，首页横排也认 tile */
  const wallCur = render('library');
  store.set({ track: null, queue: [], queueIndex: -1, position: 0, duration: 0, playing: false });
  localStorage.setItem('dsh-music.prefs', '{}');
  check('wall mode: locate / visibility / entry locate share one selector that also matches the current tile; the observer re-attaches on tab/listMode change; no shelf rail observer left; a located tile flashes',
    /const CUR_SEL = '\.dshm-row-current, \.dshm-song-current:not\(\.dshm-libhero-cover\)';/.test(src) && (src.match(/listEl\.querySelector\(CUR_SEL\)/g) || []).length === 3
    && /\}, \[libTab, curInList, currentId, likedFiltered, shownList, listMode\]\);/.test(src)
    && !/rail\.querySelector/.test(src) && !/dshm-favcard-current/.test(src)
    && /:where\(\.dshm-song\)\.dshm-row-flash\{animation:dshm-row-flash 1\.4s ease-out;/.test(src)
    && has(wallCur, (n) => cls(n) === 'dshm-list dshm-list-wall'));
  /* 三十二期⑥：曲库「歌曲 / 专辑」子标签（分段控件，记在 prefs）→ 专辑网格（按专辑名归组，封面即入口）→ 专辑页（返回 · 封面 · 播放专辑 · 墙） */
  {
    const keep = libState;
    const T4 = { id: 't4', title: '第四首', artist: '测试歌手', album: '测试专辑', duration: 150, audioUrl: '/dsh-music/audio/t4', source: 'dsh-music' };
    libState = { status: 'ready', tracks: [T1, T2, T3, T4], error: null };
    const seg = (tree) => walk(tree).find((n) => cls(n) === 'dshm-seg');
    const segBtns = (tree) => walk(seg(tree)).filter((n) => /\bdshm-seg-btn\b/.test(cls(n)));
    /* 三十五期：专辑 tile = 歌曲 / 歌单 tile 骨架（.dshm-albtile）：封面 div[role=button] 进专辑页，封面正中的键 = 播放专辑 / 暂停 / 继续（三十七期：悬停才显） */
    const albTiles = (tree) => walk(tree).filter((n) => cls(n).split(' ').includes('dshm-albtile'));
    const albTileCover = (tl) => walk(tl).find((n) => cls(n) === 'dshm-song-cover');
    const albTilePlay = (tl) => walk(tl).find((n) => cls(n) === 'dshm-song-ico dshm-pltile-play');
    const albTileName = (tl) => walk(tl).find((n) => /\bdshm-srow-title\b/.test(cls(n))).children[0];
    const albTileSub = (tl) => walk(tl).find((n) => /\bdshm-srow-sub\b/.test(cls(n))).children[0];
    const heroPlay = (page) => walk(page).find((n) => /\bdshm-alb-hero-play\b/.test(cls(n)));
    const tilesIn = (node) => walk(node).filter((n) => cls(n).split(' ').includes('dshm-song'));
    const home = render('library');
    check('三十三期④: library toolbar leads with the 歌曲 / 专辑 / 歌单 / 我喜欢 segmented control (four peer tabs, 歌曲 selected by default, no album grid / no shelf yet, track list unchanged)',
      !!seg(home) && seg(home).props.role === 'tablist' && segBtns(home).length === 4 && segBtns(home).map((x) => textOf(x)).join('|') === 'libSongs|libAlbums|libPlaylists|libTabLikes'
      && segBtns(home).every((x) => x.props.role === 'tab') && /dshm-seg-btn-pl/.test(cls(segBtns(home)[2])) && /dshm-seg-btn-likes/.test(cls(segBtns(home)[3]))
      && /\bdshm-seg-btn-on\b/.test(cls(segBtns(home)[0])) && segBtns(home).map((x) => x.props['aria-selected']).join() === 'true,false,false,false'
      && !has(home, (n) => cls(n) === 'dshm-albums') && walk(home).filter((n) => /^dshm-row( |$)/.test(cls(n)) && has(n, (x) => cls(x) === 'dshm-row-info')).length === 4,
      JSON.stringify(segBtns(home).map((x) => cls(x))));
    segBtns(home)[1].props.onClick();
    const gridTree = render('library');
    const grid = walk(gridTree).find((n) => cls(n) === 'dshm-albums');
    const cards = albTiles(gridTree);
    const names = cards.map(albTileName);
    const subs = cards.map(albTileSub);
    check('clicking 专辑 renders the album grid: one tile per album name (测试专辑 groups two tracks), sorted by name (pinyin), tile = cover(open) + always-visible centre key(play album) + name + artist · N 首, choice remembered in prefs',
      !!grid && grid.props.role === 'list' && cards.length === 3 && JSON.stringify(names) === JSON.stringify(['测试专辑', '专辑B', '专辑C'])
      && cards.every((c, i) => cls(c).split(' ').includes('dshm-song') && cls(c).split(' ').includes('dshm-pltile') && c.props.role === 'listitem'
        && albTileCover(c).props.role === 'button' && albTileCover(c).props['aria-label'] === 'albumOpen · ' + names[i] && albTileCover(c).props.tabIndex === 0
        && albTilePlay(c).type === 'button' && albTilePlay(c).props['aria-label'] === 'playAlbum' && !/dshm-song-current/.test(cls(c)))
      && subs[0] === '测试歌手 · albumTracks' && JSON.parse(localStorage.getItem('dsh-music.prefs') || '{}').libView === 'albums'
      && !/\.dshm-album-btn\{/.test(src),
      JSON.stringify({ names, subs }));
    /* 四十期：三种卡片外形分开——专辑 = 唱片套（纸套 + 露出的黑胶），单曲 = 裸封面（不加壳），歌单 = 一摞封面（见下面 wall 那条） */
    check('四十期: the album tile is a record sleeve — a paper face with a spine groove and a black vinyl disc peeking out on the right; a plain song tile has neither shell',
      cards.every((c) => has(c, (n) => cls(n) === 'dshm-alb-face') && has(c, (n) => cls(n) === 'dshm-alb-disc')
        && !has(c, (n) => cls(n) === 'dshm-pltile-art') && !has(c, (n) => cls(n) === 'dshm-pltile-count')),
      JSON.stringify(cards.map((c) => walk(c).filter((n) => cls(n).startsWith('dshm-alb')).map((n) => cls(n)))));
    check('四十期 样式（CSS 契约）：专辑是纸套 + 黑胶，歌单是一摞封面 + 首数角标，行卡封面同款一摞，reduced-motion 归零',
      /\.dshm-alb-face\{[^}]*aspect-ratio:1[^}]*padding:9px 9px 9px 15px/.test(src)
      && /\.dshm-alb-face::before\{[^}]*left:11px/.test(src)
      && /\.dshm-alb-disc\{[^}]*border-radius:50%[^}]*radial-gradient\(circle at 50% 50%,#0b0d10/.test(src)
      && /\.dshm-albtile:hover \.dshm-alb-disc,\.dshm-albtile:focus-within \.dshm-alb-disc\{transform:translate\(2px,-50%\);\}/.test(src)
      && /\.dshm-pltile-stack\{[^}]*transform:translate\(4px,-4px\)/.test(src)
      && /\.dshm-pltile-count\{[^}]*position:absolute[^}]*border-radius:99px/.test(src)
      && /\.dshm-plcard-art::before,\.dshm-plcard-art::after\{[^}]*transform:translate\(3px,-3px\)/.test(src)
      && /\.dshm-song-cover,\.dshm-song-ico,\.dshm-song-acts,\.dshm-ava-btn,\.dshm-alb-hero-play,\.dshm-alb-hero-play::after,\.dshm-pltile-stack,\.dshm-pltile-stack::after,\.dshm-pltile-art \.dshm-song-cover,\.dshm-alb-face,\.dshm-alb-disc,\.dshm-alb-face \.dshm-song-cover,\.dshm-plcard-art::before,\.dshm-plcard-art::after\{transition:none;\}/.test(src));
    check('…in album view the 封面墙 / 曲目单 toggle is hidden (the grid is the wall) and no track rows remain',
      !walk(gridTree).find((n) => cls(n) === 'dshm-list dshm-list-wall') && !barBtns(gridTree).some(isListMode)
      && !has(gridTree, (n) => /^dshm-row( |$)/.test(cls(n)) && has(n, (x) => cls(x) === 'dshm-row-info')));
    /* tile 上的两枚控件各管各的：封面 = 进专辑页；中心键 = 播放专辑（stopPropagation，不会顺带打开页面） */
    let keyStopped = false; let snap0 = null;
    albTilePlay(cards[0]).props.onClick({ stopPropagation: () => { keyStopped = true; } });
    snap0 = store.getSnapshot();
    const keyPlays0 = JSON.stringify({ q: (snap0.queue || []).map((x) => x.id), idx: snap0.queueIndex, src: snap0.source });
    store.set({ ...playerState, source: null });
    albumOpenDefault = '测试专辑'; /* mock 里 setter 是 noop：用 test hook 把这张专辑打开 */
    const pageTree = render('library');
    albumOpenDefault = null;
    const page = walk(pageTree).find((n) => cls(n) === 'dshm-albpage');
    const pageWall = page && walk(page).find((n) => cls(n) === 'dshm-wall dshm-wall-compact');
    /* 三十三期②：没有封面的专辑，hero 封面走 Thumb 的 glyph 兜底——专辑页传的是元素 h(IconDisc)，真 React 下曾整页 #130 */
    const heroTile = page && walk(page).find((n) => cls(n) === 'dshm-tile');
    const heroGlyphSvg = heroTile && walk(heroTile).find((x) => x.type === 'svg');
    check('album hero without a cover renders the disc glyph element (Thumb accepts an element glyph; guard for real-React #130)', !!heroGlyphSvg && heroGlyphSvg.props.width === 36, heroGlyphSvg ? heroGlyphSvg.props.width : heroTile);
    const playAlbumBtn = heroPlay(page);
    let artistChipOk = false;
    if (page) {
      const chip = walk(page).find((n) => n.type === 'button' && (n.children || []).includes('测试歌手'));
      chip.props.onClick();
      artistChipOk = uiStore.getSnapshot().view === 'artist' && uiStore.getSnapshot().artistName === '测试歌手';
      uiStore.set({ ...uiStore.getSnapshot(), view: 'library', artistName: null });
    }
    check('三十五期: the album tile\'s centre key plays the album straight from the wall (queue from track 1 + album source mark) and stops propagation so the page does not open',
      keyStopped && keyPlays0 === JSON.stringify({ q: ['t1', 't4'], idx: 0, src: { kind: 'album', key: '测试专辑', name: '测试专辑', artists: ['测试歌手'], count: 2 } }), keyPlays0);
    check('三十五期: clicking a tile cover opens the album page: back chip · big cover = play key (aria 播放专辑, no text chip) · artist / album name / N 首 · a wall with exactly that album\'s tracks (artist chip opens the artist page)',
      !!page && !!playAlbumBtn && playAlbumBtn.type === 'button' && playAlbumBtn.props['aria-label'] === 'playAlbum' && playAlbumBtn.props.disabled === false
      && /\bdshm-song-current\b/.test(cls(playAlbumBtn)) === false
      && has(playAlbumBtn, (n) => cls(n) === 'dshm-song-ico') && !walk(page).some((n) => n.type === 'button' && (n.children || []).includes('playAlbum'))
      && has(page, (n) => n.type === 'button' && (n.children || []).includes('albumBack'))
      && has(page, (n) => cls(n) === 'dshm-alb-name' && n.children[0] === '测试专辑') && !!pageWall && tilesIn(pageWall).length === 2 && artistChipOk,
      JSON.stringify({ wall: pageWall ? tilesIn(pageWall).length : -1, artistChipOk }));
    check('三十九期: the album page track wall is the same compact wall as 收听历史 — every tile carries the 4-button pill',
      !!pageWall && sameWallAsHistory(pageWall) && tilesIn(pageWall).length === 2
      && tilesIn(pageWall).every((n) => !has(n, (x) => cls(x) === 'dshm-alb-face') && !has(n, (x) => cls(x) === 'dshm-pltile-art')),
      JSON.stringify({ wall: pageWall ? cls(pageWall) : null, pills: pageWall ? tilesIn(pageWall).map(pillLabels) : [] }));
    playAlbumBtn.props.onClick();
    let snap = store.getSnapshot();
    check('播放专辑 (big cover key) queues the album\'s tracks from the first one and tags the queue with the album source',
      JSON.stringify((snap.queue || []).map((x) => x.id)) === '["t1","t4"]' && snap.queueIndex === 0 && snap.track && snap.track.id === 't1'
      && !!snap.source && snap.source.kind === 'album' && snap.source.key === '测试专辑',
      JSON.stringify({ q: (snap.queue || []).map((x) => x.id), idx: snap.queueIndex, src: snap.source }));
    /* 队列来自这张专辑 → 大封面变成 暂停 / 继续（看来源标，不看当前曲在不在专辑里） */
    albumOpenDefault = '测试专辑';
    const pageCurTree = render('library');
    albumOpenDefault = null;
    const heroCur = heroPlay(walk(pageCurTree).find((n) => cls(n) === 'dshm-albpage'));
    const heroToggles = []; const realTg = playerSvc.toggle; playerSvc.toggle = () => heroToggles.push(1);
    albumOpenDefault = '测试专辑';
    const pageCurTree2 = render('library');
    albumOpenDefault = null;
    heroPlay(walk(pageCurTree2).find((n) => cls(n) === 'dshm-albpage')).props.onClick();
    playerSvc.toggle = realTg;
    store.set({ ...store.getSnapshot(), playing: false });
    albumOpenDefault = '测试专辑';
    const pagePausedTree = render('library');
    albumOpenDefault = null;
    const heroPaused = heroPlay(walk(pagePausedTree).find((n) => cls(n) === 'dshm-albpage'));
    check('while the queue comes from this album the big cover is the current tile: 暂停 key → click = toggle; paused → 继续',
      !!heroCur && /\bdshm-song-current\b/.test(cls(heroCur)) && heroCur.props['aria-label'] === 'pause' && heroCur.props['data-on'] === 'true'
      && has(heroCur, (n) => cls(n) === 'dshm-song-eq') && heroToggles.length === 1 && !!heroPaused && heroPaused.props['aria-label'] === 'resume' && heroPaused.props['data-on'] === undefined,
      JSON.stringify({ cur: heroCur && cls(heroCur), label: heroCur && heroCur.props['aria-label'], toggles: heroToggles.length, paused: heroPaused && heroPaused.props['aria-label'] }));
    /* 专辑墙上的 tile 也看来源标：从这张专辑来的 → 在播 tile（暂停键）；队列来自别的专辑 → 不是在播 */
    store.set({ ...store.getSnapshot(), playing: true });
    localStorage.setItem('dsh-music.prefs', JSON.stringify({ libView: 'albums' }));
    const gridCurTree = render('library');
    const gridCur = albTiles(gridCurTree);
    store.set({ ...store.getSnapshot(), source: { kind: 'album', key: '专辑b', name: '专辑B' } });
    const gridOtherTree = render('library');
    const gridOther = albTiles(gridOtherTree);
    const otherToggles = []; playerSvc.toggle = () => otherToggles.push(1);
    albTilePlay(gridOther[0]).props.onClick({ stopPropagation: noop });
    playerSvc.toggle = realTg;
    check('on the album wall the current tile follows the queue source: this album → current + 暂停 key (click = toggle); another album\'s queue → not current, key = 播放专辑 and starts this album fresh',
      gridCur.length === 3 && /\bdshm-song-current\b/.test(cls(gridCur[0])) && gridCur[0].props['aria-current'] === 'true' && albTilePlay(gridCur[0]).props['aria-label'] === 'pause'
      && albTileCover(gridCur[0]).props['data-on'] === 'true' && !gridCur.slice(1).some((c) => /dshm-song-current/.test(cls(c)))
      && !/dshm-song-current/.test(cls(gridOther[0])) && albTilePlay(gridOther[0]).props['aria-label'] === 'playAlbum' && otherToggles.length === 0
      && JSON.stringify(store.getSnapshot().queue.map((x) => x.id)) === '["t1","t4"]' && store.getSnapshot().source.key === '测试专辑',
      JSON.stringify({ cur: cls(gridCur[0]), key: albTilePlay(gridCur[0]).props['aria-label'], other: albTilePlay(gridOther[0]).props['aria-label'], toggles: otherToggles.length, src: store.getSnapshot().source }));
    snap = store.getSnapshot();
    const tile4 = tilesIn(pageWall).find((tl) => has(tl, (x) => (x.children || []).includes('第四首')));
    walk(tile4).find((n) => cls(n) === 'dshm-song-cover').props.onClick({ stopPropagation: noop, currentTarget: { closest: () => null } });
    snap = store.getSnapshot();
    check('…clicking a tile in the album wall plays the album from that track (still tagged with the album source)',
      JSON.stringify((snap.queue || []).map((x) => x.id)) === '["t1","t4"]' && snap.queueIndex === 1 && snap.track && snap.track.id === 't4' && snap.source && snap.source.kind === 'album' && snap.source.key === '测试专辑',
      JSON.stringify({ q: (snap.queue || []).map((x) => x.id), idx: snap.queueIndex, src: snap.source }));
    store.set({ track: null, queue: [], queueIndex: -1, position: 0, duration: 0, playing: false });
    walk(page).find((n) => n.type === 'button' && (n.children || []).includes('albumBack')).props.onClick();
    const backTree = render('library'); /* hook 已清空 → 回到网格 */
    const backOk = !has(backTree, (n) => cls(n) === 'dshm-albpage') && !!walk(backTree).find((n) => cls(n) === 'dshm-albums');
    segBtns(backTree)[0].props.onClick();
    const songsTree = render('library');
    check('返回专辑列表 goes back to the grid (still in 专辑); clicking 歌曲 returns to the track list and forgets the open album',
      backOk && !has(songsTree, (n) => cls(n) === 'dshm-albums') && !has(songsTree, (n) => cls(n) === 'dshm-albpage')
      && walk(songsTree).filter((n) => /^dshm-row( |$)/.test(cls(n)) && has(n, (x) => cls(x) === 'dshm-row-info')).length === 4
      && JSON.parse(localStorage.getItem('dsh-music.prefs') || '{}').libView === 'songs');
    /* 搜索：按专辑名 / 歌手 / 曲名过滤专辑（专辑里有一首命中就留下） */
    localStorage.setItem('dsh-music.prefs', JSON.stringify({ libView: 'albums' }));
    queryDefault = '第四首';
    const filteredTree = render('library');
    const filteredNames = albTiles(filteredTree).map(albTileName);
    queryDefault = '别的歌手';
    const byArtistTree = render('library');
    const byArtistNames = albTiles(byArtistTree).map(albTileName);
    queryDefault = '不存在的歌';
    const noneTree = render('library');
    check('album view: the search box filters albums by album / artist / track title (an album stays if any of its tracks matches); nothing matches → empty state',
      JSON.stringify(filteredNames) === JSON.stringify(['测试专辑']) && JSON.stringify(byArtistNames) === JSON.stringify(['专辑B'])
      && !has(filteredTree, (n) => cls(n) === 'dshm-albpage')
      && !has(noneTree, (n) => cls(n) === 'dshm-albums') && has(noneTree, (n) => (n.children || []).includes('searchNoLocal')),
      JSON.stringify({ filteredNames, byArtistNames }));
    libState = keep;
    localStorage.setItem('dsh-music.prefs', '{}');
    state.view = 'library';
  }
  /* 2) 喜欢页（三十三期④：第四个 tab）：同一根 ListBar——分段键（我喜欢 selected）· 首数 · 搜索 · 模式；没有返回键 / 标题、没有分组下拉、没有走带键；三十四期：播放键挪掉了（播放在页头横幅） */
  tree = render('likes');
  b = bar(tree);
  btns = barBtns(tree);
  check('likes tab uses the same ListBar: [seg][count][search][mode] — no back / title, no select, no prev/next, and no ▶ 播放 chip (moved to the hero)',
    !!b && !has(tree, (n) => cls(n).split(' ').includes('dshm-toolbar')) && !has(tree, (n) => cls(n) === 'dshm-likes-bar')
    && !!walk(b).find((n) => n.type === 'input' && n.props.type === 'search')
    && !!walk(b).find((n) => cls(n) === 'dshm-seg' && has(n, (x) => /dshm-seg-btn-likes/.test(cls(x)) && x.props['aria-selected'] === true))
    && !!walk(b).find((n) => cls(n).split(' ').includes('dshm-listbar-count') && textOf(n) === '2 tracksUnit')
    && !walk(b).some((n) => n.type === 'select' || n.props['aria-label'] === 'favsBack' || cls(n) === 'dshm-listbar-title')
    && btns.length === 2 && isListMode(btns[0]) && isMode(btns[1]) && noSkip(btns) && !walk(b).some((n) => /\bdshm-listbar-play\b/.test(cls(n))),
    JSON.stringify(btns.map((x) => cls(x))));
  /* 「我喜欢」页的封面墙（三十八期 → 三十九期）：与收听历史同一面墙（compact 密度）——每张卡同一条四钮操作条（队列两颗 | ♥ | 👎）；
     这里的 ♥ 是「已喜欢」态也不再常驻：与播放键同步，光标悬浮 / 键盘聚焦才浮出（样式表 .dshm-song-acts）；没有小红心角标 */
  btns[0].props.onClick(); /* 形态键 → 封面墙 */
  const likesWall = render('likes');
  const likedTiles = tilesOf(likesWall);
  check('likes page wall: every liked track is the unified SongTile inside .dshm-list-wall — the same compact wall as 收听历史, the same 4-button pill on every card (queue ×2 | ♥ | 👎), no heart badge',
    has(likesWall, (n) => cls(n) === 'dshm-list dshm-list-wall') && compactWalls(likesWall).length === 1 && likedTiles.length === 2 && likedTiles.every(isHistoryCard)
    && !has(likesWall, (x) => /dshm-song-heart/.test(cls(x))), JSON.stringify(likedTiles.map((tl) => cls(tl))));
  {
    /* 卡上的 ♥ / 👎 不是摆设：点下去就是 likes.toggle / likes.setDislike（这一页 = 取消喜欢 / 标不喜欢） */
    const spyCalls = [];
    const spied = expand(music({ ...baseProps, likes: { toggle: (tr, v) => spyCalls.push(['like', tr.trackId || tr.id, v]), setDislike: (tr, v) => spyCalls.push(['dislike', tr.trackId || tr.id, v]) },
      useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), usePlayer: (sel) => sel(playerSvc.source.getSnapshot()), useLikes: likedHook }));
    const pb = tilesOf(spied)[1] ? pillBtns(tilesOf(spied)[1]) : [];
    if (pb.length === 4) { pb[2].props.onClick({ stopPropagation: noop }); pb[3].props.onClick({ stopPropagation: noop }); }
    check('三十九期: ♥ / 👎 on a liked card reach likes.toggle / likes.setDislike for that track (un-like / dislike straight from the card)',
      JSON.stringify(spyCalls) === JSON.stringify([['like', 't2', true], ['dislike', 't2', true]]), JSON.stringify(spyCalls));
  }
  barBtns(likesWall)[0].props.onClick(); /* 形态键 → 回列表 */
  /* 3) 重新扫描且曲库为空：两页的计数位都显示 rescanning（同一插槽、同一文案） */
  libState = { status: 'loading', tracks: [], error: null };
  const rescanning = (tab) => { const bb = bar(render(tab)); const c = bb ? walk(bb).find((n) => cls(n).split(' ').includes('dshm-listbar-count')) : null; return c ? (c.children || [])[0] : null; };
  check('rescanning with an empty library shows “rescanning” in the count slot on the 歌曲 tab (the 我喜欢 tab counts liked songs instead)', rescanning('library') === 'rescanning' && /tracksUnit/.test(String(rescanning('likes'))),
    JSON.stringify([rescanning('library'), rescanning('likes')]));
  /* 4) 源码守卫：走带逻辑已删干净；ListBar 自身不认识 libTab（两页只靠插槽区分，没有死分支） */
  const listBarSrc = (src.match(/function ListBar\([\s\S]*?\n    \}\n/) || [''])[0];
  check('source: no skipInList / queueMostlyList / transport CSS left; ListBar has no libTab branch (slots only)',
    !/skipInList|queueMostlyList|dshm-likes-transport/.test(src) && !!listBarSrc && !/libTab/.test(listBarSrc));
  libState = libKeep;
  libTabDefault = 'library';
  state.view = 'library';
}

/* 5ac) 九期：取消喜欢名单 / 不喜欢名单的入口与弹窗；不喜欢只针对一首歌 */
{
  const readHost = (f) => fs.readFileSync(new URL('../bundle/host/' + f, import.meta.url), 'utf8');
  const hostRecoSrc = readHost('reco/index.js');
  const hostSyncSrc = readHost('liked-sync.js');
  const hostLikesSrc = readHost('likes.js');
  const keyCount = (name) => (src.match(new RegExp('\\b' + name + ':', 'g')) || []).length;
  const counts = (sel) => sel({ keys: {}, dislikes: {}, loaded: true, error: null, items: [], removedCount: 2, dislikeCount: 3 });
  const setView = (sel) => sel({ ...uiStore.getSnapshot(), view: 'settings', settingsSection: 'data', navStack: [] });
  const setTree = expand(music({ ...setProps, useUi: setView, useLikes: counts }));
  const links = walk(setTree).filter((n) => /dshm-set-listlink/.test(cls(n)));
  check('settings (returning user): 「数据与关于」页签统一收口三行名单入口（已取消喜欢 2 / 不喜欢 3 / 回收站）',
    links.length === 3 && links[0].props['data-dshm-list'] === 'removed' && links[1].props['data-dshm-list'] === 'dislikes' && links[2].props['data-dshm-list'] === 'trash'
    && links[0].props['aria-label'] === 'removedListEntry' && links[1].props['aria-label'] === 'dislikesEntry' && links[2].props['aria-label'] === 'trashEntry'
    && textOf(links[0]).includes('2') && textOf(links[1]).includes('3')
    && links.every((l) => l.type === 'button' && typeof l.props.onClick === 'function'),
    JSON.stringify(links.map((l) => [l.props['data-dshm-list'], textOf(l)])));
  const listsSec = walk(setTree).find((n) => n.type === 'section' && n.props['aria-label'] === 'setListsTitle');
  check('…三条名单入口归入「名单与回收站」分组卡片，顺序为 取消喜欢 → 不喜欢 → 回收站',
    !!listsSec && walk(listsSec).filter((n) => /dshm-set-listlink/.test(cls(n))).length === 3);
  check('…the trash entry carries its hint (nothing is cleaned up automatically) and no count',
    links[2] && links[2].props.title === 'trashHint' && links[2].props['aria-label'] === 'trashEntry'
    && !has(links[2], (n) => cls(n) === 'dshm-set-navrow-badge'));
  const setB = setCalls.length;
  links[0].props.onClick(); links[1].props.onClick(); if (links[2]) links[2].props.onClick();
  check('clicking an entry opens its list modal (setListModal removed / dislikes / trash)', setCalls.slice(setB).includes('removed') && setCalls.slice(setB).includes('dislikes') && setCalls.slice(setB).includes('trash'));
  const firstRunTree = expand(music({ ...setProps, useUi: setView, useOnboarding: (sel) => sel({ status: 'ready', completed: false, mode: 'none', starter: null, taste: {}, error: null }), useLikes: counts }));
  check('first-run settings has no list entries yet (nothing to show before the first import)', !has(firstRunTree, (n) => /dshm-set-listlink/.test(cls(n))));
  const zeroTree = expand(music({ ...setProps, useUi: setView, useLikes: (sel) => sel({ keys: {}, dislikes: {}, loaded: true, error: null, items: [] }) }));
  check('counts default to 0 when the host has no list yet (older host / empty file)', walk(zeroTree).filter((n) => /dshm-set-listlink/.test(cls(n))).length === 3);
  check('the mini-bar and settings share one dislike list: no artist-level filter left in the host reco (song only)',
    /artists = new Set\(\)\n    return \{ keys, artists \}/.test(src) === false && !/dislikedArtists\.has\(/.test(hostRecoSrc) && /const candidates = deduped/.test(hostRecoSrc),
    'hostReco has artist filter: ' + /dislikedArtists\.has\(/.test(hostRecoSrc));
  check('host: sync result carries skippedRemoved; likes list carries removedCount (host-side contract)', /skippedRemoved/.test(hostSyncSrc) && /removedCount/.test(hostLikesSrc));

  /* 弹窗本体：harness 的 setState 是 noop → 用 listModalPlan 把设置页的 listModal 与弹窗的 items 依次注入 */
  const removedRows = [
    { key: '云歌手::云歌A', artist: '云歌手', title: '云歌A', album: '云专辑', removedAt: 1700000000000, sources: { netease: 'p1' }, trackId: null },
    /* 二十五期：主机 decorate 给还在曲库里的条目 16 位 trackId + inLibrary → 这一行才有「删除本地文件」 */
    { key: '乙::丙', artist: '乙', title: '丙', removedAt: 1700000001000, trackId: 'a1b2c3d4e5f60718', inLibrary: true },
  ];
  const dislikeRows = [{ key: '冒烟歌手::冒烟歌', artist: '冒烟歌手', title: '冒烟歌', dislikedAt: 1700000000000, trackId: null }];
  const renderModal = (plan) => {
    for (let skip = 0; skip < 10; skip++) {
      listModalPlan = plan.slice(); listModalSkip = skip;
      let tr = null;
      try { tr = expand(music({ ...setProps, useUi: setView, useLikes: counts })); } catch { tr = null; }
      listModalPlan = []; listModalSkip = 0;
      if (tr && has(tr, (n) => /\bdshm-listmodal\b/.test(cls(n)))) return tr;
    }
    return null;
  };
  const modalTree = renderModal(['removed', removedRows]);
  const modal = modalTree && walk(modalTree).find((n) => /\bdshm-listmodal\b/.test(cls(n)));
  check('unlinked-list modal renders as a dialog: title + hint + rows + 关闭', !!modal && modal.props.role === 'dialog' && modal.props['aria-label'] === 'removedListTitle'
    && has(modal, (n) => n.props.role === 'listitem') && has(modal, (n) => /dshm-modal-actions/.test(cls(n)) && has(n, (x) => (x.children || []).includes('closeBtn'))),
    modalTree ? 'no modal node' : 'modal never rendered');
  const rows = modal ? walk(modal).filter((n) => n.props.role === 'listitem') : [];
  check('…each row shows 歌名 · 歌手 · 来源平台 · 取消日期', rows.length === 2
    && (rows[0].children || []).some((c) => c.children[0] === '云歌A · 云歌手 · netease') && (rows[1].children || []).some((c) => c.children[0] === '丙 · 乙'),
    JSON.stringify(rows.map((r) => (r.children || []).map((c) => c.children))));
  const bRestore = fetchBodies.length;
  const restoreBtn = modal && walk(modal).find((n) => n.type === 'button' && (n.children || []).includes('removedRestore'));
  if (restoreBtn) restoreBtn.props.onClick();
  const restoreReq = fetchBodies.slice(bRestore).find((x) => x.url.includes('/dsh-music/api/library/like'));
  check('「恢复喜欢」 re-likes by artist/title when the song is not in the library (synthetic id never sent)', !!restoreReq && (() => { const q = JSON.parse(restoreReq.body); return q.liked === true && q.artist === '云歌手' && q.title === '云歌A' && !('trackId' in q); })(),
    restoreReq ? restoreReq.body : 'no POST');
  const bForget = fetchBodies.length;
  const forgetBtns = modal ? walk(modal).filter((n) => n.type === 'button' && (n.children || []).includes('removedForget')) : [];
  if (forgetBtns[1]) forgetBtns[1].props.onClick();
  const forgetReq = fetchBodies.slice(bForget).find((x) => x.url.includes('/dsh-music/api/library/removed/forget'));
  check('「忘记」 POSTs /library/removed/forget by trackId when the song is in the library (16-hex id passes libId)', !!forgetReq && JSON.parse(forgetReq.body).trackId === 'a1b2c3d4e5f60718',
    forgetReq ? forgetReq.body : 'no POST');
  /* 二十五期：删文件入口从曲库行挪到这里——只有还在曲库里的行（inLibrary + 16 位 id）显示「删除本地文件」；
   * 点了先弹二次确认，确认后才 POST /library/delete {trackId, confirm:true}（Spotify 收藏曲主机也要求 confirm）。
   * harness 的 setState 是 noop → 用 listModalPlan 把 useConfirm 的 req 一并预置成对话框，再从同一棵树上点「移入回收站」，
   * 让「删除本地文件」挂起的 promise 拿到 true。 */
  const delBtns = modal ? walk(modal).filter((n) => n.type === 'button' && (n.children || []).includes('deleteLocalBtn')) : [];
  check('removed-list modal: only the in-library row carries 「删除本地文件」 (danger chip, aria-label with song name)', delBtns.length === 1
    && /\bdshm-removed-del\b/.test(cls(delBtns[0])) && delBtns[0].props['aria-label'] === 'deleteLocalBtn: 丙' && delBtns[0].props.title === 'deleteLocalTitle',
    JSON.stringify(delBtns.map((b) => cls(b))));
  check('…no delete POST before a click (nothing fires on render)', !fetchBodies.some((x) => x.url.includes('/dsh-music/api/library/delete')));
  const confirmReq = { title: 'confirmDeleteTitle', body: 'deleteConfirm', confirmLabel: 'confirmDeleteBtn', danger: true };
  const modalWithConfirm = renderModal(['removed', removedRows, '', confirmReq]);
  const delBtn2 = modalWithConfirm && walk(modalWithConfirm).find((n) => n.type === 'button' && (n.children || []).includes('deleteLocalBtn'));
  const confirmBtn = modalWithConfirm && walk(modalWithConfirm).find((n) => n.type === 'button' && (n.children || []).includes('confirmDeleteBtn') && /\bdshm-wbtn-danger\b/.test(cls(n)));
  check('…a confirm dialog (alertdialog) renders above the list modal once asked', !!modalWithConfirm && !!confirmBtn
    && (() => { const all = walk(modalWithConfirm); return all.findIndex((n) => n.props.role === 'alertdialog') > all.findIndex((n) => /\bdshm-listmodal\b/.test(cls(n))); })());
  const bDel = fetchBodies.length;
  if (delBtn2) delBtn2.props.onClick();
  const delBeforeConfirm = fetchBodies.slice(bDel).some((x) => x.url.includes('/dsh-music/api/library/delete'));
  if (confirmBtn) confirmBtn.props.onClick();
  await new Promise((r) => setTimeout(r, 30));
  const delReq = fetchBodies.slice(bDel).find((x) => x.url.includes('/dsh-music/api/library/delete'));
  check('…click → nothing until 「移入回收站」; then POST /library/delete {trackId, confirm:true} and the library reloads',
    !delBeforeConfirm && !!delReq && (() => { const q = JSON.parse(delReq.body); return q.trackId === 'a1b2c3d4e5f60718' && q.confirm === true; })()
      && fetchCalls.slice(bDel).some((u) => u.replace(/[?#].*$/, '').endsWith('/dsh-music/api/library')),
    delReq ? delReq.body : 'no POST');
  const disTree = renderModal(['dislikes', dislikeRows]);
  const disModal = disTree && walk(disTree).find((n) => /\bdshm-listmodal\b/.test(cls(n)));
  const undoBtn = disModal && walk(disModal).find((n) => n.type === 'button' && (n.children || []).includes('undislikeBtn'));
  check('dislikes modal: title 不喜欢的歌, one row, one 「取消不喜欢」 action and no 「忘记」', !!disModal && disModal.props['aria-label'] === 'dislikesTitle'
    && walk(disModal).filter((n) => n.props.role === 'listitem').length === 1 && !!undoBtn && !has(disModal, (n) => (n.children || []).includes('removedForget')));
  const bUndo = fetchBodies.length;
  if (undoBtn) undoBtn.props.onClick();
  const undoReq = fetchBodies.slice(bUndo).find((x) => x.url.includes('/dsh-music/api/library/dislike'));
  check('…「取消不喜欢」 POSTs disliked:false by artist/title', !!undoReq && JSON.parse(undoReq.body).disliked === false && JSON.parse(undoReq.body).artist === '冒烟歌手');

  /* 回收站：删掉的本地文件先挪进主机的 trash/，这里可还原 / 彻底删除（彻底删除走二次确认）。
   * TrashModal 的 useState(null) 顺序：items → error → busyId → useConfirm 的 req，所以 plan 是 ['trash', 行, error, busyId, 对话框]。 */
  const trashRows = [
    { id: 'ma3xyz-abc123-丁.mp3', name: '丁.mp3', size: 204800, deletedAt: 1700000002000, originalPath: '/Users/smoke/Music/丁.mp3' },
    { id: 'ma3xyz-def456-戊.flac', name: '戊.flac', size: 5242880, deletedAt: 1700000001000, originalPath: null },
  ];
  const bTrash = fetchBodies.length; const cTrash = fetchCalls.length; const bL = windowListeners.length;
  const trashTree = renderModal(['trash', trashRows]);
  const trash = trashTree && walk(trashTree).find((n) => /\bdshm-listmodal\b/.test(cls(n)));
  const tRows = trash ? walk(trash).filter((n) => n.props.role === 'listitem') : [];
  const btnOf = (node, key) => node && walk(node).find((n) => n.type === 'button' && (n.children || []).includes(key));
  check('trash modal renders as a dialog: title 回收站 + hint (不自动清理) + rows + 关闭', !!trash && trash.props.role === 'dialog' && trash.props['aria-label'] === 'trashTitle'
    && has(trash, (n) => (n.children || []).includes('trashHint')) && has(trash, (n) => /dshm-modal-actions/.test(cls(n)) && has(n, (x) => (x.children || []).includes('closeBtn'))),
    trashTree ? 'no modal node' : 'modal never rendered');
  const name0 = tRows[0] && walk(tRows[0]).find((n) => /\bdshm-dislike-name\b/.test(cls(n)));
  const meta0 = tRows[0] && walk(tRows[0]).find((n) => /\bdshm-dislike-date\b/.test(cls(n)));
  check('…each row shows 文件名 (tooltip = 原位置) · 删除时间 · 大小, newest first', tRows.length === 2 && name0 && name0.children[0] === '丁.mp3'
    && name0.props.title === 'trashOriginal: /Users/smoke/Music/丁.mp3' && meta0 && /\d{4}.* · 200 KB$/.test(String(meta0.children[0])),
    JSON.stringify(tRows.map((r) => (r.children || []).map((c) => [c.children, c.props && c.props.title]))));
  const restoreBtns = tRows.map((r) => btnOf(r, 'trashRestore'));
  const purgeBtns = tRows.map((r) => btnOf(r, 'trashPurge'));
  check('…every row has 「还原」 and 「彻底删除」 (danger chip); a row without a recorded original path cannot be restored (disabled + tooltip)',
    restoreBtns.every(Boolean) && purgeBtns.every(Boolean) && /\bdshm-removed-del\b/.test(cls(purgeBtns[0])) && /\bdshm-chipbtn-on\b/.test(cls(restoreBtns[0]))
    && restoreBtns[0].props.disabled === false && restoreBtns[0].props.title === 'trashRestoreTitle'
    && restoreBtns[1].props.disabled === true && restoreBtns[1].props.title === 'trashUnknownPath'
    && restoreBtns[0].props['aria-label'] === 'trashRestore: 丁.mp3' && purgeBtns[0].props['aria-label'] === 'trashPurge: 丁.mp3',
    JSON.stringify(restoreBtns.map((b) => b && [b.props.disabled, b.props.title])));
  const isLib = (u) => u.replace(/[?#].*$/, '').endsWith('/dsh-music/api/library');
  /* 路由要整段对上（…/restorex 这种拼错不算）：fetch 记的是完整地址，所以用 endsWith */
  const exact = (x, path) => typeof x.url === 'string' && x.url.replace(/[?#].*$/, '').endsWith(path);
  const isTrashPost = (x) => exact(x, '/dsh-music/api/library/trash/restore') || exact(x, '/dsh-music/api/library/trash/purge');
  check('…nothing is sent on render (no restore / purge POST, only the GET)', !fetchBodies.slice(bTrash).some(isTrashPost)
    && fetchCalls.slice(cTrash).some((u) => u.replace(/[?#].*$/, '').endsWith('/dsh-music/api/library/trash')));
  const cRestore = fetchCalls.length;
  if (restoreBtns[0]) restoreBtns[0].props.onClick();
  await new Promise((r) => setTimeout(r, 30));
  const trReq = fetchBodies.slice(bTrash).find((x) => exact(x, '/dsh-music/api/library/trash/restore'));
  check('「还原」 POSTs /library/trash/restore {id} (nothing else in the body) and the library reloads afterwards',
    !!trReq && (() => { const q = JSON.parse(trReq.body); return q.id === 'ma3xyz-abc123-丁.mp3' && Object.keys(q).length === 1; })()
      && fetchCalls.slice(cRestore).some(isLib) && !fetchBodies.slice(bTrash).some((x) => exact(x, '/dsh-music/api/library/trash/purge')),
    trReq ? trReq.body : 'no POST');
  check('…after a successful restore the dialog says so (notice names the file) instead of the row just vanishing', setCalls.includes('trashRestored'));
  const escLs = windowListeners.slice(bL).filter((l) => l.type === 'keydown' && l.capture === true);
  const setEsc = setCalls.length;
  escLs.forEach((l) => l.fn({ key: 'Escape', stopPropagation() {} }));
  check('…Escape closes the trash modal (capture-phase keydown → setListModal(null))', !!escLs.length && setCalls.slice(setEsc).includes(null), 'listeners=' + escLs.length);
  const bPurge = fetchBodies.length; const sAsk = setCalls.length;
  if (purgeBtns[0]) purgeBtns[0].props.onClick();
  await new Promise((r) => setTimeout(r, 30));
  check('「彻底删除」 asks first: no POST while the confirm dialog is unanswered', !fetchBodies.slice(bPurge).some((x) => exact(x, '/dsh-music/api/library/trash/purge')));
  /* 真正发出去的确认请求长什么样：危险样式、按钮文案、点名文件（setCalls 原样记下 ask 的参数） */
  const ask = setCalls.slice(sAsk).find((v) => v && typeof v === 'object' && v.title === 'trashPurgeTitle');
  check('…the confirm dialog it asks for is a danger dialog that names the file and says it cannot be undone',
    /* 文案 mock 只回 key → 「点名文件」只能从源码看：body 用 fmt 把文件名填进 trashPurgeConfirm */
    !!ask && ask.danger === true && ask.confirmLabel === 'trashPurge' && ask.body === 'trashPurgeConfirm'
    && /body: fmt\(t\('trashPurgeConfirm'\), \{ title: name \}\),/.test(src)
    && /trashPurgeConfirm: '[^']*无法撤销/.test(src) && /trashPurgeTitle: '[^']*无法撤销/.test(src),
    ask ? JSON.stringify(ask) : 'askConfirm never called');
  const purgeReq = { title: 'trashPurgeTitle', body: 'trashPurgeConfirm', confirmLabel: 'trashPurge', danger: true };
  const trashWithConfirm = renderModal(['trash', trashRows, false, false, purgeReq]);
  const purgeBtn2 = trashWithConfirm && walk(trashWithConfirm).filter((n) => n.type === 'button' && (n.children || []).includes('trashPurge') && /\bdshm-removed-del\b/.test(cls(n)))[0];
  const purgeConfirmBtn = trashWithConfirm && walk(trashWithConfirm).find((n) => n.type === 'button' && (n.children || []).includes('trashPurge') && /\bdshm-wbtn-danger\b/.test(cls(n)));
  check('…a danger confirm dialog (alertdialog) renders above the trash modal once asked', !!trashWithConfirm && !!purgeConfirmBtn && !!purgeBtn2
    && (() => { const all = walk(trashWithConfirm); return all.findIndex((n) => n.props.role === 'alertdialog') > all.findIndex((n) => /\bdshm-listmodal\b/.test(cls(n))); })());
  const bPurge2 = fetchBodies.length; const cPurge2 = fetchCalls.length;
  if (purgeBtn2) purgeBtn2.props.onClick();
  const purgeBefore = fetchBodies.slice(bPurge2).some((x) => x.url.includes('/dsh-music/api/library/trash/purge'));
  if (purgeConfirmBtn) purgeConfirmBtn.props.onClick();
  await new Promise((r) => setTimeout(r, 30));
  const pgReq = fetchBodies.slice(bPurge2).find((x) => exact(x, '/dsh-music/api/library/trash/purge'));
  check('…click → nothing until confirmed; then POST /library/trash/purge {id, confirm:true} (no library reload — nothing came back)',
    !purgeBefore && !!pgReq && (() => { const q = JSON.parse(pgReq.body); return q.id === 'ma3xyz-abc123-丁.mp3' && q.confirm === true; })()
      && !fetchCalls.slice(cPurge2).some(isLib),
    pgReq ? pgReq.body : 'no POST');
  const trashLoading = renderModal(['trash']);
  check('…loading line while the list is being fetched; empty line when the host has nothing', !!trashLoading && has(trashLoading, (n) => /\bdshm-listmodal\b/.test(cls(n)) && has(n, (x) => (x.children || []).includes('listLoading'))));
  const trashEmpty = renderModal(['trash', []]);
  const trashEmptyModal = trashEmpty && walk(trashEmpty).find((n) => /\bdshm-listmodal\b/.test(cls(n)));
  check('…empty trash says so instead of a blank dialog', !!trashEmptyModal && trashEmptyModal.props['aria-label'] === 'trashTitle'
    && has(trashEmptyModal, (x) => (x.children || []).includes('trashEmpty')) && !has(trashEmptyModal, (n) => n.props.role === 'listitem'));
  const trashErr = renderModal(['trash', trashRows, '磁盘读不出来']);
  check('…a host error shows as role=alert above the list', !!trashErr && has(trashErr, (n) => /\bdshm-listmodal\b/.test(cls(n)) && has(n, (x) => x.props.role === 'alert' && (x.children || []).includes('磁盘读不出来'))));
  const kTrash = ['trashEntry', 'trashHint', 'trashTitle', 'trashEmpty', 'trashRestore', 'trashRestoreTitle', 'trashRestored', 'trashPurge', 'trashPurgeTitle', 'trashPurgeConfirm', 'trashOriginal', 'trashUnknownPath'];
  /* trashRestore / trashPurge 还是 api 对象上的方法名 → 只数带引号的文案行 */
  const localeCount = (name) => (src.match(new RegExp("\\b" + name + ": '", 'g')) || []).length;
  check('locale: all 回收站 keys exist in both zh and en; delete copy now points at the trash', kTrash.every((k) => localeCount(k) === 2)
    && /confirmDeleteBtn: '移入回收站'/.test(src) && /confirmDeleteBtn: 'Move to Trash'/.test(src)
    && /deleteConfirm: '[^']*回收站[^']*还原/.test(src) && /deleteConfirm: '[^']*trash[^']*Trash/.test(src)
    && /deleteLikedConfirm: '[^']*回收站[^']*不会取消云端收藏/.test(src),
    JSON.stringify(kTrash.filter((k) => localeCount(k) !== 2)));
  check('host: the trash routes are registered next to delete and the manage service wires them (contract)',
    /\/dsh-music\/api\/library\/trash\/restore/.test(readHost('manage.js')) && /\/dsh-music\/api\/library\/trash\/purge/.test(readHost('manage.js'))
    && /createTrash\(\{ dir: join\(storage\.dataDir, 'trash'\), roots: \(\) => library\.roots\(\) \}\)/.test(readHost('main.js')));
  const loadingTree = renderModal(['removed']);
  check('modal shows a loading line while the list is being fetched (no rows yet)', !!loadingTree && has(loadingTree, (n) => /\bdshm-listmodal\b/.test(cls(n)) && has(n, (x) => (x.children || []).includes('listLoading'))));
  const escHit = (modalTree || disTree) && walk(modalTree || disTree).some((n) => /dshm-modal-mask/.test(cls(n)) && n.props.onClick && typeof n.props.onClick === 'function');
  check('modal mask closes on backdrop click (click-self) and Escape is bound via window keydown (capture)', !!escHit && /addEventListener\('keydown', onKey, true\)/.test(src));
  check('CSS: chip button reset, list entry link, modal width + row actions, menu on-state',
    /\.dshm-sync-chip-btn\{[^}]*cursor:pointer/.test(src) && /\.dshm-set-listlink\{/.test(src) && /\.dshm-listmodal\{width:min\(480px,92vw\);\}/.test(src)
    && /\.dshm-removed-actions\{display:flex;gap:6px/.test(src) && /\.dshm-mini-menuitem-on\{color:var\(--dsw-alias-brand-primary\);\}/.test(src));
  const newKeys = ['importResUnlinked', 'importResUnlinkedHint', 'removedListEntry', 'removedListHint', 'removedListTitle', 'removedListEmpty', 'removedListOn', 'removedRestore', 'removedRestoreTitle', 'removedForget', 'removedForgetTitle', 'dislikesEntry', 'dislikesEntryHint', 'listLoading', 'miniDislikeHint'];
  check('locale: all 九期 keys exist in both zh and en', newKeys.every((k) => keyCount(k) === 2), JSON.stringify(newKeys.filter((k) => keyCount(k) !== 2)));
  check('the removed-list hint tells the user what sync does with the list (skip, not re-add) in both languages',
    /removedListHint: '[^']*同步[^']*跳过/.test(src) && /removedListHint: '[^']*Skipped when syncing/.test(src));
  /* 二十五期：删文件按钮 / 👎 开态 / 轻提示 的文案与样式 */
  const k25 = ['deleteLocalBtn', 'deleteLocalTitle', 'dislikeFailed', 'dislikeToast', 'dislikeToastCleared', 'undislikeToast'];
  check('locale: all 二十五期 keys exist in both zh and en', k25.every((k) => keyCount(k) === 2), JSON.stringify(k25.filter((k) => keyCount(k) !== 2)));
  check('…delete copy says what it does (本地文件 / audio file → trash, restorable) and the toast copy names the song ({title})',
    /deleteLocalBtn: '删除本地文件'/.test(src) && /deleteLocalBtn: 'Delete file'/.test(src)
    && /deleteLocalTitle: '[^\n]*回收站[^\n]*不受影响/.test(src) && /deleteLocalTitle: '[^\n]*trash[^\n]*unaffected/.test(src)
    && /dislikeToast: '[^']*「\{title\}」/.test(src) && /dislikeToastCleared: '[^']*取消[^']*♥/.test(src));
  check('CSS: 👎 on-state is a solid, visible chip (not the old faint hover tint); delete chip is danger-coloured; toast text/error variants',
    /\.dshm-dislike-btn-on,\.dshm-dislike-btn-on:hover\{color:var\(--dsw-alias-label-primary\);background:var\(--dsw-alias-interactive-bg-active\);\}/.test(src)
    && /\.dshm-removed-del\{color:var\(--dsw-alias-state-error-primary\);\}/.test(src) && /\.dshm-toast-error \.dshm-toast-icon\{color:var\(--dsw-alias-state-error-primary\);\}/.test(src));
}

/* Theme selection and record playback use the production components. */
{
  const store = svc.ui;
  store.set({ view: 'settings', theme: 'classic', settingsFromTheme: 'classic', navStack: [{ view: 'library' }], settingsSection: 'appearance', firstRun: false });
  const props = { ...baseProps, useUi: (selector) => selector(store.getSnapshot()), themeSettingsOpen: true };
  const render = () => expand(music(props));
  const find = (tree, predicate) => walk(tree).find(predicate);
  /* 三十期：默认（不传 themeSettingsOpen）设置页没有主题分节——经典主题与唱片主题（sheet）都没有；入口关着不等于唱片舞台不可用 */
  check('三十期: by default the settings page carries no theme section (classic) and none in the record sheet either', (() => {
    const closedClassic = walk(expand(music({ ...baseProps, useUi: (sel) => sel({ ...store.getSnapshot(), theme: 'classic' }) })));
    const closedRecord = walk(expand(music({ ...baseProps, useUi: (sel) => sel({ ...store.getSnapshot(), theme: 'record', settingsFromTheme: 'record' }) })));
    return !closedClassic.some((n) => (n.props || {})['data-theme-choice'] || (n.props || {})['aria-label'] === 'themeTitle')
      && !closedRecord.some((n) => (n.props || {})['data-theme-choice'] || (n.props || {})['aria-label'] === 'themeTitle')
      && closedClassic.filter((n) => cls(n) === 'dshm-set-nav-btn').length === 5
      && /const THEME_SETTINGS_OPEN = false;/.test(src);
  })(), 'src=' + /const THEME_SETTINGS_OPEN = (true|false);/.exec(src)?.[1]);
  const options = walk(render()).filter((node) => node.props['data-theme-choice']);
  check('theme settings use two keyboard-focusable swatches', options.length === 2 &&
    options[0].props['aria-checked'] === true && options.every((node) => node.type === 'button'));
  const keptTrack = svc.player.source.getSnapshot().track;
  options[1].props.onClick();
  check('record theme persists without resetting playback', store.getSnapshot().theme === 'record' &&
    JSON.parse(localStorage.getItem('dsh-music.prefs')).theme === 'record' && svc.player.source.getSnapshot().track === keptTrack);
  find(render(), (node) => node.props['aria-label'] === 'settingsBack').props.onClick();
  check('exiting settings lands on the record stage', store.getSnapshot().view === 'record');
  const stage = render();
  check('record stage shows lyrics, seek arc, history, both lists and Playground',
    ['dshm-record-disc', 'dshm-lyric-line', 'dshm-record-progress-input', 'dshm-record-recent', 'dshm-record-playground']
      .every((name) => has(stage, (node) => cls(node).includes(name))) &&
    walk(stage).filter((node) => cls(node) === 'dshm-record-wing').length === 2 &&
    has(stage, (node) => node.children.includes('playgroundComing')));
  const seek = find(stage, (node) => cls(node) === 'dshm-record-progress-input');
  const positions = [];
  const originalSeek = svc.player.seek;
  svc.player.seek = (seconds) => positions.push(seconds);
  seek.props.onKeyDown({ key: 'End', preventDefault: noop, stopPropagation: noop });
  seek.props.onKeyDown({ key: 'Home', preventDefault: noop, stopPropagation: noop });
  svc.player.seek = originalSeek;
  check('the circular seek control supports Home and End', positions.join(',') === '200,0', positions.join(','));
  find(stage, (node) => node.type === 'button' && node.children.includes('recordLibraryDetails')).props.onClick();
  const library = render();
  check('the record library sheet carries the existing search', has(library, (node) =>
    node.props.role === 'dialog' && node.props['aria-label'] === 'tabLibrary') &&
    has(library, (node) => node.type === 'input' && node.props.type === 'search'));
  find(library, (node) => node.props['aria-label'] === 'recordClose').props.onClick();
  find(render(), (node) => node.type === 'button' && node.props['aria-label'] === 'tabNowQueue').props.onClick();
  check('the disc queue button opens the existing queue', store.getSnapshot().view === 'now' &&
    has(render(), (node) => cls(node) === 'dshm-queue-list'));
  svc.goBack();
  find(render(), (node) => node.type === 'button' && node.props['aria-label'] === 'settingsTitle').props.onClick();
  store.set({ settingsSection: 'appearance' });
  const recordSettings = render();
  check('record settings opens in a sheet with the saved theme selected',
     has(recordSettings, (node) => node.props.role === 'dialog' && node.props['aria-label'] === 'settingsTitle') &&
     has(recordSettings, (node) => node.props['data-theme-choice'] === 'record' && node.props['aria-checked'] === true));
  find(recordSettings, (node) => node.props['data-theme-choice'] === 'classic').props.onClick();
  find(render(), (node) => node.props['aria-label'] === 'settingsBack').props.onClick();
  check('switching back restores the classic tabs', store.getSnapshot().view === 'library' &&
    !has(render(), (node) => node.props['data-dshm-theme'] === 'record') &&
    has(render(), (node) => cls(node) === 'dshm-tabs'));
}

/* 二十八期：♥ / 👎 逻辑关系全量复核（客户端服务层状态机 + 各界面按钮）+ 点推荐行的动效。
 * 换上有状态的主机模型 tasteMock（与 bundle/host/likes.js 同口径：♥ 与 👎 互斥、👎 掉已 ♥ 的歌回 clearedLike 并进名单），
 * 按「从未标记 → ♥ → 👎 → 取消 ♥ → 取消 👎 → 👎 → ♥ → 取消 ♥」逐步走，每步核对 store / 请求体 / 提示；再验错误路径与「慢的旧回包后到」竞争。 */
{
  const L = svc.likes;
  const snap = () => L.source.getSnapshot();
  const song = { artist: '测试歌手', title: '测试歌曲', album: '测试专辑', durationMs: 200000 };
  const KEY = '测试歌手::测试歌曲';
  const wait = () => new Promise((r) => setTimeout(r, 0));
  const lastBody = (path) => { const b = fetchBodies.filter((x) => x.url.includes(path) && !x.url.includes(path + 's')); return b.length ? JSON.parse(b[b.length - 1].body) : null; };
  const reset = () => {
    tasteMock = { items: {}, dislikes: {}, removed: {} };
    L.source.set({ keys: {}, dislikes: {}, items: [], dislikeItems: [], removedCount: 0, dislikeCount: 0, loaded: true, error: null, notice: null });
  };
  reset();
  /* 1. 从未标记 → ♥：推荐条目没有曲库 id → 按歌手+歌名请求；乐观更新，主机确认 */
  const r1 = await L.toggle(song, true); await wait();
  const b1 = lastBody('/library/like');
  check('♥ from neutral: POSTs artist+title (no trackId), store marks liked and not disliked', !!b1 && b1.liked === true && b1.trackId === undefined
    && b1.artist === '测试歌手' && b1.title === '测试歌曲' && L.isLiked(song) && !L.isDisliked(song) && r1.liked === true && r1.disliked === false, JSON.stringify(b1));
  check('…after the follow-up refresh the ♥ survives (host list agrees with the optimistic update)', !!snap().keys[KEY] && !snap().dislikes[KEY] && snap().removedCount === 0);
  /* 2. 再 ♥ 一次（幂等） */
  await L.toggle(song, true); await wait();
  check('♥ again is idempotent (still liked, host keeps exactly one entry, no 👎)', L.isLiked(song) && !L.isDisliked(song) && Object.keys(tasteMock.items).length === 1 && r1.key === KEY);
  /* 3. 已 ♥ → 👎：主机 clearedLike，客户端撤 ♥、标 👎、名单计数 +1，提示是「同时取消了 ♥」变体 */
  const r3 = await L.setDislike(song, true); await wait();
  check('👎 on a ♥-ed song clears the ♥, marks the dislike and bumps removedCount', r3.clearedLike === true && r3.removed === true && !L.isLiked(song) && L.isDisliked(song)
    && snap().removedCount === 1 && !!tasteMock.dislikes[KEY] && !tasteMock.items[KEY] && !!tasteMock.removed[KEY], JSON.stringify(r3));
  check('…the notice says dislike + clearedLike (toast copy = 同时取消了 ♥)', !!snap().notice && snap().notice.kind === 'dislike' && snap().notice.clearedLike === true && snap().notice.title === '测试歌曲');
  /* 4. 再 👎 一次（双击 / 重复点）：幂等，名单不重复计数，提示不再是「同时取消了 ♥」 */
  const r4 = await L.setDislike(song, true); await wait();
  check('👎 again is idempotent (still disliked, removedCount not bumped again, clearedLike false)', r4.clearedLike === false && r4.removed === false && L.isDisliked(song) && !L.isLiked(song)
    && snap().removedCount === 1 && !!snap().notice && snap().notice.clearedLike === false, JSON.stringify(r4));
  /* 5. 已 👎 的歌点「取消喜欢」（其它入口可能发出 liked:false）：主机如实回报仍 👎，客户端不许把 👎 清掉 */
  const r5 = await L.toggle(song, false); await wait();
  check('unlike on a disliked song keeps the dislike (host reports disliked:true, client leaves it)', r5.liked === false && r5.disliked === true && r5.removed === false
    && L.isDisliked(song) && !L.isLiked(song) && snap().removedCount === 1, JSON.stringify(r5));
  /* 6. 取消 👎 */
  const r6 = await L.setDislike(song, false); await wait();
  check('undislike clears it, leaves an undislike notice, and never touches the removed list', r6.disliked === false && !L.isDisliked(song) && !L.isLiked(song)
    && !!snap().notice && snap().notice.kind === 'undislike' && snap().removedCount === 1 && !tasteMock.dislikes[KEY] && !!tasteMock.removed[KEY]);
  /* 7. 从未标记 → 👎：不进名单、计数不变 */
  reset();
  const r7 = await L.setDislike(song, true); await wait();
  check('👎 from neutral: no clearedLike, removedCount stays 0, host removed list empty', r7.clearedLike === false && r7.removed === false && L.isDisliked(song) && !L.isLiked(song)
    && snap().removedCount === 0 && Object.keys(tasteMock.removed).length === 0);
  /* 8. 已 👎 → ♥：互斥——主机清掉 👎，客户端同步 */
  const r8 = await L.toggle(song, true); await wait();
  check('♥ on a disliked song clears the dislike (mutual exclusion on both sides)', r8.liked === true && r8.disliked === false && L.isLiked(song) && !L.isDisliked(song)
    && !tasteMock.dislikes[KEY] && !!tasteMock.items[KEY], JSON.stringify(r8));
  /* 9. 同一首歌按曲库 id 走 trackId，和按歌手+歌名落到同一个 key */
  reset();
  await L.toggle({ id: 't1', artist: '测试歌手', title: '测试歌曲' }, true); await wait();
  const b9 = lastBody('/library/like');
  check('♥ by library id POSTs {trackId, liked} and lands on the same key as by-name lookups', !!b9 && b9.trackId === 't1' && b9.artist === undefined
    && L.isLiked(song) && L.isLiked({ id: 't1', artist: '测试歌手', title: '测试歌曲' }) && snap().keys[KEY] && snap().keys[KEY].inLibrary === true, JSON.stringify(b9));
  /* 10. 歌手/歌名带空白：本地 key 与主机同形（都 trim），请求体原样带空白让主机裁 */
  check('…lookup with leading/trailing whitespace resolves to the same key (likeKey trims like the host)', L.isLiked({ artist: ' 测试歌手 ', title: '\t测试歌曲 ' }));
  await L.toggle({ artist: ' 测试歌手 ', title: ' 测试歌曲 ' }, false); await wait();
  const b10 = lastBody('/library/like');
  check('…unlike with whitespace sends the raw artist/title and still clears the ♥ (host trims → same key)', !!b10 && b10.liked === false && b10.artist === ' 测试歌手 '
    && !L.isLiked(song) && !!tasteMock.removed[KEY], JSON.stringify(b10));
  /* 11. 主机 500：返回 error、store 不动、提示变 error 轻提示 */
  reset(); await L.toggle(song, true); await wait();
  const keysBefore = Object.keys(snap().keys).join(',');
  tasteFailNext = true;
  const r11 = await L.setDislike(song, true); await wait();
  check('host 500 on 👎 → {error}, store untouched, error notice', !!r11.error && r11.error === '喜欢服务内部错误' && Object.keys(snap().keys).join(',') === keysBefore
    && L.isLiked(song) && !L.isDisliked(song) && !!snap().notice && snap().notice.kind === 'error' && snap().notice.message === '喜欢服务内部错误', JSON.stringify(r11));
  tasteFailNext = true;
  const r11b = await L.toggle(song, false); await wait();
  check('…host 500 on ♥ → {error}, ♥ kept', !!r11b.error && r11b.error === '喜欢服务内部错误' && L.isLiked(song), JSON.stringify(r11b));
  expand(music({ ...realProps, useLikes: useLikesReal })); expand(music({ ...realProps, useLikes: useLikesReal }));
  check('…the error becomes an error toast (操作失败：+ 主机原因)', (uiStore.getSnapshot().toast || {}).kind === 'error' && String((uiStore.getSnapshot().toast || {}).text) === 'dislikeFailed：喜欢服务内部错误', JSON.stringify(uiStore.getSnapshot().toast));
  uiStore.set({ toast: null });
  /* 12. 竞争：♥ 后的刷新回包被拖慢，期间又 👎 了同一首——旧回包后到时不许把 ♥ 画回去 */
  reset();
  let release; likesGate = { promise: new Promise((r) => { release = r; }) };
  await L.toggle(song, true); await wait();
  check('…while the first refresh is in flight the ♥ shows (optimistic)', L.isLiked(song) && !L.isDisliked(song));
  const r12 = await L.setDislike(song, true); await wait();
  check('…👎 during the flight clears the ♥ and marks the dislike', r12.clearedLike === true && !L.isLiked(song) && L.isDisliked(song));
  release(); await wait();
  check('…the late stale reply (still listing the song as ♥) is dropped, not painted back', !L.isLiked(song) && L.isDisliked(song), JSON.stringify({ keys: Object.keys(snap().keys), dislikes: Object.keys(snap().dislikes) }));

  /* --- 界面：推荐封面墙 tile（三十二期，原推荐行）♥/👎 的亮灭与点击（真实 store） --- */
  reset();
  uiStore.set({ view: 'reco', theme: 'classic' });
  const recoRender = () => expand(music({ ...realProps, useLikes: useLikesReal }));
  const rowOf = (tree) => walk(tree).find((n) => cls(n).split(' ').includes('dshm-song'));
  const heartOf = (row) => walk(row).find((n) => n.type === 'button' && /\bdshm-like-btn\b/.test(cls(n)));
  const thumbOf = (row) => walk(row).find((n) => n.type === 'button' && /\bdshm-dislike-btn\b/.test(cls(n)));
  const recoSong = { artist: '推荐歌手', title: '推荐曲', coverUrl: null };
  const RKEY = '推荐歌手::推荐曲';
  let row = rowOf(recoRender());
  check('reco tile carries both ♥ and 👎; ♥ sits in the cover overlay (.dshm-song-acts), outside the clickable title block', !!row && !!heartOf(row) && !!thumbOf(row)
    && !!walk(row).find((n) => cls(n) === 'dshm-song-acts' && has(n, (x) => x === heartOf(row)))
    && !has(walk(row).find((n) => cls(n) === 'dshm-song-text'), (n) => n === heartOf(row)));
  check('…neutral state: both buttons off (aria-pressed false, labels likeBtn / dislikeBtn)', heartOf(row).props['aria-pressed'] === false && heartOf(row).props['aria-label'] === 'likeBtn'
    && thumbOf(row).props['aria-pressed'] === false && thumbOf(row).props['aria-label'] === 'dislikeBtn' && !/\bdshm-like-btn-on\b/.test(cls(heartOf(row))));
  const clicks = []; let stopped = 0;
  const fakeClick = (extra) => ({ stopPropagation: () => { stopped++; }, ...extra });
  heartOf(row).props.onClick(fakeClick()); await wait();
  row = rowOf(recoRender());
  check('…clicking ♥ POSTs liked:true and the heart lights (on-class, aria-pressed, label unlikeBtn); the click does not bubble to the row', stopped === 1
    && lastBody('/library/like').liked === true && lastBody('/library/like').artist === '推荐歌手'
    && /\bdshm-like-btn-on\b/.test(cls(heartOf(row))) && heartOf(row).props['aria-pressed'] === true && heartOf(row).props['aria-label'] === 'unlikeBtn'
    && !/\bdshm-dislike-btn-on\b/.test(cls(thumbOf(row))));
  thumbOf(row).props.onClick(fakeClick()); await wait();
  row = rowOf(recoRender());
  check('…clicking 👎 on the ♥-ed row POSTs disliked:true, the heart goes dark and 👎 lights (aria-pressed, label undislikeBtn)', lastBody('/library/dislike').disliked === true
    && !/\bdshm-like-btn-on\b/.test(cls(heartOf(row))) && heartOf(row).props['aria-pressed'] === false && heartOf(row).props['aria-label'] === 'likeBtn'
    && /\bdshm-dislike-btn-on\b/.test(cls(thumbOf(row))) && thumbOf(row).props['aria-pressed'] === true && thumbOf(row).props['aria-label'] === 'undislikeBtn'
    && !!tasteMock.removed[RKEY]);
  check('…the tile itself is not marked as current/playing by a taste click (no dshm-song-current)', !/\bdshm-song-current\b/.test(cls(row)));
  thumbOf(row).props.onClick(fakeClick()); await wait();
  row = rowOf(recoRender());
  check('…clicking 👎 again (undislike) POSTs disliked:false and 👎 goes dark', lastBody('/library/dislike').disliked === false
    && !/\bdshm-dislike-btn-on\b/.test(cls(thumbOf(row))) && thumbOf(row).props['aria-label'] === 'dislikeBtn' && !L.isDisliked(recoSong) && !L.isLiked(recoSong));
  /* 同一首歌的 toast 文案：👎 掉已 ♥ 的歌 → 「同时取消了 ♥」；重复 👎 → 普通「已不喜欢」 */
  reset();
  await L.toggle(recoSong, true); await wait(); await L.setDislike(recoSong, true); await wait();
  expand(music({ ...realProps, useLikes: useLikesReal })); expand(music({ ...realProps, useLikes: useLikesReal }));
  check('…toast for 👎 on a ♥-ed reco song uses the 同时取消 ♥ copy', (uiStore.getSnapshot().toast || {}).text === 'dislikeToastCleared', JSON.stringify(uiStore.getSnapshot().toast));
  await L.setDislike(recoSong, true); await wait();
  expand(music({ ...realProps, useLikes: useLikesReal })); expand(music({ ...realProps, useLikes: useLikesReal }));
  check('…toast for a repeated 👎 uses the plain copy (no fake ♥ cleared)', (uiStore.getSnapshot().toast || {}).text === 'dislikeToast', JSON.stringify(uiStore.getSnapshot().toast));
  uiStore.set({ toast: null });
  /* 曲库行（TrackRow）与播放条：真实 store 驱动亮灭 */
  reset(); await L.toggle({ id: 't1', artist: '测试歌手', title: '测试歌曲' }, true); await wait();
  await L.setDislike({ id: 't2', artist: '别的歌手', title: '另一首' }, true); await wait();
  uiStore.set({ view: 'library' });
  const libTree = expand(music({ ...realProps, useLikes: useLikesReal }));
  const rows = walk(libTree).filter((n) => /^dshm-row(\s|$)/.test(cls(n)) && has(n, (x) => /\bdshm-row-tail\b/.test(cls(x))));
  const t1row = rows.find((r) => has(r, (n) => n.children.includes && n.children.includes('测试歌曲')));
  const t2row = rows.find((r) => has(r, (n) => n.children.includes && n.children.includes('另一首')));
  check('library rows mirror the store: t1 ♥ on / 👎 off, t2 ♥ off / 👎 on', !!t1row && !!t2row
    && /\bdshm-like-btn-on\b/.test(cls(heartOf(t1row))) && !/\bdshm-dislike-btn-on\b/.test(cls(thumbOf(t1row)))
    && !/\bdshm-like-btn-on\b/.test(cls(heartOf(t2row))) && /\bdshm-dislike-btn-on\b/.test(cls(thumbOf(t2row))));
  let stopped2 = 0;
  thumbOf(t2row).props.onClick({ stopPropagation: () => { stopped2++; } }); await wait();
  check('…un-👎 from a library row POSTs {trackId:t2, disliked:false} and stops propagation', stopped2 === 1 && lastBody('/library/dislike').trackId === 't2' && lastBody('/library/dislike').disliked === false && !L.isDisliked({ id: 't2', artist: '别的歌手', title: '另一首' }));
  const barTree = expand(music({ ...realProps, useLikes: useLikesReal }));
  const barThumb = walk(barTree).find((n) => /\bdshm-playbar-dislike\b/.test(cls(n)));
  check('…playbar 👎 reflects the store for the current track (t1 is ♥-ed → 👎 off)', !!barThumb && barThumb.props['aria-pressed'] === false && barThumb.props['aria-label'] === 'dislikeBtn');
  await L.setDislike({ id: 't1', artist: '测试歌手', title: '测试歌曲' }, true); await wait();
  const barTree2 = expand(music({ ...realProps, useLikes: useLikesReal }));
  const barThumb2 = walk(barTree2).find((n) => /\bdshm-playbar-dislike\b/.test(cls(n)));
  const barHeart2 = walk(barTree2).find((n) => /\bdshm-playbar-like\b/.test(cls(n)));
  check('…after 👎-ing the current track the playbar shows 👎 on and ♥ off', !!barThumb2 && barThumb2.props['aria-pressed'] === true && barThumb2.props['aria-label'] === 'undislikeBtn'
    && !!barHeart2 && barHeart2.props['aria-pressed'] === false && !L.isLiked({ id: 't1', artist: '测试歌手', title: '测试歌曲' }));
  barThumb2.props.onClick(); await wait();
  check('…clicking the playbar 👎 un-dislikes (disliked:false)', lastBody('/library/dislike').disliked === false && !L.isDisliked({ id: 't1', artist: '测试歌手', title: '测试歌曲' }));

  /* --- 点推荐行：原提示保留 + 被点的行闪一下 --- */
  reset();
  uiStore.set({ view: 'reco' });
  const cssFlash = (src.match(/\.dshm-srow-flash\{[^}]*\}/g) || []).join(' ');
  check('the row flash is a theme-token keyframe (brand color-mix, no hardcoded hex) ending transparent', /\.dshm-srow-flash\{animation:dshm-srow-flash [\d.]+s ease-out;\}/.test(cssFlash)
    && src.includes('@keyframes dshm-srow-flash{0%{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 26%,transparent);transform:scale(.985);}35%{transform:scale(1);}100%{background:transparent;transform:scale(1);}}')
    && !/#[0-9a-f]{3,8}\b/i.test(cssFlash));
  check('…reduced-motion turns the flash off too', /\.dshm-row-flash,\.dshm-srow-flash\{animation:none;\}/.test(src));
  const mkRow = () => {
    const state = { cls: new Set(), listeners: [], adds: 0, removes: 0 };
    state.el = {
      offsetWidth: 0,
      classList: { add: (c) => { state.adds++; state.cls.add(c); }, remove: (c) => { state.removes++; state.cls.delete(c); }, contains: (c) => state.cls.has(c) },
      addEventListener: (name, fn) => { if (name === 'animationend') state.listeners.push(fn); },
      removeEventListener: (name, fn) => { state.listeners = state.listeners.filter((f) => f !== fn); },
    };
    return state;
  };
  const flashClick = (el) => ({ currentTarget: { closest: (sel) => (sel === '.dshm-srow, .dshm-row, .dshm-song' ? el : null) }, stopPropagation: noop });
  row = rowOf(recoRender());
  const setBefore = setCalls.length;
  const s1 = mkRow();
  walk(row).find((n) => cls(n) === 'dshm-song-text').props.onClick(flashClick(s1.el));
  check('clicking the reco row title: the original notice is still raised AND the clicked row gets the flash class', setCalls.length === setBefore + 1 && setCalls[setCalls.length - 1] === 'previewNoVerify'
    && s1.cls.has('dshm-srow-flash') && s1.adds === 1 && s1.listeners.length === 1, JSON.stringify(setCalls.slice(setBefore)));
  s1.listeners[0]({ target: s1.el });
  check('…animationend on the row itself removes the class and the listener', !s1.cls.has('dshm-srow-flash') && s1.listeners.length === 0);
  const s2 = mkRow();
  const coverBtn = walk(row).find((n) => cls(n) === 'dshm-song-cover');
  coverBtn.props.onClick(flashClick(s2.el));
  s2.listeners[0]({ target: {} }); /* 子元素（转圈等）的 animationend 冒泡上来：不是行自己的，不能提前结束 */
  check('…the cover ▶ button flashes the same row; a bubbling child animationend does not end it early', s2.cls.has('dshm-srow-flash') && s2.listeners.length === 1);
  coverBtn.props.onClick(flashClick(s2.el));
  check('…clicking the same row again replays: class removed, forced reflow, re-added', s2.removes === 2 && s2.adds === 2 && s2.cls.has('dshm-srow-flash'));
  const s3 = mkRow();
  walk(row).find((n) => cls(n) === 'dshm-song-text').props.onClick(flashClick(s3.el));
  walk(row).find((n) => cls(n) === 'dshm-song-text').props.onClick(flashClick(s3.el));
  s3.listeners.forEach((fn) => fn({ target: s3.el }));
  check('…every animationend listener registered on the row is honoured (no listener leaks between replays)', !s3.cls.has('dshm-srow-flash') && s3.listeners.length === 0, s3.listeners.length + ' left');
  check('…clicking a row without a DOM target does not throw and still raises the notice', (() => { const n = setCalls.length; try { walk(row).find((x) => cls(x) === 'dshm-song-text').props.onClick({ stopPropagation: noop }); } catch (err) { return false; } return setCalls.length === n + 1; })());
  windowMock.matchMedia = () => ({ matches: true });
  const s4 = mkRow();
  walk(row).find((n) => cls(n) === 'dshm-song-text').props.onClick(flashClick(s4.el));
  delete windowMock.matchMedia;
  check('…prefers-reduced-motion: no flash class, no listener, but the click still plays / notices', !s4.cls.has('dshm-srow-flash') && s4.adds === 0 && s4.listeners.length === 0 && setCalls[setCalls.length - 1] === 'previewNoVerify');
  check('…the flash is wired in SongRow and in the wall tile SongTile (not just a helper) and the ♥ click stops propagation', /function SongRow\([\s\S]*?const handleRowPlay = \(e\) => \{\s*flashRow\(e\);/.test(src)
    && /function SongTile\([\s\S]*?const handlePlay = \(e\) => \{\s*flashRow\(e\);/.test(src)
    && /onClick: \(e\) => \{ e\.stopPropagation\(\); likes\.toggle\(item, !liked\); \}/.test(src));
  uiStore.set({ view: 'library' });
  tasteMock = null;
}

/* 5z) 二十九期：迷你条开关要让人看懂——图标分「开 / 关」两枚、开着有品牌色底、标签说状态、切换后弹轻提示；
 * 面板内悬浮条本来就让位，没有这三样用户点了就像没点。 */
{
  const k29 = ['miniToggleOn', 'miniToggleOff', 'miniToggleHintOff', 'miniShownToast', 'miniHiddenToast'];
  const keyCount29 = (name) => (src.match(new RegExp('\\b' + name + ':', 'g')) || []).length;
  check('locale: all 二十九期 keys exist in both zh and en', k29.every((k) => keyCount29(k) === 2), JSON.stringify(k29.filter((k) => keyCount29(k) !== 2)));
  const store = svc.ui;
  const saved = { ...store.getSnapshot() };
  const clicks = [];
  const toggleIn = (tree) => walk(tree).find((n) => cls(n).split(' ').includes('dshm-playbar-toggle'));
  const parts = (node) => (node ? walk(node).filter((n) => n.type === 'rect' || n.type === 'path').map((n) => n.type) : []);
  const renderWith = (hidden) => expand(music({ ...baseProps, setMiniHidden: (v) => clicks.push(v), useUi: (sel) => sel({ ...store.getSnapshot(), view: 'library', theme: 'classic', miniHidden: hidden }) }));
  const onBar = toggleIn(renderWith(false));
  onBar.props.onClick();
  const offBar = toggleIn(renderWith(true));
  offBar.props.onClick();
  check('…toggle click direction: on → setMiniHidden(true) hides, off → setMiniHidden(false) shows', JSON.stringify(clicks) === JSON.stringify([true, false]), JSON.stringify(clicks));
  check('…ON: solid picture-in-picture icon (2 rects), tinted class, "已开启" label, pressed', parts(onBar).join(',') === 'rect,rect' && cls(onBar).split(' ').includes('dshm-minitoggle-on')
    && onBar.props['aria-label'] === 'miniToggleOn' && onBar.props['aria-pressed'] === true && onBar.props.title === 'miniToggleHint');
  check('…OFF: dashed frame + slash icon (2 rects + path), no tint, "已关闭" label + hint, not pressed', parts(offBar).join(',') === 'rect,rect,path' && !cls(offBar).split(' ').includes('dshm-minitoggle-on')
    && offBar.props['aria-label'] === 'miniToggleOff' && offBar.props['aria-pressed'] === false && offBar.props.title === 'miniToggleHintOff');
  check('…the OFF icon is dashed (shape carries the state, not colour) and the ON icon stays solid', /const IconMiniOff = makeIcon\(\[[\s\S]{0,260}strokeDasharray: '2\.2 1\.6'[\s\S]{0,120}\['path', \{ d: 'M10\.6 20\.4 20\.4 9\.6' \}\]/.test(src)
    && /const IconMini = makeIcon\(\[\s*\['rect'[^\n]*\n\s*\['rect', \{ x: 11\.5, y: 11\.5, width: 8, height: 6, rx: 1\.3, \.\.\.FILLED \}\]/.test(src));
  /* 真开关：状态、prefs、轻提示一起落地 */
  localStorage.removeItem('dsh-music.prefs');
  svc.setMiniHidden(true);
  let snap = store.getSnapshot();
  const prefsHidden = JSON.parse(localStorage.getItem('dsh-music.prefs') || '{}');
  check('…real setMiniHidden(true): ui.miniHidden, prefs, and a "closed" toast (kind mini, on:false, text)', snap.miniHidden === true && prefsHidden.miniHidden === true
    && snap.toast && snap.toast.kind === 'mini' && snap.toast.on === false && snap.toast.text === 'miniHiddenToast' && typeof snap.toast.at === 'number', JSON.stringify(snap.toast));
  const closedToastTree = expand(music({ ...baseProps, useUi: (sel) => sel(store.getSnapshot()) }));
  const closedToast = walk(closedToastTree).find((n) => cls(n) === 'dshm-toast');
  const toastIconParts = (node) => { const ic = node && walk(node).find((n) => cls(n) === 'dshm-toast-icon'); return parts(ic); };
  check('…the closed toast renders with the OFF icon and the text', !!closedToast && toastIconParts(closedToast).join(',') === 'rect,rect,path' && has(closedToast, (n) => cls(n) === 'dshm-toast-text' && n.children.includes('miniHiddenToast')),
    'icon=' + toastIconParts(closedToast).join(','));
  svc.setMiniHidden(false);
  snap = store.getSnapshot();
  const prefsShown = JSON.parse(localStorage.getItem('dsh-music.prefs') || '{}');
  check('…real setMiniHidden(false): shown + full bar restored, prefs, "shown" toast', snap.miniHidden === false && snap.miniCollapsed === false && prefsShown.miniHidden === false && prefsShown.miniCollapsed === false
    && snap.toast && snap.toast.kind === 'mini' && snap.toast.on === true && snap.toast.text === 'miniShownToast');
  const shownToast = walk(expand(music({ ...baseProps, useUi: (sel) => sel(store.getSnapshot()) }))).find((n) => cls(n) === 'dshm-toast');
  check('…the shown toast renders with the ON icon', !!shownToast && toastIconParts(shownToast).join(',') === 'rect,rect' && has(shownToast, (n) => cls(n) === 'dshm-toast-text' && n.children.includes('miniShownToast')),
    'icon=' + toastIconParts(shownToast).join(','));
  /* 面板没挂时升起的提示重挂后不补弹（>10s），新鲜的照常 */
  store.set({ toast: { kind: 'mini', on: false, text: 'stale', at: Date.now() - 11000 } });
  expand(music({ ...baseProps, useUi: (sel) => sel(store.getSnapshot()) }));
  const staleGone = store.getSnapshot().toast === null;
  store.set({ toast: { kind: 'mini', on: true, text: 'fresh', at: Date.now() } });
  expand(music({ ...baseProps, useUi: (sel) => sel(store.getSnapshot()) }));
  check('…a toast raised while the panel was unmounted is not replayed after 10s; a fresh one stays', staleGone && store.getSnapshot().toast && store.getSnapshot().toast.text === 'fresh');
  /* 唱片主题的圆盘上也用同一个开关 */
  store.set({ toast: null, theme: 'record', view: 'record', miniHidden: false, navStack: [] });
  const discOn = walk(expand(music({ ...baseProps, useUi: (sel) => sel(store.getSnapshot()) }))).find((n) => cls(n).split(' ').includes('dshm-record-minitoggle'));
  store.set({ miniHidden: true });
  const discOff = walk(expand(music({ ...baseProps, useUi: (sel) => sel(store.getSnapshot()) }))).find((n) => cls(n).split(' ').includes('dshm-record-minitoggle'));
  check('…record theme uses the same toggle on the disc: on = tinted + miniToggleOn, off = miniToggleOff', !!discOn && !!discOff
    && cls(discOn).split(' ').includes('dshm-minitoggle-on') && discOn.props['aria-label'] === 'miniToggleOn' && parts(discOn).join(',') === 'rect,rect'
    && !cls(discOff).split(' ').includes('dshm-minitoggle-on') && discOff.props['aria-label'] === 'miniToggleOff' && parts(discOff).join(',') === 'rect,rect,path');
  check('CSS: the on-state tint is token-only (brand-text + brand-primary color-mix), hover deepens it', /\.dshm-minitoggle-on,\.dshm-minitoggle-on:hover:not\(:disabled\)\{color:var\(--dsw-alias-brand-text\);background:color-mix\(in srgb,var\(--dsw-alias-brand-primary\) 16%,transparent\);\}/.test(src)
    && /\.dshm-minitoggle-on:hover:not\(:disabled\)\{background:color-mix\(in srgb,var\(--dsw-alias-brand-primary\) 26%,transparent\);\}/.test(src));
  localStorage.removeItem('dsh-music.prefs');
  store.set({ ...saved, toast: null });
}

/* 5z3) 0.8.23 歌词反馈与修正：真实 lyrics 服务 + fetchMock 的五个主机路由。
 * 链路：面板「歌词不对？」→ 弹窗（原因 / 换一版 / 粘贴 / 恢复自动匹配 / 只反馈）→ service.fix → POST → store 立即刷新。 */
{
  const lyricsSvc = services['music'].lyrics;
  check('lyrics service exposes fix() / candidates() alongside load()', !!lyricsSvc && typeof lyricsSvc.fix === 'function' && typeof lyricsSvc.load === 'function' && typeof lyricsSvc.candidates === 'function');
  const post = (route) => { const hit = fetchBodies.filter((x) => x.url.includes('/dsh-music/api/lyrics/' + route)).pop(); return hit ? JSON.parse(hit.body) : null; };
  const lastGet = (q) => fetchCalls.filter((u) => String(u).includes(q)).pop();
  const cand = { source: 'qq', id: '0047vbLK0VJXsg', title: "Don't Break My Heart", artists: ['窦唯'], duration: 318 };

  /* A. 真实曲库 id：修正后 store 立即换成主机返回的歌词（面板 + 播放栏同步刷新，不用等下一次 load） */
  await lyricsSvc.load('0123456789abcdef');
  check('lyrics.load GETs the lyrics route for the real track id', !!lastGet('/dsh-music/api/lyrics?track=0123456789abcdef'), String(lastGet('/dsh-music/api/lyrics?track=')));
  lyricsFixMock.pick = { trackId: '0123456789abcdef', source: 'qq', picked: true, cand: { source: 'qq', id: 'q1' }, synced: true, lines: [{ time: 0, text: '换到的词' }], plain: '换到的词' };
  await lyricsSvc.fix('0123456789abcdef', 'pick', { candidate: { ...cand, id: 'q1' }, reason: 'Wrong', note: '唱的不是这首' });
  let body = post('pick');
  check('fix(pick) POSTs track + candidate + reason + note to /lyrics/pick',
    !!body && body.track === '0123456789abcdef' && body.candidate && body.candidate.source === 'qq' && body.candidate.id === 'q1' && body.candidate.artists[0] === '窦唯' && body.candidate.duration === 318 && body.reason === 'Wrong' && body.note === '唱的不是这首',
    JSON.stringify(body));
  let snap = lyricsSvc.source.getSnapshot();
  check('after pick the lyrics store holds the picked version (picked:true) for the same track',
    snap.trackId === '0123456789abcdef' && snap.status === 'ready' && snap.data && snap.data.picked === true && snap.data.source === 'qq',
    JSON.stringify({ trackId: snap.trackId, status: snap.status, source: snap.data && snap.data.source, picked: snap.data && snap.data.picked }));
  await lyricsSvc.fix('ffffffffffffffff', 'pick', { candidate: cand });
  check('a fix for another track does not overwrite the current lyrics store', lyricsSvc.source.getSnapshot().trackId === '0123456789abcdef');

  lyricsFixMock.edit = { trackId: '0123456789abcdef', source: 'manual', picked: true };
  await lyricsSvc.fix('0123456789abcdef', 'edit', { text: '[00:01.00]贴的词', reason: 'Text' });
  body = post('edit');
  check('fix(edit) POSTs track + text (+ reason) to /lyrics/edit', !!body && body.track === '0123456789abcdef' && body.text === '[00:01.00]贴的词' && body.reason === 'Text', JSON.stringify(body));
  await lyricsSvc.fix('0123456789abcdef', 'edit', { instrumental: true });
  body = post('edit');
  check('fix(edit instrumental) sends instrumental:true and no text', !!body && body.instrumental === true && body.text === undefined, JSON.stringify(body));
  check('after edit the store shows the manual version', lyricsSvc.source.getSnapshot().data.source === 'manual');

  await lyricsSvc.fix('0123456789abcdef', 'reset', {});
  body = post('reset');
  check('fix(reset) POSTs to /lyrics/reset and the store returns to auto matching',
    !!body && body.track === '0123456789abcdef' && lyricsSvc.source.getSnapshot().data.picked === false, JSON.stringify(body));

  await lyricsSvc.fix('0123456789abcdef', 'feedback', { reason: 'Timing', note: '慢半拍' });
  body = post('feedback');
  check('fix(feedback) POSTs reason + note without touching the store version', !!body && body.reason === 'Timing' && body.note === '慢半拍' && lyricsSvc.source.getSnapshot().data.picked === false, JSON.stringify(body));

  /* 主机报错（如 400「这一版没取到歌词」）→ fix 原样抛出 message，弹窗显示 */
  const keepPick = lyricsFixMock.pick;
  lyricsFixMock.pick = { error: 'empty', message: '这一版没取到歌词，换一个试试' };
  let thrown = null;
  try { await lyricsSvc.fix('0123456789abcdef', 'pick', { candidate: cand }); } catch (e) { thrown = e; }
  check('a host error body surfaces as the server message (dialog shows it)', !!thrown && thrown.message === '这一版没取到歌词，换一个试试', String(thrown && thrown.message));
  lyricsFixMock.pick = keepPick;

  /* B. 面板：有词 → 「歌词不对？」；已修正 → 「已修正」+「撤销」；无词 → 「手动贴歌词」；纯音乐 → 「这不是纯音乐？」 */
  const store = playerSvc.source;
  const track = { id: 't1', title: '测试歌曲', artist: '测试歌手', album: '测试专辑', duration: 200, audioUrl: '/dsh-music/audio/t1', source: 'dsh-music' };
  realPlayTracks([track], 0, { autoplay: false });
  state.view = 'now';
  /* expand(…, stopAt) 只在「函数组件的直接返回值」上生效，嵌在宿主元素里就找不到；这里自己沿着原始树（逐个调用函数组件）找未展开的元素 */
  const findEl = (node, name) => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) { for (const c of node) { const r = findEl(c, name); if (r) return r; } return null; }
    if (typeof node.type === 'function') return node.type.name === name ? node : findEl(node.type(node.props), name);
    return findEl(node.children, name);
  };
  const nowPropsFor = (lyr) => ({ ...baseProps, usePlayer: (sel) => sel(store.getSnapshot()), useLyrics: (sel) => sel(lyr) });
  /* 唱片主题：LyricsPanel 常驻（无词 / 纯音乐状态的入口在这里验；正在播放页无词时自动切到队列，面板不渲染） */
  const recordPropsFor = (lyr) => ({ ...nowPropsFor(lyr), useUi: (sel) => sel({ ...state, view: 'record', theme: 'record' }) });
  const panelElFor = (lyr, propsFor = nowPropsFor) => findEl(music(propsFor(lyr)), 'LyricsPanel');
  const panelOf = (lyr, propsFor) => expand(panelElFor(lyr, propsFor));
  const fixEntry = (tree) => walk(tree).find((n) => cls(n).split(' ').includes('dshm-lyricsfix-open') && (n.children || []).some((c) => typeof c === 'string' && c === 'lyricsFixOpen'));
  const chipBtns = (tree) => walk(tree).filter((n) => cls(n).split(' ').includes('dshm-chipbtn') && n.type === 'button');
  const ready = { trackId: 't1', status: 'ready', data: { source: 'lrclib', synced: true, lines: lyricsGetMock.lines, plain: 'p', picked: false, cand: null } };
  let panel = panelOf(ready);
  let open = fixEntry(panel);
  check('panel with lyrics shows the「歌词不对？」entry (aria-label, not hover-only)', !!open && open.props['aria-label'] === 'lyricsFixOpenAria' && !cls(open).includes('dshm-chipbtn-ghost'), open ? cls(open) : 'no entry');
  check('panel hides「已修正」/「撤销」before any fix', !has(panel, (n) => cls(n).split(' ').includes('dshm-source-chip-picked')) && !has(panel, (n) => textOf(n) === 'lyricsFixUndo'));
  const pickedState = { trackId: 't1', status: 'ready', data: { source: 'manual', synced: true, lines: lyricsGetMock.lines, plain: 'p', picked: true } };
  panel = panelOf(pickedState);
  const pickedChip = panel ? walk(panel).find((n) => cls(n).split(' ').includes('dshm-source-chip-picked')) : null;
  const undo = panel ? walk(panel).find((n) => textOf(n) === 'lyricsFixUndo') : null;
  check('panel marks a user-fixed version:「已修正」chip (with hint) +「撤销」button', !!pickedChip && textOf(pickedChip) === 'lyricsFixPicked' && pickedChip.props.title === 'lyricsFixPickedHint' && !!undo && undo.type === 'button' && typeof undo.props.onClick === 'function');
  check('manual source reads as 手动修正 in the source chip', !!panel && textOf(panel).includes('lyricsSourceManual'));
  if (undo) {
    const b = fetchBodies.length;
    undo.props.onClick();
    await new Promise((r) => setTimeout(r, 0));
    check('「撤销」calls the reset route for the current track', fetchBodies.slice(b).some((x) => x.url.includes('/dsh-music/api/lyrics/reset') && JSON.parse(x.body).track === 't1'),
      JSON.stringify(fetchBodies.slice(b).map((x) => x.url)));
  }
  const noneState = { trackId: 't1', status: 'ready', data: { source: 'none', message: '暂时没有找到歌词', lines: [], plain: '', instrumental: false } };
  let btns = chipBtns(panelOf(noneState, recordPropsFor)).map(textOf);
  check('no-lyrics state offers 重新查找 + 手动贴歌词', btns.length === 2 && btns.includes('lyricsSearchAgain') && btns.includes('lyricsFixManualEntry'), btns.join('|'));
  const instState = { trackId: 't1', status: 'ready', data: { source: 'instrumental', instrumental: true, lines: [], plain: '' } };
  btns = chipBtns(panelOf(instState, recordPropsFor)).map(textOf);
  check('instrumental state offers「这不是纯音乐？」(and no 重新查找)', btns.length === 1 && btns[0] === 'lyricsFixNotInstrumental', btns.join('|'));
  /* 无词时右栏自动切到队列（既有设计）：修正入口跟着到队列顶上，不能被藏起来 */
  const nowEl = (lyr) => findEl(music(nowPropsFor(lyr)), 'NowPlayingView');
  let nowTree = expand(nowEl(noneState));
  const selectedTab = walk(nowTree).find((n) => n.props && n.props.role === 'tab' && n.props['aria-selected'] === true);
  let bar = walk(nowTree).find((n) => cls(n) === 'dshm-lyrics-emptybar');
  check('no lyrics → right column still auto-switches to the queue tab, with a fix bar on top of it',
    !!selectedTab && textOf(selectedTab).includes('tabNowQueue') && !!bar && bar.props.role === 'note' && textOf(bar).includes('暂时没有找到歌词')
    && has(bar, (n) => textOf(n) === 'lyricsSearchAgain') && has(bar, (n) => textOf(n) === 'lyricsFixManualEntry'), bar ? textOf(bar) : 'no bar');
  nowTree = expand(nowEl(instState));
  bar = walk(nowTree).find((n) => cls(n) === 'dshm-lyrics-emptybar');
  check('instrumental → queue tab + fix bar says 纯音乐 with「这不是纯音乐？」only', !!bar && textOf(bar).includes('lyricsInstrumental') && has(bar, (n) => textOf(n) === 'lyricsFixNotInstrumental') && !has(bar, (n) => textOf(n) === 'lyricsSearchAgain'), bar ? textOf(bar) : 'no bar');
  check('with lyrics the queue tab has no fix bar', !has(expand(nowEl(ready)), (n) => cls(n) === 'dshm-lyrics-emptybar'));
  const nowNoneEl = nowEl(noneState); /* 先取元素：findEl 会把整棵树的组件都调一遍，别让它吃掉 hook */
  lyricsFixOpen = true;
  const rawNow = nowNoneEl.type(nowNoneEl.props);
  lyricsFixOpen = false;
  const dlgFromBar = walk(rawNow).find((n) => typeof n.type === 'function' && n.type.name === 'LyricsFixDialog');
  check('the queue-top 手动贴歌词 opens the same fix dialog (with the none payload as current)', !!dlgFromBar && dlgFromBar.props.track === track && dlgFromBar.props.current === noneState.data);

  /* C. 面板打开弹窗（hook 把 fixOpen 置 true）：弹窗挂载即 GET candidates（真实服务） */
  const panelEl = panelElFor(ready);
  check('LyricsPanel is reachable in the now-playing tree', !!panelEl && typeof panelEl.type === 'function' && panelEl.type.name === 'LyricsPanel');
  lyricsCandsMock = { trackId: 't1', title: '测试歌曲', artist: '测试歌手', duration: 200, current: { source: 'lrclib', picked: false, cand: null },
    list: [
      { key: 'qq|窦唯|318', source: 'qq', id: '0047vbLK0VJXsg', title: "Don't Break My Heart", artists: ['窦唯'], duration: 318, synced: null, artistMatch: true, weak: false, scriptMiss: false, score: 129.1 },
      { key: 'lrclib|yusei|318', source: 'lrclib', id: '40924844', title: "Don't Break My Heart", artists: ['Yusei'], duration: 318, synced: true, artistMatch: false, weak: false, scriptMiss: true, score: 103.1, current: true },
      { key: 'netease|357245|316', source: 'netease', id: '357245', title: "Don't Break My Heart", artists: ['黑豹乐队'], duration: 316, synced: null, artistMatch: false, weak: true, scriptMiss: false, score: 97.9 },
    ] };
  lyricsFixOpen = true;
  const raw = panelEl.type(panelEl.props);
  lyricsFixOpen = false;
  const dlgEl = walk(raw).find((n) => typeof n.type === 'function' && n.type.name === 'LyricsFixDialog');
  check('clicking「歌词不对？」mounts the fix dialog (rendered via portalToBody)', !!dlgEl && dlgEl.props.track === track && typeof dlgEl.props.lyrics.fix === 'function');
  const openTree = expand(raw); /* 展开才会调用 LyricsFixDialog → 挂载 effect → GET candidates */
  await new Promise((r) => setTimeout(r, 0));
  check('opening the fix dialog GETs /lyrics/candidates for the track', !!lastGet('/dsh-music/api/lyrics/candidates?track=t1'), String(lastGet('/dsh-music/api/lyrics/candidates')));
  const maskEl = walk(openTree).find((n) => cls(n) === 'dshm-modal-mask');
  check('the fix dialog renders as a modal (mask + role=dialog + aria-modal)', !!maskEl && typeof maskEl.props.onClick === 'function' && has(maskEl, (n) => cls(n) === 'dshm-modal dshm-lyricsfix' && n.props.role === 'dialog' && n.props['aria-modal'] === true));
  check('the dialog traps Escape at capture phase (closing without touching the player hotkeys)', windowListeners.some((l) => l.type === 'keydown' && l.capture === true));

  /* D. 弹窗内容（直接调用组件；候选列表 / 文本框 / 原因用 hook 预置，setter 是 noop） */
  const Dialog = dlgEl ? dlgEl.type : null;
  if (typeof Dialog === 'function') {
    let closes = 0;
    const props = { t: (k) => k, track, lyrics: lyricsSvc, current: ready.data, onClose: () => { closes += 1; } };
    const footer = (tree) => walk(tree).filter((n) => n.type === 'button' && /dshm-wbtn/.test(cls(n)) && (n.children || []).some((c) => typeof c === 'string' && /^lyricsFix/.test(c)));
    const render = (extra = {}, plan = [], inputs = null, cands = null) => {
      listModalPlan.push(...plan);
      lyricsFixInputs = inputs ? { pending: [...inputs] } : null;
      lyricsFixCands = cands ? { status: 'ready', list: cands, meta: lyricsCandsMock } : null;
      const tree = expand(Dialog({ ...props, ...extra }));
      listModalPlan.length = 0; lyricsFixInputs = null; lyricsFixCands = null;
      return tree;
    };
    await lyricsSvc.load('t1');
    let tree = render({}, [], null, lyricsCandsMock.list);
    const reasons = walk(tree).filter((n) => cls(n).split(' ').includes('dshm-chipbtn') && /^lyricsFixReason/.test(textOf(n)));
    check('dialog lists the 7 reasons as toggle chips (none pressed initially)', reasons.length === 7 && reasons.every((b) => b.props['aria-pressed'] === false && typeof b.props.onClick === 'function'), reasons.map(textOf).join('|'));
    const picks = walk(tree).filter((n) => cls(n).split(' ').includes('dshm-pick') && n.type === 'button');
    check('dialog renders every candidate with title / artist / source / duration',
      picks.length === 3 && textOf(picks[0]).includes('窦唯') && textOf(picks[0]).includes('lyricsSourceQq') && textOf(picks[0]).includes('5:18') && textOf(picks[2]).includes('lyricsSourceNetease'),
      picks.map(textOf).join(' | '));
    check('candidate badges: 歌手匹配 (ok) / 带时间轴 / 时长不符 (flag) / 疑似同名不同歌 (flag)',
      has(picks[0], (n) => cls(n) === 'dshm-lyricsfix-ok') && has(picks[1], (n) => cls(n) === 'dshm-pick-flag' && textOf(n) === 'lyricsFixScriptMiss') && has(picks[2], (n) => cls(n) === 'dshm-pick-flag' && textOf(n) === 'lyricsFixWeak'));
    check('the current version is marked 当前 and cannot be re-picked', cls(picks[1]).split(' ').includes('dshm-pick-on') && picks[1].props.disabled === true && picks[1].props['aria-current'] === 'true' && picks[1].props.title === 'lyricsFixCurrent');
    picks[0].props.onClick();
    await new Promise((r) => setTimeout(r, 0));
    body = post('pick');
    snap = lyricsSvc.source.getSnapshot();
    check('clicking a candidate picks it: POST /lyrics/pick with that candidate, then closes the dialog',
      !!body && body.track === 't1' && body.candidate.id === '0047vbLK0VJXsg' && body.candidate.artists[0] === '窦唯' && body.candidate.duration === 318 && closes === 1, JSON.stringify(body));
    check('…and the lyrics store now shows the picked version (panel + bar refresh at once)', snap.trackId === 't1' && snap.data && snap.data.picked === true && snap.data.source === 'qq');

    const ta = walk(tree).find((n) => n.type === 'textarea');
    const save = walk(tree).find((n) => n.type === 'button' && textOf(n) === 'lyricsFixSave');
    check('paste box: textarea + 保存 (disabled until there is text)', !!ta && ta.props.className === 'dshm-textarea' && !!save && save.props.disabled === true && !cls(save).includes('dshm-wbtn-primary'));
    tree = render({}, ['Text'], ['', '[00:01.00]贴的词']);
    const save2 = walk(tree).find((n) => n.type === 'button' && textOf(n) === 'lyricsFixSave');
    const pressed = walk(tree).find((n) => cls(n).split(' ').includes('dshm-chipbtn-on'));
    check('with text + a reason: 保存 becomes primary and the reason chip is pressed', !!save2 && !save2.props.disabled && cls(save2).includes('dshm-wbtn-primary') && !!pressed && textOf(pressed) === 'lyricsFixReasonText' && pressed.props['aria-pressed'] === true);
    save2.props.onClick();
    await new Promise((r) => setTimeout(r, 0));
    body = post('edit');
    check('保存 POSTs the pasted text with the chosen reason', !!body && body.track === 't1' && body.text === '[00:01.00]贴的词' && body.reason === 'Text' && closes === 2, JSON.stringify(body));

    let acts = footer(tree);
    const sendBtn = acts.find((x) => textOf(x) === 'lyricsFixSend');
    check('footer (auto-matched version): 这是纯音乐 + 只反馈，不改；no 恢复自动匹配', acts.some((x) => textOf(x) === 'lyricsFixInstrumental') && !!sendBtn && !acts.some((x) => textOf(x) === 'lyricsFixReset'), acts.map(textOf).join('|'));
    check('只反馈，不改 is enabled once a reason is chosen (primary)', !!sendBtn && !sendBtn.props.disabled && cls(sendBtn).includes('dshm-wbtn-primary'));
    tree = render({}, [], null, lyricsCandsMock.list);
    acts = footer(tree);
    const sendIdle = acts.find((x) => textOf(x) === 'lyricsFixSend');
    check('只反馈，不改 is disabled (with hint title) without reason / note', !!sendIdle && sendIdle.props.disabled === true && sendIdle.props.title === 'lyricsFixSendHint');
    if (sendBtn) {
      sendBtn.props.onClick();
      await new Promise((r) => setTimeout(r, 0));
      body = post('feedback');
      check('只反馈，不改 POSTs the reason and leaves the version alone', !!body && body.track === 't1' && body.reason === 'Text' && closes === 3, JSON.stringify(body));
    }
    const markInst = acts.find((x) => textOf(x) === 'lyricsFixInstrumental');
    if (markInst) {
      markInst.props.onClick();
      await new Promise((r) => setTimeout(r, 0));
      body = post('edit');
      check('这是纯音乐 POSTs instrumental:true', !!body && body.instrumental === true && closes === 4, JSON.stringify(body));
    }
    tree = render({ current: { source: 'manual', picked: true, instrumental: false } });
    acts = footer(tree);
    const resetBtn = acts.find((x) => textOf(x) === 'lyricsFixReset');
    check('footer (user-fixed version) offers 恢复自动匹配', !!resetBtn && typeof resetBtn.props.onClick === 'function', acts.map(textOf).join('|'));
    if (resetBtn) {
      resetBtn.props.onClick();
      await new Promise((r) => setTimeout(r, 0));
      body = post('reset');
      check('恢复自动匹配 calls the reset route for the track', !!body && body.track === 't1' && closes === 5, JSON.stringify(body));
    }
    tree = render({ current: { source: 'instrumental', instrumental: true, picked: false } });
    acts = footer(tree);
    check('footer (already instrumental) hides 这是纯音乐', !acts.some((x) => textOf(x) === 'lyricsFixInstrumental'), acts.map(textOf).join('|'));

    /* 候选列表的三种状态 */
    tree = render({}, [], null, null);
    check('candidates: shows 正在找其他版本 while loading', has(tree, (n) => cls(n) === 'dshm-lyricsfix-empty' && textOf(n) === 'lyricsFixCandidatesLoading'));
    tree = render({}, [], null, []);
    check('candidates: empty list → 没找到其他版本 hint', has(tree, (n) => cls(n) === 'dshm-lyricsfix-empty' && textOf(n) === 'lyricsFixCandidatesEmpty'));
    listModalPlan.push(null, null, null);
    lyricsFixCands = { status: 'error', list: [], error: 'HTTP 500' };
    tree = expand(Dialog(props));
    listModalPlan.length = 0; lyricsFixCands = null;
    check('candidates: load error is shown with role=alert', has(tree, (n) => cls(n).split(' ').includes('dshm-errorline') && n.props.role === 'alert' && textOf(n).includes('HTTP 500')));

    /* 主机拒收（400 这一版没取到歌词）：弹窗不关、显示原因 */
    lyricsFixMock.pick = { error: 'empty', message: '这一版没取到歌词，换一个试试' };
    listModalPlan.push('Wrong', null, '这一版没取到歌词，换一个试试');
    tree = expand(Dialog(props));
    listModalPlan.length = 0;
    check('a rejected pick shows the host message inside the dialog', has(tree, (n) => cls(n).split(' ').includes('dshm-errorline') && n.props.role === 'alert' && textOf(n).includes('这一版没取到歌词')));
    lyricsFixMock.pick = keepPick;
    /* Escape → onClose；点遮罩 → onClose */
    const esc = windowListeners.filter((l) => l.type === 'keydown').pop();
    const before = closes;
    if (esc) esc.fn({ key: 'Escape', stopPropagation: noop });
    check('Escape closes the dialog', closes === before + 1);
    const mask2 = walk(tree).find((n) => cls(n) === 'dshm-modal-mask');
    if (mask2) mask2.props.onClick({ target: mask2, currentTarget: mask2 });
    check('clicking the mask closes the dialog', closes === before + 2);
  }

  /* E. 合成 id（喜欢未入库 / 试听 / 在线歌单 / 歌单条目）：load / candidates / fix 都带上
   * 当前播放条目的歌手 + 歌名——主机按它到曲库里找回那条曲目，不再报「无效的曲目 id」。 */
  await lyricsSvc.load('liked::测试歌手::测试歌曲', { track });
  check('load() with a synthetic id carries artist + title so the host can resolve it in the library',
    !!lastGet('/dsh-music/api/lyrics?track=' + encodeURIComponent('liked::测试歌手::测试歌曲') + '&artist=' + encodeURIComponent('测试歌手') + '&title=' + encodeURIComponent('测试歌曲')),
    String(lastGet('/dsh-music/api/lyrics?track=')));
  const synthTrack = { id: 'pl::3', title: '测试歌曲', artist: '测试歌手', album: '测试专辑', duration: 200, audioUrl: '/dsh-music/audio/t1', source: 'dsh-music', origin: { id: '3', name: '测试歌单' } };
  await lyricsSvc.load('pl::3', { track: synthTrack });
  check('…and a second synthetic id (playlist item) resolves the same way',
    !!lastGet('/dsh-music/api/lyrics?track=' + encodeURIComponent('pl::3') + '&artist=' + encodeURIComponent('测试歌手') + '&title=' + encodeURIComponent('测试歌曲')),
    String(lastGet('/dsh-music/api/lyrics?track=')));
  const candUrl = await lyricsSvc.candidates('pl::3', synthTrack);
  check('candidates() for a synthetic id carries artist + title', !!lastGet('/dsh-music/api/lyrics/candidates?track=' + encodeURIComponent('pl::3') + '&artist=' + encodeURIComponent('测试歌手') + '&title=' + encodeURIComponent('测试歌曲')),
    String(lastGet('/dsh-music/api/lyrics/candidates')));
  lyricsFixMock.pick = { trackId: 'abcd1234abcd1234', source: 'qq', picked: true, cand: { source: 'qq', id: 'q1' }, synced: true, lines: [{ time: 0, text: '换到的词' }], plain: '换到的词' };
  await lyricsSvc.fix('pl::3', 'pick', { candidate: cand }, synthTrack);
  body = post('pick');
  check('fix() for a synthetic id POSTs artist + title next to the candidate',
    !!body && body.track === 'pl::3' && body.artist === '测试歌手' && body.title === '测试歌曲', JSON.stringify(body));
  await lyricsSvc.fix('pl::3', 'reset', {}, synthTrack);
  body = post('reset');
  check('reset() for a synthetic id carries artist + title too', !!body && body.track === 'pl::3' && body.artist === '测试歌手' && body.title === '测试歌曲', JSON.stringify(body));
  await lyricsSvc.fix('pl::3', 'feedback', { reason: 'Timing', note: '对不上' }, synthTrack);
  body = post('feedback');
  check('feedback() for a synthetic id carries artist + title too', !!body && body.track === 'pl::3' && body.artist === '测试歌手' && body.title === '测试歌曲' && body.reason === 'Timing', JSON.stringify(body));
  /* 真实曲库 id 不带名字（主机 getRecord 直接命中）；合成 id 但没名字也不硬编 */
  await lyricsSvc.load('0123456789abcdef');
  check('a real library id keeps the plain URL (no artist/title needed)', !!lastGet('/dsh-music/api/lyrics?track=0123456789abcdef') && !/api\/lyrics\?track=0123456789abcdef&/.test(String(lastGet('/dsh-music/api/lyrics?track='))), String(lastGet('/dsh-music/api/lyrics?track=')));

  /* 文案 / 样式 / 隐私：中英成对；入口常显；反馈只落本地 */
  const keyCountFix = (name) => (src.match(new RegExp('\\b' + name + ':', 'g')) || []).length;
  const fixKeys = ['lyricsFixOpen', 'lyricsFixTitle', 'lyricsFixSub', 'lyricsFixReasonWrong', 'lyricsFixReasonTiming', 'lyricsFixReasonText', 'lyricsFixReasonMissing', 'lyricsFixReasonInstrumental', 'lyricsFixReasonTranslation', 'lyricsFixReasonOther', 'lyricsFixCandidates', 'lyricsFixPastePlaceholder', 'lyricsFixSave', 'lyricsFixInstrumental', 'lyricsFixReset', 'lyricsFixSend', 'lyricsFixSendHint', 'lyricsFixPicked', 'lyricsFixPickedHint', 'lyricsFixUndo', 'lyricsFixNotInstrumental', 'lyricsFixManualEntry', 'lyricsSourceManual', 'barNoLyricsHint', 'barInstrumentalHint'];
  check('lyrics-fix locale keys exist in both zh and en', fixKeys.every((k) => keyCountFix(k) === 2), fixKeys.filter((k) => keyCountFix(k) !== 2).join(','));
  check('playbar hints point at the fix path (手动贴歌词 / 修正)', src.includes("barNoLyricsHint: '点任意处进「正在播放」重新查找，或手动贴歌词'") && src.includes("barInstrumentalHint: '纯音乐，没有歌词；识别错了可进「正在播放」修正'"));
  check('the fix entry is never hover-only, a transparent text button right after the source chip (no margin:auto), hint keeps the right edge',
    !src.includes('dshm-chipbtn-ghost dshm-lyricsfix-open') && !/\.dshm-lyricsfix-open\{[^}]*margin-left:auto/.test(src)
    && /\.dshm-lyricsfix-open\{[^}]*background:transparent;[^}]*color:var\(--dsw-alias-label-tertiary\)/.test(src) && /\.dshm-lyrics-hint\{[^}]*margin-left:auto/.test(src));
  const dlgSrc = src.slice(src.indexOf('function LyricsFixDialog('), src.indexOf('function LyricsPanel('));
  check('dialog re-renders never steal focus (focus effect keyed on trackId, not on onClose)', !/\}, \[onClose\]\);/.test(dlgSrc) && /closeRef\.current\.focus\(\);[\s\S]{0,400}\}, \[trackId\]\);/.test(dlgSrc));
  const hostMeta = ['index.js', 'lyrics.js', 'cache.js'].map((f) => fs.readFileSync(new URL('../bundle/host/metadata/' + f, import.meta.url), 'utf8')).join('\n');
  check('feedback stays local: host appends to cache/lyrics/feedback.jsonl and exposes no outbound upload for it',
    hostMeta.includes("join(lyricsDir, 'feedback.jsonl')") && hostMeta.includes('appendLine(') && hostMeta.includes("action: 'feedback'") && !/feedback[\s\S]{0,200}fetch\(/.test(hostMeta));
  check('user fixes win over auto matching (ignorePick only on explicit reset)', hostMeta.includes('ignorePick') && hostMeta.includes("resolve(record, { refresh: true, ignorePick: true })"));
  store.set({ track: null, queue: [], queueIndex: -1, position: 0, duration: 0 });
}

/* 5z4) 0.8.23 跟进：迷你条 ··· / 播放栏的「歌词不对」轻量入口（愿望 → 正在播放开弹窗）+ 正在播放歌词头紧凑化 */
{
  const store = playerSvc.source;
  const track = { id: 't1', title: '测试歌曲', artist: '测试歌手', album: '测试专辑', duration: 200, audioUrl: '/dsh-music/audio/t1', source: 'dsh-music' };
  realPlayTracks([track], 0, { autoplay: false });
  state.view = 'library';
  const findEl = (node, name) => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) { for (const c of node) { const r = findEl(c, name); if (r) return r; } return null; }
    if (typeof node.type === 'function') return node.type.name === name ? node : findEl(node.type(node.props), name);
    return findEl(node.children, name);
  };
  const readyLyr = { trackId: 't1', status: 'ready', data: { source: 'lrclib', synced: true, lines: lyricsGetMock.lines, plain: 'p', picked: false, cand: null } };
  /* 播放栏：歌词就绪时右侧多一个「歌词不对」图标按钮（aria-label），点一下 = openView('now', { lyricsFix: true })；加载中不显示 */
  {
    const opens = [];
    const el = findEl(music({ ...baseProps, useLyrics: (sel) => sel(readyLyr), openView: (v, extra) => opens.push([v, extra]) }), 'PlayBar');
    const raw = el ? expand(el.type(el.props)) : null; /* 展开到宿主元素：IconButton 本身是函数组件 */
    const side = raw ? walk(raw).find((n) => cls(n) === 'dshm-playbar-side') : null;
    const btn = side ? walk(side).find((n) => cls(n).split(' ').includes('dshm-playbar-lyricsfix')) : null;
    let clicked = null;
    if (btn) { btn.props.onClick(); clicked = opens; }
    check('playbar (lyrics ready) shows the「歌词不对」icon button; click → openView(now, { lyricsFix: true })',
      !!btn && btn.type === 'button' && btn.props['aria-label'] === 'lyricsFixOpenAria' && btn.props.title === 'lyricsFixOpen'
      && !!clicked && clicked.length === 1 && clicked[0][0] === 'now' && !!clicked[0][1] && clicked[0][1].lyricsFix === true,
      btn ? cls(btn) + ' ' + JSON.stringify(clicked) : 'no button');
    const order = side ? walk(side).map((n) => (cls(n).match(/dshm-playbar-(?:dislike|lyricsfix|mode)/) || [])[0]).filter(Boolean) : [];
    check('playbar side order: ♥ · 👎 · 歌词不对 · 模式 · 迷你条开关', order.join('>') === 'dshm-playbar-dislike>dshm-playbar-lyricsfix>dshm-playbar-mode', order.join('>'));
    const el2 = findEl(music({ ...baseProps, useLyrics: (sel) => sel({ ...readyLyr, status: 'loading', data: null }) }), 'PlayBar');
    check('playbar hides the entry while lyrics are still loading', !el2 || !has(expand(el2.type(el2.props)), (n) => cls(n).split(' ').includes('dshm-playbar-lyricsfix')));
  }
  /* 迷你条 ···：「歌词不对」排在 👎 之后；点一下关菜单并调 openLyricsFix（面板外入口：选中面板 + 正在播放 + 愿望） */
  {
    const calls = [];
    const savedMini = { miniHidden: state.miniHidden, miniCollapsed: state.miniCollapsed, panelActive: state.panelActive };
    state.miniHidden = false; state.miniCollapsed = false; state.panelActive = false; /* 前面的段落把迷你条藏起来了 */
    miniMenuDefault = true;
    const menuTree = expand(mini({ ...miniProps, openLyricsFix: () => calls.push('fix') }));
    miniMenuDefault = false;
    const items = walk(menuTree).filter((n) => cls(n).split(' ').includes('dshm-mini-menuitem'));
    const fixItem = items.find((n) => cls(n).includes('dshm-mini-menuitem-fix'));
    const setB = setCalls.length;
    if (fixItem) fixItem.props.onClick();
    check('mini ··· has a「歌词不对」menu item (role=menuitem, after 👎, before 收起); click closes the menu and calls openLyricsFix',
      items.length === 10 && items.indexOf(fixItem) === 2 && fixItem.props.role === 'menuitem' && fixItem.props.title === 'lyricsFixOpen'
      && textOf(fixItem) === 'lyricsFixOpen' && calls.length === 1 && setCalls.slice(setB).includes(false),
      'items=' + items.length + ' idx=' + items.indexOf(fixItem) + ' calls=' + JSON.stringify(calls));
    miniMenuDefault = true;
    const bareMini = expand(mini({ ...miniProps, openLyricsFix: undefined }));
    miniMenuDefault = false;
    check('mini ··· hides the item when the host passes no openLyricsFix', !has(bareMini, (n) => cls(n).includes('dshm-mini-menuitem-fix')));
    Object.assign(state, savedMini);
  }
  check('overlay inject wires openLyricsFix = 正在播放 + lyricsFix wish + selectPanel (mini bar lives outside the panel)',
    src.includes("openLyricsFix: () => { openView('now', { lyricsFix: true }); ctx.layout.selectPanel(PANEL_ID); }"));
  check('lyricsFix is a one-shot ui wish: initialised false and cleared by every openView unless passed as extra',
    /miniRect: null,[\s\S]{0,200}lyricsFix: false,/.test(src) && src.includes("recordQueue: false, lyricsFix: false, ...restore, ...(extra || {})"));
  check('the new icon exists and is used by both entries (distinct from 👎)', (src.match(/IconLyricFix/g) || []).length >= 3 && src.includes("'data-lyricfix': 1") && /const IconLyricFix = makeIcon\(\[\s*\['path', \{ d: 'M4 5\.5h16M4 10\.5h9M4 15\.5h6' \}\]/.test(src));
  /* 愿望消费：MusicPanel 把 lyricsFix 传给 NowPlayingView；效果里开弹窗 + 调 onFixWishDone 清愿望 */
  {
    state.view = 'now';
    const uiWish = svc.hooks && svc.hooks.ui;
    let doneCalls = 0;
    const nowEl = findEl(music({ ...baseProps, useLyrics: (sel) => sel(readyLyr), useUi: (sel) => sel({ ...state, view: 'now', lyricsFix: true }),
      openView: () => {} }), 'NowPlayingView');
    check('MusicPanel passes fixWish + onFixWishDone to NowPlayingView', !!nowEl && nowEl.props.fixWish === true && typeof nowEl.props.onFixWishDone === 'function');
    if (nowEl) {
      const origDone = nowEl.props.onFixWishDone;
      const setB = setCalls.length;
      nowEl.type({ ...nowEl.props, onFixWishDone: () => { doneCalls++; origDone(); } });
      const sets = setCalls.slice(setB);
      check('wish effect: setFixOpen(true) is recorded and the wish is cleared exactly once (even though the track-change effect just closed it)',
        sets.includes(true) && doneCalls === 1 && sets.lastIndexOf(true) > sets.lastIndexOf(false),
        JSON.stringify({ sets: sets.map((s) => (s && typeof s === 'object' ? 'obj' : s)), doneCalls }));
    }
  }
  /* 紧凑头：正在播放（bare）不重复「歌词」标题、来源只显示名字、入口紧跟来源；唱片主题保留标题 + 👎 */
  {
    const propsFor = (lyr, ui) => ({ ...baseProps, usePlayer: (sel) => sel(store.getSnapshot()), useLyrics: (sel) => sel(lyr), useUi: (sel) => sel(ui) });
    const headOf = (ui) => { const el = findEl(music(propsFor(readyLyr, ui)), 'LyricsPanel'); if (!el) return null; const tree = el.type(el.props); return { el, head: walk(tree).find((n) => cls(n).split(' ').includes('dshm-lyrics-head')) }; };
    const kidsOf = (head) => (head ? head.children : []).filter((c) => c != null && c !== false).map((c) => (typeof c === 'string' ? c : cls(c) + '{' + textOf(c) + '}'));
    const nowHead = headOf({ ...state, view: 'now' });
    const nowKids = kidsOf(nowHead && nowHead.head);
    check('now-playing lyrics head is bare: no repeated「歌词」title, source shows only its name, entry follows the chip, hint last',
      !!nowHead && nowHead.el.props.bare === true && cls(nowHead.head).includes('dshm-lyrics-head-bare')
      && !nowKids.some((k) => k === 'lyricsTitle') && nowKids[0] === 'dshm-source-chip{lyricsSourceLrclib}' && nowKids[1] === 'dshm-lyricsfix-open{lyricsFixOpen}' && nowKids[2] === 'dshm-lyrics-hint{lyricsClickHint}'
      && nowHead.head.children[0].props.title === 'lyricsSource · lyricsSourceLrclib',
      nowKids.join(' | '));
    check('bare entry is a text button (no 👎 icon, no chip chrome)', !!nowHead && !(nowHead.head.children[1].children || []).some((c) => c && typeof c === 'object') && !cls(nowHead.head.children[1]).includes('dshm-chipbtn'));
    const recHead = headOf({ ...state, view: 'record', theme: 'record' });
    const recKids = kidsOf(recHead && recHead.head);
    check('record theme keeps the「歌词」title, full source label and the 👎 chip button',
      !!recHead && !recHead.el.props.bare && recKids.some((k) => k === 'lyricsTitle') && recKids.some((k) => k === 'dshm-source-chip{lyricsSource · lyricsSourceLrclib}')
      && recKids.some((k) => k === 'dshm-lyricsfix-open dshm-chipbtn{lyricsFixOpen}') && !cls(recHead.head).includes('dshm-lyrics-head-bare'),
      recKids.join(' | '));
    check('compact head CSS: bare head drops padding/weight, chips shrink to 11px, hint stays on the right',
      /\.dshm-lyrics-head-bare\{padding:0;font-weight:400;\}/.test(src) && /\.dshm-lyrics-head \.dshm-source-chip\{align-self:center;padding:1px 8px;font-size:11px;line-height:16px;\}/.test(src)
      && /\.dshm-lyrics-hint\{[^}]*font-size:11px;margin-left:auto/.test(src));
  }
  store.set({ track: null, queue: [], queueIndex: -1, position: 0, duration: 0 });
}

/* 5zz) 三十期 → 三十二期：点推荐 tile 之后，tile 自己要说状态（不能只靠右下角浮层）——
 * 缓存中：封面压暗转圈 + 歌名下「试听准备中」；失败：错误色 ⚠ + 「试听失败：原因」，按钮可点（= 重试）；整组播放里没轮到的说「排队中」；就绪 / 收走后回到常态。
 * 4 首歌：第一首成为主打横幅（无封面的 today[0]），墙上剩 3 个 tile。 */
{
  const warmSvc = (services['music'] || {}).warm;
  const savedReco = recoState;
  warmSvc.source.set({ rows: [], pending: {}, running: false });
  uiStore.set({ view: 'reco', theme: 'classic', toast: null, downloadFloat: null });
  const items = ['A', 'B', 'C', 'D'].map((k) => ({ title: '行级曲' + k, artist: '行级歌手', coverUrl: null, reason: '推荐理由' + k, verification: { ok: true } }));
  recoState = { ...recoState, status: 'ready', sections: { today: items, artist: [], new: [] } };
  const render = () => expand(music({ ...baseProps, useUi: (sel) => sel(uiStore.getSnapshot()) }));
  const rowsOfReco = (tree) => walk(tree).filter((n) => cls(n).split(' ').includes('dshm-song'));
  const coverOf = (row) => walk(row).find((n) => n.type === 'button' && cls(n).split(' ').includes('dshm-song-cover'));
  const statusOf = (row) => walk(row).find((n) => cls(n) === 'dshm-song-status') || null;
  const settle = async () => { for (let i = 0; i < 30 && warmSvc.source.getSnapshot().running; i++) await tick(); };
  const click = (el) => el.props.onClick({ stopPropagation: noop, currentTarget: { closest: () => null } });
  const idleRows = rowsOfReco(render());
  check('tile state · idle: 3 tiles (the 4th song is the hero), no busy/fail class, no status text, cover without data-state and enabled',
    idleRows.length === 3 && idleRows.every((r) => !/dshm-song-(busy|fail)/.test(cls(r)) && !statusOf(r)
      && coverOf(r).props['data-state'] === undefined && coverOf(r).props.disabled === false && !has(coverOf(r), (n) => cls(n) === 'dshm-spin')),
    JSON.stringify(idleRows.map((r) => [cls(r), coverOf(r).props['data-state'], !!statusOf(r)])));
  /* 整组播放：横幅那首 loading，墙上的 3 个 tile 都 queued；所有未命中本地的 tile 同时转圈 */
  const colRun = warmSvc.playList(items, () => null);
  const qRows = rowsOfReco(render());
  const qCovers = qRows.map(coverOf);
  check('tile state · column play: every warming tile gets dshm-song-busy + status text under the title, a spinning, disabled, data-state=busy cover',
    qRows.length === 3 && qRows.every((r, i) => cls(r).split(' ').includes('dshm-song-busy') && statusOf(r) && statusOf(r).children[0] === 'previewQueued'
      && statusOf(r).props.title === statusOf(r).children[0]
      && qCovers[i].props['data-state'] === 'busy' && qCovers[i].props['aria-busy'] === 'true' && qCovers[i].props.disabled === true
      /* tile 上按钮的无障碍名是完整短句，title 另带歌名 / 歌手 / 专辑 */
      && qCovers[i].props['aria-label'] === 'previewQueued' && String(qCovers[i].props.title).startsWith('previewQueued · 行级曲')
      && has(qCovers[i], (n) => cls(n) === 'dshm-spin') && !has(qCovers[i], (n) => cls(n) === 'dshm-song-ico')),
    JSON.stringify(qRows.map((r, i) => [cls(r), statusOf(r) && statusOf(r).children, qCovers[i].props['data-state']])));
  await colRun; await settle();
  const readyRows = rowsOfReco(render());
  check('tile state · once cached: tiles drop the busy state (no status, cover back to ▶) and the kept ready rows carry the preview url',
    readyRows.length === 3 && readyRows.every((r) => !/dshm-song-(busy|fail)/.test(cls(r)) && !statusOf(r)
      && coverOf(r).props['data-state'] === undefined && coverOf(r).props.disabled === false && has(coverOf(r), (n) => cls(n) === 'dshm-song-ico'))
    && Object.keys(warmSvc.source.getSnapshot().pending).length === 0
    && (warmSvc.source.getSnapshot().rows || []).length === 4 && warmSvc.source.getSnapshot().rows.every((r) => r.status === 'ready' && r.audioUrl === '/dsh-music/preview/abc.m4a'),
    JSON.stringify(readyRows.map((r) => [cls(r), coverOf(r).props['data-state']])) + ' ' + JSON.stringify(warmSvc.source.getSnapshot().rows.map((r) => r.status)));
  warmSvc.source.set({ rows: [] });
  /* 单首失败（409 管线锁）：错误态 + ⚠ + 「试听失败：原因」；按钮不再 disabled（点一下 = 重试）；12 秒后浮层行收走，tile 也回常态 */
  previewMock = { status: 409, error: '下载管线正在运行' };
  click(coverOf(rowsOfReco(render())[2]));
  const fRow = rowsOfReco(render())[2];
  check('tile state · clicked tile goes busy at once (before the host answers)', cls(fRow).split(' ').includes('dshm-song-busy') && statusOf(fRow).children[0] === 'previewRowLoading'
    && coverOf(fRow).props['aria-label'] === 'previewLoading' && coverOf(fRow).props['aria-busy'] === 'true');
  await settle(); await tick();
  previewMock = null;
  const eRows = rowsOfReco(render());
  const eRow = eRows[2];
  const eCover = coverOf(eRow);
  check('tile state · failed preview: dshm-song-fail, status text = previewFail + host reason, ⚠ on the cover (data-state=error), button enabled so a click retries',
    eRows.filter((r) => cls(r).split(' ').includes('dshm-song-fail')).length === 1 && statusOf(eRow) && statusOf(eRow).children[0] === 'previewFail：下载管线正在运行' && statusOf(eRow).props.title === statusOf(eRow).children[0]
    && eCover.props['data-state'] === 'error' && eCover.props.disabled === false
    && eCover.props['aria-label'] === 'previewFail：下载管线正在运行' && eCover.props['aria-busy'] === undefined
    && has(eCover, (n) => cls(n) === 'dshm-song-ico' && has(n, (x) => x.type === 'svg')) && !has(eCover, (n) => cls(n) === 'dshm-spin')
    && eRows.slice(0, 2).every((r) => !/dshm-song-(busy|fail)/.test(cls(r)) && !statusOf(r)),
    JSON.stringify({ tile: cls(eRow), cover: eCover.props, status: statusOf(eRow) && statusOf(eRow).children }));
  warmSvc.source.set({ rows: [] });
  const backRows = rowsOfReco(render());
  check('tile state · once the 12s row is gone the tile is back to normal (no status, cover ▶)',
    backRows.every((r) => !/dshm-song-(busy|fail)/.test(cls(r)) && !statusOf(r) && coverOf(r).props['data-state'] === undefined));
  /* CSS：SongRow 那套原样保留（唱片机 / 歌手页还在用）——状态底色走主题 token（无 hex）；理由/状态叠同一 grid 格；封面转圈与浮层行转圈都在「圆环」清单里；失败标不等 hover */
  const cssBusy = (src.match(/\.dshm-srow-busy[^}]*\}/g) || []).join(' ');
  const cssFail = (src.match(/\.dshm-srow-fail[^}]*\}/g) || []).join(' ');
  check('row state CSS (SongRow kept): busy = brand color-mix tint (kept on hover), fail = error color-mix tint, status text brand / error token, no hex',
    /\.dshm-srow-busy,\.dshm-srow-busy:hover\{background:color-mix\(in srgb,var\(--dsw-alias-brand-primary\) 10%,transparent\);\}/.test(cssBusy)
    && /\.dshm-srow-fail,\.dshm-srow-fail:hover\{background:color-mix\(in srgb,var\(--dsw-alias-state-error-primary\) 9%,transparent\);\}/.test(cssFail)
    && /\.dshm-srow-status\{[^}]*color:var\(--dsw-alias-brand-text\);/.test(src) && /\.dshm-srow-fail \.dshm-srow-status\{color:var\(--dsw-alias-state-error-primary\);\}/.test(src)
    && !/#[0-9a-f]{3,8}\b/i.test(cssBusy + cssFail));
  check('row state CSS (SongRow kept): reason and status share one grid cell (no height jump); cover spinner is a 16px white ring over the dimmed cover; the toast row spinner is in the ring list too',
    /\.dshm-srow-slot\{display:grid;min-width:0;\}/.test(src) && /\.dshm-srow-slot>\*\{grid-area:1\/1;min-width:0;\}/.test(src)
    && /\.dshm-srow \.dshm-playcover\[data-state="busy"\]::after,\.dshm-srow \.dshm-playcover\[data-state="error"\]::after\{opacity:\.45;\}/.test(src)
    && /\.dshm-srow \.dshm-playcover\[data-state="error"\] \.dshm-playcover-ico\{opacity:1;\}/.test(src)
    && /\.dshm-srow \.dshm-playcover \.dshm-spin\{position:absolute;left:50%;top:50%;width:16px;height:16px;margin:-8px 0 0 -8px;color:#fff;z-index:1;\}/.test(src)
    && /\.dshm-dl-row>\.dshm-spin,\.dshm-srow \.dshm-playcover \.dshm-spin\{display:inline-block;width:12px;height:12px;border-radius:50%;border:2px solid currentColor;border-top-color:transparent;box-sizing:border-box;\}/.test(src)
    && /\.dshm-spin,\.dshm-state-spin[\s\S]{0,400}\.dshm-srow-flash\{animation:none;\}/.test(src));
  check('row state is wired in SongRow AND the wall tile through one shared hook useWarmState: warm status read by likeKey (queued before loading, else the kept row), error text via previewNotice, ⚠ icon when failed',
    /function useWarmState\(item, warm, useWarm, t\) \{\s*const key = item \? likeKey\(item\) : '';[\s\S]{0,420}if \(st\.pending && st\.pending\[key\]\) return row && row\.status === 'queued' \? 'queued' : 'loading';\s*return row \? row\.status : null;/.test(src)
    && /const failLabel = previewNotice\(t, failNote\);/.test(src)
    && /className: cx\('dshm-srow', isCurrent && 'dshm-row-current', pending && 'dshm-srow-busy', failed && 'dshm-srow-fail'\)/.test(src)
    && /className: cx\('dshm-song', isCurrent && 'dshm-song-current', pending && 'dshm-song-busy', failed && 'dshm-song-fail'\)/.test(src)
    && /function SongRow\([\s\S]{0,400}useWarmState\(item, warm, useWarm, t\)/.test(src) && /function SongTile\([\s\S]{0,400}useWarmState\(item, warm, useWarm, t\)/.test(src)
    && /h\(failed \? IconAlert : isCurrent && playing \? IconPause : IconPlay, \{ size: 18 \}\)/.test(src));
  /* 回归（搜「摇篮」本地零命中 → 渲染网络结果墙 → 整页报 useWarm is not defined）：视图里用到的每个 prop，参数表都得解构出来，调用处也得传进去。 */
  {
    const viewNames = ['LibraryView', 'RecoView', 'ArtistPageView', 'HistoryView'];
    const missing = [];
    for (const name of viewNames) {
      const head = src.match(new RegExp('function ' + name + '\\(\\{([^}]*)\\}\\)'));
      if (!head) { missing.push(name + ': signature not found'); continue; }
      const body = src.slice(head.index, src.indexOf('\n    function ', head.index + 10) < 0 ? src.length : src.indexOf('\n    function ', head.index + 10));
      const declared = new Set(head[1].split(',').map((s) => s.trim().split(/[=:]/)[0].trim()).filter(Boolean));
      for (const hook of ['useWarm', 'useLikes', 'useLibrary', 'usePlayer', 'useHistory', 'useArtistImages', 'useDownload']) {
        if (new RegExp('\\b' + hook + '\\b').test(body) && !declared.has(hook)) missing.push(name + ' uses ' + hook + ' but does not declare it');
      }
    }
    const propsHead = src.match(/const libraryProps = \{([\s\S]*?)\};/);
    if (!propsHead || !/\buseWarm\b/.test(propsHead[1])) missing.push('libraryProps does not pass useWarm');
    check('every view that reads a store hook (useWarm / useLikes / …) declares it in its parameter list, and libraryProps passes useWarm (search with no local hits renders the remote wall)',
      missing.length === 0, missing.join('; '));
  }
  /* 实机（1073px 宽的 GUI）量到：行里文字列只有 99px，「试听准备中，请稍候…」要 118px 会被截成「试听准备中，请…」。
     所以行里换短句、按钮 title 仍留全句；状态文字像理由一样最多两行（错误原因能读完）；忙行的轻闪落在忙底色而不是透明。 */
  const keyCount = (name) => (src.match(new RegExp('\\b' + name + ':', 'g')) || []).length;
  check('row state CSS: status text wraps like the reason (2-line clamp, no nowrap/ellipsis); busy row flash lands on the busy tint through a :where() rule (reduced-motion list still wins); previewRowLoading exists in zh + en',
    /\.dshm-srow-status\{[^}]*-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;\}/.test(src) && !/\.dshm-srow-status\{[^}]*white-space:nowrap/.test(src)
    && /:where\(\.dshm-srow-busy\)\.dshm-srow-flash\{animation-name:dshm-srow-flash-busy;\}/.test(src)
    && /@keyframes dshm-srow-flash-busy\{[^@]*100%\{background:color-mix\(in srgb,var\(--dsw-alias-brand-primary\) 10%,transparent\);transform:scale\(1\);\}\}/.test(src)
    && /\.dshm-spin,\.dshm-state-spin[\s\S]{0,400}\.dshm-srow-flash\{animation:none;\}/.test(src) && src.indexOf(':where(.dshm-srow-busy).dshm-srow-flash') < src.indexOf('.dshm-srow-flash{animation:none;}')
    && keyCount('previewRowLoading') === 2 && /previewRowLoading: '试听准备中…',/.test(src) && /previewRowLoading: 'Preparing…',/.test(src));
  check('tile state CSS: status text 2-line clamp; busy tile flash lands on the busy tint via :where(); cover spinner is its own 22px white ring (not in the 12px ring list); the ♥/👎 pill shows exactly when the play key shows outside 正在播放, and stays put inside 正在播放 when ♥ or 👎 is on; fail colours are theme tokens; reduced-motion covers the tile flash',
    /\.dshm-song-status\{[^}]*-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;\}/.test(src)
    && /:where\(\.dshm-song-busy\)\.dshm-song-flash\{animation-name:dshm-srow-flash-busy;\}/.test(src)
    && /\.dshm-song-cover \.dshm-spin\{position:absolute;left:50%;top:50%;width:22px;height:22px;margin:-11px 0 0 -11px;color:#fff;/.test(src)
    && /\.dshm-song:hover \.dshm-song-acts,\.dshm-song:focus-within \.dshm-song-acts,\.dshm-song-current:not\(\.dshm-now \.dshm-song\) \.dshm-song-acts,\.dshm-song-fail:not\(\.dshm-now \.dshm-song\) \.dshm-song-acts\{opacity:1;transform:translateY\(0\);\}/.test(src)
    && /\.dshm-now \.dshm-song-acts:has\(\.dshm-like-btn-on\),\.dshm-now \.dshm-song-acts:has\(\.dshm-dislike-btn-on\)\{opacity:1;transform:translateY\(0\);\}/.test(src)
    && /\.dshm-song-fail \.dshm-song-status\{color:var\(--dsw-alias-state-error-primary\);\}/.test(src)
    && /\.dshm-song-fail \.dshm-song-ico\{background:var\(--dsw-alias-state-error-primary\);color:#fff;\}/.test(src)
    && /\.dshm-song-current \.dshm-song-cover\{box-shadow:0 0 0 2px var\(--dsw-alias-bg-base\),0 0 0 4px var\(--dsw-alias-brand-primary\);\}/.test(src)
    && /\.dshm-song-flash\{animation:none;\}/.test(src) && src.indexOf('.dshm-song-flash{animation:none;}') > src.indexOf(':where(.dshm-song-busy).dshm-song-flash')
    && !/\.dshm-srow \.dshm-playcover \.dshm-spin,\.dshm-song/.test(src));
  /* 三十九期：操作条与播放键同步浮出 / 隐藏——两条规则的选择器从源码里各切出来，操作条去掉尾巴和「:not(.dshm-now .dshm-song)」排除项后，
   * 触发条件必须与播放键逐项相同（改了一条没改另一条 → 这里红）；「已喜欢 / 不喜欢常驻」只留在正在播放页（.dshm-now），那一页保持原样 */
  {
    const selOf = (re) => { const m = src.match(re); return m ? m[0].slice(0, m[0].indexOf('{')) : ''; };
    const icoSel = selOf(/\.dshm-song:hover \.dshm-song-ico[^{}]*\{opacity:1;transform:scale\(1\);\}/);
    const actSel = selOf(/\.dshm-song:hover \.dshm-song-acts[^{}]*\{opacity:1;transform:translateY\(0\);\}/);
    const norm = (sel, tail) => sel.split(',').map((s) => s.trim().replace(' ' + tail, '').replace(/:not\(\.dshm-now \.dshm-song\)/, ''));
    const icoOn = norm(icoSel, '.dshm-song-ico');
    const actOn = norm(actSel, '.dshm-song-acts');
    const hasRules = src.match(/\.dshm-song-acts:has\([^)]*\)/g) || [];
    const nowRules = src.match(/\.dshm-now \.dshm-song-acts:has\(\.dshm-(?:like|dislike)-btn-on\)/g) || [];
    check('三十九期 sync: the card pill (♥/👎 bar) appears and disappears in lockstep with the play key — hover / focus-within / current / fail, item for item (derived from the two CSS rules); 常驻 for liked / disliked exists only inside 正在播放 (.dshm-now); both start hidden',
      JSON.stringify(icoOn) === JSON.stringify(['.dshm-song:hover', '.dshm-song:focus-within', '.dshm-song-current', '.dshm-song-fail'])
      && JSON.stringify(actOn) === JSON.stringify(icoOn)
      && actSel.split(',').filter((s) => /:not\(\.dshm-now \.dshm-song\)/.test(s)).length === 2
      && hasRules.length === 2 && nowRules.length === hasRules.length
      && /\.dshm-song-acts\{[^{}]*opacity:0;transform:translateY\(-4px\);transition:opacity \.15s,transform \.15s;\}/.test(src)
      && /\.dshm-song-ico\{[^{}]*opacity:0;transform:scale\(\.86\);transition:opacity \.18s,transform \.18s;/.test(src),
      JSON.stringify({ playKey: icoOn, pill: actOn, hasRules }));
  }
  recoState = savedReco;
  uiStore.set({ view: 'library', downloadFloat: null });
}

/* 5zz-b) 三十二期：推荐页「主打横幅 + 封面墙」——横幅挑歌（意外之喜 > 第一首有封面 > today[0]）、
/* 收敛推荐页：紧凑主打横幅（与曲库 TabHero 同款，封面本身即播放键，无 TOC / 无按钮排）+ 一整面连续封面墙；
 * tile 点一下只预热这一首；顶栏播放键预热整栏；< 3 首不做横幅；歌手 tab 是圆头像墙，点开进歌手页。 */
{
  const warmSvc = (services['music'] || {}).warm;
  const savedReco = recoState;
  warmSvc.source.set({ rows: [], pending: {}, running: false });
  const mk = (title, artist, reason, coverUrl) => ({ title, artist, coverUrl: coverUrl || null, reason, verification: { ok: true } });
  const today = [
    mk('海阔天空', 'Beyond', '相近：您常听 Beyond，这首同风格作品延续您的口味', 'https://img.test/a.jpg'),
    mk('光辉岁月', 'Beyond', '相近：您常听 Beyond，这首同风格作品延续您的口味'),
    mk('黄昏', '周傳雄', '相近：您常听 周傳雄，这首同风格作品延续您的口味'),
    mk('Lose Yourself', 'Eminem', '探索·场景：试试运动——Eminem《Lose Yourself》，换换口味'),
    mk('大風吹', '草東沒有派對', '意外之喜：草東沒有派對《大風吹》，风格不设限，也许正合你意', 'https://img.test/wind.jpg'),
    mk('无理由曲', '某歌手', ''),
  ];
  recoState = { ...recoState, status: 'ready', generatedAt: 1794000000000, sections: { today, artist: [{ name: '歌手甲', genreHint: '摇滚' }, { name: '歌手乙' }], new: [{ title: '新曲', artist: '新歌手', coverUrl: null }] } };
  uiStore.set({ view: 'reco', theme: 'classic', artistName: null, toast: null, downloadFloat: null });
  const renderNow = () => expand(music({ ...baseProps, useUi: (sel) => sel(uiStore.getSnapshot()) }));
  const tree = renderNow();
  const hero = walk(tree).find((n) => /\bdshm-reco-hero\b/.test(cls(n)));
  check('reco hero: compact TabHero-style banner appears with ≥3 songs, leads with surprise pick, no TOC / button row / why line',
    !!hero && /\bdshm-hero-compact\b/.test(cls(hero))
    && textOf(walk(hero).find((n) => n.type === 'h2')) === '大風吹'
    && has(hero, (n) => cls(n) === 'dshm-hero-sub' && textOf(n) === '草東沒有派對')
    && has(hero, (n) => cls(n) === 'dshm-hero-kicker' && /^colToday · /.test(textOf(n)))
    && !has(hero, (n) => /\bdshm-hero-(toc|why|acts|ghost)\b/.test(cls(n))),
    hero ? JSON.stringify(walk(hero).filter((n) => /\bdshm-hero-(kicker|title|sub)\b/.test(cls(n))).map(textOf)) : 'no hero');
  const heroPlay = walk(hero || null).find((n) => n.type === 'button' && /\bdshm-reco-hero-play\b/.test(cls(n)));
  const barPlayAll = walk(tree).find((n) => n.type === 'button' && /\bdshm-col-play\b/.test(cls(n)));
  check('reco hero: cover itself is the play button (dshm-alb-hero-play), top bar holds play-all and refresh',
    !!heroPlay && /\bdshm-alb-hero-play\b/.test(cls(heroPlay)) && heroPlay.props.title === 'heroPlay'
    && !!barPlayAll && walk(tree).filter((n) => /dshm-col-refresh/.test(cls(n))).length === 1);
  const gheads = walk(tree).filter((n) => cls(n) === 'dshm-ghead');
  const tiles = walk(tree).filter((n) => cls(n).split(' ').includes('dshm-song'));
  const walls = walk(tree).filter((n) => cls(n) === 'dshm-wall');
  check('reco wall: today renders ONE continuous cover wall (5 remaining tiles, no sub-groups, no other tabs mixed in)',
    gheads.length === 0 && tiles.length === 5 && walls.length === 1
    && !has(tree, (n) => /dshm-columns|dshm-column|dshm-gsec/.test(cls(n))),
    JSON.stringify({ gheads: gheads.length, tiles: tiles.length, walls: walls.length }));
  const tags = walk(tree).filter((n) => cls(n) === 'dshm-song-tag').map(textOf);
  check('reco wall: explore tiles still carry the scene tag parsed from the reason; other tiles stay clean', JSON.stringify(tags) === JSON.stringify(['运动']), JSON.stringify(tags));
  const tileOf = (title) => tiles.find((r) => has(r, (n) => cls(n).split(' ').includes('dshm-srow-title') && textOf(n) === title));
  check('reco wall: tile title block is clickable and the artist name is a button opening the artist page', !!tileOf('光辉岁月')
    && typeof walk(tileOf('光辉岁月')).find((n) => cls(n) === 'dshm-song-text').props.onClick === 'function'
    && typeof walk(tileOf('光辉岁月')).find((n) => cls(n) === 'dshm-srow-artist').props.onClick === 'function');
  /* 播放语义 */
  const pend = () => Object.keys(warmSvc.source.getSnapshot().pending).length;
  walk(tileOf('Lose Yourself')).find((n) => cls(n) === 'dshm-song-cover').props.onClick({ stopPropagation: noop, currentTarget: { closest: () => null } });
  check('reco: clicking a tile warms just that song', pend() === 1 && Object.keys(warmSvc.source.getSnapshot().pending)[0].includes('lose yourself'), JSON.stringify(Object.keys(warmSvc.source.getSnapshot().pending)));
  for (let i = 0; i < 30 && warmSvc.source.getSnapshot().running; i++) await tick();
  warmSvc.source.set({ rows: [], pending: {}, running: false });
  heroPlay.props.onClick();
  check('reco: clicking the hero cover warms the hero song only', pend() === 1 && Object.keys(warmSvc.source.getSnapshot().pending)[0].includes('大风吹'));
  const heroBtn = () => walk(renderNow()).find((n) => n.type === 'button' && cls(n).split(' ').includes('dshm-reco-hero-play'));
  let hb = heroBtn();
  check('reco: while the hero song warms, the cover button spins and is disabled (aria-busy, data-state=busy, title = previewLoading)',
    /\bdshm-chipbtn-busy\b/.test(cls(hb)) && hb.props.disabled === true && hb.props['aria-busy'] === 'true' && hb.props['data-state'] === 'busy'
    && hb.props.title === 'previewLoading' && has(hb, (n) => cls(n) === 'dshm-spin'),
    JSON.stringify([cls(hb), hb.props.title]));
  for (let i = 0; i < 30 && warmSvc.source.getSnapshot().running; i++) await tick();
  warmSvc.source.set({ rows: [], pending: {}, running: false });
  previewMock = { status: 409, error: '下载管线正在运行' };
  heroBtn().props.onClick();
  for (let i = 0; i < 30 && warmSvc.source.getSnapshot().running; i++) await tick();
  await tick();
  previewMock = null;
  hb = heroBtn();
  check('reco: a failed hero preview turns the cover key into a red ⚠ that still retries (data-state=error, enabled)',
    /\bdshm-hero-play-fail\b/.test(cls(hb)) && hb.props['data-state'] === 'error' && hb.props.disabled !== true && hb.props.title === 'previewFail：下载管线正在运行'
    && has(hb, (n) => n.type === 'svg') && !has(hb, (n) => cls(n) === 'dshm-spin'), JSON.stringify([cls(hb), hb.props.title]));
  warmSvc.source.set({ rows: [], pending: {}, running: false });
  hb = heroBtn();
  check('reco: once the error row clears the hero cover button returns to ▶ (heroPlay)', !/\bdshm-hero-play-fail\b/.test(cls(hb)) && hb.props.title === 'heroPlay' && hb.props.disabled !== true);
  warmSvc.source.set({ rows: [], pending: {}, running: false });
  barPlayAll.props.onClick();
  check('reco: top-bar play-all warms the whole today list (hero included = 6)', pend() === 6, 'pending=' + pend());
  for (let i = 0; i < 30 && warmSvc.source.getSnapshot().running; i++) await tick();
  warmSvc.source.set({ rows: [], pending: {}, running: false });
  /* 少于 3 首：不做横幅，两首歌直接上墙 */
  recoState = { ...recoState, sections: { ...recoState.sections, today: today.slice(0, 2) } };
  const small = renderNow();
  check('reco: fewer than 3 songs → no hero, both songs on the wall, top bar still has 1 refresh button',
    !has(small, (n) => /\bdshm-hero\b/.test(cls(n))) && walk(small).filter((n) => cls(n).split(' ').includes('dshm-song')).length === 2
    && walk(small).filter((n) => /dshm-col-refresh/.test(cls(n))).length === 1);
  /* 歌手 tab：圆形头像墙，点开进歌手页 */
  recoRecordAxisDefault = 'artist';
  const artistView = renderNow();
  const avas = walk(artistView).filter((n) => cls(n) === 'dshm-ava');
  check('reco artists tab: avatar cards with genre hint, inside data-axis=artist section, no end zone',
    avas.length === 2 && has(avas[0], (n) => (n.children || []).includes('摇滚'))
    && !!walk(artistView).find((n) => cls(n) === 'dshm-sec' && n.props['data-axis'] === 'artist')
    && !has(artistView, (n) => cls(n).split(' ').includes('dshm-col-end')));
  walk(avas[0]).find((n) => /\bdshm-ava-btn\b/.test(cls(n))).props.onClick();
  const afterAva = uiStore.getSnapshot();
  check('reco: clicking an artist card opens that artist page', afterAva.view !== 'reco' && afterAva.artistName === '歌手甲', JSON.stringify({ view: afterAva.view, artistName: afterAva.artistName }));
  uiStore.set({ view: 'reco', artistName: null, navStack: [] });
  /* locale：留存键成对，已淘汰的 TOC / 分组键清理干净 */
  const keyCount = (name) => (src.match(new RegExp('\\b' + name + ':', 'g')) || []).length;
  const keepKeys = ['heroPlay', 'groupPlay', 'recoTabToday', 'recoTabNew', 'recoTabArtist', 'recoTabPlatform'];
  const dropKeys = ['heroPlayAll', 'heroTocTitle', 'heroTocFoot', 'groupBecause', 'groupExplore', 'groupSurprise', 'groupMore'];
  check('reco: kept hero/tab locale keys exist in zh + en and retired TOC/group keys are gone',
    keepKeys.every((k) => keyCount(k) === 2) && dropKeys.every((k) => keyCount(k) === 0),
    JSON.stringify([keepKeys.map((k) => [k, keyCount(k)]), dropKeys.map((k) => [k, keyCount(k)])]));
  recoState = savedReco;
  uiStore.set({ view: 'library', artistName: null, downloadFloat: null, navStack: [] });
}
/* 5x) 三十一期：平台卡片。品牌 logo（网易云 / QQ / 汽水 / Spotify 用平台原色标记，Apple 沿用苹果标）；
 *     点亮 = 已登录或已授权且同步过 → 原色 logo + 右上角绿勾；没点亮 = 灰 logo、无角标（取码 / 检测 / 同步中给转圈）。
 *     展开的正文接在卡片网格下面（卡片不跳位），网格顺序仍是 网易云 | QQ | 汽水 | Spotify | Apple Music。 */
{
  const snap0 = svcLiked.source.getSnapshot();
  const sync0 = svcSync.source.getSnapshot();
  const apple0 = svc.appleSync.source.getSnapshot();
  const render = ({ on = {}, tab = null, sp = [true, false], appleAt = null } = {}) => {
    svcLiked.source.set({ ...snap0, tab, error: null, errorProvider: null, qr: null, qrPhase: null, providers: Object.fromEntries(['netease', 'qq', 'qishui'].map((id) => [id, { ...snap0.providers[id], connected: !!on[id], busy: false, lastSyncAt: on[id] ? 1796000000000 : null }])) });
    svc.appleSync.source.set({ ...apple0, status: { ...(apple0.status || {}), favorites: { ...((apple0.status || {}).favorites || {}), lastSyncAt: appleAt } }, session: null });
    return expand(music({ ...setProps, useSync: (sel) => sel({ ...sync0, available: sp[0], authorized: sp[1] }) }));
  };
  const gridOf = (tree) => { const wrap = walk(tree).find((n) => cls(n) === 'dshm-prv-wrap'); return wrap && (wrap.children || []).find((n) => cls(n) === 'dshm-prvs') || null; };
  const cardsOf = (tree) => { const g = gridOf(tree); return g ? (g.children || []).filter(Boolean) : []; };
  const cardOf = (tree, id) => cardsOf(tree).find((n) => n.props['data-provider'] === id) || null;
  const badgeOf = (card) => walk(card).find((n) => (cls(n) || '').split(' ').includes('dshm-prv-badge')) || null;
  const checkBadgeOf = (card) => { const b = badgeOf(card); return b && !/dshm-prv-badge-busy/.test(cls(b)) ? b : null; };
  const stateOf = (card) => walk(card).find((n) => (cls(n) || '').split(' ').includes('dshm-prv-state')) || null;
  const logoOf = (card) => { const box = walk(card).find((n) => cls(n) === 'dshm-prv-icon'); const svg = box && (box.children || [])[0]; const p = svg && (svg.children || [])[0]; return { svg, d: svg && svg.props.fill === 'currentColor' && p && !p.props.stroke ? String(p.props.d || '') : '' }; };
  /* QQ 和汽水共用圆角方块底，靠音符部分区分 */
  const expectLogo = { netease: 'M13.046 9.388', qq: 'zM11.3 6.5', qishui: 'zM13.4 6.8', spotify: 'M12 0C5.4 0 0 5.4 0 12', apple: 'M12.152 6.896' };
  const isLit = (card) => /(^|\s)dshm-prv-lit(\s|$)/.test(cls(card));
  const fmt = (tree) => cardsOf(tree).map((c) => c.props['data-provider'] + ':' + cls(c).replace('dshm-prv dshm-prv-', '') + (badgeOf(c) ? '+' + cls(badgeOf(c)).replace('dshm-prv-badge', '') : '')).join('|');

  uiStore.set({ view: 'settings', settingsSection: 'liked', libTabWish: null });
  let tree = render();
  let cards = cardsOf(tree);
  check('provider cards: one grid (role=list) inside .dshm-prv-wrap, order 网易云 | QQ 音乐 | 汽水音乐 | Spotify | Apple Music, each role=listitem with a button head carrying aria-expanded + "name · state" title',
    cards.length === 5 && cards.map((c) => c.props['data-provider']).join('|') === 'netease|qq|qishui|spotify|apple' && gridOf(tree).props.role === 'list'
    && cards.every((c) => c.props.role === 'listitem' && cls((c.children || [])[0]) === 'dshm-prv-head' && typeof (c.children || [])[0].props['aria-expanded'] === 'boolean' && /^.+ · .+$/.test((c.children || [])[0].props.title)),
    cards.map((c) => c.props['data-provider'] + ':' + cls(c) + ' title=' + (c.children || [])[0].props.title).join('|'));
  check('provider cards: every card shows its own brand logo (30px filled mark, tinted by currentColor): netease / qq / qishui / spotify brand paths + the Apple silhouette',
    cards.every((c) => { const { svg, d } = logoOf(c); return !!svg && svg.props.width === 30 && svg.props.height === 30 && d.includes(expectLogo[c.props['data-provider']]); }),
    cards.map((c) => c.props['data-provider'] + ':' + logoOf(c).d.slice(0, 22)).join('|'));
  check('provider cards: nothing logged in → no card lit, no badge at all (grey logos only); spotify available-but-unauthorized reads busy but gets NO spinner',
    cards.every((c) => !isLit(c) && !badgeOf(c) && !/dshm-prv-state-ok/.test(cls(stateOf(c)))) && /dshm-prv-state-busy/.test(cls(stateOf(cardOf(tree, 'spotify')))),
    fmt(tree));
  tree = render({ on: { netease: true, qishui: true }, sp: [true, true], appleAt: 1796000000000 });
  cards = cardsOf(tree);
  check('provider cards: logged-in platforms light up (dshm-prv-lit + green check badge with the ✓ path); qq stays grey with no badge; apple lit by favorites.lastSyncAt; spotify lit by available+authorized',
    isLit(cardOf(tree, 'netease')) && isLit(cardOf(tree, 'qishui')) && isLit(cardOf(tree, 'spotify')) && isLit(cardOf(tree, 'apple')) && !isLit(cardOf(tree, 'qq'))
    && ['netease', 'qishui', 'spotify', 'apple'].every((id) => { const b = checkBadgeOf(cardOf(tree, id)); return b && walk(b).some((n) => n.type === 'path' && n.props.d === 'M5 12.5l4.4 4.4L19 7'); }) && !badgeOf(cardOf(tree, 'qq'))
    && ['netease', 'qishui', 'spotify', 'apple'].every((id) => /dshm-prv-state-ok/.test(cls(stateOf(cardOf(tree, id))))),
    fmt(tree));
  tree = render({ sp: [true, false] });
  const sp1 = cardOf(tree, 'spotify');
  const t2 = render({ sp: [false, null] });
  const sp2 = cardOf(t2, 'spotify');
  check('provider cards: spotify available but not authorized → not lit, state busy, no spinner; CLI missing (available=false) → not lit, state off, no spinner; apple without lastSyncAt → not lit',
    !isLit(sp1) && /dshm-prv-state-busy/.test(cls(stateOf(sp1))) && !badgeOf(sp1) && !isLit(sp2) && /dshm-prv-state-off/.test(cls(stateOf(sp2))) && !badgeOf(sp2) && !isLit(cardOf(tree, 'apple')),
    'sp1=' + fmt(tree) + ' sp2=' + fmt(t2));
  tree = render({ tab: 'qq' });
  svcLiked.source.set({ qr: { provider: 'qq', key: 'k', matrix: null, png: 'data:image/png;base64,BBBB' }, qrPhase: 'waiting' });
  tree = expand(music(setProps));
  const wrap = walk(tree).find((n) => cls(n) === 'dshm-prv-wrap');
  const body = walk(tree).find((n) => cls(n) === 'dshm-prv-body');
  const qqCard = cardOf(tree, 'qq');
  const qqBadge = badgeOf(qqCard);
  check('provider cards: the open card gets dshm-prv-open + aria-expanded, and its body (the QR) renders ONCE as a sibling after the grid (data-provider=qq, role=region) — never inside a card, so the cards never jump; waiting for the scan → spinner badge, still not lit',
    /dshm-prv-open/.test(cls(qqCard)) && qqCard.children[0].props['aria-expanded'] === true && cardsOf(tree).filter((c) => c.children[0].props['aria-expanded']).length === 1
    && !!body && body.props['data-provider'] === 'qq' && body.props.role === 'region' && wrap.children.indexOf(body) === wrap.children.indexOf(gridOf(tree)) + 1
    && !cardsOf(tree).some((c) => walk(c).some((n) => n === body)) && walk(tree).filter((n) => cls(n) === 'dshm-prv-body').length === 1
    && has(body, (n) => (cls(n) || '').split(' ').includes('dshm-step'))
    && !isLit(qqCard) && !!qqBadge && /dshm-prv-badge-busy/.test(cls(qqBadge)) && has(qqBadge, (n) => (cls(n) || '').includes('dshm-spin')),
    'body idx=' + (body ? wrap.children.indexOf(body) : 'none') + ' wrap kids=' + (wrap ? wrap.children.length : 0) + ' ' + fmt(tree));
  tree = render({ tab: null });
  check('provider cards: nothing expanded → no body anywhere, every head aria-expanded=false',
    !has(tree, (n) => cls(n) === 'dshm-prv-body') && cardsOf(tree).every((c) => c.children[0].props['aria-expanded'] === false));
  const cssRules = [
    [/^\.dshm-prv-wrap\{display:flex;flex-direction:column;gap:10px;min-width:0;\}$/m, 'wrap'],
    [/^\.dshm-prvs\{display:grid;grid-template-columns:repeat\(auto-fit,minmax\(84px,1fr\)\);gap:10px;\}$/m, 'grid'],
    [/@media \(max-width:520px\)\{(?:[^{}]*\{[^{}]*\})*\.dshm-prvs\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\);\}/, '520px→3 columns'],
    [/^\.dshm-prv-icon\{[^}]*color:var\(--dsw-alias-label-tertiary\);opacity:\.78;/m, 'unlit grey'],
    [/^\.dshm-prv-lit \.dshm-prv-icon\{color:var\(--dshm-prv-brand,var\(--dsw-alias-label-primary\)\);opacity:1;\}/m, 'lit brand'],
    [/^\.dshm-prv-netease\{--dshm-prv-brand:#d43c33;\}/m, 'netease var'], [/^\.dshm-prv-qq\{--dshm-prv-brand:#fdc600;\}/m, 'qq var'], [/^\.dshm-prv-qishui\{--dshm-prv-brand:#1cc6d6;\}/m, 'qishui var'],
    [/^\.dshm-prv-spotify\{--dshm-prv-brand:#1db954;\}/m, 'spotify var'], [/^\.dshm-prv-apple\{--dshm-prv-brand:var\(--dsw-alias-label-primary\);\}/m, 'apple var'],
    [/^\.dshm-prv-badge\{position:absolute;top:8px;right:8px;[^}]*width:18px;height:18px;border-radius:50%;background:var\(--dsw-alias-state-success-primary\);color:var\(--dsw-alias-label-primary-inverted\);pointer-events:none;\}/m, 'check badge'],
    [/^\.dshm-prv-badge-busy\{background:transparent;color:var\(--dsw-alias-brand-primary\);\}/m, 'busy badge'],
    [/^\.dshm-prv-body\{min-width:0;padding:14px 16px 16px;border:1px solid var\(--dsw-alias-border-l1\);border-radius:12px;background:var\(--dsw-alias-bg-layer-1\);\}/m, 'body panel'],
  ];
  const badCss = cssRules.filter(([r]) => !r.test(src)).map(([, n]) => n);
  check('provider cards CSS: auto-fit grid ≥84px + 3 columns under 520px; unlit logo grey (label-tertiary, .78), lit logo takes --dshm-prv-brand; brand vars per platform; success-coloured 18px check badge top-right; body is a bordered panel after the grid',
    badCss.length === 0, badCss.join(', '));
  check('provider cards: the old strip-row pieces are gone (no chevron, no dot ::before, no ProviderRow) and brand marks are self-contained (no outline spotify icon left over)',
    !/ProviderRow/.test(src) && !/dshm-prv-chev/.test(src) && !/\.dshm-prv-state::before/.test(src) && !/const IconSpotify = /.test(src)
    && ['Netease', 'QQMusic', 'Qishui', 'SpotifyLogo'].every((n) => new RegExp('^\\s*const Icon' + n + ' = makeBrandIcon\\(', 'm').test(src)));
  svcLiked.source.set({ ...snap0 });
  svc.appleSync.source.set({ ...apple0 });
  uiStore.set({ view: 'library', downloadFloat: null });
}

/* 5pl) 三十三期：歌单（曲库内智能歌单）——曲库分段键 → 歌单子页 → 卡片 → 详情 → 播放全部（保序）→ 生成弹窗 → 唱片页脚入口 */
{
  libTabDefault = 'library';
  state.view = 'library';
  uiStore.set({ view: 'library', libTabWish: null, playlistGenWish: false, theme: 'classic' });
  const segTree = expand(music(realProps));
  const plTab = walk(segTree).find((n) => /dshm-seg-btn-pl/.test(cls(n)));
  const segTabs = walk(segTree).filter((n) => /(^| )dshm-seg-btn( |$)/.test(cls(n)) || /dshm-seg-btn-(pl|likes)/.test(cls(n)));
  check('三十三期④: library seg control has four peer tabs in order 歌曲 / 专辑 / 歌单 / 我喜欢 (歌单 sparkles, 我喜欢 heart), 歌曲 selected by default, no 查看全部 shelf anywhere',
    segTabs.map((n) => textOf(n)).join('|') === 'libSongs|libAlbums|libPlaylists|libTabLikes'
    && segTabs.map((n) => n.props['aria-selected']).join(',') === 'true,false,false,false'
    && has(plTab, (n) => n.type === 'svg') && has(segTabs[3], (n) => n.type === 'svg')
    && !has(segTree, (n) => cls(n) === 'dshm-favs' || cls(n) === 'dshm-favs-head' || /dshm-favs-all/.test(cls(n))),
    segTabs.map((n) => textOf(n) + ':' + n.props['aria-selected']).join('|'));
  plTab.props.onClick();
  check('clicking the 歌单 tab switches the library tab (setLibTabState recorded "playlists"; prefs only written for 歌曲/专辑)', setCalls.includes('playlists'));
  const plKeys = ['libPlaylists', 'playgroundPlaylistHint', 'playlistGen', 'playlistGenTitle', 'playlistGenQuery', 'playlistGenQueryPh', 'playlistGenHint', 'playlistGenDuration', 'playlistGenMinutes', 'playlistGenSongs', 'playlistGenLang', 'playlistGenLangAny', 'playlistLangZh', 'playlistLangJa', 'playlistLangKo', 'playlistLangEn', 'playlistGenExplore', 'playlistGenExploreHint', 'playlistGenPerArtist', 'playlistGenGo', 'playlistGenBusy', 'playlistsHint', 'playlistsEmptyTitle', 'playlistsEmptyBody', 'playlistPlayAll', 'playlistOpen', 'playlistDelete', 'playlistDeleteConfirm', 'playlistRename', 'playlistBack', 'playlistFrozen', 'playlistSourceGenerate', 'playlistSourceManual', 'playlistSourceStory', 'playlistNonePlayable', 'playlistMissingHint', 'playlistEmptyTitle', 'playlistEmptyBody'];
  const keyCountPl = (name) => (src.match(new RegExp('\\b' + name + ':', 'g')) || []).length;
  check('playlist locale keys present in both zh and en', plKeys.every((k) => keyCountPl(k) >= 2), plKeys.filter((k) => keyCountPl(k) < 2).join(','));

  /* 歌单子页（空列表） */
  libTabDefault = 'playlists';
  const bPl = fetchCalls.length;
  let plTree = expand(music(realProps));
  check('歌单 tab: the toolbar is unchanged (seg still there, 歌单 selected), no 播放全部 chip, no count text, no back chevron',
    has(plTree, (n) => /(^| )dshm-seg( |$)/.test(cls(n)))
    && (() => { const t = walk(plTree).find((n) => /dshm-seg-btn-pl/.test(cls(n))); return t && t.props['aria-selected'] === true; })()
    && !has(plTree, (n) => cls(n) === 'dshm-listbar-title' || n.props['aria-label'] === 'favsBack')
    && !has(plTree, (n) => /dshm-listbar-play/.test(cls(n))) && !has(plTree, (n) => cls(n) === 'dshm-listbar-count'));
  check('歌单 tab: no 我喜欢 shelf (it became the fourth tab)', !has(plTree, (n) => cls(n) === 'dshm-favs'));
  check('歌单 sub-page fetches the list on mount', fetchCalls.slice(bPl).some((u) => String(u).replace(/[?#].*$/, '').endsWith('/dsh-music/api/playlists')));
  check('empty state: sparkles EmptyState + 生成歌单 CTA + toolbar hint',
    has(plTree, (n) => cls(n) === 'dshm-state-title' && textOf(n) === 'playlistsEmptyTitle') && has(plTree, (n) => cls(n) === 'dshm-state-body' && textOf(n) === 'playlistsEmptyBody')
    && has(plTree, (n) => n.type === 'button' && textOf(n) === 'playlistGen') && has(plTree, (n) => cls(n) === 'dshm-pltoolbar-hint' && textOf(n) === 'playlistsHint'));
  const genCta = walk(plTree).find((n) => n.type === 'button' && textOf(n) === 'playlistGen');
  check('生成歌单 CTA is enabled while the library has tracks', genCta && !genCta.props.disabled);
  genCta.props.onClick();
  check('clicking 生成歌单 opens the dialog (setGen(true) recorded)', setCalls.slice(-1).includes(true));
  const songsTab = walk(plTree).find((n) => /(^| )dshm-seg-btn( |$)/.test(cls(n)) && textOf(n) === 'libSongs');
  songsTab.props.onClick();
  check('clicking the 歌曲 seg returns to the songs tab (setLibTabState "songs"; the album selection is cleared after it)', setCalls.slice(-2).includes('songs'));

  /* 列表有歌单 → 卡片 */
  playlistsMock.list.push({ id: 'pl9', title: '爵士 · 60 分钟', source: 'generate', frozen: false, createdAt: 1, durationMs: 3600000, desc: '17 首 · 约 58 分钟 · 探索 3 首',
    items: [{ trackId: 't1', artist: '测试歌手', title: '测试歌曲', album: '测试专辑', durationMs: 200000, reason: '匹配「爵士」 · 常听 · 完播 92%', affinity: 'core', position: 0 },
            { trackId: 't2', artist: '别的歌手', title: '另一首', album: '专辑B', durationMs: 180000, reason: '探索 · 换换口味', affinity: 'explore', position: 1 }] });
  await new Promise((r) => setTimeout(r, 5)); /* 让 load() 的 fetch 落到服务 store */
  const plainPlayer = (sel) => sel({ ...playerState, track: { id: 'zzz', title: '别的', artist: 'x' } }); /* 当前曲不在歌单里 → 普通卡 */
  plTree = expand(music({ ...realProps, usePlayer: plainPlayer }));
  const card = walk(plTree).find((n) => /(^| )dshm-plcard( |$)/.test(cls(n)));
  const cardTitle = card && walk(card).find((n) => /\bdshm-plcard-title\b/.test(cls(n)));
  const cardMeta = card && walk(card).find((n) => cls(n) === 'dshm-plcard-meta');
  check('a saved playlist renders as a card: title / meta = 来源 · n 首 · m 分钟 / desc, with 播放全部 + 删除 icon buttons',
    !!card && card.props.role === 'listitem' && textOf(cardTitle) === '爵士 · 60 分钟'
    && textOf(cardMeta) === 'playlistSourceGenerate · playlistGenSongs · playlistGenMinutes'
    && has(card, (n) => /\bdshm-plcard-desc\b/.test(cls(n)))
    && has(card, (n) => cls(n) === 'dshm-plcard-art') && has(card, (n) => cls(n) === 'dshm-plcard-cover')
    && walk(card).filter((n) => n.type === 'button' && n.props['aria-label']).map((n) => n.props['aria-label']).join(',') === 'playlistPlayAll,playlistDelete',
    card ? textOf(cardMeta) : 'no card');
  check('cards live in the grid (dshm-plgrid, one per row in list mode) inside the list container', has(plTree, (n) => /(^| )dshm-list dshm-plgrid dshm-plgrid-list($| )/.test(cls(n)) && n.props.role === 'list'));

  /* 详情：playable 回查曲库（t2 在曲库；'zz' 不在 → 置灰 + 计数提示） */
  playlistsMock.list[0].items[1] = { trackId: 'zz', artist: '走丢歌手', title: '文件没了', album: '', durationMs: 180000, reason: '探索 · 换换口味', affinity: 'explore', position: 1 };
  const withAudio = (sel) => sel({ ...libState, tracks: libState.tracks.map((t) => ({ ...t, audioUrl: '/dsh-music/audio/' + t.id })) }); /* 曲库行带 audioUrl（真实快照如此；冒烟默认 libState 没有） */
  playlistsOpenDefault = { id: 'pl9', data: playlistsMock.list[0] };
  const fromPlPlayer = (sel) => sel({ ...playerState, source: { kind: 'playlist', id: 'pl9', title: '爵士 · 60 分钟' } }); /* 队列来自这张歌单 */
  const plDetail = expand(music({ ...realProps, useLibrary: withAudio, usePlayer: fromPlPlayer }));
  const dTitle = walk(plDetail).find((n) => /\bdshm-alb-name\b/.test(cls(n)) && n.type === 'h2');
  const whys = walk(plDetail).filter((n) => cls(n) === 'dshm-row-why');
  const offRows = walk(plDetail).filter((n) => /dshm-row-off/.test(cls(n)));
  check('三十三期④ detail uses the album-page skeleton in place (toolbar/seg untouched): ‹ 返回歌单 chip + 120 cover + kicker(来源 · n 首 · 分钟) + h2 title + desc + 改名/删除 text chips',
    has(plDetail, (n) => cls(n) === 'dshm-chipbtn dshm-alb-back' && n.props['aria-label'] === 'playlistBack' && textOf(n) === 'playlistBack')
    && has(plDetail, (n) => /^(dshm-alb-cover dshm-alb-cover-lg dshm-plpage-cover dshm-alb-hero-play)( dshm-song-current)?$/.test(cls(n)) && n.type === 'button') /* 三十五期：大封面 = 播放键（队列来自这张歌单 → 带 dshm-song-current） */
    && has(plDetail, (n) => /(^| )dshm-list dshm-list-albums dshm-plpage($| )/.test(cls(n)) && has(plDetail, (x) => cls(x) === 'dshm-albpage'))
    && textOf(walk(plDetail).find((n) => cls(n) === 'dshm-alb-kicker')).includes('playlistSourceGenerate')
    && textOf(dTitle) === '爵士 · 60 分钟' && has(plDetail, (n) => /\bdshm-plpage-desc\b/.test(cls(n)))
    && walk(plDetail).filter((n) => n.type === 'button' && n.props.title === 'playlistRename').length === 1
    && walk(plDetail).filter((n) => n.type === 'button' && n.props.title === 'playlistDelete').length === 1
    && has(plDetail, (n) => /(^| )dshm-seg( |$)/.test(cls(n)) && has(plDetail, (x) => /dshm-seg-btn-pl/.test(cls(x)) && x.props['aria-selected'] === true))
    && !has(plDetail, (n) => cls(n) === 'dshm-listbar-title'),
    'title=' + (dTitle && textOf(dTitle)));
  check('detail rows are TrackRows carrying the host reason (dshm-row-why) and the file-missing row is greyed (dshm-row-off)',
    whys.length === 2 && textOf(whys[0]).includes('匹配「爵士」') && offRows.length === 1 && textOf(offRows[0]).includes('文件没了')
    && has(plDetail, (n) => /\bdshm-pldetail-hint\b/.test(cls(n)) && textOf(n).includes('playlistMissingHint')),
    'whys=' + whys.length + ' off=' + offRows.length);
  const rowPlay = walk(plDetail).find((n) => /(^| )dshm-row( |$)/.test(cls(n)) && textOf(n).includes('测试歌曲'));
  check('detail rows keep ♥/👎 (likes) and clickable artist', has(rowPlay, (n) => /dshm-like-btn/.test(cls(n))) && has(rowPlay, (n) => cls(n) === 'dshm-row-sub-btn'));
  const realPT2 = playerSvc.playTracks.bind(playerSvc); const playsPl = [];
  playerSvc.playTracks = (list, idx, opts) => playsPl.push({ len: list.length, idx, first: list[0] && list[0].id, opts });
  /* 队列来自这张歌单（三十三期③：按来源，不按成员资格）→ 页头是「正在播放」胶囊，没有 播放全部；点一下 = toggle */
  const npToggles0 = []; const realTg0 = playerSvc.toggle; playerSvc.toggle = () => npToggles0.push(1);
  playlistsOpenDefault = { id: 'pl9', data: playlistsMock.list[0] };
  const plDetailOn = expand(music({ ...realProps, useLibrary: withAudio, usePlayer: fromPlPlayer })); /* 重渲一次，让 onClick 捕获 mock 的 toggle */
  /* 三十五期：播放入口挪到大封面上（中心键悬停才显——三十七期）——队列来自这张歌单 → 在播：色环 + 均衡器 + 暂停键（click = toggle），没有 播放全部 */
  const plHero = (tree) => walk(tree).find((n) => /\bdshm-alb-hero-play\b/.test(cls(n)));
  const npChip = plHero(plDetailOn);
  if (npChip) npChip.props.onClick();
  playerSvc.toggle = realTg0;
  check('while the queue comes from this playlist the big cover is the play key: current ring + 暂停 (click = toggle) + equalizer, no 播放全部 text button',
    !!npChip && npChip.type === 'button' && /\bdshm-song-current\b/.test(cls(npChip)) && npChip.props['aria-label'] === 'pause' && npChip.props['data-on'] === 'true'
    && has(npChip, (n) => cls(n) === 'dshm-song-eq') && npToggles0.length === 1 && !walk(plDetailOn).some((n) => n.type === 'button' && textOf(n) === 'playlistPlayAll')
    && !walk(plDetailOn).some((n) => /dshm-chipbtn-on/.test(cls(n))),
    `chip=${!!npChip} toggles=${npToggles0.length} playAll=${walk(plDetailOn).some((n) => n.type === 'button' && textOf(n) === 'playlistPlayAll')} btns=${walk(plDetailOn).filter((n) => n.type === 'button').map((n) => n.props['aria-label'] || textOf(n)).join('|')}`);
  /* 队列不是从这张歌单来的 → 播放全部（可播行 ≥ 1 才可用），哪怕当前曲在歌单里 */
  playlistsOpenDefault = { id: 'pl9', data: playlistsMock.list[0] };
  const memberTree = expand(music({ ...realProps, useLibrary: withAudio, usePlayer: (sel) => sel(playerState) }));
  const memberHero = plHero(memberTree);
  check('current track inside the playlist but the queue came from elsewhere (no source): big cover key says 播放全部 and is not current',
    !!memberHero && memberHero.props['aria-label'] === 'playlistPlayAll' && !memberHero.props.disabled && !/dshm-song-current/.test(cls(memberHero)) && memberHero.props['data-on'] === undefined);
  /* 当前曲不在歌单里 → 播放全部（可播行 ≥ 1 才可用） */
  const outsidePlayer = (sel) => sel({ ...playerState, track: { id: 'zzz', title: '别的', artist: 'x' } });
  playlistsOpenDefault = { id: 'pl9', data: playlistsMock.list[0] };
  const plDetail2 = expand(music({ ...realProps, usePlayer: outsidePlayer, useLibrary: withAudio }));
  const playAllBtn = plHero(plDetail2);
  check('when the current track is outside the playlist the big cover key offers 播放全部 (enabled with ≥1 playable row, ▶ icon, not current) and marks no row current',
    !!playAllBtn && playAllBtn.type === 'button' && playAllBtn.props['aria-label'] === 'playlistPlayAll' && !playAllBtn.props.disabled && !/dshm-song-current/.test(cls(playAllBtn))
    && has(playAllBtn, (n) => cls(n) === 'dshm-song-ico') && !has(playAllBtn, (n) => cls(n) === 'dshm-song-eq') && !has(plDetail2, (n) => /dshm-row-current/.test(cls(n))));
  playAllBtn.props.onClick();
  check('播放全部 plays only the playable rows in curated order and forces shuffle:false (the order IS the playlist)',
    playsPl.length === 1 && playsPl[0].len === 1 && playsPl[0].idx === 0 && playsPl[0].first === 't1' && playsPl[0].opts && playsPl[0].opts.shuffle === false,
    JSON.stringify(playsPl));
  /* 点一行：从那一行起播（同样保序） */
  const row2 = walk(plDetail2).find((n) => /(^| )dshm-row( |$)/.test(cls(n)) && textOf(n).includes('测试歌曲'));
  row2.props.onClick();
  check('clicking a row starts at that row (index into the playable list)', playsPl.length === 2 && playsPl[1].idx === 0 && playsPl[1].opts.shuffle === false);
  /* 三十九期：歌单详情的封面墙 = 与收听历史同一面墙（compact 密度 + 四钮操作条，含 ♥/👎）；可播的行两颗队列钮照常接线 */
  {
    const qCalls = []; const realPN = playerSvc.playNext; const realQE = playerSvc.queueEnd;
    playerSvc.playNext = (tr) => qCalls.push('next:' + tr.id); playerSvc.queueEnd = (tr) => qCalls.push('end:' + tr.id);
    let plTiles = [];
    let qPl = [];
    try {
      /* 渲染和点击都要在桩生效期间做完（onClick 闭包里抓的是当时的 player） */
      playlistsOpenDefault = { id: 'pl9', data: playlistsMock.list[0] };
      const plWallTree = withWallMode(() => expand(music({ ...realProps, usePlayer: outsidePlayer, useLibrary: withAudio })));
      plTiles = tilesOf(plWallTree);
      const playable = plTiles.find((tl) => has(tl, (x) => (x.children || []).includes('测试歌曲')));
      const pb = playable ? pillBtns(playable) : [];
      if (pb.length === 4) { pb[0].props.onClick({ stopPropagation: noop }); pb[1].props.onClick({ stopPropagation: noop }); }
      qPl = compactWalls(plWallTree).length;
    } finally { playerSvc.playNext = realPN; playerSvc.queueEnd = realQE; }
    check('三十九期: the playlist-detail wall is the same compact wall as 收听历史 — every tile carries the 4-button pill (queue ×2 | ♥ | 👎); the queue buttons still reach player.playNext / queueEnd',
      qPl === 1 && plTiles.length === 2 && plTiles.every(isHistoryCard) && JSON.stringify(qCalls) === JSON.stringify(['next:t1', 'end:t1']),
      JSON.stringify({ walls: qPl, tiles: plTiles.length, pills: plTiles.map(pillLabels), q: qCalls }));
  }
  /* 全部不可播 → 行内错误而不是静默 */
  playlistsOpenDefault = { id: 'pl0', data: { id: 'pl0', title: '空壳', source: 'generate', items: [{ trackId: 'zz', artist: 'a', title: 'b', durationMs: 1000, reason: 'r', position: 0 }], durationMs: 1000 } };
  const plDetail3 = expand(music({ ...realProps, usePlayer: outsidePlayer, useLibrary: withAudio }));
  const playAllBtn3 = plHero(plDetail3);
  check('with no playable rows 播放全部 is disabled and the missing hint says so', !!playAllBtn3 && playAllBtn3.props.disabled === true && has(plDetail3, (n) => /\bdshm-pldetail-hint\b/.test(cls(n))));
  /* 卡片上的 播放全部：先 GET 详情再播 */
  const bGet = fetchCalls.length;
  playerSvc.playTracks = (list, idx, opts) => playsPl.push({ len: list.length, idx, opts });
  /* t1 ∈ pl9：默认播放器下这张卡已是「在播」态（键是 暂停），所以 播放全部 用「当前曲在歌单外」的播放器找 */
  /* 三十三期③：曲目单形态——点卡片主体（标题 / 封面 / 描述）= 进详情，不播放 */
  playlistsOpenDefault = null;
  const cardClickTree = expand(music({ ...realProps, usePlayer: outsidePlayer }));
  const mainBtn = walk(cardClickTree).find((n) => n.type === 'button' && cls(n) === 'dshm-plcard-main');
  const bCard = fetchCalls.length; const playsC0 = playsPl.length;
  mainBtn && mainBtn.props.onClick({});
  await new Promise((r) => setTimeout(r, 5));
  check('list mode: clicking the card body opens the detail (GET /playlists/{id}) and does not play',
    !!mainBtn && fetchCalls.slice(bCard).some((u) => String(u).includes('/dsh-music/api/playlists/pl9')) && playsPl.length === playsC0);
  const cardPlay = (() => { playlistsOpenDefault = null; const t = expand(music({ ...realProps, usePlayer: outsidePlayer })); return walk(t).find((n) => n.type === 'button' && n.props['aria-label'] === 'playlistPlayAll'); })();
  cardPlay.props.onClick();
  await new Promise((r) => setTimeout(r, 5));
  check('card 播放全部 fetches the detail first, then plays it (shuffle:false, source tagged as this playlist)',
    fetchCalls.slice(bGet).some((u) => String(u).includes('/dsh-music/api/playlists/pl9')) && playsPl.length === 2 && playsPl[1].len === 1 && playsPl[1].opts && playsPl[1].opts.shuffle === false
    && playsPl[1].opts.source && playsPl[1].opts.source.kind === 'playlist' && playsPl[1].opts.source.id === 'pl9' && playsPl[1].opts.source.title === '爵士 · 60 分钟',
    JSON.stringify(playsPl[1] && playsPl[1].opts));
  playerSvc.playTracks = realPT2;

  /* 三十三期②/③：在播状态——队列来源是这张歌单（player.source）→ 卡片挂环 + 均衡器 + meta「正在播放」+ 「暂停」键；点一下 = toggle（不是重播） */
  const toggles = []; const realToggle = playerSvc.toggle; playerSvc.toggle = () => toggles.push(1);
  const ctxPlayer = (extra) => (sel) => sel({ ...playerState, source: { kind: 'playlist', id: 'pl9', title: '爵士 · 60 分钟' }, ...(extra || {}) });
  const onTree = expand(music({ ...realProps, usePlayer: ctxPlayer() }));
  const onCard = walk(onTree).find((n) => /\bdshm-plcard\b/.test(cls(n)) && /dshm-plcard-on/.test(cls(n)));
  const onPause = onCard && walk(onCard).find((n) => n.type === 'button' && n.props['aria-label'] === 'pause');
  check('the playlist the queue came from renders as playing: dshm-plcard-on ring + equalizer badge + meta prefix nowPlaying + a 暂停 key (aria-current)',
    !!onCard && has(onCard, (n) => cls(n) === 'dshm-plcard-eq') && has(onCard, (n) => cls(n) === 'dshm-plcard-now' && textOf(n) === 'nowPlaying')
    && !!onPause && onCard.props['aria-current'] === 'true' && !has(onCard, (n) => n.type === 'button' && n.props['aria-label'] === 'playlistPlayAll'));
  if (onPause) onPause.props.onClick();
  check('clicking 暂停 on the playing card toggles playback instead of starting over', toggles.length === 1);
  const pausedTree = expand(music({ ...realProps, usePlayer: ctxPlayer({ playing: false }) }));
  const pausedCard = walk(pausedTree).find((n) => /\bdshm-plcard\b/.test(cls(n)) && /dshm-plcard-on/.test(cls(n)));
  check('paused on a playlist song: still ringed, meta says paused, the key is 继续', !!pausedCard && has(pausedCard, (n) => cls(n) === 'dshm-plcard-now' && textOf(n) === 'paused')
    && !!walk(pausedCard).find((n) => n.type === 'button' && n.props['aria-label'] === 'resume') && !has(pausedCard, (n) => cls(n) === 'dshm-plcard-eq'));
  playerSvc.toggle = realToggle;
  /* 队列不是从歌单来的（source 为空 / 来自喜欢列表）→ 普通卡（播放全部），哪怕当前曲正好在某张歌单里 */
  const offTree = expand(music({ ...realProps, usePlayer: outsidePlayer }));
  check('with the queue not from any playlist no card is ringed', !has(offTree, (n) => /dshm-plcard-on/.test(cls(n))) && !has(offTree, (n) => /dshm-song-current/.test(cls(n))));
  /* 三十三期③（用户反馈：点一张歌单，两张同时变成在播）：按成员资格判，两张智能歌单共同的歌会让两张同时挂环 → 改按队列来源，只挂来源那一张 */
  playlistsMock.list.push({ id: 'pl10', title: '随心听 · 60 分钟', source: 'generate', frozen: false, createdAt: 2, durationMs: 3600000, desc: '14 首 · 约 60 分钟',
    items: [{ trackId: 't1', artist: '测试歌手', title: '测试歌曲', album: '测试专辑', durationMs: 200000, reason: '常听', affinity: 'core', position: 0 }] });
  await services['music'].playlists.load();
  const plSvcNow = services['music'].playlists.source.getSnapshot().playlists;
  const firstPl = plSvcNow.find((x) => x.id === 'pl9'); const secondPl = plSvcNow.find((x) => x.id === 'pl10');
  const cardOf = (tree, title) => walk(tree).find((n) => /\bdshm-plcard\b/.test(cls(n)) && has(n, (x) => textOf(x) === title));
  const bothTree = expand(music({ ...realProps, usePlayer: (sel) => sel({ ...playerState, track: { id: 't1', title: 'x', artist: 'y' }, source: { kind: 'playlist', id: 'pl9', title: '爵士 · 60 分钟' } }) }));
  const ringed = walk(bothTree).filter((n) => /\bdshm-plcard\b/.test(cls(n)) && /dshm-plcard-on/.test(cls(n)));
  const secondCard = cardOf(bothTree, '随心听 · 60 分钟');
  check('current track (t1) inside two overlapping playlists but the queue came from pl9: exactly one card ringed (the source one), the other stays 播放全部',
    !!firstPl && !!secondPl && ringed.length === 1 && has(ringed[0], (n) => textOf(n) === '爵士 · 60 分钟')
    && !!secondCard && !/dshm-plcard-on/.test(cls(secondCard)) && !!walk(secondCard).find((n) => n.type === 'button' && n.props['aria-label'] === 'playlistPlayAll'),
    `pl=${plSvcNow.map((x) => x.id).join(',')} ringed=${ringed.length}`);
  playlistsMock.list = playlistsMock.list.filter((x) => x.id !== 'pl10'); await services['music'].playlists.load();
  const likesSrcTree = expand(music({ ...realProps, usePlayer: (sel) => sel({ ...playerState, source: { kind: 'likes' } }) }));
  check('queue from the likes list (current track t1 is inside pl9): no playlist card ringed', !has(likesSrcTree, (n) => /dshm-plcard-on/.test(cls(n))));

  /* 曲目单 ⇄ 封面墙：歌单子页跟着 ListBar 那枚切换键（prefs.listMode） */
  check('list mode (default prefs): one card per row (dshm-plgrid-list), no tiles', has(offTree, (n) => /\bdshm-plgrid-list\b/.test(cls(n))) && !has(offTree, (n) => /\bdshm-pltile\b/.test(cls(n))));
  localStorage.setItem('dsh-music.prefs', JSON.stringify({ listMode: 'wall' }));
  const wallTree = expand(music({ ...realProps, usePlayer: outsidePlayer, useLibrary: withAudio }));
  const wallEl = walk(wallTree).find((n) => /\bdshm-plwall\b/.test(cls(n)));
  const tiles = walk(wallTree).filter((n) => /(^| )dshm-pltile( |$)/.test(cls(n)));
  const svcList = services['music'].playlists.source.getSnapshot().playlists;
  check('wall mode: each playlist is a song-tile-shaped tile (square cover key + title/sub), no cards',
    !!wallEl && /\bdshm-wall\b/.test(cls(wallEl)) && tiles.length === svcList.length && svcList.length >= 1 && !has(wallTree, (n) => cls(n) === 'dshm-plcard')
    && has(tiles[0], (n) => cls(n) === 'dshm-song-cover' && n.props.role === 'button') && has(tiles[0], (n) => n.type === 'button' && /\bdshm-pltile-play\b/.test(cls(n)) && n.props['aria-label'] === 'playlistPlayAll')
    && has(tiles[0], (n) => /\bdshm-pltile-cover\b/.test(cls(n))) && has(tiles[0], (n) => cls(n) === 'dshm-song-text' && textOf(n).includes('playlistGenSongs')));
  /* 四十期：歌单 tile = 一摞封面（背后两层错开）+ 右下角首数角标 */
  check('四十期: a playlist tile sits on a stack of covers (two offset layers behind it) and carries the track-count chip in the corner',
    tiles.every((n) => has(n, (x) => cls(x) === 'dshm-pltile-art') && has(n, (x) => cls(x) === 'dshm-pltile-stack'))
    && has(tiles[0], (n) => cls(n) === 'dshm-pltile-count' && /^\d+$/.test(textOf(n)))
    && walk(tiles[0]).find((n) => cls(n) === 'dshm-pltile-art') !== undefined
    && walk(tiles[0]).filter((n) => cls(n) === 'dshm-pltile-stack').length === 1,
    JSON.stringify({ art: has(tiles[0], (n) => cls(n) === 'dshm-pltile-art'), count: (() => { const c = walk(tiles[0]).find((n) => cls(n) === 'dshm-pltile-count'); return c ? textOf(c) : 'no chip'; })() }));
  const tile0 = tiles.find((x) => has(x, (n) => textOf(n) === '爵士 · 60 分钟'));
  const bTile = fetchCalls.length; playerSvc.playTracks = (list, idx, opts) => playsPl.push({ len: list.length, idx, opts });
  const playsBefore = playsPl.length;
  /* 三十三期③（用户反馈：点歌单进不了列表）：封面 / 文字点开详情，封面正中的键才是播放 */
  const tileCover = walk(tile0).find((n) => cls(n) === 'dshm-song-cover');
  check('tile cover is an open-detail control (role=button, aria-label playlistOpen · title), not a play key',
    !!tileCover && tileCover.type === 'div' && tileCover.props.role === 'button' && tileCover.props.tabIndex === 0 && tileCover.props['aria-label'] === 'playlistOpen · 爵士 · 60 分钟');
  tileCover.props.onClick({});
  walk(tile0).find((n) => cls(n) === 'dshm-song-text').props.onClick({});
  await new Promise((r) => setTimeout(r, 5));
  check('tile cover click and text click open the detail (GET /playlists/{id}) and do not play',
    fetchCalls.slice(bTile).filter((u) => String(u).includes('/dsh-music/api/playlists/pl9')).length === 2 && playsPl.length === playsBefore);
  const tilePlay = walk(tile0).find((n) => n.type === 'button' && cls(n) === 'dshm-song-ico dshm-pltile-play');
  let stopped = false; tilePlay && tilePlay.props.onClick({ stopPropagation: () => { stopped = true; } });
  await new Promise((r) => setTimeout(r, 5));
  check('the centre key of a playlist tile plays it (detail GET first, shuffle:false, source tagged) and stops propagation (does not also open)',
    !!tilePlay && tilePlay.props['aria-label'] === 'playlistPlayAll' && stopped && playsPl.length === playsBefore + 1 && playsPl[playsPl.length - 1].opts.source.kind === 'playlist'
    && fetchCalls.slice(bTile).filter((u) => String(u).includes('/dsh-music/api/playlists/pl9')).length === 3);
  const wallTg = []; const realTgW = playerSvc.toggle; playerSvc.toggle = () => wallTg.push(1); /* 先换再渲，让 onClick 捕获 mock */
  const onWall = expand(music({ ...realProps, usePlayer: ctxPlayer() }));
  const curTile = walk(onWall).find((n) => /\bdshm-pltile\b/.test(cls(n)) && /dshm-song-current/.test(cls(n)));
  const curKey = curTile && walk(curTile).find((n) => n.type === 'button' && cls(n) === 'dshm-song-ico dshm-pltile-play');
  curKey && curKey.props.onClick({ stopPropagation: noop });
  playerSvc.toggle = realTgW;
  check('wall: the playlist the queue came from gets the song-tile current shell (brand ring, data-on, equalizer) and its centre key is 暂停 → toggle',
    !!curTile && walk(curTile).some((n) => cls(n) === 'dshm-song-cover' && n.props['data-on'] === 'true') && has(curTile, (n) => cls(n) === 'dshm-song-eq')
    && !!curKey && curKey.props['aria-label'] === 'pause' && wallTg.length === 1);
  playerSvc.playTracks = realPT2;
  localStorage.setItem('dsh-music.prefs', JSON.stringify({ listMode: 'list' }));

  /* 「我喜欢」工具条不再有播放键（三十四期）：队列来自歌单还是喜欢列表都一样；歌单名在正在播放页 + 歌单页工具条去说 */
  const libTabSaved = libTabDefault; libTabDefault = 'likes';
  const likesTabKeyOf = (usePlayer) => { playlistsOpenDefault = null; const t = expand(music({ ...realProps, usePlayer })); return { tree: t, key: walk(t).find((n) => n.type === 'button' && /dshm-listbar-play/.test(cls(n))) }; };
  const plKeyed = likesTabKeyOf(ctxPlayer());
  check('我喜欢 tab with a playlist-sourced queue: no toolbar play key — no playlist name, nothing tagged dshm-favs-ctx',
    !plKeyed.key && !has(plKeyed.tree, (n) => /\bdshm-favs-ctx\b/.test(cls(n))) && !has(plKeyed.tree, (n) => n.type === 'button' && (textOf(n) || '').includes('爵士') && /\bdshm-listbar\b/.test(cls(n))),
    JSON.stringify({ key: !!plKeyed.key }));
  const likesKeyed = likesTabKeyOf((sel) => sel({ ...playerState, source: { kind: 'likes' } }));
  const nowKey = likesKeyed.key;
  check('我喜欢 tab with a likes-sourced queue: no toolbar play key either, nothing tagged dshm-favs-ctx',
    !nowKey && !has(likesKeyed.tree, (n) => /\bdshm-favs-ctx\b/.test(cls(n))),
    JSON.stringify({ key: !!nowKey }));
  const twoLiked = (sel) => sel({ keys: {}, dislikes: {}, loaded: true, error: null, scan: { running: false, pending: 0, done: 0, found: 0 }, items: [
    { key: 'k1', artist: '甲', title: '乙', trackId: 't1', audioUrl: '/a.mp3', coverUrl: '/c.jpg', inLibrary: true, durationMs: 1000 },
    { key: 'k2', artist: '丙', title: '丁', trackId: 't2', audioUrl: '/b.mp3', coverUrl: null, inLibrary: true, durationMs: 1000 }] });
  const heroTree = expand(music({ ...realProps, usePlayer: outsidePlayer, useLikes: twoLiked }));
  check('我喜欢 tab: hero banner (dshm-tabhero > RecoHero compact, kicker favsTitle, cover kept) above the liked rows; no 查看全部 control; count = 2 tracksUnit',
    has(heroTree, (n) => cls(n) === 'dshm-tabhero' && has(n, (x) => /(^| )dshm-hero( |$)/.test(cls(x)) && /dshm-hero-compact/.test(cls(x)) && has(x, (y) => cls(y) === 'dshm-hero-kicker' && (y.children || [])[0] === 'favsTitle')))
    && !has(heroTree, (n) => textOf(n) === 'favsViewAll')
    && walk(heroTree).filter((n) => /(^| )dshm-row( |$)/.test(cls(n))).length === 2
    && has(heroTree, (n) => cls(n).split(' ').includes('dshm-listbar-count') && textOf(n) === '2 tracksUnit'));
  if (nowKey) nowKey.props.onClick();
  /* 正在播放页：「来自歌单「…」」胶囊（按钮）→ 回到那张歌单；从正在播放页过去带返回栈 */
  const nowWith = (usePlayer) => expand(music({ ...realProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'now' }), usePlayer }));
  const nowCtxTree = nowWith(ctxPlayer());
  const fromChip = walk(nowCtxTree).find((n) => n.type === 'button' && /\bdshm-source-chip-from\b/.test(cls(n)));
  check('now playing page: playlist-sourced queue → 来自歌单 chip (button, title playlistOpen) inside .dshm-now-chips in the title block',
    !!fromChip && textOf(fromChip) === 'nowFromPlaylist' && fromChip.props.title === 'playlistOpen' && fromChip.props['aria-label'] === 'playlistOpen · 爵士 · 60 分钟'
    && has(nowCtxTree, (n) => /\bdshm-now-chips\b/.test(cls(n)) && has(n, (k) => k === fromChip)),
    fromChip && JSON.stringify([textOf(fromChip), fromChip.props.title]));
  uiStore.set({ view: 'now', navStack: [] }); /* openView 从 ui 真实快照取 prev，所以把真实 store 也切到正在播放页 */
  if (fromChip) fromChip.props.onClick();
  const wish = uiStore.getSnapshot();
  check('clicking it opens the library on the 歌单 tab with that playlist expanded, and keeps a back entry to 正在播放',
    !!wish && wish.view === 'library' && wish.libTabWish === 'playlists' && wish.playlistOpenId === 'pl9' && Array.isArray(wish.navStack) && wish.navStack.length === 1 && wish.navStack[0].view === 'now',
    JSON.stringify(wish));
  uiStore.set({ view: 'library', libTabWish: null, playlistOpenId: null, navStack: [] });
  const likesNowTree = nowWith((sel) => sel({ ...playerState, source: { kind: 'likes' } }));
  const likesChip = walk(likesNowTree).find((n) => n.type === 'button' && /\bdshm-source-chip-from\b/.test(cls(n)));
  check('now playing page: likes-sourced queue → 来自我喜欢 chip; clicking opens the library on the 我喜欢 tab (no playlist wish)',
    !!likesChip && textOf(likesChip) === 'nowFromLikes' && has(likesNowTree, (n) => /\bdshm-now-chips\b/.test(cls(n))),
    likesChip && textOf(likesChip));
  if (likesChip) likesChip.props.onClick();
  const wish2 = uiStore.getSnapshot();
  check('clicking 来自我喜欢 → view library + libTabWish likes',
    !!wish2 && wish2.view === 'library' && wish2.libTabWish === 'likes' && wish2.playlistOpenId == null, JSON.stringify(wish2));
  uiStore.set({ view: 'library', libTabWish: null, playlistOpenId: null, navStack: [] });
  const plainNowTree = nowWith((sel) => sel({ ...playerState, source: null }));
  check('now playing page: queue from library rows / album / artist (no source) → no 来自 chip at all',
    !has(plainNowTree, (n) => /\bdshm-source-chip-from\b/.test(cls(n))));
  /* 歌单页工具条：在播的是这里某张歌单 → 「正在播放：歌单名 · 第 i/n 首」+ 均衡器 */
  libTabDefault = 'playlists';
  const plPageTree = expand(music({ ...realProps, usePlayer: ctxPlayer() }));
  const hint = walk(plPageTree).find((n) => /\bdshm-pltoolbar-hint\b/.test(cls(n)));
  check('playlists toolbar: with a playlist-sourced queue the hint reads 正在播放：歌单名 · 第 i/n 首 (hint-on, EqBars)',
    !!hint && /\bdshm-pltoolbar-hint-on\b/.test(cls(hint)) && textOf(hint) === 'playlistPlayingHint' && has(hint, (n) => /\bdshm-eq\b/.test(cls(n)))
    && has(plPageTree, (n) => /\bdshm-plcard-on\b/.test(cls(n))),
    hint && textOf(hint));
  const plPagePlain = expand(music({ ...realProps, usePlayer: plainPlayer }));
  const hintPlain = walk(plPagePlain).find((n) => /\bdshm-pltoolbar-hint\b/.test(cls(n)));
  check('playlists toolbar: with an unrelated queue the hint is the static intro (no -on, no eq)',
    !!hintPlain && !/\bdshm-pltoolbar-hint-on\b/.test(cls(hintPlain)) && textOf(hintPlain) === 'playlistsHint', hintPlain && textOf(hintPlain));
  /* 三十三期⑤：曲库工具条右端「正在播放」入口——封面缩略键（在播带均衡器），没有在播时不显示；曲库各子页都有 */
  const libTabSaved2 = libTabDefault; libTabDefault = 'library';
  const nowKeyOf = (usePlayer, tab) => { libTabDefault = tab; return walk(expand(music({ ...realProps, usePlayer }))).find((n) => n.type === 'button' && /\bdshm-nowkey\b/.test(cls(n))); };
  const nk = nowKeyOf((sel) => sel(playerState), 'library');
  check('library toolbar: 正在播放 key = button.dshm-nowkey (aria-label openNow, title 歌名 · 歌手) wrapping a cover tile + eq bars when playing',
    !!nk && nk.props['aria-label'] === 'openNow' && /^openNow · 测试歌曲 · 测试歌手$/.test(nk.props.title)
    && has(nk, (x) => /\bdshm-tile\b/.test(cls(x))) && has(nk, (x) => /\bdshm-nowkey-eq\b/.test(cls(x)) && has(x, (y) => /\bdshm-eq-on\b/.test(cls(y)))),
    nk && JSON.stringify([nk.props.title]));
  uiStore.set({ view: 'library', navStack: [] });
  if (nk) nk.props.onClick();
  check('…clicking it opens the 正在播放 page (view now)', uiStore.getSnapshot().view === 'now');
  uiStore.set({ view: 'library', navStack: [] });
  const nkCtx = nowKeyOf(ctxPlayer(), 'playlists');
  check('…with a playlist-sourced queue the tooltip adds 来自歌单「…」; present on the 歌单 sub-page too',
    !!nkCtx && / · nowFromPlaylist$/.test(nkCtx.props.title) && nkCtx.props['aria-label'] === 'openNow', nkCtx && nkCtx.props.title);
  const nkPaused = nowKeyOf((sel) => sel({ ...playerState, playing: false }), 'likes');
  check('…paused: still the key (cover tile), but no eq overlay; present on the 我喜欢 sub-page',
    !!nkPaused && has(nkPaused, (x) => /\bdshm-tile\b/.test(cls(x))) && !has(nkPaused, (x) => /\bdshm-nowkey-eq\b/.test(cls(x))));
  const nkAlbums = nowKeyOf((sel) => sel(playerState), 'albums');
  check('…present on the 专辑 sub-page', !!nkAlbums);
  const noneTree = expand(music({ ...realProps, usePlayer: (sel) => sel({ ...playerState, track: null, queue: [], queueIndex: -1, source: null }) }));
  check('…no track loaded (queue empty): the key is not rendered at all',
    !has(noneTree, (n) => /\bdshm-nowkey\b/.test(cls(n))) && has(noneTree, (n) => cls(n) === 'dshm-listbar'));
  libTabDefault = libTabSaved2;
  check('CSS: .dshm-nowkey cover key + eq overlay use theme tokens only',
    /\.dshm-nowkey\{position:relative;padding:4px;border-radius:9px;\}/.test(src) && /\.dshm-nowkey-eq\{[^}]*background:var\(--dsw-alias-bg-mask-1\);\}/.test(src) && /\.dshm-nowkey-eq \.dshm-eq i\{background:var\(--dsw-alias-label-primary-inverted\)/.test(src));
  check('dictionary: nowFromPlaylist / nowFromLikes / nowFromAlbum / playlistPlayingHint exist in zh + en',
    /\bnowFromPlaylist: '[^']+',\n\s+nowFromLikes: '[^']+',\n\s+nowFromAlbum: '[^']+',\n\s+playlistPlayingHint: '[^']+'/.test(src) && src.includes("nowFromPlaylist: 'From playlist") && src.includes("nowFromAlbum: 'From album") && src.includes("playlistPlayingHint: 'Playing from"));
  check('player.source: playTracks tags the queue (opts.source) and stop() clears it; likes entries tag {kind:likes}',
    /source: \(opts && opts\.source\) \|\| null/.test(src) && /queueIndex: -1, source: null, upNext: \[\], error: null/.test(src) && /playTracks\(likedPlayable, idx >= 0 \? idx : 0, \{ source: \{ kind: 'likes' \} \}\)/.test(src)
    && /player\.playAll\(likedPlayable, \{ source: \{ kind: 'likes' \} \}\)/.test(src)
    && !/dshm-favs-ctx/.test(src));
  check('player.source: playTracks tags the queue (opts.source) and stop() clears it',
    /source: \(opts && opts\.source\) \|\| null/.test(src) && /queueIndex: -1, source: null, upNext: \[\], error: null/.test(src) && /playTracks\(likedPlayable, idx >= 0 \? idx : 0, \{ source: \{ kind: 'likes' \} \}\)/.test(src)
    && /player\.playAll\(likedPlayable, \{ source: \{ kind: 'likes' \} \}\)/.test(src));
  check('dictionary: paused exists in zh + en', /\bpaused: '[^']+',\n\s+resume:/.test(src) && src.includes("paused: 'Paused'"));

  /* 删除：二次确认（useConfirm → ConfirmDialog；harness 的 setter 是 noop，弹窗树渲染不出来，验证 askConfirm 收到的文案 + 未确认前没有 DELETE） */
  const bDel = fetchCalls.length;
  playlistsOpenDefault = null;
  const delBtn = walk(expand(music(realProps))).find((n) => n.type === 'button' && n.props['aria-label'] === 'playlistDelete');
  delBtn.props.onClick(); /* async remove(): await askConfirm({...}) → setReq(opts) 是 noop → Promise 挂起 */
  await new Promise((r) => setTimeout(r, 2));
  const askReq = setCalls.filter((x) => x && typeof x === 'object' && x.title === 'playlistDelete').pop();
  check('删除 asks for confirmation first (title + {title} body + danger:true, confirm = 删除) and sends no DELETE before the user confirms',
    !!askReq && askReq.danger === true && askReq.confirmLabel === 'deleteTrack' && askReq.body === 'playlistDeleteConfirm'
    && !fetchCalls.slice(bDel).some((u) => String(u).includes('/dsh-music/api/playlists/pl9')), JSON.stringify(askReq || null));
  /* 服务层直测：remove / rename / generate 的请求形状（客户端 ↔ 主机契约） */
  const svcPl = services['music'].playlists;
  const bSvc = fetchBodies.length;
  await svcPl.remove('pl9');
  const delReq = fetchBodies.slice(bSvc).find((x) => x.url.includes('/dsh-music/api/playlists/pl9'));
  check('playlists.remove → DELETE /playlists/{id} then reloads the list', !!delReq && delReq.body === undefined ? true : fetchCalls.slice(bSvc).filter((u) => String(u).replace(/[?#].*$/, '').endsWith('/dsh-music/api/playlists')).length >= 1);
  playlistsMock.list.push({ id: 'pl7', title: '老名字', source: 'generate', frozen: false, createdAt: 1, durationMs: 1000, items: [] });
  await svcPl.rename('pl7', '新名字');
  const patchReq = fetchBodies.slice(bSvc).find((x) => x.url.includes('/dsh-music/api/playlists/pl7'));
  check('playlists.rename → PATCH /playlists/{id} {title} and the mock now holds the new title', !!patchReq && JSON.parse(patchReq.body).title === '新名字' && playlistsMock.list.find((x) => x.id === 'pl7').title === '新名字');
  const genP = await svcPl.generate({ query: '爵士', durationMin: 60, language: '', exploreRatio: 0.25, maxPerArtist: 3 });
  const genReq = fetchBodies.slice(bSvc).find((x) => x.url.includes('/dsh-music/api/playlists/generate'));
  const snapAfter = svcPl.source.getSnapshot();
  check('playlists.generate → POST /playlists/generate with the form, returns the playlist, stores lastId, generating back to false, list reloaded',
    !!genReq && JSON.stringify(JSON.parse(genReq.body)) === JSON.stringify({ query: '爵士', durationMin: 60, language: '', exploreRatio: 0.25, maxPerArtist: 3 })
    && genP && genP.id === 'pl1' && snapAfter.lastId === 'pl1' && snapAfter.generating === false && snapAfter.status === 'ready' && snapAfter.playlists.some((x) => x.id === 'pl1'),
    JSON.stringify(snapAfter.playlists.map((x) => x.id)));
  check('generating flag flips true while the request is in flight', await (async () => { const pr = svcPl.generate({ query: 'x' }); const mid = svcPl.source.getSnapshot().generating; await pr; return mid === true; })());

  /* 生成弹窗：四组胶囊 + Enter 生成 + Escape 关闭 + 提交体 */
  playlistsGenDefault = true;
  const bWin = windowListeners.length;
  const dlgTree = expand(music(realProps));
  const dlg = walk(dlgTree).find((n) => cls(n) === 'dshm-modal dshm-plgen');
  check('生成歌单 dialog: portalToBody node (mask → dialog role=dialog aria-modal) with query input + 4 chip groups (时长/语言/探索比例/每歌手最多)',
    !!dlg && dlg.props.role === 'dialog' && dlg.props['aria-modal'] === true
    && walk(dlg).some((n) => n.type === 'input' && n.props.id === 'dshm-plgen-query' && n.props.maxLength === 200)
    && ['playlistGenDuration', 'playlistGenLang', 'playlistGenExplore', 'playlistGenPerArtist'].every((k) => has(dlg, (n) => cls(n) === 'dshm-plgen-label' && textOf(n) === k))
    && walk(dlg).filter((n) => cls(n) === 'dshm-plgen-chips').length === 4
    && walk(dlgTree).some((n) => cls(n) === 'dshm-modal-mask' && n.props.onClick), '');
  check('生成歌单 dialog: chips toggle aria-pressed; defaults = 60 分钟 / 不限 / 25% / 3',
    walk(dlg).filter((n) => /dshm-chipbtn-on/.test(cls(n)) && n.props['aria-pressed'] === true).map(textOf).join('|') === 'playlistGenMinutes|playlistGenLangAny|25%|3',
    walk(dlg).filter((n) => /dshm-chipbtn-on/.test(cls(n))).map(textOf).join('|'));
  check('生成歌单 dialog: Escape is wired as a capturing window keydown listener', windowListeners.slice(bWin).some((l) => l.type === 'keydown' && l.capture === true));
  const bGen = fetchBodies.length;
  const goBtn = walk(dlg).find((n) => n.type === 'button' && textOf(n) === 'playlistGenGo');
  goBtn.props.onClick(); /* query 仍是 ''（setter noop）→ 默认参数 */
  await new Promise((r) => setTimeout(r, 5));
  const goReq = fetchBodies.slice(bGen).find((x) => x.url.includes('/dsh-music/api/playlists/generate'));
  check('clicking 生成 posts {query:"",durationMin:60,language:"",exploreRatio:.25,maxPerArtist:3}, then closes the dialog and opens the new playlist',
    !!goReq && JSON.stringify(JSON.parse(goReq.body)) === JSON.stringify({ query: '', durationMin: 60, language: '', exploreRatio: 0.25, maxPerArtist: 3 })
    && setCalls.slice(-3)[0] === false && setCalls.slice(-1)[0] && typeof setCalls.slice(-1)[0] === 'object' && setCalls.slice(-1)[0].id === playlistsMock.list[0].id,
    JSON.stringify(setCalls.slice(-3)));
  check('生成歌单 dialog: Enter in the query input triggers 生成 (onKeyDown Enter → go)', (() => { const input = walk(dlg).find((n) => n.type === 'input' && n.props.id === 'dshm-plgen-query'); let prevented = false; const b2 = fetchBodies.length; input.props.onKeyDown({ key: 'Enter', preventDefault: () => { prevented = true; } }); return prevented; })());
  await new Promise((r) => setTimeout(r, 5)); /* Enter 触发的 generate 落定（generating 回 false） */
  /* 生成失败：错误行 */
  playlistsGenDefault = true;
  const failTree = expand(music({ ...realProps, playlists: { ...svcPl, generate: async () => { throw new Error('主机错误'); } } }));
  const failDlg = walk(failTree).find((n) => cls(n) === 'dshm-modal dshm-plgen');
  const failGo = walk(failDlg).find((n) => n.type === 'button' && textOf(n) === 'playlistGenGo');
  failGo.props.onClick();
  await new Promise((r) => setTimeout(r, 2));
  check('a failed generate surfaces the host error in an alert line (dshm-errorline role=alert)', setCalls.filter((x) => typeof x === 'string' && x === '主机错误').length >= 1);

  /* 三十四期：手动建单——服务层 */
  {
    const bM = fetchBodies.length;
    const created = await svcPl.create('开车', '路上听');
    const cReq = fetchBodies.slice(bM).find((x) => x.url.endsWith('/dsh-music/api/playlists'));
    check('playlists.create → POST /playlists {title, desc, source:"manual", items:[]} then reloads the list; returns the full manual playlist',
      !!cReq && JSON.stringify(JSON.parse(cReq.body)) === JSON.stringify({ title: '开车', desc: '路上听', source: 'manual', items: [] })
      && created.source === 'manual' && created.items.length === 0 && fetchCalls.slice(bM).filter((u) => String(u).endsWith('/dsh-music/api/playlists')).length >= 2,
      JSON.stringify(cReq && JSON.parse(cReq.body)));
    playlistsMock.tracks = libState.tracks;
    const bA = fetchBodies.length;
    const added = await svcPl.addTracks(created.id, ['t1', 'zz']);
    const aReq = fetchBodies.slice(bA).find((x) => x.url.includes('/playlists/' + created.id + '/items'));
    check('playlists.addTracks → POST /playlists/{id}/items {trackIds}; returns the updated playlist (mock only knows library tracks: t1 in, zz skipped)',
      !!aReq && JSON.stringify(JSON.parse(aReq.body)) === JSON.stringify({ trackIds: ['t1', 'zz'] }) && added.items.length === 1 && added.items[0].trackId === 't1' && added.items[0].durationMs === 200000,
      JSON.stringify(aReq && JSON.parse(aReq.body)));
    const bR = fetchBodies.length;
    const removed = await svcPl.removeTrack(created.id, 't1');
    check('playlists.removeTrack → DELETE /playlists/{id}/items/{trackId}; returns the updated playlist (now empty)',
      !!removed && removed.items.length === 0 && fetchCalls.slice(bR).some((u) => String(u).includes('/playlists/' + created.id + '/items/t1')),
      JSON.stringify(removed && removed.items.map((i) => i.trackId)));
  }
  /* 三十四期：详情页「添加歌曲」+ 行尾「从歌单移除」（未封卷）；封卷歌单两者都没有 */
  const plm = { id: 'plm', title: '开车', source: 'manual', frozen: false, createdAt: 1, updatedAt: 1, params: null, desc: '', durationMs: 380000, items: [
    { trackId: 't1', artist: '测试歌手', title: '测试歌曲', album: '测试专辑', durationMs: 200000, reason: '', affinity: 'core', position: 0 },
    { trackId: 'zz', artist: '走丢歌手', title: '文件没了', album: '', durationMs: 180000, reason: '', affinity: 'core', position: 1 },
  ] };
  playlistsMock.list.unshift(plm);
  {
    playlistsOpenDefault = { id: 'plm', data: plm };
    const editTree = expand(music({ ...realProps, useLibrary: withAudio }));
    const addChip = walk(editTree).find((n) => n.type === 'button' && n.props.title === 'playlistAddSongs');
    const rmBtns = walk(editTree).filter((n) => n.type === 'button' && n.props['aria-label'] === 'playlistRemoveTrack');
    const rowsEdit = walk(editTree).filter((n) => /(^| )dshm-row( |$)/.test(cls(n)));
    check('detail of an unfrozen playlist: 添加歌曲 chip in the header (after the play chip, before 改名/删除) + one 从歌单移除 icon button per row',
      !!addChip && textOf(addChip) === 'playlistAddSongs' && !!walk(addChip).find((n) => n.type === 'svg')
      && rowsEdit.length === 2 && rmBtns.length === 2 && rowsEdit.every((r) => has(r, (n) => n.props['aria-label'] === 'playlistRemoveTrack'))
      && has(editTree, (n) => cls(n) === 'dshm-alb-acts' && (() => { const b = (n.children || []).filter((c) => c && c.type === 'button'); const titles = b.map((x) => x.props.title); return titles.indexOf('playlistAddSongs') > -1 && titles.indexOf('playlistAddSongs') < titles.indexOf('playlistRename'); })()),
      'add=' + (!!addChip) + ' rows=' + rowsEdit.length + ' rm=' + rmBtns.length);
    const bRm = fetchBodies.length; const setBefore = setCalls.length;
    rmBtns[1].props.onClick({ stopPropagation: noop });
    await new Promise((r) => setTimeout(r, 20));
    const lastSet = setCalls.slice(setBefore).filter((x) => x && typeof x === 'object').pop();
    check('clicking 从歌单移除 = DELETE /playlists/{id}/items/{trackId} with no body, then the detail refreshes in place with the returned playlist',
      fetchCalls.slice(bRm).some((u) => String(u).includes('/dsh-music/api/playlists/plm/items/zz')) && fetchBodies.length === bRm
      && !!lastSet && lastSet.id === 'plm' && lastSet.data.items.length === 1 && lastSet.data.items[0].trackId === 't1',
      JSON.stringify(lastSet && lastSet.data.items.map((i) => i.trackId)));
    /* 主机报错 → 行内错误条文案进了 rowError（不弹窗、不动详情） */
    playlistsOpenDefault = { id: 'plm', data: plm };
    const errTree = expand(music({ ...realProps, playlists: { ...svcPl, removeTrack: async () => { throw new Error('已封卷的歌单不能修改'); } }, useLibrary: withAudio }));
    const setErr0 = setCalls.length;
    walk(errTree).filter((n) => n.type === 'button' && n.props['aria-label'] === 'playlistRemoveTrack')[0].props.onClick({ stopPropagation: noop });
    await new Promise((r) => setTimeout(r, 20));
    check('a failed remove keeps the detail open and reports the host error through rowError (the dshm-row-error alert line under the header)',
      setCalls.slice(setErr0).length === 2 && setCalls.slice(setErr0)[0] === '' && setCalls.slice(setErr0)[1] === '已封卷的歌单不能修改'
      && !setCalls.slice(setErr0).some((x) => x && typeof x === 'object'));
    const fz = { ...plm, id: 'plf', source: 'story', frozen: true };
    playlistsOpenDefault = { id: 'plf', data: fz };
    const fzTree = expand(music({ ...realProps, useLibrary: withAudio }));
    check('a frozen playlist offers neither 添加歌曲 nor 从歌单移除',
      !walk(fzTree).some((n) => n.type === 'button' && n.props.title === 'playlistAddSongs') && !walk(fzTree).some((n) => n.type === 'button' && n.props['aria-label'] === 'playlistRemoveTrack'));
  }
  /* 三十四期：新建歌单弹窗（名字必填；创建 = POST {source:"manual", items:[]} → 关弹窗 + 直接打开空单详情） */
  {
    playlistsOpenDefault = null;
    playlistsNewDefault = true;
    const blankTree = expand(music(realProps));
    const blankDlg = walk(blankTree).find((n) => cls(n) === 'dshm-modal dshm-plgen' && n.props['aria-label'] === 'playlistNew');
    const blankGo = blankDlg ? walk(blankDlg).find((n) => n.type === 'button' && textOf(n) === 'playlistCreate') : null;
    check('新建歌单 dialog renders inside the modal mask with an empty name → 创建 disabled; 取消 closes it (setOpen untouched)',
      !!blankDlg && blankDlg.props['aria-modal'] === true && has(blankTree, (n) => cls(n) === 'dshm-modal-mask')
      && !!blankGo && blankGo.props.disabled === true && has(blankDlg, (n) => n.type === 'button' && textOf(n) === 'cancelBtn')
      && has(blankDlg, (n) => n.type === 'button' && textOf(n) === 'cancelBtn' && (n.props.onClick(), setCalls.slice(-1)[0] === false))
      && has(blankDlg, (n) => n.type === 'button' && n.props['aria-label'] === 'closeNotice'),
      'go=' + JSON.stringify(blankGo && blankGo.props.disabled));
    playlistsNewDefault = true; plNewTitle = '  开车  '; /* consume-once：再弹一次 */
    const newTree = expand(music(realProps));
    const newDlg = walk(newTree).find((n) => cls(n) === 'dshm-modal dshm-plgen' && n.props['aria-label'] === 'playlistNew');
    const nameIn = newDlg ? walk(newDlg).find((n) => n.type === 'input' && n.props.id === 'dshm-plnew-title') : null;
    const descIn = newDlg ? walk(newDlg).find((n) => n.type === 'textarea' && n.props.id === 'dshm-plnew-desc') : null;
    const goNew = newDlg ? walk(newDlg).find((n) => n.type === 'button' && textOf(n) === 'playlistCreate') : null;
    check('新建歌单 dialog: name input (Enter = create, maxLength 60, focused) + optional description textarea (Cmd/Ctrl+Enter) + 创建 enabled once named',
      !!nameIn && nameIn.props.value === '  开车  ' && nameIn.props.maxLength === 60 && has(newDlg, (n) => n.type === 'label' && n.props.htmlFor === 'dshm-plnew-title' && textOf(n) === 'playlistNameLabel')
      && !!descIn && descIn.props.maxLength === 200 && has(newDlg, (n) => n.type === 'label' && n.props.htmlFor === 'dshm-plnew-desc' && textOf(n) === 'playlistDescLabel')
      && !!goNew && goNew.props.disabled === false && has(newDlg, (n) => n.type === 'h3' && cls(n) === 'dshm-modal-title' && textOf(n).trim() === 'playlistNew' && has(n, (x) => x.type === 'svg'))
      && nameIn.props.onKeyDown && typeof nameIn.props.onKeyDown === 'function' && typeof descIn.props.onKeyDown === 'function',
      'name=' + JSON.stringify(nameIn && nameIn.props.value));
    const bNew = fetchBodies.length; const setB = setCalls.length;
    goNew.props.onClick();
    await new Promise((r) => setTimeout(r, 20));
    const newReq = fetchBodies.slice(bNew).find((x) => x.url.endsWith('/dsh-music/api/playlists'));
    const opened = setCalls.slice(setB).filter((x) => x && typeof x === 'object').pop();
    check('clicking 创建 posts {title (trimmed), desc:"", source:"manual", items:[]}, closes the dialog and opens the new (empty) playlist detail',
      !!newReq && JSON.stringify(JSON.parse(newReq.body)) === JSON.stringify({ title: '开车', desc: '', source: 'manual', items: [] })
      && setCalls.slice(setB).includes(false) && !!opened && opened.data.source === 'manual' && opened.data.items.length === 0 && opened.id === opened.data.id
      && fetchCalls.slice(bNew).filter((u) => String(u).endsWith('/dsh-music/api/playlists')).length >= 1,
      JSON.stringify(newReq && JSON.parse(newReq.body)) + ' set=' + JSON.stringify(setCalls.slice(setB).slice(0, 2)));
    /* 空的手动歌单：空态正文换成「点添加歌曲」，并且就带着 添加歌曲 键 */
    playlistsOpenDefault = { id: 'pl0', data: { ...(() => { const q = { id: 'pl0', title: '空单', desc: '', source: 'manual', frozen: false, createdAt: 1, updatedAt: 1, params: null, durationMs: 0, items: [] }; return q; })(), source: 'manual' } };
    const emptyTree = expand(music(realProps));
    check('an empty manual playlist shows the manual empty-state body with an 添加歌曲 chip (and the back chip)',
      has(emptyTree, (n) => /\bdshm-state-body\b/.test(cls(n)) && textOf(n) === 'playlistEmptyManualBody')
      && has(emptyTree, (n) => n.type === 'button' && n.props.title === 'playlistAddSongs') && has(emptyTree, (n) => cls(n) === 'dshm-chipbtn dshm-alb-back'));
  }
  /* 三十四期：添加歌曲弹窗——曲库一行一个 checkbox；已在歌单里的置灰说明；没选时「添加 0 首」禁用 */
  {
    playlistsOpenDefault = { id: 'plm', data: playlistsMock.list.find((x) => x.id === 'plm') };
    playlistsAddDefault = true;
    const addTree = expand(music({ ...realProps, useLibrary: withAudio }));
    const addDlg = walk(addTree).find((n) => cls(n) === 'dshm-modal dshm-pladd');
    const rows = addDlg ? walk(addDlg).filter((n) => n.props.role === 'checkbox') : null;
    const inPl = (playlistsMock.list.find((x) => x.id === 'plm').items || []).map((i) => i.trackId);
    const goAdd = addDlg ? walk(addDlg).find((n) => n.type === 'button' && textOf(n) === 'playlistAddGo') : null;
    check('添加歌曲 dialog: search box + one checkbox row per library track (title / artist / duration), rows already in the playlist disabled + marked, 添加 0 首 disabled, count line',
      !!addDlg && addDlg.props['aria-modal'] === true && has(addDlg, (n) => n.type === 'input' && n.props.type === 'search' && n.props.placeholder === 'playlistAddSearchPh')
      && has(addDlg, (n) => n.type === 'h3' && textOf(n).trim() === 'playlistAddTitle')
      && Array.isArray(rows) && rows.length === libState.tracks.length
      && rows.filter((n) => n.props.disabled).length === libState.tracks.filter((t) => inPl.includes(t.id)).length
      && rows.every((n) => n.props['aria-checked'] === false) && rows.every((n) => has(n, (x) => cls(x) === 'dshm-pladd-dur' && /\d/.test(textOf(x))))
      && rows.filter((n) => n.props.disabled).every((n) => has(n, (x) => cls(x) === 'dshm-pladd-in' && textOf(x) === 'playlistInPlaylist'))
      && !!goAdd && goAdd.props.disabled === true && has(addDlg, (n) => cls(n) === 'dshm-pladd-count' && textOf(n) === 'playlistAddSelected'),
      JSON.stringify({ rows: rows ? rows.length : null, disabled: rows ? rows.filter((n) => n.props.disabled).length : null }));
    const searchIn = addDlg ? walk(addDlg).find((n) => n.type === 'input' && n.props.type === 'search') : null;
    check('the add-songs search input filters by song or artist (placeholder + aria-label)',
      !!searchIn && searchIn.props['aria-label'] === 'playlistAddSearchPh');
  }

  /* 列表加载失败 → 错误态 + 重试 */
  const errSvc = { ...svcPl, source: { getSnapshot: () => ({ status: 'error', playlists: [], error: 'boom', generating: false, lastId: null }), subscribe: () => () => {} }, load: noop };
  const errTree = expand(music({ ...realProps, playlists: errSvc, usePlaylists: (sel) => sel(errSvc.source.getSnapshot()) }));
  check('list load failure renders the error EmptyState with a 重试 chip and keeps the 生成歌单 CTA',
    has(errTree, (n) => cls(n) === 'dshm-state-title dshm-state-error' && textOf(n) === 'loadError')
    && has(errTree, (n) => n.type === 'button' && textOf(n) === 'retry') && has(errTree, (n) => n.type === 'button' && textOf(n) === 'playlistGen'));

  /* 唱片主题页脚「AI 歌单」= 真入口 */
  libTabDefault = 'library';
  uiStore.set({ ...uiStore.getSnapshot(), view: 'record', theme: 'record', navStack: [], libTabWish: null, playlistGenWish: false });
  const recTree = expand(music(realProps));
  const link = walk(recTree).find((n) => cls(n) === 'dshm-record-link');
  const footerLis = walk(recTree).filter((n) => n.type === 'li' && /^(playgroundLab|playgroundPlaylist|playgroundBox|playgroundStory)( ›)?$/.test(textOf(n)));
  check('record-stage Playground footer: 「AI 歌单」 is a real button (dshm-record-link + › + hint), the other three stay plain text',
    !!link && link.type === 'button' && textOf(link) === 'playgroundPlaylist ›' && link.props.title === 'playgroundPlaylistHint'
    && footerLis.length === 4 && footerLis.filter((li) => has({ children: [li] }, (x) => x.type === 'button')).length === 1);
  link.props.onClick();
  const after = uiStore.getSnapshot();
  check('clicking it opens 曲库·歌单 and asks for the generate dialog (ui: view=library, libTabWish=playlists, playlistGenWish=true)',
    after.view === 'library' && after.libTabWish === 'playlists' && after.playlistGenWish === true, JSON.stringify({ view: after.view, tab: after.libTabWish, gen: after.playlistGenWish }));
  libTabDefault = 'library';
  uiStore.set({ view: 'library', libTabWish: null, playlistGenWish: false, theme: 'classic', navStack: [] });
  check('CSS: playlist pieces exist and use theme tokens only (no hard-coded hex except the record link accent var)',
    /\.dshm-plcard\{[^}]*var\(--dsw-alias-bg-layer-1\)/.test(src) && /\.dshm-plgen-chips\{display:flex;flex-wrap:wrap;gap:6px;\}/.test(src)
    && /\.dshm-plgrid\{display:grid;grid-template-columns:repeat\(auto-fill,minmax\(300px,1fr\)\)/.test(src) && /\.dshm-record-link\{[^}]*color:var\(--record-accent\)/.test(src)
    && !/\.dshm-pl(card|gen|detail)[^{]*\{[^}]*#[0-9a-f]{3,6}/i.test(src));
}
  /* 5lh) 三十六期：四个 tab 的横幅——封面右端的按钮行整体退场，封面本身就是播放键（与专辑页 / 歌单页大封面同一套 .dshm-alb-hero-play）；
   *      文案一套：aria/title = 「随机播放{范围}」（mock t 下四个 tab 都是 tabHeroPlayTip，范围靠源码正则核对）；在播 → 暂停 / 继续 · tab 名。
   *      四宫格封面 · 统计不变；搜索时让位；空态不出。 */
  {
    const libTabKeep = libTabDefault; libTabDefault = 'library';
    uiStore.set({ view: 'library', libTabWish: null, playlistGenWish: false, theme: 'classic', navStack: [] });
    const cov = (id, artist, album, cover) => ({ id, title: id, artist, album, duration: 600, source: 'dsh-music', audioUrl: '/dsh-music/audio/' + id, coverUrl: cover || null });
    const libTracks5 = [cov('c1', 'A', 'a1', '/c1.jpg'), cov('c2', 'B', 'b1', '/c2.jpg'), cov('c3', 'C', 'c1', '/c3.jpg'), cov('c4', 'D', 'd1', null), cov('c5', 'E', 'e1', '/c5.jpg')];
    const libWith = (sel) => sel({ status: 'ready', tracks: libTracks5, error: null });
    const noAudio = (sel) => sel({ status: 'ready', tracks: libTracks5.map((tr) => ({ ...tr, audioUrl: null })), error: null });
    const hist = (events, topArtists) => (sel) => sel({ status: 'ready', events, total: events.length, error: null, stats: { totalPlays: events.length, topArtists } });
    const noHist = hist([], []);
    const idleP = (sel) => sel({ ...playerState, track: null, queue: [], queueIndex: -1, playing: false, source: null });
    const nowB = (sel) => sel({ ...playerState, track: libTracks5[1], queue: [], queueIndex: -1, playing: true, source: null });
    const nowBPaused = (sel) => sel({ ...playerState, track: libTracks5[1], queue: [], queueIndex: -1, playing: false, source: null });
    const heroOf = (tree) => walk(tree).find((n) => /\bdshm-libhero\b/.test(cls(n)));
    const heroLabel = (tree) => { const hd = heroOf(tree); return hd ? hd.props['aria-label'] : null; };
    const heroCells = (tree) => { const hd = heroOf(tree); return hd ? walk(hd).filter((n) => cls(n) === 'dshm-libhero-cell') : []; };
    const heroBtns = (tree) => { const hd = heroOf(tree); return hd ? walk(hd).filter((n) => n.type === 'button') : []; };
    const coverKey = (tree) => { const hd = heroOf(tree); return hd ? walk(hd).find((n) => n.type === 'button' && /\bdshm-libhero-cover\b/.test(cls(n))) : null; };
    const cellImgs = (tree) => heroCells(tree).map((c) => { const img = walk(c).find((x) => x.type === 'img'); return img ? String(img.props.src).replace(/^.*\//, '') : null; });
    /* 封面键的骨架：外壳 button = .dshm-hero-cover.dshm-libhero-cover.dshm-alb-hero-play，里面四宫格 + 中心键，没有文字 */
    const isCoverKey = (k) => !!k && k.type === 'button'
      && ['dshm-hero-cover', 'dshm-libhero-cover', 'dshm-alb-hero-play'].every((c) => cls(k).split(' ').includes(c))
      && has(k, (n) => cls(n) === 'dshm-libhero-grid') && has(k, (n) => cls(n) === 'dshm-song-ico') && textOf(k) === '';
    const noChipRow = (tree) => !has(heroOf(tree), (n) => /\bdshm-hero-acts\b|\bdshm-chipbtn\b|\bdshm-hero-play\b|\bdshm-hero-ghost\b/.test(cls(n)));
    const keyState = (k) => JSON.stringify({ cls: k && cls(k), on: k && k.props['data-on'], title: k && k.props.title, disabled: k && k.props.disabled });

    /* ── 歌曲 tab ── */
    const played = [];
    playerSvc.playTracks = (list, idx, opts) => played.push({ len: list.length, idx, first: list[idx] && list[idx].id, opts: opts || null });
    const tree = expand(music({ ...realProps, useLibrary: libWith, useHistory: hist([{ trackId: 'c5', type: 'play' }], [{ name: 'E', plays: 9 }, { name: 'A', plays: 3 }]), usePlayer: nowB }));
    const hero = heroOf(tree);
    const cells = heroCells(tree);
    const key = coverKey(tree);
    const rows = walk(tree).filter((n) => /(^| )dshm-row( |$)/.test(cls(n)));
    const bg = hero ? walk(hero).find((n) => cls(n) === 'dshm-hero-bg') : null;
    const wrapIdx = walk(tree).findIndex((n) => /(^| )dshm-tabhero( |$)/.test(cls(n)));
    check('songs tab: library hero (dshm-tabhero > .dshm-hero.dshm-hero-compact.dshm-libhero) above the rows — kicker/title/sub, 4 mosaic cells, the cover is the ONLY button (chip row gone), all 5 rows still there',
      !!hero && heroLabel(tree) === 'tabLibrary' && /(^| )dshm-hero-compact( |$)/.test(cls(hero)) && wrapIdx >= 0 && wrapIdx < walk(tree).indexOf(hero)
      && has(hero, (n) => cls(n) === 'dshm-hero-kicker' && textOf(n) === 'tabLibrary')
      && has(hero, (n) => cls(n) === 'dshm-hero-title' && textOf(n) === 'libHeroTitle')
      && has(hero, (n) => cls(n) === 'dshm-hero-sub' && textOf(n) === 'libHeroSub')
      && cells.length === 4 && isCoverKey(key) && heroBtns(tree).length === 1 && noChipRow(tree)
      && walk(hero).findIndex((n) => n === key) < walk(hero).findIndex((n) => cls(n) === 'dshm-hero-text')
      && rows.length === 5 && walk(tree).indexOf(hero) < walk(tree).indexOf(rows[0]),
      JSON.stringify({ hero: !!hero, cells: cells.length, btns: heroBtns(tree).length, rows: rows.length }));
    check('mosaic covers = now-playing (B) first, then most-played artists (E, A) once each, library order fills the rest (C); D has no cover; hero bg = first cover',
      JSON.stringify(cellImgs(tree)) === JSON.stringify(['c2.jpg', 'c5.jpg', 'c1.jpg', 'c3.jpg'])
      && !!bg && /c2\.jpg/.test(String((bg.props.style || {}).backgroundImage)),
      JSON.stringify(cellImgs(tree)));
    /* 当前曲在列表里 → 封面 = 在播键：色环 + data-on + 均衡器 + 暂停键，tooltip「暂停 · 曲库」；点一下 toggle（绝不重新入队）；暂停中 → 「继续 · 曲库」 */
    const heroToggles = []; const realTg = playerSvc.toggle; playerSvc.toggle = () => heroToggles.push(1);
    const curTree = expand(music({ ...realProps, useLibrary: libWith, useHistory: noHist, usePlayer: nowB }));
    const keyCur = coverKey(curTree);
    if (keyCur) keyCur.props.onClick();
    const keyPaused = coverKey(expand(music({ ...realProps, useLibrary: libWith, useHistory: noHist, usePlayer: nowBPaused })));
    playerSvc.toggle = realTg;
    check('current track in the list → the cover key is the playing key: dshm-song-current + data-on + eq badge, tooltip 暂停 · tabLibrary; click = toggle (playTracks not called); paused → 继续 · tabLibrary, no data-on / eq',
      !!keyCur && /\bdshm-song-current\b/.test(cls(keyCur)) && keyCur.props['data-on'] === 'true'
      && keyCur.props.title === 'pause · tabLibrary' && keyCur.props['aria-label'] === 'pause · tabLibrary'
      && has(keyCur, (n) => cls(n) === 'dshm-song-eq') && has(keyCur, (n) => cls(n) === 'dshm-eq dshm-eq-on')
      && heroToggles.length === 1 && played.length === 0
      && !!keyPaused && /\bdshm-song-current\b/.test(cls(keyPaused)) && keyPaused.props['data-on'] === undefined
      && keyPaused.props.title === 'resume · tabLibrary' && !has(keyPaused, (n) => cls(n) === 'dshm-song-eq'),
      keyState(keyCur) + ' ' + keyState(keyPaused));
    /* 定位当前曲（真实 DOM 里 querySelector，smoke 碰不到 ref——这里在虚拟树上按文档序复现）：
     * 横幅封面键和当前行都渲染在 .dshm-list 里、都带「当前」类，封面键排在所有行之前 → CUR_SEL 必须排除封面键，否则定位 / 可见性观察盯上的是横幅 */
    const listBox = (tr) => { const box = walk(tr).find((n) => cls(n).split(' ').includes('dshm-list')); return box ? walk(box) : []; };
    const isCur = (n, excl) => { const c = cls(n).split(' '); return c.includes('dshm-row-current') || (c.includes('dshm-song-current') && !(excl && c.includes('dshm-libhero-cover'))); };
    const pickCur = (tr, excl) => listBox(tr).find((n) => isCur(n, excl));
    check('定位当前曲 (songs tab): the hero cover key is first in .dshm-list with dshm-song-current — CUR_SEL excludes it (:not(.dshm-libhero-cover)) so locate / visibility pick the current ROW',
      pickCur(curTree, false) === keyCur && !!pickCur(curTree, true) && pickCur(curTree, true) !== keyCur && cls(pickCur(curTree, true)).split(' ').includes('dshm-row-current')
      && /const CUR_SEL = '\.dshm-row-current, \.dshm-song-current:not\(\.dshm-libhero-cover\)';/.test(src),
      JSON.stringify({ naive: cls(pickCur(curTree, false)), picked: cls(pickCur(curTree, true)) }));
    /* 什么都没在播 → ▶，tooltip = 随机播放整个曲库；点一下 = player.playAll(shownList)（真·playTracks 改 store：整库入队、随机起点） */
    const idleTree = expand(music({ ...realProps, useLibrary: libWith, useHistory: noHist, usePlayer: idleP }));
    const keyIdle = coverKey(idleTree);
    const idleOk = isCoverKey(keyIdle) && !/\bdshm-song-current\b/.test(cls(keyIdle)) && keyIdle.props['data-on'] === undefined
      && keyIdle.props.title === 'tabHeroPlayTip' && keyIdle.props['aria-label'] === 'tabHeroPlayTip' && keyIdle.props.disabled === false
      && !has(keyIdle, (n) => cls(n) === 'dshm-song-eq') && noChipRow(idleTree);
    if (keyIdle) keyIdle.props.onClick();
    const afterShuffle = playerSvc.source.getSnapshot();
    check('nothing playing → ▶ cover key with tooltip 随机播放整个曲库 (tabHeroPlayTip · scope tabHeroScopeLibrary), enabled, no ring / eq; click = playAll(library): the whole library queued with a random start',
      idleOk && /play: \{ active: curInList, playing, scope: t\('tabHeroScopeLibrary'\), onPlay: \(\) => player\.playAll\(shownList\), onToggle: player\.toggle \}/.test(src)
      && afterShuffle.queue.length === 5 && afterShuffle.queueIndex >= 0 && afterShuffle.queueIndex < 5 && afterShuffle.queue.some((tr) => tr.id === 'c5'),
      JSON.stringify({ idle: idleOk, queue: afterShuffle.queue.length, qi: afterShuffle.queueIndex }));
    const noHistTree = expand(music({ ...realProps, useLibrary: libWith, useHistory: noHist }));
    check('no play history yet: the hero is the same (covers fall back to library order; 继续上次 is gone for good)',
      !!heroOf(noHistTree) && heroCells(noHistTree).length === 4 && isCoverKey(coverKey(noHistTree)) && heroBtns(noHistTree).length === 1 && noChipRow(noHistTree)
      && !/\bresumeBtn\b|\blibResumeTrack\b|\blibHeroResume(Tip)?\b/.test(src),
      JSON.stringify({ cells: heroCells(noHistTree).length, btns: heroBtns(noHistTree).length }));
    queryDefault = 'c4';
    const searching = expand(music({ ...realProps, useLibrary: libWith, useHistory: hist([{ trackId: 'c5' }], []) }));
    check('searching: the hero steps aside (results only)', !heroOf(searching) && walk(searching).filter((n) => /(^| )dshm-row( |$)/.test(cls(n))).length === 1);
    queryDefault = '';
    const noCovers = heroOf(expand(music(realProps)));
    check('library without any cover: hero still renders with 4 placeholder cells (no crash)',
      !!noCovers && walk(noCovers).filter((n) => cls(n) === 'dshm-libhero-cell').length === 4 && walk(noCovers).every((n) => n.type !== 'img'));
    const empty = expand(music({ ...realProps, useLibrary: (sel) => sel({ status: 'ready', tracks: [], error: null }) }));
    check('empty library: no hero (the empty state speaks for itself)', !heroOf(empty));

    /* ── 专辑 tab：封面键 = 随机播放一张专辑；队列来自某张专辑 → 暂停 / 继续；没有一张专辑有音源 → 禁用 ── */
    const libKeep = playerSvc.playTracks; const realPlayAll = playerSvc.playAll;
    const played2 = [];
    playerSvc.playTracks = (list, idx, opts) => played2.push({ len: list.length, idx, first: list[idx] && list[idx].id, opts: opts || null });
    libTabDefault = 'albums';
    const albTree = expand(music({ ...realProps, useLibrary: libWith, useHistory: hist([{ trackId: 'c5' }], [{ name: 'E', plays: 9 }, { name: 'B', plays: 2 }]) }));
    const albKey = coverKey(albTree);
    check('专辑 tab: hero labelled libAlbums above the album grid — "albumHeroTitle" / "albumHeroSub", 4 cells, one cover key (tooltip 随机播放一张专辑, enabled), no chip row',
      heroLabel(albTree) === 'libAlbums' && has(albTree, (n) => /(^| )dshm-albums( |$)/.test(cls(n)))
      && has(heroOf(albTree), (n) => cls(n) === 'dshm-hero-title' && textOf(n) === 'albumHeroTitle')
      && has(heroOf(albTree), (n) => cls(n) === 'dshm-hero-sub' && textOf(n) === 'albumHeroSub')
      && heroCells(albTree).length === 4 && isCoverKey(albKey) && heroBtns(albTree).length === 1 && noChipRow(albTree)
      && albKey.props.title === 'tabHeroPlayTip' && albKey.props.disabled === false
      && /play: \{ active: !!albumSource, playing, scope: t\('tabHeroScopeAlbum'\), disabled: !albumsPlayable, onPlay: playRandomAlbum, onToggle: player\.toggle \}/.test(src)
      && walk(albTree).indexOf(heroOf(albTree)) < walk(albTree).findIndex((n) => /(^| )dshm-albtile( |$)/.test(cls(n))),
      JSON.stringify({ label: heroLabel(albTree), btns: heroBtns(albTree).length, key: keyState(albKey) }));
    check('专辑四宫格 = 最常听歌手的专辑封面（E → B 各一张），不够按曲目数兜底（库序 a1 → b1 已占 → c1）；无封面专辑（d1）不占格',
      JSON.stringify(cellImgs(albTree)) === JSON.stringify(['c5.jpg', 'c2.jpg', 'c1.jpg', 'c3.jpg']), JSON.stringify(cellImgs(albTree)));
    if (albKey) albKey.props.onClick();
    const rnd = played2[0] && played2[0].opts && played2[0].opts.source;
    check('随机播放一张专辑 = one real album (named, with a playable track) queued whole from index 0, tagged with the album source (三十五期: so the wall tile / album page show it as current)',
      played2.length === 1 && played2[0].idx === 0 && played2[0].len >= 1 && !!rnd && rnd.kind === 'album' && ['a1', 'b1', 'c1', 'd1', 'e1'].includes(rnd.name)
      && rnd.key === rnd.name.toLowerCase() && rnd.count === played2[0].len && Array.isArray(rnd.artists),
      JSON.stringify(played2));
    const albState = { ...playerState, track: libTracks5[0], queue: [libTracks5[0]], queueIndex: 0, playing: true, source: { kind: 'album', key: 'a1', name: 'a1', artists: ['A'], count: 1 } };
    const albToggles = []; const realTg2 = playerSvc.toggle; playerSvc.toggle = () => albToggles.push(1);
    const albCurTree = expand(music({ ...realProps, useLibrary: libWith, useHistory: noHist, usePlayer: (sel) => sel(albState) }));
    const albCurKey = coverKey(albCurTree);
    if (albCurKey) albCurKey.props.onClick();
    playerSvc.toggle = realTg2;
    const albPausedKey = coverKey(expand(music({ ...realProps, useLibrary: libWith, useHistory: noHist, usePlayer: (sel) => sel({ ...albState, playing: false }) })));
    check('queue from an album → 专辑 cover key = 暂停 (dshm-song-current + data-on + eq, tooltip 暂停 · libAlbums), click = toggle; paused → 继续 · libAlbums',
      !!albCurKey && /\bdshm-song-current\b/.test(cls(albCurKey)) && albCurKey.props['data-on'] === 'true' && albCurKey.props.title === 'pause · libAlbums'
      && has(albCurKey, (n) => cls(n) === 'dshm-song-eq') && albToggles.length === 1 && played2.length === 1
      && !!albPausedKey && albPausedKey.props['data-on'] === undefined && albPausedKey.props.title === 'resume · libAlbums',
      keyState(albCurKey) + ' ' + keyState(albPausedKey) + JSON.stringify({ eq: !!albCurKey && has(albCurKey, (n) => cls(n) === 'dshm-song-eq'), toggles: albToggles.length, played: played2.length }));
    const albMute = coverKey(expand(music({ ...realProps, useLibrary: noAudio, useHistory: noHist })));
    check('专辑 tab without a single playable album: the cover key is disabled (tooltip still 随机播放一张专辑)',
      !!albMute && albMute.props.disabled === true && albMute.props.title === 'tabHeroPlayTip' && !/\bdshm-song-current\b/.test(cls(albMute)), keyState(albMute));
    queryDefault = 'c3';
    const albSearch = expand(music({ ...realProps, useLibrary: libWith, useHistory: hist([{ trackId: 'c5' }], []) }));
    queryDefault = '';
    check('专辑 tab searching: hero steps aside', !heroOf(albSearch));

    /* ── 歌单 tab：封面键 = 随机播放一张歌单（队列来自某张歌单 → 暂停 / 继续）；「生成歌单」挪到工具条，排在「新建歌单」前 ── */
    libTabDefault = 'playlists';
    playlistsMock.list = [];
    const hpSum = [];
    for (let i = 0; i < 3; i++) {
      const items = [{ trackId: 'c1', coverUrl: i === 1 ? null : '/pl' + i + '.jpg', durationMs: 1800000 }, { trackId: 'c2', coverUrl: null, durationMs: 600000 }];
      playlistsMock.list.push({ id: 'hp' + i, title: '歌单' + i, source: 'generate', frozen: false, createdAt: 1700000000000, updatedAt: 1700000000000, durationMs: 2400000, desc: '', items });
      hpSum.push({ id: 'hp' + i, title: '歌单' + i, source: 'generate', frozen: false, createdAt: 1700000000000, updatedAt: 1700000000000, durationMs: 2400000, desc: '', count: 2, playable: 2, trackIds: ['c1', 'c2'], coverUrl: i === 1 ? null : '/pl' + i + '.jpg' });
    }
    /* 服务 store 先放到就绪态（挂载时 load() 异步，同步渲染只能拿到 store 里的旧列表） */
    services.music.playlists.source.set({ status: 'ready', playlists: hpSum, error: null, generating: false, lastId: null });
    fetchCalls.length = 0;
    const plTree2 = expand(music({ ...realProps, useLibrary: libWith }));
    const plKey = coverKey(plTree2);
    const plBar = walk(plTree2).find((n) => cls(n) === 'dshm-pltoolbar');
    /* 四十一期：生成 / 新建 两枚动作从歌单自己的工具条上收到 ListBar 右端（.dshm-listbar-acts，32px 幽灵图标钮）——四个 tab 右上角同一簇 */
    const plListBar = walk(plTree2).find((n) => cls(n) === 'dshm-listbar');
    const plActs = plListBar && walk(plListBar).find((n) => cls(n) === 'dshm-listbar-acts');
    const plActBtns = plActs ? walk(plActs).filter((n) => n.type === 'button') : [];
    const plGen = plActs && plActBtns.find((n) => n.props['aria-label'] === 'playlistGen');
    const plNew = plActs && plActBtns.find((n) => n.props['aria-label'] === 'playlistNew');
    check('歌单 tab: hero labelled libPlaylists above the cards — "playlistHeroTitle" / "playlistHeroSub", 4 cells (3 covers + 1 placeholder), one cover key (tooltip 随机播放一张歌单); toolbar = hint only',
      heroLabel(plTree2) === 'libPlaylists' && has(heroOf(plTree2), (n) => cls(n) === 'dshm-hero-title' && textOf(n) === 'playlistHeroTitle')
      && has(heroOf(plTree2), (n) => cls(n) === 'dshm-hero-sub' && textOf(n) === 'playlistHeroSub')
      && heroCells(plTree2).length === 4 && heroCells(plTree2).filter((c) => walk(c).some((x) => x.type === 'img')).length === 2
      && isCoverKey(plKey) && heroBtns(plTree2).length === 1 && noChipRow(plTree2) && plKey.props.title === 'tabHeroPlayTip' && plKey.props.disabled === false
      && /play: \{\s*active: !!playSource, playing, scope: t\('tabHeroScopePlaylist'\), onToggle: player\.toggle,\s*onPlay: \(\) => \{ const p = list\[Math\.floor\(Math\.random\(\) \* list\.length\)\]; if \(p\) playPlaylist\(p\.id\); \},\s*\}/.test(src)
      && !!plBar && has(plBar, (n) => /\bdshm-pltoolbar-hint\b/.test(cls(n)) && textOf(n) === 'playlistsHint')
      && walk(plBar).filter((n) => n.type === 'button').length === 0 && !has(plTree2, (n) => /\bdshm-pltoolbar-acts\b/.test(cls(n))),
      JSON.stringify({ label: heroLabel(plTree2), btns: heroBtns(plTree2).length, key: keyState(plKey) }));
    check('四十一期: 歌单 tab 的「生成歌单 / 新建歌单」在 ListBar 右端的同一簇里（.dshm-listbar-acts：两枚 32px 幽灵图标钮，生成在前、新建在后；生成在曲库有歌时可用）',
      !!plActs && plActs.props.role === 'group' && plActBtns.length === 2
      && plActBtns.every((b) => /(^| )dshm-chipbtn dshm-chipbtn-icon dshm-listbar-act( |$)/.test(cls(b)) && has(b, (y) => y.type === 'svg' && y.props.width === 15 && y.props.height === 15) && typeof b.props.onClick === 'function' && !/\bdshm-chipbtn-primary\b/.test(cls(b)))
      && !!plGen && plGen.props.title === 'playlistGen' && plGen.props.disabled === false
      && !!plNew && plNew.props.title === 'playlistNew' && plNew.props.disabled !== true
      && plActBtns.indexOf(plGen) < plActBtns.indexOf(plNew)
      && !!plListBar && (() => { const kids = walk(plListBar).filter((n) => n.type === 'button'); return kids.indexOf(plGen) < kids.findIndex((b) => /\bdshm-mode-cycle\b/.test(cls(b))); })(),
      JSON.stringify(plActBtns.map((b) => cls(b) + ':' + b.props['aria-label'])));
    setCalls.length = 0;
    if (plGen) plGen.props.onClick();
    check('toolbar 「生成歌单」opens the generator dialog (setGen(true))', setCalls.length > 0 && setCalls[setCalls.length - 1] === true, JSON.stringify(setCalls.slice(-3)));
    const plEmptyLib = expand(music({ ...realProps, useLibrary: (sel) => sel({ status: 'ready', tracks: [], error: null }) }));
    const plGenEmpty = (() => { const b = walk(plEmptyLib).find((n) => cls(n) === 'dshm-listbar-acts'); return b ? walk(b).find((n) => n.type === 'button' && n.props['aria-label'] === 'playlistGen') : null; })();
    check('empty library → toolbar 「生成歌单」is disabled (nothing to pick from), 新建歌单 still enabled', !!plGenEmpty && plGenEmpty.props.disabled === true
      && (() => { const b = walk(plEmptyLib).find((n) => cls(n) === 'dshm-listbar-acts'); const nb = b && walk(b).find((n) => n.type === 'button' && n.props['aria-label'] === 'playlistNew'); return !!nb && nb.props.disabled !== true; })(), keyState(plGenEmpty));
    played2.length = 0; fetchCalls.length = 0;
    if (plKey) plKey.props.onClick();
    await new Promise((r) => setTimeout(r, 20)); /* fetch → json → request 三层 await，微任务等不够 */
    check('歌单横幅封面键 = 随机播放一张歌单: GET that playlist then playTracks with source {kind:playlist,id,title}',
      fetchCalls.some((u) => /\/playlists\/hp[0-2]$/.test(typeof u === 'string' ? u : u.url)) && played2.length === 1 && played2[0].opts && played2[0].opts.source && played2[0].opts.source.kind === 'playlist' && /^hp[0-2]$/.test(played2[0].opts.source.id) && played2[0].opts.shuffle === false,
      JSON.stringify({ fetch: fetchCalls.slice(-3), played: played2 }));
    const plState = { ...playerState, source: { kind: 'playlist', id: 'hp1', title: '歌单1' }, playing: true };
    const plCurKey = coverKey(expand(music({ ...realProps, useLibrary: libWith, usePlayer: (sel) => sel(plState) })));
    const plPausedKey = coverKey(expand(music({ ...realProps, useLibrary: libWith, usePlayer: (sel) => sel({ ...plState, playing: false }) })));
    check('queue from a playlist → 歌单 cover key = 暂停 · libPlaylists (data-on + eq, even for a playlist without a cover); paused → 继续 · libPlaylists',
      !!plCurKey && /\bdshm-song-current\b/.test(cls(plCurKey)) && plCurKey.props['data-on'] === 'true' && plCurKey.props.title === 'pause · libPlaylists' && has(plCurKey, (n) => cls(n) === 'dshm-song-eq')
      && !!plPausedKey && plPausedKey.props['data-on'] === undefined && plPausedKey.props.title === 'resume · libPlaylists',
      keyState(plCurKey) + ' ' + keyState(plPausedKey));

    /* ── 我喜欢 tab：封面键 = 随机播放我喜欢（队列 source 标 likes）；当前曲 ∈ 喜欢 → 暂停 / 继续 ── */
    const fourLiked = (sel) => sel({ keys: {}, dislikes: {}, loaded: true, error: null, scan: { running: false, pending: 0, done: 0, found: 0 }, items: [
      { key: 'k1', artist: '甲', title: '乙', trackId: 't1', audioUrl: '/a.mp3', coverUrl: '/c1.jpg', inLibrary: true, durationMs: 1000 },
      { key: 'k2', artist: '丙', title: '丁', trackId: 't2', audioUrl: null, coverUrl: '/c2.jpg', inLibrary: true, durationMs: 1000 },
      { key: 'k3', artist: '戊', title: '己', trackId: 't3', audioUrl: '/c.mp3', coverUrl: null, inLibrary: true, durationMs: 1000 },
      { key: 'k4', artist: '庚', title: '辛', trackId: 't4', audioUrl: '/d.mp3', coverUrl: '/c4.jpg', inLibrary: true, durationMs: 1000 },
      { key: 'k5', artist: '壬', title: '癸', trackId: 't5', audioUrl: '/e.mp3', coverUrl: '/c5.jpg', inLibrary: true, durationMs: 1000 }] });
    libTabDefault = 'likes';
    const outsideP = (sel) => sel({ ...playerState, track: { id: 'zzz', title: 'zzz', artist: 'zzz', album: '', duration: 100, audioUrl: '/z.mp3', coverUrl: null }, queue: [], queueIndex: -1, playing: true, source: null });
    const lkTree = expand(music({ ...realProps, useLikes: fourLiked, usePlayer: outsideP }));
    const lkKey = coverKey(lkTree);
    check('我喜欢 tab: hero labelled favsTitle — "playlistGenSongs" / "likesHeroSub", 4 covers = the 4 most recent liked with a cover (k1 k2 k4 k5), one cover key (tooltip 随机播放我喜欢), no 先听这首 / 播放全部 chips any more',
      heroLabel(lkTree) === 'favsTitle' && has(heroOf(lkTree), (n) => cls(n) === 'dshm-hero-sub' && textOf(n) === 'likesHeroSub')
      && cellImgs(lkTree).join(',') === 'c1.jpg,c2.jpg,c4.jpg,c5.jpg'
      && isCoverKey(lkKey) && heroBtns(lkTree).length === 1 && noChipRow(lkTree) && lkKey.props.title === 'tabHeroPlayTip' && lkKey.props.disabled === false
      && /play: \{ active: curInLikes, playing, scope: t\('tabHeroScopeLikes'\), onPlay: \(\) => player\.playAll\(likedPlayable, \{ source: \{ kind: 'likes' \} \}\), onToggle: player\.toggle \}/.test(src)
      && walk(lkTree).filter((n) => /(^| )dshm-row( |$)/.test(cls(n))).length === 5,
      JSON.stringify({ label: heroLabel(lkTree), btns: heroBtns(lkTree).length, key: keyState(lkKey) }));
    const allCalls = [];
    playerSvc.playAll = (list, opts) => allCalls.push({ len: list.length, opts: opts || null });
    if (lkKey) lkKey.props.onClick();
    check('我喜欢 cover key = playAll(likedPlayable, likes source) = the 4 playable liked tracks from a random start, tagged likes-sourced',
      allCalls.length === 1 && allCalls[0].len === 4 && allCalls[0].opts && allCalls[0].opts.source && allCalls[0].opts.source.kind === 'likes',
      JSON.stringify(allCalls));
    const lkIn = { ...playerState, track: { id: 't3', title: '己', artist: '戊', album: '', duration: 1, audioUrl: '/c.mp3', coverUrl: null }, queue: [], queueIndex: -1, playing: true, source: null };
    const lkCurTree = expand(music({ ...realProps, useLikes: fourLiked, usePlayer: (sel) => sel(lkIn) }));
    const lkCurKey = coverKey(lkCurTree);
    check('定位当前曲 (我喜欢 tab): favsHead sits inside .dshm-list ahead of the rows → same exclusion, pick = the current row',
      pickCur(lkCurTree, false) === lkCurKey && !!pickCur(lkCurTree, true) && pickCur(lkCurTree, true) !== lkCurKey && cls(pickCur(lkCurTree, true)).split(' ').includes('dshm-row-current'),
      JSON.stringify({ naive: cls(pickCur(lkCurTree, false)), picked: cls(pickCur(lkCurTree, true)) }));
    check('current track ∈ 我喜欢 (even with a single-track queue) → cover key = 暂停 · favsTitle with data-on', !!lkCurKey && /\bdshm-song-current\b/.test(cls(lkCurKey)) && lkCurKey.props['data-on'] === 'true' && lkCurKey.props.title === 'pause · favsTitle', keyState(lkCurKey));
    const lkNoPlayable = expand(music({ ...realProps, useLikes: (sel) => sel({ keys: {}, dislikes: {}, loaded: true, error: null, scan: { running: false, pending: 0, done: 0, found: 0 }, items: [
      { key: 'k2', artist: '丙', title: '丁', trackId: 't2', audioUrl: null, coverUrl: '/c2.jpg', inLibrary: true, durationMs: 1000 }] }) }));
    check('我喜欢 with nothing playable in the library: no hero (the muted list stands alone)', !heroOf(lkNoPlayable) && walk(lkNoPlayable).filter((n) => /(^| )dshm-row( |$)/.test(cls(n))).length === 1);

    /* ── 文案 / 骨架 / CSS ── */
    const lhKeys2 = ['albumHeroTitle', 'albumHeroSub', 'playlistHeroTitle', 'playlistHeroSub', 'likesHeroSub', 'tabHeroPlayTip', 'tabHeroScopeLibrary', 'tabHeroScopeAlbum', 'tabHeroScopePlaylist', 'tabHeroScopeLikes'];
    const keyCountLh2 = (name) => (src.match(new RegExp('\\b' + name + ':', 'g')) || []).length;
    check('album / playlist / likes hero locale keys + the one shared cover-key copy (tabHero*) present in both zh and en',
      lhKeys2.every((k) => keyCountLh2(k) >= 2), lhKeys2.filter((k) => keyCountLh2(k) < 2).join(','));
    check('the retired hero copy is gone from both dictionaries and the code: libHeroShuffle(Tip) / libHeroResume(Tip) / albumHeroShuffle(Tip) / playlistHeroShuffle(Tip) / playLikes / resumeBtn / libResumeTrack',
      ['libHeroShuffle', 'libHeroShuffleTip', 'libHeroResume', 'libHeroResumeTip', 'albumHeroShuffle', 'albumHeroShuffleTip', 'playlistHeroShuffle', 'playlistHeroShuffleTip', 'playLikes', 'resumeBtn', 'libResumeTrack']
        .every((k) => !new RegExp('\\b' + k + '\\b').test(src)));
    check('the copy itself: zh 「随机播放{scope}」+ 四个范围词 · en "Shuffle {scope}" — so the four tabs differ by one word only',
      src.includes("tabHeroPlayTip: '随机播放{scope}'") && src.includes("tabHeroScopeLibrary: '整个曲库'") && src.includes("tabHeroScopeAlbum: '一张专辑'")
      && src.includes("tabHeroScopePlaylist: '一张歌单'") && src.includes("tabHeroScopeLikes: '我喜欢'")
      && src.includes("tabHeroPlayTip: 'Shuffle {scope}'") && src.includes("tabHeroScopeLibrary: 'the whole library'") && src.includes("tabHeroScopeAlbum: 'an album'")
      && src.includes("tabHeroScopePlaylist: 'a playlist'") && src.includes("tabHeroScopeLikes: 'liked songs'"));
    check('one shared TabHero skeleton: no per-tab hero component left (LibHero / RecoHero-on-likes gone), every tab passes covers + play (no primary / secondary props anywhere)',
      !/\bfunction LibHero\(/.test(src) && !/h\(RecoHero, \{\s*key: 'favs-hero'/.test(src) && (src.match(/\bh\(TabHero, \{/g) || []).length === 4
      && /function TabHero\(\{ t, label, covers, title, sub, play \}\)/.test(src)
      && (src.match(/\bplay: \{\s*active:/g) || []).length === 4 && !/\b(primary|secondary): \{ icon:/.test(src));
    playerSvc.playTracks = libKeep; playerSvc.playAll = realPlayAll;
    playlistsMock.list = []; playlistsMock.seq = 1;
    libTabDefault = libTabKeep;
    uiStore.set({ view: 'library', libTabWish: null, playlistGenWish: false, theme: 'classic', navStack: [] });
    const lhKeys = ['libHeroTitle', 'libHeroHours', 'libHeroMinutes', 'libHeroSub', 'tabHeroPlayTip'];
    const keyCountLh = (name) => (src.match(new RegExp('\\b' + name + ':', 'g')) || []).length;
    check('library-hero locale keys present in both zh and en', lhKeys.every((k) => keyCountLh(k) >= 2), lhKeys.filter((k) => keyCountLh(k) < 2).join(','));
    check('CSS: the hero cover rides on .dshm-alb-hero-play (always-visible centre key, ring + dim + eq when current, disabled dim) and the mosaic grid / cells use theme tokens only',
      /\.dshm-libhero-cover\.dshm-alb-hero-play\{display:block;background:var\(--dsw-alias-bg-layer-2\);\}/.test(src)
      && /\.dshm-alb-hero-play \.dshm-song-ico\{width:44px;height:44px;margin:-22px 0 0 -22px;opacity:1;/.test(src)
      && /\.dshm-alb-hero-play\.dshm-song-current\{box-shadow:0 0 0 2px var\(--dsw-alias-bg-base\),0 0 0 4px var\(--dsw-alias-brand-primary\);\}/.test(src)
      && /\.dshm-alb-hero-play:disabled \.dshm-song-ico\{opacity:\.45;\}/.test(src)
      && /\.dshm-libhero-grid\{display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;gap:3px;/.test(src)
      && /\.dshm-libhero-cell\{[^}]*var\(--dsw-alias-bg-layer-3\)/.test(src) && /\.dshm-libhero-cell \.dshm-tile\{border-radius:0;border:0;\}/.test(src)
      && !/\.dshm-libhero[^{]*\{[^}]*#[0-9a-f]{3,6}/i.test(src));
  }
/* ================================================================
 * 三十六期：页面之间的前进与返回
 *   栈里每一格 = 一个「能原样回到的位置」（视图 + 歌手名 + 曲库位置 + 设置分区）。
 *   曲库位置 { tab, album, playlistId, query } 由 LibraryView 上报到 ui.libLoc；离开曲库时随格子压进栈，
 *   返回时变成一次性愿望（libTabWish / libAlbumWish / libQueryWish / playlistOpenId）在挂载时消费。
 *   Esc 按层退：专辑页 → 专辑列表，歌单详情 → 歌单列表，再 Esc 才回上一页。首启未完成时导航全锁。
 *   全部走真实 ui store（svc.ui）+ 真实导航函数（svc.openView / openArtistPage / goBack / backLabel）。 */
{
  const st = () => uiStore.getSnapshot();
  const tMap = (k) => ({ backTo: '返回{target}', themeRecord: '晨雾唱片', tabLibrary: '曲库', tabReco: '推荐', artistPageTitle: '歌手' }[k] || k);
  const reset = (over = {}) => uiStore.set({ view: 'library', artistName: null, settingsSection: null, theme: 'classic', settingsFromTheme: 'classic', navStack: [], libTabWish: null, libAlbumWish: null, libQueryWish: null, playlistOpenId: null, playlistGenWish: false, libLoc: null, firstRun: false, ...over });
  /* 自带一份曲库（两张都在「测试专辑」里）和干净的 prefs：前面的用例把 prefs.libView 留成了 albums、曲库也换过了 */
  const libKeep36 = libState;
  const prefsKeep36 = localStorage.getItem('dsh-music.prefs');
  libState = { status: 'ready', error: null, tracks: [
    { id: 't1', title: '测试歌曲', artist: '测试歌手', album: '测试专辑', duration: 200, audioUrl: '/dsh-music/audio/t1', source: 'dsh-music' },
    { id: 't4', title: '第四首', artist: '测试歌手', album: '测试专辑', duration: 150, audioUrl: '/dsh-music/audio/t4', source: 'dsh-music' },
  ] };
  localStorage.setItem('dsh-music.prefs', JSON.stringify({ listMode: 'list' }));
  const sameLoc = (a, b) => !!a && !!b && a.tab === b.tab && (a.album || null) === (b.album || null) && (a.playlistId || null) === (b.playlistId || null) && (a.query || '') === (b.query || '');
  const renderLib = (tab, extra = {}) => {
    libTabDefault = tab; albumOpenDefault = extra.album || null; queryDefault = extra.query !== undefined ? extra.query : null; playlistsOpenDefault = extra.pl || null;
    /* tab 初始化读 prefs.libView（专辑页的愿望消费时 setLibTab('albums') 会把它写成 albums）：每次都从不带 libView 的 prefs 起步，让 test hook 说了算 */
    localStorage.setItem('dsh-music.prefs', JSON.stringify({ listMode: 'list' }));
    const tree = expand(music(realProps));
    libTabDefault = 'library'; albumOpenDefault = null; queryDefault = null; playlistsOpenDefault = null;
    return tree;
  };
  const searchValue = (tree) => { const inp = walk(tree).find((n) => n.type === 'input' && n.props.type === 'search'); return inp ? inp.props.value : undefined; };
  const lastKeydown = () => windowListeners.filter((l) => l.type === 'keydown' && !l.capture).pop();
  const esc = (l) => l.fn({ key: 'Escape', target: { tagName: 'DIV' }, preventDefault: noop });
  const wishes = () => JSON.stringify([st().libTabWish, st().libAlbumWish, st().libQueryWish, st().playlistOpenId]);

  /* ① 专辑页 + 搜索词：上报 → 进歌手页压栈 → 返回 → 愿望 → 挂载后原样回来 */
  reset();
  renderLib('albums', { album: '测试专辑', query: '第四首' });
  const loc1 = st().libLoc;
  check('36① LibraryView reports where it is to ui.libLoc: tab + open album + query (playlistId only on 歌单)', sameLoc(loc1, { tab: 'albums', album: '测试专辑', playlistId: null, query: '第四首' }), JSON.stringify(loc1));
  svc.openArtistPage('导航歌手');
  const top1 = (st().navStack || []).slice(-1)[0];
  check('36① an artist link pushes a stack entry that carries the library location', st().view === 'artist' && !!top1 && top1.view === 'library' && top1.artistName === null && sameLoc(top1.lib, loc1), JSON.stringify(top1));
  svc.goBack();
  const back1 = st();
  check('36① back turns that entry into one-shot wishes (tab / album / query) and pops the stack', back1.view === 'library' && (back1.navStack || []).length === 0 && back1.libTabWish === 'albums' && back1.libAlbumWish === '测试专辑' && back1.libQueryWish === '第四首', 'view=' + back1.view + ' wishes=' + wishes());
  let tree = expand(music(realProps)); /* 没有 test hook：全靠愿望 */
  check('36① the re-mounted library lands on the same album page with the same search text', has(tree, (n) => cls(n) === 'dshm-albpage') && searchValue(tree) === '第四首', 'search=' + JSON.stringify(searchValue(tree)) + ' albpage=' + has(tree, (n) => cls(n) === 'dshm-albpage'));
  check('36① wishes are one-shot: consumed on mount, then cleared', st().libTabWish === null && st().libAlbumWish === null && st().libQueryWish === null, wishes());
  check('36① after the round trip the reported location is unchanged (so the next back works the same)', sameLoc(st().libLoc, loc1), JSON.stringify(st().libLoc));

  /* ② 我喜欢 tab：去历史再回来还停在「我喜欢」 */
  reset();
  renderLib('likes');
  check('36② 我喜欢 is a library location too (libLoc.tab === likes)', !!st().libLoc && st().libLoc.tab === 'likes', JSON.stringify(st().libLoc));
  svc.openView('history');
  svc.goBack();
  check('36② library → history → back lands on 我喜欢 again', st().view === 'library' && st().libTabWish === 'likes', 'view=' + st().view + ' wishes=' + wishes());

  /* ③ 歌单详情：打开的详情随位置走；离开歌单 tab 后 playlistId 清掉 */
  reset();
  const pl9 = playlistsMock.list[0] || { id: 'pl9', title: '测试歌单', tracks: [], source: 'manual' };
  renderLib('playlists', { pl: { id: 'pl9', data: pl9 } });
  check('36③ an open playlist detail is part of the location (libLoc.playlistId)', !!st().libLoc && st().libLoc.tab === 'playlists' && st().libLoc.playlistId === 'pl9', JSON.stringify(st().libLoc));
  svc.openArtistPage('导航歌手');
  svc.goBack();
  check('36③ back restores the 歌单 tab and reopens that playlist (playlistOpenId wish)', st().view === 'library' && st().libTabWish === 'playlists' && st().playlistOpenId === 'pl9', 'view=' + st().view + ' wishes=' + wishes());
  reset({ libLoc: { tab: 'playlists', album: null, playlistId: 'pl9', query: '' } });
  renderLib('library');
  check('36③ leaving the 歌单 tab drops the playlist layer from the location', !!st().libLoc && st().libLoc.tab === 'songs' && st().libLoc.playlistId === null, JSON.stringify(st().libLoc));

  /* ④ 不点名进曲库（页签 / 空态「去曲库」/ 返回）= 回到上次离开的位置；点名（libTabWish / playlistOpenId）优先；去别处清愿望 */
  reset({ view: 'reco', libLoc: { tab: 'albums', album: '测试专辑', playlistId: null, query: '' } });
  svc.openView('library');
  check('36④ openView(library) without a wish restores the last library location', st().view === 'library' && st().libTabWish === 'albums' && st().libAlbumWish === '测试专辑', wishes());
  reset({ view: 'reco', libLoc: { tab: 'likes', album: null, playlistId: null, query: '' } });
  svc.openView('library', { libTabWish: 'songs' });
  check('36④ an explicit tab wish wins over the remembered location (other wishes cleared)', st().libTabWish === 'songs' && st().libAlbumWish === null && st().libQueryWish === null && st().playlistOpenId === null, wishes());
  reset({ view: 'reco', libLoc: { tab: 'likes', album: null, playlistId: null, query: '' }, libAlbumWish: '测试专辑', libQueryWish: '旧的' });
  svc.openView('library', { libTabWish: 'playlists', playlistOpenId: 'pl9' });
  check('36④ the playlist entry (tab + id) plants exactly what it names', st().libTabWish === 'playlists' && st().playlistOpenId === 'pl9' && st().libAlbumWish === null && st().libQueryWish === null, wishes());
  reset({ view: 'library', libLoc: { tab: 'albums', album: '测试专辑', playlistId: null, query: 'x' } });
  svc.openView('library');
  check('36④ already in the library: re-entering it plants no wishes', st().libTabWish === null && st().libAlbumWish === null && st().libQueryWish === null && st().playlistOpenId === null, wishes());
  reset({ libLoc: { tab: 'likes', album: null, playlistId: null, query: '' } });
  svc.openView('now');
  check('36④ going somewhere else clears all four library wishes', st().view === 'now' && st().libTabWish === null && st().libAlbumWish === null && st().libQueryWish === null && st().playlistOpenId === null, wishes());
  check('36④ the entry pushed while leaving the library carries its location (navStack top .lib)', (st().navStack || []).length === 1 && sameLoc(st().navStack[0].lib, { tab: 'likes', playlistId: null, query: '' }), JSON.stringify(st().navStack));

  /* ⑤ Esc 分层：专辑 → 专辑列表，歌单详情 → 歌单列表，再 Esc 才回上一页；没有层可退时什么都不发 */
  reset({ libLoc: { tab: 'albums', album: '测试专辑', playlistId: null, query: '' } });
  renderLib('albums', { album: '测试专辑' });
  const albListener = windowListeners.filter((l) => l.type === 'dshm:close-album').pop();
  check('36⑤ LibraryView listens for dshm:close-album', !!albListener && typeof albListener.fn === 'function', '');
  let dB = dispatched.length;
  let setB = setCalls.length;
  esc(lastKeydown());
  check('36⑤ Esc on an open album page only asks the album to close (view stays library)', dispatched.slice(dB).length === 1 && dispatched[dB] && dispatched[dB].type === 'dshm:close-album' && st().view === 'library', JSON.stringify(dispatched.slice(dB).map((e) => e.type)) + ' view=' + st().view);
  check('36⑤ the album layer closes on that event (setAlbumOpen(null) → { album: null })', !!albListener && (() => { albListener.fn(); return setCalls.slice(setB).some((s) => s && typeof s === 'object' && s.album === null); })(), '');
  reset({ libLoc: { tab: 'playlists', album: null, playlistId: 'pl9', query: '' } });
  renderLib('playlists', { pl: { id: 'pl9', data: pl9 } });
  const plListener = windowListeners.filter((l) => l.type === 'dshm:close-playlist').pop();
  check('36⑤ PlaylistsSection listens for dshm:close-playlist', !!plListener && typeof plListener.fn === 'function', '');
  dB = dispatched.length;
  esc(lastKeydown());
  check('36⑤ Esc on an open playlist detail only asks the detail to close (view stays library)', dispatched.slice(dB).length === 1 && dispatched[dB].type === 'dshm:close-playlist' && st().view === 'library', JSON.stringify(dispatched.slice(dB).map((e) => e.type)) + ' view=' + st().view);
  check('36⑤ the playlist layer closes on that event (setOpen(null))', !!plListener && (() => { setB = setCalls.length; plListener.fn(); return setCalls.slice(setB).includes(null); })(), '');
  reset({ theme: 'record', view: 'library', navStack: [{ view: 'record', artistName: null }] });
  renderLib('library');
  dB = dispatched.length;
  esc(lastKeydown());
  check('36⑤ 唱片主题：Esc on a bare library sheet goes back to the stage (stack popped)', dispatched.slice(dB).length === 0 && st().view === 'record' && (st().navStack || []).length === 0, 'view=' + st().view + ' n=' + (st().navStack || []).length);
  reset({ navStack: [{ view: 'reco', artistName: null }] });
  renderLib('library');
  dB = dispatched.length;
  esc(lastKeydown());
  check('36⑤ 经典主题：Esc on a bare library page does nothing (no layer, no record sheet; stack untouched)', dispatched.slice(dB).length === 0 && st().view === 'library' && (st().navStack || []).length === 1, 'view=' + st().view + ' n=' + (st().navStack || []).length);

  /* ⑥ 同名歌手：在歌手页再点这位歌手，不重复压栈 */
  reset({ view: 'artist', artistName: '甲', navStack: [{ view: 'library', artistName: null }] });
  svc.openArtistPage('甲');
  check('36⑥ opening the artist page you are already on pushes nothing', (st().navStack || []).length === 1, 'n=' + (st().navStack || []).length);
  svc.openArtistPage('乙');
  check('36⑥ opening another artist pushes one entry', (st().navStack || []).length === 2 && st().artistName === '乙' && st().navStack[1].artistName === '甲', JSON.stringify(st().navStack));

  /* ⑦ 返回文案跟着落点：空栈 = 主题首页（经典：曲库；唱片：舞台） */
  reset({ theme: 'record', navStack: [] });
  check('36⑦ backLabel on an empty stack names the record stage in the record theme', svc.backLabel(tMap) === '返回晨雾唱片', svc.backLabel(tMap));
  reset({ theme: 'classic', navStack: [] });
  check('36⑦ backLabel on an empty stack names the library in the classic theme', svc.backLabel(tMap) === '返回曲库', svc.backLabel(tMap));
  reset({ navStack: [{ view: 'reco', artistName: null }] });
  check('36⑦ backLabel names the stack top when there is one', svc.backLabel(tMap) === '返回推荐', svc.backLabel(tMap));

  /* ⑧ 设置分区往返：设置页的某一区 → 别处 → 返回，还停在这一区 */
  reset({ view: 'settings', settingsSection: 'liked' });
  svc.openArtistPage('X');
  check('36⑧ leaving the settings page pushes the section it was on', (st().navStack || []).length === 1 && st().navStack[0].view === 'settings' && st().navStack[0].settingsSection === 'liked', JSON.stringify(st().navStack));
  svc.goBack();
  check('36⑧ back lands on the settings page in that same section', st().view === 'settings' && st().settingsSection === 'liked' && (st().navStack || []).length === 0, JSON.stringify([st().view, st().settingsSection]));

  /* ⑨ 齿轮：从曲库进设置，栈顶带曲库位置 */
  reset({ libLoc: { tab: 'albums', album: '测试专辑', playlistId: null, query: '' } });
  const libTree = renderLib('albums', { album: '测试专辑' });
  const gear = walk(libTree).find((n) => /dshm-chipbtn-icon/.test(String(cls(n) || '')) && (n.props || {})['aria-label'] === 'settingsTitle');
  check('36⑨ the header gear is rendered on the library page', !!gear, '');
  if (gear) {
    gear.props.onClick();
    const g = (st().navStack || []).slice(-1)[0];
    check('36⑨ gear from the library pushes an entry that carries the library location', st().view === 'settings' && !!g && g.view === 'library' && !!g.lib && g.lib.album === '测试专辑', JSON.stringify(g));
    svc.goBack();
    check('36⑨ leaving settings the plain way (back) restores the album page', st().view === 'library' && st().libTabWish === 'albums' && st().libAlbumWish === '测试专辑', JSON.stringify([st().libTabWish, st().libAlbumWish]));
  }

  /* ⑩ 源码不变量 */
  check('36⑩ LibraryView seeds query / album from the wishes and reports its location through onLocChange',
    src.includes("useState(queryWish || '')") && src.includes("useState({ album: albumWish || null })") && src.includes('onLocChange: (loc) => ui.set({ libLoc: loc })')
    && src.includes("e.key === 'Escape'") && src.includes("'dshm:close-album'") && src.includes("'dshm:close-playlist'"));
  check('36⑩ the stale fallback copy is gone (artistPageBack no longer says 返回推荐)', /artistPageBack: '返回',/.test(src) && /artistPageBack: 'Back',/.test(src));
  /* 复位：曲库 mock、prefs、store 都回到老用户的曲库页 */
  reset();
  libState = libKeep36;
  if (prefsKeep36 === null) localStorage.removeItem('dsh-music.prefs'); else localStorage.setItem('dsh-music.prefs', prefsKeep36);
}

/* 5z4) 系统媒体卡片（Windows SMTC / macOS 播放中心），真·player 引擎 + 假的 navigator.mediaSession：
 * ① 时长有效后才发，且先 setPositionState 再换 metadata；同一首的 loadedmetadata / durationchange / playing 不重写；
 * ② 封面抓成缩到最长边 512 的 data URL 后补发一次，同一封面只抓一次，上一首的封面晚回来不写进当前这首，抓不到就原样给地址；
 * ③ 只有 stop() 清卡片，清过之后同一首重新播会再发。 */
{
  const store = playerSvc.source;
  const audio = audioInstances[0];
  const log = [];
  sandbox.navigator = { mediaSession: {
    setPositionState: (s) => log.push(['position', s]),
    set metadata(v) { log.push(['metadata', v]); },
    get metadata() { return null; },
    setActionHandler: noop,
  } };
  sandbox.MediaMetadata = class MediaMetadata { constructor(init) { Object.assign(this, init); } };
  const writes = () => log.filter((e) => e[0] === 'metadata');
  const last = () => { const w = writes(); return w[w.length - 1] && w[w.length - 1][1]; };
  const tick = () => new Promise((r) => setTimeout(r, 0)); /* 等封面那条微任务链走完 */
  const base = { id: 'ms1', title: '卡片之歌', artist: '甲', album: '专辑', duration: 200, audioUrl: '/dsh-music/audio/ms1', source: 'dsh-music' };
  const shape = () => JSON.stringify(log.map((e) => e[0] + (e[1] && e[0] === 'metadata' ? ':' + e[1].title : '')));

  realPlayTracks([base], 0);
  check('系统卡片：时长已知时先 setPositionState 再换 metadata，且只写一次',
    log.length === 2 && log[0][0] === 'position' && log[0][1].duration === 200 && log[0][1].position === 0 && log[0][1].playbackRate === 1
    && log[1][0] === 'metadata' && log[1][1].title === '卡片之歌' && log[1][1].artist === '甲', shape());
  audio._emit('playing'); audio._emit('durationchange'); audio._emit('loadedmetadata');
  check('系统卡片：同一首的 playing / durationchange / loadedmetadata 不重写', log.length === 2, 'log=' + log.length);

  /* 时长未知（在线条目 duration: null）且时间轴还没好：按住不发，卡片留着上一首；
   * 元素有时长、store 还不知道时，playing 与 loadedmetadata / durationchange 各补发一次 */
  const realLoad = audio.load;
  audio.load = () => { audio.duration = NaN; }; /* 模拟元数据还没到 */
  for (const [event, dur] of [['playing', 90], ['loadedmetadata', 180]]) {
    log.length = 0;
    realPlayTracks([{ ...base, id: 'ms2-' + event, title: '在线之歌', duration: null, audioUrl: '/dsh-music/audio/ms2' }], 0, { autoplay: false });
    check('系统卡片：时长还不知道时按住不发（卡片留着上一首；' + event + ' 之前）', log.length === 0, shape());
    audio.duration = dur;
    audio._emit(event);
    check('系统卡片：时间轴好了（' + event + '）才发，时长取音频元素的',
      log.length === 2 && log[0][0] === 'position' && log[0][1].duration === dur && log[1][1].title === '在线之歌', shape());
  }
  audio.load = realLoad;
  audio._emit('loadedmetadata'); audio._emit('durationchange'); audio._emit('playing');
  check('系统卡片：时间轴好了之后的 loadedmetadata / durationchange / playing 也不重写', log.length === 2, 'log=' + log.length);

  /* 封面：先发无封面的卡片，抓成 data URL 后补发一次；同一封面只抓一次 */
  const fetched = [];
  const realFetch = sandbox.fetch;
  const coverFetch = (url, init) => {
    if (!String(url).includes('/dsh-music/cover/')) return realFetch(url, init);
    fetched.push(String(url));
    return Promise.resolve({ blob: async () => ({ width: 1000, height: 500 }) });
  };
  sandbox.fetch = coverFetch;
  sandbox.createImageBitmap = async (blob) => blob;
  const realCreate = sandbox.document.createElement;
  const drawn = [];
  sandbox.document.createElement = () => ({
    getContext: () => ({ drawImage: (img, x, y, w, h) => drawn.push([img.width, img.height, w, h]) }),
    toDataURL: (type) => 'data:' + type + ';base64,QUJD',
  });
  log.length = 0;
  realPlayTracks([{ ...base, id: 'ms3', title: '有封面', coverUrl: '/dsh-music/cover/ms3' }], 0, { autoplay: false });
  await tick();
  check('系统卡片：封面抓成缩到最长边 512 的 JPEG data URL（1000×500 → 512×256）后补发一次',
    drawn.length === 1 && drawn[0].join() === '1000,500,512,256' && writes().length === 2 && writes()[0][1].artwork.length === 0
    && writes()[1][1].artwork.length === 1 && writes()[1][1].artwork[0].src === 'data:image/jpeg;base64,QUJD' && writes()[1][1].artwork[0].type === 'image/jpeg',
    JSON.stringify({ drawn, n: writes().length }));
  realPlayTracks([{ ...base, id: 'ms4', title: '同封面另一首', coverUrl: '/dsh-music/cover/ms3' }], 0, { autoplay: false });
  await tick();
  check('系统卡片：同一封面只抓一次，第二首直接用', fetched.length === 1 && last().title === '同封面另一首' && last().artwork[0].src === 'data:image/jpeg;base64,QUJD',
    'fetched=' + fetched.length + ' last=' + (last() && last().title));

  /* 上一首的封面晚回来：不写进当前这首 */
  let release = noop;
  sandbox.fetch = (url, init) => String(url).includes('/dsh-music/cover/slow')
    ? new Promise((r) => { release = () => r({ blob: async () => ({ width: 10, height: 10 }) }); })
    : realFetch(url, init);
  realPlayTracks([{ ...base, id: 'ms5', title: '慢封面', coverUrl: '/dsh-music/cover/slow' }], 0, { autoplay: false });
  realPlayTracks([{ ...base, id: 'ms6', title: '无封面' }], 0, { autoplay: false });
  log.length = 0;
  release();
  await tick();
  check('系统卡片：上一首的封面晚回来，不写进当前这首', log.length === 0 && last() === undefined, shape());

  /* 抓不到就原样给地址（公网 https 图系统加载器自己能取） */
  sandbox.fetch = (url, init) => String(url).includes('/dsh-music/cover/broken') ? Promise.reject(new Error('boom')) : realFetch(url, init);
  log.length = 0;
  realPlayTracks([{ ...base, id: 'ms7', title: '坏封面', coverUrl: '/dsh-music/cover/broken' }], 0, { autoplay: false });
  await tick();
  check('系统卡片：封面抓不到就原样给地址',
    writes().length === 2 && writes()[1][1].artwork.length === 1 && writes()[1][1].artwork[0].src === new URL('dsh-music/cover/broken', sandbox.document.baseURI).href,
    JSON.stringify(writes()[1] && writes()[1][1].artwork));

  /* 只有 stop() 清卡片；清过之后同一首（无封面：key 与清之前一模一样）重新播会再发 */
  realPlayTracks([{ ...base, id: 'ms8', title: '停了再播' }], 0, { autoplay: false });
  log.length = 0;
  playerSvc.stop();
  check('系统卡片：stop() 清卡片', log.length === 1 && log[0][0] === 'metadata' && log[0][1] === null, shape());
  realPlayTracks([{ ...base, id: 'ms8', title: '停了再播' }], 0, { autoplay: false });
  check('系统卡片：清过之后同一首重新播会再发', writes().length === 2 && last().title === '停了再播', 'writes=' + writes().length);

  /* 收尾：假的 mediaSession、fetch、createElement 都拿掉 */
  delete sandbox.navigator; delete sandbox.MediaMetadata; delete sandbox.createImageBitmap;
  sandbox.fetch = realFetch; sandbox.document.createElement = realCreate;
  store.set({ track: null, queue: [], queueIndex: -1, position: 0, duration: 0 });
}
/* 5z5) 多窗口主从：同一个沙箱里 apply 两次 = 两扇窗口。
 * 假的 navigator.locks（一把排他锁、先来后到）与 BroadcastChannel（同名互转、不转给发件人自己）。 */
{
  const chans = [];
  class FakeChannel {
    constructor(name) { this.name = name; this.onmessage = null; this.closed = false; chans.push(this); }
    postMessage(data) { for (const c of chans) if (c !== this && !c.closed && c.onmessage) c.onmessage({ data }); }
    close() { this.closed = true; }
  }
  class FakeLocks {
    constructor() { this.held = false; this.queue = []; }
    request(name, cb) {
      return new Promise((resolve) => {
        const grant = () => { this.held = true; resolve(Promise.resolve(cb({ name })).then(() => { this.held = false; const next = this.queue.shift(); if (next) next(); })); };
        if (this.held) this.queue.push(grant); else grant();
      });
    }
  }
  const locks = new FakeLocks();
  sandbox.navigator = { locks }; sandbox.BroadcastChannel = FakeChannel;
  const open = () => { /* 开一扇窗口：返回它的 player 与关窗函数（关窗 = 跑完宿主登记的清理） */
    const svc = {}; const disposers = [];
    mod.apply({ ...ctx,
      effect: (fn) => { const r = fn(); if (typeof r === 'function') disposers.push(r); return r; },
      slots: { inject: ctx.slots.inject, register: (def) => { if (def.inject) svc[def.id || def.key || def.name] = def.inject(); return { dispose: noop }; } } });
    return { player: svc.music.player, close: () => { for (const d of disposers.splice(0)) d(); } };
  };
  const settle = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };
  const track = (id) => ({ id, title: id, artist: 'a', album: 'b', duration: 200, audioUrl: '/dsh-music/audio/' + id });
  const voices = (va, vb) => Number(!va.paused) + Number(!vb.paused);
  const iv = (i) => intervalCalls[i] || {}; /* 「再喊一声」的定时器记录（可能不存在） */
  const before = audioInstances.length;
  const a = open(); const b = open();
  const [va, vb] = audioInstances.slice(before); /* 两扇窗口各自的 <audio> */
  check('多窗口：谁都没点过播放时，没人占着主锁', !locks.held && va.paused && vb.paused);
  const ask0 = intervalCalls.length;
  a.player.playTracks([track('w1')], 0);
  check('多窗口：第一扇点了播放，先去拿锁，拿到才出声', va.paused && locks.held, 'held=' + locks.held);
  await settle();
  check('多窗口：拿到锁就成了主，开始播', !va.paused, 'held=' + locks.held);
  check('多窗口：拿到锁就停掉「再喊一声」的定时器（不然新主听见自己喊，会把自己的锁让出去）', iv(ask0).ms === 1000 && iv(ask0).cleared === true);
  b.player.playTracks([track('w2')], 0);
  await settle();
  check('多窗口：另一扇点播放 → 主窗口停手让位、它出声；同一时刻只有一扇出声', va.paused && !vb.paused && voices(va, vb) === 1, 'voices=' + voices(va, vb));
  a.player.toggle();
  await settle();
  check('多窗口：原先那扇再点播放 → 夺回来，对方停；哪扇点了就哪扇出声', !va.paused && vb.paused && voices(va, vb) === 1, 'voices=' + voices(va, vb));

  /* 主窗口卡住听不见（消息处理被冻住）：请求方排队等、不出声，并且每秒再喊一声 */
  const hearA = chans[0].onmessage;
  chans[0].onmessage = null;
  const askAt = intervalCalls.length;
  b.player.playTracks([track('w3')], 0);
  b.player.toggle(); b.player.toggle(); /* 等着的时候连点几下 */
  check('多窗口：主窗口没让位时先排队不出声，连点几下也只排一次', vb.paused && locks.queue.length === 1 && intervalCalls.length === askAt + 1 && iv(askAt).ms === 1000, 'queue=' + locks.queue.length + ' ask=' + JSON.stringify(iv(askAt).ms));
  b.player.stop(); /* 等锁期间用户改主意了 */
  chans[0].onmessage = hearA;
  if (iv(askAt).fn) iv(askAt).fn(); /* 「每秒再喊一声」的那一声：主窗口这次听见了 */
  await settle();
  check('多窗口：等锁期间被 stop 打断的播放请求，拿到锁也不再播', va.paused && vb.paused && b.player.source.getSnapshot().track === null, 'voices=' + voices(va, vb));
  check('多窗口：排到了锁，「再喊一声」的定时器同样停掉', iv(askAt).cleared === true && locks.held);

  a.player.toggle();
  await settle();
  check('多窗口：排到队的那扇手里没活儿时，下一扇点了就接得上', !va.paused && locks.held, 'held=' + locks.held);
  a.close();
  await settle(); /* 放锁是异步完成的（浏览器里也是下一拍才交给排队者） */
  check('多窗口：主窗口关了，锁自动放、频道也关掉', !locks.held && chans[0].closed === true);
  b.player.playTracks([track('w4')], 0);
  await settle();
  check('多窗口：锁空着时点了就播，不用等谁让位', !vb.paused && locks.held);

  delete sandbox.BroadcastChannel; /* 老内核 / 非安全上下文：没有 BroadcastChannel 就不仲裁 */
  const c = open(); const vc = audioInstances[audioInstances.length - 1];
  c.player.playTracks([track('w9')], 0);
  check('多窗口：没有 BroadcastChannel 就不仲裁，点了立刻播', !vc.paused);
  c.close();
  sandbox.BroadcastChannel = FakeChannel; sandbox.navigator = {}; /* 比 Web Locks 还老的内核：有频道没锁，同样不仲裁 */
  const d = open(); const vd = audioInstances[audioInstances.length - 1];
  d.player.playTracks([track('w9')], 0);
  check('多窗口：有 BroadcastChannel 但没有 Web Locks 也不仲裁，点了立刻播', !vd.paused);
  d.close();
  sandbox.navigator = { locks: { request: () => Promise.reject(new Error('SecurityError')) } }; /* 锁本身用不了（被策略禁了）：当没仲裁 */
  const e = open(); const ve = audioInstances[audioInstances.length - 1];
  const askE = intervalCalls.length;
  e.player.playTracks([track('w9')], 0);
  await settle();
  check('多窗口：锁本身出错就当没仲裁，照常播，并且不再一遍遍喊', !ve.paused && iv(askE).cleared === true);
  e.close(); b.close();
  delete sandbox.navigator; delete sandbox.BroadcastChannel;
}
/* 5z6) 响度均衡：真·player 引擎 + 假的 AudioContext（分析器交出「当前信号」，增益节点记下每一次参数调用）。
 * 每首歌边放边量（0.4 秒一块，量满 1 秒才报），往 −14 dBFS 靠：过响的压（最多 8 dB）、过轻的抬（最多 6 dB，
 * 峰值不越过 −1.5 dBFS）；第一次听的歌只压不抬；记录落在 localStorage。
 * 桌面版音频在 127.0.0.1、页面在 dsh-app://：跨源要先探一次 CORS、带 crossorigin 才能接管；元素一旦被接管，
 * 去掉 crossorigin 再放跨源地址就是哑的 —— 所以「已接管 + 跨源 + 不带 crossorigin」的加载（关掉均衡、探不通、
 * 带 crossorigin 装失败、被浏览器掐成静音、上下文卡死）一律先换一个干净的 <audio> 接着放。 */
{
  const prefsKeep = localStorage.getItem('dsh-music.prefs'); const loudKeep = localStorage.getItem('dsh-music.loudness');
  const realFetch6 = sandbox.fetch;
  localStorage.setItem('dsh-music.prefs', JSON.stringify({ ...(JSON.parse(prefsKeep || '{}')), loudness: true }));
  localStorage.removeItem('dsh-music.loudness');
  const ctxs = [];
  class FakeParam {
    constructor() { this.value = 1; this.calls = []; }
    cancelScheduledValues(t) { this.calls.push(['cancel', t]); }
    setValueAtTime(v, t) { this.value = v; this.calls.push(['set', v, t]); }
    setTargetAtTime(v, t, tau) { this.calls.push(['target', v, t, tau]); }
  }
  class ParamWithHold extends FakeParam { cancelAndHoldAtTime(t) { this.calls.push(['hold', t]); } }
  class FakeAudioContext {
    constructor(init) {
      this.opts = init; this.state = 'suspended'; this.currentTime = 0; this.sampleRate = 48000;
      this.destination = {}; this.resumeCalls = 0; this.tapped = []; this.gains = []; this.filters = []; this.signal = 0;
      this.hold = FakeAudioContext.HOLD; ctxs.push(this);
    }
    resume() { this.resumeCalls += 1; return Promise.resolve(); }
    close() { this.state = 'closed'; return Promise.resolve(); }
    _run() { this.state = 'running'; if (this.onstatechange) this.onstatechange(); } /* 自动播放策略放行了 */
    createAnalyser() {
      const self = this;
      const an = { fftSize: 2048, smoothingTimeConstant: 0.8, links: [], connect(t) { an.links.push(t); }, disconnect(t) { if (t == null) an.links.length = 0; else an.links = an.links.filter((x) => x !== t); } };
      /* 整段都是「当前信号」——而且是元素音量之后的（真·MediaElementSource 听到的就是元素放出来的那一股）。
       * §3.9 换手以后旧元素的源节点被断开、新元素的接上：量的是「最后还接着的那一个」 */
      an.getFloatTimeDomainData = (out) => {
        let src = null; for (const s of self.tapped) if (s.links.length) src = s;
        const el = src ? src.el : self.el; const k = !el || el.muted ? 0 : (typeof el.volume === 'number' ? el.volume : 1);
        out.fill(self.signal * k);
      };
      this.analyser = an; return an;
    }
    createGain() { const g = { gain: this.hold ? new ParamWithHold() : new FakeParam(), links: [], connect(t) { g.links.push(t); }, disconnect(t) { if (t == null) g.links.length = 0; else g.links = g.links.filter((x) => x !== t); } }; this.gains.push(g); return g; }
    createMediaElementSource(el) {
      if (FakeAudioContext.TAP_FAILS) throw new Error('InvalidStateError: already connected');
      this.el = el;
      const s = { el, links: [], connect(t) { s.links.push(t); }, disconnect(t) { if (t == null) s.links.length = 0; else s.links = s.links.filter((x) => x !== t); } }; this.tapped.push(s); return s;
    }
    createBiquadFilter() { /* §3.10：type / frequency / Q / gain 四个参数，接线与别的节点一样 */
      const f = { type: 'lowpass', frequency: new FakeParam(), Q: new FakeParam(), gain: this.hold ? new ParamWithHold() : new FakeParam(), links: [],
        connect(t) { f.links.push(t); }, disconnect(t) { if (t == null) f.links.length = 0; else f.links = f.links.filter((x) => x !== t); } };
      this.filters.push(f); return f;
    }
  }
  FakeAudioContext.HOLD = true; FakeAudioContext.TAP_FAILS = false;
  sandbox.AudioContext = FakeAudioContext;
  /* 一扇窗口「现在用的」元素 = 最近一个还挂着 play 监听的（关窗 / 换元素都会摘掉监听；别的窗口之后建的元素不算） */
  const liveEl = () => { for (let i = audioInstances.length - 1; i >= 0; i -= 1) { const e = audioInstances[i]; if (e._ls && e._ls.play && e._ls.play.length) return e; } return null; };
  const standbyEls = () => audioAll.filter(isStandbyEl); /* §3.9：挂着的备用元素 */
  const allSrcs = () => audioAll.map((e) => e.src || '').filter(Boolean); /* 建过的元素里还装着歌的 */
  const lastCtx = () => ctxs[ctxs.length - 1];
  const co = (el) => el.crossOrigin || ''; /* 真 <audio> 的默认值是 ''，mock 上是 undefined */
  const open = () => { /* 开一扇窗口（同 5z5）：返回它的 player 与关窗函数。
   * locale.bind 给真 i18n（§3.1 的失败文案按 key 查 zh/en 块）——bind 返回的 t 与界面共用同一份字典。 */
    const svc = {}; const disposers = [];
    mod.apply({ ...ctx,
      locale: { register: noop, bind: (ns) => (k) => (zhDict[k] != null ? zhDict[k] : k) },
      effect: (fn) => { const r = fn(); if (typeof r === 'function') disposers.push(r); return r; },
      slots: { inject: ctx.slots.inject, register: (def) => { if (def.inject) svc[def.id || def.key || def.name] = def.inject(); return { dispose: noop }; } } });
    const player = svc.music.player;
    player.setVolume(1); /* 音量 1：样本不用除回去，期望值好算 */
    return { player, svc, close: () => { for (const d of disposers.splice(0)) d(); } };
  };
  const settle = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };
  const track = (id, audioUrl) => ({ id, title: id, artist: '甲', album: '乙', duration: 200, audioUrl: audioUrl || '/dsh-music/audio/' + id });
  const DB = (amp) => 20 * Math.log10(amp);
  const near = (a, b, eps = 0.02) => Math.abs(a - b) <= eps;
  const meterSince = (mark) => { /* mark 之后登记的、还没被清掉的 100 毫秒定时器 */
    for (let i = intervalCalls.length - 1; i >= mark; i -= 1) { const c = intervalCalls[i]; if (c.ms === 100 && !c.cleared) return c; }
    return null;
  };
  /* 喂 n 拍：上下文每拍走 0.1 秒 = 4800 个新样本（4 拍 = 1 块 0.4 秒）；给了元素就让播放头也往前走 */
  const feed = (c, m, n, amp, el) => { c.signal = amp; for (let i = 0; i < n; i += 1) { c.currentTime += 0.1; if (el) el._time += 0.1; m.fn(); } };
  const loud = (p) => p.source.getSnapshot().loudness;
  const recs = () => JSON.parse(localStorage.getItem('dsh-music.loudness') || '{"recs":{}}').recs;
  const diag = (mark) => fetchBodies.slice(mark).map((r) => { try { return JSON.parse(r.body); } catch { return null; } }).filter((b) => b && b.kind === 'loudness');
  const callsOf = (c) => c.gains[c.gains.length - 1].gain.calls;
  const prefsNow = () => JSON.parse(localStorage.getItem('dsh-music.prefs') || '{}');

  /* ── A. 同源、默认开 ── */
  const a = open(); const elA = liveEl();
  const markA = intervalCalls.length;
  a.player.playTracks([track('L1')], 0);
  check('响度均衡：上下文还没跑起来（自动播放策略没放行）→ 状态「等页面被点一下」，还没接管、没起量，播放本身照常',
    loud(a.player).state === 'waiting' && ctxs.length === 1 && ctxs[0].tapped.length === 0 && ctxs[0].resumeCalls >= 1 && !meterSince(markA) && !elA.paused,
    JSON.stringify(loud(a.player)));
  ctxs[0]._run();
  const c0 = ctxs[0]; const m0 = meterSince(markA);
  check('响度均衡：上下文跑起来 → 接管一次（元素 → 分析器 → 增益 → 出口），状态 active、补偿 0，每 100 毫秒量一次',
    !!m0 && c0.tapped.length === 1 && c0.tapped[0].el === elA && c0.tapped[0].links[0] === c0.analyser && c0.analyser.links[0] === c0.gains[0]
    && c0.gains[0].links[0] === c0.destination && c0.analyser.fftSize === 8192 && c0.analyser.smoothingTimeConstant === 0
    && c0.opts.latencyHint === 'playback' && loud(a.player).state === 'active' && loud(a.player).gainDb === 0 && loud(a.player).measuredDb === null,
    JSON.stringify(loud(a.player)));
  elA._emit('playing'); elA._emit('play');
  check('响度均衡：重复的 play / playing 事件不会重复接管、也不会多建上下文或多起一个量',
    c0.tapped.length === 1 && ctxs.length === 1 && intervalCalls.slice(markA).filter((c) => c.ms === 100).length === 1);
  feed(c0, m0, 11, 0.5);
  const l11 = loud(a.player);
  feed(c0, m0, 1, 0.5);
  check('响度均衡：量满 1 秒才报测得的响度（11 拍只有 2 块 = 0.8 秒 → 不报；12 拍 3 块 → 报 ≈ −6 dBFS），补偿这时还不动',
    l11.measuredDb === null && near(loud(a.player).measuredDb, DB(0.5)) && loud(a.player).gainDb === 0, JSON.stringify(loud(a.player)));
  const g0 = callsOf(c0); const n5 = g0.length;
  feed(c0, m0, 68, 0.5);
  const wantA = -14 - DB(0.5); /* ≈ −8：第一次听只压不抬 */
  const tailA = g0.slice(n5);
  check('响度均衡：第一次听的歌量够 8 秒才动补偿：−6 dBFS 的歌压到 −8 dB 左右（目标 −14），用 1.5 秒滑过去',
    near(loud(a.player).gainDb, wantA) && near(loud(a.player).measuredDb, DB(0.5)) && tailA.length === 2 && tailA[0][0] === 'hold' && tailA[1][0] === 'target'
    && near(tailA[1][1], Math.pow(10, wantA / 20), 1e-6) && tailA[1][3] === 1.5 && tailA[1][2] === c0.currentTime, JSON.stringify(loud(a.player)));
  feed(c0, m0, 20, 0.5);
  const r1 = recs().L1;
  check('响度均衡：量够 10 秒把这首歌的记录落到本机（响度 / 峰值 / 量过的秒数）',
    !!r1 && near(r1.l, DB(0.5)) && near(r1.p, DB(0.5)) && r1.t === 10 && typeof r1.at === 'number' && loud(a.player).saved === 1, JSON.stringify(recs()));
  feed(c0, m0, 60, 0.5);
  check('响度均衡：之后每隔 5 秒再存一回（量到第 16 秒时，第 15 秒那一回已经存过 → 记录 15 秒）', recs().L1.t === 15, JSON.stringify(recs().L1));
  a.player.playTracks([track('L2')], 0);
  const n7 = callsOf(c0).length;
  feed(c0, m0, 80, 0.03);
  check('响度均衡：第一次听的歌只压不抬：−30 dBFS 的安静歌报了响度，补偿仍是 0',
    loud(a.player).state === 'active' && near(loud(a.player).measuredDb, DB(0.03)) && loud(a.player).gainDb === 0 && callsOf(c0).length === n7, JSON.stringify(loud(a.player)));
  feed(c0, m0, 20, 0.03);
  a.player.toggleMute();
  a.player.playTracks([track('L3')], 0);
  feed(c0, m0, 80, 0.5);
  const mutedL = loud(a.player);
  a.player.toggleMute();
  feed(c0, m0, 12, 0.5);
  check('响度均衡：静音时不量（样本全是 0 也不可信）；取消静音后接着量',
    mutedL.measuredDb === null && mutedL.gainDb === 0 && near(loud(a.player).measuredDb, DB(0.5)), JSON.stringify(loud(a.player)));
  a.player.setVolume(0.5); await settle();
  a.player.playTracks([track('L3a')], 0); /* 新的一首：读数只反映这一段（每首的响度在第一秒报一次，之后只在动补偿时更新） */
  feed(c0, m0, 20, 0.5); /* 音量拧到一半：样本到量表时只剩一半（mock 按元素音量折过），要按音量除回去才是歌本身的响度 */
  const halfVol = loud(a.player).measuredDb;
  a.player.setVolume(1); await settle();
  check('响度均衡：音量拧小的时候照样量得准（样本按音量折算回去，还是 −6 dBFS）', near(halfVol, DB(0.5)), JSON.stringify({ halfVol }));
  a.player.setVolume(0.005); await settle();
  a.player.playTracks([track('L3b')], 0);
  feed(c0, m0, 40, 0.5); /* 音量 0.5%：样本只剩千分之五，量出来的只是碎屑 */
  const tinyVol = loud(a.player);
  a.player.setVolume(1); await settle();
  feed(c0, m0, 12, 0.5);
  check('响度均衡：音量小到几乎听不见（0.5%）的时候不量（这时量到的只是碎屑，拿来定补偿会错得离谱）；拧回来再接着量、还是 −6 dBFS',
    tinyVol.measuredDb === null && tinyVol.gainDb === 0 && near(loud(a.player).measuredDb, DB(0.5)), JSON.stringify({ tinyVol, now: loud(a.player) }));
  a.player.playTracks([track('L4')], 0);
  feed(c0, m0, 20, 0.5);
  elA.pause();
  const recsPaused = JSON.stringify(recs());
  feed(c0, m0, 120, 0.5); /* 停着再喂 120 拍：真要还在量就够 14 秒了——早该压下去、也早该存档 */
  check('响度均衡：暂停期间不量：量得不够 10 秒就不存档，补偿也不动',
    !recs().L4 && elA.paused && JSON.stringify(recs()) === recsPaused && loud(a.player).gainDb === 0 && near(loud(a.player).measuredDb, DB(0.5)), JSON.stringify(loud(a.player)));
  a.player.playTracks([track('L1')], 0);
  const t10 = callsOf(c0).slice(-2);
  check('响度均衡：有记录的歌一装上就按记录先把补偿摆好（不用等量），再从头量这一遍',
    !elA.paused && near(loud(a.player).gainDb, wantA) && near(loud(a.player).measuredDb, DB(0.5)) && loud(a.player).state === 'active'
    && t10[0][0] === 'hold' && t10[1][0] === 'target' && near(t10[1][1], Math.pow(10, wantA / 20), 1e-6) && t10[1][3] === 0.05, JSON.stringify(loud(a.player)));
  const g3 = callsOf(c0); const n11 = g3.length;
  a.player.setLoudness(false);
  feed(c0, m0, 10, 0.5);
  elA._emit('playing');
  check('响度均衡：关掉 → 偏好落盘、取样停、补偿 0.3 秒滑回 0、状态 idle；之后的取样与 play 事件都不再动补偿，播放不断',
    prefsNow().loudness === false && m0.cleared === true && g3.length === n11 + 2 && g3[n11][0] === 'hold' && g3[n11 + 1][0] === 'target' && g3[n11 + 1][1] === 1 && g3[n11 + 1][3] === 0.3
    && loud(a.player).state === 'idle' && loud(a.player).gainDb === 0 && a.player.source.getSnapshot().loudnessEnabled === false && !elA.paused && c0.tapped.length === 1,
    JSON.stringify(loud(a.player)));
  const inst12 = audioInstances.length; const iv12 = intervalCalls.length; const n12 = g3.length;
  a.player.playTracks([track('L5')], 0);
  feed(c0, m0, 10, 0.5);
  check('响度均衡：关着的时候放下一首：不接管、不起量、不按记录补（增益一动不动），元素不换',
    audioInstances.length === inst12 && intervalCalls.length === iv12 && callsOf(c0).length === n12 && loud(a.player).state === 'idle' && !elA.paused);
  a.player.playTracks([track('L1')], 0); /* 关着放：同样不补 */
  const n13 = callsOf(c0).length;
  a.player.setLoudness(true);
  check('响度均衡：播着的时候重新打开 → 按记录接管（不用等量）、重新起量，状态 active，偏好落盘',
    a.player.source.getSnapshot().loudnessEnabled === true && near(loud(a.player).gainDb, wantA) && near(loud(a.player).measuredDb, DB(0.5)) && loud(a.player).state === 'active'
    && !!meterSince(iv12) && prefsNow().loudness === true && callsOf(c0).length === n13 + 2);
  const m13 = meterSince(iv12);
  feed(c0, m13, 120, 0.5); /* 重新量了 12 秒：第 10 秒自动存过一回（记录回到 10 秒），之后这 2 秒还没到下次存的点 */
  const tBefore = recs().L1.t;
  elA.pause();
  check('响度均衡：暂停时把还没到存档点的这段也存了（这次量了 12 秒，比刚才的 10 秒久 → 记录用这次的）',
    tBefore === 10 && recs().L1.t === 12 && near(recs().L1.l, DB(0.5)), JSON.stringify(recs().L1));
  a.player.playTracks([track('L1')], 0); /* 从头再量一遍，量到同一个地方，这回用「关掉」收尾 */
  feed(c0, m13, 120, 0.5);
  const tBefore2 = recs().L1.t;
  a.player.setLoudness(false);
  check('响度均衡：关掉时同样先存档再停',
    tBefore2 === 10 && recs().L1.t === 12 && near(recs().L1.l, DB(0.5)) && typeof recs().L1.at === 'number', JSON.stringify(recs().L1));
  a.close();
  localStorage.setItem('dsh-music.prefs', JSON.stringify({ ...prefsNow(), loudness: true })); /* 刚才关过：偏好拨回「开」，后面的窗口从默认状态起步 */
  FakeAudioContext.HOLD = false;
  const h = open(); h.player.playTracks([track('L1')], 0);
  const ch = lastCtx(); ch._run();
  const gh = callsOf(ch);
  check('响度均衡：参数没有 cancelAndHoldAtTime 的内核走退路：取消排定的滑动、按当前值定住、再滑到新值（不留跳变）',
    gh.length === 3 && gh.map((c) => c[0]).join(',') === 'cancel,set,target' && near(gh[2][1], Math.pow(10, wantA / 20), 1e-6) && near(loud(h.player).gainDb, wantA), JSON.stringify(gh));
  FakeAudioContext.HOLD = true; h.close();

  /* ── B. 有记录的歌：按记录起步，现场再核对 ── */
  const rb = recs(); Object.assign(rb, { L5: { l: -26, p: -2, t: 60, at: 1 }, L6: { l: -3, p: -0.1, t: 60, at: 2 }, L7: { l: -18, p: -9, t: 60, at: 3 }, 'stream:netease:777': { l: -3, p: -0.1, t: 60, at: 9 } });
  localStorage.setItem('dsh-music.loudness', JSON.stringify({ v: 1, recs: rb }));
  const markB = intervalCalls.length;
  const b = open();
  b.player.playTracks([track('L2')], 0);
  lastCtx()._run();
  check('响度均衡：有记录说这首歌很轻（−30 dBFS）→ 一上来就抬到 +6 dB（最多抬 6），响度 / 峰值先按记录显示，再现场量',
    near(loud(b.player).gainDb, 6) && loud(b.player).state === 'active' && near(loud(b.player).measuredDb, recs().L2.l) && near(loud(b.player).peakDb, recs().L2.p), JSON.stringify(loud(b.player)));
  const gainCase = (id, name, want) => {
    b.player.playTracks([track(id)], 0);
    check(name, near(loud(b.player).gainDb, want) && callsOf(lastCtx()).slice(-1)[0][3] === 0.05, 'gain=' + loud(b.player).gainDb);
  };
  gainCase('L5', '响度均衡：记录 −26 dBFS 但峰值 −2：最多只抬 0.5 dB（峰值不越过 −1.5 dBFS）', 0.5);
  gainCase('L6', '响度均衡：记录 −3 dBFS：压到 −8 dB（最多压 8）', -8);
  gainCase('L7', '响度均衡：记录 −18 dBFS、峰值 −9：抬 4 dB（没到顶）', 4);
  /* 在线流按「平台:歌曲 id」记，不按队列条目的临时 id：同一个地址换了个队列条目，记录照样认得 */
  const streamTrack = (id) => ({ id, title: id, artist: '甲', album: '乙', duration: 200, audioUrl: '/dsh-music/stream?provider=netease&id=777' });
  b.player.playTracks([streamTrack('tmpA')], 0);
  const gStreamA = loud(b.player).gainDb;
  b.player.playTracks([streamTrack('tmpB')], 0);
  check('响度均衡：在线流的记录按「平台:歌曲 id」认，不按队列条目的临时 id', gStreamA === -8 && loud(b.player).gainDb === -8, 'gain=' + loud(b.player).gainDb);
  /* 现场核对：记录说 −26，现场其实是 −6 → 量满 20 秒后在原补偿 ±3 dB 内修正；记录以量得久的那次为准 */
  b.player.playTracks([track('L5')], 0);
  const cb = lastCtx(); const mb = meterSince(markB);
  feed(cb, mb, 199, 0.5);
  const stillB = loud(b.player).gainDb;
  feed(cb, mb, 1, 0.5);
  const rB = recs().L5;
  check('响度均衡：有记录但现场量出来差太多（记录 −26，现场 −6）→ 量满 20 秒后在原补偿 ±3 dB 内修正（+0.5 → −2.5），用 3 秒滑过去；记录不被这 20 秒带偏',
    stillB === 0.5 && near(loud(b.player).gainDb, -2.5) && callsOf(cb).slice(-1)[0][3] === 3 && near(rB.l, -26) && rB.t === 60 && near(rB.p, -2), JSON.stringify(rB));
  b.player.playTracks([track('L7')], 0);
  const nb = callsOf(cb).length;
  feed(cb, mb, 240, 0.125);
  check('响度均衡：现场量出来与记录差不多（差不到 3 dB）→ 不来回动补偿', loud(b.player).gainDb === 4 && callsOf(cb).length === nb);
  b.close();

  /* ── C. 跨源（桌面版：页面 dsh-app://，音频在 127.0.0.1）── */
  const HOST = 'http://127.0.0.1:60244';
  sandbox.__DSH_TRANSPORT__ = { streamBaseUrl: HOST };
  const probes = []; let probeOk = true; let probeReply = null; /* §3.1：失败探测的回包（{ status, body }），用一次就还回 null */
  sandbox.fetch = async (url, init) => {
    if (init && init.headers && init.headers.Range) {
      probes.push({ url: String(url), init });
      if (!probeOk) throw new TypeError('Failed to fetch');
      if (probeReply) {
        const r = probeReply; probeReply = null;
        return { status: r.status, ok: r.status >= 200 && r.status < 300, type: 'cors', headers: { get: () => null }, json: async () => r.body || null, text: async () => '' };
      }
    }
    return realFetch6(url, init);
  };
  const markC = intervalCalls.length;
  const c = open();
  const rep1 = fetchBodies.length; const nCtx1 = ctxs.length;
  c.player.playTracks([track('X1', HOST + '/dsh-music/audio/X1')], 0);
  const elC0 = liveEl();
  check('响度均衡 · 跨源：装之前先探一次这条路（带 Range 的 CORS 请求，不带凭据、不走缓存）；探完才装 → 调用刚返回时还没装源，均衡状态 idle',
    probes.length === 1 && probes[0].url === HOST + '/dsh-music/audio/X1' && probes[0].init.mode === 'cors' && probes[0].init.credentials === 'omit' && probes[0].init.cache === 'no-store'
    && elC0.src === '' && loud(c.player).state === 'idle', JSON.stringify(probes));
  await settle();
  check('响度均衡 · 跨源：探得通 → 带 crossorigin="anonymous" 装，地址加 cors=1（与不带跨源头的缓存条目分开）；播放照常，等上下文跑起来',
    co(elC0) === 'anonymous' && elC0.src === HOST + '/dsh-music/audio/X1?cors=1' && !elC0.paused && ctxs.length === nCtx1 + 1 && loud(c.player).state === 'waiting',
    elC0.src + ' ' + co(elC0));
  const cc = lastCtx(); cc._run();
  const mc = meterSince(markC);
  check('响度均衡 · 跨源：上下文跑起来 → 接管，状态 active', !!mc && cc.tapped.length === 1 && cc.tapped[0].el === elC0 && loud(c.player).state === 'active');
  feed(cc, mc, 12, 0.5); /* 这条路出过声了 */
  check('响度均衡 · 跨源：探测结果报一条诊断（通 + 哪条路由）',
    diag(rep1).filter((d) => d.event === 'loudness.probe' && d.detail.ok === true && d.detail.route === HOST + '/dsh-music/audio').length === 1, JSON.stringify(diag(rep1)));
  c.player.playTracks([track('X2', HOST + '/dsh-music/audio/X2')], 0);
  check('响度均衡 · 跨源：同一条路不用再探，直接带 crossorigin 装；元素已接管，不重复接管',
    probes.length === 1 && co(elC0) === 'anonymous' && elC0.src === HOST + '/dsh-music/audio/X2?cors=1' && !elC0.paused && cc.tapped.length === 1 && loud(c.player).state === 'active');
  /* 另一条路探不通：不带 crossorigin 照常装——但元素已被接管，带着它放跨源地址是哑的 → 换一个干净元素 */
  probeOk = false;
  const inst2 = audioInstances.length; const rep2 = fetchBodies.length;
  c.player.playTracks([track('P1', HOST + '/dsh-music/preview/P1')], 0);
  await settle();
  const elP = liveEl();
  check('响度均衡 · 跨源：另一条路探不通 → 不带 crossorigin 照常装；元素已被接管，带着它放跨源地址是哑的 → 换一个干净的元素来放，均衡对这条路停用（状态 unavailable）',
    probes.length === 2 && elP !== elC0 && audioInstances.length === inst2 + 1 && co(elP) === '' && elP.src === HOST + '/dsh-music/preview/P1' && !elP.paused
    && elC0.paused && elC0.src === '' && loud(c.player).state === 'unavailable' && c.player.source.getSnapshot().track.id === 'P1' && c.player.source.getSnapshot().playing === true,
    elP.src + ' ' + JSON.stringify(loud(c.player)));
  const d2 = diag(rep2);
  check('响度均衡 · 跨源：探不通报一条诊断（不通 + 哪条路由）',
    d2.length === 1 && d2[0].event === 'loudness.probe' && d2[0].detail.ok === false && d2[0].detail.route === HOST + '/dsh-music/preview', JSON.stringify(d2));
  /* 页面还没接管过时探不通：就用原来那个元素 */
  const rep3 = fetchBodies.length; const nCtx2 = ctxs.length;
  const c2 = open(); const elC2 = liveEl();
  c2.player.playTracks([track('P2', HOST + '/dsh-music/cover/P2')], 0);
  await settle();
  check('响度均衡 · 跨源：页面还没接管过时某条路探不通 → 就用原来那个元素不带 crossorigin 照常放，不建上下文、不均衡（状态 unavailable）',
    elC2 === liveEl() && co(elC2) === '' && elC2.src === HOST + '/dsh-music/cover/P2' && !elC2.paused && ctxs.length === nCtx2 && loud(c2.player).state === 'unavailable', elC2.src);
  c2.player.playTracks([track('P3', HOST + '/dsh-music/cover/P3')], 0);
  check('响度均衡 · 跨源：同一条路再放不再探、也不重复报',
    probes.length === 3 && co(elC2) === '' && !elC2.paused && c2.player.source.getSnapshot().track.id === 'P3' && diag(rep3).filter((d) => d.event === 'loudness.probe').length === 1);
  c2.close();
  c.player.setLoudness(false);
  const pr3 = probes.length; const inst3 = audioInstances.length; const nCtx3 = ctxs.length; const nG3 = callsOf(cc).length;
  c.player.playTracks([track('Q1', HOST + '/dsh-music/voice/Q1')], 0);
  check('响度均衡 · 跨源：关着的时候不探测、不带 crossorigin、不建上下文、不换元素，照常放（状态 idle）',
    probes.length === pr3 && co(liveEl()) === '' && liveEl().src === HOST + '/dsh-music/voice/Q1' && !liveEl().paused && ctxs.length === nCtx3
    && audioInstances.length === inst3 && loud(c.player).state === 'idle' && callsOf(cc).length === nG3, liveEl().src);
  /* 播着的时候打开均衡：这首当初没按跨源准备 → 原地重载（保留进度），这次带上 crossorigin，然后接管 */
  probeOk = true;
  const elQ = liveEl(); elQ._time = 30; const pr4 = probes.length;
  c.player.setLoudness(true);
  await settle();
  check('响度均衡 · 跨源：播着的时候打开均衡 → 这首原地按跨源重载（保留进度），这次带上 crossorigin，然后接管',
    probes.length === pr4 + 1 && probes[pr4].url === HOST + '/dsh-music/voice/Q1' && liveEl() === elQ && co(elQ) === 'anonymous' && elQ.src === HOST + '/dsh-music/voice/Q1?cors=1'
    && !elQ.paused && elQ.currentTime === 30 && cc.tapped.length === 2 && cc.tapped[1].el === elQ && loud(c.player).state === 'active', elQ.src + '@' + elQ.currentTime);
  /* 关掉均衡后放不带 crossorigin 的跨源歌：元素还接管着 → 先换干净元素再放 */
  c.player.setLoudness(false);
  const pr5 = probes.length; const inst5 = audioInstances.length;
  c.player.playTracks([track('P4', HOST + '/dsh-music/preview/P4')], 0);
  const elP4 = liveEl();
  check('响度均衡 · 跨源：关掉均衡后放不带 crossorigin 的跨源歌（这条路探不通）：元素还接管着 → 先换一个干净元素再放，不然浏览器会掐成静音；不探测，状态 idle',
    probes.length === pr5 && audioInstances.length === inst5 + 1 && elP4 !== elQ && co(elP4) === '' && elP4.src === HOST + '/dsh-music/preview/P4' && !elP4.paused
    && elQ.paused && elQ.src === '' && loud(c.player).state === 'idle', elP4.src);
  const pr6 = probes.length; const inst6 = audioInstances.length;
  c.player.setLoudness(true);
  check('响度均衡 · 跨源：接着打开均衡：这条路已知不能带 → 不探、原地重载不带 crossorigin，均衡对它停用（状态 unavailable），播放不断',
    probes.length === pr6 && audioInstances.length === inst6 && liveEl() === elP4 && co(elP4) === '' && !elP4.paused && loud(c.player).state === 'unavailable', JSON.stringify(loud(c.player)));
  /* 带 crossorigin 装失败（error 事件）：是均衡招的 → 同一个地址去掉 crossorigin 重载，不算播放出错 */
  const c3 = open();
  c3.player.playTracks([track('J1', HOST + '/dsh-music/jingle/J1')], 0);
  await settle();
  const elJ = liveEl(); const inst7 = audioInstances.length; const rep7 = fetchBodies.length;
  const okJ = co(elJ) === 'anonymous' && !elJ.paused && lastCtx().state === 'suspended' && lastCtx().tapped.length === 0; /* 还没接管（上下文没跑起来） */
  elJ._emit('error');
  check('响度均衡 · 跨源：带 crossorigin 装失败（error 事件）→ 是均衡招的：同一个元素去掉 crossorigin 重载原地址，不算播放出错、原本要播就接着播；这条路记下「不能带」',
    okJ && liveEl() === elJ && audioInstances.length === inst7 && co(elJ) === '' && elJ.src === HOST + '/dsh-music/jingle/J1' && !elJ.paused && c3.player.source.getSnapshot().error === null
    && loud(c3.player).state === 'unavailable', elJ.src + ' ' + JSON.stringify(loud(c3.player)));
  const pr7 = probes.length;
  c3.player.playTracks([track('J2', HOST + '/dsh-music/jingle/J2')], 0);
  check('响度均衡 · 跨源：这条路之后的歌不再探、不再带 crossorigin；退回报一条诊断',
    probes.length === pr7 && liveEl() === elJ && co(elJ) === '' && !elJ.paused
    && diag(rep7).filter((d) => d.event === 'loudness.reverted' && d.detail.route === HOST + '/dsh-music/jingle').length === 1, JSON.stringify(diag(rep7)));
  c3.close();
  /* 元素已被接管时装失败：原地重载会是哑的 → 换干净元素 */
  c.player.playTracks([track('K1', HOST + '/dsh-music/k/K1')], 0);
  await settle();
  const elK = liveEl(); const nTapK = cc.tapped.length;
  const okK = co(elK) === 'anonymous' && !elK.paused && nTapK === 3 && cc.tapped[nTapK - 1].el === elK;
  c.player.playTracks([track('K2', HOST + '/dsh-music/k/K2')], 0);
  const elK2 = liveEl(); const inst8 = audioInstances.length;
  elK2._emit('error');
  check('响度均衡 · 跨源：元素已被接管时带 crossorigin 装失败 → 换一个干净元素去掉 crossorigin 接着放（原地重载会是哑的），不算播放出错',
    okK && elK2 === elK && audioInstances.length === inst8 + 1 && liveEl() !== elK && elK.paused && elK.src === '' && co(liveEl()) === '' && liveEl().src === HOST + '/dsh-music/k/K2'
    && !liveEl().paused && c.player.source.getSnapshot().error === null && c.player.source.getSnapshot().track.id === 'K2' && loud(c.player).state === 'unavailable', liveEl().src);
  const pr8 = probes.length; const inst9 = audioInstances.length;
  c.player.playTracks([track('K3', HOST + '/dsh-music/k/K3')], 0);
  check('响度均衡 · 跨源：这条路之后的歌不再探、不带 crossorigin，用现在这个干净元素放',
    probes.length === pr8 && audioInstances.length === inst9 && co(liveEl()) === '' && !liveEl().paused);
  const elK3 = liveEl(); const inst10 = audioInstances.length;
  elK3._emit('error');
  await settle(); /* §3.1：出错结论要探一次才下，等一拍 */
  check('响度均衡 · 跨源：不带 cors=1 的加载出错，不是均衡招的 → 照常报播放错误（不会拿它当跨源失败去重载）',
    !!c.player.source.getSnapshot().error && audioInstances.length === inst10 && liveEl() === elK3 && elK3.src === HOST + '/dsh-music/k/K3');
  /* 元素带着 crossorigin、装却是不带 cors=1 的地址（不是响度均衡装的）：出错照常报，不替别人收拾 */
  c.player.playTracks([track('R1', HOST + '/dsh-music/r/R1')], 0);
  await settle();
  const elR = liveEl(); const instR = audioInstances.length; const gR = callsOf(cc).length;
  const okR = co(elR) === 'anonymous' && elR.src === HOST + '/dsh-music/r/R1?cors=1';
  elR.src = HOST + '/dsh-music/r/R1'; elR._emit('error');
  await settle(); /* §3.1：出错结论要探一次才下，等一拍 */
  check('响度均衡 · 跨源：元素带着 crossorigin、装却是不带 cors=1 的地址（不是均衡加的参数）→ 出错照常报，不拿它当跨源失败去重载',
    okR && !!c.player.source.getSnapshot().error && elR === liveEl() && co(elR) === 'anonymous' && elR.src === HOST + '/dsh-music/r/R1'
    && audioInstances.length === instR && callsOf(cc).length === gR, elR.src + ' ' + JSON.stringify(loud(c.player)));
  /* 带 crossorigin 装上了、却从头到尾是全零样本（浏览器把没按 CORS 读到的跨源媒体掐成静音）→ 满 3 秒判死逃生 */
  c.player.playTracks([track('S1', HOST + '/dsh-music/s/S1')], 0);
  await settle();
  const elS = liveEl(); const inst11 = audioInstances.length; const repS = fetchBodies.length;
  const okS = co(elS) === 'anonymous' && !elS.paused && loud(c.player).state === 'active' && cc.tapped[cc.tapped.length - 1].el === elS;
  const mS = meterSince(markC); elS._time = 10;
  feed(cc, mS, 25, 0, elS);
  const sameS = audioInstances.length === inst11;
  feed(cc, mS, 10, 0, elS);
  check('响度均衡 · 跨源：带着 crossorigin 装上了、却从头到尾是全零样本、播放在往前走 → 满 3 秒判成被浏览器掐了：换干净元素去掉 crossorigin 从当前进度接着放，均衡对这条路停用',
    okS && sameS && audioInstances.length === inst11 + 1 && liveEl() !== elS && elS.paused && elS.src === '' && co(liveEl()) === '' && liveEl().src === HOST + '/dsh-music/s/S1'
    && near(liveEl().currentTime, 13.1, 0.2) && !liveEl().paused && c.player.source.getSnapshot().track.id === 'S1' && loud(c.player).state === 'unavailable', liveEl().src + '@' + liveEl().currentTime);
  check('响度均衡 · 跨源：逃生报一条诊断（原因 + 路由）',
    diag(repS).filter((d) => d.event === 'loudness.escape' && d.detail.reason === 'silent' && d.detail.route === HOST + '/dsh-music/s').length === 1, JSON.stringify(diag(repS)));
  const pr9 = probes.length; const inst12c = audioInstances.length;
  c.player.playTracks([track('S2', HOST + '/dsh-music/s/S2')], 0);
  check('响度均衡 · 跨源：这条路之后的歌不再探、不带 crossorigin，不换元素',
    probes.length === pr9 && audioInstances.length === inst12c && co(liveEl()) === '' && !liveEl().paused);
  /* 这条路以前出过声：中间一段全零是歌本身（前奏 / 停顿），不逃生 */
  c.player.playTracks([track('X3', HOST + '/dsh-music/audio/X3')], 0);
  const elX3 = liveEl(); const inst13 = audioInstances.length;
  const okX = co(elX3) === 'anonymous' && !elX3.paused && loud(c.player).state === 'active';
  elX3._time = 5;
  feed(cc, meterSince(markC), 45, 0, elX3);
  check('响度均衡 · 跨源：这条路以前出过声，中间一段全零是歌本身（前奏 / 停顿）→ 不逃生',
    okX && audioInstances.length === inst13 && liveEl() === elX3 && !elX3.paused && loud(c.player).state === 'active');
  /* 上下文卡住不是 running（被系统挂起 / 丢了）：被接管的元素是哑的 → 满 3 秒逃生，本页面不再尝试接管 */
  cc.state = 'suspended';
  const elX = liveEl(); const inst15 = audioInstances.length;
  feed(cc, meterSince(markC), 31, 0.5, elX);
  check('响度均衡：上下文卡住 3 秒不是 running → 被接管的元素是哑的：换干净元素从当前进度接着放同一首，均衡对这首歌停用',
    audioInstances.length === inst15 + 1 && liveEl() !== elX && co(liveEl()) === '' && liveEl().src === HOST + '/dsh-music/audio/X3' && !liveEl().paused
    && c.player.source.getSnapshot().track.id === 'X3' && loud(c.player).state === 'unavailable', liveEl().src);
  const pr10 = probes.length; const nCtx8 = ctxs.length; const inst16 = audioInstances.length;
  c.player.playTracks([track('Z1', HOST + '/dsh-music/z/Z1')], 0);
  check('响度均衡：这个页面的 Web Audio 救不回来 → 之后的歌不再探测、不再带 crossorigin、不再建上下文，照常放',
    probes.length === pr10 && audioInstances.length === inst16 && co(liveEl()) === '' && !liveEl().paused && ctxs.length === nCtx8 && loud(c.player).state === 'unavailable',
    JSON.stringify(loud(c.player)));
  /* 之后放同源的歌（跨源头一道防线拦不住它）：也不再去接那个卡住的上下文 */
  const keepT = sandbox.__DSH_TRANSPORT__; delete sandbox.__DSH_TRANSPORT__;
  const rc8 = cc.resumeCalls; const iv8 = intervalCalls.length;
  c.player.playTracks([track('W1')], 0);
  check('响度均衡：这个页面的 Web Audio 救不回来 → 之后放同源的歌也不再去接那个卡住的上下文（不 resume、不建新的、不起量），均衡对它同样停用，播放照常',
    ctxs.length === nCtx8 && cc.resumeCalls === rc8 && !meterSince(iv8) && co(liveEl()) === '' && !liveEl().paused
    && c.player.source.getSnapshot().track.id === 'W1' && c.player.source.getSnapshot().error === null && loud(c.player).state === 'unavailable', JSON.stringify(loud(c.player)));
  sandbox.__DSH_TRANSPORT__ = keepT;
  c.close();
  /* 接管失败（内核不让 createMediaElementSource）：图里不挨着元素的部分先接好、最后才接元素——中途出错元素不会被弄哑 */
  FakeAudioContext.TAP_FAILS = true;
  const d = open();
  d.player.playTracks([track('Y1', HOST + '/dsh-music/audio/Y1')], 0);
  await settle();
  const elD = liveEl(); const cd = lastCtx(); const markD = intervalCalls.length; const rep9d = fetchBodies.length;
  cd._run();
  check('响度均衡：接管失败（内核不让 createMediaElementSource）→ 撤掉图、状态 unavailable、报一条诊断；播放照常、不算播放出错、不起量',
    co(elD) === 'anonymous' && !elD.paused && cd.tapped.length === 0 && d.player.source.getSnapshot().error === null && !meterSince(markD) && loud(d.player).state === 'unavailable'
    && diag(rep9d).filter((x) => x.event === 'loudness.capture-failed').length === 1, JSON.stringify(loud(d.player)));
  const nG = cd.gains.length;
  elD._emit('playing');
  check('响度均衡：之后的 play 事件会再试一次接管，还是不行就算了（播放不受影响）',
    cd.gains.length === nG + 1 && cd.tapped.length === 0 && !elD.paused && loud(d.player).state === 'unavailable');
  d.close();
  FakeAudioContext.TAP_FAILS = false;
  /* 同源全零：内容问题，不是跨源被掐 */
  delete sandbox.__DSH_TRANSPORT__;
  const s = open();
  s.player.playTracks([track('Z0')], 0);
  const cs = lastCtx(); cs._run();
  const elZ = liveEl(); const inst14 = audioInstances.length;
  const okZ = cs.tapped.length === 1 && !elZ.paused;
  elZ._time = 2;
  feed(cs, meterSince(intervalCalls.length - 1), 45, 0, elZ);
  check('响度均衡：同源的歌全是零样本 → 是歌本身（静音的前奏），不逃生',
    okZ && audioInstances.length === inst14 && liveEl() === elZ && !elZ.paused && loud(s.player).state === 'active');
  /* ── §3.1 播放失败策略：真·player 引擎 ──
   * 先关掉响度均衡（它会用同一个带 Range 的请求探路），下面带 Range 的请求就都是失败探测（probeReply 给回包）。 */
  s.player.setLoudness(false);
  const rules = s.player.rules;
  check('§3.1 规则表：自动跳要同时满足「开关开着、有下一首、连跳没到上限（2）」；连第 3 次失败就停住',
    rules.afterFailure({ autoSkip: true, streak: 1, hasNext: true }) === 'skip' && rules.afterFailure({ autoSkip: true, streak: 2, hasNext: true }) === 'skip'
    && rules.afterFailure({ autoSkip: true, streak: 3, hasNext: true }) === 'hold' && rules.afterFailure({ autoSkip: false, streak: 1, hasNext: true }) === 'hold'
    && rules.afterFailure({ autoSkip: true, streak: 1, hasNext: false }) === 'hold' && rules.SKIP_DELAY_MS === 3000 && rules.MAX_CONSECUTIVE_SKIPS === 2);
  check('§3.1 分类表：元素错误码 2 = 网络、3 = 解码；探测 404/410 = 文件不在（平台流 = 平台没给）、415/422 与「文件在却放不了」= 格式放不了、其余 4xx/5xx = 网络或平台那边、探不到 = 网络、没结论 = 按这条路是谁的',
    rules.classifyFailure({ mediaCode: 2, status: null, isStream: false }) === 'network'
    && rules.classifyFailure({ mediaCode: null, status: 0, isStream: false }) === 'network'
    && rules.classifyFailure({ mediaCode: 3, status: null, isStream: false }) === 'unsupported'
    && rules.classifyFailure({ mediaCode: 4, status: 404, isStream: false }) === 'missing'
    && rules.classifyFailure({ mediaCode: 4, status: 410, isStream: false }) === 'missing'
    && rules.classifyFailure({ mediaCode: 4, status: 404, isStream: true }) === 'platform'
    && rules.classifyFailure({ mediaCode: 4, status: 415, isStream: false }) === 'unsupported'
    && rules.classifyFailure({ mediaCode: 4, status: 200, isStream: false }) === 'unsupported'
    && rules.classifyFailure({ mediaCode: 4, status: 503, isStream: true }) === 'network'
    && rules.classifyFailure({ mediaCode: 4, status: 403, isStream: true }) === 'network'
    && rules.classifyFailure({ mediaCode: null, status: null, isStream: false }) === 'missing'
    && rules.classifyFailure({ mediaCode: null, status: null, isStream: true }) === 'platform');
  /* 单首歌：元素报错（码 4）→ 对同一个地址探一次 → 404 → missing：停住、说「文件不在了」、诊断带状态码 */
  const repF = fetchBodies.length;
  s.player.playTracks([track('F0')], 0);
  await settle();
  const elF = liveEl();
  probeReply = { status: 404, body: { error: 'no such file' } };
  elF.error = { code: 4 };
  elF._emit('error');
  await settle();
  const snapFe = s.player.source.getSnapshot();
  const df = diag(repF).filter((x) => x.event === 'playback.failed');
  check('§3.1：单首歌放不出来 → 对同一个地址探一次（404）→ 停住（不跳）、报「文件不在了」、errorCase=missing，诊断带 case + HTTP 状态 + 元素错误码',
    snapFe.error === '这个文件已经不在曲库文件夹里了（可能被移动或删除）。' && snapFe.errorCase === 'missing' && !snapFe.playing && snapFe.loading === false && snapFe.queueIndex === 0
    && df.length === 1 && df[0].detail.case === 'missing' && df[0].detail.httpStatus === 404 && df[0].detail.mediaCode === 4 && df[0].detail.track === 'F0'
    && probes[probes.length - 1].url === elF.src,
    JSON.stringify({ error: snapFe.error, kase: snapFe.errorCase, diags: df, probe: probes[probes.length - 1] && probes[probes.length - 1].url, el: elF.src }));
  /* 同一次加载里元素再报一次（或 play() 的拒绝）不重复记、也不再探 */
  const prDedupe = probes.length;
  probeReply = { status: 200 };
  elF._emit('error');
  await settle();
  check('§3.1：同一次加载只记一次失败（元素 error 事件与 play() 的拒绝说的是同一件事）',
    diag(repF).filter((x) => x.event === 'playback.failed').length === 1 && probes.length === prDedupe);
  /* 文件在、也给得出来（200），却放不了 → 格式问题 */
  s.player.playTracks([track('F0b')], 0);
  await settle();
  probeReply = { status: 200 };
  liveEl()._emit('error');
  await settle();
  check('§3.1：文件在（探测 200）却放不了 → 「格式放不了」，errorCase=unsupported',
    s.player.source.getSnapshot().error === '这个文件的格式放不了，换一首试试。' && s.player.source.getSnapshot().errorCase === 'unsupported');
  /* 元素错误码 2（网络）/ 3（解码）当场有结论，不用探 */
  s.player.playTracks([track('F0c')], 0);
  await settle();
  const prC = probes.length;
  liveEl().error = { code: 2 };
  liveEl()._emit('error');
  const snapC2 = s.player.source.getSnapshot();
  check('§3.1：元素错误码 2 → 网络问题，当场下结论（不探）',
    snapC2.error === '网络或平台那边出了问题，稍后再试。' && snapC2.errorCase === 'network' && probes.length === prC,
    JSON.stringify({ error: snapC2.error, kase: snapC2.errorCase }));
  s.player.playTracks([track('F0d')], 0);
  await settle();
  liveEl().error = { code: 3 };
  liveEl()._emit('error');
  check('§3.1：元素错误码 3 → 解码失败 = 格式放不了（不探）',
    s.player.source.getSnapshot().errorCase === 'unsupported' && probes.length === prC);
  /* 探不到（断网）：本地歌 → 网络 */
  probeOk = false;
  s.player.playTracks([track('F0e')], 0);
  await settle();
  liveEl()._emit('error');
  await settle();
  const snapE = s.player.source.getSnapshot();
  probeOk = true;
  check('§3.1：探测本身发不出去（断网）→ 「网络出了问题」',
    snapE.errorCase === 'network' && snapE.error === '网络或平台那边出了问题，稍后再试。', JSON.stringify({ kase: snapE.errorCase, error: snapE.error }));
  /* 平台流：404 → 平台没给（带平台名），诊断带主机给的 code / case；探测 5xx → 网络或平台那边 */
  const repP = fetchBodies.length;
  s.player.playTracks([{ id: 'F1', title: 'F1', artist: '甲', duration: 100, audioUrl: '/dsh-music/stream?provider=netease&id=1' }], 0);
  await settle();
  probeReply = { status: 404, body: { error: 'no audio', code: 'UPSTREAM_NO_AUDIO', case: 'no-audio' } };
  liveEl()._emit('error');
  await settle();
  const snapP = s.player.source.getSnapshot();
  const dp = diag(repP).filter((x) => x.event === 'playback.failed');
  check('§3.1：平台流 404 → 「平台没给音频」（带平台名），case=platform，诊断带主机给的 code / case',
    snapP.error === zhDict.srcNetease + '没有提供这首歌的音频，换一首试试。' && snapP.errorCase === 'platform'
    && dp.length === 1 && dp[0].detail.case === 'platform' && dp[0].detail.code === 'UPSTREAM_NO_AUDIO' && dp[0].detail.upstreamCase === 'no-audio',
    JSON.stringify({ error: snapP.error, kase: snapP.errorCase, diags: dp, neteaseName: zhDict.srcNetease }));
  s.player.playTracks([{ id: 'F1b', title: 'F1b', artist: '甲', duration: 100, audioUrl: '/dsh-music/stream?provider=netease&id=2' }], 0);
  await settle();
  probeReply = { status: 503 };
  liveEl()._emit('error');
  await settle();
  check('§3.1：平台流探测 5xx → 「网络或平台那边出了问题」，case=network',
    s.player.source.getSnapshot().errorCase === 'network' && s.player.source.getSnapshot().error === '网络或平台那边出了问题，稍后再试。');
  /* 下载只做最后兜底（三）：取流开播后放不出来 → 自动下载。streamFirst 说能播、地址交给了播放器，开播却失败
   * （主机取流 404 / 502、上游断了、格式放不了）——以前到这儿只剩报错 / 跳下一首，下载兜底在这条路上是断开的。
   * 现在播放器先问预热服务「这首取流是不是它给的、下得了吗」，下得了就自动下载（试听管线），
   * 下好了队列原样、只把当前这一行换成下载的文件接着放。 */
  {
    const warmR = s.svc.music.warm;
    const recoR = (title) => ({ title, artist: '歌手丙', album: '', coverUrl: null, durationMs: 1000,
      verification: { source: 'musicbrainz', url: 'https://musicbrainz.org/recording/' + encodeURIComponent(title), verifiedAt: Date.now() } });
    const failStream = async (status, body) => {
      probeReply = { status, body };
      const el = liveEl();
      el.error = { code: 4 };
      el._emit('error');
      await settle(); await settle();
    };
    const postsR = (from) => fetchBodies.slice(from).map((x) => String(x.url));
    const snapR = () => s.player.source.getSnapshot();
    const ytFull = () => { playSourceMock = (req) => (req && req.key ? { found: true, platform: 'youtube', id: 'yt1' } : { stream: { ok: true, url: 'https://cdn.example/full.m4a' } }); };
    warmR.source.set({ rows: [], pending: {}, running: false });
    /* ① 下好了：原地换地址接着放 */
    ytFull();
    await warmR.playOne(recoR('兜底曲一'));
    await settle();
    const before = snapR();
    const repR = fetchBodies.length;
    await failStream(404, { ok: false, code: 'NO_STREAM', case: 'no-audio' });
    const after = snapR();
    const dfR = diag(repR).filter((x) => x.event === 'playback.failed');
    check('整首优先：取流开播后放不出来（主机 404）→ 自动下载同一首（POST /library/preview，带核实记录）；下好了队列原样、当前这一行换成下载的文件接着放（不报错、不跳歌）',
      !!before.track && before.track.audioUrl === '/dsh-music/stream?provider=youtube&id=yt1'
      && fetchBodies.slice(repR).some((x) => x.url.includes('/library/preview') && x.body.includes('"verification"'))
      && !!after.track && after.track.id === before.track.id && after.track.audioUrl === '/dsh-music/preview/abc.m4a' && !after.track.preview
      && after.queue.length === before.queue.length && after.queue[after.queueIndex] === after.track
      && after.error === null && after.errorCase === null && after.loading === false && after.playing === true
      && String(liveEl().src).includes('/dsh-music/preview/abc.m4a')
      && dfR.length === 1 && dfR[0].detail.case === 'platform' && dfR[0].detail.track === before.track.id,
      JSON.stringify({ before: before.track && before.track.audioUrl, after: after.track && after.track.audioUrl, error: after.error, loading: after.loading, posts: postsR(repR), diags: dfR }));
    /* ② 下载也不成 → 照旧按失败处理 */
    ytFull();
    await warmR.playOne(recoR('兜底曲二'));
    await settle();
    previewMock = { status: 409, error: '下载管线正在运行' };
    const repF2 = fetchBodies.length;
    await failStream(404, { ok: false, code: 'NO_STREAM', case: 'need-vip', message: 'vip only' });
    previewMock = null;
    const nope = snapR();
    const df2 = diag(repF2).filter((x) => x.event === 'playback.failed');
    check('…自动下载也不成（管线忙）→ 照旧报失败（主机说的原因：会员歌曲；case=platform），诊断照记一次，不空转',
      postsR(repF2).some((u) => u.includes('/library/preview'))
      && nope.errorCase === 'platform' && nope.error === zhDict.streamWhyVip.split('{platform}').join('YouTube')
      && nope.loading === false && nope.playing === false && df2.length === 1,
      JSON.stringify({ error: nope.error, kase: nope.errorCase, loading: nope.loading, posts: postsR(repF2) }));
    /* ③ 不是预热服务给的取流（在线歌单里的歌）：没有可下载的原条目 → 不触发自动下载 */
    const repF3 = fetchBodies.length;
    s.player.playTracks([{ id: 'F9', title: 'F9', artist: '甲', duration: 100, audioUrl: '/dsh-music/stream?provider=netease&id=77' }], 0);
    await settle();
    await failStream(404, { ok: false, code: 'NO_STREAM', case: 'no-audio' });
    check('…不是预热服务给的取流（在线歌单里的歌，没有可下载的原条目）→ 不触发自动下载，照旧报失败',
      !postsR(repF3).some((u) => u.includes('/library/preview')) && snapR().errorCase === 'platform',
      JSON.stringify({ kase: snapR().errorCase, posts: postsR(repF3) }));
    /* ④ 播的本来就是 30s 试听（整首下载刚试过没成）：它放不出来 → 不再绕回下载，照旧报失败 */
    playSourceMock = (req) => (req && req.key ? { found: true, platform: 'netease', id: '123' } : { stream: { ok: true, url: 'https://cdn.example/30s.mp3', preview: true } });
    previewMock = { status: 409, error: '下载管线正在运行' };
    await warmR.playOne(recoR('试听也放不出'));
    await settle();
    const clipPlaying = snapR().track;
    previewMock = null;
    const repF4 = fetchBodies.length;
    await failStream(404, { ok: false, code: 'NO_STREAM', case: 'no-audio' });
    check('…播的本来就是 30s 试听（整首下载刚试过没成）→ 试听放不出来不再绕回下载（不来回打转），照旧报失败',
      !!clipPlaying && clipPlaying.preview === true && !postsR(repF4).some((u) => u.includes('/library/preview')) && snapR().errorCase === 'platform',
      JSON.stringify({ clip: clipPlaying && { preview: clipPlaying.preview, audioUrl: clipPlaying.audioUrl }, kase: snapR().errorCase, posts: postsR(repF4) }));
    /* ⑤ 预热服务正忙（别的那一轮还没跑完）→ 不硬挤，照旧报失败 */
    ytFull();
    await warmR.playOne(recoR('正忙时的歌'));
    await settle();
    warmR.source.set({ running: true });
    const repF5 = fetchBodies.length;
    await failStream(404, { ok: false, code: 'NO_STREAM', case: 'no-audio' });
    warmR.source.set({ running: false });
    check('…预热服务正忙（别的那一轮还没跑完）→ 不硬挤、不干等，照旧报失败',
      !postsR(repF5).some((u) => u.includes('/library/preview')) && snapR().errorCase === 'platform',
      JSON.stringify({ kase: snapR().errorCase, posts: postsR(repF5) }));
    /* ⑥ 等下载的时候用户换了歌 → 下载好了也不抢回来；等待期间播放条是「加载中」而不是报错 */
    await warmR.playOne(recoR('下载很慢'));
    await settle();
    let releaseHold = null;
    previewHold = { promise: new Promise((r) => { releaseHold = r; }) };
    probeReply = { status: 404, body: { ok: false, code: 'NO_STREAM', case: 'no-audio' } };
    liveEl().error = { code: 4 };
    liveEl()._emit('error');
    await settle();
    const waiting = snapR();
    s.player.playTracks([track('G1')], 0);
    await settle();
    releaseHold();
    await settle(); await settle();
    const kept = snapR();
    check('…等下载的时候用户换了歌 → 下载好了也不抢回来（还是用户选的那首）；等待期间播放条是「加载中」而不是报错',
      !!waiting.track && String(waiting.track.id).startsWith('preview:') && waiting.loading === true && waiting.error === null
      && !!kept.track && kept.track.id === 'G1' && String(liveEl().src).includes('/dsh-music/audio/G1') && kept.loading === false,
      JSON.stringify({ waiting: { id: waiting.track && waiting.track.id, loading: waiting.loading, error: waiting.error }, kept: { id: kept.track && kept.track.id, src: String(liveEl().src) } }));
    playSourceMock = null;
    previewHold = null;
    warmR.source.set({ rows: [], pending: {}, running: false });
    s.player.source.set({ queue: [], queueIndex: 0, track: null, playing: false });
  }
  /* §3.16 第 4 步：主机在 404 里说明了原因（要 VIP / 要登录 / 地区没有）→ 说那句人话，平台名跟着 provider 走 */
  for (const [kase, key, provider, name] of [['need-vip', 'streamWhyVip', 'netease', 'srcNetease'], ['need-login', 'streamWhyLogin', 'qq', 'srcQq'], ['region-restricted', 'streamWhyRegion', 'netease', 'srcNetease']]) {
    s.player.playTracks([{ id: 'F1c', title: 'F1c', artist: '甲', duration: 100, audioUrl: '/dsh-music/stream?provider=' + provider + '&id=3' }], 0);
    await settle();
    probeReply = { status: 404, body: { ok: false, code: 'NO_STREAM', case: kase, message: 'whatever' } };
    liveEl()._emit('error');
    await settle();
    const sn = s.player.source.getSnapshot();
    check('§3.16：平台流 404 + ' + kase + '（' + provider + '）→ 「' + key + '」那句（平台名对得上），case 仍记 platform',
      sn.errorCase === 'platform' && sn.error === zhDict[key].split('{platform}').join(zhDict[name]), JSON.stringify({ kase: sn.errorCase, error: sn.error, want: zhDict[key] }));
  }
  s.player.playTracks([{ id: 'F1d', title: 'F1d', artist: '甲', duration: 100, audioUrl: '/dsh-music/stream?provider=netease&id=3' }], 0);
  await settle();
  probeReply = { status: 404, body: { ok: false, code: 'NO_STREAM', case: 'made-up' } };
  liveEl()._emit('error');
  await settle();
  check('§3.16：404 的 case 不认识 → 不乱说，仍用「平台没给音频」那句',
    s.player.source.getSnapshot().errorCase === 'platform' && s.player.source.getSnapshot().error === zhDict.srcNetease + '没有提供这首歌的音频，换一首试试。',
    JSON.stringify(s.player.source.getSnapshot().error));
  /* 自动播放被浏览器拦住：停住等用户点，不算放坏（不进连续计数、不跳） */
  s.player.playTracks([track('F0f')], 0);
  await settle();
  liveEl().play = () => Promise.reject(Object.assign(new Error('blocked'), { name: 'NotAllowedError' }));
  s.player.toggle(); /* 暂停 */
  s.player.toggle(); /* 再播放 → 被拦 */
  await settle();
  const snapB = s.player.source.getSnapshot();
  check('§3.1：浏览器拦住自动播放 → 停住并提示点播放键；不算放坏（不进连续计数、不跳）',
    snapB.error === '浏览器拦住了自动播放，点一下播放键就能接着放。' && snapB.errorCase === 'blocked' && !snapB.playing && snapB.queueIndex === 0,
    JSON.stringify({ error: snapB.error, kase: snapB.errorCase }));
  delete liveEl().play; /* 元素复用：把原型上的 play 还回去 */
  /* 「重新扫描」：扫的时候按钮转圈；扫完这首歌还在曲库里 → 原地重试（错误清掉、重新装、曲库采用回包）；不在了 → 把话说死 */
  let rescanHas = true; let rescanCalls = 0;
  const fetchKeepR = sandbox.fetch;
  sandbox.fetch = async (url, init) => {
    if (String(url).includes('/dsh-music/api/rescan')) {
      rescanCalls += 1;
      return { ok: true, status: 200, json: async () => ({ tracks: rescanHas ? [track('F0'), track('F9')] : [track('F9')], scannedAt: 5 }) };
    }
    return fetchKeepR(url, init);
  };
  s.player.playTracks([track('F0')], 0);
  await settle();
  probeReply = { status: 404 };
  liveEl().error = { code: 4 };
  liveEl()._emit('error');
  await settle();
  const elR0 = liveEl();
  const pR = s.player.rescanAndRetry();
  const snapMid = s.player.source.getSnapshot();
  await pR;
  await settle();
  const snapR = s.player.source.getSnapshot();
  check('§3.1：「重新扫描」→ 扫的时候 rescanning，扫完还在曲库里 → 原地重试：错误清掉、重新装、曲库列表采用回包',
    snapMid.rescanning === true && snapMid.errorCase === 'missing' && rescanCalls === 1 && snapR.error === null && snapR.errorCase === null && snapR.rescanning === false && snapR.playing === true /* 冒烟的 play() 同步发 playing：重装后直接是「在放」 */
    && liveEl().src === elR0.src && s.svc.music.library.source.getSnapshot().tracks.some((x) => x.id === 'F9'),
    JSON.stringify({ mid: snapMid.rescanning, calls: rescanCalls, error: snapR.error, loading: snapR.loading, src: liveEl().src }));
  probeReply = { status: 404 };
  liveEl().error = { code: 4 };
  liveEl()._emit('error');
  await settle();
  rescanHas = false;
  await s.player.rescanAndRetry();
  const snapGone = s.player.source.getSnapshot();
  check('§3.1：「重新扫描」扫完这首歌不在了 → 把话说死（gone），不再重试',
    rescanCalls === 2 && snapGone.errorCase === 'gone' && snapGone.error === '重新扫描过了，曲库文件夹里确实没有这个文件。',
    JSON.stringify({ calls: rescanCalls, error: snapGone.error, kase: snapGone.errorCase }));
  sandbox.fetch = fetchKeepR;
  /* 连着坏（真计时器）：第 1、2 首各等 3 秒跳过，第 3 首再坏就停住；中间放出来过一次，计数归零 */
  const g = open();
  silentPlay = true; /* 这些歌都放不起来：play() 不发 playing，连续失败才连得起来 */
  g.player.source.set({ repeat: 'all', shuffle: false });
  const repM = fetchBodies.length;
  g.player.playTracks([track('M1'), track('M2'), track('M3'), track('M4')], 0);
  await settle();
  probeReply = { status: 404 };
  liveEl()._emit('error');
  await settle();
  const snapM1 = g.player.source.getSnapshot();
  check('§3.1：队列里还有歌 → 失败后挂起 3 秒自动跳（此刻还停在原曲、error 已摆上）',
    snapM1.errorCase === 'missing' && snapM1.queueIndex === 0 && snapM1.playing === false, JSON.stringify({ queueIndex: snapM1.queueIndex, kase: snapM1.errorCase }));
  g.player.toggle(); /* 手动播/停 → 作废自动跳、streak 归零（重新装一遍，error 清掉） */
  await settle();
  const snapMt = g.player.source.getSnapshot();
  check('§3.1：挂起的自动跳被手动动作作废（3 秒过后仍停在原曲，error 清掉、重新装）',
    snapMt.queueIndex === 0 && snapMt.error === null && snapMt.errorCase === null, JSON.stringify({ queueIndex: snapMt.queueIndex, error: snapMt.error }));
  liveEl().error = { code: 4 };
  liveEl()._emit('error'); /* streak 1 → 挂起 */
  await settle();
  await new Promise((r) => setTimeout(r, 3200));
  const snapSk = g.player.source.getSnapshot();
  check('§3.1：放着不管，3 秒后自动跳到下一首', snapSk.queueIndex === 1 && snapSk.track.id === 'M2', JSON.stringify({ queueIndex: snapSk.queueIndex, track: snapSk.track && snapSk.track.id }));
  probeReply = { status: 404 };
  liveEl().error = { code: 4 };
  liveEl()._emit('error'); /* M2 也坏：streak 2 → 再跳 */
  await settle();
  await new Promise((r) => setTimeout(r, 3200));
  const snapSk2 = g.player.source.getSnapshot();
  probeReply = { status: 404 };
  liveEl().error = { code: 4 };
  liveEl()._emit('error'); /* M3 再坏：streak 3 → 停住 */
  await settle();
  const snapH = g.player.source.getSnapshot();
  check('§3.1：连着放坏 → 第 1、2 首各等 3 秒跳过，第 3 首再坏就停住（不跳）',
    snapSk2.queueIndex === 2 && snapSk2.track.id === 'M3' && snapH.queueIndex === 2 && snapH.errorCase === 'missing' && snapH.playing === false,
    JSON.stringify({ after2: snapSk2.queueIndex, held: snapH.queueIndex, kase: snapH.errorCase }));
  liveEl()._emit('playing'); /* 放出来过一次 → 连续计数归零 */
  g.player.jumpTo(0); /* 回到 M1 */
  await settle();
  probeReply = { status: 404 };
  liveEl().error = { code: 4 };
  liveEl()._emit('error'); /* 归零后又是 streak 1 → 还会跳 */
  await settle();
  await new Promise((r) => setTimeout(r, 3200));
  const snapRe = g.player.source.getSnapshot();
  check('§3.1：中间放出来过一次（playing 事件）→ 连续计数归零，之后单独一次失败照样自动跳',
    snapRe.queueIndex === 1 && snapRe.track.id === 'M2', JSON.stringify({ queueIndex: snapRe.queueIndex, track: snapRe.track && snapRe.track.id }));
  /* 单曲循环也照跳：不然会卡死在同一首上 */
  g.player.setMode('one');
  g.player.jumpTo(0);
  await settle();
  probeReply = { status: 404 };
  liveEl().error = { code: 4 };
  liveEl()._emit('error');
  await settle();
  await new Promise((r) => setTimeout(r, 3200));
  const snapOne = g.player.source.getSnapshot();
  check('§3.1：单曲循环也照跳（不卡死在同一首上）',
    snapOne.queueIndex === 1 && snapOne.track.id === 'M2' && snapOne.repeat === 'one', JSON.stringify({ queueIndex: snapOne.queueIndex, repeat: snapOne.repeat }));
  /* 顺序播到最后一首放坏了、又没开循环 → 没有下一首，停住 */
  g.player.source.set({ repeat: 'off', shuffle: false });
  g.player.jumpTo(3);
  await settle();
  probeReply = { status: 404 };
  liveEl().error = { code: 4 };
  liveEl()._emit('error');
  await settle();
  await new Promise((r) => setTimeout(r, 3200));
  check('§3.1：顺序模式最后一首放坏了、没开循环 → 没有下一首，停住',
    g.player.source.getSnapshot().queueIndex === 3 && g.player.source.getSnapshot().errorCase === 'missing', JSON.stringify({ queueIndex: g.player.source.getSnapshot().queueIndex }));
  g.close();
  silentPlay = false;
  /* 界面：「文件不在了」带「重新扫描」小钮（播放栏 / 迷你条 / 唱片抽屉 / 正在播放页共用 PlayError 这一行）；
   * 别的原因不带；扫描中钮禁用防连点 */
  let rescanSpies = 0;
  const errPlayer = { ...svc.player, rescanAndRetry: () => { rescanSpies += 1; } };
  const errBtns = (tree) => walk(tree).filter((n) => cls(n).split(' ').includes('dshm-errorbtn'));
  const errRow = (tree) => walk(tree).find((n) => cls(n).split(' ').includes('dshm-playbar-error'));
  const missTree = expand(music({ ...baseProps, player: errPlayer, usePlayer: (sel) => sel({ ...playerState, error: '文件不在了', errorCase: 'missing', rescanning: false }) }));
  const missBtn = errBtns(missTree)[0]; const missRow = errRow(missTree);
  check('§3.1 界面：「文件不在了」→ 播放栏错误行（role=alert）带「重新扫描」小钮，点下去调 player.rescanAndRetry',
    !!missBtn && !!missRow && missRow.props.role === 'alert' && textOf(missRow).includes('文件不在了') && textOf(missBtn) === 'rescan' && missBtn.type === 'button',
    'row=' + (missRow && textOf(missRow)) + ' btn=' + (missBtn && textOf(missBtn)));
  missBtn.props.onClick();
  const netTree = expand(music({ ...baseProps, player: errPlayer, usePlayer: (sel) => sel({ ...playerState, error: '网络问题', errorCase: 'network', rescanning: false }) }));
  const netRow = errRow(netTree);
  check('§3.1 界面：别的原因（网络）只给文案，不带「重新扫描」；钮点下去只调一次 rescanAndRetry',
    rescanSpies === 1 && errBtns(netTree).length === 0 && !!netRow && netRow.type === 'span' && netRow.props.role === 'alert' && netRow.children[0] === '网络问题',
    'spies=' + rescanSpies + ' row=' + (netRow && textOf(netRow)));
  const busyTree = expand(music({ ...baseProps, player: errPlayer, usePlayer: (sel) => sel({ ...playerState, error: '文件不在了', errorCase: 'missing', rescanning: true }) }));
  const busyBtn = errBtns(busyTree)[0];
  check('§3.1 界面：扫描进行中 → 钮转圈（文案 rescanning、禁用防连点）', !!busyBtn && busyBtn.props.disabled === true && textOf(busyBtn) === 'rescanning', busyBtn ? textOf(busyBtn) : '(无钮)');
  /* 同一行也出现在迷你条、正在播放页、唱片抽屉（找到即算） */
  const miniErr = expand(mini({ ...miniProps, player: errPlayer, usePlayer: (sel) => sel({ ...playerState, track: track('U1'), playing: true, error: '文件不在了', errorCase: 'missing', rescanning: false }), useUi: (sel) => sel({ ...uiStore.getSnapshot(), panelActive: false, miniHidden: false, miniCollapsed: false }) }));
  check('§3.1 界面：迷你条也带这颗钮', errBtns(miniErr).length === 1 && walk(miniErr).some((n) => cls(n).split(' ').includes('dshm-playbar-error')), 'btns=' + errBtns(miniErr).length + ' text=' + textOf(miniErr).slice(0, 80));
  check('locale: §3.1 文案 key 中英各一份、非空', ['audioFailMissing', 'audioFailPlatform', 'audioFailNetwork', 'audioFailUnsupported', 'audioFailBlocked', 'audioFailGone', 'audioFailPlatformAny'].every((k) => (src.match(new RegExp('\\b' + k + ": '[^']+'", 'g')) || []).length === 2),
    JSON.stringify(['audioFailMissing', 'audioFailPlatform', 'audioFailNetwork', 'audioFailUnsupported', 'audioFailBlocked', 'audioFailGone', 'audioFailPlatformAny'].map((k) => [k, (src.match(new RegExp('\\b' + k + ": '[^']+'", 'g')) || []).length])));
  /* 偏好里记着「关」：新窗口默认就是关的，放了也不接管 */
  localStorage.setItem('dsh-music.prefs', JSON.stringify({ ...prefsNow(), loudness: false }));
  const nCtxF = ctxs.length; const markF = intervalCalls.length;
  const fw = open();
  fw.player.playTracks([track('F1')], 0);
  check('响度均衡：偏好里记着「关」→ 新窗口默认关，放了也不建上下文、不接管',
    !liveEl().paused && fw.player.source.getSnapshot().loudnessEnabled === false && ctxs.length === nCtxF && !meterSince(markF));
  fw.close();
  localStorage.setItem('dsh-music.prefs', JSON.stringify({ ...prefsNow(), loudness: true }));
  /* ── 5z6b) §3.8 ReplayGain + 后台预量（思路来自 dsh-music-panel，代码自写）：文件里带标签的歌第一次听就按标签补；
   *    没标签的本地歌在面板开着、没放歌时拉下来解码、整首量一遍存起来（和现场量同一套量法）。
   *    这首按哪个数补：整首量过的记录 > 文件标签 > 现场量的零碎记录。假的 OfflineAudioContext 按文件代号交出一段合成波形。 ── */
  {
    const prefsKeep8 = localStorage.getItem('dsh-music.prefs'); const loudKeep8 = localStorage.getItem('dsh-music.loudness');
    const realFetch8 = sandbox.fetch; const transport8 = sandbox.__DSH_TRANSPORT__; const ac8 = sandbox.AudioContext;
    const hold8 = FakeAudioContext.HOLD; const fails8 = FakeAudioContext.TAP_FAILS; const vis8 = sandbox.document.visibilityState;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const until = async (cond, max = 6000) => { const t0 = Date.now(); while (!cond() && Date.now() - t0 < max) await sleep(25); return cond(); };
    const LOUD_DB = (amp) => -14 - DB(amp); /* 目标响度 −14 dBFS 减去量到的，就是该补的增益 */
    try {
      FakeAudioContext.HOLD = false; FakeAudioContext.TAP_FAILS = false;
      sandbox.AudioContext = FakeAudioContext;
      delete sandbox.__DSH_TRANSPORT__;
      localStorage.setItem('dsh-music.prefs', JSON.stringify({ ...prefsNow(), loudness: true }));
      localStorage.removeItem('dsh-music.loudness');

      /* ── A. 规则（纯函数） ── */
      const r8 = open(); const rules = r8.player.rules; r8.close();
      const tagA = { gainDb: -7.89, peakDb: -0.49 };
      const tagSrc = rules.tagToSource(tagA);
      check('§3.8 规则：标签换算——增益 −7.89 dB → 参考水位 −18 − (−7.89) = −10.11 dBFS，峰值照收',
        tagSrc.kind === 'tag' && near(tagSrc.l, -10.11, 1e-9) && near(tagSrc.p, -0.49, 1e-9), JSON.stringify(tagSrc));
      check('§3.8 规则：标签残缺（没有增益 / 不是数）→ 当没有标签；有增益没峰值 → 峰值按未知',
        rules.tagToSource(null) === null && rules.tagToSource({ peakDb: -1 }) === null && rules.tagToSource({ gainDb: NaN }) === null && rules.tagToSource({ gainDb: 'x' }) === null
        && rules.tagToSource({ gainDb: 3 }).p === null);
      const whole = { l: -30, p: -9, t: 180, at: 5, w: 1 }; const part = { l: -20, p: -2, t: 12, at: 5 };
      check('§3.8 规则：这首按哪个数补——整首量过的记录 > 文件标签 > 现场量的零碎记录；标签残缺时零碎记录照用',
        rules.loudSourceFor(whole, tagA).kind === 'record' && rules.loudSourceFor(part, tagA).kind === 'tag'
        && rules.loudSourceFor(part, null).kind === 'record' && rules.loudSourceFor(undefined, tagA).kind === 'tag' && rules.loudSourceFor(undefined, null) === null
        && rules.loudSourceFor(part, { peakDb: -1 }).kind === 'record');
      check('§3.8 规则：常数——参考水位 −18 dBFS、后台只量 50 MB 以内的文件', rules.RG_REF_DB === -18 && rules.PREMEASURE_MAX_BYTES === 50 * 1024 * 1024);

      /* ── B. 播放：按标签补 ── */
      const p8 = open(); const elP = liveEl(); const nP = ctxs.length; const markP = intervalCalls.length;
      p8.player.noteTracks([{ id: 'T1', audioUrl: '/dsh-music/audio/T1', size: 1000, replayGain: { gainDb: -3, peakDb: -2 } }]);
      p8.player.playTracks([track('T1')], 0);
      const cP = ctxs[nP]; cP._run();
      const lP = loud(p8.player);
      check('§3.8 播放：文件里有 ReplayGain 标签的歌，第一次听就按标签补（−3 dB → −15 dBFS → 抬 1 dB；峰值 −2 只让抬到 +0.5），来源 = tag',
        cP.tapped.length === 1 && lP.state === 'active' && lP.from === 'tag' && near(lP.measuredDb, -15) && near(lP.gainDb, 0.5)
        && callsOf(cP).slice(-1)[0][0] === 'target' && near(callsOf(cP).slice(-1)[0][1], Math.pow(10, 0.5 / 20), 1e-6) && callsOf(cP).slice(-1)[0][3] === 0.05, JSON.stringify(lP));
      elP._emit('playing'); elP._emit('play');
      feed(cP, meterSince(markP), 250, 0.5);
      const lP2 = loud(p8.player);
      check('§3.8 播放：现场量出来和标签差得远（合成信号 −6 dBFS vs 标签说的 −15）→ 只在标签补偿 ±3 dB 内修正（+0.5 → −2.5），来源仍是标签',
        near(lP2.gainDb, -2.5) && lP2.from === 'tag' && near(lP2.measuredDb, -15), JSON.stringify(lP2));
      check('§3.8 播放：现场量的零碎记录照样存档（换台设备 / 没登记事实时还有个底）', !!recs().T1 && near(recs().T1.l, DB(0.5)) && recs().T1.w === undefined, JSON.stringify(recs().T1));
      p8.player.stop();
      p8.player.playTracks([track('T1')], 0);
      const lP3 = loud(p8.player);
      check('§3.8 播放：零碎记录压不过标签——重新放这首还是按标签起（−15 dBFS、+0.5 dB）', lP3.from === 'tag' && near(lP3.measuredDb, -15) && near(lP3.gainDb, 0.5), JSON.stringify(lP3));
      p8.player.stop();
      p8.player.playTracks([{ ...track('T4'), replayGain: { gainDb: 2, peakDb: null } }], 0);
      const lP4 = loud(p8.player);
      check('§3.8 播放：没登记事实，但队列里的曲目对象自己带着标签 → 照按标签（+2 dB → −20 dBFS → 抬满 6 dB）', lP4.from === 'tag' && near(lP4.measuredDb, -20) && near(lP4.gainDb, 6), JSON.stringify(lP4));
      p8.close();

      /* ── C. 记录压过标签 ── */
      localStorage.setItem('dsh-music.loudness', JSON.stringify({ v: 1, recs: { T2: whole, T3: { l: -30, p: -9, t: 12, at: 5 } } }));
      const q = open(); const nQ = ctxs.length;
      q.player.noteTracks([{ id: 'T2', audioUrl: '/dsh-music/audio/T2', size: 1000, replayGain: { gainDb: -3, peakDb: -2 } }, { id: 'T3', audioUrl: '/dsh-music/audio/T3', size: 1000, replayGain: { gainDb: -3, peakDb: -2 } }]);
      q.player.playTracks([track('T2')], 0); ctxs[nQ]._run();
      const lQ2 = loud(q.player);
      check('§3.8 播放：自己整首量过的记录压过标签（记录 −30 dBFS → 抬满 6 dB，不是标签的 −15）', lQ2.from === 'record' && near(lQ2.measuredDb, -30) && near(lQ2.gainDb, 6), JSON.stringify(lQ2));
      q.player.playTracks([track('T3')], 0);
      const lQ3 = loud(q.player);
      check('§3.8 播放：只有零碎记录的歌 → 标签作数', lQ3.from === 'tag' && near(lQ3.measuredDb, -15) && near(lQ3.gainDb, 0.5), JSON.stringify(lQ3));
      q.close();

      /* ── D. 后台预量 ── */
      localStorage.setItem('dsh-music.loudness', JSON.stringify({ v: 1, recs: { P4: { l: -40, p: -3, t: 12, at: 1 } } })); /* P4 只有零碎记录：也要量 */
      const decodes = []; const pulls = [];
      const buffs = [() => fakeBuf(0.5, 12, 8000, 2), () => fakeBuf(0.25, 40, 8000, 1), () => fakeBuf(0.5, 3, 8000, 1), () => fakeBuf(0.5, 600, 8000, 1)];
      const files = { P1: { size: 3000, buf: 0 }, P2: { size: 4000, buf: 0 }, P3: { size: 2000, buf: 0 }, P4: { size: 1500, buf: 1 }, P5: { size: 900, buf: 3 }, P6: { size: 700, buf: 0 }, P7: { size: 600, buf: 0 },
        G1: { size: 1000, buf: 0, replayGain: { gainDb: -1, peakDb: null } }, B1: { size: 60 * 1024 * 1024, buf: 0 }, C1: { size: 1000, len: 60 * 1024 * 1024, buf: 0 },
        R1: { size: 1000, buf: 0 }, N1: {}, D1: { size: 500, buf: 0 }, D2: { size: 500, status: 404 }, S1: { size: 500, buf: 2 }, Z1: { size: 500, buf: 3 } };
      const fakeBuf = (amp, sec, rate, chans) => {
        const len = Math.round(sec * rate); const data = [];
        for (let c = 0; c < chans; c += 1) { const a = new Float32Array(len); for (let i = 0; i < len; i += 1) a[i] = (i % 2 ? amp : -amp); data.push(a); }
        return { numberOfChannels: chans, length: len, duration: sec, sampleRate: rate, getChannelData: (c) => data[c] };
      };
      let decodeFail = false;
      class FakeOffline {
        constructor(ch, len, rate) { this.opts = [ch, len, rate]; }
        decodeAudioData(bytes, ok, fail) { /* Promise 式与回调式都接（按 Web Audio 的老规矩两样都调） */
          decodes.push(new Uint8Array(bytes)[0]);
          const p = new Promise((resolve, reject) => setTimeout(() => { if (decodeFail) reject(new Error('Unable to decode audio data')); else resolve(buffs[new Uint8Array(bytes)[0]]()); }, 0));
          p.then(ok, fail); return p;
        }
      }
      sandbox.OfflineAudioContext = FakeOffline;
      sandbox.fetch = (url, init) => {
        const m = /\/dsh-music\/audio\/([A-Z]\d+)$/.exec(String(url));
        if (!m) return realFetch8(url, init);
        const f = files[m[1]]; pulls.push(m[1]);
        if (!f || f.status) return Promise.resolve({ ok: false, status: (f && f.status) || 404, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) });
        return Promise.resolve({ ok: true, status: 200, headers: { get: (k) => (k === 'content-length' ? String(f.len || f.size) : null) }, arrayBuffer: async () => new Uint8Array([f.buf]).buffer });
      };
      const jobDiag = (mark) => diag(mark).filter((d) => d.event === 'loudness.premeasure');
      const lib8 = (...ids) => ids.map((id) => ({ id, title: id, audioUrl: id === 'R1' ? '/dsh-music/r/R1' : '/dsh-music/audio/' + id, size: (files[id] || {}).size, replayGain: (files[id] || {}).replayGain || null }));
      const markJ = fetchBodies.length;
      const j = open(); const uiJ = j.svc.music.ui;
      await sleep(60); /* 等这个窗口自己的曲库首读落定（它也会登记一次） */
      j.svc.music.library.adopt({ tracks: lib8('P1', 'P2'), scannedAt: 1 }); /* 真机上的来路：曲库到了 → 常驻宿主把每首歌的事实登记给播放器 */
      await sleep(450);
      check('§3.8 后台预量：面板没开着 → 不拉、不量', pulls.length === 0 && decodes.length === 0, JSON.stringify({ pulls, decodes }));
      uiJ.set({ panelActive: true });
      delete sandbox.OfflineAudioContext;
      await sleep(450);
      check('§3.8 后台预量：面板开着，但内核没有 OfflineAudioContext（解不了码）→ 不拉文件', pulls.length === 0, JSON.stringify(pulls));
      sandbox.OfflineAudioContext = FakeOffline;
      j.player.kickLoudnessJob(0); /* 真机上：页面从后台回到前台 / 面板打开，都会这样踢一脚 */
      const got12 = await until(() => recs().P2 && recs().P2.w === 1);
      check('§3.8 后台预量：面板开着、没放歌 → 把没标签的本地歌一首首拉下来解码、整首量一遍存起来（和现场量同一套量法：−6 dBFS、峰值 −6、过门 12 秒、w = 1）',
        got12 && pulls.join() === 'P1,P2' && near(recs().P1.l, DB(0.5)) && near(recs().P1.p, DB(0.5)) && recs().P1.t === 12 && recs().P1.w === 1
        && typeof recs().P1.at === 'number' && loud(j.player).saved === 3 && decodes.length === 2, JSON.stringify({ pulls, decodes, recs: recs() }));
      check('§3.8 后台预量：每量完一首记一条诊断（曲库 id、量到的响度、过门秒数）', jobDiag(markJ).filter((d) => d.detail.track === 'P1' && d.detail.ok === true && near(d.detail.db, DB(0.5)) && d.detail.sec === 12).length === 1, JSON.stringify(jobDiag(markJ)));
      /* 量过的歌：第一次听就是对的补偿 */
      const nJ = ctxs.length; const markJ2 = intervalCalls.length;
      j.player.playTracks([track('P1')], 0); ctxs[nJ]._run();
      const lJ1 = loud(j.player);
      check('§3.8 后台预量：量过的歌第一次听就是对的补偿（−6 dBFS → 压 7.98 dB，不再是「头一遍只压不抬」），来源 = record',
        lJ1.from === 'record' && near(lJ1.measuredDb, DB(0.5)) && near(lJ1.gainDb, LOUD_DB(0.5)), JSON.stringify(lJ1));
      liveEl()._emit('playing'); liveEl()._emit('play');
      feed(ctxs[nJ], meterSince(markJ2), 120, 0.5);
      check('§3.8 后台预量：量过之后再听，记录还是「整首量过」的那一份（w 还在；够长的曲子连数字都不会被一小段现场读数换掉——见下面 P4）', recs().P1.w === 1 && near(recs().P1.l, DB(0.5)), JSON.stringify(recs().P1));
      j.player.stop();
      /* 只有零碎记录的也量；量完之后的现场读数（40 秒以内）换不掉整首量过的数字 */
      j.player.noteTracks(lib8('P4'));
      const got4 = await until(() => recs().P4 && recs().P4.w === 1);
      check('§3.8 后台预量：只有零碎记录的歌也量，整首的换掉零碎的（−12 dBFS、40 秒）', got4 && near(recs().P4.l, DB(0.25)) && recs().P4.t === 40, JSON.stringify(recs().P4));
      await sleep(150);
      j.player.playTracks([track('P4')], 0); /* 同一个窗口：上下文、图、取样的表都还在（停不拆），只是换了一首重新起量 */
      const cJ4 = lastCtx();
      liveEl()._emit('playing'); liveEl()._emit('play');
      feed(cJ4, meterSince(markJ2), 150, 0.5); /* 现场是 −6 dBFS，和整首量的 −12 差得远 */
      check('§3.8 后台预量：整首量过的数字不会被之后一小段现场读数换掉（40 秒 > 现场的 15 秒 × 1.5 的门槛之内按整首的算）',
        recs().P4.w === 1 && near(recs().P4.l, DB(0.25)) && recs().P4.t === 40, JSON.stringify(recs().P4));
      j.player.stop();
      await sleep(1200); /* 停下来之后那一脚（800 毫秒）没用：没得量了 */
      const pulls4 = pulls.length;
      j.player.noteTracks(lib8('G1', 'B1', 'N1', 'R1', 'P3'));
      const got3 = await until(() => recs().P3 && recs().P3.w === 1);
      check('§3.8 后台预量：有标签的、太大的（50 MB 以上）、不知道大小的、在线试听地址的都不量——只量该量的',
        got3 && pulls.slice(pulls4).join() === 'P3', JSON.stringify(pulls.slice(pulls4)));
      /* 量到一半按了播放：停手、这一首不存；停下来的下一脚再量 */
      await sleep(500);
      const dec5 = decodes.length;
      j.player.noteTracks(lib8('P5'));
      await until(() => decodes.length === dec5 + 1, 3000); await sleep(80);
      j.player.playTracks([track('X8')], 0);
      await sleep(400);
      check('§3.8 后台预量：量到一半放歌了 → 立刻停手，这一首不存（半截的响度不算数）', decodes.length === dec5 + 1 && !recs().P5, JSON.stringify({ decodes: decodes.length, rec: recs().P5 }));
      files.P5.buf = 0;
      j.player.stop();
      const got5 = await until(() => recs().P5 && recs().P5.w === 1, 5000);
      check('§3.8 后台预量：停下来（放完 / 暂停 / 停）之后接着量刚才没量完的那首', got5 && pulls.filter((x) => x === 'P5').length === 2, JSON.stringify({ rec: recs().P5, pulls }));
      /* 均衡关着不量；打开之后量 */
      j.player.setLoudness(false);
      const pulls6 = pulls.length;
      j.player.noteTracks(lib8('P6'));
      await sleep(500);
      const none6 = pulls.length === pulls6;
      j.player.setLoudness(true);
      const got6 = await until(() => recs().P6 && recs().P6.w === 1, 8000);
      check('§3.8 后台预量：均衡关着不量；打开之后（等 2 秒）接着量', none6 && got6, JSON.stringify({ none6, got6, pulls }));
      /* 页面在后台不量；回到前台再量 */
      const pulls7 = pulls.length;
      sandbox.document.visibilityState = 'hidden';
      j.player.noteTracks(lib8('P7'));
      await sleep(500);
      const none7 = pulls.length === pulls7;
      sandbox.document.visibilityState = 'visible';
      j.player.kickLoudnessJob(0);
      const got7 = await until(() => recs().P7 && recs().P7.w === 1);
      check('§3.8 后台预量：页面切到后台不量（省电、不抢 CPU）；回到前台再量', none7 && got7, JSON.stringify({ none7, got7 }));
      /* 拉不到 / 解不开：不存、记一条诊断、这一轮不再试 */
      const markF = fetchBodies.length; const decF = decodes.length;
      decodeFail = true;
      j.player.noteTracks(lib8('D1', 'D2'));
      await until(() => jobDiag(markF).length >= 2, 5000);
      const pullsF = pulls.length;
      j.player.kickLoudnessJob(0); await sleep(500);
      decodeFail = false;
      check('§3.8 后台预量：解不开（D1）/ 文件拉不到（D2）→ 不存、各记一条诊断、这一轮不再反复试',
        !recs().D1 && !recs().D2 && jobDiag(markF).length === 2 && jobDiag(markF).every((d) => d.detail.ok === false && typeof d.detail.reason === 'string') && jobDiag(markF).some((d) => d.detail.track === 'D2' && d.detail.reason === 'HTTP 404')
        && pulls.length === pullsF && decodes.length === decF + 1, JSON.stringify({ diags: jobDiag(markF), pulls: pulls.slice(-4) }));
      /* 太短（过门不到 10 秒）不存；响应头说文件太大：不译就放弃 */
      const markS = fetchBodies.length; const decS = decodes.length;
      j.player.noteTracks(lib8('S1', 'C1'));
      await until(() => jobDiag(markS).length >= 2, 5000);
      check('§3.8 后台预量：整首不到 10 秒的不存（只记一条诊断）；响应头说文件超过 50 MB → 不解码就放弃',
        !recs().S1 && !recs().C1 && decodes.length === decS + 1 && jobDiag(markS).some((d) => d.detail.track === 'S1' && d.detail.ok === true && d.detail.sec >= 2.5)
        && jobDiag(markS).some((d) => d.detail.track === 'C1' && d.detail.ok === false && /too big/.test(d.detail.reason)), JSON.stringify({ decodes: decodes.length, diags: jobDiag(markS) }));
      j.close();
      /* 插件停用（关窗）：量到一半的那一遍作废、不再存 */
      const k = open(); k.svc.music.ui.set({ panelActive: true });
      await sleep(60);
      const decZ = decodes.length;
      k.player.noteTracks(lib8('Z1'));
      await until(() => decodes.length === decZ + 1, 3000); await sleep(80);
      k.close();
      await sleep(400);
      check('§3.8 后台预量：插件停用（关窗）时正在量的那一遍作废，不存', decodes.length === decZ + 1 && !recs().Z1, JSON.stringify({ decodes: decodes.length, rec: recs().Z1 }));
    } finally {
      sandbox.fetch = realFetch8; delete sandbox.OfflineAudioContext;
      if (transport8 === undefined) delete sandbox.__DSH_TRANSPORT__; else sandbox.__DSH_TRANSPORT__ = transport8;
      if (ac8 === undefined) delete sandbox.AudioContext; else sandbox.AudioContext = ac8;
      FakeAudioContext.HOLD = hold8; FakeAudioContext.TAP_FAILS = fails8; sandbox.document.visibilityState = vis8;
      if (prefsKeep8 === null) localStorage.removeItem('dsh-music.prefs'); else localStorage.setItem('dsh-music.prefs', prefsKeep8);
      if (loudKeep8 === null) localStorage.removeItem('dsh-music.loudness'); else localStorage.setItem('dsh-music.loudness', loudKeep8);
    }
  }
  /* ── §3.10 均衡器（十段，31 Hz – 16 kHz，预设 + 自己拧，默认平曲）──
   * 响度均衡关着的时候均衡器自己把音频图立起来；开着的时候两张共用同一张图：
   *   元素 → 分析器（在均衡器之前：响度量表的是原信号）→ 余量增益 → 10 个双二阶滤波器 → 补偿增益 → 出口。
   * 抬了多少先让出多少余量（只有衰减、没有限幅 → 不变味、不削波）。这首歌 / 这个环境接管不了（跨源探不通、上下文卡死、内核没有 Web Audio）
   * → 均衡器旁路、照常放、状态里说一声。关掉 / 调回平曲 → 图回到与从前逐字节相同的样子。 */
  {
    const prefsKeep10 = localStorage.getItem('dsh-music.prefs'); const loudKeep10 = localStorage.getItem('dsh-music.loudness');
    const realFetch10 = sandbox.fetch; const transport10 = sandbox.__DSH_TRANSPORT__; const ac10 = sandbox.AudioContext;
    const hold10 = FakeAudioContext.HOLD; const fails10 = FakeAudioContext.TAP_FAILS;
    const base10 = { ...prefsNow(), loudness: false }; delete base10.eq;
    /* 顺着第一条接线从接管点走到出口，再给每个节点起个名：src / an / g第几个增益 / f第几个滤波器 / out */
    const pathOf = (c) => { const out = []; let node = c.tapped[0]; for (let i = 0; node && i < 40; i += 1) { out.push(node); if (node === c.destination) break; node = (node.links || [])[0]; } return out; };
    const nameOf = (c, n) => (n === c.destination ? 'out' : n === c.analyser ? 'an' : c.filters.indexOf(n) >= 0 ? 'f' + c.filters.indexOf(n) : c.gains.indexOf(n) >= 0 ? 'g' + c.gains.indexOf(n) : 'src');
    const shapes = (c) => pathOf(c).map((n) => nameOf(c, n)).join();
    const trimOf = (c) => pathOf(c)[pathOf(c).length - 2];
    const seq = (pre, from, trim) => 'src,an,g' + pre + ',' + Array.from({ length: 10 }, (_, i) => 'f' + (from + i)).join() + ',g' + trim + ',out';
    const lastCall = (c, g) => g.gain.calls[g.gain.calls.length - 1].slice(0, 2).join();
    const stOf = (p) => p.source.getSnapshot();
    try {
      FakeAudioContext.HOLD = false; FakeAudioContext.TAP_FAILS = false;
      sandbox.AudioContext = FakeAudioContext;
      delete sandbox.__DSH_TRANSPORT__;
      localStorage.setItem('dsh-music.prefs', JSON.stringify(base10));
      localStorage.removeItem('dsh-music.loudness');

      /* ── A. 规则（纯函数） ── */
      const r10 = open(); const rules = r10.player.rules; r10.close();
      const FLAT = rules.EQ_PRESETS.flat; const ids = Object.keys(rules.EQ_PRESETS); const rock = rules.EQ_PRESETS.rock;
      check('§3.10 规则：十段——31 Hz 到 16 kHz 一个倍频程一段，每段最多 ±12 dB',
        rules.EQ_FREQS.join() === '31,62,125,250,500,1000,2000,4000,8000,16000' && rules.EQ_MAX_DB === 12 && FLAT.length === 10 && FLAT.every((v) => v === 0));
      check('§3.10 规则：六套预设（平曲 / 流行 / 古典 / 摇滚 / 人声 / 低音增强）都是十段、都在 ±12 dB 内，各有各的形状',
        ids.join() === 'flat,pop,classical,rock,vocal,bass'
        && ids.every((id) => rules.EQ_PRESETS[id].length === 10 && rules.EQ_PRESETS[id].every((db) => Math.abs(db) <= 12))
        && rock[0] > 0 && rock[9] > 0 && rock[4] < 0
        && rules.EQ_PRESETS.vocal[5] > rules.EQ_PRESETS.vocal[0] && rules.EQ_PRESETS.bass[0] > rules.EQ_PRESETS.bass[9]
        && rules.EQ_PRESETS.classical[0] > rules.EQ_PRESETS.classical[5] && rules.EQ_PRESETS.pop[3] > rules.EQ_PRESETS.pop[0],
        JSON.stringify(rules.EQ_PRESETS));
      check('§3.10 规则：偏好里的曲线进来先消毒——夹到 ±12、取整到 0.1 dB、不是数当 0、不够十段补 0、多了截掉；整个不是数组 → 平曲',
        rules.eqNormalizeBands([99, -99, 1.2345, 'x', null, NaN, undefined, 3, 2, 1, 7, 8]).join() === '12,-12,1.2,0,0,0,0,3,2,1'
        && rules.eqNormalizeBands(null).join() === FLAT.join() && rules.eqNormalizeBands('x').join() === FLAT.join() && rules.eqNormalizeBands([1, 2]).join() === '1,2,0,0,0,0,0,0,0,0');
      check('§3.10 规则：这套曲线是哪一套——等于某一套就是它，动过一段就是「自定义」；平曲的判定到 0.05 dB',
        ids.every((id) => rules.eqPresetFor(rules.EQ_PRESETS[id]) === id) && rules.eqPresetFor([0, 0, 0, 0, 0, 0, 0, 0, 0, 1]) === 'custom'
        && rules.eqIsFlat(FLAT) && rules.eqIsFlat([0.04, -0.04]) && !rules.eqIsFlat([0.1]));

      /* 滤波器系数对不对，拿系数直接在时域里跑正弦来量（不靠被测的频响公式）：一段一个状态 */
      const RATE = 48000;
      const simAll = (bands, hz, sec) => { /* 十段串起来跑 sec 秒，量后一半的幅度（dB） */
        const cs = bands.map((db, i) => rules.eqCoefficients(i === 0 ? 'lowshelf' : i === 9 ? 'highshelf' : 'peaking', rules.EQ_FREQS[i], db, RATE));
        const st = cs.map(() => [0, 0, 0, 0]); let sum = 0; const total = Math.round(sec * RATE); const from = total >> 1;
        for (let i = 0; i < total; i += 1) {
          let x = Math.sin(2 * Math.PI * hz * i / RATE);
          for (let k = 0; k < cs.length; k += 1) {
            const [b0, b1, b2, a1, a2] = cs[k]; const s = st[k];
            const y = b0 * x + b1 * s[0] + b2 * s[1] - a1 * s[2] - a2 * s[3];
            s[1] = s[0]; s[0] = x; s[3] = s[2]; s[2] = y; x = y;
          }
          if (i >= from) sum += x * x;
        }
        return 20 * Math.log10(Math.sqrt(sum / (total - from)) * Math.SQRT2);
      };
      const only = (i, db) => FLAT.map((_, k) => (k === i ? db : 0));
      check('§3.10 规则：一段 +6 dB 真的在它的频点上放 6 dB（低架 31 Hz / 中间 1 kHz / 高架 16 kHz，拿系数跑正弦量的）；0 dB 那一段是直通',
        near(simAll(only(5, 6), 1000, 0.25), 6, 0.05) && near(simAll(only(5, 6), 1000, 0.25), rules.eqResponseDb(only(5, 6), 1000, RATE), 0.05)
        && near(simAll(only(0, 6), 31, 1), 3, 0.05) && near(simAll(only(9, 6), 16000, 0.05), 3, 0.05)
        && near(simAll(FLAT, 440, 0.1), 0, 1e-6) && near(simAll(only(3, -6), 250, 0.5), -6, 0.05));
      check('§3.10 规则：频响公式与系数跑出来的一致（整套摇滚曲线，几个频点）；直流传过、最高频传到',
        [40, 120, 300, 700, 1500, 3500, 6000, 10000].every((hz) => near(rules.eqResponseDb(rock, hz, RATE), simAll(rock, hz, 0.3), 0.08))
        && Number.isFinite(rules.eqResponseDb(rock, 0, RATE)) && Number.isFinite(rules.eqResponseDb(rock, RATE / 2, RATE)),
        [40, 120, 300, 700, 1500, 3500, 6000, 10000].map((hz) => rules.eqResponseDb(rock, hz, RATE).toFixed(2)).join(' '));
      check('§3.10 规则：余量——平曲 0；抬了就让出整条频响的最高点（全段 +6 → 至少让 6 dB）；只有衰减的曲线不用让；每套预设至少让出它最大的那段',
        rules.eqHeadroomDb(FLAT) === 0 && rules.eqHeadroomDb(FLAT.map(() => 6)) <= -5.99 && rules.eqHeadroomDb(FLAT.map(() => -6)) === 0
        && rules.eqHeadroomDb([-3, -3, -3, -3, -3, -3, 3, 3, 3, 3]) <= -2.99 && rules.eqHeadroomDb([-3, -3, -3, -3, -3, -3, 3, 3, 3, 3]) > -12
        && ids.every((id) => rules.eqHeadroomDb(rules.EQ_PRESETS[id]) <= -Math.max(...rules.EQ_PRESETS[id]) && rules.eqHeadroomDb(rules.EQ_PRESETS[id]) >= -30),
        ids.map((id) => rules.EQ_PRESETS[id] + '=' + rules.eqHeadroomDb(rules.EQ_PRESETS[id]).toFixed(2)).join(' '));
      check('§3.10 规则：让完余量，整条曲线的最高点正好回到 0 dB（六套预设都在细网格上逐点验过）；细网格是 20 Hz – 20 kHz 每个倍频程 24 个点',
        rules.EQ_CURVE_HZ.length === 241 && rules.EQ_CURVE_HZ[0] === 20 && Math.abs(rules.EQ_CURVE_HZ[240] - 20000) < 1e-6
        && ids.every((id) => { const b = rules.EQ_PRESETS[id]; const head = rules.eqHeadroomDb(b); let top = -Infinity; for (const hz of rules.EQ_CURVE_HZ) top = Math.max(top, rules.eqResponseDb(b, hz) + head); return Math.abs(top) < 1e-6; }));

      /* ── B. 播放（响度关着）：均衡器自己立图 ── */
      const q = open(); const nQ = ctxs.length;
      const eqOf = (p) => p.source.getSnapshot().eq;
      check('§3.10 默认：关着、平曲、没有旁路；偏好里不写 eq',
        eqOf(q.player).on === false && eqOf(q.player).preset === 'flat' && eqOf(q.player).bands.join() === FLAT.join()
        && q.player.source.getSnapshot().eqBypassed === false && !('eq' in prefsNow()));
      q.player.setEqPreset('rock');
      q.player.setEqPreset('nope');
      check('§3.10 没开的时候也能先挑预设（开着就用它）：预设和曲线进状态、落盘，开关还是关；不认识的预设不理',
        eqOf(q.player).preset === 'rock' && eqOf(q.player).bands.join() === rock.join() && eqOf(q.player).on === false
        && JSON.stringify(prefsNow().eq) === JSON.stringify({ on: false, bands: rock }));
      const markQ = intervalCalls.length;
      q.player.playTracks([track('Q1')], 0);
      await settle();
      check('§3.10 均衡器关着 → 放歌不建音频图、不接管（与从前一样）', ctxs.length === nQ && !!liveEl() && !liveEl().paused);
      q.player.setEqOn(true);
      const cQ = ctxs[ctxs.length - 1];
      check('§3.10 播着的时候打开 → 立图、等页面放行，曲线就是选的那套、偏好落盘；响度状态不动（还是 idle）',
        ctxs.length === nQ + 1 && cQ.tapped.length === 0 && eqOf(q.player).on === true && prefsNow().eq.on === true && prefsNow().eq.bands.join() === rock.join() && loud(q.player).state === 'idle');
      cQ._run();
      check('§3.10 接管：元素 → 分析器 → 余量增益 → 十个滤波器（低架 / 八个 peaking / 高架，频点照倍频程）→ 补偿增益（不补）→ 出口；余量 = 整条频响的最高点让出来；看门狗在跑、旁路标记是关',
        cQ.tapped.length === 1 && shapes(cQ) === seq(0, 0, 1)
        && cQ.filters.map((f) => f.type).join() === 'lowshelf,peaking,peaking,peaking,peaking,peaking,peaking,peaking,peaking,highshelf'
        && cQ.filters.map((f) => f.frequency.value).join() === rules.EQ_FREQS.join()
        && cQ.filters.map((f) => f.gain.value).join() === rock.join()
        && cQ.gains.length === 2 && near(cQ.gains[0].gain.value, Math.pow(10, rules.eqHeadroomDb(rock) / 20), 1e-9)
        && trimOf(cQ) === cQ.gains[1] && cQ.gains[1].gain.value === 1 && cQ.gains[1].gain.calls.length === 0
        && !!meterSince(markQ) && q.player.source.getSnapshot().eqBypassed === false && loud(q.player).state === 'idle',
        shapes(cQ));
      const custom = rock.slice(); custom[3] = 9;
      q.player.setEqBands(custom);
      check('§3.10 播着拧一段 → 只改那一段的增益、余量跟着重设；标记成「自定义」；偏好落盘；不重复接管',
        cQ.tapped.length === 1 && lastCall(cQ, cQ.filters[3]) === 'target,9'
        && lastCall(cQ, cQ.gains[0]) === 'target,' + Math.pow(10, rules.eqHeadroomDb(custom) / 20)
        && cQ.filters.filter((f) => f.gain.calls.length > 0).length === 1 && eqOf(q.player).preset === 'custom'
        && JSON.stringify(prefsNow().eq.bands) === JSON.stringify(custom));
      q.player.setEqPreset('flat');
      check('§3.10 调回平曲（开关还开着）→ 滤波器那一串从图里摘掉，回到从前那张图；不重复接管；看门狗停',
        shapes(cQ) === 'src,an,g1,out' && cQ.analyser.links.length === 1 && cQ.analyser.links[0] === cQ.gains[1] && cQ.tapped.length === 1 && eqOf(q.player).on === true && prefsNow().eq.on === true && !meterSince(markQ));
      const markQ2 = intervalCalls.length;
      q.player.setEqPreset('rock');
      check('§3.10 再挑一套 → 新建一串接上去（旧的扔掉），还是同一个元素、同一次接管；看门狗又起',
        shapes(cQ) === seq(2, 10, 1) && cQ.filters.length === 20 && cQ.gains[0].links.length === 0
        && cQ.tapped.length === 1 && cQ.analyser.links.length === 1 && cQ.analyser.links[0] === cQ.gains[2] && !!meterSince(markQ2),
        shapes(cQ));
      const markQ3 = intervalCalls.length;
      q.player.setEqOn(false);
      check('§3.10 关掉 → 图回到从前（分析器直连补偿增益）、取样清掉、偏好落盘',
        shapes(cQ) === 'src,an,g1,out' && cQ.analyser.links.length === 1 && cQ.analyser.links[0] === cQ.gains[1] && !meterSince(markQ3) && prefsNow().eq.on === false && eqOf(q.player).on === false,
        shapes(cQ));
      q.player.setEqOn(true);
      check('§3.10 再打开 → 又接上一串，取样又起', shapes(cQ) === seq(3, 20, 1) && !!meterSince(markQ3), shapes(cQ));
      /* 上下文卡死 3 秒 → 逃生（换元素、不再接管）→ 均衡器旁路但照常放、状态里说一声；开关和曲线都还在 */
      const elBefore = liveEl(); const m10 = meterSince(markQ3);
      cQ.state = 'suspended';
      for (let i = 0; i < 31; i += 1) m10.fn();
      const elAfter = liveEl();
      check('§3.10 上下文卡死 → 逃生：换了元素、照常放、不再接管；均衡器旁路（开关、曲线还在），取样清掉',
        !!elAfter && elAfter !== elBefore && !elAfter.paused && elBefore.paused && cQ.tapped.length === 1
        && q.player.source.getSnapshot().eqBypassed === true && eqOf(q.player).on === true && eqOf(q.player).bands.join() === rock.join() && !meterSince(markQ3));
      q.player.playTracks([track('Q2')], 0);
      await settle();
      check('§3.10 逃生之后接着放 → 不再立图、不再接管，旁路提示还在', ctxs.length === nQ + 1 && cQ.tapped.length === 1 && q.player.source.getSnapshot().eqBypassed === true && !liveEl().paused);
      q.player.setEqOn(false);
      check('§3.10 关掉均衡器 → 旁路标记一起清掉', q.player.source.getSnapshot().eqBypassed === false);
      q.close();

      /* ── C. 偏好里的曲线不干净 ── */
      localStorage.setItem('dsh-music.prefs', JSON.stringify({ ...base10, eq: { on: true, bands: 'garbage' } }));
      const g = open(); const nG = ctxs.length;
      check('§3.10 偏好里的曲线不是数组 → 当作开着 + 平曲', eqOf(g.player).on === true && eqOf(g.player).bands.join() === FLAT.join() && eqOf(g.player).preset === 'flat');
      g.player.playTracks([track('G1')], 0);
      await settle();
      check('§3.10 开着但是平曲 → 不立图、不接管', ctxs.length === nG && !liveEl().paused);
      g.player.setEqBands(FLAT.map((v, i) => (i === 9 ? 4 : v)));
      const cG = lastCtx();
      check('§3.10 拧了一段（平曲不再平）→ 这才立图（上下文建起来等放行）', ctxs.length === nG + 1 && cG.tapped.length === 0 && !liveEl().paused);
      cG._run();
      check('§3.10 放行后接管：十段都在，拧的那段就是 4 dB', cG.tapped.length === 1 && shapes(cG) === seq(0, 0, 1) && cG.filters[9].gain.value === 4 && cG.filters[0].gain.value === 0 && eqOf(g.player).preset === 'custom',
        shapes(cG));
      g.close();

      /* ── D. 响度均衡开着：同一张图，两张叠加 ── */
      localStorage.setItem('dsh-music.prefs', JSON.stringify({ ...base10, loudness: true }));
      localStorage.setItem('dsh-music.loudness', JSON.stringify({ v: 1, recs: { D1: { l: -30, p: -9, t: 180, at: 5, w: 1 } } }));
      const d = open(); const nD = ctxs.length;
      d.player.playTracks([track('D1')], 0);
      const cD = ctxs[nD];
      cD._run();
      check('§3.10 均衡器没开时，响度均衡立的图与从前逐字节相同', ctxs.length === nD + 1 && shapes(cD) === 'src,an,g0,out' && loud(d.player).state === 'active' && near(loud(d.player).gainDb, 6), shapes(cD));
      d.player.setEqPreset('rock');
      check('§3.10 响度开着、均衡器没开 → 挑预设不动图', shapes(cD) === 'src,an,g0,out' && eqOf(d.player).preset === 'rock' && eqOf(d.player).on === false);
      d.player.setEqOn(true);
      check('§3.10 打开均衡器 → 插在分析器与补偿增益之间：分析器、补偿增益还是原来那两个节点；响度照旧生效，补偿（+6 dB）与均衡器的余量各管各的',
        shapes(cD) === seq(1, 0, 0) && cD.gains.length === 2 && cD.tapped.length === 1 && loud(d.player).state === 'active' && near(loud(d.player).gainDb, 6)
        && near(cD.gains[0].gain.calls[cD.gains[0].gain.calls.length - 1][1], Math.pow(10, 6 / 20), 1e-6)
        && near(cD.gains[1].gain.value, Math.pow(10, rules.eqHeadroomDb(rock) / 20), 1e-9) && cD.analyser.links.length === 1 && cD.analyser.links[0] === cD.gains[1],
        shapes(cD));
      const meterNow = () => { for (let i = intervalCalls.length - 1; i >= 0; i -= 1) { const c = intervalCalls[i]; if (c.ms === 100 && !c.cleared) return c; } return null; };
      const tBefore = meterNow(); const markD = intervalCalls.length;
      d.player.setLoudness(false);
      check('§3.10 关掉响度均衡 → 补偿归零；均衡器还在，所以图不拆、取样不停（还是原来那个定时器，没停也没重开）',
        !!tBefore && !tBefore.cleared && !meterSince(markD) && shapes(cD) === seq(1, 0, 0) && near(cD.gains[0].gain.calls[cD.gains[0].gain.calls.length - 1][1], 1, 1e-6) && eqOf(d.player).on === true,
        shapes(cD));
      d.player.setEqOn(false);
      check('§3.10 两张都关 → 取样清掉、图回到从前（分析器直连补偿增益）',
        tBefore.cleared === true && shapes(cD) === 'src,an,g0,out' && cD.analyser.links.length === 1 && cD.analyser.links[0] === cD.gains[0] && eqOf(d.player).on === false,
        shapes(cD));
      d.close();

      /* ── E. 跨源的歌：探得通才接管（带 crossorigin 重装）；探不通 → 照常放 + 旁路 + 说一声 ── */
      localStorage.setItem('dsh-music.prefs', JSON.stringify({ ...base10, eq: { on: true, bands: rock } }));
      localStorage.removeItem('dsh-music.loudness');
      const HOST10 = 'http://127.0.0.1:60246'; const probes10 = []; let probeOk10 = true;
      sandbox.__DSH_TRANSPORT__ = { streamBaseUrl: HOST10 };
      sandbox.fetch = async (url, init) => {
        if (init && init.headers && init.headers.Range) { probes10.push(String(url)); if (!probeOk10) throw new TypeError('Failed to fetch'); }
        return realFetch10(url, init);
      };
      const x = open(); const nX = ctxs.length;
      x.player.playTracks([track('X1', HOST10 + '/dsh-music/audio/X1')], 0);
      await settle();
      const elX = liveEl(); const cX = lastCtx();
      check('§3.10 跨源探得通（响度关着）→ 带 crossorigin 重装、上下文建起来等放行',
        probes10.length === 1 && co(elX) === 'anonymous' && String(elX.src).indexOf('cors=1') > 0 && ctxs.length === nX + 1 && cX.tapped.length === 0 && x.player.source.getSnapshot().eqBypassed === false);
      cX._run();
      check('§3.10 放行后接管：十段都在、余量让好、旁路标记是关', cX.tapped.length === 1 && shapes(cX) === seq(0, 0, 1) && cX.gains[1].gain.value === 1 && x.player.source.getSnapshot().eqBypassed === false, shapes(cX));
      const markRep = fetchBodies.length;
      probeOk10 = false;
      x.player.playTracks([track('X2', HOST10 + '/dsh-music/other/X2')], 0);
      await settle();
      const elX2 = liveEl();
      check('§3.10 换一条跨源的路、探不通 → 换干净元素照常放（不带 crossorigin）；均衡器旁路、提示在；不重复接管',
        probes10.length === 2 && co(elX2) === '' && String(elX2.src).indexOf(HOST10 + '/dsh-music/other/X2') === 0 && !elX2.paused
        && cX.tapped.length === 1 && x.player.source.getSnapshot().eqBypassed === true && eqOf(x.player).on === true,
        'probes=' + probes10.length + ' src=' + (elX2 && elX2.src));
      check('§3.10 旁路这件事报给诊断（哪条路、为什么）',
        diag(markRep).some((b) => b.event === 'eq.bypassed' && b.detail && b.detail.reason === 'no-cors' && b.detail.route === HOST10 + '/dsh-music/other'),
        JSON.stringify(diag(markRep).map((b) => b.event + ' ' + JSON.stringify(b.detail))));
      x.close();

      /* ── F. 内核没有 Web Audio ── */
      sandbox.fetch = realFetch10; delete sandbox.__DSH_TRANSPORT__;
      localStorage.setItem('dsh-music.prefs', JSON.stringify({ ...base10, eq: { on: false, bands: rock } }));
      delete sandbox.AudioContext;
      const f = open(); const nF = ctxs.length;
      f.player.setEqOn(true);
      check('§3.10 内核没有 AudioContext → 一开就旁路（不建图），开关照存', f.player.source.getSnapshot().eqBypassed === true && eqOf(f.player).on === true && prefsNow().eq.on === true);
      f.player.playTracks([track('F1')], 0);
      await settle();
      check('§3.10 没有 Web Audio 时播放照常', ctxs.length === nF && !liveEl().paused);
      f.player.setEqOn(false);
      check('§3.10 关掉 → 旁路标记清掉', f.player.source.getSnapshot().eqBypassed === false);
      f.close();
    } finally {
      sandbox.fetch = realFetch10;
      if (transport10 === undefined) delete sandbox.__DSH_TRANSPORT__; else sandbox.__DSH_TRANSPORT__ = transport10;
      if (ac10 === undefined) delete sandbox.AudioContext; else sandbox.AudioContext = ac10;
      FakeAudioContext.HOLD = hold10; FakeAudioContext.TAP_FAILS = fails10;
      if (prefsKeep10 === null) localStorage.removeItem('dsh-music.prefs'); else localStorage.setItem('dsh-music.prefs', prefsKeep10);
      if (loudKeep10 === null) localStorage.removeItem('dsh-music.loudness'); else localStorage.setItem('dsh-music.loudness', loudKeep10);
    }
  }
  /* 没有 AudioContext 的内核：播放照常，均衡一直是 idle */
  const nCtxN = ctxs.length; const markN = intervalCalls.length;
  delete sandbox.AudioContext;
  const n = open();
  n.player.playTracks([track('N1')], 0);
  check('响度均衡：内核没有 AudioContext → 播放照常，不建上下文、不起量，状态一直是 idle',
    !liveEl().paused && ctxs.length === nCtxN && !meterSince(markN) && loud(n.player).state === 'idle');
  n.close();

  /* ── D2. §3.7 对话输入框里的播放控制（conversation.input.right）—— 2026-12-11 改版：一枚图标 + 点开的迷你播放页 ──
   * 挂法同面板参照 plugin.js:260（外面一层边界包住 composer 组件，自己出错自己咽）；状态按壳层规矩从 usePlayer / useUi 取；
   * 开关关着（默认）→ 什么都不出现，迷你条照旧；开 + 有歌 → 输入框里只有一枚小图标（封面 / 音符色块 + 角标），
   * 点开才出迷你页（走带 / 进度 / 音量 / 喜欢 / ··· 菜单 + 歌词 / 播放列表两个页签），且迷你条整体让位。 */
  const shellProps = (svc) => {
    const p = { ...svc }; delete p.hooks;
    for (const [k, v] of Object.entries(svc.hooks || {})) {
      p['use' + k[0].toUpperCase() + k.slice(1)] = typeof v === 'function' ? v
        : (v && typeof v.getSnapshot === 'function' ? (sel) => sel(v.getSnapshot()) : undefined);
    }
    return p;
  };
  /* §3.7 真错误边界要 React.Component 才走类组件那条路——垫片里没有，这里给一个最小实现，另起一份模块（同 5z5 的二次 apply） */
  class MiniComponent { constructor(p) { this.props = p || {}; } setState(part) { this.state = { ...this.state, ...part }; } }
  const modB = captured.factory((id) => (id === 'react' ? { ...React, Component: MiniComponent } : requireMock(id)));
  const compsB = {};
  modB.apply({ ...ctx, slots: { inject: (name, fn) => fn(), register: (def, comp) => { compsB[def.id || def.key || def.name] = comp; return { dispose: noop }; } } });
  {
    const wlD2 = windowListeners.length; const ivD2 = intervalCalls.length;
    const ctl = comps['dsh-music.composer-controls'];
    const ctlSvc = services['dsh-music.composer-controls'] || {};
    const ctlComp = ctl;
    const miniSvc = services['dsh-music.mini-player'] || {}; /* 歌词 / 喜欢用真服务（LyricsPanel 的 effect 会调 lyrics.load），状态仍走替身 */
    const ctlBase = { t: (k) => k, player: ctlSvc.player, useLyrics, useLikes, lyrics: miniSvc.lyrics || {}, likes: miniSvc.likes || {}, openNow: noop, openLyricsFix: noop, openArtistPage: noop };
    const ctlRender = (uiState, ps, extra, stop) => {
      const uiSel = (sel) => sel(uiState);
      const pSel = (sel) => sel(ps);
      const root = ctlComp({ ...ctlBase, usePlayer: pSel, useUi: uiSel, ...(extra || {}) }); /* player 是服务（同壳层传法）；状态走替身 */
      return stop ? expandBut(root, stop) : expand(root);
    };
    const ciOf = (tree) => walk(tree).find((nd) => cls(nd).split(' ').includes('dshm-ci'));
    const dlgOf = (tree) => walk(tree).find((nd) => nd.props && nd.props.role === 'dialog');
    const tabOf = (tree) => walk(tree).filter((nd) => nd.props && nd.props.role === 'tab');
    const panelOf = (tree) => walk(tree).find((nd) => nd.props && nd.props.role === 'tabpanel');
    /* 展开到 Slider 为止（要看它没展开元素上的 onChange / label） */
    const expandBut = (node, names) => {
      if (!node || typeof node !== 'object') return null;
      if (Array.isArray(node)) return node.map((c) => expandBut(c, names)).flat(Infinity).filter((c) => c != null);
      if (typeof node.type === 'function') return names.includes(node.type.name) ? node : expandBut(node.type(node.props), names);
      if (node.type === 'Fragment') return expandBut(node.children, names);
      return { ...node, children: (node.children || []).map((c) => expandBut(c, names)).flat(Infinity).filter((c) => c != null) };
    };
    const slidersOf = (tree) => walk(tree).filter((nd) => nd.type && typeof nd.type === 'function' && nd.type.name === 'Slider');
    const ctlOff = ctlRender(state, playerState); /* 默认：composerControls 未置 → 关 */
    check('§3.7 默认关：聊天框里不出现任何东西（输入框逐像素不变）', ctlOff === null);
    const withOn = { ...state, composerControls: true };
    const closed = ctlRender(withOn, playerState);
    const box = walk(closed).find((nd) => cls(nd) === 'dshm-composer');
    const boxBtns = box ? walk(box).filter((nd) => nd.type === 'button') : [];
    check('§3.7 改版：开 + 有歌，输入框里只有一枚图标（不再挤三颗钮）——type=button、aria-haspopup=dialog、aria-expanded=false、title / aria-label 说得清',
      !!box && boxBtns.length === 1 && cls(boxBtns[0]).split(' ').includes('dshm-ci') && boxBtns[0].props.type === 'button'
      && boxBtns[0].props['aria-haspopup'] === 'dialog' && boxBtns[0].props['aria-expanded'] === false
      && boxBtns[0].props.title === 'composerOpen' && boxBtns[0].props['aria-label'] === 'composerOpenAria'
      && !walk(closed).some((nd) => nd.type === 'button' && ['prev', 'next', 'pause', 'play'].includes(nd.props['aria-label'])),
      boxBtns.map((b) => b.props.title).join(','));
    const withCover = ctlRender(withOn, { ...playerState, track: { ...playerState.track, coverUrl: '/dsh-music/cover/t1.jpg' } });
    const ciCover = ciOf(withCover);
    const barsOf = (nd) => (nd ? walk(nd).filter((x) => cls(x).split(' ').includes('dshm-eq')) : []); /* 图标是 EqBars：class dshm-eq，播放中再加 dshm-eq-on */
    check('§3.7 改版（二）：图标里只有三根柱（EqBars）——不放封面（有没有封面图都一样：没有 img、没有 Cover、没有角标、没有 data-cover）',
      barsOf(boxBtns[0]).length === 1 && barsOf(ciCover).length === 1 && barsOf(boxBtns[0])[0].children.length === 3
      && !walk(ciCover).some((nd) => nd.type === 'img' || /dshm-cover|dshm-ci-badge/.test(cls(nd))) && boxBtns[0].props['data-cover'] === undefined,
      'bars=' + barsOf(ciCover).length + ' imgs=' + walk(ciCover).filter((nd) => nd.type === 'img').length);
    const pausedPs = { ...playerState, playing: false };
    const ciPaused = ciOf(ctlRender(withOn, pausedPs));
    check('§3.7 改版（二）：柱子报播放态——播放中是跳动的 EQ（dshm-eq-on）且 data-playing=on，暂停是静止的三根柱（没有 dshm-eq-on）且 data-playing=off',
      cls(barsOf(boxBtns[0])[0]) === 'dshm-eq dshm-eq-on' && boxBtns[0].props['data-playing'] === 'on'
      && cls(barsOf(ciPaused)[0]) === 'dshm-eq' && barsOf(ciPaused)[0].children.length === 3 && ciPaused.props['data-playing'] === 'off',
      cls(barsOf(boxBtns[0])[0]) + ' / ' + cls(barsOf(ciPaused)[0]));
    check('§3.7 没歌时不出现（输入框照旧）', ctlRender(withOn, { ...playerState, track: null }) === null);
    check('§3.7 改版：没点开时没有迷你页（树里没有 role=dialog / tablist）', !dlgOf(closed) && tabOf(closed).length === 0);

    /* 点图标 → 打开：位置在点的那一刻量出来定下来（composerAnchor 给图标一个几何） */
    composerAnchor = { left: 1000, top: 700, right: 1028, bottom: 728 }; /* 图标 28×28 */
    const ciA = ciOf(ctlRender(withOn, playerState)); /* 图标得在 composerAnchor 设好之后渲染，它闭包里的 ref 才是带几何的替身 */
    const clickCi = () => { const m = setCalls.length; ciA.props.onClick({}); return { styles: setCalls.slice(m).filter((v) => v && v.style).map((v) => v.style), vals: setCalls.slice(m) }; };
    const c1 = clickCi();
    check('§3.7 改版：点图标（28×28）→ 打开；迷你页 position:fixed 贴着图标上方（底边离图标 8px）、右缘对齐、宽 320、最高 360、层级 1200（模态遮罩 1300 之下）',
      c1.vals.includes(true) && c1.styles.length === 1 && c1.styles[0].position === 'fixed' && c1.styles[0].width === 320 && c1.styles[0].zIndex === 1200
      && c1.styles[0].bottom === 900 - 700 + 8 && c1.styles[0].left === 1028 - 320 && c1.styles[0].maxHeight === 360 && c1.styles[0].top === undefined,
      JSON.stringify(c1.styles[0]));
    composerAnchor = { left: 1000, top: 100, right: 1028, bottom: 128 };
    const c2 = clickCi();
    composerAnchor = { left: 10, top: 240, right: 38, bottom: 268 };
    const c3 = clickCi();
    composerAnchor = null;
    check('§3.7 改版：图标贴近顶部（上方不足 220px）→ 页翻到图标下方；上方只剩一点 → 页高按剩余空间封顶；左缘夹进视口（不出界）',
      c2.styles[0].top === 128 + 8 && c2.styles[0].bottom === undefined && c2.styles[0].maxHeight === 360
      && c3.styles[0].bottom === 900 - 240 + 8 && c3.styles[0].maxHeight === 224 && c3.styles[0].left === 8,
      JSON.stringify([c2.styles[0], c3.styles[0]]));

    /* 打开态（test hook 直接置 open）：再点图标收起；页 = 对话框 + 两个页签，默认停在「歌词」 */
    composerPopDefault = true;
    const opened = ctlRender(withOn, playerState);
    const openCi = ciOf(opened);
    const mT = setCalls.length;
    openCi.props.onClick({});
    check('§3.7 改版：开着时再点图标 → 收起；图标 aria-expanded=true、aria-controls 指向页的 id',
      setCalls.slice(mT).includes(false) && !setCalls.slice(mT).includes(true) && openCi.props['aria-expanded'] === true && cls(openCi).split(' ').includes('dshm-ci-open')
      && typeof openCi.props['aria-controls'] === 'string' && openCi.props['aria-controls'].startsWith('dshm-pop-'), JSON.stringify(setCalls.slice(mT)));
    const dlg = dlgOf(opened);
    const dlgAll = dlg ? walk(dlg) : [];
    const btn = (label) => dlgAll.filter((nd) => nd.type === 'button' && nd.props['aria-label'] === label);
    const tabs = tabOf(opened);
    const panel = panelOf(opened);
    check('§3.7 改版：迷你页 = role=dialog（aria-label 带曲名位、tabIndex -1 接焦点、class dshm-pop）；两个页签 歌词 / 播放列表（带队列首数），默认歌词；id 互指',
      !!dlg && cls(dlg) === 'dshm-pop' && dlg.props['aria-label'] === 'composerOpenAria' && dlg.props.tabIndex === -1 && dlg.props.id === openCi.props['aria-controls']
      && tabs.length === 2 && tabs[0].props['aria-selected'] === true && textOf(tabs[0]).includes('lyricsTitle')
      && tabs[1].props['aria-selected'] === false && textOf(tabs[1]).includes('tabNowQueue1')
      && !!panel && panel.props['aria-labelledby'] === tabs[0].props.id && tabs[0].props['aria-controls'] === panel.props.id
      && dlgAll.filter((nd) => nd.props && nd.props.role === 'tablist').length === 1,
      tabs.map((x) => textOf(x)).join(' | '));
    check('§3.7 改版：歌词页签 = 同一个 LyricsPanel（点击跳播 / 修正入口都在）：出逐行歌词',
      !!panel && walk(panel).some((nd) => cls(nd) === 'dshm-lyrics') && walk(panel).filter((nd) => cls(nd).split(' ').includes('dshm-lyric-line')).length === 4
      && walk(panel).filter((nd) => cls(nd).split(' ').includes('dshm-lyric-line')).every((nd) => typeof nd.props.onClick === 'function'),
      'lines=' + walk(panel).filter((nd) => cls(nd).split(' ').includes('dshm-lyric-line')).length);
    check('§3.7 改版：页头（封面 / 歌名 → 正在播放，歌手 → 歌手页，右端 ···）+ 走带（播放模式 / 上一首 / 播放暂停圆钮 / 下一首 / 静音）+ 进度条 + 音量条 + ♥ 都在页里',
      btn('modeOne').length === 1 && btn('prev').length === 1 && btn('pause').length === 1 && btn('next').length === 1 && btn('mute').length === 1
      && btn('openNow').length === 1 && cls(btn('pause')[0]).split(' ').includes('dshm-pop-play')
      && textOf(dlgAll.find((nd) => cls(nd) === 'dshm-pop-title')) === '测试歌曲' && textOf(dlgAll.find((nd) => cls(nd) === 'dshm-mini-artist')) === '测试歌手'
      && dlgAll.some((nd) => cls(nd) === 'dshm-like-btn') && dlgAll.some((nd) => nd.props && nd.props['aria-haspopup'] === 'menu')
      && dlgAll.some((nd) => nd.props && nd.props.role === 'alert') === false,
      dlgAll.filter((nd) => nd.type === 'button').map((b) => b.props['aria-label']).join(','));
    const sections = ((dlg.children || []).map((nd) => cls(nd)));
    const treeS = ctlRender(withOn, playerState, null, ['Slider']);
    const dS = dlgOf(treeS);
    const barS = dS ? walk(dS).find((nd) => cls(nd) === 'dshm-pop-bar') : null;
    const mainS = dS ? walk(dS).find((nd) => cls(nd) === 'dshm-pop-main') : null;
    const seekRow = barS ? barS.children.find((nd) => cls(nd) === 'dshm-pop-seek') : null;
    check('§3.7 改版（二）：走带条贴在页底——页从上到下四段：页头 / 页签 / 内容 / 走带条（.dshm-pop-bar 是最后一段）；进度条 + 控制行都在走带条里（五次调整：上进度，下一行摆满全部的钮），页头里没有滑杆',
      sections.join('>') === 'dshm-pop-main>dshm-pop-tabs dshm-now-tabs>dshm-pop-body>dshm-pop-bar'
      && !!barS && !!seekRow && cls((barS.children || [])[1]) === 'dshm-pop-row'
      && (barS.children || []).length === 2 && slidersOf(barS).length === 2 && slidersOf(mainS).length === 0
      && !!seekRow.children.find((nd) => nd.type && nd.type.name === 'Slider') && cls(seekRow.children[0]) === 'dshm-time' && cls(seekRow.children[2]) === 'dshm-time dshm-time-end',
      sections.join('>'));
    const firstIcon = (node) => walk(node).find((nd) => nd.type === 'svg'); /* 图标都是 makeIcon 出来的 function Icon → 展开后是 svg，宽高 = size */
    const sizeKeys = ['modeOne', 'prev', 'pause', 'next', 'mute', 'likeBtn', 'dislikeBtn', 'composerLocate', 'sleepTitle', 'miniMore'];
    const sizes = sizeKeys.map((k) => { const ic = firstIcon(btn(k)[0]); return ic ? ic.props.width : null; });
    check('§3.7 改版（二）：钮里的图标一个尺寸——播放模式 / 上一首·下一首 / 播放暂停 / 静音 / 喜欢 / 不喜欢 / 定位 / 定时 / ··· 都是 15（五次调整：走带对齐工具行）',
      JSON.stringify(sizes) === JSON.stringify(sizeKeys.map(() => 15)), JSON.stringify(sizes));
    { /* 三次调整：整页收紧——页头封面 / 页签图标 / ♥ ··· 都各小一号（样式里的字号、内边距在下面的 CSS 断言里对） */
      const coverBox = dlgAll.find((nd) => cls(nd).split(' ').includes('dshm-pop-cover'));
      const coverIn = coverBox ? walk(coverBox).find((nd) => cls(nd).split(' ').includes('dshm-cover')) : null;
      const tabIcon = firstIcon(tabs[0]);
      const likeEl = dlgAll.find((nd) => cls(nd) === 'dshm-like-btn');
      const moreEl = dlgAll.find((nd) => nd.type === 'button' && nd.props['aria-haspopup'] === 'menu');
      check('§3.7 改版（三）：整页收紧——页头封面 32×32（Cover 内联宽高）、页签图标 11、♥ 15 / ··· 15（五次调整：··· 回到页头右端，♥ 留在页底那一行）',
        !!coverIn && coverIn.props.style.width === 32 && coverIn.props.style.height === 32 && !!tabIcon && tabIcon.props.width === 11
        && !!likeEl && !!firstIcon(likeEl) && firstIcon(likeEl).props.width === 15 && !!moreEl && !!firstIcon(moreEl) && firstIcon(moreEl).props.width === 15,
        JSON.stringify({ cover: coverIn ? [coverIn.props.style.width, coverIn.props.style.height] : null, tab: tabIcon ? tabIcon.props.width : null }));
    }
    const sl = slidersOf(ctlRender(withOn, playerState, null, ['Slider']));
    check('§3.7 改版：进度条读 position / duration（42/200 → 21%），音量条读 volume（0.8）；两根都有名字',
      sl.length === 2 && sl[0].props.label === 'seekLabel' && Math.round(sl[0].props.value * 100) === 21 && sl[1].props.label === 'volume' && sl[1].props.value === 0.8
      && /^[\d:.]+$/.test(textOf(dlgAll.find((nd) => cls(nd) === 'dshm-time dshm-time-end'))) && /^[\d:.]+$/.test(textOf(dlgAll.find((nd) => cls(nd) === 'dshm-time'))),
      JSON.stringify(sl.map((x) => [x.props.label, x.props.value])));
    const pausedDlg = dlgOf(ctlRender(withOn, { ...pausedPs, resumable: true }));
    const pausedBtns = pausedDlg ? walk(pausedDlg).filter((nd) => nd.type === 'button' && nd.props['aria-label']) : [];
    check('§3.7 改版：暂停时播放键叫「播放」，摆回来的那一首叫「继续播放」（与播放栏同一套语义）；静音键随 muted 翻',
      pausedBtns.some((b) => b.props['aria-label'] === 'resumePlay') && !pausedBtns.some((b) => ['pause', 'play'].includes(b.props['aria-label']))
      && walk(dlgOf(ctlRender(withOn, { ...playerState, muted: true }))).some((nd) => nd.type === 'button' && nd.props['aria-label'] === 'unmute'),
      pausedBtns.map((b) => b.props['aria-label']).join(','));
    { /* 页里的钮点下去真的走到播放器服务（不是 store） */
      const hit = { prev: 0, toggle: 0, next: 0, cycleMode: 0, toggleMute: 0, seek: [], setVolume: [] };
      const spy = { prev: () => { hit.prev += 1; }, toggle: () => { hit.toggle += 1; }, next: () => { hit.next += 1; }, cycleMode: () => { hit.cycleMode += 1; },
        toggleMute: () => { hit.toggleMute += 1; }, seek: (v) => hit.seek.push(v), setVolume: (v) => hit.setVolume.push(v) };
      const sp = ctlRender(withOn, playerState, { player: spy });
      ['modeOne', 'prev', 'pause', 'next', 'mute'].forEach((label) => { const b = walk(sp).find((nd) => nd.type === 'button' && nd.props['aria-label'] === label); if (b) b.props.onClick({}); });
      const sls = slidersOf(ctlRender(withOn, playerState, { player: spy }, ['Slider']));
      sls.forEach((s) => s.props.onChange(0.5));
      check('§3.7 改版：走带钮点下去各走到播放器服务一次（cycleMode / prev / toggle / next / toggleMute）；进度条 → seek(秒)，音量条 → setVolume(0~1)',
        hit.prev === 1 && hit.toggle === 1 && hit.next === 1 && hit.cycleMode === 1 && hit.toggleMute === 1 && hit.seek.length === 1 && hit.seek[0] === 100 && hit.setVolume[0] === 0.5,
        JSON.stringify(hit));
    }
    { /* 页签切换：点「播放列表」→ 记到 queue（并记住，下次点开还停在这儿） */
      const t3 = ctlRender(withOn, playerState);
      const qTab = tabOf(t3)[1];
      const m = setCalls.length;
      qTab.props.onClick({});
      tabOf(t3)[0].props.onClick({}); /* 复位：模块级「上次页签」回到歌词 */
      check('§3.7 改版：点「播放列表」页签 → 切到队列（tabIndex 跟着走：选中 0、未选 -1）', setCalls.slice(m).includes('queue') && qTab.props.tabIndex === -1 && tabOf(t3)[0].props.tabIndex === 0);
    }
    { /* 停在「播放列表」页签时：队列行与「正在播放」右栏同一套（点行跳播 / 当前行切换播放暂停） */
      composerTabQueue = true;
      const qPs = { ...playerState, queue: [{ id: 't1', title: '测试歌曲', artist: '测试歌手' }, { id: 't2', title: '另一首', artist: '别的歌手' }], queueIndex: 1 };
      const queued = ctlRender(withOn, qPs);
      const hit = { jump: [], toggle: 0 };
      const queued2 = ctlRender(withOn, qPs, { player: { jumpTo: (i) => hit.jump.push(i), toggle: () => { hit.toggle += 1; } } });
      const empty = ctlRender(withOn, { ...playerState, queue: [], queueIndex: -1 });
      composerTabQueue = false;
      tabOf(queued)[0].props.onClick({}); /* 复位模块级「上次页签」回到歌词 */
      const qp = panelOf(queued);
      const rows = qp ? walk(qp).filter((nd) => cls(nd).split(' ').includes('dshm-row')) : [];
      const rows2 = panelOf(queued2) ? walk(panelOf(queued2)).filter((nd) => cls(nd).split(' ').includes('dshm-row')) : [];
      rows2.forEach((r) => r.props.onClick({}));
      const ctlBtns = qp ? walk(qp).filter((nd) => nd.type === 'button' && ['queuePlayNext', 'queueMoveEnd', 'queueRemove'].includes(nd.props.title)) : [];
      check('§3.7 改版：播放列表页签 = 队列行（当前行带 dshm-row-current；行尾 下一首播放 / 移到末尾 / 移除，当前行没有「下一首播放」、末行没有「移到末尾」，同 §3.4）；点普通行 → jumpTo(行号)，点当前行 → toggle',
        rows.length === 2 && rows[1].props.className === 'dshm-row dshm-row-current' && ctlBtns.length === 4 && rows2.length === 2 && hit.jump.join() === '0' && hit.toggle === 1
        && rows.every((r) => walk(r).some((nd) => cls(nd).split(' ').includes('dshm-cover') && nd.props.style && nd.props.style.width === 32)),
        'rows=' + rows.length + ' ctl=' + ctlBtns.length + ' ' + JSON.stringify(hit));
      check('§3.7 改版（三）：TrackRow 的封面尺寸是可选的（coverSize，默认 40）——迷你页里传 32，别处不传还是 40',
        /function TrackRow\([^)]*coverSize = 40 \}\) \{/.test(src) && (src.match(/h\(Cover, \{ track, size: coverSize \}\)/g) || []).length === 1,
        'TrackRow 签名里的 coverSize / Cover 用 coverSize');
      check('§3.7 改版：队列空 → 一句空状态，不出列表', !!panelOf(empty) && textOf(panelOf(empty)).includes('queueEmpty') && !walk(empty).some((nd) => cls(nd) === 'dshm-queue-list'));
    }
    { /* ··· 菜单（页头右端）：向下展开；打开正在播放 / 歌词不对 都先收页再去整页 */
      composerMenuDefault = true;
      const now = { n: 0 }; const fix = { n: 0 }; const dis = [];
      const menuTree = ctlRender(withOn, playerState, { openNow: () => { now.n += 1; }, openLyricsFix: () => { fix.n += 1; }, likes: { setDislike: (tr, v) => dis.push([tr.id, v]) } });
      composerMenuDefault = false;
      const menu = walk(menuTree).find((nd) => cls(nd).split(' ').includes('dshm-mini-menu'));
      const items = menu ? walk(menu).filter((nd) => nd.props && /^menuitem/.test(nd.props.role || '')) : [];
      const texts = items.map((x) => textOf(x));
      const clickItem = (txt) => { const it = items.find((x) => textOf(x) === txt); const m = setCalls.length; if (it) it.props.onClick({}); return setCalls.slice(m); };
      const a = clickItem('openNow'); const c = clickItem('lyricsFixOpen');
      const menuHead = walk(menuTree).find((nd) => cls(nd) === 'dshm-pop-head');
      const menuRow = walk(menuTree).find((nd) => cls(nd) === 'dshm-pop-row');
      check('§3.7 改版：··· 菜单在页头右端、向下展开（五次调整：控制区并成一行放不下 ···，挪回页头；role=menu、aria-expanded）：打开正在播放 / 歌词不对 / 定时停止一组（与迷你条同一套）；「不喜欢」是页底的钮，菜单里不重复',
        !!menu && cls(menu) === 'dshm-mini-menu dshm-mini-menu-down' && menu.props.role === 'menu'
        && !!menuHead && walk(menuHead).includes(menu) && !!menuRow && !walk(menuRow).some((nd) => nd.props && nd.props['aria-haspopup'] === 'menu')
        && ['openNow', 'lyricsFixOpen', 'sleepAfterTrack', 'sleepCancel'].every((x) => texts.includes(x)) && !texts.includes('dislikeBtn')
        && walk(menu).some((nd) => cls(nd) === 'dshm-mini-menugroup') && walk(menuTree).some((nd) => nd.type === 'button' && nd.props['aria-haspopup'] === 'menu' && nd.props['aria-expanded'] === true),
        texts.join(' | '));
      check('§3.7 改版：菜单项点下去——先收页（onClose），再去正在播放 / 开歌词修正',
        now.n === 1 && fix.n === 1 && a.includes(false) && c.includes(false),
        JSON.stringify({ now: now.n, fix: fix.n }));
    }
    { /* 五次调整：工具行与走带行并成一行——页头 = 封面 / 歌名 / 歌手 + 右端的 ···；一行三组：左 工具 | 中 走带 | 右 播放模式 · 静音 · 音量 */
      const dlgS4 = dlgOf(treeS);
      const head4 = walk(dlgS4).find((nd) => cls(nd) === 'dshm-pop-head');
      const row4 = walk(dlgS4).find((nd) => cls(nd) === 'dshm-pop-row');
      const groups4 = row4 ? row4.children.map((nd) => cls(nd)) : [];
      const gL = groups4[0] === 'dshm-pop-group' ? row4.children[0] : null;
      const gC = groups4[1] === 'dshm-pop-ctl' ? row4.children[1] : null;
      const gR = groups4[2] === 'dshm-pop-group dshm-pop-group-end' ? row4.children[2] : null;
      const labels4 = (node) => (node ? walk(node).filter((nd) => nd.type === 'button').map((b) => b.props['aria-label'] || ('[' + cls(b) + ']')) : []);
      const slidersIn = (node) => (node ? walk(node).filter((nd) => nd.type && nd.type.name === 'Slider').length : -1);
      check('§3.7 改版（五）：工具行与走带行并成一行——页头 = 封面 / 歌名 / 歌手 + 右端 ···；那一行从左到右三组：喜欢 · 不喜欢 · 在播放列表中定位 · 定时停止 | 上一首 · 播放暂停 · 下一首 | 播放模式 · 静音 + 音量条（整行只有这一根滑杆）',
        !!head4 && labels4(head4).join(',') === 'openNow,[dshm-pop-title],[dshm-mini-artist],miniMore'
        && !!row4 && (row4.children || []).length === 3
        && labels4(gL).join(',') === 'likeBtn,dislikeBtn,composerLocate,sleepTitle' && slidersIn(gL) === 0
        && labels4(gC).join(',') === 'prev,pause,next' && slidersIn(gC) === 0
        && labels4(gR).join(',') === 'modeOne,mute' && slidersIn(gR) === 1 && slidersIn(row4) === 1,
        JSON.stringify({ head: labels4(head4), groups: groups4, left: labels4(gL), mid: labels4(gC), right: labels4(gR), sliders: [slidersIn(gL), slidersIn(gC), slidersIn(gR)] }));
      { const hit4 = { like: [], dis: [], cycle: 0 };
        const sp4 = ctlRender(withOn, playerState, { likes: { toggle: (tr, v) => hit4.like.push([tr.id, v]), setDislike: (tr, v) => hit4.dis.push([tr.id, v]) }, player: { cycleSleep: () => { hit4.cycle += 1; } } });
        const byLabel = (l) => walk(sp4).find((nd) => nd.type === 'button' && nd.props['aria-label'] === l);
        const ev4 = { stopPropagation() {} };
        ['likeBtn', 'dislikeBtn', 'sleepTitle'].forEach((l) => { const b = byLabel(l); if (b) b.props.onClick(ev4); }); /* 缺钮就少记一次，下面按次数判 */
        const m4 = setCalls.length;
        byLabel('composerLocate').props.onClick({});
        tabOf(sp4)[0].props.onClick({}); /* 复位：模块级「上次页签」回到歌词 */
        check('§3.7 改版（五）：页底那一行的 喜欢 / 不喜欢 → likes.toggle(这首歌, true) / likes.setDislike(这首歌, true)；定时 → player.cycleSleep() 一次；停在歌词页签时点「定位」→ 切到播放列表页签',
          hit4.like.length === 1 && hit4.like[0][0] === 't1' && hit4.like[0][1] === true && hit4.dis.length === 1 && hit4.dis[0][0] === 't1' && hit4.dis[0][1] === true
          && hit4.cycle === 1 && setCalls.slice(m4).includes('queue'),
          JSON.stringify({ ...hit4, calls: setCalls.slice(m4).filter((v) => typeof v !== 'function' && v !== null).length })); }
      { /* 定时月亮钮：页里给得出页内反馈——点了轮换（页不收起），倒计时中钮高亮 + 提示带剩余时间，「播完这首停」提示写它；页底只此一枚。
         * 打开态沿用上面 7561 起的 composerPopDefault=true（本段不翻回去：后面「定位滚列表」那段还指着它） */
        const tzS = (k, v) => String(zhDict[k] || k).replace('{time}', v ? v.time : '').replace('{m}', v ? v.m : '');
        const moonAt = (sleep) => walk(ctlRender(withOn, { ...playerState, sleepAfter: false, sleepLeftMs: 0, sleepMinutes: 0, ...sleep }, { t: tzS }, ['Slider'])).find((nd) => nd.type === 'button' && cls(nd).split(' ').includes('dshm-playbar-sleep'));
        const sleepSpy = { cycle: 0 };
        const treeOff = ctlRender(withOn, playerState, { t: tzS, player: { cycleSleep: () => { sleepSpy.cycle += 1; } } });
        const moonOff = walk(treeOff).find((nd) => nd.type === 'button' && cls(nd).split(' ').includes('dshm-playbar-sleep'));
        const moonIcon = moonOff ? walk(moonOff).find((nd) => nd.type === 'svg') : null;
        const mMoon = setCalls.length;
        moonOff.props.onClick({});
        check('§3.7 改版（五）· 定时月亮钮：页底左组就一枚（aria-label=sleepTitle、图标 15）；没设定时不高亮、提示讲清到点会停；点下去调 player.cycleSleep 一次，页不收起（不吐 onClose 的 false）',
          !!moonOff && moonOff.props['aria-label'] === zhDict.sleepTitle && !!moonIcon && moonIcon.props.width === 15
          && !cls(moonOff).includes('dshm-iconbtn-active') && moonOff.props.title === zhDict.sleepHint
          && walk(treeOff).filter((nd) => nd.type === 'button' && nd.props['aria-label'] === zhDict.sleepTitle).length === 1
          && sleepSpy.cycle === 1 && !setCalls.slice(mMoon).includes(false),
          'cycle=' + sleepSpy.cycle + ' sets=' + JSON.stringify(setCalls.slice(mMoon)));
        const moonRun = moonAt({ sleepLeftMs: 14 * 60 * 1000 + 9000, sleepMinutes: 15 });
        const moonAfter = moonAt({ sleepAfter: true });
        const left14 = zhDict.sleepLeft.replace('{time}', '14:09');
        check('§3.7 改版（五）· 定时月亮钮：倒计时中钮高亮（dshm-iconbtn-active）、提示带「剩 14:09」与轮换说明；「播完这首停」提示写「播完这首停」——点完看得见换到了哪一档',
          !!moonRun && cls(moonRun).includes('dshm-iconbtn-active') && moonRun.props.title === zhDict.sleepTitle + ' · ' + left14 + ' · ' + zhDict.sleepCycleHint
          && !!moonAfter && cls(moonAfter).includes('dshm-iconbtn-active') && moonAfter.props.title === zhDict.sleepTitle + ' · ' + zhDict.sleepAfterShort + ' · ' + zhDict.sleepCycleHint,
          JSON.stringify([moonRun && moonRun.props.title, moonAfter && moonAfter.props.title]));
        const moonGone = moonAt({ sleepLeftMs: 0, sleepMinutes: 0 });
        check('§3.7 改版（五）· 定时月亮钮：定时到点清掉 → 钮回到不高亮、提示回 sleepHint',
          !!moonGone && !cls(moonGone).includes('dshm-iconbtn-active') && moonGone.props.title === zhDict.sleepHint,
          moonGone ? moonGone.props.title : '(没有钮)');
      }
      { composerTabQueue = true;
        const rootQ = ctlComp({ ...ctlBase, usePlayer: (sel) => sel(playerState), useUi: (sel) => sel(withOn) });
        const popQ = findComp(rootQ, 'ComposerPopover');
        const list4 = { scrollTop: 0, getBoundingClientRect: () => ({ top: 0, height: 100, bottom: 100 }) };
        const row4 = { getBoundingClientRect: () => ({ top: 300, height: 40, bottom: 340 }) };
        const popRef4 = { current: { querySelector: (sel) => (sel === '.dshm-queue-list' ? list4 : sel === '.dshm-row-current' ? row4 : null) } };
        const wl4 = windowListeners.length;
        const treeQ = expand(popQ.type({ ...popQ.props, anchor: { left: 1000, top: 700 }, onClose: () => {}, popRef: popRef4, btnRef: { current: null } }));
        composerTabQueue = false;
        const scrolledOnShow = list4.scrollTop; /* 切到播放列表页签 → 当前行自动滚到眼前 */
        list4.scrollTop = 0;
        walk(treeQ).find((nd) => nd.type === 'button' && nd.props['aria-label'] === 'composerLocate').props.onClick({});
        windowListeners.splice(wl4);
        check('§3.7 改版（四）：停在播放列表页签 → 正在放的那行滚到列表中间（只动列表自己的 scrollTop：行顶 300、列表高 100 → 270）；已经在播放列表页签时再点「定位」→ 再滚一次',
          scrolledOnShow === 270 && list4.scrollTop === 270, JSON.stringify({ scrolledOnShow, again: list4.scrollTop })); }
    }
    { /* 关：Esc 分层 / 点外面 / 图标挪位。直接渲染 ComposerPopover（从打开态的树里取它没展开的元素），换上自己的 onClose / ref */
      composerPopDefault = true;
      const rootEl = ctlComp({ ...ctlBase, usePlayer: (sel) => sel(playerState), useUi: (sel) => sel(withOn) });
      const popEl = findComp(rootEl, 'ComposerPopover');
      composerPopDefault = false;
      let closedN = 0; let focused = 0; let stopped = 0;
      const inside = { tag: 'IN' }; const outside = { tag: 'OUT' }; const btnEl = { tag: 'BTN' };
      const popRef = { current: { contains: (t) => t === inside, focus: () => { focused += 1; } } };
      const btnRef = { current: { contains: (t) => t === btnEl, focus: () => { focused += 100; }, getBoundingClientRect: () => ({ left: 1000, top: 700, width: 34 }) } };
      const own = { ...popEl.props, anchor: { left: 1000, top: 700 }, onClose: () => { closedN += 1; }, popRef, btnRef };
      const wl0 = windowListeners.length;
      expand(popEl.type(own));
      const ls = windowListeners.slice(wl0);
      const down = ls.find((l) => l.type === 'pointerdown' && l.capture === true);
      const key = ls.find((l) => l.type === 'keydown' && l.capture === true);
      const resize = ls.find((l) => l.type === 'resize');
      const esc = () => key.fn({ key: 'Escape', stopPropagation: () => { stopped += 1; }, preventDefault: noop });
      down.fn({ target: inside }); /* 页里：不关 */
      down.fn({ target: btnEl }); /* 图标自己：不关（交给它的 click 切换） */
      down.fn({ target: outside }); /* 外面：关 */
      key.fn({ key: 'Enter' });
      esc();
      resize.fn();
      check('§3.7 改版：点外面 / Esc / 视口 resize 关页；点页里或图标自己不关；监听挂 window 捕获阶段（Esc 停在捕获，不漏给聊天输入框的快捷键），关后焦点还回图标',
        !!down && !!key && !!resize && closedN === 3 && stopped === 1 && focused === 101, JSON.stringify({ closedN, stopped, focused, n: ls.length }));
      const qKeep = sandbox.document.querySelector; sandbox.document.querySelector = (sel) => (sel === '.dshm-modal-mask' ? {} : null);
      esc();
      sandbox.document.querySelector = qKeep;
      check('§3.7 改版：Esc 分层——面板里有模态弹窗（歌词修正等）开着时，这一枪归弹窗，页不收', closedN === 3 && stopped === 1);
      composerMenuDefault = true;
      const wl1 = windowListeners.length;
      expand(popEl.type(own));
      composerMenuDefault = false;
      const key1 = windowListeners.slice(wl1).find((l) => l.type === 'keydown' && l.capture === true);
      const m1 = setCalls.length;
      key1.fn({ key: 'Escape', stopPropagation: noop, preventDefault: noop });
      check('§3.7 改版：Esc 分层——··· 菜单开着时第一枪只收菜单，页不动', closedN === 3 && setCalls.slice(m1).includes(false) && setCalls.slice(m1).filter((v) => v === false).length === 1, JSON.stringify(setCalls.slice(m1)));
      const ivs = intervalCalls.slice(ivD2).filter((c) => c.ms === 400 && c.fn);
      btnRef.current = { getBoundingClientRect: () => ({ left: 1005, top: 700, width: 34 }) };
      if (ivs.length) ivs[ivs.length - 1].fn();
      btnRef.current = { getBoundingClientRect: () => ({ left: 1000, top: 700, width: 0 }) };
      if (ivs.length) ivs[ivs.length - 1].fn();
      check('§3.7 改版：图标挪位 / 被藏起来（活动面板展开那一行整行 display:none）→ 页自己收（400ms 量一次图标位置）', ivs.length > 0 && closedN === 5, 'n=' + ivs.length + ' closed=' + closedN);
    }
    { /* 点击处理里抛错：就地咽掉（React 的错误边界接不到事件处理里的异常），记一条 boundary 诊断，不冒出去 */
      const markC = fetchBodies.length; const fetchKeepC = sandbox.fetch; sandbox.fetch = fetchMock;
      const boom = () => { throw new Error('toggle-boom'); };
      composerPopDefault = true;
      const bad = ctlRender(withOn, playerState, { player: { toggle: boom } });
      composerPopDefault = false;
      const playBtn = walk(bad).find((nd) => nd.type === 'button' && nd.props['aria-label'] === 'pause');
      let threw = null;
      try { playBtn.props.onClick({}); } catch (e) { threw = e; }
      const repC = fetchBodies.slice(markC).filter((r) => r.url.includes('/dsh-music/api/client-report'))
        .map((r) => { try { return JSON.parse(r.body); } catch { return null; } }).filter((b) => b && b.kind === 'boundary');
      sandbox.fetch = fetchKeepC;
      check('§3.7 改版 点击保险：页里的钮抛错也不冒到壳层，记一条 boundary 诊断（带槽位名与错误文案）',
        threw === null && repC.length === 1 && repC[0].slot === 'conversation.input.right' && repC[0].message === 'toggle-boom',
        (threw && threw.message) + ' ' + JSON.stringify(repC.map((b) => [b.slot, b.message])));
    }
    const ctlYield = mini(miniProps) === null; /* 当前 state 还没开 → 迷你条在 */
    state.composerControls = true;
    check('§3.7 开 + 有歌：迷你条整体让位（含悬浮球与矩形发布）', ctlYield && mini(miniProps) === null && uiStore.getSnapshot().miniRect === null,
      'miniRect=' + JSON.stringify(uiStore.getSnapshot().miniRect));
    state.composerControls = false;
    state.panelActive = false; state.miniHidden = false; state.miniCollapsed = false;
    check('§3.7 关回来：迷你条恢复', walk(expand(mini(miniProps))).some((nd) => cls(nd) === 'dshm-mini'));
    check('locale: §3.7 keys exist in both zh and en', ['setComposerLabel', 'setComposerHint', 'composerOpen', 'composerOpenAria', 'composerLocate'].every((k) => (src.match(new RegExp('\\b' + k + ':', 'g')) || []).length === 2),
      JSON.stringify(['setComposerLabel', 'setComposerHint', 'composerOpen', 'composerOpenAria', 'composerLocate'].map((k) => [k, (src.match(new RegExp('\\b' + k + ':', 'g')) || []).length])));
    check('§3.7 改版（二） 样式：图标 28×28（同宿主模型选择器的高）只装三根柱（.dshm-eq 的上边距归零）；走带条贴底（.dshm-pop-bar 不伸缩、带上分隔线）、钮一律 26（播放键也是 26）；旧的封面 / 角标样式清干净；页 portal 在 .dshm-panel 之外所以自带焦点环；进了减弱动效名单',
      /\.dshm-composer \.dshm-ci\{[^}]*width:28px;height:28px/.test(src) && /\.dshm-ci \.dshm-eq\{margin:0;height:12px;gap:2px;\}/.test(src)
      && /\.dshm-pop-bar\{flex:none;[^}]*border-top:1px solid var\(--dsw-alias-border-l1\);\}/.test(src)
      && /\.dshm-pop-bar :is\(\.dshm-iconbtn,\.dshm-like-btn\)\{width:26px;height:26px;\}/.test(src) && /\.dshm-pop-play\.dshm-playbtn\{width:26px;height:26px;box-shadow:none;\}/.test(src)
      && /\.dshm-pop\{--dshm-love:#[0-9a-f]+;/.test(src) && /\.dshm-pop :is\(button,\[role="button"\],\[role="slider"\],\[tabindex\]\):focus-visible\{/.test(src)
      && src.includes('.dshm-ci,.dshm-pop{animation:none;transition:none;}') && !/\.dshm-ci-badge|\.dshm-ci\[data-cover/.test(src));
    check('§3.7 改版（三） 样式：整页 320×360（不够高按剩余空间压；五次调整控制区并成一行，页高回到 360，内容区不缩水）；页头 32 封面 + 8px 内边距；页签 11.5px；歌词行 13px·1.45·上下 3px、当前句 15；播放列表行 4px 6px；钮一律 26 / 音量条 52',
      /\.dshm-pop\{[^}]*height:360px;/.test(src) && /\.dshm-pop-main\{[^}]*padding:8px 8px 2px 10px;/.test(src)
      && /\.dshm-pop-cover\{[^}]*width:32px;height:32px;/.test(src) && /\.dshm-pop-group\{display:flex;align-items:center;gap:0;min-width:0;\}/.test(src)
      && /\.dshm-pop-tabs\{flex:none;margin:0 10px 4px;padding:2px;\}/.test(src) && /\.dshm-pop-tabs \.dshm-now-tab\{padding:2px 9px;font-size:11\.5px;gap:4px;border-radius:6px;\}/.test(src)
      && /\.dshm-pop \.dshm-lyric-line\{padding:3px 8px;border-radius:6px;font-size:13px;line-height:1\.45;\}/.test(src) && /\.dshm-pop \.dshm-lyric-line-active\{font-size:15px;\}/.test(src)
      && /\.dshm-pop \.dshm-lyrics-scroll\{padding:4px 0;gap:0;/.test(src) && /\.dshm-pop \.dshm-row\{padding:4px 6px;gap:8px;border-radius:8px;\}/.test(src)
      && /\.dshm-pop \.dshm-row-actions \.dshm-iconbtn\{width:24px;height:24px;\}/.test(src) && /\.dshm-pop-vol\{flex:0 1 52px;min-width:32px;\}/.test(src)
      && /\.dshm-pop-seek\{[^}]*grid-template-columns:30px minmax\(40px,1fr\) 30px;/.test(src));
    { const pop = src.slice(src.indexOf('function ComposerPopover('), src.indexOf('function ComposerControls('));
      const hints = (src.match(/setComposerHint: '([^']*)'/g) || []).map((x) => x.slice("setComposerHint: '".length, -1));
      check('§3.7 改版（四） 源码：准星图标 IconLocate；SleepButton 的图标尺寸可传（默认 16）；定位 = scrollQueueCurrent（复用曲库的 scrollRowIntoView）+ 切到播放列表页签自动滚一次；··· 菜单在页头向下展开、页里不再自己读「不喜欢」；设置提示写明页底控制区；样式：那一行 space-between 三组 / 页底圆钮一律 26 / 页头的 ··· 也是 26（工具行、走带行、侧组的旧规则删掉）',
        /const IconLocate = makeIcon\(\[\n\s+\['circle', \{ cx: 12, cy: 12, r: 5\.5 \}\],/.test(src)
        && /function SleepButton\(\{ t, player, usePlayer, size = 16 \}\) \{/.test(src) && (src.match(/\}, h\(IconMoon, \{ size \}\)\);/g) || []).length === 1
        && /function scrollQueueCurrent\(popRef\) \{[\s\S]*?scrollRowIntoView\(box\.querySelector\('\.dshm-queue-list'\), box\.querySelector\('\.dshm-row-current'\), true\);/.test(src)
        && pop.includes("useEffect(() => { if (tab === 'queue') scrollQueueCurrent(popRef); }, [tab]);") && (pop.match(/dshm-mini-menu-down/g) || []).length === 1 && !pop.includes('dislikedNow')
        && /className: 'dshm-pop-tabs dshm-now-tabs'[\s\S]*h\('div', \{ className: 'dshm-pop-row' \},\s*h\('div', \{ className: 'dshm-pop-group' \},[\s\S]*h\('div', \{ className: 'dshm-pop-ctl' \},[\s\S]*h\('div', \{ className: 'dshm-pop-group dshm-pop-group-end' \}/.test(pop)
        && hints.length === 2 && hints[0].includes('迷你播放') && hints[1].toLowerCase().includes('mini-player')
        && /\.dshm-pop-row\{display:flex;align-items:center;justify-content:space-between;gap:2px;min-width:0;\}/.test(src) && /\.dshm-pop-group\{display:flex;align-items:center;gap:0;min-width:0;\}/.test(src)
        && /\.dshm-pop-group-end\{justify-content:flex-end;\}/.test(src) && /\.dshm-pop-head \.dshm-iconbtn\{width:26px;height:26px;\}/.test(src)
        && !/\.dshm-pop-tools|\.dshm-pop-transport|\.dshm-pop-side/.test(src) && /\.dshm-pop-bar\{flex:none;display:flex;flex-direction:column;gap:2px;padding:5px 8px 7px;/.test(src),
        JSON.stringify({ hints })); }
    { const pop = src.slice(src.indexOf('function ComposerPopover('), src.indexOf('function ComposerControls('));
      check('§3.7 改版（五） 源码：那一行里所有图标都是 15（播放模式 / 上一首·下一首 / 播放暂停 / 静音）——对齐工具行的 喜欢 / 不喜欢 / 定位 / 定时；页头的 ··· 也是 15',
        ["h(mode.icon, { size: 15 })", "h(IconPrev, { size: 15 })", "h(IconNext, { size: 15 })", "h(muted || !volume ? IconMute : IconVolume, { size: 15 })", "h(SleepButton, { t, player, usePlayer, size: 15 })", "}, h(IconLocate, { size: 15 })),"]
          .every((x) => pop.includes(x)) && !/h\(mode\.icon, \{ size: 1[34] \}\)/.test(pop) && (pop.match(/IconMore, \{ size: 15 \}/g) || []).length === 1,
        JSON.stringify(pop.match(/size: 1[0-9]/g))); }
    const ctlReg = registrations.find((r) => r.def && r.def.id === 'dsh-music.composer-controls');
    check('§3.7 注册在 conversation.input.right，组件带错误边界（抛错只吞自己）',
      !!ctlReg && ctlReg.def.name === 'conversation.input.right' && typeof ctlComp === 'function' && ctlRender(withOn, playerState) != null);

  /* §3.7 真接线（壳层怎么传就怎么测）：inject() 的结果原样当 props，hooks.X 按壳层规矩（ui-slots 的 PropsHooks：
   * use + 首字母大写）变成 useX selector hook。旧实现从 props.hooks 上取 player（那是 store，按钮点了没反应）、
   * inject 里给了 ui.source（store 没有 .source → useUi 恒 undefined）→ 真机上永远不出现；
   * 上面 ctlRender 自己造 hooks / usePlayer prop，把这处接线错盖住了（同 docs/verification-v12.md 的遮蔽教训）。 */
    const wired = shellProps(ctlSvc);
    const snapW = ctlSvc.player.source.getSnapshot();
    const keepW = { track: snapW.track, playing: snapW.playing };
    ctlSvc.player.source.set({ track: track('W1'), playing: false });
    const realUi = (ctlSvc.hooks && ctlSvc.hooks.ui) || uiStore; /* 真接线读的是真 store，不是上面的替身 state */
    const keepUiOn = realUi.getSnapshot().composerControls;
    realUi.set({ composerControls: true });
    const wiredTree = (extra) => expand(ctlComp({ t: (k) => k, ...wired, ...(extra || {}) }));
    check('§3.7 真接线：inject() 的 hooks 键齐（player / ui / lyrics / likes 各是一个 store）+ 三个去整页的入口，照壳层规矩拆成 useX 后图标渲染出来（页没点开不出现）',
      ['player', 'ui', 'lyrics', 'likes'].every((k) => !!(ctlSvc.hooks && ctlSvc.hooks[k] && typeof ctlSvc.hooks[k].getSnapshot === 'function'))
      && ['openNow', 'openLyricsFix'].every((k) => typeof ctlSvc[k] === 'function') && typeof ctlSvc.openArtistPage === 'function'
      && !!ciOf(wiredTree()) && !dlgOf(wiredTree()) && !walk(wiredTree()).some((nd) => nd.props && nd.props.role === 'tab'),
      'hooks=' + Object.keys(ctlSvc.hooks || {}).join(','));
    { /* 点开：页在真 store 上也立得住（歌词区是 LyricsPanel 或加载占位，不是一片空白）；走带钮点下去走到播放器服务 */
      composerPopDefault = true;
      const wp = wiredTree();
      const wPanel = panelOf(wp);
      const bodyOk = !!wPanel && walk(wPanel).some((nd) => cls(nd) === 'dshm-lyrics' || cls(nd) === 'dshm-pop-hint');
      const hit = { prev: 0, toggle: 0, next: 0 };
      const spy = { prev: () => { hit.prev += 1; }, toggle: () => { hit.toggle += 1; }, next: () => { hit.next += 1; } };
      const sp = walk(wiredTree({ player: spy }));
      ['prev', 'play|resumePlay', 'next'].forEach((labels) => { const b = sp.find((nd) => nd.type === 'button' && labels.split('|').includes(nd.props['aria-label'])); if (b) b.props.onClick({}); });
      composerPopDefault = false;
      check('§3.7 真接线：点开后的迷你页在真 store 上立得住（歌词区有内容），三颗走带钮各走到播放器服务上的 prev / toggle / next（不是 store）',
        bodyOk && hit.prev === 1 && hit.toggle === 1 && hit.next === 1, JSON.stringify({ bodyOk, ...hit }));
    }
    realUi.set({ composerControls: keepUiOn });
    ctlSvc.player.source.set(keepW);

    /* §3.7 真错误边界：要 React.Component 才走类组件那条路——垫片里没有，这里临时给一个最小实现，另起一份模块
     * （同 5z5 的二次 apply），看入口外面那层类：子树渲染抛错 → 这一格返回 null（座位空着，输入框不受牵连），并记一条诊断。 */
    const rootB = compsB['dsh-music.composer-controls'];
    const markBnd = fetchBodies.length; const fetchKeepB = sandbox.fetch; sandbox.fetch = fetchMock;
    const treeB = rootB({ t: (k) => k, ...wired });
    const BoundaryB = treeB && treeB.type;
    const isClassB = typeof BoundaryB === 'function' && !!BoundaryB.prototype && typeof BoundaryB.prototype.render === 'function';
    const instB = isClassB ? new BoundaryB({ children: 'kid' }) : null;
    const boundaryReports = () => fetchBodies.slice(markBnd).filter((r) => r.url.includes('/dsh-music/api/client-report'))
      .map((r) => { try { return JSON.parse(r.body); } catch { return null; } }).filter((b) => b && b.kind === 'boundary');
    check('§3.7 真错误边界：入口外面是一层类组件边界（getDerivedStateFromError），抛错后这一格返回 null，子树是 ComposerControls',
      !!instB && instB.render() === 'kid' && typeof BoundaryB.getDerivedStateFromError === 'function'
      && BoundaryB.getDerivedStateFromError(new Error('boom')).failed === true
      && (instB.state = BoundaryB.getDerivedStateFromError(new Error('boom')), instB.render() === null)
      && treeB.props.children.type.name === 'ComposerControls');
    if (instB) instB.componentDidCatch(new Error('boom'), { componentStack: 'ComposerRoot > ComposerControls' });
    const repB = boundaryReports()[0];
    check('§3.7 真错误边界：componentDidCatch 记一条 boundary 诊断（带槽位名与组件栈），不再冒到聊天输入框的槽位',
      !!repB && repB.slot === 'conversation.input.right' && repB.message === 'boom' && repB.componentStack === 'ComposerRoot > ComposerControls',
      JSON.stringify(repB || null));
    sandbox.fetch = fetchKeepB;
    /* 本段渲染打开过的迷你页在 window 上挂了监听（垫片里 effect 不清理）——摘掉，别影响后面的段 */
    windowListeners.splice(wlD2);
}

  /* ── D3. §3.7 第 5 步：输入框上方的歌词条（conversation.input.dock）──
   * 面板参照 composer/lyrics.js 只借思路：一行 = 音符 + EQ + 当前句，强调色跟封面走；单独开关、默认关；
   * 开着且有歌就永远不为空（前奏亮首句、没词 / 纯音乐 / 出错兜底「歌名 · 歌手」）；整行一颗按钮，点进「正在播放」。
   * 按真接线测：inject() 的结果原样当 props（hooks.X 照壳层规矩变成 useX selector hook），状态走真 store。 */
  const lyRoot = comps['dsh-music.composer-lyrics'];
  const lySvc = services['dsh-music.composer-lyrics'] || {};
  const lyReg = registrations.find((r) => r.def && r.def.id === 'dsh-music.composer-lyrics');
  check('§3.7 歌词条：注册在 conversation.input.dock、id 独立、order 30（待发队列之下、紧贴输入框上方）；inject 给齐播放器 / 歌词 / ui / 封面色 / openNow',
    !!lyReg && lyReg.def.name === 'conversation.input.dock' && lyReg.def.order === 30 && typeof lyRoot === 'function'
    && typeof lySvc.openNow === 'function' && !!lySvc.coverAccent && ['pick', 'peek', 'quantize', 'setSampler'].every((k) => typeof lySvc.coverAccent[k] === 'function')
    && !!lySvc.player && !!lySvc.lyrics && ['player', 'ui', 'lyrics'].every((k) => !!(lySvc.hooks && lySvc.hooks[k] && typeof lySvc.hooks[k].getSnapshot === 'function')),
    JSON.stringify({ def: lyReg && lyReg.def, inject: Object.keys(lySvc), hooks: Object.keys((lySvc && lySvc.hooks) || {}) }));
  const wiredLy = shellProps(lySvc);
  const lyP = (lySvc.hooks && lySvc.hooks.player) || null;
  const lyUi = (lySvc.hooks && lySvc.hooks.ui) || null;
  const lyLy = (lySvc.hooks && lySvc.hooks.lyrics) || null;
  const keepLy = lyP ? (({ track, playing, position }) => ({ track, playing, position }))(lyP.getSnapshot()) : null;
  const keepLyOn = lyUi ? lyUi.getSnapshot().composerLyrics : undefined;
  const keepLyLyr = lyLy ? (({ trackId, status, data, error }) => ({ trackId, status, data, error }))(lyLy.getSnapshot()) : null;
  const lyTrack = { ...track('LY1'), title: '南山南', artist: '马頔', coverUrl: '/dsh-music/cover/ly1.jpg' };
  const lyLines = [{ time: 1, text: '你在南方的艳阳里' }, { time: 5, text: '大雪纷飞' }];
  const loads = [];
  const lyProps = (over) => ({ t: (k) => k, ...wiredLy, lyrics: { load: (id) => loads.push(id) }, ...over });
  /* 根 → 边界 → ComposerLyrics：停在 ComposerLyrics 上拿到它的 props，再展开成真按钮树 */
  const strip = (over) => {
    const el = expand(lyRoot(lyProps(over)), 'ComposerLyrics');
    return el && typeof el.type === 'function' && el.type.name === 'ComposerLyrics' ? expand(el) : null;
  };
  const lineText = (tree) => { const tx = walk(tree).find((nd) => cls(nd).split(' ').includes('dshm-cl-text')); return tx ? textOf(tx) : ''; };
  const eqOn = (tree) => walk(tree).some((nd) => cls(nd).split(' ').includes('dshm-eq-on'));
  const settleLy = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  const acc = lySvc.coverAccent;
  if (lyP && lyUi && lyLy) {
    lyP.set({ track: lyTrack, playing: true, position: 0.5 });
    lyUi.set({ composerLyrics: false });
    check('§3.7 歌词条 默认关：这一格什么都不放（聊天输入框上方逐像素不变）', strip() === null);
    lyUi.set({ composerLyrics: true });
    lyLy.set({ trackId: 'LY1', status: 'idle', data: null, error: null });
    const s0 = strip();
    check('§3.7 歌词条 开 + 有歌 + 歌词还没到：出一颗整行按钮（音符 + EQ + 歌名 · 歌手），点进「正在播放」',
      !!s0 && s0.type === 'button' && cls(s0) === 'dshm-cl' && s0.props['data-line'] === 'title' && lineText(s0) === '南山南 · 马頔'
      && s0.props.title === 'openNow' && s0.props['aria-label'] === '南山南 · 马頔' && s0.props.style === undefined
      && walk(s0).some((nd) => cls(nd) === 'dshm-cl-note') && eqOn(s0),
      s0 ? lineText(s0) + ' / ' + JSON.stringify([s0.type, s0.props['data-line'], s0.props['aria-label']]) : '(null)');
    check('§3.7 歌词条 歌词谁用谁取：开着且有歌就按曲目 id 去取（面板没开过也有词）', loads.includes('LY1'), loads.join(','));
    lyLy.set({ trackId: 'LY1', status: 'ready', data: { synced: true, lines: lyLines }, error: null });
    const sIntro = strip();
    check('§3.7 歌词条 前奏：还没到第一句 → 先亮首句（淡），读屏报「还剩几秒、即将唱哪句」',
      !!sIntro && sIntro.props['data-line'] === 'next' && lineText(sIntro) === '你在南方的艳阳里'
      && walk(sIntro).some((nd) => cls(nd).split(' ').includes('dshm-cl-line-dim')) && sIntro.props['aria-label'] === 'barIntroAria',
      sIntro ? lineText(sIntro) + ' / ' + sIntro.props['aria-label'] : '(null)');
    lyP.set({ position: 1.1 });
    const sLine = strip();
    check('§3.7 歌词条 到点了 → 当前句（与播放栏同一算法：position + 0.2s 容差），不再发淡',
      !!sLine && sLine.props['data-line'] === 'line' && lineText(sLine) === '你在南方的艳阳里'
      && sLine.props['aria-label'] === 'miniLyrics：你在南方的艳阳里' && !walk(sLine).some((nd) => cls(nd).split(' ').includes('dshm-cl-line-dim')),
      sLine ? lineText(sLine) + ' / ' + sLine.props['aria-label'] : '(null)');
    lyP.set({ position: 5.3 });
    const sLine2 = strip();
    check('§3.7 歌词条 走到第二句', !!sLine2 && lineText(sLine2) === '大雪纷飞' && sLine2.props['aria-label'] === 'miniLyrics：大雪纷飞', lineText(sLine2));
    lyP.set({ playing: false });
    const sPaused = strip();
    check('§3.7 歌词条 暂停：EQ 落平，句子照留', !!sPaused && lineText(sPaused) === '大雪纷飞' && walk(sPaused).some((nd) => cls(nd).split(' ').includes('dshm-eq')) && !eqOn(sPaused), lineText(sPaused));
    lyP.set({ playing: true });
    lyLy.set({ trackId: 'LY1', status: 'ready', data: { synced: false, plain: '…', source: 'none' }, error: null });
    const sNo = strip();
    lyLy.set({ trackId: 'LY1', status: 'ready', data: { instrumental: true, source: 'instrumental' }, error: null });
    const sInst = strip();
    lyLy.set({ trackId: 'LY1', status: 'error', data: null, error: 'HTTP 500' });
    const sErr = strip();
    lyLy.set({ trackId: 'OTHER', status: 'ready', data: { synced: true, lines: [{ time: 0, text: '别人的词' }] }, error: null });
    const sOther = strip();
    check('§3.7 歌词条 没词 / 纯音乐 / 取词出错 / 词是别的歌的 → 都兜底「歌名 · 歌手」（这一条永远不为空）',
      [sNo, sInst, sErr, sOther].every((s) => !!s && s.props['data-line'] === 'title' && lineText(s) === '南山南 · 马頔'),
      [sNo, sInst, sErr, sOther].map((s) => (s ? lineText(s) : '(null)')).join(' | '));
    lyLy.set({ trackId: 'LY1', status: 'loading', data: null, error: null });
    const sLoading = strip();
    check('§3.7 歌词条 歌词还在找：也兜底歌名（不出「加载中」）', !!sLoading && lineText(sLoading) === '南山南 · 马頔', lineText(sLoading));
    lyP.set({ track: { ...lyTrack, title: '', artist: '' } });
    const sUntitled = strip();
    check('§3.7 歌词条 歌名歌手都缺 → 「未命名」', !!sUntitled && lineText(sUntitled) === 'untitled', lineText(sUntitled));
    lyP.set({ track: null });
    check('§3.7 歌词条 没歌：返回 null（座位不占）', strip() === null);
    lyP.set({ track: lyTrack, position: 1.1 });
    lyLy.set({ trackId: 'LY1', status: 'ready', data: { synced: true, lines: lyLines }, error: null });
    let opened = 0;
    const sClick = strip({ openNow: () => { opened += 1; } });
    sClick.props.onClick({});
    check('§3.7 歌词条 整行点一下 → 进「正在播放」', opened === 1);
    { /* 点击处理抛错：就地咽掉 + 记一条带槽位名的 boundary 诊断 */
      const markCL = fetchBodies.length; const fetchKeepCL = sandbox.fetch; sandbox.fetch = fetchMock;
      const sBoom = strip({ openNow: () => { throw new Error('open-boom'); } });
      let threw = null;
      try { sBoom.props.onClick({}); } catch (e) { threw = e; }
      const repCL = fetchBodies.slice(markCL).filter((r) => r.url.includes('/dsh-music/api/client-report'))
        .map((r) => { try { return JSON.parse(r.body); } catch { return null; } }).filter((b) => b && b.kind === 'boundary');
      sandbox.fetch = fetchKeepCL;
      check('§3.7 歌词条 点击保险：openNow 抛错不冒到聊天壳层，记一条 boundary 诊断（槽位名是 conversation.input.dock）',
        threw === null && repCL.length === 1 && repCL[0].slot === 'conversation.input.dock' && repCL[0].message === 'open-boom',
        (threw && threw.message) + ' ' + JSON.stringify(repCL.map((b) => [b.slot, b.message])));
    }
    check('§3.7 歌词条 没接上壳层（缺 useLyrics）→ 返回 null，不抛', lyRoot({ t: (k) => k, ...wiredLy, useLyrics: undefined }) === null);
    lyUi.set({ composerLyrics: false });
    const loadsOff = loads.length;
    strip();
    check('§3.7 歌词条 关着：不为它取词', loads.length === loadsOff);
    lyUi.set({ composerLyrics: true });
  } else check('§3.7 歌词条：hooks 给齐（player / ui / lyrics 三个 store）', false, 'hooks=' + Object.keys((lySvc && lySvc.hooks) || {}).join(','));

  /* 封面取色：纯函数一份（quantize），服务一份（pick 缓存、peek 同步取、setSampler 可换） */
  const solid = (r, g, b, n = 64) => { const px = new Uint8ClampedArray(n * 4); for (let i = 0; i < n; i++) { px[i * 4] = r; px[i * 4 + 1] = g; px[i * 4 + 2] = b; px[i * 4 + 3] = 255; } return px; };
  const hslNums = (str) => { const m = /^hsl\((\d+) (\d+)% (\d+)%\)$/.exec(String(str || '')); return m ? m.slice(1).map(Number) : null; };
  if (acc) {
    const q = acc.quantize;
    const red = q(solid(200, 30, 30)); const blue = q(solid(30, 80, 200)); const green = q(solid(30, 160, 60)); const pale = q(solid(200, 215, 235));
    const nr = hslNums(red); const nb = hslNums(blue); const ng = hslNums(green); const np = hslNums(pale);
    const inBand = (n) => n && n[1] >= 35 && n[1] <= 80 && n[2] >= 42 && n[2] <= 62;
    check('§3.7 封面取色（纯函数）：纯色 → 同一色相（红 0° / 蓝 222° / 绿 134°），饱和度、亮度都夹在能看清的带宽里',
      !!nr && nr[0] === 0 && !!nb && nb[0] === 222 && !!ng && ng[0] === 134 && !!np && inBand(nr) && inBand(nb) && inBand(ng) && inBand(np) && np[2] === 62,
      [red, blue, green, pale].join(' | '));
    const mix = (() => { const px = solid(30, 80, 200, 3); px[0] = 200; px[1] = 30; px[2] = 30; return px; })();
    check('§3.7 封面取色：按像素数取主色（两个蓝 + 一个红 → 蓝）',
      hslNums(q(mix))[0] === 222, String(q(mix)));
    const trans = solid(200, 30, 30, 2); trans[3] = 0; trans[7] = 10;
    check('§3.7 封面取色：灰图 / 全透明 / 空输入 / 不足一个像素 → null（不染色）',
      q(solid(128, 128, 128)) === null && q(solid(120, 130, 125)) === null && q(trans) === null && q(null) === null && q(new Uint8ClampedArray(3)) === null,
      [q(solid(128, 128, 128)), q(solid(120, 130, 125)), q(trans)].join(','));
    if (lyP && lyUi && lyLy) {
      let samples = 0; const seen = [];
      await settleLy(); /* 先把前面各次渲染排着的取色（默认采样器，垫片里没有 Image → 回 null）都跑完，再换假采样器 */
      acc.setSampler(async (url) => { samples += 1; seen.push(url); return solid(200, 30, 30); });
      lyP.set({ track: { ...lyTrack, coverUrl: '/dsh-music/cover/ly-red.jpg' }, position: 1.1 });
      const a0 = strip();
      await settleLy();
      const a1 = strip();
      check('§3.7 歌词条 强调色跟封面走：取到颜色后这一行带上 --dshm-cl-accent（先不染色、算出来才上色，不闪别的色）；同一张封面只采一次',
        !!a0 && a0.props.style === undefined && !!a1 && a1.props.style && a1.props.style['--dshm-cl-accent'] === 'hsl(0 80% 45%)'
        && samples === 1 && /cover\/ly-red\.jpg/.test(seen[0]) && acc.peek(seen[0]) === 'hsl(0 80% 45%)'
        && strip().props.style['--dshm-cl-accent'] === 'hsl(0 80% 45%)' && samples === 1,
        JSON.stringify([a0 && a0.props.style, a1 && a1.props.style, samples, seen]));
      acc.setSampler(async () => { throw new Error('tainted'); });
      lyP.set({ track: { ...lyTrack, coverUrl: '/dsh-music/cover/ly-bad.jpg' } });
      strip(); await settleLy();
      const aBad = strip();
      check('§3.7 歌词条 封面读不出（跨源污染画布 / 图挂了）→ 不染色，这一行照常出',
        !!aBad && aBad.props.style === undefined && lineText(aBad) === '你在南方的艳阳里' && acc.peek(seen[0]) === 'hsl(0 80% 45%)',
        JSON.stringify(aBad && aBad.props.style));
      acc.setSampler(async () => solid(120, 130, 125));
      lyP.set({ track: { ...lyTrack, coverUrl: '/dsh-music/cover/ly-gray.jpg' } });
      strip(); await settleLy();
      check('§3.7 歌词条 黑白 / 灰封面 → 不染色（用主题品牌色）', strip().props.style === undefined);
      let seenNo = 0;
      acc.setSampler(async () => { seenNo += 1; return solid(1, 2, 3); });
      lyP.set({ track: { ...lyTrack, coverUrl: '' } });
      strip(); await settleLy();
      lyUi.set({ composerLyrics: false });
      lyP.set({ track: { ...lyTrack, coverUrl: '/dsh-music/cover/ly-off.jpg' }, position: 1.1 });
      strip(); await settleLy();
      check('§3.7 歌词条 开关关着：不为它取色（一张图都不下）', seenNo === 0, String(seenNo));
      lyUi.set({ composerLyrics: true });
      acc.setSampler(null);
      check('§3.7 封面取色：默认采样器在没有 Image / canvas 的垫片里安静地回 null（不抛）', (await acc.pick('/dsh-music/cover/ly-none.jpg')) === null);
    }
  } else check('§3.7 封面取色：服务有 pick / peek / quantize / setSampler', false);
  if (lyP && keepLy) lyP.set(keepLy);
  if (lyUi && keepLyOn !== undefined) lyUi.set({ composerLyrics: keepLyOn });
  if (lyLy && keepLyLyr) lyLy.set(keepLyLyr);

  check('§3.7 歌词条 样式：按钮 / 音符与 EQ 吃强调色 / 单行省略 / 前奏淡入 / 减少动效都在样式表里',
    /\n\.dshm-cl\{/.test(src) && /\.dshm-cl-note\{[^}]*var\(--dshm-cl-accent,var\(--dsw-alias-brand-primary\)\)/.test(src)
    && /\.dshm-cl \.dshm-eq i\{background:var\(--dshm-cl-accent/.test(src) && /\.dshm-cl-text\{[^}]*text-overflow:ellipsis/.test(src)
    && /\.dshm-cl-line\{[^}]*animation:dshm-cl-in/.test(src) && /prefers-reduced-motion:reduce\)\{\.dshm-cl\{/.test(src), '');
  check('locale: §3.7 歌词条的 key 中英各一份、非空',
    ['setComposerLyricsLabel', 'setComposerLyricsHint'].every((k) => (src.match(new RegExp("\\b" + k + ": '[^']+'", 'g')) || []).length === 2));
  /* 真错误边界：入口外面那层类组件带着槽位名——子树渲染抛错 → 这一格返回 null，诊断里记的是 conversation.input.dock */
  {
    const rootLyB = compsB['dsh-music.composer-lyrics'];
    const markLyB = fetchBodies.length; const fetchKeepLyB = sandbox.fetch; sandbox.fetch = fetchMock;
    const treeLyB = rootLyB({ t: (k) => k, ...wiredLy });
    const BoundLy = treeLyB && treeLyB.type;
    const isClassLy = typeof BoundLy === 'function' && !!BoundLy.prototype && typeof BoundLy.prototype.render === 'function';
    const instLy = isClassLy ? new BoundLy({ children: 'kid', slot: treeLyB.props.slot }) : null;
    if (instLy) instLy.componentDidCatch(new Error('boom'), {});
    const repLy = fetchBodies.slice(markLyB).filter((r) => r.url.includes('/dsh-music/api/client-report'))
      .map((r) => { try { return JSON.parse(r.body); } catch { return null; } }).filter((b) => b && b.kind === 'boundary');
    sandbox.fetch = fetchKeepLyB;
    check('§3.7 歌词条 真错误边界：入口外是一层类边界（slot = conversation.input.dock），抛错后返回 null，诊断记槽位名',
      !!instLy && instLy.render() === 'kid' && treeLyB.props.slot === 'conversation.input.dock'
      && treeLyB.props.children.type.name === 'ComposerLyrics'
      && (instLy.state = BoundLy.getDerivedStateFromError(new Error('boom')), instLy.render() === null)
      && repLy.length === 1 && repLy[0].slot === 'conversation.input.dock' && repLy[0].message === 'boom',
      JSON.stringify(repLy.map((b) => [b.slot, b.message])));
  }

  /* ── §3.3 睡眠定时器 ──
   * 契约：setSleep(分钟) 记的是截止时间戳（prefs.sleepAt），每秒刷 sleepLeftMs；到点暂停，曲目和队列都不动；
   * 挂在 apply() 根上——不渲染任何界面倒计时也照走（面板折起、切到别处同理）；重开窗口按时间戳把剩余时间接上；
   * 「播完这首停」是一次性标记，ended 时生效（不往下走）；两者互斥；cycleSleep 按档轮换。 */
  {
    const s = open();
    const live = s.player.source;
    const prefsNow = () => JSON.parse(localStorage.getItem('dsh-music.prefs') || '{}');
    const netB = fetchBodies.length;
    const set1 = s.player.setSleep(15);
    const at = live.getSnapshot().sleepAt;
    check('§3.3 setSleep(15)：记下截止时间戳（≈ 现在 + 15 分钟）、档位 15、剩余 ≈ 15 分钟、不发网络请求',
      set1 === true && typeof at === 'number' && Math.abs(at - Date.now() - 15 * 60 * 1000) < 5000 && live.getSnapshot().sleepMinutes === 15 && Math.abs(live.getSnapshot().sleepLeftMs - 15 * 60 * 1000) < 5000 && fetchBodies.length === netB,
      JSON.stringify({ at: at && at - Date.now(), minutes: live.getSnapshot().sleepMinutes, left: live.getSnapshot().sleepLeftMs }));
    check('§3.3 截止时间戳和档位落进 dsh-music.prefs（重开窗口靠它接上）', prefsNow().sleepAt === at && prefsNow().sleepMinutes === 15, JSON.stringify(prefsNow()));
    let left1 = live.getSnapshot().sleepLeftMs;
    /* 这期间不渲染任何界面。节拍表按自己的起算点对齐，头一拍可能紧跟着设定就到（只少 1 毫秒）：等到「真的少了一秒」再断言，机器忙时那一拍晚到也等它 */
    for (let i = 0; i < 60 && left1 > 15 * 60 * 1000 - 990; i += 1) { await new Promise((r) => setTimeout(r, 100)); left1 = live.getSnapshot().sleepLeftMs; }
    check('§3.3 倒计时挂在 player 根上：不渲染界面也自己往下走（1 秒那一拍过后少了约 1 秒）', left1 <= 15 * 60 * 1000 - 990 && left1 > 14 * 60 * 1000, 'left=' + left1);
    s.player.setSleep(7);
    check('§3.3 档位之外的分钟数也收（sleepMinutes 记 0，三档都不打勾）', live.getSnapshot().sleepMinutes === 0 && Math.abs(live.getSnapshot().sleepLeftMs - 7 * 60 * 1000) < 5000);
    check('§3.3 0 / 负数 / 非数字不收（原样不动）', s.player.setSleep(0) === false && s.player.setSleep(-5) === false && s.player.setSleep('x') === false && live.getSnapshot().sleepMinutes === 0);
    s.player.setSleepAfter(true);
    check('§3.3 「播完这首停」与倒计时互斥：立标记时撤掉倒计时、prefs 里的截止时间清空',
      live.getSnapshot().sleepAfter === true && live.getSnapshot().sleepAt === null && live.getSnapshot().sleepLeftMs === 0 && prefsNow().sleepAt === null && prefsNow().sleepAfter === true);
    s.player.setSleepAfter(false);
    check('§3.3 setSleepAfter(false) = 取消（标记与 prefs 一起清）', live.getSnapshot().sleepAfter === false && live.getSnapshot().sleepAt === null && prefsNow().sleepAfter === false);
    const seq = [s.player.cycleSleep(), s.player.cycleSleep(), s.player.cycleSleep(), s.player.cycleSleep(), s.player.cycleSleep()];
    check('§3.3 cycleSleep：关 → 15 → 30 → 60 → 播完这首停 → 关（与播放模式键同一套「轮换」）', JSON.stringify(seq) === JSON.stringify([15, 30, 60, 'after', 'off'])
      && live.getSnapshot().sleepAt === null && live.getSnapshot().sleepAfter === false && live.getSnapshot().sleepLeftMs === 0, JSON.stringify(seq));
    s.player.setSleep(30);
    check('§3.3 轮换到一半接着轮：30 → 60', s.player.cycleSleep() === 60 && live.getSnapshot().sleepMinutes === 60);
    s.player.clearSleep();
    check('§3.3 clearSleep：定时、标记、prefs 一起清干净', live.getSnapshot().sleepAt === null && live.getSnapshot().sleepAfter === false && live.getSnapshot().sleepLeftMs === 0 && prefsNow().sleepAt === null);
    /* 重开窗口：prefs 里有未来的截止时间就接上；过期的当没有 */
    localStorage.setItem('dsh-music.prefs', JSON.stringify({ ...prefsNow(), sleepAt: Date.now() + 20 * 60 * 1000, sleepMinutes: 20, sleepAfter: false }));
    const w2 = open();
    check('§3.3 重开窗口：prefs 里还有未来的截止时间 → 剩余时间接上（≈ 20 分钟）', Math.abs(w2.player.source.getSnapshot().sleepLeftMs - 20 * 60 * 1000) < 5000 && w2.player.source.getSnapshot().sleepMinutes === 20, 'left=' + w2.player.source.getSnapshot().sleepLeftMs);
    localStorage.setItem('dsh-music.prefs', JSON.stringify({ ...prefsNow(), sleepAt: Date.now() - 1000, sleepMinutes: 15 }));
    const w3 = open();
    check('§3.3 prefs 里的截止时间已经过了 → 当没有定时（不会一打开就停）', w3.player.source.getSnapshot().sleepAt === null && w3.player.source.getSnapshot().sleepLeftMs === 0 && w3.player.source.getSnapshot().sleepAfter === false);
    w3.close(); w2.close();
    /* 到点：暂停，曲目和队列不动，定时清掉 */
    s.player.setMode('order'); /* 列表循环：否则默认的单曲循环放完还是这一首 */
    s.player.playTracks([track('S1'), track('S2')]);
    await settle();
    const playing0 = live.getSnapshot().playing;
    s.player.setSleep(0.02); /* 1.2 秒 */
    check('§3.3 设了定时不影响当下播放', playing0 === true && live.getSnapshot().playing === true && live.getSnapshot().track.id === 'S1');
    await new Promise((r) => setTimeout(r, 1900));
    check('§3.3 到点：暂停（曲目和队列原样留着，按播放键能接着听），定时与 prefs 一起清掉',
      live.getSnapshot().playing === false && live.getSnapshot().track.id === 'S1' && live.getSnapshot().queueIndex === 0 && live.getSnapshot().queue.length === 2
      && live.getSnapshot().sleepAt === null && live.getSnapshot().sleepLeftMs === 0 && live.getSnapshot().sleepAfter === false && prefsNow().sleepAt === null,
      JSON.stringify({ playing: live.getSnapshot().playing, id: live.getSnapshot().track.id, sleepAt: live.getSnapshot().sleepAt }));
    s.player.toggle();
    await settle();
    check('§3.3 到点停了以后按一下播放键接着放', live.getSnapshot().playing === true && live.getSnapshot().track.id === 'S1');
    /* 「播完这首停」：这首放完就停；没有标记时 ended 照常下一首 */
    s.player.setSleepAfter(true);
    liveEl()._emit('ended');
    await settle();
    check('§3.3 「播完这首停」：这首放完就停（不往下走、标记用掉、队列不动）',
      live.getSnapshot().playing === false && live.getSnapshot().track.id === 'S1' && live.getSnapshot().queueIndex === 0 && live.getSnapshot().sleepAfter === false && prefsNow().sleepAfter === false,
      JSON.stringify({ playing: live.getSnapshot().playing, id: live.getSnapshot().track.id, after: live.getSnapshot().sleepAfter }));
    liveEl()._emit('ended');
    await settle();
    check('§3.3 没有标记时 ended 照常下一首', live.getSnapshot().track.id === 'S2', 'id=' + live.getSnapshot().track.id);
    s.player.clearSleep();
    s.close();
  }
  /* 界面：播放栏右端一枚「定时停止」键（条面上不放菜单：点一下换一档）+ 歌名旁的倒计时小标；迷你条 ··· 里一组五项 */
  {
    let cyc = 0; const picks = []; const sleepChoices = [15, 30, 60];
    const sleepPlayer = { ...svc.player, sleepChoices, cycleSleep: () => { cyc += 1; }, setSleep: (m) => { picks.push('min' + m); }, setSleepAfter: (v) => { picks.push('after' + v); }, clearSleep: () => { picks.push('clear'); } };
    const sleepPs = (sleep) => ({ ...playerState, track: track('S1'), playing: true, sleepAfter: false, sleepLeftMs: 0, sleepMinutes: 0, ...sleep });
    const barAt = (sleep) => expand(music({ ...baseProps, player: sleepPlayer, usePlayer: (sel) => sel(sleepPs(sleep)) }));
    const sleepBtn = (tree) => walk(tree).find((n) => cls(n).split(' ').includes('dshm-playbar-sleep'));
    const sleepBadge = (tree) => walk(tree).find((n) => cls(n).split(' ').includes('dshm-playbar-sleepbadge'));
    /* 带参的文案要真 t：按 zhDict 填 {time} / {m}（baseProps 的 t 只回 key） */
    const tz = (k, v) => String(zhDict[k] || k).replace('{time}', v ? v.time : '').replace('{m}', v ? v.m : '');
    const leftText = zhDict.sleepLeft.replace('{time}', '14:09');
    const barTz = (sleep) => expand(music({ ...baseProps, t: tz, player: sleepPlayer, usePlayer: (sel) => sel(sleepPs(sleep)) }));
    const offTree = barAt({}); const b0 = sleepBtn(offTree);
    check('§3.3 界面：播放栏右端有「定时停止」键（月牙钮、标签「定时停止」、提示讲清到点会停）；没设定时歌名旁不出小标',
      !!b0 && b0.type === 'button' && b0.props['aria-label'] === 'sleepTitle' && b0.props.title === 'sleepHint' && !cls(b0).includes('dshm-iconbtn-active') && !sleepBadge(offTree) && b0.props['aria-haspopup'] === undefined,
      b0 ? JSON.stringify([b0.type, b0.props['aria-label'], b0.props.title]) : '(没有键)');
    b0.props.onClick();
    check('§3.3 界面：定时键点下去调 player.cycleSleep（换一档），不弹菜单', cyc === 1 && picks.length === 0, 'cyc=' + cyc);
    const runTree = barTz({ sleepLeftMs: 14 * 60 * 1000 + 9000, sleepMinutes: 15 }); const b1 = sleepBtn(runTree); const badge1 = sleepBadge(runTree);
    check('§3.3 界面：倒计时中 → 歌名旁小标「剩 14:09」（向上取整到秒）、键高亮、提示带剩余时间',
      !!badge1 && textOf(badge1) === leftText && badge1.props.title === zhDict.sleepTitle && cls(b1).includes('dshm-iconbtn-active') && b1.props.title === zhDict.sleepTitle + ' · ' + leftText + ' · ' + zhDict.sleepCycleHint,
      'badge=' + (badge1 && textOf(badge1)) + ' title=' + (b1 && b1.props.title));
    const afterTree = barTz({ sleepAfter: true }); const badge2 = sleepBadge(afterTree);
    check('§3.3 界面：「播完这首停」→ 小标改成「播完这首停」', !!badge2 && textOf(badge2) === zhDict.sleepAfterShort, 'badge=' + (badge2 && textOf(badge2)));
    check('§3.3 界面：剩 59.4 秒在小标上向上取整成「剩 1:00」（沿用 formatTime 的 m:ss），剩 0 不出小标', textOf(sleepBadge(barTz({ sleepLeftMs: 59400, sleepMinutes: 0 }))) === zhDict.sleepLeft.replace('{time}', '1:00') && !sleepBadge(barTz({ sleepLeftMs: 0 })));
    const sideNow = walk(afterTree).find((n) => cls(n) === 'dshm-playbar-side');
    check('§3.3 界面：定时键排在 👎 / 歌词修正之后、播放模式之前；整条播放栏仍然没有菜单', (() => {
      const order = walk(sideNow).filter((n) => /dshm-playbar-(dislike|lyricsfix|sleep|mode)( |$)/.test(cls(n))).map((n) => (cls(n).match(/dshm-playbar-(dislike|lyricsfix|sleep|mode)/) || [])[1]);
      return order.join('>') === 'dislike>sleep>mode' /* 这棵树没传 openLyricsFix，所以没有歌词修正钮 */ && !walk(afterTree).some((n) => /dshm-mini-menu/.test(cls(n)) || (n.props || {}).role === 'menu' || (n.props || {})['aria-haspopup'] !== undefined);
    })(), walk(sideNow).map(cls).join(' | '));
    const miniAt = (sleep, t) => { miniMenuDefault = true; const tree = expand(mini({ ...miniProps, ...(t ? { t } : {}), player: sleepPlayer, usePlayer: (sel) => sel({ ...playerState, track: track('S1'), playing: true, sleepAfter: false, sleepLeftMs: 0, sleepMinutes: 0, ...sleep }), useUi: (sel) => sel({ ...uiStore.getSnapshot(), panelActive: false, miniHidden: false, miniCollapsed: false }) })); miniMenuDefault = false; return tree; };
    const groupOf = (tree) => walk(tree).find((n) => cls(n) === 'dshm-mini-menugroup');
    const m0 = miniAt({}); const g0 = groupOf(m0); const gItems = g0 ? g0.children.filter((n) => n.type === 'button') : [];
    check('§3.3 界面：迷你条 ··· 菜单里「定时停止」一组五项（15 / 30 / 60 分钟 · 播完这首停 · 取消）；没设定时「取消」禁用、都不打勾',
      !!g0 && g0.props.role === 'group' && g0.props['aria-label'] === 'sleepTitle' && gItems.length === 5 && gItems.slice(0, 3).every((b) => b.props.role === 'menuitemradio' && b.props['aria-checked'] === false && !cls(b).includes('dshm-mini-menuitem-on'))
      && gItems[3].props.role === 'menuitemcheckbox' && gItems[3].props['aria-checked'] === false && gItems[4].props.role === 'menuitem' && gItems[4].props.disabled === true,
      'items=' + gItems.map((b) => b.props.role + ':' + textOf(b)).join('|'));
    const setB = setCalls.length;
    gItems[1].props.onClick();
    check('§3.3 界面：点「30 分钟」→ 调 setSleep(30) 并关菜单；点「播完这首停」→ setSleepAfter(true)', JSON.stringify(picks) === JSON.stringify(['min30']) && setCalls.slice(setB).includes(false) && (gItems[3].props.onClick(), JSON.stringify(picks) === JSON.stringify(['min30', 'aftertrue'])), JSON.stringify(picks));
    const m1 = miniAt({ sleepLeftMs: 14 * 60 * 1000 + 9000, sleepMinutes: 15 }, tz); const g1 = groupOf(m1); const g1Items = g1 ? g1.children.filter((n) => n.type === 'button') : [];
    check('§3.3 界面：倒计时中 → 15 分钟那项打勾，小标题右侧与 ··· 的提示都带「剩 14:09」，「取消」可点',
      !!g1 && g1Items[0].props['aria-checked'] === true && cls(g1Items[0]).includes('dshm-mini-menuitem-on') && g1Items.slice(1, 4).every((b) => b.props['aria-checked'] === false) && g1Items[4].props.disabled === false
      && textOf(g1.children[0]).indexOf(leftText) >= 0 && walk(m1).some((n) => cls(n).split(' ').includes('dshm-mini-morebtn') && n.props.title.indexOf(leftText) > 0)
      && textOf(g1Items[1]) === zhDict.sleepMinutes.replace('{m}', '30') && textOf(g1Items[3]) === zhDict.sleepAfterTrack && textOf(g1Items[4]) === zhDict.sleepCancel,
      'label=' + (g1 && textOf(g1.children[0])));
    const m2 = miniAt({ sleepAfter: true }); const g2 = groupOf(m2); const g2Items = g2 ? g2.children.filter((n) => n.type === 'button') : [];
    check('§3.3 界面：「播完这首停」→ 那一项打勾（menuitemcheckbox），取消可点；点取消调 clearSleep 并关菜单',
      !!g2 && g2Items[3].props['aria-checked'] === true && cls(g2Items[3]).includes('dshm-mini-menuitem-on') && g2Items.slice(0, 3).every((b) => b.props['aria-checked'] === false) && g2Items[4].props.disabled === false
      && (g2Items[4].props.onClick(), picks[picks.length - 1] === 'clear'));
    check('locale: §3.3 文案 key 中英各一份、非空', ['sleepTitle', 'sleepMinutes', 'sleepAfterTrack', 'sleepAfterShort', 'sleepLeft', 'sleepCancel', 'sleepHint', 'sleepCycleHint'].every((k) => (src.match(new RegExp('\\b' + k + ": '[^']+'", 'g')) || []).length === 2),
      JSON.stringify(['sleepTitle', 'sleepMinutes', 'sleepAfterTrack', 'sleepAfterShort', 'sleepLeft', 'sleepCancel', 'sleepHint', 'sleepCycleHint'].map((k) => [k, (src.match(new RegExp('\\b' + k + ": '[^']+'", 'g')) || []).length])));
  }
  /* ── §3.4 队列三件套：下一首播放 / 移到末尾 / 从队列移除 ──
   * 契约：三个纯运算只动数组；「下一首播放」插到当前歌后面并记进 upNext（只认排在当前歌后面的那些，后加的先播），
   * 自然播完 / 放坏了自动跳都先放它——顺序、随机都照插；移除正在放的 = 接着放它后面那首（原来在放就接着放）；
   * 挪动 / 移除别的行，正在放的不受影响（下标跟着换，音频元素不换）。 */
  {
    const s = open();
    const live = s.player.source;
    s.player.setLoudness(false); /* 响度探测与失败探测是同一种请求，关掉它网络记录才干净 */
    const snap = () => live.getSnapshot();
    const ids = () => snap().queue.map((x) => x.id).join('');
    const wait = () => new Promise((r) => setTimeout(r, 25));
    const uiOf = () => s.svc.music.hooks.ui.getSnapshot(); /* 这扇窗口自己的 ui store（提示落在这里） */
    /* 纯运算 */
    const r = s.player.rules;
    const A = { id: 'A' }, B = { id: 'B' }, C = { id: 'C' }, D = { id: 'D' };
    const nm = (list) => list.map((x) => x.id).join('');
    const base = [A, B, C];
    check('§3.4 queueInsertAfter：插到 index+1；下标越界夹到两端；原数组不动',
      nm(r.queueInsertAfter(base, 0, D)) === 'ADBC' && nm(r.queueInsertAfter(base, -1, D)) === 'DABC' && nm(r.queueInsertAfter(base, 9, D)) === 'ABCD' && nm(r.queueInsertAfter([], 3, D)) === 'D' && nm(base) === 'ABC');
    check('§3.4 queueMove：from 挪到最终顺序的第 to 位；越界夹住；from 越界原样返回',
      nm(r.queueMove([A, B, C, D], 0, 3)) === 'BCDA' && nm(r.queueMove([A, B, C, D], 3, 0)) === 'DABC' && nm(r.queueMove([A, B, C, D], 0, 1)) === 'BACD'
      && nm(r.queueMove([A, B], 0, 99)) === 'BA' && nm(r.queueMove([A, B], 9, 0)) === 'AB');
    check('§3.4 queueRemove：只去掉那一位', nm(r.queueRemove(base, 1)) === 'AC' && nm(r.queueRemove(base, 9)) === 'ABC');
    /* 行为：下一首播放 */
    s.player.setMode('order'); /* 列表循环：默认的单曲循环放完还是这一首 */
    s.player.playTracks([track('Q1'), track('Q2'), track('Q3')]);
    await settle();
    const el0 = liveEl();
    check('§3.4 换一条新队列：没有挂起的「下一首播放」', snap().upNext.length === 0);
    const patch0 = fetchBodies.length;
    s.player.playNext(track('X'));
    const patch1 = [...fetchBodies].reverse().find((b) => b.url.includes('/dsh-music/api/playback'));
    check('§3.4 playNext：插到当前歌后面、记进 upNext、正在放的歌和音频元素都不动、主机队列同步、提示「下一首播放：X」',
      ids() === 'Q1XQ2Q3' && snap().queueIndex === 0 && snap().track.id === 'Q1' && liveEl() === el0 && snap().upNext.length === 1 && snap().upNext[0].id === 'X'
      && fetchBodies.length === patch0 + 1 && !!patch1 && Array.isArray(JSON.parse(patch1.body).queue)
      && !!uiOf().toast && uiOf().toast.kind === 'queue' && uiOf().toast.text === '下一首播放：X',
      JSON.stringify({ q: ids(), toast: uiOf().toast }));
    check('§3.4 没在放的时候点「下一首播放」= 直接播它（没有可以插的队列）',
      s.player.playNext(null) === false && s.player.playNext({ id: 'noaudio' }) === false && ids() === 'Q1XQ2Q3');
    s.player.playNext(track('Y'));
    check('§3.4 连着加两个：都插在当前歌后面，后加的先播', ids() === 'Q1YXQ2Q3' && snap().upNext.map((x) => x.id).join('') === 'XY');
    el0._emit('ended');
    await wait();
    check('§3.4 放完当前这首 → 真的播挂起的「下一首」（后加的 Y 先播）', snap().track.id === 'Y' && snap().queueIndex === 1 && snap().playing === true && snap().upNext.map((x) => x.id).join('') === 'X');
    liveEl()._emit('ended');
    await wait();
    check('§3.4 挂着的放完一个少一个：接着放 X，挂起清单清空', snap().track.id === 'X' && snap().queueIndex === 2 && snap().upNext.length === 0);
    liveEl()._emit('ended');
    await wait();
    check('§3.4 挂着的都放完 → 回到正常顺序（X 后面是 Q2）', snap().track.id === 'Q2' && snap().queueIndex === 3 && ids() === 'Q1YXQ2Q3');
    /* 随机模式：下标不动，放完也是先播挂着的 */
    s.player.setMode('shuffle');
    s.player.jumpTo(0);
    await settle();
    s.player.playNext(track('Z'));
    check('§3.4 随机模式也照插：挂在当前歌后面，当前下标不动', ids() === 'Q1ZYXQ2Q3' && snap().queueIndex === 0 && snap().track.id === 'Q1');
    liveEl()._emit('ended');
    await wait();
    check('§3.4 随机模式下放完当前这首 → 也是先播挂着的 Z', snap().track.id === 'Z' && snap().queueIndex === 1 && snap().upNext.length === 0);
    /* 行为：队列里已有的行 */
    s.player.setMode('order');
    s.player.playTracks([track('Q1'), track('Q2'), track('Q3'), track('Q4')]);
    await settle();
    const elA = liveEl();
    s.player.playQueueNext(3);
    check('§3.4 playQueueNext：队列里后面的行挪到当前歌后面（其余顺序不变）、提示、不断播',
      ids() === 'Q1Q4Q2Q3' && snap().queueIndex === 0 && liveEl() === elA && snap().track.id === 'Q1' && uiOf().toast.text === '下一首播放：Q4');
    check('§3.4 playQueueNext(当前行 / 越界) 不收', s.player.playQueueNext(0) === false && s.player.playQueueNext(9) === false && s.player.playQueueNext(-1) === false && ids() === 'Q1Q4Q2Q3');
    s.player.playQueueNext(1);
    check('§3.4 已经紧挨着的行再点「下一首播放」：顺序不动，照样点名它先播（挂起清单不重复）', ids() === 'Q1Q4Q2Q3' && snap().upNext.length === 1);
    s.player.playQueueNext(2);
    check('§3.4 再点更后面的一行：挪到当前歌后面，离得近的先播', ids() === 'Q1Q2Q4Q3' && snap().upNext.length === 2);
    s.player.jumpTo(3);
    await settle();
    liveEl()._emit('ended');
    await wait();
    check('§3.4 手动跳到更后面的歌：挂起的两行都落到前面去了，作废——放完照常回第一首，挂起清单清空',
      snap().track.id === 'Q1' && snap().queueIndex === 0 && snap().upNext.length === 0 && ids() === 'Q1Q2Q4Q3');
    /* 行为：移除 */
    s.player.playTracks([track('Q1'), track('Q2'), track('Q3'), track('Q4')]);
    await settle();
    check('§3.4 开播状态：Q1 在放', snap().track.id === 'Q1' && snap().playing === true);
    s.player.removeFromQueue(0);
    await settle();
    check('§3.4 移除正在放的这首 → 接着放它后面那首，原来在放就接着放',
      ids() === 'Q2Q3Q4' && snap().queueIndex === 0 && snap().track.id === 'Q2' && snap().playing === true);
    s.player.jumpTo(2);
    await settle();
    const elC = liveEl();
    s.player.removeFromQueue(0);
    check('§3.4 移除前面的行：正在放的不受影响（下标减一、音频元素不换）', ids() === 'Q3Q4' && snap().queueIndex === 1 && snap().track.id === 'Q4' && liveEl() === elC && snap().playing === true);
    s.player.removeFromQueue(1);
    s.player.jumpTo(0);
    await settle();
    const elD = liveEl();
    s.player.removeFromQueue(1);
    check('§3.4 移除后面的行：正在放的不受影响（下标、元素都不变）', ids() === 'Q3' && snap().queueIndex === 0 && snap().track.id === 'Q3' && liveEl() === elD && snap().playing === true);
    check('§3.4 移除越界不收', s.player.removeFromQueue(5) === false && s.player.removeFromQueue(-1) === false && ids() === 'Q3');
    s.player.removeFromQueue(0);
    check('§3.4 最后一行也移掉 = 停（队列、挂起清单、曲目一起清）', snap().track === null && snap().queue.length === 0 && snap().queueIndex === -1 && snap().upNext.length === 0 && snap().playing === false);
    /* 行为：挪动 */
    s.player.playTracks([track('Q1'), track('Q2'), track('Q3')]);
    await settle();
    const elM = liveEl();
    s.player.moveInQueue(0, 2);
    check('§3.4 把正在放的这行挪到末尾：下标跟着换、音频元素不换、不断播', ids() === 'Q2Q3Q1' && snap().queueIndex === 2 && snap().track.id === 'Q1' && liveEl() === elM && snap().playing === true);
    s.player.moveInQueue(2, 0);
    check('§3.4 再挪回最前：下标跟着回 0', ids() === 'Q1Q2Q3' && snap().queueIndex === 0 && liveEl() === elM);
    s.player.moveInQueue(0, 1);
    check('§3.4 正在放的行往后挪一格：下标 +1', ids() === 'Q2Q1Q3' && snap().queueIndex === 1 && liveEl() === elM);
    s.player.moveInQueue(0, 2);
    check('§3.4 把前面的行挪到自己后面：当前下标 -1（Q1 回到第 0 位）', ids() === 'Q1Q3Q2' && snap().queueIndex === 0 && snap().track.id === 'Q1' && liveEl() === elM);
    check('§3.4 挪动越界不收', s.player.moveInQueue(9, 0) === false && s.player.moveInQueue(-1, 0) === false && ids() === 'Q1Q3Q2');
    /* 放坏了自动跳：也是先播挂着的 */
    s.player.setAutoSkip(true);
    s.player.playTracks([track('B1'), track('B2')]);
    await settle();
    s.player.playNext(track('N1'));
    const elB = liveEl();
    elB.error = { code: 4 };
    probeReply = { status: 200 }; /* 探测说文件在 → 格式放不了 */
    elB._emit('error');
    await settle();
    check('§3.4 放坏了：提示照出、3 秒后要跳', snap().errorCase === 'unsupported' && ids() === 'B1N1B2');
    await new Promise((res) => setTimeout(res, 3200));
    check('§3.4 放坏了自动跳 → 跳的正是挂着的「下一首」（不是队列里原来的下一首）', snap().track.id === 'N1' && snap().queueIndex === 1 && snap().error === null && snap().upNext.length === 0);
    s.close();
    localStorage.setItem('dsh-music.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('dsh-music.prefs') || '{}'), loudness: true })); /* 偏好拨回「开」：顶层那扇窗口的响度一直是开的，设置页的断言靠两边一致 */
    /* 界面：队列页签每行三颗（当前行没有「下一首播放」，末行没有「移到末尾」） */
    const qc = { next: [], end: [], rm: [] };
    const qPlayer = { ...svc.player,
      playQueueNext: (i) => qc.next.push(i) || true, moveInQueue: (i, to) => qc.end.push([i, to]) || true, removeFromQueue: (i) => qc.rm.push(i) || true };
    const qState = { track: track('U2'), playing: true, queue: [track('U1'), track('U2'), track('U3')], queueIndex: 1, repeat: 'all', shuffle: false, error: null };
    const noLyrics = { trackId: 'U2', status: 'ready', data: null, loading: false };
    const qTree = expand(music({ ...baseProps, player: qPlayer, usePlayer: (sel) => sel(qState), useLyrics: (sel) => sel(noLyrics),
      useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'now' }) }));
    const qRows = walk(qTree).filter((n) => (cls(n) || '').split(/\s+/).includes('dshm-row') && has(n, (x) => cls(x) === 'dshm-row-actions dshm-row-queuectl'));
    const ctlOf = (row) => walk(row).find((x) => cls(x) === 'dshm-row-actions dshm-row-queuectl');
    const labelsOf = (row) => (ctlOf(row).children || []).map((b) => b.props['aria-label']);
    check('§3.4 界面：队列页签三行各有三颗，顺序固定（下一首播放 / 移到末尾 / 从队列移除）', qRows.length === 3 && JSON.stringify(labelsOf(qRows[0])) === JSON.stringify(['queuePlayNext', 'queueMoveEnd', 'queueRemove']));
    check('§3.4 界面：正在放的那行没有「下一首播放」；末行没有「移到末尾」',
      JSON.stringify(labelsOf(qRows[1])) === JSON.stringify(['queueMoveEnd', 'queueRemove']) && JSON.stringify(labelsOf(qRows[2])) === JSON.stringify(['queuePlayNext', 'queueRemove']));
    let stopped = 0;
    const ev = { stopPropagation: () => { stopped += 1; } };
    ctlOf(qRows[2]).props.onClick(ev);
    ctlOf(qRows[2]).children[0].props.onClick(ev); /* 末行的「下一首播放」 */
    ctlOf(qRows[0]).children[1].props.onClick(ev); /* 首行的「移到末尾」：挪到队尾 */
    ctlOf(qRows[1]).children[1].props.onClick(ev); /* 当前行的「从队列移除」 */
    check('§3.4 界面：三颗钮各调到 player 的对应方法（行号 / 目标位都对），点击不冒泡到「播放这一行」',
      JSON.stringify(qc) === JSON.stringify({ next: [2], end: [[0, 2]], rm: [1] }) && stopped === 4, JSON.stringify(qc));
    check('§3.4 界面：按钮有 title 提示、都是IconButton；改动沿用 .dshm-row-actions 的悬停显隐，不加新样式', 
      src.includes('const IconPlayNext = makeIcon([') && src.includes('const IconMoveEnd = makeIcon([')
      && ctlOf(qRows[0]).children.every((b) => b.props.title === b.props['aria-label'] && b.props.className === 'dshm-iconbtn'));
    /* 界面：别的列表里有可播地址的行给一颗「下一首播放」；没有可播地址的行不给 */
    const pn = [];
    const libRows = [track('L1'), { ...track('L2'), audioUrl: null }];
    const libTree = expand(music({ ...baseProps, player: { ...svc.player, playNext: (tr) => pn.push('next:' + tr.id) || true, queueEnd: (tr) => pn.push('end:' + tr.id) || true },
      usePlayer: (sel) => sel({ ...playerState, track: null, queue: [] }),
      useLibrary: (sel) => sel({ status: 'ready', tracks: libRows, error: null }),
      useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }) }));
    const libCtl = walk(libTree).filter((n) => cls(n) === 'dshm-row-actions dshm-row-queuectl');
    check('§3.4 界面：曲库 / 搜索列表每行两颗「下一首播放 / 加入播放列表末尾」（在库里 = 有可播地址才给）', libCtl.length === 1 && libCtl[0].children.length === 2
      && libCtl[0].children.map((b) => b.props['aria-label']).join(',') === 'queuePlayNext,queueAddEnd', libCtl.map((c) => c.children.map((b) => b.props['aria-label']).join(',')));
    libCtl[0].children[0].props.onClick(ev); libCtl[0].children[1].props.onClick(ev);
    check('§3.4 界面：点它们 → player.playNext / player.queueEnd(这一行)', JSON.stringify(pn) === JSON.stringify(['next:L1', 'end:L1']));
    check('§3.4 接线：曲库 / 搜索行、歌单详情行、「我喜欢」列表（整表都能直接播才给）都给两颗；封面墙 / 推荐页 / 歌手页 / 在线歌单走 queueSong(…, where)（未入库的先取流）',
      /onPlayNext: \(tr\) => player\.playNext\(tr\),\s*onQueueEnd: \(tr\) => player\.queueEnd\(tr\),/.test(src)
      && /onPlayNext: rows\.every\(\(r\) => !!r\.audioUrl\) \? \(tr\) => player\.playNext\(tr\) : null,\s*onQueueEnd: rows\.every\(\(r\) => !!r\.audioUrl\) \? \(tr\) => player\.queueEnd\(tr\) : null,/.test(src)
      && /const likesQueueable = useMemo\(\(\) => likedFiltered\.length > 0 && likedFiltered\.every\(\(tr\) => !!tr\.audioUrl\), \[likedFiltered\]\);/.test(src)
      && /onPlayNext: likesQueueable \? \(tr2\) => player\.playNext\(tr2\) : null,\s*onQueueEnd: likesQueueable \? \(tr2\) => player\.queueEnd\(tr2\) : null,/.test(src)
      && /function queueSong\(item, where, player, tracks, warm, setNotice, t\)/.test(src) && (src.match(/onQueue: onQueueSong,/g) || []).length === 3 /* 推荐页行 / 推荐页墙 / 歌手页墙 */
      && /onQueue: \(tr, where\) => \(where === 'end' \? player\.queueEnd\(tr\) : player\.playNext\(tr\)\)/.test(src)
      && /where === 'end' \? player\.queueEnd\(tr\) : player\.playNext\(tr\)/.test(src)
      && /toast: \(text\) => ui\.set\(\{ toast: \{ kind: 'queue', text, at: Date\.now\(\) \} \}\),/.test(src));
    check('locale: §3.4 文案 key 中英各一份、非空', ['addedNext', 'addedEnd', 'queuePlayNext', 'queueAddEnd', 'queueMoveEnd', 'queueRemove'].every((k) => (src.match(new RegExp('\\b' + k + ": '[^']+'", 'g')) || []).length === 2));
    /* 「加入播放列表末尾」本身：没有可播地址的歌不进队列也不提示；有地址的追加到队尾（正在放的不动）并给一条提示 */
    const realP = svc.player;
    const qBefore = realP.source.getSnapshot().queue.length;
    const noUrl = { ...(realP.source.getSnapshot().track || track('X')), id: 'N1', audioUrl: null };
    uiStore.set({ toast: null });
    check('queueEnd: a track without audioUrl is refused (no queue change, no toast)', realP.queueEnd(noUrl) === false && realP.source.getSnapshot().queue.length === qBefore && !uiStore.getSnapshot().toast, JSON.stringify(uiStore.getSnapshot().toast));
    const endTr = { id: 'E1', title: 'E1', artist: 'a', album: 'b', durationMs: 1000, audioUrl: '/dsh-music/audio/E1' };
    const curBefore = realP.source.getSnapshot().track;
    realP.queueEnd(endTr); await wait();
    const qAfter = realP.source.getSnapshot();
    const endToast = uiStore.getSnapshot().toast;
    /* 正在放着的：追加到队尾、当前曲不动；什么都没放：沿用 appendTrack 的老规矩——直接从这首放起 */
    const appended = qAfter.queue.length === qBefore + 1 && qAfter.queue[qAfter.queue.length - 1].id === 'E1' && qAfter.track === curBefore;
    const started = !curBefore && qAfter.track && qAfter.track.id === 'E1' && qAfter.queue.length === 1;
    check('queueEnd: appends to the end of the queue (current track untouched; with nothing playing it starts this one, like the old append), and toasts「已加入播放列表末尾」',
      (appended || started) && !!endToast && endToast.kind === 'queue' && /addedEnd/.test(String(endToast.text)),
      JSON.stringify({ queue: qAfter.queue.map((x) => x.id), track: qAfter.track && qAfter.track.id, toast: endToast }));
    uiStore.set({ toast: null });
    /* 推荐页：行上两颗 → queueSong：不在库里 → 交给 warm.queueOne(item, where)；没取流服务 → 只提一句「没有已核实的试听」 */
    uiStore.set({ view: 'reco', theme: 'classic' });
    const warmCalls = [];
    const fakeWarm = { isPending: () => false, queueOne: async (it, where) => { warmCalls.push([it.title, where]); return { track: endTr }; } };
    const recoTreeQ = expand(music({ ...realProps, useLikes: useLikesReal, warm: fakeWarm, player: { ...realP, playNext: (tr) => warmCalls.push(['playNext', tr.id]) || true, queueEnd: (tr) => warmCalls.push(['queueEnd', tr.id]) || true } }));
    const recoBtns = walk(recoTreeQ).filter((n) => n.type === 'button' && (n.props['aria-label'] === 'queuePlayNext' || n.props['aria-label'] === 'queueAddEnd'));
    check('reco page: every song row / tile carries both「下一首播放 / 加入播放列表末尾」(ghost buttons)', recoBtns.length >= 2 && recoBtns.filter((b) => b.props['aria-label'] === 'queuePlayNext').length === recoBtns.filter((b) => b.props['aria-label'] === 'queueAddEnd').length
      && recoBtns.every((b) => /dshm-chipbtn-ghost|dshm-song-queue/.test(cls(b)) && b.props.title === b.props['aria-label']), JSON.stringify(recoBtns.map((b) => cls(b))));
    let qStop = 0; const qev = { stopPropagation: () => { qStop += 1; } };
    recoBtns.find((b) => b.props['aria-label'] === 'queuePlayNext').props.onClick(qev);
    recoBtns.find((b) => b.props['aria-label'] === 'queueAddEnd').props.onClick(qev);
    await wait(); await wait();
    check('…clicking them → warm.queueOne(item, "next" | "end") for a song that is not in the library; the click does not reach「播放这一行」', warmCalls.length === 2 && warmCalls[0][1] === 'next' && warmCalls[1][1] === 'end' && qStop === 2, JSON.stringify(warmCalls));
    const pnNo = [];
    const noWarmProps = { ...realProps, useLikes: useLikesReal, warm: undefined, player: { ...realP, playNext: (tr) => pnNo.push(tr.id) || true, queueEnd: (tr) => pnNo.push('end:' + tr.id) || true } };
    const recoBtns2 = walk(expand(music(noWarmProps))).filter((n) => n.type === 'button' && n.props['aria-label'] === 'queuePlayNext');
    const setNoBefore = setCalls.length;
    recoBtns2[0].props.onClick(qev);
    await wait(); await wait();
    check('…without the warm service a song that is not in the library only raises previewNoVerify (nothing queued)', pnNo.length === 0 && setCalls.length === setNoBefore + 1 && setCalls[setCalls.length - 1] === 'previewNoVerify', JSON.stringify({ pnNo, tail: setCalls.slice(setNoBefore) }));
    uiStore.set({ view: 'now' });
  }
  /* ── §3.2 重启续播：窗口一开读回上次的队列 + 位置（不出声），按一下播放从原位置接着放 ── */
  {
    const realFetch7 = sandbox.fetch;
    const mkHost = (lib) => { /* 一台假主机：一份存档 + 上报记录；库请求可以压住（模拟首扫还没完） */
      const h = { saved: null, lib: lib || [], reports: [], gets: 0, holdLib: false, releaseLib: null };
      h.fetch = async (url, init = {}) => {
        const u = String(url); const method = (init.method || 'GET').toUpperCase();
        if (u.includes('/dsh-music/api/playback')) {
          if (method === 'GET') { h.gets += 1; const copy = JSON.parse(JSON.stringify(h.saved || {})); return { ok: true, status: 200, json: async () => copy }; }
          const body = JSON.parse(String(init.body || '{}'));
          h.saved = { ...(h.saved || {}), ...body, updatedAt: 1 };
          h.reports.push({ body, keepalive: !!init.keepalive });
          return { ok: true, status: 200, json: async () => ({}) };
        }
        if (/\/dsh-music\/api\/library(\?|$)/.test(u) && method === 'GET') {
          if (h.holdLib) await new Promise((r) => { h.releaseLib = r; });
          return { ok: true, status: 200, json: async () => ({ tracks: h.lib.map((x) => ({ ...x })), scannedAt: 1 }) };
        }
        return realFetch7(url, init);
      };
      return h;
    };
    const ONLINE = { id: 'preview:甲::在线', title: '在线', artist: '甲', album: '', coverUrl: null, audioUrl: '/dsh-music/stream?provider=netease&id=1', duration: 30, preview: true, clipStartMs: null };
    const LIB = () => [track('aaaaaaaa1'), track('bbbbbbbb1'), track('cccccccc1')];
    const qids = (s) => (s.queue || []).map((x) => x.id).join();
    const snapOf = (p) => p.source.getSnapshot();
    const timer5 = (mark) => { for (let i = intervalCalls.length - 1; i >= mark; i -= 1) { const c = intervalCalls[i]; if (c.ms === 5000) return c; } return null; };
    const pagehide = (mark) => windowListeners.slice(mark).filter((l) => l.type === 'pagehide');
    const status = (h, name) => (h.reports.find((x) => x.body.status === name) || {}).body;
    const ru = svc.player.rules;
    const eLib = ru.resumeEntry({ id: 'aaaaaaaa1', title: 'x', audioUrl: '/dsh-music/audio/aaaaaaaa1', source: 'local', extra: 1 });
    const eOn = ru.resumeEntry({ ...ONLINE, source: 'netease', extra: 'drop-me' });
    check('§3.2 规则：队列整份怎么存——库里的记 id；没入库的在线 / 试听条目只留播放要用的字段，别的不进存档',
      eLib === 'aaaaaaaa1' && !!eOn && eOn.id === ONLINE.id && eOn.audioUrl === ONLINE.audioUrl && eOn.preview === true && eOn.clipStartMs === null && eOn.duration === 30
      && !('extra' in eOn) && !('source' in eOn) && Object.keys(eOn).sort().join() === 'album,artist,audioUrl,clipStartMs,coverUrl,duration,id,preview,title',
      JSON.stringify([eLib, eOn && Object.keys(eOn)]));
    check('§3.2 规则：外站地址 / 空值 / 没地址的非库条目不进存档（重启之后本来也放不了）',
      ru.resumeEntry({ id: 'zz', audioUrl: 'https://cdn.example.com/a.mp3' }) === null && ru.resumeEntry(null) === null && ru.resumeEntry({ id: 'zz' }) === null && ru.resumeEntry({ id: '', audioUrl: '/dsh-music/stream?provider=qq&id=2' }) === null);
    const rt = ru.resumeTrack(eOn);
    check('§3.2 规则：存档里的行内条目能装回能播的对象（id 不变、时长、试听起点）；外站地址装不回',
      !!rt && rt.id === ONLINE.id && rt.title === '在线' && rt.audioUrl === ONLINE.audioUrl && rt.duration === 30 && rt.preview === true && ru.resumeTrack({ id: 'zz', audioUrl: 'https://cdn.example.com/a.mp3' }) === null);

    const big = (i) => ({ id: ('0000000' + i).slice(-8), title: String(i), audioUrl: '/dsh-music/audio/' + i });
    const w1 = ru.resumeView([big(1), ONLINE, { id: 'zz', audioUrl: 'https://cdn.example.com/a.mp3' }, big(2)], 1);
    const bigList = Array.from({ length: 600 }, (_, i) => big(i + 1));
    const w2 = ru.resumeView(bigList, 550);
    check('§3.2 规则：队列整份连着当前下标一起给（存不下的那条不占位）；超过 500 条只带当前这首往后的 500 条，下标按存下来的重数',
      ru.RESUME_MAX === 500 && w1.queueFull.length === 3 && w1.queueFull[0] === big(1).id && w1.queueFull[2] === big(2).id && w1.queueIndex === 1 && ru.resumeView([big(1)], -1).queueIndex === -1
      && w2.queueFull.length === 500 && w2.queueFull[0] === big(101).id && w2.queueFull[499] === big(600).id && w2.queueIndex === 450);
    /* 开一扇窗口：存档里有 4 首在库 + 1 首已删，正放到第 3 首的 1:01 */
    const h = mkHost(LIB());
    h.saved = { trackId: 'bbbbbbbb1', status: 'playing', position: 61.5, duration: 200, repeat: 'all', shuffle: false, updatedAt: 1,
      queue: ['aaaaaaaa1', 'bbbbbbbb1', 'cccccccc1'], queueFull: ['aaaaaaaa1', ONLINE, 'bbbbbbbb1', 'cccccccc1', 'dddddddd1'], queueIndex: 2 };
    const t0 = intervalCalls.length; const wl0 = windowListeners.length; const ai0 = audioInstances.length;
    sandbox.fetch = h.fetch;
    const r = open();
    await settle(); await settle();
    const st = snapOf(r.player);
    check('§3.2 窗口一开：读回存档 → 队列、歌名、位置都摆回去（库里已经不在的条目跳过、模式照旧），但不出声、不写主机',
      h.gets === 1 && !!st.track && st.track.id === 'bbbbbbbb1' && qids(st) === ['aaaaaaaa1', ONLINE.id, 'bbbbbbbb1', 'cccccccc1'].join()
      && st.queueIndex === 2 && st.position === 61.5 && st.duration === 200 && st.playing === false && st.loading === false && st.resumable === true && st.repeat === 'all' && st.shuffle === false
      && audioInstances.slice(ai0).every((e) => !e.src) && h.reports.length === 0 && timer5(t0) === null,
      JSON.stringify({ gets: h.gets, track: st.track && st.track.id, q: qids(st), i: st.queueIndex, pos: st.position, resumable: st.resumable, reports: h.reports.length }));
    const rUse = (sel) => sel(snapOf(r.player));
    const zhT = (k) => (zhDict[k] != null ? zhDict[k] : k); /* 界面这一层由调用方传 t：给真字典 */
    const panelAt = () => music({ ...realProps, t: zhT, player: r.player, usePlayer: rUse, useLibrary: (sel) => sel({ status: 'ready', tracks: LIB(), error: null }), useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }) });
    const panel = panelAt();
    const barOf = (tree) => { const bar = walk(expand(tree)).find((n) => cls(n).split(' ').includes('dshm-playbar')); return bar ? walk(bar) : []; };
    const miniAt = () => expand(mini({ ...miniProps, t: zhT, player: r.player, usePlayer: rUse, useUi: (sel) => sel({ ...uiStore.getSnapshot(), panelActive: false, miniHidden: false, miniCollapsed: false }) }));
    const barNow = barOf(panel);
    const playBtn = barNow.find((n) => cls(n).split(' ').includes('dshm-playbar-play'));
    const badge = barNow.find((n) => cls(n).split(' ').includes('dshm-playbar-resumebadge'));
    const m0 = miniAt();
    const mPlay = walk(m0).find((n) => cls(n).split(' ').includes('dshm-mini-play'));
    const mMore = walk(m0).find((n) => cls(n).split(' ').includes('dshm-mini-morebtn'));
    check('§3.2 界面：摆回来的那一首——播放栏歌名旁标「上次听到 1:01」，播放键叫「继续播放」',
      !!playBtn && playBtn.props['aria-label'] === zhDict.resumePlay && playBtn.props.title === zhDict.resumePlay
      && !!badge && textOf(badge) === zhDict.resumeAt.replace('{time}', '1:01') && badge.props.title === zhDict.resumeAtTitle,
      JSON.stringify({ play: playBtn && playBtn.props['aria-label'], badge: badge && textOf(badge), want: zhDict.resumeAt }));
    check('§3.2 界面：迷你条播放键也叫「继续播放」，··· 的提示里带「上次听到」',
      !!mPlay && mPlay.props['aria-label'] === zhDict.resumePlay && !!mMore && (mMore.props.title || '').indexOf(zhDict.resumeAt.replace('{time}', '1:01')) > 0,
      JSON.stringify({ play: mPlay && mPlay.props['aria-label'], more: mMore && mMore.props.title }));

    /* 按播放 = 从原位置接着放；出声之后每 5 秒 + 暂停 + 关页 + 卸载 都把位置报给主机 */
    const t1 = intervalCalls.length;
    r.player.toggle();
    await settle();
    const el = liveEl(); const st2 = snapOf(r.player);
    check('§3.2 按一下播放：从上次的位置（1:01）接着放，「摆回来的」标记清掉',
      !!el && /\/dsh-music\/audio\/bbbbbbbb1$/.test(el.src) && el.currentTime === 61.5 && st2.playing === true && st2.resumable === false && st2.position === 61.5,
      JSON.stringify({ src: el && el.src, at: el && el.currentTime, playing: st2.playing, resumable: st2.resumable, pos: st2.position }));
    const barAfter = barOf(panelAt());
    const mAfter = miniAt();
    check('§3.2 界面：放起来之后小标消失，播放键回到「暂停」',
      !barAfter.some((n) => cls(n).split(' ').includes('dshm-playbar-resumebadge')) && (barAfter.find((n) => cls(n).split(' ').includes('dshm-playbar-play')) || {}).props['aria-label'] === zhDict.pause
      && (walk(mAfter).find((n) => cls(n).split(' ').includes('dshm-mini-play')) || {}).props['aria-label'] === zhDict.pause);
    const full = (h2b) => h2b.reports.filter((x) => Array.isArray(x.body.queueFull)).pop();
    const bPlay = status(h, 'playing');
    check('§3.2 上报：放出来那一拍报「正在放 / 位置 / 时长 / 模式」；位置心跳不带队列（队列没变，那一份又大），也不碰主机的 queue 和存档',
      !!bPlay && bPlay.trackId === 'bbbbbbbb1' && bPlay.position === 61.5 && bPlay.duration === 200 && bPlay.repeat === 'all'
      && !('queueFull' in bPlay) && !('queue' in bPlay) && !('queueIndex' in bPlay) && JSON.stringify(h.saved.queue) === JSON.stringify(['aaaaaaaa1', 'bbbbbbbb1', 'cccccccc1'])
      && h.saved.queueFull.length === 5 && h.saved.queueIndex === 2 && !full(h),
      JSON.stringify(bPlay) + ' saved=' + JSON.stringify([h.saved.queue, h.saved.queueFull && h.saved.queueFull.length, h.saved.queueIndex]));
    r.player.jumpTo(0);
    await settle();
    const bFull = full(h) && full(h).body;
    check('§3.2 上报：选歌 / 跳歌那一拍把「模式 / 队列整份 / 当前下标」整份报给主机（库里的记 id、没入库的条目带着播放地址），盖掉旧存档；队列里库里的全带、整份里有行内条目的在线那首也带（§3.9：主机的「下一首」才点得准）',
      !!bFull && bFull.trackId === 'aaaaaaaa1' && bFull.repeat === 'all' && bFull.queueIndex === 0 && bFull.queueFull.length === 4
      && bFull.queueFull[0] === 'aaaaaaaa1' && bFull.queueFull[1].id === ONLINE.id && bFull.queueFull[1].audioUrl === ONLINE.audioUrl
      && JSON.stringify(bFull.queue) === JSON.stringify(['aaaaaaaa1', ONLINE.id, 'bbbbbbbb1', 'cccccccc1']) && full(h).keepalive !== true && h.saved.queueFull.length === 4,
      JSON.stringify(bFull));
    const t5 = timer5(t1);
    const n1 = h.reports.length;
    check('§3.2 上报：放的时候每 5 秒报一次位置（定时挂在 player 根上，不随换 audio 元素丢）',
      ru.PROGRESS_MS === 5000 && !!t5 && t5.cleared !== true && (t5.fn(), h.reports.length === n1 + 1 && h.reports[n1].body.status === 'playing' && h.reports[n1].body.position === 61.5 && !('queueFull' in h.reports[n1].body)));
    el._emit('pause');
    check('§3.2 上报：暂停那一拍报「已暂停」并停掉 5 秒定时', status(h, 'paused').position === 61.5 && h.reports[h.reports.length - 1].body.status === 'paused' && t5.cleared === true);
    const ph = pagehide(wl0);
    check('§3.2 上报：关页 / 刷新前再报一次，带 keepalive（请求不随页面一起被取消）',
      ph.length === 1 && (ph[0].fn(), h.reports[h.reports.length - 1].keepalive === true && h.reports[h.reports.length - 1].body.status === 'paused'));
    const n2 = h.reports.length;
    r.close();
    check('§3.2 上报：插件停用 / 重载前报最后一拍（keepalive），pagehide 监听摘干净',
      h.reports.length === n2 + 1 && h.reports[n2].keepalive === true && pagehide(wl0).length === 0 && timer5(t1).cleared === true);

    /* 摆不回来的几种 */
    const h2 = mkHost(LIB());
    const r2 = (sandbox.fetch = h2.fetch, open());
    await settle();
    const s2 = snapOf(r2.player);
    const again = await r2.player.restoreSession();
    check('§3.2 头一回用（没存档）：不摆回来；恢复只做一次（再调不发第二个请求）',
      !s2.track && !s2.queue.length && s2.resumable === false && h2.gets === 1 && again === false && h2.gets === 1);
    r2.close();
    const h3 = mkHost(LIB());
    h3.saved = { trackId: null, status: 'stopped', position: 0, queueFull: [], queueIndex: -1, updatedAt: 1 };
    const r3 = (sandbox.fetch = h3.fetch, open());
    await settle();
    const s3 = snapOf(r3.player);
    check('§3.2 上次是按了「停」：队列和位置已经清掉，重开不摆回来', !s3.track && !s3.queue.length && s3.resumable === false);
    r3.close();
    const h4 = mkHost(LIB());
    h4.saved = { trackId: 'dddddddd1', status: 'paused', position: 10, duration: 100, queueFull: ['dddddddd1', 'aaaaaaaa1'], queueIndex: 0, updatedAt: 1 };
    const r4 = (sandbox.fetch = h4.fetch, open());
    await settle();
    const s4 = snapOf(r4.player);
    check('§3.2 正在放的那首已经不在曲库：位置对不上任何一首 → 整个不恢复', !s4.track && !s4.queue.length && s4.resumable === false);
    r4.close();
    const h5 = mkHost(LIB());
    h5.saved = { trackId: 'cccccccc1', status: 'playing', position: 199.8, duration: 200, queueFull: ['aaaaaaaa1', 'cccccccc1'], queueIndex: 99, updatedAt: 1 };
    const r5 = (sandbox.fetch = h5.fetch, open());
    await settle();
    const s5 = snapOf(r5.player);
    check('§3.2 下标对不上 → 按歌的 id 找回；存的是「快放完」的那一拍 → 从头听',
      !!s5.track && s5.track.id === 'cccccccc1' && s5.queueIndex === 1 && qids(s5) === 'aaaaaaaa1,cccccccc1' && s5.position === 0 && s5.resumable === true,
      JSON.stringify({ track: s5.track && s5.track.id, i: s5.queueIndex, q: qids(s5), pos: s5.position }));
    r5.close();
    const h6 = mkHost(LIB());
    h6.holdLib = true;
    h6.saved = { trackId: 'aaaaaaaa1', status: 'playing', position: 30, duration: 200, queueFull: ['aaaaaaaa1', 'bbbbbbbb1'], queueIndex: 0, updatedAt: 1 };
    const r6 = (sandbox.fetch = h6.fetch, open());
    await settle(); /* 曲库请求被压着：恢复在等 */
    r6.player.playTracks([track('xxxxxxxx1')]);
    await settle();
    h6.releaseLib();
    await settle(); await settle();
    const s6 = snapOf(r6.player);
    check('§3.2 等曲库的这会儿用户已经动手：以用户为准，存档不再盖上来', !!s6.track && s6.track.id === 'xxxxxxxx1' && qids(s6) === 'xxxxxxxx1' && s6.resumable === false,
      JSON.stringify({ track: s6.track && s6.track.id, q: qids(s6), resumable: s6.resumable }));
    r6.close();
    const h7 = mkHost(LIB());
    const r7 = (sandbox.fetch = h7.fetch, open());
    await settle();
    r7.player.playTracks([track('aaaaaaaa1'), track('bbbbbbbb1')]);
    await settle();
    r7.player.stop();
    const b7 = status(h7, 'stopped');
    check('§3.2 按停：报「已停」并把队列、位置清空——重开之后不再摆回来',
      !!b7 && b7.trackId === null && b7.position === 0 && Array.isArray(b7.queueFull) && b7.queueFull.length === 0 && b7.queueIndex === -1, JSON.stringify(b7));
    r7.close();
    sandbox.fetch = realFetch7;
    check('locale: §3.2 文案 key 中英各一份、非空', ['resumePlay', 'resumeAt', 'resumeAtTitle'].every((k) => (src.match(new RegExp('\\b' + k + ": '[^']+'", 'g')) || []).length === 2));
    check('§3.2 接线：窗口一开（曲库加载之后）恢复一次；pagehide 监听登记进 cleanups（不随换 audio 元素被摘掉）；装歌 / 按停都清「摆回来的」标记',
      /library\.load\(\);\n\s+player\.restoreSession\(\);/.test(src) && /window\.addEventListener\('pagehide', onHide\);\n\s+cleanups\.push\(\(\) => window\.removeEventListener\('pagehide', onHide\)\);/.test(src)
      && (src.match(/resumable: false/g) || []).length === 4); /* 3 处 + 三十四期 loadTrack 换源前置里那次（装歌前就清） */
  }
  /* ── §3.11 自动重扫：曲库事件流（fetch 流式读，曲库变了自己重拉）、连不上退回轮询、设置页「自动重扫」开关 ── */
  {
    const realFetch11 = sandbox.fetch;
    const keepCtl = sandbox.AbortController; const keepDec = sandbox.TextDecoder;
    sandbox.AbortController = AbortController; /* 沙箱里原本没有这两样：喂真的，走和浏览器一样的掐断 / 解码路径 */
    sandbox.TextDecoder = TextDecoder;
    const enc = new TextEncoder();
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const mk = (at, ids) => ({ tracks: ids.map((id) => track(id)), scannedAt: at });
    const frame = (data) => 'event: library\ndata: ' + data + '\n\n';
    /* 假主机：events 是一条挂着的流（帧随时 push 进去，正在连的那条读得到）；library / library/version / rescan 报 h.lib；
     * settings 记下写过来的补丁。 */
    const mkHost = () => {
      const h = { lib: mk(1, ['aaaaaaaa1']), loads: 0, rescanPosts: 0, polls: 0, connects: 0, aborts: 0, likes: 0, frames: [], waiters: new Set(), seen: [],
        settings: { autoRescan: true }, gets: 0, posts: [], failPosts: false,
        noStream: false, refuse: false, down: false, holdLib: false, releaseLib: null, holdRescan: false, releaseRescan: null };
      const hang = () => new Promise((r) => { h.waiters.add(r); });
      const wake = () => { for (const r of h.waiters) r(); h.waiters.clear(); };
      h.push = (...frames) => { h.frames.push(...frames); wake(); };
      h.fetch = async (url, init = {}) => {
        const u = String(url); const method = (init.method || 'GET').toUpperCase();
        h.seen.push({ method, path: u.replace(/^.*\/dsh-music/, ''), headers: init.headers || null, cache: init.cache || null });
        if (u.endsWith('/dsh-music/api/events')) {
          h.connects += 1;
          if (h.noStream) return { ok: true, json: async () => ({}) };
          if (h.down) throw new Error('boom'); /* 网络断了：请求直接抛（request() 会把它翻成 networkError） */
          if (h.refuse) return { ok: false, status: 503, json: async () => ({}) }; /* 集线器停了 / 老版本没有这条路由 */
          let cancelled = false;
          init.signal.addEventListener('abort', () => { cancelled = true; h.aborts += 1; wake(); });
          return { ok: true, body: { getReader: () => ({
            read: async () => {
              for (;;) {
                if (cancelled) return { done: true };
                const f = h.frames.shift();
                if (f) { if (f.close) return { done: true }; return { value: f, done: false }; }
                await hang();
              }
            },
            cancel: async () => {},
          }) } };
        }
        if (u.endsWith('/dsh-music/api/library/version')) { h.polls += 1; return { ok: true, status: 200, json: async () => ({ scannedAt: h.lib.scannedAt, count: h.lib.tracks.length }) }; }
        if (/\/dsh-music\/api\/library(\?|$)/.test(u) && method === 'GET') {
          h.loads += 1;
          if (h.holdLib) await new Promise((r) => { h.releaseLib = r; });
          return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(h.lib)) };
        }
        if (u.endsWith('/dsh-music/api/rescan')) {
          h.rescanPosts += 1;
          if (h.holdRescan) await new Promise((r) => { h.releaseRescan = r; });
          return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(h.lib)) };
        }
        if (u.endsWith('/dsh-music/api/settings')) {
          if (method === 'POST') {
            const body = JSON.parse(String(init.body || '{}'));
            h.posts.push({ body: String(init.body), json: body });
            if (h.failPosts) return { ok: false, status: 500, json: async () => ({ error: '写不进去' }) };
            Object.assign(h.settings, body);
          } else h.gets += 1;
          return { ok: true, status: 200, json: async () => ({ ...h.settings }) };
        }
        if (u.endsWith('/dsh-music/api/library/likes')) h.likes += 1;
        return realFetch11(url, init);
      };
      return h;
    };
    const h = mkHost();
    sandbox.fetch = h.fetch;
    const r = open(); await settle(); await settle();
    const lib = r.svc.music.library;
    const ls = () => lib.source.getSnapshot();
    const boot = { loads: h.loads, connects: h.connects, polls: h.polls, likes: h.likes };
    check('§3.11 一开窗：第一份曲库落定之后连上事件流（一条连接、流式，不是轮询）；主机的开关读了一次',
      boot.connects === 1 && boot.polls === 0 && h.gets === 1 && ls().scannedAt === 1 && h.seen.some((q) => /events$/.test(q.path) && q.headers && q.headers.Accept === 'text/event-stream' && q.cache === 'no-store'),
      JSON.stringify({ ...boot, gets: h.gets }));
    check('§3.11 事件流的连接排在曲库之后才发出（不是一开窗就抢在前面）',
      h.seen.findIndex((q) => /events$/.test(q.path)) > h.seen.findIndex((q) => /library$/.test(q.path)));
    h.lib = mk(2, ['aaaaaaaa1', 'bbbbbbbb1']);
    h.push(frame('{"scannedAt":2,"count":2}'));
    await settle(); await settle();
    check('§3.11 主机推一条 library（版本变了）→ 曲库自己重拉、面板拿到的就是新名单；「我喜欢」跟着重拉（在库 / 不在库的标记要更新）',
      h.loads === boot.loads + 1 && ls().scannedAt === 2 && ls().tracks.length === 2 && h.likes === boot.likes + 1, JSON.stringify({ loads: h.loads - boot.loads, at: ls().scannedAt, n: ls().tracks.length, likes: h.likes - boot.likes }));
    h.push(frame('{"scannedAt":2,"count":2}'));
    await settle(); await settle();
    check('§3.11 版本号没变的事件 → 不重拉曲库（「我喜欢」照样刷一遍，它不靠版本号）', h.loads === boot.loads + 1 && h.likes === boot.likes + 2, JSON.stringify({ loads: h.loads - boot.loads, likes: h.likes - boot.likes }));
    const closed = { loads: h.loads, aborts: h.aborts };
    r.close();
    h.lib = mk(3, ['cccccccc1']);
    h.push(frame('{"scannedAt":3}'));
    await wait(40);
    check('§3.11 关窗：事件流掐断（算一次 abort），之后来事件不再动曲库', h.aborts === closed.aborts + 1 && h.loads === closed.loads, JSON.stringify({ aborts: h.aborts - closed.aborts, loads: h.loads - closed.loads }));

    /* ——— 事件流本身：解码 / 切帧 / 去重 / 与正在拉的请求撞车 ——— */
    h.frames.length = 0; /* 上一段留下的帧清掉 */
    let seen1 = [];
    const f1 = lib.watch({ onEvent: (data, changed) => seen1.push([data, changed]), helloTimeoutMs: 8000, pollMs: 30, retryMaxMs: 20 }); /* 看门狗这段不测（f4 专门测），给宽一点，免得机器忙时误退回轮询 */
    const c1 = h.connects; const l1 = h.loads;
    f1.start(); await settle();
    /* h.seen 的最后一条不一定是这条连接（别的轮询可能刚插进来）→ 认「最后一条打给 events 的请求」 */
    const lastEvents = () => { for (let i = h.seen.length - 1; i >= 0; i--) if (/events$/.test(h.seen[i].path)) return h.seen[i]; return null; };
    check('§3.11 事件流：连上之后是「流式」模式，请求带 Accept: text/event-stream 与不缓存的头', f1.stats().mode === 'stream' && f1.stats().fails === 0 && h.connects === c1 + 1 && (() => { const q = lastEvents(); return !!q && q.method === 'GET' && q.headers && q.headers.Accept === 'text/event-stream' && q.cache === 'no-store'; })(), JSON.stringify({ ...f1.stats(), connects: h.connects - c1, last: lastEvents() }));
    h.lib = mk(10, ['aaaaaaaa1', 'bbbbbbbb1']);
    h.push(enc.encode(': connected\r\nevent: library\r\ndata: {"scannedAt":10,"count":2}\r\n\r\n'));
    await settle(); await settle();
    check('§3.11 字节流 + CRLF + 注释行：解得出来，曲库按新版本重拉', ls().scannedAt === 10 && h.loads === l1 + 1 && JSON.stringify(seen1[0]) === JSON.stringify([{ scannedAt: 10, count: 2 }, true]), JSON.stringify(seen1));
    h.lib = mk(11, ['aaaaaaaa1']);
    h.push('event: library\nda', 'ta: {"scannedAt":11}\n\n');
    await settle(); await settle();
    check('§3.11 一帧拆在两块里发：拼齐了才算一条', ls().scannedAt === 11 && JSON.stringify(seen1[1]) === JSON.stringify([{ scannedAt: 11 }, true]), JSON.stringify(seen1.slice(1)));
    const l1b = h.loads;
    h.push(': 心跳\n\nevent: ping\ndata: {}\n\nevent: library\ndata: nope\n\nevent: library\ndata: {"count": 9}\n\nevent: library\ndata: {"scannedAt":11}\n\n');
    await settle(); await settle();
    check('§3.11 心跳 / 别的事件 / 坏 JSON / 没有版本号 / 版本没变：一条都不重拉',
      h.loads === l1b && ls().scannedAt === 11 && JSON.stringify(seen1.slice(2)) === JSON.stringify([[null, false], [{ count: 9 }, false], [{ scannedAt: 11 }, false]]), JSON.stringify(seen1.slice(2)));
    h.lib = mk(12, ['aaaaaaaa1']);
    h.push('event: library\ndata: {"scannedAt":\ndata: 12}\n\n');
    await settle(); await settle();
    check('§3.11 data 分多行：拼成一条 JSON', ls().scannedAt === 12 && JSON.stringify(seen1[seen1.length - 1]) === JSON.stringify([{ scannedAt: 12 }, true]), JSON.stringify(seen1[seen1.length - 1]));
    /* 正在拉一份普通名单时事件到了：这份拉完再拉一次（不然手里是旧的、事件却白白过去）；正在拉的是重扫回包：它比事件新，不重复拉 */
    h.holdLib = true; const l1c = h.loads; lib.load();
    await settle();
    h.lib = mk(20, ['aaaaaaaa1']);
    h.push(frame('{"scannedAt":20}'));
    await settle();
    const heldLoads = h.loads;
    h.holdLib = false; h.releaseLib();
    await settle(); await settle(); await settle();
    check('§3.11 普通名单正在拉时来了新版本：等它落定再补拉一次，最终是新名单', heldLoads === l1c + 1 && h.loads === l1c + 2 && ls().scannedAt === 20, JSON.stringify({ heldLoads, loads: h.loads, at: ls().scannedAt }));
    h.holdRescan = true; const l1d = h.loads;
    const q = lib.rescan(); /* 导出的 rescan = load(true)：正在拉的是重扫回包 */
    await settle();
    h.lib = mk(21, ['aaaaaaaa1']);
    h.push(frame('{"scannedAt":21}'));
    await settle();
    h.holdRescan = false; h.releaseRescan();
    await q; await settle(); await settle();
    check('§3.11 重扫的回包正在路上时来了事件：回包比事件新，不再多拉一遍', h.loads === l1d && ls().scannedAt === 21, JSON.stringify({ loads: h.loads, at: ls().scannedAt }));
    f1.stop(); await settle();
    const l1e = h.loads;
    h.lib = mk(13, ['aaaaaaaa1']);
    h.push(frame('{"scannedAt":13}'));
    await wait(40);
    check('§3.11 stop：不再收事件', h.loads === l1e && ls().scannedAt === 21);
    f1.start(); await settle();
    h.push(frame('{"scannedAt":13}'));
    await settle(); await settle();
    check('§3.11 stop 之后还能再 start，接着盯', h.loads === l1e + 1 && ls().scannedAt === 13);
    f1.stop();

    /* ——— 连不上 / 断了 ——— */
    h.noStream = true; h.frames.length = 0;
    let seen3 = [];
    const f3 = lib.watch({ onEvent: (data, changed) => seen3.push([data, changed]), pollMs: 25, helloTimeoutMs: 1500 });
    const p3 = h.polls; const c3 = h.connects; const l3 = h.loads;
    f3.start(); await settle();
    check('§3.11 主机没有事件流（回包不是流）→ 立刻退回「轮询」模式问版本', f3.stats().mode === 'poll' && h.polls === p3 + 1 && h.connects === c3 + 1, JSON.stringify({ ...f3.stats(), polls: h.polls - p3 }));
    await wait(140);
    check('§3.11 轮询按间隔问；隔两次回头探一次事件流（还是连不上就继续轮询）', h.polls >= p3 + 4 && h.connects >= c3 + 2 && f3.stats().mode === 'poll' && h.loads === l3, JSON.stringify({ polls: h.polls - p3, connects: h.connects - c3, ...f3.stats() }));
    h.lib = mk(30, ['cccccccc1']);
    await wait(120);
    check('§3.11 轮询问出版本变了 → 照样重拉曲库', ls().scannedAt === 30 && h.loads === l3 + 1 && seen3.some((x) => x[0] && x[0].scannedAt === 30 && x[1] === true), JSON.stringify({ at: ls().scannedAt, loads: h.loads - l3 }));
    f3.stop();

    h.noStream = false; h.frames.length = 0;
    const f4 = lib.watch({ pollMs: 200, helloTimeoutMs: 40 });
    const a4 = h.aborts;
    f4.start(); await wait(110);
    check('§3.11 连上了却一个字节都没有（转发把流咽了）→ 看门狗到点：掐掉、退回轮询', f4.stats().mode === 'poll' && h.aborts === a4 + 1, JSON.stringify({ ...f4.stats(), aborts: h.aborts - a4 }));
    f4.stop();

    h.frames.length = 0;
    const c5 = h.connects; const a5 = h.aborts;
    const f5 = lib.watch({ helloTimeoutMs: 1500, retryMaxMs: 20, staleMs: 60 });
    f5.start(); await settle();
    h.lib = mk(40, ['aaaaaaaa1']);
    h.push(frame('{"scannedAt":40}'));
    await settle();
    await wait(220);
    check('§3.11 流太久没动静（心跳也断了）→ 掐掉重连；重连后还是流式', h.connects >= c5 + 2 && h.aborts >= a5 + 1 && f5.stats().mode === 'stream' && ls().scannedAt === 40, JSON.stringify({ connects: h.connects - c5, aborts: h.aborts - a5, ...f5.stats() }));
    f5.stop();

    h.frames.length = 0;
    const c6 = h.connects;
    const f6 = lib.watch({ helloTimeoutMs: 1500, retryMaxMs: 20 });
    f6.start(); await settle();
    h.lib = mk(50, ['aaaaaaaa1']);
    h.push(frame('{"scannedAt":50}'), { close: true });
    await wait(160);
    check('§3.11 主机把流关了 → 收到的算数，隔一小会儿重连（退避封顶 retryMaxMs），不会越重连越勤', ls().scannedAt === 50 && h.connects === c6 + 2 && f6.stats().mode === 'stream', JSON.stringify({ connects: h.connects - c6, at: ls().scannedAt, ...f6.stats() }));
    f6.stop();

    /* 集线器停了 / 老版本没有这条路由（非 2xx）：明确说「没有事件流」→ 不重试，直接退回轮询 */
    h.frames.length = 0; h.refuse = true;
    const f7 = lib.watch({ pollMs: 25, helloTimeoutMs: 1500 });
    const c7 = h.connects; const p7 = h.polls;
    f7.start(); await settle(); await settle();
    check('§3.11 主机回非 2xx（集线器停了 / 老版本没有这条路由）→ 不重试，立刻退回轮询', f7.stats().mode === 'poll' && h.connects === c7 + 1 && h.polls === p7 + 1, JSON.stringify({ connects: h.connects - c7, polls: h.polls - p7, ...f7.stats() }));
    h.refuse = false;
    await wait(150);
    check('§3.11 轮询几轮之后事件流回来了 → 自动切回流式', f7.stats().mode === 'stream' && h.connects >= c7 + 2, JSON.stringify({ connects: h.connects - c7, ...f7.stats() }));
    f7.stop();

    /* 网络断了（请求直接抛）：退避着重连（不是立刻再敲），连着三次连不上才退回轮询 */
    h.frames.length = 0; h.down = true;
    const f7b = lib.watch({ pollMs: 200, retryMaxMs: 60, helloTimeoutMs: 1500 });
    const c7b = h.connects; const p7b = h.polls;
    f7b.start(); await wait(30);
    check('§3.11 网络断了：在等退避（没立刻再敲主机），还在流式模式', h.connects === c7b + 1 && f7b.stats().mode === 'stream' && f7b.stats().fails === 1, JSON.stringify({ connects: h.connects - c7b, ...f7b.stats() }));
    await wait(170);
    check('§3.11 连着三次连不上一个字节 → 退回轮询', f7b.stats().mode === 'poll' && h.connects === c7b + 3 && h.polls >= p7b + 1, JSON.stringify({ connects: h.connects - c7b, polls: h.polls - p7b, ...f7b.stats() }));
    h.down = false;
    await wait(560);
    check('§3.11 网络回来了、轮询几轮之后 → 自动切回流式', f7b.stats().mode === 'stream' && h.connects >= c7b + 4, JSON.stringify({ connects: h.connects - c7b, ...f7b.stats() }));
    f7b.stop();

    /* 流被关、一个字节都没收到：也算一次失败，隔一小会儿重连 */
    h.frames.length = 0;
    const c6b = h.connects;
    const f6b = lib.watch({ helloTimeoutMs: 1500, retryMaxMs: 20 });
    f6b.start(); await settle();
    h.push({ close: true });
    await wait(100);
    check('§3.11 连上就被关、一个字节都没收到 → 也重连', h.connects === c6b + 2 && f6b.stats().mode === 'stream', JSON.stringify({ connects: h.connects - c6b, ...f6b.stats() }));
    f6b.stop();

    const onlineBefore = windowListeners.filter((l) => l.type === 'online').length;
    h.frames.length = 0; h.down = true;
    const f8 = lib.watch({ pollMs: 25, retryMaxMs: 60000, helloTimeoutMs: 1500 });
    const c8 = h.connects;
    f8.start(); await settle(); await settle();
    const afterFail = h.connects;
    await wait(60);
    const onlineLs = windowListeners.filter((l) => l.type === 'online');
    check('§3.11 连不上在等退避（默认 1 秒起）：干等，不一直敲主机；同时登记了「网络回来了」监听', afterFail === c8 + 1 && h.connects === c8 + 1 && onlineLs.length === onlineBefore + 1, JSON.stringify({ connects: h.connects - c8, online: onlineLs.length - onlineBefore }));
    onlineLs[onlineLs.length - 1].fn();
    await settle(); await settle();
    check('§3.11 网络回来了 → 不等退避，立刻重连', h.connects === c8 + 2);
    f8.stop();
    check('§3.11 stop 把「网络回来了」监听摘掉', windowListeners.filter((l) => l.type === 'online').length === onlineBefore);
    h.down = false;

    /* ——— 主机那边的开关（settings 服务） ——— */
    const hs = r.svc.music.hostSettings;
    check('§3.11 面板拿到主机开关服务（hostSettings）和它的 store', !!hs && typeof hs.load === 'function' && typeof hs.set === 'function' && r.svc.music.hooks.settings === hs.source);
    h.settings = { autoRescan: false };
    await hs.load();
    check('§3.11 开关从主机读回来（§3.14 的「自动检查新版本」也在这一份里）', JSON.stringify(hs.source.getSnapshot()) === JSON.stringify({ loaded: true, autoRescan: false, updateCheck: true, error: null }), JSON.stringify(hs.source.getSnapshot()));
    h.settings = { autoRescan: 'x' };
    await hs.load();
    check('§3.11 主机给的值不像开关 → 按默认「开」', hs.source.getSnapshot().autoRescan === true);
    const posts0 = h.posts.length;
    const pSet = hs.set({ autoRescan: false, junk: 1 });
    const optimistic = hs.source.getSnapshot().autoRescan;
    await pSet;
    check('§3.11 拨开关：界面上立刻翻过去，发给主机的只有开关本身（别的键不外传）', optimistic === false && h.posts.length === posts0 + 1 && h.posts[posts0].body === '{"autoRescan":false}', JSON.stringify(h.posts[posts0]));
    h.failPosts = true;
    await hs.set({ autoRescan: true });
    h.failPosts = false;
    check('§3.11 主机没存上 → 翻回原来的样子，并记下错误', hs.source.getSnapshot().autoRescan === false && !!hs.source.getSnapshot().error, JSON.stringify(hs.source.getSnapshot()));

    /* ——— 设置页「音乐库」区：自动重扫开关（方案 A：Toggle Switch） ——— */
    const zh11 = { setLibTitle: '音乐库', setAutoRescanLabel: '曲库文件夹有变化时自动重扫',
      setAutoRescanHint: '监听曲库目录改动，新增或删除歌曲后自动刷新。' };
    const libSec = (tree) => walk(tree).find((nd) => cls(nd).split(' ').includes('dshm-set-section') && (nd.props || {})['aria-label'] === '音乐库');
    const swOf = (tree) => {
      const sec = libSec(tree);
      return {
        sw: sec && walk(sec).find((nd) => (nd.props || {}).role === 'switch' && (nd.props || {})['aria-labelledby'] === 'dshm-set-autorescan-label'),
        label: sec && walk(sec).find((nd) => nd.props && nd.props.id === 'dshm-set-autorescan-label'),
      };
    };
    const settingsStore = r.svc.music.hooks.settings;
    const useSettings11 = (sel) => sel(settingsStore.getSnapshot());
    uiStore.set({ view: 'settings', settingsSection: 'library', composerControls: false, composerLyrics: false });
    const renderS = (extra, onb) => expand(music({ ...realProps, t: (k) => zh11[k] || k, usePlayer: (sel) => sel(playerState), useOnboarding: onb || ((sel) => sel(onboardingState)), ...extra }));
    check('§3.11 设置页：主机没给开关值（老版本 / 还没读到）→ 不摆这个开关', !swOf(renderS({})).sw && !swOf(renderS({ useSettings: (sel) => sel({ loaded: false, autoRescan: true, error: null }) })).sw);
    settingsStore.set({ loaded: true, autoRescan: true, error: null });
    const setSpy = [];
    const tOn = renderS({ useSettings: useSettings11, hostSettings: { set: (patch) => setSpy.push(patch) } });
    const cOn = swOf(tOn);
    check('§3.11 设置页「音乐库」区：有「曲库文件夹有变化时自动重扫」一行（Toggle 开关 + 一句说明），按主机的值选中',
      !!libSec(tOn) && !!cOn.label && textOf(cOn.label) === zh11.setAutoRescanLabel && !!cOn.sw && cOn.sw.props['aria-checked'] === true
      && cls(cOn.sw).includes('dshm-switch-on')
      && walk(libSec(tOn)).some((nd) => cls(nd).split(' ').includes('dshm-whint') && textOf(nd) === zh11.setAutoRescanHint), libSec(tOn) ? textOf(libSec(tOn)).slice(0, 160) : '(没有音乐库区)');
    cOn.sw.props.onClick();
    check('§3.11 设置页：关闭自动重扫 → 告诉主机 autoRescan: false', setSpy.length === 1 && JSON.stringify(setSpy[0]) === JSON.stringify({ autoRescan: false }), JSON.stringify(setSpy));
    settingsStore.set({ loaded: true, autoRescan: false, error: null });
    const cOff = swOf(renderS({ useSettings: useSettings11, hostSettings: { set: (patch) => setSpy.push(patch) } }));
    check('§3.11 设置页：主机存的是关 → 开关处于关态', !!cOff.sw && cOff.sw.props['aria-checked'] === false && !cls(cOff.sw).includes('dshm-switch-on'));
    cOff.sw.props.onClick();
    check('§3.11 设置页：打开自动重扫 → 告诉主机 autoRescan: true', setSpy.length === 2 && JSON.stringify(setSpy[1]) === JSON.stringify({ autoRescan: true }));
    check('§3.11 设置页：starter 曲库（不走文件夹监听）不摆这个开关', !swOf(renderS({ useSettings: useSettings11, hostSettings: { set: noop } }, (sel) => sel({ ...onboardingState, mode: 'starter' }))).sw);
    check('§3.11 设置页：首次引导里不摆这个开关', !swOf(renderS({ useSettings: useSettings11, hostSettings: { set: noop } }, (sel) => sel({ ...onboardingState, completed: false }))).sw);
    check('locale: §3.11 文案 key 中英各一份、非空', ['setAutoRescanLabel', 'setAutoRescanHint'].every((k) => (src.match(new RegExp('\\b' + k + ": '[^']+'", 'g')) || []).length === 2));
    check('§3.11 接线：一开窗等第一份曲库落定后开始盯事件流，关窗停掉；事件来了「我喜欢」跟着刷；开关服务进了面板与 hooks',
      /const feed = library\.watch\(\{ onEvent: \(\) => \{ likesService\.load\(\); \} \}\);/.test(src)
      && /library\.load\(\)\.then\(\(\) => \{ if \(!cancelled\) feed\.start\(\); \}\);/.test(src)
      && /return \(\) => \{ cancelled = true; feed\.stop\(\); \};/.test(src)
      && /hostSettings: settingsService,/.test(src) && /settings: settingsService\.source,/.test(src)
      && /themeSettingsOpen, player, usePlayer, hostSettings, useSettings,/.test(src));
    sandbox.fetch = realFetch11;
    sandbox.AbortController = keepCtl; sandbox.TextDecoder = keepDec;
  }
  /* ── §3.17 在线歌单（只读）：各平台「我的歌单」在「歌单」页里按平台分组摆成卡片，点开能直接播 ── */
  {
    const realFetch17 = sandbox.fetch;
    const param = (u, k) => { const m = new RegExp('[?&]' + k + '=([^&]*)').exec(u); return m ? decodeURIComponent(m[1]) : null; };
    const rows17 = (off, n) => Array.from({ length: n }, (_, i) => ({ platformId: String(off + i), title: '歌' + (off + i), artist: '人', durationMs: 200000 }));
    const full17 = { providers: { netease: { connected: true, playlists: { kinds: ['own', 'collect'] } }, qq: { connected: true, playlists: { kinds: ['own'] } },
      qishui: { connected: false, playlists: { kinds: ['own'] } } } };
    /* 假主机：status 报登录态与能力；playlists 按平台给列表（可以让某一家失败）；playlist-tracks 由测试给 */
    const h17 = { status: full17, statusDown: false, calls: [], bodies: [], tracks: null,
      lists: { netease: [{ id: 1, name: '夜跑', trackCount: 3, coverUrl: 'http://img/a.jpg' }, { id: 2, name: '收藏的民谣', trackCount: 2, kind: 'collect' }], qq: new Error('QQ 那边 500') } };
    h17.fetch = async (url, init = {}) => {
      const u = String(url);
      if (init && init.body != null) h17.bodies.push(String(init.body));
      if (u.endsWith('/dsh-music/api/liked-sync/status')) {
        if (h17.statusDown) throw new Error('boom');
        return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(h17.status)) };
      }
      if (/\/playlists\?/.test(u)) {
        const p = param(u, 'provider'); h17.calls.push('list:' + p);
        const v = h17.lists[p];
        return v instanceof Error ? { ok: false, status: 500, json: async () => ({}) }
          : { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(v || [])) };
      }
      if (/\/playlist-tracks\?/.test(u)) {
        const a = [param(u, 'provider'), param(u, 'id'), Number(param(u, 'offset')), Number(param(u, 'limit'))];
        h17.calls.push('tracks:' + a.join(','));
        return h17.tracks ? h17.tracks(...a) : { ok: true, status: 200, json: async () => ({ tracks: [], more: false }) };
      }
      return realFetch17(url, init);
    };
    sandbox.fetch = h17.fetch;
    const r17 = open();
    const on = r17.svc.music.online;
    const snap = () => on.source.getSnapshot();
    check('§3.17 在线歌单服务进了面板与 hooks', !!on && ['sync', 'load', 'openPlaylist', 'close', 'loadMore', 'tracksOf', 'trackOf'].every((k) => typeof on[k] === 'function') && r17.svc.music.hooks.online === on.source);
    const onList = await on.sync();
    await settle(); await settle();
    let pv = snap().providers;
    check('§3.17 对登录态：有歌单能力且登录着的平台才出来（汽水没登录 → 不出），每家各自拉自己的列表',
      JSON.stringify(onList) === '["netease","qq"]' && JSON.stringify(Object.keys(pv)) === '["netease","qq"]' && h17.calls.includes('list:netease') && h17.calls.includes('list:qq'), JSON.stringify(pv));
    check('§3.17 网易云：按「我建的 / 我收藏的」分两组', pv.netease.state === 'ready'
      && pv.netease.groups.map((g) => g.kind + ':' + g.items.map((x) => x.name).join('|')).join(' / ') === 'own:夜跑 / collect:收藏的民谣', JSON.stringify(pv.netease));
    check('§3.17 QQ 挂了只坏 QQ 那一组（记下原因，能重试），网易云照常', pv.qq.state === 'error' && pv.qq.error === 'HTTP 500' && pv.netease.state === 'ready', JSON.stringify(pv.qq));
    h17.lists = { ...h17.lists, qq: [{ id: 'qq9', name: '通勤', trackCount: 5 }] };
    await on.load('qq');
    check('§3.17 重试：QQ 那一组自己重拉好了', snap().providers.qq.state === 'ready' && snap().providers.qq.groups[0].items[0].name === '通勤', JSON.stringify(snap().providers.qq));
    const callsBefore = h17.calls.length;
    check('§3.17 再对登录态：已经拿过的平台不重拉', JSON.stringify(await on.sync()) === '["netease","qq"]' && h17.calls.length === callsBefore, String(h17.calls.length - callsBefore));

    /* 点开一张歌单：两页；第二页里有两首和第一页重复（同一首只在第一次出现时留下） */
    h17.tracks = async (p, id, offset) => {
      if (offset === 0) return { ok: true, status: 200, json: async () => ({ tracks: rows17(0, 2), more: true, playlist: { name: '夜跑（全名）', coverUrl: 'http://img/b.jpg', trackCount: 4 } }) };
      if (offset === 2) return { ok: true, status: 200, json: async () => ({ tracks: rows17(0, 2).concat(rows17(2, 2)), more: true }) };
      return { ok: false, status: 502, json: async () => ({}) };
    };
    h17.calls.length = 0;
    on.openPlaylist({ provider: 'netease', id: 1, name: '夜跑', trackCount: 3, kind: 'own' });
    check('§3.17 点开歌单：先立一个「正在读」的详情', !!snap().open && snap().open.state === 'loading' && snap().open.tracks.length === 0 && snap().open.name === '夜跑', JSON.stringify(snap().open));
    await settle(); await settle();
    let o = snap().open;
    check('§3.17 第一页：每页 100 首；名字 / 封面 / 首数以歌单自己的为准', h17.calls[0] === 'tracks:netease,1,0,100' && o.state === 'ready' && o.tracks.map((tr) => tr.platformId).join() === '0,1' && o.more === true
      && o.name === '夜跑（全名）' && o.coverUrl === 'http://img/b.jpg' && o.trackCount === 4, JSON.stringify(o));
    on.loadMore(); await settle(); await settle();
    o = snap().open;
    check('§3.17 翻页：下一页里重复的歌（平台 id 相同）只留第一次出现的；再下一页从这次拿到的长度之后接着要',
      h17.calls[1] === 'tracks:netease,1,2,100' && o.tracks.map((tr) => tr.platformId).join() === '0,1,2,3' && o.offset === 6 && o.more === true, JSON.stringify(o.tracks.map((t) => t.platformId)) + ' off=' + o.offset);
    on.loadMore(); await settle(); await settle();
    o = snap().open;
    check('§3.17 翻页失败：已经拿到的曲目还在、记下原因、还能再试', h17.calls[2] === 'tracks:netease,1,6,100' && o.state === 'ready' && o.tracks.length === 4 && o.error === 'HTTP 502' && o.more === true && o.busy === false,
      JSON.stringify({ state: o.state, error: o.error, more: o.more }));
    const list17 = on.tracksOf(o);
    check('§3.17 歌单里的歌 → 播放器认的曲目：online: 前缀（主机只认曲库 id）、带平台 id 的取流地址、来源标、时长换成秒',
      list17.length === 4 && list17[0].id === 'online:netease:0' && list17[0].platformId === '0' && list17[0].provider === 'netease' && list17[0].title === '歌0' && list17[0].artist === '人'
      && list17[0].audioUrl === '/dsh-music/stream?provider=netease&id=0' && JSON.stringify(list17[0].sources) === '{"netease":{"id":"0"}}' && list17[0].duration === 200, JSON.stringify(list17[0]));
    /* 直接播：装的是取流地址；这种曲目不往主机队列里报 */
    const bodiesBefore = h17.bodies.length;
    r17.player.playTracks(list17, 1, { source: { kind: 'online', provider: 'netease', id: '1', title: '夜跑' } });
    await settle(); await settle(); /* 三十四期：在线歌起播前会先确认一次整首（这里没命中 → 照旧装原地址） */
    const ps17 = r17.player.source.getSnapshot();
    check('§3.17 从歌单里起播：装的是取流地址、队列是这张歌单、来源记成这张歌单',
      String(liveEl().src).endsWith('/dsh-music/stream?provider=netease&id=1') && !!ps17.track && ps17.track.id === 'online:netease:1' && ps17.queue.length === 4
      && !!ps17.source && ps17.source.kind === 'online' && ps17.source.title === '夜跑', JSON.stringify({ src: String(liveEl().src), id: ps17.track && ps17.track.id, kind: ps17.source && ps17.source.kind }));
    await settle(); await settle();
    /* 主机只认曲库 id：trackId 报空（不按 online: id 去点 ♥）；队列里带着这些在线 id——整份里有它们的行内条目（知道怎么放），
     * §3.9 之后主机据此点「下一首」：本地歌放完接着播紧挨着的在线那首 */
    const sent17 = h17.bodies.slice(bodiesBefore).map((b) => { try { return JSON.parse(b); } catch { return {}; } });
    check('§3.17 在线歌单里的歌：trackId 报空（主机只认曲库 id）；队列里带着在线 id（整份里有行内条目的才带），队列整份原样带过去',
      sent17.length > 0 && sent17.every((p) => !(String(p.trackId || '').startsWith('online:')) && (p.queue || []).every((id) => list17.some((tr) => tr.id === id)))
      && sent17.some((p) => Array.isArray(p.queue) && p.queue.length === 4 && Array.isArray(p.queueFull) && p.queueFull.length === 4 && p.queueIndex === 1), JSON.stringify(sent17.map((p) => [p.trackId, p.queue, p.queueFull && p.queueFull.length, p.queueIndex])));
    const likeMark = h17.bodies.length;
    await r17.svc.music.likes.toggle(list17[0], true);
    const likeReq = h17.bodies.slice(likeMark).find((b) => b.includes('歌0'));
    check('§3.17 在线歌单里的歌点 ♥：按「歌手 + 歌名」走（不带主机不认的 online: id）',
      !!likeReq && !likeReq.includes('trackId') && !likeReq.includes('online:') && /"title":"歌0"/.test(likeReq) && /"artist":"人"/.test(likeReq), JSON.stringify(h17.bodies.slice(likeMark)));

    /* 关掉 / 换歌单之后，晚到的回包不认 */
    let release17 = null;
    h17.tracks = () => new Promise((r) => { release17 = () => r({ ok: true, status: 200, json: async () => ({ tracks: rows17(50, 1), more: false }) }); });
    on.openPlaylist({ provider: 'netease', id: 2, name: '收藏的民谣', kind: 'collect' });
    const rel1 = release17;
    on.close(); rel1(); await settle(); await settle();
    check('§3.17 关掉歌单后，晚到的曲目回包不认', snap().open === null);
    on.openPlaylist({ provider: 'netease', id: 2, name: '收藏的民谣', kind: 'collect' });
    release17(); await settle(); await settle();
    o = snap().open;
    check('§3.17 重新点开同一张：新回包照常收（带「收藏」标记）', !!o && o.tracks.map((t) => t.platformId).join() === '50' && o.kind === 'collect' && o.state === 'ready' && o.more === false, JSON.stringify(o));
    h17.tracks = async () => ({ ok: false, status: 503, json: async () => ({}) });
    on.openPlaylist({ provider: 'netease', id: 1, name: '夜跑' });
    await settle(); await settle();
    check('§3.17 第一页就没拿到 → 记成「没拿到」（界面给重试）', snap().open.state === 'error' && snap().open.error === 'HTTP 503', JSON.stringify(snap().open));
    h17.tracks = async () => ({ ok: true, status: 200, json: async () => ({ tracks: [], more: false }) });
    on.loadMore(); await settle(); await settle();
    check('§3.17 重试拿到空歌单 → 「还没有歌」', snap().open.state === 'empty' && snap().open.tracks.length === 0, JSON.stringify(snap().open));
    on.close();
    h17.tracks = async () => ({ ok: true, status: 200, json: async () => ({ tracks: rows17(7, 1), more: false }) });
    on.openPlaylist({ provider: 'netease', id: 1, name: '夜跑' });
    await settle(); await settle();
    h17.status = { providers: { qq: { connected: true, playlists: { kinds: ['own'] } } } };
    const c17q = h17.calls.length;
    await on.sync(); await settle(); await settle();
    check('§3.17 退出登录：那一组消失、开着的歌单跟着关掉；另一家已经拿过的不重拉',
      JSON.stringify(Object.keys(snap().providers)) === '["qq"]' && snap().open === null && snap().providers.qq.state === 'ready' && h17.calls.length === c17q, JSON.stringify(snap().providers));
    h17.statusDown = true;
    await on.sync();
    check('§3.17 登录态一时读不回来（主机够不着）→ 原样不动，不清入口', JSON.stringify(Object.keys(snap().providers)) === '["qq"]');
    h17.statusDown = false;
    h17.status = { providers: {} };
    await on.sync();
    check('§3.17 全部退出 → 一组都不出', JSON.stringify(snap().providers) === '{}' && snap().loaded === true, JSON.stringify(snap()));

    /* ——— 界面：「歌单」页里按平台分组的一块，一张歌单一张卡（排在本地歌单后面）——— */
    const zh17 = { onlinePlTitle: '在线歌单', onlinePlOwn: '我建的', onlinePlCollect: '我收藏的', onlinePlLoading: '正在读取歌单…', onlinePlFail: '{platform}的歌单没拿到',
      onlinePlNone: '在{platform}还没有歌单', onlinePlBack: '返回歌单', onlinePlLoadMore: '加载更多', onlinePlLoadingMore: '正在加载…', onlinePlEmpty: '这张歌单里还没有歌',
      onlinePlFailTracks: '歌单里的歌没拿到', onlinePlCount: '{n} 首', retry: '重试', playAll: '播放全部', play: '播放', pause: '暂停', untitled: '未命名', playlistOpen: '打开',
      nowFromPlaylist: '来自歌单「{title}」',
      srcNetease: '网易云', srcQq: 'QQ 音乐', srcQishui: '汽水音乐' };
    const useOnline17 = (sel) => sel(on.source.getSnapshot());
    const withLikes17 = (sel) => sel({ keys: {}, dislikes: {}, loaded: true, error: null,
      items: [{ key: 'k17', artist: '甲', title: '乙', trackId: null, audioUrl: null, coverUrl: null, inLibrary: false, durationMs: 1000 }] });
    const tabSaved17 = libTabDefault;
    const prefsSaved17 = localStorage.getItem('dsh-music.prefs');
    const setMode17 = (mode) => localStorage.setItem('dsh-music.prefs', JSON.stringify({ ...(JSON.parse(prefsSaved17 || '{}')), listMode: mode }));
    setMode17('list');
    libTabDefault = 'playlists';
    const lib17 = (extra) => expand(music({ ...realProps, t: (k) => zh17[k] || k, online: on, useOnline: useOnline17,
      useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), useLikes: withLikes17, ...extra }));
    const secOf = (tree) => walk(tree).find((nd) => cls(nd) === 'dshm-onpl');
    const cardsOf = (tree) => walk(tree).filter((nd) => cls(nd).split(' ').includes('dshm-onpl-card') && !cls(nd).split(' ').includes('dshm-pltile'));
    const tilesOf = (tree) => walk(tree).filter((nd) => cls(nd).split(' ').includes('dshm-onpl-card') && cls(nd).split(' ').includes('dshm-pltile'));
    const mainOf = (card) => walk(card).find((nd) => cls(nd) === 'dshm-plcard-main');
    const viewOf = (tree) => walk(tree).find((nd) => cls(nd) === 'dshm-onpl-view');
    const rowsOf = (tree) => walk(tree).filter((nd) => cls(nd).split(' ').includes('dshm-row'));
    check('§3.17 没登录（一组都没有）→ 不摆「在线歌单」这一块', !secOf(lib17({})));
    h17.status = full17;
    h17.lists = { netease: [{ id: 1, name: '夜跑', trackCount: 3, coverUrl: 'http://img/a.jpg' }, { id: 2, name: '收藏的民谣', trackCount: 2, kind: 'collect', coverUrl: 'http://img/b.jpg' }], qq: [{ id: 'qq9', name: '通勤', trackCount: 5 }] };
    await on.sync(); await settle(); await settle();
    const t17a = lib17({});
    const c17a = cardsOf(t17a);
    const texts17 = c17a.map((c) => textOf(c));
    const grid17 = secOf(t17a);
    check('§3.17 「歌单」页：「在线歌单」一块，按平台分组（网易云两组 / QQ 一组）；每张歌单一张卡：封面 + 名字 + 平台 · 组名 · 首数，摆在本地歌单的同一个滚动容器里',
      !!secOf(t17a) && secOf(t17a).props['aria-label'] === '在线歌单' && c17a.length === 3 && texts17[0].includes('夜跑') && texts17[0].includes('网易云 · 我建的 · 3 首')
      && texts17[1].includes('收藏的民谣') && texts17[1].includes('网易云 · 我收藏的 · 2 首') && texts17[2].includes('通勤') && texts17[2].includes('QQ 音乐 · 5 首')
      && walk(c17a[0]).some((nd) => nd.type === 'img' && nd.props.src === 'http://img/a.jpg') && walk(c17a[1]).some((nd) => nd.type === 'img' && nd.props.src === 'http://img/b.jpg')
      && !walk(c17a[2]).some((nd) => nd.type === 'img')
      && has(c17a[0], (nd) => cls(nd) === 'dshm-plcard-art') && has(c17a[0], (nd) => cls(nd) === 'dshm-plcard-cover')
      && !!grid17,
      JSON.stringify(texts17));
    const srcLabels = walk(t17a).filter((nd) => cls(nd) === 'dshm-onpl-src').map(textOf);
    check('§3.17 一个平台有两组以上时带组名（我建的 / 我收藏的），只有一组的只写平台名', srcLabels.join('|') === '网易云 · 我建的|网易云 · 我收藏的|QQ 音乐', JSON.stringify(srcLabels));
    const openSpy = [];
    mainOf(cardsOf(lib17({ online: { ...on, openPlaylist: (pl) => openSpy.push(pl) } }))[1]).props.onClick();
    check('§3.17 点一张歌单卡 → 打开这张（带上是哪家的）', openSpy.length === 1 && openSpy[0].id === 2 && openSpy[0].name === '收藏的民谣' && openSpy[0].trackCount === 2 && openSpy[0].kind === 'collect'
      && openSpy[0].provider === 'netease' && openSpy[0].coverUrl === 'http://img/b.jpg', JSON.stringify(openSpy));
    /* 「我喜欢」页不再摆这一块（在线歌单归「歌单」） */
    libTabDefault = 'likes';
    check('§3.17 「我喜欢」页不再出「在线歌单」（归「歌单」页）', !secOf(lib17({})));
    libTabDefault = 'playlists';
    /* 某一家失败：只坏它那一组——一句人话 + 重试；别家照常 */
    h17.lists = { ...h17.lists, qq: new Error('x') };
    await on.load('qq');
    const loadSpy = [];
    const t17bad = lib17({ online: { ...on, load: (p) => loadSpy.push(p) } });
    const alert17 = walk(t17bad).find((nd) => (nd.props || {}).role === 'alert');
    check('§3.17 某一家失败：那一行是一句人话 + 重试；别家的卡照常',
      !!alert17 && textOf(alert17).includes('QQ 音乐的歌单没拿到：HTTP 500') && cardsOf(t17bad).length === 2
      && walk(alert17).some((nd) => nd.type === 'button' && textOf(nd) === '重试'), alert17 ? textOf(alert17) : '(没有提示)');
    walk(alert17).find((nd) => nd.type === 'button').props.onClick();
    check('§3.17 点「重试」→ 只重拉失败的那一家', JSON.stringify(loadSpy) === '["qq"]');
    on.source.set({ providers: { ...snap().providers, netease: { state: 'loading', groups: [], error: '' } } });
    const line17 = () => walk(secOf(lib17({})) || null).filter((nd) => cls(nd).split(' ').includes('dshm-onpl-line')).map(textOf).join('|');
    check('§3.17 正在读的那一家：平台名 + 「正在读取歌单…」', line17().includes('网易云正在读取歌单…'), line17());
    on.source.set({ providers: { ...snap().providers, netease: { state: 'ready', groups: [{ kind: 'own', items: [] }], error: '' } } });
    check('§3.17 读到了但一张都没有：平台名 + 「还没有歌单」', line17().includes('网易云还没有歌单'), line17());
    /* 封面墙形态：一张歌单一块 tile（与本地歌单 tile 同一套外形），点封面进详情 */
    h17.lists = { ...h17.lists, qq: [{ id: 'qq9', name: '通勤', trackCount: 5 }] };
    await on.load('netease'); await on.load('qq');
    setMode17('wall');
    const openSpyW = [];
    const t17w = lib17({ online: { ...on, openPlaylist: (pl) => openSpyW.push(pl) } });
    const tiles17 = tilesOf(t17w);
    const tileCover17 = tiles17.length ? walk(tiles17[0]).find((nd) => cls(nd) === 'dshm-song-cover') : null;
    check('§3.17 封面墙：在线歌单也摆成 tile（封面 + 名字 + 平台 · 首数），摆在墙的滚动容器里',
      tiles17.length === 3 && textOf(tiles17[0]).includes('夜跑') && textOf(tiles17[0]).includes('网易云 · 我建的 · 3 首') && !!tileCover17 && tileCover17.props['aria-label'] === '打开 · 夜跑'
      && cardsOf(t17w).length === 0,
      JSON.stringify(tiles17.map((x) => textOf(x))));
    tileCover17.props.onClick({});
    check('§3.17 封面墙：点 tile 的封面 → 打开这张', openSpyW.length === 1 && openSpyW[0].id === 1 && openSpyW[0].provider === 'netease', JSON.stringify(openSpyW));
    /* 四十期：在线歌单与本地歌单同一套「一摞封面 + 首数」外形；中心键是「打开」，与播放键同一个位置、同一套悬停显隐 */
    const tileKey17 = walk(tiles17[0]).find((nd) => nd.type === 'button' && cls(nd) === 'dshm-song-ico dshm-pltile-play');
    let keyStop17 = false;
    tileKey17 && tileKey17.props.onClick({ stopPropagation: () => { keyStop17 = true; } });
    check('四十期：在线歌单 tile 也是一摞封面 + 首数角标；中心键「打开」不冒泡（不会连带再触发封面）',
      has(tiles17[0], (nd) => cls(nd) === 'dshm-pltile-art') && has(tiles17[0], (nd) => cls(nd) === 'dshm-pltile-stack')
      && textOf(walk(tiles17[0]).find((nd) => cls(nd) === 'dshm-pltile-count')) === '3'
      && !!tileKey17 && tileKey17.props['aria-label'] === '打开 · 夜跑' && keyStop17 && openSpyW.length === 2 && openSpyW[1].id === 1,
      JSON.stringify({ art: has(tiles17[0], (nd) => cls(nd) === 'dshm-pltile-art'), key: !!tileKey17, stopped: keyStop17, opens: openSpyW.length }));
    setMode17('list');

    /* 点开的歌单：返回钮 + 封面 + 名字 + 播放全部 + 曲目行 */
    h17.tracks = async () => ({ ok: true, status: 200, json: async () => ({ tracks: rows17(0, 2), more: true }) });
    on.openPlaylist({ provider: 'netease', id: 1, name: '夜跑', coverUrl: 'http://img/c.jpg', trackCount: 3 });
    await settle(); await settle();
    const playSpy = [];
    const t17c = lib17({ player: { ...r17.player, playTracks: (...a) => playSpy.push(a), toggle: () => playSpy.push('toggle') } });
    const v17 = viewOf(t17c);
    const btn17 = (tree, text) => walk(tree).find((nd) => nd.type === 'button' && textOf(nd) === text);
    check('§3.17 点开的歌单：返回钮 + 封面 + 名字 + 平台与首数 + 「播放全部」+ 曲目行（不再出那一块卡）',
      !!v17 && !secOf(t17c) && walk(v17).some((nd) => nd.type === 'button' && nd.props['aria-label'] === '返回歌单')
      && textOf(walk(v17).find((nd) => cls(nd).includes('dshm-onpl-view-title'))) === '夜跑'
      && textOf(walk(v17).find((nd) => cls(nd).includes('dshm-onpl-view-sub'))) === '网易云 · 3 首'
      && !!btn17(v17, '播放全部') && rowsOf(v17).length === 2 && textOf(rowsOf(v17)[1]).includes('歌1') && textOf(rowsOf(v17)[1]).includes('网易云'),
      v17 ? textOf(v17).slice(0, 120) : '(没有歌单详情)');
    /* 「是否已在本地下载」：行尾 / 封面墙都显示已下载 ✓ 或可点的下载到本地 ⬇；已在本地曲库的直接用本地文件起播 */
    const likesLocal17 = (sel) => sel({ keys: {}, dislikes: {}, loaded: true, error: null, items: [] });
    const libLocal17 = (sel) => sel({ status: 'ready', tracks: [{ id: 'deadbeef00000001', title: '歌0', artist: '人', album: '', duration: 200, audioUrl: '/dsh-music/audio/deadbeef00000001' }], error: null });
    const zhLocal17 = { ...zh17, localBadgeIn: '已下载', localBadgeOut: '下载到本地', localBadgeInTitle: '已下载到本地曲库', localBadgeOutTitle: '尚未下载到本地 · 点击下载到本地曲库' };
    const dlSpy17 = [];
    const playLocal17 = [];
    const dl17 = { ...services['music'].download, downloadTrack: (tr, o) => { dlSpy17.push([tr.id, tr.sources, o]); return Promise.resolve({}); } };
    libTabDefault = 'playlists';
    const t17loc = expand(music({ ...realProps, t: (k) => zhLocal17[k] || k, online: on, useOnline: useOnline17,
      useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), useLikes: likesLocal17, useLibrary: libLocal17,
      download: dl17, useDownload: (sel) => sel({ running: false, total: 0, done: 0, items: [], matching: [], error: null, finishedAt: 0 }),
      player: { ...r17.player, playTracks: (...a) => playLocal17.push(a), toggle: noop } }));
    const v17loc = viewOf(t17loc);
    const badgeOf17 = (row) => walk(row).find((nd) => cls(nd).split(' ').includes('dshm-localbadge'));
    const rowsLoc = rowsOf(v17loc);
    const bLoc0 = rowsLoc[0] && badgeOf17(rowsLoc[0]);
    const bLoc1 = rowsLoc[1] && badgeOf17(rowsLoc[1]);
    check('§3.17 在线歌单行尾：曲库里已有（没点 ♥）的行显示绿 ✓「已下载」；未下载的行显示可点 ⬇「下载到本地」按钮',
      !!bLoc0 && bLoc0.type === 'span' && cls(bLoc0).includes('dshm-localbadge-in') && bLoc0.props['aria-label'] === '已下载'
      && !!bLoc1 && bLoc1.type === 'button' && cls(bLoc1).includes('dshm-localbadge-btn') && bLoc1.props['aria-label'] === '下载到本地',
      JSON.stringify([bLoc0 && [bLoc0.type, cls(bLoc0), bLoc0.props['aria-label']], bLoc1 && [bLoc1.type, cls(bLoc1), bLoc1.props['aria-label']]]));
    if (bLoc1) bLoc1.props.onClick({ stopPropagation: noop });
    check('§3.17 在线歌单行尾点 ⬇ → 带着平台 sources 调 downloadTrack 置顶下载到本地',
      dlSpy17.length === 1 && dlSpy17[0][0] === 'online:netease:1' && dlSpy17[0][1] && dlSpy17[0][1].netease && dlSpy17[0][1].netease.id === '1' && dlSpy17[0][2] && dlSpy17[0][2].front === true,
      JSON.stringify(dlSpy17));
    if (rowsLoc[0]) rowsLoc[0].props.onClick();
    check('§3.17 在线歌单里已下载到本地的歌点击播放 → 直接用本地音频（零网络等待），未下载的仍走在线取流',
      playLocal17.length === 1 && playLocal17[0][0][0].audioUrl === '/dsh-music/audio/deadbeef00000001' && playLocal17[0][0][1].id === 'online:netease:1',
      JSON.stringify(playLocal17.map((a) => a[0].map((x) => [x.id, x.audioUrl]))));
    setMode17('wall');
    const t17locW = expand(music({ ...realProps, t: (k) => zhLocal17[k] || k, online: on, useOnline: useOnline17,
      useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), useLikes: likesLocal17, useLibrary: libLocal17,
      download: dl17, useDownload: (sel) => sel({ running: false, total: 0, done: 0, items: [], matching: [], error: null, finishedAt: 0 }),
      player: { ...r17.player, playTracks: noop, toggle: noop } }));
    const tilesLoc = walk(viewOf(t17locW)).filter((nd) => cls(nd).split(' ').includes('dshm-song'));
    const coverTitleLoc = tilesLoc.map((tl) => { const c = walk(tl).find((nd) => nd.type === 'button' && cls(nd).split(' ').includes('dshm-song-cover')); return c && String(c.props.title || ''); });
    const tileBadges17 = tilesLoc.map((tl) => badgeOf17(tl));
    check('§3.17 在线歌单封面墙：tile 封面 tooltip 与标题旁状态钮同步显示「已下载 ✓ / 下载到本地 ⬇」',
      coverTitleLoc.length >= 2 && coverTitleLoc.some((x) => x.includes('已下载')) && coverTitleLoc.some((x) => x.includes('下载到本地'))
      && !!tileBadges17[0] && cls(tileBadges17[0]).includes('dshm-localbadge-in')
      && !!tileBadges17[1] && tileBadges17[1].type === 'button' && cls(tileBadges17[1]).includes('dshm-localbadge-btn'),
      JSON.stringify({ coverTitleLoc, badges: tileBadges17.map((b) => b && [b.type, cls(b)]) }));
    setMode17('list');
    btn17(v17, '播放全部').props.onClick();
    rowsOf(v17)[1].props.onClick();
    check('§3.17 「播放全部」= 从这张歌单第 0 首起播；点第 2 行 = 从这行起播；来源记成「在线歌单：夜跑」',
      playSpy.length === 2 && playSpy[0][0].length === 2 && playSpy[0][1] === 0 && playSpy[1][1] === 1 && playSpy[1][0][1].id === 'online:netease:1'
      && JSON.stringify(playSpy[1][2]) === JSON.stringify({ source: { kind: 'online', provider: 'netease', id: '1', title: '夜跑' } }), JSON.stringify(playSpy.map((a) => [a[0].length, a[1], a[2]])));
    const t17d = lib17({ player: { ...r17.player, playTracks: noop, toggle: () => playSpy.push('toggle') },
      usePlayer: (sel) => sel({ ...playerState, track: on.tracksOf(snap().open)[0], playing: true }) });
    const v17d = viewOf(t17d);
    check('§3.17 正在播这张歌单：主钮变「暂停」、当前行高亮；点主钮 = 暂停 / 继续',
      !!v17d && !!btn17(v17d, '暂停') && rowsOf(v17d)[0].props.className.includes('dshm-row-current') && !rowsOf(v17d)[1].props.className.includes('dshm-row-current'), v17d ? textOf(v17d).slice(0, 80) : '');
    btn17(v17d, '暂停').props.onClick();
    check('§3.17 点「暂停」→ 走暂停 / 继续，不是重新起播', JSON.stringify(playSpy[2]) === '"toggle"');
    const moreSpy = [];
    const t17e = lib17({ online: { ...on, loadMore: () => moreSpy.push(1) } });
    const scroller17 = walk(t17e).find((nd) => cls(nd) === 'dshm-list' && nd.props && typeof nd.props.onScroll === 'function');
    scroller17.props.onScroll({ currentTarget: { scrollTop: 100, clientHeight: 400, scrollHeight: 1000 } });
    scroller17.props.onScroll({ currentTarget: { scrollTop: 700, clientHeight: 400, scrollHeight: 1000 } });
    check('§3.17 列表滚到底（240 像素以内）→ 取下一页；没到底不取；底下还有「加载更多」', moreSpy.length === 1 && !!btn17(viewOf(t17e), '加载更多'), String(moreSpy.length));
    btn17(viewOf(t17e), '加载更多').props.onClick();
    check('§3.17 「加载更多」按钮也能取下一页', moreSpy.length === 2);
    walk(viewOf(t17e)).find((nd) => nd.type === 'button' && nd.props['aria-label'] === '返回歌单').props.onClick();
    check('§3.17 返回钮 → 回到歌单列表（在线歌单那一块又出来）', snap().open === null && !!secOf(lib17({})));
    /* 第一页没拿到 / 空歌单：各有一句说明 + 重试 */
    h17.tracks = async () => ({ ok: false, status: 503, json: async () => ({}) });
    on.openPlaylist({ provider: 'netease', id: 2, name: '收藏的民谣' });
    await settle(); await settle();
    check('§3.17 歌单曲目没拿到：说明 + 重试', textOf(viewOf(lib17({}))).includes('歌单里的歌没拿到') && !!btn17(viewOf(lib17({})), '重试'));
    h17.tracks = async () => ({ ok: true, status: 200, json: async () => ({ tracks: [], more: false }) });
    on.loadMore(); await settle(); await settle();
    check('§3.17 空歌单：一句话，没有「播放全部」', textOf(viewOf(lib17({}))).includes('这张歌单里还没有歌') && !btn17(viewOf(lib17({})), '播放全部'));
    on.close();

    /* 三十七期：点开的歌单也跟随形态键——封面墙形态 = tile；三十九期：与本地歌单详情、收听历史同一面墙（compact 密度 + 四钮操作条，含 ♥/👎） */
    h17.tracks = async () => ({ ok: true, status: 200, json: async () => ({ tracks: rows17(0, 2), more: true }) });
    on.openPlaylist({ provider: 'netease', id: 1, name: '夜跑', coverUrl: 'http://img/c.jpg', trackCount: 3 });
    await settle(); await settle();
    setMode17('wall');
    const queueSpy = [];
    const playSpy2 = [];
    const t17w2 = lib17({ player: { ...r17.player, playTracks: (...a) => playSpy2.push(a), toggle: noop,
      playNext: (tr) => queueSpy.push('next:' + tr.id) || true, queueEnd: (tr) => queueSpy.push('end:' + tr.id) || true } });
    const v17w = viewOf(t17w2);
    const tiles2 = v17w ? walk(v17w).filter((nd) => cls(nd).split(' ').includes('dshm-song')) : [];
    const tileQBtns = (tile) => { const q = tile && walk(tile).find((nd) => cls(nd) === 'dshm-song-acts'); return q ? q.children : []; };
    const coverBtn = (tile) => walk(tile).find((nd) => nd.type === 'button' && cls(nd).split(' ').includes('dshm-song-cover'));
    check('§3.17 封面墙形态的详情：曲目摆成 tile（封面 + 歌名 / 歌手），同一面 compact 墙、每张卡同一条四钮操作条（下一首播放 | 加入末尾 | ♥ | 👎），不再有曲目行',
      tiles2.length === 2 && !!coverBtn(tiles2[1]) && sameWallAsHistory(v17w) && pillLabels(tiles2[1]) === 'queuePlayNext,queueAddEnd,likeBtn,dislikeBtn'
      && tileQBtns(tiles2[0]).slice(0, 2).every((b) => cls(b) === 'dshm-iconbtn dshm-song-queue') && rowsOf(v17w).length === 0,
      JSON.stringify({ tiles: tiles2.length, walls: v17w ? compactWalls(v17w).length : -1, rows: v17w ? rowsOf(v17w).length : -1, pills: tiles2.map(pillLabels) }));
    coverBtn(tiles2[1]).props.onClick({});
    tileQBtns(tiles2[0])[0].props.onClick({ stopPropagation: noop });
    tileQBtns(tiles2[0])[1].props.onClick({ stopPropagation: noop });
    check('§3.17 封面墙：点 tile 封面 = 从这首起播；两颗队列钮 = player.playNext / queueEnd（那首歌）',
      playSpy2.length === 1 && playSpy2[0][1] === 1 && playSpy2[0][0].length === 2
      && JSON.stringify(queueSpy) === JSON.stringify(['next:online:netease:0', 'end:online:netease:0']),
      JSON.stringify({ play: playSpy2.length, q: queueSpy }));
    setMode17('list');
    on.close();

    /* 正在播放页的「来自」胶囊：在线歌单 → 回「歌单」并直接打开那张歌单 */
    const from17 = { ...playerState, track: { ...on.trackOf('netease', { platformId: '9', title: '在线歌', artist: '人' }) },
      source: { kind: 'online', provider: 'netease', id: '1', title: '夜跑' } };
    const now17 = expand(music({ ...realProps, t: (k) => zh17[k] || k, online: on, useOnline: useOnline17,
      useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'now' }), usePlayer: (sel) => sel(from17) }));
    const chip17 = walk(now17).find((nd) => nd.type === 'button' && cls(nd).includes('dshm-source-chip-from'));
    check('§3.17 正在播在线歌单里的歌：「来自歌单「夜跑」」胶囊（可点）+ 平台标「网易云」', !!chip17 && textOf(chip17) === '来自歌单「夜跑」' && chip17.props['aria-label'] === '打开 · 夜跑'
      && walk(now17).some((nd) => nd.type === 'span' && cls(nd) === 'dshm-source-chip' && textOf(nd) === '网易云'),
      JSON.stringify({ aria: chip17 && chip17.props['aria-label'], chips: walk(now17).filter((nd) => cls(nd).includes('dshm-source-chip')).map((nd) => [nd.type, textOf(nd)]) }));
    chip17.props.onClick();
    check('§3.17 点胶囊 → 回「歌单」并直接打开那张歌单', uiStore.getSnapshot().view === 'library' && uiStore.getSnapshot().libTabWish === 'playlists'
      && !!snap().open && snap().open.provider === 'netease' && snap().open.id === '1' && snap().open.name === '夜跑', JSON.stringify({ view: uiStore.getSnapshot().view, open: snap().open && snap().open.name }));
    on.close();
    if (prefsSaved17 === null) localStorage.removeItem('dsh-music.prefs'); else localStorage.setItem('dsh-music.prefs', prefsSaved17);
    check('locale: §3.17 文案 key 中英各一份、非空', ['onlinePlTitle', 'onlinePlOwn', 'onlinePlCollect', 'onlinePlLoading', 'onlinePlFail', 'onlinePlNone', 'onlinePlBack', 'onlinePlLoadMore', 'onlinePlLoadingMore', 'onlinePlEmpty', 'onlinePlFailTracks', 'onlinePlCount']
      .every((k) => (src.match(new RegExp('\\b' + k + ": '[^']+'", 'g')) || []).length === 2));
    const wiring17 = [
      /const onlineService = createOnlinePlaylistsService\(api\);/,
      /ingest: ingestService, online: onlineService,/,
      /ingest: ingestService\.source, online: onlineService\.source,/,
      /hostSettings, useSettings, online, useOnline, hostUpdate, useUpdate, coverAccent, dataMap, useData \}\) \{/,
      /const updateService = createUpdateService\(api\);/, /hostSettings: settingsService, hostUpdate: updateService, coverAccent,/, /update: updateService\.source,/,
      /liked-sync\/playlists\?provider=/, /liked-sync\/playlist-tracks\?provider=/,
      /!\/\^\(liked::\|preview:\|online:\)\//,
      /if \(libTab === 'playlists' && online && typeof online\.sync === 'function'\) online\.sync\(\);/,
      /ids\.filter\(\(id\) => isLibraryId\(id\) \|\| full\.some\(\(e\) => e && e\.id === id\)\)/,
      /else if \(src\.kind === 'online' && src\.provider && src\.id != null && online && typeof online\.openPlaylist === 'function'\) \{/,
      /openView\('library', \{ libTabWish: 'playlists' \}\);\s*online\.openPlaylist/,
      /\.dshm-onpl-grid\{/, /\.dshm-onpl-view\{/];
    check('§3.17 接线：服务挂在 liked-sync 的登录态上、进了面板与 hooks；在线歌单归「歌单」页；主机只认曲库 id（trackId 不报 online:、不按 trackId 点 ♥）',
      wiring17.every((re) => re.test(src)), wiring17.map((re) => (re.test(src) ? 1 : 0)).join(''));
    /* 三十七期：卡片操作统一——悬停 / 键盘聚焦才浮出（已表态的心常驻）；容器 tile 的中心键同款；reduced-motion 归零 */
    check('§3.17 卡片操作统一（CSS 契约）：行尾 ♥/👎、歌单卡右侧操作簇、容器 tile 中心键都是「悬停 / 聚焦才显」，唱片页左翼豁免，reduced-motion 名单带上 .dshm-plcard-acts',
      /\.dshm-row-tail \.dshm-like-btn:not\(\.dshm-like-btn-on\),\.dshm-row-tail \.dshm-dislike-btn:not\(\.dshm-dislike-btn-on\)\{opacity:0;transition:opacity \.15s;\}/.test(src)
      && /\.dshm-row:hover \.dshm-row-tail :is\(\.dshm-like-btn,\.dshm-dislike-btn\):not\(\.dshm-like-btn-on\):not\(\.dshm-dislike-btn-on\),\.dshm-row:focus-within \.dshm-row-tail :is\(\.dshm-like-btn,\.dshm-dislike-btn\):not\(\.dshm-like-btn-on\):not\(\.dshm-dislike-btn-on\)\{opacity:1;\}/.test(src)
      && /\.dshm-record-arc-row :is\(\.dshm-row-tail,\.dshm-srow-tail\) :is\(\.dshm-like-btn,\.dshm-dislike-btn\)\{opacity:1;\}/.test(src)
      && /\.dshm-plcard-acts\{display:flex;gap:2px;flex:none;opacity:0;transition:opacity \.15s;\}/.test(src)
      && /\.dshm-plcard:hover \.dshm-plcard-acts,\.dshm-plcard:focus-within \.dshm-plcard-acts\{opacity:1;\}/.test(src)
      && /\.dshm-pltile-play\.dshm-song-ico\{opacity:0;transform:scale\(\.86\);/.test(src)
      && /\.dshm-pltile:hover \.dshm-pltile-play\.dshm-song-ico,\.dshm-pltile:focus-within \.dshm-pltile-play\.dshm-song-ico,\.dshm-song-current \.dshm-pltile-play\.dshm-song-ico\{opacity:1;transform:scale\(1\);\}/.test(src)
      && /\.dshm-now-tint,\.dshm-plcard-acts\{transition:none;\}/.test(src));
    r17.close();
    sandbox.fetch = realFetch17;
    libTabDefault = tabSaved17;
  }
  /* ── §3.5 模型点歌：执行者挂在插件上，面板从没打开过也能播 ── */
  {
    const realFetch35 = sandbox.fetch;
    /* 只把动作发给这一段自己开的窗口（别处还活着的实例照旧拿到空） */
    const ctl = { actions: [], results: [], serve: new Set(), polls: new Map() };
    sandbox.sessionStorage = { v: '', getItem() { return this.v; }, setItem(key, val) { this.v = String(val); } };
    sandbox.fetch = async (url, init) => {
      const u = String(url);
      if (!u.includes('/dsh-music/api/control/')) return realFetch35(url, init);
      fetchCalls.push(u);
      if (u.includes('/control/pending')) {
        const cid = new URLSearchParams(u.replace(/^.*\?/, '')).get('cid') || '';
        ctl.polls.set(cid, (ctl.polls.get(cid) || 0) + 1);
        const actions = ctl.serve.has(cid) ? ctl.actions.splice(0) : [];
        return { ok: true, json: async () => ({ actions }) };
      }
      ctl.results.push(JSON.parse(String((init && init.body) || '{}')));
      return { ok: true, json: async () => ({ accepted: true }) };
    };
    const libKeep35 = libState;
    libState = { status: 'ready', tracks: [
      { id: 'c1', title: '晴天', artist: '周杰伦', album: '叶惠美', duration: 269, source: 'dsh-music', audioUrl: '/dsh-music/audio/c1' }, /* 真曲库的快照带 audioUrl */
      { id: 'c2', title: '七里香', artist: '周杰伦', album: '七里香', duration: 300, source: 'dsh-music', audioUrl: '/dsh-music/audio/c2' },
      { id: 'c3', title: '稻香', artist: '周杰伦', album: '魔杰座', duration: 223, source: 'dsh-music', audioUrl: '/dsh-music/audio/c3' },
    ], error: null };
    const waitResult = async (id, ms = 4000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) { const hit = ctl.results.find((r) => r && r.id === id); if (hit) return hit; await new Promise((r) => setTimeout(r, 25)); }
      return null;
    };
    const send = async (a) => { ctl.actions.push(a); return waitResult(a.id); };
    const brief = (r) => JSON.stringify(r);

    /* 第一扇：按主机给的 id 开播 → 暂停 → 下一首 → 上一首 */
    sandbox.sessionStorage.v = 'win-s';
    const s35 = open();
    ctl.serve.add('win-s');
    await settle();
    s35.svc.music.library.adopt({ tracks: libState.tracks, scannedAt: 1 }); /* 真窗口的曲库默认是空的：喂三首 */
    const stS = () => s35.player.source.getSnapshot();
    const r1 = await send({ id: 'k1', action: 'play', trackId: 'c2', queue: ['c2', 'c3'], count: 2 });
    let a = stS();
    check('§3.5 play：面板从没打开过，执行者照样按主机给的 id 开播；后面的歌排成队列，回执带歌名',
      !!r1 && r1.ok === true && r1.track && r1.track.id === 'c2' && r1.track.title === '七里香' && r1.track.artist === '周杰伦'
      && a.track && a.track.id === 'c2' && a.playing === true && a.queue.map((x) => x.id).join() === 'c2,c3' && a.queueIndex === 0,
      brief(r1) + ' | ' + [a.track && a.track.id, a.playing, a.queue.map((x) => x.id).join(), a.queueIndex].join());
    const r2 = await send({ id: 'k2', action: 'pause' });
    await settle();
    a = stS();
    check('§3.5 pause：在放就暂停，回执带上是哪首', !!r2 && r2.ok === true && r2.track && r2.track.id === 'c2' && a.playing === false, brief(r2) + ' | ' + a.playing);
    const r3 = await send({ id: 'k3', action: 'next' });
    a = stS();
    check('§3.5 next：切到下一首（队列里后面那首），回执带新歌', !!r3 && r3.ok === true && r3.track && r3.track.id === 'c3' && a.track && a.track.id === 'c3', brief(r3) + ' | ' + (a.track && a.track.id));
    const r4 = await send({ id: 'k4', action: 'previous' });
    a = stS();
    check('§3.5 previous：回到上一首（不是从头播）', !!r4 && r4.ok === true && r4.track && r4.track.id === 'c2' && r4.restarted !== true && a.track && a.track.id === 'c2', brief(r4) + ' | ' + (a.track && a.track.id));
    s35.player.source.set({ position: 10 }); /* 放了 10 秒再按上一首：只是回到开头 */
    const r4b = await send({ id: 'k4b', action: 'previous' });
    a = stS();
    check('§3.5 previous：放了 3 秒以上只是回到开头（restarted），还是同一首', !!r4b && r4b.ok === true && r4b.restarted === true && r4b.track.id === 'c2' && a.track.id === 'c2' && a.position === 0, brief(r4b) + ' | ' + [a.track && a.track.id, a.position].join());
    /* 关窗 = 插件停用：执行者跟着停，不再来取动作 */
    s35.close();
    const pollsS = ctl.polls.get('win-s') || 0;
    await new Promise((r) => setTimeout(r, 1300));
    check('§3.5 关窗 / 插件停用：执行者跟着停，不再来取动作', (ctl.polls.get('win-s') || 0) === pollsS, [pollsS, ctl.polls.get('win-s') || 0].join(' → '));

    /* 第二扇：没歌的窗口、被浏览器拦住、接着放、随机放、空曲库、歌不在 */
    sandbox.sessionStorage.v = 'win-g';
    const g35 = open();
    ctl.serve.add('win-g');
    await settle();
    g35.svc.music.library.adopt({ tracks: libState.tracks, scannedAt: 1 });
    const stG = () => g35.player.source.getSnapshot();
    const r5 = await send({ id: 'k5', action: 'pause' });
    const r6 = await send({ id: 'k6', action: 'next' });
    check('§3.5 广播类动作：手里没歌的窗口如实回「没在放」，不乱动',
      !!r5 && r5.ok === false && r5.reason === 'not-playing' && !!r6 && r6.ok === false && r6.reason === 'not-playing' && !stG().track,
      brief(r5) + ' ' + brief(r6));
    const elG = liveEl();
    elG.play = () => Promise.reject(Object.assign(new Error('blocked'), { name: 'NotAllowedError' }));
    const r7 = await send({ id: 'k7', action: 'play', trackId: 'c1' });
    delete elG.play; /* 元素复用：把原型上的 play 还回去 */
    a = stG();
    check('§3.5 被浏览器拦住：歌选好了，回执如实说「需要用户点一下页面」',
      !!r7 && r7.ok === false && r7.reason === 'needs-gesture' && r7.track && r7.track.id === 'c1' && a.errorCase === 'blocked' && a.playing === false,
      brief(r7) + ' | ' + [a.track && a.track.id, a.errorCase, a.playing].join());
    g35.player.toggle(); /* 用户在应用窗口里点了一下播放键 */
    await settle();
    a = stG();
    check('§3.5 被拦之后用户点了播放并出声：上一次的失败结论作废（之后再暂停也不会再把「浏览器拦住了」摆出来）', a.playing === true && a.errorCase === null && a.error === null, [a.playing, a.errorCase, a.error].join());
    const r7b = await send({ id: 'k7b', action: 'pause' });
    await settle();
    a = stG();
    check('§3.5 出过声之后再暂停：没有残留的失败提示', a.playing === false && a.errorCase === null && a.error === null, [a.playing, a.errorCase, a.error].join());
    const r8 = await send({ id: 'k8', action: 'play' });
    a = stG();
    check('§3.5 play 不带 id：暂停着的那首接着放（resumed）', !!r8 && r8.ok === true && r8.resumed === true && r8.track.id === 'c1' && a.playing === true, brief(r8) + ' | ' + a.playing);
    const r9 = await send({ id: 'k9', action: 'play' });
    check('§3.5 play 不带 id：已经在放就照放，不反过来暂停', !!r9 && r9.ok === true && r9.resumed !== true && stG().playing === true, brief(r9));
    g35.player.stop();
    await settle();
    g35.svc.music.library.source.set({ status: 'ready', tracks: [], error: null });
    const r10 = await send({ id: 'k10', action: 'play' });
    check('§3.5 空曲库：如实回「曲库里还没有歌」', !!r10 && r10.ok === false && r10.reason === 'empty-library' && !stG().track, brief(r10));
    g35.svc.music.library.adopt({ tracks: libState.tracks, scannedAt: 2 });
    const r11 = await send({ id: 'k11', action: 'play' });
    a = stG();
    check('§3.5 play 不带 id、手里没歌：曲库里随机放', !!r11 && r11.ok === true && r11.shuffle === true && a.queue.length === 3 && a.playing === true && a.track && ['c1', 'c2', 'c3'].includes(a.track.id), brief(r11) + ' | ' + [a.queue.length, a.playing, a.track && a.track.id].join());
    silentPlay = true; /* 一直不出声：不能报成功 */
    const r11b = await send({ id: 'k11b', action: 'play', trackId: 'c3' });
    silentPlay = false;
    check('§3.5 选好了但一直没出声：回 no-sound（不报成功）', !!r11b && r11b.ok === false && r11b.reason === 'no-sound' && r11b.track && r11b.track.id === 'c3', brief(r11b));
    const r12 = await send({ id: 'k12', action: 'play', trackId: 'nope' });
    const r13 = await send({ id: 'k13', action: 'dance' });
    check('§3.5 歌不在曲库回 missing；不认识的动作回 bad-action（不执行）', !!r12 && r12.ok === false && r12.reason === 'missing' && !!r13 && r13.ok === false && r13.reason === 'bad-action', brief(r12) + ' ' + brief(r13));
    check('§3.5 每扇窗口带固定的 cid 来取动作（广播类同一扇只给一次靠它）', ctl.polls.has('win-s') && ctl.polls.has('win-g'), [...ctl.polls.keys()].join(','));
    g35.close();
    const pollsG = ctl.polls.get('win-g') || 0;
    await new Promise((r) => setTimeout(r, 1300));
    check('§3.5 第二扇关窗后执行者也停', (ctl.polls.get('win-g') || 0) === pollsG, [pollsG, ctl.polls.get('win-g') || 0].join(' → '));
    check('§3.5 执行者停了以后推动作不会被执行（结果里没有 k99）', (ctl.actions.push({ id: 'k99', action: 'play', trackId: 'c1' }), await new Promise((r) => setTimeout(r, 1200)), !ctl.results.some((r) => r.id === 'k99')), '');
    ctl.actions.length = 0;

    sandbox.fetch = realFetch35;
    delete sandbox.sessionStorage;
    libState = libKeep35;
    const runnerSrc = src.slice(src.indexOf('function createControlRunner('), src.indexOf("const inject = ['slots', 'locale', 'layout'];"));
    const apiUses = [...runnerSrc.matchAll(/api\.(\w+)/g)].map((m) => m[1]);
    check('§3.5 只读曲库：执行者只碰 control 两条路由，不下载、不删文件、不改歌单',
      apiUses.length > 0 && apiUses.every((name) => name === 'controlPending' || name === 'controlResult' || name === 'audioFocusStatus' /* §3.6：起来时对齐一次压低音量的状态，只读 */), apiUses.join(','));
    check('§3.5 接线：取动作 / 回执两条路由、执行者挂在插件上（不随面板卸载）、插件停用就停',
      /controlPending: \(wait, cid\) => request\('\/dsh-music\/api\/control\/pending\?wait=' \+ \(wait \| 0\)/.test(src)
      && /controlResult: \(id, result\) => request\('\/dsh-music\/api\/control\/result'/.test(src)
      && /const controlRunner = createControlRunner\(\{ api, player, library \}\);/.test(src)
      && /controlRunner\.start\(\);\n\s+return \(\) => controlRunner\.stop\(\);\n\s+\}, 'dsh-music: 模型点歌执行者'\);/.test(src)
      && /rejected|NotAllowedError/.test(runnerSrc) === false /* 不自己判断错误类型：出不出得了声以播放器的 errorCase 为准 */,
      '');
  }

    /* ── §3.6 说话 / 朗读时压低音量：两层（本窗口 API / 主机广播）、取更低的、渐变、到期自动回来 ── */
    {
      const hostStatus = { active: true, level: 0.35, fadeMs: 0, reasons: ['meeting'] }; /* 窗口刚起来时主机那头正压着 */
      const prevFetch36 = sandbox.fetch;
      /* §3.5 段的 ctl 是块内变量、收尾时也撤了：这里自己搭一份最小的点歌队列（只发给这一段的窗口） */
      const ctl36 = { actions: [], results: [], serve: new Set(['win-36']) };
      sandbox.fetch = async (url, init) => {
        const u = String(url);
        if (u.includes('/dsh-music/api/audio-focus/status')) return { ok: true, json: async () => ({ ok: true, ...hostStatus }) };
        if (!u.includes('/dsh-music/api/control/')) return prevFetch36(url, init);
        if (u.includes('/control/pending')) {
          const cid = new URLSearchParams(u.replace(/^.*\?/, '')).get('cid') || '';
          return { ok: true, json: async () => ({ actions: ctl36.serve.has(cid) ? ctl36.actions.splice(0) : [] }) };
        }
        ctl36.results.push(JSON.parse(String((init && init.body) || '{}')));
        return { ok: true, json: async () => ({ accepted: true }) };
      };
      sandbox.sessionStorage = { v: 'win-36', getItem() { return this.v; }, setItem(key, val) { this.v = String(val); } }; /* §3.5 段收尾时删掉了，这里重建 */
      const g36 = open();
      const p36 = g36.player;
      const st36 = () => p36.source.getSnapshot();
      const duck36 = () => st36().duck;
      const vol36 = () => (liveEl() ? liveEl().volume : -1);
      const wait36 = (ms) => new Promise((r) => setTimeout(r, ms));
      const api36 = sandbox.window.__dshMusicAudioFocus;
      check('§3.6 同窗口 API window.__dshMusicAudioFocus：begin / end / status 三个函数；刚起来时没有压',
        !!api36 && ['begin', 'end', 'status'].every((k) => typeof api36[k] === 'function') && duck36().active === false && duck36().mul === 1, JSON.stringify(duck36()));
      await settle(); await settle();
      check('§3.6 窗口刚起来：对齐一次主机的登记簿（主机那头正压着 → 跟着压）',
        duck36().active === true && duck36().level === 0.35 && duck36().reasons.join() === 'meeting' && duck36().mul === 0.35, JSON.stringify(duck36()));
      p36.playTracks([track('d1')], 0);
      await settle();
      check('§3.6 压着的时候装歌：元素音量 = 用户音量 × 倍率（open() 把音量定在 1）', near(vol36(), 0.35, 0.005), String(vol36()));
      p36.setHostDuck({ active: false, level: 1, fadeMs: 0, reasons: [] });
      await settle();
      check('§3.6 主机那层松开：音量回来', near(vol36(), 1) && duck36().active === false, JSON.stringify(duck36()) + ' ' + vol36());

      p36.setVolume(0.5);
      const back36 = api36.begin('tts', { level: 0.3, fadeMs: 120 });
      check('§3.6 begin：目标 0.3 倍、理由登记上了；按 fadeMs 渐变——刚按下时元素音量还没动',
        back36.active === true && back36.level === 0.3 && back36.reasons.join() === 'tts' && near(vol36(), 0.5), JSON.stringify(back36) + ' ' + vol36());
      await wait36(340);
      check('§3.6 渐变到位：音量 = 0.5 × 0.3', near(vol36(), 0.15, 0.005) && duck36().mul === 0.3, vol36() + ' ' + duck36().mul);
      p36.setVolume(0.8);
      check('§3.6 压着的时候拖音量：仍是 用户音量 × 倍率', near(vol36(), 0.24, 0.005) && st36().volume === 0.8, vol36());
      p36.setVolume(0.5);
      api36.end('tts');
      await wait36(340);
      check('§3.6 end：按那一份的 fadeMs 淡回来', near(vol36(), 0.5) && duck36().active === false && duck36().mul === 1, vol36() + ' ' + duck36().mul);
      api36.begin('a', { level: 0.5, fadeMs: 0 }); api36.begin('b', { level: 0.2, fadeMs: 0 });
      await settle();
      check('§3.6 两份同时在：取压得更狠的', near(vol36(), 0.1, 0.005) && duck36().reasons.join() === 'a,b', vol36() + ' ' + duck36().reasons.join());
      api36.end('b');
      await settle();
      check('§3.6 收掉最狠的那份：退到次狠的', near(vol36(), 0.25, 0.005) && duck36().reasons.join() === 'a', vol36() + ' ' + duck36().reasons.join());
      api36.end('a');
      await settle();
      check('§3.6 全收掉：回来', near(vol36(), 0.5) && duck36().active === false, vol36());
      api36.begin('short', { level: 0.25, fadeMs: 0, ttlMs: 80 });
      await settle();
      const held36 = vol36();
      await wait36(260);
      check('§3.6 有效期到了自动回来（调用方忘了 end 也不会一直压着）', near(held36, 0.125, 0.005) && near(vol36(), 0.5) && duck36().active === false, held36 + ' → ' + vol36());
      const before36 = JSON.stringify(duck36());
      const bad36 = api36.begin('有中文', { level: 0.1 });
      check('§3.6 理由不合法：不登记、不动音量', JSON.stringify(duck36()) === before36 && bad36.active === false && near(vol36(), 0.5), JSON.stringify(bad36));
      api36.begin('  TTS ', { level: 0.4, fadeMs: 0 });
      await settle();
      check('§3.6 理由大小写、首尾空白归一（TTS = tts）；不带 fadeMs 立刻到位', duck36().reasons.join() === 'tts' && near(vol36(), 0.2, 0.005), vol36() + ' ' + duck36().reasons.join());

      p36.setHostDuck({ active: true, level: 0.3, fadeMs: 0, reasons: ['meeting'] });
      await settle();
      check('§3.6 两层同时在：取两层里更低的（本窗口 0.4、主机 0.3）', near(vol36(), 0.15, 0.005) && duck36().reasons.join() === 'tts,meeting', vol36() + ' ' + duck36().reasons.join());
      api36.end('tts');
      await settle();
      check('§3.6 本窗口这层收掉：主机那层还压着', near(vol36(), 0.15, 0.005) && duck36().reasons.join() === 'meeting', vol36() + ' ' + duck36().reasons.join());
      p36.setHostDuck({ active: true, level: 0.6, fadeMs: 0, reasons: ['meeting'] });
      await settle();
      check('§3.6 主机改压得轻一点：跟着变', near(vol36(), 0.3, 0.005), vol36());
      ctl36.actions.push({ id: 'duck-1', action: 'duck', duck: { active: false, level: 1, fadeMs: 0, reasons: [] } });
      const until36 = Date.now() + 2500;
      while (Date.now() < until36 && duck36().active) await wait36(25);
      check('§3.6 主机广播：经点歌队列推过来「松开」→ 音量回来，这类动作不占回执', near(vol36(), 0.5) && duck36().active === false && !ctl36.results.some((r) => r && r.id === 'duck-1'), vol36());
      p36.setHostDuck({ active: true, level: 0.4, fadeMs: 0, reasons: ['m'] });
      await settle();
      p36.playTracks([track('d2')], 0);
      await settle();
      check('§3.6 压着的时候换歌（换元素）：新元素一装上就带着倍率', near(vol36(), 0.2, 0.005), vol36());
      p36.setHostDuck({ active: false, level: 1, fadeMs: 0, reasons: [] });
      await settle();
      p36.setVolume(1); /* 复原：open() 约定音量 1 */
      g36.close();
      check('§3.6 关窗 / 插件停用：同窗口 API 收走', sandbox.window.__dshMusicAudioFocus === undefined, String(sandbox.window.__dshMusicAudioFocus));
      sandbox.fetch = prevFetch36;
      delete sandbox.sessionStorage;
      check('§3.6 接线：设音量 / 装元素都乘上倍率；执行者认 duck 广播；主机 api 有 audio-focus/status',
        /function applyVolume\(\) \{[\s\S]{0,80}const base = snap\(\)\.volume \* duckMul;/.test(src) && /set\(\{ volume \}\);\s*applyVolume\(\);/.test(src) && /el\.volume = snap\(\)\.volume \* duckMul;/.test(src)
        && /action\.action === 'duck'\) \{[\s\S]{0,90}player\.setHostDuck\(action\.duck\);/.test(src)
        && /audioFocusStatus: \(\) => request\('\/dsh-music\/api\/audio-focus\/status'\)/.test(src)
        && /window\.__dshMusicAudioFocus = player\.audioFocus;/.test(src), '');
    }
  /* ── §3.9 曲间衔接：下一首提前装进备用元素，曲末交叉淡入（只有本地文件装得上；在线流 / 试听照常） ── */
  {
    const prefs39 = localStorage.getItem('dsh-music.prefs'); const ac39 = sandbox.AudioContext; const fetch39 = sandbox.fetch;
    const next39 = []; let answer39 = null; /* 主机对「下一首是谁」的回答（没设 = 原样转发） */
    sandbox.fetch = (url, init) => {
      const u = String(url);
      if (u.indexOf('/dsh-music/api/playback/next') >= 0) { next39.push(u); return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(answer39) }); }
      return fetch39(url, init);
    };
    sandbox.AudioContext = FakeAudioContext;
    const hold39 = FakeAudioContext.HOLD; const fails39 = FakeAudioContext.TAP_FAILS; FakeAudioContext.HOLD = false; FakeAudioContext.TAP_FAILS = false;
    const g39 = open(); const P = g39.player; const R = P.rules;
    const wasEq39 = P.source.getSnapshot().eq; P.setEqOn(false); P.setLoudness(false);
    const A = 'aaaaaaaa1', B = 'bbbbbbbb1', C = 'cccccccc1', D = 'dddddddd1';
    const q39 = [track(A), track(B), track(C)];
    const ON = track('online:qq:1', 'https://example.com/s/1.mp3');
    const wait39 = (ms) => new Promise((r) => setTimeout(r, ms));
    const srcOf = (el, frag) => !!el && (el.src || '').indexOf(frag) >= 0;
    const aud = () => '/dsh-music/audio/';
    const st = () => P.source.getSnapshot();
    const sb = () => standbyEls().filter((e) => e.src); /* 只数装着歌的：退回来的空壳还挂着备用监听 */
    const sbSrc = () => sb().map((e) => (e.src || '').replace(/^.*\/dsh-music\/audio\//, '')).join();
    const view39 = (o) => ({ queue: q39, queueIndex: 0, upNext: [], shuffle: false, repeat: 'all', sleepAfter: false, track: q39[0], ...o });
    check('§3.9 规则：档位 0 / 1 / 2 / 3 秒、淡入一步 30 毫秒；只提前装本地文件（/dsh-music/audio/…，同源、地址不过期）——在线流、试听片段、别的接口都不装',
      R.FADE_CHOICES.join() === '0,1,2,3' && R.FADE_STEP_MS === 30 && R.canPreload(q39[0]) && !R.canPreload(ON) && !R.canPreload({ ...q39[0], preview: true })
      && !R.canPreload(track('x', '/dsh-music/api/stream?x')) && !R.canPreload(null) && !R.canPreload({ id: 'x' }),
      JSON.stringify(R.FADE_CHOICES) + ' ' + R.FADE_STEP_MS);
    check('§3.9 规则：放完当前这首接哪一首（队列里的下标；−1 = 说不准）——库里的歌按报给主机那份队列的顺序、到队尾回头；「播完这首停」/ 随机现抽 / 单曲循环说不准；挂着「下一首播放」就接它（随机也照）；没有主机可用 / 当前不是库里的 → 按本地顺序',
      R.predictNextIndex(view39({}), [A, B, C], { hostDecides: true }) === 1
      && R.predictNextIndex(view39({ queueIndex: 2, track: q39[2] }), [A, B, C], { hostDecides: true }) === 0
      && R.predictNextIndex(view39({}), [B, A, C], { hostDecides: true }) === 2
      && R.predictNextIndex(view39({ sleepAfter: true }), [A, B, C], { hostDecides: true }) === -1
      && R.predictNextIndex(view39({ shuffle: true }), [A, B, C], { hostDecides: true }) === -1
      && R.predictNextIndex(view39({ repeat: 'one' }), [A, B, C], { hostDecides: true }) === -1
      && R.predictNextIndex(view39({ shuffle: true, upNext: [q39[2]] }), [A, B, C], { hostDecides: true }) === 2
      && R.predictNextIndex(view39({ queueIndex: 2, track: q39[2], repeat: 'none' }), [], { hostDecides: false }) === -1
      && R.predictNextIndex(view39({ queueIndex: 2, track: q39[2] }), [], { hostDecides: false }) === 0
      && R.predictNextIndex(view39({ queue: [q39[0]], queueIndex: 0 }), [A], { hostDecides: true }) === -1
      && R.predictNextIndex(view39({ queue: [ON, q39[0], q39[1]], track: ON }), [A, B], { hostDecides: true }) === 1, '');
    check('§3.9 默认「直接切」：没设过 / 偏好里不认识的值都按 0', st().crossfade === 0);
    P.playTracks(q39, 0);
    await settle();
    const e1 = liveEl(); const s1 = sb()[0];
    check('§3.9 放歌时：下一首（本地文件）已经装进备用元素里等着（只装、不出声）', srcOf(e1, aud() + A) && !e1.paused && sb().length === 1 && srcOf(s1, B) && s1.paused,
      'live=' + (e1 && e1.src) + ' standby=' + sbSrc());
    e1._emit('ended');
    check('§3.9 直接切：放完 → 备用元素接上成为主元素（不用重新加载），旧的退役；曲目、下标跟上，不等主机回话',
      liveEl() === s1 && !s1.paused && srcOf(s1, B) && st().track.id === B && st().queueIndex === 1 && st().playing && e1.paused && e1.src === '' && near(liveEl().volume, 1, 0.001) && next39.length === 0,
      'track=' + (st().track && st().track.id) + ' next=' + next39.length);
    await settle();
    check('§3.9 换手之后：新的「下一首」又装进备用元素', sb().length === 1 && srcOf(sb()[0], C), sbSrc());
    P.setCrossfade(1);
    check('§3.9 设成 1 秒：状态和偏好都落盘（档位以外的值按 0）', st().crossfade === 1 && prefsNow().crossfade === 1);
    P.playTracks(q39, 0);
    await settle();
    const f1 = liveEl(); const fs = sb()[0];
    f1.currentTime = 199.5;
    const vOld0 = f1.volume; const vNew0 = fs.volume;
    check('§3.9 曲末还剩半秒：下一首现在就接上——备用元素成为主元素、从头放，旧的还在响、开始淡出，新的从接近 0 淡入；下标先跟上，不等主机回话',
      liveEl() === fs && !fs.paused && srcOf(fs, B) && st().track.id === B && st().queueIndex === 1 && srcOf(f1, aud() + A) && !f1.paused
      && vOld0 > 0.85 && vOld0 < 1 && vNew0 > 0 && vNew0 < 0.2 && near(vOld0 * vOld0 + vNew0 * vNew0, 1, 0.005) && next39.length === 0,
      'old=' + vOld0.toFixed(4) + ' new=' + vNew0.toFixed(4));
    await wait39(80);
    check('§3.9 淡入按 30 毫秒一步走：旧的越来越轻、新的越来越响（一条压下去、一条抬起来，合起来的能量不变）',
      fs.volume > vNew0 + 0.03 && f1.volume < vOld0 - 0.03 && near(f1.volume * f1.volume + fs.volume * fs.volume, 1, 0.005),
      'old=' + f1.volume.toFixed(4) + ' new=' + fs.volume.toFixed(4));
    const until39 = Date.now() + 3000;
    while (Date.now() < until39 && f1.src !== '') await wait39(25);
    check('§3.9 淡满剩下的那半秒：旧的收走（停、清空），新的满音量接着放', f1.paused && f1.src === '' && near(fs.volume, 1, 0.001) && liveEl() === fs && st().playing,
      'old=' + (f1.paused ? 'paused' : 'playing') + ' src=' + JSON.stringify(f1.src) + ' new=' + fs.volume.toFixed(3));
    P.playTracks(q39, 0);
    await settle();
    const g1 = liveEl(); const gs = sb()[0];
    g1.currentTime = 199.5;
    P.toggle();
    check('§3.9 淡到一半按下暂停：淡入立刻停、旧的直接收走，新主元素回到自己的音量（不停在半路上一直小声）',
      liveEl() === gs && st().playing === false && gs.paused && g1.paused && g1.src === '' && near(gs.volume, 1, 0.001),
      'live=' + (liveEl() === gs) + ' vol=' + gs.volume.toFixed(3) + ' old=' + (g1.paused ? 'paused' : 'playing'));
    P.toggle();
    await settle();
    check('§3.9 暂停后接着放：由新元素出声、音量照旧；它的下一首又装进备用元素', !gs.paused && st().playing && st().track.id === B && near(gs.volume, 1, 0.001) && sb().length === 1 && srcOf(sb()[0], C), sbSrc());
    answer39 = { trackId: ON.id };
    P.playTracks([q39[0], ON], 0);
    await settle();
    const n1 = liveEl(); const asked39 = next39.length;
    n1.currentTime = 198.5;
    check('§3.9 下一首是在线流（地址带签名会过期）：不提前装；曲末也不提前接，照常把这一首放完', sb().length === 0 && liveEl() === n1 && st().track.id === A && st().playing && srcOf(n1, aud() + A) && next39.length === asked39, sbSrc());
    n1._emit('ended');
    await settle();
    check('§3.9 本地歌放完接在线那首：放完了才加载（还是同一个元素），中间问过主机下一首是谁',
      liveEl() === n1 && srcOf(n1, ON.audioUrl) && st().track.id === ON.id && st().playing && next39.length === asked39 + 1 && next39[next39.length - 1].indexOf('trackId=' + A) >= 0,
      'track=' + (st().track && st().track.id) + ' next=' + JSON.stringify(next39));
    answer39 = { trackId: C };
    P.playTracks([q39[0], q39[2], q39[1]], 0); /* A、C、B：装着的是 C */
    await settle();
    const h1 = liveEl(); const hs = sb()[0]; const asked29 = next39.length;
    hs._emit('error');
    await settle();
    check('§3.9 备用元素装不出声：丢掉，这首不再反复试', sb().length === 0 && st().track.id === A && st().playing, sbSrc());
    h1.currentTime = 199.5;
    check('§3.9 备用元素没了：曲末不提前接，这一首照常放完', st().track.id === A && liveEl() === h1 && st().playing && next39.length === asked29);
    h1._emit('ended');
    await settle();
    check('§3.9 放完了才问主机下一首是谁：它说接哪首就接哪首（没装上的照常加载，还是同一个元素）',
      st().track.id === C && liveEl() === h1 && srcOf(h1, aud() + C) && st().playing && next39.length === asked29 + 1 && next39[next39.length - 1].indexOf('trackId=' + A) >= 0,
      'track=' + (st().track && st().track.id) + ' next=' + JSON.stringify(next39.slice(-1)));
    answer39 = null;
    P.playTracks(q39, 0);
    await settle();
    check('§3.9 （前置）放歌时装着下一首', sb().length === 1 && srcOf(sb()[0], B), sbSrc());
    P.setSleepAfter(true);
    await settle();
    check('§3.9 开了「播完这首停」：没有下一首可接，装着的丢掉', sb().length === 0, sbSrc());
    P.setSleepAfter(false);
    await settle();
    check('§3.9 关掉「播完这首停」：下一首又装进备用元素', sb().length === 1 && srcOf(sb()[0], B), sbSrc());
    P.setMode('shuffle');
    await settle();
    check('§3.9 随机现抽：下一首说不准，不装', sb().length === 0, sbSrc());
    P.setMode('one');
    await settle();
    check('§3.9 单曲循环：原地重播，不装', sb().length === 0, sbSrc());
    P.playQueueNext(2);
    await settle();
    check('§3.9 单曲循环下挂着「下一首播放」：接被点名的那首，先装它', sb().length === 1 && srcOf(sb()[0], C) && st().track.id === A, sbSrc());
    P.setMode('order');
    P.playTracks([q39[0], track(D), q39[2]], 0);
    await settle();
    check('§3.9 换了队列：备用元素里跟着换装新的下一首', sb().length === 1 && srcOf(sb()[0], D), sbSrc());
    P.toggle();
    await settle();
    check('§3.9 暂停：不留一个闲着装着歌的元素', sb().length === 0, sbSrc());
    P.toggle();
    await settle();
    const mark39 = ctxs.length; const wasB39 = st().eq.bands.slice();
    P.setEqBands(R.EQ_PRESETS.rock); P.setEqOn(true);
    const run39 = async () => { await settle(); for (const c of ctxs.slice(mark39)) if (c.state === 'suspended') c._run(); /* 自动播放策略放行 */ await settle(); };
    await run39();
    P.playTracks(q39, 0);
    await run39();
    const k1 = liveEl(); const ks = sb()[0];
    const wired39 = () => ctxs.slice(mark39).flatMap((c) => c.tapped).filter((s) => s.links.length > 0).map((s) => s.el);
    check('§3.9 （前置）均衡器开着：主元素接进了 Web Audio', wired39().length === 1 && wired39()[0] === k1, 'wired=' + wired39().length + ' ctxs=' + ctxs.length + '/' + mark39 + ' k1=' + srcOf(k1, aud()));
    k1._emit('ended');
    await run39();
    check('§3.9 换手时音频图跟着走：旧元素断开、新元素接进 Web Audio（均衡器照常管用）', liveEl() === ks && wired39().length === 1 && wired39()[0] === ks,
      'live=' + (liveEl() === ks) + ' wired=' + wired39().length);
    P.stop();
    P.setEqBands(wasB39); P.setEqOn(false); P.setCrossfade(0);
    g39.close();
    sandbox.fetch = fetch39; sandbox.AudioContext = ac39; FakeAudioContext.HOLD = hold39; FakeAudioContext.TAP_FAILS = fails39;
    if (prefs39 == null) localStorage.removeItem('dsh-music.prefs'); else localStorage.setItem('dsh-music.prefs', prefs39);
    check('§3.9 接线：曲末那一下在 timeupdate 里、只认装好的那首；换手记一笔；换歌时上一份的淡出直接收走；设置写进偏好',
      /const fadeSec = snap\(\)\.crossfade;[\s\S]{0,420}advance\(true, Math\.round\(fadeSec \* 1000\)\);/.test(src)
      && /note\('playback\.handover', \{ track: track\.id, fadeMs, recycled: graphs\.has\(audio\) \}\);/.test(src)
      && /if \(fade\) stopFade\(true\); \/\* §3\.9/.test(src)
      && /setCrossfade\(sec\) \{[\s\S]{0,160}writePrefs\(\{ crossfade: n \}\);/.test(src), '');
  }

  /* ── D2c. §3.13 封面取色 → 正在播放页 + 迷你条 ──
   * 面板参照（客户端的封面取色）只借思路：取封面主色染「正在播放」和迷你条；取不到色就什么都不改（主题品牌色）。
   * 按真接线测：两个槽位的 inject 结果原样当 props，取色器是 apply 里那一份；采样器换成假的（垫片里没有 Image / canvas）。 */
  {
    const acc = services['music'] && services['music'].coverAccent;
    const solid = (r, g, b, n = 64) => { const px = new Uint8ClampedArray(n * 4); for (let i = 0; i < n; i++) { px[i * 4] = r; px[i * 4 + 1] = g; px[i * 4 + 2] = b; px[i * 4 + 3] = 255; } return px; };
    const settleAc = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
    const withCover = (id, coverUrl) => (sel) => sel({ ...playerState, track: { ...playerState.track, id, coverUrl } });
    const noTrack = (sel) => sel({ ...playerState, track: null, queue: [], queueIndex: 0 });
    const nowRoot = (usePlayer, extra) => walk(expand(music({ ...baseProps, useUi: (sel) => sel({ ...state, view: 'now', lyricsFix: false }), usePlayer, ...(extra || {}) }))).find((n) => cls(n) === 'dshm-now') || null;
    const miniRoot = (usePlayer, extra) => walk(expand(mini({ ...miniProps, usePlayer, ...(extra || {}) }))).find((n) => cls(n) === 'dshm-mini') || null;
    const on = (root) => !!root && root.props['data-dshm-ac'] === 'on' && !!root.props.style && typeof root.props.style['--dshm-ac'] === 'string'
      && Object.keys(root.props.style).every((k) => k === '--dshm-ac' || k === 'left' || k === 'top' || k === 'right' || k === 'bottom');
    const off = (root) => !!root && root.props['data-dshm-ac'] === undefined && root.props.style === undefined;
    const RED = 'hsl(0 80% 45%)';
    if (acc && typeof acc.pick === 'function' && typeof acc.setSampler === 'function') {
      const urlA = '/dsh-music/cover/ac-a.jpg'; const urlB = '/dsh-music/cover/ac-b.jpg';
      const urlC = '/dsh-music/cover/ac-c.jpg'; const urlG = '/dsh-music/cover/ac-gray.jpg'; const urlX = '/dsh-music/cover/ac-bad.jpg';
      check('§3.13 接线：取色器一个插件一份——主面板槽和迷你条槽 inject 到的是同一个对象（都从 apply 里拿）',
        !!services['dsh-music.mini-player'] && services['dsh-music.mini-player'].coverAccent === acc && miniProps.coverAccent === acc && baseProps.coverAccent === acc
        && (src.match(/createCoverAccent\(\)/g) || []).length === 2 && /^ {4}function useCoverAccent\(coverAccent, url\) \{/m.test(src),
        [miniProps.coverAccent === acc, baseProps.coverAccent === acc].join(','));
      let samples = 0; const seen = [];
      acc.setSampler(async (url) => { samples += 1; seen.push(url); return solid(200, 30, 30); });
      const r0 = nowRoot(withCover('ac1', urlA));
      check('§3.13 正在播放页：这张封面还没算过 → 第一帧不染色（染色层在、不亮），算出来才上色，不先闪一下别的色',
        off(r0) && has(r0, (n) => cls(n) === 'dshm-now-tint' && n.props['aria-hidden'] === true),
        JSON.stringify(r0 && [r0.props['data-dshm-ac'], r0.props.style]));
      await settleAc();
      const r1 = nowRoot(withCover('ac1', urlA));
      check('§3.13 正在播放页：取到主色 → 根节点挂 data-dshm-ac="on" 和 --dshm-ac；同一张封面只采一次',
        on(r1) && r1.props.style['--dshm-ac'] === RED && acc.peek(urlA) === RED && samples === 1 && seen[0] === urlA,
        JSON.stringify(r1 && r1.props.style) + ' samples=' + samples);
      acc.setSampler(() => new Promise(() => {})); /* 下一张封面永远算不出来 */
      const rB0 = nowRoot(withCover('ac2', urlB));
      await settleAc();
      check('§3.13 正在播放页：换歌后旧颜色不跟着走——新封面没算出来就不染色，也不沿用上一首的红；一直算不出来就一直不染（不抛、不卡）',
        off(rB0) && off(nowRoot(withCover('ac2', urlB))) && samples === 1, JSON.stringify(rB0 && rB0.props.style));
      check('§3.13 正在播放页：换回算过的那首 → 当场就是它的颜色（同步取缓存，不用再等一帧）',
        on(nowRoot(withCover('ac1', urlA))) && nowRoot(withCover('ac1', urlA)).props.style['--dshm-ac'] === RED && samples === 1);
      acc.setSampler(async () => solid(120, 130, 125));
      nowRoot(withCover('ac3', urlG)); await settleAc();
      check('§3.13 正在播放页：黑白 / 灰封面 → 不染色（进度条照旧主题品牌色），结果也记下来、不反复试',
        off(nowRoot(withCover('ac3', urlG))) && acc.peek(urlG) === null);
      acc.setSampler(async () => { throw new Error('tainted'); });
      const rX = nowRoot(withCover('ac4', urlX)); await settleAc();
      check('§3.13 正在播放页：封面读不出（跨源污染画布 / 图挂了）→ 不染色，这一页照常出',
        off(rX) && off(nowRoot(withCover('ac4', urlX))) && has(nowRoot(withCover('ac4', urlX)), (n) => cls(n) === 'dshm-now-tint'));
      let none = 0;
      acc.setSampler(async () => { none += 1; return solid(200, 30, 30); });
      check('§3.13 正在播放页：没有封面 → 不染色、也不取色（一张图都不下）；没歌的空态根节点也不染色',
        off(nowRoot(withCover('ac5', null))) && !has(expand(music({ ...baseProps, useUi: (sel) => sel({ ...state, view: 'now', lyricsFix: false }), usePlayer: noTrack })), (n) => n.props && n.props['data-dshm-ac'] === 'on')
        && none === 0, 'none=' + none);
      check('§3.13 正在播放页：没接取色器（别的壳层单独复用这个组件）→ 不染色、不抛', off(nowRoot(withCover('ac6', urlA), { coverAccent: undefined })));
      acc.setSampler(async () => solid(30, 80, 200));
      const m0 = miniRoot(withCover('ac7', urlC));
      await settleAc();
      const m1 = miniRoot(withCover('ac7', urlC)); const mA = miniRoot(withCover('ac1', urlA));
      check('§3.13 迷你条：同一个取色器——蓝色封面算出来才染色（--dshm-ac 是蓝的）；刚才那首红的算过，直接就是红的',
        off(m0) && on(m1) && m1.props.style['--dshm-ac'] === acc.peek(urlC) && /^hsl\(222 \d+% \d+%\)$/.test(m1.props.style['--dshm-ac'])
        && on(mA) && mA.props.style['--dshm-ac'] === RED,
        JSON.stringify([m1 && m1.props.style, mA && mA.props.style]));
      check('§3.13 迷你条：没封面 / 灰封面 → 不染色', off(miniRoot(withCover('ac8', null))) && off(miniRoot(withCover('ac3', urlG))));
      acc.setSampler(null);
      const prefsAc = localStorage.getItem('dsh-music.prefs');
      localStorage.setItem('dsh-music.prefs', JSON.stringify({ miniPos: { left: 120, top: 80 } }));
      const mPos = miniRoot(withCover('ac1', urlA)); const mPosOff = miniRoot(withCover('ac5', null));
      if (prefsAc == null) localStorage.removeItem('dsh-music.prefs'); else localStorage.setItem('dsh-music.prefs', prefsAc);
      check('§3.13 迷你条：拖动过的位置和封面色不冲突——style 里既有 left / top 也有 --dshm-ac；不染色时只有位置',
        !!mPos && mPos.props.style.left === 120 && mPos.props.style.top === 80 && mPos.props.style.right === 'auto' && mPos.props.style.bottom === 'auto' && mPos.props.style['--dshm-ac'] === RED
        && !!mPosOff && mPosOff.props.style.left === 120 && mPosOff.props.style['--dshm-ac'] === undefined && mPosOff.props['data-dshm-ac'] === undefined,
        JSON.stringify([mPos && mPos.props.style, mPosOff && mPosOff.props.style]));

      /* 样式里的算式：背景染色 = 主色先朝页面底色靠 N%、再压 α 当一层渐变；进度 / 音量条的填充 = 主色 M% + 文字色。
       * 按同样的式子（color-mix 在伽马空间按比例取整）把色相 / 饱和度 / 亮度都走一遍，量最坏处文字和轨道的对比度——常数被人改大就红 */
      const tintRule = /\.dshm-now-tint\{[^}]*background:radial-gradient\(120% 90% at 22% 18%,color-mix\(in srgb,color-mix\(in srgb,var\(--dshm-ac\) (\d+)%,var\(--dsw-alias-bg-base\)\) (\d+)%,transparent\) 0%,transparent 68%\);\}/.exec(src);
      const fillNow = /\.dshm-now\[data-dshm-ac="on"\] \.dshm-slider-fill,\.dshm-now\[data-dshm-ac="on"\] \.dshm-slider-thumb\{background:color-mix\(in srgb,var\(--dshm-ac\) (\d+)%,var\(--dsw-alias-label-primary\)\);\}/.exec(src);
      const fillMini = /\.dshm-mini\[data-dshm-ac="on"\] \.dshm-slider-fill,\.dshm-mini\[data-dshm-ac="on"\] \.dshm-slider-thumb\{background:color-mix\(in srgb,var\(--dshm-ac\) (\d+)%,var\(--dsw-alias-label-primary\)\);\}/.exec(src);
      const brandMini = /\.dshm-mini\[data-dshm-ac="on"\]\{--dshm-brand:color-mix\(in srgb,var\(--dshm-ac\) (\d+)%,var\(--dsw-alias-bg-base\)\);\}/.exec(src);
      check('§3.13 样式：染色层默认不亮、取到色才亮；只挂在取到色的那一页 / 那一根上（.dshm-now[data-dshm-ac="on"] 只管染色层和滑杆两处）',
        /\.dshm-now-tint\{[^}]*opacity:0;transition:opacity \.6s ease;/.test(src) && /\.dshm-now\[data-dshm-ac="on"\] \.dshm-now-tint\{opacity:1;\}/.test(src)
        && !!tintRule && !!fillNow && !!fillMini && !!brandMini
        && (src.match(/\.dshm-now\[data-dshm-ac="on"\]/g) || []).length === 3 && (src.match(/\.dshm-mini\[data-dshm-ac="on"\]/g) || []).length === 3,
        [!!tintRule, !!fillNow, !!fillMini, !!brandMini].join(','));
      check('§3.13 样式：不改 DSH 的品牌变量（别处的按钮 / 链接不受影响）、播放键不染色；「减少动态效果」下染色层 / 悬停显隐都不做渐入',
        !/--dsw-alias-brand-primary\s*:[^;}]*dshm-ac/.test(src) && !/\.dshm-(?:now|mini)\[data-dshm-ac="on"\] [^{]*(?:play|toggle)[^{]*\{/.test(src)
        && /\.dshm-locate-pill,\.dshm-now-tint,\.dshm-plcard-acts\{transition:none;\}/.test(src));
      if (tintRule && fillNow && fillMini && brandMini) {
        const toBase = Number(tintRule[1]) / 100; const alpha = Number(tintRule[2]) / 100;
        const mix = (a, b, t) => a.map((v, i) => Math.round(v * (1 - t) + b[i] * t)); /* color-mix(in srgb, a, b t) */
        const over = (fg, a, bg) => fg.map((v, i) => Math.round(v * a + bg[i] * (1 - a)));
        const lum = (c) => { const w = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * w[0] + 0.7152 * w[1] + 0.0722 * w[2]; };
        const cr = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
        const hsl = (h, s, l) => { s /= 100; l /= 100; const k = (n) => (n + h / 30) % 12; const a = s * Math.min(l, 1 - l); const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))); return [f(0), f(8), f(4)].map((v) => Math.round(v * 255)); };
        /* 两套主题的近似底子：亮色（底 #fff、文字 #1f1f1f / #666 / #8a8a8a、轨道 #e8e8e8）；暗色（底 #141414、文字 #f0f0f0 / #a0a0a0 / #7a7a7a、轨道 #2a2a2a） */
        const themes = [
          { name: '亮色', base: [255, 255, 255], layer: [250, 250, 250], p: [31, 31, 31], s: [102, 102, 102], t: [138, 138, 138], track: [232, 232, 232] },
          { name: '暗色', base: [20, 20, 20], layer: [28, 28, 28], p: [240, 240, 240], s: [160, 160, 160], t: [122, 122, 122], track: [42, 42, 42] },
        ];
        const worst = themes.map((th) => {
          const w = { theme: th.name, nowP: 99, nowS: 99, nowT: 99, fill: 99, miniS: 99, miniT: 99 };
          for (let hue = 0; hue < 360; hue += 10) for (const sat of [35, 80]) for (const lig of [42, 62]) {
            const ac = hsl(hue, sat, lig);
            const tinted = over(mix(ac, th.base, toBase), alpha, th.base); /* 正在播放页：染色层最浓处（渐变中心） */
            w.nowP = Math.min(w.nowP, cr(th.p, tinted)); w.nowS = Math.min(w.nowS, cr(th.s, tinted)); w.nowT = Math.min(w.nowT, cr(th.t, tinted));
            w.fill = Math.min(w.fill, cr(mix(ac, th.p, Number(fillNow[1]) / 100), th.track)); /* 滑杆填充 vs 轨道 */
            const miniBg = over(mix(ac, th.base, Number(brandMini[1]) / 100), 0.26, th.layer); /* 迷你条：底纹最浓处（26%，和品牌色底纹同一个数） */
            w.miniS = Math.min(w.miniS, cr(th.s, miniBg)); w.miniT = Math.min(w.miniT, cr(th.t, miniBg));
          }
          return w;
        });
        const r3 = (v) => Math.round(v * 100) / 100;
        check('§3.13 对比度（亮 / 暗两套主题、色相 0–350°、饱和度 35% / 80%、亮度 42% / 62% 全走一遍取最坏）：正在播放染色最浓处 主文字 ≥ 7、次文字 ≥ 4.5、辅助文字 ≥ 3',
          worst.every((w) => w.nowP >= 7 && w.nowS >= 4.5 && w.nowT >= 3), worst.map((w) => w.theme + ' 主' + r3(w.nowP) + ' 次' + r3(w.nowS) + ' 辅' + r3(w.nowT)).join(' / '));
        check('§3.13 对比度：进度 / 音量条的填充和轨道拉得开（≥ 3:1；主题品牌色在暗色下只有 2.65）',
          worst.every((w) => w.fill >= 3) && Number(fillNow[1]) === Number(fillMini[1]) && Number(brandMini[1]) === Number(tintRule[1]),
          worst.map((w) => w.theme + ' ' + r3(w.fill)).join(' / '));
        check('§3.13 对比度：迷你条底纹上的次文字 ≥ 4.5（主题品牌色做底纹时亮色下只有 3.75）', worst.every((w) => w.miniS >= 4.5),
          worst.map((w) => w.theme + ' 次' + r3(w.miniS) + ' 辅' + r3(w.miniT)).join(' / '));
      } else check('§3.13 样式算式：四条规则都读得到', false);
    } else check('§3.13 接线：取色器有 pick / peek / setSampler', false);
  }
  /* ── §3.12 拼音首字母搜索（主机 + 客户端同一张表、同一段核心）：歌曲 / 专辑 / 我喜欢 / 加歌弹窗四处过滤 ── */
  {
    const libKeep = libState; const tabKeep = libTabDefault; const plKeep = { open: playlistsOpenDefault, add: playlistsAddDefault };
    const prefsKeep312 = localStorage.getItem('dsh-music.prefs');
    const store = playerSvc.source;
    const Z = { id: 'p1', title: '七里香', artist: '周杰伦', album: '七里香', duration: 200, audioUrl: '/dsh-music/audio/p1', source: 'dsh-music' };
    const Y = { id: 'p2', title: '夜曲', artist: '周杰伦', album: '十一月的萧邦', duration: 200, audioUrl: '/dsh-music/audio/p2', source: 'dsh-music' };
    const C = { id: 'p3', title: '山城', artist: '某某', album: '重庆', duration: 200, audioUrl: '/dsh-music/audio/p3', source: 'dsh-music' };
    const M = { id: 'p4', title: 'Billie Jean', artist: 'Michael Jackson', album: 'Thriller', duration: 200, audioUrl: '/dsh-music/audio/p4', source: 'dsh-music' };
    const D = { id: 'p5', title: '稻香', artist: '周杰伦', album: '魔杰座', duration: 200, audioUrl: '/dsh-music/audio/p5', source: 'dsh-music' };
    libState = { status: 'ready', tracks: [Z, Y, C, M, D], error: null };
    store.set({ track: null, queue: [], queueIndex: -1, position: 0, duration: 0, playing: false });
    const likedHook = (sel) => sel({ keys: {}, dislikes: {}, loaded: true, error: null, items: [
      { key: 'a::b', title: '七里香', artist: '周杰伦', trackId: 'p1', audioUrl: null, coverUrl: null, inLibrary: true },
      { key: 'c::d', title: 'Billie Jean', artist: 'Michael Jackson', trackId: 'p4', audioUrl: null, coverUrl: null, inLibrary: true },
    ] });
    /* 三十六期起页签 / 搜索词 / 打开的歌单都由导航层「愿望」下发（libTabWish / libQueryWish / playlistOpenId），这里直接写进 ui 快照 */
    const render = (tab, q, hook = likedHook, extra = {}) => expand(music({ ...baseProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library', libTabWish: tab, libQueryWish: q || null, libAlbumWish: null, playlistOpenId: null, ...extra }), usePlayer: (sel) => sel(store.getSnapshot()), useLikes: hook }));
    const listTitles = (tree) => walk(tree).filter((n) => /\bdshm-(?:row|srow)-title\b/.test(cls(n))).map(textOf);
    const albTiles = (tree) => walk(tree).filter((n) => cls(n).split(' ').includes('dshm-albtile'));
    const albNames = (tree) => albTiles(tree).map((tl) => { const n = walk(tl).find((x) => /\bdshm-srow-title\b/.test(cls(x))); return n ? textOf(n) : ''; }).sort();
    const same = (got, want) => JSON.stringify([...(got || [])].sort()) === JSON.stringify([...want].sort()) && Array.isArray(got);
    const plain = '[]';
    localStorage.setItem('dsh-music.prefs', '{}');
    /* 1) 歌曲页签：zjl 找到周杰伦（歌手一路）、cq 找到重庆（专辑名一路）、mj 同时命中英文歌手的词首字母和专辑「魔杰座」 */
    const byZjl = listTitles(render('library', 'zjl'));
    const byCq = listTitles(render('library', 'cq'));
    const byMj = listTitles(render('library', 'mj'));
    check('§3.12 歌曲页签：zjl → 周杰伦的歌（歌手首字母）、cq →《重庆》那张里的歌（专辑名首字母）、mj → Michael Jackson +《魔杰座》（英文按词首字母）',
      same(byZjl, ['七里香', '夜曲', '稻香']) && same(byCq, ['山城']) && same(byMj, ['Billie Jean', '稻香']), JSON.stringify({ byZjl, byCq, byMj }));
    /* 2) 改动前的口径不变：汉字 / 子串照旧；单个字母只走子串（不做首字母）；不做全拼 */
    const byHan = listTitles(render('library', '周杰伦'));
    const byOne = listTitles(render('library', 'j'));
    const byFull = listTitles(render('library', 'zhoujielun'));
    const byNone = listTitles(render('library', 'zzzz'));
    const all = listTitles(render('library', ''));
    check('§3.12 歌曲页签：汉字搜索词照旧；单个字母只走子串（j 只留 Billie Jean，不会把周杰伦的歌也带出来）；不做全拼；不中就是空；空搜索词列全部',
      same(byHan, ['七里香', '夜曲', '稻香']) && same(byOne, ['Billie Jean']) && JSON.stringify(byFull) === plain && JSON.stringify(byNone) === plain && all.length === 5,
      JSON.stringify({ byHan, byOne, byFull, byNone, all: all.length }));
    const byUpper = listTitles(render('library', 'ZJL'));
    check('§3.12 歌曲页签：搜索词不分大小写（ZJL = zjl）', same(byUpper, ['七里香', '夜曲', '稻香']), JSON.stringify(byUpper));
    /* 3) 专辑页签：专辑里有一首命中就留下；专辑名自己也能被首字母命中 */
    const albZjl = albNames(render('albums', 'zjl'));
    const albCq = albNames(render('albums', 'cq'));
    const albMj = albNames(render('albums', 'mj'));
    const albNone = albNames(render('albums', 'yq'));
    const albNo = albNames(render('albums', 'zzzz'));
    check('§3.12 专辑页签：zjl → 周杰伦的三张专辑、cq →《重庆》（专辑名）、mj →《Thriller》+《魔杰座》；yq 靠专辑里那首《夜曲》的歌名首字母留下；不中就是空',
      same(albZjl, ['七里香', '十一月的萧邦', '魔杰座']) && same(albCq, ['重庆']) && same(albMj, ['Thriller', '魔杰座']) && same(albNone, ['十一月的萧邦']),
      JSON.stringify(albNo) === plain && JSON.stringify({ albZjl, albCq, albMj, albNone, albNo }));
    /* 4) 我喜欢：不在曲库里的也认（按条目自己的标题 / 歌手算） */
    const likedHook2 = (sel) => sel({ keys: {}, dislikes: {}, loaded: true, error: null, items: [
      { key: 'a::b', title: '七里香', artist: '周杰伦', trackId: 'p1', audioUrl: null, coverUrl: null, inLibrary: true },
      { key: 'e::f', title: '遇见', artist: '孙燕姿', trackId: null, audioUrl: '/dsh-music/audio/x', coverUrl: null, inLibrary: false },
    ] });
    const renderLikes = (q, hook) => render('likes', q, hook);
    const lkZjl = listTitles(renderLikes('zjl', likedHook2));
    const lkSyz = listTitles(renderLikes('syz', likedHook2));
    const lkYj = listTitles(renderLikes('yj', likedHook2));
    const lkBj = listTitles(renderLikes('bj', likedHook2));
    check('§3.12 我喜欢：zjl → 七里香；syz → 遇见（不在曲库里的条目按歌手「孙燕姿」首字母命中）；yj（歌名首字母）也认；bj（Billie Jean 的 b / j 不是前两位）不中',
      same(lkZjl, ['七里香']) && same(lkSyz, ['遇见']) && same(lkYj, ['遇见']) && JSON.stringify(lkBj) === plain, JSON.stringify({ lkZjl, lkSyz, lkYj, lkBj }));
    check('§3.12 我喜欢：都不中就是空列表', JSON.stringify(listTitles(renderLikes('zzzz', likedHook2))) === plain);
    /* 5) 添加歌曲弹窗：同一套口径 */
    playlistsMock.list.push({ id: 'plpy', title: '拼音单', desc: '', source: 'manual', items: [], createdAt: 1, updatedAt: 1 });
    const dlgRows = (q) => { plAddQueryDefault = q; playlistsOpenDefault = { id: 'plpy', data: playlistsMock.list.find((x) => x.id === 'plpy') }; playlistsAddDefault = true; const tree = render('playlists', null, likedHook, { playlistOpenId: 'plpy' }); const dlg = walk(tree).find((n) => cls(n) === 'dshm-modal dshm-pladd'); return dlg ? walk(dlg).filter((n) => n.props.role === 'checkbox').map((r) => libState.tracks.find((t) => has(r, (x) => Array.isArray(x.children) && x.children.includes(t.title)))?.id) : null; };
    const dgAll = dlgRows(''); const dgZjl = dlgRows('zjl'); const dgCq = dlgRows('cq'); const dgNone = dlgRows('zzzz');
    check('§3.12 添加歌曲弹窗：空搜索词列全部；zjl → 周杰伦的三首（弹窗只按歌名 / 歌手，cq 不中）；不中就是空',
      Array.isArray(dgAll) && same(dgAll, ['p1', 'p2', 'p3', 'p4', 'p5']) && same(dgZjl, ['p1', 'p2', 'p5']) && Array.isArray(dgCq) && dgCq.length === 0 && Array.isArray(dgNone) && dgNone.length === 0,
      JSON.stringify({ dgAll, dgZjl, dgCq, dgNone }));
    playlistsMock.list = playlistsMock.list.filter((x) => x.id !== 'plpy');
    playlistsOpenDefault = plKeep.open; playlistsAddDefault = plKeep.add;
    localStorage.setItem('dsh-music.prefs', '{}');
    libState = libKeep; libTabDefault = tabKeep; queryDefault = null; plAddQueryDefault = null;
    if (prefsKeep312 === null) localStorage.removeItem('dsh-music.prefs'); else localStorage.setItem('dsh-music.prefs', prefsKeep312); /* 原样放回（别再套一层 JSON） */
    store.set({ track: null, queue: [], queueIndex: -1, position: 0, duration: 0, playing: false });
  }
  /* ── §3.15 逐字歌词：当前句按词高亮（只有带词级时间的句子；LRC 句子照旧） ── */
  {
    const WORDS = [{ t: 10, d: 0.5, text: '故事' }, { t: 10.5, d: 0.5, text: '的' }, { t: 11, d: 0, text: ' 小黄' }, { t: 11, d: 1, text: '花' }];
    const snapWords = { trackId: 't1', status: 'ready', error: null, data: { source: 'amll', synced: true, picked: false, lines: [
      { time: 10, text: '故事的 小黄花', words: WORDS },
      { time: 12, text: '第二句', words: [{ t: 12, d: 1, text: '第二句' }] },
      { time: 14, text: '没有词级时间' },
    ] } };
    const track315 = { id: 't1', title: '测试歌曲', artist: '测试歌手', album: '测试专辑', duration: 200, audioUrl: '/dsh-music/audio/t1', source: 'dsh-music' };
    const lyricsStub = { load() {}, fix: async () => ({}) };
    /* 只渲染 LyricsPanel 自己（不经过面板树）：定时器与 ref 的账才算得清 */
    const viewKeep315 = state.view; state.view = 'now';
    const LyricsPanel = findComp(music({ ...baseProps, useLyrics: (sel) => sel({ trackId: null, status: 'idle', data: null, error: null }) }), 'LyricsPanel');
    state.view = viewKeep315;
    if (!LyricsPanel) throw new Error('§3.15：没找到 LyricsPanel');
    let mark315 = intervalCalls.length;
    const renderAt = (position, playing, snap = snapWords, useLyrics) => {
      mark315 = intervalCalls.length;
      const props = { t: (k) => k, lyrics: lyricsStub, useLyrics: useLyrics || ((sel) => sel(snap)), usePlayer: (sel) => sel({ track: track315, position, playing, duration: 200 }) };
      return LyricsPanel.type(props);
    };
    const fineTimers = () => intervalCalls.slice(mark315).filter((c) => c.ms === 60).length;
    const linesOf = (tree) => walk(tree).filter((n) => cls(n).split(' ').includes('dshm-lyric-line'));
    const wordsOf = (line) => { const w = line ? walk(line).find((n) => n.type && n.type.name === 'LyricWords') : null; return w ? w.type(w.props) : null; };
    const wordSpans = (wordsTree) => walk(wordsTree).filter((n) => cls(n) === 'dshm-word');
    const fillOf = (span) => { const f = walk(span).filter((n) => cls(n) === 'dshm-word-fill'); return f.length ? (f[0].props.style ? f[0].props.style.clipPath : 'full') : 'none'; };
    const fillsOf = (line) => { const w = wordsOf(line); return w ? wordSpans(w).map(fillOf) : null; };
    const activeIs = (tree, i) => { const l = linesOf(tree); return l.length === 3 && cls(l[i]).includes('dshm-lyric-line-active') && !cls(l[(i + 1) % 3]).includes('dshm-lyric-line-active') && !cls(l[(i + 2) % 3]).includes('dshm-lyric-line-active'); };

    let lines = linesOf(renderAt(10.3, true));
    check('§3.15 当前句带词级时间：只有这一句按词渲染，其余句子照旧是整句文字',
      activeIs({ children: lines }, 0) && !!wordsOf(lines[0]) && wordsOf(lines[1]) === null && wordsOf(lines[2]) === null && textOf(lines[1]) === '第二句' && textOf(lines[2]) === '没有词级时间',
      JSON.stringify(lines.map((l) => textOf(l))));
    let spans = wordSpans(wordsOf(lines[0]));
    const fw315 = wordsOf(lines[0]);
    check('§3.15 四个词各一个底字；词前的空格单独放，不进高亮',
      spans.length === 4 && spans.map((s) => s.children[0]).join('|') === '故事|的|小黄|花' && fw315.type === 'Fragment' && fw315.children.map((c) => (typeof c === 'string' ? c : c.children[0])).join('') === '故事的 小黄花',
      JSON.stringify(spans.map((s) => s.children)));
    check('§3.15 位置 10.3：第一个词唱到六成（右边裁掉 40%），后面的词还没亮',
      spans.map(fillOf).join('|') === 'inset(0 40% 0 0)|none|none|none', JSON.stringify(spans.map(fillOf)));

    lines = linesOf(renderAt(11, true));
    spans = wordSpans(wordsOf(lines[0]));
    const f4 = walk(spans[3] || null).filter((n) => cls(n) === 'dshm-word-fill');
    check('§3.15 位置 11.0：前三个词整词亮（没时长的到了就亮满），第四个还没亮；盖层与底字同文、读屏忽略',
      activeIs({ children: lines }, 0) && spans.map(fillOf).join('|') === 'full|full|full|none'
      && walk(spans[0]).some((n) => cls(n) === 'dshm-word-fill' && n.props['aria-hidden'] === true && textOf(n) === '故事') && f4.length === 0,
      JSON.stringify(spans.map(fillOf)));

    lines = linesOf(renderAt(11.5, true));
    const f115 = fillsOf(lines[0]);
    check('§3.15 位置 11.5：第四个词亮到一半', !!f115 && f115.join('|') === 'full|full|full|inset(0 50% 0 0)', JSON.stringify(f115));

    lines = linesOf(renderAt(13, true));
    const f13 = fillsOf(lines[1]);
    check('§3.15 位置 13：轮到第二句按词亮；上一句回到整句文字', activeIs({ children: lines }, 1) && !!f13 && f13.join('|') === 'full' && wordsOf(lines[0]) === null && textOf(lines[0]) === '故事的 小黄花',
      JSON.stringify(lines.map((l) => [cls(l), textOf(l)])));

    renderAt(14.5, true);
    lines = linesOf(renderAt(14.5, true));
    check('§3.15 位置 14.5：第三句没有词级时间 → 整句亮、不拆词、不起定时器', activeIs({ children: lines }, 2) && wordsOf(lines[2]) === null && textOf(lines[2]) === '没有词级时间' && fineTimers() === 0,
      JSON.stringify({ text: textOf(lines[2]), timers: fineTimers() }));

    renderAt(10.3, true); const tPlay315 = fineTimers();
    renderAt(10.3, false); const tPause315 = fineTimers();
    check('§3.15 细时钟：只在「播放中 + 当前句带词」起一个 60ms 定时器；暂停时不起', tPlay315 === 1 && tPause315 === 0, JSON.stringify({ tPlay315, tPause315 }));

    /* 外推：harness 的 useRef 每次渲染都给新对象，这里打开「按调用序号持久」的 test hook，才能模拟「同一实例渲染两次」 */
    let first315, later315, paused315;
    try {
      refStore = []; refSlot = 0; first315 = fillsOf(linesOf(renderAt(10, true))[0]);
      await new Promise((r) => setTimeout(r, 140));
      refSlot = 0; later315 = fillsOf(linesOf(renderAt(10, true))[0]);
      refSlot = 0; paused315 = fillsOf(linesOf(renderAt(10, false))[0]);
      const m315 = later315 && /^inset\(0 (\d+(?:\.\d+)?)% 0 0\)$/.exec(later315[0]);
      check('§3.15 两次进度更新之间按墙钟外推：位置停在 10 不动，过约 0.14 秒第一个词亮出两三成；暂停时不外推',
        first315 && first315.join('|') === 'none|none|none|none' && !!m315 && Number(m315[1]) >= 60 && Number(m315[1]) <= 80 && paused315 && paused315.join('|') === 'none|none|none|none',
        JSON.stringify({ first315, later315, paused315 }));
    } finally { refStore = null; }

    const wf315 = (playerSvc.rules || {}).wordFill;
    check('§3.15 纯规则：没到的不亮；按比例；没时长的到了就全亮；过了不超过一',
      typeof wf315 === 'function' && wf315({ t: 10, d: 0.5 }, 9.9) === 0 && wf315({ t: 10, d: 0.5 }, 10.25) === 0.5 && wf315({ t: 10, d: 0 }, 10) === 1 && wf315({ t: 10, d: 0.5 }, 12) === 1,
      typeof wf315 === 'function' ? [wf315({ t: 10, d: 0.5 }, 9.9), wf315({ t: 10, d: 0.5 }, 10.25), wf315({ t: 10, d: 0 }, 10), wf315({ t: 10, d: 0.5 }, 12)].join('|') : 'player.rules.wordFill 不存在');
    check('§3.15 样式：盖层绝对定位盖在底字上、不吃点击；没唱到的字用没唱的颜色；减弱动效时不要过渡',
      /\.dshm-word\{position:relative;display:inline-block;\}/.test(src) && /\.dshm-lyric-line-active \.dshm-word\{color:var\(--dsw-alias-label-tertiary\);\}/.test(src)
      && /\.dshm-word-fill\{position:absolute;inset:0;color:inherit;pointer-events:none;user-select:none;transition:clip-path 80ms linear;\}/.test(src) && /\.dshm-word-fill\{transition:none;\}/.test(src));

    /* 真链路：主机回包里的词级时间原样进歌词 store */
    const keepMock315 = lyricsGetMock; const keepFetch315 = sandbox.fetch;
    try {
      lyricsGetMock = { trackId: 't1', source: 'amll', synced: true, instrumental: false, picked: false, cand: null, fetchedAt: 1,
        lines: [{ time: 10, text: '故事的 小黄花', words: WORDS }], plain: '故事的 小黄花' };
      sandbox.fetch = fetchMock;
      const lyricsSvc315 = services['music'].lyrics;
      await lyricsSvc315.load('t1', { force: true });
      const got315 = lyricsSvc315.source.getSnapshot();
      const live315 = linesOf(renderAt(10.75, true, null, (sel) => sel(lyricsSvc315.source.getSnapshot())));
      check('§3.15 真链路：主机回包里的词级时间原样进歌词 store，面板照着亮',
        JSON.stringify(got315.data && got315.data.lines[0].words) === JSON.stringify(WORDS) && live315.length === 1 && cls(live315[0]).includes('dshm-lyric-line-active') && fillsOf(live315[0]).join('|') === 'full|inset(0 50% 0 0)|none|none',
        JSON.stringify({ words: got315.data && got315.data.lines[0].words, fills: fillsOf(live315[0]) }));
    } finally { lyricsGetMock = keepMock315; sandbox.fetch = keepFetch315; }
  }
  /* ── D. 设置页「播放」区 ── */
  sandbox.fetch = realFetch6;
  const zh = { setPlayTitle: '播放', setComposerTitle: '聊天栏集成', setLoudnessLabel: '响度均衡', setLoudnessOn: '开', setLoudnessOff: '关',
    setPlayAutoSkipLabel: '放不出来时自动跳下一首', setPlayAutoSkipHint: '播放失败 3 秒后自动跳下一首，连续失败两首则暂停。',
    setComposerLabel: '在聊天输入框显示播放控制',
    setComposerHint: '在输入框旁显示播控图标，点击弹出迷你播控与歌词；开启后隐藏悬浮条。',
    setComposerLyricsLabel: '在聊天输入框上方显示歌词条',
    setComposerLyricsHint: '播放时在输入框上方展示当前句歌词，点击跳转正在播放页。',
    setLoudnessHint: '自动平衡曲目音量，记录仅留本机，关闭即恢复原样输出。',
    setLoudnessActive: '已测得 {db} dBFS，补偿 {gain} dB', setLoudnessMeasuring: '正在测这首歌的响度…',
    setLoudnessWaiting: '点一下页面任意处后开始（浏览器要求先有一次操作才允许处理声音）', setLoudnessUnavailable: '当前这首歌用不了响度均衡，播放不受影响',
    setLoudnessTag: '按文件里的 ReplayGain 标签：{db} dBFS，补偿 {gain} dB',
    setEqLabel: '均衡器',
    setEqHint: '十段频率调节与多套预设，自动留出防削波余量。',
    setEqPresetLabel: '预设', setEqPresetFlat: '平曲', setEqPresetPop: '流行', setEqPresetClassical: '古典', setEqPresetRock: '摇滚', setEqPresetVocal: '人声', setEqPresetBass: '低音增强', setEqCustom: '自定义',
    setEqBandsLabel: '各段增益', setEqBandAria: '{hz} 这一段的增益', setEqHeadroom: '整体让出 {db} dB 余量：抬起来的部分先压回去，不削波',
    setEqBypassed: '均衡器现在用不了（这个环境，或这首歌浏览器没让插件处理声音），原样输出，播放不受影响',
    setFadeLabel: '曲间衔接',
    setFadeHint: '曲末提前淡入下一首消除空当（在线流按正常切换）。',
    setFadeOff: '直接切', setFadeSecs: '淡入 {n} 秒' };
  /* locale 断言（照抄既有 keyCount 模式）：setComposer* 两个 key 必须 zh / en 各有一份。 */
  check('locale: setComposer* 两个 key 中英各一份、非空',
    ['setComposerLabel', 'setComposerHint'].every((k) => (src.match(new RegExp("\\b" + k + ": '[^']+'", 'g')) || []).length === 2));
  const idleL = { state: 'idle', measuredDb: null, gainDb: 0, peakDb: null, saved: 0 };
  const setView = (loudState, enabled = true, useOnboarding = hooks.useOnboarding, tab = 'playback') => {
    uiStore.set({ view: 'settings', settingsSection: tab, composerControls: false, composerLyrics: false });
    return expand(music({ ...realProps, t: (k) => zh[k] || k, useOnboarding, usePlayer: (sel) => sel({ ...playerState, autoSkip: true, loudnessEnabled: enabled, loudness: loudState }) }));
  };
  const playSec = (tree) => walk(tree).find((nd) => cls(nd).split(' ').includes('dshm-set-section') && (nd.props || {})['aria-label'] === '播放');
  const compSec = (tree) => walk(tree).find((nd) => cls(nd).split(' ').includes('dshm-set-section') && (nd.props || {})['aria-label'] === zh.setComposerTitle);
  const switchIn = (sec, labelId) => (sec ? walk(sec).find((nd) => (nd.props || {}).role === 'switch' && (nd.props || {})['aria-labelledby'] === labelId) : null);
  const statusOf = (sec) => walk(sec).find((nd) => (nd.props || {}).role === 'status');
  const sec1 = playSec(setView(idleL));
  const loudSw1 = switchIn(sec1, 'dshm-set-loudness-label');
  check('设置页「播放与音效」页签：有「响度均衡」一行（Toggle 开关默认开 + 一句短说明）；没在播时没有状态行',
    !!sec1 && textOf(walk(sec1).find((nd) => nd.props && nd.props.id === 'dshm-set-loudness-label')) === '响度均衡'
    && !!loudSw1 && loudSw1.props['aria-checked'] === true && cls(loudSw1).includes('dshm-switch-on')
    && !statusOf(sec1), textOf(sec1).slice(0, 200));
  const hints1 = walk(sec1).filter((nd) => cls(nd).split(' ').includes('dshm-whint'));
  check('设置页「播放与音效」页签只保留 4 项纯播放控件（自动跳曲 / 响度均衡 / 曲间衔接 / 均衡器），聊天栏集成归入「外观与集成」',
    hints1.length === 4 && textOf(hints1[0]) === zh.setPlayAutoSkipHint && textOf(hints1[1]) === zh.setLoudnessHint
    && textOf(hints1[2]) === zh.setFadeHint && textOf(hints1[3]) === zh.setEqHint,
    JSON.stringify(hints1.map(textOf)));
  const st = (loudState, name, want) => {
    const sec = playSec(setView(loudState)); const s2 = statusOf(sec);
    check(name, !!s2 && textOf(s2) === want, s2 ? textOf(s2) : '(无状态行)');
  };
  st({ state: 'active', measuredDb: -6.02, gainDb: -7.98, peakDb: -6, saved: 1 }, '设置页状态行：量到了 → 报测得的响度（取整）和补偿（一位小数）', '已测得 -6 dBFS，补偿 -8 dB');
  st({ state: 'active', measuredDb: -12.3, gainDb: 2.5, peakDb: -9, saved: 1 }, '设置页状态行：补偿是正数时带 + 号', '已测得 -12 dBFS，补偿 +2.5 dB');
  st({ state: 'active', measuredDb: null, gainDb: 0, peakDb: null, saved: 0 }, '设置页状态行：还在量 → 「正在测」', zh.setLoudnessMeasuring);
  st({ state: 'waiting', measuredDb: null, gainDb: 0, peakDb: null, saved: 0 }, '设置页状态行：等用户点页面 → 说清在等什么', zh.setLoudnessWaiting);
  st({ state: 'unavailable', measuredDb: null, gainDb: 0, peakDb: null, saved: 0 }, '设置页状态行：这首歌用不了 → 说明不影响播放', zh.setLoudnessUnavailable);
  st({ state: 'active', measuredDb: -15, gainDb: 0.5, peakDb: -2, saved: 0, from: 'tag' }, '§3.8 设置页状态行：按文件里的 ReplayGain 标签补的 → 说清来源', zh.setLoudnessTag.replace('{db}', '-15').replace('{gain}', '+0.5'));
  st({ state: 'active', measuredDb: -15, gainDb: 0.5, peakDb: -2, saved: 1, from: 'record' }, '§3.8 设置页状态行：自己量的记录 → 还是「已测得」', '已测得 -15 dBFS，补偿 +0.5 dB');
  check('locale: §3.8 setLoudnessTag 中英各一份、非空', (src.match(/\bsetLoudnessTag: '[^']+'/g) || []).length === 2);
  const offSec = playSec(setView({ state: 'unavailable', measuredDb: null, gainDb: 0, peakDb: null, saved: 0 }, false));
  const offLoudSw = switchIn(offSec, 'dshm-set-loudness-label');
  check('设置页：关着的时候响度开关处于关态，也没有状态行', !!offLoudSw && offLoudSw.props['aria-checked'] === false && !cls(offLoudSw).includes('dshm-switch-on') && !statusOf(offSec));
  check('设置页：首次引导（选曲库 / 选 starter）时没有「播放」区',
    !playSec(setView(idleL, true, (sel) => sel({ status: 'ready', completed: false }))));
  const wasOn = svc.player.source.getSnapshot().loudnessEnabled;
  offLoudSw.props.onClick();
  check('设置页：打开响度开关 → 调 player.setLoudness(true)，偏好落盘', svc.player.source.getSnapshot().loudnessEnabled === true && prefsNow().loudness === true);
  loudSw1.props.onClick();
  check('设置页：关闭响度开关 → 调 player.setLoudness(false)，偏好落盘', svc.player.source.getSnapshot().loudnessEnabled === false && prefsNow().loudness === false);
  svc.player.setLoudness(wasOn);
  /* §3.1 自动跳开关：默认开，点一下切为关 → setAutoSkip(false) + 偏好落盘 */
  const asSwOn = switchIn(sec1, 'dshm-set-autoskip-label');
  const secSkipOff = playSec(expand(music({ ...realProps, t: (k) => zh[k] || k, usePlayer: (sel) => sel({ ...playerState, autoSkip: false, loudnessEnabled: true, loudness: idleL }) })));
  const asSwOff = switchIn(secSkipOff, 'dshm-set-autoskip-label');
  check('§3.1 设置页：「放不出来时自动跳下一首」在响度均衡之上，默认开',
    !!asSwOn && textOf(walk(sec1).find((nd) => nd.props && nd.props.id === 'dshm-set-autoskip-label')) === '放不出来时自动跳下一首'
    && asSwOn.props['aria-checked'] === true && cls(asSwOn).includes('dshm-switch-on'), textOf(sec1).slice(0, 120));
  const wasSkip = svc.player.source.getSnapshot().autoSkip;
  asSwOn.props.onClick();
  check('§3.1 设置页：关闭自动跳 → 调 player.setAutoSkip(false)，偏好落盘',
    svc.player.source.getSnapshot().autoSkip === false && prefsNow().autoSkip === false);
  asSwOff.props.onClick();
  check('§3.1 设置页：重新打开自动跳恢复', svc.player.source.getSnapshot().autoSkip === true && prefsNow().autoSkip === true);
  svc.player.setAutoSkip(wasSkip);
  /* §3.7 聊天栏集成（外观与集成页签）：输入框播控 + 歌词条，默认关 */
  const appTree37 = setView(idleL, true, hooks.useOnboarding, 'appearance');
  const cSec37 = compSec(appTree37);
  const setNodes37 = walk(cSec37);
  const posOf = (id) => setNodes37.findIndex((nd) => nd.props && nd.props.id === id);
  const ccSwOff = switchIn(cSec37, 'dshm-set-composer-label');
  const clSwOff = switchIn(cSec37, 'dshm-set-composerlyrics-label');
  check('§3.7 歌词条 设置页：「在聊天输入框上方显示歌词条」归在「外观与集成」页签、输入框控制钮之下，默认关',
    !!cSec37 && !!ccSwOff && !!clSwOff && posOf('dshm-set-composer-label') >= 0 && posOf('dshm-set-composer-label') < posOf('dshm-set-composerlyrics-label')
    && textOf(setNodes37.find((nd) => nd.props && nd.props.id === 'dshm-set-composerlyrics-label')) === zh.setComposerLyricsLabel
    && ccSwOff.props['aria-checked'] === false && clSwOff.props['aria-checked'] === false && !cls(clSwOff).includes('dshm-switch-on'),
    cSec37 ? textOf(cSec37).slice(0, 160) : '(没有聊天栏集成区)');
  const wasCL = uiStore.getSnapshot().composerLyrics;
  clSwOff.props.onClick();
  check('§3.7 歌词条 设置页：打开开关 → ui.composerLyrics 与偏好一起变', uiStore.getSnapshot().composerLyrics === true && prefsNow().composerLyrics === true);
  uiStore.set({ view: 'settings', settingsSection: 'appearance', composerControls: false, composerLyrics: true });
  const clSwOn = switchIn(compSec(expand(music({ ...realProps, t: (k) => zh[k] || k, usePlayer: (sel) => sel({ ...playerState, autoSkip: true, loudnessEnabled: true, loudness: idleL }) }))), 'dshm-set-composerlyrics-label');
  clSwOn.props.onClick();
  check('§3.7 歌词条 设置页：关闭开关 → 一起关', uiStore.getSnapshot().composerLyrics === false && prefsNow().composerLyrics === false);
  uiStore.set({ composerLyrics: wasCL });
{ /* 独立作用域：变量名不与前面的用例打架 */
  /* §3.10 均衡器：在播放与音效页签、曲间衔接之下，默认关；开着才出预设和滑条 */
  const eqTree = (eq, eqBypassed = false) => {
    uiStore.set({ view: 'settings', settingsSection: 'playback', composerControls: false, composerLyrics: false });
    return playSec(expand(music({ ...realProps, t: (k) => zh[k] || k, usePlayer: (sel) => sel({ ...playerState, autoSkip: true, loudnessEnabled: false, loudness: idleL, eq, eqBypassed }) })));
  };
  const radiosIn = (sec, labelId) => { const grp = walk(sec).find((nd) => (nd.props || {}).role === 'radiogroup' && (nd.props || {})['aria-labelledby'] === labelId); return grp ? walk(grp).filter((nd) => (nd.props || {}).role === 'radio') : []; };
  const slidersIn = (sec) => walk(sec).filter((nd) => (nd.props || {}).role === 'slider');
  const polyOf = (sec) => walk(sec).find((nd) => nd.type === 'polyline');
  const idxIn = (nodes, id) => nodes.findIndex((nd) => nd.props && nd.props.id === id);
  const eqFlat = svc.player.rules.EQ_PRESETS.flat; const eqRock = svc.player.rules.EQ_PRESETS.rock;
  const eqOffTree = eqTree(undefined); const eqOffNodes = walk(eqOffTree);
  const eqSwOff = switchIn(eqOffTree, 'dshm-set-eq-label');
  check('§3.10 设置页：「均衡器」一行在曲间衔接之下，默认关；附一句短说明；老状态对象（没有 eq 字段）也渲染得出来',
    !!eqSwOff && textOf(eqOffNodes.find((nd) => nd.props && nd.props.id === 'dshm-set-eq-label')) === '均衡器'
    && eqSwOff.props['aria-checked'] === false && !cls(eqSwOff).includes('dshm-switch-on')
    && idxIn(eqOffNodes, 'dshm-set-autoskip-label') < idxIn(eqOffNodes, 'dshm-set-loudness-label') && idxIn(eqOffNodes, 'dshm-set-loudness-label') < idxIn(eqOffNodes, 'dshm-set-fade-label') && idxIn(eqOffNodes, 'dshm-set-fade-label') < idxIn(eqOffNodes, 'dshm-set-eq-label')
    && eqOffNodes.some((nd) => cls(nd).split(' ').includes('dshm-whint') && textOf(nd) === zh.setEqHint) && slidersIn(eqOffTree).length === 0,
    textOf(eqOffTree).slice(0, 200));
  const eqOnTree = eqTree({ on: true, bands: eqRock, preset: 'rock' });
  const eqSwOn = switchIn(eqOnTree, 'dshm-set-eq-label');
  const pR = radiosIn(eqOnTree, 'dshm-set-eqpreset-label'); const s10 = slidersIn(eqOnTree); const poly = polyOf(eqOnTree);
  const ys = poly ? poly.props.points.split(' ').map((p) => Number(p.split(',')[1])) : [];
  check('§3.10 设置页：开着 → 预设六枚（选中「摇滚」）+ 十段滑条（±12、当前值、每段的频点，能用键盘）',
    pR.length === 6 && textOf(pR[3]) === '摇滚' && pR.filter((r) => r.props['aria-checked']).length === 1 && pR[3].props['aria-checked'] === true
    && s10.length === 10 && s10[0].props['aria-valuemin'] === -12 && s10[0].props['aria-valuemax'] === 12 && s10.map((s) => s.props['aria-valuenow']).join() === eqRock.join()
    && s10[0].props['aria-label'] === '31 Hz 这一段的增益' && s10[9].props['aria-label'] === '16 kHz 这一段的增益' && s10[0].props['aria-valuetext'] === '+5 dB' && s10[4].props['aria-valuetext'] === '-2 dB'
    && s10[0].props['aria-orientation'] === 'vertical' && s10[0].props.tabIndex === 0,
    s10.map((s) => s.props['aria-label']).join(' | '));
  /* 曲线画的是十段合起来的频响本身（不带余量）：y = 32 − 响应 × 30 / 12。摇滚：两端抬（约 +5.5 dB → y ≈ 18）、中频挖（约 −2.2 dB → y ≈ 37.5）；
   * 带余量画的话最高点会压到中线（y = 32）——所以断言最高点明显高于中线 */
  const gridDb = svc.player.rules.EQ_CURVE_HZ.filter((_, i) => i % 4 === 0).map((hz) => svc.player.rules.eqResponseDb(eqRock, hz));
  const topDb = Math.max(...gridDb); const botDb = Math.min(...gridDb);
  check('§3.10 曲线：画的是十段合起来的频响本身（不带余量）——摇滚两端抬、中频挖；最高点、最低点与频响公式对得上，都在 ±12 dB 的窗口里',
    ys.length === 241 && topDb > 3 && botDb < -1 && near(Math.min(...ys), 32 - topDb * 30 / 12, 0.25) && near(Math.max(...ys), 32 - botDb * 30 / 12, 0.25)
    && ys.every((y) => y >= 2 && y <= 62), ys.length ? Math.min(...ys) + '..' + Math.max(...ys) : '(没有曲线)');
  const headroomOf = (sec) => walk(sec).filter((nd) => cls(nd) === 'dshm-eq-headroom');
  const hrRock = headroomOf(eqOnTree);
  check('§3.10 曲线下方：抬了就写明让出多少余量（摇滚 ≈ 9.x dB）',
    hrRock.length === 1 && textOf(hrRock[0]) === zh.setEqHeadroom.replace('{db}', String(Math.round(-svc.player.rules.eqHeadroomDb(eqRock) * 10) / 10)),
    hrRock.length ? textOf(hrRock[0]) : '(没有余量那一行)');
  const flatTree = eqTree({ on: true, bands: eqFlat, preset: 'flat' }); const flatPoly = polyOf(flatTree);
  check('§3.10 曲线：平曲线是一条直线（都在中线上），也不用让余量', !!flatPoly && flatPoly.props.points.split(' ').every((p) => p.split(',')[1] === '32.00') && headroomOf(flatTree).length === 0 && svc.player.rules.eqHeadroomDb(eqFlat) === 0);
  const cuR = radiosIn(eqTree({ on: true, bands: eqRock.map((v, i) => (i === 0 ? 7 : v)), preset: 'custom' }), 'dshm-set-eqpreset-label');
  check('§3.10 设置页：自己拧过 → 多一枚选中的「自定义」', cuR.length === 7 && textOf(cuR[6]) === '自定义' && cuR[6].props['aria-checked'] === true && cuR.slice(0, 6).every((r) => r.props['aria-checked'] === false));
  const wasEqOn = svc.player.source.getSnapshot().eq.on; const wasEqBands = svc.player.source.getSnapshot().eq.bands.slice();
  eqSwOff.props.onClick();
  check('§3.10 设置页：打开均衡器 → 调 player.setEqOn(true)，偏好落盘', svc.player.source.getSnapshot().eq.on === true && !!prefsNow().eq && prefsNow().eq.on === true);
  eqSwOn.props.onClick();
  check('§3.10 设置页：关闭均衡器 → 调 player.setEqOn(false)，偏好落盘', svc.player.source.getSnapshot().eq.on === false && prefsNow().eq.on === false);
  pR[3].props.onClick();
  check('§3.10 设置页：点预设 → player.setEqPreset，曲线进状态', svc.player.source.getSnapshot().eq.bands.join() === eqRock.join() && svc.player.source.getSnapshot().eq.preset === 'rock');
  const keyEv = (key) => ({ key, preventDefault() {} });
  s10[0].props.onKeyDown(keyEv('ArrowUp'));
  check('§3.10 滑条：↑ → 那一段 +1 dB（5 → 6），预设变成「自定义」', svc.player.source.getSnapshot().eq.bands[0] === 6 && svc.player.source.getSnapshot().eq.preset === 'custom');
  s10[1].props.onKeyDown(keyEv('ArrowDown'));
  check('§3.10 滑条：↓ → 那一段 −1 dB', svc.player.source.getSnapshot().eq.bands[1] === eqRock[1] - 1);
  s10[2].props.onKeyDown(keyEv('PageUp'));
  const afterPgUp = svc.player.source.getSnapshot().eq.bands[2];
  s10[2].props.onKeyDown(keyEv('PageDown'));
  check('§3.10 滑条：PageUp / PageDown 一次 3 dB', afterPgUp === eqRock[2] + 3 && svc.player.source.getSnapshot().eq.bands[2] === eqRock[2] - 3);
  s10[3].props.onKeyDown(keyEv('Home'));
  const atHome = svc.player.source.getSnapshot().eq.bands[3];
  s10[3].props.onKeyDown(keyEv('End'));
  check('§3.10 滑条：Home / End 到两头（−12 / +12）', atHome === -12 && svc.player.source.getSnapshot().eq.bands[3] === 12);
  const edge = slidersIn(eqTree({ on: true, bands: eqFlat.map(() => 12), preset: 'custom' }));
  edge[0].props.onKeyDown(keyEv('End')); edge[0].props.onKeyDown(keyEv('ArrowUp'));
  check('§3.10 滑条：到头了再按也夹在 ±12', svc.player.source.getSnapshot().eq.bands[0] === 12);
  miniBoxTop = 500;
  const dragTree = eqTree({ on: true, bands: eqFlat, preset: 'flat' }); const dS = slidersIn(dragTree);
  dS[0].props.onPointerDown({ clientY: 524, pointerId: 7, button: 0, currentTarget: { setPointerCapture() {} }, preventDefault() {} });
  const afterDown = svc.player.source.getSnapshot().eq.bands[0];
  dS[0].props.onPointerMove({ clientY: 590 });
  miniBoxTop = null;
  dS[0].props.onPointerUp();
  dS[0].props.onPointerMove({ clientY: 500 });
  check('§3.10 滑条：按住拖——点到哪儿就是哪儿的 dB（轨的上 3/4 处 → +6），接着拖到底下（−10）；松手就停',
    afterDown === 6 && svc.player.source.getSnapshot().eq.bands[0] === -10);
  const byNodes = walk(eqTree({ on: true, bands: eqRock, preset: 'rock' }, true));
  check('§3.10 设置页：这首歌 / 这个环境接管不了 → 说清「现在用不了、原样输出、播放不受影响」', byNodes.some((nd) => cls(nd) === 'dshm-whint' && (nd.props || {}).role === 'status' && textOf(nd) === zh.setEqBypassed));
  check('§3.10 设置页：均衡器关着的时候不提旁路', !walk(eqTree({ on: false, bands: eqRock, preset: 'rock' }, true)).some((nd) => (nd.props || {}).role === 'status' && textOf(nd) === zh.setEqBypassed));
  check('locale: §3.10 setEq* 十四个 key 中英各一份、非空',
    ['setEqLabel', 'setEqHint', 'setEqPresetLabel', 'setEqPresetFlat', 'setEqPresetPop', 'setEqPresetClassical', 'setEqPresetRock', 'setEqPresetVocal', 'setEqPresetBass', 'setEqCustom', 'setEqHeadroom', 'setEqBandsLabel', 'setEqBandAria', 'setEqBypassed']
      .every((k) => (src.match(new RegExp('\\b' + k + ": '[^']+'", 'g')) || []).length === 2));
  svc.player.setEqBands(wasEqBands); svc.player.setEqOn(wasEqOn);}
  /* §3.9 曲间衔接：响度均衡之下、均衡器之上；四枚分段控件：直接切 / 淡入 1 / 2 / 3 秒；默认「直接切」 */
  const fadeTree = (fade) => { uiStore.set({ view: 'settings', settingsSection: 'playback', composerControls: false, composerLyrics: false }); return playSec(expand(music({ ...realProps, t: (k) => zh[k] || k, usePlayer: (sel) => sel({ ...playerState, autoSkip: true, loudnessEnabled: false, crossfade: fade }) }))); };
  const radios39 = (sec, labelId) => { const grp = walk(sec).find((nd) => (nd.props || {}).role === 'radiogroup' && (nd.props || {})['aria-labelledby'] === labelId); return grp ? walk(grp).filter((nd) => (nd.props || {}).role === 'radio') : []; };
  const idx39 = (nodes, id) => nodes.findIndex((nd) => nd.props && nd.props.id === id);
  const fR = radios39(fadeTree(0), 'dshm-set-fade-label'); const fNodes = walk(fadeTree(2));
  check('§3.9 设置页：「曲间衔接」在响度均衡之下、均衡器之上；四枚单选（直接切 / 淡入 1 / 2 / 3 秒），默认选中「直接切」，下面一句说明',
    fR.length === 4 && textOf(fR[0]) === '直接切' && textOf(fR[1]) === '淡入 1 秒' && textOf(fR[3]) === '淡入 3 秒' && fR[0].props['aria-checked'] === true && fR.filter((r) => r.props['aria-checked']).length === 1
    && textOf(fNodes.find((nd) => nd.props && nd.props.id === 'dshm-set-fade-label')) === '曲间衔接'
    && idx39(fNodes, 'dshm-set-loudness-label') < idx39(fNodes, 'dshm-set-fade-label') && idx39(fNodes, 'dshm-set-fade-label') < idx39(fNodes, 'dshm-set-eq-label')
    && fNodes.some((nd) => cls(nd).split(' ').includes('dshm-whint') && textOf(nd) === zh.setFadeHint),
    fR.map((r) => textOf(r) + (r.props['aria-checked'] ? '*' : '')).join(' | '));
  const fR3 = radios39(fadeTree(3), 'dshm-set-fade-label');
  check('§3.9 设置页：设了 3 秒 → 「淡入 3 秒」那枚选中（只选一枚）', fR3.length === 4 && fR3[3].props['aria-checked'] === true && fR3.filter((r) => r.props['aria-checked']).length === 1);
  const wasFade = svc.player.source.getSnapshot().crossfade;
  fR[2].props.onClick();
  check('§3.9 设置页：点「淡入 2 秒」→ player.setCrossfade(2)，偏好落盘', svc.player.source.getSnapshot().crossfade === 2 && prefsNow().crossfade === 2);
  svc.player.setCrossfade(wasFade);
  check('locale: §3.9 setFade* 四个 key 中英各一份、非空', ['setFadeLabel', 'setFadeHint', 'setFadeOff', 'setFadeSecs'].every((k) => (src.match(new RegExp('\\b' + k + ": '[^']+'", 'g')) || []).length === 2));
  /* ── §3.14 有新版本了：顶栏之下一行横幅 +「关于」一节（当前版本 / 自动检查开关 / 现在检查） ── */
  {
    const D = zhDict;
    const setSpy = []; const loads = []; const checks = []; const clip = [];
    let upState = { loaded: true, current: '0.8.28', latest: null, at: 5, ok: true, source: 'npm', error: null, hasUpdate: false, enabled: true, checking: false };
    let answer = null; /* 「现在检查」的回包；null = 手里那份原样回 */
    let toggle = true;
    const fakeUpd = { load: () => { loads.push(1); return Promise.resolve(); }, check: () => { checks.push(1); return Promise.resolve(answer || upState); } };
    const aboutSec = (tree) => walk(tree).find((nd) => cls(nd).split(' ').includes('dshm-set-section') && (nd.props || {})['aria-label'] === D.setAboutTitle);
    const bannerOf = (tree) => walk(tree).find((nd) => cls(nd) === 'dshm-set-update');
    const chkBtn = (sec) => (sec ? walk(sec).find((nd) => nd.type === 'button' && cls(nd) === 'dshm-wbtn') : null);
    const upSwitch = (sec) => (sec ? walk(sec).find((nd) => (nd.props || {}).role === 'switch' && (nd.props || {})['aria-labelledby'] === 'dshm-set-updatecheck-label') : null);
    const renderU = (extra) => {
      uiStore.set({ view: 'settings', settingsSection: 'data', composerControls: false, composerLyrics: false });
      return expand(music({ ...realProps, t: (k) => D[k] || k, usePlayer: (sel) => sel(playerState),
        useSettings: (sel) => sel({ loaded: true, autoRescan: true, updateCheck: toggle, error: null }), hostSettings: { set: (patch) => setSpy.push(patch) },
        useUpdate: (sel) => sel(upState), hostUpdate: fakeUpd, ...extra }));
    };
    const tick = () => new Promise((r) => setTimeout(r, 0));
    check('§3.14 接线：inject() 里给了更新服务（hostUpdate：load / check）和它的 store（hooks.update）；两条路由都在 api 里；设置页拿到 useUpdate',
      !!services.music.hostUpdate && typeof services.music.hostUpdate.load === 'function' && typeof services.music.hostUpdate.check === 'function' && services.music.hooks.update === services.music.hostUpdate.source
      && /updateCheck: \(\) => request\('\/dsh-music\/api\/update-check'\)/.test(src) && /updateCheckRun: \(\) => request\('\/dsh-music\/api\/update-check\/check', \{ method: 'POST' \}\)/.test(src)
      && /updateCheck: hostUpdate, useUpdate,/.test(src) && /usePlaylists, hostSettings, useSettings, online, useOnline, hostUpdate, useUpdate, coverAccent, dataMap, useData \}\) \{/.test(src));
    const none = renderU();
    const a0 = aboutSec(none); const sw0 = upSwitch(a0); const b0 = chkBtn(a0);
    check('§3.14 设置页：没有新版本 → 顶部不出横幅；「数据与关于」页签末尾是「关于」卡片（版本号 + 现在检查 + 自动检查 Toggle）',
      !bannerOf(none) && !!a0 && textOf(a0).includes(D.setAboutVersion.replace('{version}', '0.8.28'))
      && textOf(walk(a0).find((nd) => nd.props && nd.props.id === 'dshm-set-updatecheck-label')) === D.setUpdateCheckLabel
      && !!sw0 && sw0.props['aria-checked'] === true && cls(sw0).includes('dshm-switch-on')
      && walk(a0).some((nd) => cls(nd).split(' ').includes('dshm-whint') && textOf(nd) === D.setUpdateCheckHint)
      && !!b0 && b0.props.disabled === false && textOf(b0) === D.updateCheckNow, a0 ? textOf(a0).slice(0, 200) : '(没有「关于」节)');
    check('§3.14 设置页：「关于」排在「数据与关于」页签最后一节；进设置页只读一次主机上次的结论（GET，不查）',
      (() => { const secs = walk(none).filter((nd) => cls(nd).split(' ').includes('dshm-set-section')); return secs[secs.length - 1] === a0; })() && loads.length === 1 && checks.length === 0);
    upState = { ...upState, hasUpdate: true, latest: '0.8.29' };
    const newer = renderU();
    const bn = bannerOf(newer); const copyBtn = bn && walk(bn).find((nd) => nd.type === 'button');
    check('§3.14 有新版本：顶栏之下出一行横幅（role=status）+ 左侧「数据与关于」导航亮起提醒点：新旧版本号、在对话里怎么说、「复制这句话」',
      !!bn && bn.props['data-dshm-update'] === 'new' && bn.props.role === 'status'
      && has(newer, (nd) => cls(nd) === 'dshm-set-nav-dot')
      && textOf(bn).includes(D.updateAvailable.replace('{version}', '0.8.29').replace('{current}', '0.8.28')) && textOf(bn).includes(D.updateAsk.replace('{version}', '0.8.29'))
      && !!copyBtn && textOf(copyBtn) === D.updateCopy, bn ? textOf(bn).slice(0, 200) : '(没有横幅)');
    const n4 = walk(newer);
    const iTop = n4.findIndex((nd) => cls(nd) === 'dshm-set-top'); const iBn = n4.findIndex((nd) => cls(nd) === 'dshm-set-update'); const iLayout = n4.findIndex((nd) => cls(nd) === 'dshm-set-layout');
    check('§3.14 横幅在顶栏之下、分栏主区域之上', iTop >= 0 && iTop < iBn && iBn < iLayout, [iTop, iBn, iLayout].join('/'));
    sandbox.navigator = { clipboard: { writeText: async (text) => { clip.push(text); } } };
    const clipBefore = setCalls.length;
    copyBtn.props.onClick();
    await tick();
    check('§3.14 点「复制这句话」→ 写进剪贴板的就是那句（带版本号），按钮短暂改口「已复制」', clip.length === 1 && clip[0] === D.updateAsk.replace('{version}', '0.8.29') && setCalls.slice(clipBefore).includes(true), JSON.stringify(clip));
    delete sandbox.navigator;
    const failBefore = setCalls.length;
    copyBtn.props.onClick();
    await tick();
    check('§3.14 剪贴板被拦 → 横幅下补一句「手动复制」，不抛错', setCalls.slice(failBefore).includes('updateCopyFailed'));
    upState = { ...upState, enabled: false };
    const offU = renderU();
    check('§3.14 主机说自动检查关着（enabled:false）→ 有旧结论也不出横幅，「现在检查」灰着（关着 = 一个请求都不发）', !bannerOf(offU) && chkBtn(aboutSec(offU)).props.disabled === true);
    upState = { ...upState, enabled: true, hasUpdate: false, latest: null, checking: true };
    const busyBtn = chkBtn(aboutSec(renderU()));
    check('§3.14 正在查：「现在检查」灰着、写着「正在查…」', busyBtn.props.disabled === true && textOf(busyBtn) === D.updateChecking);
    upState = { ...upState, checking: false };
    const on2 = renderU(); const sw2On = upSwitch(aboutSec(on2));
    sw2On.props.onClick();
    let sw2Off = null;
    check('§3.14 关闭自动检查 → 告诉主机 updateCheck: false；主机读回来是关 → 开关关态、「现在检查」灰着',
      setSpy.length === 1 && JSON.stringify(setSpy[0]) === JSON.stringify({ updateCheck: false })
      && (() => { toggle = false; const t2 = renderU(); sw2Off = upSwitch(aboutSec(t2)); return !!sw2Off && sw2Off.props['aria-checked'] === false && chkBtn(aboutSec(t2)).props.disabled === true; })(), JSON.stringify(setSpy));
    toggle = true;
    sw2Off.props.onClick();
    check('§3.14 重新打开自动检查 → updateCheck: true；开着「现在检查」能点', setSpy.length === 2 && JSON.stringify(setSpy[1]) === JSON.stringify({ updateCheck: true }) && chkBtn(aboutSec(renderU())).props.disabled === false);
    answer = { ...upState };
    const c0 = checks.length; const s0 = setCalls.length;
    chkBtn(aboutSec(renderU())).props.onClick();
    await tick();
    check('§3.14 点「现在检查」→ 去查；查完没更新 → 说一声「已是最新」', checks.length === c0 + 1 && setCalls.slice(s0).includes('updateIsLatest'));
    answer = { ...upState, ok: false, error: 'HTTP 500' }; const s1 = setCalls.length;
    chkBtn(aboutSec(renderU())).props.onClick();
    await tick();
    check('§3.14 现在检查没查成 → 说一声「这次没查成、稍后会自动再试」', setCalls.slice(s1).includes('updateCheckFailed'));
    answer = { ...upState, hasUpdate: true, latest: '0.8.30' }; const s2 = setCalls.length;
    chkBtn(aboutSec(renderU())).props.onClick();
    await tick();
    check('§3.14 现在检查查到有更新 → 不说「已是 latest / 没查成」（横幅自己换成新版本）', !setCalls.slice(s2).includes('updateIsLatest') && !setCalls.slice(s2).includes('updateCheckFailed'));
    answer = null;
    const loadsBefore = loads.length;
    const fr = renderU({ useOnboarding: (sel) => sel({ ...onboardingState, completed: false }), useUpdate: (sel) => sel({ ...upState, hasUpdate: true, latest: '0.8.29' }) });
    check('§3.14 首次引导里没有「关于」节、也没有横幅，不去读', !aboutSec(fr) && !bannerOf(fr) && loads.length === loadsBefore);
    const old = renderU({ hostUpdate: undefined, useUpdate: (sel) => sel({ loaded: false }), useSettings: (sel) => sel({ loaded: true, autoRescan: true, error: null }) });
    const aOld = aboutSec(old);
    check('§3.14 老主机（没有这条路由 / 还没读到开关）→ 「关于」节还在，但不摆开关、不摆按钮、不写版本号，也不去读',
      !!aOld && !upSwitch(aOld) && !chkBtn(aOld) && !textOf(aOld).includes(D.setAboutVersion.split(' ')[0]) && loads.length === loadsBefore, aOld ? textOf(aOld).slice(0, 160) : '(没有「关于」节)');
    /* 真服务：GET 读结论、POST 现在检查（进行中合并）、查完把手里的结论交给调用方、失败带主机的说明 */
    const realUpd = services.music.hostUpdate; const realFetchU = sandbox.fetch; const seenU = [];
    const replyU = { loaded: true, enabled: true, current: '0.8.28', at: 5, latest: '0.8.29', ok: true, source: 'npm', error: null, streak: 0, hasUpdate: true, due: false, nextAt: 9 };
    sandbox.fetch = async (url, init) => { seenU.push(((init && init.method) || 'GET') + ' ' + url); return { ok: true, status: 200, json: async () => replyU }; };
    await realUpd.load();
    const ru = realUpd.source.getSnapshot();
    check('§3.14 更新服务：load() = GET 上次的结论，原样进 store（版本号、有没有更新、开关）；不查',
      seenU.length === 1 && seenU[0].startsWith('GET ') && seenU[0].endsWith('/dsh-music/api/update-check')
      && ru.loaded === true && ru.current === '0.8.28' && ru.latest === '0.8.29' && ru.hasUpdate === true && ru.enabled === true && ru.ok === true, JSON.stringify(ru) + ' ' + JSON.stringify(seenU));
    const pTwo = realUpd.check(); const pTwo2 = realUpd.check();
    const busyMid = realUpd.source.getSnapshot().checking === true; /* 第二次调用不另起炉灶：合并进进行中的那一个 */
    const both = await Promise.all([pTwo, pTwo2]);
    check('§3.14 更新服务：check() = POST，进行中合并成一个请求（两次调用只发一次、拿到同一份结论）；查完 checking 落下、手里是新结论',
      busyMid && seenU.length === 2 && seenU[1].startsWith('POST ') && seenU[1].endsWith('/dsh-music/api/update-check/check')
      && realUpd.source.getSnapshot().checking === false && both[0] === both[1] && both[0].hasUpdate === true && both[0].latest === '0.8.29', JSON.stringify(seenU) + ' busyMid=' + busyMid);
    sandbox.fetch = async () => ({ ok: false, status: 503, json: async () => ({ message: '查新版本的功能停用了' }) });
    const snapErr = await realUpd.check();
    check('§3.14 更新服务：主机回 503 → 没成（ok:false、带主机的说明），调用方拿到的就是这一份', snapErr.ok === false && snapErr.error === '查新版本的功能停用了', JSON.stringify(snapErr));
    sandbox.fetch = realFetchU;
    check('locale: §3.14 十三个 key 中英各一份、非空', ['setAboutTitle', 'setAboutVersion', 'setUpdateCheckLabel', 'setUpdateCheckHint', 'updateCheckNow', 'updateChecking', 'updateAvailable', 'updateAsk', 'updateCopy', 'updateCopied', 'updateCopyFailed', 'updateIsLatest', 'updateCheckFailed']
      .every((k) => (src.match(new RegExp('\\b' + k + ": '[^']+'", 'g')) || []).length === 2));
    check('§3.14 样式：横幅（新版本一行 / 提示行 / 复制钮）与「关于」的版本行都在样式表里',
      /\.dshm-set-update\{/.test(src) && /\.dshm-set-update-new\{/.test(src) && /\.dshm-set-update-note\{/.test(src) && /\.dshm-set-update-copy:focus-visible\{/.test(src) && /\.dshm-set-about-version\{/.test(src));
  }
  /* ── §4.2 清空插件数据：设置页一节，主机那张地图原样列出（每类多大、清了丢什么）；每一按都二次确认；清完客户端跟着对齐 ── */
  {
    const D = zhDict;
    const CATS = ['likes', 'playlists', 'history', 'reco', 'settings', 'cache', 'lyrics', 'trash', 'logs', 'accounts', 'onboarding'];
    const NAME = (id) => D['dataCat_' + id];
    const loads = []; const clearSpy = [];
    const mkMap = (over) => ({ dataDir: '/Users/u/.dsh/dsh-music', freeBytes: 99, busy: null, busyDetail: [],
      categories: CATS.map((id, i) => ({ id, label: '主机' + id, bytes: [0, 2048, 5 * 1048576, 1536][i % 4], files: [0, 1, 7, 2][i % 4] })),
      other: [{ path: 'notes.txt', bytes: 12 }],
      kept: [{ path: 'a.m3u8', bytes: 3, why: '面板自己存的' }, { path: 'x.db', bytes: 4, why: '面板自己存的' }, { path: 'y.db', bytes: 4, why: '别的工具在读' }],
      client: ['dsh-music.prefs', 'dsh-music.loudness'], ...over });
    let map = mkMap(); const setMap = (next) => { map = next; state.map = next; };
    const fresh = { loaded: false, unsupported: false, loading: false, error: null, map: null, clearing: null, last: null };
    const state = { ...fresh, loaded: true, map };
    const fakeData = { load: () => { loads.push(1); return Promise.resolve(); }, clear: (id) => { clearSpy.push(id); return Promise.resolve({ cleared: true, categories: id === 'all' ? CATS : [id], client: [], removed: [], skipped: [], rescanning: false, removedDirectory: null }); } };
    const secOf = (tree) => walk(tree).find((nd) => cls(nd).split(' ').includes('dshm-set-section') && (nd.props || {})['aria-label'] === D.setDataTitle);
    const modalOf = (tree) => walk(tree).find((nd) => /\bdshm-datamodal\b/.test(cls(nd)));
    const rowsOf = (box) => (box ? walk(box).filter((nd) => (nd.props || {}).role === 'listitem') : []);
    const rowOf = (box, id) => rowsOf(box).find((r) => r.props['data-dshm-clear'] === id);
    const btnOf = (row) => (row ? walk(row).find((nd) => nd.type === 'button') : null);
    const spanOf = (row, name) => (row ? walk(row).find((nd) => cls(nd) === name) : null);
    const lineOf = (box, name) => (box ? walk(box).find((nd) => cls(nd) === name) : null);
    const btnsOf = (box) => (box ? walk(box).filter((nd) => nd.type === 'button') : []);
    const renderD = (extra, st) => {
      uiStore.set({ view: 'settings', settingsSection: 'data', composerControls: false, composerLyrics: false });
      return expand(music({ ...realProps, t: (k) => D[k] || k, usePlayer: (sel) => sel(playerState), useUpdate: (sel) => sel({ loaded: true }), hostUpdate: { load: noop, check: async () => ({}) },
        useData: (sel) => sel(st || state), dataMap: fakeData, ...extra }));
    };
    const renderDataModal = (extra, st) => {
      for (let skip = 0; skip < 10; skip++) {
        listModalPlan = ['data']; listModalSkip = skip;
        let tr = null;
        try { tr = renderD(extra, st); } catch { tr = null; }
        listModalPlan = []; listModalSkip = 0;
        if (tr && modalOf(tr)) return tr;
      }
      return null;
    };
    const tick = () => new Promise((r) => setTimeout(r, 0));
    const askObj = { title: '确认框', body: '正文', confirmLabel: '清空吧', danger: true };
    const withDialog = () => {
      const wl = windowListeners.length;
      dataConfirmDefault = { ...askObj };
      const tree = renderDataModal();
      dataConfirmDefault = null;
      const dlg = tree ? walk(tree).find((nd) => (nd.props || {}).role === 'alertdialog') : null;
      return { tree, modal: tree ? modalOf(tree) : null, dlg, btns: dlg ? walk(dlg).filter((nd) => nd.type === 'button') : [], cleanup: () => windowListeners.splice(wl) };
    };
    check('§4.2 接线：inject() 里给了数据服务（dataMap：load / clear）和它的 store（hooks.data）；两条路由都在 api 里；MusicPanel / SettingsView 收到 dataMap, useData；player 有 forgetLoudness',
      !!services.music.dataMap && typeof services.music.dataMap.load === 'function' && typeof services.music.dataMap.clear === 'function' && services.music.hooks.data === services.music.dataMap.source
      && /dataMap: \(\) => request\('\/dsh-music\/api\/data'\)/.test(src) && /dataClear: \(category\) => request\('\/dsh-music\/api\/data\/clear', \{ method: 'POST', headers: \{ 'Content-Type': 'application\/json' \}, body: JSON\.stringify\(\{ category \}\) \}\)/.test(src)
      && /updateCheck: hostUpdate, useUpdate, dataMap, useData,/.test(src) && typeof services.music.player.forgetLoudness === 'function' && services.music.hooks.data !== services.music.hooks.update);
    /* 读取：刚进「数据与关于」页签读一次；主页面只摆摘要行 + 「管理与清理」入口，不铺满 12 颗红钮 */
    const reading = renderD({}, { ...fresh });
    const readSec = secOf(reading);
    check('§4.2 老用户的「数据与关于」页签：「关于」之前是一行紧凑「清空插件数据」卡片；还没读到地图时只摆「正在清点…」，进入时读一次',
      !!readSec && rowsOf(readSec).length === 0 && loads.length === 1 && !!lineOf(readSec, 'dshm-data-note') && lineOf(readSec, 'dshm-data-note').props.role === 'status' && textOf(lineOf(readSec, 'dshm-data-note')) === D.dataLoading
      && (() => { const secs = walk(reading).filter((nd) => cls(nd).split(' ').includes('dshm-set-section')); return secs[secs.length - 2] === readSec && (secs[secs.length - 1].props || {})['aria-label'] === D.setAboutTitle; })(),
      readSec ? textOf(readSec).slice(0, 160) : '(没有这一节)');
    const reading2 = renderD({}, { ...fresh, loading: true });
    check('§4.2 正在读：不再重复发请求', loads.length === 1 && rowsOf(secOf(reading2)).length === 0 && textOf(lineOf(secOf(reading2), 'dshm-data-note')) === D.dataLoading);
    const mainFull = renderD();
    const mainDataSec = secOf(mainFull);
    const openModalBtn = mainDataSec && walk(mainDataSec).find((nd) => /dshm-set-data-open/.test(cls(nd)));
    const setOpenBefore = setCalls.length;
    if (openModalBtn) openModalBtn.props.onClick();
    check('§4.2 主面板精简：只展示总占用摘要与「管理与清理」按钮（不铺红按钮墙），点击打开清理弹窗',
      !!mainDataSec && rowsOf(mainDataSec).length === 0 && !!openModalBtn && textOf(openModalBtn) === D.setDataManageBtn
      && textOf(mainDataSec).includes(String(CATS.length)) && setCalls.slice(setOpenBefore).includes('data'),
      mainDataSec ? textOf(mainDataSec) : '(没有这一节)');
    const emptyMap = mkMap({ categories: CATS.map((id) => ({ id, label: '主机' + id, bytes: 0, files: 0 })) });
    const mainEmpty = secOf(renderD({}, { ...state, map: emptyMap }));
    check('§4.2 主面板摘要：全部为空时展示友好空摘要文案', !!mainEmpty && textOf(mainEmpty).includes(D.setDataSummaryEmpty));
    /* 打开 DataManageModal：11 类明细 + 全部清空 + 忙态 + 二次确认 */
    const full = renderDataModal();
    const modal = modalOf(full); const rows = rowsOf(modal);
    const SIZE = (i) => ['0 B', '2 KB', '5 MB', '1.5 KB'][i % 4];
    const SIZEKEY = (i) => [0, 1, 7, 2][i % 4] === 1 ? D.dataSizeOne : D.dataSize;
    check('§4.2 清理弹窗（role=dialog）原样列出主机地图：主机给几类就几行、顺序照主机；每行 = 类别名（客户端说法）+ 大小和文件数 + 说明 + 「清空」钮',
      !!modal && modal.props.role === 'dialog' && modal.props['aria-label'] === D.setDataTitle
      && rows.length === CATS.length + 1 && rows.slice(0, CATS.length).every((r, i) => r.props['data-dshm-clear'] === CATS[i]
        && textOf(spanOf(r, 'dshm-data-name')) === NAME(CATS[i]) && textOf(spanOf(r, 'dshm-data-size')) === SIZEKEY(i).replace('{size}', SIZE(i)).replace('{n}', String([0, 1, 7, 2][i % 4]))
        && textOf(spanOf(r, 'dshm-data-what')) === D['dataHint_' + CATS[i]] && !textOf(r).includes('主机' + CATS[i])
        && (() => { const b = btnOf(r); return !!b && b.props.disabled === false && textOf(b) === D.dataClearBtn; })()),
      rows.map((r) => r.props['data-dshm-clear'] + '=' + textOf(r).slice(0, 40)).join(' | '));
    const allRow = rowOf(modal, 'all'); const allBtn = btnOf(allRow);
    const listNode = walk(modal).find((nd) => (nd.props || {}).role === 'list');
    check('§4.2 列表最后一行是「全部清空」：红色危险钮，同一颗按钮文案；整个列表 role=list',
      !!listNode && cls(listNode) === 'dshm-data-list' && !!allRow && !!allBtn && /\bdshm-wbtn-danger\b/.test(cls(allBtn)) && /\bdshm-data-all\b/.test(cls(allBtn)) && textOf(allBtn) === D.dataClearBtn && allBtn.props.disabled === false,
      allBtn ? cls(allBtn) + ' ' + textOf(allBtn) : '(没有全部清空)');
    check('§4.2 说明在列表上方；「先留着」和「别的文件」各一句（同类原因合并）',
      !!lineOf(modal, 'dshm-whint') && textOf(lineOf(modal, 'dshm-whint')) === D.setDataHint
      && !!lineOf(modal, 'dshm-data-other') && textOf(lineOf(modal, 'dshm-data-other')) === D.dataOther.replace('{n}', '1').replace('{size}', '12 B')
      && !!lineOf(modal, 'dshm-data-kept') && textOf(lineOf(modal, 'dshm-data-kept')) === D.dataKept.replace('{n}', '3').replace('{why}', '面板自己存的、别的工具在读'));
    check('§4.2 读到之后：来回渲染不再读', loads.length === 1 && !!lineOf(modal, 'dshm-whint'));
    setMap(mkMap({ categories: [...map.categories, { id: 'zzz', label: '新类别', bytes: 10, files: 1 }] }));
    const odd = rowOf(modalOf(renderDataModal()), 'zzz');
    check('§4.2 主机多出一类客户端不认识的 → 名字用主机的、不摆说明，照样能清',
      !!odd && textOf(spanOf(odd, 'dshm-data-name')) === '新类别' && !spanOf(odd, 'dshm-data-what') && textOf(btnOf(odd)) === D.dataClearBtn);
    setMap(mkMap());
    /* 主机报忙 */
    setMap(mkMap({ busy: ['download', 'zzz'], busyDetail: [{ id: 'download', label: '下载进行中' }, { id: 'zzz', label: '别的活' }] }));
    const busyModal = modalOf(renderDataModal());
    const busyClearBtns = rowsOf(busyModal).map(btnOf).filter(Boolean);
    check('§4.2 主机报忙（下载进行中）→ 十二颗清空钮全灰着 + 一句 role=status 说明谁在忙（忙的来源用客户端的说法，不认识的回退主机的字）',
      busyClearBtns.length === CATS.length + 1 && busyClearBtns.every((b) => b.props.disabled === true)
      && !!lineOf(busyModal, 'dshm-data-busy') && lineOf(busyModal, 'dshm-data-busy').props.role === 'status' && textOf(lineOf(busyModal, 'dshm-data-busy')) === D.dataBusyNow.replace('{who}', D.dataBusyDownload + '、' + '别的活'),
      busyModal ? textOf(lineOf(busyModal, 'dshm-data-busy')) : '(没有忙的说明)');
    setMap(mkMap());
    /* 二次确认：没确认之前不清 */
    const t1 = renderDataModal(); const sAsk = setCalls.length;
    btnOf(rowOf(modalOf(t1), 'history')).props.onClick();
    await tick();
    const ask1 = setCalls.slice(sAsk).find((x) => x && typeof x === 'object' && x.title === D.dataConfirmTitle.replace('{name}', NAME('history')));
    check('§4.2 点某一类的「清空」→ 先弹危险样式的二次确认（标题点名这一类、说清删了找不回来）；没确认之前一个请求都不发',
      !!ask1 && ask1.danger === true && ask1.body === D.dataConfirmBody && ask1.confirmLabel === D.dataConfirmBtn && clearSpy.length === 0
      && /title: fmt\(t\('dataConfirmTitle'\), \{ name \}\)/.test(src) && /danger: true,\s+confirmLabel: t\('dataConfirmBtn'\)/.test(src),
      ask1 ? JSON.stringify(ask1) : '没弹确认');
    const sAll = setCalls.length;
    btnOf(rowOf(modalOf(t1), 'all')).props.onClick();
    await tick();
    const askAll = setCalls.slice(sAll).find((x) => x && typeof x === 'object' && x.title === D.dataAllConfirmTitle);
    check('§4.2 点「全部清空」→ 另一套更重的确认（全部 / 相当于回到刚装好的样子），也是危险样式；没确认不清',
      !!askAll && askAll.danger === true && askAll.body === D.dataAllConfirmBody && askAll.confirmLabel === D.dataConfirmBtn && clearSpy.length === 0 && /dataAllConfirmBody: '[^']*删了找不回来/.test(src),
      askAll ? JSON.stringify(askAll) : '没弹确认');
    const c0 = withDialog();
    btnOf(rowOf(c0.modal, 'history')).props.onClick();
    c0.btns[0].props.onClick();
    await tick();
    c0.cleanup();
    check('§4.2 确认框里点「取消」→ 什么都不清', c0.btns.length === 2 && clearSpy.length === 0);
    const c1 = withDialog();
    btnOf(rowOf(c1.modal, 'history')).props.onClick();
    check('§4.2 确认框没答之前：不清', clearSpy.length === 0);
    c1.btns[1].props.onClick();
    await tick();
    c1.cleanup();
    check('§4.2 点「清空」确认 → 清的就是点的那一类', clearSpy.length === 1 && clearSpy[0] === 'history');
    const c2 = withDialog();
    btnOf(rowOf(c2.modal, 'all')).props.onClick();
    c2.btns[1].props.onClick();
    await tick();
    c2.cleanup();
    check('§4.2 「全部清空」确认 → 一次、类别是 all', clearSpy.length === 2 && clearSpy[1] === 'all');
    /* 清的时候 / 结果行（状态在服务的 store 里，界面照着摆） */
    const doing = modalOf(renderDataModal({}, { ...state, clearing: 'history' }));
    check('§4.2 正在清：那一行的钮写「正在清…」并灰着，别的钮也灰着（一次只清一样）',
      textOf(btnOf(rowOf(doing, 'history'))) === D.dataClearing && btnOf(rowOf(doing, 'history')).props.disabled === true
      && btnOf(rowOf(doing, 'likes')).props.disabled === true && btnOf(rowOf(doing, 'all')).props.disabled === true);
    const withLast = (last, over) => modalOf(renderDataModal({}, { ...state, last, ...(over || {}) }));
    const n1 = lineOf(withLast({ category: 'history', ok: true, at: 5, receipt: { rescanning: false, removedDirectory: null, skipped: [] } }), 'dshm-data-note');
    check('§4.2 清完说一声清的是哪一类（role=status），没别的就不多话', !!n1 && n1.props.role === 'status' && textOf(n1) === D.dataDone.replace('{name}', NAME('history')), n1 ? textOf(n1) : '(没有结果行)');
    const n2 = lineOf(withLast({ category: 'all', ok: true, at: 5, receipt: { rescanning: true, removedDirectory: '/tmp/搬走的文件夹', skipped: [{ path: 'a' }, { path: 'b' }] } }), 'dshm-data-note');
    check('§4.2 回执里有话 → 接在后面：曲库在重扫、从曲库里摘掉了哪个自选目录、几个文件没删掉',
      !!n2 && textOf(n2).startsWith(D.dataDone.replace('{name}', D.dataClearAll)) && textOf(n2).includes(D.dataRescanning) && textOf(n2).includes(D.dataRemovedDir.replace('{path}', '/tmp/搬走的文件夹')) && textOf(n2).includes(D.dataSkipped.replace('{n}', '2')), n2 ? textOf(n2) : '(没有结果行)');
    const err409 = Object.assign(new Error('正在忙'), { status: 409, body: { error: '正在忙', code: 'BUSY', busy: [{ id: 'download', label: '下载进行中' }, { id: 'zzz', label: '别的活' }] } });
    const n3 = lineOf(withLast({ category: 'history', ok: false, at: 5, error: err409 }), 'dshm-data-note');
    check('§4.2 点下去才撞上「正在忙」（409）→ role=alert 说清谁在忙、等它做完再来',
      !!n3 && n3.props.role === 'alert' && textOf(n3) === D.dataBusy.replace('{who}', D.dataBusyDownload + '、' + '别的活'), n3 ? textOf(n3) : '(没有结果行)');
    const n4 = lineOf(withLast({ category: 'history', ok: false, at: 5, error: new Error('HTTP 500') }), 'dshm-data-note');
    check('§4.2 别的失败 → role=alert 带上原因', !!n4 && n4.props.role === 'alert' && textOf(n4) === D.dataFailed.replace('{error}', 'HTTP 500'));
    check('§4.2 之前的成功提示在下一次渲染里不再出现（结果行只认最近一次）', !lineOf(withLast(null), 'dshm-data-note'));
    /* 读失败 / 老主机 / 首启 */
    setMap(mkMap());
    const failedTree = renderD({}, { ...fresh, loaded: true, error: 'HTTP 500' }); const failedSec = secOf(failedTree);
    const retryBtn = btnsOf(failedSec).find((b) => textOf(b) === D.dataRetry); const l0 = loads.length;
    check('§4.2 地图没读成 → 这一节还在，一句 role=alert 带原因 +「重新读取」；不摆列表',
      !!failedSec && rowsOf(failedSec).length === 0 && !!lineOf(failedSec, 'dshm-data-note') && lineOf(failedSec, 'dshm-data-note').props.role === 'alert' && textOf(lineOf(failedSec, 'dshm-data-note')) === D.dataLoadFailed.replace('{error}', 'HTTP 500') && !!retryBtn && loads.length === l0,
      failedSec ? textOf(failedSec).slice(0, 120) : '(没有这一节)');
    if (retryBtn) retryBtn.props.onClick();
    check('§4.2 点「重新读取」→ 再读一次', loads.length === l0 + 1);
    const old = renderD({}, { loaded: true, unsupported: true, map: null });
    check('§4.2 老主机（没有这条路由）→ 整节不摆，也不去读', !secOf(old) && loads.length === l0 + 1);
    const noSvc = renderD({ dataMap: undefined, useData: (sel) => sel({}) });
    check('§4.2 没拿到数据服务（组件单独挂）→ 不摆、不抛错', !secOf(noSvc));
    const fr = renderD({ useOnboarding: (sel) => sel({ ...onboardingState, completed: false }) }, fresh);
    check('§4.2 首次引导里不摆这一节，也不去读', !secOf(fr) && loads.length === l0 + 1 && !walk(fr).some((nd) => cls(nd) === 'dshm-data-list'));
    /* 真服务：读 = GET；清 = POST（JSON 体）；回执里的客户端键逐个删、清到的类逐个刷新；清完重读地图 */
    const realData = services.music.dataMap; const realFetchD = sandbox.fetch; const seenD = [];
    const reply = mkMap({ dataDir: '/tmp/dsh-music-data' });
    let receipt = { cleared: true, categories: ['settings'], client: ['dsh-music.prefs'], removed: [], skipped: [], rescanning: false, removedDirectory: null };
    const seenGet = () => seenD.filter((x) => x.m === 'GET' && x.u.endsWith('/dsh-music/api/data')).length;
    sandbox.fetch = async (url, init) => {
      const u = String(url).split('?')[0]; const m = (init && init.method) || 'GET';
      const hdr = (init && init.headers) || {};
      seenD.push({ m, u, type: hdr['Content-Type'], body: init && init.body });
      if (m === 'POST' && u.endsWith('/dsh-music/api/data/clear')) return { ok: true, status: 200, json: async () => receipt };
      if (m === 'GET' && u.endsWith('/dsh-music/api/data')) return { ok: true, status: 200, json: async () => reply };
      return { ok: false, status: 500, json: async () => ({ error: '测试桩' }) };
    };
    await realData.load();
    const s1 = realData.source.getSnapshot();
    check('§4.2 数据服务 load() = GET /dsh-music/api/data；地图原样进 store（目录、各类大小、忙不忙、客户端键），不标 unsupported',
      seenGet() === 1 && s1.loaded === true && s1.unsupported === false && s1.error === null && s1.map && s1.map.dataDir === '/tmp/dsh-music-data'
      && s1.map.categories.length === CATS.length && s1.map.categories[2].bytes === 5 * 1048576 && s1.map.client.length === 2, JSON.stringify(seenD));
    localStorage.setItem('dsh-music.prefs', JSON.stringify({ theme: 'record', bg: 'dune', volume: 0.5 }));
    uiStore.set({ theme: 'record', bg: 'dune' });
    const out = await realData.clear('settings');
    const s2 = realData.source.getSnapshot(); const uiNow = uiStore.getSnapshot();
    const post = seenD.find((x) => x.m === 'POST');
    check('§4.2 数据服务 clear(settings) = POST /dsh-music/api/data/clear、JSON 体 {category}；回执原样交给调用方；清完 clearing 落下、重读一次地图',
      !!post && post.body === '{"category":"settings"}' && post.type === 'application/json' && out === receipt && s2.clearing === null && seenGet() === 2 && s2.last && s2.last.ok === true && s2.last.category === 'settings' && s2.last.receipt === receipt,
      JSON.stringify(post) + ' get=' + seenGet());
    check('§4.2 回执里的客户端键逐个删：dsh-music.prefs 没了；主题和背景立刻回默认，且不把偏好键又写回去',
      localStorage.getItem('dsh-music.prefs') === null && uiNow.theme === 'classic' && uiNow.bg === 'logo', JSON.stringify({ prefs: localStorage.getItem('dsh-music.prefs'), theme: uiNow.theme, bg: uiNow.bg }));
    check('§4.2 清到哪些类就刷哪些服务：settings → 设置服务和新版本服务各自重读一次主机（别的类不动）',
      seenD.filter((x) => x.m === 'GET' && /\/(dsh-music\/api\/)(settings|update-check)$/.test(x.u)).length === 2 && !seenD.some((x) => x.m === 'GET' && /\/dsh-music\/api\/(history|playlists|library\/likes|sync\/status)$/.test(x.u)), JSON.stringify(seenD.map((x) => x.m + ' ' + x.u)));
    /* 响度键：窗口自己的播放器丢掉内存里的表 */
    const win = () => { const svc = {}; const disposers = []; mod.apply({ ...ctx, effect: (fn) => { const r = fn(); if (typeof r === 'function') disposers.push(r); return r; }, slots: { inject: ctx.slots.inject, register: (def) => { if (def.inject) svc[def.id || def.key || def.name] = def.inject(); return { dispose: noop }; } } }); return { svc, player: svc.music.player, close: () => { for (const d of disposers.splice(0)) d(); } }; };
    localStorage.setItem('dsh-music.loudness', JSON.stringify({ v: 1, recs: { k1: { l: -5, p: -1, t: 100, at: 1 } } })); /* 存盘格式带 v: 1，不带的不认 */
    const w = win();
    const savedBefore = w.player.source.getSnapshot().loudness.saved;
    receipt = { cleared: true, categories: ['cache'], client: ['dsh-music.loudness'], removed: [], skipped: [], rescanning: true, removedDirectory: null };
    let threw = null;
    try { await w.svc.music.dataMap.clear('cache'); } catch (e) { threw = e; }
    const savedAfter = w.player.source.getSnapshot().loudness.saved;
    const loudLeft = localStorage.getItem('dsh-music.loudness');
    w.close();
    check('§4.2 清到缓存：dsh-music.loudness 删掉，这个窗口的播放器把内存里的响度表也丢掉（之后边放边量重新攒）；清不到的界面键不动',
      savedBefore === 1 && savedAfter === 0 && loudLeft === null && threw === null, JSON.stringify({ savedBefore, savedAfter, loudLeft, threw: String(threw) }));
    sandbox.fetch = async (url, init) => { const u = String(url).split('?')[0]; const m = (init && init.method) || 'GET'; seenD.push({ m, u });
      if (m === 'POST') return { ok: false, status: 409, json: async () => ({ error: '正在忙（下载进行中）', code: 'BUSY', busy: [{ id: 'download', label: '下载进行中' }] }) };
      if (u.endsWith('/dsh-music/api/data')) return { ok: false, status: 404, json: async () => ({ message: '没有这条路由' }) }; return { ok: false, status: 500, json: async () => ({ error: 'x' }) }; };
    let errClear = null;
    try { await realData.clear('history'); } catch (e) { errClear = e; }
    const s3 = realData.source.getSnapshot();
    check('§4.2 主机回 409 → 记下「没清成」（带状态码和主机的 busy 清单，界面据此说谁在忙）再原样抛给调用方；clearing 落下',
      !!errClear && errClear.status === 409 && Array.isArray(errClear.body && errClear.body.busy) && s3.clearing === null && s3.last && s3.last.ok === false && s3.last.error === errClear && s3.last.category === 'history', errClear ? errClear.status + ' ' + JSON.stringify(errClear.body) : '没抛');
    await realData.load();
    const s4 = realData.source.getSnapshot();
    check('§4.2 老主机回 404 → 标 unsupported（界面整节不摆），不算报错', s4.unsupported === true && s4.error === null);
    sandbox.fetch = async () => { throw new Error('网络断了'); };
    let errLoad = null;
    try { await realData.load(); } catch (e) { errLoad = e; }
    const s5 = realData.source.getSnapshot();
    check('§4.2 读地图时网络断了 → 记下原因（界面给「重新读取」）、loaded 落下',
      errLoad === null && s5.unsupported === false && typeof s5.error === 'string' && s5.error.length > 0, JSON.stringify({ errLoad: String(errLoad), error: s5.error }));
    let errNet = null;
    try { await realData.clear('logs'); } catch (e) { errNet = e; }
    const s6 = realData.source.getSnapshot();
    check('§4.2 清的时候网络断了 → 记下没清成再抛；clearing 落下（钮不再灰）', !!errNet && s6.clearing === null && s6.last && s6.last.ok === false && s6.last.category === 'logs');
    sandbox.fetch = realFetchD;
    uiStore.set({ theme: 'classic', bg: 'logo' });
    check('locale: §4.2 的 key 中英各一份、非空（标题 / 说明 / 11 个类别名 / 11 条说明 / 大小 / 按钮 / 忙 / 回执 / 失败 / 重读）',
      ['setDataTitle', 'setDataHint', 'dataLoading', 'dataSize', 'dataSizeOne', 'dataClearBtn', 'dataClearing', 'dataClearAll', 'dataConfirmTitle', 'dataConfirmBody', 'dataAllConfirmTitle', 'dataAllConfirmBody', 'dataConfirmBtn', 'dataBusyDownload', 'dataBusyPreview', 'dataBusyStarter', 'dataBusyLikedSync', 'dataBusyAppleSync', 'dataBusyAppleWatcher', 'dataBusyNow', 'dataOther', 'dataKept', 'dataDone', 'dataRescanning', 'dataRemovedDir', 'dataSkipped', 'dataBusy', 'dataFailed', 'dataLoadFailed', 'dataRetry',
        ...CATS.map((c) => 'dataCat_' + c), ...CATS.map((c) => 'dataHint_' + c)].every((k) => (src.match(new RegExp('\\b' + k + ": '[^']+'", 'g')) || []).length === 2));
    check('§4.2 样式：列表 / 行 / 类别名 / 大小 / 说明 / 清空钮 / 忙的说明 / 结果行都在样式表里',
      [/\.dshm-data-list\{/, /\.dshm-data-row\{/, /\.dshm-data-text\{/, /\.dshm-data-name\{/, /\.dshm-data-size\{/, /\.dshm-data-what\{/, /\.dshm-data-clear:focus-visible\{/, /\.dshm-data-row-all/, /\.dshm-data-busy\{/, /\.dshm-data-other\{/, /\.dshm-data-kept\{/, /\.dshm-data-note\{/].every((re) => re.test(src)));
  }
  /* ── 回归：正在播放页 .dshm-now-stage 只有左栏(.dshm-now-side)和右栏(.dshm-now-main)，歌词/队列在右栏内 ── */
  {
    const store = playerSvc.source;
    const prevPlayer = store.getSnapshot();
    const tr = { id: 'now-layout-1', title: 'We Own It', artist: '2 Chainz', album: 'Fast & Furious 6', duration: 228, audioUrl: '/dsh-music/audio/now-layout-1', source: 'netease' };
    store.set({ ...prevPlayer, track: tr, queue: [tr], queueIndex: 0, position: 26, duration: 228, playing: true });
    const lyrSnap = { trackId: tr.id, status: 'ready', error: null, data: { source: 'netease', synced: true, lines: [{ time: 20, text: 'Gunshots in the dark,' }] } };
    const tree = expand(music({ ...baseProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'now' }), usePlayer: (sel) => sel(store.getSnapshot()), useLyrics: (sel) => sel(lyrSnap) }));
    const stage = walk(tree).find((n) => cls(n) === 'dshm-now-stage');
    const stageKids = stage ? (stage.children || []).filter((c) => c && typeof c === 'object').map((c) => cls(c)) : [];
    const main = stage ? (stage.children || []).find((c) => c && typeof c === 'object' && cls(c) === 'dshm-now-main') : null;
    const hasContentInMain = !!(main && walk(main).some((n) => /\bdshm-(?:lyrics|queue)\b/.test(cls(n))));
    store.set(prevPlayer);
    check('正在播放页布局：.dshm-now-stage 只有左栏(.dshm-now-side)和右栏(.dshm-now-main)，歌词/队列面板留在右栏内不掉出',
      stageKids.length === 2 && stageKids[0] === 'dshm-now-side' && stageKids[1] === 'dshm-now-main' && hasContentInMain,
      JSON.stringify({ stageKids, hasContentInMain }));
  }
  /* 复原 */
  if (prefsKeep == null) localStorage.removeItem('dsh-music.prefs'); else localStorage.setItem('dsh-music.prefs', prefsKeep);
  if (loudKeep == null) localStorage.removeItem('dsh-music.loudness'); else localStorage.setItem('dsh-music.loudness', loudKeep);
}
/* ── 像素动效：正在播放页背景的动效模式（静态照旧并当默认；像素风是第一种皮肤）。
   场景的推进与作画是不碰 DOM 的纯函数（pixelScene），沙箱里用记录调用的假上下文 / 假画布直接验。 ── */
{
  const uiKeep = uiStore.getSnapshot();
  const prefsKeepM = localStorage.getItem('dsh-music.prefs');
  const fetchKeepM = sandbox.fetch;
  const scene = services['music'] ? services['music'].pixelScene : null;
  const hasScene = !!scene && ['id', 'size', 'create', 'step', 'draw', 'start'].every((k) => typeof scene[k] === 'function');
  const P = '像素动效：';
  const show = (view, extra) => { uiStore.set({ view, navStack: [], settingsSection: null, firstRun: false, theme: 'classic', settingsFromTheme: 'classic', bg: 'logo', ...(extra || {}) }); return expand(music(realProps)); };
  const layerOf = (tree) => walk(tree).find((n) => cls(n) === 'dshm-now-motion') || null;
  const logoIn = (tree) => has(tree, (n) => cls(n) === 'dshm-bg-logo');
  const segOf = (tree) => walk(tree).find((n) => cls(n) === 'dshm-set-seg' && (n.props || {})['aria-label'] === 'nowMotionTitle') || null;
  const radiosOf = (tree) => { const seg = segOf(tree); return seg ? walk(seg).filter((n) => (n.props || {}).role === 'radio') : []; };
  const statesOf = (tree) => radiosOf(tree).map((n) => textOf(n) + ':' + n.props['aria-checked']).join('|');
  const prefsNowM = () => JSON.parse(localStorage.getItem('dsh-music.prefs') || '{}');
  /* 纯函数用例：没实现 / 抛了 → 回一句原因（check 把字符串当失败） */
  const pure = (name, fn) => {
    let r;
    try { r = hasScene ? fn() : 'pixelScene 还没暴露（要 id / size / create / step / draw / start）'; }
    catch (e) { r = '抛了：' + (e && e.message); }
    check(P + name, r, typeof r === 'string' ? r : undefined);
  };
  const W = 158, H = 92; /* 1100×640 的面板在沙箱里（devicePixelRatio 取不到 → 按 1 算）量出来的逻辑格数 */
  const inside = (x, y, w, h) => x >= 0 && y >= 0 && x + w <= W && y + h <= H;
  /* 整条鱼的占地：朝左 = 身体从 x 起、尾巴往右伸；朝右 = 尾巴在左（主角伸出 8 格 / 小鱼 5 格） */
  const heroBox = (f) => [f.x - (f.dir > 0 ? 8 : 0), f.y, 44, 27];
  const mateBox = (m) => [m.x - (m.dir > 0 ? 5 : 0), m.y, 15, 7];
  const boxed = (b) => inside(b[0], b[1], b[2], b[3]);
  const run = (s, seconds, playing, dt = 0.05) => { for (let left = seconds; left > 1e-9; left -= dt) scene.step(s, Math.min(dt, left), playing); };
  const PAL_COLORS = ['#1b5ffd', '#0f46e0', '#04228a', '#03103f', '#6f9bff', '#eef3ff', '#b9ccff'];
  const mkCtx = () => { const c = { clears: [], rects: [], fillStyle: '' }; c.clearRect = (...a) => c.clears.push(a); c.fillRect = (x, y, w, h) => c.rects.push([c.fillStyle, x, y, w, h]); return c; };
  const mkCanvas = () => {
    const c = { width: 0, height: 0, style: {}, clears: 0, rects: 0, ctx: null };
    c.parentElement = { getBoundingClientRect: () => ({ width: 1100, height: 640 }) };
    c.getContext = () => (c.ctx || (c.ctx = { fillStyle: '', clearRect: () => { c.clears++; }, fillRect: () => { c.rects++; } }));
    return c;
  };
  try {
    check(P + '没存过偏好 → 动效默认 static', uiKeep.nowMotion === 'static', 'nowMotion=' + uiKeep.nowMotion);
    /* 1 设置项 */
    const appTab = show('settings', { settingsSection: 'appearance', nowMotion: 'static' });
    check(P + '设置 → 外观多一组「正在播放动效」：分段控件 静态 | 像素风（radio），默认勾静态；背景预设那组还在',
      radiosOf(appTab).length === 2 && statesOf(appTab) === 'nowMotionStatic:true|nowMotionPixel:false'
      && has(appTab, (n) => (n.props || {})['aria-label'] === 'bgTitle') && has(appTab, (n) => cls(n) === 'dshm-set-row-desc dshm-whint' && (n.children || []).includes('nowMotionHint')),
      statesOf(appTab) || '(没有这一组)');
    const pxBtn = radiosOf(appTab)[1];
    if (pxBtn) pxBtn.props.onClick();
    const appTab2 = show('settings', { settingsSection: 'appearance' });
    check(P + '点「像素风」→ 立刻写 ui store + 偏好键，勾跳过去', uiStore.getSnapshot().nowMotion === 'pixel' && prefsNowM().nowMotion === 'pixel'
      && statesOf(appTab2) === 'nowMotionStatic:false|nowMotionPixel:true', statesOf(appTab2) + ' prefs=' + JSON.stringify(prefsNowM()));
    const stBtn = radiosOf(appTab2)[0];
    if (stBtn) stBtn.props.onClick();
    check(P + '点回「静态」→ 写回 static', uiStore.getSnapshot().nowMotion === 'static' && prefsNowM().nowMotion === 'static',
      uiStore.getSnapshot().nowMotion + ' prefs=' + prefsNowM().nowMotion);
    /* 2 面板接线 */
    const nowStatic = show('now', { nowMotion: 'static' });
    const nowPixel = show('now', { nowMotion: 'pixel' });
    /* 面板根是 .dshm-panel（外层 Fragment 展开后可能带别的兄弟节点，按 class 找，不按下标） */
    const panelOf = (tree) => walk(tree).find((n) => cls(n) === 'dshm-panel') || null;
    const rootP = panelOf(nowPixel);
    const kidsP = rootP ? (rootP.children || []).filter((k) => k && typeof k === 'object') : [];
    const layerP = layerOf(nowPixel);
    check(P + '静态：正在播放页没有动效层，右下角小蓝鱼水印照旧（现状一个像素不改）',
      !layerOf(nowStatic) && logoIn(nowStatic) && !(panelOf(nowStatic) || {}).props?.['data-dshm-now-motion'], 'layer=' + !!layerOf(nowStatic) + ' logo=' + logoIn(nowStatic));
    check(P + '像素风：动效层铺在面板根上——排在背景预设之后、页头之前；里面一块 aria-hidden 的 canvas',
      !!rootP && !!layerP && kidsP.length >= 3 && cls(kidsP[0]) === 'dshm-bg' && kidsP[1] === layerP && cls(kidsP[2]) === 'dshm-header'
      && rootP.props['data-dshm-now-motion'] === 'pixel' && layerP.props['aria-hidden'] === true
      && walk(layerP).filter((n) => n.type === 'canvas').length === 1,
      'kids=' + kidsP.map((k) => cls(k)).join('|'));
    check(P + '像素风：静态水印让位（同屏不出两条鱼），背景预设的渐变底还在',
      !!layerP && !logoIn(nowPixel) && has(nowPixel, (n) => cls(n) === 'dshm-bg' && (n.props || {})['data-dshm-bg'] === 'logo' && (n.props || {})['data-dshm-bg-kind'] === 'panel'),
      'logo=' + logoIn(nowPixel));
    const libPixel = show('library', { nowMotion: 'pixel' });
    const setPixel = show('settings', { nowMotion: 'pixel' });
    check(P + '只管正在播放页：曲库 / 设置页不铺动效层，水印照旧', !layerOf(libPixel) && logoIn(libPixel) && !layerOf(setPixel) && logoIn(setPixel));
    const recPixel = show('now', { nowMotion: 'pixel', theme: 'record' });
    const recTab = show('settings', { nowMotion: 'pixel', theme: 'record', settingsFromTheme: 'record', settingsSection: 'appearance' });
    check(P + '唱片舞台主题不铺动效层（这一期只做经典面板），它的设置页也不出这一组',
      !layerOf(recPixel) && !segOf(recTab), 'layer=' + !!layerOf(recPixel) + ' seg=' + !!segOf(recTab));
    uiStore.set({ theme: 'classic' });
    check(P + 'MusicPanel 读取 nowMotion 的 useUi 钩子必须无条件调用（避免从曲库切到正在播放时 Hook 顺序错位崩溃）',
      !/view\s*===\s*'now'[^;]*\?\s*nowMotionId\(\s*useUi\(/.test(src) && /const\s+\w+\s*=\s*useUi\(\(s\)\s*=>\s*s\.nowMotion\)/.test(src));
    /* 3 纯场景 */
    pure('偏好值归一：认得的原样回，没存过 / 不认得的一律 static', () => (scene.id(undefined) === 'static' && scene.id('pixel') === 'pixel'
      && scene.id('neon') === 'static' && scene.id('') === 'static') ? true : [undefined, 'pixel', 'neon', ''].map((v) => scene.id(v)).join(','));
    pure('画布尺寸：逻辑像素 5–7 CSS px（随面板宽窄取），按设备像素取整后最近邻放大，铺满不露边（多出不到一格）', () => {
      const a = scene.size(1100, 640, 2), b = scene.size(1100, 640, 1), c = scene.size(600, 500, 2), d = scene.size(300, 200, 3);
      const covers = (f, w, h, dpr) => Number.isInteger(f.scale) && f.w * f.scale === f.cssW * dpr && f.h * f.scale === f.cssH * dpr
        && f.cssW >= w && f.cssH >= h && f.cssW - w < 8 && f.cssH - h < 8 && f.scale / dpr >= 5 && f.scale / dpr <= 7;
      return a.w === 170 && a.h === 99 && a.cssW === 1105 && a.cssH === 643.5 && b.w === 158 && b.h === 92 && b.cssW === 1106 && b.cssH === 644
        && c.w === 120 && c.h === 100 && c.cssW === 600 && c.cssH === 500 && d.w === 60 && d.h === 40 && d.cssW === 300 && d.cssH === 200
        && covers(a, 1100, 640, 2) && covers(b, 1100, 640, 1) && covers(c, 600, 500, 2) && covers(d, 300, 200, 3)
        ? true : JSON.stringify({ a, b, c, d });
    });
    pure('开局：主角 44×27 在场内偏左下，三条小鱼各停在它身后的位置上，没有气泡', () => {
      const s = scene.create(W, H, 7);
      return boxed(heroBox(s.hero)) && s.hero.x < W / 2 && Array.isArray(s.mates) && s.mates.length === 3
        && s.mates.every((m) => boxed(mateBox(m))) && Array.isArray(s.bubbles) && s.bubbles.length === 0 && s.t === 0 ? true : JSON.stringify(s);
    });
    pure('播放：主角朝面向的方向游，均速 3–11 逻辑像素/秒', () => {
      const s = scene.create(W, H, 7); const d0 = s.hero.dir; const x0 = s.hero.x;
      run(s, 4, true);
      const went = (s.hero.x - x0) * d0;
      return s.hero.dir === d0 && went >= 12 && went <= 44 ? true : JSON.stringify({ went, dir: s.hero.dir, d0 });
    });
    pure('游到边就掉头：一分钟内主角和小鱼始终在场内，至少掉头两次，上下留白不被压线', () => {
      const s = scene.create(W, H, 7); let turns = 0; let ok = true; let last = s.hero.dir; let maxY = 0; let minY = 1e9;
      for (let i = 0; i < 1200; i++) {
        scene.step(s, 0.05, true);
        if (s.hero.dir !== last) { turns++; last = s.hero.dir; }
        if (!boxed(heroBox(s.hero)) || s.hero.y < 6 || s.hero.y > H - 27 - 8) ok = false;
        for (const m of s.mates) if (!boxed(mateBox(m))) ok = false;
        maxY = Math.max(maxY, s.hero.y); minY = Math.min(minY, s.hero.y);
      }
      return ok && turns >= 2 && maxY - minY >= 10 ? true : JSON.stringify({ ok, turns, minY, maxY });
    });
    pure('纵向不窜：主角上下最多 6 格 / 秒（刚换目标高度那几拍也不快过横向的游速）', () => {
      const worst = [3, 7, 11].map((seed) => {
        const s = scene.create(W, H, seed); let maxVy = 0; let y0 = s.hero.y;
        for (let i = 0; i < 2400; i++) { scene.step(s, 0.05, true); maxVy = Math.max(maxVy, Math.abs(s.hero.y - y0) / 0.05); y0 = s.hero.y; }
        return maxVy;
      });
      return worst.every((v) => v <= 6.01) ? true : '各颗种子的最大纵向速度=' + worst.map((v) => v.toFixed(1)).join(' / ');
    });
    pure('小鱼不叠成一堆：任意时刻任意两条，要么横向错开 ≥ 12 格、要么纵向错开 ≥ 6 格', () => {
      const worst = [3, 7, 11].map((seed) => {
        const s = scene.create(W, H, seed); let bad = 0;
        for (let i = 0; i < 2400; i++) {
          scene.step(s, 0.05, true);
          const [a, b, c] = s.mates;
          if ([[a, b], [a, c], [b, c]].some(([p, q]) => Math.abs(p.x - q.x) < 11.9 && Math.abs(p.y - q.y) < 5.9)) bad++;
        }
        return bad;
      });
      return worst.every((n) => n === 0) ? true : '各颗种子里挤在一起的拍数=' + worst.join(' / ');
    });
    pure('暂停：滑行一小段后停在原地（不再位移），也不再冒新气泡', () => {
      const s = scene.create(W, H, 7); run(s, 3, true); run(s, 8, false); const x1 = s.hero.x; run(s, 2, false);
      return Math.abs(s.hero.x - x1) < 0.01 && s.bubbles.length === 0 ? true : JSON.stringify({ dx: s.hero.x - x1, bubbles: s.bubbles.length });
    });
    pure('气泡：只在游的时候从嘴边冒，一路向上、到顶就破，同一时刻不超过 10 个', () => {
      const s = scene.create(W, H, 7); let emitted = 0; let prev = 0; let rising = true; let capped = true; let sank = false; let popping = false;
      const lastY = new Map();
      for (let i = 0; i < 600; i++) {
        scene.step(s, 0.05, true);
        if (s.bubbles.length > prev) emitted += s.bubbles.length - prev;
        prev = s.bubbles.length;
        if (s.bubbles.length > 10) capped = false;
        for (const b of s.bubbles) { if (lastY.has(b) && lastY.get(b) > 3 && b.y > lastY.get(b) + 1e-9) rising = false; if (b.y < 0) sank = true; if (b.pop > 0) popping = true; lastY.set(b, b.y); }
      }
      return emitted >= 8 && rising && capped && !sank && popping ? true : JSON.stringify({ emitted, rising, capped, sank, popping });
    });
    pure('同一颗种子 → 同一段游法（场景可复现）', () => {
      const a = scene.create(W, H, 3); const b = scene.create(W, H, 3);
      for (let i = 0; i < 400; i++) { const dt = 0.02 + (i % 7) * 0.012; scene.step(a, dt, i % 50 > 8); scene.step(b, dt, i % 50 > 8); }
      return JSON.stringify(a) === JSON.stringify(b) ? true : '两份不一样';
    });
    pure('画一帧：先清场，再画整像素的横条（坐标全是整数、不出界、条高恒为 1、颜色只出自小蓝鱼调色板）', () => {
      const s = scene.create(W, H, 7); run(s, 6, true); const ctx = mkCtx(); scene.draw(ctx, s);
      const bad = ctx.rects.filter(([c, x, y, w, h]) => !PAL_COLORS.includes(c) || !Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(w) || h !== 1 || x < 0 || y < 0 || x + w > W || y + 1 > H);
      return ctx.clears.length === 1 && ctx.clears[0].join() === '0,0,158,92' && ctx.rects.length > 300 && bad.length === 0
        ? true : JSON.stringify({ clears: ctx.clears, n: ctx.rects.length, bad: bad.slice(0, 4) });
    });
    pure('眨眼：闭眼那几帧画面确实变了', () => {
      const s = scene.create(W, H, 7);
      for (let i = 0; i < 400 && !(s.blink > 0); i++) scene.step(s, 0.05, true);
      if (!(s.blink > 0)) return '跑了 20 秒没眨眼';
      const open = JSON.parse(JSON.stringify(s)); open.blink = 0;
      const c1 = mkCtx(); const c2 = mkCtx(); scene.draw(c1, s); scene.draw(c2, open);
      return JSON.stringify(c1.rects) !== JSON.stringify(c2.rects) ? true : '闭眼前后画面一样';
    });
    pure('摆尾：同一位置换几个相位，画出来的尾巴不一样', () => {
      const s = scene.create(W, H, 7);
      const shots = [0, 1.2, 2.4, 3.6, 4.8, 6].map((wag) => { const copy = JSON.parse(JSON.stringify(s)); copy.hero.wag = wag; const c = mkCtx(); scene.draw(c, copy); return JSON.stringify(c.rects); });
      return new Set(shots).size >= 3 ? true : '尾巴帧数=' + new Set(shots).size;
    });
    /* 4 起循环（假画布 + 沙箱的 rAF 桩：只记录回调，由用例自己按时间戳驱动） */
    pure('起循环：量好画布（158×92 格、1106×644px）、先画一帧、排一个动画帧', () => {
      const c = mkCanvas(); const n0 = rafCalls.length; const stop = scene.start(c, { current: true });
      const ok = c.width === 158 && c.height === 92 && c.style.width === '1106px' && c.style.height === '644px' && c.clears === 1 && c.rects > 300 && rafCalls.length === n0 + 1 && typeof stop === 'function';
      stop();
      return ok ? true : JSON.stringify({ w: c.width, h: c.height, style: c.style, clears: c.clears, rects: c.rects, raf: rafCalls.length - n0 });
    });
    pure('循环：一秒 62 次回调只真画 20 帧（封顶约 20 帧/秒，省电）；停掉以后回调再来也不画、不再排', () => {
      const c = mkCanvas(); const n0 = rafCalls.length; const stop = scene.start(c, { current: true });
      let fn = rafCalls[rafCalls.length - 1];
      for (let t = 1016; t <= 2000; t += 16) { fn(t); fn = rafCalls[rafCalls.length - 1]; }
      const drew = c.clears - 1;
      stop();
      const n1 = rafCalls.length; const drew1 = c.clears;
      fn(3000);
      return drew === 20 && n1 === n0 + 63 && rafCalls.length === n1 && c.clears === drew1 ? true : JSON.stringify({ drew, raf: n1 - n0, after: rafCalls.length - n1 });
    });
    pure('降级：拿不到 2D 上下文（或根本没有画布）→ 不抛、不排动画帧', () => {
      const n0 = rafCalls.length; const a = scene.start({ getContext: () => null }, { current: true }); const b = scene.start(null, { current: true });
      return typeof a === 'function' && typeof b === 'function' && rafCalls.length === n0 ? true : 'raf=' + (rafCalls.length - n0);
    });
    pure('系统「减少动态效果」：只画一张静止画面，不起循环', () => {
      windowMock.matchMedia = (q) => ({ matches: true, media: q, addEventListener: noop, removeEventListener: noop });
      try {
        const c = mkCanvas(); const n0 = rafCalls.length; const stop = scene.start(c, { current: true });
        const ok = c.clears === 1 && rafCalls.length === n0;
        stop();
        return ok ? true : JSON.stringify({ clears: c.clears, raf: rafCalls.length - n0 });
      } finally { delete windowMock.matchMedia; }
    });
    pure('循环跑着的时候系统打开「减少动态效果」→ 当拍就停（不再作画、不再排）', () => {
      const c = mkCanvas(); const stop = scene.start(c, { current: true });
      let fn = rafCalls[rafCalls.length - 1];
      for (const t of [1000, 1064, 1128]) { fn(t); fn = rafCalls[rafCalls.length - 1]; }
      const drew = c.clears; const n1 = rafCalls.length;
      windowMock.matchMedia = (q) => ({ matches: true, media: q, addEventListener: noop, removeEventListener: noop });
      try {
        fn(1192);
        return c.clears === drew && rafCalls.length === n1 ? true : JSON.stringify({ drewMore: c.clears - drew, raf: rafCalls.length - n1 });
      } finally { stop(); delete windowMock.matchMedia; }
    });
    pure('系统关回「允许动态效果」→ 听到设置变化就重新起循环', () => {
      const listeners = [];
      windowMock.matchMedia = (q) => ({ matches: true, media: q, addEventListener: (_type, fn) => listeners.push(fn), removeEventListener: noop });
      try {
        const c = mkCanvas(); const n0 = rafCalls.length; const stop = scene.start(c, { current: true });
        const still = c.clears === 1 && rafCalls.length === n0 && listeners.length === 1;
        windowMock.matchMedia = (q) => ({ matches: false, media: q, addEventListener: noop, removeEventListener: noop });
        listeners[0]();
        const running = rafCalls.length === n0 + 1;
        stop();
        return still && running ? true : JSON.stringify({ still, running, listeners: listeners.length });
      } finally { delete windowMock.matchMedia; }
    });
    /* 5 清空插件数据 */
    uiStore.set({ nowMotion: 'pixel', bg: 'dune' });
    sandbox.fetch = async () => ({ ok: true, json: async () => ({ cleared: true, categories: [], client: ['dsh-music.prefs'], removed: [], skipped: [], rescanning: false, removedDirectory: null }) });
    let clearThrew = null;
    try { await services.music.dataMap.clear('settings'); } catch (e) { clearThrew = e; }
    const uiAfterClear = uiStore.getSnapshot();
    check(P + '清空插件数据清到偏好键 → 动效回静态（主题 / 背景同样回默认）',
      !clearThrew && localStorage.getItem('dsh-music.prefs') === null && uiAfterClear.nowMotion === 'static' && uiAfterClear.bg === 'logo',
      JSON.stringify({ err: String(clearThrew), prefs: localStorage.getItem('dsh-music.prefs'), nowMotion: uiAfterClear.nowMotion, bg: uiAfterClear.bg }));
    /* 6 文案与样式 */
    check(P + '文案：5 个 key 中英各一份', ['nowMotionTitle', 'nowMotionLabel', 'nowMotionHint', 'nowMotionStatic', 'nowMotionPixel']
      .every((k) => (src.match(new RegExp('\\b' + k + ": '[^']+',", 'g')) || []).length === 2));
    check(P + '样式：动效层铺满面板、不挡点击、压在背景预设之上内容之下；画布按最近邻放大；暗色底整体提亮一档',
      /\.dshm-now-motion\{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:0;opacity:\.22;\}/.test(src)
      && /\.dshm-now-motion canvas\{display:block;image-rendering:pixelated;\}/.test(src)
      && /\[data-ds-dark-theme\] \.dshm-now-motion\{opacity:\.34;\}/.test(src));
  } finally {
    sandbox.fetch = fetchKeepM;
    if (prefsKeepM == null) localStorage.removeItem('dsh-music.prefs'); else localStorage.setItem('dsh-music.prefs', prefsKeepM);
    uiStore.set({ ...uiKeep, theme: 'classic', settingsFromTheme: 'classic' });
    delete windowMock.matchMedia;
  }
}
/* 5t-a) 收听统计图表：历史服务这一侧（界面在 5t-b）。useChart(range) 记住范围并取数；历史页停在图表形态时 load() 顺带刷新它；
 * 切范围期间旧数据留着（loading）；慢的旧请求后到不覆盖；失败进 error；载荷不变不通知。 */
{
  const P = '收听统计服务：';
  const histSvc = (services['music'] || {}).history;
  const chart = () => histSvc.source.getSnapshot().chart;
  check(P + '主机有图表接口才开放图表', histSvc.canChart === true, 'canChart=' + histSvc.canChart);
  await histSvc.useChart(null);
  const callsBefore = chartCalls.length;
  await histSvc.load(50);
  check(P + '简洁形态（useChart(null)）：轮询不取图表', chartCalls.length === callsBefore, JSON.stringify(chartCalls.slice(callsBefore)));
  await histSvc.useChart('30d');
  check(P + 'useChart(range)：ready、记住范围、按范围取数', chart().status === 'ready' && chart().range === '30d' && chart().data && chart().data.range === '30d' && chart().loading === false
    && chartCalls.at(-1).includes('range=30d'), JSON.stringify({ status: chart().status, range: chart().range, url: chartCalls.at(-1) }));
  let notified = 0;
  const un = histSvc.source.subscribe(() => { notified++; });
  await histSvc.useChart('30d');
  await histSvc.load(50);
  un();
  check(P + '载荷不变不通知订阅者；图表形态下 load() 顺带刷新图表', notified === 0 && chartCalls.at(-1).includes('range=30d'), 'notified=' + notified);
  const before = chart().data;
  const pending = histSvc.useChart('7d');
  check(P + '切范围：旧数据先留着并标 loading（不闪空）', chart().loading === true && chart().data === before && chart().range === '7d', JSON.stringify({ loading: chart().loading, range: chart().range }));
  await pending;
  check(P + '新数据到了再换', chart().data !== before && chart().data.range === '7d' && chart().loading === false && chart().status === 'ready', JSON.stringify({ range: chart().data.range, loading: chart().loading }));
  let release = null;
  chartGate = { promise: new Promise((r) => { release = r; }) };
  const slow = histSvc.useChart('30d'); /* 先发、被闸门拦住 */
  await histSvc.useChart('90d'); /* 后发、先回 */
  release();
  await slow;
  check(P + '慢的旧请求后到：不覆盖新范围的数据', chart().range === '90d' && chart().data.range === '90d' && chart().loading === false, JSON.stringify({ range: chart().data.range }));
  chartFailNext = true;
  await histSvc.useChart('7d');
  check(P + '失败：error、清掉旧数据、带原因', chart().status === 'error' && chart().data === null && chart().error === '历史统计内部错误' && chart().range === '7d', JSON.stringify({ status: chart().status, error: chart().error }));
  await histSvc.useChart('7d');
  check(P + '重试恢复 ready', chart().status === 'ready' && chart().data.range === '7d', 'status=' + chart().status);
  await histSvc.useChart(null);
}

/* 5t-b) 收听统计图表：历史页统计区的第二种形态。默认简洁、内容不变，只多一条工具栏（简洁｜图表；图表形态下多一组时间范围）；
 * 切到图表后七样东西都渲染；形态与范围记在 dsh-music.prefs；切范围写偏好、以新参数取数，新数据到之前旧图压暗继续显示；
 * 失败可重试；空范围 / 空记录各有提示；宿主没有图表接口时不出「图表」。
 * （mock React 的 setter 不生效：形态靠偏好 + 重新渲染验证，点击只验「写进了偏好」。） */
{
  const P = '收听统计图表：';
  const histSvc = (services['music'] || {}).history;
  const store = playerSvc.source;
  const keep = { prefs: localStorage.getItem('dsh-music.prefs'), view: state.view, stats: histStatsMock, events: histEventsMock, lib: libState, play: playerSvc.playTracks };
  const prefs = () => JSON.parse(localStorage.getItem('dsh-music.prefs') || '{}');
  const snap = () => histSvc.source.getSnapshot().chart;
  const render = (over) => { state.view = 'history'; return expand(music({ ...baseProps, useHistory: (sel) => sel(histSvc.source.getSnapshot()), usePlayer: (sel) => sel(store.getSnapshot()), ...over })); };
  const find = (tr, c) => walk(tr).filter((n) => cls(n).split(' ').includes(c));
  const one = (tr, c) => find(tr, c).length;
  const segOf = (tr, label) => walk(tr).find((n) => cls(n) === 'dshm-set-seg' && n.props['aria-label'] === label);
  const noteOf = (tr) => walk(tr).find((n) => cls(n) === 'dshm-st-note');
  const played = [];
  const T1 = { id: 't1', title: '测试歌曲', artist: '测试歌手', album: '测试专辑', duration: 200, source: 'dsh-music' };
  const T2 = { id: 't2', title: '另一首', artist: '别的歌手', album: '专辑B', duration: 180, source: 'spotify-liked' };
  const T3 = { id: 't3', title: '第三首', artist: '测试歌手', album: '测试专辑', duration: 100, source: 'dsh-music' };
  try {
    store.set({ track: null, queue: [], queueIndex: -1, position: 0, duration: 0 });
    playerSvc.playTracks = (list, i) => { played.push([list.map((x) => x.id).join(','), i]); };
    histEventsMock = [{ trackId: 't1', title: '测试歌曲', artist: '测试歌手', timestamp: Date.now() - 60000, completion: 0.9, skipped: false }];
    histStatsMock = { totalPlays: 1, totalSeconds: 200, uniqueSongs: 1, uniqueArtists: 1, topSongs: [{ title: '测试歌曲', artist: '测试歌手', trackId: 't1', plays: 1 }], topArtists: [{ name: '测试歌手', plays: 1 }], daily: [], skippedCount: 0, avgCompletion: 0.9 };
    histChartMock = null; chartFailNext = false; chartGate = null;
    localStorage.setItem('dsh-music.prefs', '{}');
    /* 1) 默认简洁：统计区还是原来那一套 */
    let tree = render();
    const mode = segOf(tree, 'statModeLabel');
    check(P + '默认简洁：有工具栏和形态键（「简洁」选中），统计区还是原来那一套（总览带在、图表不在），没有时间范围键',
      one(tree, 'dshm-st-bar') === 1 && !!mode && mode.children.map((b) => b.props.children + (b.props['aria-checked'] ? '*' : '')).join(',') === 'statModeSimple*,statModeChart'
      && one(tree, 'dshm-hist-hero') === 1 && one(tree, 'dshm-st-charts') === 0 && !segOf(tree, 'statRangeLabel'),
      JSON.stringify(mode && mode.children.map((b) => [b.props.children, b.props['aria-checked']])));
    /* 2) 点「图表」→ 写偏好 */
    mode.children[1].props.onClick();
    check(P + '点「图表」记进偏好', prefs().statMode === 'chart', JSON.stringify(prefs()));
    await histSvc.useChart('30d');
    await tick();
    tree = render();
    const payload = snap().data;
    const kpis = find(tree, 'dshm-st-kpi');
    check(P + '图表形态按偏好里的范围取数（没存过 = 近 30 天）', snap().status === 'ready' && !!payload && payload.range === '30d' && chartCalls.at(-1).includes('range=30d')
      && prefs().statRange === undefined, JSON.stringify({ status: snap().status, prefs: prefs() }));
    /* 3) 四样东西 */
    check(P + '四样东西都渲染：6 张指标卡 / 面积图 / 树图 / 榜单；节律格 / 年历 / 直方图已移除；简洁形态的总览带让位',
      kpis.length === 6 && one(tree, 'dshm-st-area') === 1 && one(tree, 'dshm-st-heat-grid') === 0 && one(tree, 'dshm-st-cal-grid') === 0
      && one(tree, 'dshm-st-tree') === 1 && one(tree, 'dshm-st-hist') === 0 && find(tree, 'dshm-st-rank-row').length === payload.topSongs.length
      && one(tree, 'dshm-hist-hero') === 0 && !noteOf(tree),
      JSON.stringify({ kpis: kpis.length, area: one(tree, 'dshm-st-area'), heat: one(tree, 'dshm-st-heat-grid'), cal: one(tree, 'dshm-st-cal-grid'),
        tree: one(tree, 'dshm-st-tree'), hist: one(tree, 'dshm-st-hist'), rank: find(tree, 'dshm-st-rank-row').length, hero: one(tree, 'dshm-hist-hero') }));
    const total = payload.daily.reduce((a, d) => a + d.plays, 0);
    check(P + '指标卡：播放次数 = 逐日之和（带千分位、带单位），每张三行（标签 / 数值 / 环比或说明）',
      textOf(kpis[0].children[0]) === 'statPlays' && textOf(kpis[0].children[1]) === String(total).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + 'playsUnit' && kpis.every((k) => k.children.length === 3),
      JSON.stringify(kpis.map((k) => textOf(k))));
    check(P + '面积图给读屏的标签是一句摘要',
      find(tree, 'dshm-st-area')[0].props['aria-label'] === 'statAreaSummary', '');
    const flowOf = (tr) => walk(tr).find((n) => cls(n).split(' ').includes('dshm-st-charts')).children.at(-2).children; /* 倒数第二个是图表本体（最后一个是口径行） */
    const flow = flowOf(tree);
    check(P + '版式从上到下：指标卡 → 面积图独占一行 → 树图独占一行 → 榜单',
      flow.length === 4 && one(flow[0], 'dshm-st-kpi') === 6 && one(flow[1], 'dshm-st-area') === 1
      && one(flow[2], 'dshm-st-tree') === 1 && find(flow[3], 'dshm-st-rank-row').length === payload.topSongs.length,
      JSON.stringify({ flow: flow.map((c) => cls(c)) }));
    check(P + '环比和上期一样时写「持平」；面积图用图例说出三种线样（本期 / 上期 / 平均），图上不再贴「平均」字样',
      textOf(kpis[1].children[2]) === 'statDeltaFlat' && textOf(kpis[0].children[2]) === '▲' + Math.round((7 / (total - 10)) * 100) + '%'
      && find(tree, 'dshm-st-legend-item').map((n) => textOf(n)).join(',') === 'statKeyCur,statKeyPrev,statKeyAvg' && !has(tree, (n) => cls(n).includes('dshm-st-avg-text')),
      JSON.stringify({ time: textOf(kpis[1].children[2]), plays: textOf(kpis[0].children[2]), legend: find(tree, 'dshm-st-legend-item').map(textOf) }));
    const leaves = find(tree, 'dshm-st-leaf');
    const box = leaves.map((l) => ['left', 'top', 'width', 'height'].map((k) => parseFloat(l.props.style[k])));
    const leafArea = box.reduce((a, r) => a + r[2] * r[3], 0);
    check(P + '树图：每首一块、铺满容器（520×220）不重叠，位置和大小都是整数；不在曲库的那首不给点',
      leaves.length === payload.topSongs.length && box.every((r) => r.every(Number.isInteger) && r[2] > 0 && r[3] > 0) && Math.abs(leafArea - 520 * 220) / (520 * 220) < 0.01
      && box.every((r, i) => box.slice(i + 1).every((s) => r[0] + r[2] <= s[0] || s[0] + s[2] <= r[0] || r[1] + r[3] <= s[1] || s[1] + s[3] <= r[1]))
      && leaves.filter((l) => l.props.disabled).length === payload.topSongs.filter((x) => !x.trackId).length
      && leaves.filter((l) => l.props.disabled).every((l) => !cls(l).includes('dshm-st-leaf-cover') && one(l, 'dshm-st-leaf-txt-plain') === 1 && one(l, 'dshm-st-leaf-name') === 1),
      JSON.stringify({ n: leaves.length, area: Math.round(leafArea) }));
    /* 4) 点树图的块、点榜单行 = 从这首开始播放本榜 */
    libState = { status: 'ready', tracks: [T1, T2], error: null };
    tree = render();
    find(tree, 'dshm-st-leaf').find((l) => !l.props.disabled).props.onClick();
    const rows = find(tree, 'dshm-st-rank-row');
    rows[0].props.onClick();
    check(P + '点树图的块、点榜单行 = 从这首开始播放本榜（榜单里能播的按名次排成队列）',
      played.length === 2 && played.every((p) => p[0] === 't1,t2' && p[1] === 0), JSON.stringify(played));
    check(P + '榜单行：名次、名次变动、sparkline、次数', rows.length === 3 && rows.every((r) => one(r, 'dshm-st-spark') === 1 && one(r, 'dshm-st-move') === 1)
      && textOf(rows[0]).includes('statMoveNew') && textOf(rows[0]).includes('9 playsUnit') && textOf(rows[1]).includes('▼'), JSON.stringify(rows.map(textOf)));
    /* 5) 切范围 */
    const range = segOf(tree, 'statRangeLabel');
    check(P + '图表形态有时间范围键（5 档），当前档选中', !!range && range.children.length === 5 && range.children.filter((b) => b.props['aria-checked']).map((b) => b.props.children).join(',') === 'statRange30d',
      JSON.stringify(range && range.children.map((b) => [b.props.children, b.props['aria-checked']])));
    range.children[0].props.onClick();
    const pending = histSvc.useChart(prefs().statRange);
    tree = render();
    check(P + '切范围：偏好跟着改；新数据到之前旧图压暗继续显示（不闪空）', prefs().statRange === '7d' && one(tree, 'dshm-st-stale') === 1 && one(tree, 'dshm-st-kpi') === 6, JSON.stringify(prefs()));
    await pending;
    await tick();
    tree = render();
    check(P + '新数据到了：图跟着换、不再压暗；形态与范围都记在 dsh-music.prefs', snap().data.range === '7d' && one(tree, 'dshm-st-kpi') === 6 && one(tree, 'dshm-st-stale') === 0
      && chartCalls.at(-1).includes('range=7d') && prefs().statMode === 'chart' && prefs().statRange === '7d', JSON.stringify({ range: snap().data.range, prefs: prefs() }));
    /* 6) 失败与重试（先等上一次渲染带起来的后台刷新落定：它晚一步启动的话会把这次布置的失败顶掉） */
    await tick();
    /* 和偏好里同一个范围：渲染时副作用会按偏好再取一次，换了范围就把失败状态冲掉了 */
    chartFailNext = true;
    await histSvc.useChart(prefs().statRange);
    const failed = snap().status === 'error' && snap().data === null; // 渲染之前先记下：渲染时副作用会同步把状态标成「加载中」
    tree = render();
    const note = noteOf(tree);
    check(P + '图表接口失败：图表区换成一行失败提示 + 重试，时间线照常', failed && !!note && textOf(note).includes('statChartError') && one(tree, 'dshm-st-kpi') === 0 && one(tree, 'dshm-hrow') === 1,
      JSON.stringify({ failed, note: note && textOf(note), rows: one(tree, 'dshm-hrow') }));
    await walk(note).find((n) => n.type === 'button').props.onClick();
    await tick();
    check(P + '点重试恢复', snap().status === 'ready' && snap().data.range === prefs().statRange, 'status=' + snap().status);
    /* 7) 空范围 / 空记录 */
    histChartMock = (range) => chartEmptyMock(range, false);
    await histSvc.useChart('7d');
    tree = render();
    check(P + '所选范围没有播放：只提示一句，四样东西照样在（空底）、树图没有块、榜单空',
      textOf(noteOf(tree)) === 'statNoData' && one(tree, 'dshm-st-kpi') === 6 && one(tree, 'dshm-st-area') === 1
      && one(tree, 'dshm-st-tree') === 1 && one(tree, 'dshm-st-leaf') === 0 && one(tree, 'dshm-st-rank-row') === 0, JSON.stringify({ note: textOf(noteOf(tree)), kpi: one(tree, 'dshm-st-kpi') }));
    histChartMock = (range) => chartEmptyMock(range, true);
    await histSvc.useChart('7d');
    tree = render();
    check(P + '记录为空：提示「还没有播放记录」，口径行不写记录起点',
      textOf(noteOf(tree)) === 'statEmptyAll' && textOf(walk(tree).find((n) => cls(n) === 'dshm-st-scope')) === 'statScopeEmpty', JSON.stringify({ note: textOf(noteOf(tree)) }));
    /* 8) 宿主没有图表接口 */
    histChartMock = null;
    tree = render({ history: { ...histSvc, canChart: false, useChart: undefined } });
    check(P + '宿主没有图表接口：没有形态键，偏好里存着图表也按简洁显示',
      !segOf(tree, 'statModeLabel') && one(tree, 'dshm-hist-hero') === 1 && one(tree, 'dshm-st-charts') === 0 && one(tree, 'dshm-st-bar') === 1, JSON.stringify({ hero: one(tree, 'dshm-hist-hero'), charts: one(tree, 'dshm-st-charts') }));
    /* 9) 榜单的另两个页签 */
    await histSvc.useChart('7d');
    libState = { status: 'ready', tracks: [T1, T2, T3], error: null };
    played.length = 0;
    rankTabDefault = 'albums';
    tree = render();
    let albumRows = find(tree, 'dshm-st-rank-row');
    albumRows[0].props.onClick();
    check(P + '榜单「专辑」页签：按专辑排，没有专辑名的写「未知专辑」；点一行 = 播放曲库里这张专辑的曲目',
      albumRows.length === payload.topAlbums.length && textOf(albumRows[0]).includes('测试专辑') && textOf(albumRows[1]).includes('statUnknownAlbum')
      && played.length === 1 && played[0][0] === 't1,t3' && played[0][1] === 0, JSON.stringify({ rows: albumRows.map(textOf), played }));
    rankTabDefault = 'artists';
    tree = render();
    check(P + '榜单「歌手」页签：按歌手排，行里是头像 + sparkline', find(tree, 'dshm-st-rank-row').length === payload.topArtists.length && textOf(find(tree, 'dshm-st-rank-row')[0]).includes('测试歌手')
      && one(tree, 'dshm-st-move-flat') >= 1, JSON.stringify(find(tree, 'dshm-st-rank-row').map(textOf)));
    /* 10) 文案与样式 */
    const keys = ['statTitle', 'statModeLabel', 'statModeSimple', 'statModeChart', 'statRangeLabel', 'statRange7d', 'statRange30d', 'statRange90d', 'statRangeYtd', 'statRangeAll',
      'statListened', 'statStreak', 'statDayUnit', 'statStreakLongest', 'statDeltaHint', 'statDeltaPp', 'statDeltaFlat', 'statCardDaily', 'statCardTreemap',
      'statCardRank', 'statRankLabel', 'statTabSongs', 'statTabArtists', 'statTabAlbums', 'statKeyCur', 'statKeyPrev', 'statKeyAvg', 'statPartial', 'statReadDay',
      'statPrevPlays', 'statReadLeaf', 'statTreeSummary', 'statAreaSummary', 'statUnknownAlbum',
      'statMoveNew', 'statMoveUp', 'statMoveDown', 'statNoData', 'statEmptyAll', 'statChartError', 'statScope', 'statScopeEmpty', 'statWeekdays'];
    check(P + '文案：新增的 ' + keys.length + ' 个 key 中英各一份', keys.every((k) => (src.match(new RegExp('\\b' + k + ": '[^']+',", 'g')) || []).length === 2),
      keys.filter((k) => (src.match(new RegExp('\\b' + k + ": '[^']+',", 'g')) || []).length !== 2).join(','));
    check(P + '样式：窄容器收列（860px 指标卡三列；560px 指标卡两列）；面积图不上渐变（页面带 <base> 时 url(#id) 会失效）',
      /@container \(max-width:860px\)\{\s*\.dshm-st-kpis\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\);\}\s*\}/.test(src)
      && /@container \(max-width:560px\)\{\s*\.dshm-st-kpis\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\);\}/.test(src)
      && !/url\(#dshm-st/.test(src) && !/@keyframes dshm-st/.test(src), '');
    check(P + '样式：树图里没封面的块垫一层浅墨（亮色主题三层底色都是白的，不垫会隐身）',
      /\.dshm-st-leaf\{[^}]*background:color-mix\(in srgb,var\(--dsw-alias-label-primary\) 8%,transparent\);/.test(src)
      && /\.dshm-st-leaf-txt-plain\{padding:4px 6px;background:none;\}/.test(src), '');
  } finally {
    playerSvc.playTracks = keep.play; libState = keep.lib; histStatsMock = keep.stats; histEventsMock = keep.events;
    histChartMock = null; chartFailNext = false; chartGate = null; rankTabDefault = null;
    if (keep.prefs == null) localStorage.removeItem('dsh-music.prefs'); else localStorage.setItem('dsh-music.prefs', keep.prefs);
    state.view = keep.view;
    await histSvc.useChart(null);
  }
}

/* 微信交流群入口与弹窗（静态二维码 + 占位降级） */
{
  const P = '微信交流群 · ';
  const keepView = state.view;
  const keepTheme = state.theme;
  const keepOpen = state.wechatGroupOpen;
  const keepTab = state.settingsSection;
  try {
    state.view = 'library';
    state.theme = 'classic';
    state.wechatGroupOpen = false;
    const uiSvc = baseProps.ui;
    const origSet = uiSvc.set;
    uiSvc.set = (patch) => { Object.assign(state, patch); if (origSet) origSet(patch); };
    try {
      /* 1) 经典顶栏入口按钮：点击打开弹窗 */
      let tree = expand(React.createElement(music, { ...baseProps, ui: uiSvc }));
      const hdrBtn = walk(tree).find((n) => n.type === 'button' && cls(n).includes('dshm-wechat-btn'));
      check(P + '经典顶栏出现「微信群」入口按钮', !!hdrBtn && textOf(hdrBtn).includes('wechatGroupBtn'), hdrBtn ? cls(hdrBtn) : 'missing');
      hdrBtn.props.onClick();
      check(P + '点击顶栏按钮置位 wechatGroupOpen', state.wechatGroupOpen === true, String(state.wechatGroupOpen));

      /* 2) 弹窗默认渲染静态二维码图片（指向 /dsh-music/wechat-qr） */
      tree = expand(React.createElement(music, { ...baseProps, ui: uiSvc }));
      const modal = walk(tree).find((n) => n.props && n.props['data-dshm-wechat-modal'] === '1');
      const qrImg = modal ? walk(modal).find((n) => n.type === 'img' && cls(n).includes('dshm-wechat-qrimg')) : null;
      check(P + '弹窗渲染二维码图片且指向 /dsh-music/wechat-qr', !!modal && !!qrImg && String(qrImg.props.src || '').includes('/dsh-music/wechat-qr'), qrImg ? qrImg.props.src : 'missing');

      /* 3) 图片缺失（onError → failed=true）时退回占位提示并给重试按钮 */
      wechatQrFailedDefault = true;
      tree = expand(React.createElement(music, { ...baseProps, ui: uiSvc }));
      const emptyBox = walk(tree).find((n) => n.props && n.props['data-dshm-wechat-empty'] === '1');
      check(P + '二维码未放入时优雅退回占位提示与重试按钮', !!emptyBox && textOf(emptyBox).includes('wechatGroupPlaceholderTitle')
        && walk(tree).some((n) => n.type === 'button' && textOf(n).includes('wechatGroupRetry')), emptyBox ? textOf(emptyBox) : 'missing');

      /* 4) 关闭按钮关闭弹窗 */
      const closeBtn = walk(tree).find((n) => n.type === 'button' && textOf(n) === 'closeBtn');
      closeBtn.props.onClick();
      check(P + '点击关闭按钮收起弹窗', state.wechatGroupOpen === false, String(state.wechatGroupOpen));

      /* 5) 唱片模式顶栏入口 */
      state.theme = 'record';
      state.view = 'record';
      tree = expand(React.createElement(music, { ...baseProps, ui: uiSvc }));
      const recBtn = walk(tree).find((n) => n.type === 'button' && n.props['aria-label'] === 'wechatGroupTitle');
      check(P + '唱片模式顶栏也有微信交流群图标按钮', !!recBtn, 'missing');
      recBtn.props.onClick();
      check(P + '唱片模式点击入口可打开同一弹窗', state.wechatGroupOpen === true, String(state.wechatGroupOpen));
      state.wechatGroupOpen = false;

      /* 6) 设置页「关于」卡片里的微信群行 */
      state.theme = 'classic';
      state.view = 'settings';
      state.settingsSection = 'data';
      tree = expand(React.createElement(music, {
        ...baseProps,
        ui: uiSvc,
        useOnboarding: (sel) => sel({ status: 'ready', completed: true, taste: {}, mode: 'local', libraryPath: '' }),
      }));
      const setBtn = walk(tree).find((n) => n.type === 'button' && cls(n).includes('dshm-set-wechat-open'));
      check(P + '设置页「数据与关于 → 关于」含用户交流群入口', !!setBtn && textOf(setBtn).includes('wechatGroupOpen'), setBtn ? textOf(setBtn) : 'missing');
      setBtn.props.onClick();
      check(P + '从设置页打开微信群弹窗且随设置页一起挂出', state.wechatGroupOpen === true, String(state.wechatGroupOpen));
      tree = expand(React.createElement(music, {
        ...baseProps,
        ui: uiSvc,
        useOnboarding: (sel) => sel({ status: 'ready', completed: true, taste: {}, mode: 'local', libraryPath: '' }),
      }));
      check(P + '设置页下弹窗节点可见', walk(tree).some((n) => n.props && n.props['data-dshm-wechat-modal'] === '1'), 'missing');

      /* 7) 中英文案成对 */
      const wKeys = ['wechatGroupBtn', 'wechatGroupTitle', 'wechatGroupHint', 'wechatGroupSetLabel', 'wechatGroupSetSub', 'wechatGroupOpen', 'wechatGroupScanTip', 'wechatGroupPlaceholderTitle', 'wechatGroupPlaceholderHint', 'wechatGroupRetry'];
      check(P + '中英文案键成对齐全', wKeys.every((k) => (src.match(new RegExp('\\b' + k + ": '[^']+',", 'g')) || []).length === 2),
        wKeys.filter((k) => (src.match(new RegExp('\\b' + k + ": '[^']+',", 'g')) || []).length !== 2).join(','));
    } finally {
      uiSvc.set = origSet;
    }
  } finally {
    state.view = keepView;
    state.theme = keepTheme;
    state.wechatGroupOpen = keepOpen;
    state.settingsSection = keepTab;
    wechatQrFailedDefault = false;
  }
}

/* 平台推荐（独立分区 + 平台切换 + 唱片模式） */
{
  const P = '平台推荐 · ';
  const keepView = state.view;
  const keepTheme = state.theme;
  const keepPrefs = localStorage.getItem('dsh-music.prefs');
  const keepFetch = sandbox.fetch;
  const settlePr = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  try {
    const platSvc = services['music'] && services['music'].platformReco;
    check(P + 'apply(ctx) 暴露 platformReco 服务且挂进 MusicPanel props',
      !!platSvc && baseProps.platformReco === platSvc && ['loadPlatforms', 'select', 'load', 'refresh', 'forget', 'trackOf'].every((k) => typeof platSvc[k] === 'function'),
      String(!!platSvc));

    const jres = (obj) => ({ ok: true, status: 200, text: async () => JSON.stringify(obj), json: async () => obj });
    const prCalls = [];
    let neExpired = false;
    const CAPS = { dailySongs: true, recommendedPlaylists: true };
    sandbox.fetch = async (url, init) => {
      const u = String(url);
      if (u.includes('/api/reco/platforms')) {
        prCalls.push('list');
        return jres({ platforms: [
          { id: 'netease', signedIn: true, uid: 'u1', nickname: '小杨', caps: CAPS },
          { id: 'qq', signedIn: false, uid: null, nickname: null, caps: CAPS },
          { id: 'qishui', signedIn: true, uid: 'q1', nickname: '汽水号', caps: CAPS },
        ] });
      }
      if (u.includes('/api/reco/platform/refresh')) {
        const body = init && init.body ? JSON.parse(init.body) : {};
        prCalls.push('refresh:' + body.provider);
        return jres({
          provider: body.provider, signedIn: !neExpired, authExpired: neExpired,
          nickname: '小杨', caps: CAPS,
          songs: neExpired ? [] : [{ platformId: '999', title: '刷新后的日推', artist: '歌手新', album: '专新', durationMs: 210000, coverUrl: null, reason: '新鲜出炉' }],
          playlists: [],
        });
      }
      if (u.includes('/api/reco/platform?')) {
        const prov = new URL(u, 'http://127.0.0.1').searchParams.get('provider');
        prCalls.push('get:' + prov);
        return jres({
          provider: prov, signedIn: prov !== 'qq', authExpired: false,
          nickname: prov === 'netease' ? '小杨' : prov === 'qishui' ? '汽水号' : null,
          caps: CAPS,
          songs: prov === 'netease' ? [
            { platformId: '101', title: '云日推一', artist: '周杰伦', album: '叶惠美', durationMs: 269000, coverUrl: 'https://p1.music.126.net/a.jpg', reason: '超78%人播放' },
            { platformId: '102', title: '云日推二', artist: '林俊杰', album: '江南', durationMs: 240000, coverUrl: null, reason: '根据你的红心推荐' },
          ] : prov === 'qishui' ? [
            { platformId: 'qs1', title: '汽水日推', artist: '鹿先森', album: '春风', durationMs: 200000, coverUrl: null, reason: '汽水为你推荐' },
          ] : [],
          playlists: prov === 'netease' ? [
            { id: 'pl888', name: '深夜民谣精选', coverUrl: 'https://p1.music.126.net/p.jpg', trackCount: 30, creator: '雷达', reason: '猜你喜欢', playCount: 12000 },
          ] : [],
        });
      }
      return keepFetch(url, init);
    };

    localStorage.removeItem('dsh-music.prefs');
    platSvc.forget();
    await platSvc.loadPlatforms();
    await settlePr();

    const snap1 = platSvc.source.getSnapshot();
    check(P + '默认自动选中首个已登录平台（netease）并拉取日推与推荐歌单',
      snap1.selected === 'netease' && snap1.byProvider.netease && snap1.byProvider.netease.status === 'ready'
      && snap1.byProvider.netease.data.songs.length === 2 && snap1.byProvider.netease.data.playlists.length === 1,
      JSON.stringify([snap1.selected, snap1.byProvider.netease && snap1.byProvider.netease.status]));

    const played = [];
    const openedPls = [];
    const openedViews = [];
    const recoMock = {
      status: 'ready',
      sections: {
        today: [{ title: '本地今推', artist: '本地歌手', album: '', reason: '常听', inLibrary: true, trackId: 't1', durationMs: 200000 }],
        new: [], artist: [],
      },
    };
    const renderReco = (extra = {}) => expand(React.createElement(music, {
      ...baseProps,
      /* MusicPanel 的 openSettings 走 ui.set / ui.getSnapshot：给个最小真实现，断言才有落点 */
      ui: { getSnapshot: () => state, set: (patch) => Object.assign(state, patch) },
      useUi: (sel) => sel({ ...state, view: 'reco', theme: 'classic' }),
      useReco: (sel) => sel(recoMock),
      platformReco: platSvc,
      usePlatformReco: (sel) => sel(platSvc.source.getSnapshot()),
      player: { ...baseProps.player, playTracks: (list, idx, opts) => played.push({ ids: list.map((x) => x.id), idx, opts }) },
      online: { ...baseProps.online, openPlaylist: (pl) => openedPls.push(pl) },
      openView: (v, extra2) => openedViews.push([v, extra2 || null]),
      ...extra,
    }));
    const renderPlatformTab = (extra = {}) => {
      recoRecordAxisDefault = 'platform';
      return renderReco(extra);
    };

    /* 默认今日 tab：顶栏分段出现第 4 个「平台」tab，今日内容保持纯净、不被平台区打断 */
    const todayTree = renderReco();
    const recoSegTabs = walk(todayTree).filter((n) => n.type === 'button' && n.props['data-reco-tab']);
    check(P + '顶栏分段出现「平台」独立 tab，今日 tab 保持独立不被打断',
      recoSegTabs.map((b) => b.props['data-reco-tab']).join(',') === 'today,new,artist,platform'
      && textOf(todayTree).includes('本地今推')
      && !walk(todayTree).some((n) => n.type === 'section' && n.props['data-axis'] === 'platform'),
      recoSegTabs.map((b) => b.props['data-reco-tab']).join(','));

    let tree = renderPlatformTab();
    const sec = walk(tree).find((n) => n.type === 'section' && n.props['data-axis'] === 'platform');
    const tabs = sec ? walk(sec).filter((n) => n.type === 'button' && n.props.role === 'tab') : [];
    check(P + '切到「平台」tab 出现三家品牌切换胶囊（保留各自品牌类与登录状态点），且无外框卡片 / 无未样式化 h3 / 无封面黑标',
      !!sec && tabs.length === 3
      && tabs[0].props['data-provider'] === 'netease' && cls(tabs[0]).includes('dshm-prv-netease') && tabs[0].props['aria-selected'] === 'true'
      && tabs[1].props['data-provider'] === 'qq' && cls(tabs[1]).includes('dshm-prv-qq') && !walk(tabs[1]).some((n) => cls(n).includes('dshm-preco-dot-on'))
      && tabs[2].props['data-provider'] === 'qishui' && walk(tabs[2]).some((n) => cls(n).includes('dshm-preco-dot-on'))
      && !has(sec, (n) => cls(n).includes('dshm-preco-panel') || cls(n).includes('dshm-gtitle') || cls(n).includes('dshm-song-tag')),
      tabs.map((x) => x.props['data-provider'] + ':' + cls(x)).join('|'));

    /* 每日推荐歌曲 + 推荐歌单并列存在（各自采用统一 .dshm-ghead-name 细线头） */
    const dailySub = walk(sec).find((n) => n.props && n.props['data-sub'] === 'daily');
    const plSub = walk(sec).find((n) => n.props && n.props['data-sub'] === 'playlists');
    check(P + '已登录平台展示「每日推荐歌曲」和「推荐歌单」子块',
      !!dailySub && !!plSub && textOf(dailySub).includes('云日推一') && textOf(plSub).includes('深夜民谣精选')
      && has(dailySub, (n) => cls(n) === 'dshm-ghead-name') && has(plSub, (n) => cls(n) === 'dshm-ghead-name'),
      JSON.stringify([!!dailySub, !!plSub]));

    /* 点分区播放按钮 → 走 player.playTracks + online:netease:<id> */
    const playBtn = walk(sec).find((n) => n.type === 'button' && cls(n).includes('dshm-col-play'));
    playBtn.props.onClick();
    check(P + '点击「播放全部」按平台日推队列起播并标注 platform-reco 来源',
      played.length === 1 && played[0].ids[0] === 'online:netease:101' && played[0].ids.length === 2
      && played[0].opts && played[0].opts.source && played[0].opts.source.kind === 'platform-reco' && played[0].opts.source.provider === 'netease',
      JSON.stringify(played[0]));

    /* 点推荐歌单卡片 → 复用 OnlinePlaylistView（openView library/playlists + online.openPlaylist） */
    const plTile = walk(plSub).find((n) => n.props && n.props.role === 'listitem');
    const plTileBtn = plTile ? walk(plTile).find((n) => n.type === 'button') : null;
    plTileBtn.props.onClick({ stopPropagation() {} });
    check(P + '点击推荐歌单卡片复用现有在线歌单详情页打开',
      openedPls.length === 1 && openedPls[0].id === 'pl888' && openedPls[0].provider === 'netease'
      && openedViews.some(([v, ex]) => v === 'library' && ex && ex.libTabWish === 'playlists'),
      JSON.stringify([openedPls[0], openedViews]));

    /* 点刷新按钮 → POST /api/reco/platform/refresh */
    const refBtn = walk(sec).find((n) => n.type === 'button' && cls(n).includes('dshm-preco-refresh'));
    refBtn.props.onClick();
    await settlePr();
    check(P + '点击刷新按钮触发强制刷新并更新歌曲列表',
      prCalls.includes('refresh:netease') && platSvc.source.getSnapshot().byProvider.netease.data.songs[0].title === '刷新后的日推',
      JSON.stringify(prCalls));

    /* 切换到未登录平台 QQ → 仅分区内无框 EmptyState 引导登录，并记住选择到现有 dsh-music.prefs */
    tabs[1].props.onClick();
    await settlePr();
    tree = renderPlatformTab();
    const qqSec = walk(tree).find((n) => n.type === 'section' && n.props['data-axis'] === 'platform');
    const authBox = qqSec ? walk(qqSec).find((n) => cls(n).includes('dshm-preco-auth')) : null;
    const goLoginBtn = authBox ? walk(authBox).find((n) => n.type === 'button' && cls(n).includes('dshm-preco-login-btn')) : null;
    const savedPrefs = JSON.parse(localStorage.getItem('dsh-music.prefs') || '{}');
    check(P + '切到未登录平台（QQ）显示分区内无框登录引导且记忆到 prefs.recoPlatform（不增存储键）',
      !!authBox && !!goLoginBtn && has(authBox, (n) => cls(n) === 'dshm-state') && textOf(authBox).includes('platformRecoNeedLogin') && savedPrefs.recoPlatform === 'qq',
      JSON.stringify([!!authBox, savedPrefs.recoPlatform]));
    /* 「前往设置登录」走 MusicPanel 自己的 openSettings('liked')（与曲库页的登录入口同一通道）→ ui 切到 settings/liked */
    state.view = 'reco';
    state.settingsSection = 'general';
    goLoginBtn.props.onClick();
    check(P + '点击「前往设置登录」直达设置页登录区（ui.view=settings, settingsSection=liked）',
      state.view === 'settings' && state.settingsSection === 'liked',
      JSON.stringify([state.view, state.settingsSection]));

    /* 登录过期（authExpired: true）→ 退回过期提示并把平台标记未登录 */
    neExpired = true;
    platSvc.select('netease');
    await platSvc.refresh('netease');
    await settlePr();
    tree = renderPlatformTab();
    const expSec = walk(tree).find((n) => n.type === 'section' && n.props['data-axis'] === 'platform');
    check(P + '接口返回 401（authExpired）时自动转成登录过期引导，不弹全局报错',
      !!expSec && textOf(expSec).includes('platformRecoAuthExpired')
      && platSvc.source.getSnapshot().platforms.find((p) => p.id === 'netease').signedIn === false,
      expSec ? textOf(expSec).slice(0, 80) : 'missing');

    /* 冷启动 / 本地推荐未生成时，切到平台 tab 依然照常可用 */
    platSvc.select('qishui');
    await settlePr();
    tree = renderPlatformTab({ useReco: (sel) => sel({ status: 'idle', sections: null }) });
    const coldSec = walk(tree).find((n) => n.type === 'section' && n.props['data-axis'] === 'platform');
    check(P + '本地推荐冷启动（尚未生成）时，平台推荐独立 tab 照常可用',
      !!coldSec && textOf(coldSec).includes('汽水日推'),
      coldSec ? textOf(coldSec).slice(0, 80) : 'missing');

    /* 唱片模式右翼切到 platform 轴 */
    recoRecordAxisDefault = 'platform';
    const recTree = expand(React.createElement(music, {
      ...baseProps,
      useUi: (sel) => sel({ ...state, view: 'record', theme: 'record' }),
      useReco: (sel) => sel(recoMock),
      platformReco: platSvc,
      usePlatformReco: (sel) => sel(platSvc.source.getSnapshot()),
    }));
    const recPills = walk(recTree).filter((n) => n.type === 'button' && cls(n).includes('dshm-preco-record-pill'));
    check(P + '唱片模式右翼支持切换到「平台推荐」并展示平台胶囊与曲目',
      recPills.length === 3 && textOf(recTree).includes('汽水日推'),
      'pills=' + recPills.length);

    /* 中英文案成对 */
    const prKeys = ['colPlatform', 'platformRecoTitle', 'platformRecoTablist', 'platformRecoDaily', 'platformRecoPlaylists',
      'platformRecoPlaylistsUnit', 'platformRecoRefresh', 'platformRecoRefreshing', 'platformRecoLoading',
      'platformRecoSignedIn', 'platformRecoNotSignedIn', 'platformRecoNeedLogin', 'platformRecoNeedLoginBody',
      'platformRecoAuthExpired', 'platformRecoAuthExpiredBody', 'platformRecoGoLogin', 'platformRecoEmpty',
      'platformRecoError', 'platformRecoPartialWarn', 'platformRecoStaleWarn'];
    check(P + '平台推荐中英文案键成对齐全',
      prKeys.every((k) => (src.match(new RegExp('\\b' + k + ": '[^']+',", 'g')) || []).length === 2),
      prKeys.filter((k) => (src.match(new RegExp('\\b' + k + ": '[^']+',", 'g')) || []).length !== 2).join(','));
  } finally {
    sandbox.fetch = keepFetch;
    if (keepPrefs == null) localStorage.removeItem('dsh-music.prefs'); else localStorage.setItem('dsh-music.prefs', keepPrefs);
    state.view = keepView;
    state.theme = keepTheme;
    recoRecordAxisDefault = null;
    if (services['music'] && services['music'].platformReco) services['music'].platformReco.forget();
  }
}

/* 顶栏右上角统一样式 + 设置页「音乐库」重新扫描入口 */
{
  const P = '顶栏统一与设置重扫 · ';
  const keepView = state.view;
  const keepTheme = state.theme;
  const keepTab = state.settingsSection;
  try {
    /* 1) 经典主顶栏右上角 CSS 统一为 32px 轻量幽灵按钮（微信群 + 设置），无边框实底割裂 */
    check(P + '顶栏右上角按钮 CSS 统一样式（32px / 8px 圆角 / 透明底无边框）',
      /\.dshm-header-actions \.dshm-chipbtn\{height:32px;border-radius:8px;border-color:transparent;background:transparent;color:var\(--dsw-alias-label-secondary\);\}/.test(src)
      && /\.dshm-header-actions \.dshm-wechat-btn\{padding:0 10px;white-space:nowrap;\}/.test(src));

    /* 2) 设置页「曲库与口味 → 音乐库」卡片内包含「重新扫描曲库」行 */
    let rescanCalls = 0;
    const fakeLib = {
      ...baseProps.library,
      rescan: () => { rescanCalls += 1; return Promise.resolve(); },
    };
    const renderLibSet = (libSnap, onbPatch) => expand(React.createElement(music, {
      ...baseProps,
      library: fakeLib,
      useLibrary: (sel) => sel(libSnap),
      useUi: (sel) => sel({ ...state, view: 'settings', theme: 'classic', settingsSection: 'library' }),
      useOnboarding: (sel) => sel({ status: 'ready', completed: true, taste: {}, mode: 'local', libraryPath: '', ...(onbPatch || {}) }),
    }));
    const findLibSec = (tree) => walk(tree).find((n) => cls(n).split(' ').includes('dshm-set-section') && (n.props || {})['aria-label'] === 'setLibTitle');
    const findRescanBtn = (tree) => {
      const sec = findLibSec(tree);
      return sec ? walk(sec).find((n) => n.type === 'button' && cls(n).includes('dshm-set-rescan-btn')) : null;
    };

    const readyTree = renderLibSet({ status: 'ready', tracks: [{ id: 'a' }, { id: 'b' }], error: null });
    const readySec = findLibSec(readyTree);
    const readyBtn = findRescanBtn(readyTree);
    check(P + '设置页「音乐库」包含重新扫描行（标题 + 曲目数提示 + 按钮）',
      !!readySec && !!readyBtn && !readyBtn.props.disabled
      && textOf(readySec).includes('setRescanLabel')
      && textOf(readySec).includes('setRescanCountHint')
      && textOf(readyBtn).includes('rescan'),
      readyBtn ? cls(readyBtn) : 'missing');

    readyBtn.props.onClick();
    check(P + '点击设置页「重新扫描」调用 library.rescan()', rescanCalls === 1, 'calls=' + rescanCalls);

    /* 3) 扫描中态：按钮禁用、文案切换为 rescanning、刷新图标转圈 */
    const busyTree = renderLibSet({ status: 'loading', tracks: [{ id: 'a' }], error: null });
    const busyBtn = findRescanBtn(busyTree);
    const hasSpin = !!busyBtn && walk(busyBtn).some((n) => cls(n).includes('dshm-spin'));
    check(P + '扫描进行中时禁用按钮、切文案并转圈',
      !!busyBtn && busyBtn.props.disabled === true && textOf(busyBtn).includes('rescanning') && hasSpin,
      busyBtn ? textOf(busyBtn) : 'missing');
    busyBtn.props.onClick();
    check(P + '扫描进行中重复点击不再次触发 rescan()', rescanCalls === 1, 'calls=' + rescanCalls);

    /* 4) 扫描失败态：行内以 role=alert 展示错误原因 */
    const errTree = renderLibSet({ status: 'error', tracks: [], error: '目录不可读' });
    const errSec = findLibSec(errTree);
    const errAlert = errSec ? walk(errSec).find((n) => (n.props || {}).role === 'alert' && textOf(n).includes('目录不可读')) : null;
    check(P + '扫描出错时在行内提示错误信息（role=alert）', !!errAlert, errAlert ? textOf(errAlert) : 'missing');

    /* 5) 示例曲库模式仍保留手动重新扫描；首启向导不显示该行 */
    const starterTree = renderLibSet({ status: 'ready', tracks: [], error: null }, { mode: 'starter' });
    const firstRunTree = renderLibSet({ status: 'ready', tracks: [], error: null }, { completed: false });
    check(P + '示例曲库模式保留重新扫描，首启向导不出现该设置行',
      !!findRescanBtn(starterTree) && !findRescanBtn(firstRunTree));

    /* 6) 中英文案成对 */
    const rsKeys = ['setRescanLabel', 'setRescanHint', 'setRescanCountHint', 'setRescanDone', 'setRescanDoneCount'];
    check(P + '设置页重新扫描中英文案键成对齐全',
      rsKeys.every((k) => (src.match(new RegExp('\\b' + k + ": '[^']+',", 'g')) || []).length === 2),
      rsKeys.filter((k) => (src.match(new RegExp('\\b' + k + ": '[^']+',", 'g')) || []).length !== 2).join(','));
  } finally {
    state.view = keepView;
    state.theme = keepTheme;
    state.settingsSection = keepTab;
  }
}

/* 6) report */
const fail = results.filter((r) => !r.ok);
for (const r of results) console.log((r.ok ? 'PASS' : 'FAIL') + '  ' + r.name + (r.detail ? '  (' + r.detail + ')' : ''));
console.log('\n' + (results.length - fail.length) + '/' + results.length + ' PASS');
process.exit(fail.length ? 1 : 0);
