/** 内嵌歌词探测：ffprobe 读 format_tags 中含 lyric 的标签（MP3 USLT / M4A ©lyr / FLAC LYRICS）。
 * 同时看 genre / comment 里的「纯音乐 / instrumental」标记，给无词曲目一个明确结论。
 * 对音频只读；失败/无词返回 null。内嵌多为纯文本，若含 LRC 时间标签则按同步解析。
 * 二进制经 binaries.js（config 覆盖 → PATH 自动探测 → 中文引导），零本机硬编码路径。 */
import { createToolRunner } from '../binaries.js'

const INSTRUMENTAL_RE = /(纯音乐|純音樂|轻音乐|輕音樂|instrumental|karaoke|卡拉\s*ok|伴奏|new\s*age)/i

export function createEmbeddedLyrics(config = {}) {
  const tools = createToolRunner({ config })

  return {
    /** @returns {{text:string|null, genre:string|null, instrumental:boolean}|null} */
    async extract(filePath) {
      try {
        const stdout = await tools.run('ffprobe', [
          '-v', 'quiet', '-print_format', 'json', '-show_entries', 'format_tags', filePath,
        ])
        const tags = JSON.parse(stdout)?.format?.tags ?? {}
        let text = null
        for (const [key, value] of Object.entries(tags)) {
          if (/lyric/i.test(key) && typeof value === 'string' && value.trim() !== '') {
            text = value
            break
          }
        }
        const genreKey = Object.keys(tags).find((k) => /^(genre|genres|style)$/i.test(k))
        const genre = genreKey ? String(tags[genreKey] || '') : null
        const comment = Object.entries(tags)
          .filter(([k]) => /comment|description|grouping/i.test(k))
          .map(([, v]) => String(v || '')).join(' ')
        const instrumental = INSTRUMENTAL_RE.test(`${genre || ''} ${comment}`)
        if (!text && !instrumental) return null
        return { text, genre, instrumental }
      } catch {
        return null
      }
    },
  }
}
