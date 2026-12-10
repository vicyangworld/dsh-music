/** 回收站（todo⑤）：「删除本地文件」先进 trash/，可还原 / 彻底删除。
 *  真实临时目录跑：移入 → 列表 → 还原（原位被占另存）/ 彻底删除；id 越界与 sidecar 缺失的状态码；
 *  manage.remove 接入回收站（有 trash 挪文件、没 trash 退回 unlink）；三条 HTTP 路由（405 / 400 / 200）。
 *  运行：node --test tests/trash.test.mjs */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, realpath, stat, copyFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { createTrash } from '../bundle/host/trash.js'
import { createManage, registerManageRoutes } from '../bundle/host/manage.js'

const exists = (p) => stat(p).then(() => true, () => false)
async function status(p) {
  try { await p; return null } catch (err) { return err.status || null }
}

/* 临时曲库根 + 回收站目录（根用 realpath：macOS 的 /var → /private/var，manage.resolve 比的是 realpath） */
async function fixture() {
  const tmp = await mkdtemp(join(tmpdir(), 'dshm-trash-'))
  const musicDir = join(tmp, 'music')
  await mkdir(musicDir, { recursive: true })
  const libRoot = await realpath(musicDir)
  const trashDir = join(tmp, 'data', 'trash')
  const trash = createTrash({ dir: trashDir, roots: () => [libRoot] })
  return { tmp, libRoot, trashDir, trash }
}
async function put(file, text = 'x') {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, text)
  return file
}

test('移入：原文件消失、trash/ 里有文件 + sidecar、列表给出原文件名 / 原路径', async () => {
  const { tmp, libRoot, trashDir, trash } = await fixture()
  try {
    const file = await put(join(libRoot, 'a.mp3'), 'hello')
    const t0 = Date.now()
    const r = await trash.moveIn(file)
    assert.equal(await exists(file), false, '原文件应已挪走')
    assert.equal(await readFile(join(trashDir, r.id), 'utf8'), 'hello')
    const info = JSON.parse(await readFile(join(trashDir, r.id + '.info.json'), 'utf8'))
    assert.equal(info.path, file)
    assert.ok(info.at >= t0)
    assert.equal(r.name, 'a.mp3')
    assert.equal(r.originalPath, file)
    assert.equal(r.how, 'rename')
    const list = await trash.list()
    assert.equal(list.length, 1)
    assert.equal(list[0].id, r.id)
    assert.equal(list[0].name, 'a.mp3')
    assert.equal(list[0].originalPath, file)
    assert.equal(list[0].size, 5)
    assert.equal(list[0].deletedAt, info.at)
  } finally { await rm(tmp, { recursive: true, force: true }) }
})

test('列表：目录不存在 = 空；新删的在前；.info.json 与隐藏文件不算条目', async () => {
  const { tmp, libRoot, trashDir, trash } = await fixture()
  try {
    assert.deepEqual(await trash.list(), [])
    const a = await trash.moveIn(await put(join(libRoot, 'one.mp3')))
    await new Promise((r) => setTimeout(r, 5))
    const b = await trash.moveIn(await put(join(libRoot, 'two.mp3')))
    await writeFile(join(trashDir, '.DS_Store'), '')
    const list = await trash.list()
    assert.deepEqual(list.map((x) => x.id), [b.id, a.id], '新删的在前')
    assert.ok(list.every((x) => !x.id.endsWith('.info.json') && !x.id.startsWith('.')))
    assert.deepEqual((await readdir(trashDir)).filter((n) => n.endsWith('.info.json')).length, 2)
  } finally { await rm(tmp, { recursive: true, force: true }) }
})

test('还原：回到原位置、回收站清空、sidecar 删除', async () => {
  const { tmp, libRoot, trash } = await fixture()
  try {
    const file = await put(join(libRoot, 'sub', 'song.flac'), 'audio')
    const r = await trash.moveIn(file)
    const out = await trash.restore(r.id)
    assert.deepEqual(out, { id: r.id, path: file, renamed: false })
    assert.equal(await readFile(file, 'utf8'), 'audio')
    assert.deepEqual(await trash.list(), [])
    assert.equal(await exists(join(trash.dir, r.id + '.info.json')), false)
  } finally { await rm(tmp, { recursive: true, force: true }) }
})

test('还原：原位置已被占 → 另存为「名字 (restored)」、再占 → 「(restored 2)」', async () => {
  const { tmp, libRoot, trash } = await fixture()
  try {
    const file = await put(join(libRoot, 'song.mp3'), 'old')
    const r1 = await trash.moveIn(file)
    const r2 = await trash.moveIn(await put(file, 'second'))
    await put(file, 'new-owner')
    const o1 = await trash.restore(r1.id)
    assert.equal(o1.path, join(libRoot, 'song (restored).mp3'))
    assert.equal(o1.renamed, true)
    assert.equal(await readFile(o1.path, 'utf8'), 'old')
    const o2 = await trash.restore(r2.id)
    assert.equal(o2.path, join(libRoot, 'song (restored 2).mp3'))
    assert.equal(await readFile(o2.path, 'utf8'), 'second')
    assert.equal(await readFile(file, 'utf8'), 'new-owner', '占用者的文件不能被动')
  } finally { await rm(tmp, { recursive: true, force: true }) }
})

test('彻底删除：文件与 sidecar 都没了；再删一次 404', async () => {
  const { tmp, libRoot, trash } = await fixture()
  try {
    const r = await trash.moveIn(await put(join(libRoot, 'gone.mp3')))
    assert.deepEqual(await trash.purge(r.id), { id: r.id })
    assert.equal(await exists(join(trash.dir, r.id)), false)
    assert.equal(await exists(join(trash.dir, r.id + '.info.json')), false)
    assert.equal(await status(trash.purge(r.id)), 404)
  } finally { await rm(tmp, { recursive: true, force: true }) }
})

test('id 防线：路径分隔符 / .. / .info.json / 隐藏文件 / 空 → 400；不存在 → 404', async () => {
  const { tmp, libRoot, trash } = await fixture()
  try {
    await put(join(libRoot, 'keep.mp3'), 'keep')
    for (const bad of ['../keep.mp3', 'a/b', 'a\\b', '..', '.', '', 'x.info.json', '.DS_Store', null, 42]) {
      assert.equal(await status(trash.restore(bad)), 400, 'restore ' + JSON.stringify(bad))
      assert.equal(await status(trash.purge(bad)), 400, 'purge ' + JSON.stringify(bad))
    }
    assert.equal(await readFile(join(libRoot, 'keep.mp3'), 'utf8'), 'keep')
    assert.equal(await status(trash.restore('nope.mp3')), 404)
    assert.equal(await status(trash.moveIn('relative.mp3')), 400)
  } finally { await rm(tmp, { recursive: true, force: true }) }
})

test('还原防线：没有 sidecar → 409；原路径不在曲库根内 → 403、文件留在回收站', async () => {
  const { tmp, libRoot, trash } = await fixture()
  try {
    const r = await trash.moveIn(await put(join(libRoot, 'a.mp3')))
    await rm(join(trash.dir, r.id + '.info.json'))
    assert.equal(await status(trash.restore(r.id)), 409)
    const r2 = await trash.moveIn(await put(join(libRoot, 'b.mp3')))
    await writeFile(join(trash.dir, r2.id + '.info.json'), JSON.stringify({ path: join(tmp, 'elsewhere', 'b.mp3'), at: 1 }))
    assert.equal(await status(trash.restore(r2.id)), 403)
    assert.equal(await exists(join(trash.dir, r2.id)), true, '拒绝还原时文件必须还在回收站')
  } finally { await rm(tmp, { recursive: true, force: true }) }
})

test('sidecar 半截（写一半被杀）→ 回落上一版 .bak：原位置照样记得、照样能还原；还原后 .bak 一并清掉', async () => {
  const { tmp, libRoot, trashDir, trash } = await fixture()
  try {
    const file = await put(join(libRoot, 'a.mp3'), 'hello')
    const r = await trash.moveIn(file)
    /* 模拟「sidecar 被改写过一次、第二次写到一半」：原子写会留一份上一版的 .bak，主文件是半截 */
    const { writeJsonAtomic } = await import('../bundle/host/storage.js')
    const side = join(trashDir, r.id + '.info.json')
    const good = JSON.parse(await readFile(side, 'utf8'))
    await writeJsonAtomic(side, good)
    assert.equal(await exists(side + '.bak'), true, '第二次写才留 .bak')
    await writeFile(side, '{"path":"/Users/so', 'utf8')
    const list = await trash.list()
    assert.equal(list[0].originalPath, file, '列表读的是 .bak 里记的原位置')
    assert.equal(list[0].deletedAt, good.at)
    const out = await trash.restore(r.id)
    assert.equal(out.path, file, '半截 sidecar 不挡还原')
    assert.equal(await readFile(file, 'utf8'), 'hello')
    assert.equal(await exists(side), false)
    assert.equal(await exists(side + '.bak'), false, '条目走了，.bak 不该留在回收站')
  } finally { await rm(tmp, { recursive: true, force: true }) }
})

test('回收站里的 sidecar 备份（.info.json.bak）与写一半的临时文件（.info.json.tmp-*）不算条目；彻底删除连 .bak 一起清', async () => {
  const { tmp, libRoot, trashDir, trash } = await fixture()
  try {
    await mkdir(trashDir, { recursive: true })
    const id = (1700000000000).toString(36) + '-abc123-x.mp3'
    await writeFile(join(trashDir, id), 'x')
    await writeFile(join(trashDir, id + '.info.json'), JSON.stringify({ path: '/nope/x.mp3', at: 5 }))
    await writeFile(join(trashDir, id + '.info.json.bak'), '{"path":"/old",')
    await writeFile(join(trashDir, id + '.info.json.tmp-123-456'), '{"pa')
    await writeFile(join(trashDir, (1700000000001).toString(36) + '-def456-y.mp3.info.json.tmp-1-1'), '{}')
    const list = await trash.list()
    assert.deepEqual(list.map((x) => x.id), [id], '只有真条目')
    assert.equal((await trash.purge(id)).id, id)
    assert.deepEqual((await readdir(trashDir)).sort(), [(1700000000001).toString(36) + '-def456-y.mp3.info.json.tmp-1-1'], '别的条目的残留不归这次删')
  } finally { await rm(tmp, { recursive: true, force: true }) }
})

/* ---------- manage 接入 + HTTP 路由 ---------- */
function fakeLibrary(record, libRoot) {
  let rescans = 0
  return {
    rescans: () => rescans,
    ensureScanned: async () => {},
    getRecord: (id) => (record && record.id === id ? record : undefined),
    roots: () => [libRoot],
    rescan: async () => { rescans++ },
  }
}
function fakeReq(method, body) {
  const chunks = body == null ? [] : [Buffer.from(JSON.stringify(body))]
  return { method, on(ev, fn) { if (ev === 'data') chunks.forEach((c) => fn(c)); if (ev === 'end') queueMicrotask(fn); return this }, destroy() {} }
}
async function call(routes, path, method, body) {
  const route = routes.find((r) => r.path === path)
  const out = { status: 0, json: null }
  await route.handler(fakeReq(method, body), { writeHead(status) { out.status = status }, end(b) { out.json = JSON.parse(b) } })
  return out
}

test('还原：原来的子目录已经不在了 → 重建目录放回原位', async () => {
  const { tmp, libRoot, trash } = await fixture()
  try {
    const file = await put(join(libRoot, '专辑', 'b.flac'), 'yy')
    const r = await trash.moveIn(file)
    await rm(join(libRoot, '专辑'), { recursive: true, force: true })
    const out = await trash.restore(r.id)
    assert.equal(out.path, file)
    assert.equal(out.renamed, false)
    assert.equal(await readFile(file, 'utf8'), 'yy')
    assert.deepEqual(await trash.list(), [])
  } finally { await rm(tmp, { recursive: true, force: true }) }
})

test('移入时 sidecar 写不出来 → 文件搬回原处、回收站不留音频、整体报错（要么全成，要么原文件不动）', async (t) => {
  const { tmp, libRoot, trashDir, trash } = await fixture()
  try {
    /* 把 id 钉死（时间 + 随机都可预测），再在 sidecar 的位置上摆一个目录 → writeFile 必败（EISDIR） */
    t.mock.method(Date, 'now', () => 1700000000000)
    t.mock.method(Math, 'random', () => 0.5)
    const id = (1700000000000).toString(36) + '-' + (0.5).toString(36).slice(2, 8).padEnd(6, '0') + '-a.mp3'
    const file = await put(join(libRoot, 'a.mp3'), 'hello')
    await mkdir(join(trashDir, id + '.info.json'), { recursive: true })
    await assert.rejects(trash.moveIn(file), (err) => err && err.code === 'EISDIR')
    assert.equal(await readFile(file, 'utf8'), 'hello', '原文件应原样回到原处')
    assert.deepEqual(await readdir(trashDir), [id + '.info.json'], '回收站里只剩那个占位目录，不留音频文件')
    assert.deepEqual(await trash.list(), [])
  } finally { await rm(tmp, { recursive: true, force: true }) }
})

test('没有 sidecar 的条目：列表照显示（原位置未记录、时间取文件修改时间）、还原 409、可彻底删除；sidecar 的 path 不是字符串同样处理', async () => {
  const { tmp, libRoot, trashDir, trash } = await fixture()
  try {
    /* 用户手动丢进 trash/ 的文件、或 sidecar 被删 / 写坏的条目 */
    await mkdir(trashDir, { recursive: true })
    const id1 = (1700000000000).toString(36) + '-abc123-x.mp3'
    const id2 = (1700000000001).toString(36) + '-def456-y.mp3'
    await writeFile(join(trashDir, id1), 'x')
    await writeFile(join(trashDir, id2), 'y')
    await writeFile(join(trashDir, id2 + '.info.json'), JSON.stringify({ path: 123, at: 1700000000001 }))
    const list = await trash.list()
    assert.deepEqual(list.map((x) => [x.id, x.name, x.originalPath]), [[id1, 'x.mp3', null], [id2, 'y.mp3', null]])
    assert.ok(Math.abs(list[0].deletedAt - Date.now()) < 60000, '没有 sidecar 时时间取文件的修改时间')
    assert.equal(list[1].deletedAt, 1700000000001, 'sidecar 里记了时间就先用它')
    assert.equal(await status(trash.restore(id1)), 409)
    assert.equal(await status(trash.restore(id2)), 409, 'path 不是字符串 → 当作没记录')
    assert.equal((await trash.purge(id1)).id, id1)
    assert.equal(await exists(join(trashDir, id1)), false)
    assert.equal(await exists(join(trashDir, id2)), true)
  } finally { await rm(tmp, { recursive: true, force: true }) }
})

test('回收站里的目录不算条目：列表不显示，还原 / 彻底删除都 404', async () => {
  const { tmp, libRoot, trashDir, trash } = await fixture()
  try {
    await mkdir(trashDir, { recursive: true })
    await mkdir(join(trashDir, 'dir1'))
    await put(join(libRoot, 'e.mp3'), 'e')
    assert.deepEqual(await trash.list(), [])
    assert.equal(await status(trash.restore('dir1')), 404)
    assert.equal(await status(trash.purge('dir1')), 404)
    assert.equal(await exists(join(trashDir, 'dir1')), true, '目录不该被动')
  } finally { await rm(tmp, { recursive: true, force: true }) }
})

test('跨卷：rename 报 EXDEV → 复制 + 删原文件（how:copy）；顺序是 rename → copy → unlink(原文件）', async () => {
  const { tmp, libRoot, trashDir } = await fixture()
  try {
    /* 曲库在外接盘、数据目录在家目录时 rename 就是跨卷：用 io 替身专门造 EXDEV，走 copy 分支 */
    const file = await put(join(libRoot, 'c.mp3'), 'zzz')
    const calls = []
    const trash = createTrash({ dir: trashDir, roots: () => [libRoot], io: {
      rename: async () => { calls.push('rename'); throw Object.assign(new Error('跨设备'), { code: 'EXDEV' }) },
      copyFile: async (a, b) => { calls.push('copy'); await copyFile(a, b) },
      unlink: async (p) => { calls.push(p === file ? 'unlink-original' : 'unlink-other'); await unlink(p) },
    } })
    const r = await trash.moveIn(file)
    assert.equal(r.how, 'copy')
    assert.equal(await exists(file), false, '复制成功后原文件才删')
    assert.equal(await readFile(join(trashDir, r.id), 'utf8'), 'zzz')
    assert.deepEqual(calls, ['rename', 'copy', 'unlink-original'])
  } finally { await rm(tmp, { recursive: true, force: true }) }
})

test('跨卷且复制失败 → 原文件一个字节不动、回收站不留半截文件、整体报错', async () => {
  const { tmp, libRoot, trashDir } = await fixture()
  try {
    const file = await put(join(libRoot, 'd.mp3'), 'dddd')
    const trash = createTrash({ dir: trashDir, roots: () => [libRoot], io: {
      rename: async () => { throw Object.assign(new Error('跨设备'), { code: 'EXDEV' }) },
      copyFile: async (a, b) => { await writeFile(b, '半截'); throw new Error('磁盘满') },
    } })
    await assert.rejects(trash.moveIn(file), /磁盘满/)
    assert.equal(await readFile(file, 'utf8'), 'dddd', '原文件应原样留着')
    assert.deepEqual(await readdir(trashDir), [], '半截产物要清掉')
    assert.deepEqual(await trash.list(), [])
  } finally { await rm(tmp, { recursive: true, force: true }) }
})

test('manage.remove：有 trash 挪文件（trashed:true + trashId）、没 trash 退回 unlink', async () => {
  const { tmp, libRoot, trashDir, trash } = await fixture()
  try {
    const f1 = await put(join(libRoot, 'one.mp3'), '1')
    const record = { id: 'abcdef0123456789', source: 'dsh-music', filePath: f1 }
    const lib = fakeLibrary(record, libRoot)
    const manage = createManage({ library: lib, trash })
    const out = await manage.remove(record.id, false)
    assert.equal(out.deleted, true)
    assert.equal(out.trashed, true)
    assert.equal(await exists(f1), false)
    assert.equal(await exists(join(trashDir, out.trashId)), true)
    assert.equal(lib.rescans(), 1)
    /* 没传 trash：旧行为 */
    const f2 = await put(join(libRoot, 'two.mp3'), '2')
    const record2 = { id: 'abcdef0123456789', source: 'dsh-music', filePath: f2 }
    const manage2 = createManage({ library: fakeLibrary(record2, libRoot) })
    const out2 = await manage2.remove(record2.id)
    assert.equal(out2.trashed, false)
    assert.equal(out2.trashId, undefined)
    assert.equal(await exists(f2), false)
    assert.deepEqual((await trash.list()).map((x) => x.id), [out.trashId], '退回 unlink 的删除不进回收站')
    /* 挪不动就整体报错、原文件不动：trash.dir 指向一个文件，moveIn 的 mkdir 必失败 */
    const f3 = await put(join(libRoot, 'three.mp3'), '3')
    await writeFile(join(tmp, 'blocker'), '')
    const broken = createTrash({ dir: join(tmp, 'blocker'), roots: () => [libRoot] })
    const record3 = { id: 'abcdef0123456789', source: 'dsh-music', filePath: f3 }
    const lib3 = fakeLibrary(record3, libRoot)
    await assert.rejects(createManage({ library: lib3, trash: broken }).remove(record3.id))
    assert.equal(await exists(f3), true)
    assert.equal(lib3.rescans(), 0, '失败后不该重扫')
  } finally { await rm(tmp, { recursive: true, force: true }) }
})

test('路由：GET 列表 / POST 还原（重扫）/ POST 彻底删除缺 confirm 400、带 confirm 200 / 方法不对 405', async () => {
  const { tmp, libRoot, trash } = await fixture()
  try {
    const f1 = await put(join(libRoot, 'one.mp3'), '1')
    const record = { id: 'abcdef0123456789', source: 'dsh-music', filePath: f1 }
    const lib = fakeLibrary(record, libRoot)
    const manage = createManage({ library: lib, trash })
    const registered = []
    registerManageRoutes({ register(route) { registered.push(route); return () => {} } }, { manage, logger: { warn() {} } })
    for (const p of ['/dsh-music/api/library/trash', '/dsh-music/api/library/trash/restore', '/dsh-music/api/library/trash/purge']) {
      assert.ok(registered.some((r) => r.path === p && r.kind === 'exact'), p)
    }
    let r = await call(registered, '/dsh-music/api/library/trash', 'GET')
    assert.equal(r.status, 200); assert.deepEqual(r.json, { items: [] })
    assert.equal((await call(registered, '/dsh-music/api/library/trash', 'POST')).status, 405)
    const del = await manage.remove(record.id)
    r = await call(registered, '/dsh-music/api/library/trash', 'GET')
    assert.equal(r.status, 200); assert.equal(r.json.items.length, 1); assert.equal(r.json.items[0].id, del.trashId)
    r = await call(registered, '/dsh-music/api/library/trash/purge', 'POST', { id: del.trashId })
    assert.equal(r.status, 400); assert.match(r.json.error, /confirm/)
    assert.equal(await exists(join(trash.dir, del.trashId)), true, '缺 confirm 绝不删')
    r = await call(registered, '/dsh-music/api/library/trash/purge', 'POST', { id: del.trashId, confirm: 'yes' })
    assert.equal(r.status, 400, 'confirm 必须真的是 true（字符串 / 1 都不算）')
    assert.equal(await exists(join(trash.dir, del.trashId)), true)
    r = await call(registered, '/dsh-music/api/library/trash/restore', 'POST', { id: del.trashId })
    assert.equal(r.status, 200); assert.equal(r.json.path, f1)
    assert.equal(await readFile(f1, 'utf8'), '1')
    assert.equal(lib.rescans(), 2, '删除一次 + 还原一次')
    r = await call(registered, '/dsh-music/api/library/trash/restore', 'GET')
    assert.equal(r.status, 405)
    r = await call(registered, '/dsh-music/api/library/trash/restore', 'POST', { id: 'ghost' })
    assert.equal(r.status, 404)
    const del2 = await manage.remove(record.id)
    r = await call(registered, '/dsh-music/api/library/trash/purge', 'POST', { id: del2.trashId, confirm: true })
    assert.equal(r.status, 200); assert.equal(r.json.id, del2.trashId)
    assert.equal(await exists(join(trash.dir, del2.trashId)), false)
    /* 坏 JSON → 400 */
    const route = registered.find((x) => x.path === '/dsh-music/api/library/trash/restore')
    const out = { status: 0, json: null }
    const req = { method: 'POST', on(ev, fn) { if (ev === 'data') fn(Buffer.from('{bad')); if (ev === 'end') queueMicrotask(fn); return this }, destroy() {} }
    await route.handler(req, { writeHead(status) { out.status = status }, end(b) { out.json = JSON.parse(b) } })
    assert.equal(out.status, 400)
  } finally { await rm(tmp, { recursive: true, force: true }) }
})

test('没传 trash：列表为空、还原 / 彻底删除一律 404', async () => {
  const { tmp, libRoot } = await fixture()
  try {
    const manage = createManage({ library: fakeLibrary(null, libRoot) })
    assert.deepEqual(await manage.trashList(), [])
    assert.equal(await status(manage.restoreFromTrash('x')), 404)
    assert.equal(await status(manage.purgeFromTrash('x', true)), 404)
  } finally { await rm(tmp, { recursive: true, force: true }) }
})
