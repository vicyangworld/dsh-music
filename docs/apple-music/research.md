# Apple Music 零成本接入 · 技术调研报告

> 版本：0.8.16 · 调研日期：2026-12-03 · 环境：macOS 27.2.1（26B131）、DeepSeek Harness 桌面版（dsh ≥ 0.2.2-rc.2）
> 结论先行：**免费、跨平台、不碰凭据的自动/半自动同步是可行的**——不是靠 Apple 的官方付费 MusicKit 路线，而是靠「用户自己的已登录网页 / 自己电脑上的 Music.app / 自己导出的隐私数据」三条零成本路径的组合。细节见 `decision.md`。

## 0. 调研方法与可信度标注

- 每条结论后面标注来源：**[实测]** 本机 curl / osascript / vm 沙箱跑过；**[源码]** 读过对应开源项目或网页 bundle 的源码；**[文档]** Apple 官方文档；**[未验证]** 本机没有订阅账号 / 没有 Windows、Linux 实机，无法验证。
- 本会话的 `web_search` 工具不可用（搜索后端 401），DuckDuckGo / Bing / Brave 的网页抓取也被超时或本地法律过滤拦住——**所以没有引用任何搜索结果摘要**，所有结论都来自直接读取的页面、源码和实测。
- 没有登录任何 Apple ID，没有读取任何 cookie；网页路线的页面脚本只在 vm 沙箱里用假 `MusicKit` 跑过。

## 1. 官方路线为什么不行（MusicKit JS + Developer Token）

| 事实 | 来源 |
|---|---|
| MusicKit JS 需要开发者生成的 **Developer Token**（JWT，ES256，需 Apple Developer Program 会员 $99/年）| [文档] developer.apple.com/documentation/applemusickitjs |
| 用户级请求还要 `media-user-token`（页面登录后由 Apple 下发，属于用户凭据）| [源码] pellouin/apple-music-cleaner `src/client.ts`、amp-api 401 实测 |
| 社区有「从已登录页面拿 token」的做法（apple-music-mcp 把 Playwright 登录后的 cookie 存到文件）| [源码] davenadkarni/apple-music-mcp `auth.py` |

违反约束 2（会员费）、6（不让用户申请 token）、8/9（不碰密码与浏览器凭据）→ **排除**。但它留下一个正确方向：`music.apple.com` 页面主世界暴露 `globalThis.MusicKit`，`MusicKit.getInstance().api.get(path)` 用的是页面**自己**的登录态，脚本不需要也不应该去读 token。

## 2. music.apple.com 网页是怎么展示「喜爱的歌曲」的 [实测 + 源码]

- `https://music.apple.com/us/playlist` 匿名抓取：HTTP 200，SSR HTML 2.24 MB，主脚本 `/assets/index~BNq2E3hH4J.js`（3.35 MB）。
- 页面配置里 `musicKitGlobal: globalThis.MusicKit`，`persist: "cookie"`，`storefrontId`，`disableLogoutURL: true`。
- **Favorite Songs 的识别不靠名字**：网页代码 `f = !!l.attributes.tags?.includes("favorited")` ——library-playlists 资源的 `attributes.tags` 含 `"favorited"`。这解决了「不同语言/地区叫什么」的问题（喜爱的歌曲 / 喜愛的歌曲 / お気に入りの曲 / 좋아하는 곡 / Favoriten / …）。
- 网页用到的端点（都在 `https://amp-api.music.apple.com`，由页面自己的 `MusicKit.api` 发）：
  - `GET /v1/me/library/playlists?limit=100&offset=`（分页）
  - `GET /v1/me/library/playlists/{id}/tracks?limit=100&offset=`（曲目：`id`（库内 id）、`attributes.name/artistName/albumName/durationInMillis/artwork`、`playParams.catalogId`）
  - `GET /v1/me/library/songs`、`GET /v1/me/ratings/{type}/{id}`（喜爱 = rating 1）
  - `POST/DELETE /v1/me/favorites`（`ids[type]=id`）
  - `GET /v1/catalog/{storefront}/songs?ids=`（catalog 曲目含 `isrc` 数组、`url`、`artwork`）
- 匿名直接打 `amp-api` → **401**（实测），`GET /web-gateway/token` 匿名返回空。所以请求必须在已登录页面上下文里由页面自己的 `MusicKit` 发出。
- `music.apple.com` 响应头**没有 Content-Security-Policy**（只有 HSTS）→ 书签脚本（`javascript:` URL）与向 `http://127.0.0.1` 的 `fetch` 不受 CSP 限制。[实测]
- 收藏但**未添加到资料库**的歌：网页把它们列在 Favorite Songs 播放列表里（playlist tracks 端点），所以按播放列表读取就能拿到，不需要额外的「资料库歌曲」权限。[源码] 但 Apple 对「喜爱」与「资料库」的边界在不同版本有变动，**以 tags=favorited 的播放列表为主、以名称为辅**。

## 3. 方案 B：独立浏览器组件（Playwright / Electron / Harness 浏览器运行时）

| 候选 | 结论 |
|---|---|
| Playwright headless Chromium（apple-music-mcp 的做法）| 要装浏览器（~300 MB）、要自动化登录流程、会话 cookie 落盘——违反约束 9，且 Apple Media Services T&M 禁止自动化访问；**排除** |
| Electron WebView / 系统浏览器 + Native Messaging | 要单独打包一个桌面壳或扩展（扩展还涉及商店分发或开发者模式加载），维护成本高；**排除** |
| DeepSeek Harness 自带浏览器 | 审计 asar：只有 `dsh-client-ui-sidebar-browser`（agent 侧栏浏览器 UI），**没有暴露给插件的 host 级浏览器服务**；dsh-music 拿不到；**不可用** |

## 4. 方案 C：privacy.apple.com 官方个人数据导出 [部分实测]

- Apple 的「数据与隐私」页允许请求「Apple Media Services 数据」副本，社区报告（apple-music-cleaner README、论坛帖）包含：`Apple Music Likes and Dislikes.csv`、`Apple Music Library Activity.json`、`Apple Music Play Activity.csv`、`Apple Music - Track Play History.csv`。
- **真实列名本会话无法在线核实**（搜索引擎不可用、privacy.apple.com 需登录）→ 解析器按「模糊表头匹配」实现（`ROLE_PATTERNS`：`Song Title / Track Name / Item Title / Media Item Title`、`Liked (Y/N)`、`Date Added`、`ISRC`、`Apple Music Item ID` …），**列名标记为未验证**。
- 关键判断：**`Play Activity` / `Track Play History` 是播放历史，不是当前收藏**——解析器明确拒绝（`accepted:false, reason:'history-only'`），不把历史点赞伪装成收藏。`Likes and Dislikes.csv` 理论上反映当前状态，但可能含「曾经喜欢后来取消」的记录（若只有 Like 行则没问题，若有 Dislike 行需要排除）→ 文件导入默认 `complete:false`（不触发删除），只有本插件自己导出的 json 快照才 `complete:true`。

## 5. 方案 D：原生客户端 [实测 macOS]

### macOS Music.app（AppleScript）
- `sdef` 导出 608 行字典：`library playlist` / `user playlist`（`special kind` ∈ folder/Genius/Library/Music/Purchased Music——**没有 favorites 专属 kind**）；`track` 属性含 **`favorited`**（«pLov»）、`disliked`、`persistent ID`（hex，跨时间不变）、`database ID`、`album`、`artist`、`duration`、`disc/track number`、`year`、`date added`。**没有 catalog id / ISRC**。
- 只读脚本在本机无需「自动化」授权弹窗即可运行（osascript 直接 exit 0）；`System Events` 查询 `application process "Music" exists` 用于「是否在运行」。
- 实测坑：变量名不能叫 `names`（被解析为 Music 术语 «constant eSrAkSrS»，-10003）；对已求值列表取属性报 -1728，要用 `a reference to (every track of lib whose favorited is true)`；`whose special kind is not folder and … is not Genius` 有解析歧义（Genius 被当成属性），改为循环里 `(special kind of pl) as text` 判断；`date as text` -1700，`«class isot»` 是 hex 数据，最终用 `year/month/day/time` 自己拼 ISO；`real as text` 带小数点（"159.888000488281"）。
- 本机资料库 7 首、2 首 `favorited = true`，8 次 whose 查询 0.23 s；用户播放列表 1 个（「音乐」special kind Music）。
- **未验证**：订阅账号在 Music.app 里是否有「喜爱的歌曲」云端播放列表及其 `special kind`。设计上不依赖它（主判定是 `favorited` 属性），并把本地化名称匹配作为并集。

### Windows / Linux
- Windows 的 Apple Music 客户端是 WinUI 应用，没有公开的脚本接口；**未验证**有没有等价的 `favorited` 读取方式 → Windows 走网页书签 + 文件导入。
- Linux 没有官方客户端 → 网页书签 + 文件导入。

## 6. 参考开源项目审查

| 项目 | 许可 | 可借鉴 | 不可照搬 |
|---|---|---|---|
| davenadkarni/apple-music-mcp | （LICENSE 需核对）| 页面内 `MusicKit.getInstance().api.get('/v1/me/library/playlists…')` 的调用方式与分页参数 | Playwright 登录 + 把会话 cookie 存到 `~/.config/…/browser_state.json`；含写操作（post/patch/delete）|
| pellouin/apple-music-cleaner | MIT (c) 2026 Maxence Pellouin | amp-api 端点结构、`playParams.catalogId`、按 25 首/批查 catalog、指数退避；Favorite Songs 名称表（favorite songs / favourite songs / titres favoris / morceaux favoris / canciones favoritas / lieblingssongs）| 要求用户自备 developer token；**名称表缺中/日/韩等**，本项目补到 30 个 |

## 7. 其它被核实的事实

- 搜索引擎全部不可用（DDG 超时、Bing 本地法律过滤、Brave 失败、GitHub HTML search 是 JS 应用）；GitHub REST 匿名限流 → 改用 `raw.githubusercontent.com/<o>/<r>/HEAD/<path>` 与 HTML 页面 grep `"path":"`。
- DSH `webServer`（asar `dsh-host-webserver/lib/index.js`）：`register({kind:'exact'|'prefix',path,handler})` 返回 disposer；无内置 CORS/Origin 策略 → 插件路由自己处理 `OPTIONS`；`getOrigin()` 返回 GUI 同源的 `http://127.0.0.1:<port>`。
- 浏览器对跨源 `POST` 一定带 `Origin`；对 loopback 的跨源请求还需要 `Access-Control-Allow-Private-Network: true`（Chrome 的 PNA 预检）。

## 8. 结论

- **A（网页书签，跨平台）** 是唯一同时满足「免费 / 跨平台 / 不碰凭据 / 不装东西」的全量同步路径，自动化程度是「半自动」（用户点一下书签）。
- **D（macOS Music.app）** 是唯一能做**全自动**（无用户参与、每 6 小时）的路径，但只在 macOS、且没有 ISRC。
- **C（文件导出）** 是最可靠的降级，但只能拿到快照、不是自动。
- 三者组合成一个 Provider 的三个适配器 → 见 `decision.md`。
