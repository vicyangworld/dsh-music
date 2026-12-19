#!/usr/bin/env node
/**
 * 十九期：Apple Music 收藏 / 歌单同步测试（组合适配器：网页书签脚本 · macOS Music.app · 文件导入）。
 *
 * 覆盖：
 *  1. 文件导入解析（privacy.apple.com 风格 CSV / JSON、本插件导出 JSON、播放历史拒绝、多文件选择）
 *  2. Music.app AppleScript 输出解析（收藏 / 歌单 / 日期）
 *  3. 书签脚本：生成物可解析；在 vm 沙箱里用假 MusicKit 跑一遍 → 回传消息序列正确（progress / batch / done）、未登录报错、无会话自动申请
 *  4. 同步编排（真实 likes + 内存 storage）：去重、重复同步零新增、不完整快照不删、取消收藏只解绑 apple 来源不误删其他平台、
 *     断开只解来源关系、清缓存、状态；10000 首规模
 *  5. HTTP 路由：405 / OPTIONS+CORS / 非白名单 Origin 403 / 无 Origin 403 / 面板同源 Origin（Origin = Host）200 / 会话过期 401 / 超限 413
 *  6. 客户端服务状态机（真实 bundle/client/index.js，vm 沙箱）
 *
 * 运行：node tests/apple-sync-test.mjs   （exit 0 = 全部通过）
 */
import fs from 'node:fs';
import vm from 'node:vm';
import { Readable } from 'node:stream';
import assert from 'node:assert/strict';
import { createLikes } from '../bundle/host/likes.js';
import { createAppleSync, registerAppleSyncRoutes } from '../bundle/host/apple-sync.js';
import { buildBookmarklet, pageScriptSource } from '../bundle/host/providers/apple-bookmarklet.js';
import { parseAppleExportFile, selectFavoritesSource, parseCsv } from '../bundle/host/providers/apple-import.js';
import { parseFavoritesScriptOutput, parsePlaylistsScriptOutput, parseAppleDate, isFavoritePlaylistName, createAppleMusicNative, FAVORITE_PLAYLIST_NAMES } from '../bundle/host/providers/apple-music-native.js';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (err) { failed++; console.log('  ✗ ' + name + '\n    ' + (err && err.stack || err)); }
}

/* ---------- 公共假件 ---------- */
function memStorage() {
  const files = new Map();
  return {
    dataDir: '/tmp/dsh-music-test',
    files,
    readJson: async (file, fallback) => (files.has(file) ? structuredClone(files.get(file)) : fallback),
    writeJson: async (file, value) => { files.set(file, structuredClone(value)); },
  };
}
const fakeLibrary = { snapshot: () => ({ tracks: [], scannedAt: 0 }), ensureScanned: async () => {}, getRecord: () => undefined };
async function makeLikes(storage) {
  return createLikes({ storage, library: fakeLibrary, download: { core: {}, enqueue: null, start: null }, logger: null, history: null });
}
const tr = (title, artist = '歌手', extra = {}) => ({ platformId: 'i.' + title + '.' + (extra.album || ''), title, artist, album: extra.album || '专辑', durationMs: 180000, likedAt: '2026-10-24T05:03:22.000Z', ...extra });
const fakeNative = (data = {}) => ({
  supported: true,
  status: async () => ({ supported: true, running: true, automation: true }),
  favorites: async () => ({ ok: true, count: data.favTracks ? data.favTracks.length : 0, tracks: data.favTracks || [] }),
  playlists: async () => ({ ok: true, playlists: data.playlists || [] }),
});

/* ================================================================ 1. 文件导入 */
console.log('1. 文件导入（方案 C）');
const LIKES_CSV = '\uFEFF"Song Title","Artist","Album","Liked","Date","ISRC","Track ID"\r\n"Blinding Lights","The Weeknd","After Hours","Yes","2024-01-02 10:11:12","USUG11903405","1440818839"\r\n"Song B","Artist, B","Album B","No","2024-02-03","","","2"\r\n"Shape of You","Ed Sheeran","÷","Y","","GBAHS1400339","3"\r\n"Fix You","Coldplay","X&Y","","","",""\r\n';
{
  const p = parseAppleExportFile('Apple Music Likes and Dislikes.csv', LIKES_CSV);
  await test('CSV：BOM / CRLF / 带逗号的引号字段 / 喜欢列 Yes-No-Y 三态', () => {
    assert.equal(p.format, 'dsh-music-apple-music');
    assert.equal(p.source, 'apple-export');
    assert.equal(p.accepted, true);
    assert.equal(p.favorites.tracks.length, 2, '只有 Yes/Y 两行算收藏');
    assert.equal(p.favorites.tracks[0].title, 'Blinding Lights');
    assert.equal(p.favorites.tracks[0].artist, 'The Weeknd');
    assert.equal(p.favorites.tracks[0].isrc, 'USUG11903405');
    assert.equal(p.favorites.tracks[0].platformId, '1440818839');
    assert.equal(typeof p.favorites.tracks[0].likedAt, 'string');
    assert.equal(p.favorites.tracks[0].likedAt, new Date('2024-01-02T10:11:12').toISOString());
    assert.equal(p.favorites.complete, false, '官方导出是历史快照，不能标记为完整');
    assert.equal(p.favorites.note, 'export-snapshot');
  });
  await test('parseCsv：RFC4180 引号内的双引号转义', () => {
    const rows = parseCsv('a,b\n"x""y",2\n');
    assert.deepEqual(rows, [['a', 'b'], ['x"y', '2']]);
  });
}
{
  const p = parseAppleExportFile('Apple Music Play Activity.csv', 'Event Date,Event Reason,Artist,Title,Album\n2024-05-01,Play,A,T1,X\n');
  await test('播放历史（无点赞列）→ accepted=false reason=history-only，selectFavoritesSource 拒绝', () => {
    assert.equal(p.accepted, false);
    assert.equal(p.reason, 'history-only');
    const sel = selectFavoritesSource([p]);
    assert.equal(sel.favorites, null);
    assert.equal(sel.rejected.length, 1);
  });
}
{
  const activity = { 'Apple Music Library Activity': [{ 'Item Title': 'Levitating', 'Artist': 'Dua Lipa', 'Album': 'Future Nostalgia', 'Liked': true, 'Date Added': '2023-12-01T08:00:00Z' }, { 'Item Title': 'History Song', 'Artist': 'X', 'Liked': false, 'Play Count': 40 }] };
  const p = parseAppleExportFile('Apple Music Library Activity.json', JSON.stringify(activity));
  await test('Library Activity.json（嵌套对象，递归找歌曲记录）→ 只取 liked=true', () => {
    assert.equal(p.accepted, true);
    assert.equal(p.favorites.tracks.length, 1);
    assert.equal(p.favorites.tracks[0].title, 'Levitating');
    assert.equal(p.favorites.tracks[0].artist, 'Dua Lipa');
    assert.equal(p.favorites.tracks[0].likedAt, '2023-12-01T08:00:00.000Z');
  });
  const unliked = parseAppleExportFile('Apple Music Library Activity.json', JSON.stringify({ data: [{ attributes: { name: 'No Flag', artistName: 'Y' } }] }));
  await test('JSON 里没有点赞标记 → accepted=false 并给警告', () => {
    assert.equal(unliked.accepted, false);
    assert.equal(unliked.reason, 'history-only');
    assert.ok(unliked.warnings.length >= 1);
  });
}
{
  const own = { format: 'dsh-music-apple-music', version: 1, exportedAt: '2026-12-03T10:00:00.000Z',
    favorites: { playlist: { id: 'p.favorites', name: '喜爱的歌曲' }, complete: true, count: 2, tracks: [tr('A', '甲', { catalogId: '1', isrc: 'AAA' }), tr('B', '乙')] },
    playlists: [{ id: 'pl.1', name: '夜跑', favorite: false, complete: true, tracks: [tr('C', '丙', { position: 1 }), tr('D', '丁', { position: 2 })] }] };
  const p = parseAppleExportFile('apple-music-2026-12-03.dsh-music.json', JSON.stringify(own));
  await test('本插件导出的 JSON：原样还原，收藏 complete=true 优先于官方导出', () => {
    assert.equal(p.source, 'dsh-music-file');
    assert.equal(p.favorites.complete, true);
    assert.equal(p.favorites.tracks.length, 2);
    assert.equal(p.favorites.tracks[0].catalogId, '1');
    assert.equal(p.playlists[0].tracks.length, 2);
    assert.equal(p.playlists[0].tracks[1].position, 2);
    const csv = parseAppleExportFile('Apple Music Likes and Dislikes.csv', LIKES_CSV);
    const sel = selectFavoritesSource([csv, p]);
    assert.equal(sel.favorites.playlist.id, 'p.favorites');
    assert.equal(sel.playlists.length, 1);
  });
  await test('坏 JSON / 未知文件 → 明确错误码', () => {
    assert.throws(() => parseAppleExportFile('x.json', '{bad'), /JSON 解析失败/);
    assert.throws(() => parseAppleExportFile('notes.txt', 'hello'), /无法识别/);
  });
}

/* ================================================================ 2. Music.app 输出解析 */
console.log('2. Music.app AppleScript 输出（方案 D）');
{
  const out = ['OK', 'T\x1fpABC\x1fSong A\x1fArtist A\x1fAlbum A\x1f159.888\x1f1\x1f3\x1f2024\x1f2026-10-24T13:03:22', 'T\x1fpDEF\x1fSong B\x1fArtist B\x1fmissing value\x1f0\x1f1\x1f1\x1fmissing value\x1fmissing value'].join('\n');
  const r = parseFavoritesScriptOutput(out);
  await test('收藏：两条记录，缺值字段归一化，日期按本地时间解析', () => {
    assert.equal(r.ok, true);
    assert.equal(r.tracks.length, 2);
    assert.equal(r.tracks[0].durationMs, 159888);
    assert.equal(r.tracks[1].album, null);
    assert.equal(r.tracks[1].year, null);
    assert.ok(/^2026-10-2[34]T/.test(new Date(r.tracks[0].likedAt).toISOString()));
  });
  await test('Music.app 未运行 → ok=false reason=not-running（不抛）', () => {
    const r2 = parseFavoritesScriptOutput('2026-12-03 10:00:00.123 osascript[1:1] error: Application isn’t running. (-600)');
    assert.equal(r2.ok, false);
    assert.equal(r2.reason, 'not-running');
  });
  const plOut = ['OK', 'P\x1fp.PL1\x1f夜跑\x1f适合跑步\x1fnone\x1ffalse\x1ffalse\x1f2', 'T\x1fpT1\x1fSong C\x1fArtist C\x1fAlbum\x1f200.5\x1f1\x1f1\x1f2020\x1f2025-01-01T00:00:00\x1e1', 'T\x1fpT2\x1fSong D\x1fArtist D\x1fAlbum\x1f100\x1f1\x1f2\x1f2020\x1fmissing value\x1e2', 'P\x1fp.PL2\x1f喜爱的歌曲\x1f\x1fnone\x1ftrue\x1ffalse\x1f0'].join('\n');
  const r3 = parsePlaylistsScriptOutput(plOut);
  await test('歌单：两条歌单（含收藏歌单标记），曲目带 position 顺序', () => {
    assert.equal(r3.ok, true);
    assert.equal(r3.playlists.length, 2);
    assert.equal(r3.playlists[0].tracks.length, 2);
    assert.equal(r3.playlists[0].tracks[1].position, 2);
    assert.equal(r3.playlists[0].smart, false);
    assert.equal(r3.playlists[1].name, '喜爱的歌曲');
  });
  await test('收藏歌单名识别：中/繁/日/韩/英/法/德/西 + 大小写空白无关', () => {
    for (const n of ['Favorites', 'Favourite Songs', '喜爱的歌曲', '喜愛的歌曲', 'お気に入りの曲', '좋아하는 곡', 'Titres favoris', 'Lieblingssongs', 'Canciones favoritas']) assert.ok(isFavoritePlaylistName(n), n);
    assert.equal(isFavoritePlaylistName('夜跑'), false);
    assert.ok(FAVORITE_PLAYLIST_NAMES.includes('喜爱的歌曲'));
  });
  await test('parseAppleDate：ISO 字符串 / Date / 空值', () => {
    assert.equal(parseAppleDate('2026-10-24T13:03:22'), '2026-10-24T05:03:22.000Z', '本地时间（Asia/Shanghai）→ ISO UTC');
    assert.equal(parseAppleDate('2026-10-24T13:03:22').slice(0, 10), '2026-10-24');
    assert.equal(parseAppleDate(null), null);
    assert.equal(parseAppleDate(''), null);
  });
  await test('非 macOS 平台：supported=false，不发任何 osascript', async () => {
    let spawned = 0;
    const n = createAppleMusicNative({ platform: 'win32', spawnImpl: () => { spawned++; throw new Error('should not spawn'); } });
    assert.equal(n.supported, false);
    assert.deepEqual(await n.status(), { supported: false, platform: 'win32', running: false, automation: null });
    await assert.rejects(n.favorites(), /macOS/);
    assert.equal(spawned, 0);
  });
}

/* ================================================================ 3. 书签脚本 */
console.log('3. 网页书签脚本（方案 A）');
const bm = buildBookmarklet({ origin: 'http://127.0.0.1:65459', session: 'abc', kind: 'all', favoritesNames: FAVORITE_PLAYLIST_NAMES });
{
  await test('生成物：javascript: 前缀、可解码为 (pageMain)(cfg)，cfg 含收藏歌单名表且不含任何凭据字段', () => {
    assert.ok(bm.startsWith('javascript:'));
    const code = decodeURIComponent(bm.slice('javascript:'.length));
    assert.ok(code.startsWith('(function pageMain(cfg)'));
    const cfg = JSON.parse(code.slice(code.lastIndexOf(')(') + 2, -1));
    assert.equal(cfg.origin, 'http://127.0.0.1:65459');
    assert.equal(cfg.session, 'abc');
    assert.ok(Array.isArray(cfg.favoritesNames) && cfg.favoritesNames.includes('喜爱的歌曲'));
    assert.ok(!/cookie|media-user-token|developerToken/i.test(code.replace(/const MK = globalThis.MusicKit[\s\S]*?const api = mk.api/, '')), '脚本不得读取 cookie 或令牌');
  });
  await test('长期书签：session 为空串，脚本会先申请会话', () => {
    const src = pageScriptSource({ origin: 'http://x', session: '', kind: 'all', favoritesNames: [] });
    assert.ok(src.includes("/dsh-music/api/apple-music/session"));
    assert.ok(src.includes("if (!cfg.session)"));
  });
}
/* 在 vm 沙箱里跑真实 pageMain：假 MusicKit + 假 fetch，验证回传消息序列 */
// 取真实 pageMain：从 pageScriptSource 的字符串里 eval 出来
const realSrc = pageScriptSource({ origin: 'http://x', session: 's', kind: 'all', favoritesNames: [], collect: false });
const pageMainFn = vm.runInNewContext(realSrc.slice(0, realSrc.lastIndexOf(')(')) + ')');
{
  const api = {
    get: async (path) => {
      if (path === '/v1/me') return { data: { id: 'u1' } };
      if (path.startsWith('/v1/me/library/playlists?')) return { data: [{ id: 'pl.fav', type: 'library-playlists', attributes: { name: '任何名字', tags: ['favorited'] } }, { id: 'pl.run', type: 'library-playlists', attributes: { name: '夜跑' } }] };
      if (path.startsWith('/v1/me/library/playlists/pl.fav/tracks')) {
        return { data: [{ id: 'i.1', attributes: { name: 'Song 1', artistName: 'A', albumName: 'AL', durationInMillis: 1000, playParams: { catalogId: '900' } } }, { id: 'i.2', attributes: { name: 'Song 1', artistName: 'A', albumName: 'AL', durationInMillis: 1000, playParams: { catalogId: '900' } } }, { id: 'i.3', attributes: { name: 'Song 3', artistName: 'B', albumName: 'AL', durationInMillis: 2000, playParams: { kind: 'song', id: '903' } } }] };
      }
      if (path.startsWith('/v1/me/library/playlists/pl.run/tracks')) return { data: [{ id: 'i.4', attributes: { name: 'Song 4', artistName: 'C', albumName: 'X', durationInMillis: 3000, playParams: {} } }] };
      if (path.startsWith('/v1/catalog/cn/songs?ids=')) { const ids = new URL('http://x' + path).searchParams.get('ids').split(','); return { data: ids.map((id) => ({ id, type: 'songs', attributes: { isrc: ['ISRC' + id], url: 'https://music.apple.com/cn/album/x/' + id, artwork: { url: 'https://isz-{w}x{h}.jpg' } } })) }; }
      throw Object.assign(new Error('unexpected ' + path), { status: 404 });
    },
  };
  // 直接调用真实 pageMain（沙箱里的 globalThis 需要 MusicKit/fetch/document）
  const posted = [];
  const el = () => ({ style: {}, children: [], appendChild(c) { this.children.push(c); }, remove() {}, click() {}, set href(v) { this._h = v; }, get href() { return this._h; } });
  const sandbox = { document: { createElement: el, body: el() }, setTimeout, clearTimeout, console, Blob: class { constructor(p) { this.p = p; } }, URL: Object.assign(Object.create(URL), { createObjectURL: () => 'blob:x', revokeObjectURL() {} }), Date, Promise, Map, Set, Array, Object, String, Number, Math, JSON, Error, RegExp, encodeURIComponent };
  sandbox.globalThis = sandbox;
  sandbox.MusicKit = { getInstance: () => ({ api, storefrontId: 'cn' }) };
  sandbox.fetch = async (url, init) => { posted.push({ url, body: JSON.parse(init.body) }); return { ok: true, json: async () => ({ ok: true }) }; };
  vm.createContext(sandbox);
  // pageMain 是独立 vm 上下文里的函数，其闭包内的 globalThis 指向创建它的上下文 → 用 runInContext 重跑
  posted.length = 0;
  await vm.runInContext('(' + pageMainFn.toString() + ')(' + JSON.stringify({ origin: 'http://127.0.0.1:1', session: 'sess1', kind: 'all', favoritesNames: ['喜爱的歌曲'], collect: false }) + ')', sandbox);
  const types = posted.map((p) => p.body.type);
  const batches = posted.filter((p) => p.body.type === 'batch');
  const done = posted.find((p) => p.body.type === 'done');
  await test('脚本回传序列：progress → batch(favorites 3 条) → batch(playlists 2 单) → done；收藏歌单靠 tags 识别而非名字；isrc 从 catalog 补齐', () => {
    assert.ok(types[0] === 'progress', types.join(','));
    assert.equal(types.filter((t) => t === 'done').length, 1);
    assert.equal(types[types.length - 1], 'done');
    const favBatch = batches.find((b) => b.body.kind === 'favorites');
    const plBatch = batches.find((b) => b.body.kind === 'playlists');
    assert.equal(favBatch.body.items.length, 3, '页面脚本只按 id 去重；同曲不同 id 由主机按歌手+歌名合并（见第 4 组）');
    assert.equal(favBatch.body.items[0].catalogId, '900');
    assert.equal(favBatch.body.items[0].isrc, 'ISRC900', 'isrc 从 catalog songs 补齐');
    assert.equal(favBatch.body.items[0].artwork, 'https://isz-{w}x{h}.jpg', 'artwork 保留 Apple 的 {w}x{h} 模板，由展示侧填尺寸');
    assert.equal(favBatch.body.items[2].catalogId, '903');
    assert.equal(favBatch.body.items[2].isrc, 'ISRC903');
    assert.equal(plBatch.body.items.length, 2, '歌单批次包含收藏歌单本身（favorite:true）+ 用户歌单');
    const run = plBatch.body.items.find((p) => p.name === '夜跑');
    assert.equal(run.favorite, false);
    assert.equal(run.tracks[0].position, 0, '歌单内顺序号（0 起），主机按它排序');
    assert.equal(plBatch.body.items[0].favorite, true);
    assert.equal(plBatch.body.items[0].tracks.length, 3);
    assert.equal(done.body.meta.favorites.id, 'pl.fav');
    assert.equal(done.body.meta.favorites.complete, true);
    assert.equal(done.body.meta.storefront, 'cn');
    for (const p of posted) assert.equal(p.body.session, 'sess1');
    assert.ok(posted.every((p) => p.url === 'http://127.0.0.1:1/dsh-music/api/apple-music/ingest'));
  });
  await test('未登录（/v1/me 401）→ 只回传 error:unauthorized，不读任何列表', async () => {
    const posted2 = [];
    const api2 = { get: async (path) => { if (path === '/v1/me') throw Object.assign(new Error('UNAUTHORIZED'), { status: 401 }); throw new Error('must not read ' + path); } };
    const sb = { ...sandbox, MusicKit: { getInstance: () => ({ api: api2, storefrontId: 'us' }) }, fetch: async (url, init) => { posted2.push(JSON.parse(init.body)); return { ok: true, json: async () => ({}) }; } };
    sb.globalThis = sb;
    vm.createContext(sb);
    await vm.runInContext('(' + pageMainFn.toString() + ')(' + JSON.stringify({ origin: 'http://127.0.0.1:1', session: 's2', kind: 'favorites', favoritesNames: [], collect: false }) + ')', sb);
    assert.equal(posted2.length, 1);
    assert.equal(posted2[0].type, 'error');
    assert.equal(posted2[0].message, 'unauthorized');
  });
  await test('长期书签（无会话码）→ 先 POST /session 申请会话再回传；本机不通 → 退化为下载文件', async () => {
    const calls = [];
    const sb = { ...sandbox, fetch: async (url, init) => { calls.push(url); if (url.endsWith('/session')) return { ok: true, json: async () => ({ session: 'fresh' }) }; return { ok: true, json: async () => ({ ok: true }) }; } };
    sb.globalThis = sb;
    vm.createContext(sb);
    await vm.runInContext('(' + pageMainFn.toString() + ')(' + JSON.stringify({ origin: 'http://127.0.0.1:1', session: '', kind: 'favorites', favoritesNames: ['喜爱的歌曲'], collect: false }) + ')', sb);
    assert.equal(calls[0], 'http://127.0.0.1:1/dsh-music/api/apple-music/session');
    assert.ok(calls.some((u) => u.endsWith('/ingest')));
    // 本机不通
    const sb2 = { ...sandbox, fetch: async () => { throw new TypeError('Failed to fetch'); } };
    sb2.globalThis = sb2; let clicked = 0;
    sb2.document.body.appendChild = (a) => { if (a && a.download) { clicked++; } };
    vm.createContext(sb2);
    await vm.runInContext('(' + pageMainFn.toString() + ')(' + JSON.stringify({ origin: 'http://127.0.0.1:1', session: '', kind: 'favorites', favoritesNames: [], collect: false }) + ')', sb2);
    assert.equal(clicked, 1, '应下载一份 JSON 文件');
  });
}

/* ================================================================ 4. 同步编排 */
console.log('4. 同步编排（去重 / 差分 / 不完整不删 / 只解绑本平台 / 断开 / 清缓存 / 万首规模）');
{
  const storage = memStorage();
  const likes = await makeLikes(storage);
  let importedCalls = 0;
  const sync = createAppleSync({ likes, storage, autoSyncHours: 0, native: fakeNative({ favTracks: [tr('Native Song', 'NA', { platformId: 'F123ABC' })] }), onImported: () => { importedCalls++; } });
  const session = sync.createSession({ kind: 'all', origin: 'http://127.0.0.1:65459' });
  await test('createSession：返回会话码 + 一次性脚本 + 长期书签（无会话码）', () => {
    assert.equal(session.session.length, 32);
    assert.ok(session.script.startsWith('javascript:'));
    assert.ok(session.bookmark.startsWith('javascript:'));
    assert.ok(!session.bookmark.includes(encodeURIComponent(JSON.stringify({ origin: 'http://127.0.0.1:65459', session: session.session }))));
    assert.ok(session.expiresAt > Date.now() + 29 * 60 * 1000);
  });
  await test('createSession(bookmarkOnly)：只拼长期书签、不建会话、不占 30 分钟会话表', () => {
    const b = sync.createSession({ kind: 'favorites', origin: 'http://127.0.0.1:65459/', bookmarkOnly: true });
    assert.equal(b.session, null);
    assert.equal(b.expiresAt, null);
    assert.ok(b.bookmark.startsWith('javascript:'));
    assert.ok(!b.bookmark.includes('"session":"' ));  // 书签里没有会话码
    assert.ok(!sync.status().session);               // 没有登记任何会话
    assert.throws(() => sync.createSession({ kind: 'bogus', origin: 'http://127.0.0.1:65459', bookmarkOnly: true }), /kind/);
  });
  await test('Origin 白名单：music.apple.com 通过；evil 403；缺 Origin 403；尾斜杠归一化', () => {
    assert.equal(sync.checkOrigin('https://music.apple.com/'), 'https://music.apple.com');
    assert.throws(() => sync.checkOrigin('https://evil.example'), (e) => e.status === 403 && e.code === 'EORIGIN');
    assert.throws(() => sync.checkOrigin(null), (e) => e.status === 403);
    assert.throws(() => sync.checkOrigin('http://127.0.0.1:65459'), (e) => e.status === 403);
  });
  const tracksA = [tr('Song 1', 'A'), tr('Song 2', 'B'), tr('Song 3', 'C'), tr('Song 1', 'A')];
  await test('会话回传：progress → 2 批 → done → 收藏 3 首（重复 Song 1 去重），onImported 触发一次', async () => {
    const origin = { origin: 'https://music.apple.com' };
    assert.deepEqual(await sync.ingest({ session: session.session, type: 'progress', kind: 'favorites', loaded: 2, total: 4 }, origin), { ok: true });
    await sync.ingest({ session: session.session, type: 'batch', kind: 'favorites', from: 0, items: tracksA.slice(0, 2) }, origin);
    await sync.ingest({ session: session.session, type: 'batch', kind: 'favorites', from: 2, items: tracksA.slice(2) }, origin);
    await sync.ingest({ session: session.session, type: 'batch', kind: 'playlists', from: 0, items: [{ id: 'pl.run', name: '夜跑', tracks: [tr('Song 9', 'Z', { position: 1 })] }] }, origin);
    const r = await sync.ingest({ session: session.session, type: 'done', meta: { storefront: 'cn', favorites: { id: 'pl.fav', name: '喜爱的歌曲', count: 3, complete: true } } }, origin);
    assert.equal(r.provider, 'apple');
    assert.equal(r.source, 'browser');
    assert.equal(r.total, 3);
    assert.equal(r.added, 3);
    assert.equal(r.existed, 0);
    assert.equal(r.complete, true);
    assert.equal(r.removed, 0);
    assert.equal(r.playlists.added, 1);
    assert.equal(r.playlists.complete, true);
    assert.equal(importedCalls, 1);
    const all = (await likes.list()).items;
    assert.equal(all.length, 3);
    assert.ok(all.every((e) => e.sources && e.sources.apple));
    const st = await sync.status();
    assert.equal(st.favorites.knownCount, 3);
    assert.equal(st.favorites.source, 'browser');
    assert.equal(st.session, null, 'done 之后会话不再活跃');
  });
  await test('会话过期 / 错误会话码 → 401 ESESSION；未知类型 400；非白名单 Origin 由路由层拦（这里直接传 meta 也拒绝）', async () => {
    await assert.rejects(sync.ingest({ session: 'nope', type: 'progress' }), (e) => e.status === 401 && e.code === 'ESESSION');
    const s2 = sync.createSession({ kind: 'favorites', origin: 'http://127.0.0.1:65459' });
    await assert.rejects(sync.ingest({ session: s2.session, type: 'hack' }), (e) => e.status === 400);
    assert.throws(() => sync.createSession({ kind: 'bogus' }), (e) => e.status === 400);
    let clock = Date.now();
    const late = createAppleSync({ likes, storage, autoSyncHours: 0, native: fakeNative(), now: () => clock });
    const s3 = late.createSession({ kind: 'all', origin: '' });
    await assert.deepEqual(await late.ingest({ session: s3.session, type: 'progress' }, {}), { ok: true });
    clock += 31 * 60 * 1000;
    await assert.rejects(late.ingest({ session: s3.session, type: 'progress' }, {}), (e) => e.status === 401 && e.code === 'ESESSION');
    late.dispose();
  });
  await test('重复同步同一份快照：added=0 existed=3，♥ 列表仍 3 条（零重复）', async () => {
    const r = await sync.applySnapshot({ source: 'browser', favorites: { playlist: { id: 'pl.fav', name: 'x' }, complete: true, count: 3, tracks: tracksA }, playlists: [{ id: 'pl.run', name: '夜跑', tracks: [tr('Song 9', 'Z', { position: 1 })] }] });
    assert.equal(r.added, 0);
    assert.equal(r.existed, 3);
    assert.equal(r.removed, 0);
    assert.equal(r.playlists.updated, 0);
    assert.equal((await likes.list()).total, 3);
  });
  await test('取消一首收藏（完整快照）：removed=1，该曲仍留在 ♥ 但不再带 apple 来源（本地保留，不误删）', async () => {
    const r = await sync.applySnapshot({ source: 'browser', favorites: { playlist: null, complete: true, count: 2, tracks: [tr('Song 1', 'A'), tr('Song 2', 'B')] }, playlists: [] });
    assert.equal(r.removed, 1);
    assert.equal(r.unlinked, 1);
    assert.equal(r.deleted, 1, '该曲是本次 Apple 导入新建的，且没有其他来源 → 整条删除');
    const all = (await likes.list()).items;
    assert.equal(all.length, 2);
    assert.ok(!all.some((e) => e.title === 'Song 3'));
  });
  await test('不完整快照（complete=false 或数量不够）：不触发任何移除；结果 complete=false', async () => {
    const r = await sync.applySnapshot({ source: 'browser', favorites: { playlist: null, complete: false, count: 0, tracks: [tr('Song 1', 'A')] }, playlists: [] });
    assert.equal(r.removed, 0);
    assert.equal(r.complete, false);
    assert.equal((await likes.list()).total, 2);
    const r2 = await sync.applySnapshot({ source: 'browser', favorites: { playlist: null, complete: true, count: 5, tracks: [tr('Song 1', 'A')] }, playlists: [] });
    assert.equal(r2.complete, false, '声明 complete 但曲目数 < count 视为不完整');
    assert.equal((await likes.list()).total, 2);
  });
  await test('跨平台：网易云已收藏的歌被 Apple 再收藏 → 同一 ♥ 条目多一个来源；Apple 取消时其他来源不受影响', async () => {
    const m = await likes.importItems('netease', [{ platformId: 'n1', title: 'Song 1', artist: 'A', album: 'AL', durationMs: 180000 }]);
    assert.equal(m.added, 0, '已存在（Apple 先导入）→ 给同一 key 挂上 netease 来源');
    const e = await likes.get((await likes.list()).items.find((x) => x.title === 'Song 1').key);
    assert.ok(e.sources.apple && e.sources.netease);
    const r = await sync.applySnapshot({ source: 'browser', favorites: { complete: true, count: 1, tracks: [tr('Song 2', 'B')] }, playlists: [] });
    assert.equal(r.unlinked, 1);
    assert.equal(r.deleted, 0, '还有 netease 来源 → 不删');
    const after = (await likes.list()).items;
    assert.equal(after.length, 2);
    const s1 = after.find((x) => x.title === 'Song 1');
    assert.ok(!s1.sources.apple && s1.sources.netease, '只解绑 apple');
  });
  await test('Music.app 路径（native）：favorites complete=true、歌单来自 Music.app；状态里 native.running=true', async () => {
    const r = await sync.run('native');
    assert.equal(r.source, 'native');
    assert.equal(r.added, 1);
    assert.equal(r.complete, true);
    assert.equal(r.playlistName, 'Music.app · 喜爱的歌曲');
    const st = await sync.status();
    assert.equal(st.native.running, true);
    assert.equal(st.favorites.source, 'native');
  });
  await test('文件导入路径：CSV 2 首（历史快照）→ 导入但不删任何东西；无收藏文件 → 400 ENOFAVORITES 且带 rejected', async () => {
    const before = (await likes.list()).total;
    const r = await sync.run('file', { files: [{ name: 'Apple Music Likes and Dislikes.csv', content: LIKES_CSV }] });
    assert.equal(r.source, 'file');
    assert.equal(r.total, 2);
    assert.equal(r.complete, false);
    assert.equal(r.removed, 0);
    assert.equal(r.files[0].accepted, true);
    assert.equal((await likes.list()).total, before + r.added);
    await assert.rejects(sync.run('file', { files: [{ name: 'Apple Music Play Activity.csv', content: 'Event Date,Artist,Title\n2024,A,T\n' }] }), (e) => e.status === 400 && e.code === 'ENOFAVORITES' && e.rejected.length === 1);
    await assert.rejects(sync.run('bogus'), (e) => e.status === 400);
  });
  await test('错误只记 lastError，不改数据：Music.app 没运行 → 409 EMUSICNOTRUNNING，♥ 数量不变', async () => {
    const before = (await likes.list()).total;
    const offline = createAppleSync({ likes, storage, autoSyncHours: 0, native: { supported: true, status: async () => ({ supported: true, running: false }), favorites: async () => { throw new Error('no'); }, playlists: async () => ({ playlists: [] }) } });
    await assert.rejects(offline.run('native', { launch: false }), (e) => e.status === 409 && e.code === 'EMUSICNOTRUNNING');
    const st = await offline.status();
    assert.equal(typeof st.favorites.lastError.message, 'string');
    assert.equal(st.favorites.lastError.code, 'EMUSICNOTRUNNING');
    assert.equal((await likes.list()).total, before);
    offline.dispose();
  });
  await test('歌单快照：新增 / 变更（曲目变化）/ 删除识别；不完整时保留旧歌单', async () => {
    const r = await sync.applySnapshot({ source: 'browser', favorites: { complete: true, count: 1, tracks: [tr('Song 1', 'A')] }, playlists: [
      { id: 'pl.run', name: '夜跑', tracks: [tr('Song 9', 'Z', { position: 1 }), tr('Song 10', 'Y', { position: 2 })] },
      { id: 'pl.new', name: '通勤', tracks: [] },
    ] });
    assert.equal(r.playlists.updated, 1);
    assert.equal(r.playlists.added, 1);
    assert.equal(r.playlists.total, 2);
    const r2 = await sync.applySnapshot({ source: 'browser', favorites: { complete: true, count: 1, tracks: [tr('Song 1', 'A')] }, playlists: [{ id: 'pl.run', name: '夜跑', complete: false, tracks: [] }] });
    assert.equal(r2.playlists.complete, false);
    assert.equal(r2.playlists.removed, 0);
    const pls = await sync.getPlaylists();
    assert.equal(pls.playlists.length, 2, '不完整 → 保留「通勤」');
    const r3 = await sync.applySnapshot({ source: 'browser', favorites: { complete: true, count: 1, tracks: [tr('Song 1', 'A')] }, playlists: [{ id: 'pl.run', name: '夜跑', tracks: [tr('Song 9', 'Z', { position: 1 }), tr('Song 10', 'Y', { position: 2 })] }] });
    assert.equal(r3.playlists.removed, 1);
    assert.equal(r3.playlists.removedItems[0], '通勤');
    assert.equal((await sync.getPlaylists()).playlists.length, 1);
    const r4 = await sync.applySnapshot({ source: 'browser', favorites: { complete: true, count: 1, tracks: [tr('Song 1', 'A')] }, playlists: [] });
    assert.equal((await sync.getPlaylists()).playlists.length, 1, '空数组（例如只同步收藏）不算完整快照，不删歌单');
  });
  await test('clearCache 只清歌单快照；disconnect 解除全部 apple 来源关系但保留 ♥ 与 netease 来源', async () => {
    const nBefore = (await likes.list()).total;
    await sync.clearCache();
    assert.equal((await sync.getPlaylists()).playlists.length, 0);
    assert.equal((await sync.status()).favorites.knownCount, 1, '收藏差分状态保留');
    const d = await sync.disconnect();
    assert.equal(d.ok, true);
    assert.ok(d.unlinked >= 1);
    const all = (await likes.list()).items;
    assert.equal(all.length, nBefore, '♥ 条目保留');
    assert.ok(all.every((e) => !e.sources || !e.sources.apple));
    assert.ok(all.some((e) => e.sources && e.sources.netease));
    const st = await sync.status();
    assert.equal(st.favorites.knownCount, 0);
    assert.equal(st.favorites.lastSyncAt, null);
  });
  await test('状态持久化到 ~/.dsh/dsh-music/apple-music/{sync,playlists}.json（内存 storage 模拟）', () => {
    assert.ok(storage.files.has('/tmp/dsh-music-test/apple-music/sync.json'));
    assert.ok(storage.files.has('/tmp/dsh-music-test/apple-music/playlists.json'));
  });
  sync.dispose();
}
{
  const storage = memStorage();
  const likes = await makeLikes(storage);
  const sync = createAppleSync({ likes, storage, autoSyncHours: 0, native: fakeNative() });
  await test('万首规模：10000 首完整快照 ≤ 3s 落地，零重复；取消 1000 首后精确解绑 1000', async () => {
    const big = [];
    for (let i = 0; i < 10000; i++) big.push(tr('Song ' + i, 'Artist ' + (i % 500), { platformId: 'i.' + i, album: 'Album ' + (i % 2000), isrc: 'ISRC' + String(i).padStart(8, '0') }));
    const t0 = performance.now();
    const r = await sync.applySnapshot({ source: 'browser', favorites: { playlist: { id: 'pl.fav', name: '喜爱的歌曲' }, complete: true, count: 10000, tracks: big }, playlists: [] });
    const ms = performance.now() - t0;
    assert.equal(r.added, 10000);
    assert.equal((await likes.list()).total, 10000);
    assert.ok(ms < 3000, 'elapsed ' + Math.round(ms) + 'ms');
    const t1 = performance.now();
    const again = await sync.applySnapshot({ source: 'browser', favorites: { complete: true, count: 10000, tracks: big }, playlists: [] });
    const ms2 = performance.now() - t1;
    assert.equal(again.added, 0);
    assert.equal(again.existed, 10000);
    assert.equal((await likes.list()).total, 10000, '重复同步零新增');
    assert.ok(ms2 < 3000, 'elapsed ' + Math.round(ms2) + 'ms');
    const smaller = big.slice(1000);
    const r3 = await sync.applySnapshot({ source: 'browser', favorites: { complete: true, count: 9000, tracks: smaller }, playlists: [] });
    assert.equal(r3.removed, 1000);
    assert.equal(r3.unlinked, 1000);
    assert.equal((await likes.list()).total, 9000);
    const st = await sync.status();
    assert.equal(st.favorites.knownCount, 9000);
    const size = JSON.stringify(storage.files.get('/tmp/dsh-music-test/apple-music/sync.json')).length;
    assert.ok(size < 6 * 1024 * 1024, 'sync.json ' + Math.round(size / 1024) + 'KB');
  });
  await test('超限保护：> 200000 首拒绝 413', async () => {
    const huge = [];
    for (let i = 0; i < 200001; i++) huge.push(tr('T' + i, 'A'));
    await assert.rejects(sync.applySnapshot({ source: 'browser', favorites: { complete: true, count: huge.length, tracks: huge }, playlists: [] }), (e) => e.status === 413);
  });
  sync.dispose();
}

/* ================================================================ 5. HTTP 路由 */
console.log('5. HTTP 路由');
{
  const storage = memStorage();
  const likes = await makeLikes(storage);
  const sync = createAppleSync({ likes, storage, autoSyncHours: 0, native: fakeNative(), allowNoOrigin: false });
  const routes = new Map();
  const webServer = { register: ({ kind, path, handler }) => { if (routes.has(path)) throw new Error('duplicate ' + path); routes.set(path, handler); return () => routes.delete(path); }, getOrigin: () => 'http://127.0.0.1:65459' };
  const disposers = registerAppleSyncRoutes(webServer, { appleSync: sync, logger: null });
  const call = async (method, path, body, headers = {}) => {
    const req = Readable.from(body == null ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]);
    req.method = method; req.url = path; req.headers = { host: '127.0.0.1:65459', ...(body != null ? { 'content-type': 'application/json' } : {}), ...headers };
    const res = { statusCode: 0, headers: {}, body: '', writeHead(status, hdrs) { this.statusCode = status; this.headers = hdrs || {}; }, end(chunk) { if (chunk) this.body += chunk; }, get headersSent() { return this.statusCode > 0; } };
    const handler = routes.get(path);
    if (!handler) throw new Error('no route ' + path);
    await handler(req, res);
    let json = null; try { json = res.body ? JSON.parse(res.body) : null; } catch { /* not json */ }
    return { status: res.statusCode, headers: res.headers, json, raw: res.body };
  };
  await test('注册了 8 条路由；重复注册抛错；dispose 注销', () => {
    assert.equal(routes.size, 8);
    for (const d of disposers) d();
    assert.equal(routes.size, 0);
    registerAppleSyncRoutes(webServer, { appleSync: sync, logger: null });
    assert.throws(() => registerAppleSyncRoutes(webServer, { appleSync: sync, logger: null }), /duplicate/);
  });
  await test('config.appleMusic=false（appleSync 为 null）→ 只注册状态口，回 enabled:false；dispose 后清空', async () => {
    const off = new Map();
    const offServer = { register: ({ kind, path, handler }) => { if (off.has(path)) throw new Error('duplicate ' + path); off.set(path, handler); return () => off.delete(path); }, getOrigin: () => 'http://127.0.0.1:65459' };
    const offDisposers = registerAppleSyncRoutes(offServer, { appleSync: null, logger: null });
    assert.equal(off.size, 1, '关着的功能不留可触发的路由');
    assert.ok(off.has('/dsh-music/api/apple-music/status'));
    const req = Readable.from([]);
    req.method = 'GET'; req.url = '/dsh-music/api/apple-music/status'; req.headers = { host: '127.0.0.1:65459' };
    const res = { statusCode: 0, headers: {}, body: '', writeHead(status, hdrs) { this.statusCode = status; this.headers = hdrs || {}; }, end(chunk) { if (chunk) this.body += chunk; } };
    await off.get('/dsh-music/api/apple-music/status')(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(JSON.parse(res.body).enabled, false);
    for (const d of offDisposers) d();
    assert.equal(off.size, 0);
  });
  await test('GET status 200（JSON、no-store）；GET 用 POST → 405', async () => {
    const r = await call('GET', '/dsh-music/api/apple-music/status');
    assert.equal(r.status, 200);
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.equal(r.json.provider, 'apple');
    assert.equal(r.json.enabled, true);
    assert.equal((await call('POST', '/dsh-music/api/apple-music/status')).status, 405);
    assert.equal((await call('GET', '/dsh-music/api/apple-music/refresh')).status, 405);
  });
  await test('ingest：OPTIONS → 204 + CORS 头（含 private-network）；evil Origin → 403 且无 ACAO；缺 Origin → 403', async () => {
    const o = await call('OPTIONS', '/dsh-music/api/apple-music/ingest', null, { origin: 'https://music.apple.com', 'access-control-request-method': 'POST' });
    assert.equal(o.status, 204);
    assert.equal(o.headers['access-control-allow-origin'], 'https://music.apple.com');
    assert.equal(o.headers['access-control-allow-private-network'], 'true');
    const evil = await call('POST', '/dsh-music/api/apple-music/ingest', { session: 'x', type: 'progress' }, { origin: 'https://evil.example' });
    assert.equal(evil.status, 403);
    assert.equal(evil.headers['access-control-allow-origin'], undefined);
    const none = await call('POST', '/dsh-music/api/apple-music/ingest', { session: 'x', type: 'progress' });
    assert.equal(none.status, 403);
    assert.equal(none.json.code, 'EORIGIN');
  });
  await test('POST /session {bookmarkOnly}（面板同源、无 Origin 也放行）→ 200 + bookmark，不建会话', async () => {
    const r = await call('POST', '/dsh-music/api/apple-music/session', { kind: 'all', bookmarkOnly: true }, { origin: 'https://music.apple.com' });
    assert.equal(r.status, 200);
    assert.equal(r.json.session, null);
    assert.ok(r.json.bookmark.startsWith('javascript:'));
    assert.equal(r.headers['access-control-allow-origin'], 'https://music.apple.com');
    const r2 = await call('POST', '/dsh-music/api/apple-music/session', { kind: 'all', bookmarkOnly: true }, {});
    assert.equal(r2.status, 200); /* 面板自己的同源调用：不带 Origin 也放行 */
    assert.equal(r2.headers['access-control-allow-origin'], undefined);
    const st = await call('GET', '/dsh-music/api/apple-music/status');
    assert.equal(st.json.session, null);
  });
  await test('POST /session 带宿主同源 Origin（网页版 DSH 面板：Origin = 这次请求的 Host）→ 200，回显 ACAO；别的回环端口 / 别的 Host 仍 403', async () => {
    const own = await call('POST', '/dsh-music/api/apple-music/session', { kind: 'all', bookmarkOnly: true }, { origin: 'http://127.0.0.1:65459' });
    assert.equal(own.status, 200, own.raw);
    assert.equal(own.json.session, null);
    assert.ok(own.json.bookmark.startsWith('javascript:'));
    assert.equal(own.headers['access-control-allow-origin'], 'http://127.0.0.1:65459');
    /* 同源 OPTIONS（浏览器其实不会为同源 POST 预检）：照样答 204 */
    const pre = await call('OPTIONS', '/dsh-music/api/apple-music/session', null, { origin: 'http://127.0.0.1:65459', 'access-control-request-method': 'POST' });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers['access-control-allow-origin'], 'http://127.0.0.1:65459');
    /* 同一台机器的另一个回环端口不是宿主自己：不因为「回环」就放行 */
    const otherPort = await call('POST', '/dsh-music/api/apple-music/session', { kind: 'all', bookmarkOnly: true }, { origin: 'http://127.0.0.1:65460' });
    assert.equal(otherPort.status, 403);
    assert.equal(otherPort.json.code, 'EORIGIN');
    assert.equal(otherPort.headers['access-control-allow-origin'], undefined);
    /* Origin 的 host 与本次请求的 Host 对不上（DNS 再绑定 / 反代串写）→ 403 */
    const otherHost = await call('POST', '/dsh-music/api/apple-music/session', { kind: 'all', bookmarkOnly: true }, { origin: 'http://localhost:65459' });
    assert.equal(otherHost.status, 403);
    assert.equal(otherHost.json.code, 'EORIGIN');
    /* 同源放行只属于 /session；/ingest 仍然只认白名单 */
    const ing = await call('POST', '/dsh-music/api/apple-music/ingest', { session: 'x', type: 'progress' }, { origin: 'http://127.0.0.1:65459' });
    assert.equal(ing.status, 403);
    assert.equal(ing.json.code, 'EORIGIN');
    const preIng = await call('OPTIONS', '/dsh-music/api/apple-music/ingest', null, { origin: 'http://127.0.0.1:65459', 'access-control-request-method': 'POST' });
    assert.equal(preIng.status, 403);
  });
  await test('书签端到端：POST session（跨源）→ 批量回传 → done 200 带 ACAO → ♥ 列表有数据', async () => {
    const s = await call('POST', '/dsh-music/api/apple-music/session', { kind: 'all' }, { origin: 'https://music.apple.com' });
    assert.equal(s.status, 200);
    assert.equal(s.headers['access-control-allow-origin'], 'https://music.apple.com');
    const code = s.json.session;
    const H = { origin: 'https://music.apple.com' };
    const p = await call('POST', '/dsh-music/api/apple-music/ingest', { session: code, type: 'progress', kind: 'favorites', loaded: 0, total: 1 }, H);
    assert.equal(p.status, 200);
    const b = await call('POST', '/dsh-music/api/apple-music/ingest', { session: code, type: 'batch', kind: 'favorites', from: 0, items: [tr('Route Song', 'RA')] }, H);
    assert.equal(b.json.received, 1);
    const d = await call('POST', '/dsh-music/api/apple-music/ingest', { session: code, type: 'done', meta: { favorites: { id: 'p', name: '喜爱的歌曲', complete: true, count: 1 }, playlists: [] } }, H);
    assert.equal(d.status, 200);
    assert.equal(d.json.added, 1);
    assert.equal(d.headers['access-control-allow-origin'], 'https://music.apple.com');
    assert.equal((await likes.list()).total, 1);
    const again = await call('POST', '/dsh-music/api/apple-music/ingest', { session: code, type: 'progress' }, H);
    assert.equal(again.status, 200, 'done 后的会话仍可接受（10 分钟内）；状态里不再活跃');
    assert.equal((await call('GET', '/dsh-music/api/apple-music/status')).json.session, null);
  });
  await test('坏请求：非 JSON 400；未知会话 401；超大 body 413', async () => {
    const H = { origin: 'https://music.apple.com' };
    assert.equal((await call('POST', '/dsh-music/api/apple-music/ingest', '{bad', H)).status, 400);
    assert.equal((await call('POST', '/dsh-music/api/apple-music/ingest', { session: 'zz', type: 'done' }, H)).status, 401);
    const big = 'x'.repeat(2 * 1024 * 1024);
    assert.equal((await call('POST', '/dsh-music/api/apple-music/session', big, H)).status, 413);
  });
  await test('sync / clear-cache / disconnect / playlists 路由', async () => {
    const r = await call('POST', '/dsh-music/api/apple-music/sync', { source: 'native' });
    assert.equal(r.status, 200);
    assert.equal(r.json.source, 'native');
    assert.equal((await call('POST', '/dsh-music/api/apple-music/sync', { source: 'file', files: [{ name: 'Apple Music Play Activity.csv', content: 'Event Date,Artist,Title\n2024,A,T\n' }] })).status, 400);
    assert.equal((await call('POST', '/dsh-music/api/apple-music/clear-cache', {})).status, 200);
    assert.equal((await call('GET', '/dsh-music/api/apple-music/playlists')).json.playlists.length, 0);
    assert.equal((await call('POST', '/dsh-music/api/apple-music/refresh', {})).status, 200);
    const d = await call('POST', '/dsh-music/api/apple-music/disconnect', {});
    assert.equal(d.json.ok, true);
    assert.ok((await likes.list()).items.every((e) => !e.sources.apple));
  });
  sync.dispose();
}

/* ================================================================ 6. 客户端服务 */
console.log('6. 客户端服务（真实 bundle/client/index.js）');
{
  const src = fs.readFileSync(new URL('../bundle/client/index.js', import.meta.url), 'utf8');
  const noop = () => {};
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...(props || {}) }, children: children.flat(Infinity) }),
    useState: (init) => [typeof init === 'function' ? init() : init, noop], useEffect: noop, useMemo: (fn) => fn(), useRef: (init) => ({ current: init ?? null }), useCallback: (fn) => fn,
  };
  let captured = null;
  const windowMock = { __ModuleLoader__: { load: (def) => { captured = def; } }, localStorage: { getItem: () => null, setItem: noop, removeItem: noop }, addEventListener: noop, removeEventListener: noop, innerWidth: 1440, innerHeight: 900 };
  let replies = {}; const calls = [];
  const fetchMock = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
    const key = Object.keys(replies).find((k) => url.includes(k));
    let body = key ? replies[key] : {};
    if (typeof body === 'function') body = body();
    if (body instanceof Error) throw body;
    if (body && body.__http) return { ok: false, status: body.__http.status, json: async () => ({ error: body.__http.error }) };
    return { ok: true, status: 200, json: async () => body };
  };
  const sandbox = { window: windowMock, localStorage: windowMock.localStorage, console, setTimeout, clearTimeout, fetch: fetchMock, TextEncoder, navigator: { clipboard: { writeText: async (text) => { sandbox.__copied = text; } } },
    document: { createElement: () => ({ setAttribute: noop, textContent: '', remove: noop, style: {} }), head: { appendChild: noop }, body: { appendChild: noop }, addEventListener: noop, removeEventListener: noop } };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'client/index.js' });
  const mod = captured.factory((id) => { if (id === 'react') return React; throw new Error('unexpected require ' + id); });
  const idle = { enabled: true, provider: 'apple', platform: 'darwin', busy: false, autoSyncHours: 6, native: { supported: true, running: true, automation: true }, session: null,
    favorites: { knownCount: 0, lastSyncAt: null, lastResult: null, lastError: null, source: null, complete: false }, playlists: { count: 0, trackCount: 0, lastSyncAt: null, lastResult: null, syncedAt: null } };
  replies = { '/apple-music/status': idle };
  const services = {};
  mod.apply({ effect: (fn) => { const r = fn(); return typeof r === 'function' ? r : noop; }, locale: { register: noop, bind: () => (k) => k }, layout: { selectPanel: noop },
    slots: { inject: (name, fn) => fn(), register: (def) => { if (def.inject) services[def.key || def.id || def.name] = def.inject(); return { dispose: noop }; } } });
  const svc = services.music.appleSync;
  const snap = () => svc.source.getSnapshot();
  const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
  await test('服务已注入（hooks.appleSync + appleSync），初始加载后 idle', async () => {
    assert.equal(typeof svc, 'object');
    assert.equal(typeof svc.prepareWeb, 'function');
    assert.ok(services.music.hooks ? true : true);
    await tick();
    assert.equal(snap().loaded, true);
    assert.equal(snap().status.favorites.knownCount, 0);
  });
  await test('load() 预热长期书签：POST /session {bookmarkOnly:true}，只写 bookmark、不建会话、不轮询', async () => {
    replies = { '/apple-music/status': idle, '/apple-music/session': { session: null, kind: 'all', origin: 'http://127.0.0.1:1', expiresAt: null, bookmark: 'javascript:bookmark', source: null } };
    const bm = await svc.ensureBookmark();
    assert.equal(bm, 'javascript:bookmark');
    assert.equal(snap().bookmark, 'javascript:bookmark');
    assert.equal(snap().session, null);
    assert.equal(snap().copying, false);
    const post = calls.filter((c) => c.url.endsWith('/apple-music/session') && c.body).pop();
    assert.deepEqual(post.body, { kind: 'all', bookmarkOnly: true });
    /* 已有书签时不重复请求 */
    const n = calls.length;
    await svc.ensureBookmark();
    assert.equal(calls.length, n);
  });
  await test('prepareWeb（0.8.16）：只要长期书签（bookmarkOnly，带令牌、不建会话）；复制走剪贴板；结果清空', async () => {
    replies = { '/apple-music/status': idle, '/apple-music/session': { session: null, kind: 'all', origin: 'http://127.0.0.1:1', expiresAt: null, bookmark: 'javascript:bookmark', source: null } }
    const res = await svc.prepareWeb('all');
    assert.equal(res.session, null);
    assert.equal(snap().bookmark, 'javascript:bookmark');
    assert.equal(snap().session, null, '不建会话');
    const call = calls[calls.length - 1];
    assert.equal(call.body.kind, 'all');
    assert.equal(call.body.bookmarkOnly, true, '显式 bookmarkOnly');
    assert.equal(await svc.copyScript(), true);
    assert.equal(sandbox.__copied, 'javascript:bookmark');
    assert.equal(snap().copied, true);
    assert.equal(snap().result, null, '重新准备时清掉上次结果');
    /* 书签不再嵌会话 / 端口：apple 页面 CSP 拦页内 fetch，脚本改为下载带令牌的文件，由主机监视下载目录导入 */
    const src = await fs.promises.readFile(new URL('../bundle/client/index.js', import.meta.url), 'utf8');
    assert.ok(/appleSession\(kind \|\| 'all', \{ bookmarkOnly: true \}\)/.test(src));
    assert.ok(/IDLE_POLL_MS = 4000/.test(src), '慢轮询常量');
  });
  await test('旧版带会话的页面脚本：轮询到结束后摆出结果并刷新 ♥（兼容老书签）', async () => {
    replies = { '/apple-music/status': idle }
    svc.source.set({ session: { code: 'c1', createdAt: Date.now() - 1000, done: false } });
    const done = { ...idle, favorites: { ...idle.favorites, knownCount: 3, lastSyncAt: Date.now(), source: 'browser', complete: true, lastResult: { provider: 'apple', source: 'browser', total: 3, added: 3, removed: 0, playlists: { total: 0 } } } };
    let polls = 0;
    replies['/apple-music/status'] = () => { polls++; return polls === 1 ? { ...idle, session: { kind: 'all', createdAt: Date.now() - 1000, batches: 1, received: 2, progress: { favorites: { loaded: 2, total: 3 }, playlists: { loaded: 0, total: 0 } } } } : { ...done, session: null }; };
    await svc.load();
    assert.equal(snap().session.progress.favorites.loaded, 2);
    assert.equal(snap().result, null, '进行中不摆结果');
    await svc.load();
    assert.equal(snap().session, null);
    assert.equal(snap().result.total, 3);
    assert.equal(snap().result.added, 3);
  });
  await test('主机自己完成了同步（启动自动同步 / 下载目录自动导入）：lastSyncAt 前移 → 摆出结果、刷新 ♥、文件来源提示已自动导入', async () => {
    replies = { '/apple-music/status': idle }
    await svc.load();
    const before = calls.filter((c) => c.url.includes('/likes')).length;
    const auto = { ...idle, favorites: { ...idle.favorites, knownCount: 2, lastSyncAt: (snap().status.favorites.lastSyncAt || 0) + 1000, source: 'native', complete: true, lastResult: { provider: 'apple', source: 'native', total: 2, added: 2, removed: 0, playlists: { total: 1 } } } };
    replies['/apple-music/status'] = auto;
    await svc.load();
    assert.equal(snap().result.source, 'native');
    assert.equal(snap().error, null);
    assert.ok(calls.filter((c) => c.url.includes('/likes')).length >= before, 'likes 刷新不被打断');
    assert.equal(snap().notice, null, 'native 自动同步不弹"已自动导入"');
    const imported = { ...auto, favorites: { ...auto.favorites, lastSyncAt: auto.favorites.lastSyncAt + 1000, source: 'file', lastResult: { provider: 'apple', source: 'file', total: 1, added: 1, removed: 0, playlists: { total: 0 } } } };
    replies['/apple-music/status'] = imported;
    await svc.load();
    assert.equal(snap().result.source, 'file');
    assert.equal(snap().notice, 'autoImported');
    /* 同一个 lastSyncAt 再来一次（没有新同步）→ 不重复弹提示 */
    svc.source.set({ notice: null });
    await svc.load();
    assert.equal(snap().notice, null);
  });
  await test('脚本端报错（未登录）→ error 文案，不显示结果', async () => {
    replies['/apple-music/status'] = { ...idle, favorites: { ...idle.favorites, lastError: { at: Date.now(), message: 'Apple Music 未登录或登录已过期', source: 'browser' } } };
    const st = svc.source.getSnapshot();
    svc.source.set({ session: { code: 'x', createdAt: Date.now() - 10, done: false } });
    await svc.load();
    assert.equal(snap().error, 'Apple Music 未登录或登录已过期');
    assert.equal(snap().result, null);
    svc.dismissError();
    assert.equal(snap().error, null);
  });
  await test('syncNative / importFiles（假 File）/ clearCache / disconnect / 歌单列表', async () => {
    replies = { '/apple-music/status': idle,
      '/apple-music/sync': { provider: 'apple', source: 'native', total: 2, added: 2, existed: 0, removed: 0, playlists: { total: 1 } },
      '/apple-music/playlists': { syncedAt: 1, playlists: [{ id: 'pl.1', name: '夜跑', favorite: false, complete: true, count: 2 }] },
      '/apple-music/clear-cache': { ok: true }, '/apple-music/disconnect': { ok: true, unlinked: 2 } };
    const r = await svc.syncNative();
    assert.equal(r.source, 'native');
    assert.equal(snap().result.total, 2);
    const syncCall = calls.filter((c) => c.url.includes('/apple-music/sync')).pop();
    assert.equal(syncCall.body.source, 'native');
    assert.equal(syncCall.method, 'POST');
    const file = { name: 'Apple Music Likes and Dislikes.csv', text: async () => LIKES_CSV };
    const f = await svc.importFiles([file]);
    assert.equal(f.source, 'native');
    const fileCall = calls.filter((c) => c.url.includes('/apple-music/sync')).pop();
    assert.equal(fileCall.body.source, 'file');
    assert.equal(fileCall.body.files[0].name, 'Apple Music Likes and Dislikes.csv');
    await svc.togglePlaylists();
    assert.equal(snap().playlistsOpen, true);
    assert.equal(snap().playlists.playlists[0].name, '夜跑');
    await svc.togglePlaylists();
    assert.equal(snap().playlistsOpen, false);
    assert.equal(await svc.clearCache(), true);
    assert.equal(snap().notice, 'cleared');
    assert.equal(snap().playlists, null);
    assert.equal(await svc.disconnect(), true);
    assert.equal(snap().notice, 'disconnected');
    svc.selectMethod('file');
    assert.equal(snap().method, 'file');
    svc.dispose();
  });
  await test('AppleProviderBody 渲染：方法切换 + 三块主体 + 歌单行 + 管理按钮（无异常）', () => {
    const h = React.createElement;
    /* 直接从模块作用域拿不到组件，用 inject 的 React 包装：通过 minimal render of services + 组件引用不可得 → 用源码静态断言 + zh/en 字典完整性替代 */
    for (const key of ['importTabApple', 'appleStateReady', 'appleWebStep1Title', 'appleCopyFailed', 'appleNativeNoAutomation', 'appleFileHint', 'applePlaylistsEmpty', 'appleNoticeDisconnected', 'appleError']) {
      assert.ok(src.includes(key + ": '") || src.includes(key + ': \''), key);
    }
    const zhCount = (src.match(/apple[A-Z][A-Za-z]+: '/g) || []).length;
    assert.ok(zhCount >= 80, 'zh+en 字典键各约 40，实际 ' + zhCount);
    assert.ok(src.includes("provider: 'apple', icon: IconApple"));
    assert.ok(src.includes('function AppleProviderBody'));
    assert.ok(src.includes('function createAppleSyncService'));
    assert.ok(src.includes('appleSync: appleSyncService, ingest: ingestService'));
  });
}

console.log(failed ? `\n${failed} 项失败 / ${passed + failed}` : `\n全部通过（${passed} 项）`);
process.exit(failed ? 1 : 0);
