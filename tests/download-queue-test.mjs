#!/usr/bin/env node
/* 十三期：入库队列——运行中再提交并入当前批次（front=true 置顶到待下载列表顶部），不再 409。
 * 运行：node tests/download-queue-test.mjs */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { createStorage } from '../bundle/host/storage.js'
import { createDownload, registerDownloadRoutes } from '../bundle/host/download.js'

const V = { source: 'MusicBrainz', url: 'https://musicbrainz.org/recording/q', verifiedAt: Date.now() }
const tmp = await mkdtemp(join(tmpdir(), 'dshm-dlq-'))
const storage = createStorage({ dataDir: join(tmp, 'data') })
const logger = { warn: () => {} }
const scannedFiles = new Map()
let rescanCount = 0
const library = {
  rescan: async () => { rescanCount++ },
  findByFile: (f) => scannedFiles.get(f) || null,
}
const download = createDownload({ storage, library, config: { pipelineLockPath: join(tmp, 'q.lock'), outDirOverride: join(tmp, 'out') }, logger })

/* 可控的假管线：每首歌一个闸门，release(title) 放行 */
const gates = new Map()
const order = []
const fileByTitle = new Map()
download.core.processItem = async (item) => {
  order.push(item.title)
  const g = gates.get(item.title)
  if (g && !g.open) await g.promise
  return { status: 'ok', note: null, file: fileByTitle.get(item.title) || null }
}
const gate = (title) => {
  const g = { open: false, promise: null, resolve: null }
  g.promise = new Promise((r) => { g.resolve = r })
  gates.set(title, g)
  return g
}
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms))
const item = (title) => ({ artist: '甲', title, verification: V })
const titles = (snap) => snap.items.map((it) => `${it.title}:${it.status}`).join(' ')

try {
  const names = ['A', 'B', 'C', 'D', 'E', 'F']
  for (const n of names) await download.archiveVerification(item(n))
  assert.equal(await download.validate(names.map((n) => item(n))), null, '核实留档后校验通过')

  // ---- 运行中 enqueue(front) 插到待处理队首；enqueue() 排到队尾 ----
  gate('A')
  const first = download.enqueue([item('A'), item('B')])
  assert.equal(first.queued, 0, '空闲时起新批次')
  assert.equal(first.snapshot.total, 2)
  await tick(); await tick()
  assert.deepEqual(order, ['A'], 'A 正在下载（闸门未开）')
  assert.equal(download.isRunning(), true)
  const s1 = download.status()
  assert.equal(s1.pending, 1, 'B 排队中')
  assert.equal(titles(s1), 'A:downloading B:pending')

  const front = download.enqueue([item('C'), item('D')], { front: true })
  assert.equal(front.queued, 2, '并入运行中批次')
  assert.equal(front.snapshot.runId, first.snapshot.runId, '同一批次')
  assert.equal(front.snapshot.total, 4)
  const back = download.enqueue([item('E')])
  assert.equal(back.queued, 1)
  const s2 = download.status()
  assert.equal(titles(s2), 'A:downloading C:pending D:pending B:pending E:pending', 'front 插到待下载列表顶部，默认排队尾')
  assert.equal(s2.pending, 4)
  assert.equal(s2.queued, 3, 'status 带 queued 计数')

  gates.get('A').open = true; gates.get('A').resolve()
  for (let i = 0; i < 40 && download.isRunning(); i++) await tick(10)
  assert.equal(download.isRunning(), false, '批次结束')
  assert.deepEqual(order, ['A', 'C', 'D', 'B', 'E'], '执行顺序：正在下载的先完成，其后是置顶的 C、D，再是原来的 B，最后队尾 E')
  const done = download.status()
  assert.equal(done.done, 5)
  assert.equal(done.pending, 0)
  assert.ok(done.items.every((it) => it.status === 'ok'))
  const saved = JSON.parse(await readFile(join(tmp, 'data', 'downloads.json'), 'utf8'))
  assert.equal(saved.length, 1)
  assert.equal(saved[0].items.length, 5, '一次运行记录包含并入的条目')

  // ---- 收尾阶段（finishing）再提交 → 等锁释放后起新批次，不撞自己 ----
  gates.clear(); order.length = 0
  const late = download.enqueue([item('F')])
  assert.equal(late.queued, 0, '空闲 → 新批次')
  for (let i = 0; i < 40 && download.isRunning(); i++) await tick(10)
  assert.deepEqual(order, ['F'])
  assert.equal(download.status().running, false)

  // ---- 路由：运行中 POST 不再 409，front 透传 ----
  const routes = []
  registerDownloadRoutes({ register: (r) => { routes.push(r); return () => {} } }, { download, logger })
  const post = routes.find((r) => r.path === '/dsh-music/api/download')
  const call = async (body) => {
    const res = { code: 0, body: '', writeHead(c, h) { this.code = c; this.head = h }, end(b) { this.body = b } }
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method: 'POST', url: '/dsh-music/api/download' })
    await post.handler(req, res)
    return { code: res.code, json: JSON.parse(res.body) }
  }
  gate('A'); order.length = 0
  const r1 = await call({ items: [item('A'), item('B')] })
  assert.equal(r1.code, 202)
  await tick(); await tick()
  const r2 = await call({ items: [item('C')], front: true })
  assert.equal(r2.code, 202, '运行中提交 → 202（并入队列），不再 409')
  assert.equal(r2.json.queued, 1)
  assert.equal(r2.json.total, 3)
  const r3 = await call({ items: [item('D')] })
  assert.equal(r3.code, 202)
  assert.equal(r3.json.queued, 1)
  assert.equal(titles(download.status()), 'A:downloading C:pending B:pending D:pending')
  gates.get('A').open = true; gates.get('A').resolve()
  for (let i = 0; i < 40 && download.isRunning(); i++) await tick(10)
  assert.deepEqual(order, ['A', 'C', 'B', 'D'])
  const r4 = await call({ items: [] })
  assert.equal(r4.code, 400, '空批次仍然 400')
  const r5 = await call({ items: [{ artist: 'x', title: 'y' }], front: true })
  assert.equal(r5.code, 400, '无核实仍然 400')

  // ---- 单曲落盘即入库：队列仍在跑第 2 首时，第 1 首已经带 trackId 可直接点击播放 ----
  gates.clear(); order.length = 0; rescanCount = 0
  fileByTitle.set('A', '/tmp/fake/A.m4a')
  scannedFiles.set('/tmp/fake/A.m4a', { id: 'a'.repeat(16) })
  gate('B')
  download.enqueue([item('A'), item('B')])
  for (let i = 0; i < 40 && download.status().done < 1; i++) await tick(10)
  const mid = download.status()
  assert.equal(mid.running, true, 'B 仍在下载中')
  assert.equal(mid.items[0].status, 'ok', 'A 已落盘')
  assert.equal(mid.items[0].trackId, 'a'.repeat(16), 'A 落盘后立即重扫并写入 trackId，无需等整批结束')
  assert.ok(rescanCount >= 1, '已触发单曲入库重扫')
  gates.get('B').open = true; gates.get('B').resolve()
  for (let i = 0; i < 40 && download.isRunning(); i++) await tick(10)
  assert.equal(download.isRunning(), false)

  // ---- 十九期：条目带 key → 状态接口原样带回；processItem hooks 的 stage / progress 实时写回条目（行尾图标据此变化） ----
  gates.clear(); order.length = 0
  download.core.processItem = async (item, _outDir, _workdir, hooks = {}) => {
    order.push(item.title)
    hooks.onStage?.('downloading')
    hooks.onProgress?.(42)
    const g = gates.get(item.title)
    if (g && !g.open) await g.promise
    hooks.onProgress?.(100)
    hooks.onStage?.('muxing')
    return { status: 'ok', note: null, file: null }
  }
  gate('P')
  download.enqueue([{ ...item('P'), key: 'k::p' }, { ...item('Q'), key: 'k::q' }, item('R')])
  for (let i = 0; i < 40 && !order.includes('P'); i++) await tick(10)
  const live = download.status()
  assert.equal(live.items[0].key, 'k::p', 'key 原样带回')
  assert.equal(live.items[0].status, 'downloading')
  assert.equal(live.items[0].stage, 'downloading', '阶段写回')
  assert.equal(live.items[0].progress, 42, '百分比写回')
  assert.equal(live.items[1].key, 'k::q', '第二个 key 原样带回')
  assert.equal(live.items[1].status, 'pending')
  assert.equal(live.items[2].key, null, '没带 key 的条目为 null')
  gates.get('P').open = true; gates.get('P').resolve()
  for (let i = 0; i < 40 && download.isRunning(); i++) await tick(10)
  const fin = download.status()
  assert.equal(fin.items[0].stage, null, '完成后 stage 清空')
  assert.equal(fin.items[0].progress, 100, '完成后百分比停在 100')

  // ---- 十九期·停止：cancelKeys(keys) 只取消这些 key 的待下载条目 + 中断正在下载的那首（hooks.aborted → 不重试不封装）；别的条目照常 ----
  gates.clear(); order.length = 0
  let killed = 0
  download.core.killAll = () => { killed++ }
  download.core.processItem = async (item, _outDir, _workdir, hooks = {}) => {
    order.push(item.title)
    hooks.onStage?.('downloading')
    const g = gates.get(item.title)
    if (g && !g.open) await g.promise
    if (hooks.aborted?.()) return { status: 'cancelled', note: '已停止' } // 被用户停止：不封装、不算失败
    return { status: 'ok', note: null, file: null }
  }
  gate('P'); gate('U')
  download.enqueue([{ ...item('P'), key: 'k::p' }, { ...item('Q'), key: 'k::q' }, item('R'), { ...item('S'), key: 'k::s' }])
  for (let i = 0; i < 40 && !order.includes('P'); i++) await tick(10)
  assert.equal(download.cancelKeys(['k::zzz']).count, 0, '没有匹配的 key → 0，不 kill')
  assert.equal(download.cancelKeys([]).count, 0, '空 keys → 0')
  assert.equal(killed, 0)
  const c1 = download.cancelKeys(['k::p', 'k::q', 'k::zzz'])
  assert.deepEqual(c1, { count: 2, keys: ['k::p', 'k::q'] }, 'P（正在下载）+ Q（排队）被取消；R 没key、S 不在列表')
  assert.equal(killed, 1, '正在下载的那首被 kill 一次')
  assert.equal(titles(download.status()), 'P:downloading Q:cancelled R:pending S:pending', 'P 要等 processItem 返回才收尾；Q 立刻 cancelled')
  assert.equal(download.status().done, 1, '被取消的排队条目计入 done（done/total 能走到头）')
  gates.get('P').open = true; gates.get('P').resolve()
  for (let i = 0; i < 60 && download.isRunning(); i++) await tick(10)
  assert.deepEqual(order, ['P', 'R', 'S'], '取消后接着下别的歌（R 无 key、S 不在列表）')
  assert.equal(titles(download.status()), 'P:cancelled Q:cancelled R:ok S:ok', 'P 按 cancelled 收尾而不是 fail')
  assert.equal(download.status().done, 4)
  assert.equal(download.isRunning(), false)
  // all：取消全部还没下载完的
  order.length = 0; killed = 0
  gate('U')
  download.enqueue([{ ...item('U'), key: 'k::u' }, item('V')])
  for (let i = 0; i < 40 && !order.includes('U'); i++) await tick(10)
  const c2 = download.cancelKeys(null, { all: true })
  assert.deepEqual(c2, { count: 2, keys: ['k::u', null] }, 'all：U + V 都取消（V 没 key → null）')
  assert.equal(killed, 1)
  gates.get('U').open = true; gates.get('U').resolve()
  for (let i = 0; i < 60 && download.isRunning(); i++) await tick(10)
  assert.equal(titles(download.status()), 'U:cancelled V:cancelled')
  assert.equal(download.isRunning(), false)
  assert.equal(download.cancelKeys(null, { all: true }).count, 0, '没有在跑的批次 → 0')
  // 路由：POST /cancel {keys|all} → 200 {cancelled}；都没给 → 400；GET → 405
  const cancelRoute = routes.find((r) => r.path === '/dsh-music/api/download/cancel')
  const callCancel = async (method, body) => {
    const res = { code: 0, body: '', writeHead(c, h) { this.code = c; this.head = h }, end(b) { this.body = b } }
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method, url: cancelRoute.path })
    await cancelRoute.handler(req, res)
    return { code: res.code, json: JSON.parse(res.body) }
  }
  assert.equal((await callCancel('POST', {})).code, 400, '缺 keys 与 all → 400')
  assert.equal((await callCancel('GET', {})).code, 405)
  gate('T')
  download.enqueue([{ ...item('T'), key: 'k::t' }, { ...item('W'), key: 'k::w' }])
  for (let i = 0; i < 40 && !order.includes('T'); i++) await tick(10)
  const rc = await callCancel('POST', { keys: ['k::w'] })
  assert.equal(rc.code, 200); assert.equal(rc.json.cancelled, 1); assert.equal(rc.json.items[1].status, 'cancelled')
  gates.get('T').open = true; gates.get('T').resolve()
  for (let i = 0; i < 60 && download.isRunning(); i++) await tick(10)

  console.log('全部通过（下载队列：front 置顶 / 队尾 / 收尾期新批次 / 路由 202 / 单曲落盘即入库 / key+阶段+百分比回传 / 停止 cancelKeys+路由）')
} finally {
  download.dispose()
  await tick(30)
  await rm(tmp, { recursive: true, force: true })
}
