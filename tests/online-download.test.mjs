/** 在线曲目一键下载到本地的 Host 侧回归测试：
 *  1. createMatch({ platform }) + tryPlatform:true：携带平台 sources（网易云 / QQ / 汽水）时优先通过平台歌曲页核实并留档，
 *     返回的 hit 直接通过 media-core.checkVerification()（在线歌单 / 平台推荐曲目可一键入库下载，即使 MusicBrainz 无收录）。
 *  2. 平台核实未命中或未携带 sources → 自动回退 MusicBrainz 查询链。
 *  3. 未进 likes.json 的在线曲目（无 key）在候选弹窗里选定 pick → 经 recentCandidates 缓存完成核实留档。
 *  4. HTTP 路由 POST /dsh-music/api/library/match 接收 sources 并触发平台优先核实。
 *  5. likes.set 保留在线曲目携带的 sources，不破坏「无 verification 不自动下载」原口径。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { createStorage } from '../bundle/host/storage.js'
import { createMatch, registerMatchRoutes } from '../bundle/host/match.js'
import { createPlatformVerifier } from '../bundle/host/platform-verify.js'
import { createMediaCore } from '../bundle/host/media-core.js'
import { createLikes } from '../bundle/host/likes.js'

function mockWebServer() {
  const routes = []
  return {
    routes,
    register(spec) {
      routes.push(spec)
      return () => { const i = routes.indexOf(spec); if (i >= 0) routes.splice(i, 1) }
    },
    async call(method, path, body) {
      const r = routes.find((x) => x.path === path)
      assert.ok(r, `route ${path} not registered`)
      const req = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8')])
      req.method = method
      req.url = path
      const out = { status: 0, headers: {}, body: '' }
      const res = {
        writeHead(status, headers) { out.status = status; out.headers = headers || {} },
        end(chunk) { if (chunk) out.body += chunk.toString('utf8') },
      }
      await r.handler(req, res)
      return { status: out.status, json: out.body ? JSON.parse(out.body) : null }
    },
  }
}

test('在线曲目一键下载：携带平台 sources 时优先平台歌曲页核实、留档并通过 media-core 校验', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dshm-online-dl-'))
  try {
    const storage = createStorage({ dataDir: join(dir, 'data') })
    const logger = { warn: () => {} }
    let mbCalls = 0
    /* 与 providers/netease.js songDetails 同形：Map，原始字段 name / ar[] / al / dt（由 spec.verifyDetail 抹平） */
    const netease = {
      songDetails: async (cookie, ids) => {
        assert.equal(cookie, undefined, '平台核实不得带登录 cookie')
        const m = new Map()
        m.set(String(ids[0]), { id: String(ids[0]), name: '孤勇者', ar: [{ name: '陈奕迅' }], al: { name: '英雄联盟：双城之战' }, dt: 256000 })
        return m
      },
    }
    const platform = createPlatformVerifier({ netease, logger })
    const matcher = createMatch({
      storage, platform, logger,
      fetchJson: async () => { mbCalls++; return { recordings: [] } },
    })
    const res = await matcher.match(
      { artist: '陈奕迅', title: '孤勇者', durationMs: 256000, sources: { netease: { id: '1901371647' } } },
      { tryPlatform: true },
    )
    assert.equal(mbCalls, 0, '平台核实命中后不再额外打 MusicBrainz')
    assert.equal(res.level, 'platform')
    assert.equal(res.hit.artist, '陈奕迅')
    assert.equal(res.hit.title, '孤勇者')
    assert.equal(res.hit.verification.source, 'netease')
    assert.equal(res.hit.verification.url, 'https://music.163.com/song?id=1901371647')

    const core = createMediaCore({ storage, logger })
    const verr = await core.checkVerification(res.hit)
    assert.equal(verr, null, `平台核实并留档的 hit 必须通过下载管线校验，实际: ${verr}`)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('在线曲目一键下载：平台未命中或无 sources 回退 MusicBrainz，且无 key 的在线曲目支持弹窗 pick', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dshm-online-dl-mb-'))
  try {
    const storage = createStorage({ dataDir: join(dir, 'data') })
    const logger = { warn: () => {} }
    const netease = { songDetails: async () => [] }
    const platform = createPlatformVerifier({ netease, logger })
    const matcher = createMatch({
      storage, platform, logger,
      fetchJson: async () => ({
        recordings: [{
          id: 'mb-cand-1',
          title: '海阔天空',
          'artist-credit': [{ name: '其他翻唱者' }],
          length: 326000,
          releases: [{ title: '精选', status: 'Official' }],
        }],
      }),
    })
    // 1. 平台无此曲 → 回退 MB；歌手不匹配 → 给出候选供用户手动确认
    const first = await matcher.match(
      { artist: 'Beyond', title: '海阔天空', sources: { netease: { id: '99999' } } },
      { tryPlatform: true },
    )
    assert.equal(first.hit, null)
    assert.equal(first.candidates.length, 1)
    assert.equal(first.candidates[0].id, 'mb-cand-1')

    // 2. 在线歌单曲目没有 likes key，仍可通过 pick 选定刚才返回的候选并留档
    const picked = await matcher.match(
      { artist: 'Beyond', title: '海阔天空' },
      { pick: 'mb-cand-1' },
    )
    assert.equal(picked.level, 'pick')
    assert.equal(picked.hit.id, 'mb-cand-1')
    const core = createMediaCore({ storage, logger })
    assert.equal(await core.checkVerification(picked.hit), null)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('路由 POST /dsh-music/api/library/match 透传合法 sources 并过滤非法字段', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dshm-online-dl-route-'))
  try {
    const storage = createStorage({ dataDir: join(dir, 'data') })
    const logger = { warn: () => {} }
    /* 与 providers/qqmusic.js songDetails 同形：Map，原始字段 mid / name / singer[] / album / interval（秒） */
    const qq = {
      songDetails: async (mids) => {
        const m = new Map()
        m.set(String(mids[0]), { mid: String(mids[0]), name: '晴天', singer: [{ name: '周杰伦' }], album: { name: '叶惠美' }, interval: 269 })
        return m
      },
    }
    const platform = createPlatformVerifier({ qq, logger })
    const matcher = createMatch({ storage, platform, logger, fetchJson: async () => ({ recordings: [] }) })
    const ws = mockWebServer()
    registerMatchRoutes(ws, { match: matcher, logger })

    const r = await ws.call('POST', '/dsh-music/api/library/match', {
      artist: '周杰伦', title: '晴天', durationMs: 269000,
      sources: { qq: { id: '0039MnYb0qxYhV' }, unknown: { id: 'evil' } },
    })
    assert.equal(r.status, 200)
    assert.equal(r.json.level, 'platform')
    assert.equal(r.json.hit.verification.source, 'qq')
    assert.equal(r.json.hit.verification.url, 'https://y.qq.com/n/ryqq/songDetail/0039MnYb0qxYhV')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('likes.set 保留在线曲目携带的 sources，且无 verification 时仍只标 ♥ 不自动下载', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dshm-online-like-src-'))
  try {
    const storage = createStorage({ dataDir: join(dir, 'data') })
    const library = { snapshot: () => ({ tracks: [] }), ensureScanned: async () => {}, getRecord: () => null }
    let dlCalled = 0
    const download = { core: { checkVerification: async () => null }, archiveVerification: async () => {}, enqueue: () => { dlCalled++; return { snapshot: { runId: 'r1' } } } }
    const likes = createLikes({ storage, library, download, logger: { warn: () => {} } })

    const res = await likes.set({
      artist: '陈奕迅', title: '富士山下', durationMs: 259000,
      sources: { netease: { id: '65766' }, hacked: { id: 'x' } },
      liked: true,
    })
    assert.equal(res.liked, true)
    assert.equal(res.downloading, false)
    assert.equal(dlCalled, 0)

    const saved = await likes.get(res.key)
    assert.equal(saved.sources.netease.id, '65766')
    assert.equal(saved.sources.hacked, undefined)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
