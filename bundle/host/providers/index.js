/**
 * 只读平台注册表：一个平台 = 一份 spec（身份 + 协议模块映射），调用方按能力取实例，不再 `if (provider === 'x')`。
 *
 * 能力表只声明本文件真正接线的动作（借鉴 dsh-music-panel 的能力门，但只留本项目用得上的）：
 *   - qr / cookie：登录方式。QR 协议两家共用 `{ code: 803, cookie }`，QQ 的 qrsig 等私有状态由 liked-sync 持有。
 *   - likedTracks(account)：拉「喜欢 / 我收藏的」→ `{ playlist?, dir?, tracks, unavailable? }`，tracks 统一 `{ platformId, title, artist, album, durationMs }`。
 *   - account(cookie)：登录态校验 → `{ uid, nickname }`（网易云 / 汽水原生；QQ 用 probe 映射）。
 *   - verifyDetail(id)：公开歌曲页详情（不带登录态）→ `{ title, artist, album, durationMs }`（平台核实层用）。
 *   - search(keyword)：公开搜索（网易云、QQ 有；汽水没有）。
 *   - newReleases()：新歌榜（仅网易云有）。
 *   - stream(account, quality)：播放地址（0.8.29 取流）→ `{ url, quality, preview, replayGain?, clipStartMs? }` 或 null。
 *   - userPlaylists(account)：我的歌单（清单 §3.17）→ `[{ id, name, coverUrl, trackCount, kind, creator, specialType }]`，
 *     kind ∈ own 我建的 / collect 收藏别人的；caps.playlistKinds 说明这家有哪几组。
 *   - playlistTracks(account, id, { offset, limit })：歌单一页 → `{ playlist, tracks, offset, more }`。
 *   - dailySongs(account, opts)：平台每日推荐歌曲（登录态）→ `[{ platformId, title, artist, album, durationMs, coverUrl, reason }]`。
 *   - recommendedPlaylists(account, opts)：平台推荐歌单（登录态）→ `[{ id, name, coverUrl, trackCount, playCount, reason, creator }]`。
 * 加平台 = 在这里加一份 spec；liked-sync / 平台核实层 / 取流 / 平台推荐按能力调用，不用改。
 */
import { createNetease } from './netease.js'
import { createQQMusic } from './qqmusic.js'
import { createQQLogin } from './qqlogin.js'
import { createQishui } from './qishui.js'

export const SPECS = [
  {
    id: 'netease',
    label: '网易云音乐',
    caps: { qr: true, likedTracks: true, account: true, verifyDetail: true, search: true, newReleases: true, stream: true, userPlaylists: true, playlistKinds: ['own', 'collect'], dailySongs: true, recommendedPlaylists: true },
    create: ({ logger } = {}) => createNetease({ logger }),
    account: (p, cookie) => p.account(cookie),
    likedTracks: (p, account) => p.likedTracks(account.cookie, account.uid),
    /* 播放地址（0.8.29 取流）：{ url, quality, preview, replayGain? } 或 null */
    stream: (p, account, quality) => p.stream(account.cookie, account.platformId, quality),
    /* 我的歌单（清单 §3.17）→ [{ id, name, coverUrl, trackCount, kind, creator, specialType }] */
    userPlaylists: (p, account) => p.userPlaylists(account.cookie, account.uid),
    /* 歌单一页 → { playlist:{ id, name, coverUrl, trackCount }, tracks, offset, more } */
    playlistTracks: (p, account, id, page) => p.playlistTracks(account.cookie, id, page),
    dailySongs: (p, account, opts) => p.dailySongs(account.cookie, opts),
    recommendedPlaylists: (p, account, opts) => p.recommendedPlaylists(account.cookie, opts),
    verifyDetail: (p, id) => p.songDetails(undefined, [id]).then((map) => {
      const s = map.get(String(id))
      return s && {
        title: String(s.name || ''),
        artist: (Array.isArray(s.ar) ? s.ar : []).map((a) => a && a.name).filter(Boolean).join(' / '),
        album: (s.al && s.al.name) || null,
        durationMs: s.dt ? Number(s.dt) : null,
      }
    }),
  },
  {
    id: 'qq',
    label: 'QQ 音乐',
    caps: { cookie: true, likedTracks: true, account: true, verifyDetail: true, search: true, stream: true, userPlaylists: true, playlistKinds: ['own'], dailySongs: true, recommendedPlaylists: true },
    create: () => createQQMusic({}),
    /* QQ 的登录态就是 Cookie 本体：probe 既校验也探测「我喜欢」歌单 */
    /* 第三参是落盘账号对象：有 account 方法的平台（fake/未来平台）直接用它刷新，没有才走 probe */
    account: (p, cookie, account) => (p.account ? p.account(cookie) : p.probe(cookie).then((r) => ({ uid: r.uin, nickname: r.nickname }))),
    likedTracks: (p, account) => p.likedTracks(account.cookie),
    /* 播放地址（0.8.29 取流）：{ url, quality, preview } 或 null */
    stream: (p, account, quality) => p.stream(account.cookie, account.platformId, quality),
    userPlaylists: (p, account) => p.userPlaylists(account.cookie),
    playlistTracks: (p, account, id, page) => p.playlistTracks(account.cookie, id, page),
    dailySongs: (p, account, opts) => p.dailySongs(account.cookie, opts),
    recommendedPlaylists: (p, account, opts) => p.recommendedPlaylists(account.cookie, opts),
    verifyDetail: (p, id) => p.songDetails([id]).then((map) => {
      const s = map.get(String(id))
      return s && {
        title: String(s.name || ''),
        artist: (Array.isArray(s.singer) ? s.singer : []).map((a) => a && a.name).filter(Boolean).join(' / '),
        album: (s.album && (s.album.name || s.album.title)) || s.albumname || null,
        durationMs: s.interval ? Number(s.interval) * 1000 : null,
      }
    }),
  },
  {
    id: 'qishui',
    label: '汽水音乐',
    caps: { qr: true, likedTracks: true, account: true, verifyDetail: true, stream: true, userPlaylists: true, playlistKinds: ['own'], dailySongs: true, recommendedPlaylists: false },
    /* 签名器由 main.js 注入（本机 Chrome + 官方 bdms.js）；没有就退回未签名直连 */
    create: ({ signer, logger }) => createQishui({ signer, logger }),
    account: (p, cookie) => p.account(cookie),
    likedTracks: (p, account) => p.likedTracks(account.cookie, account.uid),
    /* 播放地址（0.8.29 取流）：seo_track 的 track_player → { url, quality, preview, clipStartMs? } 或 null */
    stream: (p, account, quality) => p.stream(account.cookie, account.platformId, quality),
    userPlaylists: (p, account) => p.userPlaylists(account.cookie),
    playlistTracks: (p, account, id, page) => p.playlistTracks(account.cookie, id, page),
    dailySongs: (p, account, opts) => p.dailySongs(account.cookie, opts),
    verifyDetail: (p, id) => p.songDetails([id]).then((map) => {
      const s = map.get(String(id))
      return s && {
        title: String(s.name || ''),
        artist: (Array.isArray(s.artists) ? s.artists : []).filter(Boolean).join(' / '),
        album: s.album || null,
        durationMs: Number.isFinite(s.durationMs) ? Number(s.durationMs) : null,
      }
    }),
  },
]

/** id → spec（含 label） */
export const PROVIDERS = Object.fromEntries(SPECS.map((s) => [s.id, s]))

/** 组装全部平台实例。likedSync 关掉时也建（平台核实层 / 新歌榜仍需要）。
 *  QQ 扫码登录器与签名器是跨平台依赖，单独返回。 */
export function createProviders({ signer, logger } = {}) {
  const instances = {}
  for (const spec of SPECS) instances[spec.id] = spec.create({ signer, logger })
  return { instances, qqlogin: createQQLogin({}) }
}
