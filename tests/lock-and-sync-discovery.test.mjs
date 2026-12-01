/* 0.8.11 修复两处「首装/非标准机器」问题（全部用临时目录，不碰 ~/.config/spotify-sync）：
 *  A. 管线锁：~/.config/spotify-sync/ 目录不存在时 acquire() 之前直接 ENOENT（试听/下载全部失败）→ 现在先建目录（0700）再开锁；
 *     目录里若已有 refresh_token，内容/权限/时间都不变（红线：只建目录、只碰 sync.lock）。
 *  B. Spotify 同步探测：GUI 进程 PATH 很短（macOS /usr/bin:/bin:/usr/sbin:/sbin）→ 现在额外扫常见 bin 目录；
 *     syncScriptPath 指向未加执行位的 sync.py 也能用（readable 即可，由 python3 -I 运行）；
 *     找不到时返回 searched（前端据此给针对性指引）；availability 路由透出 mode/found/searched。
 * 0.8.12：仓库自带 spotify-sync 后，「哪儿都没有」的用例显式注入 bundledScripts: []（内置脚本的用例见 tests/bundled-spotify-sync.test.mjs）。
 * 运行：node --test tests/lock-and-sync-discovery.test.mjs */
import assert from 'node:assert/strict'
import { chmod, mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createPipelineLock } from '../bundle/host/lock.js'
import { createSync, registerSyncRoutes } from '../bundle/host/sync.js'

const originalPath = process.env.PATH
const withPath = async (p, fn) => { process.env.PATH = p; try { return await fn() } finally { process.env.PATH = originalPath } }
const SKILL_SCRIPT = join(process.env.HOME, '.agents/skills/spotify-sync/scripts/sync.py')

test('pipeline lock creates a missing ~/.config/spotify-sync-like directory (0700) and only ever touches sync.lock', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'dshm-lock-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const cfgDir = join(tmp, 'home/.config/spotify-sync')
  const lockPath = join(cfgDir, 'sync.lock')
  const lock = createPipelineLock(lockPath)
  assert.equal(await lock.acquire(), true, 'acquire succeeds although the parent directory did not exist')
  const st = await stat(cfgDir)
  assert.ok(st.isDirectory())
  assert.equal(st.mode & 0o777, 0o700, 'private directory mode')
  assert.deepEqual((await readdir(cfgDir)).sort(), ['sync.lock'])
  assert.equal(await lock.acquire(), false, 'held → second acquire fails')
  await lock.release()
  assert.deepEqual(await readdir(cfgDir), [], 'release removes only the lock file, keeps the directory')
})

test('pipeline lock never reads/moves/changes an existing refresh_token next to the lock', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'dshm-lock-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const cfgDir = join(tmp, 'cfg')
  await mkdir(cfgDir, { recursive: true })
  const token = join(cfgDir, 'refresh_token')
  await writeFile(token, ' decoy-secret-value\n')
  await chmod(token, 0o600)
  const before = await stat(token)
  await new Promise((r) => setTimeout(r, 30))
  const lock = createPipelineLock(join(cfgDir, 'sync.lock'))
  assert.equal(await lock.acquire(), true)
  await lock.release()
  const after = await stat(token)
  assert.equal(await readFile(token, 'utf8'), ' decoy-secret-value\n', 'content untouched')
  assert.equal(after.mode & 0o777, 0o600, 'mode untouched')
  assert.equal(after.mtimeMs, before.mtimeMs, 'mtime untouched')
  assert.deepEqual((await readdir(cfgDir)).sort(), ['refresh_token'])
})

test('sync availability: nothing anywhere → unavailable with searched dirs (targeted install guidance)', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'dshm-sync-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const binDirs = [join(tmp, 'bin')]
  await mkdir(binDirs[0], { recursive: true })
  const warnings = []
  const sync = createSync({ library: {}, config: {}, binDirs, skillScripts: [], bundledScripts: [], logger: { warn: (m) => warnings.push(String(m)) } })
  const av = await withPath('/usr/bin:/bin', () => sync.availability())
  assert.equal(av.available, false)
  assert.match(av.message, /spotify-sync/)
  assert.deepEqual(av.searched.pathDirs, ['/usr/bin', '/bin'])
  assert.deepEqual(av.searched.binDirs, binDirs)
  assert.deepEqual(av.searched.scripts, [], 'no script candidates injected → searched reflects exactly what was probed')
  // 路由：找不到时 searched 透出；mode/found 为 null
  const routes = new Map()
  registerSyncRoutes({ register({ path, handler }) { routes.set(path, handler); return () => {} } }, { sync, logger: null })
  const server = createServer((req, res) => routes.get(new URL(req.url, 'http://x').pathname)(req, res))
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => new Promise((r) => server.close(r)))
  const res = await (await fetch(`http://127.0.0.1:${server.address().port}/dsh-music/api/sync/availability`)).json()
  assert.equal(res.available, false)
  assert.equal(res.mode, null)
  assert.equal(res.found, null)
  assert.deepEqual(res.searched.binDirs, binDirs)
  assert.equal(res.bundled, false)
  assert.equal(res.tools, null)
  assert.equal(res.auth.state, 'idle')
})

test('sync availability: a spotify-sync outside PATH (e.g. /opt/homebrew/bin, ~/.local/bin) is found → cli mode', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'dshm-sync-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const bin = join(tmp, 'homebrew-bin')
  await mkdir(bin, { recursive: true })
  const fake = join(bin, 'spotify-sync')
  await writeFile(fake, '#!/bin/sh\necho fake\n')
  await chmod(fake, 0o755)
  const sync = createSync({ library: {}, config: {}, binDirs: [join(tmp, 'nope'), bin], skillScripts: [], bundledScripts: [] })
  const av = await withPath('/usr/bin:/bin', () => sync.availability())
  assert.equal(av.available, true)
  assert.equal(av.mode, 'cli')
  assert.equal(av.command, fake)
  assert.equal(av.script, null)
  // 探测结果缓存；refresh=1 经 probe() 重探（仍在同一个短 PATH 下）
  await rm(fake)
  assert.equal((await sync.availability()).command, fake, 'cached until probe()')
  assert.equal((await withPath('/usr/bin:/bin', () => sync.probe())).available, false, 'probe() re-scans')
})

test('sync availability: syncScriptPath to a non-executable sync.py → script mode via python3 -I', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'dshm-sync-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const script = join(tmp, 'sync.py')
  await writeFile(script, 'print("hi")\n') // 0644：没有执行位
  const binDirs = [join(tmp, 'bin')]
  const sync = createSync({ library: {}, config: { syncScriptPath: script, pythonPath: '/opt/homebrew/bin/python3' }, binDirs, skillScripts: [] })
  const av = await withPath('/usr/bin:/bin', () => sync.availability())
  assert.equal(av.available, true)
  assert.equal(av.mode, 'script')
  assert.equal(av.script, script)
  assert.equal(av.command, '/opt/homebrew/bin/python3', 'pythonPath honoured')
  // 未配置 pythonPath：PATH 里找 python3/python，再退到常见安装位置
  const sync2 = createSync({ library: {}, config: { syncScriptPath: script }, binDirs, skillScripts: [] })
  const av2 = await withPath('/usr/bin:/bin', () => sync2.availability())
  assert.equal(av2.mode, 'script')
  assert.match(av2.command, /python3?$/)
})

test('sync availability: falls back to the installed skill script when syncScriptPath is not set', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'dshm-sync-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const warnings = []
  const sync = createSync({ library: {}, config: { syncScriptPath: join(tmp, 'missing.py') }, binDirs: [join(tmp, 'bin')], skillScripts: [SKILL_SCRIPT], logger: { warn: (m) => warnings.push(String(m)) } })
  const av = await withPath('/usr/bin:/bin', () => sync.availability())
  assert.ok(warnings.some((w) => /syncScriptPath 不可读/.test(w)), 'warns about the unreadable configured script')
  const skillInstalled = await stat(SKILL_SCRIPT).then((s) => s.isFile(), () => false)
  if (skillInstalled) {
    assert.equal(av.available, true)
    assert.equal(av.mode, 'script')
    assert.equal(av.script, SKILL_SCRIPT)
  } else {
    assert.equal(av.available, false, 'no skill on this machine → honest unavailable + searched')
    assert.ok(av.searched.scripts.includes(SKILL_SCRIPT))
  }
})

test('authorized = token file readable (existence/permission only), nothing else', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'dshm-sync-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const token = join(tmp, 'refresh_token')
  const binDirs = [join(tmp, 'bin')]
  const none = createSync({ library: {}, config: { spotifyTokenPath: token }, binDirs, skillScripts: [] })
  assert.equal((await none.availability()).authorized, false)
  await writeFile(token, 'x')
  const some = createSync({ library: {}, config: { spotifyTokenPath: token }, binDirs, skillScripts: [] })
  assert.equal((await some.availability()).authorized, true)
  assert.equal(await readFile(token, 'utf8'), 'x', 'file untouched')
})
