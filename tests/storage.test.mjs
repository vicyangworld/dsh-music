/** tests/storage.test.mjs — 落盘策略（§4.1）：原子写、.bak 回落、同路径串行。 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStorage, withLock, writeJsonAtomic, readJsonWithBackup } from '../bundle/host/storage.js'

const tmp = await mkdtemp(join(tmpdir(), 'dshm-storage-'))
const storage = createStorage({ dataDir: tmp })

test('writeJson 原子落盘：内容正确，不留临时文件', async () => {
  const file = join(tmp, 'a.json')
  await storage.writeJson(file, { hello: '世界' })
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { hello: '世界' })
  // 目录里只该有 a.json 与 createStorage 预建的 cache/（封面目录），没有 .tmp-*
  const entries = await readdir(tmp)
  assert.deepEqual(entries.filter((n) => n.startsWith('a.json')), ['a.json'])
})

test('readJson 在主文件损坏时回落到 .bak', async () => {
  const file = join(tmp, 'b.json')
  await writeJsonAtomic(file, { v: 1 })
  await writeJsonAtomic(file, { v: 2 })
  assert.deepEqual(await readJsonWithBackup(file, null), { v: 2 })
  await writeFile(file, '{ 半截', 'utf8')
  assert.deepEqual(await readJsonWithBackup(file, null), { v: 1 }, '主文件坏了要用 .bak 顶上')
})

test('同路径写串行：并发写不丢更新', async () => {
  const file = join(tmp, 'c.json')
  await Promise.all(Array.from({ length: 20 }, (_, i) =>
    writeJsonAtomic(file, { i, at: Date.now() + i })))
  const saved = await readJsonWithBackup(file, null)
  assert.ok(saved && typeof saved.i === 'number', '最终文件是一份完整 JSON')
})

test('withLock 失败隔离：一个写抛错不影响后一个', async () => {
  const file = join(tmp, 'd.json')
  await assert.rejects(withLock(file, async () => { throw new Error('boom') }))
  await withLock(file, async () => { await writeFile(file, 'ok', 'utf8') })
  assert.equal(await readFile(file, 'utf8'), 'ok')
})

test('createStorage 默认指向 ~/.dsh/dsh-music', () => {
  const s = createStorage()
  assert.match(s.dataDir, /\/\.dsh\/dsh-music$/)
  assert.equal(s.libraryCacheFile, join(s.dataDir, 'library-cache.json'))
})

test('writeFile（封面缓存这类二进制）原子落盘：内容正确、能覆盖旧文件、不留 .tmp-* 也不留 .bak', async () => {
  const file = join(tmp, 'sub', 'cover.bin')
  await storage.writeFile(file, Buffer.from([1, 2, 3]))
  assert.deepEqual([...await readFile(file)], [1, 2, 3], '子目录不存在就先建')
  await storage.writeFile(file, Buffer.from([9]))
  assert.deepEqual([...await readFile(file)], [9], '覆盖旧文件')
  assert.deepEqual((await readdir(join(tmp, 'sub'))).sort(), ['cover.bin'], '只该有目标文件本身')
})

test('清理', async () => { await rm(tmp, { recursive: true, force: true }) })
