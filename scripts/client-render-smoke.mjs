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
  queue: [{ id: 't1', title: '测试歌曲', artist: '测试歌手' }], queueIndex: 0,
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
let albumOpenDefault = null; /* 三十二期⑥ test hook：曲库「专辑」视图里直接打开某张专辑（key = 专辑名小写） */
let queryDefault = null; /* 三十二期⑥ test hook：LibraryView 的第一个 useState('') 是搜索词（consume-once） */
/* test hook: force the mini-bar ··· menu open so its items render (useState setter is a noop here) */
let miniMenuDefault = false;
/* 0.8.9 test hook: when set, the mini-bar root box reports this `top` (top < 180 ⇒ ··· menu opens downward) */
let miniBoxTop = null;
let playBarLyricFrame = null;
/* 0.8.23 test hooks：单独调用 LyricsPanel 时把它的第一个 useState(false)（fixOpen）置为 true，
 * 以及预置「歌词修正弹窗」的候选列表状态（setter 是 noop，异步加载后树不会自己变）。 */
let lyricsFixOpen = false;
let lyricsFixCands = null;
let lyricsFixInputs = null; /* { pending: [...] } — 按顺序替换弹窗里 useState('') 的值（note, text） */
const React = {
  Fragment: 'Fragment',
  createElement: (type, props, ...children) => {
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
    /* test hook: force the library sub-tab so the「我喜欢」list renders */
    if (v === 'library') v = libTabDefault;
    /* 三十二期⑥ test hook：曲库专辑页（useState({ album: null }) 初值换成指定专辑） */
    if (v && typeof v === 'object' && v.album === null && albumOpenDefault) v = { album: albumOpenDefault };
    if (v === '' && queryDefault !== null && /LibraryView/.test(new Error().stack || '')) { v = queryDefault; queryDefault = null; }
    /* test hook: open the mini-bar ··· menu */
    if (v === false && miniMenuDefault) v = true;
    /* 0.8.23 test hooks (consume-once; only meaningful when the panel / dialog is rendered in isolation) */
    if (v === false && lyricsFixOpen) { lyricsFixOpen = false; v = true; }
    if (v && typeof v === 'object' && v.status === 'loading' && Array.isArray(v.list) && v.meta === null && lyricsFixCands) { v = lyricsFixCands; lyricsFixCands = null; }
    if (v === '' && lyricsFixInputs && lyricsFixInputs.pending.length) v = lyricsFixInputs.pending.shift();
    /* 十七期 test hook: 预置「音源候选弹窗」状态（setter 是 noop，异步 setState 后树不会自己变） */
    if (v === null && pickerDefault) v = pickerDefault;
    /* 九期 test hook：按顺序把前几个 useState(null) 换成 listModalPlan 里的值（跳过 listModalSkip 个），
     * 让设置页的名单弹窗（及其列表数据）在没有真 setState 的 harness 里也能渲染出来。 */
    if (v === null && listModalPlan.length) {
      if (listModalSkip > 0) listModalSkip--;
      else v = listModalPlan.shift();
    }
    return [v, recordSet];
  },
  useEffect: (fn) => { try { fn(); } catch (e) { throw e; } },
  useMemo: (fn) => fn(),
  useRef: (init) => {
    /* 0.8.9 test hook: give the mini-bar root box a geometry (top < 180 ⇒ ··· menu opens downward).
     * boxRef starts as null; only that ref is null at creation, the others (dragRef etc.) start undefined. */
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
/* window listeners are recorded (useEffect cleanups never run in this harness) so a dialog's Escape hook can be asserted */
const windowListeners = [];
const windowMock = {
  __ModuleLoader__: { load: (def) => { captured = def; } },
  localStorage, innerWidth: 1440, innerHeight: 900,
  addEventListener: (type, fn, capture) => { windowListeners.push({ type, fn, capture }); },
  removeEventListener: (type, fn) => { const i = windowListeners.findIndex((l) => l.type === type && l.fn === fn); if (i >= 0) windowListeners.splice(i, 1); },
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
/* HistoryView 驻留轮询用 setInterval 登记（mock useEffect 不跑 cleanup，记录即可断言） */
const intervalCalls = [];
const rafCalls = []; /* requestAnimationFrame 桩：只记录回调、不执行（沙箱里不让滚动 / 动画真的跑） */
let qqConnected = false; /* 5w：新用户先未连接（三步引导），粘贴后变已连接 */
let matchMode = 'hit'; /* 十七期：/library/match mock 的返回形态：hit | candidates | none */
/* 十八期：一键入库任务 mock——POST 返回 { ...status, accepted }，GET status 返回同一份；测试按需改字段 */
let ingestMock = { running: false, runId: null, total: 0, done: 0, found: 0, none: 0, failed: 0, skipped: 0, queued: 0, pending: 0, items: [], error: null, startedAt: null, finishedAt: null, cancelled: false };
let ingestPosts = 0;
let pickerDefault = null; /* 十七期 test hook：渲染时注入的候选弹窗状态 */
let listModalPlan = []; /* 九期 test hook：依次替换 useState(null) 的初始值（'removed' | 'dislikes' | 行数组） */
let listModalSkip = 0;
let dislikeMockCleared = false; /* 二十五期 test hook：/library/dislike mock 是否回报 clearedLike（👎 掉一首已 ♥ 的歌） */
let applePlaylistsMock = { syncedAt: 1, playlists: [] }; /* Apple Music test hook：/apple-music/playlists 回包 */
let previewMock = null; /* 二十七期 test hook：/library/preview 回包覆盖（{status:409,error} 模拟管线锁被占 → 试听失败行） */
/* 二十八期 test hook：有状态的 ♥/👎 主机模型（和 bundle/host/likes.js 同口径：♥ 与 👎 互斥、👎 掉已 ♥ 的歌回 clearedLike 并进名单）。
   非空时接管 /library/likes、/library/dislikes、POST /library/like、POST /library/dislike 四条路由；为 null 时走原来各自的静态 mock。 */
let tasteMock = null; /* { items:{}, dislikes:{}, removed:{} } */
let likesGate = null; /* 下一次 GET /library/likes 先算好回包再等这个闸门（模拟「慢的旧请求后到」）；{ promise } */
let tasteFailNext = false; /* 下一次 POST /library/like 回 500 */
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
        ? { enabled: true, provider: 'apple', platform: 'darwin', busy: false, autoSyncHours: 6, native: { supported: true, platform: 'darwin', running: true, automation: true }, session: null,
          favorites: { knownCount: 0, lastSyncAt: null, lastResult: null, lastError: null, source: null, complete: false }, playlists: { count: 0, trackCount: 0, lastSyncAt: null, lastResult: null, syncedAt: null } }
        : url.includes('/apple-music/session')
          ? (init && init.body && JSON.parse(String(init.body)).bookmarkOnly
            ? { session: null, kind: 'all', origin: 'http://127.0.0.1', expiresAt: null, bookmark: 'javascript:(function(){})()', source: null }
            : { session: 'as1', kind: 'all', origin: 'http://127.0.0.1', expiresAt: Date.now() + 1800000, script: 'javascript:(function(){})()', copy: 'javascript:(function(){})()', bookmark: 'javascript:(function(){})()', source: 'x' })
          : url.includes('/apple-music/playlists')
            ? applePlaylistsMock
            : url.includes('/liked-sync/status')
        ? { enabled: true, providers: {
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
              /* 十七期：主机匹配接口 mock —— hit（自动命中）/ candidates（让用户选）/ none；带 pick 则返回所选候选 */
              ? (() => {
                const req = init && init.body ? JSON.parse(String(init.body)) : {};
                const ver = (id) => ({ source: 'MusicBrainz', url: 'https://musicbrainz.org/recording/' + id, verifiedAt: Date.now(), note: 'match fields: q' });
                if (req.pick) return { hit: { kind: 'song', id: req.pick, artist: '甲', title: '乙', album: null, durationMs: 1000, source: 'musicbrainz', verification: ver(req.pick) }, candidates: [], level: 'pick', query: 'q', searched: [] };
                if (matchMode === 'none') return { hit: null, candidates: [], level: 'fields', query: 'q', searched: ['fields'] };
                if (matchMode === 'candidates') return { hit: null, level: 'fields+dur', query: 'q', searched: ['fields+dur', 'fields'], candidates: [
                  { kind: 'song', id: 'c1', artist: '别人', title: '乙', album: '某专辑', durationMs: 1000, source: 'musicbrainz', verification: ver('c1'), score: 20, artistOk: false, reasons: ['artist-mismatch'], firstReleaseDate: '2001-05-01', releases: 3, official: 1, live: false },
                  { kind: 'song', id: 'c2', artist: '甲', title: '乙 (Live)', album: null, durationMs: 99000, source: 'musicbrainz', verification: ver('c2'), score: 4, artistOk: true, reasons: ['version:live'], firstReleaseDate: '2009', releases: 1, official: 0, live: true },
                ] };
                return { hit: { kind: 'song', id: 'r1', artist: '甲', title: '乙', album: null, durationMs: 1000, source: 'musicbrainz', verification: ver('r1') }, candidates: [], level: 'fields', query: 'q', searched: ['fields'] };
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
  if (previewMock && url.includes('/library/preview')) return { ok: false, status: previewMock.status || 409, json: async () => ({ error: previewMock.error }) };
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
const audioInstances = [];
class AudioMock {
  constructor() {
    this._ls = {}; this._time = 0; this.duration = NaN; this.paused = true;
    this.src = ''; this.preload = ''; this.volume = 1; this.muted = false; this.readyState = 0;
    audioInstances.push(this);
  }
  addEventListener(n, f) { (this._ls[n] = this._ls[n] || []).push(f); }
  removeEventListener(n, f) { this._ls[n] = (this._ls[n] || []).filter((x) => x !== f); }
  _emit(n) { for (const f of [...(this._ls[n] || [])]) f({ type: n }); }
  load() {
    if (!this.src) return;
    this.readyState = 4; this.duration = 200;
    this._emit('loadedmetadata'); this._emit('durationchange'); this._emit('canplay');
  }
  play() { this.paused = false; this._emit('play'); this._emit('playing'); return Promise.resolve(); }
  pause() { this.paused = true; this._emit('pause'); }
  removeAttribute(n) { if (n === 'src') { this.src = ''; this.readyState = 0; this.duration = NaN; } }
  get currentTime() { return this._time; }
  set currentTime(v) {
    if (this.readyState === 0) throw new Error('InvalidStateError: no media loaded');
    this._time = Math.max(0, Math.min(v, isFinite(this.duration) ? this.duration : v));
    this._emit('seeking'); this._emit('timeupdate'); this._emit('seeked');
  }
}
const sandbox = { window: windowMock, localStorage, console, setTimeout, clearTimeout, fetch: fetchMock,
  setInterval: (fn, ms) => { intervalCalls.push({ fn, ms }); return intervalCalls.length; }, clearInterval: noop,
  requestAnimationFrame: (fn) => { rafCalls.push(fn); return rafCalls.length; },
  document: { baseURI: 'dsh-app://app/', createElement: () => ({ setAttribute: noop, textContent: '', remove: noop }), head: { appendChild: noop }, addEventListener: noop, removeEventListener: noop },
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
const hooks = { usePlayer, useLibrary, useLyrics, useUi, useHistory, useReco, useDownload, useSync, useLikes, usePreview, useWarm, useArtistImages, useOnboarding };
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
const cls = (n) => (n && n.props && n.props.className) || '';
/* 平台行按整段 class 匹配（dshm-prv-head / -body / -open 不是行本身） */
const isCard = (n) => cls(n).split(' ').includes('dshm-prv');
const has = (tree, pred) => walk(tree).some(pred);
const textOf = (n) => {
  if (n == null || typeof n === 'boolean') return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map(textOf).join('');
  return textOf(n.children);
};

const results = [];
function check(name, ok, detail) { results.push({ name, ok, detail }); }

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
/* 三栏等高修（收口区）→ 三十二期「主打横幅 + 封面墙」后：每个区末尾仍是一个 .dshm-col-end 收口区（空区带 .dshm-col-empty 修饰），
 * 结构 = 图标徽章 + 标题（空区用 recoSectionEmpty）+ 可选正文 + 可选按钮；mock locale 回 key 本身。
 * 默认 mock 数据 today 1 / artist 1 / new 0：今日推荐有歌 → 墙，无收口区；歌手 1 位 → 常规收口；新歌空 → recoSectionEmpty + 该区的「换一批」按钮。 */
{
  const texts = (node, out = []) => {
    if (node == null) return out;
    if (typeof node === 'string') { out.push(node); return out; }
    if (Array.isArray(node)) { node.forEach((n) => texts(n, out)); return out; }
    if (typeof node === 'object') texts(node.children, out);
    return out;
  };
  const byClass = (tree, name) => walk(tree).filter((n) => cls(n).split(' ').includes(name));
  const shape = (end) => ({
    empty: cls(end).split(' ').includes('dshm-col-empty'),
    ico: byClass(end, 'dshm-col-end-ico').length,
    title: texts(byClass(end, 'dshm-col-end-title')[0])[0],
    body: texts(byClass(end, 'dshm-col-end-body')[0] || null)[0] || null,
    cta: texts(byClass(end, 'dshm-col-end-cta')[0] || null)[0] || null,
  });
  const ends = byClass(recoTree, 'dshm-col-end');
  check('reco: sections that end with an end zone are new (empty) + artist (filled); today has songs so it ends with the wall', ends.length === 2, 'count=' + ends.length);
  const shapes = ends.map(shape);
  check('reco: end zones carry section copy; empty section uses recoSectionEmpty + its CTA',
    JSON.stringify(shapes.map((s) => [s.empty, s.title, s.body, s.cta])) === JSON.stringify([
      [true, 'recoSectionEmpty', null, 'colEndNewCta'],
      [false, 'colEndArtist', 'colEndArtistBody', null]]),
    JSON.stringify(shapes));
  check('reco: each end zone has one icon badge', shapes.every((s) => s.ico === 1), JSON.stringify(shapes.map((s) => s.ico)));
  fetchCalls.length = 0; const fb = fetchBodies.length;
  byClass(recoTree, 'dshm-col-end-cta')[0].props.onClick();
  await new Promise((r) => setTimeout(r, 40));
  const refreshBodies = fetchBodies.slice(fb).filter((x) => x.url.includes('/reco/sections/refresh')).map((x) => x.body);
  check('reco: new-section CTA refreshes the new axis only',
    refreshBodies.length === 1 && /"axis":"new"/.test(refreshBodies[0]), JSON.stringify(refreshBodies));
  /* 新歌区有内容时：非空收口（无 .dshm-col-empty），标题 colEndNew + 正文 + 按钮 */
  const savedRecoEnd = recoState;
  recoState = { ...recoState, sections: { ...recoState.sections,
    new: [{ title: '新曲', artist: '新歌手', coverUrl: null }, { title: '新曲2', artist: '新歌手', coverUrl: null }] } };
  const newShapes = byClass(expand(music(baseProps)), 'dshm-col-end').map(shape);
  check('reco: populated new section becomes a regular end zone (colEndNew + body + CTA)',
    newShapes.length === 2 && !newShapes.some((s) => s.empty)
      && JSON.stringify(newShapes[0]) === JSON.stringify({ empty: false, ico: 1, title: 'colEndNew', body: 'colEndNewBody', cta: 'colEndNewCta' }),
    JSON.stringify(newShapes));
  recoState = savedRecoEnd;
  /* 今日推荐为空：无横幅（< 3 首），今日区以空收口区结束，并带自己的「换一批」 */
  const savedRecoToday = recoState;
  recoState = { ...recoState, sections: { ...recoState.sections, today: [] } };
  const emptyTree = expand(music(baseProps));
  const emptyShapes = byClass(emptyTree, 'dshm-col-end').map(shape);
  check('reco: empty today section → no hero, three end zones, today first with recoSectionEmpty + the today refresh CTA',
    emptyShapes.length === 3 && JSON.stringify(emptyShapes[0]) === JSON.stringify({ empty: true, ico: 1, title: 'recoSectionEmpty', body: null, cta: 'recoRefresh' })
    && !has(emptyTree, (n) => cls(n) === 'dshm-hero'), JSON.stringify(emptyShapes));
  fetchCalls.length = 0;
  byClass(emptyTree, 'dshm-col-end-cta')[0].props.onClick();
  await new Promise((r) => setTimeout(r, 40));
  check('reco: the empty-today CTA refreshes the today axis only', fetchCalls.some((u) => String(u).includes('/reco/sections/refresh')));
  recoState = savedRecoToday;
  check('reco: .dshm-col-end is a size container so the rich state is container-query gated',
    /^\.dshm-col-end\{[^}]*container-type:size/m.test(src) && /@container \(min-height:160px\)/.test(src));
  const keyCount = (name) => (src.match(new RegExp('\\b' + name + ':', 'g')) || []).length;
  const endKeys = ['colEndToday', 'colEndArtist', 'colEndNew', 'colEndTodayBody', 'colEndArtistBody', 'colEndNewBody', 'colEndNewCta'];
  check('reco: colEnd* locale keys present in both zh and en', endKeys.every((k) => keyCount(k) === 2),
    JSON.stringify(endKeys.map((k) => [k, keyCount(k)])));
}

/* 4x) 十期：三栏各自「重新推荐」 + 播放按钮缓存转圈 */
const refreshBtns = walk(recoTree).filter((n) => /dshm-col-refresh/.test(cls(n)));
check('reco shows one refresh button per column', refreshBtns.length === 3, 'count=' + refreshBtns.length);
check('reco refresh buttons are enabled', refreshBtns.every((b) => !b.props.disabled));
fetchCalls.length = 0;
refreshBtns[0].props.onClick();
await new Promise((r) => setTimeout(r, 40));
check('refresh calls the per-column POST route',
  fetchCalls.some((u) => String(u).includes('/reco/sections/refresh')), JSON.stringify(fetchCalls.slice(0, 3)));

const savedRecoSpin = recoState;
recoState = { ...recoState, refreshing: { today: true, artist: false, new: false } };
const spinColTree = expand(music(baseProps));
const loaders = walk(spinColTree).filter((n) => cls(n) === 'dshm-col-loading');
check('refreshing column shows exactly one column loader', loaders.length === 1, 'count=' + loaders.length);
check('refreshing column keeps the other columns intact',
  walk(spinColTree).filter((n) => /dshm-col-refresh/.test(cls(n)) && n.props.disabled).length === 1);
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
check('··· menu exposes play mode / dislike / 歌词不对 / collapse / hide as menu items', menuItems.length === 5
  && menuText(menuItems[1]).includes('dislikeBtn') && menuText(menuItems[2]).includes('lyricsFixOpen') && menuText(menuItems[3]).includes('miniCollapse') && menuText(menuItems[4]).includes('hideMini'),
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
  check('0.8.5 settings: returning mode = 132px label column grid + hairline separators; one selection colour (brand) for chips and tiles; status/placeholder contrast tokens',
    /\.dshm-settings-returning \.dshm-set-section\{display:grid;grid-template-columns:132px minmax\(0,1fr\);column-gap:24px;padding:22px 0;border-bottom:1px solid var\(--dsw-alias-border-l1\);scroll-margin-top:64px;\}/.test(src)
    && /\.dshm-wchip-on,\.dshm-wchip-on:hover\{background:color-mix\(in srgb,var\(--dsw-alias-brand-primary\) 9%,var\(--dsw-alias-bg-layer-1\)\);color:var\(--dsw-alias-label-primary\);/.test(src)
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
  check('…bar carries cover · title→正在播放 · artist→歌手页 · prev/play/next · seek with two time labels · ♥ · mini-bar toggle · ···', (() => {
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
      && !!side && walk(side).filter((n) => /(^| )dshm-iconbtn( |$)/.test(cls(n))).length === 3 && byCls('dshm-playbar-like').length === 1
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
check('zh locale has no duplicate keys (no shadowing)', !!zhBlock.text && zhBlock.dup.length === 0, 'dups=' + JSON.stringify(zhBlock.dup));
check('en locale has no duplicate keys (no shadowing)', !!enBlock.text && enBlock.dup.length === 0, 'dups=' + JSON.stringify(enBlock.dup));
check('no stale "stage 3" copy in zh/en', !/阶段 ?3|stage ?3/i.test(zhBlock.text) && !/阶段 ?3|stage ?3/i.test(enBlock.text));

/* 5y) integration: the real 「设置」chipbtn writes the REAL ui store and the panel
 *     re-renders into the settings view (closes the GUI-only gap). */
const uiStore = svc.hooks && svc.hooks.ui;
check('first run (host says completed=false) auto-opens the settings page', uiStore.getSnapshot().view === 'settings',
  'view=' + uiStore.getSnapshot().view);
uiStore.set({ view: 'library', settingsSection: null, lyricsOpen: false });
const useUiReal = (sel) => sel(uiStore.getSnapshot());
const realProps = { ...baseProps, useUi: useUiReal };
const realHeader = expand(music(realProps));
/* 右上角「设置」是纯图标幽灵按钮（不再常驻文字），靠 aria-label 识别 */
const settingsBtn = walk(realHeader).find((n) => /dshm-chipbtn-icon/.test(String(cls(n) || '')) && (n.props || {})['aria-label'] === 'settingsTitle');
check('settings button is rendered and enabled', !!settingsBtn && !(settingsBtn.props || {}).disabled);
check('header no longer carries the mini-bar toggle (moved to the docked bar in 二十六期)', (() => {
  const hdr = walk(realHeader).find((n) => cls(n) === 'dshm-header');
  const tg = hdr ? walk(hdr).find((n) => /dshm-chipbtn-toggle/.test(String(cls(n) || '')) || ((n.props || {})['aria-label'] === 'miniToggle')) : undefined;
  return !!hdr && !tg;
})());
check('rescan stays inside the library tab only (not in reco/history/now header)', (() => {
  const hdr = (v) => { uiStore.set({ view: v }); return expand(music(realProps)); };
  const inLib = has(hdr('library'), (n) => cls(n) === 'dshm-chipbtn' && (n.children || []).includes('rescan'));
  const inReco = has(hdr('reco'), (n) => cls(n) === 'dshm-chipbtn' && (n.children || []).includes('rescan'));
  uiStore.set({ view: 'library' });
  return inLib && !inReco;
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
check('returning settings view renders a compact title row (back arrow + title; no first-run hero, no gear/hint)', has(realSettingsTree, (n) => cls(n) === 'dshm-set-top'
    && has(n, (x) => cls(x) === 'dshm-set-title' && (x.children || []).includes('settingsTitle')))
  && !has(realSettingsTree, (n) => cls(n) === 'dshm-logo') && walk(realSettingsTree).filter(isCard).length === 5
  && !has(realSettingsTree, (n) => /dshm-count|dshm-set-head-icon/.test(cls(n))));
const retLabels = walk(realSettingsTree).filter((n) => cls(n) === 'dshm-set-label').map((n) => (n.children || []).join(','));
const retSections = walk(realSettingsTree).filter((n) => cls(n) === 'dshm-set-section');
check('returning settings is a two-column list: 4 labelled sections (liked / taste / library / background — 三十期：theme closed by default), each = label + body, no subs', JSON.stringify(retLabels) === JSON.stringify(['setLikedTitle', 'setTasteTitle', 'setLibTitle', 'bgTitle'])
  && retSections.length === 4 && retSections.every((s) => { const k = s.children || []; return cls(k[0]) === 'dshm-set-label' && cls(k[1]) === 'dshm-set-body'; })
  && !has(realSettingsTree, (n) => (n.props || {})['data-theme-choice'] || (n.props || {})['aria-label'] === 'themeTitle')
  && !has(realSettingsTree, (n) => cls(n) === 'dshm-wstep-sub') && has(realSettingsTree, (n) => cls(n) === 'dshm-settings dshm-settings-returning'),
  JSON.stringify(retLabels));
const openSettingsTree = expand(music({ ...realProps, themeSettingsOpen: true }));
check('…with themeSettingsOpen=true the returning page is back to 5 sections with the theme swatches (classic checked)', (() => {
  const labels = walk(openSettingsTree).filter((n) => cls(n) === 'dshm-set-label').map((n) => (n.children || []).join(','));
  const sw = walk(openSettingsTree).filter((n) => (n.props || {})['data-theme-choice']);
  return JSON.stringify(labels) === JSON.stringify(['setLikedTitle', 'setTasteTitle', 'setLibTitle', 'themeTitle', 'bgTitle']) && sw.length === 2 && sw[0].props['aria-checked'] === true;
})(), JSON.stringify(walk(openSettingsTree).filter((n) => cls(n) === 'dshm-set-label').map((n) => (n.children || []).join(','))));
check('first-run wizard keeps the card/foot layout and only loses the icon chips', !/dshm-set-head-icon/.test(src)
  && /\.dshm-settings-first \.dshm-set-body\{display:contents;\}/.test(src));
const backBtn = walk(realSettingsTree).find((n) => cls(n) === 'dshm-set-back');
check('returning settings has a back arrow in the title row and NO footer / save button', !!backBtn && (backBtn.props || {})['aria-label'] === 'settingsBack'
  && !has(realSettingsTree, (n) => /dshm-set-foot/.test(cls(n))) && !has(realSettingsTree, (n) => /dshm-wbtn/.test(cls(n)) && (n.children || []).includes('settingsSave')));
const tileChecks = walk(realSettingsTree).filter((n) => cls(n) === 'dshm-bg-tilecheck');
check('every background tile carries a check badge node (shown only on the checked tile, not colour alone)', tileChecks.length === 4
  && tileChecks.every((n) => (n.props || {})['aria-hidden'] === true && has(n, (x) => x.type === 'svg'))
  && /\.dshm-bg-tilebtn\[aria-checked="true"\] \.dshm-bg-tilecheck\{display:inline-flex;\}/.test(src),
  'badges=' + tileChecks.length);

/* 5a3b) 设置页背景选择：四个 radio（小蓝鱼/晨雾/暖沙/唱片，点阵版已删），点选立即写 ui store + prefs（面板/迷你条同步） */
{
  const tiles = walk(realSettingsTree).filter((n) => cls(n) === 'dshm-bg-tilebtn');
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
if (backBtn) backBtn.props.onClick();
const afterBack = uiStore.getSnapshot();
check('back returns to the library view', afterBack.view === 'library' && afterBack.settingsSection === null, 'view=' + afterBack.view);
/* 0.8.5 自动保存：曲库单选点一下立即落盘；口味标签 400ms 防抖落盘；页面上没有任何保存按钮 */
const obBefore = fetchBodies.length;
const modeChips = walk(realSettingsTree).filter((n) => cls(n).split(' ').includes('dshm-wchip') && (n.props || {}).role === 'radio');
check('library mode is a two-option radio chip row (local / starter) with exactly one checked', modeChips.length === 2
  && modeChips.map((n) => (n.children || []).join(',')).join('|') === 'setLibLocalShort|setLibStarterShort'
  && modeChips.filter((n) => n.props['aria-checked'] === true).length === 1
  && has(realSettingsTree, (n) => cls(n) === 'dshm-wchips' && (n.props || {}).role === 'radiogroup' && (n.props || {})['aria-label'] === 'setLibTitle')
  && !has(realSettingsTree, (n) => /^dshm-wcard( |$)/.test(cls(n))),
  modeChips.map((n) => (n.children || []).join(',') + '=' + n.props['aria-checked']).join('|'));
modeChips.find((n) => n.props['aria-checked'] === false).props.onClick();
await new Promise((r) => setTimeout(r, 30));
check('picking the other library mode saves immediately (no save button)', fetchBodies.slice(obBefore).some((x) => x.url.includes('/onboarding/complete') && /"libraryMode":"(starter|local)"/.test(x.body)),
  JSON.stringify(fetchBodies.slice(obBefore).filter((x) => x.url.includes('/onboarding'))));
const tasteBefore = fetchBodies.length;
const offChip = walk(realSettingsTree).find((n) => cls(n) === 'dshm-wchip' && (n.props || {})['aria-pressed'] === false);
offChip.props.onClick();
check('taste chip toggle does NOT POST synchronously (debounced)', !fetchBodies.slice(tasteBefore).some((x) => x.url.includes('/onboarding/complete')));
await new Promise((r) => setTimeout(r, 480));
check('taste chip toggle auto-saves after the 400ms debounce with the genres payload', fetchBodies.slice(tasteBefore).some((x) => x.url.includes('/onboarding/complete') && /"genres"/.test(x.body)),
  JSON.stringify(fetchBodies.slice(tasteBefore).filter((x) => x.url.includes('/onboarding'))));

/* 5x) v8 taste plumbing + v9 card rail / background loads */
check('library renders the liked card rail', has(realHeader, (n) => cls(n) === 'dshm-favs'));
check('empty likes show the rail guidance', has(realHeader, (n) => cls(n) === 'dshm-favs-empty'));
const likedItemsState = (sel) => sel({
  keys: {}, dislikes: {}, loaded: true, error: null,
  items: [{ key: 'k1', artist: '甲', title: '乙', trackId: 't1', audioUrl: '/a.mp3', coverUrl: null, inLibrary: true, durationMs: 1000 }],
});
/* 「我喜欢」书架：≤12 首时只在顶部留「查看全部 ›」，末尾不再重复一张虚线卡（去双入口） */
const railTree = expand(music({ ...baseProps, useUi: (sel) => sel({ ...state, view: 'library' }), useLikes: likedItemsState }));
/* 三十二期：卡片架 = 紧凑横幅 + 一排封面 tile（已喜欢的 tile 右上角小红心，无 ♥/👎 操作钮） */
check('liked shelf renders a compact hero (kicker favsTitle) and, with one liked song, no empty rail; no duplicate view-all card when ≤12',
  has(railTree, (n) => cls(n) === 'dshm-hero dshm-hero-compact' && has(n, (x) => cls(x) === 'dshm-hero-kicker' && (x.children || [])[0] === 'favsTitle'))
  && !has(railTree, (n) => cls(n) === 'dshm-favs-rail') && !has(railTree, (n) => String(cls(n) || '').includes('dshm-favcard-more')));
const manyLiked = (sel) => sel({
  keys: {}, dislikes: {}, loaded: true, error: null,
  items: Array.from({ length: 13 }, (_, i) => ({ key: 'k' + i, artist: '甲', title: '乙' + i, trackId: 't' + i, audioUrl: '/a' + i + '.mp3', coverUrl: null, inLibrary: true, durationMs: 1000 })),
});
const railMany = expand(music({ ...baseProps, useUi: (sel) => sel({ ...state, view: 'library' }), useLikes: manyLiked }));
check('liked rail shows the view-all card only when items overflow (>12)', has(railMany, (n) => String(cls(n) || '').includes('dshm-favcard-more')));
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
/* Apple Music 行（第四行）：图标 / 从未同步状态 / 展开后默认「网页」方法（拖书签 + 打开站点 + 进度条）、
 *     方法 tab 切换（macOS 显示 Music.app 自动同步、含每 N 小时文案；文件 = 隐藏 input[type=file]）、管理按钮、CSS 只用主题 token */
{
  const svcApple = svc.appleSync;
  check('apple-sync service is injected into the panel (hooks.appleSync + appleSync)', !!svcApple && !!svcApple.source && typeof svcApple.prepareWeb === 'function'
    && !!comps && typeof comps.music === 'function');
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
 * 返回 / 标题+首数 / 搜索（占满中间，幽灵样式）/ 入库（安静钮）/ 播放（唯一主按钮）/ 模式 / 同步中；
 * 旧的 dshm-libtabs、列表页的 dshm-toolbar、dshm-likes-bar、「N 首还没入库」胶囊、页头走带键 [⏮][⏭] 都不再出现 */
const likesBar = walk(srcTree2).find((n) => cls(n) === 'dshm-listbar');
const inBar = (pred) => !!likesBar && !!walk(likesBar).find(pred);
check('likes tab renders the shared ListBar as a single row and none of the old rows (no dshm-toolbar / dshm-likes-bar / libtabs / missing-chip)',
  !!likesBar && !has(srcTree2, (n) => cls(n).split(' ').includes('dshm-toolbar')) && !has(srcTree2, (n) => cls(n) === 'dshm-libtabs')
  && !has(srcTree2, (n) => cls(n) === 'dshm-likes-bar') && !has(srcTree2, (n) => cls(n) === 'dshm-missing-chip')
  && inBar((n) => n.type === 'button' && n.props['aria-label'] === 'favsBack')
  && inBar((n) => cls(n) === 'dshm-listbar-title' && (n.children || []).includes('libTabLikes'))
  && inBar((n) => cls(n) === 'dshm-listbar-total' && /\d+ tracksUnit/.test((n.children || []).join(' ')))
  && inBar((n) => n.type === 'input' && n.props.type === 'search')
  && inBar((n) => n.type === 'button' && cls(n).includes('dshm-listbar-quiet') && (n.children || []).includes('addMissingBatch'))
  && inBar((n) => n.type === 'button' && cls(n).includes('dshm-listbar-play') && n.props.title === 'playLikes' && (n.children || []).includes('play'))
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
check('likes header counts all liked songs next to the title (the "not yet in library" chip is gone)', has(srcTree2, (n) => cls(n) === 'dshm-listbar-total' && (n.children || [])[0] === '1 tracksUnit'));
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
  if (mutedRow) mutedRow.props.onClick({ stopPropagation: noop });
  const matchingNow = (dlStore.getSnapshot().matching || []).slice();
  check('the very same tick: a 「核实音源中」 row for this song (front=true) is already in the download store → the float can show it instantly',
    matchingNow.length === 1 && matchingNow[0].status === 'checking' && matchingNow[0].front === true && matchingNow[0].title === '乙',
    JSON.stringify(matchingNow));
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
    /* 0.8.13：停止钮只在「我喜欢」页头（和空态）；首页卡片架头部是「播放」，任务跑起来也不换成入库/停止 */
    const homeTree = expand(music({ ...realProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), useLikes: withSources, useIngest: (sel) => sel(services['music'].ingest.source.getSnapshot()) }));
    check('home favs head keeps the 「播放」 button even while the ingest job runs (no stop / ingest button sneaks back)',
      !!walk(homeTree).find((n) => cls(n) === 'dshm-favs-head' && has(n, (x) => x.type === 'button' && x.props.title === 'playLikes'))
      && !walk(homeTree).some((n) => n.type === 'button' && ((n.children || []).includes('addMissingBatch') || n.props['aria-label'] === 'ingestStopAll')));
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
    ingestMock = { ...ingestMock, running: false, finishedAt: 2, done: 1, found: 1, queued: 1, pending: 0 };
    await services['music'].ingest.refresh();
  }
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
    && has(scanTree, (n) => cls(n) === 'dshm-listbar-total' && has(n, (x) => cls(x) === 'dshm-count-spin' && x.props.role === 'status' && String(x.props.title || '').startsWith('scanProgress') && has(x, (s) => s.type === 'svg' && cls(s).includes('dshm-spin')))));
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
  const setN = setCalls.length;
  ctas.children[1].props.onClick();
  check('second CTA switches to the likes sub-page (setLibTab likes)', setCalls.slice(setN).includes('likes'));
  /* 曲库非空：卡片架头部 */
  libState = saved;
  const shelfTree = expand(music({ ...realProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), useLikes: withSources }));
  const head = walk(shelfTree).find((n) => cls(n) === 'dshm-favs-head');
  const chip = head && walk(head).find((n) => cls(n) === 'dshm-missing-chip');
  const add = head && walk(head).find((n) => n.type === 'button' && (n.children || []).includes('addMissingBatch'));
  /* 0.8.13：首页卡片架头部的「一键入库 N 首」换成「播放」直达（入库仍在「我喜欢」页头和空态）；没有可播的歌 → 禁点 */
  const playBtn = head && walk(head).find((n) => n.type === 'button' && n.props.title === 'playLikes');
  check('non-empty library: the favs shelf head drops the missing-chip + ingest pill and shows a 「播放」 button next to 查看全部 (disabled while nothing is playable)',
    !!head && !chip && !add && !!playBtn && cls(playBtn) === 'dshm-chipbtn dshm-chipbtn-primary' && (playBtn.children || []).includes('play') && playBtn.props.disabled === true
    && !!walk(head).find((n) => cls(n) === 'dshm-chipbtn dshm-favs-all'),
    JSON.stringify(head ? head.children.map((c) => (typeof c === 'string' ? c : cls(c) + ':' + JSON.stringify(c.children).slice(0, 40))) : null));
  /* 用户：「我喜欢」「N 首」也等同于点击「查看全部 ›」 */
  const shelfHead = walk(shelfTree).find((n) => cls(n) === 'dshm-favs-head' && has(n, (x) => (x.children || []).includes('favsTitle'))); /* 非空曲库的卡片架那枚（空态那枚用 libTabLikes，也同样可点） */
  const jumps = shelfHead ? walk(shelfHead).filter((n) => n.type === 'button' && cls(n).split(' ').includes('dshm-favs-jump')) : [];
  const allBtn = shelfHead && walk(shelfHead).find((n) => cls(n) === 'dshm-chipbtn dshm-favs-all');
  check('the shelf head 「我喜欢」 title and 「N 首」 count are themselves buttons (title keeps its 600-weight style, count keeps dshm-count)',
    jumps.length === 2 && cls(jumps[0]) === 'dshm-favs-title dshm-favs-jump' && (jumps[0].children || []).includes('favsTitle')
    && cls(jumps[1]) === 'dshm-count dshm-favs-jump' && /\d+ tracksUnit/.test((jumps[1].children || []).join(' ')),
    JSON.stringify(jumps.map((j) => [cls(j), j.children])));
  check('…both jump buttons share the exact handler of 查看全部 › and carry its tooltip',
    !!allBtn && jumps.length === 2 && jumps.every((j) => j.props.title === 'favsViewAll' && typeof j.props.onClick === 'function' && String(j.props.onClick) === String(allBtn.props.onClick)),
    JSON.stringify({ all: allBtn && String(allBtn.props.onClick), jumps: jumps.map((j) => String(j.props.onClick)) }));
  check('muted shelf cards are clickable and say so (tooltip = 入库 hint, not “unplayable”; cursor pointer)',
    src.includes(".dshm-favcard-off{opacity:.55;cursor:pointer;}") && src.includes("off: !!tr.muted, offTitle: tr.muted ? t('favsCardMuted') : ''")
    && src.includes("favsCardMuted: '还没入库 · 点击会先联网核实音源再下载，完成后播放'"));
  const noMissing = (sel) => sel({ keys: {}, dislikes: {}, loaded: true, error: null, items: [
    { key: 'kD', artist: '庚', title: '辛', audioUrl: 'http://local/a.mp3', inLibrary: true, durationMs: 1000 }] });
  const cleanTree = expand(music({ ...realProps, useUi: (sel) => sel({ ...uiStore.getSnapshot(), view: 'library' }), useLikes: noMissing }));
  const cleanHead = walk(cleanTree).find((n) => cls(n) === 'dshm-favs-head');
  const cleanPlay = cleanHead && walk(cleanHead).find((n) => n.type === 'button' && n.props.title === 'playLikes');
  check('all liked songs already in library → no chip / no batch button on the shelf head; the 「播放」 button is enabled',
    !!cleanHead && !has(cleanHead, (n) => cls(n) === 'dshm-missing-chip') && !has(cleanHead, (n) => n.type === 'button' && (n.children || []).includes('addMissingBatch'))
    && !!cleanPlay && cleanPlay.props.disabled === false);
  /* 0.8.13 首页播放直达：点一下 = 播放整份我喜欢 + 直接切到喜欢列表页 */
  if (cleanPlay) {
    const sN = setCalls.length;
    cleanPlay.props.onClick();
    const pq = playerSvc.source.getSnapshot();
    check('home 「播放」 plays the whole liked list from the top and jumps straight to the likes page',
      Array.isArray(pq.queue) && pq.queue.length === 1 && pq.queueIndex === 0 && pq.queue[0] && pq.queue[0].audioUrl === 'http://local/a.mp3'
      && setCalls.slice(sN).includes('likes'),
      JSON.stringify({ queue: (pq.queue || []).map((t) => t && t.audioUrl), index: pq.queueIndex, sets: setCalls.slice(sN) }));
  }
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
check('empty likes rail still renders and the header keeps the settings entry', has(noLikesTree, (n) => cls(n) === 'dshm-favs-empty')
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
  let dlState = { running: false, total: 0, done: 0, items: [] }; /* /download/status 的可变回包（取消后要能变） */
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

/* 5w2) 二十七期「试听缓存」进度行（复用右下角入库提示浮层）：推荐 / 歌手页 / 搜索点一首不在本地的歌 →
 *    浮层自动弹出；只有试听时标题改「试听缓存」、底部说明「不入库」；行：试听加载中（转圈）→ 已就绪（可点播缓存流）/ 试听失败（带原因）；
 *    与下载队列同屏时保留「入库队列」标题、试听块自带小标题；全程不触发任何入库 / 下载请求；就绪 / 失败行 12s 后自动收走 */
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
  const item = { title: '试听曲X', artist: '试听歌手', album: '专辑X', coverUrl: null, durationMs: 200000, verification: { ok: true } };
  const calls0 = fetchCalls.length;
  const run = warmSvc.playOne(item);
  const snapLoading = snap();
  check('playOne publishes a loading row for the clicked song while its preview cache is being fetched',
    snapLoading.running === true && (snapLoading.rows || []).length === 1 && snapLoading.rows[0].status === 'loading' && snapLoading.rows[0].artist === '试听歌手' && snapLoading.rows[0].title === '试听曲X',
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
  await run; await tick();
  const snapReady = snap();
  const readyTree = expand(floatComp(fp()));
  const readyRows = rowsOf(readyTree);
  check('once cached the row turns 已就绪 and becomes a play button for the preview stream; no download / likes / ingest request was made',
    snapReady.running === false && (snapReady.rows || []).length === 1 && snapReady.rows[0].status === 'ready' && snapReady.rows[0].audioUrl === '/dsh-music/preview/abc.m4a'
    && readyRows.length === 1 && readyRows[0].type === 'button' && readyRows[0].props['aria-label'] === 'downloadPlayOne' && cls(readyRows[0]).includes('dshm-dl-row-play')
    && saysRow(readyRows[0], 'previewFloatReady') && !has(readyRows[0], (n) => cls(n) === 'dshm-spin')
    && chipOf(readyTree) === 'previewFloatReady' && has(readyRows[0], (n) => cls(n).split(' ').includes('dshm-dl-ok'))
    && !fetchCalls.slice(calls0).some((u) => /\/api\/(download|ingest|library\/likes)/.test(String(u))),
    JSON.stringify({ rows: snapReady.rows, calls: fetchCalls.slice(calls0).map(String) }));
  if (readyRows[0]) readyRows[0].props.onClick();
  check('clicking the 已就绪 row plays the cached preview stream (id preview:<key>, index 0 — never a library track)',
    played.length === 1 && played[0][0].length === 1 && String(played[0][0][0].id).startsWith('preview:') && played[0][0][0].title === '试听曲X' && played[0][0][0].audioUrl === '/dsh-music/preview/abc.m4a' && played[0][1] === 0,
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

/* 5aa) 列表级「播放」三态 + 当前行交互 + 定位当前曲。
 * 正在播的歌在这个列表里（与行高亮同一判据，不要求队列 == 列表）时，页头 / 工具栏的「播放」变「暂停」(在播) 或「继续」(暂停着)，
 * 点了 toggle 而不是从头重播；不在列表里（推荐 preview 曲）时仍是「播放」(playAll)。当前行点击 = 暂停 / 继续，行尾按钮常显 ⏸/▶。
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
  /* 1) 正在播的歌不在这个列表里（推荐页的 preview 曲）→ 曲库工具栏「播放全部」/ 首页「播放」/ 喜欢页头都还是播放键 */
  realPlayTracks([{ id: 'preview:推荐歌手::新歌', title: '新歌', artist: '推荐歌手', album: '', duration: 100, audioUrl: '/dsh-music/audio/p1' }], 0);
  check('setup: one-track preview queue playing', store.getSnapshot().playing === true && /^preview:/.test(store.getSnapshot().track.id));
  let tree = render('library');
  let tb = primaryIn(tree, 'dshm-listbar');
  let fh = primaryIn(tree, 'dshm-favs-head');
  check('current song NOT in the list: toolbar keeps “播放全部” and homepage keeps “播放” (play-all entries)',
    !!tb && texts(tb) === 'playAll' && tb.props.title === 'playAll' && !!fh && texts(fh) === 'play' && fh.props.title === 'playLikes',
    JSON.stringify({ tb: tb && texts(tb), fh: fh && texts(fh) }));
  let treeL = render('likes');
  let lp0 = primaryIn(treeL, 'dshm-listbar');
  check('current song NOT in the liked list: likes header keeps “播放” (playLikes)', !!lp0 && texts(lp0) === 'play' && lp0.props.title === 'playLikes', lp0 && texts(lp0));
  /* 1b) 用户实际场景：从推荐 / 正在播放点了一首「喜欢」里的歌 → 单曲队列，队列 ≠ 列表，但正在播的歌在列表里 → 按钮必须反映播放状态 */
  realPlayTracks([T2], 0);
  tree = render('library');
  tb = primaryIn(tree, 'dshm-listbar');
  fh = primaryIn(tree, 'dshm-favs-head');
  check('single-track queue of a LISTED song (queue ≠ list): toolbar reads “暂停”, homepage is the “正在播放” chip',
    !!tb && texts(tb) === 'pause' && !!fh && texts(fh) === 'nowPlaying', JSON.stringify({ tb: tb && texts(tb), fh: fh && texts(fh) }));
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
  /* 2) 整列表在队列里（顺序不同也算）→ 工具栏按钮变「暂停」，点了 toggle；暂停后变「继续」 */
  store.set({ queue: [T3, T1, T2], queueIndex: 1, track: T1, playing: true });
  tree = render('library');
  tb = primaryIn(tree, 'dshm-listbar');
  check('queue == library list (as a set): toolbar button becomes “暂停” and keeps the primary fill',
    !!tb && texts(tb) === 'pause' && cls(tb).includes('dshm-chipbtn-primary') && !tb.props.disabled, tb && texts(tb));
  if (tb) tb.props.onClick();
  check('…clicking it pauses (no re-queue)', store.getSnapshot().playing === false && store.getSnapshot().queue[0].id === 't3');
  tree = render('library');
  tb = primaryIn(tree, 'dshm-listbar');
  check('…and while paused it reads “继续” (resume), clicking resumes', !!tb && texts(tb) === 'resume' && (tb.props.onClick(), store.getSnapshot().playing === true));
  /* 3) 首页「我喜欢」按钮：队列 == 喜欢列表且在播 → 状态键「正在播放」，点了不暂停 */
  realPlayTracks([T1, T2], 0);
  tree = render('library');
  fh = primaryIn(tree, 'dshm-favs-head');
  check('queue == liked list & playing: homepage button is the “正在播放” status chip (dshm-chipbtn-on)',
    !!fh && texts(fh) === 'nowPlaying' && cls(fh).includes('dshm-chipbtn-on'), fh && texts(fh));
  if (fh) fh.props.onClick();
  check('…clicking the status chip only navigates (nothing pauses or restarts)', store.getSnapshot().playing === true && store.getSnapshot().queue.length === 2 && store.getSnapshot().track.id === 't1');
  const favCur = walk(tree).find((n) => cls(n).split(' ').includes('dshm-song-current') && has(n, (x) => cls(x) === 'dshm-song-heart'));
  check('homepage rail marks the playing song’s tile (dshm-song-current + eq badge on the cover)', !!favCur && has(favCur, (n) => cls(n) === 'dshm-song-eq'), 'found=' + !!favCur);
  const curRowLib = curRow(tree);
  check('library list still renders the playing row as current', !!curRowLib);
  store.set({ playing: false });
  tree = render('library');
  fh = primaryIn(tree, 'dshm-favs-head');
  check('queue == liked list & paused: homepage button reads “继续”', !!fh && texts(fh) === 'resume' && cls(fh).includes('dshm-chipbtn-primary'), fh && texts(fh));
  /* 4) 「我喜欢」页头：队列 == 喜欢列表 → 暂停 / 继续；否则「播放」+ playLikes */
  store.set({ playing: true });
  tree = render('likes');
  const lp = primaryIn(tree, 'dshm-listbar');
  check('likes header: queue == liked list → “暂停” (toggle)', !!lp && texts(lp) === 'pause' && cls(lp).includes('dshm-listbar-play'), lp && texts(lp));
  if (lp) lp.props.onClick();
  check('…toggles playback', store.getSnapshot().playing === false);
  realPlayTracks([T3], 0);
  tree = render('likes');
  const lp2 = primaryIn(tree, 'dshm-listbar');
  check('likes header: current song NOT in the liked list → back to “播放” with the playLikes tooltip', !!lp2 && texts(lp2) === 'play' && lp2.props.title === 'playLikes' && !lp2.props.disabled, lp2 && texts(lp2));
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
  const isPlay = (b, title, text) => /dshm-chipbtn-primary dshm-listbar-play/.test(cls(b)) && b.props.title === title && (b.children || []).includes(text);
  const isListMode = (b) => cls(b) === 'dshm-chipbtn dshm-chipbtn-icon dshm-listmode' && typeof b.props.onClick === 'function';
  const noSkip = (list) => !list.some((x) => x.props.title === 'prev' || x.props.title === 'next');
  /* 1) 曲库页：搜索 · 封面/列表切换 · ▶ 播放全部 · 模式；播放键紧挨着收尾的模式键；没有旧的 dshm-toolbar、没有走带键 */
  let tree = render('library');
  let b = bar(tree);
  let btns = barBtns(tree);
  check('library toolbar is the shared ListBar: [search][封面/列表][▶ 播放全部][mode] — no group-by dropdown any more, play chip right before the trailing mode button, no prev/next, no dshm-toolbar',
    !!b && !has(tree, (n) => cls(n).split(' ').includes('dshm-toolbar')) && !has(tree, (n) => cls(n) === 'dshm-likes-bar')
    && !!walk(b).find((n) => n.type === 'input' && n.props.type === 'search')
    && !walk(b).some((n) => n.type === 'select')
    && btns.length === 3 && isListMode(btns[0]) && btns[0].props['aria-label'] === 'listModeWall' && isPlay(btns[1], 'playAll', 'playAll') && isMode(btns[2]) && noSkip(btns),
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
  check('wall mode: locate / visibility / entry locate share one selector that also matches the current tile; the observer re-attaches on listMode change; the likes rail likewise; a located tile flashes',
    /const CUR_SEL = '\.dshm-row-current, \.dshm-song-current';/.test(src) && (src.match(/listEl\.querySelector\(CUR_SEL\)/g) || []).length === 3
    && /\}, \[libTab, curInList, currentId, likedFiltered, shownList, listMode\]\);/.test(src)
    && /rail\.querySelector\('\.dshm-song-current, \.dshm-favcard-current'\)/.test(src)
    && /:where\(\.dshm-song\)\.dshm-row-flash\{animation:dshm-row-flash 1\.4s ease-out;/.test(src)
    && has(wallCur, (n) => cls(n) === 'dshm-list dshm-list-wall'));
  /* 三十二期⑥：曲库「歌曲 / 专辑」子标签（分段控件，记在 prefs）→ 专辑网格（按专辑名归组，封面即入口）→ 专辑页（返回 · 封面 · 播放专辑 · 墙） */
  {
    const keep = libState;
    const T4 = { id: 't4', title: '第四首', artist: '测试歌手', album: '测试专辑', duration: 150, audioUrl: '/dsh-music/audio/t4', source: 'dsh-music' };
    libState = { status: 'ready', tracks: [T1, T2, T3, T4], error: null };
    const seg = (tree) => walk(tree).find((n) => cls(n) === 'dshm-seg');
    const segBtns = (tree) => walk(seg(tree)).filter((n) => /\bdshm-seg-btn\b/.test(cls(n)));
    const albBtns = (tree) => walk(tree).filter((n) => cls(n) === 'dshm-album-btn');
    const tilesIn = (node) => walk(node).filter((n) => cls(n).split(' ').includes('dshm-song'));
    const home = render('library');
    check('library toolbar leads with the 歌曲 / 专辑 segmented control (two tabs, 歌曲 selected by default, no album grid yet, track list unchanged)',
      !!seg(home) && seg(home).props.role === 'tablist' && segBtns(home).length === 2 && segBtns(home)[0].children[0] === 'libSongs' && segBtns(home)[1].children[0] === 'libAlbums'
      && /\bdshm-seg-btn-on\b/.test(cls(segBtns(home)[0])) && segBtns(home)[0].props['aria-selected'] === true && segBtns(home)[1].props['aria-selected'] === false
      && !has(home, (n) => cls(n) === 'dshm-albums') && walk(home).filter((n) => /^dshm-row( |$)/.test(cls(n)) && has(n, (x) => cls(x) === 'dshm-row-info')).length === 4,
      JSON.stringify(segBtns(home).map((x) => cls(x))));
    segBtns(home)[1].props.onClick();
    const gridTree = render('library');
    const grid = walk(gridTree).find((n) => cls(n) === 'dshm-albums');
    const cards = albBtns(gridTree);
    const names = cards.map((c) => c.children[1].children[0]);
    const subs = cards.map((c) => c.children[2].children[0]);
    check('clicking 专辑 renders the album grid: one card per album name (测试专辑 groups two tracks), sorted by name (pinyin), card = cover + name + artist · N 首, choice remembered in prefs',
      !!grid && grid.props.role === 'list' && cards.length === 3 && JSON.stringify(names) === JSON.stringify(['测试专辑', '专辑B', '专辑C'])
      && cards.every((c) => c.children[0].props.className === 'dshm-alb-cover' && / · albumTracks$/.test(c.children[2].children[0]))
      && subs[0] === '测试歌手 · albumTracks' && JSON.parse(localStorage.getItem('dsh-music.prefs') || '{}').libView === 'albums',
      JSON.stringify({ names, subs }));
    check('…in album view the 封面墙 / 曲目单 toggle is hidden (the grid is the wall) and no track rows remain',
      !walk(gridTree).find((n) => cls(n) === 'dshm-list dshm-list-wall') && !barBtns(gridTree).some(isListMode)
      && !has(gridTree, (n) => /^dshm-row( |$)/.test(cls(n)) && has(n, (x) => cls(x) === 'dshm-row-info')));
    cards[0].props.onClick(); /* mock 里 setter 是 noop：用 test hook 把这张专辑打开 */
    albumOpenDefault = '测试专辑';
    const pageTree = render('library');
    albumOpenDefault = null;
    const page = walk(pageTree).find((n) => cls(n) === 'dshm-albpage');
    const pageWall = page && walk(page).find((n) => cls(n) === 'dshm-wall');
    const playAlbumBtn = page && walk(page).find((n) => /\bdshm-chipbtn-primary\b/.test(cls(n)) && (n.children || []).includes('playAlbum'));
    let artistChipOk = false;
    if (page) {
      const chip = walk(page).find((n) => n.type === 'button' && (n.children || []).includes('测试歌手'));
      chip.props.onClick();
      artistChipOk = uiStore.getSnapshot().view === 'artist' && uiStore.getSnapshot().artistName === '测试歌手';
      uiStore.set({ ...uiStore.getSnapshot(), view: 'library', artistName: null });
    }
    check('clicking a card opens the album page: back chip · cover · artist / album name / N 首 · 播放专辑 · a wall with exactly that album\'s tracks (artist chip opens the artist page)',
      !!page && !!playAlbumBtn && has(page, (n) => n.type === 'button' && (n.children || []).includes('albumBack'))
      && has(page, (n) => cls(n) === 'dshm-alb-name' && n.children[0] === '测试专辑') && !!pageWall && tilesIn(pageWall).length === 2 && artistChipOk,
      JSON.stringify({ wall: pageWall ? tilesIn(pageWall).length : -1, artistChipOk }));
    playAlbumBtn.props.onClick();
    let snap = store.getSnapshot();
    check('播放专辑 queues the album\'s tracks from the first one',
      JSON.stringify((snap.queue || []).map((x) => x.id)) === '["t1","t4"]' && snap.queueIndex === 0 && snap.track && snap.track.id === 't1',
      JSON.stringify({ q: (snap.queue || []).map((x) => x.id), idx: snap.queueIndex }));
    store.set({ track: null, queue: [], queueIndex: -1, position: 0, duration: 0, playing: false });
    const tile4 = tilesIn(pageWall).find((tl) => has(tl, (x) => (x.children || []).includes('第四首')));
    walk(tile4).find((n) => cls(n) === 'dshm-song-cover').props.onClick({ stopPropagation: noop, currentTarget: { closest: () => null } });
    snap = store.getSnapshot();
    check('…clicking a tile in the album wall plays the album from that track',
      JSON.stringify((snap.queue || []).map((x) => x.id)) === '["t1","t4"]' && snap.queueIndex === 1 && snap.track && snap.track.id === 't4',
      JSON.stringify({ q: (snap.queue || []).map((x) => x.id), idx: snap.queueIndex }));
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
    const filteredNames = albBtns(filteredTree).map((c) => c.children[1].children[0]);
    queryDefault = '别的歌手';
    const byArtistTree = render('library');
    const byArtistNames = albBtns(byArtistTree).map((c) => c.children[1].children[0]);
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
  /* 2) 喜欢页：返回 · 标题+首数 · 搜索 · ▶ 播放 · 模式；没有分组下拉、没有走带键；播放键同样紧挨着收尾的模式键 */
  tree = render('likes');
  b = bar(tree);
  btns = barBtns(tree);
  check('likes header is the same ListBar: [back][title+total][search][▶ 播放][mode] — no select, no prev/next, play chip right before the trailing mode button',
    !!b && !has(tree, (n) => cls(n).split(' ').includes('dshm-toolbar')) && !has(tree, (n) => cls(n) === 'dshm-likes-bar')
    && !!walk(b).find((n) => n.type === 'input' && n.props.type === 'search')
    && !!walk(b).find((n) => cls(n) === 'dshm-listbar-title') && !!walk(b).find((n) => cls(n) === 'dshm-listbar-total' && (n.children || [])[0] === '2 tracksUnit')
    && !walk(b).some((n) => n.type === 'select')
    && btns.length === 4 && btns[0].props['aria-label'] === 'favsBack' && isListMode(btns[1]) && isPlay(btns[2], 'playLikes', 'play') && isMode(btns[3]) && noSkip(btns),
    JSON.stringify(btns.map((x) => cls(x))));
  /* 「我喜欢」页的封面墙：tile 带小红心、无 ♥/👎 钮、不在库的（muted）压暗并带「入库」提示 */
  btns[1].props.onClick();
  const likesWall = render('likes');
  const likedTiles = walk(likesWall).filter((n) => cls(n).split(' ').includes('dshm-song'));
  check('likes page wall: every liked track is a heart tile (no act buttons) inside .dshm-list-wall', has(likesWall, (n) => cls(n) === 'dshm-list dshm-list-wall') && likedTiles.length === 2
    && likedTiles.every((tl) => has(tl, (x) => cls(x) === 'dshm-song-heart') && !has(tl, (x) => /dshm-like-btn|dshm-dislike-btn/.test(cls(x)))), JSON.stringify(likedTiles.map((tl) => cls(tl))));
  barBtns(likesWall)[1].props.onClick();
  /* 3) 重新扫描且曲库为空：两页的计数位都显示 rescanning（同一插槽、同一文案） */
  libState = { status: 'loading', tracks: [], error: null };
  const rescanning = (tab) => { const bb = bar(render(tab)); const c = bb ? walk(bb).find((n) => cls(n).split(' ').includes('dshm-listbar-count')) : null; return c ? (c.children || [])[0] : null; };
  check('rescanning with an empty library shows “rescanning” in the count slot on BOTH tabs', rescanning('library') === 'rescanning' && rescanning('likes') === 'rescanning',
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
  const setView = (sel) => sel({ ...uiStore.getSnapshot(), view: 'settings', settingsSection: null, navStack: [] });
  const setTree = expand(music({ ...setProps, useUi: setView, useLikes: counts }));
  const links = walk(setTree).filter((n) => /dshm-set-listlink/.test(cls(n)));
  check('settings (returning user): two list entries with counts — 「已取消喜欢的歌 (2)」 under liked sync, 「不喜欢的歌 (3)」 under taste',
    links.length === 2 && links[0].children.includes('removedListEntry') && links[1].children.includes('dislikesEntry')
    && links.every((l) => l.type === 'button' && typeof l.props.onClick === 'function'),
    JSON.stringify(links.map((l) => l.children.filter((c) => typeof c === 'string'))));
  const likedIdx = walk(setTree).findIndex((n) => n.type === 'section' && n.props['aria-label'] === 'setLikedTitle');
  const tasteIdx = walk(setTree).findIndex((n) => n.type === 'section' && n.props['aria-label'] === 'setTasteTitle');
  const l0 = walk(setTree).indexOf(links[0]); const l1 = walk(setTree).indexOf(links[1]);
  check('…each entry sits in its own section (unlinked list after liked-sync block, dislikes after taste block)', likedIdx < l0 && l0 < tasteIdx && tasteIdx < l1,
    JSON.stringify({ likedIdx, l0, tasteIdx, l1 }));
  const setB = setCalls.length;
  links[0].props.onClick(); links[1].props.onClick();
  check('clicking an entry opens its list modal (setListModal removed / dislikes)', setCalls.slice(setB).includes('removed') && setCalls.slice(setB).includes('dislikes'));
  const firstRunTree = expand(music({ ...setProps, useUi: setView, useOnboarding: (sel) => sel({ status: 'ready', completed: false, mode: 'none', starter: null, taste: {}, error: null }), useLikes: counts }));
  check('first-run settings has no list entries yet (nothing to show before the first import)', !has(firstRunTree, (n) => /dshm-set-listlink/.test(cls(n))));
  const zeroTree = expand(music({ ...setProps, useUi: setView, useLikes: (sel) => sel({ keys: {}, dislikes: {}, loaded: true, error: null, items: [] }) }));
  check('counts default to 0 when the host has no list yet (older host / empty file)', walk(zeroTree).filter((n) => /dshm-set-listlink/.test(cls(n))).length === 2);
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
   * harness 的 setState 是 noop → 用 listModalPlan 把 useConfirm 的 req 一并预置成对话框，再从同一棵树上点「永久删除」，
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
  check('…click → nothing until 「永久删除」; then POST /library/delete {trackId, confirm:true} and the library reloads',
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
  check('…delete copy says what it does (本地文件 / audio file) and the toast copy names the song ({title})',
    /deleteLocalBtn: '删除本地文件'/.test(src) && /deleteLocalBtn: 'Delete file'/.test(src)
    && /deleteLocalTitle: '[^']*磁盘[^']*不受影响/.test(src) && /dislikeToast: '[^']*「\{title\}」/.test(src) && /dislikeToastCleared: '[^']*取消[^']*♥/.test(src));
  check('CSS: 👎 on-state is a solid, visible chip (not the old faint hover tint); delete chip is danger-coloured; toast text/error variants',
    /\.dshm-dislike-btn-on,\.dshm-dislike-btn-on:hover\{color:var\(--dsw-alias-label-primary\);background:var\(--dsw-alias-interactive-bg-active\);\}/.test(src)
    && /\.dshm-removed-del\{color:var\(--dsw-alias-state-error-primary\);\}/.test(src) && /\.dshm-toast-error \.dshm-toast-icon\{color:var\(--dsw-alias-state-error-primary\);\}/.test(src));
}

/* Theme selection and record playback use the production components. */
{
  const store = svc.ui;
  store.set({ view: 'settings', theme: 'classic', settingsFromTheme: 'classic', navStack: [{ view: 'library' }], settingsSection: null });
  const props = { ...baseProps, useUi: (selector) => selector(store.getSnapshot()), themeSettingsOpen: true };
  const render = () => expand(music(props));
  const find = (tree, predicate) => walk(tree).find(predicate);
  /* 三十期：默认（不传 themeSettingsOpen）设置页没有主题分节——经典主题与唱片主题（sheet）都没有；入口关着不等于唱片舞台不可用 */
  check('三十期: by default the settings page carries no theme section (classic) and none in the record sheet either', (() => {
    const closedClassic = walk(expand(music({ ...baseProps, useUi: (sel) => sel({ ...store.getSnapshot(), theme: 'classic' }) })));
    const closedRecord = walk(expand(music({ ...baseProps, useUi: (sel) => sel({ ...store.getSnapshot(), theme: 'record', settingsFromTheme: 'record' }) })));
    return !closedClassic.some((n) => (n.props || {})['data-theme-choice'] || (n.props || {})['aria-label'] === 'themeTitle')
      && !closedRecord.some((n) => (n.props || {})['data-theme-choice'] || (n.props || {})['aria-label'] === 'themeTitle')
      && closedClassic.filter((n) => cls(n) === 'dshm-set-section').length === 4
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
      items.length === 5 && items.indexOf(fixItem) === 2 && fixItem.props.role === 'menuitem' && fixItem.props.title === 'lyricsFixOpen'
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
    /miniRect: null,[\s\S]{0,200}lyricsFix: false,/.test(src) && src.includes("recordQueue: false, lyricsFix: false, ...(extra || {})"));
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
    && /className: cx\('dshm-song', isCurrent && 'dshm-song-current', pending && 'dshm-song-busy', failed && 'dshm-song-fail', off && 'dshm-favcard-off'\)/.test(src)
    && /function SongRow\([\s\S]{0,400}useWarmState\(item, warm, useWarm, t\)/.test(src) && /function SongTile\([\s\S]{0,400}useWarmState\(item, warm, useWarm, t\)/.test(src)
    && /h\(failed \? IconAlert : isCurrent && playing \? IconPause : IconPlay, \{ size: 18 \}\)/.test(src));
  /* 实机（1073px 宽的 GUI）量到：行里文字列只有 99px，「试听准备中，请稍候…」要 118px 会被截成「试听准备中，请…」。
     所以行里换短句、按钮 title 仍留全句；状态文字像理由一样最多两行（错误原因能读完）；忙行的轻闪落在忙底色而不是透明。 */
  const keyCount = (name) => (src.match(new RegExp('\\b' + name + ':', 'g')) || []).length;
  check('row state CSS: status text wraps like the reason (2-line clamp, no nowrap/ellipsis); busy row flash lands on the busy tint through a :where() rule (reduced-motion list still wins); previewRowLoading exists in zh + en',
    /\.dshm-srow-status\{[^}]*-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;\}/.test(src) && !/\.dshm-srow-status\{[^}]*white-space:nowrap/.test(src)
    && /:where\(\.dshm-srow-busy\)\.dshm-srow-flash\{animation-name:dshm-srow-flash-busy;\}/.test(src)
    && /@keyframes dshm-srow-flash-busy\{[^@]*100%\{background:color-mix\(in srgb,var\(--dsw-alias-brand-primary\) 10%,transparent\);transform:scale\(1\);\}\}/.test(src)
    && /\.dshm-spin,\.dshm-state-spin[\s\S]{0,400}\.dshm-srow-flash\{animation:none;\}/.test(src) && src.indexOf(':where(.dshm-srow-busy).dshm-srow-flash') < src.indexOf('.dshm-srow-flash{animation:none;}')
    && keyCount('previewRowLoading') === 2 && /previewRowLoading: '试听准备中…',/.test(src) && /previewRowLoading: 'Preparing…',/.test(src));
  check('tile state CSS: status text 2-line clamp; busy tile flash lands on the busy tint via :where(); cover spinner is its own 22px white ring (not in the 12px ring list); ♥/👎 overlay shows when either is on; fail colours are theme tokens; reduced-motion covers the tile flash',
    /\.dshm-song-status\{[^}]*-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;\}/.test(src)
    && /:where\(\.dshm-song-busy\)\.dshm-song-flash\{animation-name:dshm-srow-flash-busy;\}/.test(src)
    && /\.dshm-song-cover \.dshm-spin\{position:absolute;left:50%;top:50%;width:22px;height:22px;margin:-11px 0 0 -11px;color:#fff;/.test(src)
    && /\.dshm-song:hover \.dshm-song-acts,\.dshm-song:focus-within \.dshm-song-acts,\.dshm-song-acts:has\(\.dshm-like-btn-on\),\.dshm-song-acts:has\(\.dshm-dislike-btn-on\)\{opacity:1;transform:translateY\(0\);\}/.test(src)
    && /\.dshm-song-fail \.dshm-song-status\{color:var\(--dsw-alias-state-error-primary\);\}/.test(src)
    && /\.dshm-song-fail \.dshm-song-ico\{background:var\(--dsw-alias-state-error-primary\);color:#fff;\}/.test(src)
    && /\.dshm-song-current \.dshm-song-cover\{box-shadow:0 0 0 2px var\(--dsw-alias-bg-base\),0 0 0 4px var\(--dsw-alias-brand-primary\);\}/.test(src)
    && /\.dshm-song-flash\{animation:none;\}/.test(src) && src.indexOf('.dshm-song-flash{animation:none;}') > src.indexOf(':where(.dshm-song-busy).dshm-song-flash')
    && !/\.dshm-srow \.dshm-playcover \.dshm-spin,\.dshm-song/.test(src));
  recoState = savedReco;
  uiStore.set({ view: 'library', downloadFloat: null });
}

/* 5zz-b) 三十二期：推荐页「主打横幅 + 封面墙」——横幅挑歌（意外之喜 > 第一首有封面 > today[0]）、
 * 今日推荐按推荐理由分组（因为你常听 X / 换换口味 / 意外之喜 / 更多推荐），主打那首从墙里拿掉；
 * 组头「播放这组」只预热本组；tile 点一下只预热这一首（原推荐行语义）；< 3 首不做横幅；歌手是圆头像墙，点开进歌手页。 */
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
  const tree = expand(music({ ...baseProps, useUi: (sel) => sel(uiStore.getSnapshot()) }));
  const hero = walk(tree).find((n) => cls(n) === 'dshm-hero');
  check('reco hero: appears with ≥3 songs and leads with the surprise pick (has a cover); title / artist · album / group name / kicker with the date',
    !!hero && textOf(walk(hero).find((n) => n.type === 'h2')) === '大風吹'
    && has(hero, (n) => cls(n) === 'dshm-hero-sub' && textOf(n) === '草東沒有派對')
    && has(hero, (n) => cls(n) === 'dshm-hero-why' && textOf(n) === 'groupSurprise')
    && has(hero, (n) => cls(n) === 'dshm-hero-kicker' && /^colToday · /.test(textOf(n))),
    hero ? JSON.stringify(walk(hero).filter((n) => /\bdshm-hero-(kicker|title|sub|why)\b/.test(cls(n))).map(textOf)) : 'no hero');
  const tocRows = walk(hero || null).filter((n) => cls(n) === 'dshm-hero-toc-row')
    .map((n) => [textOf(walk(n).find((x) => cls(x).split(' ').includes('dshm-hero-toc-name'))), textOf(walk(n).find((x) => cls(x).split(' ').includes('dshm-hero-toc-n')))]);
  check('reco hero: TOC lists the wall groups in order with counts (hero song removed from its group) and the foot line counts new + artists',
    JSON.stringify(tocRows) === JSON.stringify([['groupBecause', '2'], ['groupBecause', '1'], ['groupExplore', '1'], ['groupMore', '1']])
    && has(hero, (n) => cls(n) === 'dshm-hero-toc-title' && textOf(n) === 'heroTocTitle')
    && has(hero, (n) => cls(n) === 'dshm-hero-toc-foot' && textOf(n) === 'heroTocFoot'), JSON.stringify(tocRows));
  const heroPlay = walk(hero || null).find((n) => /\bdshm-hero-play\b/.test(cls(n)));
  const heroAll = walk(hero || null).find((n) => /\bdshm-hero-ghost\b/.test(cls(n)));
  check('reco hero: 先听这首 and 播放全部 buttons exist with copy, and the today refresh button lives in the hero', !!heroPlay && textOf(heroPlay) === 'heroPlay' && !!heroAll && textOf(heroAll) === 'heroPlayAll'
    && has(hero, (n) => /dshm-col-refresh/.test(cls(n))));
  const gheads = walk(tree).filter((n) => cls(n) === 'dshm-ghead');
  const tiles = walk(tree).filter((n) => cls(n).split(' ').includes('dshm-song'));
  const walls = walk(tree).filter((n) => cls(n) === 'dshm-wall');
  check('reco wall: today is grouped into 4 heads (Beyond ×2, 周傳雄 ×1, explore ×1, more ×1), 5 tiles + 1 new tile, walls = 4 groups + new; no 3-column layout left',
    gheads.length === 4 && tiles.length === 6 && walls.length === 5
    && gheads.map((g) => textOf(walk(g).find((x) => cls(x) === 'dshm-gcount'))).join(',') === '2,1,1,1'
    && !has(tree, (n) => /dshm-columns|dshm-column/.test(cls(n))),
    JSON.stringify({ gheads: gheads.length, tiles: tiles.length, walls: walls.length }));
  const tags = walk(tree).filter((n) => cls(n) === 'dshm-song-tag').map(textOf);
  check('reco wall: explore tiles carry the scene tag parsed from the reason; other tiles have none', JSON.stringify(tags) === JSON.stringify(['运动']), JSON.stringify(tags));
  const tileOf = (title) => tiles.find((r) => has(r, (n) => cls(n).split(' ').includes('dshm-srow-title') && textOf(n) === title));
  check('reco wall: tile title block is clickable and the artist name is a button opening the artist page', !!tileOf('光辉岁月')
    && typeof walk(tileOf('光辉岁月')).find((n) => cls(n) === 'dshm-song-text').props.onClick === 'function'
    && typeof walk(tileOf('光辉岁月')).find((n) => cls(n) === 'dshm-srow-artist').props.onClick === 'function');
  const avas = walk(tree).filter((n) => cls(n) === 'dshm-ava');
  check('reco artists: avatar cards with genre hint, inside the artist section with its end zone', avas.length === 2 && has(avas[0], (n) => (n.children || []).includes('摇滚'))
    && !!walk(tree).find((n) => cls(n) === 'dshm-sec' && n.props['data-axis'] === 'artist' && has(n, (x) => cls(x).split(' ').includes('dshm-col-end'))));
  /* 播放语义 */
  const pend = () => Object.keys(warmSvc.source.getSnapshot().pending).length;
  const gplay = walk(tree).filter((n) => /\bdshm-ghead-play\b/.test(cls(n)));
  check('reco wall: every group head has a 播放这组 button', gplay.length === 4 && gplay.every((b) => typeof b.props.onClick === 'function'));
  gplay[1].props.onClick();
  check('reco: 播放这组 warms only that group\'s songs (周傳雄 group = 1)', pend() === 1, 'pending=' + pend());
  for (let i = 0; i < 30 && warmSvc.source.getSnapshot().running; i++) await tick();
  warmSvc.source.set({ rows: [], pending: {}, running: false });
  walk(tileOf('Lose Yourself')).find((n) => cls(n) === 'dshm-song-cover').props.onClick({ stopPropagation: noop, currentTarget: { closest: () => null } });
  check('reco: clicking a tile warms just that song (same as the old row)', pend() === 1 && Object.keys(warmSvc.source.getSnapshot().pending)[0].includes('lose yourself'), JSON.stringify(Object.keys(warmSvc.source.getSnapshot().pending)));
  for (let i = 0; i < 30 && warmSvc.source.getSnapshot().running; i++) await tick();
  warmSvc.source.set({ rows: [], pending: {}, running: false });
  heroPlay.props.onClick();
  check('reco: 先听这首 warms the hero song only', pend() === 1 && Object.keys(warmSvc.source.getSnapshot().pending)[0].includes('大风吹') /* likeKey 繁→简 + 小写 */);
  /* 三十二期④：横幅按钮自己会说状态——预热中转圈禁用；失败变 ⚠ 可重试；12 秒后回 ▶ */
  const heroBtn = () => walk(expand(music({ ...baseProps, useUi: (sel) => sel(uiStore.getSnapshot()) }))).find((n) => cls(n).split(' ').includes('dshm-hero-play'));
  let hb = heroBtn();
  check('reco: while the hero song warms, 先听这首 spins and is disabled (aria-busy, title = full 请稍候 copy)',
    /\bdshm-chipbtn-busy\b/.test(cls(hb)) && hb.props.disabled === true && hb.props['aria-busy'] === 'true' && hb.props.title === 'previewLoading' && has(hb, (n) => cls(n) === 'dshm-spin'),
    JSON.stringify([cls(hb), hb.props.title]));
  for (let i = 0; i < 30 && warmSvc.source.getSnapshot().running; i++) await tick();
  warmSvc.source.set({ rows: [], pending: {}, running: false });
  previewMock = { status: 409, error: '下载管线正在运行' };
  heroBtn().props.onClick();
  for (let i = 0; i < 30 && warmSvc.source.getSnapshot().running; i++) await tick();
  await tick();
  previewMock = null;
  hb = heroBtn();
  check('reco: a failed hero preview turns the button into a red ⚠ that still retries (title = previewFail：原因, enabled)',
    /\bdshm-hero-play-fail\b/.test(cls(hb)) && hb.props.disabled !== true && hb.props.title === 'previewFail：下载管线正在运行'
    && has(hb, (n) => n.type === 'svg') && !has(hb, (n) => cls(n) === 'dshm-spin'), JSON.stringify([cls(hb), hb.props.title]));
  warmSvc.source.set({ rows: [], pending: {}, running: false });
  hb = heroBtn();
  check('reco: once the 12s row is gone the hero button is back to ▶ (heroPlay)', !/\bdshm-hero-play-fail\b/.test(cls(hb)) && hb.props.title === 'heroPlay' && hb.props.disabled !== true);
  warmSvc.source.set({ rows: [], pending: {}, running: false });
  heroAll.props.onClick();
  check('reco: 播放全部 warms the whole today list (hero included = 6)', pend() === 6, 'pending=' + pend());
  for (let i = 0; i < 30 && warmSvc.source.getSnapshot().running; i++) await tick();
  warmSvc.source.set({ rows: [], pending: {}, running: false });
  /* 少于 3 首：不做横幅，全部上墙，今日区头自己带刷新按钮（仍是 3 个刷新按钮） */
  recoState = { ...recoState, sections: { ...recoState.sections, today: today.slice(0, 2) } };
  const small = expand(music({ ...baseProps, useUi: (sel) => sel(uiStore.getSnapshot()) }));
  check('reco: fewer than 3 songs → no hero, both songs on the wall, still 3 refresh buttons (today head / new / artist)',
    !has(small, (n) => cls(n) === 'dshm-hero') && walk(small).filter((n) => cls(n).split(' ').includes('dshm-song')).length === 3
    && walk(small).filter((n) => /dshm-col-refresh/.test(cls(n))).length === 3);
  /* 歌手卡点开进歌手页 */
  const smallAva = walk(small).find((n) => cls(n) === 'dshm-ava');
  walk(smallAva).find((n) => /\bdshm-ava-btn\b/.test(cls(n))).props.onClick();
  const afterAva = uiStore.getSnapshot();
  check('reco: clicking an artist card opens that artist page', afterAva.view !== 'reco' && afterAva.artistName === '歌手甲', JSON.stringify({ view: afterAva.view, artistName: afterAva.artistName }));
  uiStore.set({ view: 'reco', artistName: null, navStack: [] });
  /* TOC 行点击：有节点就 scrollIntoView，没有也不抛 */
  const toc = walk(hero).find((n) => cls(n) === 'dshm-hero-toc-row');
  let threw = false; try { toc.props.onClick(); } catch (e) { threw = true; }
  check('reco: TOC row click is safe without DOM refs', !threw);
  /* locale：zh / en 都有新键 */
  const keyCount = (name) => (src.match(new RegExp('\\b' + name + ':', 'g')) || []).length;
  const keys = ['heroPlay', 'heroPlayAll', 'heroTocTitle', 'heroTocFoot', 'groupBecause', 'groupExplore', 'groupSurprise', 'groupMore', 'groupPlay'];
  check('reco: hero / group locale keys exist in zh + en', keys.every((k) => keyCount(k) === 2), JSON.stringify(keys.map((k) => [k, keyCount(k)])));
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

/* 6) report */
const fail = results.filter((r) => !r.ok);
for (const r of results) console.log((r.ok ? 'PASS' : 'FAIL') + '  ' + r.name + (r.detail ? '  (' + r.detail + ')' : ''));
console.log('\n' + (results.length - fail.length) + '/' + results.length + ' PASS');
process.exit(fail.length ? 1 : 0);
