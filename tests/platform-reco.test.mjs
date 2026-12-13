/** 平台推荐（网易云 / QQ / 汽水，host 侧只读）：
 *  - 三家 provider 的 dailySongs / recommendedPlaylists 归一化、去重、登录态失效（401）、降级通道（全程离线 mock fetchImpl）
 *  - SPECS 能力声明
 *  - createPlatformReco：能力表、按 provider+uid 隔离缓存、并发合并、切账号失效、部分失败与过期回退、401 清理、forget()、绝不泄露 cookie
 *  - registerPlatformRecoRoutes：三条只读/刷新路由与 400/405 边界
 *  node --test tests/platform-reco.test.mjs */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { createNetease } from '../bundle/host/providers/netease.js'
import { createQQMusic } from '../bundle/host/providers/qqmusic.js'
import { createQishui } from '../bundle/host/providers/qishui.js'
import { SPECS } from '../bundle/host/providers/index.js'
import { createStorage } from '../bundle/host/storage.js'
import { createAccounts } from '../bundle/host/accounts.js'
import { createPlatformReco, registerPlatformRecoRoutes } from '../bundle/host/platform-reco.js'

const reply = (json, status = 200) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(json) })
const quiet = { info() {}, warn() {}, error() {}, debug() {} }

/* ── 能力表 ── */

test('SPECS：网易云 / QQ 声明 dailySongs + recommendedPlaylists；汽水只有 dailySongs（推荐歌单接口未落地，靠能力声明降级）；其余平台不声明', () => {
  for (const id of ['netease', 'qq', 'qishui']) {
    const spec = SPECS.find((s) => s.id === id)
    assert.ok(spec, `缺 ${id}`)
    assert.equal(spec.caps.dailySongs, true, `${id} 应声明 dailySongs`)
    assert.equal(typeof spec.dailySongs, 'function', `${id} 的 dailySongs 应接线`)
  }
  for (const id of ['netease', 'qq']) assert.equal(SPECS.find((s) => s.id === id).caps.recommendedPlaylists, true)
  assert.equal(SPECS.find((s) => s.id === 'qishui').caps.recommendedPlaylists, false)
  assert.equal(SPECS.find((s) => s.id === 'qishui').recommendedPlaylists, undefined)
  for (const spec of SPECS.filter((s) => !['netease', 'qq', 'qishui'].includes(s.id))) {
    assert.ok(!spec.caps.dailySongs, `${spec.id} 不应声明 dailySongs`)
    assert.ok(!spec.caps.recommendedPlaylists, `${spec.id} 不应声明 recommendedPlaylists`)
  }
})

/* ── 网易云 ── */

function fakeNetease(handler) {
  const calls = []
  const netease = createNetease({
    fetchImpl: async (url, init) => {
      const rec = { url, form: Object.fromEntries(new URLSearchParams(init.body || '')) }
      calls.push(rec)
      return handler(rec, calls.length)
    },
  })
  return { netease, calls }
}

test('网易云每日推荐歌曲：v3 接口拆包、挂推荐理由、按 id 去重；未登录 301 → 401', async () => {
  const { netease, calls } = fakeNetease(({ url }) => {
    if (url.endsWith('/api/v3/discovery/recommend/songs')) {
      return reply({
        code: 200,
        data: {
          dailySongs: [
            { id: 101, name: '晴天', ar: [{ name: '周杰伦' }], al: { name: '叶惠美', picUrl: 'http://p1.music.126.net/a.jpg' }, dt: 269000, reason: '超78%人播放' },
            { id: 101, name: '晴天（重复）', ar: [{ name: '周杰伦' }], al: { name: '叶惠美' }, dt: 269000 },
            { id: 102, name: '夜曲', ar: [{ name: '周杰伦' }], al: { name: '十一月的萧邦', picUrl: 'https://p2.music.126.net/b.jpg' }, dt: 226000 },
          ],
          recommendReasons: [{ songId: 102, reason: '根据你的红心推荐' }],
        },
      })
    }
    return reply({ code: 404 })
  })
  const songs = await netease.dailySongs('MUSIC_U=secret_token')
  assert.equal(calls.length, 1)
  assert.equal(songs.length, 2)
  assert.deepEqual(songs[0], {
    platformId: '101', title: '晴天', artist: '周杰伦', album: '叶惠美',
    durationMs: 269000, coverUrl: 'https://p1.music.126.net/a.jpg', reason: '超78%人播放',
  })
  assert.deepEqual(songs[1], {
    platformId: '102', title: '夜曲', artist: '周杰伦', album: '十一月的萧邦',
    durationMs: 226000, coverUrl: 'https://p2.music.126.net/b.jpg', reason: '根据你的红心推荐',
  })

  const expired = fakeNetease(() => reply({ code: 301, message: '需要登录' }))
  await assert.rejects(expired.netease.dailySongs('MUSIC_U=expired'), (err) => err?.status === 401)
})

test('网易云每日推荐歌曲：v3 返回空或报错时自动退回 weapi 通道', async () => {
  const { netease, calls } = fakeNetease(({ url }) => {
    if (url.endsWith('/api/v3/discovery/recommend/songs')) return reply({ code: -460, message: 'cheating' })
    if (url.includes('/weapi/v3/discovery/recommend/songs')) {
      return reply({
        code: 200,
        data: {
          dailySongs: [
            { id: 201, name: '稻香', ar: [{ name: '周杰伦' }], al: { name: '魔杰座', picUrl: 'https://p1.music.126.net/c.jpg' }, dt: 223000, reason: '每日精选' },
          ],
        },
      })
    }
    return reply({ code: 500 })
  })
  const songs = await netease.dailySongs('MUSIC_U=ok')
  assert.equal(calls.length, 2)
  assert.match(calls[1].url, /\/weapi\/v3\/discovery\/recommend\/songs/)
  assert.equal(songs.length, 1)
  assert.equal(songs[0].platformId, '201')
})

test('网易云推荐歌单：解析 recommend 数组、规范化字段、301 → 401', async () => {
  const { netease } = fakeNetease(({ url }) => {
    if (url.endsWith('/api/v1/discovery/recommend/resource')) {
      return reply({
        code: 200,
        recommend: [
          { id: 9001, name: '深夜独立民谣', picUrl: 'http://p1.music.126.net/pl1.jpg', trackCount: 35, creator: { nickname: '云音乐雷达' }, copywriter: '根据你常听的歌手推荐', playcount: 120000 },
          { id: 9001, name: '重复歌单', picUrl: '', trackCount: 10 },
          { id: 9002, name: '爵士午后', picUrl: 'https://p1.music.126.net/pl2.jpg', trackCount: 22, creator: { nickname: '编辑部' } },
        ],
      })
    }
    return reply({ code: 404 })
  })
  const list = await netease.recommendedPlaylists('MUSIC_U=ok')
  assert.equal(list.length, 2)
  assert.deepEqual(list[0], {
    id: '9001', name: '深夜独立民谣', coverUrl: 'https://p1.music.126.net/pl1.jpg',
    trackCount: 35, creator: '云音乐雷达', reason: '根据你常听的歌手推荐', playCount: 120000,
  })
  assert.equal(list[1].id, '9002')
  assert.equal(list[1].reason, null)

  const expired = fakeNetease(() => reply({ code: 301 }))
  await assert.rejects(expired.netease.recommendedPlaylists('MUSIC_U=expired'), (err) => err?.status === 401)
})

/* ── QQ 音乐 ── */

const QQ_COOKIE = 'qm_keyst=abc; qqmusic_key=abc; uin=o0123456; qqmusic_uin=123456'

function fakeQQ(handler) {
  const calls = []
  const qq = createQQMusic({
    fetchImpl: async (url, init) => {
      let data = null
      try { data = JSON.parse(init?.body || 'null') } catch { data = null }
      const rec = { url, method: init?.method, module: data?.req_0?.module || '', data, cookie: init?.headers?.Cookie || '' }
      calls.push(rec)
      return handler(rec, calls.length)
    },
  })
  return { qq, calls }
}

test('QQ 音乐每日推荐歌曲：个人推荐 feed 的单曲架 → 归一化、去重、按专辑 mid 拼封面、挂推荐理由', async () => {
  const { qq, calls } = fakeQQ(({ module }) => {
    if (module === 'music.recommend.RecommendFeed') {
      return reply({
        code: 0,
        req_0: {
          code: 0,
          data: {
            v_shelf: [
              {
                title_template: '猜你喜欢',
                v_niche: [{
                  v_card: [
                    { id: 'c1', title: '任意', miscellany: { rcmd_reason: '根据你的收藏推荐' }, extra: { song_info: { mid: '001mid', name: '十年', singer: [{ name: '陈奕迅' }], album: { mid: '00alb1', name: '黑白灰' }, interval: 205 } } },
                    { id: 'c2', title: '任意', extra: { song_info: { mid: '001mid', name: '十年（重复）', singer: [{ name: '陈奕迅' }], album: { mid: '00alb1', name: '黑白灰' }, interval: 205 } } },
                  ],
                }],
              },
            ],
          },
        },
      })
    }
    return reply({ code: -1 })
  })
  const songs = await qq.dailySongs(QQ_COOKIE)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].method, 'POST')
  assert.match(calls[0].cookie, /qm_keyst=abc/)
  assert.match(calls[0].cookie, /uin=o0123456/)
  assert.deepEqual(songs, [{
    platformId: '001mid', title: '十年', artist: '陈奕迅', album: '黑白灰',
    durationMs: 205000, coverUrl: 'https://y.qq.com/music/photo_new/T002R300x300M00000alb1.jpg', reason: '根据你的收藏推荐',
  }])
})

test('QQ 音乐每日推荐歌曲：个人 feed 没给单曲时退回官方新歌推荐流', async () => {
  const { qq, calls } = fakeQQ(({ module }) => {
    if (module === 'music.recommend.RecommendFeed') return reply({ code: 0, req_0: { code: 0, data: { v_shelf: [] } } })
    if (module === 'newsong.NewSongServer') {
      return reply({ code: 0, req_0: { code: 0, data: { songlist: [{ mid: '002new', name: '新歌', singer: [{ name: '新人' }, { name: '客串' }], album: { mid: '00alb2', name: '新专' }, interval: 180 }] } } })
    }
    return reply({ code: -1 })
  })
  const songs = await qq.dailySongs(QQ_COOKIE)
  assert.deepEqual(calls.map((c) => c.module), ['music.recommend.RecommendFeed', 'newsong.NewSongServer'])
  assert.deepEqual(songs, [{
    platformId: '002new', title: '新歌', artist: '新人 / 客串', album: '新专',
    durationMs: 180000, coverUrl: 'https://y.qq.com/music/photo_new/T002R300x300M00000alb2.jpg', reason: '新歌推荐',
  }])
})

test('QQ 音乐推荐歌单：PlaylistSquare 推荐流解包、封面补全、去重', async () => {
  const { qq } = fakeQQ(({ module }) => {
    if (module === 'music.playlist.PlaylistSquare') {
      return reply({
        code: 0,
        req_0: {
          code: 0,
          data: {
            List: [
              { Playlist: { basic: { tid: 778899, title: '深夜华语精选', cover: { big_url: 'https://qpic.y.qq.com/pl.jpg' }, song_cnt: 48, play_cnt: 56000, rcmdcontent: '编辑精选', creator: { nick: 'QQ音乐官方' } } } },
              { Playlist: { basic: { tid: 778899, title: '重复', song_cnt: 1 } } },
              { Playlist: { basic: { tid: 0, title: '脏数据' } } },
            ],
          },
        },
      })
    }
    return reply({ code: -1 })
  })
  const pls = await qq.recommendedPlaylists(QQ_COOKIE)
  assert.deepEqual(pls, [{
    id: '778899', name: '深夜华语精选', coverUrl: 'https://qpic.y.qq.com/pl.jpg',
    trackCount: 48, playCount: 56000, reason: '编辑精选', creator: 'QQ音乐官方',
  }])
})

test('QQ 音乐：登录失效（code 1000）→ 401；未登录直接 401 且不发请求', async () => {
  const expired = fakeQQ(() => reply({ code: 1000 }))
  await assert.rejects(expired.qq.dailySongs(QQ_COOKIE), (err) => err?.status === 401)
  await assert.rejects(expired.qq.recommendedPlaylists(QQ_COOKIE), (err) => err?.status === 401)
  const none = fakeQQ(() => reply({}))
  await assert.rejects(none.qq.dailySongs(''), (err) => err?.status === 401)
  await assert.rejects(none.qq.recommendedPlaylists(undefined), (err) => err?.status === 401)
  assert.equal(none.calls.length, 0)
})

/* ── 汽水音乐 ── */

function fakeQishui(handler) {
  const calls = []
  const qishui = createQishui({
    fetchImpl: async (url, init) => {
      calls.push(url)
      return handler(url, init)
    },
  })
  return { qishui, calls }
}

test('汽水音乐每日推荐歌曲：PC 推荐 feed 拆包（entity.track_wrapper）、去重、封面、推荐理由', async () => {
  const { qishui, calls } = fakeQishui((url) => {
    if (url.includes('/luna/pc/feed/song-tab')) {
      return reply({
        status_code: 0,
        items: [
          { entity: { track_wrapper: { track: { id: 'qs1001', name: '春风十里', duration: 376000, artists: [{ name: '鹿先森乐队' }], album: { name: '所有的酒，都不如你', url_cover: 'https://p3.douyinpic.com/a.jpg' } }, reason: '汽水为你推荐' } } },
          { entity: { track_wrapper: { track: { id: 'qs1001', name: '春风十里（重复）', artists: [] }, reason: '重复' } } },
          { track: { id: 'qs1002', name: '直接平铺的曲目', duration: 200000, artists: [{ name: '某人' }], album: { name: '专辑' } }, reason: '' },
          { junk: true },
        ],
      })
    }
    return reply({ status_code: 0 })
  })
  const songs = await qishui.dailySongs('sessionid=s1')
  assert.equal(calls.length, 1)
  assert.deepEqual(songs, [
    {
      platformId: 'qs1001', title: '春风十里', artist: '鹿先森乐队', album: '所有的酒，都不如你',
      durationMs: 376000, coverUrl: 'https://p3.douyinpic.com/a.jpg', reason: '汽水为你推荐',
    },
    { platformId: 'qs1002', title: '直接平铺的曲目', artist: '某人', album: '专辑', durationMs: 200000, coverUrl: null, reason: null },
  ])
})

test('汽水音乐每日推荐歌曲：count 上限 40；登录失效 1000016 → 401；未登录直接 401 不发请求', async () => {
  const seen = []
  const { qishui } = fakeQishui((_url, init) => {
    seen.push(JSON.parse(init?.body || '{}'))
    return reply({ status_code: 0, items: [] })
  })
  await qishui.dailySongs('sessionid=s1', { count: 999 })
  assert.equal(seen[0].count, 40)
  const expired = fakeQishui(() => reply({ status_code: 1000016, status_info: { status_msg: '登录状态已失效' } }))
  await assert.rejects(expired.qishui.dailySongs('sessionid=bad'), (err) => err?.status === 401)
  const none = fakeQishui(() => reply({ status_code: 0 }))
  await assert.rejects(none.qishui.dailySongs(''), (err) => err?.status === 401)
  assert.equal(none.calls.length, 0)
})

/* ── 聚合服务与按账号隔离缓存 ── */

async function mkEnv(t, providerOverrides = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dshm-preco-'))
  let platformReco = null
  t.after(async () => {
    await platformReco?.flush?.().catch(() => {})
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  })
  const storage = createStorage({ dataDir: dir })
  await storage.ready
  const accounts = createAccounts({ storage, logger: quiet })
  const calls = { netease: { s: 0, p: 0 }, qq: { s: 0, p: 0 }, qishui: { s: 0, p: 0 } }
  const providers = {
    netease: {
      dailySongs: async (cookie) => {
        calls.netease.s++
        return [{ platformId: 'n1', title: '云歌1', artist: '歌手A', album: '专A', durationMs: 200000, coverUrl: null, reason: `来自:${cookie ? '已登' : '空'}` }]
      },
      recommendedPlaylists: async () => {
        calls.netease.p++
        return [{ id: 'np1', name: '云推荐单', coverUrl: null, trackCount: 15, creator: '官方', reason: '猜你喜欢', playCount: 100 }]
      },
    },
    qq: {
      dailySongs: async () => { calls.qq.s++; return [{ platformId: 'q1', title: 'Q歌1', artist: '歌手B', album: '', durationMs: 180000, coverUrl: null, reason: null }] },
      recommendedPlaylists: async () => { calls.qq.p++; return [] },
    },
    qishui: {
      dailySongs: async () => { calls.qishui.s++; return [] },
      recommendedPlaylists: async () => { calls.qishui.p++; return [] },
    },
    ...providerOverrides,
  }
  platformReco = createPlatformReco({ accounts, storage, providers, logger: quiet })
  return { dir, storage, accounts, providers, calls, platformReco }
}

test('createPlatformReco：未登录不打外网；已登录按 provider+uid 缓存落盘、合并并发、强制刷新、切账号失效、forget 清内存、不漏 cookie', async (t) => {
  const { dir, accounts, calls, platformReco } = await mkEnv(t)

  const { platforms: list0 } = await platformReco.platforms()
  assert.deepEqual(list0.map((p) => p.id), ['netease', 'qq', 'qishui'])
  assert.ok(list0.every((p) => p.signedIn === false && p.caps.dailySongs))
  assert.equal(list0.find((p) => p.id === 'netease').cachedAt, null)

  const unauth = await platformReco.get('netease')
  assert.equal(unauth.signedIn, false)
  assert.deepEqual(unauth.songs, [])
  assert.deepEqual(unauth.playlists, [])
  assert.equal(calls.netease.s, 0)

  await accounts.set('netease', { uid: 'u1', nickname: '甲', cookie: 'MUSIC_U=TOP_SECRET_COOKIE' })
  // 并发两次请求只打一次 provider
  const [r1, r2] = await Promise.all([platformReco.get('netease'), platformReco.get('netease')])
  assert.equal(calls.netease.s, 1)
  assert.equal(calls.netease.p, 1)
  assert.equal(r1.signedIn, true)
  assert.equal(r1.songs.length, 1)
  assert.equal(r1.playlists.length, 1)
  assert.equal(r2.songs[0].platformId, 'n1')
  assert.ok(!JSON.stringify(r1).includes('TOP_SECRET_COOKIE'), '响应体严禁泄露 cookie')

  // 落盘文件存在且同样不含 cookie
  await platformReco.flush()
  const rawDisk = await readFile(join(dir, 'cache', 'reco', 'platforms.json'), 'utf8')
  assert.ok(!rawDisk.includes('TOP_SECRET_COOKIE'), '缓存落盘严禁含 cookie')

  // 命中缓存不再请求 provider
  const r3 = await platformReco.get('netease')
  assert.equal(r3.cached, true)
  assert.equal(calls.netease.s, 1)

  // force=true 绕过缓存
  const r4 = await platformReco.get('netease', { force: true })
  assert.equal(r4.cached, false)
  assert.equal(calls.netease.s, 2)

  // 切账号（uid 变化）→ 旧缓存立即失效，重拉
  await accounts.set('netease', { uid: 'u2', nickname: '乙', cookie: 'MUSIC_U=OTHER' })
  const r5 = await platformReco.get('netease')
  assert.equal(r5.nickname, '乙')
  assert.equal(calls.netease.s, 3)

  // forget() 清空内存后，从磁盘仍可恢复，磁盘删除后则重拉
  await platformReco.flush()
  platformReco.forget()
  await rm(join(dir, 'cache', 'reco', 'platforms.json'), { force: true })
  const r6 = await platformReco.get('netease')
  assert.equal(r6.cached, false)
  assert.equal(calls.netease.s, 4)

  // 未知平台 → 400
  await assert.rejects(platformReco.get('unknown'), (err) => err?.status === 400)
})

test('createPlatformReco：部分子接口失败保留可用结果；全失败但有旧缓存时退回 stale；401 返回 authExpired 并清缓存', async (t) => {
  let failPlaylists = true
  let failSongs = false
  let auth401 = false
  const { accounts, platformReco } = await mkEnv(t, {
    netease: {
      dailySongs: async () => {
        if (auth401) throw Object.assign(new Error('登录已过期'), { status: 401 })
        if (failSongs) throw new Error('上游限流')
        return [{ platformId: 'n1', title: '曲一', artist: '歌手', album: '', durationMs: 120000, coverUrl: null, reason: null }]
      },
      recommendedPlaylists: async () => {
        if (auth401) throw Object.assign(new Error('登录已过期'), { status: 401 })
        if (failPlaylists) throw new Error('歌单接口暂时不可用')
        return [{ id: 'p1', name: '推荐单', coverUrl: null, trackCount: 5, creator: '官方', reason: null, playCount: 0 }]
      },
    },
  })
  await accounts.set('netease', { uid: 'u1', nickname: '甲', cookie: 'MUSIC_U=ok' })

  const partial = await platformReco.get('netease')
  assert.equal(partial.signedIn, true)
  assert.equal(partial.songs.length, 1)
  assert.deepEqual(partial.playlists, [])
  assert.match(String(partial.partialError), /歌单接口暂时不可用/)

  // 强制刷新时全部失败 → 回退旧缓存并标 stale
  failSongs = true
  const stale = await platformReco.get('netease', { force: true })
  assert.equal(stale.stale, true)
  assert.equal(stale.cached, true)
  assert.equal(stale.songs.length, 1)
  assert.match(String(stale.partialError), /上游限流/)

  // 登录过期（401）→ 不给旧数据，返回 authExpired: true
  auth401 = true
  const expired = await platformReco.get('netease', { force: true })
  assert.equal(expired.signedIn, false)
  assert.equal(expired.authExpired, true)
  assert.deepEqual(expired.songs, [])
})

/* ── HTTP 路由 ── */

test('registerPlatformRecoRoutes：三条路由行为与 400/405 校验', async (t) => {
  const { accounts, platformReco } = await mkEnv(t)
  await accounts.set('netease', { uid: 'u1', nickname: '甲', cookie: 'MUSIC_U=ok' })
  const routes = new Map()
  const webServer = { register(r) { routes.set(r.path, r.handler); return () => routes.delete(r.path) } }
  const disposers = registerPlatformRecoRoutes(webServer, { platformReco, logger: quiet })
  assert.equal(disposers.length, 3)

  async function call(method, url, body) {
    const pathname = url.split('?')[0]
    const handler = routes.get(pathname)
    assert.ok(handler, `未注册 ${pathname}`)
    const buf = body == null ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
    const req = Readable.from(buf ? [buf] : [])
    req.method = method
    req.url = url
    req.headers = { host: '127.0.0.1:3080', ...(buf ? { 'content-type': 'application/json', 'content-length': String(buf.length) } : {}) }
    const chunks = []
    const res = {
      statusCode: 200, headers: {},
      writeHead(s, h) { this.statusCode = s; Object.assign(this.headers, h || {}) },
      end(c) { if (c) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c))) },
    }
    await handler(req, res)
    const text = Buffer.concat(chunks).toString('utf8')
    return { status: res.statusCode, body: text ? JSON.parse(text) : null }
  }

  const rList = await call('GET', '/dsh-music/api/reco/platforms')
  assert.equal(rList.status, 200)
  assert.equal(rList.body.platforms.find((p) => p.id === 'netease').signedIn, true)
  assert.equal((await call('POST', '/dsh-music/api/reco/platforms', {})).status, 405)

  const rOne = await call('GET', '/dsh-music/api/reco/platform?provider=netease')
  assert.equal(rOne.status, 200)
  assert.equal(rOne.body.songs.length, 1)
  assert.equal(rOne.body.playlists.length, 1)
  assert.equal((await call('GET', '/dsh-music/api/reco/platform')).status, 400)
  assert.equal((await call('GET', '/dsh-music/api/reco/platform?provider=bogus')).status, 400)
  assert.equal((await call('POST', '/dsh-music/api/reco/platform?provider=netease', {})).status, 405)

  const rRef = await call('POST', '/dsh-music/api/reco/platform/refresh', { provider: 'netease' })
  assert.equal(rRef.status, 200)
  assert.equal(rRef.body.cached, false)
  assert.equal((await call('POST', '/dsh-music/api/reco/platform/refresh', { provider: 'bogus' })).status, 400)
  assert.equal((await call('GET', '/dsh-music/api/reco/platform/refresh')).status, 405)

  for (const d of disposers) d()
  assert.equal(routes.size, 0)
})
