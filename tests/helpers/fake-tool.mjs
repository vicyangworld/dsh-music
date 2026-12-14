/* 假的 yt-dlp / ffmpeg / ffprobe：一个脚本按 FAKE_SELF 扮演三种工具，行为由 FAKE_SCENARIO 决定，每次调用往 FAKE_LOG 追加一行。
 * 供 tests/media-core-search.test.mjs 用——不联网、不依赖本机装没装 yt-dlp。 */
import { writeFileSync, appendFileSync, readFileSync } from 'node:fs'

const self = process.env.FAKE_SELF
const args = process.argv.slice(2)
const log = (line) => appendFileSync(process.env.FAKE_LOG, line + '\n')
const sc = process.env.FAKE_SCENARIO || 'a'

if (self === 'yt-dlp' && args.includes('-J')) {
  /* 搜索：-J --flat-playlist ytsearch10:<查询> → 一段 flat-playlist JSON */
  const q = (args.find((a) => a.startsWith('ytsearch')) || '').replace(/^ytsearch\d+:/, '')
  log('search ' + q)
  let entries = []
  if (sc === 'a') {
    /* 原查询：前 10 条全是歌词版 / 现场 → 都被 YT_BAD / YT_LIVE 排除，只能靠 fallback-duration（分数 < GOOD_ENOUGH） */
    if (q === '甲 - 一') entries = [{ id: 'x1', title: '一 (Lyric Video)', channel: '甲', duration: 200 }, { id: 'x2', title: '一 - Live', channel: '别的频道', duration: 210 }]
    /* 变体「歌名 歌手 topic」：Topic 频道的发行版 + 一个 VEVO 版 → 够好，停止补搜 */
    else if (q === '一 甲 topic') entries = [{ id: 'good1', title: '一', channel: '甲 - Topic', duration: 200, track: '一' }, { id: 'alt1', title: '一', channel: '甲VEVO', duration: 201 }]
    else if (q === '一 甲 audio') entries = [{ id: 'never1', title: '一', channel: 'x', duration: 200 }]
  } else if (sc === 'b') {
    entries = [{ id: 'only1', title: '一', channel: '甲 - Topic', duration: 200, track: '一' }]
  } else if (sc === 'c') {
    process.stderr.write('ERROR: Unable to handle request\n')
    process.exit(1)
  } else if (sc === 'e') {
    /* 场景 e：所有候选都是歌词 / 现场 → 全跌入 fallback-duration（score <= -50），用于验证 ytFinder 最低分门槛 */
    entries = [{ id: 'bad1', title: '一 (Lyric Video)', channel: '甲', duration: 200 }, { id: 'bad2', title: '一 - Live', channel: '别的频道', duration: 201 }]
  } else if (sc === 'd') {
    /* 场景 d：good1 与 alt1 都合格，good1 在 -g 时会员专享失败，验证 ytFinder 自动顺位切到 alt1 */
    entries = [{ id: 'good1', title: '一', channel: '甲 - Topic', duration: 200, track: '一' }, { id: 'alt1', title: '一', channel: '甲VEVO', duration: 201 }]
  }
  process.stdout.write(JSON.stringify({ entries }))
} else if (self === 'yt-dlp' && args.includes('-g')) {
  /* 三十五期：取音频直链（resolveAudioUrl）。场景 d：good1 是会员专享 → 无直链（null） */
  const url = args[args.length - 1]
  const id = (url.split('v=')[1] || '').split('&')[0]
  log('resolve ' + id)
  if (sc === 'd' && id === 'good1') {
    process.stderr.write('ERROR: Join this channel to get access to members-only content\n')
    process.exit(1)
  }
  process.stdout.write('https://rr---sn-abc.googlevideo.com/videoplayback?mime=m4a&id=' + id + '\n')
} else if (self === 'yt-dlp') {
  /* 下载：按 -o 模板写一个假音频文件；good1 是"会员专享"下不动；场景 b 第一次下 only1 瞬时失败 */
  const url = args[args.length - 1]
  const id = url.split('v=')[1]
  const out = args[args.indexOf('-o') + 1]
  log('download ' + id)
  if (sc === 'a' && id === 'good1') {
    process.stderr.write('ERROR: Join this channel to get access to members-only content\n')
    process.exit(1)
  }
  if (sc === 'b') {
    const n = readFileSync(process.env.FAKE_LOG, 'utf8').split('\n').filter((l) => l === 'download only1').length
    if (n === 1) { process.stderr.write('ERROR: connection reset\n'); process.exit(1) }
  }
  writeFileSync(out.replace('%(ext)s', 'm4a'), Buffer.alloc(20000, 1))
  process.stdout.write('[download]  50.0%\n[download] 100%\n')
} else if (self === 'ffprobe') {
  process.stdout.write('200.5\n')
} else if (self === 'ffmpeg') {
  /* 封装：把最后一个参数（输出文件）写出来 */
  writeFileSync(args[args.length - 1], Buffer.alloc(20000, 2))
  log('ffmpeg -> ' + args[args.length - 1].split('/').pop())
} else {
  process.stderr.write('unknown fake tool ' + self + '\n')
  process.exit(2)
}
