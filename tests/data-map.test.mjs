/* §4.2 清空数据一张地图（node:test）。

   数据目录（~/.dsh/dsh-music/）里每样东西 + 浏览器里每个存储键都归一个类别；清哪一类，就把
   「磁盘上的文件」和「各模块内存里的副本」一起清掉——只删文件不丢内存，面板会拿旧数据把文件写回来。
   仍在用的不动：下载 / 试听 / 首启曲 / 同步在跑 → 整体拒绝（409），在用的 tmp 目录另外跳过。

   这张表是「清空插件数据」的唯一真源：主机 / 客户端源码扫描测试盯着——新增了落盘点或浏览器存储键
   却没登记，这里就红（AGENTS.md：只加存储不更新清理视为未完成）。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createStorage } from '../bundle/host/storage.js'
import { createLibrary } from '../bundle/host/library.js'
import { createLikes } from '../bundle/host/likes.js'
import { createPlaylists } from '../bundle/host/playlists.js'
import { createHistory } from '../bundle/host/history.js'
import { createAmber } from '../bundle/host/amber.js'
import { createSettings } from '../bundle/host/settings.js'
import { createAccounts } from '../bundle/host/accounts.js'
import { createLikedSync } from '../bundle/host/liked-sync.js'
import { createAppleSync } from '../bundle/host/apple-sync.js'
import { createPlayback } from '../bundle/host/playback.js'
import { createDiagnostics } from '../bundle/host/diagnostics.js'
import { createStarter } from '../bundle/host/starter.js'
import { createDownload } from '../bundle/host/download.js'
import { createPreview } from '../bundle/host/preview.js'
import { createOnboarding } from '../bundle/host/onboarding.js'
import { createTrash } from '../bundle/host/trash.js'
import { createUpdateCheck } from '../bundle/host/update-check.js'
import { createPlatformReco } from '../bundle/host/platform-reco.js'
import { createAppleImportWatcher } from '../bundle/host/providers/apple-import-watcher.js'
import {
  CATEGORIES, CATEGORY_META, HOST_PATHS, CLIENT_STORAGE, CLIENT_SESSION_KEYS, NEVER_TOUCH,
  categoryOf, createDataMap, registerDataMapRoutes,
} from '../bundle/host/data-map.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const HOST = join(ROOT, 'bundle', 'host')
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms))
const quiet = { info() {}, warn() {}, error() {}, debug() {} }
const V = { source: 'MusicBrainz', url: 'https://musicbrainz.org/recording/q', verifiedAt: Date.now() }
const APPLE_STATE = {
  favorites: { ids: [], known: {}, createdKeys: [], lastSyncAt: 123, lastResult: null, lastError: null, source: 'browser', complete: true },
  playlists: { ids: [], known: {}, lastSyncAt: null, lastResult: null, lastError: null },
}
const APPLE_PLAYLISTS = { v: 1, syncedAt: 123, playlists: [{ id: 'p1', name: '歌单', count: 2, fingerprint: 'f' }] }

async function exists(p) {
  try { await stat(p); return true } catch { return false }
}
async function put(file, content = '{}') {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, content)
}
async function waitUntil(pred, tries = 200) {
  for (let i = 0; i < tries; i++) {
    if (await pred()) return true
    await tick(10)
  }
  return pred()
}
const names = async (dir) => (await readdir(dir).catch(() => []))

/** 真实 store + 真临时目录：两个假 mp3 当曲库。download / preview / starter 共用一把管线锁。 */
async function build(t, { starterCatalog = [], starterVerify = null, likedProviders = {} } = {}) {
  const tmp = await mkdtemp(join(tmpdir(), 'dshm-datamap-'))
  const dataDir = join(tmp, 'data')
  const music = join(tmp, 'Music')
  const extra = join(tmp, '别的音乐')
  await mkdir(music, { recursive: true })
  await mkdir(extra, { recursive: true })
  await writeFile(join(music, '甲 - 一.mp3'), 'x')
  await writeFile(join(music, '乙 - 二.mp3'), 'yy')
  await writeFile(join(extra, '丙 - 三.mp3'), 'zzz')
  const storage = createStorage({ dataDir })
  await storage.ready
  const library = createLibrary({ storage, config: { directories: [{ source: 'test', path: music }] }, logger: quiet })
  const history = createHistory({ storage, library, logger: quiet })
  const amber = createAmber({ storage, logger: quiet })
  const likes = createLikes({ storage, library, history, logger: quiet })
  const playlists = createPlaylists({ storage, library, history, logger: quiet })
  const settings = createSettings({ storage, logger: quiet })
  const accounts = createAccounts({ storage, logger: quiet })
  const likedSync = createLikedSync({ likes, accounts, storage, logger: quiet, providers: likedProviders })
  const appleSync = createAppleSync({
    likes, storage, autoSyncHours: 0, logger: quiet,
    native: { supported: true, status: async () => ({ supported: true, running: false }) },
  })
  const playbackFile = join(dataDir, 'playback.json')
  const playback = createPlayback({
    validateTrack: (id) => library.snapshot().scannedAt === 0 || library.getRecord(id) !== undefined,
    persist: { load: () => storage.readJson(playbackFile, null), save: (v) => storage.writeJson(playbackFile, v) },
    debounceMs: 10,
  })
  const diagnostics = createDiagnostics({ dir: join(dataDir, 'logs') })
  const lockPath = join(tmp, 'q.lock')
  const download = createDownload({ storage, library, config: { pipelineLockPath: lockPath }, logger: quiet })
  const preview = createPreview({ storage, library, config: { pipelineLockPath: lockPath }, logger: quiet })
  const starter = createStarter({
    storage, library, logger: quiet,
    deps: {
      catalog: starterCatalog, outDir: join(tmp, 'Library'), lock: download.lock, tools: {},
      verify: starterVerify || (async () => ({ ok: false, error: '测试：不放行' })),
      download: async () => { throw new Error('测试：不该下载') },
      transcode: async () => { throw new Error('测试：不该转码') },
    },
  })
  const onboarding = createOnboarding({ storage, library, starter, logger: quiet })
  const trash = createTrash({ dir: join(dataDir, 'trash'), roots: () => library.roots() })
  const updateCheck = createUpdateCheck({ storage, logger: quiet, setTimeout, clearTimeout, fetch: async () => { throw new Error('测试：离线') } })
  const platformReco = createPlatformReco({ accounts, storage, providers: {}, logger: quiet })
  await library.scan()
  assert.equal(library.snapshot().tracks.length, 2, '夹具：曲库里有两条')
  const e = {
    tmp, dataDir, music, extra, storage, library, history, amber, likes, playlists, settings, accounts,
    likedSync, appleSync, playback, diagnostics, download, preview, starter, onboarding, trash, updateCheck, platformReco,
  }
  e.ids = library.snapshot().tracks.map((x) => x.id).sort()
  e.stores = (over = {}) => ({
    storage, library, likes, playlists, history, amber, settings, accounts, likedSync, appleSync, playback,
    diagnostics, starter, download, preview, onboarding, trash, updateCheck, platformReco, ...over,
  })
  t.after(async () => {
    for (const s of [download, preview, starter, likedSync, appleSync, updateCheck, platformReco, library]) s?.dispose?.()
    await diagnostics.flush()
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 30 }).catch(() => {})
  })
  return e
}

/** 给每条登记的路径都放点东西（真 store 写的走真 store，其余直接落文件）。 */
async function seed(e) {
  const { dataDir } = e
  const [a, b] = e.ids
  await e.likes.set({ trackId: a, liked: true })
  await e.likes.setDislike({ trackId: b, disliked: true })
  await e.playlists.create({ title: '歌单一', items: [{ trackId: a, artist: '甲', title: '一' }] })
  await e.history.append({ trackId: a, completion: 1 })
  await e.amber.add({ trackId: a, title: '一', artist: '甲', lyric: '测试句子' })
  await e.settings.set({ autoRescan: false })
  await e.accounts.set('netease', { uid: 'u1', nickname: '小杨', cookie: 'x' })
  await put(join(dataDir, 'downloads.json'), '{"runs":[]}')
  await put(join(dataDir, 'reco-history.json'), '[]')
  await put(join(dataDir, 'reco-state.json'), '{}')
  await put(join(dataDir, 'cache', 'reco', 'sections.json'), '{}')
  await put(join(dataDir, 'cache', 'artists', 'x.json'), '{}')
  await put(join(dataDir, 'cache', 'covers', 'x.img'), 'x')
  await put(join(dataDir, 'cache', 'preview', 'x.m4a'), 'x')
  await put(join(dataDir, 'cache', 'verifications', 'v.json'), '[]')
  await put(join(dataDir, 'verifications', 'v.json'), '[]')
  await put(join(dataDir, 'cache', 'lyrics', 'l.json'), '{}')
  await put(join(dataDir, 'cache', 'lyrics', 'web', 'w.json'), '{}')
  await put(join(dataDir, 'cache', 'lyrics', 'feedback.jsonl'), '{}')
  await put(join(dataDir, 'ingest-resume.json'), '{"keys":[]}')
  await put(join(dataDir, 'SELF_CHECK_NOW'), '1')
  await put(join(dataDir, 'qishui-device.json'), '{}')
  await put(join(dataDir, 'liked-sync.json'), JSON.stringify({
    netease: { ids: ['k'], known: { k: { key: 'k', title: '一', artist: '甲' } }, lastSyncAt: 123, lastResult: null },
  }))
  await put(join(dataDir, 'apple-music', 'sync.json'), JSON.stringify(APPLE_STATE))
  await put(join(dataDir, 'apple-music', 'playlists.json'), JSON.stringify(APPLE_PLAYLISTS))
  await put(join(dataDir, 'apple-music', 'imports', 'snap.json'), '{}')
  await put(join(dataDir, 'client-report.log'), 'x')
  await put(join(dataDir, 'onboarding.json'), '{}')
  await put(join(dataDir, 'starter.json'), '{}')
  await put(join(dataDir, 'tmp', 'download-old', 'part'), 'x')
  const victim = join(e.tmp, '要删的歌.mp3')
  await writeFile(victim, 'x')
  await e.trash.moveIn(victim)
  e.diagnostics.warn('测试日志行')
  await e.diagnostics.flush()
  await e.playback.report({ trackId: a, queue: [a, b], queueIndex: 0 })
  await e.playback.flush()
}

function fakeReq(method, { body, origin, type = 'application/json' } = {}) {
  const chunks = body === undefined ? [] : [Buffer.from(body)]
  return {
    method,
    url: '/dsh-music/api/data/clear',
    headers: { host: '127.0.0.1:53079', origin, 'content-type': type },
    on(ev, fn) {
      if (ev === 'data') for (const c of chunks) fn(c)
      if (ev === 'end') queueMicrotask(fn)
      return this
    },
    destroy() {},
  }
}
function fakeRes() {
  const res = { status: 0, body: '' }
  res.writeHead = (status) => { res.status = status }
  res.end = (body) => { res.body = body || '' }
  return res
}

/* ================= 一、表本身 ================= */

await test('地图：11 个类别顺序固定、每个都有说明且至少登记一条路径；路径是数据目录下的相对路径、不重复', () => {
  assert.deepEqual([...CATEGORIES], ['likes', 'playlists', 'history', 'reco', 'settings', 'cache', 'lyrics', 'trash', 'logs', 'accounts', 'onboarding'])
  assert.ok(Object.isFrozen(CATEGORIES))
  for (const id of CATEGORIES) {
    const meta = CATEGORY_META[id]
    assert.ok(meta && typeof meta.label === 'string' && meta.label, `${id} 缺 label`)
    assert.ok(typeof meta.hint === 'string' && meta.hint.length >= 8, `${id} 缺说明`)
    assert.ok(HOST_PATHS.some((p) => p.category === id), `${id} 没登记任何路径`)
  }
  const paths = HOST_PATHS.map((p) => p.path)
  assert.equal(new Set(paths).size, paths.length, '路径重复')
  for (const p of HOST_PATHS) {
    assert.ok(!p.path.startsWith('/') && !p.path.endsWith('/') && !p.path.includes('\\') && p.path.split('/').every((seg) => seg && seg !== '.' && seg !== '..'), `路径必须是数据目录下的相对路径：${p.path}`)
    assert.ok(typeof p.what === 'string' && p.what, `${p.path} 缺 what`)
  }
  assert.ok(Object.isFrozen(HOST_PATHS))
  assert.deepEqual(CLIENT_STORAGE.map((c) => c.key), ['dsh-music.prefs', 'dsh-music.loudness'])
  for (const c of CLIENT_STORAGE) assert.ok(CATEGORIES.includes(c.category), `${c.key} 归到了不存在的类别`)
  assert.deepEqual([...CLIENT_SESSION_KEYS], ['dshm-control-cid'])
  assert.deepEqual(NEVER_TOUCH.map((n) => n.path), ['*.bak', '*.lock', '.tmp-*'])
})

await test('categoryOf：按最长前缀归类；.bak / 写到一半的 .tmp-* 跟主文件走；不认识的回 null', () => {
  assert.equal(categoryOf('likes.json'), 'likes')
  assert.equal(categoryOf('cache'), 'cache')
  assert.equal(categoryOf('cache/artists'), 'cache')
  assert.equal(categoryOf('cache/artists/x.json'), 'cache')
  assert.equal(categoryOf('cache/covers/x.img'), 'cache')
  assert.equal(categoryOf('cache/reco'), 'reco')
  assert.equal(categoryOf('cache/reco/daily.json'), 'reco')
  assert.equal(categoryOf('cache/lyrics'), 'lyrics')
  assert.equal(categoryOf('cache/lyrics/web/w.json'), 'lyrics')
  assert.equal(categoryOf('cache/verifications/v.json'), 'cache')
  assert.equal(categoryOf('verifications/v.json'), 'cache')
  assert.equal(categoryOf('tmp/download-abc/part.mp3'), 'cache')
  assert.equal(categoryOf('apple-music/imports/snap.json'), 'accounts')
  assert.equal(categoryOf('likes.json.bak'), 'likes')
  assert.equal(categoryOf('settings.json.bak'), 'settings')
  assert.equal(categoryOf('library-cache.json.tmp-12345-1700000000000'), 'cache')
  for (const bad of ['不认识的东西.json', 'Music/x.mp3', '', null, undefined, 42]) assert.equal(categoryOf(bad), null)
})

await test('主机源码里每个落进数据目录的路径都在表上（新增存储没登记就红）；表上的顶层名源码里也都找得到', async () => {
  const tops = new Set()
  const subs = new Set()
  let text = ''
  for (const rel of await readdir(HOST, { recursive: true })) {
    if (!rel.endsWith('.js') || rel === 'data-map.js') continue
    const body = await readFile(join(HOST, rel), 'utf8')
    text += `\n/* ${rel} */\n${body}`
    for (const m of body.matchAll(/join\(\s*(?:storage\.dataDir|dataDir)\s*(?:,\s*['"]cache['"])?\s*,\s*['"]([^'"]+)['"]/g)) {
      if (/,\s*['"]cache['"]\s*,/.test(m[0])) subs.add(m[1])
      else tops.add(m[1])
    }
    for (const m of body.matchAll(/\$\{(?:storage\.dataDir|dataDir)\}\/([A-Za-z0-9_.-]+)/g)) tops.add(m[1])
  }
  const known = new Set(HOST_PATHS.map((p) => p.path.split('/')[0]))
  for (const n of tops) assert.ok(known.has(n), `主机源码往数据目录写「${n}」，但地图上没登记`)
  for (const s of subs) assert.ok(HOST_PATHS.some((p) => p.path === `cache/${s}`), `主机源码往 cache/${s} 写，但地图上没登记`)
  /* 扫描器自己失效也要红：正常至少扫到这么多 */
  assert.ok(tops.size >= 18, `扫描器失效：只扫到 ${[...tops]} 这 ${tops.size} 个顶层名`)
  assert.ok(subs.size >= 6, `扫描器失效：只扫到 ${[...subs]} 这 ${subs.size} 个 cache 子目录`)
  for (const top of known) assert.ok(text.includes(`'${top}'`) || text.includes(`/${top}`), `地图登记了「${top}」，主机源码里却找不到（改名了要同步地图）`)
})

await test('客户端只往浏览器存储写登记过的键；用了 IndexedDB / CacheStorage 而没登记就红', async () => {
  const text = await readFile(join(ROOT, 'bundle', 'client', 'index.js'), 'utf8')
  const keys = new Set()
  for (const m of text.matchAll(/\b(?:localStorage|sessionStorage)\.(?:getItem|setItem|removeItem)\(\s*([^),]+)/g)) {
    const arg = m[1].trim()
    const lit = /^['"`]([^'"`]+)['"`]$/.exec(arg)
    if (lit) { keys.add(lit[1]); continue }
    /* 键来自主机回执的（清空插件数据后照回执删浏览器的键）是数据驱动：主机地图登记了什么就删什么，主机侧另有测试兜底 */
    if (new RegExp(String.raw`for \(const ${arg} of [^\n]*\.client\b\)`).test(text)) continue
    const def = new RegExp(`(?:const|let|var)\\s+${arg}\\s*=\\s*['"\`]([^'"\"]+)['"\`]`).exec(text)
    assert.ok(def, `认不出存储键表达式：${arg}（换成字面量或在测试里补解析）`)
    keys.add(def[1])
  }
  const known = new Set([...CLIENT_STORAGE.map((c) => c.key), ...CLIENT_SESSION_KEYS])
  for (const k of keys) assert.ok(known.has(k), `客户端往浏览器存储写了「${k}」，但地图上没登记`)
  for (const k of known) assert.ok(keys.has(k), `地图登记了「${k}」，客户端源码里却找不到（改名了要同步地图）`)
  assert.ok(keys.size >= 3, `扫描器失效：只扫到 ${[...keys]}`)
  assert.ok(!/\bindexedDB\s*\.\s*open\s*\(/.test(text), '客户端用了 IndexedDB：必须登记进地图并写清理')
  assert.ok(!/\bcaches\s*\.\s*open\s*\(/.test(text), '客户端用了 CacheStorage：必须登记进地图并写清理')
})

/* ================= 二、看一眼 ================= */

await test('inspect：每类的大小和文件数按固定顺序列出，要清的浏览器键带在回执里；不认识的和刻意不动的分开列', async (t) => {
  const e = await build(t)
  const empty = await createDataMap(e.stores()).inspect()
  assert.equal(empty.dataDir, e.dataDir)
  assert.ok(Number.isFinite(empty.freeBytes) && empty.freeBytes > 0)
  assert.equal(empty.busy, false)
  assert.deepEqual(empty.categories.map((c) => c.id), [...CATEGORIES])
  assert.deepEqual(empty.other, [])
  assert.deepEqual(empty.kept, [])
  await seed(e)
  await put(join(e.dataDir, '别的程序留下的.bin'), 'xx')
  await put(join(e.dataDir, 'likes.json.bak'), '{}')
  const view = await createDataMap(e.stores()).inspect()
  const by = Object.fromEntries(view.categories.map((c) => [c.id, c]))
  for (const id of CATEGORIES) assert.ok(by[id].bytes > 0 && by[id].files > 0, `${id} 放了东西，大小却还是 ${by[id].bytes}`)
  for (const id of CATEGORIES) assert.equal(typeof by[id].label, 'string')
  assert.equal(by.lyrics.files, 3)
  assert.equal(by.lyrics.bytes, 2 + 2 + 2, 'lyrics：l.json + web/w.json + feedback.jsonl')
  assert.equal(by.reco.files, 3, 'reco：reco-history + reco-state + cache/reco/sections')
  assert.equal(by.logs.files, 2, 'logs：music-<日期>.jsonl + client-report.log')
  assert.equal(by.accounts.files, 6, 'accounts：accounts.json + qishui-device + liked-sync + apple-music 三样')
  assert.equal(by.trash.files, 2, 'trash：文件 + .info.json')
  assert.ok(by.cache.files >= 8, `cache：曲库缓存 + playback + resume + 自检标记 + 三个 cache/ 子目录 + tmp（实际 ${by.cache.files}）`)
  assert.deepEqual(view.other, [{ path: '别的程序留下的.bin', bytes: 2 }])
  assert.deepEqual(view.kept.map((k) => k.path), ['likes.json.bak'])
  assert.deepEqual([...view.client], ['dsh-music.prefs', 'dsh-music.loudness'], '浏览器那头要跟着清的键')
  assert.deepEqual(createDataMap(e.stores()).CLIENT_STORAGE.map((c) => c.key), [...view.client])
  for (const key of ['library-cache.json', 'playback.json', 'ingest-resume.json', 'SELF_CHECK_NOW', 'cache/covers/x.img', 'tmp/download-old/part']) {
    assert.equal(await exists(join(e.dataDir, key)), true, `夹具：${key} 应该在`)
  }
})

/* ================= 三、逐类清 ================= */

await test('清「我喜欢」：文件和 .bak 一起走；内存里的 ♥ / 👎 / 取消喜欢名单跟着丢；别类不动', async (t) => {
  const e = await build(t)
  const [a, b] = e.ids
  await e.settings.set({ autoRescan: false })
  await e.likes.set({ trackId: a, liked: true })
  await e.likes.setDislike({ trackId: b, disliked: true })
  await e.likes.set({ artist: '丙', title: '三', liked: true }) // 不在曲库里的歌也能 ♥（只是不下载）
  await e.likes.set({ artist: '丙', title: '三', liked: false })
  assert.equal((await e.likes.list()).total, 1)
  assert.equal((await e.likes.listDislikes()).total, 1)
  assert.equal((await e.likes.listRemoved()).total, 1)
  assert.equal(await exists(join(e.dataDir, 'likes.json.bak')), true, '夹具：多次写过，.bak 在')
  const r = await createDataMap(e.stores()).clear('likes')
  assert.equal(r.cleared, 'likes')
  assert.deepEqual([...r.categories], ['likes'])
  assert.deepEqual([...r.client], [])
  assert.deepEqual([...r.skipped], [])
  assert.equal(r.rescanning, false)
  assert.ok(r.removed.some((x) => x.path === 'likes.json' && x.bytes > 0), '回执里有文件和大小')
  assert.ok(r.removed.some((x) => x.path === 'likes.json.bak'), '.bak 跟着走')
  assert.equal(await exists(join(e.dataDir, 'likes.json')), false)
  assert.equal(await exists(join(e.dataDir, 'likes.json.bak')), false)
  assert.equal((await e.likes.list()).total, 0)
  assert.equal((await e.likes.listDislikes()).total, 0)
  assert.equal((await e.likes.listRemoved()).total, 0)
  /* 内存副本确实丢了：取消一个（已经不存在的）♥ 不会进「取消喜欢名单」；重新点 ♥ 是干净的一条 */
  await e.likes.set({ trackId: a, liked: false })
  assert.equal((await e.likes.listRemoved()).total, 0)
  await e.likes.set({ trackId: a, liked: true })
  assert.equal((await e.likes.list()).total, 1)
  assert.equal(await exists(join(e.dataDir, 'likes.json')), true)
  assert.equal(await exists(join(e.dataDir, 'likes.json.bak')), false)
  assert.deepEqual(await e.settings.get(), { autoRescan: false, updateCheck: true }, '别类不动')
})

await test('清「歌单」：文件没了、内存里的歌单和自增序号跟着丢，之后新建照常', async (t) => {
  const e = await build(t)
  const [a] = e.ids
  await e.playlists.create({ title: '歌单一', items: [{ trackId: a, artist: '甲', title: '一' }] })
  await e.playlists.create({ title: '歌单二' })
  assert.equal((await e.playlists.list()).length, 2)
  const r = await createDataMap(e.stores()).clear('playlists')
  assert.deepEqual([r.cleared, r.removed.map((x) => x.path).sort()], ['playlists', ['playlists.json', 'playlists.json.bak']])
  assert.equal(await exists(join(e.dataDir, 'playlists.json')), false)
  assert.deepEqual(await e.playlists.list(), [])
  const made = await e.playlists.create({ title: '清完新建' })
  assert.ok(made?.id, '新建照常')
  assert.equal((await e.playlists.list()).map((p) => p.title).join(), '清完新建')
})

await test('清「播放与下载记录」：播放时间线、声音琥珀和下载批次记录都走（内存 forget() 也调用）', async (t) => {
  const e = await build(t)
  const [a] = e.ids
  await e.history.append({ trackId: a, completion: 1 })
  await e.amber.add({ trackId: a, title: '一', artist: '甲', lyric: '测试句子' })
  await put(join(e.dataDir, 'downloads.json'), '{"runs":[]}')
  assert.equal((await e.history.stats()).totalPlays, 1)
  assert.equal((await e.amber.list()).total, 1)
  const r = await createDataMap(e.stores()).clear('history')
  assert.deepEqual([r.cleared, r.removed.map((x) => x.path).sort()], ['history', ['amber.json', 'downloads.json', 'history.jsonl']])
  assert.equal((await e.history.stats()).totalPlays, 0)
  assert.equal((await e.amber.list()).total, 0)
  assert.equal(await exists(join(e.dataDir, 'downloads.json')), false)
})

await test('清「推荐页」：看过的记录、状态、抓下来的榜单与平台推荐缓存一起走（内存 forget() 也调用）；歌手资料缓存属于「缓存」，不动', async (t) => {
  const e = await build(t)
  await seed(e)
  let forgot = 0
  let fetched = 0
  const platformReco = createPlatformReco({
    accounts: e.accounts,
    storage: e.storage,
    providers: {
      netease: {
        dailySongs: async () => { fetched++; return [{ platformId: '1', title: '曲', artist: '歌', album: '', durationMs: 1000, coverUrl: null, reason: null }] },
        recommendedPlaylists: async () => [],
      },
    },
    logger: quiet,
  })
  const origForget = platformReco.forget.bind(platformReco)
  platformReco.forget = () => { forgot++; return origForget() }
  await platformReco.get('netease')
  await platformReco.flush()
  assert.equal(fetched, 1)
  assert.equal(await exists(join(e.dataDir, 'cache', 'reco', 'platforms.json')), true)
  const r = await createDataMap(e.stores({ platformReco })).clear('reco')
  assert.deepEqual([r.cleared, r.removed.map((x) => x.path).sort()], ['reco', ['cache/reco/platforms.json', 'cache/reco/sections.json', 'reco-history.json', 'reco-state.json']])
  assert.equal(forgot, 1, '清 reco 时应调 platformReco.forget()')
  assert.equal(await exists(join(e.dataDir, 'cache', 'reco')), false)
  assert.equal(await exists(join(e.dataDir, 'cache', 'artists', 'x.json')), true)
  /* 清完后再取：内存副本确实丢了，重新拉一次 */
  await platformReco.get('netease')
  assert.equal(fetched, 2)
  /* 清 accounts 也会调用 platformReco.forget() */
  await createDataMap(e.stores({ platformReco })).clear('accounts')
  assert.equal(forgot, 2, '清 accounts 时也应调 platformReco.forget()')
})

await test('清「偏好」：主机设置回默认并喊一次监听器，上次查版本的结果丢掉；回执里带要清的浏览器键', async (t) => {
  const e = await build(t)
  const seen = []
  e.settings.onChange((v) => seen.push(v))
  await e.settings.set({ autoRescan: false, updateCheck: false })
  assert.deepEqual(seen.at(-1), { autoRescan: false, updateCheck: false })
  await put(join(e.dataDir, 'update-check.json'), JSON.stringify({ v: 1, at: 1, ok: true, latest: '9.9.9' }))
  await e.updateCheck.load()
  assert.equal(e.updateCheck.status().loaded, true, '夹具：上次查版本的结果读进来了')
  const r = await createDataMap(e.stores()).clear('settings')
  assert.deepEqual([r.cleared, [...r.client]], ['settings', ['dsh-music.prefs']])
  assert.equal(await exists(join(e.dataDir, 'settings.json')), false)
  assert.equal(await exists(join(e.dataDir, 'update-check.json')), false)
  assert.deepEqual(await e.settings.get(), { autoRescan: true, updateCheck: true })
  assert.deepEqual(seen.at(-1), { autoRescan: true, updateCheck: true }, '监听器被告知「回默认了」')
  assert.equal(seen.length, 2)
  assert.equal(e.updateCheck.status().loaded, false, '内存里的旧结果也丢了')
  assert.equal((await e.likes.list()).total, 0, '别类不动（♥ 本来就空）')
  assert.equal(await exists(join(e.dataDir, 'library-cache.json')), true)
})

await test('清「缓存」：曲库索引丢掉后自动重扫重建；上次播到哪、续跑清单、自检标记、各缓存目录、陈旧 tmp 都走；歌词和推荐页归各自类别不动', async (t) => {
  const e = await build(t)
  await seed(e)
  const cached = JSON.parse(await readFile(join(e.dataDir, 'library-cache.json'), 'utf8'))
  assert.ok(Object.keys(cached.entries).length === 2, '夹具：曲库缓存里有两条')
  assert.equal(e.library.getRecord(e.ids[0])?.id, e.ids[0])
  const r = await createDataMap(e.stores()).clear('cache')
  assert.equal(r.cleared, 'cache')
  assert.deepEqual([...r.client], ['dsh-music.loudness'])
  assert.equal(r.rescanning, true, '回执说明「正在重扫」')
  for (const key of ['playback.json', 'ingest-resume.json', 'SELF_CHECK_NOW', 'cache/artists', 'cache/covers', 'cache/preview', 'cache/verifications', 'verifications', 'tmp/download-old']) {
    assert.equal(await exists(join(e.dataDir, key)), false, `${key} 应该被清掉`)
  }
  assert.equal(await exists(join(e.dataDir, 'tmp')), true, 'tmp 目录本身留着')
  assert.equal(await exists(join(e.dataDir, 'cache', 'lyrics', 'l.json')), true, '歌词归「歌词」类')
  assert.equal(await exists(join(e.dataDir, 'cache', 'reco', 'sections.json')), true, '推荐页归「推荐页」类')
  assert.equal(e.playback.get().queue.length, 0, '内存里的队列也丢了')
  assert.equal(e.library.getRecord(e.ids[0]), undefined, '内存里的曲库索引丢了')
  assert.ok(await waitUntil(() => exists(join(e.dataDir, 'library-cache.json'))), '曲库缓存被重扫重建')
  assert.equal(e.library.snapshot().tracks.length, 2)
  assert.equal(e.library.getRecord(e.ids[0])?.id, e.ids[0])
  assert.equal(Object.keys(JSON.parse(await readFile(join(e.dataDir, 'library-cache.json'), 'utf8')).entries).length, 2, '重建的缓存里有当前两条')
})

await test('清「缓存」时在用的 tmp 目录跳过并写进回执（第二道防线），陈旧的照删', async (t) => {
  const e = await build(t)
  const live = join(e.dataDir, 'tmp', 'download-live')
  await put(join(live, 'part'), 'x')
  await put(join(e.dataDir, 'tmp', 'download-old', 'part'), 'x')
  const map = createDataMap(e.stores({
    download: { isRunning: () => false, tmpInUse: () => [{ path: live, what: '下载' }] },
  }))
  const r = await map.clear('cache')
  assert.deepEqual(r.skipped, [{ path: 'tmp/download-live', reason: '下载进行中' }])
  assert.equal(await exists(join(live, 'part')), true)
  assert.equal(await exists(join(e.dataDir, 'tmp', 'download-old')), false)
})

await test('清「歌词」：歌词缓存连同线上歌词和歌词反馈整个目录走；别的缓存不动', async (t) => {
  const e = await build(t)
  await seed(e)
  const r = await createDataMap(e.stores()).clear('lyrics')
  assert.deepEqual([r.cleared, r.removed.map((x) => x.path).sort()], ['lyrics', ['cache/lyrics/feedback.jsonl', 'cache/lyrics/l.json', 'cache/lyrics/web/w.json']])
  assert.equal(await exists(join(e.dataDir, 'cache', 'lyrics')), false)
  assert.equal(await exists(join(e.dataDir, 'cache', 'artists', 'x.json')), true)
})

await test('清「回收站」：彻底删除，目录留着，之后还能往里挪', async (t) => {
  const e = await build(t)
  await seed(e)
  assert.equal((await e.trash.list()).length, 1)
  const r = await createDataMap(e.stores()).clear('trash')
  assert.equal(r.cleared, 'trash')
  assert.equal(r.removed.length, 2, '文件 + .info.json')
  assert.deepEqual(await e.trash.list(), [])
  assert.equal(await exists(join(e.dataDir, 'trash')), true, '目录留着')
  assert.deepEqual(await names(join(e.dataDir, 'trash')), [])
  const again = join(e.tmp, '又一首.mp3')
  await writeFile(again, 'x')
  await e.trash.moveIn(again)
  assert.equal((await e.trash.list()).length, 1)
})

await test('清「诊断日志」：等排队的写入落盘再清，目录留着；上限计数归零，之后还能继续写', async (t) => {
  const e = await build(t)
  await seed(e)
  const logsDir = join(e.dataDir, 'logs')
  const small = createDiagnostics({ dir: logsDir, maxBytes: 300 })
  small.warn('a'.repeat(200))
  small.warn('b'.repeat(200))
  small.warn('这条因为超了上限被丢掉')
  await small.flush()
  const cappedText = (await Promise.all((await names(logsDir)).filter((n) => n.startsWith('music-')).map((n) => readFile(join(logsDir, n), 'utf8')))).join('')
  assert.ok(cappedText.includes('上限'), '夹具：先写到超上限')
  const r = await createDataMap(e.stores({ diagnostics: small })).clear('logs')
  assert.equal(r.cleared, 'logs')
  assert.equal(await exists(join(e.dataDir, 'client-report.log')), false)
  assert.deepEqual(await names(logsDir), [], '目录里的都走了')
  assert.equal(await exists(logsDir), true, '目录留着')
  small.warn('清完以后继续写')
  await small.flush()
  const after = (await names(logsDir)).filter((n) => n.startsWith('music-'))
  assert.equal(after.length, 1, '新的一天从头记')
  assert.ok((await readFile(join(logsDir, after[0]), 'utf8')).includes('清完以后继续写'), '超过过上限的计数归零，不再吞日志')
})

await test('清「登录与账号」：登录凭据、汽水设备状态、我喜欢同步差分、Apple Music 快照都走；内存里的账号和同步状态跟着丢，♥ 不动', async (t) => {
  const e = await build(t)
  await seed(e)
  assert.equal((await e.accounts.summary()).netease?.uid, 'u1')
  assert.equal((await e.likedSync.status()).providers.netease.knownCount, 1)
  assert.ok((await e.appleSync.status()).favorites.lastSyncAt > 0, '夹具：上次同步时间读进来了')
  assert.equal((await e.appleSync.status()).playlists.count, 1)
  const hearts = (await e.likes.list()).total
  assert.equal(hearts, 1)
  const r = await createDataMap(e.stores()).clear('accounts')
  assert.equal(r.cleared, 'accounts')
  for (const key of ['accounts.json', 'qishui-device.json', 'liked-sync.json', 'apple-music']) {
    assert.equal(await exists(join(e.dataDir, key)), false, `${key} 应该被清掉`)
  }
  assert.deepEqual(await e.accounts.summary(), { netease: null, qq: null, qishui: null })
  assert.equal(await e.accounts.get('netease'), null)
  const ls = (await e.likedSync.status()).providers.netease
  assert.equal(ls.connected, false)
  assert.equal(ls.knownCount, 0, '内存里的差分状态丢了')
  assert.equal(ls.lastSyncAt, null)
  const ap = await e.appleSync.status()
  assert.equal(ap.favorites.lastSyncAt, null, '内存里的快照状态丢了')
  assert.equal(ap.playlists.count, 0)
  assert.equal((await e.likes.list()).total, hearts, '♥ 是用户的数据，清账号不动它')
  assert.equal(e.appleSync.createSession({ kind: 'favorites', origin: 'http://127.0.0.1:1' }).session.length, 32, '同步模块没被打坏，还能重新发起导入')
})

await test('清「首启设置」：设置和 starter 进度都走；首启时挂上去的自选音乐目录从曲库摘掉（摘了就重扫一次），内置目录不受影响', async (t) => {
  const e = await build(t)
  /* starter 先真跑一轮：夹具的目录是空的，一首都没成，但进度落了盘 */
  assert.equal(e.starter.provision(), true)
  assert.ok(await waitUntil(async () => (await exists(join(e.dataDir, 'starter.json'))) && !e.starter.isRunning()), 'starter 跑完并落了进度')
  assert.equal((await e.starter.state()).status, 'failed')
  const done = await e.onboarding.complete({ libraryPath: e.extra, prefs: {} })
  assert.equal(done?.state?.mode, 'custom', `夹具：首启选了自选目录（${done?.error}）`)
  const chosen = done.state.libraryPath
  assert.equal(e.library.snapshot().tracks.length, 3, '自选目录里的歌进了曲库')
  const r = await createDataMap(e.stores()).clear('onboarding')
  assert.equal(r.cleared, 'onboarding')
  assert.equal(r.removedDirectory, chosen, '回执说明摘掉了哪个目录（onboarding 记的 realpath）')
  assert.equal(await exists(join(e.dataDir, 'onboarding.json')), false)
  assert.equal(await exists(join(e.dataDir, 'starter.json')), false)
  assert.equal((await e.starter.state()).status, 'idle', 'starter 回到没跑过')
  assert.equal(e.library.directories.some((d) => d.source === 'custom'), false, '自选目录摘掉了')
  assert.equal(e.library.directories.some((d) => d.path === e.music), true, '内置的测试目录还在')
  assert.ok(await waitUntil(() => e.library.snapshot().tracks.length === 2), '摘掉目录后重扫，只剩内置目录的两条')
  const fresh = await e.onboarding.state()
  assert.equal(fresh.libraryPath, null, '回到「还没选过」')
  /* 老用户曲库里有歌 → 欢迎页自动算完成，这是 onboarding 本来的规矩，不是地图的 */
  assert.equal(fresh.completed, true)
})

await test('清「全部」：每条登记的路径都走，浏览器两个键都要清；数据目录只剩空壳目录 + 重建的曲库缓存，音乐文件一个不少', async (t) => {
  const e = await build(t)
  await seed(e)
  await e.onboarding.complete({ libraryPath: e.extra })
  await waitUntil(() => !e.starter.isRunning())
  const map = createDataMap(e.stores())
  const before = await map.inspect()
  for (const c of before.categories) assert.ok(c.bytes > 0, `夹具：${c.id} 该有东西`)
  const r = await map.clear('all')
  assert.equal(r.cleared, 'all')
  assert.deepEqual([...r.categories], [...CATEGORIES])
  assert.deepEqual([...r.client], ['dsh-music.prefs', 'dsh-music.loudness'])
  assert.ok(await waitUntil(() => exists(join(e.dataDir, 'library-cache.json'))), '曲库缓存重建')
  await waitUntil(async () => !(await names(e.dataDir)).some((n) => n.includes('.tmp-')), '重扫的写都落定了')
  const left = (await names(e.dataDir)).sort()
  for (const name of left) assert.ok(['cache', 'library-cache.json', 'logs', 'tmp', 'trash'].includes(name), `数据目录里还留着 ${name}`)
  assert.equal(await exists(join(e.dataDir, 'apple-music')), false)
  assert.equal(await exists(join(e.dataDir, 'verifications')), false)
  assert.deepEqual(await names(join(e.dataDir, 'cache')), [], 'cache/ 空壳（各模块用到时自己建）')
  assert.deepEqual(await names(join(e.dataDir, 'logs')), [])
  assert.deepEqual(await names(join(e.dataDir, 'tmp')), [])
  const after = await map.inspect()
  assert.deepEqual(after.other, [], '不认识的东西也一并清掉')
  assert.deepEqual(after.kept, [])
  assert.equal(after.categories.find((c) => c.id === 'cache').bytes > 0, true, '只剩重建的曲库缓存')
  for (const c of after.categories) if (c.id !== 'cache') assert.equal(c.bytes, 0, `${c.id} 应该空了`)
  assert.equal((await e.likes.list()).total, 0)
  assert.deepEqual(await e.playlists.list(), [])
  assert.equal((await e.history.stats()).totalPlays, 0)
  assert.deepEqual(await e.settings.get(), { autoRescan: true, updateCheck: true })
  assert.deepEqual(await e.accounts.summary(), { netease: null, qq: null, qishui: null })
  assert.equal((await e.likedSync.status()).providers.netease.lastSyncAt, null)
  assert.equal((await e.appleSync.status()).favorites.lastSyncAt, null)
  assert.equal(e.playback.get().queue.length, 0)
  assert.equal((await e.starter.state()).status, 'idle', 'starter 回到没跑过')
  assert.equal(await exists(join(e.dataDir, 'onboarding.json')), false)
  assert.deepEqual(await e.trash.list(), [])
  assert.equal(e.library.directories.some((d) => d.source === 'custom'), false)
  assert.ok(await waitUntil(() => e.library.snapshot().tracks.length === 2))
  assert.deepEqual((await names(e.music)).sort(), ['乙 - 二.mp3', '甲 - 一.mp3'], '音乐文件一个不少')
  assert.deepEqual((await names(e.extra)).sort(), ['丙 - 三.mp3'])
})

await test('回执：不存在的文件不算；数据目录之外一个字节不碰', async (t) => {
  const e = await build(t)
  const r = await createDataMap(e.stores()).clear('reco')
  assert.deepEqual(r.removed, [])
  await put(join(e.dataDir, 'reco-state.json'), '{}')
  const r2 = await createDataMap(e.stores()).clear('reco')
  assert.deepEqual(r2.removed, [{ path: 'reco-state.json', bytes: 2 }])
  assert.deepEqual((await names(e.music)).sort(), ['乙 - 二.mp3', '甲 - 一.mp3'])
})

await test('刻意不动的：.lock 和写到一半的 .tmp-* 不删，inspect 里说明为什么；.bak 跟主文件走', async (t) => {
  const e = await build(t)
  await put(join(e.dataDir, 'cache', 'x.lock'))
  await put(join(e.dataDir, 'library-cache.json.tmp-4321-1700000000000'), '半截')
  const map = createDataMap(e.stores())
  const view = await map.inspect()
  const kept = Object.fromEntries(view.kept.map((k) => [k.path, k.why]))
  assert.ok(kept['cache/x.lock'] && kept['library-cache.json.tmp-4321-1700000000000'])
  await map.clear('cache')
  assert.equal(await exists(join(e.dataDir, 'cache', 'x.lock')), true)
  assert.equal(await exists(join(e.dataDir, 'library-cache.json.tmp-4321-1700000000000')), true)
  /* .bak：主文件在 → 留给原子写兜底；主文件所在的类别清了 → 一起走 */
  await put(join(e.dataDir, 'playlists.json'), '{"playlists":[]}')
  await put(join(e.dataDir, 'playlists.json.bak'), '{"playlists":[]}')
  await map.clear('cache')
  assert.equal(await exists(join(e.dataDir, 'playlists.json.bak')), true)
  await map.clear('playlists')
  assert.equal(await exists(join(e.dataDir, 'playlists.json.bak')), false)
})

await test('自己写到一半的临时文件不算残留：有写在途时地图不列它、大小也不算；写完了（文件还在）才当成残留', async (t) => {
  const e = await build(t)
  const likesFile = join(e.dataDir, 'likes.json')
  const body = '{"v":2,"items":{},"dislikes":{},"removed":{}}'
  const half = '半截'
  await put(likesFile, body)
  await put(`${likesFile}.tmp-4321-1700000000000`, half)
  const inFlight = { ...e.storage, writing: (f) => f === likesFile }
  const view = await createDataMap(e.stores({ storage: inFlight })).inspect()
  assert.deepEqual(view.kept, [], '在途的写这一拍就没了，不当成「不动的文件」列出来')
  assert.equal(view.categories.find((c) => c.id === 'likes').bytes, Buffer.byteLength(body))
  const settledView = await createDataMap(e.stores()).inspect() // 真 storage：没有写在途 = 上次没写完留下的
  assert.deepEqual(settledView.kept.map((k) => k.path), ['likes.json.tmp-4321-1700000000000'])
  assert.equal(settledView.categories.find((c) => c.id === 'likes').bytes, Buffer.byteLength(body) + Buffer.byteLength(half))
  await createDataMap(e.stores({ storage: inFlight })).clear('likes')
  assert.equal(await exists(likesFile), false)
  assert.equal(await exists(`${likesFile}.tmp-4321-1700000000000`), true, '临时文件照样不动（那个写还在路上）')
})

await test('删文件前先等这一条在途的写落定（不然删完又被写回来）；别条文件的不等', async (t) => {
  const e = await build(t)
  await put(join(e.dataDir, 'likes.json'), '{}')
  await put(join(e.dataDir, 'reco-state.json'), '{}')
  const gate = { open: false }
  gate.promise = new Promise((r) => { gate.resolve = r })
  const likesFile = join(e.dataDir, 'likes.json')
  let asked = 0
  const slow = {
    ...e.storage,
    settled: async (f) => {
      if (f !== likesFile) return e.storage.settled(f)
      asked++
      if (!gate.open) await gate.promise
      return e.storage.settled(f)
    },
  }
  let done = false
  const pending = createDataMap(e.stores({ storage: slow })).clear('all').then((r) => { done = true; return r })
  await tick(60)
  assert.equal(asked, 1, '清到 likes.json 时停下来等它')
  assert.equal(done, false, '在途的写没落定，这一次清不下去')
  assert.equal(await exists(likesFile), true)
  gate.open = true
  gate.resolve()
  const r = await pending
  assert.equal(r.cleared, 'all')
  assert.equal(await exists(likesFile), false)
  assert.equal(await exists(join(e.dataDir, 'reco-state.json')), false)
})

/* ================= 四、在用的不动 ================= */

await test('下载在跑 → 清任何一类都拒绝（409 BUSY，说明谁在忙），一个文件不动；跑完就能清', async (t) => {
  const e = await build(t)
  const [a] = e.ids
  await e.likes.set({ trackId: a, liked: true })
  const gate = { open: false }
  gate.promise = new Promise((r) => { gate.resolve = r })
  e.download.core.processItem = async () => { if (!gate.open) await gate.promise; return { status: 'ok', note: null, file: null } }
  e.download.enqueue([{ artist: '甲', title: '一', verification: V, key: 'kA' }])
  assert.ok(await waitUntil(() => e.download.isRunning() && e.download.tmpInUse().length === 1), '下载任务起了，工作目录在用')
  assert.match(e.download.tmpInUse()[0].path, /tmp[/\\]download-/)
  const map = createDataMap(e.stores())
  assert.equal((await map.inspect()).busy, true)
  await assert.rejects(map.clear('likes'), (err) => err.status === 409 && err.code === 'BUSY' && err.busy.some((b) => /下载/.test(b.label)))
  await assert.rejects(map.clear('all'), (err) => err.status === 409)
  assert.equal(await exists(join(e.dataDir, 'likes.json')), true, '一个文件不动')
  gate.open = true
  gate.resolve()
  assert.ok(await waitUntil(() => !e.download.isRunning()))
  assert.deepEqual(e.download.tmpInUse(), [])
  const r = await map.clear('likes')
  assert.equal(r.cleared, 'likes')
})

await test('首启曲在核实 → 409；跑完以后工作目录自己清掉，不留在 tmp 里', async (t) => {
  const gate = { open: false }
  gate.promise = new Promise((r) => { gate.resolve = r })
  const e = await build(t, {
    starterCatalog: [{ id: 't1', artist: '甲', title: '试听曲' }],
    starterVerify: async () => { if (!gate.open) await gate.promise; return { ok: false, error: '测试：不放行' } },
  })
  assert.equal(e.starter.provision(), true)
  assert.ok(await waitUntil(() => e.starter.isRunning() && e.starter.tmpInUse().length === 1), 'starter 在跑，工作目录在用')
  assert.match(e.starter.tmpInUse()[0].path, /tmp[/\\]starter-/)
  const map = createDataMap(e.stores())
  await assert.rejects(map.clear('cache'), (err) => err.status === 409 && err.code === 'BUSY' && err.busy.some((b) => /首启曲/.test(b.label)))
  gate.open = true
  gate.resolve()
  assert.ok(await waitUntil(() => !e.starter.isRunning()))
  assert.deepEqual(e.starter.tmpInUse(), [])
  assert.ok(!(await names(join(e.dataDir, 'tmp'))).some((n) => n.startsWith('starter-')), '工作目录清掉了（从前建了从不删）')
})

await test('「我喜欢」同步在跑 → 409；同步结束就能清', async (t) => {
  const gate = { open: false }
  gate.promise = new Promise((r) => { gate.resolve = r })
  const e = await build(t, {
    likedProviders: {
      netease: {
        likedTracks: async () => {
          if (!gate.open) await gate.promise
          return { playlist: { id: 'pl', name: '我喜欢的音乐', trackCount: 0 }, tracks: [], unavailable: 0 }
        },
      },
    },
  })
  await e.accounts.set('netease', { uid: 'u1', nickname: '小杨', cookie: 'x' })
  assert.equal(e.likedSync.isBusy(), false)
  const running = e.likedSync.sync('netease')
  assert.ok(await waitUntil(() => e.likedSync.isBusy()), '同步在跑')
  const map = createDataMap(e.stores())
  await assert.rejects(map.clear('accounts'), (err) => err.status === 409 && err.busy.some((b) => /同步/.test(b.label)))
  gate.open = true
  gate.resolve()
  await running
  assert.equal(e.likedSync.isBusy(), false)
  assert.equal((await map.clear('accounts')).cleared, 'accounts')
})

await test('Apple Music 导出文件在去抖 / 处理中 → 409；空下来就能清', async (t) => {
  const e = await build(t)
  const dl = join(e.tmp, 'Downloads')
  const gate = { open: false }
  gate.promise = new Promise((r) => { gate.resolve = r })
  let runs = 0
  /* 监视器只用到 appleSync 的这三个面；导入卡在闸门上 = 「处理中」 */
  const appleSync = {
    setAutoImport() {},
    exportToken: () => 'tok',
    run: async () => { runs++; if (!gate.open) await gate.promise },
  }
  await put(join(dl, 'apple-music-2026-12-11.dsh-music.json'), JSON.stringify({ format: 'dsh-music-apple-music', token: 'tok' }))
  const watcher = createAppleImportWatcher({ appleSync, storage: e.storage, logger: quiet, dir: dl, settleMs: 80 })
  t.after(() => watcher.dispose())
  assert.equal(watcher.isBusy(), false)
  assert.ok(await waitUntil(() => watcher.isBusy()), '一开始就扫到导出文件、去抖定时器挂着 = 在用')
  const map = createDataMap(e.stores({ appleWatcher: watcher }))
  await assert.rejects(map.clear('accounts'), (err) => err.status === 409 && err.busy.some((b) => /Apple Music/.test(b.label)))
  assert.ok(await waitUntil(() => runs === 1), '去抖结束，开始处理')
  watcher.dispose() // 监视器停了，手上这个文件还得处理完
  assert.equal(watcher.isBusy(), true, '处理中仍然算在用')
  await assert.rejects(map.clear('accounts'), (err) => err.status === 409)
  gate.open = true
  gate.resolve()
  assert.ok(await waitUntil(() => !watcher.isBusy()), '处理完就不忙了')
  assert.equal((await map.clear('accounts')).cleared, 'accounts')
})

await test('空闲的时候每个模块都说不忙；试听 / Apple Music 同步在跑也算忙（管线自己报，不靠猜）', async (t) => {
  const e = await build(t)
  for (const [name, s] of Object.entries({ download: e.download, preview: e.preview, starter: e.starter, likedSync: e.likedSync, appleSync: e.appleSync })) {
    assert.equal(typeof s.isBusy === 'function' || typeof s.isRunning === 'function', true, `${name} 得能回答「忙不忙」`)
    assert.equal(s.isBusy ? s.isBusy() : s.isRunning(), false, `${name} 空闲时不忙`)
  }
  assert.deepEqual(e.preview.tmpInUse(), [])
  const map = createDataMap(e.stores({
    preview: { isRunning: () => true, tmpInUse: () => [] },
    appleSync: { isBusy: () => true },
  }))
  await assert.rejects(map.clear('cache'), (err) => err.status === 409 && err.busy.some((b) => /试听/.test(b.label)) && err.busy.some((b) => /Apple Music/.test(b.label)))
  const map2 = createDataMap(e.stores({ appleWatcher: { isBusy: () => true } }))
  await assert.rejects(map2.clear('cache'), (err) => err.status === 409 && err.busy.some((b) => /Apple Music/.test(b.label)))
})

/* ================= 五、路由 ================= */

await test('路由：GET 看地图、POST 清一类；类别不认识 / 体不是 JSON → 400，别的动词 → 405，表单提交 → 415，外站来源 → 403，忙 → 409', async (t) => {
  const e = await build(t)
  const [a] = e.ids
  await e.likes.set({ trackId: a, liked: true })
  await put(join(e.dataDir, 'playlists.json'), '{"playlists":[]}')
  const routes = new Map()
  const webServer = { register(route) { routes.set(route.path, route.handler); return () => {} } }
  const disposers = registerDataMapRoutes(webServer, { dataMap: createDataMap(e.stores()), logger: quiet })
  assert.equal(disposers.length, 2)
  assert.deepEqual(registerDataMapRoutes(webServer, {}), [], '没接地图就不注册')
  const call = async (path, { method = 'GET', body, origin, type = 'application/json' } = {}) => {
    const res = fakeRes()
    await routes.get(path)(fakeReq(method, { body, origin, type }), res)
    return { status: res.status, body: res.body ? JSON.parse(res.body) : null }
  }
  const view = await call('/dsh-music/api/data')
  assert.equal(view.status, 200)
  assert.deepEqual(view.body.categories.map((c) => c.id), [...CATEGORIES])
  assert.equal(view.body.busy, false)
  assert.equal((await call('/dsh-music/api/data', { method: 'POST', body: '{}' })).status, 405)
  assert.equal((await call('/dsh-music/api/data/clear')).status, 405)
  for (const origin of [undefined, 'null', 'file://', 'http://127.0.0.1:53079']) {
    const ok = await call('/dsh-music/api/data/clear', { method: 'POST', body: JSON.stringify({ category: 'likes' }), origin })
    assert.equal(ok.status, 200, `来源 ${origin} 应该放行：${JSON.stringify(ok.body)}`)
    assert.equal(ok.body.cleared, 'likes')
    assert.deepEqual([...ok.body.client], [])
    await e.likes.set({ trackId: a, liked: true })
  }
  for (const body of [JSON.stringify({ category: 'nope' }), '{}', '不是 JSON', JSON.stringify({ category: ['likes'] }), JSON.stringify({ category: null })]) {
    const r = await call('/dsh-music/api/data/clear', { method: 'POST', body })
    assert.equal(r.status, 400, `体 ${body} 应该 400`)
    assert.equal(typeof r.body.error, 'string')
  }
  assert.equal((await call('/dsh-music/api/data/clear', { method: 'POST', body: 'category=all', type: 'text/plain' })).status, 415, '别站的表单能直接提交，必须挡住')
  const evil = await call('/dsh-music/api/data/clear', { method: 'POST', body: JSON.stringify({ category: 'all' }), origin: 'https://evil.example' })
  assert.equal(evil.status, 403)
  assert.equal(await exists(join(e.dataDir, 'playlists.json')), true, '外站来源没清到东西')
  assert.equal(await exists(join(e.dataDir, 'library-cache.json')), true)
  assert.equal(typeof evil.body.error, 'string')
  const busy = new Map()
  registerDataMapRoutes({ register(route) { busy.set(route.path, route.handler); return () => {} } }, {
    dataMap: createDataMap(e.stores({ download: { isRunning: () => true, tmpInUse: () => [] } })),
  })
  const res = fakeRes()
  await busy.get('/dsh-music/api/data/clear')(fakeReq('POST', { body: JSON.stringify({ category: 'all' }) }), res)
  assert.equal(res.status, 409)
  assert.ok(Array.isArray(JSON.parse(res.body).busy) && JSON.parse(res.body).busy.length === 1)
})

/* 客户端设置页那一节用自己的说法（zh / en 字典），主机地图里也各有一份中文——两边必须一字不差，
 * 不然主机改了「清了丢什么」的说明，界面上还是旧话。 */
test('客户端字典里的类别名和「清了丢什么」跟主机 CATEGORY_META 一字不差（11 类，不多不少）', async () => {
  const all = await readFile(join(ROOT, 'bundle', 'client', 'index.js'), 'utf8')
  const text = all.slice(all.indexOf('\n    const zh = {'), all.indexOf('\n    const en = {')) /* 只看 zh 块 */
  assert.ok(text.length > 1000, '没找到 zh 字典块')
  const said = {}
  for (const m of text.matchAll(/^      (dataCat|dataHint)_(\w+): '(.*)',$/gm)) said[m[1] + '_' + m[2]] = m[3]
  assert.deepEqual(Object.keys(said).sort(), [...CATEGORIES.map((id) => 'dataCat_' + id), ...CATEGORIES.map((id) => 'dataHint_' + id)].sort(), '字典里正好是这 11 类的名字 + 说明')
  for (const id of CATEGORIES) {
    assert.equal(said['dataCat_' + id], CATEGORY_META[id].label, `dataCat_${id} 与主机 label 不一致`)
    assert.equal(said['dataHint_' + id], CATEGORY_META[id].hint, `dataHint_${id} 与主机 hint 不一致`)
    assert.ok(!said['dataHint_' + id].includes("'"), `dataHint_${id} 里别出现单引号（字典是单引号字符串）`)
  }
})
