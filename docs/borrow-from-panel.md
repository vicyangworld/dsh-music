# 借鉴清单：dsh-music ← dsh-music-panel

> 对照对象：[Aliboder/dsh-music-panel](https://github.com/Aliboder/dsh-music-panel)（本地克隆停在 v0.50.8；上游 2026-12-10 已到 0.50.9）。
> 定位差异：panel 是在线多平台播放器（网易云/QQ/酷狗/波点/汽水/Navidrome + 流媒体），本项目是本地曲库 + 反茧房推荐 + 下载入库（PRD 非目标：在线流媒体、账号体系）。
> 所以借鉴的是**工程做法**，不是功能照搬。按价值排序。
>
> **2026-12-10 更新**：本文是按「几条大思路」写的早期清单。逐模块对照上游 0.50.9 的完整版在 [dsh-music-panel-借鉴清单.md](dsh-music-panel-借鉴清单.md)——23 条按先后排好、每条带本项目现状的行号、成本、风险和验收；本文只保留已落地项的记录。
> **许可证**：panel 自 0.36.0 起是 AGPL-3.0-only（因为它移植了同许可证的 Folia），本项目是 MIT——**不能把 panel 现在的代码搬进来**，只能对齐思路、行为规格和常数；代码要自己写。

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

**许可证提醒**：panel 现在的平台协议是从 Folia 原样移植的（AGPL-3.0-only），本项目不能照搬；只有 panel 0.36.0 之前的版本是 MIT（那时还是手写协议）。

## 二、数据与体验层面

### 4. AMLL 逐字歌词库 ⭐ 一行配置级增强 — ✅ 已落地

> `bundle/host/metadata/amll.js`：按平台 id（netease/qq）查 api.amll.dev 取歌词并转成本项目 `{lines,synced,source}` 形状，
> 接在平台渠道都 miss 之后（弱命中跨渠道兜底也用它）。测试在 scripts/lyrics-pipeline-test.mjs。2026-12-11 起解析保留词级时间（`words`），见第 32 条。

**panel 怎么做**：`src/host/services/lyrics/amll.js` 接 `https://api.amll.dev`，按网易云/QQ 歌曲 id 存 TTML 逐字歌词——「是歌词源，但不是平台」，自带 TTML 解析（`parseTtmlTime`）。

**本项目现状**：歌词管线五渠道（本地 .lrc → 内嵌 → LRCLIB → 网易云 → QQ → 联网缓存），无逐字歌词。（这一条是落地前写的；逐字高亮落地后的状态见第 32 条。）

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

### 11. 响度均衡（音量平衡）— ✅ 已落地（只借思路，代码自写）

**panel 怎么做**：`effects/volume-balance.js`（ReplayGain 的 `auto` 模式）——目标 −14、最多抬 6 dB、抬升不越过 −1.5 dB 峰值线。补偿从哪来按次序挑：`file`（`effects/loudness/analyze.js` 用 `OfflineAudioContext` 把整首歌解码一遍，22.05 kHz、K 加权 + 门限响度，`loudness/math.js`，ITU-R BS.1770 / EBU R128；按「曲目 + 体积」缓存在 localStorage `music.loudness.v1`，上限 1200 条）→ `played`（`effects/balance-meter.js` 在线上量：接在补偿增益**之前**，听到的是歌、不是补过的；同样 K 加权 + 400 毫秒分块门限，放够 10 秒才算一次读数，存 `music.balance.v1`）→ 曲目自带的 ReplayGain 标签；都拿不到才用「估计」（开头几秒 / 平台 / 实时 / 最近 20 次的中位数，默认 −5 dB），**估计只压不抬**。动不动、怎么 ramp 由 Folia 引擎裁决（`MPAudio.chooseBalance / planBalanceMove`，`src/audio/entry.ts`）：出声前先设好，播放中最多动一次（头 10 秒内 2 秒滑到位；30 秒前、压 3 dB 以上才再动、5 秒滑）。

**本项目做法**：只做线上那一条（不用先把整首歌下完解码）。`bundle/client/index.js` 的响度均衡：`<audio>` → `AnalyserNode`（量）→ `GainNode`（补）→ 出口，量在补之前；400 毫秒分块、绝对门 −70 dBFS + 相对门（比过门的平均再低 10 dB），没做 K 加权（省一个滤波器组；代价是低频特别重的歌会被量得比人耳感觉的更响一点、多压一些）；水位 −14 dBFS，压最多 8 dB、抬最多 6 dB 且不越过 −1.5 dBFS 峰值线。「头一遍听的歌只压不抬」和 panel「估计只压不抬」是同一个判断。不一样的三处：① 不读 ReplayGain 标签、也不做「最近 20 次的中位数」兜底——没量过的歌就是 0；② 记录「量够 10 秒才存、每 5 秒音频再存一回」，现场量到的和记录差超过 3 dB 时在原补偿 ±3 dB 内修正；③ panel 在网页里同源播放、不用管跨源——本项目桌面版音频在 127.0.0.1、页面在 `dsh-app://`，多了「探一次 CORS → 带 `crossorigin` 装 → 出问题换干净元素接着放」这一整套逃生（`loudCrossOriginFor / probeMediaCors / revertCors / escape`），panel 没有对应代码。

**注意**：panel 是 AGPL，这一条只对齐思路与几个常数，没有抄代码。冒烟见 `scripts/client-render-smoke.mjs` 的「5z6) 响度均衡」段。

### 12. 在线歌直接播、不下载 + 各平台收藏的歌单 — ✅ 都已落地（2026-12-10；第 4 步 `a734b1a`，歌单 `01325dd`）

> 2026-12-10 点名加的两条。现状、做法、验收写在 [dsh-music-panel-借鉴清单.md](dsh-music-panel-借鉴清单.md) §3.16 和 §3.17，这里只留一句。

- **在线歌直接播**：✅ 落地（存档点 `4f8effc`）。`playLiked` 改序——无本地音频的喜欢行先 `warm.streamFirst` 问平台要流（主机 `POST /library/play-source` 搜出平台 id 并写回 `sources` → `GET /stream-info` 拿 30s 试听地址），拿到就开播 `preview:` 轨（`preview:true`、`clipStartMs`），播放栏歌名旁挂「试听」小标，到点（30s 或 `clipStartMs+30s`）自动切下一首；平台无流才回既有 match/download 流程（`playLikedFallback`），入库入口（行尾「入库」、页头「入库 N 首」、♥）不动。主机侧 `platform-verify.js` 加 `findSource`（有 id 直用、无 id 搜索并写回）、`likes.js` 加 `playSource` + `POST /library/play-source` 路由、`stream.js` 透传 `clipStartMs`。测试：client-render-smoke +9 断言（970/970）、import-smoke 41/41。第 4 步（`a734b1a`）：主机 `stream.js` 上游 403 / 404 / 408 / 429 / 5xx 或传到一半断了 → 带位置重签（带 Range 只换地址不换音质，整首请求第二次重签降一档，一条响应最多 2 次）；网易云 / QQ 拿不到地址时回原因（`region-restricted` / `need-vip` / `need-login` / `no-audio`）；客户端 `streamWhyText` 把原因翻成人话，播放栏报错、推荐页回退预热的行与提示、「我喜欢」页回退入库 / 放不了的提示都接上。测试：`tests/stream-providers.test.mjs` 15 条、stream-test 67 条、client-render-smoke +19（1033/1033）。
- **收藏的歌单**：✅ 落地（存档点 `01325dd`）。只借 panel 的三条只读接口形状（列歌单 / 某平台挂了只坏它那一组 / 一页 100 首滚动加载）和 `kind: 'own' | 'collect'` 的分法，代码自写。主机 `bundle/host/online-playlists.js` + 能力位 `caps.userPlaylists` / `caps.playlistKinds`，两条路由挂在 `/dsh-music/api/liked-sync/` 下（和喜欢导入同一套登录态）；网易云两组，QQ 和汽水实测只读得到自建的一组。客户端「我喜欢」页的「在线歌单」一块 + 歌单详情，取流直接播、不入库。测试：`tests/online-playlists.test.mjs` 17 项、client-render-smoke +42（1207/1207）。没借的：把听歌排行当歌单插在最前面（本项目已有「听歌排行」）。

### 13. 播放失败策略（延迟跳曲、连续失败停住、文案说人话）— ✅ 已落地（2026-12-10，尾巴已补 `c897429`）

> 借鉴清单 §3.1。现状、做法、验收写在 [dsh-music-panel-借鉴清单.md](dsh-music-panel-借鉴清单.md) §3.1，这里只留落地形态。

- ✅ 落地（存档点 `8d6ac06`）。`bundle/client/index.js` `createPlayer` 内：`failPlayback` 收口所有「放不出来」（元素 error、play() 拒绝），`failCase` 按音源分类（`/dsh-music/stream` → platform、本地 → missing、无 track → other），四类各一句人话（`audioFailMissing/Platform/Network/Unsupported`，旧 `audioError` 一句「文件可能已移动或损坏」删除）；`afterFailure` 纯函数裁决 hold/skip（`SKIP_DELAY_MS=3000`、`MAX_CONSECUTIVE_SKIPS=2`，与 Folia 常量一致），skip 挂 3 秒定时器后 `advance(true)`；手动播/停 `clearSkip()` 作废挂起的跳并归零 streak；诊断 `playback.failed` 带 `{case, detail, track}`。设置→播放加「放不出来时自动跳下一首」开关（默认开，`autoSkip` 偏好落盘，与响度均衡同形态 wchip）。测试：client-render-smoke +9（978/978）。落地中修掉一个真 bug：判据 `streak+1>=2` 让第一次失败就 hold，应为 `streak>=2`。
- **尾巴**（`c897429`）：判类不再只看音源路径——元素报错后先对音源探一次（`Range: bytes=0-1`，600ms 超时），`classifyFailure` 按 HTTP 状态 + `mediaCode` 定性；「文件不在了」的错误行里多一颗「重新扫描」钮（`PlayError` 原子，四处共用）；自动播放被拦单独一句；连续失败计数在真放出来时归零，单曲循环也照跳。client-render-smoke §3.1 段重写，978 → 1007。

### 16. 睡眠定时器 — ✅ 已落地（2026-12-10，`e03b8d8`）

> 借鉴清单 §3.3。只借两个思路（截止时间戳进偏好、从 `apply()` 根上启动），代码自写。

`bundle/client/index.js` `createPlayer` 内：`setSleep(分钟)` / `setSleepAfter` / `clearSleep` / `cycleSleep`，状态 `sleepAt`（截止时间戳）、`sleepMinutes`、`sleepAfter`、`sleepLeftMs`，都写 `dsh-music.prefs`；到点 `audio.pause()`，「播完这首停」在 `advance(true)` 里生效。界面：播放栏 `SleepButton`（轮换键）+ 歌名旁小标，迷你条 ··· 里 `SleepMenuItems` 一组五项。测试：client-render-smoke §3.3 段（1033 → 1061）。同一次提交修了冒烟 `check()` 把字符串当 PASS 的问题。

### 17. 队列三件套（下一首播放 / 移到末尾 / 从队列移除）— ✅ 已落地（2026-12-10，`eab702f`）

> 借鉴清单 §3.4。只借思路：`removeQueueAt(at)` 的「移除正在放的 = 接着放它后面那首、`min(at, len-1)` 夹住下标」，代码自写。

`bundle/client/index.js` `createPlayer` 内：纯运算 `queueInsertAfter / queueMove / queueRemove`，动作 `playNext` / `playQueueNext` / `moveInQueue` / `removeFromQueue`。「下一首播放」挂 `upNext`（只认排在当前歌后面的），`advance(true)` 与 `skipFailed()` 都先放它。界面：`TrackRow` 加 `queueCtl` / `onPlayNext` 两个 props，队列页签行三颗钮、曲库 / 搜索 / 歌单详情行一颗钮。测试：client-render-smoke §3.4 段（1061 → 1099）。

### 18. 重启续播（重开之后回到上次：队列 + 位置）— ✅ 已落地（2026-12-10，`6022847`）

> 借鉴清单 §3.2。只借思路：panel 的 `session/persist.js`「存截止状态而不是剩余量、启动恢复不自动出声、本地曲目要在库列表里对得上才恢复、在线曲目靠行内字段重建」；主机侧 `playback.json` 的 `MAX_QUEUE=500` + `.bak` 备份。代码自写。

`bundle/host/playback.js`：`playback.json` 从「只有 id 列表」扩成「队列整份 `queueFull` + 当前下标 `queueIndex`」，库里的记 id、没入库的条目存行内字段，超过 500 条只带当前这首往后的 500 条；校验、原子写、`.bak`。客户端 `createPlayer`：`restoreSession()` 窗口一开读回（不出声、不写主机），播放栏 / 迷你条小标「上次听到 ××:××」+ 播放键「继续播放」；位置心跳只报位置，选歌 / 跳歌才报整份。`GET /dsh-music/api/playback` 顺带把存档给回来。测试：`tests/playback-session.test.mjs`、client-render-smoke §3.2 段。

### 19. 曲库文件夹有变化时自动重扫 — ✅ 已落地（2026-12-10，`1be876e`）

> 借鉴清单 §3.11。只借思路：`media/watch.js`「盯着曲库根、防抖 + 限速、扫完推一次变更」；常量照它的来（防抖 2 秒、最小间隔 10 秒）。代码自写。

主机三件：`bundle/host/library-watch.js`（递归 `fs.watch` + 防抖门）、`events.js`（SSE 集线器，`GET /dsh-music/api/events`，25 秒心跳、最多 8 个连接）、`settings.js`（主机侧设置 `~/.dsh/dsh-music/settings.json`，目前只有 `autoRescan`，默认开）。另加 `GET /dsh-music/api/library/version`（只回 `{ scannedAt, count }`）。客户端 `createLibrary` 多一个 `watch()`：fetch 流式读事件流，连不上 / 不放流自动退回每 20 秒问版本，断了退避重连；设置 → 音乐库里一组开关。测试：`tests/library-watch.test.mjs`、client-render-smoke §3.11 段。

### 20. 模型点歌工具（`music_control`）— ✅ 已落地（2026-12-10，`6ac2fcc`）

> 借鉴清单 §3.5。只借思路：工具名、四个动作（play / pause / next / previous）、「工具跑在主机、播放发生在浏览器，所以主机只往队列里塞动作」「消费者必须比面板活得久」这几条，以及描述里那句「播放失败先用 music_diagnostics 看日志，不要凭现象猜」。代码自写，回执的结局分类比对方细（多了「选好了却没出声」「没有应用窗口在跑」）。

`bundle/host/control.js`：内存队列 + 两条路由（`pending` 长轮询、`result` 回执）+ 工具本体（主机自己用 `search.js` 找歌，排成「第一首 + 后面跟着匹配到的」，找不到带最接近的几首）。客户端 `createControlRunner`：长轮询取动作、执行、回执；播放类结论看播放器的 `soundSeq`（真的出过声才算成功），被浏览器拦了回「需要点一下」。测试：`tests/control.test.mjs`、client-render-smoke §3.5 段。

### 21. 说话 / 朗读时压低音量（audio-focus）— ✅ 已落地（2026-12-10，`fcd7991`）

> 借鉴清单 §3.6。只借思路：路由名、窗口 API 名（`window.__dshMusicAudioFocus` 的 begin / end / status）、参数形状（`{ reason, level, fadeMs, ttlMs }`）和三个常数（30% / 300 毫秒 / 60 秒），写给 panel 的朗读 / 语音插件两边通用；「每个理由带有效期，调用方崩了也不会把播放器一直压着」「duck 增益和响度均衡增益要并联」这两条也照做。代码自写，比对方多一层：除了同窗口 API，主机那头还有一张登记簿，别的插件走 HTTP、经点歌队列广播到每一扇窗口。Windows 麦克风占用监视没借（没有跨平台的零依赖办法）。

`bundle/host/audio-focus.js`：登记簿（同时几份取压得最狠的；每份带有效期）+ 三条路由（`duck` 开始 / 结束、`status`、`config`）。客户端在 `createPlayer` 里：本窗口那一层和主机那一层各管各的，生效倍率取两层里更低的，乘在元素音量上（和响度均衡在音频图里加的增益相乘，互不覆盖）；按那一份的 `fadeMs` 渐变、到期自动淡回来。测试：`tests/audio-focus.test.mjs`、client-render-smoke §3.6 段。

### 22. 输入框上方的歌词条（§3.7 第 5 步）— ✅ 已落地（2026-12-10，`0ff8e3b`）

> 借鉴清单 §3.7 第 5 步。只借思路：槽位（`conversation.input.dock`）、一行里的三样东西（音符 + EQ + 当前句）、「前奏先亮首句」「没词兜底歌名」「强调色跟着封面走、取不到用品牌色」「单独开关、默认不开」。代码自写。panel 那边默认开、还带翻译开关——本项目的歌词模型没有翻译，没借；默认关是因为它占输入框的高度（清单里写明「最容易招人烦」）。

`bundle/client/index.js`：`conversation.input.dock` 挂 `dsh-music.composer-lyrics`（order 30，排在待发队列之下）。整行一颗按钮，当前行算法和播放栏同一套，点进「正在播放」；歌词谁用谁取。封面取色 `createCoverAccent()`：缩到 16×16、按色相 18 桶取主色、灰图回 `null`、按封面地址缓存——后面 §3.13「正在播放」页配色直接复用它。外面一层带槽位名的 `ComposerBoundary`，点击包 `safeCall`。测试：client-render-smoke §3.7 歌词条段（30 条，1249 → 1279）。

### 23. 整首预量 + 读 ReplayGain 标签（§3.8）— ✅ 已落地（2026-12-11，`d1d3449`）

> 借鉴清单 §3.8。只借思路：「补偿的来源按次序挑」这个骨架（整首量过的 > 文件标签 > 现场量的）、用 `OfflineAudioContext` 把整首歌解码一遍来量、按曲目缓存在 localStorage 且有条数上限、面板空闲时才做且大文件跳过。代码自写，三处和对方不同：① 次序里标签排在现场记录之前（现场量的是零碎几秒，标签是整首的结论）；② 没有 K 加权（对方 22.05 kHz + BS.1770），和本项目现场量同一套未加权门限响度，两边口径一致；③ 记录不只按「曲目 + 体积」，还分「整首量过」（`w: 1`）和「现场零碎」两档。标签解析在主机（`bundle/host/replaygain.js`，FLAC / MP3 / MP4 三种容器），不在浏览器里做。

`bundle/host/replaygain.js`（解析）+ `bundle/host/tags.js`、`library.js`（扫描时顺手读、随曲库条目下发）；客户端 `createPlayer`：`tagToSource` / `loudSourceFor` 两个纯规则、后台预量（一次一首、每秒分块让出主线程、条件一破就作废）、记录合并时保住整首量过的数字。测试：`tests/replaygain.test.mjs`、client-render-smoke §3.8 段。

### 24. 均衡器（§3.10）— ✅ 已落地（2026-12-11，`905cea4`）

> 借鉴清单 §3.10。只借思路：十段图示的频点（31 Hz – 16 kHz，一个倍频程一段）、每段 ±12 dB、六套预设的品类（平曲 / 流行 / 古典 / 摇滚 / 人声 / 低音增强）、「余量增益放在滤波器前面」这个防削波的做法。代码自写：滤波器系数按 RBJ（Robert Bristow-Johnson）的 cookbook 的公式自己算（搁架斜率 S = 1，和 `BiquadFilterNode` 的默认值一致，所以算出来的频响 = 节点实际做的），没有搬对方的 `effects/eq/{curves,presets}.js`；六套预设的数值也是自己定的。和对方的三处不同：① 余量是**按建模响应算出来**的（看整条曲线的最高点），不是给一个固定值——抬了多少就先衰减多少，只有衰减、没有限幅，不变味、不削波，代价是整体略轻，界面直说「整体让出 N dB 余量」；② 均衡器串在响度均衡那张图的中间（分析器之后、补偿增益之前），两个功能共用一次接管，哪个开关都不影响另一个；③ 旁路是自动的：跨源探不通、装不上、被掐成静音、上下文卡死、内核没有滤波器节点，都把那一串摘掉回到原样输出，设置里说明原因，诊断记 `eq.bypassed`。没做 AutoEQ（耳机补偿曲线）和设备浏览器。

`bundle/client/index.js`：`EQ_FREQS` / `EQ_PRESETS` / `eqCoefficients` / `eqResponseDb` / `eqHeadroomDb`（纯函数，进了 `player.rules`）；`buildEqChain` / `insertEqChain` / `tuneEqChain`（只动变了的那几段，50 毫秒滑过去）/ `dropEqChain`；设置 → 播放里的开关、预设、频响曲线和十根滑杆（`EqEditor` / `EqFader`）；偏好 `dsh-music.prefs` 的 `eq: { on, bands }`。测试：client-render-smoke §3.10 段（85 条，1279 → 1364）。

### 25. 无缝接播 / 交叉淡入（§3.9）— ✅ 已落地（2026-12-11，`d0c569b`）

> 借鉴清单 §3.9。只借思路：「下一首提前装进第二个 `<audio>`、播完直接换手、曲末可选 1–3 秒交叉淡入」。代码自写：对方是固定的双 deck（`audio` / `audioB`）加一层过渡调度，这里是一个元素池（备用一个、退役的最多留两个）加一份「放完当前这首会接哪一首」的纯规则；automix 对还没开始的那首先做分析、按节拍对齐的过渡没借（本项目没有那套分析）。

`bundle/client/index.js`：`FADE_CHOICES`（0 / 1 / 2 / 3 秒）、`FADE_STEP_MS`（30）、`canPreload`（只认本地文件）、`predictNextIndex`（和 `advance(true)` 同一步：挂起的「下一首播放」优先、随机 / 单曲循环说不准、库里的歌按主机那套顺序）是导出给测试的纯规则；`armNext` 只在放歌时装、`takeDeck` 换手（图跟着元素走）、`dropDeck` 丢弃。设置 → 播放一行单选，存偏好 `crossfade`。主机 `bundle/host/playback.js`：队列里带行内条目的在线 / 试听 id 也收，这样「下一首」算得准。测试：client-render-smoke §3.9 段（32 条，1364 → 1396）、`tests/playback-session.test.mjs`。

### 26. 有新版本提示（§3.14）— ✅ 已落地（2026-12-11，`becd392`）

> 借鉴清单 §3.14。只借思路：「全在主机查、浏览器不碰 npm」「结果落盘，重启先显示上次的结果，离线的机器安静工作」「失败的一次给更短的重试窗口」「设置里有开关」。代码自写（对方的 `src/host/services/update/checker.js` 没搬）。和对方的三处不同：① 来源只有 npm 和 npmmirror 两家（不查 GitHub releases，也没有「间隔小时」选项，固定 24 小时）；② 本插件不自己装更新——设置页那一行给的是一句可复制的话「把 dsh-music 插件更新到 {version}」，贴进对话让模型去升；③ 「关于」一节放在设置页末尾（当前版本、自动检查开关、现在检查），查完没更新说一声「已是最新」。

`bundle/host/update-check.js`：`createUpdateCheck({ settings, storage, diagnostics, fetch, now, jitter, registries })` → `{ start(), stop(), check(), status(), dispose() }`；定时是 `setTimeout` 排的下一次到期（24 小时；两家都没回 6 小时后再试；5 分钟内抖动），关掉开关立刻停；进行中的 `check()` 合并成一个请求；结论经存储层原子写落到 `<数据目录>/update-check.json`（坏了读旁边的 `.bak`）。`bundle/host/settings.js` 加一项 `updateCheck`（默认开）。路由 `GET /dsh-music/api/update-check`（只读，不查）和 `POST /dsh-music/api/update-check/check`（现在查）。客户端 `createUpdateService(api)`（`load` / `check` / `source`），设置页顶部的提示行和「关于」一节（`updateBanner` / `aboutSection`）。测试：`tests/update-check.test.mjs`（12 项）、client-render-smoke §3.14 段（1396 → 1417）。

### 27. 封面取色 → 正在播放 / 迷你条（§3.13）— ✅ 已落地（2026-12-11，`95dd84a`）

> 借鉴清单 §3.13。只借思路：「封面主色喂给界面」「取不到色回退」。代码自写（对方的 `render/folia/folia-theme.js` / `folia-local-theme.js` 没搬）。和对方的三处不同：① 对方把主色变成整套主题变量（歌词舞台和背景都跟着换），这里**不改任何主题变量**，只染三处（背景一层淡渐变、滑杆填充、迷你条底纹）；② 浓度不是拍脑袋定的，是按亮暗两套主题把文字对比度全算过一遍定的；③ 取色器是 §3.7 歌词条那份，三处共用一份缓存。

`bundle/client/index.js`：`useCoverAccent(coverAccent, url)` 提到模块级，`apply` 里 `const coverAccent = createCoverAccent()` 一份，主面板槽和迷你条槽的 `inject` 都带 `coverAccent`；`NowPlayingView` / `MiniPlayer` 根节点按取到色与否挂 `data-dshm-ac="on"` 和 `style['--dshm-ac']`。样式四条规则都以 `[data-dshm-ac="on"]` 为前提，并进了「减少动态效果」清单。测试在 `scripts/client-render-smoke.mjs` 的 §3.13 段（15 条：接线、第一帧不染色、只采一次、换歌不跟旧色、换回即时、灰图 / 读不出 / 无封面 / 无取色器都不染、迷你条、位置与颜色共存、样式范围、对比度算式三条）。

### 28. 拼音首字母搜索（§3.12）— ✅ 已落地（2026-12-11，`1153970`）

> 借鉴清单 §3.12。只借思路：「中文歌用拼音首字母也能搜到」。没搬对方的代码，也没引它的 `pinyin-pro`——那是个运行时依赖，本项目是 0 运行时依赖。和对方的三处不同：① 对方在运行时给每首现算「全拼 + 首字母」，这里是构建期生成一张「汉字 → 声母字母」表随包发，运行时只查表；② 只做首字母，不做全拼；③ 表和匹配那一小段核心由生成脚本同时写进主机和客户端，两边不可能走样。

`scripts/build-pinyin-table.mjs` → `bundle/host/pinyin-table.js`（20,902 字 + 1952 条多音字）；`bundle/host/pinyin.js` 里 `/* pinyin-core:start */ … /* pinyin-core:end */` 之间那一块被原样抄进 `bundle/client/index.js` 的 `/* … pinyin-table:start */ … /* pinyin-table:end */`。主机 `localSearch`、客户端歌曲 / 专辑 /「我喜欢」页签和「添加歌曲」弹窗四处共用 `queryMatcher`。要重算表（比如以后想加全拼）就在装了 `pinyin-pro` 的地方跑一次不带参数的脚本；`--check` 不需要 `pinyin-pro`，验的是「仓库里的表 = 磁盘上这两份」。测试 `tests/pinyin.test.mjs`。

### 29. 环境自检（§4.4）— ✅ 已落地（2026-12-11，`cf16432`）

> 借鉴清单 §4.4。只借思路：「一次探针把环境事实写进日志，模型读日志就能判断是不是环境问题，不用猜」。对方探的是歌词舞台的环境（主题来源 / 封面能不能加载 / Tailwind 生效 / 字体 / 尺寸），这里探的是播放链路的环境；代码自写，没有对应可搬。

`bundle/host/env-probe.js`：`createEnvProbe({ storage, config, library, accounts, webServer, binResolver })` → `probe({ countFiles })` 回一张 `{ k, s, t }` 列表（一项一行，固定顺序，任何一项查崩只坏那一行）；`recordProbe()` 把它记进诊断日志（一行汇总 + 每个问题各一行，过打码）。`bundle/host/diagnostics.js` 的 `music_diagnostics` 多一个 `probe` 动作（`summary` / `query` / `probe`），现查现记、逐行回给模型；`bundle/host/main.js` 在启动首扫完自动跑一次。媒体路由自测是「自己当一回浏览器」：对本机一首本地歌发 `GET /dsh-music/audio/<id>`，带 `Range: bytes=0-1` 和 `Origin`，只看状态码和跨源头，不下载正文。测试 `tests/env-probe.test.mjs`。

### 30. 清空插件数据一张地图（§4.2）— ✅ 已落地（2026-12-11，`b95d34b`）

> 借鉴清单 §4.2。只借思路：「类别 → 要删的文件 + 要丢的内存副本」一张表，没登记的类别测试就红；先删文件再丢内存副本。代码自写，没有搬对方的行。

`bundle/host/data-map.js`：`HOST_PATHS`（31 条落盘点）、`CLIENT_STORAGE` / `CLIENT_SESSION_KEYS`（浏览器里的键）、`NEVER_TOUCH`（刻意不动的）三张表；`createDataMap(stores)` 给出 `map()`（每类的大小和文件数）和 `clear(category)`（回执：清了什么、跳过了什么、要清的浏览器键）；`registerDataMapRoutes` 挂 `GET /dsh-music/api/data/map`、`POST /dsh-music/api/data/clear`。各 store 各加一个只清内存的 `forget()`。和对方 `data-clear.js` 的三处不同：① 对方只管主机里的文件，这里多一层——浏览器里的两个键由客户端照主机回执自己删；② 在用的不清是硬规矩（下载 / 试听 / 首启曲 / 同步在跑直接 409，并说明谁在忙），对方那张表没有这层；③ 「清缓存」后自动重扫重建曲库索引，「清首启设置」时把欢迎页挂上去的自选目录从曲库摘掉，对方是纯删。界面在设置页「清空插件数据」一节。`tests/data-map.test.mjs` 29 项 + 冒烟 §4.2 段 36 项。

### 31. 起真插件的集成测试（§4.5）— ✅ 已落地（2026-12-11，`1ac4e47`）

> 借鉴清单 §4.5。只借思路：「起真的 `apply`，临时 home + 假 `webServer` 驱动路由，最接近运行时、不依赖应用」。对方的 `test/integration/runtime.test.mjs` 是 AGPL，代码自写，没有搬对方的行。

`tests/runtime-boot.test.mjs`：临时数据目录 + 临时曲库目录，假 `webServer` 把路由收进表，真调入口的 `apply`；九条用例覆盖路由表、自动重扫、十来条请求、重启续播、清「缓存」、两个工具、停用清场、断网下的新版本检查。和对方的两处不同：① 对方真实网络的用例靠环境变量门控（`DSH_MUSIC_UPSTREAM=1`），这里不出网——全局 `fetch` 换成记账替身，并且把「零外部请求」本身当成一条断言；② 停用之后查三样——路由表清空、工具注销、`fs.watch` 句柄和定时器一个不留，对方只查 `dispose` 不抛错。

### 32. 逐字歌词高亮（§3.15）— ✅ 已落地（2026-12-11，`fd9afbf`）

> 借鉴清单 §3.15。只借思路：「句子数据里保留词级时间，当前句按词亮」。对方的逐字解析（`src/client/utils/lyrics/**`）和歌词舞台来自 Folia（AGPL-3.0-only），一行没搬——TTML 解析和高亮都是自己写的。

`bundle/host/metadata/amll.js` 把 TTML 解析成句子 + 词：每个带时间的 span 一个词 `{ t, d, text }`，和声容器不占词、翻译整段跟在前一个词后面、没时间的字借用外层的时间；句子文字与从前一致。`bundle/client/index.js` 里 `wordFill`（一个词唱了几成，纯规则，进 `player.rules`）、`useFinePosition`（播放位置两次更新之间按墙钟外推，60ms 一步，只在播放中且当前句带词时起定时器）、`LyricWords`（底字 + 盖在上面的「已唱」层，`clip-path` 按进度露出）。和对方的三处不同：① 对方有 17 种歌词舞台和用户可调的歌词偏移，这里只做面板 / 唱片主题里的逐字高亮；② 对方解析 YRC / QRC / TTML / KRC 四种格式，这里只有 AMLL 的 TTML 一种；③ 对方的扫词和行高亮共用一个偏移时钟，这里没有偏移这一层，词的进度直接由播放位置外推。

### 33. 一键验证 + AGENTS.md（§4.3）— ✅ 已落地（2026-12-10，`68c426a`）

> 借鉴清单 §4.3。只借做法：把「怎么验证」「什么时候打存档点」「发版要明示」直接写进仓库根的 AGENTS.md，并收成一条命令。

`scripts/verify-all.mjs` 是唯一验证入口（默认全量 / `--quick` / `--all` 三档，任何一步失败就非零退出），根目录 `AGENTS.md` 写工作纪律。对方是 `npm run check`（17 项）+ `npm test`（165 个测试文件）；这里没有 package.json 脚本，直接 `node scripts/verify-all.mjs`。这一条做得最早，后面 22 条都是靠它收口的。

### 34. 入口体积预算哨兵（§4.6）— ✅ 已落地（2026-12-11，`228ac47`）

> 借鉴清单 §4.6 的第一颗哨兵。只借思路：「入口不超过预算」钉成一条断言，防止单文件客户端悄悄变大。

对方是 `test/client/client-chunks.test.mjs`（分包之后守 3.4 MB 的预算）；这里没有分包，`tests/client-size-budget.test.mjs` 只钉一个上限 1.25 MiB，超了测试红。第二颗哨兵（播放状态单一事实源）按清单的结论不预先重构，没有动代码。

## 三、UI 层面（可选，按需）

### 7. Folia 歌词舞台与封面取色

**panel 怎么做**：17 种歌词样式、封面取色（monet）主题、动态背景；移植源在 `dsh-music-panel/folia/src/`（components/visualizer、render/folia）。

**本项目现状**：播放栏歌词三行显示（上一句/当前句/下一句），无沉浸视图。

**建议**：做「正在播放」沉浸视图时再说；模式同样是「样式基座限定作用域 + 宿主适配层」。
**许可证提醒**：歌词舞台的上游是 Folia（AGPL-3.0-only），MIT 的本项目不能 verbatim 移植它的代码和样式——要做得自己写（或换一个许可证兼容的来源）。详见 [dsh-music-panel-借鉴清单.md](dsh-music-panel-借鉴清单.md) §3.15。

### 8. 听歌排行 — ✅ 已落地

> 历史页统计区换成同一套卡片：总览带 / 趋势图（周几横轴 + 参考线）/ 榜单奖牌名次（`e05153c`，0.8.26-dev）。

**panel 怎么做**：`listeningRank(range)` + `reportPlayback` 播放上报。

**本项目做法**：没有另写「上报」——主机直接聚合收听历史（`bundle/host/history.js:176-181`，`GET /dsh-music/api/history/stats` 给 `topSongs` / `topArtists` 各 10 个），数据来源只有 `history.jsonl` 一份；历史页把它做成「常听歌曲 / 常听歌手」两栏，前三名带奖牌名次（0.8.29 起统计区换成图表形态，榜单复用同一套名次样式；原「简洁」两栏卡片形态已删）。

### 14. 对话输入框里的播放控制 — 已落地（2026-12-10，`7bfd944`；边界与接线修复 `c897429`；2026-12-11 改版成一枚图标 + 迷你播放页；四次调整：页底控制区摆满；五次调整：并成一行）

> 2026-12-10 点名加的。细节在 [dsh-music-panel-借鉴清单.md](dsh-music-panel-借鉴清单.md) §3.7，这里只留一句。

panel 在 `conversation.input.right`（发送键左边）只放了一颗队列键，暂停 / 继续在侧边栏走带上。本项目没有侧边栏走带，所以这里放 ⏮ ▶ / ⏸ ⏭ 三颗，设置里可开，默认关；打开后悬浮迷你条让位。本机这版 DSH 的槽位契约已经查过（见 §3.7 的小表）。

尾巴（`c897429`）：`ComposerRoot` 外包真错误边界 `ComposerBoundary`（出错上报 `kind:'boundary'` 并渲染 `null`），三颗钮的点击包 `safeCall`；同时修掉一个真 bug——组件从 `props.hooks.player`（store）取播放器、把 store 当 hook 用，真机上三颗钮恒为 `null`。测试改成从 inject 结果按壳层规矩（`hooks.X` → prop `useX`）展开，1007 → 1012。

改版（2026-12-11）：三颗钮在输入框那一排太挤，换成一枚图标（三根 EQ 柱，28 像素、与模型选择器同高；当天二次调整，第一版是封面块 + 角标）+ 点开的迷你播放页（页头、歌词 / 播放列表两个页签、贴底的走带条：进度、走带、音量；··· 菜单在页头）。这一步**没有可借的上游**——panel 在这个槽位只有一颗队列键，没有弹层；页是自写，零件全部复用本项目已有的（`LyricsPanel`、`TrackRow`、`SleepMenuItems`、迷你条的 ··· 菜单），细节与保险见借鉴清单 §3.7 的「改版」。

三次调整（2026-12-11）：整页收紧到 320×360——字号、内边距、钮各收一档；歌词 / 播放列表两套组件不另写，靠 `.dshm-pop` 作用域覆盖，`TrackRow` 加了一个可选的 `coverSize`（默认 40，页里 32）。同样没有可借的上游。
四次调整（2026-12-11）：喜欢 / 不喜欢 / 在播放列表中定位 / 定时停止都摆到页底控制区（三行：进度 → 工具行 → 走带行），··· 挪到走带行右端、向上展开；页高 360 → 390。复用 `LikeButton` / `DislikeButton` / `SleepButton`（后者加了可选的 `size`），定位是新钮（准星图标 `IconLocate` + 复用曲库的 `scrollRowIntoView`）。同样没有可借的上游。
五次调整（2026-12-11）：工具行与走带行并成一行三组（左 喜欢 / 不喜欢 / 定位 / 定时停止 | 中 上一首 / 播放暂停 / 下一首 | 右 播放模式 / 静音 / 音量），钮一律 26、图标一律 15，··· 回到页头右端；页高 390 → 360。纯排版调整，没有新零件，也没有可借的上游。

### 15. 落盘统一走「原子写 + .bak」 — ✅ 已落地（2026-12-10，`a5ddcf1`；收尾 `f86aed7`）

> 借鉴清单 §4.1。只借思路与常数（Windows 重试 40ms），代码自写。

`bundle/host/storage.js`：`writeJsonAtomic`（tmp → fsync → rename，替换前留 `.bak`，Windows `EPERM` / `EBUSY` / `EEXIST` 重试一次）、`withLock`（同路径串行）、`readJsonWithBackup`（主文件坏了读 `.bak`）、`writeFileAtomic`（封面这类可再生的二进制：原子但不留 `.bak`）。主机里所有状态与缓存的落盘都走它；`f86aed7` 之后不再有手抄的 tmp + rename。测试 `tests/storage.test.mjs`（7 项）。

## 四、不建议借的

| 项 | 原因 |
|---|---|
| 在线歌全走平台流、曲库只是缓存 | 本项目的主体仍是本地曲库 + 下载入库，在线流是补充（`6bdb47c` 起队列里已经能混在线流）。「点 ▶ 先取流」这一步还要做，见 #12 |
| 往平台歌单里增删歌 | PRD 的非目标：本项目对平台只读。**读**歌单不在这一行里，见 #12 |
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
| 响度均衡（只借思路） | `dsh-music-panel/src/client/services/player/effects/volume-balance.js`、`effects/balance-meter.js`、`effects/loudness/{analyze,cache,math}.js`、`src/audio/entry.ts` |
| 取流不落盘 / 听完才存（#12） | `dsh-music-panel/src/host/http/routes/online/streaming.js:38-320`、`routes/online/cache.js:38-80`、`src/host/services/media/cache-writer.js` |
| 我的歌单（#12） | `dsh-music-panel/src/host/http/routes/online/library.js:173-285`、`src/host/providers/sources/folia-bridge/capabilities.js:34` |
| 输入框槽位（#14） | `dsh-music-panel/src/client/app/plugin.js:218-262`、`src/client/components/ui/composer/cluster.js` |
| 播放失败策略（#13） | `dsh-music-panel/src/client/services/player/engine/online-failure.js`（`afterFailure`；常数 `SKIP_DELAY_MS=3000`、`MAX_UNAVAILABLE_AUTO_SKIP_COUNT=2` 来自 Folia） |
| 落盘（#15） | `dsh-music-panel/src/host/stores/json-store.js`（`writeJsonAtomic` / `withJsonLock` / `readJsonWithBackup`，只借思路） |
| 队列三件套（#17） | `dsh-music-panel/src/client/services/player/core.js`（`playNext(at)` / `removeQueueAt(at)`，只借思路） |
| 重启续播（#18） | `dsh-music-panel/src/client/services/player/session/persist.js`（队列快照、启动恢复、位置回写；主机侧 `playback.json`，只借思路） |
| 模型点歌工具（#20，只借思路） | `dsh-music-panel/src/host/services/playback/control.js`、`src/client/services/player/engine/control-drainer.js`（工具名、动作、「消费者比面板活得久」） |
| 输入框上方的歌词条（#22，只借思路） | `dsh-music-panel/src/client/components/ui/composer/lyrics.js`（一行的组成、前奏亮首句、强调色跟封面） |
