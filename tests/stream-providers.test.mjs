/* 取流（§3.16 第 4 步）：网易云 / QQ 两家「拿不到整首」时要把原因带回来，不再一律回 null。
 * 不联网：假的 fetchImpl，照 2026-12-10 实测的回包形状造数据。
 * 运行：node --test tests/stream-providers.test.mjs */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createNetease } from '../bundle/host/providers/netease.js'
import { createQQMusic } from '../bundle/host/providers/qqmusic.js'

const reply = (json, status = 200) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(json) })

function fakeNetease(handler) {
  const calls = []
  const netease = createNetease({
    fetchImpl: async (url, init) => {
      const form = Object.fromEntries(new URLSearchParams(init.body))
      calls.push({ url, method: init.method, form, cookie: init.headers.Cookie })
      return handler(calls[calls.length - 1])
    },
  })
  return { netease, calls }
}

const FREE = { code: 200, url: 'http://m801.music.126.net/202.mp3', level: 'exhigh', br: 320000, fee: 0, payed: 0, freeTrialInfo: null, gain: -5.117, size: 5955962 }
const noUrl = (extra = {}) => ({ code: 200, url: null, level: null, fee: 0, payed: 0, freeTrialInfo: null, ...extra })

/* ── 网易云 ── */

test('网易云取流：走 player/url/v1，表单 ids / level / encodeType，返回实际档位', async () => {
  const { netease, calls } = fakeNetease(() => ({ ...reply({ code: 200, data: [FREE] }), headers: {} }))
  const out = await netease.stream('', '3455095614', 'high')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://music.163.com/api/song/enhance/player/url/v1')
  assert.equal(calls[0].method, 'POST')
  assert.deepEqual({ ids: calls[0].form.ids, level: calls[0].form.level, encodeType: calls[0].form.encodeType }, { ids: '[3455095614]', level: 'exhigh', encodeType: 'mp3' })
  assert.deepEqual(out, { url: 'https://m801.music.126.net/202.mp3', quality: 'high', preview: false, replayGain: { trackGain: -5.117 } })
})

test('网易云取流：要无损、平台只给 320k → quality 跟着实际档走（不再谎报 lossless）', async () => {
  const { netease, calls } = fakeNetease(() => reply({ code: 200, data: [FREE] }))
  const out = await netease.stream('', '3455095614', 'lossless')
  assert.equal(calls[0].form.level, 'lossless')
  assert.equal(calls[0].form.encodeType, 'flac')
  assert.equal(out.quality, 'high', '回包 level=exhigh 就是 high')
  assert.equal(out.preview, false)
})

test('网易云取流：匿名拿会员歌 → 30 秒试听（freeTrialInfo 是对象）', async () => {
  const { netease } = fakeNetease(() => reply({ code: 200, data: [{ ...FREE, level: 'standard', fee: 1, freeTrialInfo: { start: 0, end: 30 } }] }))
  const out = await netease.stream('', '254191', 'high')
  assert.equal(out.preview, true)
  assert.equal(out.url, 'https://m801.music.126.net/202.mp3')
})

test('网易云取流：code 404（无版权 / 下架）→ region-restricted（不看 fee）', async () => {
  const { netease, calls } = fakeNetease(() => reply({ code: 200, data: [noUrl({ code: 404, fee: 8 })] }))
  const out = await netease.stream('', '186016', 'high')
  assert.deepEqual(out, { url: '', case: 'region-restricted' })
  assert.equal(calls.length, 1, 'plain 通道顶层 code 200 就成了，只问一次')
})

test('网易云取流：plain 通道被风控（非 200）→ 自动改走 weapi 再问一次，结论照常解析', async () => {
  const { netease, calls } = fakeNetease(({ url }) => (url.includes('/weapi/') ? reply({ code: 200, data: [noUrl({ code: 404 })] }) : reply({ code: 301 }, 200)))
  assert.deepEqual(await netease.stream('', '186016', 'high'), { url: '', case: 'region-restricted' })
  assert.equal(calls.length, 2)
  assert.match(calls[1].url, /\/weapi\/song\/enhance\/player\/url\/v1$/)
})

test('网易云取流：登录了拿不到会员歌 → need-vip；匿名拿不到 → need-login', async () => {
  const logged = fakeNetease(() => reply({ code: 200, data: [noUrl({ code: -110, fee: 1 })] }))
  assert.deepEqual(await logged.netease.stream('MUSIC_U=xx; __csrf=yy', '254191', 'high'), { url: '', case: 'need-vip' })
  assert.match(logged.calls[0].cookie, /MUSIC_U=xx/)
  const anon = fakeNetease(() => reply({ code: 200, data: [noUrl({ code: -110, fee: 1 })] }))
  assert.deepEqual(await anon.netease.stream('', '254191', 'high'), { url: '', case: 'need-login' })
})

test('网易云取流：说不清原因的空地址仍回 null（code 200、fee 0、没地址）', async () => {
  const { netease } = fakeNetease(() => reply({ code: 200, data: [noUrl()] }))
  assert.equal(await netease.stream('', '1', 'high'), null)
})

test('网易云取流：网络失败 / 风控（两条通道都不通）→ null，不抛', async () => {
  const { netease, calls } = fakeNetease(() => { throw new Error('ECONNRESET') })
  assert.equal(await netease.stream('', '3455095614', 'high'), null)
  assert.equal(calls.length, 2, 'plain 失败后还会试一次 weapi')
})

test('网易云取流：id 不是纯数字 → null，不发请求', async () => {
  const { netease, calls } = fakeNetease(() => reply({ code: 200, data: [FREE] }))
  for (const bad of ['', 'abc', '12x', null, undefined, ' 1 OR 1']) assert.equal(await netease.stream('', bad, 'high'), null)
  assert.equal(calls.length, 0)
})

/* ── QQ 音乐 ── */

const MID = '002f6kjO3yqwfd'
const VIP_MID = '0039MnYb0qxYhV'
const QQ_COOKIE = 'qqmusic_key=KEY; qm_keyst=KEY; uin=o123456; qqmusic_uin=123456'

function fakeQQ(handler) {
  const calls = []
  const qq = createQQMusic({
    fetchImpl: async (url, init) => {
      let data = null
      try { data = JSON.parse(new URL(url).searchParams.get('data')) } catch { data = null }
      const call = {
        module: data && data.req_0 && data.req_0.module,
        method: data && data.req_0 && data.req_0.method,
        param: (data && data.req_0 && data.req_0.param) || {},
        loginUin: data && data.loginUin,
        comm: (data && data.comm) || {},
        cookie: init.headers.Cookie,
      }
      calls.push(call)
      return handler(call, calls.length)
    },
  })
  return { qq, calls }
}

const vkey = (purl, sip = ['http://aqqmusic.tc.qq.com/', 'http://sjy6.stream.qqmusic.qq.com/']) => reply({ code: 0, req_0: { code: 0, data: { sip, midurlinfo: [{ filename: 'x', songmid: MID, purl }] } } })
const detail = (payPlay) => reply({ code: 0, req_0: { code: 0, data: { track_info: { mid: VIP_MID, pay: { pay_play: payPlay }, file: { size_128mp3: 1862181 } } } } })

test('QQ 取流：走 vkey.GetVkeyServer / CgiGetVkey；要 high 先问 320、空了再问 128，地址 = sip + purl 且升 https', async () => {
  const { qq, calls } = fakeQQ((call) => (call.method === 'get_song_detail' ? detail(0) : vkey(call.param.filename[0].startsWith('M800') ? '' : 'M500' + MID + '.mp3?guid=1429839143&vkey=ABC')))
  const out = await qq.stream('', MID, 'high')
  assert.deepEqual(calls.map((c) => c.param.filename), [['M800' + MID + '.mp3'], ['M500' + MID + '.mp3']])
  assert.deepEqual(out, { url: 'https://aqqmusic.tc.qq.com/M500' + MID + '.mp3?guid=1429839143&vkey=ABC', quality: 'standard', preview: false })
  const p = calls[0].param
  assert.deepEqual(p.songmid, [MID])
  assert.deepEqual(p.songtype, [0])
  assert.equal(p.platform, '20')
  assert.equal(p.loginflag, 1)
  assert.match(String(p.guid), /^\d+$/, 'guid 是一串数字')
  assert.equal(calls[0].module, 'vkey.GetVkeyServer')
  assert.equal(calls[0].loginUin, '0', '匿名 uin 用 0')
  assert.equal(calls[0].comm.ct, 24)
})

test('QQ 取流：standard 只问一次；lossless 按 flac → 320 → 128 降', async () => {
  const one = fakeQQ(() => vkey('M500' + MID + '.mp3?vkey=1'))
  assert.equal((await one.qq.stream('', MID, 'standard')).quality, 'standard')
  assert.equal(one.calls.length, 1)
  const lossless = fakeQQ((call) => vkey(call.param.filename[0].startsWith('M500') ? 'M500' + MID + '.mp3?vkey=1' : ''))
  const out = await lossless.qq.stream('', MID, 'lossless')
  assert.deepEqual(lossless.calls.map((c) => c.param.filename[0].slice(0, 4)), ['F000', 'M800', 'M500'])
  assert.equal(out.quality, 'standard')
})

test('QQ 取流：会员歌全档都空 → 匿名 need-login、登录 need-vip；登录时请求带 uin 和 cookie', async () => {
  const anon = fakeQQ((call) => (call.method === 'get_song_detail' ? detail(1) : vkey('')))
  assert.deepEqual(await anon.qq.stream('', VIP_MID, 'high'), { url: '', case: 'need-login' })
  assert.equal(anon.calls.filter((c) => c.method === 'CgiGetVkey').length, 2, '320、128 各问一次才去查详情')
  const logged = fakeQQ((call) => (call.method === 'get_song_detail' ? detail(1) : vkey('')))
  assert.deepEqual(await logged.qq.stream(QQ_COOKIE, VIP_MID, 'high'), { url: '', case: 'need-vip' })
  assert.ok(logged.calls.filter((c) => c.method === 'CgiGetVkey').every((c) => c.param.uin === '123456' && c.loginUin === '123456'), 'vkey 请求带登录的 QQ 号')
  assert.match(logged.calls[0].cookie, /qm_keyst=KEY/)
})

test('QQ 取流：不付费却全档都空 / 详情查不到 / 详情接口挂了 → null（说不出原因）', async () => {
  const free = fakeQQ((call) => (call.method === 'get_song_detail' ? detail(0) : vkey('')))
  assert.equal(await free.qq.stream('', VIP_MID, 'high'), null)
  const gone = fakeQQ((call) => (call.method === 'get_song_detail' ? reply({ code: 0, req_0: { code: 0, data: {} } }) : vkey('')))
  assert.equal(await gone.qq.stream('', VIP_MID, 'high'), null)
  const boom = fakeQQ((call) => { if (call.method === 'get_song_detail') throw new Error('ECONNRESET'); return vkey('') })
  assert.equal(await boom.qq.stream('', VIP_MID, 'high'), null)
})

test('QQ 取流：purl 是绝对地址就原样用；接口回空 data 不抛', async () => {
  const abs = fakeQQ(() => vkey('https://other.qq.com/x.mp3?vkey=1'))
  assert.equal((await abs.qq.stream('', MID, 'standard')).url, 'https://other.qq.com/x.mp3?vkey=1')
  const empty = fakeQQ(() => reply({ code: 0, req_0: { code: 0, data: { sip: [], midurlinfo: [] } } }))
  assert.equal(await empty.qq.stream('', MID, 'standard'), null)
})

test('QQ 取流：空 mid → null，不发请求', async () => {
  const { qq, calls } = fakeQQ(() => vkey('M500.mp3'))
  for (const bad of ['', '  ', null, undefined]) assert.equal(await qq.stream('', bad, 'high'), null)
  assert.equal(calls.length, 0)
})

/* ── QQ 搜索（跨平台找整首用） ── */

test('QQ 搜索：musicu DoSearchForQQMusicDesktop，匿名（不带 cookie），回包归一成 { id, title, artist, album, durationMs, paid }', async () => {
  const calls = []
  const qq = createQQMusic({
    fetchImpl: async (url, init) => {
      calls.push({ url, cookie: init.headers.Cookie })
      return reply({ req_0: { code: 0, data: { body: { song: { list: [
        { mid: '003a', name: 'El Dorado', title: 'El Dorado (Dubstep Remix)', singer: [{ name: 'Two Steps From Hell' }], album: { name: 'Burn' }, interval: 185, pay: { pay_play: 1 } },
        { mid: '003b', title: 'El Dorado', singer: [], interval: 261 },
        { mid: '', name: '坏的' },
      ] } } } } })
    },
  })
  const out = await qq.search('Two Steps From Hell El Dorado (Dubstep Remix)', { limit: 10 })
  assert.equal(calls.length, 1)
  assert.ok(calls[0].url.startsWith('https://u.y.qq.com/cgi-bin/musicu.fcg?format=json&data='))
  assert.equal(calls[0].cookie, undefined, '搜索是公开接口，不带账号 cookie')
  const payload = JSON.parse(new URL(calls[0].url).searchParams.get('data'))
  assert.deepEqual([payload.req_0.module, payload.req_0.method, payload.req_0.param.query, payload.req_0.param.num_per_page], ['music.search.SearchCgiService', 'DoSearchForQQMusicDesktop', 'Two Steps From Hell El Dorado (Dubstep Remix)', 10])
  assert.deepEqual(out, [
    { id: '003a', title: 'El Dorado (Dubstep Remix)', artist: 'Two Steps From Hell', album: 'Burn', durationMs: 185000, paid: true },
    { id: '003b', title: 'El Dorado', artist: '', album: '', durationMs: 261000, paid: undefined },
  ])
  assert.deepEqual(await qq.search('   '), [])
})
