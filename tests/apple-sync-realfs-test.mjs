#!/usr/bin/env node
/**
 * 十九期补测：Apple Music 同步在「真实文件系统 + 真实 HTTP」下的深度验证。
 *
 * 与 tests/apple-sync-test.mjs 的区别：那边用内存 Map 当 storage、用 Readable 模拟请求；
 * 这边用真实 createStorage（临时目录）+ 真实 node:http 走完整路由栈，覆盖前者测不到的东西：
 *  1. 首次写入子目录 apple-music/（回归：storage.writeJson 曾不建父目录 → 干净数据目录下所有同步 ENOENT 500）
 *  2. 进程重启模拟（dispose 后用同一 dataDir 重建）：差分状态 / createdKeys / 歌单快照从磁盘恢复
 *  3. 真实 HTTP 上的 CORS 响应头、超大 body 413、非白名单 Origin、面板同源 Origin（网页版 DSH 的 POST 会带宿主自己的 Origin）
 *  4. 书签：javascript: URL 解码 → 可编译 → 在 vm 里用真实 fetch（补 Origin，模拟浏览器跨源）
 *     打到真实服务器：无会话书签自动申请会话 → progress / batch / done → 落盘 + ♥
 *  5. 文件导入：真实 CSV 文件读盘 → POST /sync → complete:false 不删任何东西；播放历史拒绝 400
 *  6. 不完整快照不解除关系；取消收藏只解绑 apple；clearCache / disconnect 落盘
 *  8b. 系统下载目录解析：Windows 注册表已知文件夹（假 reg.exe / chcp.com 字节，含 GBK 中文路径与存在性检查）/ Linux xdg / macOS，
 *      以及监视器改盯解析出来的目录、解析失败回退、resolve:false、enabled:false
 *
 * 运行：node tests/apple-sync-realfs-test.mjs   （exit 0 = 全部通过）
 */
import fs from 'node:fs';
import http from 'node:http';
import vm from 'node:vm';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createStorage } from '../bundle/host/storage.js';
import { createLikes } from '../bundle/host/likes.js';
import { createAppleSync, registerAppleSyncRoutes } from '../bundle/host/apple-sync.js';
import { createAppleImportWatcher, defaultDownloadsDir, resolveDownloadsDir, parseWindowsDownloadsQuery, parseXdgDownloads, parseCodePage, WINDOWS_DOWNLOADS_KEY } from '../bundle/host/providers/apple-import-watcher.js';
import { createAppleBridge } from '../bundle/host/providers/apple-bridge.js';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (err) { failed++; console.log('  ✗ ' + name + '\n    ' + (err && err.stack || err)); }
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dshm-apple-realfs-'));
const APPLE = 'https://music.apple.com';
const fakeLibrary = { snapshot: () => ({ tracks: [], scannedAt: 0 }), ensureScanned: async () => {}, getRecord: () => undefined };
const storage = createStorage({ dataDir });

/** 可变的假 Music.app：测试中途改 favorited 列表 / 歌单来模拟「取消喜欢」「改歌单」 */
const music = {
  fav: [
    { platformId: 'P1', title: 'Song One', artist: 'Artist A', album: 'Album A', durationMs: 180000, likedAt: '2026-10-01T10:00:00.000Z' },
    { platformId: 'P2', title: 'Song Two', artist: 'Artist B', album: 'Album B', durationMs: 200000, likedAt: '2026-10-02T10:00:00.000Z' },
  ],
  playlists: [
    { id: 'PL1', name: '夜跑', description: 'dsh test', specialKind: 'none', smart: false, shared: false, complete: true, count: 1, tracks: [{ platformId: 'P9', title: 'Run Song', artist: 'Runner', album: 'R', durationMs: 240000, position: 1 }] },
  ],
  running: true,
};
const native = {
  supported: true,
  status: async () => ({ supported: true, running: music.running, automation: true }),
  favorites: async () => ({ tracks: music.fav, count: music.fav.length }),
  playlists: async () => ({ playlists: music.playlists }),
};

/** 模拟一次进程启动：新的 likes + 新的 appleSync 指向同一 dataDir */
async function boot() {
  const likes = createLikes({ storage, library: fakeLibrary, download: { core: {}, enqueue: null, start: null }, logger: null, history: null });
  const sync = createAppleSync({ likes, storage, native, autoSyncHours: 0 });
  return { likes, sync };
}

/* 真实 HTTP：webServer.register({kind:'exact', path, handler}) 适配到 node:http 路由表 */
function startServer(appleSync) {
  const routes = new Map();
  let origin = '';
  const webServer = {
    register: ({ kind, path: p, handler }) => { routes.set(p, handler); return () => routes.delete(p); },
    getOrigin: () => origin,
  };
  registerAppleSyncRoutes(webServer, { appleSync, logger: { warn: (m) => { if (process.env.VERBOSE) console.warn('  [host warn]', m); } } });
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const handler = routes.get(u.pathname);
    if (!handler) { res.writeHead(404); res.end('no route'); return; }
    handler(req, res).catch((err) => { if (!res.headersSent) { res.writeHead(500, { 'content-type': 'application/json' }); } res.end(JSON.stringify({ error: err.message })); });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    origin = `http://127.0.0.1:${port}`;
    resolve({ server, origin, routes, close: () => new Promise((r) => server.close(r)) });
  }));
}

const post = (base, p, body, headers = {}) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const get = (base, p, headers = {}) => fetch(base + p, { headers });
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const exists = (f) => fs.existsSync(f);
const files = () => fs.readdirSync(dataDir);
const appleFiles = () => (exists(path.join(dataDir, 'apple-music')) ? fs.readdirSync(path.join(dataDir, 'apple-music')).sort() : []);
const tr = (title, artist = '歌手', extra = {}) => ({ platformId: 'i.' + title, title, artist, album: '专辑', durationMs: 180000, likedAt: '2026-10-24T05:03:22.000Z', ...extra });

const api = path.join('/dsh-music/api/apple-music');

/** 轮询等待条件成立（默认 4 s），超时则失败——用于异步落盘 / 监视器 / 定时器等真实 IO */
async function waitFor(pred, label, tries = 80) {
  for (let i = 0; i < tries; i++) { if (await pred()) return true; await new Promise((r) => setTimeout(r, 50)); }
  assert.fail('超时：' + label);
}

console.log('1. 干净数据目录首次同步（真实 createStorage · 回归 ENOENT）');
{
  const { likes, sync } = await boot();
  const srv = await startServer(sync);
  try {
    await test('同步前 apple-music/ 不存在（干净目录前提成立）', () => {
      assert.equal(exists(path.join(dataDir, 'apple-music')), false);
      assert.deepEqual(files().filter((f) => !f.startsWith('.')), [], 'createStorage 不预建任何目录（cache/ 也是懒建）');
    });
    let r;
    await test('POST /sync {native} → 200；added 2；歌单 1 个；complete:true', async () => {
      r = await post(srv.origin, api + '/sync', { source: 'native' });
      assert.equal(r.status, 200, await r.clone().text());
      const j = await r.json();
      assert.equal(j.provider, 'apple');
      assert.equal(j.source, 'native');
      assert.equal(j.total, 2);
      assert.equal(j.added, 2);
      assert.equal(j.existed, 0);
      assert.equal(j.complete, true);
      assert.equal(j.removed, 0);
      assert.equal(j.playlists.total, 1);
      assert.equal(j.playlists.added, 1);
      assert.deepEqual(j.playlists.addedItems, ['夜跑']);
    });
    await test('落盘：apple-music/{sync.json,playlists.json} 都在，无 .tmp- 残留', () => {
      assert.deepEqual(appleFiles(), ['playlists.json', 'sync.json']);
      const st = readJson(path.join(dataDir, 'apple-music', 'sync.json'));
      assert.equal(st.v, 1);
      assert.equal(st.favorites.ids.length, 2);
      assert.equal(st.favorites.complete, true);
      assert.equal(st.favorites.lastError, null);
      assert.equal(st.favorites.source, 'native');
      assert.deepEqual(st.favorites.createdKeys.sort(), ['artist a::song one', 'artist b::song two']);
      const pl = readJson(path.join(dataDir, 'apple-music', 'playlists.json'));
      assert.equal(pl.playlists.length, 1);
      assert.equal(pl.playlists[0].name, '夜跑');
      assert.equal(pl.playlists[0].tracks[0].position, 1);
      assert.ok(pl.syncedAt > 0);
    });
    await test('♥ 列表：2 条带 apple 来源，带 Music.app 的 platformId / likedAt', async () => {
      const items = (await likes.list()).items;
      assert.equal(items.length, 2);
      for (const e of items) { assert.ok(e.sources.apple); assert.ok(/^P\d$/.test(e.sources.apple.id)); assert.ok(e.sources.apple.likedAt > 0); }
    });
    await test('GET /status：knownCount 2、lastError null、native running、playlists count 1', async () => {
      const j = await (await get(srv.origin, api + '/status')).json();
      assert.equal(j.favorites.knownCount, 2);
      assert.equal(j.favorites.lastError, null);
      assert.equal(j.favorites.complete, true);
      assert.equal(j.native.running, true);
      assert.equal(j.playlists.count, 1);
      assert.equal(j.playlists.trackCount, 1);
      assert.equal(j.busy, false);
    });
    await test('GET /playlists：返回落盘的歌单（含曲目顺序、description、fingerprint）', async () => {
      const j = await (await get(srv.origin, api + '/playlists')).json();
      assert.equal(j.playlists.length, 1);
      assert.equal(j.playlists[0].description, 'dsh test');
      assert.equal(j.playlists[0].tracks[0].title, 'Run Song');
      assert.match(j.playlists[0].fingerprint, /^\d+:[0-9a-z]+$/);
    });
    await test('重复同步：added 0 / existed 2 / removed 0 / 歌单 0 新增 0 变更；磁盘内容不变', async () => {
      const before = readJson(path.join(dataDir, 'apple-music', 'playlists.json'));
      const j = await (await post(srv.origin, api + '/sync', { source: 'native' })).json();
      assert.equal(j.added, 0); assert.equal(j.existed, 2); assert.equal(j.removed, 0);
      assert.equal(j.playlists.added, 0); assert.equal(j.playlists.updated, 0); assert.equal(j.playlists.removed, 0);
      const strip = (o) => JSON.stringify(o.playlists.map(({ syncedAt, modifiedAt, ...rest }) => rest));
      assert.equal(strip(readJson(path.join(dataDir, 'apple-music', 'playlists.json'))), strip(before));
    });
  } finally { await srv.close(); sync.dispose(); }
}

console.log('2. 重启模拟 + 取消喜欢 + 改歌单（同一 dataDir 重新 boot）');
{
  const { likes, sync } = await boot();
  const srv = await startServer(sync);
  try {
    await test('重启后差分状态从磁盘恢复：knownCount 2、createdKeys 2、source native、lastError null', async () => {
      const j = await (await get(srv.origin, api + '/status')).json();
      assert.equal(j.favorites.knownCount, 2);
      assert.equal(j.favorites.source, 'native');
      assert.equal(j.favorites.lastError, null);
      assert.equal(j.favorites.lastResult.total, 2);
      assert.equal(j.playlists.count, 1);
    });
    await test('重启后重复同步仍 added 0（不是把 2 首当新歌）', async () => {
      const j = await (await post(srv.origin, api + '/sync', { source: 'native' })).json();
      assert.equal(j.added, 0); assert.equal(j.existed, 2); assert.equal(j.removed, 0);
    });
    /* 先给一首歌加一个别的平台来源，验证取消喜欢时不会误伤 */
    await likes.importItems('netease', [{ title: 'Song Two', artist: 'Artist B', platformId: 'nt.2' }]);
    music.fav = [music.fav[0]]; /* 用户在 Music.app 里取消了 Song Two 的 ♥ */
    music.playlists[0] = { ...music.playlists[0], description: 'changed', tracks: [{ platformId: 'P9', title: 'Run Song', artist: 'Runner', album: 'R', durationMs: 240000, position: 1 }, { platformId: 'P10', title: 'Run Song 2', artist: 'Runner', album: 'R', durationMs: 1000, position: 2 }] };
    let j;
    await test('取消喜欢 1 首 → removed 1；该歌还有 netease 来源 → unlinked 1 / deleted 0，♥ 条目保留', async () => {
      j = await (await post(srv.origin, api + '/sync', { source: 'native' })).json();
      assert.equal(j.total, 1); assert.equal(j.removed, 1);
      assert.deepEqual(j.removedItems, [{ title: 'Song Two', artist: 'Artist B' }]);
      assert.equal(j.unlinked, 1); assert.equal(j.deleted, 0);
      const items = (await likes.list()).items;
      assert.equal(items.length, 2, 'Song Two 条目保留');
      const two = items.find((e) => e.title === 'Song Two');
      assert.equal(two.sources.apple, undefined, 'apple 来源已解绑');
      assert.ok(two.sources.netease, 'netease 来源不受影响');
      assert.ok(items.find((e) => e.title === 'Song One').sources.apple);
    });
    await test('歌单内容变化 → updated 1（fingerprint 变）；落盘 tracks 2 首、description 更新', async () => {
      assert.equal(j.playlists.updated, 1); assert.equal(j.playlists.added, 0); assert.equal(j.playlists.removed, 0);
      assert.deepEqual(j.playlists.updatedItems, ['夜跑']);
      const pl = readJson(path.join(dataDir, 'apple-music', 'playlists.json'));
      assert.equal(pl.playlists[0].tracks.length, 2);
      assert.equal(pl.playlists[0].description, 'changed');
      assert.equal(pl.playlists[0].modifiedAt, pl.playlists[0].syncedAt);
    });
    await test('状态落盘：ids 只剩 P1；createdKeys 去掉 Song Two', () => {
      const st = readJson(path.join(dataDir, 'apple-music', 'sync.json'));
      assert.deepEqual(st.favorites.ids, ['P1']);
      assert.deepEqual(st.favorites.createdKeys, ['artist a::song one']);
    });
    await test('再取消最后一首（纯 apple 新建、无其他来源）→ removed 1 / deleted 1 / ♥ 清空', async () => {
      music.fav = [];
      const r = await (await post(srv.origin, api + '/sync', { source: 'native' })).json();
      assert.equal(r.removed, 1); assert.equal(r.unlinked, 1); assert.equal(r.deleted, 1);
      assert.equal((await likes.list()).items.filter((e) => e.sources.apple).length, 0);
      const st = readJson(path.join(dataDir, 'apple-music', 'sync.json'));
      assert.deepEqual(st.favorites.ids, []);
      assert.deepEqual(st.favorites.createdKeys, []);
    });
    await test('Music.app 没运行 → 409 EMUSICNOTRUNNING；lastError 落盘；♥ 与快照不动', async () => {
      music.running = false;
      const before = fs.readFileSync(path.join(dataDir, 'apple-music', 'sync.json'), 'utf8');
      const r = await post(srv.origin, api + '/sync', { source: 'native' });
      assert.equal(r.status, 409);
      const e = await r.json();
      assert.equal(e.code, 'EMUSICNOTRUNNING');
      assert.match(e.error, /Music\.app/);
      const st = readJson(path.join(dataDir, 'apple-music', 'sync.json'));
      assert.equal(st.favorites.lastError.code, 'EMUSICNOTRUNNING');
      assert.equal(st.favorites.lastError.source, 'native');
      assert.equal((await likes.list()).items.filter((x) => x.sources.apple).length, 0);
      assert.notEqual(fs.readFileSync(path.join(dataDir, 'apple-music', 'sync.json'), 'utf8'), before, 'lastError 写入');
      music.running = true;
    });
    await test('成功同步后 lastError 清空', async () => {
      music.fav = [{ platformId: 'P1', title: 'Song One', artist: 'Artist A', album: 'Album A', durationMs: 180000 }];
      const r = await (await post(srv.origin, api + '/sync', { source: 'native' })).json();
      assert.equal(r.added, 1);
      assert.equal(readJson(path.join(dataDir, 'apple-music', 'sync.json')).favorites.lastError, null);
    });
  } finally { await srv.close(); sync.dispose(); }
}

console.log('3. 真实 HTTP：CORS / Origin / 405 / 413 / 坏 JSON');
{
  const { sync } = await boot();
  const srv = await startServer(sync);
  try {
    await test('OPTIONS /ingest（apple Origin）→ 204 + ACAO/methods/headers/private-network/max-age/vary', async () => {
      const r = await fetch(srv.origin + api + '/ingest', { method: 'OPTIONS', headers: { origin: APPLE, 'access-control-request-method': 'POST', 'access-control-request-private-network': 'true' } });
      assert.equal(r.status, 204);
      assert.equal(r.headers.get('access-control-allow-origin'), APPLE);
      assert.equal(r.headers.get('access-control-allow-methods'), 'POST, OPTIONS');
      assert.equal(r.headers.get('access-control-allow-headers'), 'content-type');
      assert.equal(r.headers.get('access-control-allow-private-network'), 'true');
      assert.equal(r.headers.get('access-control-max-age'), '600');
      assert.equal(r.headers.get('vary'), 'Origin');
    });
    await test('OPTIONS /ingest（evil Origin）→ 403 且无 ACAO', async () => {
      const r = await fetch(srv.origin + api + '/ingest', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } });
      assert.equal(r.status, 403);
      assert.equal(r.headers.get('access-control-allow-origin'), null);
    });
    await test('OPTIONS /session 无 Origin → 403（预检本就必带 Origin，浏览器不会发无 Origin 的 OPTIONS；带 apple Origin → 204）', async () => {
      const a = await fetch(srv.origin + api + '/session', { method: 'OPTIONS' });
      assert.equal(a.status, 403); assert.equal(a.headers.get('access-control-allow-origin'), null);
      const b = await fetch(srv.origin + api + '/session', { method: 'OPTIONS', headers: { origin: APPLE, 'access-control-request-method': 'POST' } });
      assert.equal(b.status, 204); assert.equal(b.headers.get('access-control-allow-origin'), APPLE); assert.equal(b.headers.get('access-control-allow-private-network'), 'true');
      const c = await fetch(srv.origin + api + '/session', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } });
      assert.equal(c.status, 403); assert.equal(c.headers.get('access-control-allow-origin'), null);
    });
    await test('POST /ingest 无 Origin → 403 EORIGIN；POST /session 无 Origin → 200（面板同源）', async () => {
      const a = await post(srv.origin, api + '/ingest', { session: 'x', type: 'progress' });
      assert.equal(a.status, 403); assert.equal((await a.json()).code, 'EORIGIN');
      const b = await post(srv.origin, api + '/session', { kind: 'all', bookmarkOnly: true });
      assert.equal(b.status, 200);
      assert.equal(b.headers.get('access-control-allow-origin'), null);
    });
    await test('POST /session 带宿主同源 Origin（网页版 DSH 面板，Origin = 服务器自己）→ 200；别的回环端口 Origin → 403 EORIGIN', async () => {
      const own = await post(srv.origin, api + '/session', { kind: 'all', bookmarkOnly: true }, { origin: srv.origin });
      assert.equal(own.status, 200);
      assert.equal(own.headers.get('access-control-allow-origin'), srv.origin);
      assert.ok((await own.json()).bookmark.startsWith('javascript:'));
      const other = 'http://127.0.0.1:' + (Number(new URL(srv.origin).port) + 1);
      const r = await post(srv.origin, api + '/session', { kind: 'all', bookmarkOnly: true }, { origin: other });
      assert.equal(r.status, 403);
      assert.equal((await r.json()).code, 'EORIGIN');
      assert.equal(r.headers.get('access-control-allow-origin'), null);
    });
    await test('GET /sync → 405；PUT /ingest → 405（带 ACAO）', async () => {
      assert.equal((await get(srv.origin, api + '/sync')).status, 405);
      const r = await fetch(srv.origin + api + '/ingest', { method: 'PUT', headers: { origin: APPLE } });
      assert.equal(r.status, 405); assert.equal(r.headers.get('access-control-allow-origin'), APPLE);
    });
    await test('POST /ingest 坏 JSON → 400；未知会话 → 401 ESESSION', async () => {
      const a = await post(srv.origin, api + '/ingest', '{bad', { origin: APPLE });
      assert.equal(a.status, 400); assert.match((await a.json()).error, /JSON/);
      const b = await post(srv.origin, api + '/ingest', { session: 'nope', type: 'done' }, { origin: APPLE });
      assert.equal(b.status, 401); assert.equal((await b.json()).code, 'ESESSION');
    });
    await test('POST /session 超过 1 MiB → 413（真实 socket 上客户端能拿到响应）', async () => {
      const big = { kind: 'all', origin: APPLE, pad: 'x'.repeat(1024 * 1024 + 16) };
      const r = await post(srv.origin, api + '/session', big, { origin: APPLE });
      assert.equal(r.status, 413);
      assert.equal((await r.json()).error, '请求体过大');
    });
    await test('POST /ingest 超过 48 MiB → 413', async () => {
      const items = Array.from({ length: 70000 }, (_, i) => tr('T' + i, 'A', { album: 'y'.repeat(700) }));
      const r = await post(srv.origin, api + '/ingest', { session: 'nope', type: 'batch', kind: 'favorites', from: 0, items }, { origin: APPLE });
      assert.equal(r.status, 413, 'body > 48 MiB');
    });
    await test('响应头：content-type json、cache-control no-store、content-length 精确', async () => {
      const r = await get(srv.origin, api + '/status');
      assert.equal(r.headers.get('content-type'), 'application/json; charset=utf-8');
      assert.equal(r.headers.get('cache-control'), 'no-store');
      const text = await r.text();
      assert.equal(Number(r.headers.get('content-length')), Buffer.byteLength(text));
    });
  } finally { await srv.close(); sync.dispose(); }
}

console.log('4. 书签：javascript: URL 解码 → 可编译 → vm 里真实 fetch 打到真实服务器');
{
  const { likes, sync } = await boot();
  const srv = await startServer(sync);
  const webOrigin = srv.origin;
  try {
    let bookmark;
    await test('POST /session {bookmarkOnly} 返回长期书签（无会话码、响应 origin=本机、带导出令牌）', async () => {
      const r = await post(srv.origin, api + '/session', { kind: 'all', bookmarkOnly: true });
      const j = await r.json();
      assert.equal(j.session, null);
      bookmark = j.bookmark;
      assert.ok(bookmark.startsWith('javascript:'));
      assert.ok(!/[0-9a-f]{32}/.test(decodeURIComponent(bookmark)), '长期书签里不能嵌会话码');
      assert.ok(j.origin.startsWith('http://127.0.0.1:'));
      assert.equal(typeof j.token, 'string'); assert.ok(j.token.length >= 12, '响应里带导出令牌（面板 / 监视器用）');
    });
    let decoded, cfg;
    await test('书签解码后是 (pageMain)(cfg) IIFE，可被 new Function 编译；cfg 无凭据字段；令牌落盘且重启不变', async () => {
      decoded = decodeURIComponent(bookmark.slice('javascript:'.length));
      assert.ok(decoded.startsWith('(function pageMain(cfg) {'), decoded.slice(0, 40));
      const at = decoded.lastIndexOf(')(');
      cfg = JSON.parse(decoded.slice(at + 2, -1));
      assert.equal(cfg.origin, '', '令牌书签不含本机端口（DSH 每次启动端口都变；令牌模式也不连本机）');
      assert.ok(!bookmark.includes(webOrigin.replace(/^https?:\/\//, '')), '书签里找不到端口');
      assert.equal(cfg.session, '');
      assert.equal(cfg.kind, 'all');
      assert.equal(typeof cfg.token, 'string'); assert.ok(cfg.token.length >= 12, '书签 cfg 带导出令牌');
      assert.ok(Array.isArray(cfg.favoritesNames) && cfg.favoritesNames.includes('喜爱的歌曲'));
      assert.doesNotThrow(() => new Function(decoded));
      for (const bad of ['cookie', 'media-user-token', 'mediaUserToken', 'developerToken', 'localStorage', 'document.cookie']) assert.ok(!decoded.includes(bad), 'script must not contain ' + bad);
      let st;
      for (let i = 0; i < 40; i++) { st = readJson(path.join(dataDir, 'apple-music', 'sync.json')); if (st.exportToken === cfg.token) break; await new Promise((r) => setTimeout(r, 25)); }
      assert.equal(st.exportToken, cfg.token, '令牌异步落盘到 sync.json');
      const again = await (await post(srv.origin, api + '/session', { kind: 'all', bookmarkOnly: true })).json();
      assert.equal(again.token, cfg.token, '同一台机器令牌稳定');
    });
    /* 页面假件：document / MusicKit；fetch 用真实 Node fetch 并补 Origin（浏览器跨源 POST 自动带，Node 不带） */
    const mkApi = {
      get: async (p) => {
        if (p === '/v1/me') return { data: { id: 'me' } };
        if (p.startsWith('/v1/me/library/playlists?')) return { data: [{ id: 'pl.fav', type: 'library-playlists', attributes: { name: '任何名字', tags: ['favorited'] } }, { id: 'pl.run', type: 'library-playlists', attributes: { name: '夜跑', description: 'web' } }], next: null };
        if (p.startsWith('/v1/me/library/playlists/pl.fav/tracks')) return { data: [tr('Web One', 'WA', { platformId: 'i.w1', catalogId: undefined }), tr('Web Two', 'WB', { platformId: 'i.w2' })], meta: { total: 2 } };
        if (p.startsWith('/v1/me/library/playlists/pl.run/tracks')) return { data: [tr('Run Web', 'WR', { platformId: 'i.r1' })] };
        if (p.startsWith('/v1/catalog/')) { const ids = new URL('http://x' + p).searchParams.get('ids').split(','); return { data: ids.map((id) => ({ id, type: 'songs', attributes: { isrc: [{ '9001': 'USUG12003401', '9002': 'USUG12003402' }[id] || 'USUG12003499'], url: 'https://music.apple.com/cn/album/x/' + id } })) }; }
        throw Object.assign(new Error('unexpected ' + p), { status: 404 });
      },
    };
    /* 书签 trackOf 需要 playParams.catalogId 才会查 catalog；给两首歌各配一个 */
    const favRaw = [{ id: 'i.w1', attributes: { name: 'Web One', artistName: 'WA', albumName: 'AL', durationInMillis: 1000, playParams: { catalogId: '9001' } } }, { id: 'i.w2', attributes: { name: 'Web Two', artistName: 'WB', albumName: 'AL', durationInMillis: 1000, playParams: { catalogId: '9002' } } }];
    mkApi.get = async (p) => {
      if (p === '/v1/me') return { data: { id: 'me' } };
      if (p.startsWith('/v1/me/library/playlists?')) return { data: [{ id: 'pl.fav', type: 'library-playlists', attributes: { name: '任何名字', tags: ['favorited'] } }, { id: 'pl.run', type: 'library-playlists', attributes: { name: '夜跑', description: 'web' } }] };
      if (p.startsWith('/v1/me/library/playlists/pl.fav/tracks')) return { data: favRaw, meta: { total: 2 } };
      if (p.startsWith('/v1/me/library/playlists/pl.run/tracks')) return { data: [{ id: 'i.r1', attributes: { name: 'Run Web', artistName: 'WR', albumName: 'X', durationInMillis: 3000, playParams: {} } }] };
      if (p.startsWith('/v1/catalog/')) { const ids = new URL('http://x' + p).searchParams.get('ids').split(','); return { data: ids.map((id) => ({ id, type: 'songs', attributes: { isrc: [{ '9001': 'USUG12003401', '9002': 'USUG12003402' }[id] || 'USUG12003499'], url: 'https://music.apple.com/cn/album/x/' + id } })) }; }
      throw Object.assign(new Error('unexpected ' + p), { status: 404 });
    };
    const el = () => ({ style: {}, children: [], textContent: '', appendChild(c) { this.children.push(c); }, remove() { this.removed = true; }, click() {}, set href(v) { this._h = v; }, get href() { return this._h; } });
    const said = [];
    const line = el();
    const realFetch = fetch;
    const seen = [];
    const sandbox = {
      document: { createElement: () => el(), body: el() },
      setTimeout, clearTimeout, console, Date, Promise, Map, Set, Array, Object, String, Number, Math, JSON, Error, RegExp, encodeURIComponent, URL, Blob: class { constructor(p) { this.p = p; } },
      MusicKit: { getInstance: () => ({ api: mkApi, storefrontId: 'cn' }) },
      fetch: async (url, init) => {
        seen.push({ url: String(url), method: init && init.method, body: init && init.body ? JSON.parse(init.body) : null });
        /* 浏览器对跨源 POST 自动带 Origin；Node 不带 → 这里补上，并且只允许打本机 */
        assert.ok(String(url).startsWith(webOrigin), 'script must only call local origin: ' + url);
        const r = await realFetch(url, { ...init, headers: { ...(init && init.headers), origin: APPLE } });
        return r;
      },
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    /* 拦截 say()：把页面浮层文案记下来 */
    const saidBox = { textContent: '' };
    let runErr = null;
    await test('长期书签（带令牌）在页面里跑：不再尝试连本机（apple CSP 会拦）→ 直接下载带令牌的文件，浮层提示会自动导入', async () => {
      const blobs = [];
      const sbT = { ...sandbox, fetch: async (u) => { seen.push({ url: String(u) }); throw new Error('token 模式不该发任何请求: ' + u); },
        URL: { createObjectURL: (b) => { blobs.push(b); return 'blob:t'; }, revokeObjectURL() {} }, document: { createElement: () => el(), body: el() } };
      sbT.globalThis = sbT; vm.createContext(sbT);
      let downloaded = null; const saidT = [];
      sbT.document.body.appendChild = (c) => { if (c && c.download) downloaded = c; };
      const appleBefore = (await likes.list()).items.filter((e) => e.sources.apple).length;
      await vm.runInContext(decoded, sbT);
      assert.equal(seen.length, 0, '令牌模式不向本机发任何 fetch（apple 页面 CSP 必拦）');
      assert.ok(downloaded, '应创建 <a download>');
      assert.match(downloaded.download, /^apple-music-\d{4}-\d{2}-\d{2}\.dsh-music\.json$/);
      const json = JSON.parse(blobs[0].p[0]);
      assert.equal(json.token, cfg.token, '文件里带令牌');
      assert.equal(json.favorites.count, 2); assert.equal(json.favorites.complete, true);
      assert.equal(json.playlists.length, 2);
      assert.equal((await likes.list()).items.filter((e) => e.sources.apple).length, appleBefore, '下载本身不写入任何数据');
    });
    /* 老书签 / 一次性脚本（带会话码、无令牌）：页内 fetch 分批回传——留作兼容路径与真实 HTTP 回归 */
    let legacyScript, legacySession;
    await test('带会话的一次性脚本（无令牌）在页面里跑：回传 → done → ♥ 2 首 + 歌单 2 个落盘（兼容路径）', async () => {
      const j = await (await post(srv.origin, api + '/session', { kind: 'all' })).json();
      assert.ok(/[0-9a-f]{32}/.test(j.session), '带会话码');
      legacySession = j.session;
      legacyScript = decodeURIComponent(j.script.slice('javascript:'.length));
      assert.ok(!legacyScript.includes(cfg.token), '一次性脚本不带令牌（维持旧行为）');
      vm.runInContext(legacyScript, sandbox).catch((e) => { runErr = e; });
      /* 等脚本跑完（最多 10s）：done 请求发出 ≠ 服务端落盘完成（applySnapshot 要 await 写盘），
       * 所以等的是磁盘上的效果（source 变成 browser），不是 seen 里出现 done。 */
      const syncFile = path.join(dataDir, 'apple-music', 'sync.json');
      for (let i = 0; i < 200 && !runErr; i++) {
        if (seen.some((s) => s.body && s.body.type === 'done') && exists(syncFile)
          && JSON.parse(fs.readFileSync(syncFile, 'utf8')).favorites.source === 'browser') break;
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.equal(runErr, null, runErr && runErr.message);
      const types = seen.map((s) => s.body && s.body.type).filter(Boolean);
      assert.ok(!seen.some((s) => s.url.endsWith('/session')), '脚本自带会话码，不再申请新会话');
      assert.equal(types[0], 'progress');
      assert.equal(types.filter((t) => t === 'done').length, 1);
      assert.equal(types[types.length - 1], 'done');
      const sessionCodes = new Set(seen.filter((s) => s.body && s.url.endsWith('/ingest')).map((s) => s.body.session));
      assert.equal(sessionCodes.size, 1, '所有回传用同一个会话码');
      assert.ok(/[0-9a-f]{32}/.test([...sessionCodes][0]));
      const st = readJson(path.join(dataDir, 'apple-music', 'sync.json'));
      assert.equal(st.favorites.source, 'browser');
      assert.equal(st.favorites.complete, true);
      assert.equal(st.favorites.ids.length, 2);
      assert.equal(st.favorites.lastError, null);
      const items = (await likes.list()).items;
      assert.equal(items.filter((e) => e.sources.apple).length, 2);
      const w1 = items.find((e) => e.title === 'Web One');
      assert.equal(w1.isrc, 'USUG12003401', 'ISRC 从 catalog 补齐并回填到条目（供音源匹配；normalizeIsrc 会拒掉格式不对的码）');
      assert.equal(w1.sources.apple.id, 'i.w1');
      const pl = readJson(path.join(dataDir, 'apple-music', 'playlists.json'));
      assert.equal(pl.source, 'browser');
      assert.deepEqual(pl.playlists.map((p) => [p.name, p.favorite, p.kind]).sort(), [['任何名字', true, 'favorites'], ['夜跑', false, 'user']].sort());
      assert.equal(pl.playlists.find((p) => p.favorite).tracks.length, 2);
      const status = await (await get(webOrigin, api + '/status')).json();
      assert.equal(status.session, null, 'done 后会话不再活跃');
      assert.equal(status.favorites.source, 'browser');
    });
    await test('done 之后重放同一个 done（网络重试 / 重复点击）→ 200 且幂等：added 0 / removed 0，♥ 不变', async () => {
      const code = [...new Set(seen.filter((s) => s.body).map((s) => s.body.session))][0];
      const doneMsg = seen.filter((s) => s.body && s.body.type === 'done').map((s) => s.body)[0];
      const before = (await likes.list()).items.length;
      const r = await post(webOrigin, api + '/ingest', doneMsg, { origin: APPLE });
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('access-control-allow-origin'), APPLE);
      const j = await r.json();
      assert.equal(j.added, 0); assert.equal(j.removed, 0); assert.equal(j.unlinked, 0);
      assert.equal((await likes.list()).items.length, before);
      assert.equal((await likes.list()).items.filter((e) => e.sources.apple).length, 2);
    });
    await test('脚本发出的所有请求都是 POST 本机 /session 或 /ingest，body 带会话码（done 之前）', () => {
      for (const s of seen) { assert.ok(s.method === 'POST'); assert.ok(/\/dsh-music\/api\/apple-music\/(session|ingest)$/.test(s.url), s.url); }
      for (const s of seen.filter((x) => x.url.endsWith('/ingest'))) assert.equal(typeof s.body.session, 'string');
    });
    await test('页面脚本连不上 dsh-music → 退化为下载文件（不发任何 Apple 以外请求，浮层提示导入文件）', async () => {
      const sb2 = { ...sandbox, fetch: async () => { throw new TypeError('Failed to fetch'); }, URL: { createObjectURL: () => 'blob:z', revokeObjectURL() {} }, document: { createElement: () => el(), body: el() } };
      sb2.globalThis = sb2;
      vm.createContext(sb2);
      let downloaded = null;
      sb2.document.body.appendChild = (c) => { if (c && c.download) { downloaded = c; } };
      const blobs2 = [];
      sb2.URL = { createObjectURL: (b) => { blobs2.push(b); return 'blob:z'; }, revokeObjectURL() {} };
      await vm.runInContext(legacyScript, sb2);
      assert.ok(downloaded, '应创建 <a download>');
      assert.match(downloaded.download, /^apple-music-\d{4}-\d{2}-\d{2}\.dsh-music\.json$/);
      const json2 = JSON.parse(blobs2[0].p[0]);
      assert.equal(json2.token, undefined, '无令牌的旧式脚本下载的文件不带令牌 → 只能手动导入');
      assert.equal(json2.favorites.count, 2);
      assert.equal((await likes.list()).items.filter((e) => e.sources.apple).length, 2, '下载模式不写入任何数据');
    });
  } finally { await srv.close(); sync.dispose(); }
}

console.log('4b. 桥接窗口：书签 window.open 本机桥页（真 HTTP 监听）→ ready → postMessage 整份导出 → 桥页同源 POST 落盘 → 回执；弹窗被拦 / 桥没就绪 / 回执失败 → 回退下载；未登录 → abort + 关窗');
{
  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'dshm-br-'));
  const storageB = createStorage({ dataDir: dirB });
  const likes = createLikes({ storage: storageB, library: fakeLibrary, download: { core: {}, enqueue: null, start: null }, logger: null, history: null });
  const sync = createAppleSync({ likes, storage: storageB, native: { supported: false, status: async () => ({ supported: false, running: false }) }, autoSyncHours: 0 });
  const bridge = createAppleBridge({ appleSync: sync, port: 0, logger: { warn: () => {}, info: () => {} } });
  sync.setBridge(bridge);
  const bst = await bridge.start();
  const bridgeOrigin = 'http://127.0.0.1:' + bst.port;
  const realFetch = fetch;
  const el = () => ({ style: {}, children: [], textContent: '', appendChild(c) { this.children.push(c); }, remove() {}, click() {}, set href(v) { this._h = v; }, get href() { return this._h; } });
  const latency = () => new Promise((r) => setTimeout(r, 8)) /* 假装网络：真 MusicKit 每次调用都要几十毫秒，桥页（本机）在这期间就 ready 了 */
  const mkApiOk = {
    get: async (p) => {
      await latency();
      if (p === '/v1/me') return { data: { id: 'me' } };
      if (p.startsWith('/v1/me/library/playlists?')) return { data: [{ id: 'pl.fav', type: 'library-playlists', attributes: { name: '任何名字', tags: ['favorited'] } }, { id: 'pl.run', type: 'library-playlists', attributes: { name: '夜跑' } }] };
      if (p.startsWith('/v1/me/library/playlists/pl.fav/tracks')) return { data: [{ id: 'i.w1', attributes: { name: 'Web One', artistName: 'WA', albumName: 'AL', durationInMillis: 1000 } }], meta: { total: 1 } };
      if (p.startsWith('/v1/me/library/playlists/pl.run/tracks')) return { data: [{ id: 'i.r1', attributes: { name: 'Run Web', artistName: 'WR', durationInMillis: 3000 } }] };
      throw Object.assign(new Error('unexpected ' + p), { status: 404 });
    },
  };
  /* 沙箱里的 URL：书签要 new URL(cfg.bridge).origin，下载要 URL.createObjectURL——子类两样都有，不污染全局 */
  const mkURL = (blobs) => class FakeURL extends URL { static createObjectURL(b) { blobs.push(b); return 'blob:b' } static revokeObjectURL() {} };
  /* 假 window：open 返回假桥页窗口；桥页的 ready / result 消息由测试经 emit 送回书签脚本的 message 监听 */
  function makeWindow({ ready = true, onPayload = null } = {}) {
    const listeners = new Set();
    const win = { opened: [], open(url, target) { win.opened.push({ url, target }); if (ready) setTimeout(() => emit({ source: w, origin: bridgeOrigin, data: { dshMusicBridge: 1, ready: true } }), 0); return w },
      addEventListener(type, fn) { if (type === 'message') listeners.add(fn) }, removeEventListener(type, fn) { listeners.delete(fn) } };
    const w = { closed: false, posted: [], postMessage(msg, origin) { w.posted.push({ msg, origin }); if (msg && msg.type === 'payload' && onPayload) onPayload(msg) }, close() { w.closed = true } };
    const emit = (ev) => { for (const fn of [...listeners]) fn(ev) };
    return { win, w, emit };
  }
  const sessB = sync.createSession({ kind: 'all', bookmarkOnly: true });
  const decodedB = decodeURIComponent(sessB.bookmark.slice('javascript:'.length));
  const cfgB = JSON.parse(decodedB.slice(decodedB.lastIndexOf(')(') + 2, -1));
  const pageMainB = vm.runInNewContext(decodedB.slice(0, decodedB.lastIndexOf(')(')) + ')');
  const runBookmark = async (sb, cfgB) => {
    sb.globalThis = sb; vm.createContext(sb);
    await vm.runInContext('(' + pageMainB.toString() + ')(' + JSON.stringify(cfgB) + ')', sb);
  };
  try {
    const sess = sync.createSession({ kind: 'all', bookmarkOnly: true });
    assert.equal(sess.bridge.enabled, true, 'createSession 回执里带桥接状态');
    await test('带桥接的长期书签：cfg.bridge = 桥页地址（含令牌）；页面先 window.open 桥页、收到 ready 后把整份导出 postMessage（带令牌、目标 origin = 桥）→ 桥页 POST 落盘 → 回执 ok → 浮层报已同步；全程 0 次 fetch、0 次下载', async () => {
      assert.equal(cfgB.bridge, bridge.pageUrl());
      assert.ok(cfgB.bridge.startsWith(bridgeOrigin + '/dsh-music/apple-bridge?token='));
      assert.equal(cfgB.origin, '', '书签仍不嵌 DSH 端口');
      let pagePost = null;
      const postLikeBridgePage = (msg, fw) => {
        /* 假桥页：像真桥页那样同源 POST 到监听器，再把回执送回书签 */
        realFetch(bridgeOrigin + '/dsh-music/apple-bridge/ingest', { method: 'POST', headers: { 'content-type': 'application/json', origin: bridgeOrigin, 'sec-fetch-site': 'same-origin' }, body: JSON.stringify(msg.payload) })
          .then((r) => r.json().then((j) => ({ ok: r.ok, j })))
          .then((r) => { pagePost = r; fw.emit({ source: fw.w, origin: bridgeOrigin, data: Object.assign({ dshMusicBridge: 1, type: 'result' }, r.ok && r.j.ok ? { ok: true, result: r.j.result } : { ok: false, error: r.j && r.j.error }) }) })
          .catch((err) => fw.emit({ source: fw.w, origin: bridgeOrigin, data: { dshMusicBridge: 1, type: 'result', ok: false, error: String(err && err.message || err) } }))
      }
      const fw = makeWindow({ onPayload: (msg) => postLikeBridgePage(msg, fw) });
      let downloaded = null; const said = [];
      const body = el(); body.appendChild = (c) => { if (c && c.download) downloaded = c; };
      const sb = { document: { createElement: () => { const e = el(); return e }, body }, setTimeout, clearTimeout, console, Date, Promise, Map, Set, Array, Object, String, Number, Math, JSON, Error, RegExp, encodeURIComponent, URL, Blob: class { constructor(p) { this.p = p; } },
        MusicKit: { getInstance: () => ({ api: mkApiOk, storefrontId: 'cn' }) }, window: fw.win,
        fetch: async (u) => { throw new Error('桥接模式不该发任何 fetch: ' + u) } };
      /* 记浮层文案：createElement 返回的元素里 textContent 会被 say 改——抓 body 里 appendChild 的 box */
      sb.document.createElement = () => { const e = el(); return e };
      await runBookmark(sb, cfgB);
      assert.equal(fw.win.opened.length, 1); assert.equal(fw.win.opened[0].url, bridge.pageUrl()); assert.equal(fw.win.opened[0].target, '_blank');
      const kinds = fw.w.posted.map((p) => p.msg.type);
      assert.ok(kinds.includes('progress'), '桥页同步显示进度');
      assert.ok(kinds.includes('payload'), '整份导出 postMessage 给桥页');
      const payloadMsg = fw.w.posted.find((p) => p.msg.type === 'payload');
      assert.equal(payloadMsg.origin, bridgeOrigin, '目标 origin 写死为桥页来源');
      assert.equal(payloadMsg.msg.token, cfgB.token, '消息带令牌');
      assert.equal(payloadMsg.msg.payload.format, 'dsh-music-apple-music');
      assert.equal(payloadMsg.msg.payload.favorites.count, 1);
      assert.ok(pagePost && pagePost.ok && pagePost.j.ok, '桥页真的 POST 到监听器并拿到 ok');
      assert.equal(downloaded, null, '桥接成功就不下载');
      const items = (await likes.list()).items;
      assert.equal(items.filter((e) => e.sources.apple).length, 1, '♥ 落盘');
      assert.equal((await sync.status()).favorites.source, 'file', '与手动导入同一条路');
      assert.equal(fw.w.closed, false, '成功的桥页由它自己关，书签不关');
    });
    await test('弹窗被拦截（window.open 返回 null）→ 退回下载带令牌的文件；不再碰桥', async () => {
      const fw = makeWindow({ ready: false });
      fw.win.open = () => null;
      let downloaded = null; const blobs = [];
      const body = el(); body.appendChild = (c) => { if (c && c.download) downloaded = c; };
      const sb = { document: { createElement: () => el(), body }, setTimeout, clearTimeout, console, Date, Promise, Map, Set, Array, Object, String, Number, Math, JSON, Error, RegExp, encodeURIComponent,
        URL: mkURL(blobs), Blob: class { constructor(p) { this.p = p; } },
        MusicKit: { getInstance: () => ({ api: mkApiOk, storefrontId: 'cn' }) }, window: fw.win, fetch: async () => { throw new Error('不该 fetch'); } };
      await runBookmark(sb, cfgB);
      assert.ok(downloaded, '应下载');
      assert.equal(JSON.parse(blobs[0].p[0]).token, cfgB.token);
    });
    await test('桥页没就绪（DSH 没开 / 端口变了 / 导航被拦）→ 最多等 1.5 秒就下载兜底，不傻等 5 秒；没就绪就不往桥页发消息，收尾即关窗', async () => {
      const fw = makeWindow({ ready: false });
      let downloaded = null; const blobs = [];
      const body = el(); body.appendChild = (c) => { if (c && c.download) downloaded = c; };
      const sb = { document: { createElement: () => el(), body }, setTimeout, clearTimeout, console, Date, Promise, Map, Set, Array, Object, String, Number, Math, JSON, Error, RegExp, encodeURIComponent,
        URL: mkURL(blobs), Blob: class { constructor(p) { this.p = p; } },
        MusicKit: { getInstance: () => ({ api: mkApiOk, storefrontId: 'cn' }) }, window: fw.win, fetch: async () => { throw new Error('不该 fetch'); } };
      const t0 = Date.now();
      await runBookmark(sb, cfgB);
      assert.ok(Date.now() - t0 < 3000, '桥没就绪不阻塞：读完资料库直接下载，不等 5 秒');
      assert.ok(downloaded);
      assert.equal(fw.w.posted.length, 0, '没就绪就不往桥页发任何消息');
      assert.equal(fw.w.closed, true, '收尾时就把没就绪的桥窗关掉，不等 5 秒定时器');
    });
    await test('桥页回执失败（主机 409 忙）→ 仍下载文件兜底，浮层写明没能导入；回执里的错误原样带出', async () => {
      const orig = sync.run;
      sync.run = async () => { throw Object.assign(new Error('Apple Music 同步已在进行中，请稍候'), { status: 409, code: 'EBUSY' }) };
      const fw = makeWindow({ onPayload: () => fw.emit({ source: fw.w, origin: bridgeOrigin, data: { dshMusicBridge: 1, type: 'result', ok: false, error: 'Apple Music 同步已在进行中，请稍候', code: 'EBUSY' } }) });
      let downloaded = null; const blobs = [];
      const body = el(); body.appendChild = (c) => { if (c && c.download) downloaded = c; };
      const sb = { document: { createElement: () => el(), body }, setTimeout, clearTimeout, console, Date, Promise, Map, Set, Array, Object, String, Number, Math, JSON, Error, RegExp, encodeURIComponent,
        URL: mkURL(blobs), Blob: class { constructor(p) { this.p = p; } },
        MusicKit: { getInstance: () => ({ api: mkApiOk, storefrontId: 'cn' }) }, window: fw.win, fetch: async () => { throw new Error('不该 fetch'); } };
      await runBookmark(sb, cfgB);
      sync.run = orig;
      assert.ok(downloaded, '回执失败 → 下载兜底');
      assert.equal(JSON.parse(blobs[0].p[0]).token, cfgB.token);
      assert.ok(fw.w.posted.some((p) => p.msg.type === 'payload'));
    });
    await test('未登录（/v1/me 401）→ 浮层提示登录，向桥页发 abort 并关窗，不读任何列表、不下载', async () => {
      const api401 = { get: async (p) => { await latency(); if (p === '/v1/me') throw Object.assign(new Error('UNAUTHORIZED'), { status: 401 }); throw new Error('must not read ' + p) } };
      const fw = makeWindow({ ready: true });
      let downloaded = null;
      const body = el(); body.appendChild = (c) => { if (c && c.download) downloaded = c; };
      const sb = { document: { createElement: () => el(), body }, setTimeout, clearTimeout, console, Date, Promise, Map, Set, Array, Object, String, Number, Math, JSON, Error, RegExp, encodeURIComponent, URL, Blob: class { constructor(p) { this.p = p; } },
        MusicKit: { getInstance: () => ({ api: api401, storefrontId: 'cn' }) }, window: fw.win, fetch: async () => { throw new Error('不该 fetch'); } };
      await runBookmark(sb, cfgB);
      assert.equal(downloaded, null);
      const kinds = fw.w.posted.map((p) => p.msg.type);
      assert.ok(kinds.includes('abort'), 'abort 送到了桥页: ' + kinds.join(','));
      assert.equal(fw.w.closed, true, '桥窗关掉');
      assert.ok(!kinds.includes('payload'));
    });
    await test('桥没在听（setBridge(null)）→ 书签 cfg.bridge 为空，照旧走下载；老书签不用重拖', async () => {
      sync.setBridge(null);
      const sess2 = sync.createSession({ kind: 'all', bookmarkOnly: true });
      assert.equal(sess2.bridge, null);
      const d2 = decodeURIComponent(sess2.bookmark.slice('javascript:'.length));
      const c2 = JSON.parse(d2.slice(d2.lastIndexOf(')(') + 2, -1));
      assert.equal(c2.bridge, '');
      assert.equal((await sync.status()).bridge, null);
      sync.setBridge(bridge);
    });
  } finally { await bridge.stop(); sync.dispose(); fs.rmSync(dirB, { recursive: true, force: true }); }
}

console.log('5. 文件导入（真实文件读盘 → POST /sync）');
{
  const { likes, sync } = await boot();
  const srv = await startServer(sync);
  try {
    const csvPath = path.join(dataDir, 'Apple Music Likes and Dislikes.csv');
    fs.writeFileSync(csvPath, '\uFEFF"Song Title","Artist","Album","Liked","Date","ISRC","Track ID"\r\n"Blinding Lights","The Weeknd","After Hours","Yes","2024-01-02 10:11:12","USUG11903405","1440818839"\r\n"Song B","Artist, B","Album B","No","2024-02-03","","","2"\r\n"Fix You","Coldplay","X&Y","","","",""\r\n');
    let j;
    await test('CSV 导入 → 200；1 首收藏（No / 空白 不算）；complete:false；removed 0（已有的 2 首网页收藏不被解绑）', async () => {
      const content = fs.readFileSync(csvPath, 'utf8');
      const r = await post(srv.origin, api + '/sync', { source: 'file', files: [{ name: path.basename(csvPath), content }] });
      assert.equal(r.status, 200, await r.clone().text());
      j = await r.json();
      assert.equal(j.source, 'file');
      assert.equal(j.total, 1);
      assert.equal(j.added, 1);
      assert.equal(j.existed, 0);
      assert.equal(j.complete, false);
      assert.equal(j.removed, 0);
      assert.equal(j.files[0].file, 'Apple Music Likes and Dislikes.csv');
      assert.equal(j.files[0].favorites, 1);
      assert.ok(Array.isArray(j.files[0].warnings), 'warnings 是数组');
      const items = (await likes.list()).items;
      assert.equal(items.filter((e) => e.sources.apple).length, 3, '2 网页 + 1 文件，旧的一个没少');
      assert.equal(items.find((e) => e.title === 'Blinding Lights').isrc, 'USUG11903405', 'CSV 的 ISRC 列回填到条目');
      assert.equal(items.find((e) => e.title === 'Blinding Lights').sources.apple.id, '1440818839');
      const st = readJson(path.join(dataDir, 'apple-music', 'sync.json'));
      assert.equal(st.favorites.source, 'file');
      assert.equal(st.favorites.complete, false);
      assert.ok(st.favorites.known['1440818839'], 'CSV 的 Track ID 作为已知 id');
      assert.ok(st.favorites.known['i.w1'] && st.favorites.known['i.w2'], '不完整快照不得丢掉之前网页同步记住的 i.w1 / i.w2（否则它们从此无法被取消喜欢）');
    });
    await test('不完整快照（CSV）之后再跑一次完整 native：文件导入的那首不在 Music.app → 精确解绑，网页 2 首不受影响', async () => {
      /* 当前 native favorited = P1 Song One；known 里有 i.w1 / i.w2 / USUG11903405(Blinding Lights) 三首 → 全部 removed */
      music.fav = [{ platformId: 'P1', title: 'Song One', artist: 'Artist A', album: 'Album A', durationMs: 180000 }];
      const r = await (await post(srv.origin, api + '/sync', { source: 'native' })).json();
      assert.equal(r.complete, true);
      assert.equal(r.removed, 3);
      assert.equal(r.deleted, 3, '三首都是 apple 新建的（createdKeys 跨 source 保留）');
      const items = (await likes.list()).items;
      assert.equal(items.length, 2, 'Song One + Song Two(netease)');
      assert.equal(items.filter((e) => e.sources.apple).length, 1);
    });
    await test('播放历史 CSV → 400 ENOFAVORITES，带 rejected 说明；数据不变', async () => {
      const before = fs.readFileSync(path.join(dataDir, 'apple-music', 'sync.json'), 'utf8');
      const r = await post(srv.origin, api + '/sync', { source: 'file', files: [{ name: 'Apple Music Play Activity.csv', content: 'Event Date,Artist,Title\n2024,A,T\n' }] });
      assert.equal(r.status, 400);
      const e = await r.json();
      assert.equal(e.code, 'ENOFAVORITES');
      assert.equal(e.rejected[0].reason, 'history-only');
      assert.equal((await likes.list()).items.length, 2);
      const st = readJson(path.join(dataDir, 'apple-music', 'sync.json'));
      assert.equal(st.favorites.lastError.code, 'ENOFAVORITES');
    });
    await test('无 files 字段 → 400；source 未知按 native 处理', async () => {
      const a = await post(srv.origin, api + '/sync', { source: 'file' });
      assert.equal(a.status, 400);
      const b = await post(srv.origin, api + '/sync', { source: 'bogus' });
      assert.equal(b.status, 200);
      assert.equal((await b.json()).source, 'native');
    });
  } finally { await srv.close(); sync.dispose(); }
}

console.log('6. 不完整快照 / clearCache / disconnect / 并发');
{
  const { likes, sync } = await boot();
  const srv = await startServer(sync);
  try {
    await test('网页回传 done 但 favorites.complete=false → 不解绑任何关系（removed 0）', async () => {
      const s = await (await post(srv.origin, api + '/session', { kind: 'favorites' }, { origin: APPLE })).json();
      await post(srv.origin, api + '/ingest', { session: s.session, type: 'batch', kind: 'favorites', from: 0, items: [tr('Partial Only', 'PA')] }, { origin: APPLE });
      const r = await (await post(srv.origin, api + '/ingest', { session: s.session, type: 'done', meta: { favorites: { id: 'pl.fav', name: 'x', complete: false, count: 500 } } }, { origin: APPLE })).json();
      assert.equal(r.complete, false);
      assert.equal(r.removed, 0);
      assert.equal(r.unlinked, 0);
      const items = (await likes.list()).items;
      assert.equal(items.filter((e) => e.sources.apple).length, 2, 'Song One + Partial Only；没有少');
      const st = readJson(path.join(dataDir, 'apple-music', 'sync.json'));
      assert.equal(st.favorites.complete, false);
    });
    await test('网页脚本报 error（未登录）→ 只写 lastError，♥ 不动，会话不再活跃', async () => {
      const s = await (await post(srv.origin, api + '/session', { kind: 'all' }, { origin: APPLE })).json();
      const r = await post(srv.origin, api + '/ingest', { session: s.session, type: 'error', message: 'unauthorized' }, { origin: APPLE });
      assert.equal(r.status, 200);
      assert.equal((await r.json()).error, 'unauthorized');
      const st = readJson(path.join(dataDir, 'apple-music', 'sync.json'));
      assert.equal(st.favorites.lastError.message, 'Apple Music 未登录或登录已过期');
      assert.equal(st.favorites.lastError.source, 'browser');
      assert.equal((await likes.list()).items.filter((e) => e.sources.apple).length, 2);
      assert.equal((await (await get(srv.origin, api + '/status')).json()).session, null);
    });
    await test('会话过期：30 分钟内 progress 正常；31 分钟后回传 → 401 ESESSION（now 注入）', async () => {
      let clock = Date.now();
      const late = createAppleSync({ likes, storage, native, autoSyncHours: 0, now: () => clock });
      const s2 = late.createSession({ kind: 'all', origin: '' });
      assert.deepEqual(await late.ingest({ session: s2.session, type: 'progress', kind: 'favorites', loaded: 1, total: 2 }, {}), { ok: true });
      clock += 31 * 60 * 1000;
      await assert.rejects(late.ingest({ session: s2.session, type: 'progress', kind: 'favorites', loaded: 2, total: 2 }, {}), (e) => e.status === 401 && e.code === 'ESESSION');
      late.dispose();
    });
    await test('并发：两次 POST /sync 同时到 → 一个 200 一个 409 EBUSY', async () => {
      const [a, b] = await Promise.all([post(srv.origin, api + '/sync', { source: 'native' }), post(srv.origin, api + '/sync', { source: 'native' })]);
      const codes = [a.status, b.status].sort();
      assert.deepEqual(codes, [200, 409]);
      const busy = a.status === 409 ? a : b;
      assert.equal((await busy.json()).code, 'EBUSY');
      assert.equal((await (await get(srv.origin, api + '/status')).json()).busy, false, '结束后 busy 复位');
    });
    await test('clearCache → 歌单快照清空落盘、♥ 与收藏差分状态不动；再次 native 同步歌单重新出现', async () => {
      assert.equal(readJson(path.join(dataDir, 'apple-music', 'playlists.json')).playlists.length, 1, '上一步 native 完整快照只剩 Music.app 的 夜跑');
      const r = await post(srv.origin, api + '/clear-cache', {});
      assert.equal(r.status, 200);
      const pl = readJson(path.join(dataDir, 'apple-music', 'playlists.json'));
      assert.equal(pl.playlists.length, 0); assert.equal(pl.syncedAt, null);
      const st = readJson(path.join(dataDir, 'apple-music', 'sync.json'));
      assert.equal(st.favorites.ids.length, 1, '收藏差分状态保留（上一步并发测试跑的是完整 native 快照 → 只剩 P1）');
      assert.equal(st.playlists.ids.length, 0);
      assert.equal((await likes.list()).items.filter((e) => e.sources.apple).length, 1);
      assert.equal((await (await get(srv.origin, api + '/playlists')).json()).playlists.length, 0);
      const j = await (await post(srv.origin, api + '/sync', { source: 'native' })).json();
      assert.equal(j.playlists.added, 1, '夜跑 重新作为新增');
      assert.equal(readJson(path.join(dataDir, 'apple-music', 'playlists.json')).playlists.length, 1);
    });
    await test('disconnect → 所有 apple 来源解绑落盘、会话清空、歌单清空；netease 来源保留', async () => {
      const r = await post(srv.origin, api + '/disconnect', {});
      assert.equal(r.status, 200);
      assert.ok((await r.json()).unlinked >= 1);
      const items = (await likes.list()).items;
      assert.equal(items.filter((e) => e.sources.apple).length, 0);
      assert.ok(items.find((e) => e.title === 'Song Two').sources.netease, 'netease 来源保留');
      const st = readJson(path.join(dataDir, 'apple-music', 'sync.json'));
      assert.deepEqual(st.favorites.ids, []);
      assert.equal(st.favorites.lastSyncAt, null);
      assert.equal(readJson(path.join(dataDir, 'apple-music', 'playlists.json')).playlists.length, 0);
      assert.equal((await (await get(srv.origin, api + '/status')).json()).favorites.knownCount, 0);
    });
    await test('全程没有 .tmp- 残留文件', () => {
      for (const f of fs.readdirSync(dataDir)) assert.ok(!f.includes('.tmp-'), f);
      for (const f of appleFiles()) assert.ok(!f.includes('.tmp-'), f);
    });
  } finally { await srv.close(); sync.dispose(); }
}

console.log('7. 规模：1 万首收藏分 4 批（乱序发送 + 重复项）走真实 HTTP → 落盘 → 再同步差分');
{
  const { likes, sync } = await boot();
  const srv = await startServer(sync);
  try {
    const N = 10000;
    const mk = (i) => tr('Track ' + String(i).padStart(5, '0'), 'Artist ' + (i % 500), { platformId: 'i.' + i, likedAt: 1700000000000 + i });
    const s = await (await post(srv.origin, api + '/session', { kind: 'favorites' }, { origin: APPLE })).json();
    assert.ok(s.session);
    let t0 = Date.now(), done;
    await test('乱序 4 批（2500 首/批，~1.3 MiB/批）→ 每批 200，received 按收到的条数累计；done → 按 from 排序、重复 2 首去重 → total 10000 added 10000', async () => {
      let expect = 0;
      for (const from of [5000, 0, 7500, 2500]) {
        const items = Array.from({ length: 2500 }, (_, k) => mk(from + k));
        const r = await post(srv.origin, api + '/ingest', { session: s.session, type: 'batch', kind: 'favorites', from, items }, { origin: APPLE });
        assert.equal(r.status, 200, await r.clone().text());
        expect += items.length;
        assert.equal((await r.json()).received, expect, 'received = 已收到的条数');
      }
      /* 同一首歌的第二个 library id（不同版本 / 重新添加）——真实场景里 Apple 会给不同 id，服务端按 歌手+歌名 去重 */
      const dupes = [tr('Track 00003', 'Artist 3', { platformId: 'i.dup3' }), tr('Track 00007', 'Artist 7', { platformId: 'i.dup7' })];
      await post(srv.origin, api + '/ingest', { session: s.session, type: 'batch', kind: 'favorites', from: N, items: dupes }, { origin: APPLE });
      const r = await post(srv.origin, api + '/ingest', { session: s.session, type: 'done', meta: { favorites: { id: 'pl.fav', name: '任何名字', complete: true, count: N } } }, { origin: APPLE });
      done = await r.json();
      assert.equal(done.total, N, '重复 2 首（同歌手+歌名）被去重');
      assert.equal(done.added, N);
      assert.equal(done.removed, 0);
      assert.equal(done.complete, true);
      const items = (await likes.list()).items.filter((e) => e.sources.apple);
      assert.equal(items.length, N, '之前 native 建的 Song One 已被完整网页快照解绑（它只剩 netease 来源，条目保留）');
      /* 喜欢列表按 likedAt 倒序；from 排序正确意味着 i.9999 的 likedAt 最大 */
      assert.equal(items[0].title, 'Track 09999');
      assert.equal(items[N - 1].title, 'Track 00000');
      for (const e of items) assert.equal(e.sources.apple.id, 'i.' + Number(e.title.slice(6)));
    });
    await test(`落盘：sync.json known 10000 条、ids 10000；likes.json > 2 MiB；无 .tmp- 残留；耗时 ${Date.now() - t0} ms`, () => {
      const st = readJson(path.join(dataDir, 'apple-music', 'sync.json'));
      assert.equal(st.favorites.ids.length, N);
      assert.equal(Object.keys(st.favorites.known).length, N);
      assert.equal(st.favorites.createdKeys.length, N);
      assert.equal(st.favorites.lastResult.total, N);
      assert.ok(fs.statSync(path.join(dataDir, 'likes.json')).size > 2 * 1024 * 1024);
      for (const f of fs.readdirSync(dataDir)) assert.ok(!f.includes('.tmp-'), f);
      t0 = Date.now();
    });
    await test('再同步：少 2000 首（取消喜欢）+ 新增 500 首 → added 500 / removed 2000 / deleted 2000；2000ms 内完成', async () => {
      const s2 = await (await post(srv.origin, api + '/session', { kind: 'favorites' }, { origin: APPLE })).json();
      const kept = Array.from({ length: 8000 }, (_, k) => mk(k));
      const added = Array.from({ length: 500 }, (_, k) => mk(10000 + k));
      await post(srv.origin, api + '/ingest', { session: s2.session, type: 'batch', kind: 'favorites', from: 0, items: kept }, { origin: APPLE });
      await post(srv.origin, api + '/ingest', { session: s2.session, type: 'batch', kind: 'favorites', from: 8000, items: added }, { origin: APPLE });
      const r = await (await post(srv.origin, api + '/ingest', { session: s2.session, type: 'done', meta: { favorites: { complete: true, count: 8500 } } }, { origin: APPLE })).json();
      assert.equal(r.total, 8500); assert.equal(r.added, 500); assert.equal(r.existed, 8000);
      assert.equal(r.removed, 2000); assert.equal(r.unlinked, 2000); assert.equal(r.deleted, 2000);
      assert.equal((await likes.list()).items.filter((e) => e.sources.apple).length, 8500);
      assert.ok(Date.now() - t0 < 2000, 'diff + persist under 2s');
      const st = readJson(path.join(dataDir, 'apple-music', 'sync.json'));
      assert.equal(st.favorites.ids.length, 8500);
      assert.equal(st.favorites.createdKeys.length, 8500);
    });
    await test('GET /status 在 1 万首规模下 knownCount 正确且响应 < 50 KiB', async () => {
      const r = await get(srv.origin, api + '/status');
      const text = await r.text();
      const j = JSON.parse(text);
      assert.equal(j.favorites.knownCount, 8500);
      assert.ok(Buffer.byteLength(text) < 50 * 1024, 'status 不该把 known 全吐出来');
    });
  } finally { await srv.close(); sync.dispose(); }
}

console.log('8. 下载目录监视：书签导出文件落盘 → 自动导入 → 挪走；令牌不符不碰；EBUSY 重试；启动扫目录');
{
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'dshm-w-'));
  const storage2 = createStorage({ dataDir: dir2 });
  const dl = fs.mkdtempSync(path.join(os.tmpdir(), 'dshm-dl-'));
  const warnings = [], infos = [];
  const logger2 = { warn: (m) => warnings.push(m), info: (m) => infos.push(m) };
  const boot2 = async (extra) => {
    const likes = createLikes({ storage: storage2, library: fakeLibrary, download: { core: {}, enqueue: null, start: null }, logger: null, history: null });
    const sync = createAppleSync({ likes, storage: storage2, native, autoSyncHours: 0, ...extra });
    return { likes, sync };
  };
  const { likes, sync } = await boot2();
  const token = sync.exportToken();
  let watcher = createAppleImportWatcher({ appleSync: sync, storage: storage2, logger: logger2, dir: dl, settleMs: 120 });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const payload = (extra) => JSON.stringify({ format: 'dsh-music-apple-music', version: 1, storefront: 'cn', exportedAt: '2026-12-03T08:00:00.000Z', token, ...extra });
  await sleep(250); /* fs.watch 异步启动 */
  try {
    await test('默认目录 = ~/Downloads（Windows 看 USERPROFILE）；status.autoImport 报告监视已开 + 目录', async () => {
      assert.equal(defaultDownloadsDir(), path.join(process.env.USERPROFILE || os.homedir(), 'Downloads'));
      const st = await sync.status();
      assert.deepEqual(st.autoImport, { enabled: true, dir: dl });
    });
    await test('带令牌的导出文件落盘 → 自动导入（完整快照）→ 文件挪进 imports/，下载目录不留', async () => {
      const f = path.join(dl, 'apple-music-2026-12-03.dsh-music.json');
      fs.writeFileSync(f, payload({ favorites: { playlist: { id: 'pl.fav', name: '喜爱的歌曲' }, complete: true, count: 2, tracks: [
        { platformId: 'i.w1', title: 'Web One', artist: 'WA', album: 'AL', durationMs: 1000, isrc: 'USUG12003401', likedAt: '2026-10-01T10:00:00.000Z' },
        { platformId: 'i.w2', title: 'Web Two', artist: 'WB', album: 'AL', durationMs: 1000, likedAt: '2026-10-02T10:00:00.000Z' } ] },
        playlists: [{ id: 'pl.run', name: '夜跑', tracks: [{ platformId: 'i.r1', title: 'Run Web', artist: 'WR' }] }] }));
      await waitFor(async () => (await sync.status()).favorites.source === 'file', '自动导入');
      const st = readJson(path.join(dir2, 'apple-music', 'sync.json'));
      assert.equal(st.favorites.complete, true); assert.equal(st.favorites.ids.length, 2); assert.equal(st.favorites.lastError, null);
      assert.equal(st.playlists.ids.length, 1);
      const items = (await likes.list()).items;
      assert.equal(items.filter((e) => e.sources.apple).length, 2);
      assert.equal(items.find((e) => e.title === 'Web One').isrc, 'USUG12003401');
      await waitFor(() => !fs.existsSync(f), '文件挪走');
      const importsDir = path.join(dir2, 'apple-music', 'imports');
      assert.deepEqual(fs.readdirSync(importsDir).map((n) => n.replace(/^\d+-/, '')), ['apple-music-2026-12-03.dsh-music.json']);
      assert.ok(infos.some((m) => m.includes('已自动导入')), infos.join('|'));
    });
    await test('令牌不符的同名文件 → 不导入、不挪走、只记一条日志（防任意网页诱导下载改 ♥ 列表）', async () => {
      const f = path.join(dl, 'apple-music-evil.dsh-music.json');
      fs.writeFileSync(f, JSON.stringify({ format: 'dsh-music-apple-music', version: 1, token: 'nope', favorites: { complete: true, count: 1, tracks: [{ platformId: 'evil', title: 'Evil', artist: 'E' }] }, playlists: [] }));
      const before = (await likes.list()).items.length;
      const st = readJson(path.join(dir2, 'apple-music', 'sync.json'));
      await sleep(600);
      assert.equal((await likes.list()).items.length, before);
      assert.equal(readJson(path.join(dir2, 'apple-music', 'sync.json')).favorites.ids.length, st.favorites.ids.length);
      assert.ok(fs.existsSync(f), '不碰不属于本机书签导出的文件');
      assert.ok(warnings.some((m) => m.includes('令牌不符')), warnings.join('|'));
      fs.unlinkSync(f);
    });
    await test('不是导出格式的 .dsh-music.json（无 format / 无 token / 坏 JSON）→ 忽略不动', async () => {
      const names = ['apple-music-x1.dsh-music.json', 'apple-music-x2.dsh-music.json', 'apple-music-x3.dsh-music.json'];
      fs.writeFileSync(path.join(dl, names[0]), '{"hello":1}');
      fs.writeFileSync(path.join(dl, names[1]), JSON.stringify({ format: 'dsh-music-apple-music', favorites: { complete: true, count: 1, tracks: [{ title: 'NoToken' }] } }));
      fs.writeFileSync(path.join(dl, names[2]), '{not json');
      const before = (await likes.list()).items.length;
      await sleep(700);
      assert.equal((await likes.list()).items.length, before);
      for (const n of names) assert.ok(fs.existsSync(path.join(dl, n)), n + ' 不动');
      for (const n of names) fs.unlinkSync(path.join(dl, n));
    });
    await test('导入进行中（EBUSY）→ 不挪文件，稍后重试直到成功', async () => {
      const orig = sync.run;
      let busyTimes = 2;
      sync.run = async (...a) => { if (busyTimes-- > 0) { const e = new Error('busy'); e.code = 'EBUSY'; throw e; } return orig(...a); };
      const f = path.join(dl, 'apple-music-2026-12-04.dsh-music.json');
      fs.writeFileSync(f, payload({ favorites: { playlist: { id: 'pl.fav', name: '喜爱的歌曲' }, complete: true, count: 3, tracks: [
        { platformId: 'i.w1', title: 'Web One', artist: 'WA', likedAt: '2026-10-01T10:00:00.000Z' },
        { platformId: 'i.w2', title: 'Web Two', artist: 'WB', likedAt: '2026-10-02T10:00:00.000Z' },
        { platformId: 'i.w3', title: 'Web Three', artist: 'WC', likedAt: '2026-10-03T10:00:00.000Z' } ] }, playlists: [] }));
      /* 两次 EBUSY 后文件仍在；重试间隔 4 s → 最多等 ~12 s */
      await sleep(700);
      assert.ok(fs.existsSync(f), 'EBUSY 期间不挪文件');
      assert.ok(!warnings.some((m) => m.includes('自动导入 Apple Music 导出失败')), '重试期间不算失败');
      await waitFor(async () => (await sync.status()).favorites.knownCount === 3, '重试后导入', 300);
      await waitFor(() => !fs.existsSync(f), '成功后挪走');
      sync.run = orig;
    });
    await test('启动时扫一遍目录：DSH 没开时下载的带令牌文件，启动后补导入', async () => {
      watcher.dispose();
      const f = path.join(dl, 'apple-music-2026-12-05.dsh-music.json');
      fs.writeFileSync(f, payload({ favorites: { playlist: { id: 'pl.fav', name: '喜爱的歌曲' }, complete: true, count: 1, tracks: [{ platformId: 'i.w1', title: 'Web One', artist: 'WA', likedAt: '2026-10-01T10:00:00.000Z' }] }, playlists: [] }));
      watcher = createAppleImportWatcher({ appleSync: sync, storage: storage2, logger: logger2, dir: dl, settleMs: 120 });
      await waitFor(async () => (await sync.status()).favorites.knownCount === 1, '启动扫目录补导入', 200);
      await waitFor(() => !fs.existsSync(f), '补导入后挪走');
    });
    await test('enabled:false → 不监视、status.autoImport.enabled=false；目录里已有的带令牌文件也不碰', async () => {
      watcher.dispose();
      watcher = createAppleImportWatcher({ appleSync: sync, storage: storage2, logger: logger2, dir: dl, enabled: false });
      const st = await sync.status();
      assert.deepEqual(st.autoImport, { enabled: false, dir: null });
      const f = path.join(dl, 'apple-music-2026-12-06.dsh-music.json');
      fs.writeFileSync(f, payload({ favorites: { complete: true, count: 9, tracks: [{ platformId: 'zz', title: 'Z' }] }, playlists: [] }));
      await sleep(600);
      assert.ok(fs.existsSync(f)); assert.equal((await sync.status()).favorites.knownCount, 1);
      fs.unlinkSync(f);
    });
  } finally { watcher.dispose(); fs.rmSync(dl, { recursive: true, force: true }); fs.rmSync(dir2, { recursive: true, force: true }); }
}

console.log('8b. 系统下载目录解析：Windows 注册表已知文件夹 / Linux xdg / macOS ~/Downloads；监视器改盯解析出来的目录');
{
  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'dshm-wb-'));
  const storageB = createStorage({ dataDir: dirB });
  const realDl = fs.mkdtempSync(path.join(os.tmpdir(), 'dshm-dlb-'));
  const warnings = [], infos = [];
  const loggerB = { warn: (m) => warnings.push(m), info: (m) => infos.push(m) };
  const likes = createLikes({ storage: storageB, library: fakeLibrary, download: { core: {}, enqueue: null, start: null }, logger: null, history: null });
  const sync = createAppleSync({ likes, storage: storageB, native, autoSyncHours: 0 });
  const token = sync.exportToken();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const payload = (extra) => JSON.stringify({ format: 'dsh-music-apple-music', version: 1, storefront: 'cn', exportedAt: '2026-12-19T08:00:00.000Z', token, ...extra });
  /* 假的 reg.exe / chcp.com：记下调用、按脚本回字节 */
  const regOut = (type, value) => Buffer.concat([Buffer.from('HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders\r\n', 'latin1'), Buffer.from('    ' + WINDOWS_DOWNLOADS_KEY + '    ' + type + '    ' + value + '\r\n\r\n', 'latin1')]);
  const winRun = (output, cp = 437) => { const calls = []; const run = async (file, args) => { calls.push([file, args]); if (file.endsWith('chcp.com')) return cp == null ? Buffer.alloc(0) : Buffer.from('Active code page: ' + cp + '\r\n'); if (output instanceof Error) throw output; return output; }; return { run, calls }; };
  const winEnv = { USERPROFILE: 'C:\\Users\\me', SystemRoot: 'C:\\Windows' };
  const dirOk = async () => ({ isDirectory: () => true });
  let watcher = null;
  try {
    await test('Windows：注册表 REG_EXPAND_SZ 的 %USERPROFILE%\\Downloads 展开；用户移到 D 盘的 REG_SZ 字面路径直接用；先问 chcp 再查 reg', async () => {
      const a = winRun(regOut('REG_EXPAND_SZ', '%USERPROFILE%\\Downloads'));
      assert.equal(await resolveDownloadsDir({ platform: 'win32', env: winEnv, home: 'C:\\Users\\me', run: a.run, stat: dirOk }), 'C:\\Users\\me\\Downloads');
      assert.equal(a.calls[0][0], 'C:\\Windows\\System32\\chcp.com'); assert.deepEqual(a.calls[0][1], []);
      assert.equal(a.calls[1][0], 'C:\\Windows\\System32\\reg.exe');
      assert.deepEqual(a.calls[1][1], ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders', '/v', WINDOWS_DOWNLOADS_KEY]);
      const b = winRun(regOut('REG_SZ', 'D:\\Downloads'));
      assert.equal(await resolveDownloadsDir({ platform: 'win32', env: winEnv, home: 'C:\\Users\\me', run: b.run, stat: dirOk }), 'D:\\Downloads');
    });
    await test('Windows：中文路径（GBK 字节 + chcp 936）解得出来；代码页未知时解出的乱码路径被「必须真实存在」拦下 → 回退', async () => {
      const gbk = Buffer.concat([regOut('REG_SZ', 'D:\\').subarray(0, regOut('REG_SZ', 'D:\\').length - 4), Buffer.from([0xCF, 0xC2, 0xD4, 0xD8]), Buffer.from('\r\n\r\n', 'latin1')]);
      const a = winRun(gbk, 936);
      assert.equal(await resolveDownloadsDir({ platform: 'win32', env: winEnv, home: 'C:\\Users\\me', run: a.run, stat: dirOk }), 'D:\\下载');
      const b = winRun(gbk, null); /* 没有 chcp */
      const seen = [];
      assert.equal(await resolveDownloadsDir({ platform: 'win32', env: winEnv, home: 'C:\\Users\\me', run: b.run, stat: async (p) => { seen.push(p); throw new Error('ENOENT'); } }), 'C:\\Users\\me\\Downloads');
      assert.equal(seen.length, 1); assert.notEqual(seen[0], 'D:\\下载'); assert.equal(/[?\uFFFD]/.test(seen[0]), false, '1252 乱码没有 ? 和 U+FFFD，所以得靠存在性检查');
    });
    await test('Windows：reg 失败 / 值不存在 / 路径不存在（盘拔了）/ 没有 USERPROFILE → 回退 Downloads', async () => {
      assert.equal(await resolveDownloadsDir({ platform: 'win32', env: winEnv, home: 'C:\\Users\\me', run: winRun(new Error('reg exploded')).run }), 'C:\\Users\\me\\Downloads');
      assert.equal(await resolveDownloadsDir({ platform: 'win32', env: winEnv, home: 'C:\\Users\\me', run: winRun(Buffer.from('ERROR: The system was unable to find the specified registry key or value.\r\n')).run, stat: dirOk }), 'C:\\Users\\me\\Downloads');
      assert.equal(await resolveDownloadsDir({ platform: 'win32', env: winEnv, home: 'C:\\Users\\me', run: winRun(regOut('REG_SZ', 'D:\\Downloads')).run, stat: async () => null }), 'C:\\Users\\me\\Downloads', '注册表指向的目录不存在 → 回退');
      assert.equal(await resolveDownloadsDir({ platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, home: 'C:\\Users\\me', run: winRun(new Error('x')).run }), 'C:\\Users\\me\\Downloads', '没有 USERPROFILE 用 home');
    });
    await test('Linux：~/.config/user-dirs.dirs 的 XDG_DOWNLOAD_DIR="$HOME/下载" → /home/u/下载；$XDG_CONFIG_HOME 指到别处也从那里读，相对值按规范忽略', async () => {
      const seen = [];
      const readFile = async (f) => { seen.push(f); return '# This file is written by xdg-user-dirs-update\nXDG_DESKTOP_DIR="$HOME/桌面"\nXDG_DOWNLOAD_DIR="$HOME/下载"\n'; };
      assert.equal(await resolveDownloadsDir({ platform: 'linux', env: { HOME: '/home/u' }, home: '/home/u', readFile }), '/home/u/下载');
      assert.deepEqual(seen, ['/home/u/.config/user-dirs.dirs']);
      assert.equal(await resolveDownloadsDir({ platform: 'linux', env: { HOME: '/home/u', XDG_CONFIG_HOME: '/cfg' }, home: '/home/u', readFile }), '/home/u/下载');
      assert.equal(seen[1], '/cfg/user-dirs.dirs');
      await resolveDownloadsDir({ platform: 'linux', env: { HOME: '/home/u', XDG_CONFIG_HOME: 'relative' }, home: '/home/u', readFile });
      assert.equal(seen[2], '/home/u/.config/user-dirs.dirs');
    });
    await test('Linux：disabled / "$HOME/" / 相对路径 / 文件缺失 / 只有别的键 → 回退 ~/Downloads', async () => {
      for (const text of ['XDG_DOWNLOAD_DIR="disabled"\n', 'XDG_DOWNLOAD_DIR="$HOME/"\n', 'XDG_DOWNLOAD_DIR="dl"\n', 'XDG_DESKTOP_DIR="$HOME/桌面"\n', '']) {
        assert.equal(await resolveDownloadsDir({ platform: 'linux', env: { HOME: '/home/u' }, home: '/home/u', readFile: async () => text }), '/home/u/Downloads', JSON.stringify(text));
      }
      assert.equal(await resolveDownloadsDir({ platform: 'linux', env: { HOME: '/home/u' }, home: '/home/u', readFile: async () => { throw new Error('ENOENT'); } }), '/home/u/Downloads');
    });
    await test('macOS / 其它平台：~/Downloads；纯函数：解析 chcp、%VAR% 展开（env 没有的原样保留）、xdg 的 ${VAR} 与单引号', async () => {
      assert.equal(await resolveDownloadsDir({ platform: 'darwin', env: { HOME: '/Users/u' }, home: '/Users/u' }), '/Users/u/Downloads');
      assert.equal(await resolveDownloadsDir({ platform: 'freebsd', env: { HOME: '/Users/u' }, home: '/Users/u' }), '/Users/u/Downloads');
      assert.equal(parseCodePage('Active code page: 437\r\n'), 437); assert.equal(parseCodePage('活动代码页: 65001'), 65001); assert.equal(parseCodePage(''), null);
      assert.equal(parseWindowsDownloadsQuery(regOut('REG_EXPAND_SZ', '%USERPROFILE%\\%UNSET_VAR%\\Downloads').toString('latin1'), winEnv), 'C:\\Users\\me\\%UNSET_VAR%\\Downloads');
      assert.equal(parseWindowsDownloadsQuery('    ' + WINDOWS_DOWNLOADS_KEY + '    REG_SZ    D:\\???\r\n', winEnv), null, '问号 = 解不出来的路径 → 当作没有');
      assert.equal(parseXdgDownloads('XDG_DOWNLOAD_DIR="${XDG_DATA_HOME}/dl"', { XDG_DATA_HOME: '/x' }, '/home/u'), '/x/dl');
      assert.equal(parseXdgDownloads("XDG_DOWNLOAD_DIR='/opt/dl'", {}, '/home/u'), '/opt/dl');
    });
    await test('监视器：resolve 返回别的目录 → status.autoImport.dir 改成它、真的盯上它（文件落盘自动导入）、watcher.dir 同步', async () => {
      watcher = createAppleImportWatcher({ appleSync: sync, storage: storageB, logger: loggerB, resolve: async () => realDl, settleMs: 120 });
      await waitFor(async () => (await sync.status()).autoImport.dir === realDl, 'autoImport.dir 换成解析出的目录');
      assert.equal(watcher.dir, realDl);
      await sleep(250); /* fs.watch 异步启动 */
      const f = path.join(realDl, 'apple-music-2026-12-19.dsh-music.json');
      fs.writeFileSync(f, payload({ favorites: { playlist: { id: 'pl.fav', name: '喜爱的歌曲' }, complete: true, count: 1, tracks: [{ platformId: 'i.r1', title: 'Resolved One', artist: 'RA', likedAt: '2026-12-19T08:00:00.000Z' }] }, playlists: [] }));
      await waitFor(async () => (await sync.status()).favorites.knownCount === 1, '解析出的目录里落盘 → 自动导入');
      await waitFor(() => !fs.existsSync(f), '导入后挪走');
      assert.ok(infos.some((m) => m.includes('系统下载目录是') && m.includes(realDl)), infos.join('|'));
    });
    await test('监视器：resolve reject → 记 warn、盯回退目录；resolve:false → 不解析直接盯回退目录；enabled:false → 哪个都不盯', async () => {
      watcher.dispose(); watcher = null;
      /* 回退目录 = $HOME/Downloads：把 HOME 指到临时目录，不碰真的 ~/Downloads（os.homedir() 在 POSIX 上现读 $HOME） */
      const savedHome = process.env.HOME;
      process.env.HOME = dirB;
      try {
        fs.mkdirSync(path.join(dirB, 'Downloads'), { recursive: true });
        warnings.length = 0;
        watcher = createAppleImportWatcher({ appleSync: sync, storage: storageB, logger: loggerB, resolve: async () => { throw new Error('lookup failed'); }, settleMs: 120 });
        assert.equal(watcher.dir, path.join(dirB, 'Downloads'), '解析前先按回退值报状态');
        await waitFor(() => warnings.some((m) => m.includes('解析系统下载目录失败') && m.includes('lookup failed')), '解析失败的 warn');
        await sleep(250);
        const f = path.join(dirB, 'Downloads', 'apple-music-2026-12-20.dsh-music.json');
        fs.writeFileSync(f, payload({ favorites: { complete: true, count: 2, tracks: [{ platformId: 'i.r1', title: 'Resolved One', artist: 'RA' }, { platformId: 'i.r2', title: 'Fallback Two', artist: 'FB' }] }, playlists: [] }));
        await waitFor(async () => (await sync.status()).favorites.knownCount === 2, '回退目录也真的在盯');
        await waitFor(() => !fs.existsSync(f), '挪走');
        watcher.dispose(); watcher = null;
        const f2 = path.join(dirB, 'Downloads', 'apple-music-2026-12-21.dsh-music.json');
        fs.writeFileSync(f2, payload({ favorites: { complete: true, count: 3, tracks: [{ platformId: 'i.r1', title: 'Resolved One', artist: 'RA' }, { platformId: 'i.r2', title: 'Fallback Two', artist: 'FB' }, { platformId: 'i.r3', title: 'No Resolve Three', artist: 'NR' }] }, playlists: [] }));
        warnings.length = 0;
        watcher = createAppleImportWatcher({ appleSync: sync, storage: storageB, logger: loggerB, resolve: false, settleMs: 120 });
        assert.equal(watcher.dir, path.join(dirB, 'Downloads'), 'resolve:false 时就是回退目录');
        await waitFor(async () => (await sync.status()).favorites.knownCount === 3, '启动扫目录：resolve:false 直接盯回退目录');
        await waitFor(() => !fs.existsSync(f2), '挪走');
        assert.equal(warnings.some((m) => m.includes('解析系统下载目录失败')), false);
        watcher.dispose(); watcher = null;
        watcher = createAppleImportWatcher({ appleSync: sync, storage: storageB, logger: loggerB, resolve: async () => { throw new Error('不该解析'); }, enabled: false });
        await sleep(150);
        assert.deepEqual((await sync.status()).autoImport, { enabled: false, dir: null });
        assert.equal(watcher.dir, null);
        assert.equal(warnings.some((m) => m.includes('不该解析')), false, '关着就不去解析');
      } finally { if (savedHome === undefined) delete process.env.HOME; else process.env.HOME = savedHome; }
    });
  } finally { watcher?.dispose(); sync.dispose(); fs.rmSync(realDl, { recursive: true, force: true }); fs.rmSync(dirB, { recursive: true, force: true }); }
}

console.log('9. 启动自动同步（macOS 零操作）：从未同步 → 启动 15 s 内同步；Music.app 没开 → 每 10 分钟补试；成功后按 N 小时；0 = 关闭');
{
  const dir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'dshm-s-'));
  const storage3 = createStorage({ dataDir: dir3 });
  /* §7 把假 Music.app 换成了上万首；这里换回最初的 2 首，knownCount 才有确定值 */
  const savedFav = music.fav, savedPlaylists = music.playlists;
  music.fav = [
    { platformId: 'P1', title: 'Song One', artist: 'Artist A', album: 'Album A', durationMs: 180000, likedAt: '2026-10-01T10:00:00.000Z' },
    { platformId: 'P2', title: 'Song Two', artist: 'Artist B', album: 'Album B', durationMs: 200000, likedAt: '2026-10-02T10:00:00.000Z' },
  ];
  music.playlists = [];
  const mkTimers = () => {
    let seq = 0; const pending = new Map();
    return {
      pending,
      setTimeout: (fn, ms) => { const id = ++seq; pending.set(id, { fn, at: ms, id }); return { id, unref() {} }; },
      clearTimeout: (t) => { if (t) pending.delete(t.id); },
      /* 触发最早到期的那个；pred 满足（或最多 6 s）才算这次定时器的事情做完 */
      async fire(pred) { const next = [...pending.values()].sort((a, b) => a.at - b.at)[0]; if (!next) return null; pending.delete(next.id); next.fn(); for (let i = 0; i < 240; i++) { await new Promise((r) => setTimeout(r, 25)); if (pred && (await pred())) break; } return next.at; },
      delays: () => [...pending.values()].map((p) => p.at),
    };
  };
  const boot3 = async (extra) => {
    const likes = createLikes({ storage: storage3, library: fakeLibrary, download: { core: {}, enqueue: null, start: null }, logger: null, history: null });
    const timers = mkTimers();
    const sync = createAppleSync({ likes, storage: storage3, native, timers, ...extra });
    return { likes, sync, timers };
  };
  const near6h = (d) => d.length === 1 && d[0] <= 6 * 3600 * 1000 && d[0] > 6 * 3600 * 1000 - 60 * 1000;
  try {
    await test('从未同步过：启动后 15 s 自动同步一次（Music.app 在跑）', async () => {
      const { likes, sync, timers } = await boot3();
      await new Promise((r) => setTimeout(r, 150));
      assert.deepEqual(timers.delays(), [15000], 'arm 15 s');
      assert.equal((await likes.list()).items.length, 0, '启动瞬间不同步');
      await timers.fire(async () => (await sync.status()).favorites.knownCount === 2);
      assert.equal((await sync.status()).favorites.knownCount, 2, '15 s 后同步完成');
      assert.ok(readJson(path.join(dir3, 'apple-music', 'sync.json')).favorites.lastSyncAt > 0);
      await waitFor(async () => timers.delays().length === 1, '成功后重新装定时器', 40);
      assert.ok(near6h(timers.delays()), '成功后：约 6 小时后再来（减去刚过去的几十毫秒）delay=' + timers.delays()[0]);
      sync.dispose();
    });
    await test('Music.app 没开：15 s 那次跳过 → 每 10 分钟补试；打开后下一次补试成功 → 回到 6 小时', async () => {
      fs.rmSync(path.join(dir3, 'apple-music'), { recursive: true, force: true });
      music.running = false;
      const { sync, timers } = await boot3();
      await new Promise((r) => setTimeout(r, 150));
      assert.deepEqual(timers.delays(), [15000]);
      await timers.fire(async () => timers.delays().length === 1 && timers.delays()[0] === 10 * 60 * 1000);
      assert.equal((await sync.status()).favorites.lastSyncAt, null, '没开 Music.app 不同步');
      assert.equal((await sync.status()).favorites.lastError, null, '跳过不算错误、不落 lastError');
      assert.deepEqual(timers.delays(), [10 * 60 * 1000], '10 分钟后补试');
      await timers.fire(async () => timers.pending.size === 1);
      assert.deepEqual(timers.delays(), [10 * 60 * 1000], '仍没开，继续 10 分钟');
      music.running = true;
      await timers.fire(async () => (await sync.status()).favorites.knownCount === 2);
      assert.equal((await sync.status()).favorites.knownCount, 2, '补试成功');
      await waitFor(async () => timers.delays().length === 1, '成功后重新装定时器', 40);
      assert.ok(near6h(timers.delays()), '回到约 6 小时 delay=' + timers.delays()[0]);
      sync.dispose();
    });
    await test('重启不清零：上次同步距今 2 小时 → 启动时不再立刻同步，约 4 小时后触发', async () => {
      const stFile = path.join(dir3, 'apple-music', 'sync.json');
      const st = readJson(stFile); st.favorites.lastSyncAt = Date.now() - 2 * 3600 * 1000; fs.writeFileSync(stFile, JSON.stringify(st));
      const { sync, timers } = await boot3();
      await waitFor(async () => timers.delays().length === 1, '装定时器', 40);
      const delays = timers.delays();
      assert.equal(delays.length, 1); assert.ok(delays[0] > 3.9 * 3600 * 1000 && delays[0] <= 4 * 3600 * 1000, 'delay=' + delays[0]);
      sync.dispose();
    });
    await test('到期后重启：上次同步距今 7 小时（> 6）→ 启动 15 s 内同步', async () => {
      const stFile = path.join(dir3, 'apple-music', 'sync.json');
      const st = readJson(stFile); st.favorites.lastSyncAt = Date.now() - 7 * 3600 * 1000; fs.writeFileSync(stFile, JSON.stringify(st));
      const { sync, timers } = await boot3();
      await waitFor(async () => timers.delays().length === 1, '装定时器', 40);
      assert.deepEqual(timers.delays(), [15000]);
      sync.dispose();
    });
    await test('autoSyncHours=0 → 不装定时器（完全关闭自动同步）', async () => {
      const { sync, timers } = await boot3({ autoSyncHours: 0 });
      await new Promise((r) => setTimeout(r, 150));
      assert.deepEqual(timers.delays(), []);
      sync.dispose();
    });
    await test('同步抛错（不是跳过）→ 记一条 warn，10 分钟后重试；错误落 lastError', async () => {
      fs.rmSync(path.join(dir3, 'apple-music'), { recursive: true, force: true });
      const warn3 = [];
      const broken = { supported: true, status: async () => ({ supported: true, running: true }), favorites: async () => { throw new Error('osascript exploded'); }, playlists: async () => ({ playlists: [] }) };
      const { sync, timers } = await boot3({ logger: { warn: (m) => warn3.push(m), info() {} }, native: broken });
      await new Promise((r) => setTimeout(r, 150));
      await timers.fire(() => warn3.some((m) => m.includes('osascript exploded')));
      assert.ok(warn3.some((m) => m.includes('osascript exploded')), warn3.join('|'));
      assert.deepEqual(timers.delays(), [10 * 60 * 1000], '失败 → 10 分钟后重试');
      const st = await sync.status();
      assert.equal(st.favorites.lastSyncAt, null); assert.match(st.favorites.lastError.message, /osascript exploded/);
      sync.dispose();
    });
  } finally { music.running = true; music.fav = savedFav; music.playlists = savedPlaylists; fs.rmSync(dir3, { recursive: true, force: true }); }
}

fs.rmSync(dataDir, { recursive: true, force: true });
console.log(failed ? `\n失败 ${failed} 项，通过 ${passed} 项` : `\n全部通过（${passed} 项）`);
process.exit(failed ? 1 : 0);
