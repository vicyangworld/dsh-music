/** 本地歌词文件渠道：优先同名逐字歌词（.yrc / .qrc / .krc）与 .lrc，其次常见 Lyrics / lyrics / Lyric 子目录。
 * 只读、限 1MB；.krc 保留原始二进制由 verbatim.js 解码，文本按 BOM → UTF-8 → GB18030 依次尝试。 */
import { readFile, readdir, stat } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'

const MAX_BYTES = 1024 * 1024
const LYRIC_DIRS = ['Lyrics', 'lyrics', 'Lyric', 'lyric', 'LRC', 'lrc']
const LYRIC_EXTS = ['.yrc', '.qrc', '.krc', '.lrc']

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

async function readCapped(path, ext) {
  try {
    const info = await stat(path)
    if (!info.isFile() || info.size === 0 || info.size > MAX_BYTES) return null
    const buf = await readFile(path)
    const isBinKrc = ext === '.krc' && buf.length > 4 && buf[0] === 0x6b && buf[1] === 0x72 && buf[2] === 0x63 && buf[3] === 0x31
    return { buf, ext, path, text: isBinKrc ? null : decode(buf) }
  } catch {
    return null
  }
}

/** 在目录里找大小写不敏感的同名 .yrc / .qrc / .krc / .lrc。 */
async function findIn(dir, stem) {
  for (const ext of LYRIC_EXTS) {
    for (const candidate of [ext, ext.toUpperCase()]) {
      const hit = await readCapped(join(dir, stem + candidate), ext)
      if (hit) return hit
    }
  }
  try {
    const lowerStem = stem.toLowerCase()
    const entries = await readdir(dir, { withFileTypes: true })
    for (const ext of LYRIC_EXTS) {
      const wanted = lowerStem + ext
      const ent = entries.find((e) => e.isFile() && e.name.toLowerCase() === wanted)
      if (ent) {
        const hit = await readCapped(join(dir, ent.name), ext)
        if (hit) return hit
      }
    }
  } catch {
    // 目录不存在 / 无权限：继续找下一个位置
  }
  return null
}

export function createSidecarLyrics() {
  return {
    /** @returns {Promise<{text:string|null, buf:Buffer, ext:string, path:string}|null>} */
    async find(filePath) {
      if (typeof filePath !== 'string' || !filePath) return null
      const dir = dirname(filePath)
      const stem = basename(filePath, extname(filePath))
      const direct = await findIn(dir, stem)
      if (direct) return direct
      for (const sub of LYRIC_DIRS) {
        const hit = await findIn(join(dir, sub), stem)
        if (hit) return hit
      }
      // 有些曲库把歌词放在上一级的 Lyrics/ 下
      const parent = dirname(dir)
      if (parent !== dir) {
        for (const sub of LYRIC_DIRS) {
          const hit = await findIn(join(parent, sub), stem)
          if (hit) return hit
        }
      }
      return null
    },
  }
}
