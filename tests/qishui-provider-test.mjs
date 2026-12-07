/* 0.8.25 汽水音乐只读客户端（providers/qishui.js）不联网单测。
 * 重点：二维码内容 = 官方 PC 扫码路由 /light/invoke/scan_login（服务端 PNG 里编的 sdk-next 页面已 404），
 * passport 请求带 SDK 公共参数 + 设备身份 + POST 的 x-ss-stub，登录态只认真会话 cookie 且只认服务端确认；
 * 有签名器（本机 Chrome + 官方 bdms.js）时出码 / 轮询走签名通道（signed:true），没有就退回直连；
 * 「我喜欢」= 自动歌单「我喜欢的音乐」（/luna/pc/playlist/detail 翻页），找不到该歌单才退回收藏列表三路。
 * 运行：node --test tests/qishui-provider-test.mjs */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import {
  createQishui, buildScanUrl, hasLoginState, passportParams, passportHeaders, createPassportIdentity,
  toQuery, toDurationMs, unwrapTrack, normalizeTrack, parseCollectionPage, pickLikedPlaylist, SCAN_LOGIN_URL, QISHUI_AID,
} from '../bundle/host/providers/qishui.js'
import { httpError } from '../bundle/host/providers/common.js'
import { normalizeDevice, signedParams } from '../bundle/host/providers/qishui-signer.js'

const INDEX_URL = 'https://bff-pc.qishui.com/ucenter_web/app/sdk-next?next_url=https%3A%2F%2Fbff-pc.qishui.com%2Fucenter_web%2Fapp%2Fsdk-next&qr_source_aid=386088&token=9a8ce1063b3cab2a46257adc030c57d2_lq&uc_sdk=scan-auth'
const TOKEN = '9a8ce1063b3cab2a46257adc030c57d2_lq'
const PNG = 'data:image/png;base64,iVBORw0KGgo='

function jsonRes(body, { status = 200, setCookie = [] } = {}) {
  const headers = new Headers({ 'content-type': 'application/json' })
  for (const line of setCookie) headers.append('set-cookie', line)
  return new Response(JSON.stringify(body), { status, headers })
}

function mockFetch(handler) {
  const calls = []
  const fn = async (url, init = {}) => {
    const u = new URL(url)
    const body = typeof init.body === 'string' ? init.body : ''
    const rec = { url: u, path: u.pathname, query: u.searchParams, method: init.method, headers: init.headers || {}, body, form: Object.fromEntries(new URLSearchParams(body)), cookie: init.headers?.Cookie || '' }
    calls.push(rec)
    return handler(rec, calls.length)
  }
  fn.calls = calls
  return fn
}

/* ---------- 纯函数 ---------- */

test('buildScanUrl：从 qrcode_index_url 取 token，拼官方 PC 扫码路由；取不到就退回 token 参数 / 空串', () => {
  const url = buildScanUrl(INDEX_URL)
  assert.equal(url, `${SCAN_LOGIN_URL}?token=${TOKEN}&os=Windows&computer_name=dsh-music`)
  assert.equal(buildScanUrl('', TOKEN), url, '没有 index_url 时用 passport token')
  assert.equal(buildScanUrl('not a url', TOKEN), url)
  assert.equal(buildScanUrl('https://x/?token=', ''), '', '都没有 → 空串（调用方退回 PNG）')
  assert.equal(buildScanUrl('https://x/?token=a%2Bb'), `${SCAN_LOGIN_URL}?token=a%2Bb&os=Windows&computer_name=dsh-music`, 'token 里的 + 保持 %2B')
  assert.equal(buildScanUrl('', 't', 'My PC'), `${SCAN_LOGIN_URL}?token=t&os=Windows&computer_name=My%20PC`, '机器名里的空格用 %20（不是 +）')
  assert.equal(buildScanUrl('', 't', ''), `${SCAN_LOGIN_URL}?token=t&os=Windows`, '机器名可省')
})

test('passportParams：SDK 公共参数 + 进程内固定的设备身份', () => {
  const identity = createPassportIdentity(() => 0.5)
  assert.equal(identity.deviceId.length, 19)
  assert.equal(identity.installId.length, 15)
  assert.match(identity.verifyPortraitId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.login$/)
  const p = passportParams(identity, { next: 'https://api.qishui.com' })
  assert.equal(p.aid, QISHUI_AID)
  assert.equal(p.passport_jssdk_version, '2.4.13')
  assert.equal(p.device_platform, 'PC')
  assert.equal(p.device_id, identity.deviceId)
  assert.equal(p.did, identity.deviceId)
  assert.equal(p.iid, identity.installId)
  assert.equal(p.install_id, identity.installId)
  assert.equal(p.next, 'https://api.qishui.com')
  assert.match(p.biz_trace_id, /^[0-9a-f]{4}$/)
  const q = toQuery(passportParams(identity))
  assert.match(q, /(^|&)aid=386088(&|$)/)
  assert.match(q, /device_platform=PC/)
})

test('passportHeaders：桌面客户端 UA、passport 追踪头；POST 才带 x-ss-stub = MD5(体) 大写', () => {
  const identity = createPassportIdentity(() => 0.5)
  const get = passportHeaders(identity, 'abcd', 'a=1; b=2')
  assert.match(get['User-Agent'], /SodaMusic\//)
  assert.equal(get.Accept, 'application/json, text/javascript')
  assert.equal(get['x-tt-passport-verify-portrait'], identity.verifyPortraitId)
  assert.equal(get['x-tt-passport-trace-id'], 'abcd')
  assert.match(get['x-tt-trace-id'], /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/)
  assert.equal(get.Cookie, 'a=1; b=2')
  assert.equal(get['x-ss-stub'], undefined)
  assert.equal(get['Content-Type'], undefined)
  const body = 'token=t&next=https%3A%2F%2Fapi.qishui.com'
  const post = passportHeaders(identity, 'abcd', '', body)
  assert.equal(post['Content-Type'], 'application/x-www-form-urlencoded')
  assert.equal(post['x-ss-stub'], crypto.createHash('md5').update(body).digest('hex').toUpperCase())
  assert.equal(post.Cookie, undefined)
})

test('hasLoginState：只认 sessionid / sessionid_ss / uid_tt / uid_tt_ss（sid_tt / sid_guard 扫码前就有，不算）', () => {
  assert.equal(hasLoginState('passport_csrf_token=x; sid_tt=1; sid_guard=2'), false)
  assert.equal(hasLoginState('sessionid_ss=abc'), true)
  assert.equal(hasLoginState('uid_tt=abc; uid_tt_ss=def'), true)
  assert.equal(hasLoginState('sessionid_extra=abc'), false, '按名字精确匹配，不按前缀')
  assert.equal(hasLoginState(''), false)
})

test('归一化：duration 毫秒/秒、收藏条目拆包、收藏页解析', () => {
  assert.equal(toDurationMs(297240), 297240)
  assert.equal(toDurationMs(297), 297000)
  assert.equal(toDurationMs('abc'), null)
  const track = { id: 't1', name: '小半', duration: 297240, artists: [{ id: 'a1', name: '陈粒' }], album: { id: 'al1', name: '小梦大半' } }
  assert.deepEqual(normalizeTrack(unwrapTrack({ playable: { track } })), { platformId: 't1', title: '小半', artist: '陈粒', album: '小梦大半', durationMs: 297240, likedAt: null })
  assert.equal(unwrapTrack({ media: { track } }).id, 't1')
  assert.equal(unwrapTrack({ entity: { track_wrapper: { track } } }).id, 't1')
  assert.equal(unwrapTrack({ playlist: { id: 'p' } }), null, '歌单条目不是歌曲')
  assert.deepEqual(parseCollectionPage({ status_info: { now: 1 } }), { list: [], total: null, next: null, more: false }, '空收藏信封 → 空列表')
  const page = parseCollectionPage({ total_num: 150, has_more: true, next_cursor: 'c2', mixed_collections: [{ playable: { track } }] })
  assert.equal(page.total, 150)
  assert.equal(page.next, 'c2')
  assert.equal(page.more, true)
  assert.equal(page.list.length, 1)
})

/* ---------- 出码 / 轮询（假 fetch） ---------- */

test('qrCreate：二维码内容 = 官方 PC 扫码路由，PNG 只兜底；get_qrcode 的 Set-Cookie 留给轮询带回', async () => {
  const fetchImpl = mockFetch((rec) => {
    assert.equal(rec.path, '/passport/web/get_qrcode/')
    assert.equal(rec.method, 'GET')
    assert.equal(rec.query.get('aid'), '386088')
    assert.equal(rec.query.get('passport_jssdk_version'), '2.4.13')
    assert.equal(rec.query.get('next'), 'https://api.qishui.com')
    assert.ok(rec.query.get('device_id'), '带设备身份')
    assert.match(rec.headers['User-Agent'], /SodaMusic\//)
    return jsonRes({ data: { token: TOKEN, qrcode: PNG, qrcode_index_url: INDEX_URL, copywriting: '{"desc":"请使用[color=red]「抖音 APP」[/]扫码验证"}', expire_time: Math.floor(Date.now() / 1000) + 300, is_frontier: false } },
      { setCookie: ['passport_csrf_token=CTOKEN; Path=/; HttpOnly', 'reg-store-region=cn; Path=/'] })
  })
  const q = createQishui({ fetchImpl })
  const created = await q.qrCreate()
  assert.equal(created.key, TOKEN)
  assert.equal(created.url, `${SCAN_LOGIN_URL}?token=${TOKEN}&os=Windows&computer_name=dsh-music`)
  assert.equal(created.png, PNG)
  assert.ok(created.expiresIn >= 290 && created.expiresIn <= 300, `expiresIn=${created.expiresIn}`)
  assert.equal(created.hint, '请使用「抖音 APP」扫码验证', '服务端原话去掉 [color=…] 标记')
  assert.equal(fetchImpl.calls.length, 1)
  assert.deepEqual(await q.qrPoll('nope'), { code: 800, message: '二维码会话已失效，请重新生成' })
  assert.equal(fetchImpl.calls.length, 1, '未知 token 不打接口')
})

test('qrPoll：POST check_qrconnect 带 SDK 参数 / cookie / x-ss-stub；new→801、scanned→802、7→801、2046→802、过期→800', async () => {
  const states = [
    { status: 'new', error_code: 0 },
    { status: 'scanned', error_code: 0 },
    { status: 'new', error_code: 7, description: '访问太频繁' },
    { status: 'new', error_code: 2046, description: '需要二次验证' },
    { status: 'expired', error_code: 0 },
  ]
  let creates = 0
  const fetchImpl = mockFetch((rec) => {
    if (rec.path === '/passport/web/get_qrcode/') {
      creates++
      return jsonRes({ data: { token: TOKEN, qrcode: PNG, qrcode_index_url: INDEX_URL, expire_time: Math.floor(Date.now() / 1000) + 300, is_frontier: false } },
        { setCookie: ['passport_csrf_token=CTOKEN; Path=/; HttpOnly'] })
    }
    assert.equal(rec.path, '/passport/web/check_qrconnect/')
    assert.equal(rec.method, 'POST')
    assert.equal(rec.query.get('aid'), '386088')
    assert.equal(rec.query.get('device_platform'), 'PC')
    assert.equal(rec.headers.Cookie, 'passport_csrf_token=CTOKEN', '出码时下发的 csrf cookie 必须带回')
    assert.equal(rec.headers['x-ss-stub'], crypto.createHash('md5').update(rec.body).digest('hex').toUpperCase())
    assert.equal(rec.form.token, TOKEN)
    assert.equal(rec.form.is_frontier, 'false', '回传 get_qrcode 给的 is_frontier')
    assert.equal(rec.form.next, 'https://api.qishui.com')
    return jsonRes({ data: states.shift() })
  })
  const q = createQishui({ fetchImpl })
  await q.qrCreate()
  assert.equal((await q.qrPoll(TOKEN)).code, 801, 'new → 等待扫码')
  assert.equal((await q.qrPoll(TOKEN)).code, 802, 'scanned → 已扫码待确认')
  const limited = await q.qrPoll(TOKEN)
  assert.equal(limited.code, 801, 'error_code 7 只是临时限流，继续等')
  const verify = await q.qrPoll(TOKEN)
  assert.equal(verify.code, 802, '2046 → 需要二次验证，仍在手机上完成')
  assert.equal((await q.qrPoll(TOKEN)).code, 800, 'expired → 重新生成')
  assert.equal((await q.qrPoll(TOKEN)).code, 800, '过期后会话已删')
  assert.equal(creates, 1)
})

test('qrPoll：确认后登录态在响应 Set-Cookie；只有 sid_tt 不算登录成功；确认但没会话 cookie → 804', async () => {
  let mode = 'ok'
  const fetchImpl = mockFetch((rec) => {
    if (rec.path === '/passport/web/get_qrcode/') {
      return jsonRes({ data: { token: TOKEN, qrcode: PNG, qrcode_index_url: INDEX_URL, expire_time: Math.floor(Date.now() / 1000) + 300 } })
    }
    if (mode === 'ok') return jsonRes({ data: { status: 'confirmed', error_code: 0 } }, { setCookie: ['sessionid=SID123; Path=/; Domain=qishui.com; HttpOnly', 'sid_tt=TT; Path=/'] })
    if (mode === 'sid-only') return jsonRes({ data: { status: 'confirmed', error_code: 0 } }, { setCookie: ['sid_tt=TT; Path=/'] })
    return jsonRes({ data: { status: 'confirmed', error_code: 0, redirect_url: 'https://api.qishui.com/never' } })
  })
  const q = createQishui({ fetchImpl })
  await q.qrCreate()
  mode = 'sid-only'
  assert.deepEqual(await q.qrPoll(TOKEN), { code: 804, message: '扫码成功但没拿到登录凭据，请重新扫码' }, 'sid_tt 不是会话')
  mode = 'none'
  await q.qrCreate()
  const r = await q.qrPoll(TOKEN)
  assert.equal(r.code, 804, 'redirect 那一跳也没给会话 → 不误报成功')
  mode = 'ok'
  await q.qrCreate()
  const ok = await q.qrPoll(TOKEN)
  assert.equal(ok.code, 803)
  assert.match(ok.cookie, /sessionid=SID123/)
  assert.match(ok.cookie, /sid_tt=TT/)
  assert.equal((await q.qrPoll(TOKEN)).code, 800, '803 后会话删除')
})

test('likedTracks：三条路径依次试；1000016 → 401；空信封当空列表；path 记录命中路径', async () => {
  const track = (id, name) => ({ id, name, duration: 200000, artists: [{ id: 'a', name: '甲' }], album: { id: 'al', name: '专辑' } })
  const fetchImpl = mockFetch((rec) => {
    assert.match(rec.headers['User-Agent'], /^LunaPC\//)
    assert.equal(rec.headers.Cookie, 'sessionid=S')
    if (rec.path === '/luna/pc/me/collection/mixed') return jsonRes({ status_info: { now: 1 } })
    if (rec.path === '/luna/pc/user/collection/mixed') {
      assert.equal(rec.query.get('user_id'), '42')
      return jsonRes({ total_num: 2, has_more: false, next_cursor: '', mixed_collections: [{ playable: { track: track('s1', '一') } }, { playlist: { id: 'p1', name: '歌单' } }, { track: track('s2', '二') }] })
    }
    throw new Error('unexpected ' + rec.path)
  })
  const q = createQishui({ fetchImpl })
  const pulled = await q.likedTracks('sessionid=S', '42')
  assert.equal(pulled.path, '/luna/pc/user/collection/mixed')
  assert.deepEqual(pulled.tracks.map((t) => [t.platformId, t.title, t.artist, t.album, t.durationMs, t.likedAt]), [['s1', '一', '甲', '专辑', 200000, null], ['s2', '二', '甲', '专辑', 200000, null]])
  assert.equal(pulled.playlist.name, '我收藏的音乐')

  const unauthorized = createQishui({ fetchImpl: mockFetch(() => jsonRes({ status_code: 1000016, status_info: { status_msg: '登录状态已失效，请重新登录' } })) })
  await assert.rejects(() => unauthorized.likedTracks('sessionid=S', '42'), (err) => err.status === 401 && /登录已失效/.test(err.message))
  await assert.rejects(() => unauthorized.account('sessionid=S'), (err) => err.status === 401)

  const empty = createQishui({ fetchImpl: mockFetch(() => jsonRes({ status_info: { now: 1 } })) })
  const none = await empty.likedTracks('sessionid=S', '42')
  assert.equal(none.tracks.length, 0)
  assert.equal(none.path, null, '三条路径都只有空信封：没有命中路径，但确实是空的')

  const broken = createQishui({ fetchImpl: mockFetch(() => new Response('<html>', { status: 503 })) })
  await assert.rejects(() => broken.likedTracks('sessionid=S', '42'), '三条路径都失败不能当成「收藏被清空」')
})

test('account：/luna/pc/me → { uid, nickname, avatarUrl }；没有 id → 401', async () => {
  const fetchImpl = mockFetch((rec) => {
    assert.equal(rec.path, '/luna/pc/me')
    return jsonRes({ status_code: 0, my_info: { id: 9001, nickname: '汽水小王', larger_avatar_url: { urls: ['https://img/qishui/a.png'] } } })
  })
  const q = createQishui({ fetchImpl })
  assert.deepEqual(await q.account('sessionid=S'), { uid: '9001', nickname: '汽水小王', avatarUrl: 'https://img/qishui/a.png' })
  const noId = createQishui({ fetchImpl: mockFetch(() => jsonRes({ status_code: 0, my_info: { nickname: 'x' } })) })
  await assert.rejects(() => noId.account('sessionid=S'), (err) => err.status === 401)
})

test('songDetails：公开 seo_track（不带 cookie）；失败的单首跳过；绝不返回音频地址', async () => {
  const fetchImpl = mockFetch((rec) => {
    assert.equal(rec.path, '/luna/h5/seo_track')
    assert.equal(rec.headers.Cookie, undefined)
    if (rec.query.get('track_id') === '7079108541549643812') {
      return jsonRes({ seo_track: { track: { id: '7079108541549643812', name: '小半', duration: 297240, artists: [{ id: 'a', name: '陈粒' }], album: { id: 'al', name: '小梦大半' } } }, track_player: { video_model: { main_url: 'https://audio/never-read.mp3' } } })
    }
    return jsonRes({ status_code: 1000091, status_info: { status_msg: 'SEO页面歌曲未知' } })
  })
  const q = createQishui({ fetchImpl })
  const m = await q.songDetails(['7079108541549643812', '7096700219496368135'])
  assert.equal(m.size, 1)
  assert.deepEqual(m.get('7079108541549643812'), { name: '小半', artists: ['陈粒'], album: '小梦大半', durationMs: 297240 })
  assert.doesNotMatch(JSON.stringify([...m]), /main_url|never-read/, '音源字段绝不透出')
})

test('pickLikedPlaylist：title 恰为「我喜欢的音乐」优先；否则 type 1 且标题含「喜欢」；都没有 → null', () => {
  assert.equal(pickLikedPlaylist([{ id: 'a', title: '抖音收藏的音乐', type: 4 }, { id: 'b', title: '我喜欢的音乐', type: 1 }]).id, 'b')
  assert.equal(pickLikedPlaylist([{ id: 'c', title: '我喜欢的歌', type: 1 }]).id, 'c')
  assert.equal(pickLikedPlaylist([{ id: 'd', title: '别的歌单', type: 1 }]), null)
  assert.equal(pickLikedPlaylist({ playlists: [] }), null)
  assert.equal(pickLikedPlaylist([{ title: '我喜欢的音乐' }]), null, '没有 id 的不算')
})

test('likedTracks：我的歌单里有「我喜欢的音乐」→ /luna/pc/playlist/detail 翻页（只取 track、拆 track_wrapper、去重）；没有该歌单 → 退回收藏列表', async () => {
  const track = (id, name, artists = [{ id: 'a', name: '甲' }]) => ({ id, name, duration: 200000, artists, album: { id: 'al', name: '专辑' } })
  const fetchImpl = mockFetch((rec) => {
    assert.equal(rec.headers.Cookie, 'sessionid=S')
    if (rec.path === '/luna/pc/me/playlist') {
      assert.equal(rec.query.get('count'), '100')
      return jsonRes({ playlists: [{ id: 'P1', title: '抖音收藏的音乐', type: 4, count_tracks: 1 }, { id: 'P2', title: '我喜欢的音乐', public_title: '某人喜欢的音乐', type: 1, count_tracks: 3 }], total_num: 2 })
    }
    if (rec.path === '/luna/pc/playlist/detail') {
      assert.equal(rec.query.get('playlist_id'), 'P2')
      assert.equal(rec.query.get('count'), '100')
      const cursor = rec.query.get('cursor')
      if (cursor === '') {
        return jsonRes({ playlist: { id: 'P2', title: '我喜欢的音乐', count_tracks: 3 }, next_cursor: '3', has_more: true, media_resources: [
          { type: 'track', entity: { track_wrapper: { track: track('t1', '一') } }, index: 0 },
          { type: 'track', entity: { track_wrapper: { track: track('t2', '二', [null]) } }, index: 1 },
          { type: 'video', entity: { track_wrapper: { track: track('v9', '视频') } } },
          { type: 'track', entity: { track_wrapper: { track: track('t2', '二', [null]) } }, index: 2 },
        ] })
      }
      assert.equal(cursor, '3')
      return jsonRes({ media_resources: [{ type: 'track', entity: { track: track('t3', '三') } }], next_cursor: '' })
    }
    throw new Error('不该碰收藏接口 ' + rec.path)
  })
  const q = createQishui({ fetchImpl })
  const pulled = await q.likedTracks('sessionid=S', '42')
  assert.equal(pulled.source, 'playlist')
  assert.equal(pulled.path, '/luna/pc/playlist/detail')
  assert.deepEqual(pulled.playlist, { id: 'P2', name: '我喜欢的音乐', trackCount: 3 })
  assert.deepEqual(pulled.tracks.map((t) => [t.platformId, t.title, t.artist]), [['t1', '一', '甲'], ['t2', '二', ''], ['t3', '三', '甲']])
  assert.equal(fetchImpl.calls.length, 3, '我的歌单 1 次 + 歌单详情 2 页；没碰 collection/*')

  // 歌单里没有「我喜欢的音乐」→ 退回收藏列表（第二条路径拿到曲目）
  const fallback = mockFetch((rec) => {
    if (rec.path === '/luna/pc/me/playlist') return jsonRes({ playlists: [{ id: 'P9', title: '我的歌单', type: 1, count_tracks: 0 }] })
    if (rec.path === '/luna/pc/me/collection/mixed') return jsonRes({ status_info: { now: 1 } })
    if (rec.path === '/luna/pc/user/collection/mixed') return jsonRes({ total_num: 1, mixed_collections: [{ playable: { track: track('c1', '收藏') } }] })
    throw new Error('unexpected ' + rec.path)
  })
  const two = await createQishui({ fetchImpl: fallback }).likedTracks('sessionid=S', '42')
  assert.equal(two.source, 'collection')
  assert.equal(two.path, '/luna/pc/user/collection/mixed')
  assert.equal(two.playlist.name, '我收藏的音乐')
  assert.deepEqual(two.tracks.map((t) => t.platformId), ['c1'])

  // 我的歌单接口报登录失效 → 直接 401（不当「没有歌单」）
  const unauthorized = mockFetch((rec) => (rec.path === '/luna/pc/me/playlist' ? jsonRes({ status_code: 1000016, status_info: { status_msg: '登录状态已失效，请重新登录' } }) : jsonRes({ status_info: { now: 1 } })))
  await assert.rejects(() => createQishui({ fetchImpl: unauthorized }).likedTracks('sessionid=S', '42'), (err) => err.status === 401)
  assert.equal(unauthorized.calls.length, 1, '登录失效后不再去碰别的接口')
})

/** 假签名器：记录请求，按脚本回应；cookies()/close() 计数 */
function fakeSigner({ computerName = 'my-mac', script = {} } = {}) {
  const state = { specs: [], closed: 0, opened: 0, cookiesValue: 'passport_csrf_token=c; sessionid=FROM_BROWSER; sessionid_ss=FROM_BROWSER' }
  // 与真实签名器同款：公共参数（aid / msToken / account_sdk_source_info / 设备身份）由签名器补齐，不靠调用方
  const device = { ...normalizeDevice(null, { hostname: computerName }), computerName }
  const sourceInfo = 'f'.repeat(1382)
  const session = {
    device,
    async request(spec) {
      const params = signedParams(device, sourceInfo, spec.params || {})
      state.specs.push({ ...spec, params })
      if (spec.path === '/passport/web/get_qrcode/') {
        return { status: 200, url: `https://api.qishui.com${spec.path}?a_bogus=${'x'.repeat(44)}&msToken=${encodeURIComponent(device.msToken)}`, json: { message: 'success', data: { token: 'ST1', qrcode: PNG, qrcode_index_url: 'https://bff-pc.qishui.com/ucenter_web/app/sdk-next?token=ST1&uc_sdk=scan-auth', expire_time: Math.floor(Date.now() / 1000) + 300, is_frontier: false, copywriting: '{"desc":"请使用「抖音 APP」扫码验证"}' } } }
      }
      if (spec.path === '/passport/web/check_qrconnect/') {
        const step = script.poll?.(spec, state.specs.length) || { status: 'new', error_code: 0 }
        if (step.throw) throw step.throw
        return { status: 200, url: `https://api.qishui.com${spec.path}?a_bogus=${'x'.repeat(44)}&msToken=${encodeURIComponent(device.msToken)}`, json: { message: step.error_code ? 'error' : 'success', data: step } }
      }
      throw new Error('unexpected signer path ' + spec.path)
    },
    async cookies() { return state.cookiesValue },
    close() { state.closed++ },
  }
  const signer = {
    available: true,
    async open() { state.opened++; if (script.open) { const err = script.open(); if (err) throw err } ; return session },
  }
  return { signer, state, session }
}

test('签名通道：有签名器时 get_qrcode / check_qrconnect 都经它发（带 msToken / account_sdk_source_info / 设备身份）；确认后 cookie 来自浏览器上下文；用完关掉', async () => {
  let poll = 0
  const { signer, state } = fakeSigner({ script: { poll: () => (++poll === 1 ? { status: 'new', error_code: 0 } : { status: 'confirmed', error_code: 0, session_cookie: '' }) } })
  const never = async () => { throw new Error('直连 fetch 不该被调用') }
  const q = createQishui({ fetchImpl: never, signer, logger: { warn: () => { throw new Error('不该 warn') } } })
  const created = await q.qrCreate()
  assert.equal(state.opened, 1)
  assert.equal(created.signed, true, '走了签名通道')
  assert.equal(created.key, 'ST1')
  assert.match(created.url, /scan_login\?token=ST1&os=Windows&computer_name=my-mac$/, '手机确认框里的电脑名用签名器的设备名')
  assert.equal(created.png, PNG, '服务端 PNG 仍带回作兜底')
  assert.equal(created.hint, '请使用「抖音 APP」扫码验证')
  const [create] = state.specs
  assert.equal(create.method, 'GET')
  assert.equal(create.path, '/passport/web/get_qrcode/')
  assert.equal(create.params.aid, QISHUI_AID)
  assert.match(create.params.msToken, /^[A-Za-z0-9_-]{118}==$/)
  assert.ok(create.params.account_sdk_source_info.length > 100, 'account_sdk_source_info 来自签名页的浏览器信息')
  assert.equal(create.params.device_id.length, 16)
  assert.equal(create.params.request_host, 'app%3A%2F%2Fresources')
  assert.equal(create.params.p_bd, '1.0.0.41')

  assert.deepEqual(await q.qrPoll('ST1'), { code: 801, message: '等待扫码' })
  const check = state.specs[1]
  assert.equal(check.method, 'POST')
  assert.equal(check.path, '/passport/web/check_qrconnect/')
  assert.equal(check.body.token, 'ST1')
  assert.equal(check.body.is_frontier, 'false', 'is_frontier 回传 get_qrcode 的值')
  assert.equal(check.body.is_new_login, '1')
  assert.equal(state.closed, 0, '还在等扫码，Chrome 留着')

  const done = await q.qrPoll('ST1')
  assert.equal(done.code, 803)
  assert.match(done.cookie, /sessionid=FROM_BROWSER/)
  assert.equal(state.closed, 1, '确认后关掉签名用的 Chrome')
  assert.deepEqual(await q.qrPoll('ST1'), { code: 800, message: '二维码会话已失效，请重新生成' }, '用过的 key 不能再轮询')
})

test('签名通道：签名器打不开 → 退回直连（signed:false，记一行 warn）；轮询中签名器 503 → 804 让客户端重新生成；空闲太久 → 800 并关 Chrome', async () => {
  const { signer: broken } = fakeSigner({ script: { open: () => httpError('Chrome 启动失败', 503) } })
  const warns = []
  const direct = mockFetch((rec) => (rec.path === '/passport/web/get_qrcode/' ? jsonRes({ message: 'success', data: { token: 'DT1', qrcode: PNG, qrcode_index_url: 'https://bff-pc.qishui.com/ucenter_web/app/sdk-next?token=DT1', expire_time: Math.floor(Date.now() / 1000) + 300 } }, { setCookie: ['passport_csrf_token=ct; Path=/; Domain=qishui.com'] }) : jsonRes({ data: { status: 'new', error_code: 0 } })))
  const q1 = createQishui({ fetchImpl: direct, signer: broken, logger: { warn: (m) => warns.push(m) } })
  const created = await q1.qrCreate()
  assert.equal(created.signed, false)
  assert.equal(created.key, 'DT1')
  assert.equal(warns.length, 1)
  assert.match(warns[0], /签名通道不可用.*Chrome 启动失败/)
  assert.equal(direct.calls.length, 1, '退回直连只发了 get_qrcode')

  const { signer: flaky, state } = fakeSigner({ script: { poll: () => ({ throw: httpError('CDP 连接已关闭', 503) }) } })
  const q2 = createQishui({ fetchImpl: async () => { throw new Error('不该直连') }, signer: flaky })
  await q2.qrCreate()
  assert.deepEqual(await q2.qrPoll('ST1'), { code: 804, message: '签名通道中断，请重新生成二维码' })
  assert.equal(state.closed, 1)

  let t = 1_000_000
  const { signer: idle, state: idleState } = fakeSigner()
  const q3 = createQishui({ fetchImpl: async () => { throw new Error('不该直连') }, signer: idle, now: () => t })
  await q3.qrCreate()
  t += 91 * 1000
  assert.deepEqual(await q3.qrPoll('ST1'), { code: 800, message: '汽水二维码已过期，请重新生成' })
  assert.equal(idleState.closed, 1, '没人轮询了就把 Chrome 关掉')
  assert.equal(idleState.specs.length, 1, '空闲过期不再发请求')
})

test('回收：没人轮询的会话由后台清扫关掉签名会话（空闲 >90s）；dispose() 关掉所有还在的签名会话', async () => {
  let clock = 1_000_000
  const { signer, state } = fakeSigner()
  const q = createQishui({ fetchImpl: mockFetch(() => { throw new Error('direct channel must not be used') }), signer, now: () => clock, sweepMs: 15 })
  await q.qrCreate()
  assert.equal(state.closed, 0, '刚出码：Chrome 还开着等轮询')
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(state.closed, 0, '空闲没到 90 秒：不清')
  clock += 91 * 1000
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(state.closed, 1, '空闲超过 90 秒：后台清扫关掉签名会话')
  assert.deepEqual(await q.qrPoll('ST1'), { code: 800, message: '二维码会话已失效，请重新生成' }, '之后再轮询按会话失效处理')
  await q.qrCreate()
  assert.equal(state.closed, 1)
  q.dispose()
  assert.equal(state.closed, 2, 'dispose() 把还开着的签名会话都关掉')
  const before = state.closed
  clock += 10 * 60 * 1000
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(state.closed, before, 'dispose() 后清扫器已停')
})
