# dsh-music Client 半（织音）

单文件浏览器分发产物 `index.js` 由仓库根目录 [`client/`](../../client/) 源码模块经 `node scripts/build-client.mjs` 确定性组装而成（零构建外部依赖；运行时通过 `window.__ModuleLoader__.load` 注册懒工厂）。
id = `@vicyangorg/dsh-music`（须与 bundle 包名 `name` 完全一致）。React 来自浏览器模块表，不安装重复 React，
不 import 任何 Harness Client 包（遵守 cordis-plugin-development 的 ui-plugin/practices 规范）。

## 渲染面（已对照真实源码契约核实）

| 插槽 | 类型 | 用途 | 关键注册参数 |
|---|---|---|---|
| `sidebar.panellist` | list | 左侧栏"音乐"图标 | `{id:'music', order:30, label:()=>t('panel')}`；组件收 owner props `{size, active}` |
| `main` | keyed | 音乐面板（曲库/推荐/正在播放） | `{key:'music', locale:'dshMusic'}` |
| `shell.overlay` | list | 迷你播放条，跨面板常驻 | `{id:'dsh-music.mini-player'}`；overlay 层 click-through，条目自带 pointer-events |

依据：`ui-layout/src/client/index.ts`（插槽声明）、`ui-sidebar/src/client/contract/slots.ts`
（panellist 元数据 `{id, order, label}`）、`ui-plugin-manager/src/client/index.ts`（注册范式）、
`AppFrame.tsx`（main 只渲染当前 key → 播放器必须独立于面板生命周期；shell.overlay 无条件挂载）。

## 架构

- **播放器单例**（`createPlayer`）：在 `apply()` 中创建、`ctx.effect` 持有 dispose。
  HTMLAudioElement + 不可变快照 store（getSnapshot/subscribe）。面板切走时组件卸载但引擎不停，
  迷你条继续控制。支持播放/暂停、上下首、拖动进度、音量/静音、随机、三态循环、队列跳转、
  MediaSession（系统媒体键，try/catch 降级；老内核没有 `navigator.mediaSession` 时整段跳过）。
  系统媒体卡片的写法固定：先 `setPositionState`（时长必须 > 0）再换 `metadata`，否则 Chromium 会把卡片摘掉；
  时长还不知道时按住不发（卡片留着上一首），等 `loadedmetadata` / `durationchange` / `playing` 再补发；
  封面先抓成缩到最长边 512 的 JPEG data URL（按地址缓存，最多 60 张），抓不到就把原地址交给系统；
  同一首、同一张封面不重写；只有 `stop()` 清空队列时才清卡片。
  多窗口主从：有 Web Locks + BroadcastChannel 时，`audio.play()` 先拿 `dsh-music.player` 锁——主窗口听见别的窗口
  喊「让一让」就停手放锁（在哪扇点了播放，最后就是哪扇出声），关窗浏览器自动放锁；等锁期间被暂停 / 停止的
  播放请求拿到锁也不再播；缺任一 API（老内核、非安全上下文）就不仲裁，各播各的。
  音量/静音/随机/循环偏好存 localStorage（`dsh-music.prefs`）。
  响度均衡（5z6）：默认开（`dsh-music.prefs` 的 `loudness`）。加载跨源地址前 `loudCrossOriginFor()` 探一次 CORS
  （`probeMediaCors`，600 毫秒，按路由前缀记结论），探通就带 `crossorigin="anonymous"` + `cors=1` 装进来；
  宿主侧 `bundle/host/media-cors.js` 在 `/dsh-music/audio`、`/dsh-music/preview`、`/dsh-music/stream` 三条路由
  入口各接一次：预检直接 204（不碰磁盘、不碰上游）；跨源头**只给 DSH 自己的页面**——`dsh-app://…`（桌面版）
  与 http(s) 回环地址（网页版），原样回它的来源；别的来源一个跨源头都不给（这三条路由不查登录，写成 `*`
  就等于让用户电脑上任意网页借用户的账号把在线流的字节读走）；不带 Origin 的请求响应与从前逐字节相同。
  `playing` 后 `loudOnPlay()` 建「元素 → 分析器 → 增益 → 出口」的图（**最后才** `createMediaElementSource`，
  中途出错元素不会哑），100 毫秒一拍量 400 毫秒块的功率（绝对门 −70 dBFS + 相对门），量在补之前；
  `loudnessGainDb()` 按 −14 dBFS 水位、压 ≤8 / 抬 ≤6 / 峰值 ≤ −1.5 dBFS 算补偿，`applyTrim()` 用
  `setTargetAtTime` 渐变；头一遍听只压不抬，量够 10 秒才存 `dsh-music.loudness`（≤500 首），有记录的一装上就补。
  四种退出都要换回干净元素接着放（元素一旦被接管，去掉 `crossorigin` 放跨源地址就是哑的）：
  `revertCors`（带 `crossorigin` 装失败）、`escape('silent')`（被浏览器掐成静音）、`escape('context-lost')`
  （上下文卡死 3 秒 → 本页面不再尝试）、接管异常；诊断 `loudness.probe / reverted / escape / capture-failed`。
- **曲库 store**（`createLibrary`）：fetch Host 路由，status: idle/loading/ready/error，防并发。
- **视图状态 store**（`ui`）：`{view:'library'|'reco'|'now'}`，面板与迷你条共享；
  迷你条点击 → `openView('now') + ctx.layout.selectPanel('music')`。
- 组件经注册项 `inject.hooks` 拿到 `usePlayer/useLibrary/useUi` selector hook（框架绑定），
  只选原始值/稳定引用，避免 timeupdate（~4Hz）引发整列表重渲染。

## Host 契约（S1，与磐石约定）

同源 HTTP（JSON 里是根绝对路径；Client 按宿主 boot graph 约定**去掉开头 `/` 后
`new URL(rel, document.baseURI)`** 解析，兼容非根挂载——与磐石约定的实现细化）：
- `GET /dsh-music/api/library` → `{tracks:[{id,title,artist,album,duration,format,source,audioUrl,coverUrl}],scannedAt}`
- `POST /dsh-music/api/rescan` → 同结构
- `GET /dsh-music/audio/<id>` → Range 音频流（206/Accept-Ranges/Content-Type）
- `GET /dsh-music/cover/<id>` → 封面图片或 404
- 非 2xx：`{error:"中文原因"}`，UI 原样展示。

## 主题与文案

- 全部颜色走 `--dsw-alias-*` token（21 个，已逐一对照 ui-theme design-platform.css 验证存在）；
  无硬编码颜色，明暗主题自动跟随。图标为原创手绘 SVG path（currentColor）。
- 文案全量走 Client locale：命名空间 `dshMusic`，zh/en 各 60 键，已脚本校验无缺键。
- 动效：均衡器跳动、迷你条入场、hover/active 反馈、骨架屏；`prefers-reduced-motion` 全降级。
- 滚动条自绘（token 色），列表/正在播放两区一致。

## 阶段边界

- S1（本文件当前范围）：曲库列表（搜索/按歌手/按专辑分组/播放全部/随机播放）、播放控制、
  正在播放视图（大封面+进度+队列）、迷你播放条、推荐视图的诚实空状态（S3 上线说明）。
- S2 接入：歌词滚动视图、歌手卡片抽屉（拾词的数据就绪后在 NowPlaying/曲库行扩展）。
- S3 接入：推荐列表（相近/探索标注+理由）、下载队列、Spotify 同步按钮、历史视图。

## 静态验证记录（2026-11-12）

- `node --check bundle/client/index.js` → SYNTAX OK
- locale 键覆盖脚本：used 55 / zh 60 / en 60，缺键 0，zh/en 键集一致
- CSS 硬编码颜色扫描：0；使用的 21 个 token 全部存在于 design-platform.css
- 组件引用审计：所有 `h(Icon*/Component)` 均有定义

GUI 实测待磐石的 Host 半 + manifest 就绪、`install_bundle` applied 后进行（证据交明镜/Chief）。
