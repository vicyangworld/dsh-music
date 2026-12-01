/* 0.8.12：yt-dlp/ffmpeg/ffprobe 在 PATH 找不到时按常见目录兜底（DSH 桌面进程 PATH 只有 /usr/bin:/bin）；
 * 都没有 → 中文引导 + 已查找目录，绝不丢 raw ENOENT。全部用临时目录，不依赖本机装了什么。 */
import assert from 'node:assert/strict'
import { chmod, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createBinaryResolver, createToolRunner, EXTRA_BIN_DIRS } from '../bundle/host/binaries.js'

const originalPath = process.env.PATH
const withPath = async (p, fn) => { process.env.PATH = p; try { return await fn() } finally { process.env.PATH = originalPath } }

test('binary resolver: PATH hit wins, else extra dirs, else null; extraDirs excludes what PATH already covers', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'dshm-bin-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const onPath = join(tmp, 'onpath'), offPath = join(tmp, 'offpath')
  await mkdir(onPath); await mkdir(offPath)
  for (const [dir, name] of [[onPath, 'ffmpeg'], [offPath, 'ffmpeg'], [offPath, 'yt-dlp']]) {
    await writeFile(join(dir, name), '#!/bin/sh\necho ' + dir + '\n'); await chmod(join(dir, name), 0o755)
  }
  await writeFile(join(offPath, 'ffprobe'), 'not executable')
  const r = createBinaryResolver([offPath], { PATH: `${onPath}:/usr/bin` })
  assert.equal(r.resolve('ffmpeg'), join(onPath, 'ffmpeg'), 'PATH first')
  assert.equal(r.resolve('yt-dlp'), join(offPath, 'yt-dlp'), 'extra dir when PATH misses')
  assert.equal(r.resolve('ffprobe'), null, 'not executable → not found')
  assert.equal(r.resolve('nope'), null)
  assert.deepEqual(r.extraDirs, [offPath])
  assert.deepEqual(r.pathDirs(), [onPath, '/usr/bin'])
  const r2 = createBinaryResolver([onPath], { PATH: `${onPath}:/usr/bin` })
  assert.deepEqual(r2.extraDirs, [], 'dir already on PATH is not reported as extra')
})

test('tool runner: binary only in an extra dir (short PATH) still runs; nothing anywhere → BINARY_MISSING guide with searched dirs', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'dshm-bin-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const extra = join(tmp, 'extra'), empty = join(tmp, 'empty')
  await mkdir(extra); await mkdir(empty)
  const tool = join(extra, 'yt-dlp')
  await writeFile(tool, '#!/bin/sh\necho "fake yt-dlp 2099"\n'); await chmod(tool, 0o755)
  const runner = createToolRunner({ resolver: createBinaryResolver([extra], { PATH: empty }) })
  await withPath(empty, async () => {
    assert.equal((await runner.run('yt-dlp', ['--version'])).trim(), 'fake yt-dlp 2099', 'found in extra dir with an empty PATH')
    const miss = createToolRunner({ resolver: createBinaryResolver([], { PATH: empty }) })
    await assert.rejects(miss.run('ffmpeg', ['-version']), (e) => e.code === 'BINARY_MISSING' && /未找到 ffmpeg/.test(e.message) && /已查找/.test(e.message) && e.searched.pathDirs[0] === empty)
  })
})

test('default extra dirs are the common install locations (relative to ~), and include the Linux/macOS defaults', () => {
  assert.ok(EXTRA_BIN_DIRS.some((d) => d.endsWith('/.local/bin')))
  assert.ok(EXTRA_BIN_DIRS.includes('/opt/homebrew/bin'))
  assert.ok(EXTRA_BIN_DIRS.includes('/usr/local/bin'))
  assert.ok(EXTRA_BIN_DIRS.includes('/snap/bin'))
  assert.ok(EXTRA_BIN_DIRS.every((d) => d.startsWith('/')))
})
