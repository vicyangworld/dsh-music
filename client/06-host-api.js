    /* ================================================================
     * 5. Host API (same-origin HTTP, agreed contract with the Host half)
     * ================================================================ */
    function createHostApi(t) {
      /* Taste is a soft bias; unknown values are ignored by the host. */
      function tasteQuery(taste) {
        if (!taste || typeof taste !== 'object') return '';
        const genres = (taste.genres || []).filter(Boolean);
        const languages = (taste.languages || []).filter(Boolean);
        const parts = [];
        if (genres.length) parts.push('genres=' + encodeURIComponent(genres.join(',')));
        if (languages.length) parts.push('languages=' + encodeURIComponent(languages.join(',')));
        return parts.length ? '?' + parts.join('&') : '';
      }
      /* Same taste payload for POST bodies (per-column refresh). */
      function tasteBody(taste) {
        if (!taste || typeof taste !== 'object') return {};
        const genres = (taste.genres || []).filter(Boolean);
        const languages = (taste.languages || []).filter(Boolean);
        const body = {};
        if (genres.length) body.genres = genres;
        if (languages.length) body.languages = languages;
        return body;
      }

      async function request(path, options) {
        let res;
        try {
          res = await fetch(resolveUrl(path), options);
        } catch {
          throw new Error(t('networkError'));
        }
        if (!res.ok) {
          let message = 'HTTP ' + res.status;
          let body = null;
          try {
            body = await res.json();
            /* 修正歌词类接口的错误带中文说明（message），比错误码（error）更适合作提示 */
            if (body && typeof body.message === 'string' && body.message) message = body.message;
            else if (body && typeof body.error === 'string') message = body.error;
          } catch { /* non-JSON error body */ }
          const err = new Error(message);
          /* §3.16 第 4 步：把状态码和错误体捎上（stream-info 的 404 里带「为什么拿不到整首」的 case） */
          err.status = res.status;
          err.body = body && typeof body === 'object' ? body : null;
          throw err;
        }
        return res.json();
      }
      return {
        library: () => request('/dsh-music/api/library'),
        rescan: () => request('/dsh-music/api/rescan', { method: 'POST' }),
        /* §3.11 自动重扫：曲库版本（事件流不通时定时问）+ 主机那边的开关（<数据目录>/settings.json） */
        libraryVersion: () => request('/dsh-music/api/library/version'),
        settings: () => request('/dsh-music/api/settings'),
        weather: {
          cities: (name, language) => request('/dsh-music/api/weather/cities', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, language }),
          }),
          current: ({ lat, lon }) => request('/dsh-music/api/weather/current', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lat, lon }),
          }),
        },
        /* §3.14 有新版本了：上次的检查结果（不发请求）/ 现在查一次 */
        updateCheck: () => request('/dsh-music/api/update-check'),
        updateCheckRun: () => request('/dsh-music/api/update-check/check', { method: 'POST' }),
        /* §4.2 清空插件数据：主机那张地图（每类多大、清了丢什么 + 浏览器这边的键）/ 按类清 */
        dataMap: () => request('/dsh-music/api/data'),
        dataClear: (category) => request('/dsh-music/api/data/clear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ category }) }),
        setSettings: (patch) => request('/dsh-music/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch || {}) }),
        /* 合成 id（liked::… / preview:… / online:… / pl::…）时带上当前播放条目的歌手 / 歌名：
         * 主机按它到曲库里找回那条曲目，歌词不再报「无效的曲目 id」。 */
        lyrics: (trackId, refresh, trk) => request('/dsh-music/api/lyrics?track=' + encodeURIComponent(trackId)
          + (trk ? '&artist=' + encodeURIComponent(trk.artist || '') + '&title=' + encodeURIComponent(trk.title || '') : '')
          + (refresh ? '&refresh=1' : '')),
        /* 0.8.23 歌词反馈与修正：候选清单 / 选一版 / 手动粘贴 / 恢复自动 / 只反馈 */
        lyricsCandidates: (trackId, trk) => request('/dsh-music/api/lyrics/candidates?track=' + encodeURIComponent(trackId)
          + (trk ? '&artist=' + encodeURIComponent(trk.artist || '') + '&title=' + encodeURIComponent(trk.title || '') : '')),
        lyricsPick: (trackId, candidate, feedback, trk) => request('/dsh-music/api/lyrics/pick', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ track: trackId, candidate, reason: feedback?.reason, note: feedback?.note, artist: trk?.artist || null, title: trk?.title || null }) }),
        lyricsEdit: (trackId, body, trk) => request('/dsh-music/api/lyrics/edit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ track: trackId, text: body?.text, instrumental: body?.instrumental, reason: body?.reason, note: body?.note, artist: trk?.artist || null, title: trk?.title || null }) }),
        lyricsReset: (trackId, feedback, trk) => request('/dsh-music/api/lyrics/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ track: trackId, reason: feedback?.reason, note: feedback?.note, artist: trk?.artist || null, title: trk?.title || null }) }),
        lyricsFeedback: (trackId, feedback, trk) => request('/dsh-music/api/lyrics/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ track: trackId, reason: feedback?.reason, note: feedback?.note, artist: trk?.artist || null, title: trk?.title || null }) }),
        artist: (name) => request('/dsh-music/api/artist?name=' + encodeURIComponent(name)),
        artistImage: (name) => request('/dsh-music/api/reco/artist-image?name=' + encodeURIComponent(name)),
        recoSections: (taste) => request('/dsh-music/api/reco/sections' + tasteQuery(taste)),
        recoSectionsRefresh: (axis, taste) => request('/dsh-music/api/reco/sections/refresh', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(Object.assign({ axis }, tasteBody(taste))),
        }),
        deleteTrack: (trackId, confirm) => request('/dsh-music/api/library/delete', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ trackId, confirm: !!confirm }),
        }),
        revealTrack: (trackId) => request('/dsh-music/api/library/reveal', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ trackId }),
        }),
        /* 回收站：列表 / 还原（主机还原后重扫）/ 彻底删除（confirm 由弹窗二次确认后才带） */
        trashList: () => request('/dsh-music/api/library/trash'),
        trashRestore: (id) => request('/dsh-music/api/library/trash/restore', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id }),
        }),
        trashPurge: (id) => request('/dsh-music/api/library/trash/purge', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, confirm: true }),
        }),
        reco: (taste) => request('/dsh-music/api/reco' + tasteQuery(taste)),
        recoStatus: () => request('/dsh-music/api/reco/status'),
        /* opts.front：运行中也接收，并置顶到待下载列表顶部（用户点了想先听的歌） */
        download: (items, opts) => request('/dsh-music/api/download', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(opts && opts.front ? { items, front: true } : { items }),
        }),
        downloadStatus: () => request('/dsh-music/api/download/status'),
        /* 十八期：喜欢列表「一键入库」任务（主机逐首核实音源 → 成批交给下载管线）；body: { keys, all, front, limit } */
        ingestStart: (body) => request('/dsh-music/api/liked/ingest', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
        }),
        ingestStatus: () => request('/dsh-music/api/liked/ingest/status'),
        ingestCancel: () => request('/dsh-music/api/liked/ingest/cancel', { method: 'POST' }),
        /* 十九期·停止：取消下载队列里还没下载完的（keys = 指定喜欢条目；all = 全部） */
        downloadCancel: (body) => request('/dsh-music/api/download/cancel', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
        }),
        sync: () => request('/dsh-music/api/sync', { method: 'POST' }),
        syncStatus: () => request('/dsh-music/api/sync/status'),
        syncAvailability: (refresh) => request('/dsh-music/api/sync/availability' + (refresh ? '?refresh=1' : '')),
        syncAuthorize: () => request('/dsh-music/api/sync/authorize', { method: 'POST' }),
        syncAuthorizeCancel: () => request('/dsh-music/api/sync/authorize/cancel', { method: 'POST' }),
        history: (limit, since) => request('/dsh-music/api/history?limit=' + (limit || 50) + (since ? '&since=' + encodeURIComponent(since) : '')),
        historyStats: () => request('/dsh-music/api/history/stats'),
        historyChart: (range) => request('/dsh-music/api/history/stats?range=' + range),
        historyReport: (range, kind) => request('/dsh-music/api/history/report?range=' + encodeURIComponent(range) + '&kind=' + encodeURIComponent(kind)),
        amberList: () => request('/dsh-music/api/amber'),
        amberAdd: (body) => request('/dsh-music/api/amber', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
        }),
        amberRemove: (id) => request('/dsh-music/api/amber/' + encodeURIComponent(id), { method: 'DELETE' }),
        historyMemories: () => request('/dsh-music/api/history/memories'),
        /* 三十三期：歌单（曲库内智能歌单 + 手动歌单）。generate 的 body = { query, durationMin, language, maxPerArtist, exploreRatio, excludeArtists } */
        playlists: () => request('/dsh-music/api/playlists'),
        playlist: (id) => request('/dsh-music/api/playlists/' + encodeURIComponent(id)),
        playlistGenerate: (body) => request('/dsh-music/api/playlists/generate', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
        }),
        playlistCreate: (body) => request('/dsh-music/api/playlists', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
        }),
        playlistRename: (id, title) => request('/dsh-music/api/playlists/' + encodeURIComponent(id), {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title }),
        }),
        playlistRemove: (id) => request('/dsh-music/api/playlists/' + encodeURIComponent(id), { method: 'DELETE' }),
        /* 三十四期：手动歌单成员——加曲库曲目（trackIds 数组或单个）/ 移除一首；都返回更新后的完整歌单 */
        playlistAdd: (id, trackIds) => request('/dsh-music/api/playlists/' + encodeURIComponent(id) + '/items', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trackIds }),
        }),
        playlistRemoveTrack: (id, trackId) => request('/dsh-music/api/playlists/' + encodeURIComponent(id) + '/items/' + encodeURIComponent(trackId), { method: 'DELETE' }),
        onboardingState: () => request('/dsh-music/api/onboarding/state'),
        onboardingComplete: (payload) => request('/dsh-music/api/onboarding/complete', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload || {}),
        }),
        librarySearch: (q, type) => request('/dsh-music/api/library/search?q=' + encodeURIComponent(q) + '&type=' + (type || 'song')),
        /* 十七期：导入曲目音源匹配（主机端结构化 MB 查询链 + 偏好原版评分 + 核实留档）；pick = 用户在候选里选定 */
        matchTrack: (body) => request('/dsh-music/api/library/match', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
        }),
        recoStyle: (q) => request('/dsh-music/api/reco/style?q=' + encodeURIComponent(q)),
        recoArtist: (name) => request('/dsh-music/api/reco/artist?name=' + encodeURIComponent(name)),
        /* 平台推荐（只读）：网易云 / QQ / 汽水每日推荐与推荐歌单 */
        recoPlatforms: () => request('/dsh-music/api/reco/platforms'),
        recoPlatform: (provider) => request('/dsh-music/api/reco/platform?provider=' + encodeURIComponent(provider || '')),
        recoPlatformRefresh: (provider) => request('/dsh-music/api/reco/platform/refresh', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider }),
        }),
        /* §3.2 重启续播：读回上次的播放状态（窗口一开就恢复）；opts.keepalive = 关页前的最后一报 */
        playbackState: () => request('/dsh-music/api/playback'),
        playback: (patch, opts) => request('/dsh-music/api/playback', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch), keepalive: !!(opts && opts.keepalive),
        }),
        playbackNext: (trackId) => request('/dsh-music/api/playback/next?trackId=' + encodeURIComponent(trackId || '')),
        like: (body) => request('/dsh-music/api/library/like', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        }),
        likes: () => request('/dsh-music/api/library/likes'),
        dislike: (body) => request('/dsh-music/api/library/dislike', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        }),
        dislikes: () => request('/dsh-music/api/library/dislikes'),
        /* 九期：取消喜欢名单（平台同步按它跳过）——列表 + 移出（忘记） */
        removed: () => request('/dsh-music/api/library/removed'),
        forgetRemoved: (body) => request('/dsh-music/api/library/removed/forget', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        }),
        taste: (trackId, artist, title) => request('/dsh-music/api/library/taste' + (trackId
          ? '?trackId=' + encodeURIComponent(trackId)
          : '?artist=' + encodeURIComponent(artist || '') + '&title=' + encodeURIComponent(title || ''))),
        preview: (body) => request('/dsh-music/api/library/preview', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        }),
        previewStatus: () => request('/dsh-music/api/library/preview/status'),
        /* 喜欢列表导入（网易云 / QQ 音乐，只读） */
        likedSyncStatus: () => request('/dsh-music/api/liked-sync/status'),
      /* §3.17 在线歌单（只读）：某个平台的歌单列表 / 某张歌单的曲目（每页 100 首） */
      onlinePlaylists: (provider) => request('/dsh-music/api/liked-sync/playlists?provider=' + encodeURIComponent(provider)),
      onlinePlaylistTracks: (provider, id, offset, limit) => request('/dsh-music/api/liked-sync/playlist-tracks?provider=' + encodeURIComponent(provider)
        + '&id=' + encodeURIComponent(id) + '&offset=' + (offset | 0) + '&limit=' + (limit | 0)),
      /* §3.5 模型点歌：长轮询取动作（wait 毫秒内没动作就挂着）、回执。cid 是这一扇窗口的固定标识（广播类动作同一扇只给一次） */
      controlPending: (wait, cid) => request('/dsh-music/api/control/pending?wait=' + (wait | 0) + '&cid=' + encodeURIComponent(cid || '')),
      controlResult: (id, result) => request('/dsh-music/api/control/result', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...result }),
      }),
      /* §3.6 说话 / 朗读时压低音量：主机登记簿现在的状态（窗口刚起来时对齐一次） */
      audioFocusStatus: () => request('/dsh-music/api/audio-focus/status'),
        likedSyncNeteaseQr: () => request('/dsh-music/api/liked-sync/netease/qr', { method: 'POST' }),
        likedSyncNeteaseQrPoll: (key) => request('/dsh-music/api/liked-sync/netease/qr/poll?key=' + encodeURIComponent(key || '')),
        likedSyncQqQr: () => request('/dsh-music/api/liked-sync/qq/qr', { method: 'POST' }),
        likedSyncQqQrPoll: (key) => request('/dsh-music/api/liked-sync/qq/qr/poll?key=' + encodeURIComponent(key || '')),
        likedSyncQqConnect: (cookie) => request('/dsh-music/api/liked-sync/qq/connect', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cookie }),
        }),
        /* 0.8.25 汽水音乐：二维码内容由主机拼（官方 PC 扫码路由 url → 本地画；服务端 PNG 只兜底），轮询语义与网易云同码 */
        likedSyncQishuiQr: () => request('/dsh-music/api/liked-sync/qishui/qr', { method: 'POST' }),
        likedSyncQishuiQrPoll: (key) => request('/dsh-music/api/liked-sync/qishui/qr/poll?key=' + encodeURIComponent(key || '')),
        /* 已有登录态（如从别处拿到的 cookie）直接接入：主机校验 /luna/pc/me 后保存 */
        likedSyncQishuiConnect: (cookie) => request('/dsh-music/api/liked-sync/qishui/connect', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cookie }),
        }),
        likedSyncAction: (provider, action) => request('/dsh-music/api/liked-sync/' + encodeURIComponent(provider) + '/' + encodeURIComponent(action), { method: 'POST' }),
        /* 十九期：Apple Music 收藏 / 歌单（网页书签脚本 · macOS Music.app · 文件导入） */
        appleStatus: () => request('/dsh-music/api/apple-music/status'),
        applePlaylists: () => request('/dsh-music/api/apple-music/playlists'),
        appleSession: (kind, extra) => request('/dsh-music/api/apple-music/session', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ kind: kind || 'all' }, extra || {})),
        }),
        appleSync: (source, extra) => request('/dsh-music/api/apple-music/sync', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ source }, extra || {})),
        }),
        appleAction: (action) => request('/dsh-music/api/apple-music/' + encodeURIComponent(action), { method: 'POST' }),
        /* 0.8.29 取流对齐：向平台要临时播放地址（主机 stream.js；4 分钟地址缓存）。
         * 只查地址不取流——有流 → { ok: true, url, quality, preview, clipStartMs }；平台给不出整首（404）→
         * { ok: false, code: 'NO_STREAM', case, message }（§3.16 第 4 步：case 分地区没有 / 要 VIP / 要登录 / 平台没给，客户端据此出人话）。
         * 主机没带 case 的 404（老主机 / 路由没注册）也当 NO_STREAM：调用方回退到下载 / 入库。 */
        streamInfo: (provider, id, quality) => request('/dsh-music/stream-info?provider=' + encodeURIComponent(provider || '') + '&id=' + encodeURIComponent(id || '') + (quality ? '&quality=' + encodeURIComponent(quality) : '')).catch((err) => {
          if (err && err.status === 404) return err.body && err.body.code === 'NO_STREAM' ? err.body : { ok: false, code: 'NO_STREAM', case: 'no-audio' };
          throw err;
        }),
        /* §3.16 在线歌直接播：喜欢条目没有平台 id 时，主机按歌手 + 歌名到平台搜出播放 id */
        playSource: (key) => request('/dsh-music/api/library/play-source', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }),
        }),
        /* 三十四期 在线歌整首替换：原平台只给试听 / 要会员 / 地区没有时，主机到别的平台按歌名 + 时长
         * 找同名整首（bundle/host/stream-find.js）。skip = 已经问过、不要再问的「平台:id」。
         * 回 { ok: true, provider, id, title, artist, durationMs, quality } 或
         * { ok: false, reason: 'no-match' | 'all-restricted' | 'no-source' | 'unsupported', searched, cases }。 */
        streamFind: (q) => {
          const Q = q || {};
          let qs = 'title=' + encodeURIComponent(Q.title || '') + '&artist=' + encodeURIComponent(Q.artist || '');
          if (Number(Q.durationMs) > 0) qs += '&durationMs=' + Math.round(Number(Q.durationMs));
          if (Array.isArray(Q.skip) && Q.skip.length) qs += '&skip=' + encodeURIComponent(Q.skip.join(','));
          return request('/dsh-music/stream-find?' + qs);
        },
        agentSnapshot: (ref, signal) => request('/dsh-music/api/agent-snapshot?ref=' + encodeURIComponent(ref || 'now'), signal ? { signal } : undefined),
      };
    }

