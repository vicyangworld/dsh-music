/** §3.6 说话 / 朗读时压低音量：登记簿（每个理由一份、取最狠的、到期自动作废）和三条路由（不联网、不碰音频）。
 *  node --test tests/audio-focus.test.mjs */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import {
  DEFAULT_DUCK_FADE_MS, DEFAULT_DUCK_LEVEL, DEFAULT_DUCK_TTL_MS, MAX_DUCK_TTL_MS,
  createAudioFocus, normalizeReason, registerAudioFocusRoutes,
} from '../bundle/host/audio-focus.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
/** 等到条件成立再往下（最多 maxMs）。到期靠真定时器：机器忙的时候定时器会晚几十毫秒，睡固定时长会假红。 */
async function until(cond, maxMs = 3000) {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > maxMs) throw new Error(`等了 ${maxMs}ms 条件还没成立`)
    await sleep(5)
  }
}

/* ── 登记簿 ── */

test('没压的时候：不活跃、倍率 1；理由只认小写字母、数字和 : _ -（1..64 位），前后空白和大写不算差别', () => {
  const af = createAudioFocus()
  assert.deepEqual(af.state(), { active: false, level: 1, fadeMs: 0, reasons: [] })
  assert.equal(normalizeReason('  TTS '), 'tts')
  assert.equal(normalizeReason('meeting:zoom-1_a'), 'meeting:zoom-1_a')
  for (const bad of ['', '  ', '有中文', 'a b', 'x'.repeat(65), null, undefined, 42]) assert.equal(normalizeReason(bad), '', String(bad))
  assert.equal(af.begin({ reason: '有中文' }), null, '理由不合法：不登记')
  assert.deepEqual(af.state().reasons, [])
})

test('begin 默认压到 30%、300 毫秒淡入、60 秒后自动作废；level / fadeMs / ttlMs 都夹在合法范围', () => {
  let at = 1000
  const af = createAudioFocus({ now: () => at })
  assert.deepEqual(af.begin({ reason: 'tts' }), { active: true, level: DEFAULT_DUCK_LEVEL, fadeMs: DEFAULT_DUCK_FADE_MS, reasons: ['tts'] })
  assert.equal(DEFAULT_DUCK_LEVEL, 0.3)
  assert.equal(DEFAULT_DUCK_FADE_MS, 300)
  af.begin({ reason: 'loud', level: 7, fadeMs: 99999, ttlMs: 1e9 })
  assert.deepEqual(af.state(), { active: true, level: 0.3, fadeMs: 300, reasons: ['tts', 'loud'] })
  at += DEFAULT_DUCK_TTL_MS - 1
  assert.deepEqual(af.state().reasons, ['tts', 'loud'], '差 1 毫秒还没到期')
  at += 1
  assert.deepEqual(af.state(), { active: true, level: 1, fadeMs: 5000, reasons: ['loud'] }, 'tts 到期自动作废；loud 的 ttl 被夹到 5 分钟，还在')
  assert.deepEqual(af.end('loud').reasons, [])
  at += 100
  af.begin({ reason: 'a', level: '0.5', fadeMs: '120', ttlMs: '500' })
  assert.deepEqual(af.state(), { active: true, level: 0.5, fadeMs: 120, reasons: ['a'] }, '字符串数字也认')
  at += 500
  assert.equal(af.state().active, false)
  af.begin({ reason: 'a', ttlMs: 0 })
  at += MAX_DUCK_TTL_MS * 3
  assert.deepEqual(af.state().reasons, ['a'], 'ttlMs 给 0 = 不自动过期')
  af.begin({ reason: 'b', ttlMs: MAX_DUCK_TTL_MS * 10 })
  assert.equal(MAX_DUCK_TTL_MS, 300000, 'ttl 最长 5 分钟')
  af.dispose() // 末尾那份还挂着 5 分钟的定时器：不收掉测试进程要陪它等
})

test('同时几份取压得最狠的那一份；end 只收自己那份，还有别的在压就继续压；重复 begin = 续期', () => {
  let at = 0
  const af = createAudioFocus({ now: () => at })
  af.begin({ reason: 'tts', level: 0.5, ttlMs: 1000 })
  af.begin({ reason: 'meeting', level: 0.2, fadeMs: 80, ttlMs: 5000 })
  assert.deepEqual(af.state(), { active: true, level: 0.2, fadeMs: 80, reasons: ['tts', 'meeting'] })
  assert.deepEqual(af.end('tts'), { active: true, level: 0.2, fadeMs: 80, reasons: ['meeting'] }, '最狠的还在：状态不变')
  assert.deepEqual(af.end('meeting'), { active: false, level: 1, fadeMs: 0, reasons: [] })
  assert.deepEqual(af.end('meeting'), { active: false, level: 1, fadeMs: 0, reasons: [] }, '收一个没有的：也不抛')
  at += 400
  af.begin({ reason: 'tts', level: 0.4, ttlMs: 1000 })
  at += 900
  af.begin({ reason: 'tts', level: 0.4, ttlMs: 1000 })
  at += 200
  assert.deepEqual(af.state().reasons, ['tts'], '续期过了原来的到期时刻还在')
  af.begin({ reason: 'other', level: 0.4 })
  af.clear()
  assert.deepEqual(af.state(), { active: false, level: 1, fadeMs: 0, reasons: [] }, 'clear 全部收掉')
  af.dispose()
})

test('configure 定听众的两项偏好：之后没带 level / fadeMs 的调用方按它来；夹在 0..1 和 0..5000', () => {
  const af = createAudioFocus()
  assert.deepEqual(af.configure({ duckLevel: 0.6, duckFadeMs: 250.6, voiceInputPause: true }), { duckLevel: 0.6, duckFadeMs: 251 }, '不认识的字段不理')
  af.begin({ reason: 'tts' })
  assert.deepEqual(af.state(), { active: true, level: 0.6, fadeMs: 251, reasons: ['tts'] })
  af.configure({ duckLevel: -3, duckFadeMs: 'x' })
  assert.deepEqual(af.configure(null), { duckLevel: 0, duckFadeMs: 251 })
  af.dispose()
})

test('onChange：开始、结束、到期各通知一次；松开时带「按谁的 fadeMs 淡回来」；到期靠真定时器', async () => {
  const seen = []
  const af = createAudioFocus({ onChange: (s) => seen.push(s) })
  af.begin({ reason: 'tts', level: 0.3, fadeMs: 120, ttlMs: 40 })
  af.begin({ reason: 'meeting', level: 0.6, fadeMs: 900 })
  assert.deepEqual(seen.map((s) => [s.active, s.level, s.fadeMs, s.reasons.join(',')]), [
    [true, 0.3, 120, 'tts'],
    [true, 0.3, 120, 'tts,meeting'],
  ])
  seen.length = 0
  af.end('tts')
  assert.deepEqual(seen, [{ active: true, level: 0.6, fadeMs: 900, reasons: ['meeting'] }])
  assert.deepEqual(seen.at(-1), { active: true, level: 0.6, fadeMs: 900, reasons: ['meeting'] }, '到期的不是最狠的那份：只少一个理由')
  af.begin({ reason: 'short', level: 0.1, fadeMs: 77, ttlMs: 30 })
  const before = seen.length
  await until(() => seen.length > before)
  assert.deepEqual(seen.slice(before), [{ active: true, level: 0.6, fadeMs: 900, reasons: ['meeting'] }], '最狠的到期：退到次狠的')
  seen.length = 0
  af.end('meeting')
  assert.deepEqual(seen, [{ active: false, level: 1, fadeMs: 900, reasons: [] }])
  const lone = []
  const af2 = createAudioFocus({ onChange: (s) => lone.push(s) })
  af2.begin({ reason: 'only', level: 0.3, fadeMs: 55, ttlMs: 30 })
  await until(() => lone.at(-1)?.active === false)
  assert.deepEqual(lone.at(-1), { active: false, level: 1, fadeMs: 55, reasons: [] }, '唯一一份到期：不活跃了，但带着它的 fadeMs 好淡回来')
  af2.dispose()
  af.dispose()
})

test('两份同时在压：先到期的那份到点之后，后到期的那份到点照样通知（定时器不被前一份带走）', async () => {
  const seen = []
  const af = createAudioFocus({ onChange: (s) => seen.push(s) })
  af.begin({ reason: 'early', level: 0.2, fadeMs: 50, ttlMs: 30 })
  af.begin({ reason: 'late', level: 0.5, fadeMs: 60, ttlMs: 150 })
  seen.length = 0
  await until(() => seen.length > 0)
  assert.deepEqual(seen[0], { active: true, level: 0.5, fadeMs: 60, reasons: ['late'] }, '先到期的那份到点：退到后到期的那份')
  await until(() => seen.length > 1)
  assert.deepEqual(seen[1], { active: false, level: 1, fadeMs: 60, reasons: [] }, '后到期的那份到点也通知：不活跃了，带着它的 fadeMs 淡回来')
  af.dispose()
})

test('定时器到早了（它的钟比 Date.now() 快一两毫秒）：什么都没清掉就不白发通知，等到了点再通知', async () => {
  let clock = 1000
  const seen = []
  const af = createAudioFocus({ now: () => clock, onChange: (s) => seen.push(s) })
  af.begin({ reason: 'early', level: 0.25, fadeMs: 70, ttlMs: 30 }) // 定时器 30ms 后到点，但「钟」没走
  seen.length = 0
  await sleep(80)
  assert.deepEqual(seen, [], '到点了钟却没到：什么都没清掉，不通知（也不空转报错）')
  clock = 1030
  await until(() => seen.length > 0)
  assert.deepEqual(seen, [{ active: false, level: 1, fadeMs: 70, reasons: [] }], '钟走到了：这才通知，带它的 fadeMs 淡回来')
  af.dispose()
})

/* ── 路由 ── */

function fakeServer() {
  const routes = new Map()
  return {
    routes,
    register({ path, handler }) { routes.set(path, handler); return () => routes.delete(path) },
  }
}
const fakeReq = (method, url, body = '') => {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  req.destroy = () => {}
  queueMicrotask(() => { if (body) req.emit('data', Buffer.from(body)); req.emit('end') })
  return req
}
const fakeRes = () => { const res = new EventEmitter(); res.writeHead = (status) => { res.status = status }; res.end = (body) => { res.body = body }; return res }
const call = async (handler, method, url, body) => { const res = fakeRes(); await handler(fakeReq(method, url, body), res); return { status: res.status, json: res.body ? JSON.parse(res.body) : null } }

test('三条路由：duck 只收 POST（缺 reason / active 不是布尔 / 坏 JSON 回 400）；status 只收 GET；config 回两项偏好', async () => {
  const server = fakeServer()
  const lines = []
  const focus = createAudioFocus()
  const disposers = registerAudioFocusRoutes(server, { audioFocus: focus, diagnostics: { info: (msg, data) => lines.push([msg, data]) } })
  assert.deepEqual([...server.routes.keys()].sort(), [
    '/dsh-music/api/audio-focus/config',
    '/dsh-music/api/audio-focus/duck',
    '/dsh-music/api/audio-focus/status',
  ])
  const duck = server.routes.get('/dsh-music/api/audio-focus/duck')
  const status = server.routes.get('/dsh-music/api/audio-focus/status')
  const config = server.routes.get('/dsh-music/api/audio-focus/config')

  assert.deepEqual(await call(status, 'GET', '/dsh-music/api/audio-focus/status'), { status: 200, json: { ok: true, active: false, level: 1, fadeMs: 0, reasons: [] } })
  assert.equal((await call(status, 'POST', '/x')).status, 405)

  assert.equal((await call(duck, 'GET', '/x')).status, 405)
  assert.deepEqual(await call(duck, 'POST', '/x', '{bad'), { status: 400, json: { error: '请求体不是合法 JSON' } })
  assert.deepEqual(await call(duck, 'POST', '/x', '{}'), { status: 400, json: { error: '缺少 reason' } })
  assert.equal((await call(duck, 'POST', '/x', JSON.stringify({ reason: '朗读' }))).status, 400, '理由不合法')
  assert.equal((await call(duck, 'POST', '/x', JSON.stringify({ reason: 'tts' }))).status, 400, '没给 active')
  assert.equal((await call(duck, 'POST', '/x', JSON.stringify({ reason: 'tts', active: 'yes' }))).status, 400, 'active 不是布尔')
  assert.equal((await call(duck, 'POST', '/x', 'x'.repeat(20000))).status, 400, '请求体过大')

  assert.deepEqual(await call(duck, 'POST', '/x', JSON.stringify({ reason: ' TTS ', active: true, level: 0.25, fadeMs: 80, ttlMs: 1000 })), { status: 200, json: { ok: true, active: true, level: 0.25, fadeMs: 80, reasons: ['tts'] } })
  assert.deepEqual(await call(duck, 'POST', '/x', JSON.stringify({ reason: 'tts', active: false })), { status: 200, json: { ok: true, active: false, level: 1, fadeMs: 0, reasons: [] } })
  assert.deepEqual(lines, [['audio-focus.duck', { reason: 'TTS', active: true, level: 0.25 }], ['audio-focus.duck', { reason: 'tts', active: false, level: 1 }]], '每次都记一行诊断')

  assert.equal((await call(config, 'GET', '/x')).status, 405)
  assert.equal((await call(config, 'POST', '/x', '{')).status, 400)
  assert.deepEqual(await call(config, 'POST', '/x', JSON.stringify({ duckLevel: 0.45, duckFadeMs: 200 })), { status: 200, json: { ok: true, duckLevel: 0.45, duckFadeMs: 200 } })
  assert.deepEqual(await call(duck, 'POST', '/x', JSON.stringify({ reason: 'plain', active: true })), { status: 200, json: { ok: true, active: true, level: 0.45, fadeMs: 200, reasons: ['plain'] } }, '没带货的按偏好来')
  for (const dispose of disposers) dispose()
  assert.equal(server.routes.size, 0)
  focus.dispose()
})

test('main.js 接线：建登记簿（状态一变就经点歌队列广播）、注册三条路由、停用时收尾', () => {
  const main = fs.readFileSync(new URL('../bundle/host/main.js', import.meta.url), 'utf8')
  assert.match(main, /import \{ createAudioFocus, registerAudioFocusRoutes \} from '\.\/audio-focus\.js'/)
  assert.match(main, /const audioFocus = createAudioFocus\(\{\s*onChange: \(duck\) => control\.submit\(\{ action: 'duck', fanout: true, duck \}\),?\s*\}\)/)
  assert.match(main, /\.\.\.registerAudioFocusRoutes\(ctx\.webServer, \{ audioFocus, diagnostics \}\)/)
  assert.match(main, /audioFocus\.dispose\(\)/)
})
