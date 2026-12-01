/* 0.8.12：仓库自带 spotify-sync（bundle/spotify-sync/{sync.py,auth.py,README.md}）。
 * 目标：没装 spotify-sync CLI、也没有技能脚本的机器（用户反馈 Linux 新机「未安装」）也能同步；
 *       授权（PKCE）由内置 auth.py 完成，主机只转发授权链接、绝不读 refresh_token。
 * 全部用临时目录 + 假 python，不联网、不碰 ~/.config/spotify-sync。
 * 运行：node --test tests/bundled-spotify-sync.test.mjs */
import assert from 'node:assert/strict'
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { BUNDLED_AUTH, BUNDLED_DIR, BUNDLED_SYNC, createSync, registerSyncRoutes } from '../bundle/host/sync.js'

const originalPath = process.env.PATH
const withPath = async (p, fn) => { process.env.PATH = p; try { return await fn() } finally { process.env.PATH = originalPath } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 假 python：记录参数；`--check` 输出一行 JSON（模拟内置 sync.py --check），退出码 2（= 有依赖缺失） */
async function fakePython(tmp, checkJson, checkExit = 2) {
  const py = join(tmp, 'python3')
  await writeFile(py, `#!/bin/sh
echo "$@" >> "${tmp}/args.log"
case "$*" in *--check*) echo '${checkJson}'; exit ${checkExit};; esac
# 其余调用（auth.py）：丢掉 -I，按 shell 脚本执行它（auth.py 不需要执行位）
[ "$1" = "-I" ] && shift
exec /bin/sh "$@"
`)
  await chmod(py, 0o755)
  return py
}

async function fakeBundle(tmp, authScript) {
  const bundled = join(tmp, 'spotify-sync')
  await mkdir(bundled, { recursive: true })
  await writeFile(join(bundled, 'sync.py'), '# fake bundled sync\n')
  await writeFile(join(bundled, 'auth.py'), authScript)
  return join(bundled, 'sync.py')
}

async function routesFor(sync) {
  const routes = new Map()
  registerSyncRoutes({ register({ path, handler }) { routes.set(path, handler); return () => {} } }, { sync, logger: null })
  const server = createServer((req, res) => routes.get(new URL(req.url, 'http://x').pathname)(req, res))
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { server, base: `http://127.0.0.1:${server.address().port}` }
}

test('bundled spotify-sync: nothing on PATH, no skill script → bundled sync.py (script mode, bundled=true, tools from --check)', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'dshm-bundled-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const check = '{"tools": {"yt-dlp": null, "ffmpeg": "/opt/homebrew/bin/ffmpeg", "ffprobe": "/opt/homebrew/bin/ffprobe"}, "ready": false, "token": true, "out": "x", "client_id": "c", "workers": 3}'
  const py = await fakePython(tmp, check, 2)
  const syncPy = await fakeBundle(tmp, `#!/bin/sh
echo 'AUTH_URL: https://accounts.spotify.com/authorize?client_id=test&state=s1'
echo 'AUTH_ERROR: test-exchange-failed'
exit 1
`)
  const sync = createSync({ library: {}, config: { pythonPath: py }, binDirs: [join(tmp, 'nobin')], skillScripts: [], bundledScripts: [syncPy] })
  const av = await withPath('/usr/bin:/bin', () => sync.availability())
  assert.equal(av.available, true)
  assert.equal(av.mode, 'script')
  assert.equal(av.bundled, true)
  assert.equal(av.script, syncPy)
  assert.equal(av.command, py)
  assert.deepEqual(av.tools, { ytdlp: null, ffmpeg: '/opt/homebrew/bin/ffmpeg', ffprobe: '/opt/homebrew/bin/ffprobe', ready: false }, 'tools parsed from --check JSON (exit code ignored: 2 = missing deps)')
  const args = await readFile(join(tmp, 'args.log'), 'utf8')
  assert.match(args, /-I .*sync\.py --check/, 'ran bundled --check via python3 -I')

  const { server, base } = await routesFor(sync)
  t.after(() => new Promise((r) => server.close(r)))
  const res = await (await fetch(`${base}/dsh-music/api/sync/availability`)).json()
  assert.equal(res.available, true)
  assert.equal(res.bundled, true)
  assert.equal(res.tools.ytdlp, null)
  assert.equal(res.found.script, syncPy)
  assert.equal(res.auth.state, 'idle')

  // authorize：跑内置 auth.py（--no-browser），第一行 AUTH_URL 回给前端；结束行 AUTH_ERROR → auth.state=error
  const auth = await (await fetch(`${base}/dsh-music/api/sync/authorize`, { method: 'POST' })).json()
  assert.equal(auth.started, true)
  assert.match(auth.url, /^https:\/\/accounts\.spotify\.com\/authorize\?/)
  await sleep(300)
  const st = await (await fetch(`${base}/dsh-music/api/sync/availability`)).json()
  assert.equal(st.auth.state, 'error')
  assert.equal(st.auth.message, 'test-exchange-failed')
  assert.equal(st.auth.url, auth.url)
  assert.equal(sync.isRunning(), false, 'authorize never touches the sync run state')
})

test('bundled spotify-sync: auth.py success (AUTH_OK, exit 0) → auth.state=ok, cache cleared → token file re-checked', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'dshm-bundled-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const py = await fakePython(tmp, '{"tools": {"yt-dlp": "/x/yt-dlp", "ffmpeg": "/x/ffmpeg", "ffprobe": "/x/ffprobe"}, "ready": true}', 0)
  const syncPy = await fakeBundle(tmp, `#!/bin/sh
echo 'AUTH_URL: https://accounts.spotify.com/authorize?client_id=test&state=s2'
echo 'AUTH_OK: 已保存 /tmp/x'
exit 0
`)
  const token = join(tmp, 'refresh_token')
  const sync = createSync({ library: {}, config: { pythonPath: py, spotifyTokenPath: token }, binDirs: [join(tmp, 'nobin')], skillScripts: [], bundledScripts: [syncPy] })
  assert.equal((await withPath('/usr/bin:/bin', () => sync.availability())).authorized, false)
  const r = await sync.authorize()
  assert.deepEqual(r, { started: true, url: 'https://accounts.spotify.com/authorize?client_id=test&state=s2' })
  await sleep(300)
  assert.equal(sync.authStatus().state, 'ok')
  assert.equal(sync.authStatus().message, '已保存 /tmp/x')
  // 授权进程结束后缓存失效：探测重新查凭据文件（这里模拟 auth.py 写好了文件）
  await writeFile(token, 'x')
  assert.equal((await withPath('/usr/bin:/bin', () => sync.availability())).authorized, true, 'cache cleared after auth finished → token file re-checked')
})

test('bundled spotify-sync: script present but no python anywhere → unavailable with the python hint (not the CLI hint)', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'dshm-bundled-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const syncPy = await fakeBundle(tmp, '#!/bin/sh\nexit 1\n')
  const sync = createSync({ library: {}, config: {}, binDirs: [join(tmp, 'nobin')], skillScripts: [], bundledScripts: [syncPy], pythonCandidates: [] })
  const av = await withPath(join(tmp, 'empty-path'), () => sync.availability())
  assert.equal(av.available, false)
  assert.equal(av.mode, null)
  assert.match(av.message, /python3/)
  assert.doesNotMatch(av.message, /spotify-sync CLI。Spotify/, 'not the generic CLI hint')
  assert.deepEqual(av.searched.scripts, [syncPy], 'still reports where it looked')
  // 没有 python 也没有内置脚本 → 通用可选功能提示
  const none = createSync({ library: {}, config: {}, binDirs: [], skillScripts: [], bundledScripts: [], pythonCandidates: [] })
  assert.match((await withPath(join(tmp, 'empty-path'), () => none.availability())).message, /可选功能/)
})

test('authorize in CLI mode refuses with a pointer (external CLI has no auth.py; nothing is spawned)', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'dshm-bundled-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const bin = join(tmp, 'bin'); await mkdir(bin, { recursive: true })
  const fake = join(bin, 'spotify-sync')
  await writeFile(fake, '#!/bin/sh\nexit 0\n'); await chmod(fake, 0o755)
  const sync = createSync({ library: {}, config: {}, binDirs: [bin], skillScripts: [], bundledScripts: [] })
  assert.equal((await withPath('/usr/bin:/bin', () => sync.availability())).mode, 'cli')
  const r = await sync.authorize()
  assert.equal(r.started, false)
  assert.match(r.error, /外部 spotify-sync CLI/)
  assert.equal(sync.authStatus().state, 'idle')
})

test('bundled spotify-sync: real bundle/spotify-sync scripts exist, portable (no machine-specific paths), PKCE flow', async () => {
  assert.match(BUNDLED_SYNC, /bundle\/spotify-sync\/sync\.py$/)
  assert.match(BUNDLED_AUTH, /bundle\/spotify-sync\/auth\.py$/)
  assert.match(await readFile(BUNDLED_SYNC, 'utf8'), /^#!\/usr\/bin\/env python3/, 'portable shebang')
  assert.match(await readFile(BUNDLED_AUTH, 'utf8'), /code_challenge_method/, 'PKCE flow')
  assert.match(await readFile(BUNDLED_AUTH, 'utf8'), /user-library-read/, 'least-privilege scope')
  for (const f of [BUNDLED_SYNC, BUNDLED_AUTH]) {
    const src = await readFile(f, 'utf8')
    assert.doesNotMatch(src, /yangwenkui|agent-reach-venv|\/tmp\/yt_work/, 'no machine-specific paths baked in')
    assert.doesNotMatch(src, /print\([^)]*refresh_token[^)]*\)/, 'never prints the token value (only its path)')
  }
  assert.match(await readFile(join(BUNDLED_DIR, 'README.md'), 'utf8'), /红线/, 'README carries the red lines')
})

test('bundled sync.py: real --check runs (offline) and reports tool paths or nulls + token presence', async () => {
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const run = promisify(execFile)
  const py = process.env.PYTHON_FOR_TESTS || '/usr/bin/python3'
  const { stdout } = await run(py, ['-I', BUNDLED_SYNC, '--check'], { timeout: 20000 })
  const j = JSON.parse(stdout.trim().split('\n').find((l) => l.startsWith('{')))
  assert.equal(typeof j.ready, 'boolean')
  assert.equal(typeof j.token, 'boolean')
  assert.ok(['string', 'object'].includes(typeof j.tools['yt-dlp']), 'yt-dlp path (string) or null')
  assert.equal(typeof j.workers, 'number')
  assert.doesNotMatch(stdout, /refresh_token":/, 'token content never appears in --check output')
})
