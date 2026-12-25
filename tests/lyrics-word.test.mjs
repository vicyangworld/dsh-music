/** §3.15 逐字歌词（主机）：TTML → 句子带词级时间（words = [{ t, d, text }]，秒）。
 * 覆盖：parseTtml 的切词规则（和声 / 翻译 / 西文空格 / 多行排版 / 实体）、句子文字与从前一致、
 * 管线把 words 送到载荷与缓存、路由原样透传、手动粘贴 / 恢复自动之后的 words。
 * 零外网：fetch 全部打桩。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { parseTtml, ttmlLines, ttmlToText, fetchAmllLyric } from '../bundle/host/metadata/amll.js'
import { parseYrc, parseQrc, parseKrc, mergeTranslations, parseSidecarContent } from '../bundle/host/metadata/verbatim.js'
import { parseLyricsText } from '../bundle/host/metadata/lrc.js'
import { fetchNeteaseLyric } from '../bundle/host/metadata/netease.js'
import { fetchQqLyric } from '../bundle/host/metadata/qq.js'
import { createSidecarLyrics } from '../bundle/host/metadata/sidecar.js'
import { createMetadataCache } from '../bundle/host/metadata/cache.js'
import { createLyricsPipeline, WORDS_FORMAT } from '../bundle/host/metadata/lyrics.js'
import { registerMetadataRoutes } from '../bundle/host/metadata/index.js'

/* 晴天：AMLL 上真实的两段（一行压平、每个字一个带 begin/end 的 span）；制作人员行是另加的 */
const QING_TIAN = '<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata"><head><metadata><ttm:agent type="person" xml:id="v1"/></metadata></head><body dur="04:25.541"><div xmlns="" begin="00:29.231" end="04:25.541"><p begin="00:00.000" end="00:04.000" itunes:key="L0"><span begin="00:00.000" end="00:04.000">作词 : 周杰伦</span></p><p begin="00:29.231" end="00:32.723" ttm:agent="v1" itunes:key="L1"><span begin="00:29.231" end="00:29.692">故</span><span begin="00:29.692" end="00:30.057">事</span><span begin="00:30.057" end="00:30.472">的</span><span begin="00:30.472" end="00:31.329">小</span><span begin="00:31.329" end="00:31.799">黄</span><span begin="00:31.799" end="00:32.723">花</span></p><p begin="00:32.723" end="00:36.238" ttm:agent="v1" itunes:key="L2"><span begin="00:32.723" end="00:33.132">从</span><span begin="00:33.132" end="00:33.571">出</span><span begin="00:33.571" end="00:34.012">生</span></p></div></body></tt>'

/* 孤勇者：和声（ttm:role="x-bg"）是嵌在主句里的容器，排在主句所有字之后 */
const GUYONG = '<p begin="03:41.272" end="03:44.938" itunes:key="L1"><span begin="03:41.272" end="03:41.714">去</span><span begin="03:41.714" end="03:42.350">吗</span> <span begin="03:42.472" end="03:42.723">去</span><span begin="03:42.723" end="03:43.175">啊</span> <span begin="03:43.440" end="03:43.648">以</span><span begin="03:43.648" end="03:44.308">最卑微</span><span begin="03:44.308" end="03:44.523">的</span><span begin="03:44.523" end="03:44.938">梦</span> <span ttm:role="x-bg" begin="03:42.019" end="03:43.460"><span begin="03:42.019" end="03:42.471">(去吗</span> <span begin="03:42.918" end="03:43.460">去啊)</span></span></p>'

/* 鳥の詩：翻译（ttm:role="x-translation"）没有时间，排在这句最后 */
const TORI = '<p begin="00:15.551" end="00:16.714" itunes:key="L1"><span begin="00:15.551" end="00:15.946">消え</span><span begin="00:15.946" end="00:16.309">ゆく</span><span begin="00:16.309" end="00:16.714">飛跡雲</span><span ttm:role="x-translation" xml:lang="zh-CN">我们目送消散而去的航迹云</span></p>'

const noWords = (line) => !Object.prototype.hasOwnProperty.call(line, 'words')
const r3 = (x) => Math.round(x * 1000) / 1000

/* ---------------- 纯函数：parseTtml / ttmlLines / ttmlToText ---------------- */

test('parseTtml：逐句带词级时间（秒，起 + 时长），句子的时间和文字与从前一致', () => {
  const out = parseTtml(QING_TIAN)
  assert.equal(out.synced, true)
  assert.equal(out.instrumental, false)
  assert.deepEqual(out.lines.map((l) => l.time), [29.231, 32.723])
  assert.deepEqual(out.lines.map((l) => l.text), ['故事的小黄花', '从出生'])
  assert.deepEqual(out.lines[0].words, [
    { t: 29.231, d: 0.461, text: '故' },
    { t: 29.692, d: 0.365, text: '事' },
    { t: 30.057, d: 0.415, text: '的' },
    { t: 30.472, d: 0.857, text: '小' },
    { t: 31.329, d: 0.47, text: '黄' },
    { t: 31.799, d: 0.924, text: '花' },
  ])
  assert.deepEqual(out.lines[1].words, [
    { t: 32.723, d: 0.409, text: '从' },
    { t: 33.132, d: 0.439, text: '出' },
    { t: 33.571, d: 0.441, text: '生' },
  ])
})

test('ttmlToText 的输出没变（兼容出口：不清洗，格式照旧），正文各句和 parseTtml 的句子一一对应', () => {
  const text = ttmlToText(QING_TIAN)
  const lines = parseTtml(QING_TIAN).lines
  assert.equal(text, '[0:00.00]作词 : 周杰伦\n[0:29.23]故事的小黄花\n[0:32.72]从出生')
  const shipped = text.split('\n').slice(1).map((row) => row.replace(/^\[[^\]]*\]/, ''))
  assert.deepEqual(shipped, lines.map((l) => l.text))
})

test('制作人员行照样清掉（连同它的词）；纯音乐占位 → instrumental', () => {
  const out = parseTtml(QING_TIAN)
  assert.ok(!out.lines.some((l) => /作词|作曲/.test(l.text)))
  const instrumental = parseTtml('<p begin="00:01.00" end="00:03.00"><span begin="00:01.00" end="00:03.00">纯音乐，请欣赏</span></p>')
  assert.deepEqual(instrumental, { synced: false, lines: [], plain: null, instrumental: true })
})

test('西文：词与词之间的空格跟着后一个词走，句子文字不变', () => {
  const [line] = parseTtml('<p begin="00:42.835" end="00:44.600"><span begin="00:42.835" end="00:43.274">Do</span> <span begin="00:43.274" end="00:43.600">Re</span> <span begin="00:43.600" end="00:43.900">Mi</span></p>').lines
  assert.equal(line.text, 'Do Re Mi')
  assert.deepEqual(line.words, [
    { t: 42.835, d: 0.439, text: 'Do' },
    { t: 43.274, d: 0.326, text: ' Re' },
    { t: 43.6, d: 0.3, text: ' Mi' },
  ])
  assert.equal(line.words.map((w) => w.text).join(''), line.text)
})

test('和声（x-bg）包在外层的 span 只是容器：里面的字按自己的时间，外层不占一个词', () => {
  const [line] = parseTtml(GUYONG).lines
  assert.equal(line.text, '去吗 去啊 以最卑微的梦 (去吗 去啊)')
  assert.equal(line.words.length, 10)
  assert.ok(line.words.every((w) => w.text.trim() !== ''))
  assert.deepEqual(line.words.slice(0, 4), [
    { t: 221.272, d: 0.442, text: '去' },
    { t: 221.714, d: 0.636, text: '吗' },
    { t: 222.472, d: 0.251, text: ' 去' },
    { t: 222.723, d: 0.452, text: '啊' },
  ])
  /* 和声跟主句的「去」同时开口，但排在句子文字的最后 */
  assert.deepEqual(line.words.slice(-2), [
    { t: 222.019, d: 0.452, text: ' (去吗' },
    { t: 222.918, d: 0.542, text: ' 去啊)' },
  ])
})

test('翻译（没时间的 span）跟在前一个词唱完的时刻、整段一次亮', () => {
  const [line] = parseTtml(TORI).lines
  assert.equal(line.text, '消えゆく飛跡雲我们目送消散而去的航迹云')
  assert.equal(line.words.length, 4)
  assert.deepEqual(line.words[2], { t: 16.309, d: 0.405, text: '飛跡雲' })
  assert.deepEqual(line.words[3], { t: r3(16.309 + 0.405), d: 0, text: '我们目送消散而去的航迹云' })
})

test('没时间的字排在最前面（前面没有词）→ 跟下一个词同时亮', () => {
  const [line] = parseTtml('<p begin="00:10.00" end="00:12.00">啊<span begin="00:10.50" end="00:11.00">你</span></p>').lines
  assert.equal(line.text, '啊你')
  assert.deepEqual(line.words, [
    { t: 10.5, d: 0, text: '啊' },
    { t: 10.5, d: 0.5, text: '你' },
  ])
})

test('没时间的字外层有带时间的 span → 用外层的时间', () => {
  const [line] = parseTtml('<p begin="00:05.00" end="00:08.00"><span begin="00:05.00" end="00:08.00">Yeah<span ttm:role="x-translation">耶</span></span></p>').lines
  assert.equal(line.text, 'Yeah耶')
  assert.deepEqual(line.words, [
    { t: 5, d: 3, text: 'Yeah' },
    { t: 5, d: 3, text: '耶' },
  ])
})

test('整句没有带时间的 span → 不带 words（照旧整句）；混排的文档逐句判断', () => {
  const out = parseTtml('<p begin="00:01.00" end="00:02.00">今天我</p><p begin="00:02.00" end="00:03.00"><span begin="00:02.00" end="00:02.50">寒</span><span begin="00:02.50" end="00:03.00">夜里</span></p>')
  assert.deepEqual(out.lines.map((l) => l.text), ['今天我', '寒夜里'])
  assert.ok(noWords(out.lines[0]))
  assert.deepEqual(out.lines[1].words.map((w) => w.text), ['寒', '夜里'])
})

test('多行排版的 TTML：换行缩进不算词；汉字之间的换行不留空格，西文之间留一个空格；实体照常解码', () => {
  const ttml = ['<tt><body><div>', '  <p begin="00:05.00" end="00:07.00">', '    <span begin="00:05.00" end="00:06.00">A &amp; B</span>',
    '    <span begin="00:06.00" end="00:07.00">&#20320;&#22909;</span>', '  </p>', '  <p begin="00:07.50" end="00:08.50">',
    '    <span begin="00:07.50" end="00:08.00">你</span>', '    <span begin="00:08.00" end="00:08.50">好</span>', '  </p>', '</div></body></tt>'].join('\n')
  const { lines } = parseTtml(ttml)
  assert.deepEqual(lines.map((l) => l.text), ['A & B 你好', '你好'])
  assert.deepEqual(lines[0].words, [
    { t: 5, d: 1, text: 'A & B' },
    { t: 6, d: 1, text: ' 你好' },
  ])
  assert.deepEqual(lines[1].words.map((w) => w.text), ['你', '好'])
  assert.equal(parseTtml('<p begin="00:01.00" end="00:02.00"><span begin="00:01.00" end="00:02.00">a &lt; b &quot;c&quot; &amp; d</span></p>').lines[0].text, 'a < b "c" & d')
})

test('段落乱序 → 按开始时间排；没有 begin / 时间非法的段落跳过；同一段里换行 <br/> 当空格', () => {
  const lines = ttmlLines('<p begin="00:09.00" end="00:10.00">后</p><p begin="00:01.500" end="00:02.00">前</p><p>没时间</p><p begin="abc">坏时间</p><p begin="2s" end="3s">甲<br/>乙</p>')
  assert.deepEqual(lines.map((l) => [l.start, l.text]), [[1.5, '前'], [2, '甲 乙'], [9, '后']])
  assert.ok(lines.every((l) => noWords(l)))
})

test('空 / 非法 TTML → null；只剩制作人员行 → null', () => {
  assert.equal(parseTtml(''), null)
  assert.equal(parseTtml(null), null)
  assert.equal(parseTtml('<html><body>不是 TTML</body></html>'), null)
  assert.equal(parseTtml('<p>没有时间标签</p>'), null)
  assert.equal(parseTtml('<p begin="00:01.00" end="00:02.00"><span begin="00:01.00" end="00:02.00">作词 : 某人</span></p>'), null)
  assert.equal(ttmlToText(''), '')
  assert.deepEqual(ttmlLines('<p>没时间</p>'), [])
})

test('不变量：带 words 的句子，词按顺序拼起来就是句子文字；每个词有起有时长；词不在句子开口之前', () => {
  for (const ttml of [QING_TIAN, GUYONG, TORI]) {
    for (const line of parseTtml(ttml).lines) {
      if (noWords(line)) continue
      assert.equal(line.words.map((w) => w.text).join(''), line.text)
      for (const w of line.words) {
        assert.equal(typeof w.t, 'number')
        assert.equal(typeof w.d, 'number')
        assert.ok(w.d >= 0 && w.text !== '')
      }
      /* 词不在句子开口之前（和声排在句子末尾，但它的起点在句子里） */
      for (const w of line.words) assert.ok(w.t >= line.time - 0.001)
    }
  }
})

/* ---------------- fetchAmllLyric ---------------- */

test('fetchAmllLyric 回 ttml / text / parsed，parsed 带词级时间', async (t) => {
  const old = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({ data: { lyrics: QING_TIAN } }), { status: 200 })
  t.after(() => { globalThis.fetch = old })
  const got = await fetchAmllLyric('netease', 186016)
  assert.ok(got)
  assert.equal(got.ttml, QING_TIAN)
  assert.ok(got.text.includes('[0:29.23]故事的小黄花'))
  assert.deepEqual(got.parsed.lines[0].words.map((w) => w.text), ['故', '事', '的', '小', '黄', '花'])
  /* 歌词库没收录 → null */
  globalThis.fetch = async () => new Response('{}', { status: 200 })
  assert.equal(await fetchAmllLyric('qq', 1), null)
})

/* ---------------- 管线：AMLL 的 words 进载荷、进缓存 ---------------- */

const RECORD = {
  id: '0123456789abcdef',
  filePath: '/tmp/fake/海阔天空.mp3',
  meta: { title: '海阔天空', artist: '黄家驹', album: '乐与怒', duration: 323 },
}
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** LRCLIB / 网易云 / QQ 都没词、但网易云搜索命中过 id → 只有 AMLL 有货 */
async function amllWorld(t, ttml = QING_TIAN) {
  const dir = await mkdtemp(join(tmpdir(), 'dshm-lyrics-word-'))
  const old = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url) => {
    const u = String(url)
    calls.push(u)
    if (u.includes('lrclib.net/api/get')) return json({ code: 404 }, 404)
    if (u.includes('lrclib.net/api/search')) return json([])
    if (u.includes('music.163.com/api/search/get')) return json({ result: { songs: [{ id: 347230, name: '海阔天空', duration: 324000, artists: [{ name: 'Beyond' }] }] } })
    if (u.includes('music.163.com/api/song/lyric')) return json({ lrc: { lyric: '' } })
    if (u.includes('c.y.qq.com/soso')) return json({ data: { song: { list: [] } } })
    if (u.includes('c.y.qq.com/lyric')) return json({ lyric: '' })
    if (u.includes('api.amll.dev')) return json({ data: { lyrics: ttml } })
    return json({})
  }
  const cache = createMetadataCache(dir)
  const pipeline = createLyricsPipeline({
    library: { getRecord: (id) => (id === RECORD.id ? RECORD : null), ensureScanned: async () => {} },
    cache,
    embedded: { extract: async () => null },
    sidecar: { find: async () => null },
    logger: { warn() {} },
  })
  t.after(async () => { globalThis.fetch = old; await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 30 }) })
  return { dir, cache, pipeline, calls }
}

test('管线：三家都没词、平台搜索命中 → AMLL；载荷的 lines 带 words，缓存里也带，第二次读缓存还在', async (t) => {
  const { cache, pipeline, calls } = await amllWorld(t)
  const out = await pipeline.get(RECORD.id)
  assert.equal(out.source, 'amll')
  assert.equal(out.cached, false)
  assert.deepEqual(out.lines.map((l) => l.text), ['故事的小黄花', '从出生'])
  assert.deepEqual(out.lines[0].words[0], { t: 29.231, d: 0.461, text: '故' })
  assert.deepEqual(out.data.lines[0].words, out.lines[0].words)
  assert.ok(calls.some((u) => u.includes('api.amll.dev/v1/lyrics/get?ncmMusicId=347230')))

  const saved = JSON.parse(await readFile(cache.lyricsFile(RECORD.id), 'utf8'))
  assert.equal(saved.source, 'amll')
  assert.deepEqual(saved.data.lines[0].words.map((w) => w.text), ['故', '事', '的', '小', '黄', '花'])

  const again = await pipeline.get(RECORD.id)
  assert.equal(again.cached, true)
  assert.deepEqual(again.lines[0].words, out.lines[0].words)
})

test('管线：同名 .lrc / LRCLIB / 手动粘贴来的歌词不带 words（照旧整句）', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dshm-lyrics-word-'))
  const old = globalThis.fetch
  const fetches = []
  globalThis.fetch = async (url) => {
    const u = String(url)
    fetches.push(u)
    if (u.includes('lrclib.net/api/get')) return json({ id: 7, trackName: '海阔天空', artistName: '黄家驹', duration: 323, syncedLyrics: '[00:01.00]今天我\n[00:02.00]寒夜里看雪飘过' })
    return json({})
  }
  const cache = createMetadataCache(dir)
  const library = { getRecord: (id) => (id === RECORD.id ? RECORD : null), ensureScanned: async () => {} }
  const pipeline = createLyricsPipeline({ library, cache, embedded: { extract: async () => null }, sidecar: { find: async () => null }, logger: { warn() {} } })
  t.after(async () => { globalThis.fetch = old; await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 30 }) })

  const fromLrclib = await pipeline.get(RECORD.id)
  assert.equal(fromLrclib.source, 'lrclib')
  assert.deepEqual(fromLrclib.lines.map((l) => l.text), ['今天我', '寒夜里看雪飘过'])
  assert.ok(fromLrclib.lines.every(noWords))

  const sidePipeline = createLyricsPipeline({
    library,
    cache: createMetadataCache(dir),
    embedded: { extract: async () => null },
    sidecar: { find: async () => ({ text: '[00:01.00]同名的\n[00:02.00]第二句', path: '/tmp/fake/海阔天空.lrc' }) },
    logger: { warn() {} },
  })
  const fromSidecar = await sidePipeline.get(RECORD.id, { refresh: true })
  assert.equal(fromSidecar.source, 'sidecar')
  assert.ok(fromSidecar.lines.every(noWords))

  const edited = await pipeline.edit(RECORD.id, { text: '[00:01.00]手改的\n[00:02.00]第二句', reason: 'wrong', note: '' })
  assert.equal(edited.picked, true)
  assert.equal(edited.source, 'manual')
  assert.ok(edited.lines.every(noWords))
})

test('老缓存（0.8.29 之前存的 AMLL 结果，没有词级时间）视为过期：重查一次，拿到带 words 的版本重新落盘，之后再读缓存', async (t) => {
  const { cache, pipeline, calls } = await amllWorld(t)
  await cache.writeJson(cache.lyricsFile(RECORD.id), {
    version: 2,
    source: 'amll',
    data: { synced: true, lines: [{ time: 1, text: '今天我' }, { time: 2, text: '寒夜里看雪飘过' }], plain: null },
    instrumental: false,
    message: null,
    attempts: ['amll:hit'],
    fetchedAt: Date.now(),
    picked: false,
    cand: { source: 'netease', id: 347230, title: '海阔天空', artists: ['Beyond'], duration: 324 },
  })
  const out = await pipeline.get(RECORD.id)
  assert.equal(out.source, 'amll')
  assert.equal(out.cached, false)
  assert.ok(out.attempts.includes('cache:stale'))
  assert.deepEqual(out.lines[0].words.map((w) => w.text), ['故', '事', '的', '小', '黄', '花'])

  const saved = JSON.parse(await readFile(cache.lyricsFile(RECORD.id), 'utf8'))
  assert.equal(saved.wordsFormat, WORDS_FORMAT)

  const before = calls.length
  const again = await pipeline.get(RECORD.id)
  assert.equal(again.cached, true)
  assert.deepEqual(again.lines[0].words.map((w) => w.text), ['故', '事', '的', '小', '黄', '花'])
  assert.equal(calls.length, before)
})

test('新缓存即使解析不出词级时间（整句没有带时间的 span）也带着格式标记，不会每次播放都重查', async (t) => {
  const { cache, pipeline, calls } = await amllWorld(t, '<p begin="00:01.00" end="00:02.00">今天我</p><p begin="00:02.00" end="00:03.00">寒夜里看雪飘过（遥远夜里）</p>')
  const out = await pipeline.get(RECORD.id)
  assert.equal(out.source, 'amll')
  assert.ok(out.lines.every(noWords))
  assert.equal(JSON.parse(JSON.stringify(out.attempts)).includes('cache:stale'), false)

  const before = calls.length
  const again = await pipeline.get(RECORD.id)
  assert.equal(again.cached, true)
  assert.ok(again.lines.every(noWords))
  assert.equal(calls.length, before)
})

test('手动粘贴之后这一版没有 words；「恢复自动匹配」回到 AMLL 那版又有了', async (t) => {
  const { pipeline } = await amllWorld(t)
  const first = await pipeline.get(RECORD.id)
  assert.ok(first.lines[0].words)

  const edited = await pipeline.edit(RECORD.id, { text: '[00:01.00]手改的', reason: 'wrong', note: '' })
  assert.ok(edited.lines.every(noWords))
  assert.ok((await pipeline.get(RECORD.id)).lines.every(noWords))

  const reset = await pipeline.reset(RECORD.id, { reason: 'wrong' })
  assert.equal(reset.source, 'amll')
  assert.deepEqual(reset.lines[0].words.map((w) => w.text), ['故', '事', '的', '小', '黄', '花'])
})

test('路由 GET /dsh-music/api/lyrics 把 words 原样送到客户端', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dshm-lyrics-word-'))
  const old = globalThis.fetch
  globalThis.fetch = async (url) => {
    const u = String(url)
    if (u.includes('lrclib.net/api/get')) return json({ code: 404 }, 404)
    if (u.includes('lrclib.net/api/search')) return json([])
    if (u.includes('music.163.com/api/search/get')) return json({ result: { songs: [{ id: 347230, name: '海阔天空', duration: 324000, artists: [{ name: 'Beyond' }] }] } })
    if (u.includes('music.163.com/api/song/lyric')) return json({ lrc: { lyric: '' } })
    if (u.includes('c.y.qq.com/soso')) return json({ data: { song: { list: [] } } })
    if (u.includes('c.y.qq.com/lyric')) return json({ lyric: '' })
    if (u.includes('api.amll.dev')) return json({ data: { lyrics: QING_TIAN } })
    return json({})
  }
  const handlers = []
  const disposers = registerMetadataRoutes(
    { register: (def) => { handlers.push(def); return () => {} } },
    { library: { getRecord: (id) => (id === RECORD.id ? RECORD : null), ensureScanned: async () => {} }, storage: { dataDir: dir }, logger: { warn() {} }, config: {} },
  )
  t.after(async () => { for (const d of disposers) d?.(); globalThis.fetch = old; await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 30 }) })

  const route = handlers.find((h) => h.path === '/dsh-music/api/lyrics')
  assert.ok(route)
  const calls = []
  const res = {
    status: 0,
    writeHead(status, headers) { this.status = status; this.headers = headers },
    end(body) { calls.push(body) },
  }
  await route.handler({ method: 'GET', url: `/dsh-music/api/lyrics?track=${RECORD.id}` }, res)
  assert.equal(res.status, 200)
  assert.match(res.headers['Content-Type'], /application\/json/)
  const body = JSON.parse(calls[0])
  assert.equal(body.source, 'amll')
  assert.deepEqual(body.lines[0].words.slice(0, 2), [{ t: 29.231, d: 0.461, text: '故' }, { t: 29.692, d: 0.365, text: '事' }])
})

/* ---------------- 第三期：YRC / QRC / KRC 逐字解析 + 双语翻译 ---------------- */

test('parseYrc：解析网易云逐字时间戳与 JSON 制作人清理，保留括号歌词', () => {
  const yrc = [
    '{"t":0,"c":[{"tx":"作词: "},{"tx":"方文山"}]}',
    '[12500,3200](12500,400,0)天(12900,500,0)青(13400,600,0)色(14000,700,0) (和声)',
  ].join('\n')
  const out = parseYrc(yrc)
  assert.equal(out.synced, true)
  assert.equal(out.lines.length, 1)
  assert.equal(out.lines[0].time, 12.5)
  assert.equal(out.lines[0].text, '天青色 (和声)')
  assert.deepEqual(out.lines[0].words, [
    { t: 12.5, d: 0.4, text: '天' },
    { t: 12.9, d: 0.5, text: '青' },
    { t: 13.4, d: 0.6, text: '色' },
    { t: 14, d: 0.7, text: ' (和声)' },
  ])
})

test('parseQrc：解析 QQ XML 转义包裹与行内词级时间戳', () => {
  const inner = '[ti:Test]\n[1000,2500]Hel(1000,500)lo (1500,400)wor(1900,600)ld'
  const xml = `<QrcInfos><LyricInfo><Lyric_1 LyricType="1" LyricContent="${inner.replace(/"/g, '&quot;')}"/></LyricInfo></QrcInfos>`
  const out = parseQrc(xml)
  assert.equal(out.synced, true)
  assert.equal(out.lines.length, 1)
  assert.equal(out.lines[0].time, 1)
  assert.equal(out.lines[0].text, 'Hello world')
  assert.equal(out.lines[0].words.map((w) => w.text).join(''), 'Hello world')
})

test('parseKrc：解析明文与压缩二进制 krc1 容器并提取 [language] 中文翻译', () => {
  const key = Uint8Array.from([0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69])
  const lang = Buffer.from(JSON.stringify({ content: [{ type: 1, lyricContent: [['你好世界']] }] })).toString('base64')
  const krcText = `[language:${lang}]\n[5000,2000]<0,500,0>Hel<500,500,0>lo <1000,1000,0>world`
  const compressed = deflateSync(Buffer.from(krcText, 'utf8'))
  const bin = Buffer.alloc(4 + compressed.length)
  bin.write('krc1', 0, 'ascii')
  for (let i = 0; i < compressed.length; i += 1) bin[i + 4] = compressed[i] ^ key[i & 15]

  const out = parseKrc(bin)
  assert.equal(out.synced, true)
  assert.equal(out.hasTrans, true)
  assert.equal(out.lines[0].text, 'Hello world')
  assert.equal(out.lines[0].trans, '你好世界')
  assert.deepEqual(out.lines[0].words, [
    { t: 5, d: 0.5, text: 'Hel' },
    { t: 5.5, d: 0.5, text: 'lo ' },
    { t: 6, d: 1, text: 'world' },
  ])
})

test('网易云/QQ 在线接口优先返回逐字歌词并合并双语翻译', async () => {
  const old = globalThis.fetch
  try {
    globalThis.fetch = async (url) => {
      const u = String(url)
      if (u.includes('music.163.com/api/song/lyric')) {
        return json({
          lrc: { lyric: '[00:10.00]Hello\n[00:12.00]Goodbye' },
          yrc: { lyric: '[10000,1500](10000,700,0)Hel(10700,800,0)lo\n[12000,1500](12000,1500,0)Goodbye' },
          tlyric: { lyric: '[00:10.00]你好\n[00:12.00]//' },
        })
      }
      if (u.includes('c.y.qq.com/lyric')) {
        return json({
          lyric: '[5000,1000]Good(5000,400)bye(5400,600)',
          trans: '[00:05.00]再见',
        })
      }
      return json({})
    }
    const ne = await fetchNeteaseLyric('123')
    assert.equal(ne.data.hasTrans, true)
    assert.deepEqual(ne.data.lines[0].words, [{ t: 10, d: 0.7, text: 'Hel' }, { t: 10.7, d: 0.8, text: 'lo' }])
    assert.equal(ne.data.lines[0].trans, '你好')
    assert.equal(ne.data.lines[1].trans, undefined) /* '//' 占位不贴作翻译 */

    const qq = await fetchQqLyric('abc')
    assert.equal(qq.data.hasTrans, true)
    assert.equal(qq.data.lines[0].trans, '再见')
    assert.deepEqual(qq.data.lines[0].words, [{ t: 5, d: 0.4, text: 'Good' }, { t: 5.4, d: 0.6, text: 'bye' }])
  } finally {
    globalThis.fetch = old
  }
})

test('同名 .yrc / .krc / 同文件双语 .lrc 均能被本地 sidecar 正确识别', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dshm-sidecar-v3-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const sidecar = createSidecarLyrics()
  await writeFile(join(dir, 'song.yrc'), '[1000,1000](1000,500,0)星(1500,500,0)光')
  const hit = await sidecar.find(join(dir, 'song.mp3'))
  assert.equal(hit.ext, '.yrc')
  const parsed = parseSidecarContent(hit.buf ?? hit.text, hit.ext)
  assert.equal(parsed.lines[0].words.length, 2)

  const bi = parseLyricsText('[00:05.00]Stars collide\n[00:05.00]星辰相撞\n[00:09.00]Hold on\n[00:09.00]再坚持一下')
  assert.equal(bi.hasTrans, true)
  assert.equal(bi.lines.length, 2)
  assert.equal(bi.lines[0].text, 'Stars collide')
  assert.equal(bi.lines[0].trans, '星辰相撞')
})
