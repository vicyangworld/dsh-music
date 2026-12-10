/** §3.17 各平台收藏的歌单（host 侧，只读）。
 *   三家 provider 的 userPlaylists / playlistTracks 归一化（不联网：假的 fetchImpl，照 2026-12-10 实测的回包形状造数据）、
 *   注册表调用形状、online-playlists.js 的登录态 / 缓存 / 并发 / 参数校验、两条只读路由、status 里的能力声明。
 *   node --test tests/online-playlists.test.mjs */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createNetease } from '../bundle/host/providers/netease.js'
import { createQQMusic } from '../bundle/host/providers/qqmusic.js'
import { coverOf, createQishui } from '../bundle/host/providers/qishui.js'
import { SPECS } from '../bundle/host/providers/index.js'
import { createLikedSync } from '../bundle/host/liked-sync.js'
import { PAGE_MAX, PLAYLIST_ID_RE, createOnlinePlaylists, playlistDeclarations, registerOnlinePlaylistRoutes } from '../bundle/host/online-playlists.js'

const reply = (json, status = 200) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(json) })

/* ── 网易云 ── */

function fakeNetease(handler) {
  const calls = []
  const netease = createNetease({
    fetchImpl: async (url, init) => {
      const rec = { url, form: Object.fromEntries(new URLSearchParams(init.body)) }
      calls.push(rec)
      return handler(rec, calls.length)
    },
  })
  return { netease, calls }
}
const npl = (id, name, extra = {}) => ({ id, name, coverImgUrl: 'https://p1.music.126.net/x.jpg', trackCount: 3, creator: { userId: 1, nickname: '我' }, specialType: 0, ...extra })

test('网易云我的歌单：分「我建的 / 我收藏的」两组，「我喜欢的音乐」不进来；more 为真接着翻', async () => {
  const own = Array.from({ length: 100 }, (_, i) => npl(1000 + i, `自建${i}`))
  const first = [
    ...own,
    npl(5, '我喜欢的音乐', { specialType: 5 }),
    npl(7, '别人建的', { creator: { userId: 2, nickname: '路人' }, subscribed: true }),
    npl(9, '深夜喜欢的音乐', { creator: { userId: 2, nickname: '路人' } }),
  ]
  const { netease, calls } = fakeNetease(({ form }) => reply({ code: 200, more: form.offset === '0', playlist: form.offset === '0' ? first : [npl(8, '年度歌单', { specialType: 20 })] }))
  const out = await netease.userPlaylists('MUSIC_U=xx', '1')
  assert.equal(calls.length, 2)
  assert.equal(calls[0].url, 'https://music.163.com/api/user/playlist')
  assert.deepEqual({ uid: calls[0].form.uid, limit: calls[0].form.limit, offset: calls[0].form.offset }, { uid: '1', limit: '100', offset: '0' })
  assert.equal(calls[1].form.offset, '103')
  assert.equal(out.length, 103)
  assert.equal(out.filter((p) => p.kind === 'own').length, 101, '100 张自建 + 年度歌单（specialType 20 也是我建的）')
  assert.deepEqual(out.filter((p) => p.kind === 'collect').map((p) => p.id), ['7', '9'], '别人建的即使叫「…喜欢的音乐」也留着')
  assert.ok(!out.some((p) => p.id === '5'))
  assert.deepEqual(out[100], { id: '7', name: '别人建的', coverUrl: 'https://p1.music.126.net/x.jpg', trackCount: 3, kind: 'collect', creator: '路人', specialType: 0 })
  assert.deepEqual(out[102], { id: '8', name: '年度歌单', coverUrl: 'https://p1.music.126.net/x.jpg', trackCount: 3, kind: 'own', creator: '我', specialType: 20 })
})

test('网易云歌单曲目：首页用 tracks，往后翻用 trackIds + 歌曲详情，more 跟全量走', async () => {
  const ids = Array.from({ length: 250 }, (_, i) => 10000 + i)
  const first100 = ids.slice(0, 100).map((id) => ({ id, name: `歌${id}`, ar: [{ id: 1, name: '歌手' }], al: { id: 1, name: '专辑', picUrl: 'https://p1.music.126.net/a.jpg' }, dt: 180000 }))
  const { netease, calls } = fakeNetease(({ url, form }) => {
    if (url.endsWith('/api/v6/playlist/detail')) {
      return reply({ code: 200, playlist: { id: Number(form.id), name: '健身歌曲', coverImgUrl: 'https://p1.music.126.net/c.jpg', trackCount: 250, trackIds: ids.map((id) => ({ id, at: 1 })), tracks: first100 } })
    }
    if (url.endsWith('/api/v3/song/detail')) {
      const want = JSON.parse(form.c).map((x) => x.id)
      return reply({ code: 200, songs: want.map((id) => ({ id, name: `歌${id}`, ar: [{ name: '歌手' }], al: { name: '专辑' }, dt: 200000 })) })
    }
  })
  const p1 = await netease.playlistTracks('MUSIC_U=xx', '19572456', { offset: 0, limit: 100 })
  assert.deepEqual(p1.playlist, { id: '19572456', name: '健身歌曲', coverUrl: 'https://p1.music.126.net/c.jpg', trackCount: 250 })
  assert.equal(p1.tracks.length, 100)
  assert.equal(p1.more, true)
  assert.deepEqual(p1.tracks[0], { platformId: '10000', title: '歌10000', artist: '歌手', album: '专辑', durationMs: 180000, coverUrl: 'https://p1.music.126.net/a.jpg' })
  assert.equal(calls.length, 1, '首页只问一次')
  const p2 = await netease.playlistTracks('MUSIC_U=xx', '19572456', { offset: 100, limit: 100 })
  assert.equal(calls.length, 3, '往后翻：详情一次 + 歌曲详情一次')
  assert.equal(calls[1].form.n, '200')
  assert.deepEqual(JSON.parse(calls[2].form.c).slice(0, 2), [{ id: 10100 }, { id: 10101 }])
  assert.equal(p2.tracks.length, 100)
  assert.deepEqual(p2.tracks[0], { platformId: '10100', title: '歌10100', artist: '歌手', album: '专辑', durationMs: 200000, coverUrl: null })
  assert.equal(p2.offset, 100)
  assert.equal(p2.more, true)
  const p3 = await netease.playlistTracks('MUSIC_U=xx', '19572456', { offset: 200, limit: 100 })
  assert.equal(p3.tracks.length, 50)
  assert.equal(p3.more, false)
  await assert.rejects(netease.playlistTracks('MUSIC_U=xx', 'abc'), (err) => Boolean(err) && err.status === 400)
})

/* ── QQ 音乐 ── */

const QQ_COOKIE = 'qm_keyst=abc; qqmusic_key=abc; uin=o0123456; qqmusic_uin=123456'

function fakeQQ(handler) {
  const calls = []
  const qq = createQQMusic({
    fetchImpl: async (url) => {
      const u = new URL(url)
      const raw = u.searchParams.get('data')
      const rec = { url, path: u.pathname, query: u.searchParams, data: raw ? JSON.parse(raw) : null }
      calls.push(rec)
      const out = handler(rec, calls.length)
      return out === undefined ? reply({ code: -1 }) : out
    },
  })
  return { qq, calls }
}
const qqSong = (mid, name, i) => ({ id: 100 + i, mid, name, singer: [{ name: '歌手' }], album: { mid: '001abc', name: '专辑' }, interval: 200 })

test('QQ 我的歌单：只有自建一组；「我喜欢」(dirid 201) 和取不到曲目的虚拟歌单 (tid 0) 不进来', async () => {
  const { qq, calls } = fakeQQ(() => reply({ code: 0, data: { hostname: '某人', disslist: [
    { tid: 0, dirid: 205, diss_name: 'QZone背景音乐', diss_cover: 'http://y.gtimg.cn/a.jpg', song_cnt: 4 },
    { tid: 801, dirid: 201, diss_name: '我喜欢', diss_cover: '', song_cnt: 9 },
    { tid: 8815532426, dirid: 14, diss_name: '儿歌', diss_cover: '/music/photo_new/a.jpg', song_cnt: 3 },
  ] } }))
  const out = await qq.userPlaylists(QQ_COOKIE)
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /fcg_user_created_diss\?/)
  assert.deepEqual(out, [{ id: '8815532426', name: '儿歌', coverUrl: 'https://y.qq.com/music/photo_new/a.jpg', trackCount: 3, kind: 'own', creator: '某人', specialType: 14 }])
})

test('QQ 我的歌单：登录态失效 → 401', async () => {
  const { qq } = fakeQQ(() => reply({ code: 1000 }))
  await assert.rejects(qq.userPlaylists(QQ_COOKIE), (err) => Boolean(err) && err.status === 401)
})

test('QQ 歌单曲目：musicu 按 song_begin / song_num 取一页，dirinfo 给歌单名和封面，曲目带专辑封面', async () => {
  const list = Array.from({ length: 3 }, (_, i) => qqSong(`00${i}`, `歌${i}`, i))
  const { qq, calls } = fakeQQ(() => reply({ code: 0, req_0: { code: 0, data: { code: 0, dirinfo: { title: '儿歌', picurl: 'https://y.gtimg.cn/p.jpg', song_num: 3 }, songlist: list, total_song_num: 3 } } }))
  const out = await qq.playlistTracks(QQ_COOKIE, '8815532426', { offset: 0, limit: 100 })
  assert.equal(calls[0].path, '/cgi-bin/musicu.fcg')
  assert.deepEqual(calls[0].data.req_0.param, { disstid: 8815532426, song_begin: 0, song_num: 100, userinfo: 1, tag: 1, orderlist: 1 })
  assert.deepEqual(out.playlist, { id: '8815532426', name: '儿歌', coverUrl: 'https://y.gtimg.cn/p.jpg', trackCount: 3 })
  assert.equal(out.tracks.length, 3)
  assert.equal(out.more, false)
  assert.equal(out.offset, 0)
  assert.deepEqual(out.tracks[0], { platformId: '000', title: '歌0', artist: '歌手', album: '专辑', durationMs: 200000, likedAt: null, coverUrl: 'https://y.qq.com/music/photo_new/T002R300x300M000001abc.jpg' })
})

test('QQ 歌单曲目：第二页按 song_begin 接着取；第一页新接口挂了 → 退回旧接口（旧接口说登录失效就原样 401）；往后翻失败不兜底', async () => {
  let musicuDown = false
  const { qq, calls } = fakeQQ(({ path, data }) => {
    if (path === '/cgi-bin/musicu.fcg') {
      if (musicuDown) return reply({ code: 0, req_0: { code: 0, data: { code: -1 } } })
      return reply({ code: 0, req_0: { code: 0, data: { code: 0, dirinfo: { title: '儿歌' }, songlist: [qqSong('103', '歌3', 3)], total_song_num: 103 } } })
    }
    return reply({ code: 1000 })
  })
  const p2 = await qq.playlistTracks(QQ_COOKIE, '8815532426', { offset: 100, limit: 100 })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].data.req_0.param.song_begin, 100)
  assert.deepEqual(p2.tracks.map((t) => t.platformId), ['103'])
  assert.equal(p2.offset, 100)
  assert.equal(p2.more, true, '100 + 1 < 103，后面还有')

  musicuDown = true
  await assert.rejects(qq.playlistTracks(QQ_COOKIE, '8815532426', { offset: 0, limit: 100 }), (err) => Boolean(err) && err.status === 401)
  assert.equal(calls.length, 3, '新接口一次 + 旧接口一次')
  assert.match(calls[2].path, /fcg_ucc_getcdinfo_byids_cp\.fcg$/)

  const before = calls.length
  await assert.rejects(qq.playlistTracks(QQ_COOKIE, '8815532426', { offset: 100, limit: 100 }), (err) => Boolean(err) && err.status === 502)
  assert.equal(calls.length, before + 1, '往后翻失败不再退回旧接口')
  await assert.rejects(qq.playlistTracks(QQ_COOKIE, 'x1'), (err) => Boolean(err) && err.status === 400)
})

test('QQ 歌单曲目：旧接口兜底拿到整张歌单 → 切出第一页，歌单名取 dissname', async () => {
  const { qq, calls } = fakeQQ(({ path }) => (path === '/cgi-bin/musicu.fcg'
    ? reply({ code: 0, req_0: { code: 0, data: { code: -1 } } })
    : reply({ code: 0, cdlist: [{ dissname: '旧接口歌单', logo: 'https://y.gtimg.cn/l.jpg', songnum: 2, songlist: [qqSong('010', '甲', 0), qqSong('011', '乙', 1), qqSong('012', '丙', 2)] }] })))
  const out = await qq.playlistTracks(QQ_COOKIE, '8815532426', { offset: 0, limit: 2 })
  assert.equal(calls.length, 2)
  assert.deepEqual(out.playlist, { id: '8815532426', name: '旧接口歌单', coverUrl: 'https://y.gtimg.cn/l.jpg', trackCount: 2 })
  assert.deepEqual(out.tracks.map((t) => t.platformId), ['010', '011'])
  assert.equal(out.more, false)
})

/* ── 汽水音乐 ── */

function fakeQishui(handler) {
  const calls = []
  const clock = { t: 1_000_000 }
  const qs = createQishui({
    sweepMs: 0,
    now: () => clock.t,
    fetchImpl: async (url) => {
      const u = new URL(url)
      const rec = { url, path: u.pathname, query: u.searchParams }
      calls.push(rec)
      const out = handler(rec, calls.length)
      return out === undefined ? reply({}) : out
    },
  })
  return { qs, calls, clock }
}
const qsTrack = (i) => ({ type: 'track', entity: { track_wrapper: { track: { id: `900${i}`, name: `歌${i}`, artists: [{ name: '歌手' }], album: { id: 1, name: '专辑', url_cover: { uri: 'x', urls: ['https://p3.douyinpic.com/a.jpg'] } }, duration: 180000 } } } })

test('汽水我的歌单：跳过「我喜欢的音乐」，封面取 urls[0]；只有自建一组', async () => {
  const { qs, calls } = fakeQishui(() => reply({ playlists: [
    { id: '7701997423028158491', title: '我喜欢的音乐', url_cover: { urls: ['https://p3.douyinpic.com/l.jpg'] }, count_tracks: 5, owner: { id: 1, nickname: '树瓜' }, type: 1 },
    { id: '7701991681020903458', title: '抖音收藏的音乐', url_cover: { uri: 'x', urls: ['https://p3.douyinpic.com/d.jpg'] }, count_tracks: 1, owner: { id: 1, nickname: '树瓜' }, type: 4 },
  ], total_num: 2 }))
  const out = await qs.userPlaylists('sessionid=xx')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/luna/pc/me/playlist')
  assert.equal(calls[0].query.get('count'), '100')
  assert.deepEqual(out, [{ id: '7701991681020903458', name: '抖音收藏的音乐', coverUrl: 'https://p3.douyinpic.com/d.jpg', trackCount: 1, kind: 'own', creator: '树瓜', specialType: 4 }])
  qs.dispose()
})

test('汽水歌单曲目：游标翻完整张再按 offset 切；五分钟内再翻走缓存，过期重拉', async () => {
  const page1 = Array.from({ length: 100 }, (_, i) => qsTrack(i))
  const page2 = Array.from({ length: 5 }, (_, i) => qsTrack(100 + i))
  const { qs, calls, clock } = fakeQishui(({ query }) => {
    if (query.get('playlist_id') !== '7701991681020903458') return reply({ playlists: [] })
    return query.get('cursor') ? reply({ next_cursor: '', has_more: 0, media_resources: page2 }) : reply({ next_cursor: '100', playlist: { title: '抖音收藏的音乐', count_tracks: 105 }, media_resources: page1 })
  })
  const p1 = await qs.playlistTracks('sessionid=xx', '7701991681020903458', { offset: 0, limit: 100 })
  assert.equal(calls.length, 2, '整张翻完：两页')
  assert.equal(calls[1].query.get('cursor'), '100')
  assert.deepEqual(p1.playlist, { id: '7701991681020903458', name: '抖音收藏的音乐', coverUrl: null, trackCount: 105 })
  assert.equal(p1.tracks.length, 100)
  assert.equal(p1.more, true)
  assert.deepEqual(p1.tracks[0], { platformId: '9000', title: '歌0', artist: '歌手', album: '专辑', durationMs: 180000, likedAt: null, coverUrl: 'https://p3.douyinpic.com/a.jpg' })
  const p2 = await qs.playlistTracks('sessionid=xx', '7701991681020903458', { offset: 100, limit: 100 })
  assert.equal(calls.length, 2, '第二页走缓存')
  assert.equal(p2.tracks.length, 5)
  assert.equal(p2.more, false)
  assert.equal(p2.tracks[0].platformId, '900100')
  clock.t += 5 * 60 * 1000 + 1
  await qs.playlistTracks('sessionid=xx', '7701991681020903458', { offset: 0, limit: 100 })
  assert.equal(calls.length, 4, '缓存过期重拉')
  await assert.rejects(qs.playlistTracks('sessionid=xx', '12a'), (err) => Boolean(err) && err.status === 400)
  qs.dispose()
})

test('封面归一：{ urls:[…] } 或字符串；协议相对补 https:，其余相对路径不认', () => {
  assert.equal(coverOf({ urls: ['https://a/1.jpg', 'https://a/2.jpg'] }), 'https://a/1.jpg')
  assert.equal(coverOf('//p3.douyinpic.com/a.jpg'), 'https://p3.douyinpic.com/a.jpg')
  assert.equal(coverOf('img/a.jpg'), null)
  assert.equal(coverOf({ urls: [] }), null)
  assert.equal(coverOf(null), null)
})

/* ── 注册表调用形状 ── */

test('注册表：三家都声明了歌单能力；调用形状按平台各自的方法来', async () => {
  const seen = []
  const spy = {
    userPlaylists: async (...args) => { seen.push(['userPlaylists', ...args]); return [] },
    playlistTracks: async (...args) => { seen.push(['playlistTracks', ...args]); return { playlist: {}, tracks: [], offset: 0, more: false } },
  }
  const account = { uid: '7', nickname: '我', cookie: 'c' }
  const out = []
  for (const spec of SPECS) {
    out.push([spec.id, spec.caps.userPlaylists, spec.caps.playlistKinds])
    await spec.userPlaylists(spy, account)
    await spec.playlistTracks(spy, account, '42', { offset: 10, limit: 20 })
  }
  assert.deepEqual(out, [['netease', true, ['own', 'collect']], ['qq', true, ['own']], ['qishui', true, ['own']]])
  assert.deepEqual(seen[0], ['userPlaylists', 'c', '7'])
  assert.deepEqual(seen[1], ['playlistTracks', 'c', '42', { offset: 10, limit: 20 }])
  assert.deepEqual(seen[2], ['userPlaylists', 'c'], 'QQ 的歌单列表只认 Cookie')
  assert.deepEqual(seen[3], ['playlistTracks', 'c', '42', { offset: 10, limit: 20 }])
  assert.deepEqual(seen[4], ['userPlaylists', 'c'], '汽水的歌单列表也只认 Cookie')
})

/* ── online-playlists 服务 ── */

function rig() {
  const clock = { t: 1_000_000 }
  const store = { netease: { uid: '1', nickname: '我', cookie: 'c', loginAt: 1 } }
  const hits = { list: 0, tracks: 0, args: null, page: null }
  let gate = null
  let boom = false
  const instances = {
    netease: {
      async userPlaylists(cookie, uid) {
        hits.list += 1
        hits.args = [cookie, uid]
        if (gate) await gate
        if (boom) throw new Error('boom')
        return [
          { id: '11', name: '甲', coverUrl: 'https://x/a.jpg', trackCount: 2, kind: 'collect', creator: '别人', specialType: 0 },
          { id: 'bad id!', name: '乙' },
          null,
        ]
      },
      async playlistTracks(cookie, id, page) {
        hits.tracks += 1
        hits.page = page
        return {
          playlist: { id, name: '甲', coverUrl: 'ftp://x', trackCount: 2 },
          tracks: [
            { platformId: 1, title: '歌', artist: '', album: '', durationMs: 'abc', coverUrl: 'https://x/c.jpg' },
            { platformId: 2, title: '乙', durationMs: 0 },
            null,
          ],
          offset: page.offset,
          more: 1,
        }
      },
    },
  }
  const accounts = { get: async (p) => store[p] || null, summary: async () => ({}) }
  const online = createOnlinePlaylists({ accounts, providers: instances, logger: null, now: () => clock.t })
  return { online, store, instances, hits, clock, setGate: (p) => { gate = p }, setBoom: (v) => { boom = v } }
}

test('在线歌单：没登录 401、未知平台 404、平台实例不在 503；这些都不打平台', async () => {
  const { online, hits } = rig()
  await assert.rejects(online.list('qq'), (err) => err.status === 401 && err.message === '请先登录QQ 音乐')
  await assert.rejects(online.list('kugou'), (err) => err.status === 404)
  await assert.rejects(online.tracks('kugou', '1'), (err) => err.status === 404)
  assert.equal(hits.list, 0)
  assert.equal(hits.tracks, 0)
  const noInstance = createOnlinePlaylists({ accounts: { get: async () => ({ uid: '1' }) }, providers: {}, logger: null })
  await assert.rejects(noInstance.list('netease'), (err) => err.status === 503 && err.message === '网易云音乐登录未启用')
})

test('在线歌单列表：按账号 uid 缓存五分钟；换账号 / 过期 / 清缓存才重拉', async () => {
  const { online, store, hits, clock } = rig()
  const a = await online.list('netease')
  assert.deepEqual(hits.args, ['c', '1'])
  assert.deepEqual(a, [{ id: '11', name: '甲', coverUrl: 'https://x/a.jpg', trackCount: 2, kind: 'collect', creator: '别人', specialType: 0 }], 'id 不合法的和非对象条目被丢掉')
  assert.deepEqual(await online.list('netease'), a)
  assert.equal(hits.list, 1, '五分钟内走缓存')
  clock.t += 5 * 60 * 1000
  assert.equal(hits.list, 1, '刚好五分钟还认缓存')
  clock.t += 1
  await online.list('netease')
  assert.equal(hits.list, 2, '过期重拉')
  store.netease = { uid: '2', nickname: '别的账号', cookie: 'd', loginAt: 2 }
  await online.list('netease')
  assert.equal(hits.list, 3, '换账号重拉')
  assert.deepEqual(hits.args, ['d', '2'])
  await online.list('netease')
  assert.equal(hits.list, 3)
  online.invalidate('netease')
  await online.list('netease')
  assert.equal(hits.list, 4, '显式清缓存重拉')
})

test('在线歌单列表：同一平台同时来几条只打平台一次', async () => {
  const { online, hits, setGate } = rig()
  let release
  setGate(new Promise((resolve) => { release = resolve }))
  const first = online.list('netease')
  const second = online.list('netease')
  release()
  setGate(null)
  const [a, b] = await Promise.all([first, second])
  assert.equal(a, b, '两条拿到的是同一份')
  assert.equal(hits.list, 1)
  await online.list('netease')
  assert.equal(hits.list, 1, '完了之后走缓存')
})

test('在线歌单曲目：id 不合法 400；offset / limit 夹到 0…100；曲目字段归一', async () => {
  const { online, hits } = rig()
  await assert.rejects(online.tracks('netease', '../etc'), (err) => err.status === 400 && err.message === '歌单 id 不合法')
  assert.equal(hits.tracks, 0, 'id 不合法不打平台')
  const out = await online.tracks('netease', '11', { offset: -5, limit: 500 })
  assert.deepEqual(hits.page, { offset: 0, limit: PAGE_MAX })
  assert.deepEqual(out, {
    playlist: { id: '11', name: '甲', coverUrl: null, trackCount: 2 },
    tracks: [
      { platformId: '1', title: '歌', artist: '', album: null, durationMs: null, coverUrl: 'https://x/c.jpg' },
      { platformId: '2', title: '乙', artist: '', album: null, durationMs: null, coverUrl: null },
    ],
    offset: 0,
    more: true,
  })
  await online.tracks('netease', '11', { offset: 'abc', limit: '3' })
  assert.deepEqual(hits.page, { offset: 0, limit: 3 })
  assert.equal(PLAYLIST_ID_RE.test('a-b_C9'), true)
  assert.equal(PLAYLIST_ID_RE.test('a b'), false)
})

/* ── 路由 ── */

function fakeServer() {
  const regs = []
  return { regs, register(def) { regs.push(def); return () => {} } }
}
const fakeRes = () => ({ status: 0, body: null, headers: null, writeHead(status, headers) { this.status = status; this.headers = headers }, end(body) { this.body = body } })
const call = async (reg, method, url) => {
  const res = fakeRes()
  await reg.handler({ method, url }, res)
  return { status: res.status, json: res.body ? JSON.parse(res.body) : null, headers: res.headers }
}

test('两条只读路由：GET 200；方法不对 405；平台那边的错原样带状态码；内部错误 500 不外泄', async () => {
  const { online, store, setBoom } = rig()
  const warnings = []
  const server = fakeServer()
  const disposers = registerOnlinePlaylistRoutes(server, { onlinePlaylists: online, logger: { warn: (m) => warnings.push(m) } })
  assert.equal(disposers.length, 2)
  const [lists, tracks] = server.regs
  assert.equal(lists.path, '/dsh-music/api/liked-sync/playlists')
  assert.equal(tracks.path, '/dsh-music/api/liked-sync/playlist-tracks')

  const ok = await call(lists, 'GET', '/dsh-music/api/liked-sync/playlists?provider=netease')
  assert.equal(ok.status, 200)
  assert.equal(ok.json[0].id, '11')
  assert.equal(ok.headers['Cache-Control'], 'no-store')

  const page = await call(tracks, 'GET', '/dsh-music/api/liked-sync/playlist-tracks?provider=netease&id=11&offset=20&limit=50')
  assert.equal(page.status, 200)
  assert.equal(page.json.offset, 20)
  assert.equal(page.json.tracks.length, 2)

  for (const reg of server.regs) {
    const bad = await call(reg, 'POST', reg.path)
    assert.equal(bad.status, 405)
    assert.deepEqual(bad.json, { error: '方法不允许' })
  }

  const noLogin = await call(lists, 'GET', '/dsh-music/api/liked-sync/playlists?provider=qq')
  assert.equal(noLogin.status, 401)
  assert.deepEqual(noLogin.json, { error: '请先登录QQ 音乐' })

  const badId = await call(tracks, 'GET', '/dsh-music/api/liked-sync/playlist-tracks?provider=netease&id=%2E%2E')
  assert.equal(badId.status, 400)

  store.netease = { uid: '3', nickname: '我', cookie: 'c', loginAt: 3 }
  setBoom(true)
  const broken = await call(lists, 'GET', '/dsh-music/api/liked-sync/playlists?provider=netease')
  assert.equal(broken.status, 500)
  assert.deepEqual(broken.json, { error: '在线歌单列表内部错误' })
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /在线歌单列表错误: boom/)

  const missing = await call(lists, 'GET', '/dsh-music/api/liked-sync/playlists')
  assert.equal(missing.status, 404, '没带 provider 当未知平台')
})

/* ── 能力声明随 liked-sync 的 status 下发 ── */

test('能力声明：网易云两组，QQ / 汽水只有自建；liked-sync 的 status 每家带 playlists', async () => {
  assert.deepEqual(playlistDeclarations(), { netease: { kinds: ['own', 'collect'] }, qq: { kinds: ['own'] }, qishui: { kinds: ['own'] } })
  const dataDir = await mkdtemp(join(tmpdir(), 'dshm-online-'))
  try {
    const likedSync = createLikedSync({
      likes: {},
      accounts: { summary: async () => ({ netease: { uid: '1', nickname: '我', loginAt: 1 } }), get: async () => null },
      storage: { dataDir, readJson: async () => null, writeJson: async () => {} },
      logger: null,
      providers: {},
      qqlogin: null,
    })
    const st = await likedSync.status()
    assert.deepEqual(st.providers.netease.playlists, { kinds: ['own', 'collect'] })
    assert.deepEqual(st.providers.qq.playlists, { kinds: ['own'] })
    assert.deepEqual(st.providers.qishui.playlists, { kinds: ['own'] })
    assert.equal(st.providers.netease.connected, true)
    likedSync.dispose()
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})
