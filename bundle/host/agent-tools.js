/** AI-Native 代理感官层、两阶段零幻觉故事策展、斜杠命令与工作流脉搏伴飞：
 *  - `music_context`：只读读取「正在放什么、双语歌词窗口、近 30 天听歌画像、声音琥珀」，
 *    并支持 `lyricQuery` 在本地 600+ 缓存歌词库中做毫秒级跨曲意象/台词寻宝（带高光切入秒数 `seekSec`）。
 *  - `music_curate`：支持一键策展（`auto`）与两阶段真大模型情绪弧线策展（`recall` 召回本地+在线喜欢真实短码池 →
 *    主会话亲自排曲写单曲串词 → `commit` 零幻觉校验落盘为 `source: 'story'` 故事歌单并流式起播）。
 *  - `music_amber`：在对话里把此刻正在唱的歌词（或指定词句）+ 私人注脚封存为「声音琥珀」，或列出最近琥珀。
 *  - `registerAgentRoutes`：`GET /dsh-music/api/agent-snapshot` 供输入框 `@music` 引用芯片发送瞬间零延迟序列化。
 *  - `registerMusicCommands`：注册 DSH `/dj` 与 `/amber` 免模型往返斜杠命令（带卡片信封供 `conversation.chat.commandview` 渲染）。
 *  - `attachWorkflowPulse`：监听宿主子代理并发运行脉搏，零 LLM 广播 `workflow-focus` 专注伴飞信号。
 */
import { aggregateStats, PlaylistError, resolveLanguage } from './playlists.js'
import { detectLanguage } from './reco/diversity.js'
import { normKey } from './reco/quota.js'
import { matchTracks } from './control.js'
import { collectPlayablePool, createLyricSearchIndex, packPlayableTrack } from './playable-pool.js'

export const CARD_MARKER_PREFIX = '<!--dshm-card:'
export const CARD_MARKER_SUFFIX = '-->'

export function appendCardEnvelope(text, card) {
  if (!card || typeof card !== 'object') return String(text ?? '')
  const json = JSON.stringify(card).replace(/-->/g, '--\\u003e')
  return `${String(text ?? '').trim()}\n${CARD_MARKER_PREFIX}${json}${CARD_MARKER_SUFFIX}`
}

function formatClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${m}:${String(r).padStart(2, '0')}`
}

function sliceLyricWindow(lyricsPayload, positionSec, radius = 2) {
  if (!lyricsPayload) return null
  if (lyricsPayload.instrumental) {
    return { source: lyricsPayload.source, instrumental: true, synced: false, currentLine: null, currentTrans: null, window: [] }
  }
  const lines = Array.isArray(lyricsPayload.lines) ? lyricsPayload.lines : []
  if (!lines.length) {
    return lyricsPayload.plain
      ? { source: lyricsPayload.source, instrumental: false, synced: false, currentLine: null, currentTrans: null, plainSnippet: String(lyricsPayload.plain).slice(0, 300), window: [] }
      : null
  }
  if (!lyricsPayload.synced) {
    return {
      source: lyricsPayload.source,
      instrumental: false,
      synced: false,
      currentLine: null,
      currentTrans: null,
      window: lines.slice(0, 6).map((l) => ({ time: null, text: l.text || '', trans: l.trans || null, active: false })),
    }
  }
  const pos = Number.isFinite(Number(positionSec)) ? Number(positionSec) : 0
  let activeIdx = -1
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].time == null) continue
    if (pos + 0.25 >= lines[i].time) activeIdx = i
    else break
  }
  const center = activeIdx >= 0 ? activeIdx : 0
  const from = Math.max(0, center - radius)
  const to = Math.min(lines.length, center + radius + 1)
  const win = []
  for (let i = from; i < to; i++) {
    const l = lines[i]
    win.push({
      time: Number.isFinite(l.time) ? Math.round(l.time * 10) / 10 : null,
      text: l.text || '♪',
      trans: l.trans || null,
      active: i === activeIdx,
    })
  }
  const cur = activeIdx >= 0 ? lines[activeIdx] : null
  return {
    source: lyricsPayload.source,
    instrumental: false,
    synced: true,
    activeIndex: activeIdx,
    currentLine: cur ? (cur.text || '♪') : null,
    currentTrans: cur?.trans || null,
    nextLine: activeIdx < 0 && lines[0] ? (lines[0].text || null) : null,
    window: win,
  }
}

function resolveNowTrack({ playback, library }) {
  const pb = playback?.get?.() || {}
  const live = playback?.getLiveMeta?.() || null
  const rec = pb.trackId ? library?.getRecord?.(pb.trackId) : null
  if (rec) {
    return {
      pb,
      live,
      track: {
        id: rec.id,
        title: rec.meta?.title || '',
        artist: rec.meta?.artist || '',
        album: rec.meta?.album || '',
        duration: Number.isFinite(rec.meta?.duration) ? rec.meta.duration : pb.duration,
        origin: 'library',
      },
    }
  }
  if (live && (live.title || live.id)) {
    return {
      pb,
      live,
      track: {
        id: live.id || pb.trackId || null,
        title: live.title || '',
        artist: live.artist || '',
        album: live.album || '',
        duration: Number.isFinite(live.duration) ? live.duration : pb.duration,
        coverUrl: live.coverUrl || null,
        origin: live.onlineSource ? 'online' : 'queue',
      },
    }
  }
  const full = Array.isArray(pb.queueFull) ? pb.queueFull : []
  const idx = Number.isInteger(pb.queueIndex) ? pb.queueIndex : -1
  const entry = idx >= 0 && idx < full.length ? full[idx] : null
  if (entry && typeof entry === 'object' && entry.title) {
    return {
      pb,
      live,
      track: {
        id: entry.id || null,
        title: entry.title || '',
        artist: entry.artist || '',
        album: entry.album || '',
        duration: Number.isFinite(entry.duration) ? entry.duration : pb.duration,
        coverUrl: entry.coverUrl || null,
        origin: 'queue',
      },
    }
  }
  return { pb, live, track: null }
}

export function createAgentTools({ storage, playback, library, lyrics, history, likes, playlists, control, amber, diagnostics } = {}) {
  const log = (msg, data) => {
    try { diagnostics?.log?.('info', msg, data) } catch { /* 诊断失败不影响工具 */ }
  }
  const lyricIndex = createLyricSearchIndex({ storage, library, likes })

  async function buildContextSnapshot(args = {}) {
    const includeNow = args.includeNow !== false
    const includeLyrics = includeNow && args.includeLyrics !== false
    const includeProfile = args.includeProfile !== false
    const includeAmber = args.includeAmber !== false
    const radius = Math.min(8, Math.max(1, Math.round(Number(args.lyricWindow) || 2)))
    const lyricQuery = typeof args.lyricQuery === 'string' ? args.lyricQuery.trim().slice(0, 120) : ''
    const lyricLimit = Math.min(15, Math.max(1, Math.round(Number(args.lyricLimit) || 8)))

    const { pb, live, track } = resolveNowTrack({ playback, library })
    const nowPlaying = {
      status: pb.status || 'stopped',
      positionSec: Math.round((Number(pb.position) || 0) * 10) / 10,
      durationSec: Number.isFinite(track?.duration) ? Math.round(track.duration * 10) / 10 : (Number.isFinite(pb.duration) ? Math.round(pb.duration * 10) / 10 : null),
      mode: pb.mode || 'sequential',
      focusMode: typeof live?.focusMode === 'boolean' ? live.focusMode : undefined,
      ambience: live?.ambience || undefined,
      track,
    }

    let lyricCtx = null
    if (includeLyrics && track && lyrics && typeof lyrics.peek === 'function') {
      try {
        const got = await lyrics.peek(track.id || `liked::${track.artist}::${track.title}`, {
          artist: track.artist,
          title: track.title,
        })
        lyricCtx = sliceLyricWindow(got, nowPlaying.positionSec, radius)
      } catch { lyricCtx = null }
    }

    let profile = null
    let recentAmber = []
    if (includeProfile || includeAmber) {
      try {
        const [stats30, likesSnap, amberRes] = await Promise.all([
          includeProfile && history?.chartStats ? history.chartStats('30d').catch(() => null) : null,
          includeProfile && likes?.list ? likes.list().catch(() => null) : null,
          includeAmber && amber?.list ? amber.list({ limit: args.amberLimit || 3 }).catch(() => null) : null,
        ])
        if (stats30) {
          profile = {
            range: '30d',
            plays: stats30.totals?.plays ?? 0,
            hours: Math.round(((stats30.totals?.seconds ?? 0) / 3600) * 10) / 10,
            songs: stats30.totals?.songs ?? 0,
            artists: stats30.totals?.artists ?? 0,
            completionPct: stats30.totals?.plays ? Math.round(((stats30.totals.listened ?? 0) / stats30.totals.plays) * 100) : 0,
            titles: (stats30.titles || []).map((x) => x.key),
            topArtists: (stats30.topArtists || []).slice(0, 5).map((a) => ({ name: a.name, plays: a.plays })),
            topSongs: (stats30.topSongs || []).slice(0, 5).map((s) => ({ title: s.title, artist: s.artist, plays: s.plays })),
            likedCount: likesSnap?.total ?? 0,
          }
        }
        if (amberRes && Array.isArray(amberRes.items)) {
          recentAmber = amberRes.items.map((a) => ({ id: a.id, title: a.title, artist: a.artist, lyric: a.lyric, note: a.note, timeSec: a.timeSec ?? null }))
        }
      } catch { /* 画像读失败不影响当前演奏上下文 */ }
    }

    let lyricMatches = null
    if (lyricQuery) {
      try {
        lyricMatches = await lyricIndex.search(lyricQuery, { limit: lyricLimit })
      } catch { lyricMatches = { totalScanned: 0, totalMatched: 0, hits: [] } }
    }

    const lines = []
    if (includeNow) {
      if (track) {
        const stateLabel = nowPlaying.status === 'playing' ? '正在播放' : nowPlaying.status === 'paused' ? '已暂停' : '已停在'
        const timeText = nowPlaying.durationSec ? `${formatClock(nowPlaying.positionSec)} / ${formatClock(nowPlaying.durationSec)}` : formatClock(nowPlaying.positionSec)
        lines.push(`${stateLabel}：《${track.title}》— ${track.artist || '未知歌手'}${track.album ? `（专辑：${track.album}）` : ''} · ${timeText} · 模式 ${nowPlaying.mode}`)
        if (nowPlaying.focusMode) lines.push('当前已开启「专注声场」模式。')
      } else {
        lines.push('当前没有正在播放的曲目。')
      }

      if (lyricCtx) {
        if (lyricCtx.instrumental) lines.push('歌词状态：纯音乐。')
        else if (lyricCtx.window && lyricCtx.window.length) {
          lines.push('此刻歌词窗口：')
          for (const row of lyricCtx.window) {
            const mark = row.active ? '▶ ' : '  '
            const tc = row.time != null ? `[${formatClock(row.time)}] ` : ''
            lines.push(`${mark}${tc}${row.text}${row.trans ? ` / ${row.trans}` : ''}`)
          }
        } else if (lyricCtx.plainSnippet) {
          lines.push(`非同步歌词片段：${lyricCtx.plainSnippet}`)
        }
      } else if (track && includeLyrics) {
        lines.push('歌词状态：本地暂无缓存歌词（面板打开播放时会自动匹配）。')
      }
    }

    if (profile) {
      lines.push(`近 30 天本地听歌：${profile.plays} 次（约 ${profile.hours} 小时，${profile.songs} 首歌 / ${profile.artists} 位歌手，完播率 ${profile.completionPct}%，我喜欢 ${profile.likedCount} 首）。`)
      if (profile.topArtists.length) lines.push(`常听歌手：${profile.topArtists.map((a) => `${a.name}(${a.plays})`).join('、')}。`)
      if (profile.titles.length) lines.push(`听歌头衔：${profile.titles.join('、')}。`)
    }
    if (recentAmber.length) {
      lines.push(`最近封存的声音琥珀：${recentAmber.map((a) => `《${a.title}》「${a.lyric}」${a.note ? `（${a.note}）` : ''}`).join('；')}`)
    }
    if (lyricMatches) {
      if (!lyricMatches.hits.length) {
        lines.push(`本地已缓存的 ${lyricMatches.totalScanned} 首歌词里暂未搜到「${lyricQuery}」。`)
      } else {
        lines.push(`本地歌词意象寻宝「${lyricQuery}」（扫描 ${lyricMatches.totalScanned} 首，命中 ${lyricMatches.totalMatched} 首）：`)
        for (const [i, h] of lyricMatches.hits.entries()) {
          const tc = h.timeSec != null ? ` [${formatClock(h.timeSec)} · seekSec=${h.seekSec}]` : ''
          const idTag = h.trackId ? ` (id=${h.trackId})` : ''
          lines.push(`${i + 1}. 《${h.title}》— ${h.artist}${idTag}${tc}：「${h.line}」${h.trans ? ` / ${h.trans}` : ''}`)
        }
      }
    }

    return {
      ok: true,
      nowPlaying: includeNow ? nowPlaying : undefined,
      lyrics: includeNow ? lyricCtx : undefined,
      profile,
      recentAmber,
      ...(lyricMatches ? { lyricMatches } : {}),
      text: lines.join('\n'),
    }
  }

  const musicContextTool = {
    name: 'music_context',
    description:
      '只读感知用户当前音乐现场与歌词资产：播放状态、此刻双语歌词窗口、近 30 天本地听歌画像与最近声音琥珀；' +
      '传入 lyricQuery 可在本地已缓存的数百首歌词库中毫秒级跨曲搜意象/台词（带高光秒数 seekSec 供 music_control 切入试听）。纯本地只读，零幻觉。',
    parameters: {
      type: 'object',
      properties: {
        includeLyrics: { type: 'boolean', description: '是否读取当前曲目歌词窗口（默认 true）' },
        includeProfile: { type: 'boolean', description: '是否读取近 30 天口味画像与最近声音琥珀（默认 true）' },
        lyricWindow: { type: 'integer', minimum: 1, maximum: 8, description: '当前句前后各带几句歌词（默认 2）' },
        lyricQuery: { type: 'string', description: '可选：跨曲库检索包含特定意象或词句的歌（空格可分多个意象词，如「末班车 海风」）' },
        lyricLimit: { type: 'integer', minimum: 1, maximum: 15, description: 'lyricQuery 最大返回首数（默认 8）' },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', properties: { text: { type: 'string' } }, additionalProperties: true },
      render: (args) => [{ type: 'text', text: String(args?.text ?? '') }],
    },
    async execute(args = {}) {
      const snap = await buildContextSnapshot(args)
      log('music_context 查询', { hasTrack: !!snap.nowPlaying?.track, status: snap.nowPlaying?.status, lyricQuery: args.lyricQuery || undefined })
      return snap
    },
  }

  /** 将歌单曲目转为客户端可播队列并经 control.submit 起播。 */
  async function submitPlaylistPlayback(playlist, poolMap) {
    if (!control || typeof control.submit !== 'function') return null
    const items = Array.isArray(playlist?.items) ? playlist.items : []
    const trackIds = items.map((it) => it.trackId).filter(Boolean)
    if (!trackIds.length) return null
    const tracks = items.map((it) => {
      if (!it.trackId) return null
      const fromPool = poolMap?.get(it.trackId)
      if (fromPool) return packPlayableTrack(fromPool)
      return packPlayableTrack({
        id: it.trackId,
        title: it.title,
        artist: it.artist,
        album: it.album,
        duration: it.durationMs ? Math.round(it.durationMs / 1000) : null,
        coverUrl: it.coverUrl,
      })
    }).filter(Boolean)
    return control.submit({
      fanout: false,
      action: 'play',
      query: playlist.title,
      trackId: trackIds[0],
      queue: trackIds,
      tracks,
      count: trackIds.length,
      source: { kind: 'playlist', id: playlist.id, title: playlist.title },
    })
  }

  /** 两阶段第一幕 recall：从本地+在线喜欢统一池召回带听歌印记的真实候选短表供主会话模型精排。 */
  async function recallCandidates(args = {}) {
    const { tracks, localCount, onlineCount } = await collectPlayablePool({ library, likes, storage })
    if (!tracks.length) {
      return { ok: false, reason: 'empty-pool', text: '曲库和在线喜欢列表都还是空的：先在设置里添加音乐文件夹或同步喜欢列表。' }
    }
    const events = history && typeof history.read === 'function' ? (await history.read({ limit: 5000 })).events : []
    const stats = aggregateStats(events)
    const langRule = resolveLanguage(args.language)
    const wantLangs = langRule ? new Set(langRule.langs) : null
    const excluded = new Set((Array.isArray(args.excludeArtists) ? args.excludeArtists : []).map((s) => String(s ?? '').trim().toLowerCase()).filter(Boolean))
    const qTerms = String(args.query ?? '').toLowerCase().split(/[\s,，、/|]+/).map((s) => s.trim()).filter(Boolean)
    const limit = Math.min(150, Math.max(15, Math.round(Number(args.candidateLimit) || 80)))

    const scored = []
    for (const t of tracks) {
      const artist = String(t.artist || '').trim()
      if (artist && excluded.has(artist.toLowerCase())) continue
      const lang = detectLanguage(`${artist} ${t.title}`)
      if (wantLangs && !wantLangs.has(lang)) continue
      const key = normKey(artist, t.title)
      const s = stats.byId.get(t.id) || stats.byKey.get(key) || { plays: 0, avgCompletion: 0, skippedRate: 0, lastPlayedDays: null }
      const hay = `${t.title} ${artist} ${t.album || ''}`.toLowerCase()
      const qHits = qTerms.filter((w) => hay.includes(w)).length
      let weight = (qHits * 3) + (t.origin === 'library' ? 0.6 : 0.4) + Math.min(1.5, s.plays * 0.15) + (s.avgCompletion * 0.8) - (s.skippedRate * 0.8)
      if (s.lastPlayedDays != null && s.lastPlayedDays >= 21) weight += 0.35
      let badge = t.origin === 'liked-online' ? '在线♥' : '本地'
      if (s.plays >= 5 && s.avgCompletion >= 0.85) badge += '·常听高完播'
      else if (s.plays > 0 && s.lastPlayedDays >= 30) badge += `·${s.lastPlayedDays}天未听`
      else if (s.plays === 0) badge += '·未听探索'
      scored.push({ track: t, weight, lang, plays: s.plays, badge })
    }
    if (!scored.length) {
      return { ok: false, reason: 'no-candidates', text: '过滤条件下没有候选曲目，请放宽语言或排除歌手约束再试。' }
    }
    scored.sort((a, b) => b.weight - a.weight)
    // 保留高分主力 + 适量探索曲目，保证模型有丰富色彩可挑
    const coreCut = Math.max(10, Math.round(limit * 0.75))
    const topCore = scored.slice(0, coreCut)
    const rest = scored.slice(coreCut)
    const step = rest.length > limit - coreCut ? Math.max(1, Math.floor(rest.length / Math.max(1, limit - coreCut))) : 1
    const picked = [...topCore]
    for (let i = 0; i < rest.length && picked.length < limit; i += step) picked.push(rest[i])

    const candidates = picked.map(({ track: t, lang, plays, badge }) => ({
      trackId: t.id,
      title: t.title,
      artist: t.artist || '未知歌手',
      album: t.album || '',
      durationSec: Number(t.duration) > 0 ? Math.round(Number(t.duration)) : null,
      lang,
      plays,
      badge,
    }))
    const header = `已从统一可播池（本地 ${localCount} 首 + 在线喜欢 ${onlineCount} 首）召回 ${candidates.length} 首真实候选。请按情绪起承转合挑选 6~20 首，以 mode="commit" 传入 picks=[{trackId, reason}] 落盘起播：`
    const table = candidates.map((c) => `${c.trackId} | 《${c.title}》— ${c.artist}${c.durationSec ? ` (${formatClock(c.durationSec)})` : ''} | ${c.badge}`).join('\n')
    log('music_curate recall', { poolSize: tracks.length, returned: candidates.length })
    return { ok: true, mode: 'recall', poolSize: tracks.length, candidates, text: `${header}\n${table}` }
  }

  /** 两阶段第二幕 commit：校验主会话模型精排的真实 trackId 与单曲私房串词，保存为 source='story' 故事歌单并起播。 */
  async function commitStoryPlaylist(args = {}) {
    if (!playlists || typeof playlists.create !== 'function') {
      return { ok: false, reason: 'unavailable', text: '歌单服务尚未就绪。' }
    }
    const rawPicks = Array.isArray(args.picks) ? args.picks : []
    if (!rawPicks.length) {
      return { ok: false, reason: 'empty-picks', text: 'mode="commit" 需要传入非空的 picks 数组（每项含真实候选的 trackId 与单曲串词 reason）。' }
    }
    const { tracks } = await collectPlayablePool({ library, likes, storage })
    const byId = new Map(tracks.map((t) => [t.id, t]))
    const seen = new Set()
    const items = []
    const rejectedIds = []
    for (const p of rawPicks) {
      const tid = typeof p === 'string' ? p.trim() : String(p?.trackId ?? '').trim()
      if (!tid || seen.has(tid)) continue
      const tr = byId.get(tid)
      if (!tr) { rejectedIds.push(tid); continue }
      seen.add(tid)
      items.push({
        trackId: tr.id,
        title: tr.title,
        artist: tr.artist || '',
        album: tr.album || '',
        durationMs: Number(tr.durationMs) > 0 ? Number(tr.durationMs) : (Number(tr.duration) > 0 ? Math.round(Number(tr.duration) * 1000) : 210000),
        coverUrl: tr.coverUrl || (!tr.onlineSource ? `/dsh-music/cover/${encodeURIComponent(tr.id)}` : null),
        reason: typeof p?.reason === 'string' ? p.reason.trim().slice(0, 60) : '',
        affinity: p?.affinity === 'explore' ? 'explore' : 'core',
      })
    }
    if (!items.length) {
      return { ok: false, reason: 'hallucinated-ids', rejectedIds, text: `提交的 trackId 均不在真实可播池中（${rejectedIds.slice(0, 5).join(', ')}）。请先用 mode="recall" 获取真实候选 ID。` }
    }
    const title = (typeof args.title === 'string' && args.title.trim()) ? args.title.trim().slice(0, 80) : '主会话故事电台'
    const desc = typeof args.linerNotes === 'string' ? args.linerNotes.trim().slice(0, 280) : ''
    const playlist = await playlists.create({ title, desc, items, source: 'story' })
    const playbackOutcome = args.autoplay === false ? null : await submitPlaylistPlayback(playlist, byId)
    const mins = Math.round((playlist.durationMs || 0) / 60000)
    const head = `已落盘你的专属故事歌单《${playlist.title}》：共 ${playlist.items.length} 首（约 ${mins} 分钟）${rejectedIds.length ? `，已自动剔除 ${rejectedIds.length} 个无效 ID` : ''}。`
    const preview = playlist.items.slice(0, 8).map((it, i) => `${i + 1}. 《${it.title}》— ${it.artist}${it.reason ? ` — 「${it.reason}」` : ''}`).join('\n')
    const playNote = args.autoplay === false
      ? '未自动起播（可在「曲库 → 歌单」查看或导出 Mixtape 书页卡）。'
      : playbackOutcome?.result?.ok
        ? '已推入播放队列并开始流式播放。'
        : `歌单已保存；暂未自动出声（${playbackOutcome?.result?.reason || '应用窗口未就绪'}），可在「曲库 → 歌单」随时播放。`
    log('music_curate commit 故事歌单', { id: playlist.id, count: playlist.items.length, rejected: rejectedIds.length })
    return {
      ok: true,
      mode: 'commit',
      playlist: { id: playlist.id, title: playlist.title, desc: playlist.desc, source: playlist.source, count: playlist.items.length, durationMs: playlist.durationMs, items: playlist.items.slice(0, 30) },
      rejectedIds,
      played: !!playbackOutcome?.result?.ok,
      text: [head, desc ? `手记：${desc}` : '', preview, playlist.items.length > 8 ? `… 其余 ${playlist.items.length - 8} 首` : '', playNote].filter(Boolean).join('\n'),
    }
  }

  const musicCurateTool = {
    name: 'music_curate',
    description:
      '零幻觉歌单策展（覆盖本地曲库 + 已核实在线可播「我喜欢」）：' +
      '① 高阶故事弧线推荐两步法：先传 mode="recall" 获取真实候选短表，亲自按情绪起承转合挑歌并写每首 60 字内串词，再传 mode="commit" + picks=[{trackId,reason}] 落盘为故事歌单起播；' +
      '② 快速一键策展：默认 mode="auto"，按 query/language/durationMin 直接生成并起播。绝不编造不存在的 ID。',
    parameters: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['auto', 'recall', 'commit'], description: 'recall＝召回真实候选表供你精排；commit＝提交精排 picks 落盘故事歌单；auto＝快速自动策展（默认）' },
        title: { type: 'string', description: '策展歌单名称，如「死锁破局 · 微醺收工电台」' },
        linerNotes: { type: 'string', description: '策展人手记/氛围导语（会存成歌单简介）' },
        query: { type: 'string', description: 'auto/recall 可选：风格/场景/关键词' },
        durationMin: { type: 'integer', minimum: 10, maximum: 240, description: 'auto 目标时长（分钟，默认 60）' },
        language: { type: 'string', description: '可选语言约束：华语 / 日语 / 韩语 / 欧美' },
        exploreRatio: { type: 'number', minimum: 0, maximum: 0.6, description: 'auto 冷门探索比例（0~0.6，默认 0.25）' },
        excludeArtists: { type: 'array', items: { type: 'string' }, description: '要避开的歌手名单' },
        candidateLimit: { type: 'integer', minimum: 15, maximum: 150, description: 'recall 返回候选上限（默认 80）' },
        picks: {
          type: 'array',
          description: 'commit 必填：按起承转合排好序的选曲列表（trackId 必须来自 recall 或 music_context）',
          items: {
            type: 'object',
            properties: {
              trackId: { type: 'string', description: '真实曲目 ID（本地 16 位 hex 或 online:<provider>:<id>）' },
              reason: { type: 'string', description: '这首歌在情绪弧线里的位置或私房串词（60 字以内）' },
            },
            required: ['trackId'],
            additionalProperties: false,
          },
        },
        autoplay: { type: 'boolean', description: '生成后是否立即在窗口起播（默认 true）' },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', properties: { text: { type: 'string' } }, additionalProperties: true },
      render: (args) => [{ type: 'text', text: String(args?.text ?? '') }],
    },
    async execute(args = {}) {
      const mode = args.mode === 'recall' ? 'recall' : (args.mode === 'commit' || (Array.isArray(args.picks) && args.picks.length)) ? 'commit' : 'auto'
      try {
        if (mode === 'recall') return await recallCandidates(args)
        if (mode === 'commit') return await commitStoryPlaylist(args)
        if (!playlists || typeof playlists.generate !== 'function') {
          return { ok: false, reason: 'unavailable', text: '歌单服务尚未就绪。' }
        }
        const playlist = await playlists.generate({
          title: args.title,
          linerNotes: args.linerNotes,
          query: args.query || '',
          durationMin: args.durationMin,
          language: args.language,
          exploreRatio: args.exploreRatio,
          excludeArtists: args.excludeArtists,
        })
        const { tracks } = await collectPlayablePool({ library, likes, storage })
        const byId = new Map(tracks.map((t) => [t.id, t]))
        const playbackOutcome = args.autoplay === false ? null : await submitPlaylistPlayback(playlist, byId)
        const mins = Math.round((playlist.durationMs || 0) / 60000)
        const head = `已从你的真实曲库策展歌单《${playlist.title}》：共 ${playlist.items.length} 首（约 ${mins} 分钟）。`
        const descLine = playlist.desc ? `手记：${playlist.desc}` : ''
        const preview = playlist.items.slice(0, 6).map((it, i) => `${i + 1}. 《${it.title}》— ${it.artist}${it.reason ? `（${it.reason}）` : ''}`).join('\n')
        const playNote = args.autoplay === false
          ? '未自动起播（可在「曲库 → 歌单」随时打开）。'
          : playbackOutcome?.result?.ok
            ? '已推入播放队列并开始播放。'
            : `歌单已保存；暂未自动出声（${playbackOutcome?.result?.reason || '应用窗口未就绪'}），可随时在「曲库 → 歌单」打开播放。`

        log('music_curate 生成歌单', { id: playlist.id, count: playlist.items.length, autoplay: args.autoplay !== false })
        return {
          ok: true,
          mode: 'auto',
          playlist: { id: playlist.id, title: playlist.title, desc: playlist.desc, count: playlist.items.length, durationMs: playlist.durationMs, items: playlist.items.slice(0, 20) },
          played: !!playbackOutcome?.result?.ok,
          text: [head, descLine, preview, playlist.items.length > 6 ? `… 其余 ${playlist.items.length - 6} 首` : '', playNote].filter(Boolean).join('\n'),
        }
      } catch (err) {
        return { ok: false, reason: 'generate-failed', text: `没能生成策展歌单：${err?.message || err}` }
      }
    },
  }

  const musicAmberTool = {
    name: 'music_amber',
    description:
      '封存或查看「声音琥珀」（Lyric Amber）：把此刻正在唱的那句歌词（或指定的词句）连同歌名、时间戳和用户的一句注脚封存成永久本机书签卡片。' +
      'action="save" 封存（不传 lyric 时自动抓取当前正在唱的那一句）；action="list" 列出最近封存的声音琥珀。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['save', 'list'], description: 'save＝封存当前歌词时刻；list＝查看最近封存的声音琥珀' },
        note: { type: 'string', description: 'save 可选：此时此刻的一句私人注脚（如「凌晨两点改完 bug」）' },
        lyric: { type: 'string', description: 'save 可选：手动指定的歌词；省略则自动抓取正在播放曲目的当前句' },
        limit: { type: 'integer', minimum: 1, maximum: 20, description: 'list 可选：返回条数（默认 8）' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', properties: { text: { type: 'string' } }, additionalProperties: true },
      render: (args) => [{ type: 'text', text: String(args?.text ?? '') }],
    },
    async execute(args = {}) {
      if (!amber) return { ok: false, reason: 'unavailable', text: '声音琥珀存储尚未就绪。' }
      const action = args.action === 'list' ? 'list' : args.action === 'save' ? 'save' : null
      if (!action) return { ok: false, reason: 'bad-action', text: 'action 只能是 save 或 list。' }

      if (action === 'list') {
        const { items, total } = await amber.list({ limit: args.limit || 8 })
        if (!items.length) return { ok: true, items: [], total: 0, text: '还没有封存过「声音琥珀」。放歌时点击歌词条的琥珀图标，或让我在对话里帮你记下一句词。' }
        const text = `共封存 ${total} 枚声音琥珀，最近 ${items.length} 枚：\n` + items.map((it, i) => `${i + 1}. 《${it.title}》— ${it.artist}${it.lyric ? `：「${it.lyric}」` : ''}${it.note ? `（${it.note}）` : ''}`).join('\n')
        return { ok: true, items, total, text }
      }

      const { pb, track } = resolveNowTrack({ playback, library })
      if (!track && !args.lyric) {
        return { ok: false, reason: 'no-track', text: '当前没有正在播放的歌曲，也没提供歌词内容，无法封存声音琥珀。' }
      }
      let lyricText = typeof args.lyric === 'string' ? args.lyric.trim() : ''
      let transText = ''
      const posSec = Math.round((Number(pb.position) || 0) * 10) / 10
      if (!lyricText && track && lyrics && typeof lyrics.peek === 'function') {
        const got = await lyrics.peek(track.id || `liked::${track.artist}::${track.title}`, { artist: track.artist, title: track.title }).catch(() => null)
        const win = sliceLyricWindow(got, posSec, 1)
        if (win?.currentLine) {
          lyricText = win.currentLine
          transText = win.currentTrans || ''
        } else if (win?.nextLine) {
          lyricText = win.nextLine
        }
      }
      if (!lyricText && !track?.title) {
        return { ok: false, reason: 'empty', text: '没找到可封存的歌词或曲目信息。' }
      }
      const item = await amber.add({
        trackId: track?.id || null,
        title: track?.title || '未命名曲目',
        artist: track?.artist || '未知歌手',
        album: track?.album || '',
        coverUrl: track?.coverUrl || (track?.id && !String(track.id).startsWith('online:') ? `/dsh-music/cover/${encodeURIComponent(track.id)}` : null),
        lyric: lyricText || `正在聆听《${track?.title || ''}》`,
        trans: transText,
        timeSec: track ? posSec : null,
        note: typeof args.note === 'string' ? args.note.trim() : '',
        source: 'agent',
      })
      log('music_amber 封存', { id: item.id, title: item.title })
      return {
        ok: true,
        item,
        text: `已为你封存声音琥珀：《${item.title}》— ${item.artist}\n「${item.lyric}」${item.note ? `\n注脚：${item.note}` : ''}\n可在「历史 → 声音琥珀」随时导出书页卡片。`,
      }
    },
  }

  const tools = [musicContextTool, musicCurateTool, musicAmberTool]
  tools.buildContextSnapshot = buildContextSnapshot
  tools.submitPlaylistPlayback = submitPlaylistPlayback
  return tools
}

/** GET /dsh-music/api/agent-snapshot?ref=now|taste|amber|all —— 供客户端 `@music` 引用芯片发送瞬间零延迟序列化。 */
export function registerAgentRoutes(webServer, deps = {}) {
  if (!webServer || typeof webServer.register !== 'function') return []
  const suite = deps.agentTools || createAgentTools(deps)
  const snapshotOf = suite.buildContextSnapshot
  const sendJson = (res, status, value) => {
    const body = JSON.stringify(value)
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' })
    res.end(body)
  }
  const off = webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/agent-snapshot',
    handler: async (req, res) => {
      if ((req.method || 'GET').toUpperCase() !== 'GET') return sendJson(res, 405, { error: '方法不允许' })
      try {
        const url = new URL(req.url ?? '/', 'http://dsh-music.local')
        const ref = String(url.searchParams.get('ref') || 'now').trim().toLowerCase()
        const opts = ref === 'taste'
          ? { includeNow: false, includeLyrics: false, includeProfile: true, includeAmber: false }
          : ref === 'amber'
            ? { includeNow: false, includeLyrics: false, includeProfile: false, includeAmber: true, amberLimit: 6 }
            : ref === 'all'
              ? { includeNow: true, includeLyrics: true, includeProfile: true, includeAmber: true }
              : { includeNow: true, includeLyrics: true, includeProfile: false, includeAmber: false, lyricWindow: 3 }
        const snap = await snapshotOf(opts)
        const serialized = `<music_context ref="${ref}">\n${snap.text}\n</music_context>`
        return sendJson(res, 200, { ok: true, ref, text: snap.text, serialized, nowPlaying: snap.nowPlaying, profile: snap.profile, recentAmber: snap.recentAmber })
      } catch (err) {
        return sendJson(res, 500, { error: `读取音乐快照失败：${err?.message || err}` })
      }
    },
  })
  return [typeof off === 'function' ? off : () => {}]
}

/** 注册 DSH 原生 `/dj` 与 `/amber` 斜杠命令（免模型往返秒级生效，带卡片信封供 `conversation.chat.commandview` 渲染）。 */
export function registerMusicCommands(ctx, deps = {}) {
  if (!ctx) return () => {}
  const suite = deps.agentTools || createAgentTools(deps)
  const amberTool = suite.find((t) => t.name === 'music_amber')
  const { storage, library, likes, playlists, control, diagnostics } = deps
  const log = (msg, data) => { try { diagnostics?.log?.('info', msg, data) } catch {} }

  const djDef = {
    name: 'dj',
    description: '音乐电台快捷点播与智能策展（如 /dj 深夜爵士、/dj 周杰伦，留空随心续播）',
    input: { hint: '风格 / 心情 / 歌手，留空则继续或随心播放' },
    async handler(invocation) {
      const raw = String(invocation?.rawInput ?? invocation?.args ?? '').trim()
      const { tracks } = await collectPlayablePool({ library, likes, storage })
      if (!tracks.length) {
        return { kind: 'error', text: '曲库和在线喜欢列表都还是空的：先在音乐面板添加文件夹或同步喜欢列表。' }
      }
      if (!raw) {
        const pick = packPlayableTrack(tracks[Math.floor(Math.random() * tracks.length)])
        const out = control?.submit ? await control.submit({ fanout: false, action: 'play', query: '', fallbackTracks: pick ? [pick] : undefined }) : null
        const playedTrack = out?.result?.track || pick
        const summary = out?.result?.ok
          ? `已为你随心起播：《${playedTrack?.title || '未知曲目'}》— ${playedTrack?.artist || '未知歌手'}`
          : `已备好随心曲目《${playedTrack?.title || '未知曲目'}》（打开或点击窗口即可出声）`
        log('/dj 随心起播', { ok: !!out?.result?.ok })
        return {
          kind: 'success',
          text: appendCardEnvelope(summary, {
            kind: 'dj',
            mode: 'play',
            title: '随心电台',
            played: !!out?.result?.ok,
            items: playedTrack ? [packPlayableTrack(tracks.find((t) => t.id === playedTrack.id) || pick)].filter(Boolean) : [],
          }),
        }
      }
      // 先看是否精确命中少量具体歌曲（1~4 首直接排入点歌队列，否则走歌单策展）
      const matched = matchTracks(tracks, { query: raw }).map((x) => x.track)
      if (matched.length >= 1 && matched.length <= 4) {
        const packed = matched.map(packPlayableTrack).filter(Boolean)
        const out = control?.submit
          ? await control.submit({ fanout: false, action: 'play', query: raw, trackId: packed[0].id, queue: packed.map((t) => t.id), tracks: packed, count: packed.length })
          : null
        const summary = `已点播「${raw}」匹配到的 ${packed.length} 首歌：首曲《${packed[0].title}》— ${packed[0].artist}。`
        log('/dj 精确点播', { query: raw, count: packed.length, ok: !!out?.result?.ok })
        return {
          kind: 'success',
          text: appendCardEnvelope(summary, { kind: 'dj', mode: 'play', title: `点播 · ${raw}`, played: !!out?.result?.ok, items: packed }),
        }
      }
      if (!playlists || typeof playlists.generate !== 'function') {
        return { kind: 'error', text: '歌单服务尚未就绪。' }
      }
      try {
        const pl = await playlists.generate({ query: raw, durationMin: 45 })
        const byId = new Map(tracks.map((t) => [t.id, t]))
        const out = await suite.submitPlaylistPlayback(pl, byId)
        const cardItems = (pl.items || []).slice(0, 6).map((it) => {
          const src = it.trackId ? byId.get(it.trackId) : null
          const p = packPlayableTrack(src || { id: it.trackId, title: it.title, artist: it.artist, album: it.album, duration: it.durationMs ? Math.round(it.durationMs / 1000) : null, coverUrl: it.coverUrl })
          return p ? { ...p, reason: it.reason || '' } : null
        }).filter(Boolean)
        const mins = Math.round((pl.durationMs || 0) / 60000)
        const summary = `已策展歌单《${pl.title}》（${pl.items.length} 首 · 约 ${mins} 分钟）${out?.result?.ok ? '并开始播放' : ''}。`
        log('/dj 策展歌单', { id: pl.id, query: raw, count: pl.items.length })
        return {
          kind: 'success',
          text: appendCardEnvelope(summary, {
            kind: 'dj',
            mode: 'playlist',
            playlistId: pl.id,
            title: pl.title,
            desc: pl.desc || '',
            count: pl.items.length,
            durationMin: mins,
            played: !!out?.result?.ok,
            items: cardItems,
          }),
        }
      } catch (err) {
        if (err instanceof PlaylistError) return { kind: 'error', text: err.message }
        return { kind: 'error', text: `策展失败：${err?.message || err}` }
      }
    },
  }

  const amberDef = {
    name: 'amber',
    description: '将此刻正在唱的歌词凝固为「声音琥珀」（可附一句私人注脚，没放歌时列出最近琥珀）',
    input: { hint: '可选：写一句此刻的私人注脚；输入 list 查看最近琥珀' },
    async handler(invocation) {
      const raw = String(invocation?.rawInput ?? invocation?.args ?? '').trim()
      if (raw.toLowerCase() === 'list') {
        const res = await amberTool.execute({ action: 'list', limit: 5 })
        return {
          kind: res.ok ? 'success' : 'error',
          text: res.ok ? appendCardEnvelope(res.text, { kind: 'amber', mode: 'list', total: res.total || 0, items: (res.items || []).slice(0, 5) }) : res.text,
        }
      }
      const saved = await amberTool.execute({ action: 'save', note: raw })
      if (!saved.ok && saved.reason === 'no-track') {
        const listRes = await amberTool.execute({ action: 'list', limit: 5 })
        const tip = `当前没有正在播放的歌曲；为你展示最近封存的声音琥珀：\n${listRes.text}`
        return {
          kind: 'success',
          text: appendCardEnvelope(tip, { kind: 'amber', mode: 'list', total: listRes.total || 0, items: (listRes.items || []).slice(0, 5) }),
        }
      }
      if (!saved.ok) return { kind: 'error', text: saved.text }
      return {
        kind: 'success',
        text: appendCardEnvelope(saved.text, { kind: 'amber', mode: 'saved', item: saved.item }),
      }
    },
  }

  const disposers = []
  const mountOn = (commandsSvc) => {
    if (!commandsSvc || typeof commandsSvc.register !== 'function' || disposers.length) return
    for (const def of [djDef, amberDef]) {
      try {
        const off = commandsSvc.register(def)
        if (typeof off === 'function') disposers.push(off)
      } catch { /* 同名已注册或宿主不支持时静默跳过 */ }
    }
  }

  const direct = typeof ctx.get === 'function' ? ctx.get('commands') : ctx.commands
  if (direct) mountOn(direct)
  else if (typeof ctx.inject === 'function') {
    const offInject = ctx.inject(['commands'], (c) => {
      mountOn(typeof c.get === 'function' ? c.get('commands') : c.commands)
    })
    if (typeof offInject === 'function') disposers.push(offInject)
  }

  return () => {
    for (const d of disposers.splice(0)) {
      try { d() } catch {}
    }
  }
}

/** Phase 3：监听宿主子代理（如 @superagent 专家团）并发运行脉搏，零 LLM 向客户端广播 `workflow-focus` 伴飞信号。 */
export function attachWorkflowPulse(ctx, { control, diagnostics } = {}) {
  if (!ctx || typeof ctx.on !== 'function' || !control || typeof control.submit !== 'function') return () => {}
  const activeIds = new Set()
  let fallbackSeq = 0
  let engaged = false
  const log = (msg, data) => { try { diagnostics?.log?.('info', msg, data) } catch {} }

  const keyOf = (info) => String(info?.childId || info?.sessionId || info?.agent?.id || info?.id || '')

  const onStart = (info) => {
    const k = keyOf(info) || `anon_${++fallbackSeq}`
    activeIds.add(k)
    if (!engaged && activeIds.size > 0) {
      engaged = true
      log('workflow-focus 开启（子代理并发运行）', { active: activeIds.size })
      control.submit({ fanout: true, action: 'workflow-focus', active: true, reason: 'subagent' }).catch(() => {})
    }
  }

  const onEnd = (info) => {
    const k = keyOf(info)
    if (k && activeIds.has(k)) activeIds.delete(k)
    else if (activeIds.size > 0) {
      const first = activeIds.values().next().value
      activeIds.delete(first)
    }
    if (engaged && activeIds.size === 0) {
      engaged = false
      log('workflow-focus 结束（子代理全部归位）', { active: 0 })
      control.submit({ fanout: true, action: 'workflow-focus', active: false, reason: 'subagent' }).catch(() => {})
    }
  }

  const offStart = ctx.on('subagent/start', onStart)
  const offEnd = ctx.on('subagent/end', onEnd)
  return () => {
    activeIds.clear()
    engaged = false
    if (typeof offStart === 'function') offStart()
    if (typeof offEnd === 'function') offEnd()
  }
}
