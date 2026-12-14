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

test('网易云风控限流（405 / 406）不切 weapi 翻倍打请求；search 支持携带 cookie；freeTrialInfo.start > 0 带回 clipStartMs', async () => {
  for (const code of [405, 406]) {
    const { netease, calls } = fakeNetease(() => reply({ code, message: '操作频繁，请稍候再试' }))
    await assert.rejects(() => netease.search('阿杜 他一定很爱你', { cookie: 'MUSIC_U=vip123' }), (err) => err && err.status === 429 && err.rateLimited === true)
    assert.equal(calls.length, 1, `code ${code} 直接止损，不再追加 weapi 请求`)
    assert.match(calls[0].cookie, /MUSIC_U=vip123/, 'search 透传已登录 cookie')
  }
  const { netease: neTrial } = fakeNetease(() => reply({ code: 200, data: [{ ...FREE, level: 'standard', fee: 1, freeTrialInfo: { start: 15, end: 45 } }] }))
  const out = await neTrial.stream('', '254191', 'high')
  assert.equal(out.preview, true)
  assert.equal(out.clipStartMs, 15000, 'freeTrialInfo.start（秒）换算成毫秒 clipStartMs')
})

/* ── QQ 音乐 ── */

const MID = '002f6kjO3yqwfd'
const VIP_MID = '0039MnYb0qxYhV'
const QQ_COOKIE = 'qqmusic_key=KEY; qm_keyst=KEY; uin=o123456; qqmusic_uin=123456'

function fakeQQ(handler, opts = {}) {
  const calls = []
  const qq = createQQMusic({
    retryDelayMs: 0,
    ...opts,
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
const detail = (payPlay, { mid = VIP_MID, mediaMid, file } = {}) => reply({
  code: 0,
  req_0: { code: 0, data: { track_info: { mid, pay: { pay_play: payPlay }, file: { size_128mp3: 1862181, ...(mediaMid ? { media_mid: mediaMid } : {}), ...(file || {}) } } } },
})

test('QQ 取流：走 vkey.GetVkeyServer / CgiGetVkey；要 high 先问 320、空了再问 128，地址 = sip + purl 且升 https', async () => {
  const { qq, calls } = fakeQQ((call) => (call.method === 'get_song_detail' ? detail(0, { mid: MID }) : vkey(call.param.filename[0].startsWith('M800') ? '' : 'M500' + MID + '.mp3?guid=1429839143&vkey=ABC')))
  const out = await qq.stream('', MID, 'high')
  const vkeyCalls = calls.filter((c) => c.method === 'CgiGetVkey')
  assert.deepEqual(vkeyCalls.map((c) => c.param.filename), [['M800' + MID + '.mp3'], ['M500' + MID + '.mp3']])
  assert.deepEqual(out, { url: 'https://aqqmusic.tc.qq.com/M500' + MID + '.mp3?guid=1429839143&vkey=ABC', quality: 'standard', preview: false })
  const p = vkeyCalls[0].param
  assert.deepEqual(p.songmid, [MID])
  assert.deepEqual(p.songtype, [0])
  assert.equal(p.platform, '20')
  assert.equal(p.loginflag, 1)
  assert.match(String(p.guid), /^\d+$/, 'guid 是一串数字')
  assert.equal(vkeyCalls[0].module, 'vkey.GetVkeyServer')
  assert.equal(vkeyCalls[0].loginUin, '0', '匿名 uin 用 0')
  assert.equal(vkeyCalls[0].comm.ct, 24)
})

test('QQ 取流：songmid 与 file.media_mid 不同（避免 CDN 404）→ filename 用 media_mid、songmid 保持原 mid；结果缓存且 size=0 的档跳过', async () => {
  const SONG_MID = '002qIj0N3HdMVP'
  const MEDIA_MID = '000OnFLl0NnDEf'
  const { qq, calls } = fakeQQ((call) => {
    if (call.method === 'get_song_detail') return detail(0, { mid: SONG_MID, mediaMid: MEDIA_MID, file: { size_320mp3: 0, size_128mp3: 3254136 } })
    return vkey('M500' + MEDIA_MID + '.mp3?vkey=REAL')
  })
  const out = await qq.stream('', SONG_MID, 'high')
  const detailCalls = calls.filter((c) => c.method === 'get_song_detail')
  const vkeyCalls = calls.filter((c) => c.method === 'CgiGetVkey')
  assert.equal(detailCalls.length, 1, '首次查一次详情拿到 media_mid')
  assert.deepEqual(vkeyCalls.map((c) => c.param.filename), [['M500' + MEDIA_MID + '.mp3']], 'size_320mp3=0 跳过 320，且文件名用 media_mid')
  assert.deepEqual(vkeyCalls[0].param.songmid, [SONG_MID], 'songmid 仍传原 mid')
  assert.equal(out.url, 'https://aqqmusic.tc.qq.com/M500' + MEDIA_MID + '.mp3?vkey=REAL')
  /* 第二次取流命中 media_mid 缓存，不再重查 get_song_detail */
  await qq.stream('', SONG_MID, 'standard')
  assert.equal(calls.filter((c) => c.method === 'get_song_detail').length, 1, 'media_mid 命中缓存不再查详情')
  assert.deepEqual(calls[calls.length - 1].param.filename, ['M500' + MEDIA_MID + '.mp3'])
})

test('QQ 取流：standard 只问一次 vkey；lossless 按 flac → 320 → 128 降', async () => {
  const one = fakeQQ(() => vkey('M500' + MID + '.mp3?vkey=1'))
  assert.equal((await one.qq.stream('', MID, 'standard')).quality, 'standard')
  assert.equal(one.calls.filter((c) => c.method === 'CgiGetVkey').length, 1)
  const lossless = fakeQQ((call) => vkey(call.param.filename && call.param.filename[0].startsWith('M500') ? 'M500' + MID + '.mp3?vkey=1' : ''))
  const out = await lossless.qq.stream('', MID, 'lossless')
  assert.deepEqual(lossless.calls.filter((c) => c.method === 'CgiGetVkey').map((c) => c.param.filename[0].slice(0, 4)), ['F000', 'M800', 'M500'])
  assert.equal(out.quality, 'standard')
})

test('QQ 取流：会员歌全档都空 → 匿名 need-login、登录 need-vip；登录时请求带 uin 和 cookie', async () => {
  const anon = fakeQQ((call) => (call.method === 'get_song_detail' ? detail(1) : vkey('')))
  assert.deepEqual(await anon.qq.stream('', VIP_MID, 'high'), { url: '', case: 'need-login' })
  assert.equal(anon.calls.filter((c) => c.method === 'CgiGetVkey').length, 2, '320、128 各问一次')
  assert.equal(anon.calls.filter((c) => c.method === 'get_song_detail').length, 1, '详情只需问一次，复用 pay_play')
  const logged = fakeQQ((call) => (call.method === 'get_song_detail' ? detail(1) : vkey('')))
  assert.deepEqual(await logged.qq.stream(QQ_COOKIE, VIP_MID, 'high'), { url: '', case: 'need-vip' })
  const loggedVkeys = logged.calls.filter((c) => c.method === 'CgiGetVkey')
  assert.ok(loggedVkeys.every((c) => c.param.uin === '123456' && c.loginUin === '123456'), 'vkey 请求带登录的 QQ 号')
  assert.match(loggedVkeys[0].cookie, /qm_keyst=KEY/)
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

test('QQ 搜索：非 0 错误码 / 缺 body 时自动重试一次；连续两次失败抛错（不静默返回空）；顺带缓存 file.media_mid', async () => {
  let n = 0
  const { qq, calls } = fakeQQ((call) => {
    if (call.method === 'DoSearchForQQMusicDesktop') {
      n++
      if (n === 1) return reply({ code: 0, req_0: { code: 500001, data: {} } })
      return reply({ code: 0, req_0: { code: 0, data: { body: { song: { list: [
        { mid: '00SONG', title: '他一定很爱你', singer: [{ name: '阿杜' }], interval: 210, file: { media_mid: '00MEDIA' } },
      ] } } } } })
    }
    return vkey('M50000MEDIA.mp3?vkey=OK')
  })
  const rows = await qq.search('阿杜 他一定很爱你', { limit: 5 })
  assert.equal(n, 2, '首次非 0 错误码后重试一次成功')
  assert.equal(rows.length, 1)
  /* 搜索里带回的 file.media_mid 进缓存：紧接着 stream 直接用 00MEDIA，不查 get_song_detail */
  await qq.stream('', '00SONG', 'standard')
  assert.equal(calls.filter((c) => c.method === 'get_song_detail').length, 0)
  assert.deepEqual(calls[calls.length - 1].param.filename, ['M50000MEDIA.mp3'])
  /* 连续两次失败：抛错而非静默返空 */
  const bad = fakeQQ(() => reply({ code: 0, req_0: { code: -1, data: {} } }))
  await assert.rejects(() => bad.qq.search('test'), /QQ 音乐搜索失败/)
  assert.equal(bad.calls.length, 2)
})
