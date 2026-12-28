/** AI-Native 代理感官层与零幻觉策展工具（v0.9.0 第一幕）：
 *  - `music_context`：只读读取「正在放什么、唱到哪几句词（带双语）、用户近 30 天听歌画像与声音琥珀」，
 *    让 DSH 对话中的模型长出耳朵，而不消耗插件自己的 LLM 调用。
 *  - `music_curate`：零幻觉智能策展（纯本地曲库 + 风格词典 + 过渡编排 + 策展人手记），支持立即推入队列起播。
 *  - `music_amber`：在对话里把此刻正在唱的歌词（或指定词句）+ 个人随手注脚封存为「声音琥珀」，或列出最近琥珀。
 */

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

export function createAgentTools({ playback, library, lyrics, history, likes, playlists, control, amber, diagnostics } = {}) {
  const log = (msg, data) => {
    try { diagnostics?.log?.('info', msg, data) } catch { /* 诊断失败不影响工具 */ }
  }

  const musicContextTool = {
    name: 'music_context',
    description:
      '只读感知用户当前正在听的音乐现场：包括播放状态（曲名/歌手/专辑/进度/模式）、此刻正在唱的歌词前后几句（含双语翻译）、' +
      '用户近 30 天本地听歌画像（常用歌手、高峰时段、听歌头衔），以及最近封存的「声音琥珀」卡片。' +
      '当用户提到「现在这首歌」「刚才那句词」「根据我平时听的歌」或询问播放背景时调用；纯本地只读，零幻觉。',
    parameters: {
      type: 'object',
      properties: {
        includeLyrics: { type: 'boolean', description: '是否读取当前曲目歌词窗口（默认 true）' },
        includeProfile: { type: 'boolean', description: '是否读取近 30 天口味画像与最近声音琥珀（默认 true）' },
        lyricWindow: { type: 'integer', minimum: 1, maximum: 8, description: '当前句前后各带几句歌词（默认 2）' },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', properties: { text: { type: 'string' } }, additionalProperties: true },
      render: (args) => [{ type: 'text', text: String(args?.text ?? '') }],
    },
    async execute(args = {}) {
      const includeLyrics = args.includeLyrics !== false
      const includeProfile = args.includeProfile !== false
      const radius = Math.min(8, Math.max(1, Math.round(Number(args.lyricWindow) || 2)))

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
      if (includeProfile) {
        try {
          const [stats30, likesSnap, amberRes] = await Promise.all([
            history?.chartStats ? history.chartStats('30d').catch(() => null) : null,
            likes?.list ? likes.list().catch(() => null) : null,
            amber?.list ? amber.list({ limit: 3 }).catch(() => null) : null,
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
            recentAmber = amberRes.items.map((a) => ({ id: a.id, title: a.title, artist: a.artist, lyric: a.lyric, note: a.note }))
          }
        } catch { /* 画像读失败不影响当前演奏上下文 */ }
      }

      const lines = []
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

      if (profile) {
        lines.push(`近 30 天本地听歌：${profile.plays} 次（约 ${profile.hours} 小时，${profile.songs} 首歌 / ${profile.artists} 位歌手，完播率 ${profile.completionPct}%，我喜欢 ${profile.likedCount} 首）。`)
        if (profile.topArtists.length) lines.push(`常听歌手：${profile.topArtists.map((a) => `${a.name}(${a.plays})`).join('、')}。`)
        if (profile.titles.length) lines.push(`听歌头衔：${profile.titles.join('、')}。`)
      }
      if (recentAmber.length) {
        lines.push(`最近封存的声音琥珀：${recentAmber.map((a) => `《${a.title}》「${a.lyric}」${a.note ? `（${a.note}）` : ''}`).join('；')}`)
      }

      log('music_context 查询', { hasTrack: !!track, status: nowPlaying.status, hasLyrics: !!lyricCtx })
      return { ok: true, nowPlaying, lyrics: lyricCtx, profile, recentAmber, text: lines.join('\n') }
    },
  }

  const musicCurateTool = {
    name: 'music_curate',
    description:
      '零幻觉歌单策展：完全从用户真实本地曲库里按场景、流派、语言、时长与探索比例挑歌并编排起承转合序列（同歌手不连排、保留探索位），' +
      '附带你的策展人手记（linerNotes）保存为可播放歌单，并可选立即开始播放。绝不编造不存在的歌。',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '策展歌单名称，如「深夜源码心流 · 90分钟」' },
        linerNotes: { type: 'string', description: '简短的策展人手记/氛围导语（会存成歌单简介）' },
        query: { type: 'string', description: '风格/场景/流派关键词，如「深夜 器乐 放松」「爵士」「后摇」「华语 怀旧」' },
        durationMin: { type: 'integer', minimum: 10, maximum: 240, description: '目标时长（分钟，默认 60）' },
        language: { type: 'string', description: '可选语言约束：华语 / 日语 / 韩语 / 欧美' },
        exploreRatio: { type: 'number', minimum: 0, maximum: 0.6, description: '曲库内冷门探索比例（0~0.6，默认 0.25）' },
        excludeArtists: { type: 'array', items: { type: 'string' }, description: '要避开的歌手名单' },
        autoplay: { type: 'boolean', description: '是否生成后立即在窗口起播（默认 true）' },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', properties: { text: { type: 'string' } }, additionalProperties: true },
      render: (args) => [{ type: 'text', text: String(args?.text ?? '') }],
    },
    async execute(args = {}) {
      if (!playlists || typeof playlists.generate !== 'function') {
        return { ok: false, reason: 'unavailable', text: '歌单服务尚未就绪。' }
      }
      try {
        const playlist = await playlists.generate({
          title: args.title,
          linerNotes: args.linerNotes,
          query: args.query || '',
          durationMin: args.durationMin,
          language: args.language,
          exploreRatio: args.exploreRatio,
          excludeArtists: args.excludeArtists,
        })
        const trackIds = (playlist.items || []).map((it) => it.trackId).filter(Boolean)
        let playbackOutcome = null
        if (args.autoplay !== false && trackIds.length && control && typeof control.submit === 'function') {
          playbackOutcome = await control.submit({
            fanout: false,
            action: 'play',
            query: playlist.title,
            trackId: trackIds[0],
            queue: trackIds,
            count: trackIds.length,
            source: { kind: 'playlist', id: playlist.id, title: playlist.title },
          })
        }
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
        coverUrl: track?.coverUrl || (track?.id ? `/dsh-music/cover/${encodeURIComponent(track.id)}` : null),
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

  return [musicContextTool, musicCurateTool, musicAmberTool]
}
