/** 借鉴清单 §3.8 ReplayGain：读文件里自带的 ReplayGain（track 那一组）。
 *  host/replaygain.js（纯解析）+ tags.js 的 probe 多带 replayGain + library.js 的曲目多带 replayGain / size；
 *  旧版缓存条目（没有 replayGain 这一项）重扫时重新探测。真文件那几条要本机有 ffmpeg，没有就跳过。
 *  node --test tests/replaygain.test.mjs */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createLibrary } from '../bundle/host/library.js'
import { parseGainDb, parsePeakDb, parseReplayGain } from '../bundle/host/replaygain.js'
import { createStorage } from '../bundle/host/storage.js'
import { createTagReader } from '../bundle/host/tags.js'

const near = (a, b, eps = 0.005) => Math.abs(a - b) <= eps

test('增益写法：「-7.89 dB」「+6.5 dB」「0 dB」都认，没单位也认；认不出 / 离谱的给 null', () => {
  assert.equal(parseGainDb('-7.89 dB'), -7.89)
  assert.equal(parseGainDb('+6.5 dB'), 6.5)
  assert.equal(parseGainDb('0.00 dB'), 0)
  assert.ok(near(parseGainDb(' -12.345 '), -12.345, 0.01))
  assert.equal(parseGainDb('-7.89'), -7.89)
  for (const bad of ['', '   ', 'loud', 'NaN dB', '99 dB', '1e3 dB', null, undefined, 7]) {
    assert.equal(parseGainDb(bad), null, String(bad))
  }
})

test('峰值：线性值换成 dBFS（1.0 → 0、0.5 → 约 −6.02）；写成 dB 的照收；0 / 认不出 / 高得离谱的给 null', () => {
  assert.equal(parsePeakDb('1.0'), 0)
  assert.ok(near(parsePeakDb('0.5'), 20 * Math.log10(0.5)))
  assert.ok(near(parsePeakDb('0.945123'), 20 * Math.log10(0.945123)))
  assert.equal(parsePeakDb('-0.49 dB'), -0.49)
  /* 有损格式解码后峰值可能超过满刻度，+3 dB 这种是真的 */
  assert.ok(near(parsePeakDb('1.4125'), 3))
  for (const bad of ['', '0', '0.0', 'abc', '20 dB', null, undefined]) {
    assert.equal(parsePeakDb(bad), null, String(bad))
  }
})

test('只要 track 那一组：album 那组不算；键名大小写、TXXX: 前缀、----:com.apple.iTunes: 前缀都归一；有峰值没增益 = 没有', () => {
  const full = { gainDb: -7.89, peakDb: -0.49 }
  assert.deepEqual(parseReplayGain({ REPLAYGAIN_TRACK_GAIN: '-7.89 dB', REPLAYGAIN_TRACK_PEAK: '0.945123' }), full)
  assert.deepEqual(parseReplayGain({ replaygain_track_gain: '-7.89 dB', replaygain_track_peak: '0.945123' }), full)
  assert.deepEqual(parseReplayGain({ 'TXXX:replaygain_track_gain': '+6.50 dB' }), { gainDb: 6.5, peakDb: null })
  assert.deepEqual(
    parseReplayGain({ '----:com.apple.iTunes:replaygain_track_gain': '0.00 dB', '----:com.apple.iTunes:replaygain_track_peak': '1.0' }),
    { gainDb: 0, peakDb: 0 },
  )
  /* 峰值写坏了不影响增益 */
  assert.deepEqual(parseReplayGain({ REPLAYGAIN_TRACK_GAIN: '-7.89 dB', REPLAYGAIN_TRACK_PEAK: 'loud' }), { gainDb: -7.89, peakDb: null })
  assert.equal(parseReplayGain({ REPLAYGAIN_ALBUM_GAIN: '-3.00 dB', REPLAYGAIN_ALBUM_PEAK: '0.9' }), null)
  assert.equal(parseReplayGain({ REPLAYGAIN_TRACK_PEAK: '0.9' }), null)
  assert.equal(parseReplayGain({ REPLAYGAIN_TRACK_GAIN: 'loud' }), null)
  for (const bad of [undefined, null, 'x', 7]) assert.equal(parseReplayGain(bad), null)
})

/* ── 真文件：拿 ffmpeg 现做 ── */

const hasBin = (name) => spawnSync(name, ['-version'], { stdio: 'ignore' }).status === 0
const FFMPEG = hasBin('ffmpeg') && hasBin('ffprobe')
const opt = { skip: FFMPEG ? false : '本机没有 ffmpeg / ffprobe' }
const encoders = FFMPEG ? spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' }).stdout : ''
const canEncode = (codec) => new RegExp(`\\s${codec}\\s`).test(encoders)

let made = null
/** 一组样例：同一段 2 秒的 997 Hz 正弦（−20 dBFS），写成几种格式并带上 ReplayGain；
 *  另有一份不带标签的 FLAC、一份旧式 TXXX 的 MP3（只给 reader 那条用）。某个编码器本机没有 → 那一项为 null。 */
function fixtures() {
  if (made) return made
  made = (async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-music-rg-'))
    const libDir = join(dir, 'lib')
    await mkdir(libDir)
    const ff = (...args) => {
      const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { encoding: 'utf8' })
      assert.equal(r.status, 0, r.stderr)
    }
    const wav = join(dir, 'tone.wav')
    ff('-f', 'lavfi', '-i', 'sine=frequency=997:sample_rate=44100:duration=2', '-af', 'volume=-20dB', wav)
    const RG = ['-metadata', 'REPLAYGAIN_TRACK_GAIN=-7.89 dB', '-metadata', 'REPLAYGAIN_TRACK_PEAK=0.945123', '-metadata', 'REPLAYGAIN_ALBUM_GAIN=-3.00 dB', '-metadata', 'title=T1']
    const make = async (out, codecArgs) => {
      if (!canEncode(codecArgs[0])) return null
      ff('-i', wav, '-c:a', ...codecArgs, ...RG, out)
      return out
    }
    const tagged = {
      flac: await make(join(libDir, 'tagged.flac'), ['flac']),
      mp3: await make(join(libDir, 'tagged.mp3'), ['libmp3lame', '-b:a', '128k']),
      opus: await make(join(libDir, 'tagged.opus'), ['libopus', '-b:a', '64k']),
    }
    let plain = null
    if (canEncode('flac')) {
      plain = join(libDir, 'plain.flac')
      ff('-i', wav, '-c:a', 'flac', plain)
    }
    if (canEncode('aac')) {
      const m4a = join(libDir, 'tagged.m4a')
      ff('-i', wav, '-c:a', 'aac', '-b:a', '128k', '-metadata', 'title=T1', m4a)
      /* ffmpeg 写不出 freeform atom：手工往 moov/udta/meta/ilst 里塞两条（iTunes / XLD / Mp3tag 就是这么存的） */
      await writeFile(m4a, addFreeformTags(await readFile(m4a), [
        ['replaygain_track_gain', '-7.89 dB'],
        ['replaygain_track_peak', '0.945123'],
      ]))
      tagged.m4a = m4a
    }
    let oldStyle = null
    if (canEncode('libmp3lame')) {
      oldStyle = join(dir, 'old-xxx.mp3')
      ff('-i', wav, '-c:a', 'libmp3lame', '-b:a', '128k', '-id3v2_version', '3',
        '-metadata', 'TXXX:replaygain_track_gain=-7.89 dB', '-metadata', 'TXXX:replaygain_track_peak=0.945123', oldStyle)
    }
    return { dir, libDir, tagged, plain, oldStyle }
  })()
  return made
}

/** iTunes 那种 freeform atom（读出来是 ----:com.apple.iTunes:<名字>）。
 *  要求 moov 在文件尾（ffmpeg 默认输出就是），不然 mdat 的偏移会错位。 */
function addFreeformTags(buf, tags) {
  const atom = (type, ...payloads) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), ...payloads])
    const out = Buffer.alloc(8 + body.length)
    out.writeUInt32BE(out.length, 0)
    body.copy(out, 4)
    return out
  }
  const textAtom = (type, text) => atom(type, Buffer.from([0, 0, 0, 0]), Buffer.from(text, 'utf8'))
  const dataAtom = (kind, value) => atom('data', Buffer.from([0, 0, 0, kind, 0, 0, 0, 0]), Buffer.from(value, 'utf8'))
  const entry = ([name, text]) => atom('----', textAtom('mean', 'com.apple.iTunes'), textAtom('name', name), dataAtom(1, text))
  /* 顺着 moov → udta → meta → ilst 找；meta 的内容前有 4 字节版本号 */
  const spans = []
  let base = 0
  let end = buf.length
  let skip = 0
  for (const type of ['moov', 'udta', 'meta', 'ilst']) {
    let pos = base + skip
    let found = -1
    let size = 0
    while (pos + 8 <= end) {
      const sz = buf.readUInt32BE(pos)
      if (sz < 8) break
      if (buf.latin1Slice(pos + 4, pos + 8) === type) {
        found = pos
        size = sz
        break
      }
      pos += sz
    }
    if (found < 0) throw new Error(`addFreeformTags：没找到 ${type}`)
    spans.push({ start: found, size })
    base = found + 8
    skip = type === 'meta' ? 4 : 0
    end = found + size
  }
  const ilst = spans[spans.length - 1]
  const extra = Buffer.concat(tags.map(entry))
  const out = Buffer.concat([buf.subarray(0, ilst.start + ilst.size), extra, buf.subarray(ilst.start + ilst.size)])
  for (const s of spans) out.writeUInt32BE(s.size + extra.length, s.start)
  return out
}

test('真文件：FLAC / MP3 / Opus / M4A（iTunes freeform）里的 ReplayGain 都读得到，album 那组不带；旧式 TXXX 也认', opt, async () => {
  const fx = await fixtures()
  const reader = createTagReader()
  const want = { gainDb: -7.89, peakDb: -0.49 }
  let seen = 0
  for (const [name, file] of Object.entries(fx.tagged)) {
    if (!file) continue
    seen += 1
    const info = await reader.probe(file)
    assert.deepEqual(info.replayGain, want, name)
    assert.equal(info.title, 'T1', name)
  }
  assert.ok(seen >= 1, '一个样例都没做出来')
  if (fx.plain) assert.equal((await reader.probe(fx.plain)).replayGain, null)
  if (fx.oldStyle) assert.deepEqual((await reader.probe(fx.oldStyle)).replayGain, want)
  reader.killAll()
})

/** 一个临时曲库（数据目录另开一个临时目录，不碰 ~/.dsh） */
async function rig(root, config = {}, dataDir = null) {
  dataDir ||= await mkdtemp(join(tmpdir(), 'dsh-music-rg-data-'))
  const storage = createStorage({ dataDir })
  await storage.ready
  const library = createLibrary({ storage, config: { directories: [{ source: 'test', path: root }], ...config } })
  return { library, dataDir }
}

const wipe = (dataDir) => rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 30 })

test('曲库：曲目带上 replayGain 和文件大小；没有标签的曲目不带 replayGain 这一项', opt, async () => {
  const fx = await fixtures()
  const { library, dataDir } = await rig(fx.libDir)
  try {
    const { tracks } = await library.scan()
    const tagged = tracks.filter((tr) => tr.replayGain)
    assert.ok(tagged.length >= 1, '一首带标签的都没扫到')
    for (const tr of tagged) assert.deepEqual(tr.replayGain, { gainDb: -7.89, peakDb: -0.49 }, tr.title)
    for (const tr of tracks) assert.equal(typeof tr.size, 'number', tr.title)
    if (fx.plain) {
      const plain = tracks.find((tr) => tr.title !== 'T1')
      assert.ok(plain, '没标签的那首没扫到')
      assert.equal(plain.replayGain, undefined)
      assert.equal(plain.size, (await stat(fx.plain)).size)
    }
  } finally {
    library.dispose()
    await wipe(dataDir)
  }
})

test('曲库：没动的文件再扫不探测；旧版缓存条目（没有 replayGain 这一项）重扫时重新探测一次', opt, async () => {
  const fx = await fixtures()
  const calls = join(fx.dir, 'ffprobe-calls.txt')
  const wrapper = join(fx.dir, 'ffprobe-count.mjs')
  await writeFile(wrapper, [
    '#!/usr/bin/env node',
    "import { appendFileSync } from 'node:fs'",
    "import { spawnSync } from 'node:child_process'",
    `appendFileSync(${JSON.stringify(calls)}, 'x\\n')`,
    "const r = spawnSync('ffprobe', process.argv.slice(2), { stdio: 'inherit' })",
    'process.exit(r.status ?? 1)',
    '',
  ].join('\n'))
  await chmod(wrapper, 0o755)
  const count = async () => (await readFile(calls, 'utf8').catch(() => '')).split('\n').filter(Boolean).length
  const config = { ffprobePath: wrapper }
  const first = await rig(fx.libDir, config)
  try {
    const { tracks } = await first.library.scan()
    const afterFirst = await count()
    assert.ok(tracks.length >= 1)
    assert.equal(afterFirst, tracks.length, '第一遍每个文件探测一次')
    await first.library.scan()
    assert.equal(await count(), afterFirst, '没动的文件走缓存，不再探测')
    first.library.dispose()
    /* 把缓存里第一条带标签的抹掉 replayGain（老版本插件写的就是这种条目） */
    const cacheFile = join(first.dataDir, 'library-cache.json')
    const cache = JSON.parse(await readFile(cacheFile, 'utf8'))
    const hit = Object.entries(cache.entries).find(([, e]) => e.replayGain)
    assert.ok(hit, '缓存里该有一条带 replayGain 的')
    delete hit[1].replayGain
    await writeFile(cacheFile, JSON.stringify(cache))
    /* 换一个插件实例（比如重启之后）：同一个数据目录，缓存从盘上读 */
    const second = await rig(fx.libDir, config, first.dataDir)
    try {
      await second.library.scan()
      assert.equal(await count(), afterFirst + 1, '只有那一条重新探测')
      const rec = second.library.findByFile(hit[0])
      assert.deepEqual(rec.meta.replayGain, { gainDb: -7.89, peakDb: -0.49 })
    } finally {
      second.library.dispose()
    }
  } finally {
    await wipe(first.dataDir)
  }
})
