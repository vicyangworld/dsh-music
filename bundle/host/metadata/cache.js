/** metadata 缓存：仅写 ~/.dsh/dsh-music/cache/{lyrics,lyrics/web,artists}。原子写，零依赖。
 * 歌词反馈（用户点「歌词不对」的原因与修正动作）追加写在 cache/lyrics/feedback.jsonl，只落本机、不上传。 */
import { appendFile, mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { withLock } from '../storage.js'

/** 稳定 slug：小写、NFKC 归一、保留字母数字（含中日韩）、其余转 '-'、去首尾 '-'。 */
export function slugify(s) {
  const out = String(s ?? '')
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^\p{Letter}\p{Number}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
  return out || 'unknown'
}

export function createMetadataCache(dataDir) {
  const lyricsDir = join(dataDir, 'cache', 'lyrics')
  const webDir = join(lyricsDir, 'web')
  const artistsDir = join(dataDir, 'cache', 'artists')
  const ready = Promise.all([
    mkdir(webDir, { recursive: true }),
    mkdir(artistsDir, { recursive: true }),
  ])
  return {
    lyricsDir,
    webDir,
    artistsDir,
    ready,
    lyricsFile(id) {
      return join(lyricsDir, `${id}.json`)
    },
    webLyricsFile(slug) {
      return join(webDir, `${slug}.json`)
    },
    artistFile(slug) {
      return join(artistsDir, `${slug}.json`)
    },
    /** 歌词反馈流水（JSON Lines）：用户说歌词不对时的原因 + 修正动作，本地留档供日后改进匹配。 */
    feedbackFile() {
      return join(lyricsDir, 'feedback.jsonl')
    },
    async readJson(file) {
      try {
        return JSON.parse(await readFile(file, 'utf8'))
      } catch {
        return null
      }
    },
    async writeJson(file, value) {
      await withLock(file, async () => {
        await ready
        const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
        await writeFile(tmp, JSON.stringify(value), 'utf8')
        await rename(tmp, file)
      })
    },
    /** 追加一行 JSON；目录不存在就先建（ready 已建 lyrics 目录，这里兜底）。 */
    async appendLine(file, value) {
      await ready
      await appendFile(file, JSON.stringify(value) + '\n', 'utf8')
    },
  }
}