# 借鉴清单：dsh-music ← dsh-music-panel

> 对照对象：[Aliboder/dsh-music-panel](https://github.com/Aliboder/dsh-music-panel)（v0.50.8，本地已克隆到 `dsh-music-panel/`）。
> 定位差异：panel 是在线多平台播放器（网易云/QQ/酷狗/波点/汽水/Navidrome + 流媒体），本项目是本地曲库 + 反茧房推荐 + 下载入库（PRD 非目标：在线流媒体、账号体系）。
> 所以借鉴的是**工程做法**，不是功能照搬。按价值排序。

## 一、架构层面（最值得做）

### 1. 统一来源适配层 + 能力表 ⭐ 最推荐 — ✅ 已落地（最小版）

> 落地形态：`bundle/host/providers/index.js` 的 `SPECS` 注册表（id/label/caps/verifyDetail 映射），
> `createProviders()` 建实例；`liked-sync` 与 `platform-verify` 都经注册表调用，不再按平台名分支；
> 加平台 = 加一份 spec。YAGNI：能力表只声明已接线的动作（qr/cookie、likedTracks、account、verifyDetail、search、newReleases），不照搬 panel 的 34 项。

**panel 怎么做**：
- `dsh-music-panel/src/host/providers/sources/index.js`：每个平台一张 `capabilities` 表（search / playback / lyrics / loginQr / vip / userCloud…），注册进 `registry`。
- `dsh-music-panel/src/host/providers/sources/adapter.js` 的 `createOnlineAdapter(spec)`：把平台包成统一接口（search / playlistSongs / stream / lyric / loginStart / vip…），调用前用能力门（`allowedBy`）校验，不支持的方法抛 `unavailable`。
- 结果：路由层**没有一处 `if (provider === 'netease')`**；加新平台 = 一个 spec + 一个协议模块。

**本项目现状**：`bundle/host/providers/` 里 netease.js / qqmusic.js / qishui.js / apple-music-native.js 各自为政，接口形状不统一（返回字段、错误形态、登录态结构都不同），加平台要动多处。

**建议**：
1. 先给现有 provider 定一个统一 DTO（曲目行、歌单行、登录态、错误），参考 `dsh-music-panel/src/host/providers/facade/helpers.js` 的 `shape()`——「不管哪个平台产出的行，字段形状一致」。
2. 再加能力声明（哪怕只是 `canWrite: false` 这种只读标记，本项目 provider 全是只读导入，正好用得上）。
3. 路由层按能力分发，不再按平台名分支。

### 2. 失败隔离原则

**panel 怎么做**：providers/README.md 明说 "Failures must stay inside the online view and never affect the local library."——平台接口挂了只在线内视图报错，本地曲库照常。

**本项目现状**：多渠道歌词（本地 .lrc → 内嵌 → LRCLIB → 网易云 → QQ）已是这个思路；但歌手卡片 / 新歌推荐 / 核实层失败时对曲库主视图的影响没有显式约束。

**建议**：把「任何在线源失败不阻塞本地曲库视图」写成一条红线，进 CONSTRAINTS.md 或代码评审清单。

### 3. 平台协议「移植」优先于「手写」

**panel 的教训**：它原来手写了 NetEase/QQ 的签名、扫码、取流协议，后来全部退役，换成原样移植 Folia 的 source bundle（README："the ported sources answered every call"，bundle 头部注释 "mirrored verbatim"）。

**本项目现状**：`netease.js` 的 weapi 双重 AES + 原始 RSA 签名、`qishui-signer.js`（537 行签名器）都是「平台私有协议易碎品」——平台一改接口就要救火。

**建议**：暂不行动（现有实现够用且零依赖），但下次扩平台或救火成本超过阈值时，考虑整搬成熟上游 API 包，而不是继续手写签名。

## 二、数据与体验层面

### 4. AMLL 逐字歌词库 ⭐ 一行配置级增强 — ✅ 已落地

> `bundle/host/metadata/amll.js`：按平台 id（netease/qq）查 api.amll.dev 取歌词并转成本项目 `{lines,synced,source}` 形状，
> 接在平台渠道都 miss 之后（弱命中跨渠道兜底也用它）。测试在 scripts/lyrics-pipeline-test.mjs。

**panel 怎么做**：`src/host/services/lyrics/amll.js` 接 `https://api.amll.dev`，按网易云/QQ 歌曲 id 存 TTML 逐字歌词——「是歌词源，但不是平台」，自带 TTML 解析（`parseTtmlTime`）。

**本项目现状**：歌词管线五渠道（本地 .lrc → 内嵌 → LRCLIB → 网易云 → QQ → 联网缓存），无逐字歌词。

**建议**：在 LRCLIB 之后、网易云之前插一环 AMLL 查询（中文歌命中率有帮助）；解析器可参考 amll.js 现成实现。

### 5. 封面/音频 Host 代理 + 分级缓存

**panel 怎么做**：media-cache、stream-cache、cover 代理路由（Navidrome 封面因 token 鉴权必须走代理）；封面 `cache-control: private, max-age=86400`。

**本项目现状**：`bundle/host/storage.js` 有 coversDir 缓存（id+mtime 命名失效）、双层缓存（客户端会话 + Host 持久）、试听缓存进度行。

**建议**：试听音频缓存学 stream-cache 做键控失效与容量上限管理（现在主要是进度反馈，缺淘汰策略的话补上）。

### 6. 质量阶梯与降级

**panel 怎么做**：`ONLINE_QUALITY_LADDER = ['standard','high','lossless','hires']` 逐级降级 + MIME 嗅探（`sniffAudioMime`）+ ReplayGain 头透传（`replayGainHeaders`）。

**本项目现状**：只播本地文件；下载线固定 YT Music ~128k AAC。

**建议**：将来若做「先试听后下载」或下载多档音质，这套阶梯 + 嗅探逻辑直接搬（`dsh-music-panel/src/host/http/routes/online/stream.js`）。

> **✅ 已落地（0.8.29 取流对齐，2026-12-09）**：`bundle/host/stream.js`（createStreamService + registerStreamRoutes + createStreamUrlCache）照搬 panel 的 `stream.js` / `stream-cache.js` 骨架——GET `/dsh-music/stream-info`（查地址）+ GET|HEAD `/dsh-music/stream`（宿主代理透传音频：UA/Referer/Range、MIME 嗅探 `sniffAudioMime`、`bytes=0-` 改写 206、上游不支持 Range 时宿主切片、416 透传、CDN 失败丢缓存 502）。三平台 provider 各加 `stream(cookie,id,quality)`：netease `/api/song/url/v1`（mapQuality + preview 判定）、qq `music.pf_song_detail` 降档 + preview 兜底、qishui `seo_track` 的 `track_player` 解析（bitrate 降序 + audition 试听课）。播放地址缓存 4 分钟（照 panel stream-cache）。客户端（`bundle/client/index.js`）：`createWarmService.streamFirst(item)`——有平台导入 id 的条目先问平台要临时地址直接开播（不下载、不占试听管线），平台无流 → 回退既有下载/试听流程（**用户要的回退语义**）；playSong / playList / playOne / playLiked 四个入口都接。测试 `scripts/stream-test.mjs`（28 项全过）+ client-render-smoke 844/844。

### 9. 多窗口主从 — ✅ 已落地（只借思路，代码自写）

**panel 怎么做**：`navigator.locks`（`ifAvailable` 抢锁）+ localStorage 租约（7 秒过期、2 秒心跳）选主；非主窗口 `play()` 直接 return（从窗口点了播放没反应）；`A_other/docs/踩坑记录.md` §90 记过「消费者必须与领导者一致」。

**本项目做法**：只借「同一时刻只有一扇窗口出声」这个目标，写法更省事——只包一层 `audio.play()` / `audio.pause()`：第一次播放才去拿 Web Locks 的 `dsh-music.player` 锁（窗口一关浏览器自动放锁，不用租约和心跳）；别的窗口要播时用 BroadcastChannel 喊一声「让一让」，主窗口停手放锁，所以**在哪扇点了播放，最后就是哪扇出声**；等锁期间被暂停 / 停止的播放请求，拿到锁也不再播；缺 Web Locks 或 BroadcastChannel（老内核、非安全上下文）就不仲裁，跟以前一样各播各的。

**注意**：panel 是 AGPL，这一条只对齐思路，没有抄代码。冒烟覆盖见 `scripts/client-render-smoke.mjs` 的「5z5) 多窗口主从」。

### 10. 回收站 — ✅ 已落地（只借思路，代码自写）

**panel 怎么做**：`src/host/services/media/trash.js` 的 `createTrash({ dir, getRoots })`——删本地文件不 `unlink`，先 `rename` 进数据目录下的回收站，每个文件配一个 `.info.json` sidecar 记原绝对路径；`restore(id)` 先确认原路径还在曲库根目录内（根外 403），原位置被占就落成 `文件名 (restored)`、`(restored 2)`。只有 `moveIn / list / restore` 三个方法，没有「彻底删除」。

**本项目做法**：`bundle/host/trash.js` 照这个形状写（sidecar、根目录校验、`(restored)` 另存都对齐），补了三处：① `purge(id)`（彻底删除，路由必须带 `confirm:true`，客户端二次确认后才带）；② 跨盘兜底——`rename` 遇到 EXDEV / EPERM / EACCES / ENOTSUP 改成「先复制、成功后再删原文件」，sidecar 写失败就把文件搬回原处再报错，**任何一步失败都不丢文件**；③ 文件名取回——回收站里的文件叫 `<时间36进制>-<随机6位>-<原文件名>`，列表不用读 sidecar 就能显示原名。接线：`manage.remove()` 有 trash 就挪、没有就退回 `unlink`（老行为）；三条路由 `GET /dsh-music/api/library/trash`、`POST …/trash/restore {id}`、`POST …/trash/purge {id, confirm}`；设置页「音乐库」区块多一个「回收站」入口（首启不显示），弹窗里每行「还原 / 彻底删除」，没记原位置的行只能彻底删除。**不自动清理**，什么时候腾空间由用户决定。

**注意**：panel 是 AGPL，这一条只对齐思路，没有抄代码。单测 `tests/trash.test.mjs`（10 组，含 id 防线 / 根外 403 / 挪不动不重扫），冒烟见 `scripts/client-render-smoke.mjs` 的「5ac) 回收站」段。

## 三、UI 层面（可选，按需）

### 7. Folia 歌词舞台与封面取色

**panel 怎么做**：17 种歌词样式、封面取色（monet）主题、动态背景；移植源在 `dsh-music-panel/folia/src/`（components/visualizer、render/folia）。

**本项目现状**：播放栏歌词三行显示（上一句/当前句/下一句），无沉浸视图。

**建议**：做「正在播放」沉浸视图时再移植；模式同样是 verbatim 移植 + 宿主适配层。

### 8. 听歌排行

**panel 怎么做**：`listeningRank(range)` + `reportPlayback` 播放上报。

**本项目现状**：history.jsonl 已记录完整度/跳过，是推荐画像输入。

**建议**：加一个「听歌排行」视图，成本低，且排行数据可反哺多样性度量（reco/diversity.js）。

## 四、不建议借的

| 项 | 原因 |
|---|---|
| 在线队列混源 | 本项目非目标；本地曲库 + 下载入库模型更简单 |
| Navidrome / Subsonic | 自建服务器场景，本项目没有 |
| 网易云 worker 线程内嵌 API | 为解决 API 包主进程加载问题；本项目零依赖写法反而更轻 |
| 能力表全量照搬 | 本项目 provider 全只读，先借形状，能力位按需声明 |

## 参考文件索引

| 借鉴点 | panel 侧文件 |
|---|---|
| 统一适配 + 能力表 | `dsh-music-panel/src/host/providers/sources/index.js`、`adapter.js`、`src/host/services/core/contract.js` |
| 统一 DTO | `dsh-music-panel/src/host/providers/facade/helpers.js`（`shape()`）、`src/client/services/api/online-shape.js` |
| 失败隔离 | `dsh-music-panel/src/host/providers/README.md` |
| AMLL 歌词 | `dsh-music-panel/src/host/services/lyrics/amll.js` |
| 缓存/流 | `dsh-music-panel/src/host/http/routes/online/stream.js`、`src/host/services/media/cache-writer.js` |
| 歌词舞台 | `dsh-music-panel/folia/src/components/visualizer/`、`src/client/render/folia/` |
| 登录状态机 | `dsh-music-panel/src/host/providers/login/folia-session.js`（扫码轮询/TTL/取消，可对照本项目 qqlogin.js / qishui 扫码） |
| 多窗口主从（只借思路） | `dsh-music-panel/src/client/services/player/engine/leader.js`、`src/client/app/plugin.js`、`A_other/docs/踩坑记录.md` §90 |
| 回收站（只借思路） | `dsh-music-panel/src/host/services/media/trash.js`（sidecar 记原位置 / `(restored)` 另存） |
