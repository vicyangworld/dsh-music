/** 声音琥珀（bundle/host/amber.js）单测：增删查、上限、校验、forget、HTTP 路由。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStorage } from '../bundle/host/storage.js'
import { createAmber, registerAmberRoutes } from '../bundle/host/amber.js'

const quiet = { warn() {}, error() {} }

function fakeWebServer() {
  const routes = []
  return {
    routes,
    register(entry) {
      routes.push(entry)
      return () => {
        const i = routes.indexOf(entry)
        if (i >= 0) routes.splice(i, 1)
      }
    },
    async call(method, url, body) {
      const entry = routes.find((r) => url.startsWith(r.path))
      assert.ok(entry, `未注册路由 ${url}`)
      const chunks = body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]
      const req = {
        method,
        url,
        headers: { 'content-type': 'application/json' },
        on(ev, fn) {
          if (ev === 'data') for (const c of chunks) fn(c)
          if (ev === 'end') queueMicrotask(fn)
          return this
        },
        destroy() {},
      }
      let status = 0
      let raw = ''
      const res = {
        writeHead(s) { status = s },
        end(b) { raw = b || '' },
      }
      await entry.handler(req, res)
      return { status, body: raw ? JSON.parse(raw) : null }
    },
  }
}

test('amber：增删查持久化、合法校验与 forget() 清内存', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dshm-amber-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const storage = createStorage({ dataDir: dir })
  await storage.ready
  const amber = createAmber({ storage, logger: quiet })

  await assert.rejects(() => amber.add({}), /至少要有歌名或一句歌词/)

  const one = await amber.add({
    trackId: 'a1b2c3d4e5f60001',
    title: '晴天',
    artist: '周杰伦',
    album: '叶惠美',
    coverUrl: '/dsh-music/cover/a1b2c3d4e5f60001',
    lyric: '故事的小黄花',
    trans: 'Little yellow flowers from a story',
    timeSec: 12.34,
    weather: { scene: 'rain', label: '小雨' },
    note: '深夜修完 bug',
  })
  assert.ok(one.id.startsWith('amb_'))
  assert.equal(one.timeSec, 12.3)
  assert.equal(one.weather.scene, 'rain')

  // 重建实例从磁盘读回
  const amber2 = createAmber({ storage, logger: quiet })
  const listed = await amber2.list()
  assert.equal(listed.total, 1)
  assert.equal(listed.items[0].lyric, '故事的小黄花')

  await amber2.remove(one.id)
  assert.equal((await amber2.list()).total, 0)

  // forget() 清空内存副本
  await amber.forget()
  assert.equal((await amber.list()).total, 0)
})

test('amber HTTP 路由：GET / POST / DELETE 与错误码', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dshm-amber-http-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const storage = createStorage({ dataDir: dir })
  await storage.ready
  const amber = createAmber({ storage, logger: quiet })
  const ws = fakeWebServer()
  registerAmberRoutes(ws, { amber, logger: quiet })

  const empty = await ws.call('GET', '/dsh-music/api/amber')
  assert.equal(empty.status, 200)
  assert.deepEqual(empty.body, { items: [], total: 0 })

  const bad = await ws.call('POST', '/dsh-music/api/amber', { note: '只有注脚' })
  assert.equal(bad.status, 400)

  const created = await ws.call('POST', '/dsh-music/api/amber', {
    title: '山海',
    artist: '草东没有派对',
    lyric: '他明白 他明白 我给不起',
    note: '凌晨写代码',
  })
  assert.equal(created.status, 200)
  assert.equal(created.body.item.title, '山海')

  const after = await ws.call('GET', '/dsh-music/api/amber')
  assert.equal(after.body.total, 1)

  const del = await ws.call('DELETE', `/dsh-music/api/amber/${encodeURIComponent(created.body.item.id)}`)
  assert.equal(del.status, 200)
  assert.equal(del.body.ok, true)

  const miss = await ws.call('DELETE', '/dsh-music/api/amber/amb_none')
  assert.equal(miss.status, 404)
})
