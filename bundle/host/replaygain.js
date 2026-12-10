/** 借鉴清单 §3.8 ReplayGain：读文件里自带的 ReplayGain（track 那一组）。纯解析，不碰文件。
 * FLAC / Opus 是 Vorbis comment、MP3 是 ID3 的 TXXX 帧、M4A 是 freeform atom（iTunes 的 ----:com.apple.iTunes:…），
 * ffprobe 都收进 tags，但键名各写各的（大小写、带不带前缀），这里先归一再认。 */

/** ReplayGain 的参考响度：89 dB SPL ≈ −18 dBFS（比 R128 的 −23 LUFS 高 5 dB） */
export const RG_REF_DB = -18
/** 规范把增益限在 ±51 dB，留点余量；再大的当写坏了 */
const GAIN_MAX_DB = 60
/** 峰值高出满刻度这么多以上（有损格式解码后超一点是真的）当写坏了 */
const PEAK_MAX_DB = 12

const round2 = (n) => Math.round(n * 100) / 100
const GAIN_RE = /^([+-]?\d+(?:\.\d+)?)\s*(?:dB)?$/i

/** 「-7.89 dB」「+6.5 dB」「0.00 dB」（单位可省）→ -7.89 / 6.5 / 0；认不出或离谱 → null */
export function parseGainDb(value) {
  if (typeof value !== 'string') return null
  const m = GAIN_RE.exec(value.trim())
  if (!m) return null
  const db = Number.parseFloat(m[1])
  return Number.isFinite(db) && Math.abs(db) <= GAIN_MAX_DB ? round2(db) : null
}

function clampPeak(db) {
  return Number.isFinite(db) && db <= PEAK_MAX_DB ? round2(db) : null
}

/** 峰值：多数工具写线性值（0.945123，1.0 = 满刻度），个别写 dB（-0.49 dB）→ 一律换成 dBFS；0 / 认不出 → null */
export function parsePeakDb(value) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  const dbStyle = /^([+-]?\d+(?:\.\d+)?)\s*dB$/i.exec(text)
  if (dbStyle) return clampPeak(Number.parseFloat(dbStyle[1]))
  const lin = Number.parseFloat(text)
  if (!Number.isFinite(lin) || lin <= 0) return null
  return clampPeak(20 * Math.log10(lin))
}

/** 键名归一：小写；「TXXX:replaygain_track_gain」「----:com.apple.iTunes:replaygain_track_gain」只留最后一段 */
function normKey(key) {
  const k = String(key).trim().toLowerCase()
  return k.slice(k.lastIndexOf(':') + 1)
}

/** tags = ffprobe 收来的键值（format.tags 与各流的 tags 并在一起都行）。
 * 只要 track 那一组（album 那组是「整张专辑一个数」，单曲混着放不合适）；有增益才算有，峰值可以缺、写坏了也不影响增益。 */
export function parseReplayGain(tags) {
  if (!tags || typeof tags !== 'object') return null
  let gainRaw = null
  let peakRaw = null
  for (const [key, value] of Object.entries(tags)) {
    const k = normKey(key)
    if (k === 'replaygain_track_gain') gainRaw = value
    else if (k === 'replaygain_track_peak') peakRaw = value
  }
  const gainDb = parseGainDb(gainRaw)
  if (gainDb === null) return null
  return { gainDb, peakDb: parsePeakDb(peakRaw) }
}
