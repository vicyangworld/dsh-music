/** 本地歌词文件渠道：优先同目录同名 .lrc，其次常见 Lyrics / lyrics / Lyric 子目录。
 * 只读、限 1MB；编码按 BOM → UTF-8 → GB18030 依次尝试（老中文 LRC 很多是 GBK）。 */
import { readFile, readdir, stat } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'

const MAX_BYTES = 1024 * 1024
const LYRIC_DIRS = ['Lyrics', 'lyrics', 'Lyric', 'lyric', 'LRC', 'lrc']

function decode(buf) {
  if (!buf || buf.length === 0) return ''
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return new TextDecoder('utf-8').decode(buf.subarray(3))
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2))
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf.subarray(2))
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(buf)
  if (!utf8.includes('\uFFFD')) return utf8
  try {
    return new TextDecoder('gb18030').decode(buf)
  } catch {
    return utf8
  }
}

async function readCapped(path) {
  try {
    const info = await stat(path)
    if (!info.isFile() || info.size === 0 || info.size > MAX_BYTES) return null
    return decode(await readFile(path))
  } catch {
    return null
  }
}

/** 在目录里找大小写不敏感的同名 .lrc（macOS 默认不区分，Linux 上要自己找）。 */
async function findIn(dir, stem) {
  const exact = [join(dir, stem + '.lrc'), join(dir, stem + '.LRC'), join(dir, stem + '.Lrc')]
  for (const p of exact) {
    const text = await readCapped(p)
    if (text) return text
  }
  try {
    const wanted = (stem + '.lrc').toLowerCase()
    for (const ent of await readdir(dir, { withFileTypes: true })) {
      if (ent.isFile() && ent.name.toLowerCase() === wanted) {
        const text = await readCapped(join(dir, ent.name))
        if (text) return text
      }
    }
  } catch {
    // 目录不存在 / 无权限：继续找下一个位置
  }
  return null
}

export function createSidecarLyrics() {
  return {
    /** @returns {Promise<{text:string, path:string}|null>} */
    async find(filePath) {
      if (typeof filePath !== 'string' || !filePath) return null
      const dir = dirname(filePath)
      const stem = basename(filePath, extname(filePath))
      const direct = await findIn(dir, stem)
      if (direct) return { text: direct, path: join(dir, stem + '.lrc') }
      for (const sub of LYRIC_DIRS) {
        const text = await findIn(join(dir, sub), stem)
        if (text) return { text, path: join(dir, sub, stem + '.lrc') }
      }
      // 有些曲库把歌词放在上一级的 Lyrics/ 下
      const parent = dirname(dir)
      if (parent !== dir) {
        for (const sub of LYRIC_DIRS) {
          const text = await findIn(join(parent, sub), stem)
          if (text) return { text, path: join(parent, sub, stem + '.lrc') }
        }
      }
      return null
    },
  }
}
